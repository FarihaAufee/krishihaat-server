import type { AuthenticatedUser } from "../../auth/identity.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleCancelCallback,
  handleFailCallback,
  handleIpnCallback,
  handleSuccessCallback,
  initializePayment,
  listAdminPayments,
  listMyPayments,
} from "./payment.service.js";

const { paymentModel, orderModel, batchModel, ssl } = vi.hoisted(() => ({
  paymentModel: {
    create: vi.fn(),
    find: vi.fn(),
    findById: vi.fn(),
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
  },
  orderModel: {
    findById: vi.fn(),
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
  },
  batchModel: {
    findById: vi.fn(),
    findOneAndUpdate: vi.fn(),
  },
  ssl: {
    createPaymentSession: vi.fn(),
    validateSslPayment: vi.fn(),
    querySslTransactionByTranId: vi.fn(),
  },
}));

vi.mock("./payment.model.js", () => ({
  Payment: paymentModel,
  PAYMENT_STATUSES: ["VALID", "FAILED", "CANCELLED"],
  PAYMENT_STOCK_STATES: [
    "pending",
    "deducted",
    "insufficient",
    "not_applicable",
  ],
  PAYMENT_ORDER_SYNC_STATES: ["pending", "completed"],
  PAYMENT_RESOLUTION_OUTCOMES: ["confirmed", "refund_pending"],
}));

vi.mock("../orders/order.model.js", () => ({
  Order: orderModel,
}));

vi.mock("../batches/batch.model.js", () => ({
  Batch: batchModel,
}));

vi.mock("../../config/sslcommerz.js", () => ({
  createPaymentSession: ssl.createPaymentSession,
  validateSslPayment: ssl.validateSslPayment,
  querySslTransactionByTranId: ssl.querySslTransactionByTranId,
}));

const orderId = "507f1f77bcf86cd799439011";
const batchId = "507f191e810c19729de860ea";
const paymentId = "507f1f77bcf86cd799439012";
const tranId = "KH-TEST-0001";
const createdAt = new Date();

const buyer: AuthenticatedUser = {
  id: "user-1",
  role: "user",
  name: "Buyer One",
  email: "buyer@example.com",
  isVerified: true,
  token: "buyer-token",
};

const baseOrder = {
  _id: orderId,
  batchId,
  batchTitle: "Fresh Mango Harvest",
  cropName: "Mango",
  buyerName: "Buyer One",
  buyerEmail: "buyer@example.com",
  buyerPhone: "01700000000",
  deliveryAddress: "12 Main Road",
  deliveryDistrict: "Dhaka",
  operatorEmail: "operator@example.com",
  quantityKg: 10,
  totalAmount: 1030,
  tranId,
  status: "pending",
  paymentStatus: "unpaid",
  createdAt,
};

const basePayment = {
  _id: paymentId,
  orderId,
  batchId,
  tranId,
  valId: "VAL123",
  amount: 1030,
  currency: "BDT",
  status: "VALID",
  stockState: "deducted",
  orderSyncState: "completed",
  resolutionOutcome: "confirmed",
  cardType: "Visa",
  buyerEmail: "buyer@example.com",
  operatorEmail: "operator@example.com",
  cropName: "Mango",
  createdAt,
};

const baseBatch = {
  _id: batchId,
  status: "open",
  availableKg: 50,
  appliedOrderIds: [] as string[],
};

const validValidation = {
  status: "VALID",
  valId: "VAL123",
  tranId,
  amount: 1030,
  currency: "BDT",
  riskLevel: "0",
  cardType: "Visa",
};

const successBody = {
  val_id: "VAL123",
  tran_id: tranId,
  card_type: "Visa",
};

const leanValue = (value: unknown) => ({
  lean: vi.fn().mockResolvedValue(value),
});

const findValue = (items: unknown[]) => ({
  sort: vi.fn(() => ({
    lean: vi.fn().mockResolvedValue(items),
  })),
});

const matchesId = (a: unknown, b: unknown) => String(a) === String(b);

const createInMemoryState = (
  overrides: {
    order?: Record<string, unknown>;
    batch?: Record<string, unknown>;
    payment?: Record<string, unknown> | null;
  } = {},
) => {
  const state: {
    order: Record<string, unknown>;
    batch: Record<string, unknown>;
    payment: Record<string, unknown> | null;
  } = {
    order: { ...baseOrder, ...overrides.order },
    batch: {
      ...baseBatch,
      appliedOrderIds: [],
      restoredOrderIds: [],
      ...overrides.batch,
    },
    payment: overrides.payment ? { ...overrides.payment } : null,
  };

  orderModel.findById.mockImplementation((id: unknown) =>
    leanValue(matchesId(id, state.order._id) ? { ...state.order } : null),
  );
  orderModel.findOne.mockImplementation((filter: Record<string, unknown>) =>
    leanValue(
      filter.tranId === state.order.tranId ? { ...state.order } : null,
    ),
  );
  orderModel.findOneAndUpdate.mockImplementation(
    async (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) => {
      if (!matchesId(filter._id, state.order._id)) {
        return null;
      }
      if (filter.status && filter.status !== state.order.status) {
        return null;
      }
      if (
        filter.paymentStatus &&
        filter.paymentStatus !== state.order.paymentStatus
      ) {
        return null;
      }
      Object.assign(state.order, update.$set ?? {});
      return { ...state.order };
    },
  );

  batchModel.findById.mockImplementation((id: unknown) =>
    leanValue(matchesId(id, state.batch._id) ? { ...state.batch } : null),
  );
  batchModel.findOneAndUpdate.mockImplementation(
    (
      filter: Record<string, unknown>,
      update: {
        $inc?: Record<string, number>;
        $addToSet?: Record<string, unknown>;
      },
    ) => {
      if (!matchesId(filter._id, state.batch._id)) {
        return leanValue(null);
      }
      if (filter.status && filter.status !== state.batch.status) {
        return leanValue(null);
      }
      const minAvailable = (filter.availableKg as { $gte?: number } | undefined)
        ?.$gte;
      if (
        typeof minAvailable === "number" &&
        (state.batch.availableKg as number) < minAvailable
      ) {
        return leanValue(null);
      }
      const neOrderId = (
        filter.appliedOrderIds as { $ne?: unknown } | undefined
      )?.$ne;
      const applied = state.batch.appliedOrderIds as unknown[];
      if (
        neOrderId !== undefined &&
        applied.some((id) => matchesId(id, neOrderId))
      ) {
        return leanValue(null);
      }
      const restoredIds = state.batch.restoredOrderIds as unknown[];
      const neRestoredId = (
        filter.restoredOrderIds as { $ne?: unknown } | undefined
      )?.$ne;
      if (
        neRestoredId !== undefined &&
        restoredIds.some((id) => matchesId(id, neRestoredId))
      ) {
        return leanValue(null);
      }
      if (
        filter.appliedOrderIds !== undefined &&
        !neOrderId &&
        !applied.some((id) => matchesId(id, filter.appliedOrderIds))
      ) {
        return leanValue(null);
      }
      if (update.$inc?.availableKg) {
        state.batch.availableKg =
          (state.batch.availableKg as number) + update.$inc.availableKg;
      }
      const pullOrderId = (
        (update as { $pull?: Record<string, unknown> }).$pull
          ?.appliedOrderIds
      );
      if (pullOrderId !== undefined) {
        state.batch.appliedOrderIds = applied.filter(
          (id) => !matchesId(id, pullOrderId),
        );
      }
      if (update.$addToSet?.appliedOrderIds !== undefined) {
        const nextId = update.$addToSet.appliedOrderIds;
        if (!applied.some((id) => matchesId(id, nextId))) {
          applied.push(nextId);
        }
      }
      if (update.$addToSet?.restoredOrderIds !== undefined) {
        const nextId = update.$addToSet.restoredOrderIds;
        if (!restoredIds.some((id) => matchesId(id, nextId))) {
          restoredIds.push(nextId);
        }
      }
      return leanValue({ ...state.batch });
    },
  );

  paymentModel.findOne.mockImplementation((filter: Record<string, unknown>) => {
    if (!state.payment) {
      return leanValue(null);
    }
    if (
      "valId" in filter &&
      !("orderId" in filter) &&
      filter.valId === state.payment.valId
    ) {
      return leanValue({ ...state.payment });
    }
    if (
      matchesId(filter.orderId, state.payment.orderId) &&
      filter.tranId === state.payment.tranId
    ) {
      return leanValue({ ...state.payment });
    }
    return leanValue(null);
  });
  paymentModel.findById.mockImplementation((id: unknown) =>
    leanValue(
      state.payment && matchesId(id, state.payment._id)
        ? { ...state.payment }
        : null,
    ),
  );
  paymentModel.create.mockImplementation(
    async (document: Record<string, unknown>) => {
      if (state.payment) {
        const err = new Error("duplicate key") as Error & { code: number };
        err.code = 11000;
        throw err;
      }
      state.payment = { _id: paymentId, ...document };
      return { ...state.payment };
    },
  );
  paymentModel.findOneAndUpdate.mockImplementation(
    (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) => {
      if (!state.payment || !matchesId(filter._id, state.payment._id)) {
        return leanValue(null);
      }
      const stockFilter = filter.stockState as { $nin?: string[] } | undefined;
      if (
        stockFilter?.$nin &&
        stockFilter.$nin.includes(String(state.payment.stockState ?? ""))
      ) {
        return leanValue(null);
      }
      const syncFilter = filter.orderSyncState as { $ne?: string } | undefined;
      if (syncFilter?.$ne && state.payment.orderSyncState === syncFilter.$ne) {
        return leanValue(null);
      }
      if (filter.resolutionOutcome) {
        const resolutionFilter = filter.resolutionOutcome as
          | { $ne?: string }
          | string;
        if (
          typeof resolutionFilter === "object" &&
          "$ne" in resolutionFilter
            ? state.payment.resolutionOutcome === resolutionFilter.$ne
            : state.payment.resolutionOutcome !== resolutionFilter
        ) {
          return leanValue(null);
        }
      }
      Object.assign(state.payment, update.$set ?? {});
      return leanValue({ ...state.payment });
    },
  );

  return state;
};

describe("payment service", () => {
  const originalExpiryMinutes = process.env.PENDING_ORDER_EXPIRY_MINUTES;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PENDING_ORDER_EXPIRY_MINUTES = "30";
    createInMemoryState();
    paymentModel.find.mockReturnValue(findValue([]));
    ssl.createPaymentSession.mockResolvedValue({
      gatewayUrl: "https://sandbox.sslcommerz.com/pay",
    });
    ssl.validateSslPayment.mockResolvedValue(validValidation);
    ssl.querySslTransactionByTranId.mockResolvedValue({
      connected: true,
      transactions: [],
    });
  });

  afterEach(() => {
    if (originalExpiryMinutes === undefined) {
      delete process.env.PENDING_ORDER_EXPIRY_MINUTES;
    } else {
      process.env.PENDING_ORDER_EXPIRY_MINUTES = originalExpiryMinutes;
    }
  });

  it("uses stored order amount and tranId for session initialization", async () => {
    const result = await initializePayment({ orderId }, buyer);

    expect(ssl.createPaymentSession).toHaveBeenCalledWith(
      expect.objectContaining({
        tranId,
        amount: 1030,
        currency: "BDT",
        customerEmail: "buyer@example.com",
      }),
    );
    expect(result).toEqual({
      gatewayUrl: "https://sandbox.sslcommerz.com/pay",
      tranId,
      orderId,
    });
  });

  it("rejects payment initialization when the batch is cancelled", async () => {
    createInMemoryState({ batch: { status: "cancelled" } });

    await expect(initializePayment({ orderId }, buyer)).rejects.toMatchObject({
      status: 409,
      code: "BATCH_NOT_OPEN",
    });
    expect(ssl.createPaymentSession).not.toHaveBeenCalled();
  });

  it("expires an overdue order before creating a gateway session", async () => {
    const state = createInMemoryState({
      order: { createdAt: new Date(Date.now() - 31 * 60_000) },
    });

    await expect(initializePayment({ orderId }, buyer)).rejects.toMatchObject({
      status: 409,
      code: "ORDER_EXPIRED",
    });

    expect(state.order.status).toBe("failed");
    expect(ssl.createPaymentSession).not.toHaveBeenCalled();
  });

  it("rechecks the expiry cutoff after gateway session creation", async () => {
    const state = createInMemoryState();
    ssl.createPaymentSession.mockImplementation(async () => {
      state.order.createdAt = new Date(Date.now() - 31 * 60_000);
      return { gatewayUrl: "https://sandbox.sslcommerz.com/pay" };
    });

    await expect(initializePayment({ orderId }, buyer)).rejects.toMatchObject({
      status: 409,
      code: "ORDER_EXPIRED",
    });

    expect(state.order.status).toBe("failed");
  });

  it("records a verified overdue payment for refund without confirming or deducting stock", async () => {
    const state = createInMemoryState({
      order: { createdAt: new Date(Date.now() - 31 * 60_000) },
    });

    const result = await handleSuccessCallback(successBody);

    expect(result).toMatchObject({
      outcome: "refund_pending",
      verified: true,
      valid: true,
      stockDeducted: false,
    });
    expect(state.payment).toMatchObject({
      status: "VALID",
      resolutionOutcome: "refund_pending",
      orderSyncState: "completed",
    });
    expect(state.order).toMatchObject({
      status: "cancelled",
      paymentStatus: "refund_pending",
    });
    expect(state.batch.availableKg).toBe(50);
  });

  it("validates SSL data, applies durable batch marker, and confirms order", async () => {
    const state = createInMemoryState();

    const result = await handleSuccessCallback(successBody);

    expect(ssl.validateSslPayment).toHaveBeenCalledWith("VAL123");
    expect(state.batch.availableKg).toBe(40);
    expect(state.batch.appliedOrderIds).toEqual([orderId]);
    expect(state.payment).toMatchObject({
      status: "VALID",
      valId: "VAL123",
      stockState: "deducted",
      orderSyncState: "completed",
      resolutionOutcome: "confirmed",
    });
    expect(state.order).toMatchObject({
      status: "confirmed",
      paymentStatus: "paid",
    });
    expect(result).toMatchObject({
      outcome: "confirmed",
      duplicate: false,
      verified: true,
      valid: true,
      stockDeducted: true,
    });
  });

  it("rejects high-risk (risk_level=1) and empty val_id validation responses", async () => {
    const state = createInMemoryState();

    ssl.validateSslPayment.mockResolvedValue({
      ...validValidation,
      riskLevel: "1",
    });
    const risky = await handleSuccessCallback(successBody);
    expect(risky).toMatchObject({
      payment: null,
      outcome: "unverified",
      verified: false,
    });
    expect(state.order).toMatchObject({ status: "pending", paymentStatus: "unpaid" });

    ssl.validateSslPayment.mockResolvedValue({
      ...validValidation,
      valId: "",
    });
    const missingValId = await handleSuccessCallback(successBody);
    expect(missingValId).toMatchObject({
      payment: null,
      outcome: "unverified",
      verified: false,
    });
    expect(state.payment).toBeNull();
  });

  it("returns 409 VAL_ID_CONFLICT instead of 404 when valId belongs to another order", async () => {
    createInMemoryState();
    paymentModel.create.mockRejectedValue({
      code: 11000,
      keyPattern: { valId: 1 },
      keyValue: { valId: "VAL123" },
    });

    await expect(handleSuccessCallback(successBody)).rejects.toMatchObject({
      status: 409,
      code: "VAL_ID_CONFLICT",
    });
  });

  it("never leaves paid order stuck unpaid when batch cancel flips order right before confirm", async () => {
    const state = createInMemoryState();
    let firstOrderUpdate = true;

    orderModel.findOneAndUpdate.mockImplementation(
      async (
        filter: Record<string, unknown>,
        update: { $set?: Record<string, unknown> },
      ) => {
        if (firstOrderUpdate && filter.status === "pending") {
          firstOrderUpdate = false;
          // Simulate concurrent batch cancellation flipping batch and pending order.
          state.batch.status = "cancelled";
          state.order.status = "cancelled";
          state.order.paymentStatus = "unpaid";
          return null;
        }
        if (!matchesId(filter._id, state.order._id)) {
          return null;
        }
        if (filter.status && filter.status !== state.order.status) {
          return null;
        }
        if (
          filter.paymentStatus &&
          filter.paymentStatus !== state.order.paymentStatus
        ) {
          return null;
        }
        Object.assign(state.order, update.$set ?? {});
        return { ...state.order };
      },
    );

    const result = await handleSuccessCallback(successBody);

    expect(state.order).toMatchObject({
      status: "cancelled",
      paymentStatus: "refund_pending",
    });
    expect(state.payment).toMatchObject({
      status: "VALID",
      stockState: "deducted",
      orderSyncState: "completed",
      resolutionOutcome: "refund_pending",
    });
    expect(result).toMatchObject({
      outcome: "refund_pending",
      valid: true,
      stockDeducted: true,
    });
  });

  it("upgrades confirmed order to refund_pending when batch cancels during confirm", async () => {
    const state = createInMemoryState();
    let confirmedOnce = false;

    orderModel.findOneAndUpdate.mockImplementation(
      async (
        filter: Record<string, unknown>,
        update: { $set?: Record<string, unknown> },
      ) => {
        if (!matchesId(filter._id, state.order._id)) {
          return null;
        }
        if (filter.status && filter.status !== state.order.status) {
          return null;
        }
        if (
          filter.paymentStatus &&
          filter.paymentStatus !== state.order.paymentStatus
        ) {
          return null;
        }
        Object.assign(state.order, update.$set ?? {});
        if (!confirmedOnce && state.order.status === "confirmed") {
          confirmedOnce = true;
          // Batch cancelled right after markOrderConfirmed succeeded.
          state.batch.status = "cancelled";
        }
        return { ...state.order };
      },
    );

    const result = await handleSuccessCallback(successBody);

    expect(state.order).toMatchObject({
      status: "cancelled",
      paymentStatus: "refund_pending",
    });
    expect(state.payment).toMatchObject({
      status: "VALID",
      resolutionOutcome: "refund_pending",
      orderSyncState: "completed",
    });
    expect(result).toMatchObject({
      outcome: "refund_pending",
      stockDeducted: true,
    });
  });

  it("returns refund_pending on duplicate callback after post-deduction batch cancel", async () => {
    createInMemoryState({
      order: { status: "cancelled", paymentStatus: "refund_pending" },
      batch: { status: "cancelled", availableKg: 40, appliedOrderIds: [orderId] },
      payment: {
        ...basePayment,
        stockState: "deducted",
        orderSyncState: "completed",
        resolutionOutcome: "refund_pending",
      },
    });

    const result = await handleSuccessCallback(successBody);
    expect(result).toMatchObject({
      outcome: "refund_pending",
      duplicate: true,
      stockDeducted: true,
    });

    // Legacy completed doc missing resolutionOutcome falls back to order state.
    createInMemoryState({
      order: { status: "cancelled", paymentStatus: "refund_pending" },
      batch: { status: "cancelled", availableKg: 40, appliedOrderIds: [orderId] },
      payment: {
        ...basePayment,
        stockState: "deducted",
        orderSyncState: "completed",
        resolutionOutcome: undefined,
      },
    });

    const legacyResult = await handleSuccessCallback(successBody);
    expect(legacyResult).toMatchObject({
      outcome: "refund_pending",
      duplicate: true,
      stockDeducted: true,
    });
  });

  it("reconciles a completed payment against persisted batch cancellation state", async () => {
    const state = createInMemoryState({
      order: { status: "cancelled", paymentStatus: "refund_pending" },
      batch: {
        status: "cancelled",
        availableKg: 40,
        appliedOrderIds: [orderId],
      },
      payment: {
        ...basePayment,
        stockState: "deducted",
        orderSyncState: "completed",
        resolutionOutcome: "confirmed",
      },
    });

    const result = await handleSuccessCallback(successBody);

    expect(result).toMatchObject({
      outcome: "refund_pending",
      duplicate: true,
      stockDeducted: true,
    });
    expect(state.batch).toMatchObject({
      availableKg: 50,
      appliedOrderIds: [],
      restoredOrderIds: [orderId],
    });
    expect(state.payment?.resolutionOutcome).toBe("refund_pending");
  });

  it("does not deduct stock for an already-cancelled order on an open batch", async () => {
    const state = createInMemoryState({
      order: { status: "cancelled", paymentStatus: "unpaid" },
      batch: { status: "open", availableKg: 50, appliedOrderIds: [] },
    });

    const result = await handleSuccessCallback(successBody);

    expect(batchModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(state.batch.availableKg).toBe(50);
    expect(state.batch.appliedOrderIds).toEqual([]);
    expect(state.order).toMatchObject({
      status: "cancelled",
      paymentStatus: "refund_pending",
    });
    expect(state.payment).toMatchObject({
      status: "VALID",
      stockState: "insufficient",
      resolutionOutcome: "refund_pending",
    });
    expect(result).toMatchObject({
      outcome: "refund_pending",
      stockDeducted: false,
    });
  });

  it("throws 409 PAYMENT_STATE_CONFLICT if payment disappears during concurrent update", async () => {
    createInMemoryState({
      payment: {
        ...basePayment,
        stockState: "pending",
        orderSyncState: "pending",
      },
    });
    paymentModel.findOneAndUpdate.mockReturnValue(leanValue(null));
    paymentModel.findById.mockReturnValue(leanValue(null));

    await expect(handleSuccessCallback(successBody)).rejects.toMatchObject({
      status: 409,
      code: "PAYMENT_STATE_CONFLICT",
    });
  });

  it("heals legacy VALID payments without double-deduction even if stockState defaulted to pending", async () => {
    const state = createInMemoryState({
      order: { status: "confirmed", paymentStatus: "paid" },
      batch: { availableKg: 40, appliedOrderIds: [] },
      payment: {
        ...basePayment,
        stockState: "pending",
        orderSyncState: "pending",
        resolutionOutcome: undefined,
      },
    });

    const result = await handleSuccessCallback(successBody);

    expect(batchModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(state.batch.availableKg).toBe(40);
    expect(state.payment).toMatchObject({
      stockState: "deducted",
      orderSyncState: "completed",
      resolutionOutcome: "confirmed",
    });
    expect(result).toMatchObject({
      outcome: "confirmed",
      stockDeducted: true,
    });
  });

  it("throws 502 on IPN when query API fails or APIConnect is not DONE", async () => {
    const state = createInMemoryState();
    ssl.querySslTransactionByTranId.mockRejectedValue(new Error("timeout"));

    await expect(
      handleIpnCallback({ tran_id: tranId, status: "FAILED" }),
    ).rejects.toMatchObject({
      status: 502,
      code: "SSL_QUERY_UNAVAILABLE",
    });
    expect(state.order).toMatchObject({ status: "pending", paymentStatus: "unpaid" });

    ssl.querySslTransactionByTranId.mockResolvedValue({
      connected: false,
      transactions: [],
    });

    await expect(
      handleIpnCallback({ tran_id: tranId, status: "CANCELLED" }),
    ).rejects.toMatchObject({
      status: 502,
      code: "SSL_QUERY_UNAVAILABLE",
    });
  });

  it("falls through to query API when FAILED IPN includes a non-valid val_id", async () => {
    const state = createInMemoryState();
    ssl.validateSslPayment.mockResolvedValue({
      ...validValidation,
      status: "INVALID_TRANSACTION",
    });
    ssl.querySslTransactionByTranId.mockResolvedValue({
      connected: true,
      transactions: [
        { status: "FAILED", tranId, amount: 1030, currency: "BDT" },
      ],
    });

    const result = await handleIpnCallback({
      tran_id: tranId,
      val_id: "ATTEMPT-VAL",
      status: "FAILED",
    });

    expect(result).toMatchObject({
      outcome: "failed",
      verified: true,
      valid: false,
    });
    expect(state.order).toMatchObject({ status: "failed", paymentStatus: "unpaid" });
  });

  it("blocks FAILED/CANCELLED when query API contains an unverified VALID candidate", async () => {
    const state = createInMemoryState();
    ssl.querySslTransactionByTranId.mockResolvedValue({
      connected: true,
      transactions: [
        { status: "VALID", tranId, amount: 1030, currency: "BDT" },
        { status: "FAILED", tranId, amount: 1030, currency: "BDT" },
      ],
    });

    const result = await handleFailCallback({ tran_id: tranId });

    expect(result).toMatchObject({
      payment: null,
      outcome: "unverified",
      verified: false,
    });
    expect(state.order).toMatchObject({ status: "pending", paymentStatus: "unpaid" });
  });

  it("flags mismatched val_id on duplicate IPN while still completing recovery", async () => {
    const state = createInMemoryState({
      payment: {
        ...basePayment,
        valId: "REAL-VAL",
        stockState: "deducted",
        orderSyncState: "pending",
      },
    });

    const result = await handleIpnCallback({
      tran_id: tranId,
      val_id: "OTHER-VAL",
      status: "VALID",
    });

    expect(state.payment?.orderSyncState).toBe("completed");
    expect(state.order).toMatchObject({
      status: "confirmed",
      paymentStatus: "paid",
    });
    expect(result).toMatchObject({
      outcome: "confirmed",
      duplicate: true,
      verified: false,
    });
  });

  it("deducts stock exactly once across concurrent success and IPN callbacks", async () => {
    const state = createInMemoryState();

    const results = await Promise.all([
      handleSuccessCallback(successBody),
      handleIpnCallback({ ...successBody, status: "VALID" }),
      handleSuccessCallback(successBody),
    ]);

    expect(state.batch.availableKg).toBe(40);
    expect(state.batch.appliedOrderIds).toEqual([orderId]);
    expect(state.order).toMatchObject({
      status: "confirmed",
      paymentStatus: "paid",
    });
    expect(state.payment).toMatchObject({
      status: "VALID",
      stockState: "deducted",
      orderSyncState: "completed",
      resolutionOutcome: "confirmed",
    });
    expect(results.every((r) => r.outcome === "confirmed")).toBe(true);
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
  });

  it.each([
    ["expiry", "failed"],
    ["buyer cancellation", "cancelled"],
  ])("restores deducted stock exactly once when %s wins before order confirmation", async (
    _race,
    winningStatus,
  ) => {
    const state = createInMemoryState();
    orderModel.findOneAndUpdate.mockImplementation(
      async (
        filter: Record<string, unknown>,
        update: { $set?: Record<string, unknown> },
      ) => {
        if (update.$set?.status === "confirmed") {
          state.order.status = winningStatus;
          state.order.paymentStatus = "unpaid";
          return null;
        }
        if (
          !matchesId(filter._id, state.order._id) ||
          (filter.paymentStatus &&
            filter.paymentStatus !== state.order.paymentStatus)
        ) {
          return null;
        }
        Object.assign(state.order, update.$set ?? {});
        return { ...state.order };
      },
    );

    const result = await handleSuccessCallback(successBody);

    expect(result.outcome).toBe("refund_pending");
    expect(state.order).toMatchObject({
      status: "cancelled",
      paymentStatus: "refund_pending",
    });
    expect(state.batch).toMatchObject({
      availableKg: 50,
      appliedOrderIds: [],
      restoredOrderIds: [orderId],
    });
    expect(state.payment).toMatchObject({
      status: "VALID",
      stockState: "deducted",
      resolutionOutcome: "refund_pending",
    });
  });

  it("ignores unverified fail/cancel and reconciles spoofed fail when payment is VALID", async () => {
    const unverifiedState = createInMemoryState();
    const failResult = await handleFailCallback({ tran_id: tranId });
    expect(failResult).toMatchObject({
      payment: null,
      outcome: "unverified",
      verified: false,
    });
    expect(unverifiedState.order.status).toBe("pending");

    const cancelState = createInMemoryState();
    ssl.querySslTransactionByTranId.mockRejectedValueOnce(new Error("timeout"));
    const cancelResult = await handleCancelCallback({ tran_id: tranId });
    expect(cancelResult).toMatchObject({
      payment: null,
      outcome: "unverified",
      verified: false,
    });
    expect(cancelState.order.status).toBe("pending");

    const spoofedState = createInMemoryState();
    ssl.querySslTransactionByTranId.mockResolvedValue({
      connected: true,
      transactions: [
        {
          status: "VALID",
          valId: "VAL123",
          tranId,
          amount: 1030,
          currency: "BDT",
        },
      ],
    });
    const reconciled = await handleFailCallback({ tran_id: tranId });
    expect(reconciled).toMatchObject({
      outcome: "confirmed",
      verified: true,
      valid: true,
      stockDeducted: true,
    });
    expect(spoofedState.batch.availableKg).toBe(40);
    expect(spoofedState.order).toMatchObject({
      status: "confirmed",
      paymentStatus: "paid",
    });
  });

  it("recovers crash after CANCELLED payment insert before order sync", async () => {
    const cancelState = createInMemoryState({
      payment: {
        ...basePayment,
        valId: undefined,
        status: "CANCELLED",
        stockState: "not_applicable",
        orderSyncState: "pending",
      },
    });

    const recoveredCancel = await handleCancelCallback({ tran_id: tranId });
    expect(recoveredCancel).toMatchObject({
      outcome: "cancelled",
      duplicate: true,
      recovered: true,
    });
    expect(cancelState.order).toMatchObject({
      status: "cancelled",
      paymentStatus: "unpaid",
    });
    expect(cancelState.payment?.orderSyncState).toBe("completed");
  });

  it("filters buyer history by JWT email and admin listing is unrestricted", async () => {
    await listMyPayments(buyer);
    expect(paymentModel.find).toHaveBeenCalledWith({
      buyerEmail: "buyer@example.com",
    });

    await listAdminPayments();
    expect(paymentModel.find).toHaveBeenCalledWith({});
  });
});
