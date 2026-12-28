import type { Request, RequestHandler, Response } from "express";
import { getStripeClient, getStripeWebhookSecret } from "../../config/stripe.js";
import type { AuthenticatedUser } from "../../auth/identity.js";
import { hasRoleCapability } from "../../auth/roles.js";
import { PaymentError } from "./payment.errors.js";
import * as paymentService from "./payment.service.js";

const sendSuccess = (
  res: Response,
  status: number,
  message: string,
  data?: unknown,
): void => {
  res.status(status).json({
    success: true,
    message,
    ...(data === undefined ? {} : { data }),
  });
};

const handle = (
  action: (req: Request, res: Response) => Promise<void>,
): RequestHandler => {
  return async (req: Request, res: Response) => {
    try {
      await action(req, res);
    } catch (error) {
      if (error instanceof PaymentError) {
        res.status(error.status).json({
          success: false,
          message: error.message,
        });
        return;
      }

      console.error(error);
      res.status(500).json({
        success: false,
        message: "Unable to process payment request",
      });
    }
  };
};

const requireBuyer = (req: Request): AuthenticatedUser => {
  const user = req.user;

  if (!user) {
    throw new PaymentError(401, "Authentication required", "AUTHENTICATION_REQUIRED");
  }

  if (!hasRoleCapability(user.role, "user")) {
    throw new PaymentError(403, "Only buyers can access payments", "BUYER_ONLY");
  }

  return user;
};

export const initializePayment = handle(async (req, res) => {
  const buyer = requireBuyer(req);
  const result = await paymentService.initializePayment(req.body, buyer);
  sendSuccess(res, 201, "Payment session created", result);
});

export const listMyPayments = handle(async (req, res) => {
  const buyer = requireBuyer(req);
  const payments = await paymentService.listMyPayments(buyer);
  sendSuccess(res, 200, "Your payments retrieved", payments);
});

export const listAdminPayments = handle(async (_req, res) => {
  const payments = await paymentService.listAdminPayments();
  sendSuccess(res, 200, "Payments retrieved", payments);
});

export const stripeWebhook: RequestHandler = async (req, res) => {
  const signature = req.get("stripe-signature");
  if (!signature || !Buffer.isBuffer(req.body)) {
    res.status(400).json({ received: false, message: "Invalid webhook request" });
    return;
  }

  let stripe;
  let webhookSecret: string;
  try {
    stripe = getStripeClient();
    webhookSecret = getStripeWebhookSecret();
  } catch (error) {
    console.error("Stripe webhook configuration error:", error);
    res.status(500).json({ received: false, message: "Webhook is unavailable" });
    return;
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, signature, webhookSecret);
  } catch {
    res.status(400).json({ received: false, message: "Invalid webhook signature" });
    return;
  }

  try {
    await paymentService.handleStripeWebhookEvent(event);
    res.status(200).json({ received: true });
  } catch (error) {
    console.error("Stripe webhook processing failed:", error);
    res.status(500).json({ received: false, message: "Webhook processing failed" });
  }
};
