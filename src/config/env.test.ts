import { afterEach, describe, expect, it } from "vitest";
import {
  getBetterAuthSecret,
  getClientOrigins,
  getServerUrl,
  getTrustedOrigins,
  validateStartupConfig,
} from "./env.js";

const originalEnv = process.env;
const productionEnv = (overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  ...originalEnv,
  NODE_ENV: "production",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "https://api.krishihaat.com",
  CLIENT_URL: "https://krishihaat.com,https://shop.krishihaat.com",
  TRUSTED_ORIGINS: "https://admin.krishihaat.com",
  STRIPE_SECRET_KEY: "sk_test_example",
  STRIPE_WEBHOOK_SECRET: "whsec_example",
  ...overrides,
});

describe("startup configuration", () => {
  afterEach(() => {
    process.env = originalEnv;
  });

  it("rejects missing and undersized Better Auth secrets", () => {
    process.env = { ...originalEnv, NODE_ENV: "test" };
    delete process.env.BETTER_AUTH_SECRET;

    expect(() => getBetterAuthSecret()).toThrow(
      "BETTER_AUTH_SECRET must be set to a secret of at least 32 characters",
    );

    process.env.BETTER_AUTH_SECRET = "too-short";
    expect(() => validateStartupConfig()).toThrow(
      "BETTER_AUTH_SECRET must be set to a secret of at least 32 characters",
    );
  });

  it("requires the Stripe test secret in production but not the webhook secret", () => {
    process.env = productionEnv();
    expect(() => validateStartupConfig()).not.toThrow();

    delete process.env.STRIPE_SECRET_KEY;
    expect(() => validateStartupConfig()).toThrow(
      "STRIPE_SECRET_KEY is required in production",
    );

    process.env = productionEnv({ STRIPE_WEBHOOK_SECRET: "" });
    expect(() => validateStartupConfig()).not.toThrow();

    delete process.env.STRIPE_WEBHOOK_SECRET;
    expect(() => validateStartupConfig()).not.toThrow();
  });

  it("rejects an invalid Stripe webhook secret format", () => {
    process.env = productionEnv({ STRIPE_WEBHOOK_SECRET: "not-a-webhook-secret" });

    expect(() => validateStartupConfig()).toThrow(
      "STRIPE_WEBHOOK_SECRET must be a Stripe webhook signing secret",
    );
  });

  it("rejects live Stripe keys in all environments", () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: "a".repeat(32),
      STRIPE_SECRET_KEY: "sk_live_do_not_use",
    };

    expect(() => validateStartupConfig()).toThrow(
      "STRIPE_SECRET_KEY must be a Stripe test-mode secret key",
    );
  });

  it.each([
    ["BETTER_AUTH_URL", "http://api.krishihaat.com"],
    ["BETTER_AUTH_URL", "https://localhost:5000"],
    ["BETTER_AUTH_URL", "https://127.0.0.1:5000"],
    ["BETTER_AUTH_URL", "https://[fd00::1]"],
    ["BETTER_AUTH_URL", "https://api.krishihaat.com/auth"],
    ["CLIENT_URL", "https://krishihaat.com,http://localhost:3000"],
    ["CLIENT_URL", "https://192.168.1.20"],
    ["CLIENT_URL", "https://172.31.255.255"],
    ["CLIENT_URL", "https://100.64.0.1"],
    ["CLIENT_URL", "https://169.254.169.254"],
    ["CLIENT_URL", "https://[fe80::1]"],
    ["CLIENT_URL", "https://preview.local"],
    ["TRUSTED_ORIGINS", "http://localhost:3000"],
  ] as const)("rejects invalid production origin %s", (name, value) => {
    process.env = productionEnv({ [name]: value });

    expect(() => validateStartupConfig()).toThrow(
      `${name} must be a public HTTPS origin in production`,
    );
  });

  it("accepts public IPv4 and global IPv6 HTTPS origins", () => {
    process.env = productionEnv({
      BETTER_AUTH_URL: "https://8.8.8.8",
      CLIENT_URL: "https://[2606:4700:4700::1111]",
    });

    expect(() => validateStartupConfig()).not.toThrow();
  });

  it("accepts quoted values, trailing slashes, and whitespace-separated origin lists", () => {
    process.env = productionEnv({
      BETTER_AUTH_URL: '  "https://api.krishihaat.com/"  ',
      CLIENT_URL:
        '"https://krishihaat.com/"\n  https://shop.krishihaat.com ,  https://admin.krishihaat.com  ',
    });

    expect(() => validateStartupConfig()).not.toThrow();
    expect(getServerUrl()).toBe("https://api.krishihaat.com");
    expect(getClientOrigins()).toEqual([
      "https://krishihaat.com",
      "https://shop.krishihaat.com",
      "https://admin.krishihaat.com",
    ]);
    expect(getTrustedOrigins()).toContain("https://api.krishihaat.com");
  });

  it("reports the specific reason and failing CLIENT_URL entry", () => {
    process.env = productionEnv({
      BETTER_AUTH_URL: "https://krishihaat-server.vercel.app/api/auth",
    });
    expect(() => validateStartupConfig()).toThrow(
      /BETTER_AUTH_URL must be a public HTTPS origin in production \(use an origin only/,
    );

    process.env = productionEnv({
      CLIENT_URL: "https://krishihaat.com, http://localhost:3000",
    });
    expect(() => validateStartupConfig()).toThrow(
      /CLIENT_URL must be a public HTTPS origin in production \(entry 2: use https:\/\//,
    );

    process.env = productionEnv({
      CLIENT_URL: '"https://krishihaat.com',
    });
    expect(() => validateStartupConfig()).toThrow(
      /CLIENT_URL must be a public HTTPS origin in production \(entry 1: value is not a valid absolute URL/,
    );
  });

  it("requires production origins and permits local development origins", () => {
    process.env = productionEnv({ BETTER_AUTH_URL: "" });
    expect(() => validateStartupConfig()).toThrow(
      "BETTER_AUTH_URL is required in production",
    );

    process.env = {
      ...originalEnv,
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: "a".repeat(32),
      BETTER_AUTH_URL: "http://localhost:5000",
      CLIENT_URL: "http://localhost:3000",
    };
    expect(() => validateStartupConfig()).not.toThrow();
  });
});
