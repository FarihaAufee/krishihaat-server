import { Router } from "express";
import { verifyAdmin, verifyToken } from "../../middleware/auth.js";
import {
  createCrop,
  deactivateCrop,
  deleteCrop,
  getAdminCropById,
  getCropById,
  listAllCrops,
  listCrops,
  updateCrop,
} from "./crop.controller.js";

const router = Router();

router.get("/", listCrops);
router.get("/admin", verifyToken, verifyAdmin, listAllCrops);
router.get("/admin/:id", verifyToken, verifyAdmin, getAdminCropById);
router.get("/:id", getCropById);
router.post("/", verifyToken, verifyAdmin, createCrop);
router.patch("/:id", verifyToken, verifyAdmin, updateCrop);
router.patch("/:id/deactivate", verifyToken, verifyAdmin, deactivateCrop);
router.delete("/:id", verifyToken, verifyAdmin, deleteCrop);

export default router;
