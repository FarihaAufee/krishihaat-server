import mongoose, { type Model } from "mongoose";

export const PAYMENT_STATUSES = [
  "PENDING",
  "VALID",
  "FAILED",
  "CANCELLED",
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_STOCK_STATES = [
  "pending",
  "deducted",
  "insufficient",
  "not_applicable",
] as const;

export type PaymentStockState = (typeof PAYMENT_STOCK_STATES)[number];

export const PAYMENT_ORDER_SYNC_STATES = ["pending", "completed"] as const;

export type PaymentOrderSyncState = (typeof PAYMENT_ORDER_SYNC_STATES)[number];

export const PAYMENT_RESOLUTION_OUTCOMES = [
  "confirmed",
  "refund_pending",
] as const;

export type PaymentResolutionOutcome =
  (typeof PAYMENT_RESOLUTION_OUTCOMES)[number];

export interface PaymentDocument {
  _id: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  batchId: mongoose.Types.ObjectId;
  tranId: string;
  stripeSessionId?: string;
  stripePaymentIntentId?: string;
  // Retained for reading historical payment records; Stripe does not write these.
  valId?: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  stockState?: PaymentStockState;
  orderSyncState?: PaymentOrderSyncState;
  resolutionOutcome?: PaymentResolutionOutcome;
  stockDeductedAt?: Date;
  processedAt?: Date;
  cardType?: string;
  buyerEmail: string;
  operatorEmail: string;
  cropName: string;
  createdAt: Date;
}

const paymentSchema = new mongoose.Schema<PaymentDocument>(
  {
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    batchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Batch",
      required: true,
    },
    tranId: {
      type: String,
      required: true,
      trim: true,
    },
    stripeSessionId: {
      type: String,
      trim: true,
    },
    stripePaymentIntentId: {
      type: String,
      trim: true,
    },
    // Historical provider metadata remains available to existing payment records.
    valId: {
      type: String,
      trim: true,
    },
    amount: {
      type: Number,
      required: true,
    },
    currency: {
      type: String,
      required: true,
      default: "BDT",
      trim: true,
      uppercase: true,
    },
    status: {
      type: String,
      required: true,
      enum: [...PAYMENT_STATUSES],
    },
    stockState: {
      type: String,
      enum: [...PAYMENT_STOCK_STATES],
    },
    orderSyncState: {
      type: String,
      enum: [...PAYMENT_ORDER_SYNC_STATES],
    },
    resolutionOutcome: {
      type: String,
      enum: [...PAYMENT_RESOLUTION_OUTCOMES],
    },
    stockDeductedAt: {
      type: Date,
    },
    processedAt: {
      type: Date,
    },
    cardType: {
      type: String,
      trim: true,
    },
    buyerEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    operatorEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    cropName: {
      type: String,
      required: true,
      trim: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    collection: "payments",
    versionKey: false,
  },
);

paymentSchema.index({ orderId: 1 }, { unique: true });
paymentSchema.index({ tranId: 1 }, { unique: true });
paymentSchema.index(
  { stripeSessionId: 1 },
  { unique: true, sparse: true },
);
paymentSchema.index({ valId: 1 }, { unique: true, sparse: true });
paymentSchema.index({ buyerEmail: 1, createdAt: -1 });

export const Payment =
  (mongoose.models.Payment as Model<PaymentDocument> | undefined) ??
  mongoose.model<PaymentDocument>("Payment", paymentSchema);
