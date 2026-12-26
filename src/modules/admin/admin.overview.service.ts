import type { Document } from "mongodb";
import { getMongoConnection } from "../../config/db.js";
import type { BatchStatus } from "../batches/batch.model.js";
import { CATEGORY_CATALOG_ID } from "../crops/category-catalog.service.js";
import {
  ORDER_STATUSES,
  PAYMENT_STATUSES as ORDER_PAYMENT_STATUSES,
  type OrderStatus,
} from "../orders/order.model.js";
import {
  PAYMENT_RESOLUTION_OUTCOMES,
  PAYMENT_STATUSES,
} from "../payments/payment.model.js";
import {
  firstDocument,
  normalizeAmount,
  normalizeBatchStatus,
  normalizeCount,
  normalizeDate,
  normalizeDocuments,
  normalizeGatewayPaymentStatus,
  normalizeObjectId,
  normalizeOrderPaymentStatus,
  normalizeOrderStatus,
  normalizeResolutionOutcome,
  normalizeString,
  toUtcDayKey,
} from "./admin.overview.validation.js";

const RECENT_LIMIT = 5;
const CHART_DAYS = 7;
const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const COLLECTIONS = {
  users: "users",
  crops: "crops",
  batches: "batches",
  orders: "orders",
  payments: "payments",
} as const;

export type AdminOverviewOrder = {
  id: string;
  batchId: string;
  batchTitle: string;
  cropName: string;
  buyerName: string;
  buyerEmail: string;
  quantityKg: number;
  totalAmount: number;
  status: OrderStatus;
  paymentStatus: (typeof ORDER_PAYMENT_STATUSES)[number];
  tranId: string;
  createdAt: Date;
};

export type AdminOverviewPayment = {
  id: string;
  orderId: string;
  tranId: string;
  amount: number;
  currency: string;
  status: (typeof PAYMENT_STATUSES)[number];
  resolutionOutcome?: (typeof PAYMENT_RESOLUTION_OUTCOMES)[number];
  buyerEmail: string;
  createdAt: Date;
};

export type AdminOverviewBatch = {
  id: string;
  cropId: string;
  title: string;
  cropName: string;
  district: string;
  totalKg: number;
  availableKg: number;
  pricePerKg: number;
  status: BatchStatus;
  operatorName: string;
  operatorEmail: string;
  createdAt: Date;
};

export type AdminOverviewDailyPoint = {
  date: string;
  orders: number;
  revenue: number;
};

export type AdminOverviewResponse = {
  users: {
    total: number;
    verifiedOperators: number;
  };
  catalog: {
    activeCrops: number;
    activeCategories: number;
  };
  batches: {
    open: number;
    totalAvailableKg: number;
  };
  orders: {
    total: number;
    byStatus: Record<OrderStatus, number>;
  };
  revenue: {
    totalPaid: number;
    pendingPayments: number;
  };
  recent: {
    orders: AdminOverviewOrder[];
    payments: AdminOverviewPayment[];
    batches: AdminOverviewBatch[];
  };
  chart: {
    daily: AdminOverviewDailyPoint[];
  };
};

const PAID_PAYMENT_MATCH = {
  status: "VALID",
  resolutionOutcome: { $ne: "refund_pending" },
  orderSyncState: { $ne: "pending" },
} as const;

export const OVERVIEW_PIPELINES: Record<
  keyof typeof COLLECTIONS,
  Document[]
> = {
  users: [
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        verifiedOperators: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ["$role", "operator"] },
                  { $eq: ["$isVerified", true] },
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
  ],
  crops: [
    {
      $facet: {
        activeCrops: [
          { $match: { _id: { $ne: CATEGORY_CATALOG_ID }, isActive: true } },
          { $count: "count" },
        ],
        activeCategories: [
          { $match: { _id: CATEGORY_CATALOG_ID } },
          { $unwind: "$categories" },
          { $match: { "categories.isActive": true } },
          { $count: "count" },
        ],
      },
    },
  ],
  batches: [
    {
      $facet: {
        stats: [
          {
            $group: {
              _id: null,
              open: { $sum: { $cond: [{ $eq: ["$status", "open"] }, 1, 0] } },
              totalAvailableKg: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ["$status", "open"] },
                        { $isNumber: "$availableKg" },
                      ],
                    },
                    { $ifNull: ["$availableKg", 0] },
                    0,
                  ],
                },
              },
            },
          },
          {
            $project: {
              _id: 0,
              open: 1,
              totalAvailableKg: { $round: ["$totalAvailableKg", 2] },
            },
          },
        ],
        recent: [
          { $match: { createdAt: { $type: "date" } } },
          { $sort: { createdAt: -1, _id: -1 } },
          { $limit: RECENT_LIMIT },
          {
            $project: {
              _id: 1,
              cropId: 1,
              title: 1,
              cropName: 1,
              district: 1,
              totalKg: 1,
              availableKg: 1,
              pricePerKg: 1,
              status: 1,
              operatorName: 1,
              operatorEmail: 1,
              createdAt: 1,
            },
          },
        ],
      },
    },
  ],
  orders: [
    {
      $facet: {
        byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        pendingPayments: [
          { $match: { status: "pending", paymentStatus: "unpaid" } },
          {
            $group: {
              _id: null,
              amount: {
                $sum: {
                  $cond: [
                    { $isNumber: "$totalAmount" },
                    { $ifNull: ["$totalAmount", 0] },
                    0,
                  ],
                },
              },
            },
          },
          { $project: { _id: 0, amount: { $round: ["$amount", 2] } } },
        ],
        dailyOrders: [
          { $match: { createdAt: { $type: "date" } } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone: "UTC",
                },
              },
              count: { $sum: 1 },
            },
          },
        ],
        recent: [
          { $match: { createdAt: { $type: "date" } } },
          { $sort: { createdAt: -1, _id: -1 } },
          { $limit: RECENT_LIMIT },
          {
            $project: {
              _id: 1,
              batchId: 1,
              batchTitle: 1,
              cropName: 1,
              buyerName: 1,
              buyerEmail: 1,
              quantityKg: 1,
              totalAmount: 1,
              status: 1,
              paymentStatus: 1,
              tranId: 1,
              createdAt: 1,
            },
          },
        ],
      },
    },
  ],
  payments: [
    {
      $facet: {
        paid: [
          { $match: PAID_PAYMENT_MATCH },
          {
            $group: {
              _id: "$orderId",
              amount: {
                $max: {
                  $cond: [
                    { $isNumber: "$amount" },
                    { $ifNull: ["$amount", 0] },
                    0,
                  ],
                },
              },
            },
          },
          {
            $group: {
              _id: null,
              amount: { $sum: "$amount" },
            },
          },
          { $project: { _id: 0, amount: { $round: ["$amount", 2] } } },
        ],
        dailyRevenue: [
          {
            $match: {
              ...PAID_PAYMENT_MATCH,
              $expr: {
                $eq: [
                  { $type: { $ifNull: ["$processedAt", "$createdAt"] } },
                  "date",
                ],
              },
            },
          },
          {
            $group: {
              _id: {
                orderId: "$orderId",
                day: {
                  $dateToString: {
                    format: "%Y-%m-%d",
                    date: { $ifNull: ["$processedAt", "$createdAt"] },
                    timezone: "UTC",
                  },
                },
              },
              amount: {
                $max: {
                  $cond: [
                    { $isNumber: "$amount" },
                    { $ifNull: ["$amount", 0] },
                    0,
                  ],
                },
              },
            },
          },
          {
            $group: {
              _id: "$_id.day",
              amount: { $sum: "$amount" },
            },
          },
          { $project: { _id: 1, amount: { $round: ["$amount", 2] } } },
        ],
        recent: [
          { $match: { createdAt: { $type: "date" } } },
          { $sort: { createdAt: -1, _id: -1 } },
          { $limit: RECENT_LIMIT },
          {
            $project: {
              _id: 1,
              orderId: 1,
              tranId: 1,
              amount: 1,
              currency: 1,
              status: 1,
              resolutionOutcome: 1,
              buyerEmail: 1,
              createdAt: 1,
            },
          },
        ],
      },
    },
  ],
};

const emptyOrderStatusCounts = (): Record<OrderStatus, number> =>
  Object.fromEntries(
    ORDER_STATUSES.map((status) => [status, 0]),
  ) as Record<OrderStatus, number>;

export const buildChartDays = (now: Date): string[] => {
  const todayUtc = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );

  return Array.from({ length: CHART_DAYS }, (_, index) => {
    const offset = CHART_DAYS - 1 - index;
    return toUtcDayKey(new Date(todayUtc - offset * 24 * 60 * 60 * 1000));
  });
};

const toOrderStatusCounts = (value: unknown): Record<OrderStatus, number> => {
  const counts = emptyOrderStatusCounts();

  for (const doc of normalizeDocuments(value)) {
    const status = normalizeOrderStatus(doc._id);
    if (status) {
      counts[status] = normalizeCount(doc.count);
    }
  }

  return counts;
};

const toDailyMap = (value: unknown, amount: boolean): Map<string, number> => {
  const result = new Map<string, number>();

  for (const doc of normalizeDocuments(value)) {
    const day = doc._id;
    if (typeof day !== "string" || !DAY_KEY_PATTERN.test(day)) {
      continue;
    }

    result.set(day, amount ? normalizeAmount(doc.amount) : normalizeCount(doc.count));
  }

  return result;
};

const mapRecentOrder = (doc: Document): AdminOverviewOrder | null => {
  const id = normalizeObjectId(doc._id);
  const batchId = normalizeObjectId(doc.batchId);
  const status = normalizeOrderStatus(doc.status);
  const paymentStatus = normalizeOrderPaymentStatus(doc.paymentStatus);
  const createdAt = normalizeDate(doc.createdAt);

  if (!id || !batchId || !status || !paymentStatus || !createdAt) {
    return null;
  }

  return {
    id,
    batchId,
    batchTitle: normalizeString(doc.batchTitle),
    cropName: normalizeString(doc.cropName),
    buyerName: normalizeString(doc.buyerName),
    buyerEmail: normalizeString(doc.buyerEmail),
    quantityKg: normalizeAmount(doc.quantityKg),
    totalAmount: normalizeAmount(doc.totalAmount),
    status,
    paymentStatus,
    tranId: normalizeString(doc.tranId),
    createdAt,
  };
};

const mapRecentPayment = (doc: Document): AdminOverviewPayment | null => {
  const id = normalizeObjectId(doc._id);
  const orderId = normalizeObjectId(doc.orderId);
  const status = normalizeGatewayPaymentStatus(doc.status);
  const createdAt = normalizeDate(doc.createdAt);

  if (!id || !orderId || !status || !createdAt) {
    return null;
  }

  const response: AdminOverviewPayment = {
    id,
    orderId,
    tranId: normalizeString(doc.tranId),
    amount: normalizeAmount(doc.amount),
    currency: normalizeString(doc.currency, "BDT"),
    status,
    buyerEmail: normalizeString(doc.buyerEmail),
    createdAt,
  };

  const resolutionOutcome = normalizeResolutionOutcome(doc.resolutionOutcome);
  if (resolutionOutcome) {
    response.resolutionOutcome = resolutionOutcome;
  }

  return response;
};

const mapRecentBatch = (doc: Document): AdminOverviewBatch | null => {
  const id = normalizeObjectId(doc._id);
  const cropId = normalizeObjectId(doc.cropId);
  const status = normalizeBatchStatus(doc.status);
  const createdAt = normalizeDate(doc.createdAt);

  if (!id || !cropId || !status || !createdAt) {
    return null;
  }

  return {
    id,
    cropId,
    title: normalizeString(doc.title),
    cropName: normalizeString(doc.cropName),
    district: normalizeString(doc.district),
    totalKg: normalizeAmount(doc.totalKg),
    availableKg: normalizeAmount(doc.availableKg),
    pricePerKg: normalizeAmount(doc.pricePerKg),
    status,
    operatorName: normalizeString(doc.operatorName),
    operatorEmail: normalizeString(doc.operatorEmail),
    createdAt,
  };
};

const mapRecent = <T>(
  value: unknown,
  mapper: (doc: Document) => T | null,
): T[] =>
  normalizeDocuments(value)
    .map(mapper)
    .filter((entry): entry is T => entry !== null);

export const getOverview = async (
  now: Date = new Date(),
): Promise<AdminOverviewResponse> => {
  const { db } = getMongoConnection();
  const [usersResult, cropsResult, batchesResult, ordersResult, paymentsResult] =
    await Promise.all([
      db.collection(COLLECTIONS.users).aggregate(OVERVIEW_PIPELINES.users).toArray(),
      db.collection(COLLECTIONS.crops).aggregate(OVERVIEW_PIPELINES.crops).toArray(),
      db.collection(COLLECTIONS.batches).aggregate(OVERVIEW_PIPELINES.batches).toArray(),
      db.collection(COLLECTIONS.orders).aggregate(OVERVIEW_PIPELINES.orders).toArray(),
      db.collection(COLLECTIONS.payments).aggregate(OVERVIEW_PIPELINES.payments).toArray(),
    ]);

  const users = firstDocument(usersResult);
  const crops = firstDocument(cropsResult);
  const batches = firstDocument(batchesResult);
  const orders = firstDocument(ordersResult);
  const payments = firstDocument(paymentsResult);

  const byStatus = toOrderStatusCounts(orders.byStatus);
  const totalOrders = ORDER_STATUSES.reduce(
    (sum, status) => sum + byStatus[status],
    0,
  );

  const dailyOrders = toDailyMap(orders.dailyOrders, false);
  const dailyRevenue = toDailyMap(payments.dailyRevenue, true);
  const daily: AdminOverviewDailyPoint[] = buildChartDays(now).map((date) => ({
    date,
    orders: dailyOrders.get(date) ?? 0,
    revenue: dailyRevenue.get(date) ?? 0,
  }));

  return {
    users: {
      total: normalizeCount(users.total),
      verifiedOperators: normalizeCount(users.verifiedOperators),
    },
    catalog: {
      activeCrops: normalizeCount(firstDocument(crops.activeCrops).count),
      activeCategories: normalizeCount(firstDocument(crops.activeCategories).count),
    },
    batches: {
      open: normalizeCount(firstDocument(batches.stats).open),
      totalAvailableKg: normalizeAmount(firstDocument(batches.stats).totalAvailableKg),
    },
    orders: {
      total: totalOrders,
      byStatus,
    },
    revenue: {
      totalPaid: normalizeAmount(firstDocument(payments.paid).amount),
      pendingPayments: normalizeAmount(firstDocument(orders.pendingPayments).amount),
    },
    recent: {
      orders: mapRecent(orders.recent, mapRecentOrder),
      payments: mapRecent(payments.recent, mapRecentPayment),
      batches: mapRecent(batches.recent, mapRecentBatch),
    },
    chart: {
      daily,
    },
  };
};

