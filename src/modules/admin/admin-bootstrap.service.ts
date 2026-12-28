import { ObjectId, type Db, type Document } from "mongodb";

export const ADMIN_BOOTSTRAP_DATABASE = "krishihaat_auth_test";

const BOOTSTRAP_RUN_ID = "krishihaat-auth-test-admin-bootstrap-v1";

type BootstrapUser = Document & {
  email: string;
  role: string;
};

type BootstrapRun = Document & {
  _id: string;
  status: "started" | "completed" | "failed" | "refused";
};

type AuditReason =
  | "admin_already_exists"
  | "email_already_exists"
  | "bootstrap_already_used"
  | "account_creation_failed"
  | "role_assignment_failed";

type AuditEvent = Document & {
  event: "refused" | "started" | "completed" | "failed";
  databaseName: string;
  email: string;
  occurredAt: Date;
  reason?: AuditReason;
  userId?: string;
};

export class AdminBootstrapError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "AdminBootstrapError";
  }
}

type BootstrapAdminOptions = {
  db: Db;
  email: string;
  password: string;
  nodeEnv?: string;
  createAccount: (credentials: {
    email: string;
    password: string;
  }) => Promise<{ id: string }>;
  log?: (event: AuditEvent) => void;
};

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === 11000;

const recordIdFrom = (value: string): ObjectId => {
  if (!/^[0-9a-f]{24}$/i.test(value)) {
    throw new AdminBootstrapError(
      "BetterAuth returned an unsupported account id; review the bootstrap audit record.",
      "INVALID_CREATED_USER_ID",
    );
  }

  return new ObjectId(value);
};

export const bootstrapAdmin = async ({
  db,
  email: requestedEmail,
  password,
  nodeEnv = process.env.NODE_ENV,
  createAccount,
  log = (event) => console.info(JSON.stringify(event)),
}: BootstrapAdminOptions): Promise<{ email: string; userId: string }> => {
  if (db.databaseName !== ADMIN_BOOTSTRAP_DATABASE) {
    throw new AdminBootstrapError(
      `Admin bootstrap is restricted to the ${ADMIN_BOOTSTRAP_DATABASE} database.`,
      "UNSAFE_DATABASE",
    );
  }

  if (nodeEnv === "production") {
    throw new AdminBootstrapError(
      "Admin bootstrap is disabled when NODE_ENV is production.",
      "PRODUCTION_ENVIRONMENT",
    );
  }

  const email = requestedEmail.trim().toLowerCase();
  if (
    !email ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new AdminBootstrapError(
      "A valid admin email address is required.",
      "INVALID_EMAIL",
    );
  }

  if (password.length < 8) {
    throw new AdminBootstrapError(
      "The admin password must be at least 8 characters.",
      "INVALID_PASSWORD",
    );
  }

  const users = db.collection<BootstrapUser>("users");
  const runs = db.collection<BootstrapRun>("admin_bootstrap_runs");
  const audits = db.collection<AuditEvent>("admin_bootstrap_audit");

  const recordAudit = async (
    event: AuditEvent["event"],
    details: { reason?: AuditReason; userId?: string } = {},
  ): Promise<void> => {
    const auditEvent: AuditEvent = {
      event,
      databaseName: db.databaseName,
      email,
      occurredAt: new Date(),
      ...details,
    };
    await audits.insertOne(auditEvent);
    log(auditEvent);
  };

  const existingAdmin = await users.findOne(
    { role: "admin" },
    { projection: { _id: 1 } },
  );
  if (existingAdmin) {
    await recordAudit("refused", { reason: "admin_already_exists" });
    throw new AdminBootstrapError(
      "An admin already exists in the target database; no account was changed.",
      "ADMIN_ALREADY_EXISTS",
    );
  }

  const existingEmail = await users.findOne(
    { email },
    {
      projection: { _id: 1 },
      collation: { locale: "en", strength: 2 },
    },
  );
  if (existingEmail) {
    await recordAudit("refused", { reason: "email_already_exists" });
    throw new AdminBootstrapError(
      "That email already belongs to an account; existing accounts are not modified.",
      "EMAIL_ALREADY_EXISTS",
    );
  }

  try {
    await runs.insertOne({
      _id: BOOTSTRAP_RUN_ID,
      status: "started",
      email,
      startedAt: new Date(),
    });
  } catch (error) {
    if (!isDuplicateKeyError(error)) {
      throw error;
    }

    await recordAudit("refused", { reason: "bootstrap_already_used" });
    throw new AdminBootstrapError(
      "The one-time admin bootstrap has already been used; review its audit record.",
      "BOOTSTRAP_ALREADY_USED",
    );
  }

  await recordAudit("started");

  const adminAfterClaim = await users.findOne(
    { role: "admin" },
    { projection: { _id: 1 } },
  );
  if (adminAfterClaim) {
    await runs.updateOne(
      { _id: BOOTSTRAP_RUN_ID, status: "started" },
      {
        $set: {
          status: "refused",
          reason: "admin_already_exists",
          finishedAt: new Date(),
        },
      },
    );
    await recordAudit("refused", { reason: "admin_already_exists" });
    throw new AdminBootstrapError(
      "An admin already exists in the target database; no account was changed.",
      "ADMIN_ALREADY_EXISTS",
    );
  }

  const markFailed = async (reason: AuditReason): Promise<never> => {
    await runs.updateOne(
      { _id: BOOTSTRAP_RUN_ID, status: "started" },
      { $set: { status: "failed", reason, finishedAt: new Date() } },
    );
    await recordAudit("failed", { reason });
    throw new AdminBootstrapError(
      "Admin bootstrap did not complete. The one-time claim remains consumed; review the audit record before taking further action.",
      "BOOTSTRAP_FAILED",
    );
  };

  let createdUser: { id: string };
  try {
    createdUser = await createAccount({ email, password });
  } catch {
    return markFailed("account_creation_failed");
  }

  const userId = createdUser.id;
  let userObjectId: ObjectId;
  try {
    userObjectId = recordIdFrom(userId);
  } catch {
    return markFailed("role_assignment_failed");
  }

  try {
    const newlyCreatedUser = await users.findOne(
      { _id: userObjectId, email, role: "user" },
      { projection: { _id: 1 } },
    );
    if (!newlyCreatedUser) {
      return markFailed("role_assignment_failed");
    }

    const promotion = await users.updateOne(
      { _id: userObjectId, email, role: "user" },
      { $set: { role: "admin", updatedAt: new Date() } },
    );
    if (promotion.matchedCount !== 1) {
      return markFailed("role_assignment_failed");
    }

    const completion = await runs.updateOne(
      { _id: BOOTSTRAP_RUN_ID, status: "started" },
      { $set: { status: "completed", userId, finishedAt: new Date() } },
    );
    if (completion.matchedCount !== 1) {
      return markFailed("role_assignment_failed");
    }

    await recordAudit("completed", { userId });
  } catch {
    return markFailed("role_assignment_failed");
  }

  return { email, userId };
};
