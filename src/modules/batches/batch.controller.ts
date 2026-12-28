import type { Request, RequestHandler, Response } from "express";
import type { AuthenticatedUser } from "../../auth/identity.js";
import { hasRoleCapability } from "../../auth/roles.js";
import { BatchError } from "./batch.errors.js";
import * as batchService from "./batch.service.js";
import {
  parseCreateBatchInput,
  parseUpdateBatchInput,
} from "./batch.validation.js";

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
      if (error instanceof BatchError) {
        res.status(error.status).json({
          success: false,
          message: error.message,
        });
        return;
      }

      console.error(error);
      res.status(500).json({
        success: false,
        message: "Unable to process batch request",
      });
    }
  };
};

const requireOperator = (req: Request): AuthenticatedUser => {
  const user = req.user;

  if (!user) {
    throw new BatchError(401, "Authentication required", "AUTHENTICATION_REQUIRED");
  }

  if (!hasRoleCapability(user.role, "operator") || !user.isVerified) {
    throw new BatchError(
      403,
      "A verified operator account is required",
      "VERIFIED_OPERATOR_REQUIRED",
    );
  }

  return user;
};

export const listBatches = handle(async (_req, res) => {
  const batches = await batchService.listBatches();
  sendSuccess(res, 200, "Open batches retrieved", batches);
});

export const listAllBatches = handle(async (_req, res) => {
  const batches = await batchService.listBatches({ scope: "all" });
  sendSuccess(res, 200, "Batches retrieved", batches);
});

export const listMyBatches = handle(async (req, res) => {
  const operator = requireOperator(req);
  const batches = await batchService.listBatches({
    scope: "owner",
    operator,
  });
  sendSuccess(res, 200, "Your batches retrieved", batches);
});

export const getBatchById = handle(async (req, res) => {
  const batch = await batchService.getBatchById(req.params.id);
  sendSuccess(res, 200, "Batch retrieved", batch);
});

export const getAdminBatchById = handle(async (req, res) => {
  const batch = await batchService.getBatchById(req.params.id, {
    includeOperatorEmail: true,
  });
  sendSuccess(res, 200, "Batch retrieved", batch);
});

export const createBatch = handle(async (req, res) => {
  const operator = requireOperator(req);
  const input = parseCreateBatchInput(req.body);
  const batch = await batchService.createBatch(input, operator);
  sendSuccess(res, 201, "Batch created", batch);
});

export const updateBatch = handle(async (req, res) => {
  const operator = requireOperator(req);
  const input = parseUpdateBatchInput(req.body);
  const batch = await batchService.updateBatch(req.params.id, input, operator);
  sendSuccess(res, 200, "Batch updated", batch);
});

export const deleteBatch = handle(async (req, res) => {
  const operator = requireOperator(req);
  const result = await batchService.deleteBatch(req.params.id, operator);
  sendSuccess(res, 200, "Batch deleted", result);
});

export const changeBatchStatus = handle(async (req, res) => {
  const operator = requireOperator(req);
  const batch = await batchService.changeBatchStatus(
    req.params.id,
    req.body?.status,
    operator,
  );
  sendSuccess(res, 200, "Batch status updated", batch);
});

export const listBatchOrders = handle(async (req, res) => {
  const operator = requireOperator(req);
  const orders = await batchService.listBatchOrders(req.params.id, operator);
  sendSuccess(res, 200, "Batch orders retrieved", orders);
});
