import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { connectDB } = vi.hoisted(() => ({
  connectDB: vi.fn(),
}));

vi.mock("./config/db.js", () => ({
  default: connectDB,
}));

vi.mock("./modules/orders/order-expiry.service.js", () => ({
  startPendingOrderExpiry: vi.fn(),
}));

import { app, startServer } from "./server.js";

describe("server startup", () => {
  const originalSecret = process.env.BETTER_AUTH_SECRET;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalGatewayUrls = {
    api: process.env.SSLCOMMERZ_API_URL,
    validation: process.env.SSLCOMMERZ_VALIDATION_URL,
    query: process.env.SSLCOMMERZ_QUERY_URL,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = "test";
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.BETTER_AUTH_SECRET;
    } else {
      process.env.BETTER_AUTH_SECRET = originalSecret;
    }
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    if (originalGatewayUrls.api === undefined) {
      delete process.env.SSLCOMMERZ_API_URL;
    } else {
      process.env.SSLCOMMERZ_API_URL = originalGatewayUrls.api;
    }
    if (originalGatewayUrls.validation === undefined) {
      delete process.env.SSLCOMMERZ_VALIDATION_URL;
    } else {
      process.env.SSLCOMMERZ_VALIDATION_URL = originalGatewayUrls.validation;
    }
    if (originalGatewayUrls.query === undefined) {
      delete process.env.SSLCOMMERZ_QUERY_URL;
    } else {
      process.env.SSLCOMMERZ_QUERY_URL = originalGatewayUrls.query;
    }
  });

  it("fails before connecting or listening when the auth secret is invalid", async () => {
    delete process.env.BETTER_AUTH_SECRET;
    const listen = vi.spyOn(app, "listen");

    await expect(startServer()).rejects.toThrow(
      "BETTER_AUTH_SECRET must be set to a secret of at least 32 characters",
    );

    expect(connectDB).not.toHaveBeenCalled();
    expect(listen).not.toHaveBeenCalled();
    listen.mockRestore();
  });

  it("fails before connecting when production gateway URLs are absent", async () => {
    process.env.NODE_ENV = "production";
    process.env.BETTER_AUTH_SECRET = "a".repeat(32);
    delete process.env.SSLCOMMERZ_API_URL;
    delete process.env.SSLCOMMERZ_VALIDATION_URL;
    delete process.env.SSLCOMMERZ_QUERY_URL;

    await expect(startServer()).rejects.toThrow(
      "SSLCOMMERZ_API_URL is required in production",
    );

    expect(connectDB).not.toHaveBeenCalled();
  });
});
