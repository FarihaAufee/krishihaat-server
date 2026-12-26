import { describe, expect, it } from "vitest";
import {
  parseAdminUserId,
  parseAdminUserQuery,
  parseCreateCategoryInput,
  parseCategoryKey,
  parseOperatorVerificationInput,
  parseUpdateCategoryInput,
  parseUserRoleInput,
} from "./admin.validation.js";

describe("admin validation", () => {
  it("validates pagination, role filters, and bounded search", () => {
    expect(
      parseAdminUserQuery({
        page: "2",
        limit: "50",
        role: "operator",
        search: "  farmer@example.com ",
      }),
    ).toEqual({
      page: 2,
      limit: 50,
      role: "operator",
      search: "farmer@example.com",
    });

    expect(() => parseAdminUserQuery({ limit: "101" })).toThrowError(
      /limit must be a positive integer/,
    );
    expect(() => parseAdminUserQuery({ role: "superuser" })).toThrowError(
      /role must be one of/,
    );
  });

  it("allows role changes only between user and operator", () => {
    expect(parseUserRoleInput({ role: "operator" })).toBe("operator");
    expect(() => parseUserRoleInput({ role: "admin" })).toThrowError(
      /role must be user or operator/,
    );
    expect(() =>
      parseUserRoleInput({ role: "user", isVerified: true }),
    ).toThrowError(/contain only a role/);
  });

  it("requires an explicit boolean for operator verification changes", () => {
    expect(parseOperatorVerificationInput({ isVerified: false })).toBe(false);
    expect(() =>
      parseOperatorVerificationInput({ isVerified: "true" }),
    ).toThrowError(/boolean isVerified/);
    expect(() => parseAdminUserId("not-an-object-id")).toThrowError(
      /Invalid user id/,
    );
  });

  it("validates category keys and CRUD inputs", () => {
    expect(parseCategoryKey("fruit-a1b2c3")).toBe("fruit-a1b2c3");
    expect(() => parseCategoryKey("../fruit")).toThrowError(/category key/);
    expect(parseCreateCategoryInput({ displayName: "  Root Crops " })).toBe(
      "Root Crops",
    );
    expect(parseUpdateCategoryInput({ isActive: false })).toEqual({
      isActive: false,
    });
    expect(() =>
      parseUpdateCategoryInput({ isActive: "false" }),
    ).toThrowError(/isActive must be a boolean/);
  });
});
