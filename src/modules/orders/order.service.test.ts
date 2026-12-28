import type { AuthenticatedUser } from "../../auth/identity.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOrder,
  cancelOrder,
  getOrderById,
  listAdminOrders,
  listBatchOrders,
  listMyOrders,
} from "./order.service.js";

const { orderModel, batchModel } = vi.hoisted(() => ({
  orderModel: {
    create: vi.fn(),
    find: vi.fn(),
    findById: vi.fn(),
    findOneAndUpdate: vi.fn(),
  },
  batchModel: {
    findById: vi.fn(),
    findByIdAndUpdate: vi.fn(),
    findOneAndUpdate: vi.fn(),
  },
}));

vi.mock("./order.model.js", () => ({
  Order: orderModel,
  ORDER_STATUSES: [
    "pending",
    "confirmed",
    "dispatched",
    "delivered",
    "failed",
    "cancelled",
  ],
  PAYMENT_STATUSES: ["unpaid", "paid", "refund_pending"],
}));

vi.mock("../batches/batch.model.js", () => ({
  Batch: batchModel,
}));

const batchId = "507f1f77bcf86cd799439011";
const orderId = "507f191e810c19729de860ea";
const harvestDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
const createdAt = new Date("2026-01-01T00:00:00.000Z");

const buyer: AuthenticatedUser = {
  id: "user-1",
  role: "user",
  name: "Buyer One",
  email: "Buyer@Example.com",
  isVerified: true,
  token: "buyer-token",
};

const operator: AuthenticatedUser = {
  id: "operator-1",
  role: "operator",
  name: "Operator One",
  email: "operator@example.com",
  farmName: "Green Farm",
  isVerified: true,
  token: "operator-token",
};

const admin: AuthenticatedUser = {
  id: "admin-1",
  role: "admin",
  isVerified: true,
  token: "admin-token",
};

const batch = {
  _id: batchId,
  title: "Fresh Mango Harvest",
  cropName: "Mango",
  image: "https://example.com/mango.jpg",
  harvestDate,
  operatorEmail: "Operator@Example.com",
  farmName: "Green Farm",
  pricePerKg: 100,
  deliveryCharge: 30,
  minOrderKg: 5,
  availableKg: 50,
  status: "open",
};

const body = {
  batchId,
  quantityKg: 10,
  buyerPhone: "01700000000",
  deliveryAddress: "12 Main Road",
  deliveryDistrict: "Dhaka",
};

const baseOrder = {
  _id: orderId,
  batchId,
  batchTitle: batch.title,
  cropName: batch.cropName,
  image: batch.image,
  harvestDate,
  operatorEmail: "operator@example.com",
  farmName: batch.farmName,
  buyerName: "Buyer One",
  buyerEmail: "buyer@example.com",
  buyerPhone: body.buyerPhone,
  deliveryAddress: body.deliveryAddress,
  deliveryDistrict: body.deliveryDistrict,
  quantityKg: 10,
  pricePerKg: 100,
  deliveryCharge: 30,
  totalAmount: 1030,
  status: "pending",
  paymentStatus: "unpaid",
  tranId: "KH-TEST-0001",
  createdAt,
};

const leanValue = (value: unknown) => ({
  lean: vi.fn().mockResolvedValue(value),
});

const findValue = (orders: unknown[]) => ({
  sort: vi.fn(() => ({
    lean: vi.fn().mockResolvedValue(orders),
  })),
});

describe("order service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    batchModel.findById.mockReturnValue(leanValue(batch));
    batchModel.findOneAndUpdate.mockReturnValue(leanValue(null));
    orderModel.create.mockImplementation(async (document: unknown) => ({
      _id: orderId,
      ...(document as Record<string, unknown>),
    }));
  });

  it("copies trusted data, computes totals, and preserves stock", async () => {
    const result = await createOrder(body, buyer);

    expect(orderModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        batchId,
        batchTitle: "Fresh Mango Harvest",
        cropName: "Mango",
        operatorEmail: "operator@example.com",
        farmName: "Green Farm",
        buyerName: "Buyer One",
        buyerEmail: "buyer@example.com",
        pricePerKg: 100,
        deliveryCharge: 30,
        totalAmount: 1030,
        status: "pending",
        paymentStatus: "unpaid",
      }),
    );
    expect(result.totalAmount).toBe(1030);
    expect(result.tranId).toMatch(/^KH-/);
    expect(batchModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it("generates distinct transaction IDs", async () => {
    const first = await createOrder(body, buyer);
    const second = await createOrder(body, buyer);

    expect(first.tranId).not.toBe(second.tranId);
  });

  it("allows an operator to place buyer orders", async () => {
    const result = await createOrder(body, operator);

    expect(result.buyerEmail).toBe("operator@example.com");
    expect(orderModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        buyerName: "Operator One",
        buyerEmail: "operator@example.com",
      }),
    );
  });

  it("rejects quantities outside batch limits", async () => {
    await expect(
      createOrder({ ...body, quantityKg: 4 }, buyer),
    ).rejects.toMatchObject({
      status: 400,
      code: "QUANTITY_BELOW_MIN",
    });

    await expect(
      createOrder({ ...body, quantityKg: 51 }, buyer),
    ).rejects.toMatchObject({
      status: 409,
      code: "QUANTITY_EXCEEDS_AVAILABLE",
    });
    expect(orderModel.create).not.toHaveBeenCalled();
  });

  it("rejects closed batches and passed harvest dates", async () => {
    batchModel.findById.mockReturnValue(
      leanValue({ ...batch, status: "dispatched" }),
    );
    await expect(createOrder(body, buyer)).rejects.toMatchObject({
      status: 409,
      code: "BATCH_NOT_OPEN",
    });

    batchModel.findById.mockReturnValue(
      leanValue({
        ...batch,
        harvestDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
      }),
    );
    await expect(createOrder(body, buyer)).rejects.toMatchObject({
      status: 409,
      code: "HARVEST_DATE_PASSED",
    });
  });

  it("limits buyer listings and batch listings to the JWT identity", async () => {
    orderModel.find.mockReturnValue(findValue([]));

    await listMyOrders(buyer);
    expect(orderModel.find).toHaveBeenCalledWith({ buyerEmail: "buyer@example.com" });

    await listBatchOrders(batchId, operator);
    expect(orderModel.find).toHaveBeenCalledWith({
      batchId,
      operatorEmail: "operator@example.com",
    });

    await listAdminOrders();
    expect(orderModel.find).toHaveBeenCalledWith({});
  });

  it("enforces ownership on order detail access", async () => {
    orderModel.findById.mockReturnValue(leanValue(baseOrder));

    await expect(getOrderById(orderId, buyer)).resolves.toMatchObject({
      id: orderId,
    });

    await expect(
      getOrderById(orderId, { ...buyer, email: "other@example.com" }),
    ).rejects.toMatchObject({
      status: 403,
      code: "NOT_ORDER_OWNER",
    });

    await expect(getOrderById(orderId, operator)).resolves.toMatchObject({
      id: orderId,
    });

    await expect(
      getOrderById(orderId, { ...operator, email: "buyer@example.com" }),
    ).resolves.toMatchObject({
      id: orderId,
    });

    await expect(
      getOrderById(orderId, { ...operator, email: "other@example.com" }),
    ).rejects.toMatchObject({
      status: 403,
      code: "NOT_ORDER_BATCH_OWNER",
    });

    await expect(getOrderById(orderId, admin)).resolves.toMatchObject({
      id: orderId,
    });
  });

  it("cancels only the buyer's own pending unpaid order without touching stock", async () => {
    orderModel.findById.mockReturnValue(leanValue(baseOrder));
    orderModel.findOneAndUpdate.mockReturnValue(
      leanValue({ ...baseOrder, status: "cancelled" }),
    );

    await expect(cancelOrder(orderId, buyer)).resolves.toMatchObject({
      id: orderId,
      status: "cancelled",
      paymentStatus: "unpaid",
    });

    expect(orderModel.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: orderId,
        buyerEmail: "buyer@example.com",
        status: "pending",
        paymentStatus: "unpaid",
      },
      { $set: { status: "cancelled" } },
      { new: true },
    );
    expect(batchModel.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(batchModel.findOneAndUpdate).toHaveBeenCalledTimes(2);
  });

  it("rejects cancellation by a different buyer", async () => {
    orderModel.findById.mockReturnValue(leanValue(baseOrder));

    await expect(
      cancelOrder(orderId, { ...buyer, email: "other@example.com" }),
    ).rejects.toMatchObject({
      status: 403,
      code: "NOT_ORDER_OWNER",
    });
    expect(orderModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ["paid", "pending"],
    ["unpaid", "cancelled"],
    ["unpaid", "failed"],
    ["paid", "confirmed"],
    ["unpaid", "confirmed"],
    ["unpaid", "dispatched"],
  ])("rejects cancellation for payment state %s and order state %s", async (
    paymentStatus,
    status,
  ) => {
    orderModel.findById.mockReturnValue(
      leanValue({ ...baseOrder, paymentStatus, status }),
    );

    await expect(cancelOrder(orderId, buyer)).rejects.toMatchObject({
      status: 409,
      code: "ORDER_NOT_CANCELLABLE",
    });
    expect(orderModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("rejects cancellation if payment confirmation wins the atomic state update", async () => {
    orderModel.findById.mockReturnValue(leanValue(baseOrder));
    orderModel.findOneAndUpdate.mockReturnValue(leanValue(null));

    await expect(cancelOrder(orderId, buyer)).rejects.toMatchObject({
      status: 409,
      code: "ORDER_NOT_CANCELLABLE",
    });

    expect(orderModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "pending",
        paymentStatus: "unpaid",
      }),
      { $set: { status: "cancelled" } },
      { new: true },
    );
    expect(batchModel.findById).not.toHaveBeenCalled();
    expect(batchModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it("restores previously deducted stock once when buyer cancellation wins", async () => {
    const state = {
      order: { ...baseOrder },
      batch: {
        ...batch,
        availableKg: 40,
        appliedOrderIds: [orderId],
        restoredOrderIds: [] as string[],
      },
    };

    orderModel.findById.mockImplementation(() => leanValue({ ...state.order }));
    orderModel.findOneAndUpdate.mockImplementation(
      (filter: Record<string, unknown>, update: { $set?: Record<string, unknown> }) => {
        if (
          filter.status !== state.order.status ||
          filter.paymentStatus !== state.order.paymentStatus
        ) {
          return null;
        }
        Object.assign(state.order, update.$set ?? {});
        return leanValue({ ...state.order });
      },
    );
    batchModel.findById.mockImplementation(() =>
      leanValue({
        _id: batchId,
        appliedOrderIds: [...state.batch.appliedOrderIds],
        restoredOrderIds: [...state.batch.restoredOrderIds],
      }),
    );
    batchModel.findOneAndUpdate.mockImplementation(
      (
        filter: Record<string, unknown>,
        update: {
          $inc?: Record<string, number>;
          $pull?: Record<string, unknown>;
          $addToSet?: Record<string, unknown>;
        },
      ) => {
        const applied = state.batch.appliedOrderIds;
        const restored = state.batch.restoredOrderIds;
        const restoredFilter = filter.restoredOrderIds as
          | { $ne?: unknown }
          | undefined;
        if (
          restoredFilter?.$ne !== undefined &&
          restored.some((id) => String(id) === String(restoredFilter.$ne))
        ) {
          return leanValue(null);
        }

        const appliedFilter = filter.appliedOrderIds;
        if (
          appliedFilter &&
          !(
            typeof appliedFilter === "object" &&
            "$ne" in appliedFilter
          ) &&
          !applied.some((id) => String(id) === String(appliedFilter))
        ) {
          return leanValue(null);
        }
        if (
          appliedFilter &&
          typeof appliedFilter === "object" &&
          "$ne" in appliedFilter &&
          applied.some(
            (id) => String(id) === String((appliedFilter as { $ne: unknown }).$ne),
          )
        ) {
          return leanValue(null);
        }

        state.batch.availableKg += update.$inc?.availableKg ?? 0;
        if (update.$pull?.appliedOrderIds !== undefined) {
          state.batch.appliedOrderIds = applied.filter(
            (id) => String(id) !== String(update.$pull?.appliedOrderIds),
          );
        }
        const restoreId = update.$addToSet?.restoredOrderIds;
        if (
          restoreId !== undefined &&
          !restored.some((id) => String(id) === String(restoreId))
        ) {
          restored.push(String(restoreId));
        }
        return leanValue({ ...state.batch });
      },
    );

    await expect(cancelOrder(orderId, buyer)).resolves.toMatchObject({
      status: "cancelled",
    });
    await expect(cancelOrder(orderId, buyer)).resolves.toMatchObject({
      status: "cancelled",
    });

    expect(state.batch).toMatchObject({
      availableKg: 50,
      appliedOrderIds: [],
      restoredOrderIds: [orderId],
    });
  });
});
