import type { AuthenticatedUser } from "../../auth/identity.js";
import {
  createPaymentSession,
  querySslTransactionByTranId,
  validateSslPayment,
  type SslTransactionRecord,
  type SslValidationResult,
} from "../../config/sslcommerz.js";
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
  parseFailureCallback,
  parseInitializePaymentInput,
  parseIpnCallback,
  parseSuccessCallback,
  type FailureCallbackInput,
  type IpnCallbackInput,
  type SuccessCallbackInput,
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

type TerminalVerificationOptions = {
  throwOnGatewayUnavailable?: boolean;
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

export type CallbackOutcome =
  | "confirmed"
  | "refund_pending"
  | "failed"
  | "cancelled"
  | "unverified";

export type CallbackResult = {
  payment: PaymentResponse | null;
  outcome: CallbackOutcome;
  orderId: string;
  tranId: string;
  duplicate: boolean;
  verified: boolean;
  valid?: boolean;
  stockDeducted?: boolean;
  recovered?: boolean;
};

const VALID_SSL_STATUSES = new Set(["VALID", "VALIDATED"]);
const IN_FLIGHT_SSL_STATUSES = new Set(["PENDING", "PROCESSING"]);
const AMOUNT_TOLERANCE = 0.01;

function orderNotFound(): never {
  throw new PaymentError(404, "Order not found", "ORDER_NOT_FOUND");
}

function requireBuyerIdentity(user: AuthenticatedUser): UserIdentity {
  if (user.role !== "user") {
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

const isValIdDuplicateError = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const record = error as {
    keyPattern?: Record<string, unknown>;
    keyValue?: Record<string, unknown>;
  };

  return (
    Boolean(record.keyPattern && "valId" in record.keyPattern) ||
    Boolean(record.keyValue && "valId" in record.keyValue)
  );
};

const matchesOrderAmountAndCurrency = (
  amount: number,
  currency: string,
  order: OrderDocument,
): boolean =>
  Math.abs(amount - order.totalAmount) <= AMOUNT_TOLERANCE &&
  currency.trim().toUpperCase() === "BDT";

const isRiskAcceptable = (riskLevel: string | undefined): boolean =>
  riskLevel === undefined || riskLevel === "" || riskLevel === "0";

const isValidSslValidation = (
  validation: SslValidationResult,
  order: OrderDocument,
  expectedValId: string,
  expectedTranId: string,
): boolean =>
  VALID_SSL_STATUSES.has(validation.status.toUpperCase()) &&
  Boolean(validation.valId) &&
  validation.valId === expectedValId &&
  validation.tranId === order.tranId &&
  validation.tranId === expectedTranId &&
  matchesOrderAmountAndCurrency(validation.amount, validation.currency, order) &&
  isRiskAcceptable(validation.riskLevel);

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

const unverifiedResult = (order: OrderDocument): CallbackResult => ({
  payment: null,
  outcome: "unverified",
  orderId: order._id.toString(),
  tranId: order.tranId,
  duplicate: false,
  verified: false,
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

    if (isValIdDuplicateError(error)) {
      throw new PaymentError(
        409,
        "This payment validation ID is already associated with another order",
        "VAL_ID_CONFLICT",
      );
    }

    if (typeof document.valId === "string" && document.valId) {
      const existingByValId = await Payment.findOne({
        valId: document.valId,
      }).lean<PaymentDocument | null>();

      if (existingByValId) {
        throw new PaymentError(
          409,
          "This payment validation ID is already associated with another order",
          "VAL_ID_CONFLICT",
        );
      }
    }

    throw new PaymentError(
      409,
      "A conflicting payment record already exists",
      "PAYMENT_CONFLICT",
    );
  }
};

const getOrderByTranId = async (tranId: string): Promise<OrderDocument> => {
  const order = await Order.findOne({ tranId }).lean<OrderDocument>();

  if (!order) {
    orderNotFound();
  }

  return order;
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
): Promise<CallbackResult> => {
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
): Promise<CallbackResult> => {
  const outcome: CallbackOutcome =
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
): Promise<CallbackResult> => {
  if (existing.status === "VALID") {
    return finalizeValidPayment(order, existing, true);
  }

  return finalizeTerminalPayment(order, existing, true);
};

const validateWithSslGateway = async (
  valId: string,
): Promise<SslValidationResult> => {
  try {
    return await validateSslPayment(valId);
  } catch {
    throw new PaymentError(
      502,
      "Payment gateway verification is temporarily unavailable",
      "SSL_VALIDATION_UNAVAILABLE",
    );
  }
};

const recordAndFinalizeValidPayment = async (
  order: OrderDocument,
  validation: SslValidationResult,
  fallbackCardType?: string,
): Promise<CallbackResult> => {
  const cardType = validation.cardType ?? fallbackCardType;
  const { payment, duplicate } = await createPaymentOnce({
    ...createPaymentBase(order),
    status: "VALID",
    stockState: "pending",
    orderSyncState: "pending",
    valId: validation.valId,
    ...(cardType ? { cardType } : {}),
  });

  if (duplicate && payment.status !== "VALID") {
    return finalizeTerminalPayment(order, payment, true);
  }

  return finalizeValidPayment(order, payment, duplicate);
};

const verifyAndProcessTerminalCallback = async (
  order: OrderDocument,
  expectedStatuses: readonly ("FAILED" | "CANCELLED")[],
  fallbackCardType?: string,
  options: TerminalVerificationOptions = {},
): Promise<CallbackResult> => {
  const existing = await findPayment(order._id.toString(), order.tranId);

  if (existing) {
    return resumeExistingPayment(order, existing);
  }

  let queryResult;
  try {
    queryResult = await querySslTransactionByTranId(order.tranId);
  } catch {
    if (options.throwOnGatewayUnavailable) {
      throw new PaymentError(
        502,
        "Payment gateway verification is temporarily unavailable",
        "SSL_QUERY_UNAVAILABLE",
      );
    }

    return unverifiedResult(order);
  }

  if (!queryResult.connected) {
    if (options.throwOnGatewayUnavailable) {
      throw new PaymentError(
        502,
        "Payment gateway verification is temporarily unavailable",
        "SSL_QUERY_UNAVAILABLE",
      );
    }

    return unverifiedResult(order);
  }

  const matching = queryResult.transactions.filter(
    (tx) => tx.tranId === order.tranId,
  );

  // Any VALID/VALIDATED element blocks marking the order FAILED/CANCELLED,
  // even if its val_id is missing or fails re-validation.
  const validCandidates = matching.filter((tx) =>
    VALID_SSL_STATUSES.has(tx.status),
  );

  if (validCandidates.length > 0) {
    for (const candidate of validCandidates) {
      if (!candidate.valId) {
        continue;
      }

      const validation = await validateWithSslGateway(candidate.valId);

      if (
        isValidSslValidation(
          validation,
          order,
          candidate.valId,
          order.tranId,
        )
      ) {
        return recordAndFinalizeValidPayment(
          order,
          validation,
          candidate.cardType ?? fallbackCardType,
        );
      }
    }

    return unverifiedResult(order);
  }

  if (matching.some((tx) => IN_FLIGHT_SSL_STATUSES.has(tx.status))) {
    return unverifiedResult(order);
  }

  const confirmedTerminal = matching.find(
    (tx) =>
      expectedStatuses.includes(tx.status as "FAILED" | "CANCELLED") &&
      matchesOrderAmountAndCurrency(tx.amount, tx.currency, order),
  );

  if (!confirmedTerminal) {
    return unverifiedResult(order);
  }

  const terminalStatus = confirmedTerminal.status as "FAILED" | "CANCELLED";
  const cardType = confirmedTerminal.cardType ?? fallbackCardType;
  const { payment, duplicate } = await createPaymentOnce({
    ...createPaymentBase(order),
    status: terminalStatus,
    stockState: "not_applicable",
    orderSyncState: "pending",
    ...(cardType ? { cardType } : {}),
  });

  if (duplicate && payment.status === "VALID") {
    return finalizeValidPayment(order, payment, true);
  }

  return finalizeTerminalPayment(order, payment, duplicate);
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

  if (existing) {
    throw new PaymentError(
      409,
      "A payment already exists for this order",
      "PAYMENT_ALREADY_EXISTS",
    );
  }

  const session = await createPaymentSession({
    tranId: order.tranId,
    amount: order.totalAmount,
    currency: "BDT",
    customerName: order.buyerName,
    customerEmail: order.buyerEmail,
    customerPhone: order.buyerPhone,
    customerAddress: order.deliveryAddress,
    customerCity: order.deliveryDistrict,
    productName: order.batchTitle,
  });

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
    gatewayUrl: session.gatewayUrl,
    tranId: order.tranId,
    orderId: order._id.toString(),
  };
};

export const handleSuccessCallback = async (
  body: unknown,
): Promise<CallbackResult> => {
  const input: SuccessCallbackInput = parseSuccessCallback(body);
  const order = await getOrderByTranId(input.tranId);
  const existing = await findPayment(order._id.toString(), order.tranId);

  if (existing) {
    return resumeExistingPayment(order, existing);
  }

  const validation = await validateWithSslGateway(input.valId);

  if (!isValidSslValidation(validation, order, input.valId, input.tranId)) {
    // Never create a terminal FAILED record or close an order on an invalid,
    // mismatched, or high-risk val_id attempt.
    return unverifiedResult(order);
  }

  return recordAndFinalizeValidPayment(order, validation, input.cardType);
};

export const handleFailCallback = async (
  body: unknown,
): Promise<CallbackResult> => {
  const input: FailureCallbackInput = parseFailureCallback(body);
  const order = await getOrderByTranId(input.tranId);

  return verifyAndProcessTerminalCallback(order, ["FAILED"], input.cardType);
};

export const handleCancelCallback = async (
  body: unknown,
): Promise<CallbackResult> => {
  const input: FailureCallbackInput = parseFailureCallback(body);
  const order = await getOrderByTranId(input.tranId);

  return verifyAndProcessTerminalCallback(
    order,
    ["CANCELLED"],
    input.cardType,
  );
};

export const handleIpnCallback = async (
  body: unknown,
): Promise<CallbackResult> => {
  const input: IpnCallbackInput = parseIpnCallback(body);
  const order = await getOrderByTranId(input.tranId);
  const existing = await findPayment(order._id.toString(), order.tranId);

  if (existing) {
    const resumed = await resumeExistingPayment(order, existing);

    if (
      existing.status === "VALID" &&
      input.valId &&
      existing.valId &&
      input.valId !== existing.valId
    ) {
      return {
        ...resumed,
        verified: false,
      };
    }

    return resumed;
  }

  if (input.valId) {
    const validation = await validateWithSslGateway(input.valId);

    if (isValidSslValidation(validation, order, input.valId, input.tranId)) {
      return recordAndFinalizeValidPayment(order, validation, input.cardType);
    }

    if (input.status === "FAILED" || input.status === "CANCELLED") {
      return verifyAndProcessTerminalCallback(
        order,
        [input.status],
        input.cardType,
        { throwOnGatewayUnavailable: true },
      );
    }

    return unverifiedResult(order);
  }

  if (input.status === "FAILED") {
    return verifyAndProcessTerminalCallback(order, ["FAILED"], input.cardType, {
      throwOnGatewayUnavailable: true,
    });
  }

  if (input.status === "CANCELLED") {
    return verifyAndProcessTerminalCallback(
      order,
      ["CANCELLED"],
      input.cardType,
      { throwOnGatewayUnavailable: true },
    );
  }

  return verifyAndProcessTerminalCallback(
    order,
    ["FAILED", "CANCELLED"],
    input.cardType,
    { throwOnGatewayUnavailable: true },
  );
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
