import dotenv from "dotenv";
import mongoose from "mongoose";
import { getAuth } from "../config/auth.js";
import {
  ADMIN_BOOTSTRAP_DATABASE,
  AdminBootstrapError,
  bootstrapAdmin,
} from "../modules/admin/admin-bootstrap.service.js";

const requestedEmail = process.env.KRISHIHAAT_ADMIN_EMAIL;
const requestedPassword = process.env.KRISHIHAAT_ADMIN_PASSWORD;

dotenv.config();

const failSafely = (error: unknown): void => {
  const message =
    error instanceof AdminBootstrapError
      ? error.message
      : "Admin bootstrap failed. Check the bootstrap audit record and verify the database state before retrying.";
  console.error(JSON.stringify({ event: "admin_bootstrap_process_failed", message }));
  process.exitCode = 1;
};

const run = async (): Promise<void> => {
  if (process.env.NODE_ENV === "production") {
    throw new AdminBootstrapError(
      "Admin bootstrap is disabled when NODE_ENV is production.",
      "PRODUCTION_ENVIRONMENT",
    );
  }

  if (!requestedEmail || !requestedPassword) {
    throw new AdminBootstrapError(
      "Set KRISHIHAAT_ADMIN_EMAIL and KRISHIHAAT_ADMIN_PASSWORD in the process environment; credentials are not read from .env files.",
      "MISSING_CREDENTIALS",
    );
  }

  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new AdminBootstrapError(
      "MONGODB_URI is required to run the admin bootstrap.",
      "MISSING_MONGODB_URI",
    );
  }

  let uriDatabaseName: string;
  try {
    uriDatabaseName = decodeURIComponent(new URL(uri).pathname.replace(/^\/+/, ""));
  } catch {
    throw new AdminBootstrapError(
      "MONGODB_URI must contain a valid database name.",
      "INVALID_MONGODB_URI",
    );
  }

  if (uriDatabaseName !== ADMIN_BOOTSTRAP_DATABASE) {
    throw new AdminBootstrapError(
      `MONGODB_URI must target exactly ${ADMIN_BOOTSTRAP_DATABASE}.`,
      "UNSAFE_DATABASE",
    );
  }

  await mongoose.connect(uri, { autoIndex: false });
  const db = mongoose.connection.db;
  if (!db || db.databaseName !== ADMIN_BOOTSTRAP_DATABASE) {
    throw new AdminBootstrapError(
      `Connected database must be exactly ${ADMIN_BOOTSTRAP_DATABASE}.`,
      "UNSAFE_DATABASE",
    );
  }

  const result = await bootstrapAdmin({
    db,
    email: requestedEmail,
    password: requestedPassword,
    nodeEnv: process.env.NODE_ENV,
    createAccount: async ({ email, password }) => {
      const response = await getAuth().api.signUpEmail({
        body: {
          name: "KrishiHaat Administrator",
          email,
          password,
        },
      });
      return { id: response.user.id };
    },
  });

  console.info(
    JSON.stringify({
      event: "admin_bootstrap_process_completed",
      databaseName: db.databaseName,
      email: result.email,
      userId: result.userId,
    }),
  );
};

try {
  await run();
} catch (error) {
  failSafely(error);
} finally {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
