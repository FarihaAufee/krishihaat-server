import type { Db, MongoClient } from "mongodb";
import mongoose from "mongoose";
import { Batch } from "../modules/batches/batch.model.js";
import { Crop } from "../modules/crops/crop.model.js";
import { Order } from "../modules/orders/order.model.js";
import { Payment } from "../modules/payments/payment.model.js";
import { initializeCategoryCatalog } from "../modules/crops/category-catalog.service.js";

export type MongoConnection = {
  db: Db;
  client: MongoClient;
};

export const getMongoConnection = (): MongoConnection => {
  if (!mongoose.connection.db) {
    throw new Error("MongoDB connection is not initialized");
  }

  return {
    db: mongoose.connection.db,
    client: mongoose.connection.getClient(),
  };
};

const INDEX_MODELS = [
  { name: "crops", model: Crop },
  { name: "batches", model: Batch },
  { name: "orders", model: Order },
  { name: "payments", model: Payment },
] as const;

export const ensureIndexes = async (): Promise<void> => {
  const { db } = getMongoConnection();
  const invalidValIdCount = await db.collection("payments").countDocuments({
    $or: [{ valId: null }, { valId: "" }],
  });

  if (invalidValIdCount > 0) {
    throw new Error(
      `Cannot safely ensure unique sparse index payments.valId: found ${invalidValIdCount} document(s) with valId set to null or empty string. Unset valId on those documents before starting.`,
    );
  }

  for (const { name, model } of INDEX_MODELS) {
    try {
      await model.createIndexes();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Failed to ensure required indexes for collection "${name}": ${detail}`,
        { cause: error },
      );
    }
  }
};

const connectDB = async (): Promise<MongoConnection> => {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new Error(
      "MONGODB_URI is required. Set it in Vercel Environment Variables (or in .env for local development).",
    );
  }

  await mongoose.connect(uri, {
    autoIndex: false,
  });
  await ensureIndexes();
  await initializeCategoryCatalog();
  console.log("MongoDB connected successfully");

  return getMongoConnection();
};

export default connectDB;
