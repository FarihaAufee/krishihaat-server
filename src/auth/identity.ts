import type { Role } from "./roles.js";

export interface AuthenticatedUser {
  id: string;
  role: Role;
  email?: string;
  name?: string;
  farmName?: string;
  isVerified: boolean;
  token: string;
}
