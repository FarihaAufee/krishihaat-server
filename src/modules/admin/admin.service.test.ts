import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getUserById,
  listUsers,
  setOperatorVerification,
  setUserRole,
} from "./admin.service.js";

const { usersCollection, batchesCollection } = vi.hoisted(() => ({
  usersCollection: {
    find: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
    countDocuments: vi.fn(),
  },
  batchesCollection: {
    findOne: vi.fn(),
  },
}));

vi.mock("../../config/db.js", () => ({
  getMongoConnection: () => ({
    db: {
      collection: (name: string) =>
        name === "users" ? usersCollection : batchesCollection,
    },
    client: {},
  }),
}));

const userId = new ObjectId("507f1f77bcf86cd799439011");

const baseOperator = {
  _id: userId,
  name: "Farm Operator",
  email: "operator@example.com",
  role: "operator",
  isVerified: true,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  password: "test-only-password-placeholder",
};

let operator = { ...baseOperator };

const createFindChain = (items: unknown[]) => {
  const chain = {
    sort: vi.fn(),
    skip: vi.fn(),
    limit: vi.fn(),
    toArray: vi.fn().mockResolvedValue(items),
  };
  chain.sort.mockReturnValue(chain);
  chain.skip.mockReturnValue(chain);
  chain.limit.mockReturnValue(chain);
  return chain;
};

describe("admin user service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    operator = { ...baseOperator };
    usersCollection.findOne.mockImplementation(
      (filter: Record<string, unknown>) => {
        const id = filter._id as ObjectId | undefined;
        if (!id || id.toString() !== userId.toString()) {
          return Promise.resolve(null);
        }
        if (filter.role && filter.role !== operator.role) {
          return Promise.resolve(null);
        }
        return Promise.resolve({ ...operator });
      },
    );
  });

  it("lists only projected user data with pagination and optional filters", async () => {
    usersCollection.find.mockReturnValue(createFindChain([operator]));
    usersCollection.countDocuments.mockResolvedValue(1);

    const result = await listUsers({
      page: 2,
      limit: 10,
      role: "operator",
      search: "operator@example.com",
    });

    expect(usersCollection.find).toHaveBeenCalledWith(
      {
        role: "operator",
        $or: [
          { name: /operator@example\.com/i },
          { email: /operator@example\.com/i },
        ],
      },
      { projection: expect.objectContaining({ email: 1, role: 1 }) },
    );
    expect(result).toMatchObject({
      total: 1,
      page: 2,
      limit: 10,
      pages: 1,
      users: [{ id: userId.toString(), role: "operator", isVerified: true }],
    });
    expect(result.users[0]).not.toHaveProperty("password");
  });

  it("only updates verification for an operator account", async () => {
    usersCollection.updateOne.mockImplementation(
      (_filter: unknown, update: { $set: { isVerified: boolean } }) => {
        operator.isVerified = update.$set.isVerified;
        return Promise.resolve({ matchedCount: 1 });
      },
    );

    await expect(setOperatorVerification(userId.toString(), false)).resolves
      .toMatchObject({
        id: userId.toString(),
        role: "operator",
        isVerified: false,
      });

    expect(usersCollection.updateOne).toHaveBeenCalledWith(
      { _id: userId, role: "operator" },
      { $set: { isVerified: false, updatedAt: expect.any(Date) } },
    );
  });

  it("prevents demoting operators with assigned batches", async () => {
    batchesCollection.findOne.mockResolvedValue({ _id: new ObjectId() });

    await expect(setUserRole(userId.toString(), "user")).rejects.toMatchObject({
      status: 409,
      code: "OPERATOR_HAS_ASSIGNED_BATCHES",
    });

    expect(usersCollection.updateOne).not.toHaveBeenCalled();
  });

  it("protects admin roles and refuses verification updates for non-operators", async () => {
    usersCollection.findOne.mockImplementationOnce(() =>
      Promise.resolve({ ...operator, role: "admin" }),
    );
    await expect(setUserRole(userId.toString(), "user")).rejects.toMatchObject({
      status: 403,
      code: "ADMIN_ROLE_PROTECTED",
    });

    usersCollection.updateOne.mockResolvedValue({ matchedCount: 0 });
    usersCollection.findOne.mockImplementationOnce(() =>
      Promise.resolve({ _id: userId }),
    );
    await expect(
      setOperatorVerification(userId.toString(), true),
    ).rejects.toMatchObject({
      status: 409,
      code: "USER_NOT_OPERATOR",
    });
  });

  it("promotes a user to operator without allowing admin promotion", async () => {
    operator.role = "user";
    usersCollection.updateOne.mockImplementation(
      (_filter: unknown, update: { $set: { role: string } }) => {
        operator.role = update.$set.role;
        return Promise.resolve({ matchedCount: 1 });
      },
    );

    await expect(
      setUserRole(userId.toString(), "operator"),
    ).resolves.toMatchObject({
      role: "operator",
    });

    expect(usersCollection.updateOne).toHaveBeenCalledWith(
      { _id: userId, role: "user" },
      expect.objectContaining({
        $set: expect.objectContaining({ role: "operator" }),
      }),
    );
  });

  it("returns not found for missing users", async () => {
    usersCollection.findOne.mockResolvedValue(null);

    await expect(getUserById(userId.toString())).rejects.toMatchObject({
      status: 404,
      code: "USER_NOT_FOUND",
    });
  });
});
