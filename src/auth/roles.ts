export const ROLES = ["user", "operator", "admin"] as const;

export const PUBLIC_REGISTRATION_ROLES = ["user"] as const;

export type Role = (typeof ROLES)[number];

export type PublicRegistrationRole = (typeof PUBLIC_REGISTRATION_ROLES)[number];

export const isRole = (value: unknown): value is Role =>
  typeof value === "string" && (ROLES as readonly string[]).includes(value);

export const isPublicRegistrationRole = (
  value: unknown,
): value is PublicRegistrationRole =>
  typeof value === "string" &&
  (PUBLIC_REGISTRATION_ROLES as readonly string[]).includes(value);

export const isRoleAllowed = (
  role: unknown,
  allowedRoles: readonly Role[],
): role is Role => isRole(role) && allowedRoles.includes(role);
