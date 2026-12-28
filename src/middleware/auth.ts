import type { NextFunction, Request, RequestHandler, Response } from "express";
import { ObjectId } from "mongodb";
import type { AuthenticatedUser } from "../auth/identity.js";
import {
  hasRoleCapability,
  isRole,
  isRoleAllowed,
  ROLES,
  type Role,
} from "../auth/roles.js";
import { getAuth } from "../config/auth.js";
import { getMongoConnection } from "../config/db.js";

const getBearerToken = (req: Request): string | null => {
  const header = req.get("authorization");

  if (!header) {
    return null;
  }

  const [scheme, token] = header.split(" ");

  if (scheme?.toLowerCase() !== "bearer" || !token?.trim()) {
    return null;
  }

  return token.trim();
};

const sendUnauthorized = (res: Response): void => {
  res.status(401).json({
    success: false,
    message: "Authentication required",
  });
};

const sendForbidden = (res: Response): void => {
  res.status(403).json({
    success: false,
    message: "You do not have permission to perform this action",
  });
};

const authenticate = async (req: Request): Promise<AuthenticatedUser | null> => {
  const token = getBearerToken(req);

  if (!token) {
    return null;
  }

  const result = await getAuth().api.verifyJWT({
    body: { token },
  });

  const payload = result.payload;

  if (!payload || typeof payload.sub !== "string" || !isRole(payload.role)) {
    return null;
  }

  if (!ObjectId.isValid(payload.sub)) {
    return null;
  }

  const currentUser = await getMongoConnection().db
    .collection("users")
    .findOne(
      { _id: new ObjectId(payload.sub) },
      {
        projection: {
          role: 1,
          isVerified: 1,
          email: 1,
          name: 1,
          farmName: 1,
        },
      },
    );

  if (!currentUser) {
    return null;
  }

  const role = currentUser.role ?? "user";

  if (!isRole(role)) {
    return null;
  }

  const user: AuthenticatedUser = {
    id: payload.sub,
    role,
    isVerified: currentUser.isVerified === true,
    token,
  };

  if (typeof currentUser.email === "string") {
    user.email = currentUser.email;
  }

  if (typeof currentUser.name === "string") {
    user.name = currentUser.name;
  }

  if (typeof currentUser.farmName === "string") {
    user.farmName = currentUser.farmName;
  }

  return user;
};

export const verifyToken: RequestHandler = async (req, res, next: NextFunction) => {
  try {
    const user = await authenticate(req);

    if (!user) {
      sendUnauthorized(res);
      return;
    }

    req.auth = user;
    req.user = user;
    next();
  } catch {
    sendUnauthorized(res);
  }
};

const verifyRole = (allowedRoles: readonly Role[]): RequestHandler => {
  return async (req, res, next: NextFunction) => {
    try {
      const user = req.auth ?? req.user ?? (await authenticate(req));

      if (!user) {
        sendUnauthorized(res);
        return;
      }

      req.auth = user;
      req.user = user;

      if (!isRoleAllowed(user.role, allowedRoles)) {
        sendForbidden(res);
        return;
      }

      next();
    } catch {
      sendUnauthorized(res);
    }
  };
};

export const verifyUser = verifyRole(ROLES);

export const verifyOperator = verifyRole(["operator", "admin"]);

export const verifyAdmin = verifyRole(["admin"]);

export const verifyBuyer = verifyRole(["user"]);

export const verifyVerifiedOperator: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const user = req.user ?? req.auth;

  if (!user) {
    sendUnauthorized(res);
    return;
  }

  if (!hasRoleCapability(user.role, "operator")) {
    sendForbidden(res);
    return;
  }

  if (!user.isVerified) {
    res.status(403).json({
      success: false,
      message: "A verified operator account is required",
    });
    return;
  }

  next();
};
