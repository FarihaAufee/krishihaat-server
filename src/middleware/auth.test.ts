import type { NextFunction, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  verifyAdmin,
  verifyBuyer,
  verifyToken,
  verifyVerifiedOperator,
} from "./auth.js";

const { verifyJWT, usersCollection } = vi.hoisted(() => ({
  verifyJWT: vi.fn(),
  usersCollection: {
    findOne: vi.fn(),
  },
}));

vi.mock("../config/auth.js", () => ({
  getAuth: () => ({
    api: { verifyJWT },
  }),
}));

vi.mock("../config/db.js", () => ({
  getMongoConnection: () => ({
    db: { collection: () => usersCollection },
  }),
}));

type MockResponse = Response & {
  statusCode: number;
  body: unknown;
};

const createRequest = (authorization?: string): Request =>
  ({
    auth: undefined,
    user: undefined,
    get: (name: string) =>
      name.toLowerCase() === "authorization" ? authorization : undefined,
  }) as unknown as Request;

const createResponse = (): MockResponse =>
  ({
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  }) as unknown as MockResponse;

describe("JWT bearer middleware", () => {
  beforeEach(() => {
    verifyJWT.mockReset();
    usersCollection.findOne.mockReset();
    usersCollection.findOne.mockResolvedValue({
      role: "operator",
      email: "operator@example.com",
      name: "Operator",
      isVerified: true,
    });
  });

  it("verifies bearer tokens through the BetterAuth JWT API", async () => {
    verifyJWT.mockResolvedValue({
      payload: {
        sub: "507f1f77bcf86cd799439011",
        aud: "http://localhost:5000",
        role: "operator",
        email: "operator@example.com",
        name: "Operator",
        isVerified: true,
      },
    });

    const req = createRequest("Bearer jwt-token");
    const res = createResponse();
    const next = vi.fn();

    await verifyToken(req, res, next as NextFunction);

    expect(verifyJWT).toHaveBeenCalledTimes(1);
    expect(verifyJWT).toHaveBeenCalledWith({ body: { token: "jwt-token" } });
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.auth).toEqual({
      id: "507f1f77bcf86cd799439011",
      role: "operator",
      email: "operator@example.com",
      name: "Operator",
      isVerified: true,
      token: "jwt-token",
    });
  });

  it("rejects requests without a bearer token", async () => {
    const req = createRequest();
    const res = createResponse();
    const next = vi.fn();

    await verifyToken(req, res, next as NextFunction);

    expect(verifyJWT).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it("does not accept opaque session tokens as verified JWTs", async () => {
    verifyJWT.mockResolvedValue({ payload: null });

    const req = createRequest("Bearer opaque-session-token");
    const res = createResponse();
    const next = vi.fn();

    await verifyToken(req, res, next as NextFunction);

    expect(verifyJWT).toHaveBeenCalledWith({
      body: { token: "opaque-session-token" },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it("rejects JWT payloads with invalid roles", async () => {
    verifyJWT.mockResolvedValue({
      payload: {
        sub: "507f1f77bcf86cd799439011",
        aud: "http://localhost:5000",
        role: "superuser",
      },
    });

    const req = createRequest("Bearer jwt-token");
    const res = createResponse();
    const next = vi.fn();

    await verifyToken(req, res, next as NextFunction);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it("enforces roles from current user records", async () => {
    verifyJWT.mockResolvedValue({
      payload: {
        sub: "507f1f77bcf86cd799439011",
        aud: "http://localhost:5000",
        role: "operator",
      },
    });

    const req = createRequest("Bearer jwt-token");
    const res = createResponse();
    const next = vi.fn();

    await verifyAdmin(req, res, next as NextFunction);

    expect(verifyJWT).toHaveBeenCalledWith({ body: { token: "jwt-token" } });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it("exposes JWT identity as req.user", async () => {
    verifyJWT.mockResolvedValue({
      payload: {
        sub: "507f1f77bcf86cd799439012",
        role: "operator",
        email: "operator@example.com",
        name: "Operator One",
        farmName: "Green Farm",
        isVerified: true,
      },
    });

    usersCollection.findOne.mockResolvedValueOnce({
      role: "operator",
      email: "operator@example.com",
      name: "Operator One",
      farmName: "Green Farm",
      isVerified: true,
    });

    const req = createRequest("Bearer jwt-token");
    const res = createResponse();
    const next = vi.fn();

    await verifyToken(req, res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toEqual({
      id: "507f1f77bcf86cd799439012",
      role: "operator",
      email: "operator@example.com",
      name: "Operator One",
      farmName: "Green Farm",
      isVerified: true,
      token: "jwt-token",
    });

    expect(req.auth).toEqual(req.user);
  });

  it("uses the current database role and verification status instead of stale JWT claims", async () => {
    verifyJWT.mockResolvedValue({
      payload: {
        sub: "507f1f77bcf86cd799439014",
        role: "operator",
        email: "stale@example.com",
        isVerified: true,
      },
    });
    usersCollection.findOne.mockResolvedValueOnce({
      role: "user",
      email: "current@example.com",
      isVerified: false,
    });

    const req = createRequest("Bearer jwt-token");
    const res = createResponse();
    const next = vi.fn();

    await verifyToken(req, res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toMatchObject({
      role: "user",
      email: "current@example.com",
      isVerified: false,
    });
  });

  it("allows only verified operators through the operator guard", async () => {
    const verifiedReq = createRequest("Bearer verified-operator-token");
    const verifiedRes = createResponse();
    const verifiedNext = vi.fn();
    verifiedReq.user = {
      id: "operator-1",
      role: "operator",
      isVerified: true,
      token: "verified-operator-token",
    };

    await verifyVerifiedOperator(
      verifiedReq,
      verifiedRes,
      verifiedNext as NextFunction,
    );

    expect(verifiedNext).toHaveBeenCalledTimes(1);
    expect(verifiedRes.statusCode).toBe(200);

    const unverifiedReq = createRequest("Bearer jwt-token");
    const unverifiedRes = createResponse();
    const unverifiedNext = vi.fn();
    unverifiedReq.user = {
      id: "operator-1",
      role: "operator",
      isVerified: false,
      token: "jwt-token",
    };

    await verifyVerifiedOperator(
      unverifiedReq,
      unverifiedRes,
      unverifiedNext as NextFunction,
    );

    expect(unverifiedNext).not.toHaveBeenCalled();
    expect(unverifiedRes.statusCode).toBe(403);

    const adminReq = createRequest("Bearer admin-token");
    const adminRes = createResponse();
    const adminNext = vi.fn();
    adminReq.user = {
      id: "admin-1",
      role: "admin",
      isVerified: true,
      token: "admin-token",
    };

    await verifyVerifiedOperator(adminReq, adminRes, adminNext as NextFunction);

    expect(adminNext).not.toHaveBeenCalled();
    expect(adminRes.statusCode).toBe(403);
  });

  it("allows users and operators through the buyer guard", async () => {
    const buyerReq = createRequest("Bearer buyer-token");
    const buyerRes = createResponse();
    const buyerNext = vi.fn();
    buyerReq.user = {
      id: "user-1",
      role: "user",
      isVerified: true,
      token: "buyer-token",
    };

    await verifyBuyer(buyerReq, buyerRes, buyerNext as NextFunction);

    expect(buyerNext).toHaveBeenCalledTimes(1);
    expect(buyerRes.statusCode).toBe(200);

    const operatorReq = createRequest("Bearer operator-token");
    const operatorRes = createResponse();
    const operatorNext = vi.fn();
    operatorReq.user = {
      id: "operator-1",
      role: "operator",
      isVerified: true,
      token: "operator-token",
    };

    await verifyBuyer(operatorReq, operatorRes, operatorNext as NextFunction);

    expect(operatorNext).toHaveBeenCalledTimes(1);
    expect(operatorRes.statusCode).toBe(200);
  });
});
