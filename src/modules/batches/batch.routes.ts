import { Router } from "express";
import { verifyAdmin, verifyToken, verifyVerifiedOperator } from "../../middleware/auth.js";
import {
  changeBatchStatus,
  createBatch,
  deleteBatch,
  getAdminBatchById,
  getBatchById,
  listAllBatches,
  listBatchOrders,
  listBatches,
  listMyBatches,
  updateBatch,
} from "./batch.controller.js";

const router = Router();

router.get("/", listBatches);
router.get("/admin", verifyToken, verifyAdmin, listAllBatches);
router.get("/admin/:id", verifyToken, verifyAdmin, getAdminBatchById);
router.get("/my", verifyToken, verifyVerifiedOperator, listMyBatches);
router.get("/:id/orders", verifyToken, verifyVerifiedOperator, listBatchOrders);
router.get("/:id", getBatchById);
router.post("/", verifyToken, verifyVerifiedOperator, createBatch);
router.patch("/:id", verifyToken, verifyVerifiedOperator, updateBatch);
router.patch("/:id/status", verifyToken, verifyVerifiedOperator, changeBatchStatus);
router.delete("/:id", verifyToken, verifyVerifiedOperator, deleteBatch);

export default router;
