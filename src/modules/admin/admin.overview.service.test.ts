import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATEGORY_CATALOG_ID } from "../crops/category-catalog.service.js";
import { getOverview, OVERVIEW_PIPELINES } from "./admin.overview.service.js";

type CollectionName =
  | "users"
  | "crops"
  | "batches"
  | "orders"
  | "payments";

const { collections, unexpectedCollection } = vi.hoisted(() => {
  const makeCollection = () => ({ aggregate: vi.fn() });
  return {
    collections: {
      users: makeCollection(),
      crops: makeCollection(),
      batches: makeCollection(),
      orders: makeCollection(),
      payments: makeCollection(),
    },
    unexpectedCollection: vi.fn(),
  };
});

vi.mock("../../config/db.js", () => ({
  getMongoConnection: () => ({
    db: {
      collection: (name: string) => {
        if (name in collections) {
          return collections[name as keyof typeof collections];
        }
        unexpectedCollection(name);
        return collections.users;
      },
    },
    client: {},
  }),
}));

const NOW = new Date("2026-06-10T12:00:00.000Z");
const ORDER_ID = new ObjectId("507f1f77bcf86cd799439011");
const ORDER_ID_2 = new ObjectId("507f1f77bcf86cd799439012");
const BATCH_ID = new ObjectId("507f1f77bcf86cd799439021");
const CROP_ID = new ObjectId("507f1f77bcf86cd799439031");
const PAYMENT_ID = new ObjectId("507f1f77bcf86cd799439041");
const BATCH_OBJECT_ID = new ObjectId("507f1f77bcf86cd799439051");

const setAggregateResult = (
  name: CollectionName,
  result: unknown,
): void => {
  collections[name].aggregate.mockReturnValue({
    toArray: vi.fn().mockResolvedValue(result),
  });
};

const setEmptyResults = (): void => {
  for (const name of Object.keys(collections) as CollectionName[]) {
    setAggregateResult(name, []);
  }
};

const setPopulatedResults = (): void => {
  setAggregateResult("users", [{ total: 12, verifiedOperators: 4 }]);
  setAggregateResult("crops", [
    {
      activeCrops: [{ count: 8 }],
      activeCategories: [{ count: 3 }],
    },
  ]);
  setAggregateResult("batches", [
    {
      stats: [{ open: 2, totalAvailableKg: 150.25 }],
      recent: [
        {
          _id: BATCH_OBJECT_ID,
          cropId: CROP_ID,
          title: "Fresh Tomatoes",
          cropName: "Tomato",
          district: "Dhaka",
          totalKg: 200,
          availableKg: 150.25,
          pricePerKg: 40,
          status: "open",
          operatorName: "Operator A",
          operatorEmail: "operator@example.com",
          createdAt: new Date("2026-06-10T08:00:00.000Z"),
        },
      ],
    },
  ]);
  setAggregateResult("orders", [
    {
      byStatus: [
        { _id: "pending", count: 2 },
        { _id: "confirmed", count: 3 },
        { _id: "delivered", count: 1 },
        { _id: "unknown-status", count: 99 },
      ],
      pendingPayments: [{ amount: 420.5 }],
      dailyOrders: [
        { _id: "2026-06-10", count: 2 },
        { _id: "2026-06-08", count: 1 },
        { _id: "2026-01-01", count: 99 },
      ],
      recent: [
        {
          _id: ORDER_ID,
          batchId: BATCH_ID,
          batchTitle: "Fresh Tomatoes",
          cropName: "Tomato",
          buyerName: "Buyer",
          buyerEmail: "buyer@example.com",
          quantityKg: 10,
          totalAmount: 420.5,
          status: "pending",
          paymentStatus: "unpaid",
          tranId: "KH-1",
          createdAt: new Date("2026-06-10T09:00:00.000Z"),
        },
      ],
    },
  ]);
  setAggregateResult("payments", [
    {
      paid: [{ amount: 1250.75 }],
      dailyRevenue: [
        { _id: "2026-06-10", amount: 700.25 },
        { _id: "2026-06-08", amount: 550.5 },
        { _id: "2026-01-01", amount: 999 },
      ],
      recent: [
        {
          _id: PAYMENT_ID,
          orderId: ORDER_ID_2,
          tranId: "KH-2",
          amount: 550.5,
          currency: "BDT",
          status: "VALID",
          resolutionOutcome: "confirmed",
          buyerEmail: "buyer@example.com",
          createdAt: new Date("2026-06-08T10:00:00.000Z"),
        },
      ],
    },
  ]);
};

describe("admin overview service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setEmptyResults();
  });

  it("aggregates only the five existing collections", async () => {
    setPopulatedResults();

    await getOverview(NOW);

    expect(unexpectedCollection).not.toHaveBeenCalled();
    expect(new Set(Object.keys(collections))).toEqual(
      new Set(["users", "crops", "batches", "orders", "payments"]),
    );
    for (const collection of Object.values(collections)) {
      expect(collection.aggregate).toHaveBeenCalledTimes(1);
    }
  });

  it("returns the complete dashboard overview with a 7-day UTC chart", async () => {
    setPopulatedResults();

    const result = await getOverview(NOW);

    expect(result).toEqual({
      users: { total: 12, verifiedOperators: 4 },
      catalog: { activeCrops: 8, activeCategories: 3 },
      batches: { open: 2, totalAvailableKg: 150.25 },
      orders: {
        total: 6,
        byStatus: {
          pending: 2,
          confirmed: 3,
          dispatched: 0,
          delivered: 1,
          failed: 0,
          cancelled: 0,
        },
      },
      revenue: { totalPaid: 1250.75, pendingPayments: 420.5 },
      recent: {
        orders: [
          {
            id: ORDER_ID.toHexString(),
            batchId: BATCH_ID.toHexString(),
            batchTitle: "Fresh Tomatoes",
            cropName: "Tomato",
            buyerName: "Buyer",
            buyerEmail: "buyer@example.com",
            quantityKg: 10,
            totalAmount: 420.5,
            status: "pending",
            paymentStatus: "unpaid",
            tranId: "KH-1",
            createdAt: new Date("2026-06-10T09:00:00.000Z"),
          },
        ],
        payments: [
          {
            id: PAYMENT_ID.toHexString(),
            orderId: ORDER_ID_2.toHexString(),
            tranId: "KH-2",
            amount: 550.5,
            currency: "BDT",
            status: "VALID",
            resolutionOutcome: "confirmed",
            buyerEmail: "buyer@example.com",
            createdAt: new Date("2026-06-08T10:00:00.000Z"),
          },
        ],
        batches: [
          {
            id: BATCH_OBJECT_ID.toHexString(),
            cropId: CROP_ID.toHexString(),
            title: "Fresh Tomatoes",
            cropName: "Tomato",
            district: "Dhaka",
            totalKg: 200,
            availableKg: 150.25,
            pricePerKg: 40,
            status: "open",
            operatorName: "Operator A",
            operatorEmail: "operator@example.com",
            createdAt: new Date("2026-06-10T08:00:00.000Z"),
          },
        ],
      },
      chart: {
        daily: [
          { date: "2026-06-04", orders: 0, revenue: 0 },
          { date: "2026-06-05", orders: 0, revenue: 0 },
          { date: "2026-06-06", orders: 0, revenue: 0 },
          { date: "2026-06-07", orders: 0, revenue: 0 },
          { date: "2026-06-08", orders: 1, revenue: 550.5 },
          { date: "2026-06-09", orders: 0, revenue: 0 },
          { date: "2026-06-10", orders: 2, revenue: 700.25 },
        ],
      },
    });
  });

  it("handles empty databases with zeroed metrics and safe 7-day chart", async () => {
    const result = await getOverview(NOW);

    expect(result).toEqual({
      users: { total: 0, verifiedOperators: 0 },
      catalog: { activeCrops: 0, activeCategories: 0 },
      batches: { open: 0, totalAvailableKg: 0 },
      orders: {
        total: 0,
        byStatus: {
          pending: 0,
          confirmed: 0,
          dispatched: 0,
          delivered: 0,
          failed: 0,
          cancelled: 0,
        },
      },
      revenue: { totalPaid: 0, pendingPayments: 0 },
      recent: { orders: [], payments: [], batches: [] },
      chart: {
        daily: Array.from({ length: 7 }, (_, index) => ({
          date: new Date(Date.UTC(2026, 5, 4 + index)).toISOString().slice(0, 10),
          orders: 0,
          revenue: 0,
        })),
      },
    });
  });

  it("sanitizes invalid aggregation values and skips malformed recent records", async () => {
    setAggregateResult("users", [{ total: Number.NaN, verifiedOperators: -3 }]);
    setAggregateResult("crops", [
      { activeCrops: null, activeCategories: [{ count: "not-a-number" }] },
    ]);
    setAggregateResult("batches", [
      {
        stats: [{ open: -1, totalAvailableKg: Infinity }],
        recent: [
          { _id: "invalid", status: "open" },
          {
            _id: BATCH_OBJECT_ID,
            cropId: CROP_ID,
            title: "Recovered Batch",
            status: "unknown",
            createdAt: new Date("2026-06-10T08:00:00.000Z"),
          },
        ],
      },
    ]);
    setAggregateResult("orders", [
      {
        byStatus: [
          { _id: "pending", count: -5 },
          { _id: "invalid", count: 10 },
        ],
        pendingPayments: [{ amount: Number.NaN }],
        dailyOrders: [{ _id: "bad-key", count: 20 }],
        recent: [
          { _id: ORDER_ID, status: "pending" },
          { _id: "invalid", status: "pending" },
        ],
      },
    ]);
    setAggregateResult("payments", [
      {
        paid: [{ amount: -50 }],
        dailyRevenue: "not-an-array",
        recent: [{ _id: PAYMENT_ID, status: "VALID" }],
      },
    ]);

    const result = await getOverview(NOW);

    expect(result.users).toEqual({ total: 0, verifiedOperators: 0 });
    expect(result.catalog).toEqual({ activeCrops: 0, activeCategories: 0 });
    expect(result.batches).toEqual({ open: 0, totalAvailableKg: 0 });
    expect(result.orders).toEqual({
      total: 0,
      byStatus: {
        pending: 0,
        confirmed: 0,
        dispatched: 0,
        delivered: 0,
        failed: 0,
        cancelled: 0,
      },
    });
    expect(result.revenue).toEqual({ totalPaid: 0, pendingPayments: 0 });
    expect(result.recent).toEqual({ orders: [], payments: [], batches: [] });
    expect(result.chart.daily.every((day) => day.orders === 0 && day.revenue === 0))
      .toBe(true);
  });

  it("limits recent document aggregation results", () => {
    const recentLimit = (pipeline: readonly unknown[]) => {
      const facet = pipeline[0] as { $facet: Record<string, unknown[]> };
      return (facet.$facet.recent as Array<{ $limit?: number }>).find(
        (stage) => stage.$limit !== undefined,
      )?.$limit;
    };

    expect(recentLimit(OVERVIEW_PIPELINES.orders)).toBe(5);
    expect(recentLimit(OVERVIEW_PIPELINES.payments)).toBe(5);
    expect(recentLimit(OVERVIEW_PIPELINES.batches)).toBe(5);
  });

  it("uses finalized VALID payments deduplicated by order for paid revenue", () => {
    const paymentsFacets = (
      OVERVIEW_PIPELINES.payments[0] as {
        $facet: Record<string, Array<Record<string, unknown>>>;
      }
    ).$facet;

    expect(paymentsFacets.paid[0].$match).toEqual({
      status: "VALID",
      resolutionOutcome: { $ne: "refund_pending" },
      orderSyncState: { $ne: "pending" },
    });
    expect(paymentsFacets.paid[1]).toMatchObject({ $group: { _id: "$orderId" } });
    expect(paymentsFacets.dailyRevenue[0].$match).toMatchObject({
      status: "VALID",
      resolutionOutcome: { $ne: "refund_pending" },
      orderSyncState: { $ne: "pending" },
    });
    expect(paymentsFacets.dailyRevenue[1]).toMatchObject({
      $group: { _id: { orderId: "$orderId" } },
    });
  });

  it("counts only pending unpaid orders and excludes the category catalog from crops", () => {
    const ordersFacets = (
      OVERVIEW_PIPELINES.orders[0] as {
        $facet: Record<string, Array<Record<string, unknown>>>;
      }
    ).$facet;
    const cropsFacets = (
      OVERVIEW_PIPELINES.crops[0] as {
        $facet: Record<string, Array<Record<string, unknown>>>;
      }
    ).$facet;

    expect(ordersFacets.pendingPayments[0].$match).toEqual({
      status: "pending",
      paymentStatus: "unpaid",
    });
    expect(cropsFacets.activeCrops[0].$match).toEqual({
      _id: { $ne: CATEGORY_CATALOG_ID },
      isActive: true,
    });
    expect(cropsFacets.activeCategories[0].$match).toEqual({
      _id: CATEGORY_CATALOG_ID,
    });
    expect(cropsFacets.activeCategories[1]).toEqual({ $unwind: "$categories" });
  });
});
