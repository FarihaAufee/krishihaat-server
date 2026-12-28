import type { Request, RequestHandler, Response } from "express";
import type { AuthenticatedUser } from "../../auth/identity.js";
import { hasRoleCapability } from "../../auth/roles.js";
import { OrderError } from "./order.errors.js";
import * as orderService from "./order.service.js";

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
      if (error instanceof OrderError) {
        res.status(error.status).json({
          success: false,
          message: error.message,
        });
        return;
      }

      console.error(error);
      res.status(500).json({
        success: false,
        message: "Unable to process order request",
      });
    }
  };
};

const requireAuthenticated = (req: Request): AuthenticatedUser => {
  const user = req.user;

  if (!user) {
    throw new OrderError(401, "Authentication required", "AUTHENTICATION_REQUIRED");
  }

  return user;
};

const requireBuyer = (req: Request): AuthenticatedUser => {
  const user = requireAuthenticated(req);

  if (!hasRoleCapability(user.role, "user")) {
    throw new OrderError(403, "Only buyers can access this resource", "BUYER_ONLY");
  }

  return user;
};

const requireOperator = (req: Request): AuthenticatedUser => {
  const user = requireAuthenticated(req);

  if (!hasRoleCapability(user.role, "operator") || !user.isVerified) {
    throw new OrderError(
      403,
      "A verified operator account is required",
      "VERIFIED_OPERATOR_REQUIRED",
    );
  }

  return user;
};

export const createOrder = handle(async (req, res) => {
  const buyer = requireBuyer(req);
  const order = await orderService.createOrder(req.body, buyer);
  sendSuccess(res, 201, "Order created", order);
});

export const cancelMyOrder = handle(async (req, res) => {
  const buyer = requireBuyer(req);
  const order = await orderService.cancelOrder(req.params.id, buyer);
  sendSuccess(res, 200, "Order cancelled", order);
});

export const listMyOrders = handle(async (req, res) => {
  const buyer = requireBuyer(req);
  const orders = await orderService.listMyOrders(buyer);
  sendSuccess(res, 200, "Your orders retrieved", orders);
});

export const listAdminOrders = handle(async (_req, res) => {
  const orders = await orderService.listAdminOrders();
  sendSuccess(res, 200, "Orders retrieved", orders);
});

export const listBatchOrders = handle(async (req, res) => {
  const operator = requireOperator(req);
  const orders = await orderService.listBatchOrders(
    req.params.batchId,
    operator,
  );
  sendSuccess(res, 200, "Batch orders retrieved", orders);
});

export const getOrderById = handle(async (req, res) => {
  const user = requireAuthenticated(req);
  const order = await orderService.getOrderById(req.params.id, user);
  sendSuccess(res, 200, "Order retrieved", order);
});
