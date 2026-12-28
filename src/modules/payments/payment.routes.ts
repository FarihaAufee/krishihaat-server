import express from "express";
import { Router } from "express";
import { verifyAdmin, verifyBuyer, verifyToken } from "../../middleware/auth.js";
import {
  initializePayment,
  listAdminPayments,
  listMyPayments,
  stripeWebhook,
} from "./payment.controller.js";

export const paymentRouter = Router();
export const stripeWebhookRouter = Router();

paymentRouter.post("/init", verifyToken, verifyBuyer, initializePayment);
paymentRouter.get("/my", verifyToken, verifyBuyer, listMyPayments);
stripeWebhookRouter.post(
  "/",
  express.raw({ type: "application/json", limit: "1mb" }),
  stripeWebhook,
);

export const adminPaymentRouter = Router();

adminPaymentRouter.get("/payments", verifyToken, verifyAdmin, listAdminPayments);
