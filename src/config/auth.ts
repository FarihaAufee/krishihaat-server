import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins/jwt";
import { isPublicRegistrationRole } from "../auth/roles.js";
import { getMongoConnection } from "./db.js";
import {
  getBetterAuthSecret,
  getServerUrl,
  getTrustedOrigins,
} from "./env.js";

const createAuth = () => {
  const secret = getBetterAuthSecret();
  const { db, client } = getMongoConnection();
  const baseURL = getServerUrl();
  const isProduction = process.env.NODE_ENV === "production";

  return betterAuth({
    appName: "KrishiHaat",
    secret,
    baseURL,
    trustedOrigins: getTrustedOrigins(),
    database: mongodbAdapter(db, { client }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
    },
    user: {
      modelName: "users",
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "user",
          input: true,
        },
        phone: {
          type: "string",
          required: false,
          defaultValue: "",
          input: true,
        },
        district: {
          type: "string",
          required: false,
          defaultValue: "",
          input: true,
        },
        address: {
          type: "string",
          required: false,
          defaultValue: "",
          input: true,
        },
        farmName: {
          type: "string",
          required: false,
          defaultValue: "",
          input: true,
        },
        isVerified: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
        },
      },
      validateUserInfo: ({ user, source }) => {
        if (
          source.action === "create-user" ||
          source.action === "link-account"
        ) {
          if (
            user.role !== undefined &&
            user.role !== null &&
            !isPublicRegistrationRole(user.role)
          ) {
            return {
              error: "INVALID_REGISTRATION_ROLE",
              errorDescription:
                "Public registration may only create customer accounts.",
            };
          }

          if (user.isVerified === true) {
            return {
              error: "IS_VERIFIED_IS_SERVER_MANAGED",
              errorDescription: "Verification status cannot be set by clients.",
            };
          }
        }
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => ({
            data: {
              ...user,
              role: user.role ?? "user",
              isVerified: false,
            },
          }),
        },
        update: {
          before: async (user) => {
            if ("role" in user || "isVerified" in user) {
              throw new APIError("FORBIDDEN", {
                message: "Role and verification status are server-managed.",
              });
            }
          },
        },
      },
    },
    plugins: [
      jwt({
        jwt: {
          issuer: baseURL,
          audience: baseURL,
          expirationTime: process.env.JWT_EXPIRES_IN?.trim() || "7d",
          definePayload: ({ user }) => ({
            role: user.role ?? "user",
            isVerified: user.isVerified ?? false,
            name: user.name,
            email: user.email,
            farmName: user.farmName ?? "",
          }),
        },
      }),
    ],
    advanced: {
      useSecureCookies: isProduction,
      defaultCookieAttributes: {
        sameSite: isProduction ? "none" : "lax",
        secure: isProduction,
      },
    },
  });
};

type Auth = ReturnType<typeof createAuth>;

let auth: Auth | undefined;

export const getAuth = (): Auth => {
  if (!auth) {
    auth = createAuth();
  }

  return auth;
};
