import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createCrop,
  deleteCrop,
  getCropById,
  listCrops,
} from "./crop.service.js";

const {
  cropModel,
  batchesCollection,
  categoryCatalogId,
  categoryService,
} = vi.hoisted(() => ({
  categoryCatalogId: "reserved-category-id",
  cropModel: {
    find: vi.fn(),
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    exists: vi.fn(),
    create: vi.fn(),
    deleteOne: vi.fn(),
  },
  categoryService: {
    CATEGORY_CATALOG_ID: "reserved-category-id",
    findCategoryByDisplayName: vi.fn(),
    findCategoryByKey: vi.fn(),
    getCategoryForCrop: vi.fn(),
    listCategoryEntries: vi.fn(),
  },
  batchesCollection: {
    findOne: vi.fn(),
  },
}));

vi.mock("./crop.model.js", () => ({
  Crop: cropModel,
}));

vi.mock("./category-catalog.service.js", () => categoryService);

vi.mock("../../config/db.js", () => ({
  getMongoConnection: () => ({
    db: {
      collection: () => batchesCollection,
    },
    client: {},
  }),
}));

const cropId = "507f1f77bcf86cd799439011";

const baseCrop = {
  _id: cropId,
  name: "Mango",
  category: "Fruit",
  image: "https://example.com/mango.jpg",
  season: "Summer",
  description: "Seasonal mango crop",
  isActive: true,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
};

describe("crop service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    categoryService.findCategoryByKey.mockResolvedValue(undefined);
    categoryService.findCategoryByDisplayName.mockResolvedValue({
      key: "fruit-key",
      displayName: "Fruit",
      isActive: true,
    });
    categoryService.getCategoryForCrop.mockResolvedValue({
      key: "fruit-key",
      displayName: "Fruit",
      isActive: true,
    });
    categoryService.listCategoryEntries.mockResolvedValue([
      { key: "fruit-key", displayName: "Fruit", isActive: true },
    ]);
  });

  it("returns only active crops by default", async () => {
    const lean = vi.fn().mockResolvedValue([baseCrop]);
    const sort = vi.fn(() => ({ lean }));
    cropModel.find.mockReturnValue({ sort });

    const result = await listCrops();

    expect(cropModel.find).toHaveBeenCalledWith({
      isActive: true,
      $and: [{ _id: { $ne: categoryCatalogId } }],
    });
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(result[0]).toMatchObject({
      id: cropId,
      name: "Mango",
      category: "Fruit",
      isActive: true,
    });
  });

  it("allows admins to list active and inactive crops", async () => {
    const lean = vi.fn().mockResolvedValue([baseCrop]);
    cropModel.find.mockReturnValue({
      sort: () => ({ lean }),
    });

    await listCrops({ includeInactive: true });

    expect(cropModel.find).toHaveBeenCalledWith({
      $and: [{ _id: { $ne: categoryCatalogId } }],
    });
  });

  it("hides inactive crops from public lookup", async () => {
    cropModel.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    });

    await expect(getCropById(cropId)).rejects.toMatchObject({
      status: 404,
      code: "CROP_NOT_FOUND",
    });

    expect(cropModel.findOne).toHaveBeenCalledWith({
      $and: [
        { _id: { $ne: categoryCatalogId } },
        { _id: cropId },
      ],
      isActive: true,
    });
  });

  it("allows admin lookups to retrieve active and inactive crops by id", async () => {
    const activeCrop = { ...baseCrop, isActive: true };
    const inactiveCrop = { ...baseCrop, isActive: false };
    const lean = vi.fn()
      .mockResolvedValueOnce(activeCrop)
      .mockResolvedValueOnce(inactiveCrop);
    cropModel.findOne.mockReturnValue({ lean });

    await expect(
      getCropById(cropId, { includeInactive: true }),
    ).resolves.toMatchObject({ id: cropId, isActive: true });
    await expect(
      getCropById(cropId, { includeInactive: true }),
    ).resolves.toMatchObject({ id: cropId, isActive: false });

    expect(cropModel.findOne).toHaveBeenNthCalledWith(
      1,
      { $and: [{ _id: { $ne: categoryCatalogId } }, { _id: cropId }] },
    );
    expect(cropModel.findOne).toHaveBeenNthCalledWith(
      2,
      { $and: [{ _id: { $ne: categoryCatalogId } }, { _id: cropId }] },
    );
  });

  it("returns not found for missing admin crop lookups", async () => {
    cropModel.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    });

    await expect(
      getCropById(cropId, { includeInactive: true }),
    ).rejects.toMatchObject({
      status: 404,
      code: "CROP_NOT_FOUND",
    });
  });

  it("rejects invalid admin crop ids before querying", async () => {
    await expect(
      getCropById("invalid", { includeInactive: true }),
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_CROP_INPUT",
    });
    expect(cropModel.findOne).not.toHaveBeenCalled();
  });

  it("rejects duplicate crop names", async () => {
    cropModel.exists.mockReturnValue({
      collation: vi.fn().mockResolvedValue({ _id: cropId }),
    });
    await expect(
      createCrop({ name: "Mango", category: "Fruit" }),
    ).rejects.toMatchObject({
      status: 409,
      code: "CROP_NAME_EXISTS",
    });
    expect(cropModel.create).not.toHaveBeenCalled();
  });

  it("rejects assignment to an inactive category", async () => {
    categoryService.findCategoryByDisplayName.mockResolvedValueOnce({
      key: "fruit-key",
      displayName: "Fruit",
      isActive: false,
    });

    await expect(
      createCrop({ name: "Mango", category: "Fruit" }),
    ).rejects.toMatchObject({
      status: 409,
      code: "CROP_CATEGORY_NOT_ACTIVE",
    });
    expect(cropModel.create).not.toHaveBeenCalled();
  });

  it("accepts a legacy display name and persists its stable key", async () => {
    cropModel.exists.mockReturnValue({
      collation: vi.fn().mockResolvedValue(null),
    });
    cropModel.create.mockResolvedValue({
      ...baseCrop,
      categoryKey: "fruit-key",
    });

    await expect(
      createCrop({ name: "New Mango", category: "Fruit" }),
    ).resolves.toMatchObject({ category: "Fruit" });
    expect(cropModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "New Mango",
        category: "Fruit",
        categoryKey: "fruit-key",
      }),
    );
  });

  it("keeps existing crops visible with the current display name after deactivation", async () => {
    categoryService.listCategoryEntries.mockResolvedValueOnce([
      { key: "fruit-key", displayName: "Orchard Fruit", isActive: false },
    ]);
    cropModel.find.mockReturnValue({
      sort: () => ({
        lean: vi.fn().mockResolvedValue([
          { ...baseCrop, categoryKey: "fruit-key" },
        ]),
      }),
    });

    const result = await listCrops({ includeInactive: true });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: cropId,
      category: "Orchard Fruit",
    });
  });

  it("blocks deletion when a batch references the crop", async () => {
    cropModel.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue(baseCrop),
    });
    batchesCollection.findOne.mockResolvedValue({ _id: "batch-1" });

    await expect(deleteCrop(cropId)).rejects.toMatchObject({
      status: 409,
      code: "CROP_REFERENCED_BY_BATCH",
    });

    expect(batchesCollection.findOne).toHaveBeenCalledTimes(1);
    expect(cropModel.deleteOne).not.toHaveBeenCalled();
  });

  it("deletes crops that are not referenced by batches", async () => {
    cropModel.findOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue(baseCrop),
    });
    batchesCollection.findOne.mockResolvedValue(null);
    cropModel.deleteOne.mockResolvedValue({ deletedCount: 1 });

    await expect(deleteCrop(cropId)).resolves.toEqual({
      id: cropId,
      deleted: true,
    });

    expect(cropModel.deleteOne).toHaveBeenCalledWith({
      $and: [
        { _id: { $ne: categoryCatalogId } },
        { _id: cropId },
      ],
    });
  });
});
