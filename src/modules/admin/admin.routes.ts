import { Router } from "express";
import { verifyAdmin, verifyToken } from "../../middleware/auth.js";
import {
  createCategory,
  deactivateCategory,
  getOverview,
  getUserById,
  listCategories,
  listUsers,
  setOperatorVerification,
  setUserRole,
  updateCategory,
} from "./admin.controller.js";

const router = Router();

router.use(verifyToken, verifyAdmin);
router.get("/overview", getOverview);
router.get("/categories", listCategories);
router.post("/categories", createCategory);
router.patch("/categories/:key", updateCategory);
router.patch("/categories/:key/deactivate", deactivateCategory);
router.get("/users", listUsers);
router.get("/users/:id", getUserById);
router.patch("/users/:id/role", setUserRole);
router.patch("/operators/:id/verification", setOperatorVerification);

export default router;
