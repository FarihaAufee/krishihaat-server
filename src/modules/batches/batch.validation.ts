import { isBatchStatus, type BatchStatus } from "./batch.model.js";
import { BatchError } from "./batch.errors.js";

const MAX_TITLE_LENGTH = 150;
const MAX_TEXT_LENGTH = 2000;
const MAX_URL_LENGTH = 2048;
const MAX_DISTRICT_LENGTH = 120;

export type CreateBatchInput = {
  cropId: string;
  title: string;
  description?: string;
  image?: string;
  district: string;
  harvestDate: Date;
  totalKg: number;
  pricePerKg: number;
  minOrderKg: number;
  deliveryCharge: number;
};

export type UpdateBatchInput = Partial<Omit<CreateBatchInput, "cropId">>;

const CREATE_FORBIDDEN_FIELDS = [
  "cropName",
  "category",
  "availableKg",
  "status",
  "operatorName",
  "operatorEmail",
  "farmName",
  "createdAt",
] as const;

const UPDATE_FORBIDDEN_FIELDS = [
  ...CREATE_FORBIDDEN_FIELDS,
  "cropId",
] as const;

function fail(message: string): never {
  throw new BatchError(400, message, "INVALID_BATCH_INPUT");
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const rejectForbiddenFields = (
  body: Record<string, unknown>,
  fields: readonly string[],
): void => {
  for (const field of fields) {
    if (field in body) {
      fail(`${field} is server-managed`);
    }
  }
};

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
  required: boolean,
): string | undefined => {
  if (value === undefined || value === null) {
    if (required) {
      fail(`${field} is required`);
    }

    return undefined;
  }

  if (typeof value !== "string") {
    fail(`${field} must be a string`);
  }

  const text = value.trim();

  if (required && !text) {
    fail(`${field} cannot be empty`);
  }

  if (text.length > maxLength) {
    fail(`${field} cannot exceed ${maxLength} characters`);
  }

  return text;
};

const readPositiveNumber = (value: unknown, field: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    fail(`${field} must be a positive number`);
  }

  return value;
};

const readHarvestDate = (value: unknown): Date => {
  if (value === undefined || value === null) {
    fail("harvestDate is required");
  }

  const date =
    value instanceof Date
      ? value
      : typeof value === "string" || typeof value === "number"
        ? new Date(value)
        : new Date(Number.NaN);

  if (Number.isNaN(date.getTime())) {
    fail("harvestDate must be a valid date");
  }

  if (date.getTime() <= Date.now()) {
    fail("harvestDate must be in the future");
  }

  return date;
};

export const parseBatchId = (value: unknown): string =>
  parseObjectId(value, "batch id");

export const parseBatchStatus = (value: unknown): BatchStatus => {
  if (!isBatchStatus(value)) {
    fail(`status must be one of: ${BATCH_STATUSES_TEXT}`);
  }

  return value;
};

const BATCH_STATUSES_TEXT = "open, dispatched, delivered, cancelled";

export const parseCreateBatchInput = (body: unknown): CreateBatchInput => {
  if (!isRecord(body)) {
    fail("Request body must be an object");
  }

  rejectForbiddenFields(body, CREATE_FORBIDDEN_FIELDS);

  const title = readString(body.title, "title", MAX_TITLE_LENGTH, true);
  const district = readString(
    body.district,
    "district",
    MAX_DISTRICT_LENGTH,
    true,
  );

  if (title === undefined || district === undefined) {
    fail("title and district are required");
  }

  const input: CreateBatchInput = {
    cropId: parseObjectId(body.cropId, "crop id"),
    title,
    district,
    harvestDate: readHarvestDate(body.harvestDate),
    totalKg: readPositiveNumber(body.totalKg, "totalKg"),
    pricePerKg: readPositiveNumber(body.pricePerKg, "pricePerKg"),
    minOrderKg: readPositiveNumber(body.minOrderKg, "minOrderKg"),
    deliveryCharge: readPositiveNumber(body.deliveryCharge, "deliveryCharge"),
  };

  const description = readString(
    body.description,
    "description",
    MAX_TEXT_LENGTH,
    false,
  );
  const image = readString(body.image, "image", MAX_URL_LENGTH, false);

  if (description) {
    input.description = description;
  }

  if (image) {
    input.image = image;
  }

  return input;
};

export const parseUpdateBatchInput = (body: unknown): UpdateBatchInput => {
  if (!isRecord(body)) {
    fail("Request body must be an object");
  }

  rejectForbiddenFields(body, UPDATE_FORBIDDEN_FIELDS);

  const input: UpdateBatchInput = {};

  if ("title" in body) {
    input.title = readString(body.title, "title", MAX_TITLE_LENGTH, true);
  }

  if ("description" in body) {
    input.description = readString(
      body.description,
      "description",
      MAX_TEXT_LENGTH,
      false,
    );
  }

  if ("image" in body) {
    input.image = readString(body.image, "image", MAX_URL_LENGTH, false);
  }

  if ("district" in body) {
    input.district = readString(
      body.district,
      "district",
      MAX_DISTRICT_LENGTH,
      true,
    );
  }

  if ("harvestDate" in body) {
    input.harvestDate = readHarvestDate(body.harvestDate);
  }

  if ("totalKg" in body) {
    input.totalKg = readPositiveNumber(body.totalKg, "totalKg");
  }

  if ("pricePerKg" in body) {
    input.pricePerKg = readPositiveNumber(body.pricePerKg, "pricePerKg");
  }

  if ("minOrderKg" in body) {
    input.minOrderKg = readPositiveNumber(body.minOrderKg, "minOrderKg");
  }

  if ("deliveryCharge" in body) {
    input.deliveryCharge = readPositiveNumber(
      body.deliveryCharge,
      "deliveryCharge",
    );
  }

  if (Object.keys(input).length === 0) {
    fail("At least one batch field is required");
  }

  return input;
};
