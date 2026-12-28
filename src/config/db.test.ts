import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import connectDB, { ensureIndexes } from "./db.js";

const {
  mongooseMock,
  cropModel,
  batchModel,
  orderModel,
  paymentModel,
  paymentsCollection,
  categoryInitializer,
} = vi.hoisted(() => {
  const paymentsCollection = {
    countDocuments: vi.fn(),
  };

  return {
    paymentsCollection,
    categoryInitializer: { initialize: vi.fn() },
    mongooseMock: {
      connect: vi.fn(),
      connection: {
        db: {
          collection: vi.fn(() => paymentsCollection),
        },
        getClient: vi.fn(() => ({})),
      },
    },
    cropModel: { createIndexes: vi.fn() },
    batchModel: { createIndexes: vi.fn() },
    orderModel: { createIndexes: vi.fn() },
    paymentModel: { createIndexes: vi.fn() },
  };
});

vi.mock("mongoose", () => ({
  default: mongooseMock,
}));

vi.mock("../modules/crops/crop.model.js", () => ({ Crop: cropModel }));
vi.mock("../modules/batches/batch.model.js", () => ({ Batch: batchModel }));
vi.mock("../modules/orders/order.model.js", () => ({ Order: orderModel }));
vi.mock("../modules/payments/payment.model.js", () => ({
  Payment: paymentModel,
}));
vi.mock("../modules/crops/category-catalog.service.js", () => ({
  initializeCategoryCatalog: categoryInitializer.initialize,
}));

describe("db index initialization", () => {
  const originalUri = process.env.MONGODB_URI;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MONGODB_URI = "mongodb://localhost:27017/krishihaat";
    paymentsCollection.countDocuments.mockResolvedValue(0);
    cropModel.createIndexes.mockResolvedValue(undefined);
    batchModel.createIndexes.mockResolvedValue(undefined);
    orderModel.createIndexes.mockResolvedValue(undefined);
    paymentModel.createIndexes.mockResolvedValue(undefined);
    categoryInitializer.initialize.mockResolvedValue(undefined);
    mongooseMock.connect.mockResolvedValue(undefined);
  });

  afterEach(() => {
    if (originalUri === undefined) {
      delete process.env.MONGODB_URI;
    } else {
      process.env.MONGODB_URI = originalUri;
    }
  });

  it("fails with an actionable error when MONGODB_URI is missing", async () => {
    delete process.env.MONGODB_URI;

    await expect(connectDB()).rejects.toThrow(
      "MONGODB_URI is required. Set it in Vercel Environment Variables (or in .env for local development).",
    );
    expect(mongooseMock.connect).not.toHaveBeenCalled();
  });

  it("connects with autoIndex disabled and ensures indexes sequentially", async () => {
    await connectDB();

    expect(mongooseMock.connect).toHaveBeenCalledWith(
      "mongodb://localhost:27017/krishihaat",
      { autoIndex: false },
    );
    expect(cropModel.createIndexes).toHaveBeenCalledTimes(1);
    expect(batchModel.createIndexes).toHaveBeenCalledTimes(1);
    expect(orderModel.createIndexes).toHaveBeenCalledTimes(1);
    expect(paymentModel.createIndexes).toHaveBeenCalledTimes(1);
    expect(categoryInitializer.initialize).toHaveBeenCalledTimes(1);
  });

  it("fails with clear message if legacy payments have null or empty valId", async () => {
    paymentsCollection.countDocuments.mockResolvedValue(2);

    await expect(ensureIndexes()).rejects.toThrowError(/payments\.valId.*2/);
    expect(paymentModel.createIndexes).not.toHaveBeenCalled();
  });

  it("identifies the failing collection when createIndexes throws", async () => {
    orderModel.createIndexes.mockRejectedValue(new Error("E11000 duplicate"));

    await expect(ensureIndexes()).rejects.toThrowError(
      /collection "orders": E11000 duplicate/,
    );
    expect(paymentModel.createIndexes).not.toHaveBeenCalled();
  });
});
