import { Router } from "express";
import { verifyAdmin, verifyBuyer, verifyToken } from "../../middleware/auth.js";
import {
  cancelCallback,
  failCallback,
  initializePayment,
  ipnCallback,
  listAdminPayments,
  listMyPayments,
  successCallback,
} from "./payment.controller.js";

export const paymentRouter = Router();

paymentRouter.post("/init", verifyToken, verifyBuyer, initializePayment);
paymentRouter.get("/my", verifyToken, verifyBuyer, listMyPayments);
paymentRouter.post("/callbacks/success", successCallback);
paymentRouter.post("/callbacks/fail", failCallback);
paymentRouter.post("/callbacks/cancel", cancelCallback);
paymentRouter.post("/callbacks/ipn", ipnCallback);

export const adminPaymentRouter = Router();

adminPaymentRouter.get("/payments", verifyToken, verifyAdmin, listAdminPayments);
