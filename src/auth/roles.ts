export const ROLES = ["user", "operator", "admin"] as const;

export const PUBLIC_REGISTRATION_ROLES = ["user"] as const;

export type Role = (typeof ROLES)[number];

export type PublicRegistrationRole = (typeof PUBLIC_REGISTRATION_ROLES)[number];

const ROLE_CAPABILITIES: Record<Role, readonly Role[]> = {
  user: ["user"],
  operator: ["user", "operator"],
  admin: ["admin"],
};

export const isRole = (value: unknown): value is Role =>
  typeof value === "string" && (ROLES as readonly string[]).includes(value);

export const hasRoleCapability = (
  role: unknown,
  capability: Role,
): boolean => isRole(role) && ROLE_CAPABILITIES[role].includes(capability);

export const isPublicRegistrationRole = (
  value: unknown,
): value is PublicRegistrationRole =>
  typeof value === "string" &&
  (PUBLIC_REGISTRATION_ROLES as readonly string[]).includes(value);

export const isRoleAllowed = (
  role: unknown,
  allowedRoles: readonly Role[],
): boolean =>
  isRole(role) &&
  allowedRoles.some((allowedRole) =>
    ROLE_CAPABILITIES[role].includes(allowedRole),
  );
