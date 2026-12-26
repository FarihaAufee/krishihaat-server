import mongoose, { type Model } from "mongoose";
import type { CropCategory } from "../crops/crop.model.js";

export const BATCH_STATUSES = [
  "open",
  "dispatched",
  "delivered",
  "cancelled",
] as const;

export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const isBatchStatus = (value: unknown): value is BatchStatus =>
  typeof value === "string" &&
  (BATCH_STATUSES as readonly string[]).includes(value);

export interface BatchDocument {
  _id: mongoose.Types.ObjectId;
  cropId: mongoose.Types.ObjectId;
  cropName: string;
  category: CropCategory;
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
  operatorEmail: string;
  farmName: string;
  appliedOrderIds: mongoose.Types.ObjectId[];
  restoredOrderIds?: mongoose.Types.ObjectId[];
  createdAt: Date;
}

const batchSchema = new mongoose.Schema<BatchDocument>(
  {
    cropId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Crop",
      required: true,
    },
    cropName: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    image: {
      type: String,
      trim: true,
    },
    district: {
      type: String,
      required: true,
      trim: true,
    },
    harvestDate: {
      type: Date,
      required: true,
    },
    totalKg: {
      type: Number,
      required: true,
    },
    availableKg: {
      type: Number,
      required: true,
    },
    pricePerKg: {
      type: Number,
      required: true,
    },
    minOrderKg: {
      type: Number,
      required: true,
    },
    deliveryCharge: {
      type: Number,
      required: true,
    },
    status: {
      type: String,
      required: true,
      enum: [...BATCH_STATUSES],
      default: "open",
    },
    operatorName: {
      type: String,
      required: true,
      trim: true,
    },
    operatorEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    farmName: {
      type: String,
      required: true,
      trim: true,
    },
    appliedOrderIds: {
      type: [mongoose.Schema.Types.ObjectId],
      default: [],
    },
    restoredOrderIds: {
      type: [mongoose.Schema.Types.ObjectId],
      default: [],
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    collection: "batches",
    versionKey: false,
  },
);

batchSchema.index({ operatorEmail: 1, status: 1 });
batchSchema.index({ status: 1, createdAt: -1 });

export const Batch =
  (mongoose.models.Batch as Model<BatchDocument> | undefined) ??
  mongoose.model<BatchDocument>("Batch", batchSchema);
