import { ObjectId } from "mongodb";
import type { AuthenticatedUser } from "../../auth/identity.js";
import { hasRoleCapability } from "../../auth/roles.js";
import { getMongoConnection } from "../../config/db.js";
import {
  CATEGORY_CATALOG_ID,
  getCategoryForCrop,
} from "../crops/category-catalog.service.js";
import { Crop, type CropDocument } from "../crops/crop.model.js";
import { BatchError } from "./batch.errors.js";
import {
  Batch,
  type BatchDocument,
  type BatchStatus,
} from "./batch.model.js";
import { restoreOrderStockOnce } from "../orders/order-stock.service.js";
import {
  parseBatchId,
  parseBatchStatus,
  type CreateBatchInput,
  type UpdateBatchInput,
} from "./batch.validation.js";

const ACTIVE_ORDER_STATUSES = ["confirmed", "dispatched", "delivered"] as const;

const STATUS_TRANSITIONS: Record<BatchStatus, readonly BatchStatus[]> = {
  open: ["dispatched", "cancelled"],
  dispatched: ["delivered"],
  delivered: [],
  cancelled: [],
};

type ListScope = "public" | "all" | "owner";

type OperatorIdentity = {
  name: string;
  email: string;
  farmName: string;
};

export type BatchResponse = {
  id: string;
  cropId: string;
  cropName: string;
  category: BatchDocument["category"];
  title: string;
  description?: string;
  image?: string;
  district: string;
  harvestDate: Date;
  totalKg: number;
  availableKg: number;
  pricePerKg: number;
  minOrderKg: number;
  deliveryCharge: number;
  status: BatchStatus;
  operatorName: string;
  operatorEmail?: string;
  farmName: string;
  createdAt: Date;
};

export type DeleteBatchResult = {
  id: string;
  deleted: boolean;
};

export type BatchOrderRecord = Record<string, unknown> & { id: string };

function batchNotFound(): never {
  throw new BatchError(404, "Batch not found", "BATCH_NOT_FOUND");
}

function cropNotFound(): never {
  throw new BatchError(404, "Crop not found", "CROP_NOT_FOUND");
}

function requireOperatorIdentity(operator: AuthenticatedUser): OperatorIdentity {
  if (!hasRoleCapability(operator.role, "operator") || !operator.isVerified) {
    throw new BatchError(
      403,
      "A verified operator account is required",
      "VERIFIED_OPERATOR_REQUIRED",
    );
  }

  const name = operator.name?.trim();
  const email = operator.email?.trim().toLowerCase();

  if (!name || !email) {
    throw new BatchError(
      403,
      "Verified operator identity is incomplete",
      "OPERATOR_IDENTITY_MISSING",
    );
  }

  return {
    name,
    email,
    farmName: operator.farmName?.trim() ?? "",
  };
}

function toBatchResponse(
  batch: BatchDocument,
  options: { includeOperatorEmail?: boolean } = {},
): BatchResponse {
  const response: BatchResponse = {
    id: batch._id.toString(),
    cropId: batch.cropId.toString(),
    cropName: batch.cropName,
    category: batch.category,
    title: batch.title,
    district: batch.district,
    harvestDate: batch.harvestDate,
    totalKg: batch.totalKg,
    availableKg: batch.availableKg,
    pricePerKg: batch.pricePerKg,
    minOrderKg: batch.minOrderKg,
    deliveryCharge: batch.deliveryCharge,
    status: batch.status,
    operatorName: batch.operatorName,
    farmName: batch.farmName,
    createdAt: batch.createdAt,
  };

  if (options.includeOperatorEmail) {
    response.operatorEmail = batch.operatorEmail;
  }

  if (batch.description) {
    response.description = batch.description;
  }

  if (batch.image) {
    response.image = batch.image;
  }

  return response;
}

const buildOrderFilter = (
  batchId: string,
  statuses?: readonly string[],
): Record<string, unknown> => {
  const objectId = new ObjectId(batchId);
  const filter: Record<string, unknown> = {
    $or: [
      { batchId: objectId },
      { batch: objectId },
      { batch_id: objectId },
      { batchId },
      { batch: batchId },
      { batch_id: batchId },
    ],
  };

  if (statuses) {
    filter.status = { $in: [...statuses] };
  }

  return filter;
};

const findBatch = async (
  value: unknown,
): Promise<{ batchId: string; batch: BatchDocument }> => {
  const batchId = parseBatchId(value);
  const batch = await Batch.findById(batchId).lean<BatchDocument>();

  if (!batch) {
    batchNotFound();
  }

  return { batchId, batch };
};

const requireOwner = (
  batch: BatchDocument,
  operator: AuthenticatedUser,
): void => {
  const identity = requireOperatorIdentity(operator);

  if (batch.operatorEmail.trim().toLowerCase() !== identity.email) {
    throw new BatchError(403, "You do not own this batch", "NOT_BATCH_OWNER");
  }
};

const requireOpenBatch = (batch: BatchDocument): void => {
  if (batch.status !== "open") {
    throw new BatchError(
      409,
      "Only open batches can be edited or deleted",
      "BATCH_NOT_OPEN",
    );
  }
};

const getActiveCrop = async (cropId: string): Promise<CropDocument> => {
  const crop = await Crop.findOne({
    _id: { $eq: cropId, $ne: CATEGORY_CATALOG_ID },
  }).lean<CropDocument>();

  if (!crop) {
    cropNotFound();
  }

  if (!crop.isActive) {
    throw new BatchError(
      409,
      "Only active crops can be used for batches",
      "CROP_NOT_ACTIVE",
    );
  }

  const category = await getCategoryForCrop(crop.categoryKey, crop.category);
  if (!category || !category.isActive) {
    throw new BatchError(
      409,
      "Only active categories can be used for new batches",
      "CATEGORY_NOT_ACTIVE",
    );
  }

  return {
    ...crop,
    category: category.displayName,
  };
};

const toObjectId = (value: unknown): ObjectId | null => {
  const str = String(value);
  return /^[0-9a-fA-F]{24}$/.test(str) ? new ObjectId(str) : null;
};

const buildAppliedIdsFilter = (appliedOrderIds: unknown[]): Record<string, unknown> => {
  const candidates: unknown[] = [];

  for (const id of appliedOrderIds) {
    const str = String(id);
    candidates.push(str);
    const objectId = toObjectId(str);
    if (objectId) {
      candidates.push(objectId);
    }
  }

  return { _id: { $in: candidates } };
};

const buildPaymentsBatchFilter = (batchId: string): Record<string, unknown> => {
  const objectId = toObjectId(batchId);
  return {
    status: "VALID",
    $or: objectId ? [{ batchId: objectId }, { batchId }] : [{ batchId }],
  };
};

const getSoldKg = async (
  batchId: string,
  appliedOrderIds: unknown[] = [],
): Promise<number> => {
  const { db } = getMongoConnection();
  const baseFilter = buildOrderFilter(batchId);
  const filter: Record<string, unknown> =
    appliedOrderIds.length > 0
      ? {
          $and: [
            baseFilter,
            {
              $or: [
                { status: { $in: [...ACTIVE_ORDER_STATUSES] } },
                buildAppliedIdsFilter(appliedOrderIds),
              ],
            },
          ],
        }
      : {
          ...baseFilter,
          status: { $in: [...ACTIVE_ORDER_STATUSES] },
        };

  const orders = await db
    .collection("orders")
    .find(filter)
    .project({ quantityKg: 1, quantity: 1, kg: 1 })
    .toArray();

  return orders.reduce((total, order) => {
    const quantity = [order.quantityKg, order.quantity, order.kg].find(
      (value): value is number =>
        typeof value === "number" && Number.isFinite(value),
    );

    return total + (quantity ?? 0);
  }, 0);
};

export const listBatches = async (
  options: { scope?: ListScope; operator?: AuthenticatedUser } = {},
): Promise<BatchResponse[]> => {
  const scope = options.scope ?? "public";
  const filter: Record<string, unknown> = {};

  if (scope === "public") {
    filter.status = "open";
  }

  if (scope === "owner") {
    if (!options.operator) {
      throw new BatchError(
        401,
        "Authentication required",
        "AUTHENTICATION_REQUIRED",
      );
    }

    filter.operatorEmail = requireOperatorIdentity(options.operator).email;
  }

  const batches = await Batch.find(filter)
    .sort({ createdAt: -1 })
    .lean<BatchDocument[]>();

  return batches.map((batch) =>
    toBatchResponse(batch, { includeOperatorEmail: scope !== "public" }),
  );
};

export const getBatchById = async (
  value: unknown,
  options: { includeOperatorEmail?: boolean } = {},
): Promise<BatchResponse> => {
  const { batch } = await findBatch(value);
  return toBatchResponse(batch, options);
};

export const createBatch = async (
  input: CreateBatchInput,
  operator: AuthenticatedUser,
): Promise<BatchResponse> => {
  const identity = requireOperatorIdentity(operator);
  const cropId = parseBatchId(input.cropId);
  const crop = await getActiveCrop(cropId);

  const batch = await Batch.create({
    cropId,
    cropName: crop.name,
    category: crop.category,
    title: input.title,
    description: input.description || undefined,
    image: input.image || undefined,
    district: input.district,
    harvestDate: input.harvestDate,
    totalKg: input.totalKg,
    availableKg: input.totalKg,
    pricePerKg: input.pricePerKg,
    minOrderKg: input.minOrderKg,
    deliveryCharge: input.deliveryCharge,
    status: "open",
    operatorName: identity.name,
    operatorEmail: identity.email,
    farmName: identity.farmName,
  });

  return toBatchResponse(batch as BatchDocument, { includeOperatorEmail: true });
};

export const updateBatch = async (
  value: unknown,
  input: UpdateBatchInput,
  operator: AuthenticatedUser,
): Promise<BatchResponse> => {
  const { batchId, batch } = await findBatch(value);
  requireOwner(batch, operator);
  requireOpenBatch(batch);

  const setFields: Record<string, unknown> = {};

  for (const [field, fieldValue] of Object.entries(input)) {
    if (fieldValue !== undefined) {
      setFields[field] = fieldValue;
    }
  }

  let filter: Record<string, unknown> = {
    _id: batchId,
    status: "open",
  };
  let update: Record<string, unknown> = {
    $set: setFields,
  };

  if (input.totalKg !== undefined) {
    const appliedOrderIds = batch.appliedOrderIds ?? [];
    const soldKg = await getSoldKg(batchId, appliedOrderIds);

    if (input.totalKg < soldKg) {
      throw new BatchError(
        409,
        "totalKg cannot be lower than the quantity already sold",
        "TOTAL_KG_BELOW_SOLD",
      );
    }

    const delta = input.totalKg - batch.totalKg;

    // Apply totalKg edits as an atomic delta on availableKg so concurrent
    // payment stock deductions are never silently overwritten.
    filter = {
      _id: batchId,
      status: "open",
      totalKg: batch.totalKg,
      ...(delta < 0 ? { availableKg: { $gte: -delta } } : {}),
    };

    if (delta !== 0) {
      update = {
        $set: setFields,
        $inc: { availableKg: delta },
      };
    }
  }

  const updated = await Batch.findOneAndUpdate(filter, update, {
    new: true,
    runValidators: true,
  }).lean<BatchDocument>();

  if (!updated) {
    const latest = await Batch.findById(batchId).lean<BatchDocument | null>();

    if (!latest) {
      batchNotFound();
    }

    if (latest.status !== "open") {
      throw new BatchError(
        409,
        "Only open batches can be edited or deleted",
        "BATCH_NOT_OPEN",
      );
    }

    throw new BatchError(
      409,
      input.totalKg !== undefined
        ? "totalKg cannot be lower than the quantity already sold or batch was concurrently modified"
        : "Batch was concurrently modified; please retry",
      input.totalKg !== undefined
        ? "TOTAL_KG_BELOW_SOLD"
        : "BATCH_UPDATE_CONFLICT",
    );
  }

  return toBatchResponse(updated, { includeOperatorEmail: true });
};

export const deleteBatch = async (
  value: unknown,
  operator: AuthenticatedUser,
): Promise<DeleteBatchResult> => {
  const { batchId, batch } = await findBatch(value);
  requireOwner(batch, operator);
  requireOpenBatch(batch);

  if ((batch.appliedOrderIds?.length ?? 0) > 0) {
    throw new BatchError(
      409,
      "Cannot delete a batch with confirmed orders",
      "BATCH_HAS_CONFIRMED_ORDERS",
    );
  }

  const { db } = getMongoConnection();
  const orders = await db
    .collection("orders")
    .find(buildOrderFilter(batchId, ACTIVE_ORDER_STATUSES))
    .project({ _id: 1 })
    .limit(1)
    .toArray();

  if (orders.length > 0) {
    throw new BatchError(
      409,
      "Cannot delete a batch with confirmed orders",
      "BATCH_HAS_CONFIRMED_ORDERS",
    );
  }

  const validPayment = await db
    .collection("payments")
    .find(buildPaymentsBatchFilter(batchId))
    .project({ _id: 1 })
    .limit(1)
    .toArray();

  if (validPayment.length > 0) {
    throw new BatchError(
      409,
      "Cannot delete a batch with confirmed orders",
      "BATCH_HAS_CONFIRMED_ORDERS",
    );
  }

  const deleted = await Batch.findOneAndDelete({
    _id: batchId,
    status: "open",
    appliedOrderIds: { $size: 0 },
  }).lean<BatchDocument | null>();

  if (!deleted) {
    throw new BatchError(
      409,
      "Cannot delete a batch with confirmed orders or non-open status",
      "BATCH_HAS_CONFIRMED_ORDERS",
    );
  }

  return {
    id: batchId,
    deleted: true,
  };
};

const syncOrdersForBatchStatus = async (
  batchId: string,
  nextStatus: BatchStatus,
  stockOrderIds: unknown[] = [],
): Promise<void> => {
  const { db } = getMongoConnection();
  const orders = db.collection("orders");
  const payments = db.collection("payments");

  if (nextStatus === "dispatched") {
    await orders.updateMany(buildOrderFilter(batchId, ["confirmed"]), {
      $set: { status: "dispatched" },
    });
  }

  if (nextStatus === "delivered") {
    await orders.updateMany(buildOrderFilter(batchId, ["dispatched"]), {
      $set: { status: "delivered" },
    });
  }

  if (nextStatus === "cancelled") {
    // 1. Cancel unpaid pending orders first so no new pending order flips later.
    await orders.updateMany(
      {
        ...buildOrderFilter(batchId, ["pending"]),
        paymentStatus: "unpaid",
      },
      {
        $set: { status: "cancelled", paymentStatus: "unpaid" },
      },
    );

    // 2. Sweep all confirmed orders (including any confirmed right before step 1).
    // Valid payment records in the payments collection are never modified.
    await orders.updateMany(buildOrderFilter(batchId, ["confirmed"]), {
      $set: { status: "cancelled", paymentStatus: "refund_pending" },
    });

    // 3. Upgrade any order whose stock was already deducted via appliedOrderIds
    // if it is still marked unpaid (handles crash/race between deduction and confirm).
    if (stockOrderIds.length > 0) {
      await orders.updateMany(
        {
          $and: [
            buildOrderFilter(batchId),
            buildAppliedIdsFilter(stockOrderIds),
            { paymentStatus: "unpaid" },
          ],
        },
        {
          $set: { status: "cancelled", paymentStatus: "refund_pending" },
        },
      );

      const trackedOrders = await orders
        .find<{
          _id: ObjectId;
          batchId: ObjectId;
          quantityKg: number;
          status: string;
          paymentStatus: string;
        }>({
          $and: [
            buildOrderFilter(batchId),
            buildAppliedIdsFilter(stockOrderIds),
            { status: "cancelled", paymentStatus: "refund_pending" },
          ],
        })
        .toArray();

      for (const order of trackedOrders) {
        await restoreOrderStockOnce(order);
        await payments.updateMany(
          { status: "VALID", orderId: order._id },
          { $set: { resolutionOutcome: "refund_pending" } },
        );
      }
    }
  }
};

const getTrackedStockOrderIds = (batch: BatchDocument): unknown[] => {
  const ids = [
    ...(batch.appliedOrderIds ?? []),
    ...(batch.restoredOrderIds ?? []),
  ];

  return [...new Map(ids.map((id) => [String(id), id])).values()];
};

export const changeBatchStatus = async (
  value: unknown,
  nextStatusValue: unknown,
  operator: AuthenticatedUser,
): Promise<BatchResponse> => {
  const nextStatus = parseBatchStatus(nextStatusValue);
  const { batchId, batch } = await findBatch(value);
  requireOwner(batch, operator);

  // Allow idempotent re-execution of non-open target statuses so callers can
  // recover if a previous status cascade crashed after updating the batch.
  if (batch.status === nextStatus && nextStatus !== "open") {
    await syncOrdersForBatchStatus(
      batchId,
      nextStatus,
      getTrackedStockOrderIds(batch),
    );
    return toBatchResponse(batch, { includeOperatorEmail: true });
  }

  if (!STATUS_TRANSITIONS[batch.status].includes(nextStatus)) {
    throw new BatchError(
      409,
      `Cannot change status from ${batch.status} to ${nextStatus}`,
      "INVALID_STATUS_TRANSITION",
    );
  }

  const updated = await Batch.findOneAndUpdate(
    { _id: batchId, status: batch.status },
    { $set: { status: nextStatus } },
    { new: true },
  ).lean<BatchDocument>();

  if (!updated) {
    throw new BatchError(
      409,
      `Cannot change status from ${batch.status} to ${nextStatus}`,
      "INVALID_STATUS_TRANSITION",
    );
  }

  await syncOrdersForBatchStatus(
    batchId,
    nextStatus,
    getTrackedStockOrderIds(updated),
  );

  return toBatchResponse(updated, { includeOperatorEmail: true });
};

export const listBatchOrders = async (
  value: unknown,
  operator: AuthenticatedUser,
): Promise<BatchOrderRecord[]> => {
  const { batchId, batch } = await findBatch(value);
  requireOwner(batch, operator);

  const { db } = getMongoConnection();
  const orders = await db
    .collection("orders")
    .find(buildOrderFilter(batchId))
    .sort({ createdAt: -1 })
    .toArray();

  return orders.map((order) => {
    const { _id, ...rest } = order;

    return {
      id: _id.toString(),
      ...rest,
    };
  });
};
