import { isRole, type Role } from "../../auth/roles.js";
import { AdminError } from "./admin.errors.js";

export type AdminUserQuery = {
  page: number;
  limit: number;
  role?: Role;
  search?: string;
};

export type AdminCategoryUpdateInput = {
  displayName?: string;
  isActive?: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function fail(message: string): never {
  throw new AdminError(400, message, "INVALID_ADMIN_INPUT");
}

export const parseAdminUserId = (value: unknown): string => {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{24}$/.test(value)) {
    fail("Invalid user id");
  }

  return value;
};

const readPositiveInteger = (
  value: unknown,
  field: string,
  fallback: number,
  maximum: number,
): number => {
  if (value === undefined) {
    return fallback;
  }

  if (
    typeof value !== "string" ||
    !/^[1-9]\d*$/.test(value) ||
    Number(value) > maximum
  ) {
    fail(`${field} must be a positive integer no greater than ${maximum}`);
  }

  return Number(value);
};

export const parseAdminUserQuery = (value: unknown): AdminUserQuery => {
  if (!isRecord(value)) {
    fail("Query parameters must be an object");
  }

  const query: AdminUserQuery = {
    page: readPositiveInteger(value.page, "page", 1, Number.MAX_SAFE_INTEGER),
    limit: readPositiveInteger(value.limit, "limit", 25, 100),
  };

  if (value.role !== undefined) {
    if (!isRole(value.role)) {
      fail("role must be one of: user, operator, admin");
    }

    query.role = value.role;
  }

  if (value.search !== undefined) {
    if (typeof value.search !== "string") {
      fail("search must be a string");
    }

    const search = value.search.trim();

    if (search.length > 100) {
      fail("search cannot exceed 100 characters");
    }

    if (search) {
      query.search = search;
    }
  }

  return query;
};

export const parseUserRoleInput = (body: unknown): "user" | "operator" => {
  if (!isRecord(body) || Object.keys(body).length !== 1 || !("role" in body)) {
    fail("Request body must contain only a role");
  }

  if (body.role !== "user" && body.role !== "operator") {
    fail("role must be user or operator");
  }

  return body.role;
};

export const parseOperatorVerificationInput = (body: unknown): boolean => {
  if (
    !isRecord(body) ||
    Object.keys(body).length !== 1 ||
    !("isVerified" in body) ||
    typeof body.isVerified !== "boolean"
  ) {
    fail("Request body must contain only a boolean isVerified value");
  }

  return body.isVerified;
};

export const parseCategoryKey = (value: unknown): string => {
  if (
    typeof value !== "string" ||
    value.length > 120 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  ) {
    fail("Invalid category key");
  }

  return value;
};

const readCategoryDisplayName = (value: unknown): string => {
  if (typeof value !== "string") {
    fail("displayName is required and must be a string");
  }

  const displayName = value.trim();
  if (!displayName || displayName.length > 120) {
    fail("displayName must contain 1 to 120 characters");
  }

  return displayName;
};

export const parseCreateCategoryInput = (body: unknown): string => {
  if (
    !isRecord(body) ||
    Object.keys(body).length !== 1 ||
    !("displayName" in body)
  ) {
    fail("Request body must contain only displayName");
  }

  return readCategoryDisplayName(body.displayName);
};

export const parseUpdateCategoryInput = (
  body: unknown,
): AdminCategoryUpdateInput => {
  if (!isRecord(body)) {
    fail("Request body must be an object");
  }

  const changes: AdminCategoryUpdateInput = {};
  if ("displayName" in body) {
    changes.displayName = readCategoryDisplayName(body.displayName);
  }
  if ("isActive" in body) {
    if (typeof body.isActive !== "boolean") {
      fail("isActive must be a boolean");
    }
    changes.isActive = body.isActive;
  }
  if (Object.keys(body).length === 0 || Object.keys(changes).length === 0) {
    fail("At least one category field is required");
  }
  if (
    Object.keys(body).some(
      (field) => field !== "displayName" && field !== "isActive",
    )
  ) {
    fail("Only displayName and isActive can be updated");
  }

  return changes;
};
