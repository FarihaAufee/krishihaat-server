import { afterEach, describe, expect, it } from "vitest";
import { getStripeWebhookSecret } from "./stripe.js";

const originalEnv = process.env;

describe("getStripeWebhookSecret", () => {
  afterEach(() => {
    process.env = originalEnv;
  });

  it("returns the configured Stripe webhook signing secret", () => {
    process.env = { ...originalEnv, STRIPE_WEBHOOK_SECRET: "  whsec_test_secret  " };
    expect(getStripeWebhookSecret()).toBe("whsec_test_secret");
  });

  it.each([undefined, "", "   ", "REPLACE_ME", "whsec_REPLACE_ME"])(
    "rejects missing or placeholder webhook secret %s",
    (secret) => {
      process.env = { ...originalEnv };
      if (secret === undefined) {
        delete process.env.STRIPE_WEBHOOK_SECRET;
      } else {
        process.env.STRIPE_WEBHOOK_SECRET = secret;
      }

      expect(() => getStripeWebhookSecret()).toThrow();
    },
  );
});
