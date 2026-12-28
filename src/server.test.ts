import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import vercelHandler, { config as vercelConfig } from "../api/index.js";

const { connectDB } = vi.hoisted(() => ({
  connectDB: vi.fn(),
}));

vi.mock("./config/db.js", () => ({
  default: connectDB,
}));

vi.mock("./modules/orders/order-expiry.service.js", () => ({
  startPendingOrderExpiry: vi.fn(),
}));

import { app, initializeServer, startServer } from "./server.js";

describe("server startup", () => {
  const originalSecret = process.env.BETTER_AUTH_SECRET;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalStripeConfig = {
    secretKey: process.env.STRIPE_SECRET_KEY,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = "test";
  });

  it("exports a default Express handler to Vercel without pre-parsing request bodies", () => {
    expect(typeof vercelHandler).toBe("function");
    expect(vercelConfig.api.bodyParser).toBe(false);
  });

  it("configures Vercel with only api/index.ts and selects Node.js 22 via engines", () => {
    const vercelConfigFile = JSON.parse(
      readFileSync(resolve(process.cwd(), "vercel.json"), "utf8"),
    ) as {
      framework: unknown;
      outputDirectory: string;
      functions?: Record<string, unknown>;
      rewrites: Array<{ source: string; destination: string }>;
    };
    const packageFile = JSON.parse(
      readFileSync(resolve(process.cwd(), "package.json"), "utf8"),
    ) as {
      engines: { node: string };
    };

    expect(vercelConfigFile.framework).toBeNull();
    expect(vercelConfigFile.outputDirectory).toBe("public");
    expect(vercelConfigFile.functions).toBeUndefined();
    expect(vercelConfigFile.rewrites).toEqual([
      { source: "/(.*)", destination: "/api" },
    ]);
    expect(packageFile.engines.node).toBe("22.x");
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
    if (originalStripeConfig.secretKey === undefined) {
      delete process.env.STRIPE_SECRET_KEY;
    } else {
      process.env.STRIPE_SECRET_KEY = originalStripeConfig.secretKey;
    }
    if (originalStripeConfig.webhookSecret === undefined) {
      delete process.env.STRIPE_WEBHOOK_SECRET;
    } else {
      process.env.STRIPE_WEBHOOK_SECRET = originalStripeConfig.webhookSecret;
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

  it("fails before connecting when production Stripe credentials are absent", async () => {
    process.env.NODE_ENV = "production";
    process.env.BETTER_AUTH_SECRET = "a".repeat(32);
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;

    await expect(startServer()).rejects.toThrow(
      "STRIPE_SECRET_KEY is required in production",
    );

    expect(connectDB).not.toHaveBeenCalled();
  });

  it("shares server initialization across concurrent serverless requests", async () => {
    process.env.BETTER_AUTH_SECRET = "a".repeat(32);

    await Promise.all([
      initializeServer(),
      initializeServer(),
      initializeServer(),
    ]);

    expect(connectDB).toHaveBeenCalledTimes(1);
  });
});
