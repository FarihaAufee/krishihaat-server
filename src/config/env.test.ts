import { afterEach, describe, expect, it } from "vitest";
import { getBetterAuthSecret, validateStartupConfig } from "./env.js";

const originalEnv = process.env;
const productionEnv = (overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  ...originalEnv,
  NODE_ENV: "production",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "https://api.krishihaat.com",
  CLIENT_URL: "https://krishihaat.com,https://shop.krishihaat.com",
  TRUSTED_ORIGINS: "https://admin.krishihaat.com",
  SSLCOMMERZ_API_URL: "https://securepay.sslcommerz.com/gwprocess/v4/api.php",
  SSLCOMMERZ_VALIDATION_URL:
    "https://securepay.sslcommerz.com/validator/api/validationserverAPI.php",
  SSLCOMMERZ_QUERY_URL:
    "https://securepay.sslcommerz.com/validator/api/merchantTransIDvalidationAPI.php",
  SSLCOMMERZ_SUCCESS_URL:
    "https://api.krishihaat.com/api/payments/callbacks/success",
  SSLCOMMERZ_FAIL_URL:
    "https://api.krishihaat.com/api/payments/callbacks/fail",
  SSLCOMMERZ_CANCEL_URL:
    "https://api.krishihaat.com/api/payments/callbacks/cancel",
  SSLCOMMERZ_IPN_URL:
    "https://api.krishihaat.com/api/payments/callbacks/ipn",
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

  it("accepts a sufficiently long secret and validates production endpoints", () => {
    process.env = productionEnv();

    expect(() => validateStartupConfig()).not.toThrow();

    delete process.env.SSLCOMMERZ_QUERY_URL;
    expect(() => validateStartupConfig()).toThrow(
      "SSLCOMMERZ_QUERY_URL is required in production",
    );
  });

  it.each([
    "https://example.com/gwprocess/v4/api.php",
    "https://sandbox.sslcommerz.com/gwprocess/v4/api.php",
    "https://securepay.sslcommerz.com.evil.example/gwprocess/v4/api.php",
    "https://user:password@securepay.sslcommerz.com/gwprocess/v4/api.php",
    "not-a-url",
  ])("rejects unapproved production gateway URL %s", (sessionUrl) => {
    process.env = productionEnv({ SSLCOMMERZ_API_URL: sessionUrl });

    expect(() => validateStartupConfig()).toThrow(
      "SSLCOMMERZ_API_URL must be an HTTPS production session URL",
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

  it.each([
    ["SSLCOMMERZ_SUCCESS_URL", "http://api.krishihaat.com/callback"],
    ["SSLCOMMERZ_FAIL_URL", "https://localhost/callback"],
    ["SSLCOMMERZ_CANCEL_URL", "https://10.0.0.5/callback"],
    ["SSLCOMMERZ_SUCCESS_URL", "https://[::1]/callback"],
    ["SSLCOMMERZ_FAIL_URL", "https://callback.local/callback"],
    ["SSLCOMMERZ_IPN_URL", "not-a-url"],
  ] as const)("rejects invalid production callback %s", (name, value) => {
    process.env = productionEnv({ [name]: value });

    expect(() => validateStartupConfig()).toThrow(
      `${name} must be a public HTTPS URL in production`,
    );
  });

  it("requires production origins and required SSLCommerz callback URLs", () => {
    process.env = productionEnv({ BETTER_AUTH_URL: "" });
    expect(() => validateStartupConfig()).toThrow(
      "BETTER_AUTH_URL is required in production",
    );

    process.env = productionEnv({ CLIENT_URL: "" });
    expect(() => validateStartupConfig()).toThrow(
      "CLIENT_URL is required in production",
    );

    process.env = productionEnv({ SSLCOMMERZ_CANCEL_URL: "" });
    expect(() => validateStartupConfig()).toThrow(
      "SSLCOMMERZ_CANCEL_URL is required in production",
    );
  });

  it("allows an unset optional IPN URL in production", () => {
    const config = productionEnv();
    delete config.SSLCOMMERZ_IPN_URL;
    process.env = config;

    expect(() => validateStartupConfig()).not.toThrow();
  });

  it("preserves local HTTP origins, callbacks, and sandbox settings outside production", () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: "a".repeat(32),
      BETTER_AUTH_URL: "http://localhost:5000",
      CLIENT_URL: "http://localhost:3000",
      SSLCOMMERZ_SUCCESS_URL:
        "http://localhost:5000/api/payments/callbacks/success",
      SSLCOMMERZ_FAIL_URL:
        "http://localhost:5000/api/payments/callbacks/fail",
      SSLCOMMERZ_CANCEL_URL:
        "http://localhost:5000/api/payments/callbacks/cancel",
      SSLCOMMERZ_API_URL:
        "https://sandbox.sslcommerz.com/gwprocess/v4/api.php",
    };

    expect(() => validateStartupConfig()).not.toThrow();
  });
});
