import { OrderError } from "./order.errors.js";

const MAX_PHONE_LENGTH = 30;
const MAX_ADDRESS_LENGTH = 500;
const MAX_DISTRICT_LENGTH = 120;

export type CreateOrderInput = {
  batchId: string;
  buyerPhone: string;
  deliveryAddress: string;
  deliveryDistrict: string;
  quantityKg: number;
};

const FORBIDDEN_FIELDS = [
  "batchTitle",
  "cropName",
  "image",
  "harvestDate",
  "operatorEmail",
  "farmName",
  "buyerName",
  "buyerEmail",
  "pricePerKg",
  "deliveryCharge",
  "totalAmount",
  "status",
  "paymentStatus",
  "tranId",
  "createdAt",
  "availableKg",
  "minOrderKg",
] as const;

function fail(message: string): never {
  throw new OrderError(400, message, "INVALID_ORDER_INPUT");
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseObjectId = (value: unknown, field: string): string => {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{24}$/.test(value)) {
    fail(`Invalid ${field}`);
  }

  return value;
};

const readString = (
  value: unknown,
  field: string,
  maxLength: number,
): string => {
  if (typeof value !== "string") {
    fail(`${field} is required and must be a string`);
  }

  const text = value.trim();

  if (!text) {
    fail(`${field} cannot be empty`);
  }

  if (text.length > maxLength) {
    fail(`${field} cannot exceed ${maxLength} characters`);
  }

  return text;
};

const readQuantity = (value: unknown): number => {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value <= 0
  ) {
    fail("quantityKg must be a whole number greater than zero");
  }

  return value;
};

export const parseOrderId = (value: unknown): string =>
  parseObjectId(value, "order id");

export const parseBatchId = (value: unknown): string =>
  parseObjectId(value, "batch id");

export const parseCreateOrderInput = (body: unknown): CreateOrderInput => {
  if (!isRecord(body)) {
    fail("Request body must be an object");
  }

  for (const field of FORBIDDEN_FIELDS) {
    if (field in body) {
      fail(`${field} is server-managed`);
    }
  }

  return {
    batchId: parseBatchId(body.batchId),
    quantityKg: readQuantity(body.quantityKg),
    buyerPhone: readString(body.buyerPhone, "buyerPhone", MAX_PHONE_LENGTH),
    deliveryAddress: readString(
      body.deliveryAddress,
      "deliveryAddress",
      MAX_ADDRESS_LENGTH,
    ),
    deliveryDistrict: readString(
      body.deliveryDistrict,
      "deliveryDistrict",
      MAX_DISTRICT_LENGTH,
    ),
  };
};
