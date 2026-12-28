import Stripe from "stripe";

export const isValidStripeWebhookSecret = (value: string): boolean =>
  value.startsWith("whsec_") && !/REPLACE_ME/i.test(value);

export const getStripeClient = (): Stripe => {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();

  if (!secretKey) {
    throw new Error("STRIPE_SECRET_KEY is required");
  }
  if (!secretKey.startsWith("sk_test_")) {
    throw new Error("STRIPE_SECRET_KEY must be a Stripe test-mode secret key");
  }

  return new Stripe(secretKey);
};

export const getStripeWebhookSecret = (): string => {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();

  if (!webhookSecret) {
    throw new Error("STRIPE_WEBHOOK_SECRET is required");
  }
  if (!isValidStripeWebhookSecret(webhookSecret)) {
    throw new Error("STRIPE_WEBHOOK_SECRET must be a Stripe webhook signing secret");
  }

  return webhookSecret;
};
