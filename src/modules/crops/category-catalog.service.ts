import { createHash } from "node:crypto";
import { ObjectId, type Collection, type Document } from "mongodb";
import { getMongoConnection } from "../../config/db.js";
import { AdminError } from "../admin/admin.errors.js";

export const CATEGORY_CATALOG_ID = new ObjectId(
  "000000000000000000000001",
);

const CATEGORY_CATALOG_MARKER = "krishihaat-category-catalog";

export type CropCategoryEntry = {
  key: string;
  displayName: string;
  isActive: boolean;
};

type CategoryCatalogDocument = Document & {
  _id: ObjectId;
  marker: string;
  version: number;
  categories: CropCategoryEntry[];
};

const getCatalogCollection = (): Collection<CategoryCatalogDocument> =>
  getMongoConnection().db.collection<CategoryCatalogDocument>("crops");

const getCropCollection = (): Collection<Document> =>
  getMongoConnection().db.collection<Document>("crops");

const makeCategoryKey = (displayName: string): string => {
  const slug =
    displayName
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 100)
      .replace(/-+$/g, "") || "category";
  const digest = createHash("sha256")
    .update(displayName)
    .digest("hex")
    .slice(0, 10);

  return `${slug}-${digest}`;
};

const readCatalog = async (): Promise<CategoryCatalogDocument> => {
  const catalog = await getCatalogCollection().findOne({
    _id: CATEGORY_CATALOG_ID,
    marker: CATEGORY_CATALOG_MARKER,
  });

  if (!catalog) {
    throw new Error("Category catalog has not been initialized");
  }

  return catalog;
};

const LEGACY_CATEGORY_KEY_FILTER = { $in: [null, ""] };

const migrateCropCategoryKeys = async (
  categories: CropCategoryEntry[],
): Promise<void> => {
  const crops = getCropCollection();
  const categoriesByKey = new Map(
    categories.map((category) => [category.key, category]),
  );
  const legacyDisplayNames = [
    ...new Set(
      (await crops.distinct("category", {
        _id: { $ne: CATEGORY_CATALOG_ID },
        categoryKey: LEGACY_CATEGORY_KEY_FILTER,
      })).filter((value): value is string => typeof value === "string"),
    ),
  ];

  for (const displayName of legacyDisplayNames) {
    const category =
      categoriesByKey.get(makeCategoryKey(displayName)) ??
      categories.find((entry) => entry.displayName === displayName);

    if (!category) {
      continue;
    }

    await crops.updateMany(
      {
        _id: { $ne: CATEGORY_CATALOG_ID },
        category: displayName,
        categoryKey: LEGACY_CATEGORY_KEY_FILTER,
      },
      { $set: { categoryKey: category.key, category: category.displayName } },
    );
  }

  for (const category of categories) {
    await crops.updateMany(
      {
        _id: { $ne: CATEGORY_CATALOG_ID },
        categoryKey: category.key,
        category: { $ne: category.displayName },
      },
      { $set: { category: category.displayName } },
    );
  }
};

export const initializeCategoryCatalog = async (): Promise<void> => {
  const catalogCollection = getCatalogCollection();
  let catalog = await catalogCollection.findOne({ _id: CATEGORY_CATALOG_ID });

  if (!catalog) {
    const crops = getCropCollection();
    const batches = getMongoConnection().db.collection("batches");
    const existingValues = [
      ...(await crops.distinct("category", {
        _id: { $ne: CATEGORY_CATALOG_ID },
      })),
      ...(await batches.distinct("category")),
    ];
    const displayNames = [
      ...new Set(
        existingValues.filter(
          (value): value is string => typeof value === "string",
        ),
      ),
    ].sort((left, right) => left.localeCompare(right));
    const categories = displayNames.map((displayName) => ({
      key: makeCategoryKey(displayName),
      displayName,
      isActive: true,
    }));

    try {
      await catalogCollection.insertOne({
        _id: CATEGORY_CATALOG_ID,
        marker: CATEGORY_CATALOG_MARKER,
        version: 1,
        categories,
      });
      catalog = await catalogCollection.findOne({ _id: CATEGORY_CATALOG_ID });
    } catch (error) {
      if (
        typeof error !== "object" ||
        error === null ||
        !("code" in error) ||
        error.code !== 11000
      ) {
        throw error;
      }

      catalog = await catalogCollection.findOne({ _id: CATEGORY_CATALOG_ID });
    }

    if (!catalog || catalog.marker !== CATEGORY_CATALOG_MARKER) {
      throw new Error(
        "Reserved category catalog id is already used by a non-catalog crop",
      );
    }
  }

  if (catalog.marker !== CATEGORY_CATALOG_MARKER) {
    throw new Error(
      "Reserved category catalog id is already used by a non-catalog crop",
    );
  }

  const categories = catalog.categories ?? [];
  await migrateCropCategoryKeys(categories);

  if (catalog.version < 1) {
    await catalogCollection.updateOne(
      { _id: CATEGORY_CATALOG_ID, marker: CATEGORY_CATALOG_MARKER },
      { $set: { version: 1 } },
    );
  }
};

export const listCategoryEntries = async (): Promise<CropCategoryEntry[]> =>
  (await readCatalog()).categories;

export const findCategoryByKey = async (
  key: string,
): Promise<CropCategoryEntry | undefined> =>
  (await readCatalog()).categories.find((category) => category.key === key);

export const findCategoryByDisplayName = async (
  displayName: string,
): Promise<CropCategoryEntry | undefined> =>
  (await readCatalog()).categories.find(
    (category) => category.displayName === displayName,
  );

export const getCategoryForCrop = async (
  categoryKey: string | undefined,
  legacyDisplayName: string,
): Promise<CropCategoryEntry | undefined> => {
  const categories = await listCategoryEntries();
  return (
    categories.find((category) => category.key === categoryKey) ??
    categories.find((category) => category.displayName === legacyDisplayName)
  );
};

export const createCategoryEntry = async (
  displayName: string,
): Promise<CropCategoryEntry> => {
  const catalog = await readCatalog();
  const duplicate = catalog.categories.some(
    (category) =>
      category.displayName.toLocaleLowerCase() ===
      displayName.toLocaleLowerCase(),
  );

  if (duplicate) {
    throw new AdminError(
      409,
      "A category with this display name already exists",
      "CATEGORY_NAME_EXISTS",
    );
  }

  const entry: CropCategoryEntry = {
    key: makeCategoryKey(displayName),
    displayName,
    isActive: true,
  };
  const result = await getCatalogCollection().updateOne(
    { _id: CATEGORY_CATALOG_ID, "categories.key": { $ne: entry.key } },
    [
      {
        $set: {
          categories: { $concatArrays: ["$categories", [entry]] },
        },
      },
    ],
  );

  if (result.matchedCount === 0) {
    throw new AdminError(
      409,
      "Unable to create category key",
      "CATEGORY_KEY_EXISTS",
    );
  }

  return entry;
};

export const updateCategoryEntry = async (
  key: string,
  changes: { displayName?: string; isActive?: boolean },
): Promise<CropCategoryEntry | undefined> => {
  const catalog = await readCatalog();
  const existing = catalog.categories.find((category) => category.key === key);

  if (!existing) {
    return undefined;
  }

  if (
    changes.displayName !== undefined &&
    catalog.categories.some(
      (category) =>
        category.key !== key &&
        category.displayName.toLocaleLowerCase() ===
          changes.displayName?.toLocaleLowerCase(),
    )
  ) {
    throw new AdminError(
      409,
      "A category with this display name already exists",
      "CATEGORY_NAME_EXISTS",
    );
  }

  const setFields: Record<string, unknown> = {};
  if (changes.displayName !== undefined) {
    setFields["categories.$.displayName"] = changes.displayName;
  }
  if (changes.isActive !== undefined) {
    setFields["categories.$.isActive"] = changes.isActive;
  }

  await getCatalogCollection().updateOne(
    { _id: CATEGORY_CATALOG_ID, "categories.key": key },
    { $set: setFields },
  );

  return {
    ...existing,
    ...changes,
  };
};
