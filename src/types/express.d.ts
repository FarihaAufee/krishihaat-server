import type { AuthenticatedUser } from "../auth/identity.js";

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedUser;
      user?: AuthenticatedUser;
    }
  }
}

export {};
