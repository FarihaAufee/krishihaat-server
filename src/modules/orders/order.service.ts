import { randomBytes } from "node:crypto";
import type { AuthenticatedUser } from "../../auth/identity.js";
import { hasRoleCapability } from "../../auth/roles.js";
import { Batch, type BatchDocument } from "../batches/batch.model.js";
import { OrderError } from "./order.errors.js";
import {
  Order,
  type OrderDocument,
  type OrderStatus,
  type PaymentStatus,
} from "./order.model.js";
import { restoreOrderStockOnce } from "./order-stock.service.js";
import {
  parseBatchId,
  parseCreateOrderInput,
  parseOrderId,
  type CreateOrderInput,
} from "./order.validation.js";

type UserIdentity = {
  name: string;
  email: string;
};

export type OrderResponse = {
  id: string;
  batchId: string;
  batchTitle: string;
  cropName: string;
  image?: string;
  harvestDate: Date;
  operatorEmail: string;
  farmName: string;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  deliveryAddress: string;
  deliveryDistrict: string;
  quantityKg: number;
  pricePerKg: number;
  deliveryCharge: number;
  totalAmount: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  tranId: string;
  createdAt: Date;
};

function orderNotFound(): never {
  throw new OrderError(404, "Order not found", "ORDER_NOT_FOUND");
}

function batchNotFound(): never {
  throw new OrderError(404, "Batch not found", "BATCH_NOT_FOUND");
}

function requireBuyerIdentity(user: AuthenticatedUser): UserIdentity {
  if (!hasRoleCapability(user.role, "user")) {
    throw new OrderError(403, "Only buyers can create orders", "BUYER_ONLY");
  }

  const name = user.name?.trim();
  const email = user.email?.trim().toLowerCase();

  if (!name || !email) {
    throw new OrderError(
      403,
      "Authenticated buyer identity is incomplete",
      "BUYER_IDENTITY_MISSING",
    );
  }

  return { name, email };
}

function requireBuyerEmail(user: AuthenticatedUser): string {
  if (!hasRoleCapability(user.role, "user")) {
    throw new OrderError(403, "Only buyers can access orders", "BUYER_ONLY");
  }

  const email = user.email?.trim().toLowerCase();

  if (!email) {
    throw new OrderError(
      403,
      "Authenticated buyer identity is incomplete",
      "BUYER_IDENTITY_MISSING",
    );
  }

  return email;
}

function requireOperatorIdentity(user: AuthenticatedUser): UserIdentity {
  if (!hasRoleCapability(user.role, "operator") || !user.isVerified) {
    throw new OrderError(
      403,
      "A verified operator account is required",
      "VERIFIED_OPERATOR_REQUIRED",
    );
  }

  const email = user.email?.trim().toLowerCase();

  if (!email) {
    throw new OrderError(
      403,
      "Authenticated operator identity is incomplete",
      "OPERATOR_IDENTITY_MISSING",
    );
  }

  return {
    name: user.name?.trim() ?? "",
    email,
  };
}

function toOrderResponse(order: OrderDocument): OrderResponse {
  const response: OrderResponse = {
    id: order._id.toString(),
    batchId: order.batchId.toString(),
    batchTitle: order.batchTitle,
    cropName: order.cropName,
    harvestDate: order.harvestDate,
    operatorEmail: order.operatorEmail,
    farmName: order.farmName,
    buyerName: order.buyerName,
    buyerEmail: order.buyerEmail,
    buyerPhone: order.buyerPhone,
    deliveryAddress: order.deliveryAddress,
    deliveryDistrict: order.deliveryDistrict,
    quantityKg: order.quantityKg,
    pricePerKg: order.pricePerKg,
    deliveryCharge: order.deliveryCharge,
    totalAmount: order.totalAmount,
    status: order.status,
    paymentStatus: order.paymentStatus,
    tranId: order.tranId,
    createdAt: order.createdAt,
  };

  if (order.image) {
    response.image = order.image;
  }

  return response;
}

const generateTranId = (): string => {
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = randomBytes(6).toString("hex").toUpperCase();

  return `KH-${timestamp}-${random}`;
};

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === 11000;

const roundCurrency = (value: number): number =>
  Math.round(value * 100) / 100;

const createOrderDocument = async (
  document: Record<string, unknown>,
): Promise<OrderDocument> => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const order = await Order.create({
        ...document,
        tranId: generateTranId(),
      });

      return order as OrderDocument;
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }
    }
  }

  throw new OrderError(
    409,
    "Unable to generate a unique transaction ID",
    "TRAN_ID_CONFLICT",
  );
};

const getOrder = async (value: unknown): Promise<OrderDocument> => {
  const orderId = parseOrderId(value);
  const order = await Order.findById(orderId).lean<OrderDocument>();

  if (!order) {
    orderNotFound();
  }

  return order;
};

const findOrders = async (
  filter: Record<string, unknown>,
): Promise<OrderResponse[]> => {
  const orders = await Order.find(filter)
    .sort({ createdAt: -1 })
    .lean<OrderDocument[]>();

  return orders.map(toOrderResponse);
};

export const createOrder = async (
  body: unknown,
  user: AuthenticatedUser,
): Promise<OrderResponse> => {
  const buyer = requireBuyerIdentity(user);
  const input: CreateOrderInput = parseCreateOrderInput(body);
  const batchId = parseBatchId(input.batchId);
  const batch = await Batch.findById(batchId).lean<BatchDocument>();

  if (!batch) {
    batchNotFound();
  }

  if (batch.status !== "open") {
    throw new OrderError(
      409,
      "Orders are allowed only for open batches",
      "BATCH_NOT_OPEN",
    );
  }

  const harvestTime = new Date(batch.harvestDate).getTime();

  if (!Number.isFinite(harvestTime) || harvestTime <= Date.now()) {
    throw new OrderError(
      409,
      "Orders are not allowed after the harvest date",
      "HARVEST_DATE_PASSED",
    );
  }

  if (input.quantityKg < batch.minOrderKg) {
    throw new OrderError(
      400,
      `quantityKg must be at least ${batch.minOrderKg}`,
      "QUANTITY_BELOW_MIN",
    );
  }

  if (input.quantityKg > batch.availableKg) {
    throw new OrderError(
      409,
      `quantityKg cannot exceed ${batch.availableKg}`,
      "QUANTITY_EXCEEDS_AVAILABLE",
    );
  }

  const totalAmount = roundCurrency(
    input.quantityKg * batch.pricePerKg + batch.deliveryCharge,
  );

  const order = await createOrderDocument({
    batchId,
    batchTitle: batch.title,
    cropName: batch.cropName,
    image: batch.image || undefined,
    harvestDate: batch.harvestDate,
    operatorEmail: batch.operatorEmail.trim().toLowerCase(),
    farmName: batch.farmName,
    buyerName: buyer.name,
    buyerEmail: buyer.email,
    buyerPhone: input.buyerPhone,
    deliveryAddress: input.deliveryAddress,
    deliveryDistrict: input.deliveryDistrict,
    quantityKg: input.quantityKg,
    pricePerKg: batch.pricePerKg,
    deliveryCharge: batch.deliveryCharge,
    totalAmount,
    status: "pending",
    paymentStatus: "unpaid",
    createdAt: new Date(),
  });

  return toOrderResponse(order);
};

export const listMyOrders = async (
  user: AuthenticatedUser,
): Promise<OrderResponse[]> => {
  const buyer = requireBuyerIdentity(user);
  return findOrders({ buyerEmail: buyer.email });
};

export const listAdminOrders = async (): Promise<OrderResponse[]> =>
  findOrders({});

export const listBatchOrders = async (
  value: unknown,
  user: AuthenticatedUser,
): Promise<OrderResponse[]> => {
  const operator = requireOperatorIdentity(user);
  const batchId = parseBatchId(value);

  return findOrders({
    batchId,
    operatorEmail: operator.email,
  });
};

export const getOrderById = async (
  value: unknown,
  user: AuthenticatedUser,
): Promise<OrderResponse> => {
  const order = await getOrder(value);

  if (user.role === "admin") {
    return toOrderResponse(order);
  }

  if (hasRoleCapability(user.role, "user")) {
    const buyerEmail = requireBuyerEmail(user);
    if (order.buyerEmail.trim().toLowerCase() === buyerEmail) {
      return toOrderResponse(order);
    }
  }

  if (hasRoleCapability(user.role, "operator")) {
    const operator = requireOperatorIdentity(user);
    if (order.operatorEmail.trim().toLowerCase() === operator.email) {
      return toOrderResponse(order);
    }

    throw new OrderError(
      403,
      "You do not own this order's batch",
      "NOT_ORDER_BATCH_OWNER",
    );
  }

  throw new OrderError(403, "You do not own this order", "NOT_ORDER_OWNER");
};

export const cancelOrder = async (
  value: unknown,
  user: AuthenticatedUser,
): Promise<OrderResponse> => {
  const buyerEmail = requireBuyerEmail(user);
  const orderId = parseOrderId(value);
  const order = await getOrder(orderId);

  if (order.buyerEmail.trim().toLowerCase() !== buyerEmail) {
    throw new OrderError(403, "You do not own this order", "NOT_ORDER_OWNER");
  }

  if (order.status === "cancelled" && order.paymentStatus === "unpaid") {
    const batch = await Batch.findById(order.batchId, {
      appliedOrderIds: 1,
      restoredOrderIds: 1,
    }).lean<
      Pick<BatchDocument, "_id" | "appliedOrderIds" | "restoredOrderIds"> | null
    >();
    const isApplied = batch?.appliedOrderIds?.some(
      (appliedId) => String(appliedId) === order._id.toString(),
    );
    const isRestored = batch?.restoredOrderIds?.some(
      (restoredId) => String(restoredId) === order._id.toString(),
    );

    if (!isApplied && !isRestored) {
      throw new OrderError(
        409,
        "Only pending, unpaid orders can be cancelled",
        "ORDER_NOT_CANCELLABLE",
      );
    }

    await restoreOrderStockOnce(order);
    return toOrderResponse(order);
  }

  if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
    throw new OrderError(
      409,
      "Only pending, unpaid orders can be cancelled",
      "ORDER_NOT_CANCELLABLE",
    );
  }

  const cancelledOrder = await Order.findOneAndUpdate(
    {
      _id: order._id,
      buyerEmail: order.buyerEmail,
      status: "pending",
      paymentStatus: "unpaid",
    },
    { $set: { status: "cancelled" } },
    { new: true },
  ).lean<OrderDocument | null>();

  if (!cancelledOrder) {
    throw new OrderError(
      409,
      "Order state changed before cancellation; refresh and try again",
      "ORDER_NOT_CANCELLABLE",
    );
  }

  await restoreOrderStockOnce(cancelledOrder);

  return toOrderResponse(cancelledOrder);
};
