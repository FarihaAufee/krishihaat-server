import type { AuthenticatedUser } from "../../auth/identity.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  changeBatchStatus,
  createBatch,
  deleteBatch,
  getBatchById,
  listBatches,
  updateBatch,
} from "./batch.service.js";

const {
  batchModel,
  cropModel,
  ordersCollection,
  paymentsCollection,
  categoryCatalog,
} =
  vi.hoisted(() => ({
    batchModel: {
      find: vi.fn(),
      findById: vi.fn(),
      findOneAndUpdate: vi.fn(),
      findOneAndDelete: vi.fn(),
      create: vi.fn(),
    },
    cropModel: {
      findOne: vi.fn(),
    },
    ordersCollection: {
      find: vi.fn(),
      updateMany: vi.fn(),
    },
    paymentsCollection: {
      find: vi.fn(),
      updateMany: vi.fn(),
    },
    categoryCatalog: {
      getCategoryForCrop: vi.fn(),
    },
  }));

vi.mock("./batch.model.js", () => ({
  Batch: batchModel,
  BATCH_STATUSES: ["open", "dispatched", "delivered", "cancelled"],
  isBatchStatus: (value: unknown) =>
    typeof value === "string" &&
    ["open", "dispatched", "delivered", "cancelled"].includes(value),
}));

vi.mock("../crops/crop.model.js", () => ({
  Crop: cropModel,
}));

vi.mock("../crops/category-catalog.service.js", () => ({
  CATEGORY_CATALOG_ID: "reserved-category-id",
  getCategoryForCrop: categoryCatalog.getCategoryForCrop,
}));

vi.mock("../../config/db.js", () => ({
  getMongoConnection: () => ({
    db: {
      collection: (name: string) =>
        name === "payments" ? paymentsCollection : ordersCollection,
    },
    client: {},
  }),
}));

const cropId = "507f1f77bcf86cd799439011";
const batchId = "507f191e810c19729de860ea";
const orderId = "507f191e810c19729de860eb";
const harvestDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
const createdAt = new Date("2026-01-01T00:00:00.000Z");

const operator: AuthenticatedUser = {
  id: "operator-1",
  role: "operator",
  name: "Operator One",
  email: "operator@example.com",
  farmName: "Green Farm",
  isVerified: true,
  token: "jwt-token",
};

const crop = {
  _id: cropId,
  name: "Mango",
  category: "Fruit",
  isActive: true,
};

const baseBatch = {
  _id: batchId,
  cropId,
  cropName: "Mango",
  category: "Fruit",
  title: "Fresh Mango Harvest",
  description: "Seasonal mango",
  image: "https://example.com/mango.jpg",
  district: "Dhaka",
  harvestDate,
  totalKg: 100,
  availableKg: 100,
  pricePerKg: 120,
  minOrderKg: 5,
  deliveryCharge: 40,
  status: "open",
  operatorName: "Operator One",
  operatorEmail: "operator@example.com",
  farmName: "Green Farm",
  appliedOrderIds: [] as string[],
  createdAt,
};

const createInput = {
  cropId,
  title: "Fresh Mango Harvest",
  district: "Dhaka",
  harvestDate,
  totalKg: 100,
  pricePerKg: 120,
  minOrderKg: 5,
  deliveryCharge: 40,
};

const leanValue = (value: unknown) => ({
  lean: vi.fn().mockResolvedValue(value),
});

const emptyLimitFind = () => ({
  project: () => ({
    limit: () => ({
      toArray: vi.fn().mockResolvedValue([]),
    }),
  }),
});

describe("batch service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    categoryCatalog.getCategoryForCrop.mockResolvedValue({
      key: "fruit-key",
      displayName: "Fruit",
      isActive: true,
    });
    paymentsCollection.find.mockReturnValue(emptyLimitFind());
    ordersCollection.find.mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    });
    paymentsCollection.updateMany.mockResolvedValue({ modifiedCount: 0 });
  });

  it("copies crop and JWT operator data and derives open availability", async () => {
    cropModel.findOne.mockReturnValue(leanValue(crop));
    batchModel.create.mockImplementation(async (document: unknown) => ({
      _id: batchId,
      ...(document as Record<string, unknown>),
    }));

    const result = await createBatch(createInput, operator);

    expect(batchModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        cropName: "Mango",
        category: "Fruit",
        availableKg: 100,
        status: "open",
        operatorName: "Operator One",
        operatorEmail: "operator@example.com",
        farmName: "Green Farm",
      }),
    );
    expect(result).toMatchObject({
      id: batchId,
      availableKg: 100,
      status: "open",
      operatorEmail: "operator@example.com",
    });
  });

  it("rejects new batches for deactivated categories", async () => {
    categoryCatalog.getCategoryForCrop.mockResolvedValue({
      key: "fruit-key",
      displayName: "Fruit",
      isActive: false,
    });
    cropModel.findOne.mockReturnValue(leanValue(crop));

    await expect(createBatch(createInput, operator)).rejects.toMatchObject({
      status: 409,
      code: "CATEGORY_NOT_ACTIVE",
    });
    expect(batchModel.create).not.toHaveBeenCalled();
  });

  it("keeps historical batch category snapshots unchanged", async () => {
    batchModel.findById.mockReturnValue(leanValue(baseBatch));

    await expect(getBatchById(batchId)).resolves.toMatchObject({
      category: "Fruit",
    });
  });

  it("omits operator email from public batch lists and details", async () => {
    batchModel.find.mockReturnValue({
      sort: () => ({ lean: vi.fn().mockResolvedValue([baseBatch]) }),
    });
    batchModel.findById.mockReturnValue(leanValue(baseBatch));

    const [listedBatch] = await listBatches();
    const batchDetail = await getBatchById(batchId);
    const adminBatchDetail = await getBatchById(batchId, {
      includeOperatorEmail: true,
    });

    expect(listedBatch).not.toHaveProperty("operatorEmail");
    expect(batchDetail).not.toHaveProperty("operatorEmail");
    expect(adminBatchDetail.operatorEmail).toBe("operator@example.com");
  });

  it("rejects inactive crops", async () => {
    cropModel.findOne.mockReturnValue(
      leanValue({ ...crop, isActive: false }),
    );

    await expect(createBatch(createInput, operator)).rejects.toMatchObject({
      status: 409,
      code: "CROP_NOT_ACTIVE",
    });
    expect(batchModel.create).not.toHaveBeenCalled();
  });

  it("uses open batches for the public listing and the JWT email for owner listings", async () => {
    batchModel.find.mockReturnValue({
      sort: () => ({ lean: vi.fn().mockResolvedValue([]) }),
    });

    await listBatches();
    expect(batchModel.find).toHaveBeenCalledWith({ status: "open" });

    await listBatches({ scope: "owner", operator });
    expect(batchModel.find).toHaveBeenCalledWith({
      operatorEmail: "operator@example.com",
    });
  });

  it("prevents non-owners from editing batches", async () => {
    batchModel.findById.mockReturnValue(
      leanValue({ ...baseBatch, operatorEmail: "other@example.com" }),
    );

    await expect(
      updateBatch(batchId, { title: "Changed" }, operator),
    ).rejects.toMatchObject({
      status: 403,
      code: "NOT_BATCH_OWNER",
    });
    expect(batchModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("updates non-quantity fields without touching availableKg and guards status=open", async () => {
    batchModel.findById.mockReturnValue(
      leanValue({ ...baseBatch, availableKg: 70, appliedOrderIds: [orderId] }),
    );
    batchModel.findOneAndUpdate.mockReturnValue(
      leanValue({ ...baseBatch, availableKg: 70, title: "Updated Harvest" }),
    );

    await updateBatch(batchId, { title: "Updated Harvest" }, operator);

    expect(ordersCollection.find).not.toHaveBeenCalled();
    expect(batchModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: batchId, status: "open" },
      { $set: { title: "Updated Harvest" } },
      { new: true, runValidators: true },
    );
  });

  it("includes appliedOrderIds in soldKg and adjusts availableKg by atomic delta", async () => {
    batchModel.findById.mockReturnValue(
      leanValue({
        ...baseBatch,
        totalKg: 100,
        availableKg: 70,
        appliedOrderIds: [orderId],
      }),
    );
    ordersCollection.find.mockReturnValue({
      project: () => ({
        toArray: vi.fn().mockResolvedValue([{ quantityKg: 30 }]),
      }),
    });

    await expect(
      updateBatch(batchId, { totalKg: 20 }, operator),
    ).rejects.toMatchObject({
      status: 409,
      code: "TOTAL_KG_BELOW_SOLD",
    });

    const appliedFilter = ordersCollection.find.mock.calls[0]?.[0];
    expect(JSON.stringify(appliedFilter)).toContain(orderId);

    batchModel.findOneAndUpdate.mockReturnValue(
      leanValue({ ...baseBatch, totalKg: 80, availableKg: 50 }),
    );

    await updateBatch(batchId, { totalKg: 80 }, operator);

    expect(batchModel.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: batchId,
        status: "open",
        totalKg: 100,
        availableKg: { $gte: 20 },
      },
      {
        $set: { totalKg: 80 },
        $inc: { availableKg: -20 },
      },
      { new: true, runValidators: true },
    );
  });

  it("rejects totalKg update if concurrent stock deduction exhausted delta", async () => {
    batchModel.findById.mockReturnValue(
      leanValue({ ...baseBatch, totalKg: 100, availableKg: 40 }),
    );
    ordersCollection.find.mockReturnValue({
      project: () => ({
        toArray: vi.fn().mockResolvedValue([{ quantityKg: 60 }]),
      }),
    });
    batchModel.findOneAndUpdate.mockReturnValue(leanValue(null));

    await expect(
      updateBatch(batchId, { totalKg: 80 }, operator),
    ).rejects.toMatchObject({
      status: 409,
      code: "TOTAL_KG_BELOW_SOLD",
    });
  });

  it("forbids status transitions outside the allowed map", async () => {
    batchModel.findById.mockReturnValue(
      leanValue({ ...baseBatch, status: "delivered" }),
    );

    await expect(
      changeBatchStatus(batchId, "dispatched", operator),
    ).rejects.toMatchObject({
      status: 409,
      code: "INVALID_STATUS_TRANSITION",
    });
    expect(ordersCollection.updateMany).not.toHaveBeenCalled();
  });

  it("dispatches confirmed orders when a batch is dispatched", async () => {
    batchModel.findById.mockReturnValue(leanValue(baseBatch));
    batchModel.findOneAndUpdate.mockReturnValue(
      leanValue({ ...baseBatch, status: "dispatched" }),
    );
    ordersCollection.updateMany.mockResolvedValue({ modifiedCount: 1 });

    await changeBatchStatus(batchId, "dispatched", operator);

    expect(batchModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: batchId, status: "open" },
      { $set: { status: "dispatched" } },
      { new: true },
    );
    expect(ordersCollection.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ status: { $in: ["confirmed"] } }),
      { $set: { status: "dispatched" } },
    );
  });

  it("delivers dispatched orders when a batch is delivered", async () => {
    batchModel.findById.mockReturnValue(
      leanValue({ ...baseBatch, status: "dispatched" }),
    );
    batchModel.findOneAndUpdate.mockReturnValue(
      leanValue({ ...baseBatch, status: "delivered" }),
    );
    ordersCollection.updateMany.mockResolvedValue({ modifiedCount: 1 });

    await changeBatchStatus(batchId, "delivered", operator);

    expect(ordersCollection.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ status: { $in: ["dispatched"] } }),
      { $set: { status: "delivered" } },
    );
  });

  it("cancels batch first, sweeps pending unpaid before confirmed, and upgrades appliedOrderIds", async () => {
    const steps: string[] = [];
    batchModel.findById.mockReturnValue(leanValue(baseBatch));
    batchModel.findOneAndUpdate.mockImplementation(() => {
      steps.push("batch:cancelled");
      return leanValue({
        ...baseBatch,
        status: "cancelled",
        appliedOrderIds: [orderId],
      });
    });
    ordersCollection.updateMany.mockImplementation(
      async (filter: Record<string, unknown>) => {
        if (
          filter.status &&
          (filter.status as { $in?: string[] }).$in?.[0] === "pending"
        ) {
          steps.push("orders:pending");
        } else if (
          filter.status &&
          (filter.status as { $in?: string[] }).$in?.[0] === "confirmed"
        ) {
          steps.push("orders:confirmed");
        } else {
          steps.push("orders:applied");
        }
        return { modifiedCount: 1 };
      },
    );

    await changeBatchStatus(batchId, "cancelled", operator);

    expect(steps).toEqual([
      "batch:cancelled",
      "orders:pending",
      "orders:confirmed",
      "orders:applied",
    ]);
    expect(ordersCollection.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        status: { $in: ["pending"] },
        paymentStatus: "unpaid",
      }),
      { $set: { status: "cancelled", paymentStatus: "unpaid" } },
    );
    expect(ordersCollection.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ status: { $in: ["confirmed"] } }),
      { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
    );
  });

  it("supports idempotent re-sync when batch is already cancelled", async () => {
    batchModel.findById.mockReturnValue(
      leanValue({
        ...baseBatch,
        status: "cancelled",
        appliedOrderIds: [orderId],
      }),
    );
    ordersCollection.updateMany.mockResolvedValue({ modifiedCount: 1 });

    const result = await changeBatchStatus(batchId, "cancelled", operator);

    expect(batchModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(ordersCollection.updateMany).toHaveBeenCalledTimes(3);
    expect(result.status).toBe("cancelled");
  });

  it("restores deducted stock and reconciles payments once across batch-cancel retries", async () => {
    const state = {
      batch: {
        ...baseBatch,
        availableKg: 90,
        appliedOrderIds: [orderId],
        restoredOrderIds: [] as string[],
      },
      order: {
        _id: orderId,
        batchId,
        quantityKg: 10,
        status: "confirmed",
        paymentStatus: "paid",
      },
      payment: {
        status: "VALID",
        orderId,
        resolutionOutcome: "confirmed",
      },
      restoreCount: 0,
    };

    batchModel.findById.mockImplementation(() =>
      leanValue({
        ...state.batch,
        appliedOrderIds: [...state.batch.appliedOrderIds],
        restoredOrderIds: [...state.batch.restoredOrderIds],
      }),
    );
    batchModel.findOneAndUpdate.mockImplementation(
      (
        filter: Record<string, unknown>,
        update: {
          $set?: Record<string, unknown>;
          $inc?: Record<string, number>;
          $pull?: Record<string, unknown>;
          $addToSet?: Record<string, unknown>;
        },
      ) => {
        if (filter.status === "open" && update.$set?.status === "cancelled") {
          Object.assign(state.batch, update.$set);
          return leanValue({ ...state.batch });
        }

        const appliedFilter = filter.appliedOrderIds;
        const restoredFilter = filter.restoredOrderIds as
          | { $ne?: unknown }
          | undefined;
        const appliedMatch =
          appliedFilter === orderId
            ? state.batch.appliedOrderIds.includes(orderId)
            : Boolean(
                appliedFilter &&
                  typeof appliedFilter === "object" &&
                  "$ne" in appliedFilter &&
                  !state.batch.appliedOrderIds.includes(
                    String((appliedFilter as { $ne: unknown }).$ne),
                  ),
              );
        const restoredMatch =
          restoredFilter?.$ne === undefined ||
          !state.batch.restoredOrderIds.includes(
            String(restoredFilter.$ne),
          );
        if (!appliedMatch || !restoredMatch) {
          return leanValue(null);
        }

        state.batch.availableKg += update.$inc?.availableKg ?? 0;
        if (update.$inc?.availableKg) {
          state.restoreCount += 1;
        }
        if (update.$pull?.appliedOrderIds !== undefined) {
          state.batch.appliedOrderIds = state.batch.appliedOrderIds.filter(
            (id) => id !== String(update.$pull?.appliedOrderIds),
          );
        }
        const restoredId = update.$addToSet?.restoredOrderIds;
        if (
          restoredId !== undefined &&
          !state.batch.restoredOrderIds.includes(String(restoredId))
        ) {
          state.batch.restoredOrderIds.push(String(restoredId));
        }
        return leanValue({ ...state.batch });
      },
    );
    ordersCollection.updateMany.mockImplementation(
      async (
        filter: Record<string, unknown>,
        update: { $set?: Record<string, unknown> },
      ) => {
        const statusValues = (
          filter.status as { $in?: string[] } | undefined
        )?.$in;
        if (
          statusValues &&
          !statusValues.includes(state.order.status)
        ) {
          return { modifiedCount: 0 };
        }
        if (
          filter.paymentStatus &&
          filter.paymentStatus !== state.order.paymentStatus
        ) {
          return { modifiedCount: 0 };
        }
        if (filter.$and && state.order.paymentStatus !== "unpaid") {
          return { modifiedCount: 0 };
        }
        Object.assign(state.order, update.$set ?? {});
        return { modifiedCount: 1 };
      },
    );
    ordersCollection.find.mockReturnValue({
      toArray: vi.fn().mockImplementation(async () =>
        state.order.status === "cancelled" &&
        state.order.paymentStatus === "refund_pending"
          ? [{ ...state.order }]
          : [],
      ),
    });
    paymentsCollection.updateMany.mockImplementation(
      async (_filter: Record<string, unknown>, update: { $set?: Record<string, unknown> }) => {
        Object.assign(state.payment, update.$set ?? {});
        return { modifiedCount: 1 };
      },
    );

    await changeBatchStatus(batchId, "cancelled", operator);
    await changeBatchStatus(batchId, "cancelled", operator);

    expect(state.batch).toMatchObject({
      status: "cancelled",
      availableKg: 100,
      appliedOrderIds: [],
      restoredOrderIds: [orderId],
    });
    expect(state.restoreCount).toBe(1);
    expect(state.order).toMatchObject({
      status: "cancelled",
      paymentStatus: "refund_pending",
    });
    expect(state.payment.resolutionOutcome).toBe("refund_pending");
  });

  it("rejects concurrent status transition when batch status changed mid-flight", async () => {
    batchModel.findById.mockReturnValue(leanValue(baseBatch));
    batchModel.findOneAndUpdate.mockReturnValue(leanValue(null));

    await expect(
      changeBatchStatus(batchId, "cancelled", operator),
    ).rejects.toMatchObject({
      status: 409,
      code: "INVALID_STATUS_TRANSITION",
    });
    expect(ordersCollection.updateMany).not.toHaveBeenCalled();
  });

  it("blocks deletion when batch has appliedOrderIds or VALID payments", async () => {
    batchModel.findById.mockReturnValue(
      leanValue({ ...baseBatch, appliedOrderIds: [orderId] }),
    );

    await expect(deleteBatch(batchId, operator)).rejects.toMatchObject({
      status: 409,
      code: "BATCH_HAS_CONFIRMED_ORDERS",
    });
    expect(batchModel.findOneAndDelete).not.toHaveBeenCalled();

    batchModel.findById.mockReturnValue(leanValue(baseBatch));
    ordersCollection.find.mockReturnValue(emptyLimitFind());
    paymentsCollection.find.mockReturnValue({
      project: () => ({
        limit: () => ({
          toArray: vi.fn().mockResolvedValue([{ _id: "pay-1" }]),
        }),
      }),
    });

    await expect(deleteBatch(batchId, operator)).rejects.toMatchObject({
      status: 409,
      code: "BATCH_HAS_CONFIRMED_ORDERS",
    });
    expect(batchModel.findOneAndDelete).not.toHaveBeenCalled();
  });

  it("blocks deletion when the batch has confirmed orders", async () => {
    batchModel.findById.mockReturnValue(leanValue(baseBatch));
    ordersCollection.find.mockReturnValue({
      project: () => ({
        limit: () => ({
          toArray: vi.fn().mockResolvedValue([{ _id: "order-1" }]),
        }),
      }),
    });

    await expect(deleteBatch(batchId, operator)).rejects.toMatchObject({
      status: 409,
      code: "BATCH_HAS_CONFIRMED_ORDERS",
    });
    expect(batchModel.findOneAndDelete).not.toHaveBeenCalled();
  });

  it("atomically deletes a clean open batch with zero appliedOrderIds", async () => {
    batchModel.findById.mockReturnValue(leanValue(baseBatch));
    ordersCollection.find.mockReturnValue(emptyLimitFind());
    batchModel.findOneAndDelete.mockReturnValue(leanValue(baseBatch));

    await expect(deleteBatch(batchId, operator)).resolves.toEqual({
      id: batchId,
      deleted: true,
    });
    expect(batchModel.findOneAndDelete).toHaveBeenCalledWith({
      _id: batchId,
      status: "open",
      appliedOrderIds: { $size: 0 },
    });
  });

  it("rejects deletion if atomic delete loses race to stock deduction", async () => {
    batchModel.findById.mockReturnValue(leanValue(baseBatch));
    ordersCollection.find.mockReturnValue(emptyLimitFind());
    batchModel.findOneAndDelete.mockReturnValue(leanValue(null));

    await expect(deleteBatch(batchId, operator)).rejects.toMatchObject({
      status: 409,
      code: "BATCH_HAS_CONFIRMED_ORDERS",
    });
  });
});
