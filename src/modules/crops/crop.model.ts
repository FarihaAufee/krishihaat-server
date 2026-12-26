import mongoose, { type Model } from "mongoose";

export type CropCategory = string;

export interface CropDocument {
  _id: mongoose.Types.ObjectId;
  name: string;
  category: CropCategory;
  categoryKey?: string;
  image?: string;
  season?: string;
  description?: string;
  isActive: boolean;
  createdAt: Date;
}

const cropSchema = new mongoose.Schema<CropDocument>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      required: true,
    },
    categoryKey: {
      type: String,
      trim: true,
    },
    image: {
      type: String,
      trim: true,
    },
    season: {
      type: String,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    collection: "crops",
    versionKey: false,
  },
);

cropSchema.index(
  { name: 1 },
  {
    unique: true,
    collation: { locale: "en", strength: 2 },
  },
);

export const Crop =
  (mongoose.models.Crop as Model<CropDocument> | undefined) ??
  mongoose.model<CropDocument>("Crop", cropSchema);
