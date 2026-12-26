import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { orderModel } = vi.hoisted(() => ({
  orderModel: {
    updateMany: vi.fn(),
  },
}));

vi.mock("./order.model.js", () => ({
  Order: orderModel,
}));

import {
  expirePendingOrders,
  startPendingOrderExpiry,
} from "./order-expiry.service.js";

const expiryMinutes = 30;
const now = new Date("2026-01-01T12:00:00.000Z");
const cutoff = new Date(now.getTime() - expiryMinutes * 60_000);

const matchesExpiryFilter = (
  order: Record<string, unknown>,
  filter: Record<string, unknown>,
): boolean => {
  const createdAtFilter = filter.createdAt as { $lte: Date };
  const createdAt = order.createdAt as Date;

  return (
    order.status === filter.status &&
    order.paymentStatus === filter.paymentStatus &&
    createdAt <= createdAtFilter.$lte
  );
};

describe("pending order expiry", () => {
  const originalExpiryMinutes = process.env.PENDING_ORDER_EXPIRY_MINUTES;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PENDING_ORDER_EXPIRY_MINUTES = String(expiryMinutes);
  });

  afterEach(() => {
    if (originalExpiryMinutes === undefined) {
      delete process.env.PENDING_ORDER_EXPIRY_MINUTES;
    } else {
      process.env.PENDING_ORDER_EXPIRY_MINUTES = originalExpiryMinutes;
    }
  });

  it("expires only orders at or older than the configured time limit", async () => {
    const orders = [
      { status: "pending", paymentStatus: "unpaid", createdAt: new Date(cutoff.getTime() - 1) },
      { status: "pending", paymentStatus: "unpaid", createdAt: cutoff },
      { status: "pending", paymentStatus: "unpaid", createdAt: new Date(cutoff.getTime() + 1) },
    ];
    orderModel.updateMany.mockImplementation(
      async (filter: Record<string, unknown>, update: { $set: Record<string, unknown> }) => {
        let modifiedCount = 0;

        for (const order of orders) {
          if (matchesExpiryFilter(order, filter)) {
            Object.assign(order, update.$set);
            modifiedCount += 1;
          }
        }

        return { modifiedCount };
      },
    );

    await expect(expirePendingOrders(now)).resolves.toBe(2);

    expect(orders.map((order) => order.status)).toEqual([
      "failed",
      "failed",
      "pending",
    ]);
    expect(orderModel.updateMany).toHaveBeenCalledWith(
      {
        status: "pending",
        paymentStatus: "unpaid",
        createdAt: { $lte: cutoff },
      },
      { $set: { status: "failed" } },
    );
  });

  it.each([
    ["payment", { status: "confirmed", paymentStatus: "paid" }],
    ["cancellation", { status: "cancelled", paymentStatus: "unpaid" }],
  ])("does not overwrite a concurrent %s", async (_name, winningState) => {
    const order = {
      status: "pending",
      paymentStatus: "unpaid",
      createdAt: new Date(cutoff.getTime() - 1),
    };
    orderModel.updateMany.mockImplementation(
      async (filter: Record<string, unknown>, update: { $set: Record<string, unknown> }) => {
        Object.assign(order, winningState);
        if (!matchesExpiryFilter(order, filter)) {
          return { modifiedCount: 0 };
        }

        Object.assign(order, update.$set);
        return { modifiedCount: 1 };
      },
    );

    await expect(expirePendingOrders(now)).resolves.toBe(0);
    expect(order).toMatchObject(winningState);
  });

  it("is idempotent when the expiry sweep is repeated", async () => {
    const order = {
      status: "pending",
      paymentStatus: "unpaid",
      createdAt: new Date(cutoff.getTime() - 1),
    };
    orderModel.updateMany.mockImplementation(
      async (filter: Record<string, unknown>, update: { $set: Record<string, unknown> }) => {
        if (!matchesExpiryFilter(order, filter)) {
          return { modifiedCount: 0 };
        }

        Object.assign(order, update.$set);
        return { modifiedCount: 1 };
      },
    );

    await expect(expirePendingOrders(now)).resolves.toBe(1);
    await expect(expirePendingOrders(now)).resolves.toBe(0);
    expect(order.status).toBe("failed");
  });

  it("starts only one recurring expiry job", async () => {
    vi.useFakeTimers();
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    orderModel.updateMany.mockResolvedValue({ modifiedCount: 0 });

    startPendingOrderExpiry();
    startPendingOrderExpiry();

    expect(setIntervalSpy).toHaveBeenCalledTimes(1);

    const timer = setIntervalSpy.mock.results[0]?.value;
    if (timer) {
      clearInterval(timer);
    }
    setIntervalSpy.mockRestore();
    vi.useRealTimers();
  });
});
