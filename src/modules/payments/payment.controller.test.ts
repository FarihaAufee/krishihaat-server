import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stripeWebhook } from "./payment.controller.js";

const { paymentService, stripeClient, getStripeWebhookSecret } = vi.hoisted(
  () => ({
    paymentService: {
      handleStripeWebhookEvent: vi.fn(),
    },
    stripeClient: {
      webhooks: {
        constructEvent: vi.fn(),
      },
    },
    getStripeWebhookSecret: vi.fn(() => "whsec_test"),
  }),
);

vi.mock("./payment.service.js", () => paymentService);
vi.mock("../../config/stripe.js", () => ({
  getStripeClient: () => stripeClient,
  getStripeWebhookSecret,
}));

const createMockRes = () => {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
  };
  res.status.mockReturnValue(res);
  return res as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
};

describe("Stripe webhook controller", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getStripeWebhookSecret.mockReturnValue("whsec_test");
  });

  it("verifies the raw body signature before processing", async () => {
    const rawBody = Buffer.from('{"id":"evt_test"}');
    const event = { id: "evt_test", type: "checkout.session.completed" };
    stripeClient.webhooks.constructEvent.mockReturnValue(event);
    const res = createMockRes();

    await stripeWebhook(
      {
        body: rawBody,
        get: (name: string) => (name === "stripe-signature" ? "sig_test" : undefined),
      } as Request,
      res,
      vi.fn(),
    );

    expect(stripeClient.webhooks.constructEvent).toHaveBeenCalledWith(
      rawBody,
      "sig_test",
      "whsec_test",
    );
    expect(paymentService.handleStripeWebhookEvent).toHaveBeenCalledWith(event);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ received: true });
  });

  it("rejects a missing signature or a parsed non-raw body", async () => {
    const res = createMockRes();

    await stripeWebhook(
      { body: Buffer.from("{}"), get: () => undefined } as Request,
      res,
      vi.fn(),
    );
    expect(res.status).toHaveBeenCalledWith(400);

    const parsedBodyRes = createMockRes();
    await stripeWebhook(
      { body: { id: "evt_test" }, get: () => "sig_test" } as unknown as Request,
      parsedBodyRes,
      vi.fn(),
    );
    expect(parsedBodyRes.status).toHaveBeenCalledWith(400);
    expect(stripeClient.webhooks.constructEvent).not.toHaveBeenCalled();
  });

  it("rejects invalid signatures and returns a retryable error on processing failure", async () => {
    stripeClient.webhooks.constructEvent.mockImplementation(() => {
      throw new Error("signature mismatch");
    });
    const invalidSignatureRes = createMockRes();

    await stripeWebhook(
      { body: Buffer.from("{}"), get: () => "bad_signature" } as Request,
      invalidSignatureRes,
      vi.fn(),
    );
    expect(invalidSignatureRes.status).toHaveBeenCalledWith(400);
    expect(paymentService.handleStripeWebhookEvent).not.toHaveBeenCalled();

    stripeClient.webhooks.constructEvent.mockReturnValue({
      id: "evt_test",
      type: "checkout.session.completed",
    });
    paymentService.handleStripeWebhookEvent.mockRejectedValue(
      new Error("database unavailable"),
    );
    const processingErrorRes = createMockRes();

    await stripeWebhook(
      { body: Buffer.from("{}"), get: () => "sig_test" } as Request,
      processingErrorRes,
      vi.fn(),
    );
    expect(processingErrorRes.status).toHaveBeenCalledWith(500);
  });

  it("returns 503 without verifying signatures when the webhook secret is missing or invalid", async () => {
    getStripeWebhookSecret.mockImplementation(() => {
      throw new Error("STRIPE_WEBHOOK_SECRET is required");
    });
    const missingSecretRes = createMockRes();

    await stripeWebhook(
      { body: Buffer.from("{}"), get: () => "sig_test" } as Request,
      missingSecretRes,
      vi.fn(),
    );

    expect(missingSecretRes.status).toHaveBeenCalledWith(503);
    expect(missingSecretRes.json).toHaveBeenCalledWith({
      received: false,
      message: "Webhook is unavailable",
    });
    expect(stripeClient.webhooks.constructEvent).not.toHaveBeenCalled();
    expect(paymentService.handleStripeWebhookEvent).not.toHaveBeenCalled();

    getStripeWebhookSecret.mockImplementation(() => {
      throw new Error("STRIPE_WEBHOOK_SECRET must be a Stripe webhook signing secret");
    });
    const invalidSecretRes = createMockRes();

    await stripeWebhook(
      { body: Buffer.from("{}"), get: () => "sig_test" } as Request,
      invalidSecretRes,
      vi.fn(),
    );

    expect(invalidSecretRes.status).toHaveBeenCalledWith(503);
    expect(stripeClient.webhooks.constructEvent).not.toHaveBeenCalled();
  });
});
