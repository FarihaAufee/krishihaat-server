import type { Request, RequestHandler, Response } from "express";
import { AdminError } from "./admin.errors.js";
import * as adminService from "./admin.service.js";
import * as overviewService from "./admin.overview.service.js";
import {
  parseCreateCategoryInput,
  parseAdminUserQuery,
  parseOperatorVerificationInput,
  parseUpdateCategoryInput,
  parseUserRoleInput,
} from "./admin.validation.js";

const sendSuccess = (
  res: Response,
  status: number,
  message: string,
  data: unknown,
): void => {
  res.status(status).json({
    success: true,
    message,
    data,
  });
};

const handle = (
  action: (req: Request, res: Response) => Promise<void>,
): RequestHandler => {
  return async (req: Request, res: Response) => {
    try {
      await action(req, res);
    } catch (error) {
      if (error instanceof AdminError) {
        res.status(error.status).json({
          success: false,
          message: error.message,
        });
        return;
      }

      console.error(error);
      res.status(500).json({
        success: false,
        message: "Unable to process admin request",
      });
    }
  };
};

export const getOverview = handle(async (_req, res) => {
  const overview = await overviewService.getOverview();
  sendSuccess(res, 200, "Overview retrieved", overview);
});

export const listUsers = handle(async (req, res) => {
  const query = parseAdminUserQuery(req.query);
  const result = await adminService.listUsers(query);
  sendSuccess(res, 200, "Users retrieved", result);
});

export const getUserById = handle(async (req, res) => {
  const user = await adminService.getUserById(req.params.id);
  sendSuccess(res, 200, "User retrieved", user);
});

export const setUserRole = handle(async (req, res) => {
  const role = parseUserRoleInput(req.body);
  const user = await adminService.setUserRole(req.params.id, role);
  sendSuccess(res, 200, "User role updated", user);
});

export const setOperatorVerification = handle(async (req, res) => {
  const isVerified = parseOperatorVerificationInput(req.body);
  const user = await adminService.setOperatorVerification(
    req.params.id,
    isVerified,
  );
  sendSuccess(
    res,
    200,
    isVerified ? "Operator verified" : "Operator verification revoked",
    user,
  );
});

export const listCategories = handle(async (_req, res) => {
  const categories = await adminService.listCategories();
  sendSuccess(res, 200, "Categories retrieved", categories);
});

export const createCategory = handle(async (req, res) => {
  const displayName = parseCreateCategoryInput(req.body);
  const category = await adminService.createCategory(displayName);
  sendSuccess(res, 201, "Category created", category);
});

export const updateCategory = handle(async (req, res) => {
  const changes = parseUpdateCategoryInput(req.body);
  const category = await adminService.updateCategory(req.params.key, changes);
  sendSuccess(res, 200, "Category updated", category);
});

export const deactivateCategory = handle(async (req, res) => {
  const category = await adminService.deactivateCategory(req.params.key);
  sendSuccess(res, 200, "Category deactivated", category);
});
