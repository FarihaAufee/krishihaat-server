import { PaymentError } from "./payment.errors.js";

export type InitializePaymentInput = {
  orderId: string;
};

const FORBIDDEN_FIELDS = [
  "amount",
  "totalAmount",
  "currency",
  "tranId",
  "status",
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
