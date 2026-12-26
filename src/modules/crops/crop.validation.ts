import type { CropCategory } from "./crop.model.js";
import { CropError } from "./crop.errors.js";

const MAX_NAME_LENGTH = 120;
const MAX_TEXT_LENGTH = 2000;
const MAX_URL_LENGTH = 2048;

export type CreateCropInput = {
  name: string;
  category: CropCategory;
  image?: string;
  season?: string;
  description?: string;
  isActive?: boolean;
};

export type UpdateCropInput = Partial<CreateCropInput>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function fail(message: string): never {
  throw new CropError(400, message, "INVALID_CROP_INPUT");
}

const readName = (value: unknown): string => {
  if (typeof value !== "string") {
    fail("name is required and must be a string");
  }

  const name = value.trim();

  if (!name) {
    fail("name cannot be empty");
  }

  if (name.length > MAX_NAME_LENGTH) {
    fail(`name cannot exceed ${MAX_NAME_LENGTH} characters`);
  }

  return name;
};

const readCategory = (value: unknown): CropCategory => {
  if (typeof value !== "string" || !value.trim()) {
    fail("category is required and must be a non-empty string");
  }

  if (value.trim().length > MAX_NAME_LENGTH) {
    fail(`category cannot exceed ${MAX_NAME_LENGTH} characters`);
  }

  return value.trim();
};

const readOptionalString = (
  value: unknown,
  field: string,
  maxLength: number,
): string | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== "string") {
    fail(`${field} must be a string`);
  }

  const text = value.trim();

  if (text.length > maxLength) {
    fail(`${field} cannot exceed ${maxLength} characters`);
  }

  return text;
};

const readIsActive = (value: unknown): boolean => {
  if (typeof value !== "boolean") {
    fail("isActive must be a boolean");
  }

  return value;
};

export const parseCropId = (value: unknown): string => {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{24}$/.test(value)) {
    fail("Invalid crop id");
  }

  return value;
};

export const parseCreateCropInput = (body: unknown): CreateCropInput => {
  if (!isRecord(body)) {
    fail("Request body must be an object");
  }

  const input: CreateCropInput = {
    name: readName(body.name),
    category: readCategory(body.category),
  };

  const image = readOptionalString(body.image, "image", MAX_URL_LENGTH);
  const season = readOptionalString(body.season, "season", MAX_NAME_LENGTH);
  const description = readOptionalString(
    body.description,
    "description",
    MAX_TEXT_LENGTH,
  );

  if (image) {
    input.image = image;
  }

  if (season) {
    input.season = season;
  }

  if (description) {
    input.description = description;
  }

  if (body.isActive !== undefined) {
    input.isActive = readIsActive(body.isActive);
  }

  return input;
};

export const parseUpdateCropInput = (body: unknown): UpdateCropInput => {
  if (!isRecord(body)) {
    fail("Request body must be an object");
  }

  const input: UpdateCropInput = {};

  if ("name" in body) {
    input.name = readName(body.name);
  }

  if ("category" in body) {
    input.category = readCategory(body.category);
  }

  if ("image" in body) {
    const image = readOptionalString(body.image, "image", MAX_URL_LENGTH);

    if (image !== undefined) {
      input.image = image;
    }
  }

  if ("season" in body) {
    const season = readOptionalString(body.season, "season", MAX_NAME_LENGTH);

    if (season !== undefined) {
      input.season = season;
    }
  }

  if ("description" in body) {
    const description = readOptionalString(
      body.description,
      "description",
      MAX_TEXT_LENGTH,
    );

    if (description !== undefined) {
      input.description = description;
    }
  }

  if ("isActive" in body) {
    input.isActive = readIsActive(body.isActive);
  }

  if (Object.keys(input).length === 0) {
    fail("At least one crop field is required");
  }

  return input;
};
