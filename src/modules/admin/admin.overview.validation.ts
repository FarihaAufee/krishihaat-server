import {
  ORDER_STATUSES,
  PAYMENT_STATUSES as ORDER_PAYMENT_STATUSES,
  type OrderStatus,
} from "../orders/order.model.js";
import { BATCH_STATUSES, type BatchStatus } from "../batches/batch.model.js";
import {
  PAYMENT_RESOLUTION_OUTCOMES,
  PAYMENT_STATUSES,
} from "../payments/payment.model.js";
import type { Document } from "mongodb";

const isRecord = (value: unknown): value is Document =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readFiniteNumber = (value: unknown): number | null => {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
};

export const normalizeCount = (value: unknown): number => {
  const number = readFiniteNumber(value);
  return number === null ? 0 : Math.max(0, Math.floor(number));
};

export const normalizeAmount = (value: unknown): number => {
  const number = readFiniteNumber(value);
  return number === null ? 0 : Math.round(Math.max(0, number) * 100) / 100;
};

export const normalizeDocuments = (value: unknown): Document[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

export const firstDocument = (value: unknown): Document =>
  normalizeDocuments(value)[0] ?? {};

export const normalizeDate = (value: unknown): Date | null => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  return null;
};

export const toUtcDayKey = (date: Date): string =>
  date.toISOString().slice(0, 10);

export const normalizeObjectId = (value: unknown): string | null => {
  if (
    isRecord(value) &&
    typeof value.toHexString === "function" &&
    typeof value.toString === "function"
  ) {
    const hex = value.toHexString();
    return typeof hex === "string" && /^[0-9a-fA-F]{24}$/.test(hex)
      ? hex.toLowerCase()
      : null;
  }

  if (typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value)) {
    return value.toLowerCase();
  }

  return null;
};

export const normalizeString = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;

export const normalizeOrderStatus = (value: unknown): OrderStatus | null =>
  typeof value === "string" &&
  (ORDER_STATUSES as readonly string[]).includes(value)
    ? (value as OrderStatus)
    : null;

export const normalizeOrderPaymentStatus = (
  value: unknown,
): (typeof ORDER_PAYMENT_STATUSES)[number] | null =>
  typeof value === "string" &&
  (ORDER_PAYMENT_STATUSES as readonly string[]).includes(value)
    ? (value as (typeof ORDER_PAYMENT_STATUSES)[number])
    : null;

export const normalizeBatchStatus = (value: unknown): BatchStatus | null =>
  typeof value === "string" &&
  (BATCH_STATUSES as readonly string[]).includes(value)
    ? (value as BatchStatus)
    : null;

export const normalizeGatewayPaymentStatus = (
  value: unknown,
): (typeof PAYMENT_STATUSES)[number] | null =>
  typeof value === "string" &&
  (PAYMENT_STATUSES as readonly string[]).includes(value)
    ? (value as (typeof PAYMENT_STATUSES)[number])
    : null;

export const normalizeResolutionOutcome = (
  value: unknown,
): (typeof PAYMENT_RESOLUTION_OUTCOMES)[number] | undefined =>
  typeof value === "string" &&
  (PAYMENT_RESOLUTION_OUTCOMES as readonly string[]).includes(value)
    ? (value as (typeof PAYMENT_RESOLUTION_OUTCOMES)[number])
    : undefined;
