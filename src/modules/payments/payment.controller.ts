import type { Request, RequestHandler, Response } from "express";
import type { AuthenticatedUser } from "../../auth/identity.js";
import { getClientOrigins } from "../../config/env.js";
import { PaymentError } from "./payment.errors.js";
import * as paymentService from "./payment.service.js";
import type { CallbackResult } from "./payment.service.js";

const DEFAULT_CLIENT_ORIGIN = "http://localhost:3000";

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

const buildRedirectUrl = (
  page: "success" | "fail" | "cancel",
  params: Record<string, string | undefined>,
): string => {
  const baseOrigin = getClientOrigins()[0] ?? DEFAULT_CLIENT_ORIGIN;
  const url = new URL(`/payment/${page}`, baseOrigin);

  for (const [key, value] of Object.entries(params)) {
    if (value) {
      url.searchParams.set(key, value);
    }
  }

  return url.toString();
};

const resolveRedirectPage = (
  fallbackPage: "success" | "fail" | "cancel",
  result: CallbackResult,
): "success" | "fail" | "cancel" => {
  if (result.outcome === "confirmed" || result.outcome === "refund_pending") {
    return "success";
  }

  if (result.outcome === "cancelled") {
    return "cancel";
  }

  if (result.outcome === "failed") {
    return "fail";
  }

  // Unverified callbacks must never land on the payment success page.
  return fallbackPage === "success" ? "fail" : fallbackPage;
};

const safeTranId = (body: unknown): string | undefined => {
  if (
    typeof body === "object" &&
    body !== null &&
    "tran_id" in body &&
    typeof (body as Record<string, unknown>).tran_id === "string"
  ) {
    const value = (body as Record<string, unknown>).tran_id as string;
    const trimmed = value.trim();
    if (trimmed && trimmed.length <= 120) {
      return trimmed;
    }
  }

  return undefined;
};

const handleBrowserCallback = (
  fallbackPage: "success" | "fail" | "cancel",
  action: (body: unknown) => Promise<CallbackResult>,
): RequestHandler => {
  return async (req: Request, res: Response) => {
    try {
      const result = await action(req.body);
      const page = resolveRedirectPage(fallbackPage, result);
      const redirectUrl = buildRedirectUrl(page, {
        status: result.outcome,
        orderId: result.orderId,
        tranId: result.tranId,
      });

      res.redirect(303, redirectUrl);
    } catch (error) {
      console.error(error);
      const redirectUrl = buildRedirectUrl(
        fallbackPage === "cancel" ? "cancel" : "fail",
        {
          status: "error",
          tranId: safeTranId(req.body),
        },
      );

      res.redirect(303, redirectUrl);
    }
  };
};

const requireBuyer = (req: Request): AuthenticatedUser => {
  const user = req.user;

  if (!user) {
    throw new PaymentError(401, "Authentication required", "AUTHENTICATION_REQUIRED");
  }

  if (user.role !== "user") {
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

export const successCallback = handleBrowserCallback(
  "success",
  paymentService.handleSuccessCallback,
);

export const failCallback = handleBrowserCallback(
  "fail",
  paymentService.handleFailCallback,
);

export const cancelCallback = handleBrowserCallback(
  "cancel",
  paymentService.handleCancelCallback,
);

export const ipnCallback = handle(async (req, res) => {
  const result = await paymentService.handleIpnCallback(req.body);
  sendSuccess(res, 200, "IPN callback processed", result);
});
