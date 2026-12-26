import { Router } from "express";
import {
  verifyAdmin,
  verifyBuyer,
  verifyToken,
  verifyVerifiedOperator,
} from "../../middleware/auth.js";
import {
  createOrder,
  cancelMyOrder,
  getOrderById,
  listAdminOrders,
  listBatchOrders,
  listMyOrders,
} from "./order.controller.js";

const router = Router();

router.get("/admin", verifyToken, verifyAdmin, listAdminOrders);
router.get("/admin/:id", verifyToken, verifyAdmin, getOrderById);
router.get("/my", verifyToken, verifyBuyer, listMyOrders);
router.get(
  "/batch/:batchId",
  verifyToken,
  verifyVerifiedOperator,
  listBatchOrders,
);
router.patch("/:id/cancel", verifyToken, verifyBuyer, cancelMyOrder);
router.get("/:id", verifyToken, getOrderById);
router.post("/", verifyToken, verifyBuyer, createOrder);

export default router;
