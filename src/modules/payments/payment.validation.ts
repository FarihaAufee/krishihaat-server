import { PaymentError } from "./payment.errors.js";

export type InitializePaymentInput = {
  orderId: string;
};

export type SuccessCallbackInput = {
  valId: string;
  tranId: string;
  cardType?: string;
};

export type FailureCallbackInput = {
  tranId: string;
  cardType?: string;
};

export type IpnCallbackInput = {
  tranId: string;
  valId?: string;
  status?: string;
  cardType?: string;
};

const FORBIDDEN_FIELDS = [
  "amount",
  "totalAmount",
  "currency",
  "tranId",
  "status",
  "valId",
  "val_id",
  "cardType",
  "buyerEmail",
  "operatorEmail",
  "cropName",
  "batchId",
] as const;

function fail(message: string): never {
  throw new PaymentError(400, message, "INVALID_PAYMENT_INPUT");
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readString = (
  body: Record<string, unknown>,
  field: string,
  label: string,
  required: boolean,
): string | undefined => {
  const value = body[field];

  if (value === undefined || value === null || value === "") {
    if (required) {
      fail(`${label} is required`);
    }

    return undefined;
  }

  if (typeof value !== "string") {
    fail(`${label} must be a string`);
  }

  const text = value.trim();

  if (!text && required) {
    fail(`${label} cannot be empty`);
  }

  return text;
};

export const parseInitializePaymentInput = (
  body: unknown,
): InitializePaymentInput => {
  if (!isRecord(body)) {
    fail("Request body must be an object");
  }

  for (const field of FORBIDDEN_FIELDS) {
    if (field in body) {
      fail(`${field} is server-managed`);
    }
  }

  const orderId = readString(body, "orderId", "orderId", true);

  if (!orderId || !/^[0-9a-fA-F]{24}$/.test(orderId)) {
    fail("Invalid orderId");
  }

  return { orderId };
};

export const parseSuccessCallback = (
  body: unknown,
): SuccessCallbackInput => {
  if (!isRecord(body)) {
    fail("Callback payload must be an object");
  }

  const valId = readString(body, "val_id", "val_id", true);
  const tranId = readString(body, "tran_id", "tran_id", true);
  const cardType = readString(body, "card_type", "card_type", false);

  if (!valId || !tranId) {
    fail("val_id and tran_id are required");
  }

  return {
    valId,
    tranId,
    ...(cardType ? { cardType } : {}),
  };
};

export const parseFailureCallback = (
  body: unknown,
): FailureCallbackInput => {
  if (!isRecord(body)) {
    fail("Callback payload must be an object");
  }

  const tranId = readString(body, "tran_id", "tran_id", true);
  const cardType = readString(body, "card_type", "card_type", false);

  if (!tranId) {
    fail("tran_id is required");
  }

  return {
    tranId,
    ...(cardType ? { cardType } : {}),
  };
};

export const parseIpnCallback = (body: unknown): IpnCallbackInput => {
  if (!isRecord(body)) {
    fail("IPN payload must be an object");
  }

  const tranId = readString(body, "tran_id", "tran_id", true);
  const valId = readString(body, "val_id", "val_id", false);
  const statusRaw = readString(body, "status", "status", false);
  const cardType = readString(body, "card_type", "card_type", false);

  if (!tranId) {
    fail("tran_id is required");
  }

  return {
    tranId,
    ...(valId ? { valId } : {}),
    ...(statusRaw ? { status: statusRaw.toUpperCase() } : {}),
    ...(cardType ? { cardType } : {}),
  };
};
