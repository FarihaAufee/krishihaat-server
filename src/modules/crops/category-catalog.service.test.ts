import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CATEGORY_CATALOG_ID,
  createCategoryEntry,
  findCategoryByKey,
  initializeCategoryCatalog,
  listCategoryEntries,
  updateCategoryEntry,
} from "./category-catalog.service.js";
import { parseCategoryKey } from "../admin/admin.validation.js";

const { state, cropsCollection, batchesCollection } = vi.hoisted(() => ({
  state: {
    catalog: null as Record<string, unknown> | null,
    cropCategories: ["Fruit", "Vegetable", "Fruit"],
    batchCategories: ["Fruit", "Historic Batch Category"],
    cropDocuments: [] as Array<Record<string, unknown>>,
  },
  cropsCollection: {
    findOne: vi.fn(),
    distinct: vi.fn(),
    insertOne: vi.fn(),
    updateMany: vi.fn(),
    updateOne: vi.fn(),
  },
  batchesCollection: {
    distinct: vi.fn(),
  },
}));

vi.mock("../../config/db.js", () => ({
  getMongoConnection: () => ({
    db: {
      collection: (name: string) =>
        name === "crops" ? cropsCollection : batchesCollection,
    },
    client: {},
  }),
}));

const catalogDoc = () =>
  state.catalog as {
    _id: unknown;
    marker: string;
    version: number;
    categories: Array<{ key: string; displayName: string; isActive: boolean }>;
  };

const matchesValue = (actual: unknown, expected: unknown): boolean => {
  if (expected && typeof expected === "object" && !Array.isArray(expected)) {
    const operator = expected as Record<string, unknown>;
    if ("$ne" in operator) {
      return actual !== operator.$ne;
    }
    if ("$in" in operator) {
      return (operator.$in as unknown[]).some((candidate) =>
        candidate === null
          ? actual === undefined || actual === null
          : actual === candidate,
      );
    }
  }
  return actual === expected;
};

const matchesFilter = (
  document: Record<string, unknown>,
  filter: Record<string, unknown>,
): boolean =>
  Object.entries(filter).every(([field, expected]) =>
    matchesValue(document[field], expected),
  );

const applyCropUpdates = async (
  filter: Record<string, unknown>,
  update: { $set: Record<string, unknown> },
): Promise<void> => {
  for (const document of state.cropDocuments) {
    if (matchesFilter(document, filter)) {
      Object.assign(document, update.$set);
    }
  }
};

const distinctFromCropDocuments = async (
  _field: string,
  filter: Record<string, unknown>,
): Promise<string[]> => [
  ...new Set(
    state.cropDocuments
      .filter((document) => matchesFilter(document, filter))
      .map((document) => document.category as string),
  ),
];

describe("category catalog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.catalog = null;
    state.cropDocuments = [];
    cropsCollection.findOne.mockImplementation(async () => state.catalog);
    cropsCollection.distinct.mockImplementation(async () => state.cropCategories);
    batchesCollection.distinct.mockImplementation(async () => state.batchCategories);
    cropsCollection.insertOne.mockImplementation(async (document) => {
      state.catalog = document as Record<string, unknown>;
      return { acknowledged: true };
    });
    cropsCollection.updateMany.mockResolvedValue({ matchedCount: 0 });
    cropsCollection.updateOne.mockImplementation(async (filter, update) => {
      const current = catalogDoc();
      if (Array.isArray(update)) {
        const append = (update[0] as {
          $set: { categories: { $concatArrays: [string, Array<unknown>] } };
        }).$set.categories.$concatArrays[1];
        current.categories.push(...append as typeof current.categories);
      } else if (filter["categories.key"]) {
        const updateSet = update.$set as Record<string, unknown>;
        const key = filter["categories.key"];
        const entry = current.categories.find((category) => category.key === key);
        if (entry) {
          for (const [field, value] of Object.entries(updateSet)) {
            const property = field.split(".").pop() as "displayName" | "isActive";
            entry[property] = value as never;
          }
        }
      }
      return { matchedCount: 1 };
    });
  });

  it("seeds once from distinct crop and batch values, then migrates crop keys", async () => {
    await initializeCategoryCatalog();

    expect(cropsCollection.distinct).toHaveBeenCalledWith("category", {
      _id: { $ne: CATEGORY_CATALOG_ID },
    });
    expect(batchesCollection.distinct).toHaveBeenCalledWith("category");
    expect(cropsCollection.insertOne).toHaveBeenCalledTimes(1);
    expect(catalogDoc().categories.map(({ displayName }) => displayName)).toEqual([
      "Fruit",
      "Historic Batch Category",
      "Vegetable",
    ]);
    expect(cropsCollection.updateMany).toHaveBeenCalledTimes(5);
    expect(cropsCollection.distinct).toHaveBeenCalledWith("category", {
      _id: { $ne: CATEGORY_CATALOG_ID },
      categoryKey: { $in: [null, ""] },
    });
    expect(cropsCollection.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: { $ne: CATEGORY_CATALOG_ID },
        category: "Fruit",
        categoryKey: { $in: [null, ""] },
      }),
      { $set: { categoryKey: expect.any(String), category: "Fruit" } },
    );

    await initializeCategoryCatalog();
    expect(cropsCollection.insertOne).toHaveBeenCalledTimes(1);
    expect(cropsCollection.distinct).toHaveBeenCalledTimes(3);
    expect(batchesCollection.distinct).toHaveBeenCalledTimes(1);
  });

  it("creates and edits by stable key without deactivating or removing snapshots", async () => {
    await initializeCategoryCatalog();
    const created = await createCategoryEntry("Root Vegetables");
    const updated = await updateCategoryEntry(created.key, {
      displayName: "Root Crops",
      isActive: false,
    });

    expect(updated).toEqual({
      key: created.key,
      displayName: "Root Crops",
      isActive: false,
    });
    await expect(findCategoryByKey(created.key)).resolves.toEqual(updated);
    await expect(listCategoryEntries()).resolves.toContainEqual(updated);
    expect(cropsCollection.updateMany).toHaveBeenCalledTimes(5);
  });

  it("generates admin-compatible keys for maximum-length display names", async () => {
    state.cropCategories = ["C".repeat(120), "Fruit"];
    state.batchCategories = [];

    await initializeCategoryCatalog();

    const entries = await listCategoryEntries();
    for (const entry of entries) {
      expect(parseCategoryKey(entry.key)).toBe(entry.key);
    }

    const longEntry = entries.find(
      (entry) => entry.displayName === "C".repeat(120),
    );
    expect(longEntry).toBeDefined();
    await expect(
      updateCategoryEntry(longEntry!.key, { isActive: false }),
    ).resolves.toMatchObject({ isActive: false });
  });

  it("backfills legacy crops with missing, null, or empty categoryKey", async () => {
    state.cropCategories = ["Fruit", "Vegetable"];
    state.batchCategories = [];
    await initializeCategoryCatalog();

    const entries = await listCategoryEntries();
    const fruitKey = entries.find(({ displayName }) => displayName === "Fruit")!.key;
    const vegetableKey = entries.find(
      ({ displayName }) => displayName === "Vegetable",
    )!.key;

    state.cropDocuments = [
      { _id: "missing", category: "Fruit" },
      { _id: "null", category: "Fruit", categoryKey: null },
      { _id: "empty", category: "Fruit", categoryKey: "" },
      { _id: "already", category: "Vegetable", categoryKey: vegetableKey },
    ];
    cropsCollection.distinct.mockImplementation(distinctFromCropDocuments);
    cropsCollection.updateMany.mockImplementation(applyCropUpdates);

    await initializeCategoryCatalog();

    expect(state.cropDocuments).toEqual([
      { _id: "missing", category: "Fruit", categoryKey: fruitKey },
      { _id: "null", category: "Fruit", categoryKey: fruitKey },
      { _id: "empty", category: "Fruit", categoryKey: fruitKey },
      { _id: "already", category: "Vegetable", categoryKey: vegetableKey },
    ]);
  });

  it("recovers an interrupted migration after a category rename", async () => {
    state.cropCategories = ["Fruit"];
    state.batchCategories = [];
    await initializeCategoryCatalog();

    const [fruit] = await listCategoryEntries();
    await updateCategoryEntry(fruit.key, { displayName: "Fresh Fruit" });

    state.cropDocuments = [
      { _id: "migrated", category: "Fruit", categoryKey: fruit.key },
      { _id: "missing", category: "Fruit" },
      { _id: "null", category: "Fruit", categoryKey: null },
      { _id: "empty", category: "Fruit", categoryKey: "" },
    ];
    cropsCollection.distinct.mockImplementation(distinctFromCropDocuments);
    cropsCollection.updateMany.mockImplementation(applyCropUpdates);

    await initializeCategoryCatalog();

    expect(state.cropDocuments).toEqual([
      { _id: "migrated", category: "Fresh Fruit", categoryKey: fruit.key },
      { _id: "missing", category: "Fresh Fruit", categoryKey: fruit.key },
      { _id: "null", category: "Fresh Fruit", categoryKey: fruit.key },
      { _id: "empty", category: "Fresh Fruit", categoryKey: fruit.key },
    ]);
    expect(cropsCollection.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "Fruit",
        categoryKey: { $in: [null, ""] },
      }),
      { $set: { categoryKey: fruit.key, category: "Fresh Fruit" } },
    );
  });
});
