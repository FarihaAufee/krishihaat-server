import type Stripe from "stripe";
import type { AuthenticatedUser } from "../../auth/identity.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleStripeWebhookEvent,
  initializePayment,
  listAdminPayments,
  listMyPayments,
} from "./payment.service.js";

const {
  state,
  paymentModel,
  orderModel,
  batchModel,
  checkoutSessions,
} = vi.hoisted(() => ({
  state: {
    order: {} as Record<string, unknown>,
    batch: {} as Record<string, unknown>,
    payment: null as Record<string, unknown> | null,
  },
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
  checkoutSessions: {
    create: vi.fn(),
  },
}));

vi.mock("./payment.model.js", () => ({ Payment: paymentModel }));
vi.mock("../orders/order.model.js", () => ({ Order: orderModel }));
vi.mock("../batches/batch.model.js", () => ({ Batch: batchModel }));
vi.mock("../../config/env.js", () => ({
  getClientOrigins: () => ["http://localhost:3000"],
}));
vi.mock("../../config/stripe.js", () => ({
  getStripeClient: () => ({ checkout: { sessions: checkoutSessions } }),
}));

const orderId = "507f1f77bcf86cd799439011";
const batchId = "507f191e810c19729de860ea";
const paymentId = "507f1f77bcf86cd799439012";
const tranId = "KH-TEST-0001";
const createdAt = new Date();

const buyer: AuthenticatedUser = {
  id: "buyer-1",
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

const baseBatch = {
  _id: batchId,
  status: "open",
  availableKg: 50,
  appliedOrderIds: [] as string[],
  restoredOrderIds: [] as string[],
};

const basePayment = {
  _id: paymentId,
  orderId,
  batchId,
  tranId,
  amount: 1030,
  currency: "BDT",
  status: "PENDING",
  stockState: "pending",
  orderSyncState: "pending",
  buyerEmail: "buyer@example.com",
  operatorEmail: "operator@example.com",
  cropName: "Mango",
  createdAt,
};

const sessionUrl = "https://checkout.stripe.test/session";
const sessionId = "cs_test_checkout_1";
const sessionResponse = () => ({
  id: sessionId,
  url: sessionUrl,
  status: "open",
  mode: "payment",
  metadata: {
    orderId,
    paymentId,
    tranId,
  },
});

const leanValue = (value: unknown) => ({
  lean: vi.fn().mockResolvedValue(value),
});

const sortedValue = (value: unknown[]) => ({
  sort: vi.fn(() => ({ lean: vi.fn().mockResolvedValue(value) })),
});

const matchesId = (left: unknown, right: unknown): boolean =>
  String(left) === String(right);

const createInMemoryState = (
  overrides: {
    order?: Record<string, unknown>;
    batch?: Record<string, unknown>;
    payment?: Record<string, unknown> | null;
  } = {},
) => {
  state.order = { ...baseOrder, ...overrides.order };
  state.batch = {
    ...baseBatch,
    appliedOrderIds: [],
    restoredOrderIds: [],
    ...overrides.batch,
  };
  state.payment = overrides.payment ? { ...overrides.payment } : null;

  orderModel.findById.mockImplementation((id: unknown) =>
    leanValue(matchesId(id, state.order._id) ? { ...state.order } : null),
  );
  orderModel.findOne.mockImplementation((filter: Record<string, unknown>) =>
    leanValue(filter.tranId === state.order.tranId ? { ...state.order } : null),
  );
  orderModel.findOneAndUpdate.mockImplementation(
    async (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
    ) => {
      if (!matchesId(filter._id, state.order._id)) return null;
      if (filter.status && filter.status !== state.order.status) return null;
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
      const applied = state.batch.appliedOrderIds as unknown[];
      const restored = state.batch.restoredOrderIds as unknown[];
      if (!matchesId(filter._id, state.batch._id)) return leanValue(null);
      if (filter.status && filter.status !== state.batch.status) {
        return leanValue(null);
      }
      const minimum = (
        filter.availableKg as { $gte?: number } | undefined
      )?.$gte;
      if (typeof minimum === "number" && Number(state.batch.availableKg) < minimum) {
        return leanValue(null);
      }
      const appliedNot = (
        filter.appliedOrderIds as { $ne?: unknown } | undefined
      )?.$ne;
      if (appliedNot && applied.some((id) => matchesId(id, appliedNot))) {
        return leanValue(null);
      }
      const restoredNot = (
        filter.restoredOrderIds as { $ne?: unknown } | undefined
      )?.$ne;
      if (restoredNot && restored.some((id) => matchesId(id, restoredNot))) {
        return leanValue(null);
      }
      if (update.$inc?.availableKg) {
        state.batch.availableKg =
          Number(state.batch.availableKg) + update.$inc.availableKg;
      }
      const nextId = update.$addToSet?.appliedOrderIds;
      if (nextId && !applied.some((id) => matchesId(id, nextId))) {
        applied.push(nextId);
      }
      return leanValue({ ...state.batch });
    },
  );

  paymentModel.findOne.mockImplementation((filter: Record<string, unknown>) =>
    leanValue(
      state.payment &&
        matchesId(filter.orderId, state.payment.orderId) &&
        filter.tranId === state.payment.tranId
        ? { ...state.payment }
        : null,
    ),
  );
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
        const duplicate = new Error("duplicate key") as Error & { code: number };
        duplicate.code = 11000;
        throw duplicate;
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
      if (filter.status && filter.status !== state.payment.status) {
        return leanValue(null);
      }
      const sessionIdFilter = filter.stripeSessionId as
        | { $exists?: boolean }
        | string
        | undefined;
      if (
        typeof sessionIdFilter === "object" &&
        sessionIdFilter.$exists === false &&
        state.payment.stripeSessionId !== undefined
      ) {
        return leanValue(null);
      }
      if (
        typeof sessionIdFilter === "string" &&
        sessionIdFilter !== state.payment.stripeSessionId
      ) {
        return leanValue(null);
      }
      const stockFilter = filter.stockState as { $nin?: string[] } | undefined;
      if (
        stockFilter?.$nin?.includes(String(state.payment.stockState ?? ""))
      ) {
        return leanValue(null);
      }
      const syncFilter = filter.orderSyncState as { $ne?: string } | undefined;
      if (syncFilter?.$ne && state.payment.orderSyncState === syncFilter.$ne) {
        return leanValue(null);
      }
      const outcomeFilter = filter.resolutionOutcome as
        | { $ne?: string }
        | string
        | undefined;
      if (
        typeof outcomeFilter === "string" &&
        state.payment.resolutionOutcome !== outcomeFilter
      ) {
        return leanValue(null);
      }
      if (
        outcomeFilter &&
        typeof outcomeFilter === "object" &&
        "$ne" in outcomeFilter &&
        state.payment.resolutionOutcome === outcomeFilter.$ne
      ) {
        return leanValue(null);
      }
      Object.assign(state.payment, update.$set ?? {});
      return leanValue({ ...state.payment });
    },
  );
  paymentModel.find.mockReturnValue(sortedValue([]));

  return { order: state.order, batch: state.batch };
};

const stripeEvent = (
  type: string,
  overrides: Record<string, unknown> = {},
  livemode = false,
): Stripe.Event =>
  ({
    id: "evt_test_1",
    type,
    livemode,
    data: {
      object: {
        id: sessionId,
        mode: "payment",
        payment_status: "paid",
        status: "complete",
        amount_total: 103000,
        currency: "bdt",
        payment_intent: "pi_test_1",
        metadata: { orderId, paymentId, tranId },
        ...overrides,
      },
    },
  }) as Stripe.Event;

describe("Stripe payment service", () => {
  const originalExpiryMinutes = process.env.PENDING_ORDER_EXPIRY_MINUTES;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PENDING_ORDER_EXPIRY_MINUTES = "30";
    createInMemoryState();
    checkoutSessions.create.mockResolvedValue(sessionResponse());
  });

  afterEach(() => {
    if (originalExpiryMinutes === undefined) {
      delete process.env.PENDING_ORDER_EXPIRY_MINUTES;
    } else {
      process.env.PENDING_ORDER_EXPIRY_MINUTES = originalExpiryMinutes;
    }
  });

  it("uses stored order data and a stable Stripe idempotency key", async () => {
    const result = await initializePayment({ orderId }, buyer);

    expect(checkoutSessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "payment",
        customer_email: "buyer@example.com",
        client_reference_id: tranId,
        metadata: { orderId, paymentId, tranId },
        line_items: [
          expect.objectContaining({
            quantity: 1,
            price_data: expect.objectContaining({
              currency: "bdt",
              unit_amount: 103000,
            }),
          }),
        ],
      }),
      { idempotencyKey: `checkout-${tranId}` },
    );
    expect(state.payment).toMatchObject({
      amount: 1030,
      status: "PENDING",
      stripeSessionId: sessionId,
    });
    expect(result).toEqual({ gatewayUrl: sessionUrl, tranId, orderId });
  });

  it("allows an operator to use buyer payment APIs", async () => {
    await expect(
      initializePayment({ orderId }, { ...buyer, role: "operator" }),
    ).resolves.toMatchObject({ gatewayUrl: sessionUrl });
    expect(checkoutSessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer_email: "buyer@example.com" }),
      { idempotencyKey: `checkout-${tranId}` },
    );
  });

  it("rejects client-supplied prices and refuses a cancelled batch", async () => {
    await expect(
      initializePayment({ orderId, amount: 1 }, buyer),
    ).rejects.toMatchObject({ status: 400 });
    expect(checkoutSessions.create).not.toHaveBeenCalled();

    createInMemoryState({ batch: { status: "cancelled" } });
    await expect(initializePayment({ orderId }, buyer)).rejects.toMatchObject({
      status: 409,
      code: "BATCH_NOT_OPEN",
    });
  });

  it("retries Stripe session creation after a crash using the persisted pending payment", async () => {
    checkoutSessions.create
      .mockRejectedValueOnce(new Error("network timeout"))
      .mockResolvedValueOnce(sessionResponse());

    await expect(initializePayment({ orderId }, buyer)).rejects.toMatchObject({
      code: "STRIPE_SESSION_UNAVAILABLE",
    });
    expect(state.payment).toMatchObject({ status: "PENDING" });

    await expect(initializePayment({ orderId }, buyer)).resolves.toMatchObject({
      gatewayUrl: sessionUrl,
    });
    expect(paymentModel.create).toHaveBeenCalledTimes(1);
    expect(checkoutSessions.create).toHaveBeenCalledTimes(2);
  });

  it("deducts stock only for a matching paid Stripe webhook", async () => {
    createInMemoryState({ payment: { ...basePayment, stripeSessionId: sessionId } });

    await handleStripeWebhookEvent(
      stripeEvent("checkout.session.completed"),
    );

    expect(state.batch).toMatchObject({
      availableKg: 40,
      appliedOrderIds: [orderId],
    });
    expect(state.order).toMatchObject({
      status: "confirmed",
      paymentStatus: "paid",
    });
    expect(state.payment).toMatchObject({
      status: "VALID",
      stripePaymentIntentId: "pi_test_1",
      stockState: "deducted",
      orderSyncState: "completed",
      resolutionOutcome: "confirmed",
    });
  });

  it("ignores mismatched amount, order metadata, or Checkout Session id", async () => {
    createInMemoryState({ payment: { ...basePayment, stripeSessionId: sessionId } });

    await handleStripeWebhookEvent(
      stripeEvent("checkout.session.completed", { amount_total: 100 }),
    );
    await handleStripeWebhookEvent(
      stripeEvent("checkout.session.completed", {
        metadata: { orderId, paymentId, tranId: "another-order" },
      }),
    );
    await handleStripeWebhookEvent(
      stripeEvent("checkout.session.completed", { id: "cs_test_other" }),
    );
    await handleStripeWebhookEvent(
      stripeEvent("checkout.session.completed", { id: "cs_live_not_test" }),
    );
    await handleStripeWebhookEvent(
      stripeEvent("checkout.session.completed", {}, true),
    );

    expect(state.batch.availableKg).toBe(50);
    expect(state.order.paymentStatus).toBe("unpaid");
    expect(state.payment.status).toBe("PENDING");
  });

  it("does not finalize an unpaid completed event and only deducts once on duplicate paid events", async () => {
    createInMemoryState({ payment: { ...basePayment, stripeSessionId: sessionId } });

    await handleStripeWebhookEvent(
      stripeEvent("checkout.session.completed", { payment_status: "unpaid" }),
    );
    expect(state.batch.availableKg).toBe(50);

    await Promise.all([
      handleStripeWebhookEvent(stripeEvent("checkout.session.completed")),
      handleStripeWebhookEvent(stripeEvent("checkout.session.completed")),
      handleStripeWebhookEvent(
        stripeEvent("checkout.session.async_payment_succeeded"),
      ),
    ]);

    expect(state.batch.availableKg).toBe(40);
    expect(state.batch.appliedOrderIds).toEqual([orderId]);
    expect(state.payment).toMatchObject({
      status: "VALID",
      stockState: "deducted",
      orderSyncState: "completed",
    });
  });

  it("recovers terminal webhook processing and never deducts stock for expired sessions", async () => {
    createInMemoryState({ payment: { ...basePayment, stripeSessionId: sessionId } });
    await handleStripeWebhookEvent(
      stripeEvent("checkout.session.expired", {
        status: "expired",
        payment_status: "unpaid",
      }),
    );
    await handleStripeWebhookEvent(
      stripeEvent("checkout.session.expired", {
        status: "expired",
        payment_status: "unpaid",
      }),
    );

    expect(state.payment).toMatchObject({
      status: "CANCELLED",
      stockState: "not_applicable",
      orderSyncState: "completed",
    });
    expect(state.order).toMatchObject({
      status: "cancelled",
      paymentStatus: "unpaid",
    });
    expect(state.batch.availableKg).toBe(50);
  });

  it("marks an asynchronously failed Checkout Session without changing stock", async () => {
    createInMemoryState({ payment: { ...basePayment, stripeSessionId: sessionId } });

    await handleStripeWebhookEvent(
      stripeEvent("checkout.session.async_payment_failed", {
        payment_status: "unpaid",
      }),
    );

    expect(state.payment).toMatchObject({
      status: "FAILED",
      stockState: "not_applicable",
      orderSyncState: "completed",
    });
    expect(state.order).toMatchObject({
      status: "failed",
      paymentStatus: "unpaid",
    });
    expect(state.batch.availableKg).toBe(50);
  });

  it("does not oversell when stock is no longer sufficient after verified payment", async () => {
    createInMemoryState({
      batch: { availableKg: 5 },
      payment: { ...basePayment, stripeSessionId: sessionId },
    });

    await handleStripeWebhookEvent(stripeEvent("checkout.session.completed"));

    expect(state.batch.availableKg).toBe(5);
    expect(state.order).toMatchObject({
      status: "cancelled",
      paymentStatus: "refund_pending",
    });
    expect(state.payment).toMatchObject({
      status: "VALID",
      stockState: "insufficient",
      resolutionOutcome: "refund_pending",
      orderSyncState: "completed",
    });
  });

  it("leaves stock untouched and records refund resolution for a paid expired order", async () => {
    createInMemoryState({
      order: { createdAt: new Date(Date.now() - 31 * 60_000) },
      payment: { ...basePayment, stripeSessionId: sessionId },
    });

    await handleStripeWebhookEvent(stripeEvent("checkout.session.completed"));

    expect(state.batch.availableKg).toBe(50);
    expect(state.order).toMatchObject({
      status: "cancelled",
      paymentStatus: "refund_pending",
    });
    expect(state.payment).toMatchObject({
      status: "VALID",
      stockState: "insufficient",
      resolutionOutcome: "refund_pending",
      orderSyncState: "completed",
    });
  });

  it("recovers a verified payment after a crash between payment and order synchronization", async () => {
    createInMemoryState({
      order: { status: "confirmed", paymentStatus: "paid" },
      batch: { availableKg: 40, appliedOrderIds: [orderId] },
      payment: {
        ...basePayment,
        status: "VALID",
        stripeSessionId: sessionId,
        stockState: "deducted",
        orderSyncState: "pending",
      },
    });

    await handleStripeWebhookEvent(stripeEvent("checkout.session.completed"));

    expect(state.batch.availableKg).toBe(40);
    expect(state.payment).toMatchObject({
      status: "VALID",
      stockState: "deducted",
      orderSyncState: "completed",
    });
  });

  it("filters buyer history by authenticated email", async () => {
    await listMyPayments(buyer);
    expect(paymentModel.find).toHaveBeenCalledWith({
      buyerEmail: "buyer@example.com",
    });

    await listAdminPayments();
    expect(paymentModel.find).toHaveBeenCalledWith({});
  });
});
