import { describe, expect, it } from "vitest";
import { isPublicRegistrationRole, isRoleAllowed } from "./roles.js";

describe("auth roles", () => {
  it("allows only the default user role for public registration", () => {
    expect(isPublicRegistrationRole("user")).toBe(true);
    expect(isPublicRegistrationRole("operator")).toBe(false);
    expect(isPublicRegistrationRole("admin")).toBe(false);
    expect(isPublicRegistrationRole("farmer")).toBe(false);
  });

  it("checks role-based access", () => {
    expect(isRoleAllowed("operator", ["operator", "admin"])).toBe(true);
    expect(isRoleAllowed("admin", ["admin"])).toBe(true);
    expect(isRoleAllowed("user", ["operator", "admin"])).toBe(false);
    expect(isRoleAllowed("superuser", ["user"])).toBe(false);
  });
});
