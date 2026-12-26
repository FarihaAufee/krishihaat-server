import { getMongoConnection } from "../../config/db.js";
import {
  CATEGORY_CATALOG_ID,
  findCategoryByDisplayName,
  findCategoryByKey,
  getCategoryForCrop,
  listCategoryEntries,
  type CropCategoryEntry,
} from "./category-catalog.service.js";
import { CropError } from "./crop.errors.js";
import {
  Crop,
  type CropCategory,
  type CropDocument,
} from "./crop.model.js";
import {
  parseCropId,
  type CreateCropInput,
  type UpdateCropInput,
} from "./crop.validation.js";

const CROP_NAME_COLLATION = { locale: "en", strength: 2 };

type CropFilter = Record<string, unknown>;

export type CropResponse = {
  id: string;
  name: string;
  category: CropCategory;
  image?: string;
  season?: string;
  description?: string;
  isActive: boolean;
  createdAt: Date;
};

const excludeCategoryCatalog = (filter: CropFilter = {}): CropFilter => {
  const { _id, ...otherFilters } = filter;

  return {
    ...otherFilters,
    $and: [
      { _id: { $ne: CATEGORY_CATALOG_ID } },
      ...(_id === undefined ? [] : [{ _id }]),
    ],
  };
};

const resolveActiveCategory = async (
  value: string,
): Promise<CropCategoryEntry> => {
  const category =
    (await findCategoryByKey(value)) ??
    (await findCategoryByDisplayName(value));

  if (!category) {
    throw new CropError(
      400,
      "Category is not in the catalog",
      "INVALID_CROP_CATEGORY",
    );
  }

  if (!category.isActive) {
    throw new CropError(
      409,
      "Only active categories can be assigned to crops",
      "CROP_CATEGORY_NOT_ACTIVE",
    );
  }

  return category;
};

export type DeleteCropResult = {
  id: string;
  deleted: boolean;
};

const toCropResponse = (
  crop: CropDocument,
  categoryDisplayName = crop.category,
): CropResponse => {
  const response: CropResponse = {
    id: crop._id.toString(),
    name: crop.name,
    category: categoryDisplayName,
    isActive: crop.isActive,
    createdAt: crop.createdAt,
  };

  if (crop.image) {
    response.image = crop.image;
  }

  if (crop.season) {
    response.season = crop.season;
  }

  if (crop.description) {
    response.description = crop.description;
  }

  return response;
};

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === 11000;

function cropNotFound(): never {
  throw new CropError(404, "Crop not found", "CROP_NOT_FOUND");
}

function duplicateCropName(): never {
  throw new CropError(
    409,
    "A crop with this name already exists",
    "CROP_NAME_EXISTS",
  );
}

export const listCrops = async (
  options: { includeInactive?: boolean } = {},
): Promise<CropResponse[]> => {
  const filter = excludeCategoryCatalog(
    options.includeInactive ? {} : { isActive: true },
  );

  const [crops, categories] = await Promise.all([
    Crop.find(filter)
      .sort({ createdAt: -1 })
      .lean<CropDocument[]>(),
    listCategoryEntries(),
  ]);
  const categoryNames = new Map(
    categories.map((category) => [category.key, category.displayName]),
  );

  return crops.map((crop) => {
    const categoryName =
      categoryNames.get(crop.categoryKey ?? "") ?? crop.category;
    return toCropResponse(crop, categoryName);
  });
};

export const getCropById = async (
  value: unknown,
  options: { includeInactive?: boolean } = {},
): Promise<CropResponse> => {
  const cropId = parseCropId(value);
  const filter = excludeCategoryCatalog({ _id: cropId });

  if (!options.includeInactive) {
    filter.isActive = true;
  }

  const crop = await Crop.findOne(filter).lean<CropDocument>();

  if (!crop) {
    cropNotFound();
  }

  const categoryEntry = await getCategoryForCrop(
    crop.categoryKey,
    crop.category,
  );
  return toCropResponse(crop, categoryEntry?.displayName ?? crop.category);
};

export const createCrop = async (
  input: CreateCropInput,
): Promise<CropResponse> => {
  const category = await resolveActiveCategory(input.category);
  const duplicate = await Crop.exists(
    excludeCategoryCatalog({ name: input.name }),
  ).collation(
    CROP_NAME_COLLATION,
  );

  if (duplicate) {
    duplicateCropName();
  }

  try {
    const crop = await Crop.create({
      name: input.name,
      category: category.displayName,
      categoryKey: category.key,
      image: input.image || undefined,
      season: input.season || undefined,
      description: input.description || undefined,
      isActive: input.isActive ?? true,
    });

    return toCropResponse(crop as CropDocument, category.displayName);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      duplicateCropName();
    }

    throw error;
  }
};

export const updateCrop = async (
  value: unknown,
  input: UpdateCropInput,
): Promise<CropResponse> => {
  const cropId = parseCropId(value);

  const category =
    input.category !== undefined
      ? await resolveActiveCategory(input.category)
      : undefined;

  if (input.name) {
    const duplicate = await Crop.exists(
      excludeCategoryCatalog({
        name: input.name,
        _id: { $ne: cropId },
      }),
    ).collation(CROP_NAME_COLLATION);

    if (duplicate) {
      duplicateCropName();
    }
  }

  const update: Record<string, unknown> = {};

  for (const [field, fieldValue] of Object.entries(input)) {
    if (fieldValue !== undefined) {
      if (field === "category" && category) {
        update.category = category.displayName;
        update.categoryKey = category.key;
      } else {
        update[field] = fieldValue;
      }
    }
  }

  try {
    const crop = await Crop.findOneAndUpdate(
      excludeCategoryCatalog({ _id: cropId }),
      { $set: update },
      { new: true, runValidators: true },
    ).lean<CropDocument>();

    if (!crop) {
      cropNotFound();
    }

    const categoryEntry =
      category ?? (await getCategoryForCrop(crop.categoryKey, crop.category));
    return toCropResponse(crop, categoryEntry?.displayName ?? crop.category);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      duplicateCropName();
    }

    throw error;
  }
};

export const deactivateCrop = async (value: unknown): Promise<CropResponse> => {
  const cropId = parseCropId(value);

  const crop = await Crop.findOneAndUpdate(
    excludeCategoryCatalog({ _id: cropId }),
    { $set: { isActive: false } },
    { new: true },
  ).lean<CropDocument>();

  if (!crop) {
    cropNotFound();
  }

  const category = await getCategoryForCrop(crop.categoryKey, crop.category);
  return toCropResponse(crop, category?.displayName ?? crop.category);
};

export const deleteCrop = async (
  value: unknown,
): Promise<DeleteCropResult> => {
  const cropId = parseCropId(value);
  const crop = await Crop.findOne(
    excludeCategoryCatalog({ _id: cropId }),
  ).lean<CropDocument>();

  if (!crop) {
    cropNotFound();
  }

  const { db } = getMongoConnection();
  const batchReference = await db.collection("batches").findOne(
    {
      $or: [
        { cropId: crop._id },
        { crop: crop._id },
        { crop_id: crop._id },
        { cropId: cropId },
        { crop: cropId },
        { crop_id: cropId },
      ],
    },
    { projection: { _id: 1 } },
  );

  if (batchReference) {
    throw new CropError(
      409,
      "Cannot delete a crop referenced by a batch. Deactivate it instead.",
      "CROP_REFERENCED_BY_BATCH",
    );
  }

  await Crop.deleteOne(excludeCategoryCatalog({ _id: crop._id }));

  return {
    id: cropId,
    deleted: true,
  };
};
