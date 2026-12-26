import { ObjectId, type Document } from "mongodb";
import { getMongoConnection } from "../../config/db.js";
import { AdminError } from "./admin.errors.js";
import {
  createCategoryEntry,
  listCategoryEntries,
  updateCategoryEntry,
  type CropCategoryEntry,
} from "../crops/category-catalog.service.js";
import {
  parseCategoryKey,
  parseAdminUserId,
  type AdminCategoryUpdateInput,
  type AdminUserQuery,
} from "./admin.validation.js";

type UserDocument = Document & {
  _id: ObjectId;
  name?: string;
  email?: string;
  emailVerified?: boolean;
  image?: string;
  role?: string;
  phone?: string;
  district?: string;
  address?: string;
  farmName?: string;
  isVerified?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
};

export type AdminUserResponse = {
  id: string;
  name?: string;
  email?: string;
  emailVerified?: boolean;
  image?: string;
  role: string;
  phone?: string;
  district?: string;
  address?: string;
  farmName?: string;
  isVerified: boolean;
  createdAt?: Date;
  updatedAt?: Date;
};

export type AdminUserListResponse = {
  users: AdminUserResponse[];
  total: number;
  page: number;
  limit: number;
  pages: number;
};

export const listCategories = async (): Promise<CropCategoryEntry[]> =>
  listCategoryEntries();

export const createCategory = async (
  displayName: string,
): Promise<CropCategoryEntry> => createCategoryEntry(displayName);

export const updateCategory = async (
  value: unknown,
  changes: AdminCategoryUpdateInput,
): Promise<CropCategoryEntry> => {
  const key = parseCategoryKey(value);
  const category = await updateCategoryEntry(key, changes);
  if (!category) {
    throw new AdminError(404, "Category not found", "CATEGORY_NOT_FOUND");
  }

  return category;
};

export const deactivateCategory = async (
  value: unknown,
): Promise<CropCategoryEntry> =>
  updateCategory(value, { isActive: false });

const USER_PROJECTION = {
  name: 1,
  email: 1,
  emailVerified: 1,
  image: 1,
  role: 1,
  phone: 1,
  district: 1,
  address: 1,
  farmName: 1,
  isVerified: 1,
  createdAt: 1,
  updatedAt: 1,
} as const;

const toUserResponse = (user: UserDocument): AdminUserResponse => {
  const response: AdminUserResponse = {
    id: user._id.toString(),
    role: user.role ?? "user",
    isVerified: user.isVerified === true,
  };

  if (user.name !== undefined) response.name = user.name;
  if (user.email !== undefined) response.email = user.email;
  if (user.emailVerified !== undefined) {
    response.emailVerified = user.emailVerified;
  }
  if (user.image !== undefined) response.image = user.image;
  if (user.phone !== undefined) response.phone = user.phone;
  if (user.district !== undefined) response.district = user.district;
  if (user.address !== undefined) response.address = user.address;
  if (user.farmName !== undefined) response.farmName = user.farmName;
  if (user.createdAt !== undefined) response.createdAt = user.createdAt;
  if (user.updatedAt !== undefined) response.updatedAt = user.updatedAt;

  return response;
};

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getUsersCollection = () =>
  getMongoConnection().db.collection<UserDocument>("users");

function userNotFound(): never {
  throw new AdminError(404, "User not found", "USER_NOT_FOUND");
}

export const listUsers = async (
  query: AdminUserQuery,
): Promise<AdminUserListResponse> => {
  const filter: Record<string, unknown> = {};

  if (query.role) {
    filter.role = query.role;
  }

  if (query.search) {
    const search = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [{ name: search }, { email: search }];
  }

  const usersCollection = getUsersCollection();
  const [users, total] = await Promise.all([
    usersCollection
      .find(filter, { projection: USER_PROJECTION })
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .toArray(),
    usersCollection.countDocuments(filter),
  ]);

  return {
    users: users.map(toUserResponse),
    total,
    page: query.page,
    limit: query.limit,
    pages: Math.ceil(total / query.limit),
  };
};

export const getUserById = async (
  value: unknown,
): Promise<AdminUserResponse> => {
  const userId = parseAdminUserId(value);
  const user = await getUsersCollection().findOne(
    { _id: new ObjectId(userId) },
    { projection: USER_PROJECTION },
  );

  if (!user) {
    userNotFound();
  }

  return toUserResponse(user);
};

export const setOperatorVerification = async (
  value: unknown,
  isVerified: boolean,
): Promise<AdminUserResponse> => {
  const userId = parseAdminUserId(value);
  const users = getUsersCollection();
  const result = await users.updateOne(
    { _id: new ObjectId(userId), role: "operator" },
    { $set: { isVerified, updatedAt: new Date() } },
  );

  if (result.matchedCount === 0) {
    const existing = await users.findOne(
      { _id: new ObjectId(userId) },
      { projection: { _id: 1 } },
    );

    if (!existing) {
      userNotFound();
    }

    throw new AdminError(
      409,
      "Verification status can only be changed for operator accounts",
      "USER_NOT_OPERATOR",
    );
  }

  return getUserById(userId);
};

export const setUserRole = async (
  value: unknown,
  role: "user" | "operator",
): Promise<AdminUserResponse> => {
  const userId = parseAdminUserId(value);
  const users = getUsersCollection();
  const user = await users.findOne(
    { _id: new ObjectId(userId) },
    { projection: USER_PROJECTION },
  );

  if (!user) {
    userNotFound();
  }

  if (user.role === "admin") {
    throw new AdminError(
      403,
      "Administrator roles cannot be changed through this endpoint",
      "ADMIN_ROLE_PROTECTED",
    );
  }

  if (user.role !== "user" && user.role !== "operator") {
    throw new AdminError(409, "User has an unsupported role", "INVALID_USER_ROLE");
  }

  if (user.role === role) {
    return toUserResponse(user);
  }

  if (user.role === "operator" && role === "user" && user.email) {
    const assignedBatch = await getMongoConnection().db
      .collection("batches")
      .findOne({ operatorEmail: user.email.trim().toLowerCase() }, {
        projection: { _id: 1 },
      });

    if (assignedBatch) {
      throw new AdminError(
        409,
        "Cannot change an operator with assigned batches to a user",
        "OPERATOR_HAS_ASSIGNED_BATCHES",
      );
    }
  }

  const result = await users.updateOne(
    { _id: new ObjectId(userId), role: user.role },
    {
      $set: {
        role,
        updatedAt: new Date(),
        ...(user.role === "operator" && role === "user"
          ? { isVerified: false }
          : {}),
      },
    },
  );

  if (result.matchedCount === 0) {
    throw new AdminError(
      409,
      "User role changed during this request; retry with the latest user data",
      "USER_ROLE_CHANGED",
    );
  }

  return getUserById(userId);
};
