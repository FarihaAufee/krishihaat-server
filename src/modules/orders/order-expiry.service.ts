import { Order } from "./order.model.js";

const DEFAULT_PENDING_ORDER_EXPIRY_MINUTES = 30;
const PENDING_ORDER_EXPIRY_INTERVAL_MS = 60_000;

let expiryInterval: NodeJS.Timeout | undefined;
let expiryRunInProgress = false;

const getPendingOrderExpiryMinutes = (): number => {
  const configuredMinutes = process.env.PENDING_ORDER_EXPIRY_MINUTES?.trim();

  if (!configuredMinutes) {
    return DEFAULT_PENDING_ORDER_EXPIRY_MINUTES;
  }

  const minutes = Number(configuredMinutes);

  if (!Number.isSafeInteger(minutes) || minutes < 1) {
    throw new Error(
      "PENDING_ORDER_EXPIRY_MINUTES must be a positive safe integer",
    );
  }

  return minutes;
};

export const getPendingOrderExpiryCutoff = (
  now: Date = new Date(),
): Date => {
  const cutoff = new Date(
    now.getTime() - getPendingOrderExpiryMinutes() * 60_000,
  );

  if (!Number.isFinite(cutoff.getTime())) {
    throw new Error("Pending order expiry cutoff is invalid");
  }

  return cutoff;
};

export const isPendingOrderExpired = (
  createdAt: Date,
  now: Date = new Date(),
): boolean => createdAt.getTime() <= getPendingOrderExpiryCutoff(now).getTime();

export const expirePendingOrders = async (
  now: Date = new Date(),
): Promise<number> => {
  const cutoff = getPendingOrderExpiryCutoff(now);

  const result = await Order.updateMany(
    {
      status: "pending",
      paymentStatus: "unpaid",
      createdAt: { $lte: cutoff },
    },
    {
      $set: { status: "failed" },
    },
  );

  return result.modifiedCount;
};

const runExpiry = async (): Promise<void> => {
  if (expiryRunInProgress) {
    return;
  }

  expiryRunInProgress = true;

  try {
    const expiredCount = await expirePendingOrders();

    if (expiredCount > 0) {
      console.info(`Expired ${expiredCount} unpaid pending order(s)`);
    }
  } catch (error) {
    console.error("Pending order expiry failed:", error);
  } finally {
    expiryRunInProgress = false;
  }
};

export const startPendingOrderExpiry = (): void => {
  if (expiryInterval) {
    return;
  }

  void runExpiry();
  expiryInterval = setInterval(() => {
    void runExpiry();
  }, PENDING_ORDER_EXPIRY_INTERVAL_MS);
  expiryInterval.unref();
};
