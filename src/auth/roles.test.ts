import { describe, expect, it } from "vitest";
import {
  hasRoleCapability,
  isPublicRegistrationRole,
  isRoleAllowed,
} from "./roles.js";

describe("auth roles", () => {
  it("allows only the default user role for public registration", () => {
    expect(isPublicRegistrationRole("user")).toBe(true);
    expect(isPublicRegistrationRole("operator")).toBe(false);
    expect(isPublicRegistrationRole("admin")).toBe(false);
    expect(isPublicRegistrationRole("farmer")).toBe(false);
  });

  it("grants operators both buyer and seller capabilities while keeping admins separate", () => {
    expect(hasRoleCapability("user", "user")).toBe(true);
    expect(hasRoleCapability("user", "operator")).toBe(false);
    expect(hasRoleCapability("operator", "user")).toBe(true);
    expect(hasRoleCapability("operator", "operator")).toBe(true);
    expect(hasRoleCapability("admin", "user")).toBe(false);
    expect(hasRoleCapability("admin", "operator")).toBe(false);
    expect(hasRoleCapability("admin", "admin")).toBe(true);
  });

  it("checks access against capabilities", () => {
    expect(isRoleAllowed("operator", ["operator", "admin"])).toBe(true);
    expect(isRoleAllowed("admin", ["admin"])).toBe(true);
    expect(isRoleAllowed("operator", ["user"])).toBe(true);
    expect(isRoleAllowed("user", ["operator", "admin"])).toBe(false);
    expect(isRoleAllowed("superuser", ["user"])).toBe(false);
  });
});
