import type { AuthenticatedUser } from "../../auth/identity.js";
import type Stripe from "stripe";
import { hasRoleCapability } from "../../auth/roles.js";
import { getClientOrigins } from "../../config/env.js";
import { getStripeClient } from "../../config/stripe.js";
import { Batch, type BatchDocument } from "../batches/batch.model.js";
import { Order, type OrderDocument } from "../orders/order.model.js";
import {
  getPendingOrderExpiryCutoff,
  isPendingOrderExpired,
} from "../orders/order-expiry.service.js";
import { restoreOrderStockOnce } from "../orders/order-stock.service.js";
import { PaymentError } from "./payment.errors.js";
import {
  Payment,
  type PaymentDocument,
  type PaymentResolutionOutcome,
  type PaymentStatus,
  type PaymentStockState,
} from "./payment.model.js";
import {
  parseInitializePaymentInput,
} from "./payment.validation.js";

type UserIdentity = {
  email: string;
};

type PaymentBase = {
  orderId: OrderDocument["_id"];
  batchId: OrderDocument["batchId"];
  tranId: string;
  amount: number;
  currency: string;
  buyerEmail: string;
  operatorEmail: string;
  cropName: string;
  createdAt: Date;
};

type EffectiveStockResolution = {
  stockState: "deducted" | "insufficient";
  batchCancelled: boolean;
  recovered: boolean;
};

export type PaymentResponse = {
  id: string;
  orderId: string;
  batchId: string;
  tranId: string;
  valId?: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  cardType?: string;
  buyerEmail: string;
  operatorEmail: string;
  cropName: string;
  createdAt: Date;
};

export type InitializePaymentResult = {
  gatewayUrl: string;
  tranId: string;
  orderId: string;
};

export type PaymentProcessingOutcome =
  | "confirmed"
  | "refund_pending"
  | "failed"
  | "cancelled";

export type PaymentProcessingResult = {
  payment: PaymentResponse;
  outcome: PaymentProcessingOutcome;
  orderId: string;
  tranId: string;
  duplicate: boolean;
  verified: boolean;
  valid?: boolean;
  stockDeducted?: boolean;
  recovered?: boolean;
};

const PAYMENT_CURRENCY = "BDT";
const STRIPE_CURRENCY = PAYMENT_CURRENCY.toLowerCase();

const toStripeMinorAmount = (amount: number): number | null => {
  const scaledAmount = amount * 100;
  const minorAmount = Math.round(scaledAmount);
  if (
    !Number.isFinite(scaledAmount) ||
    !Number.isSafeInteger(minorAmount) ||
    minorAmount <= 0 ||
    Math.abs(scaledAmount - minorAmount) > 0.000001
  ) {
    return null;
  }

  return minorAmount;
};

function orderNotFound(): never {
  throw new PaymentError(404, "Order not found", "ORDER_NOT_FOUND");
}

function requireBuyerIdentity(user: AuthenticatedUser): UserIdentity {
  if (!hasRoleCapability(user.role, "user")) {
    throw new PaymentError(403, "Only buyers can use payments", "BUYER_ONLY");
  }

  const email = user.email?.trim().toLowerCase();

  if (!email) {
    throw new PaymentError(
      403,
      "Authenticated buyer identity is incomplete",
      "BUYER_IDENTITY_MISSING",
    );
  }

  return { email };
}

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === 11000;

const toPaymentResponse = (payment: PaymentDocument): PaymentResponse => {
  const response: PaymentResponse = {
    id: payment._id.toString(),
    orderId: payment.orderId.toString(),
    batchId: payment.batchId.toString(),
    tranId: payment.tranId,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    buyerEmail: payment.buyerEmail,
    operatorEmail: payment.operatorEmail,
    cropName: payment.cropName,
    createdAt: payment.createdAt,
  };

  if (payment.valId) {
    response.valId = payment.valId;
  }

  if (payment.cardType) {
    response.cardType = payment.cardType;
  }

  return response;
};

const createPaymentBase = (order: OrderDocument): PaymentBase => ({
  orderId: order._id,
  batchId: order.batchId,
  tranId: order.tranId,
  amount: order.totalAmount,
  currency: "BDT",
  buyerEmail: order.buyerEmail,
  operatorEmail: order.operatorEmail,
  cropName: order.cropName,
  createdAt: new Date(),
});

const findPayment = async (
  orderId: string,
  tranId: string,
): Promise<PaymentDocument | null> =>
  Payment.findOne({ orderId, tranId }).lean<PaymentDocument>();

const createPaymentOnce = async (
  document: Record<string, unknown>,
): Promise<{ payment: PaymentDocument; duplicate: boolean }> => {
  try {
    const payment = await Payment.create(document);

    return { payment: payment as PaymentDocument, duplicate: false };
  } catch (error) {
    if (!isDuplicateKeyError(error)) {
      throw error;
    }

    const existing = await findPayment(
      String(document.orderId),
      String(document.tranId),
    );

    if (existing) {
      return { payment: existing, duplicate: true };
    }

    throw new PaymentError(
      409,
      "A conflicting payment record already exists",
      "PAYMENT_CONFLICT",
    );
  }
};

const markOrderFailed = async (order: OrderDocument): Promise<void> => {
  await Order.findOneAndUpdate(
    {
      _id: order._id,
      status: "pending",
      paymentStatus: "unpaid",
    },
    {
      $set: {
        status: "failed",
        paymentStatus: "unpaid",
      },
    },
  );
};

const markOrderCancelledForRefund = async (
  order: OrderDocument,
): Promise<OrderDocument | null> => {
  const fromUnpaid = await Order.findOneAndUpdate(
    {
      _id: order._id,
      paymentStatus: "unpaid",
    },
    {
      $set: {
        status: "cancelled",
        paymentStatus: "refund_pending",
      },
    },
    { new: true },
  );

  if (fromUnpaid) {
    return fromUnpaid;
  }

  return Order.findOneAndUpdate(
    {
      _id: order._id,
      status: "confirmed",
    },
    {
      $set: {
        status: "cancelled",
        paymentStatus: "refund_pending",
      },
    },
    { new: true },
  );
};

const markOrderCancelled = async (order: OrderDocument): Promise<void> => {
  await Order.findOneAndUpdate(
    {
      _id: order._id,
      status: "pending",
      paymentStatus: "unpaid",
    },
    {
      $set: {
        status: "cancelled",
        paymentStatus: "unpaid",
      },
    },
  );
};

const markOrderConfirmed = async (
  order: OrderDocument,
): Promise<OrderDocument | null> =>
  Order.findOneAndUpdate(
    {
      _id: order._id,
      status: "pending",
      paymentStatus: "unpaid",
      createdAt: { $gt: getPendingOrderExpiryCutoff() },
    },
    {
      $set: {
        status: "confirmed",
        paymentStatus: "paid",
      },
    },
    { new: true },
  );

const getBatchState = async (
  batchId: OrderDocument["batchId"],
): Promise<{
  status?: string;
  appliedOrderIds?: unknown[];
  restoredOrderIds?: unknown[];
} | null> =>
  Batch.findById(batchId, {
    status: 1,
    appliedOrderIds: 1,
    restoredOrderIds: 1,
  }).lean<
    Pick<
      BatchDocument,
      "_id" | "status" | "appliedOrderIds" | "restoredOrderIds"
    > | null
  >();

const getOrderState = async (
  orderId: OrderDocument["_id"],
): Promise<Pick<OrderDocument, "_id" | "status" | "paymentStatus"> | null> =>
  Order.findById(orderId, {
    status: 1,
    paymentStatus: 1,
  }).lean<Pick<OrderDocument, "_id" | "status" | "paymentStatus"> | null>();

const isOrderAppliedOnBatch = (
  batch: {
    appliedOrderIds?: unknown[];
    restoredOrderIds?: unknown[];
  } | null,
  orderId: OrderDocument["_id"],
): boolean =>
  Boolean(
    batch?.appliedOrderIds?.some(
      (appliedId) => String(appliedId) === orderId.toString(),
    ) &&
      !batch.restoredOrderIds?.some(
        (restoredId) => String(restoredId) === orderId.toString(),
      ),
  );

const applyStockOnce = async (
  order: OrderDocument,
): Promise<{ stockState: "deducted" | "insufficient"; batchCancelled: boolean }> => {
  // Single-document atomic guard prevents double deduction even across crashes
  // on standalone MongoDB without multi-document transactions.
  const updatedBatch = await Batch.findOneAndUpdate(
    {
      _id: order.batchId,
      status: "open",
      availableKg: { $gte: order.quantityKg },
      appliedOrderIds: { $ne: order._id },
      restoredOrderIds: { $ne: order._id },
    },
    {
      $inc: { availableKg: -order.quantityKg },
      $addToSet: { appliedOrderIds: order._id },
    },
    { new: true },
  ).lean<BatchDocument | null>();

  if (updatedBatch) {
    return {
      stockState: "deducted",
      batchCancelled: false,
    };
  }

  const currentBatch = await getBatchState(order.batchId);

  return {
    stockState: isOrderAppliedOnBatch(currentBatch, order._id)
      ? "deducted"
      : "insufficient",
    batchCancelled: currentBatch?.status === "cancelled",
  };
};

const isStockResolved = (
  stockState: PaymentStockState | undefined,
): stockState is "deducted" | "insufficient" =>
  stockState === "deducted" || stockState === "insufficient";

const resolveValidStockState = async (
  order: OrderDocument,
  payment: PaymentDocument,
): Promise<EffectiveStockResolution> => {
  if (isStockResolved(payment.stockState)) {
    const batch =
      payment.stockState === "deducted"
        ? await getBatchState(order.batchId)
        : null;

    return {
      stockState: payment.stockState,
      batchCancelled: batch?.status === "cancelled",
      recovered: false,
    };
  }

  const freshOrder = (await getOrderState(order._id)) ?? order;

  // Legacy VALID payments (whether stockState is absent or defaulted to "pending")
  // must never re-deduct stock if the order is already marked paid or refund_pending.
  if (freshOrder.paymentStatus === "paid") {
    const batch = await getBatchState(order.batchId);
    return {
      stockState: "deducted",
      batchCancelled: batch?.status === "cancelled",
      recovered: true,
    };
  }

  if (
    freshOrder.status === "cancelled" &&
    freshOrder.paymentStatus === "refund_pending"
  ) {
    const currentBatch = await getBatchState(order.batchId);
    return {
      stockState: isOrderAppliedOnBatch(currentBatch, order._id)
        ? "deducted"
        : "insufficient",
      batchCancelled: currentBatch?.status === "cancelled",
      recovered: true,
    };
  }

  // Never deduct stock after expiry or for an order already cancelled/failed.
  if (
    isPendingOrderExpired(order.createdAt) ||
    freshOrder.status === "cancelled" ||
    freshOrder.status === "failed"
  ) {
    const currentBatch = await getBatchState(order.batchId);
    return {
      stockState: isOrderAppliedOnBatch(currentBatch, order._id)
        ? "deducted"
        : "insufficient",
      batchCancelled:
        freshOrder.status === "cancelled" ||
        currentBatch?.status === "cancelled",
      recovered: true,
    };
  }

  const applied = await applyStockOnce(order);

  return {
    ...applied,
    recovered: true,
  };
};

const syncOrderForValidPayment = async (
  order: OrderDocument,
  effectiveStockState: "deducted" | "insufficient",
  batchCancelled: boolean,
): Promise<PaymentResolutionOutcome> => {
  const [currentOrder, currentBatch] = await Promise.all([
    getOrderState(order._id),
    getBatchState(order.batchId),
  ]);
  const shouldRefund =
    effectiveStockState === "insufficient" ||
    batchCancelled ||
    currentBatch?.status === "cancelled" ||
    currentOrder?.status === "cancelled" ||
    currentOrder?.status === "failed" ||
    currentOrder?.paymentStatus === "refund_pending" ||
    isPendingOrderExpired(order.createdAt);

  if (shouldRefund) {
    await markOrderCancelledForRefund(order);
    return "refund_pending";
  }

  const confirmed = await markOrderConfirmed(order);

  // Re-check batch status after confirming so a concurrent batch cancellation
  // cannot leave a confirmed/paid order stranded on a cancelled batch.
  if (confirmed) {
    const postConfirmBatch = await getBatchState(order.batchId);

    if (postConfirmBatch?.status === "cancelled") {
      await markOrderCancelledForRefund(order);
      return "refund_pending";
    }

    return "confirmed";
  }

  const [latestOrder, postBatch] = await Promise.all([
    getOrderState(order._id),
    getBatchState(order.batchId),
  ]);
  if (
    latestOrder?.status === "cancelled" ||
    latestOrder?.status === "failed" ||
    latestOrder?.paymentStatus === "refund_pending" ||
    postBatch?.status === "cancelled" ||
    isPendingOrderExpired(order.createdAt)
  ) {
    await markOrderCancelledForRefund(order);
    return "refund_pending";
  }

  return "confirmed";
};

const resolveCompletedOutcome = async (
  order: OrderDocument,
  payment: PaymentDocument,
): Promise<PaymentResolutionOutcome> => {
  const [currentOrder, currentBatch] = await Promise.all([
    getOrderState(order._id),
    getBatchState(order.batchId),
  ]);

  if (
    currentOrder?.paymentStatus === "refund_pending" ||
    currentOrder?.status === "cancelled" ||
    currentOrder?.status === "failed" ||
    currentBatch?.status === "cancelled"
  ) {
    return "refund_pending";
  }

  if (
    payment.resolutionOutcome === "confirmed" ||
    payment.resolutionOutcome === "refund_pending"
  ) {
    return payment.resolutionOutcome;
  }

  return payment.stockState === "deducted" ? "confirmed" : "refund_pending";
};

const finalizeValidPayment = async (
  order: OrderDocument,
  payment: PaymentDocument,
  duplicate: boolean,
): Promise<PaymentProcessingResult> => {
  const alreadyComplete =
    isStockResolved(payment.stockState) &&
    payment.orderSyncState === "completed";

  if (alreadyComplete) {
    const outcome = await resolveCompletedOutcome(order, payment);
    let outputPayment = payment;
    if (outcome === "refund_pending") {
      await markOrderCancelledForRefund(order);
      if (payment.stockState === "deducted") {
        await restoreOrderStockOnce(order);
      }
      const reconciledPayment = await Payment.findOneAndUpdate(
        {
          _id: payment._id,
          status: "VALID",
          resolutionOutcome: { $ne: "refund_pending" },
        },
        {
          $set: {
            resolutionOutcome: "refund_pending",
            processedAt: new Date(),
          },
        },
        { new: true },
      ).lean<PaymentDocument | null>();
      if (reconciledPayment) {
        outputPayment = reconciledPayment;
      } else {
        outputPayment =
          (await Payment.findById(payment._id).lean<PaymentDocument | null>()) ??
          { ...payment, resolutionOutcome: "refund_pending" };
      }
    }

    return {
      payment: toPaymentResponse(outputPayment),
      outcome,
      orderId: order._id.toString(),
      tranId: order.tranId,
      duplicate,
      verified: true,
      valid: true,
      stockDeducted: payment.stockState === "deducted",
    };
  }

  let currentPayment = payment;
  const resolution = await resolveValidStockState(order, currentPayment);
  let effectiveStockState: "deducted" | "insufficient" = resolution.stockState;
  let batchCancelled = resolution.batchCancelled;

  if (!isStockResolved(currentPayment.stockState)) {
    const now = new Date();
    const updatedPayment = await Payment.findOneAndUpdate(
      {
        _id: currentPayment._id,
        stockState: { $nin: ["deducted", "insufficient"] },
      },
      {
        $set: {
          stockState: effectiveStockState,
          ...(effectiveStockState === "deducted"
            ? { stockDeductedAt: now }
            : {}),
        },
      },
      { new: true },
    ).lean<PaymentDocument | null>();

    if (updatedPayment) {
      currentPayment = updatedPayment;
    } else {
      const latest = await Payment.findById(currentPayment._id).lean<
        PaymentDocument | null
      >();

      if (!latest) {
        throw new PaymentError(
          409,
          "Payment record disappeared during processing",
          "PAYMENT_STATE_CONFLICT",
        );
      }

      if (
        latest.orderSyncState === "completed" &&
        isStockResolved(latest.stockState)
      ) {
        const outcome = await resolveCompletedOutcome(order, latest);

        return {
          payment: toPaymentResponse(latest),
          outcome,
          orderId: order._id.toString(),
          tranId: order.tranId,
          duplicate: true,
          verified: true,
          valid: true,
          stockDeducted: latest.stockState === "deducted",
          recovered: true,
        };
      }

      if (isStockResolved(latest.stockState)) {
        currentPayment = latest;
        effectiveStockState = latest.stockState;

        if (effectiveStockState === "deducted" && !batchCancelled) {
          const batch = await getBatchState(order.batchId);
          batchCancelled = batch?.status === "cancelled";
        }
      }
    }
  }

  let finalOutcome = await syncOrderForValidPayment(
    order,
    effectiveStockState,
    batchCancelled,
  );

  if (
    finalOutcome === "refund_pending" &&
    effectiveStockState === "deducted"
  ) {
    await restoreOrderStockOnce(order);
  }

  const finalizedPayment = await Payment.findOneAndUpdate(
    {
      _id: currentPayment._id,
      orderSyncState: { $ne: "completed" },
      resolutionOutcome: { $ne: "refund_pending" },
    },
    {
      $set: {
        stockState: effectiveStockState,
        orderSyncState: "completed",
        resolutionOutcome: finalOutcome,
        processedAt: new Date(),
      },
    },
    { new: true },
  ).lean<PaymentDocument | null>();

  let outputPayment: PaymentDocument;

  if (finalizedPayment) {
    outputPayment = finalizedPayment;
  } else {
    const latest = await Payment.findById(currentPayment._id).lean<
      PaymentDocument | null
    >();

    if (
      latest?.resolutionOutcome === "refund_pending" &&
      latest.orderSyncState !== "completed"
    ) {
      const completedRefund = await Payment.findOneAndUpdate(
        {
          _id: currentPayment._id,
          orderSyncState: { $ne: "completed" },
          resolutionOutcome: "refund_pending",
        },
        {
          $set: {
            stockState: effectiveStockState,
            orderSyncState: "completed",
            processedAt: new Date(),
          },
        },
        { new: true },
      ).lean<PaymentDocument | null>();

      outputPayment = completedRefund ?? latest;
      finalOutcome = "refund_pending";
    } else if (finalOutcome === "refund_pending" && latest?.resolutionOutcome === "confirmed") {
      const upgraded = await Payment.findOneAndUpdate(
        {
          _id: currentPayment._id,
          resolutionOutcome: "confirmed",
        },
        {
          $set: { resolutionOutcome: "refund_pending" },
        },
        { new: true },
      ).lean<PaymentDocument | null>();

      outputPayment = upgraded ?? {
        ...latest,
        resolutionOutcome: "refund_pending",
      };
    } else if (latest) {
      outputPayment = latest;
      if (
        latest.resolutionOutcome === "confirmed" ||
        latest.resolutionOutcome === "refund_pending"
      ) {
        finalOutcome = latest.resolutionOutcome;
      }
    } else {
      outputPayment = {
        ...currentPayment,
        stockState: effectiveStockState,
        orderSyncState: "completed" as const,
        resolutionOutcome: finalOutcome,
      };
    }
  }

  return {
    payment: toPaymentResponse(outputPayment),
    outcome: finalOutcome,
    orderId: order._id.toString(),
    tranId: order.tranId,
    duplicate,
    verified: true,
    valid: true,
    stockDeducted: effectiveStockState === "deducted",
    ...(duplicate ? { recovered: true } : {}),
  };
};

const finalizeTerminalPayment = async (
  order: OrderDocument,
  payment: PaymentDocument,
  duplicate: boolean,
): Promise<PaymentProcessingResult> => {
  const outcome: PaymentProcessingOutcome =
    payment.status === "FAILED" ? "failed" : "cancelled";

  if (payment.orderSyncState === "completed") {
    return {
      payment: toPaymentResponse(payment),
      outcome,
      orderId: order._id.toString(),
      tranId: order.tranId,
      duplicate,
      verified: true,
      valid: false,
    };
  }

  if (payment.status === "FAILED") {
    await markOrderFailed(order);
  } else {
    await markOrderCancelled(order);
  }

  const finalizedPayment = await Payment.findOneAndUpdate(
    {
      _id: payment._id,
      orderSyncState: { $ne: "completed" },
    },
    {
      $set: {
        stockState: "not_applicable",
        orderSyncState: "completed",
        processedAt: new Date(),
      },
    },
    { new: true },
  ).lean<PaymentDocument | null>();

  const outputPayment = finalizedPayment ?? {
    ...payment,
    stockState: "not_applicable" as const,
    orderSyncState: "completed" as const,
  };

  return {
    payment: toPaymentResponse(outputPayment),
    outcome,
    orderId: order._id.toString(),
    tranId: order.tranId,
    duplicate,
    verified: true,
    valid: false,
    ...(duplicate ? { recovered: true } : {}),
  };
};

const resumeExistingPayment = async (
  order: OrderDocument,
  existing: PaymentDocument,
): Promise<PaymentProcessingResult> => {
  if (existing.status === "VALID") {
    return finalizeValidPayment(order, existing, true);
  }

  if (existing.status === "PENDING") {
    throw new PaymentError(
      409,
      "Payment event could not be synchronized; Stripe may retry",
      "PAYMENT_STATE_CONFLICT",
    );
  }

  return finalizeTerminalPayment(order, existing, true);
};

export const initializePayment = async (
  body: unknown,
  user: AuthenticatedUser,
): Promise<InitializePaymentResult> => {
  const buyer = requireBuyerIdentity(user);
  const input = parseInitializePaymentInput(body);
  const order = await Order.findById(input.orderId).lean<OrderDocument>();

  if (!order) {
    orderNotFound();
  }

  if (order.buyerEmail.trim().toLowerCase() !== buyer.email) {
    throw new PaymentError(
      403,
      "You do not own this order",
      "NOT_ORDER_OWNER",
    );
  }

  if (
    order.status === "pending" &&
    order.paymentStatus === "unpaid" &&
    isPendingOrderExpired(order.createdAt)
  ) {
    await Order.findOneAndUpdate(
      {
        _id: order._id,
        status: "pending",
        paymentStatus: "unpaid",
        createdAt: { $lte: getPendingOrderExpiryCutoff() },
      },
      { $set: { status: "failed" } },
    );
    throw new PaymentError(
      409,
      "This order has expired and cannot be paid",
      "ORDER_EXPIRED",
    );
  }

  if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
    throw new PaymentError(
      409,
      "Only pending unpaid orders can be paid",
      "ORDER_NOT_PAYABLE",
    );
  }

  const batch = await getBatchState(order.batchId);

  if (!batch || batch.status !== "open") {
    throw new PaymentError(
      409,
      "Payments are allowed only for open batches",
      "BATCH_NOT_OPEN",
    );
  }

  const existing = await findPayment(order._id.toString(), order.tranId);

  if (existing && existing.status !== "PENDING") {
    throw new PaymentError(
      409,
      "A payment already exists for this order",
      "PAYMENT_ALREADY_EXISTS",
    );
  }

  const amountMinor = toStripeMinorAmount(order.totalAmount);
  if (amountMinor === null) {
    throw new PaymentError(
      400,
      "Order amount cannot be charged",
      "INVALID_ORDER_AMOUNT",
    );
  }

  const { payment } = existing
    ? { payment: existing }
    : await createPaymentOnce({
        ...createPaymentBase(order),
        status: "PENDING",
        stockState: "pending",
        orderSyncState: "pending",
      });

  const metadata = {
    orderId: order._id.toString(),
    paymentId: payment._id.toString(),
    tranId: order.tranId,
  };
  const clientOrigin = getClientOrigins()[0] ?? "http://localhost:3000";
  const successUrl = new URL("/payment/success", clientOrigin).toString();
  const cancelUrl = new URL("/payment/cancel", clientOrigin);
  cancelUrl.searchParams.set("orderId", order._id.toString());

  let session: Stripe.Checkout.Session;
  try {
    session = await getStripeClient().checkout.sessions.create(
      {
        mode: "payment",
        customer_email: order.buyerEmail,
        client_reference_id: order.tranId,
        metadata,
        payment_intent_data: { metadata },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: STRIPE_CURRENCY,
              unit_amount: amountMinor,
              product_data: {
                name: order.batchTitle,
                description: `${order.quantityKg} kg of ${order.cropName}, including delivery`,
              },
            },
          },
        ],
        success_url: `${successUrl}?session_id={CHECKOUT_SESSION_ID}&orderId=${encodeURIComponent(order._id.toString())}`,
        cancel_url: cancelUrl.toString(),
      },
      { idempotencyKey: `checkout-${order.tranId}` },
    );
  } catch (error) {
    console.error("Stripe Checkout Session creation failed");
    throw new PaymentError(
      502,
      "Unable to create a Stripe Checkout Session",
      "STRIPE_SESSION_UNAVAILABLE",
    );
  }

  if (!session.url || session.status !== "open") {
    throw new PaymentError(
      409,
      "The existing Stripe Checkout Session is no longer open",
      "STRIPE_SESSION_NOT_OPEN",
    );
  }

  const persistedPayment = await Payment.findOneAndUpdate(
    {
      _id: payment._id,
      status: "PENDING",
      $or: [
        { stripeSessionId: { $exists: false } },
        { stripeSessionId: session.id },
      ],
    },
    { $set: { stripeSessionId: session.id } },
    { new: true },
  ).lean<PaymentDocument | null>();

  if (!persistedPayment) {
    const latestPayment = await Payment.findById(payment._id).lean<
      PaymentDocument | null
    >();
    if (!latestPayment || latestPayment.stripeSessionId !== session.id) {
      throw new PaymentError(
        409,
        "Payment session state changed; refresh the order before retrying",
        "PAYMENT_STATE_CONFLICT",
      );
    }
  }

  const latestOrder = await Order.findById(order._id).lean<OrderDocument>();
  if (!latestOrder) {
    orderNotFound();
  }
  if (
    latestOrder.status === "pending" &&
    latestOrder.paymentStatus === "unpaid" &&
    isPendingOrderExpired(latestOrder.createdAt)
  ) {
    await Order.findOneAndUpdate(
      {
        _id: latestOrder._id,
        status: "pending",
        paymentStatus: "unpaid",
        createdAt: { $lte: getPendingOrderExpiryCutoff() },
      },
      { $set: { status: "failed" } },
    );
    throw new PaymentError(
      409,
      "This order has expired and cannot be paid",
      "ORDER_EXPIRED",
    );
  }
  if (latestOrder.status !== "pending" || latestOrder.paymentStatus !== "unpaid") {
    throw new PaymentError(
      409,
      "Only pending unpaid orders can be paid",
      "ORDER_NOT_PAYABLE",
    );
  }

  return {
    gatewayUrl: session.url,
    tranId: order.tranId,
    orderId: order._id.toString(),
  };
};

export const handleStripeWebhookEvent = async (
  event: Stripe.Event,
): Promise<void> => {
  if (event.livemode) {
    return;
  }

  const isSuccessful =
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded";
  const isFailed = event.type === "checkout.session.async_payment_failed";
  const isExpired = event.type === "checkout.session.expired";

  if (!isSuccessful && !isFailed && !isExpired) {
    return;
  }

  const session = event.data.object as Stripe.Checkout.Session;
  const metadata = session.metadata;
  const orderId = metadata?.orderId;
  const tranId = metadata?.tranId;
  const paymentId = metadata?.paymentId;

  if (
    !orderId ||
    !/^[0-9a-fA-F]{24}$/.test(orderId) ||
    !tranId ||
    !paymentId ||
    !session.id.startsWith("cs_test_") ||
    session.mode !== "payment" ||
    session.currency?.toLowerCase() !== STRIPE_CURRENCY
  ) {
    return;
  }

  const order = await Order.findById(orderId).lean<OrderDocument>();
  const expectedMinorAmount = order
    ? toStripeMinorAmount(order.totalAmount)
    : null;
  if (
    !order ||
    order.tranId !== tranId ||
    expectedMinorAmount === null ||
    session.amount_total !== expectedMinorAmount
  ) {
    return;
  }
  if (
    (isExpired && session.status !== "expired") ||
    ((isFailed || isExpired) && session.payment_status === "paid")
  ) {
    return;
  }

  const storedPayment = await findPayment(orderId, tranId);
  if (!storedPayment) {
    throw new PaymentError(
      500,
      "Verified Stripe Checkout Session has no local payment record",
      "PAYMENT_RECORD_MISSING",
    );
  }
  if (storedPayment._id.toString() !== paymentId) {
    return;
  }

  let payment = storedPayment;
  if (payment.stripeSessionId && payment.stripeSessionId !== session.id) {
    return;
  }
  if (!payment.stripeSessionId) {
    const stampedPayment = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        stripeSessionId: { $exists: false },
      },
      { $set: { stripeSessionId: session.id } },
      { new: true },
    ).lean<PaymentDocument | null>();

    if (stampedPayment) {
      payment = stampedPayment;
    } else {
      const latestPayment = await Payment.findById(payment._id).lean<
        PaymentDocument | null
      >();
      if (!latestPayment || latestPayment.stripeSessionId !== session.id) {
        return;
      }
      payment = latestPayment;
    }
  }

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;

  if (payment.status === "VALID") {
    await finalizeValidPayment(order, payment, true);
    return;
  }
  if (payment.status !== "PENDING") {
    await finalizeTerminalPayment(order, payment, true);
    return;
  }

  if (isSuccessful && session.payment_status === "paid") {
    if (session.status !== "complete") {
      return;
    }

    const verifiedPayment = await Payment.findOneAndUpdate(
      { _id: payment._id, status: "PENDING" },
      {
        $set: {
          status: "VALID",
          stockState: "pending",
          orderSyncState: "pending",
          ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
        },
      },
      { new: true },
    ).lean<PaymentDocument | null>();

    if (verifiedPayment) {
      await finalizeValidPayment(order, verifiedPayment, false);
      return;
    }

    const latestPayment = await Payment.findById(payment._id).lean<
      PaymentDocument | null
    >();
    if (!latestPayment) {
      throw new PaymentError(
        409,
        "Payment record disappeared during webhook processing",
        "PAYMENT_STATE_CONFLICT",
      );
    }
    if (latestPayment.status === "VALID") {
      await finalizeValidPayment(order, latestPayment, true);
    } else if (latestPayment.status !== "PENDING") {
      await finalizeTerminalPayment(order, latestPayment, true);
    } else {
      throw new PaymentError(
        409,
        "Payment event could not be synchronized; Stripe may retry",
        "PAYMENT_STATE_CONFLICT",
      );
    }
    return;
  }

  if (isFailed || isExpired) {
    const terminalStatus = isFailed ? "FAILED" : "CANCELLED";
    const terminalPayment = await Payment.findOneAndUpdate(
      { _id: payment._id, status: "PENDING" },
      {
        $set: {
          status: terminalStatus,
          stockState: "not_applicable",
          orderSyncState: "pending",
          ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
        },
      },
      { new: true },
    ).lean<PaymentDocument | null>();

    if (terminalPayment) {
      await finalizeTerminalPayment(order, terminalPayment, false);
      return;
    }

    const latestPayment = await Payment.findById(payment._id).lean<
      PaymentDocument | null
    >();
    if (!latestPayment) {
      throw new PaymentError(
        409,
        "Payment record disappeared during webhook processing",
        "PAYMENT_STATE_CONFLICT",
      );
    }
    if (latestPayment.status === "PENDING") {
      throw new PaymentError(
        409,
        "Payment event could not be synchronized; Stripe may retry",
        "PAYMENT_STATE_CONFLICT",
      );
    }
    await resumeExistingPayment(order, latestPayment);
  }
};

const findPayments = async (
  filter: Record<string, unknown>,
): Promise<PaymentResponse[]> => {
  const payments = await Payment.find(filter)
    .sort({ createdAt: -1 })
    .lean<PaymentDocument[]>();

  return payments.map(toPaymentResponse);
};

export const listMyPayments = async (
  user: AuthenticatedUser,
): Promise<PaymentResponse[]> => {
  const buyer = requireBuyerIdentity(user);
  return findPayments({ buyerEmail: buyer.email });
};

export const listAdminPayments = async (): Promise<PaymentResponse[]> =>
  findPayments({});
