import { ObjectId, type Db } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_BOOTSTRAP_DATABASE,
  bootstrapAdmin,
} from "./admin-bootstrap.service.js";

const USER_ID = new ObjectId("507f1f77bcf86cd799439011");

const makeDatabase = (databaseName = ADMIN_BOOTSTRAP_DATABASE) => {
  const users = {
    findOne: vi.fn(),
    updateOne: vi.fn(),
  };
  const runs = {
    insertOne: vi.fn(),
    updateOne: vi.fn(),
  };
  const audits = {
    insertOne: vi.fn(),
  };
  const collections = { users, admin_bootstrap_runs: runs, admin_bootstrap_audit: audits };
  const db = {
    databaseName,
    collection: vi.fn((name: keyof typeof collections) => collections[name]),
  } as unknown as Db;

  return { db, users, runs, audits };
};

const makeOptions = (database = makeDatabase()) => {
  const createAccount = vi.fn().mockResolvedValue({ id: USER_ID.toHexString() });
  const log = vi.fn();
  database.users.findOne.mockImplementation(async (filter: Record<string, unknown>) => {
    if (filter.role === "admin") return null;
    if (filter._id) {
      return { _id: USER_ID, email: "admin@example.com", role: "user" };
    }
    if (filter.email) return null;
    return null;
  });
  database.users.updateOne.mockResolvedValue({ matchedCount: 1 });
  database.runs.insertOne.mockResolvedValue({ acknowledged: true });
  database.runs.updateOne.mockResolvedValue({ matchedCount: 1 });
  database.audits.insertOne.mockResolvedValue({ acknowledged: true });

  return {
    ...database,
    createAccount,
    log,
    options: {
      db: database.db,
      email: " Admin@Example.com ",
      password: "secure-test-password",
      nodeEnv: "test",
      createAccount,
      log,
    },
  };
};

describe("admin bootstrap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refuses a database other than krishihaat_auth_test before querying or writing", async () => {
    const setup = makeOptions(makeDatabase("krishihaat"));

    await expect(bootstrapAdmin(setup.options)).rejects.toMatchObject({
      code: "UNSAFE_DATABASE",
    });

    expect(setup.db.collection).not.toHaveBeenCalled();
    expect(setup.createAccount).not.toHaveBeenCalled();
  });

  it("refuses to run in production even when the database name matches", async () => {
    const setup = makeOptions();

    await expect(
      bootstrapAdmin({ ...setup.options, nodeEnv: "production" }),
    ).rejects.toMatchObject({ code: "PRODUCTION_ENVIRONMENT" });

    expect(setup.db.collection).not.toHaveBeenCalled();
    expect(setup.createAccount).not.toHaveBeenCalled();
  });

  it("refuses when an admin already exists and does not create an account", async () => {
    const setup = makeOptions();
    setup.users.findOne.mockResolvedValueOnce({ _id: USER_ID });

    await expect(bootstrapAdmin(setup.options)).rejects.toMatchObject({
      code: "ADMIN_ALREADY_EXISTS",
    });

    expect(setup.createAccount).not.toHaveBeenCalled();
    expect(setup.runs.insertOne).not.toHaveBeenCalled();
    expect(setup.audits.insertOne).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "refused",
        reason: "admin_already_exists",
        email: "admin@example.com",
      }),
    );
  });

  it("refuses an already-used email rather than changing an existing user", async () => {
    const setup = makeOptions();
    setup.users.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ _id: USER_ID });

    await expect(bootstrapAdmin(setup.options)).rejects.toMatchObject({
      code: "EMAIL_ALREADY_EXISTS",
    });

    expect(setup.createAccount).not.toHaveBeenCalled();
    expect(setup.users.updateOne).not.toHaveBeenCalled();
    expect(setup.runs.insertOne).not.toHaveBeenCalled();
  });

  it("rechecks for an admin after acquiring the one-time lock", async () => {
    const setup = makeOptions();
    setup.users.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ _id: USER_ID });

    await expect(bootstrapAdmin(setup.options)).rejects.toMatchObject({
      code: "ADMIN_ALREADY_EXISTS",
    });

    expect(setup.createAccount).not.toHaveBeenCalled();
    expect(setup.runs.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ status: "started" }),
      expect.objectContaining({
        $set: expect.objectContaining({ status: "refused" }),
      }),
    );
  });

  it("blocks a second run using the persistent one-time lock", async () => {
    const setup = makeOptions();
    setup.runs.insertOne.mockRejectedValue({ code: 11000 });

    await expect(bootstrapAdmin(setup.options)).rejects.toMatchObject({
      code: "BOOTSTRAP_ALREADY_USED",
    });

    expect(setup.createAccount).not.toHaveBeenCalled();
    expect(setup.audits.insertOne).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "refused",
        reason: "bootstrap_already_used",
      }),
    );
  });

  it("creates through the injected BetterAuth account creator and promotes only that new user", async () => {
    const setup = makeOptions();

    await expect(bootstrapAdmin(setup.options)).resolves.toEqual({
      email: "admin@example.com",
      userId: USER_ID.toHexString(),
    });

    expect(setup.createAccount).toHaveBeenCalledWith({
      email: "admin@example.com",
      password: "secure-test-password",
    });
    expect(setup.users.updateOne).toHaveBeenCalledWith(
      {
        _id: USER_ID,
        email: "admin@example.com",
        role: "user",
      },
      {
        $set: {
          role: "admin",
          updatedAt: expect.any(Date),
        },
      },
    );
    expect(setup.runs.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ status: "started" }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: "completed",
          userId: USER_ID.toHexString(),
        }),
      }),
    );
    for (const [auditEvent] of setup.audits.insertOne.mock.calls) {
      expect(auditEvent).not.toHaveProperty("password");
      expect(auditEvent).not.toHaveProperty("token");
    }
  });
});
