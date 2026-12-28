import { describe, expect, it } from "vitest";
import {
  selectIntendedCategories,
} from "./seed-crops.js";
import type { CropCategoryEntry } from "../modules/crops/category-catalog.service.js";

const intendedNames = [
  "Vegetables",
  "Fruits",
  "Rice & Cereals",
  "Pulses",
  "Spices",
  "Oilseeds",
  "Flowers",
  "Other Crops",
];

const makeCatalog = (): CropCategoryEntry[] =>
  intendedNames.map((displayName, index) => ({
    key: `category-${index}`,
    displayName,
    isActive: true,
  }));

describe("crop seed category selection", () => {
  it("selects only the intended active categories and ignores unrelated entries", () => {
    const catalog = [
      ...makeCatalog(),
      { key: "unrelated", displayName: "Unrelated Test Category", isActive: true },
    ];

    expect(selectIntendedCategories(catalog).map(({ displayName }) => displayName))
      .toEqual(intendedNames);
  });

  it("reports all intended categories that are missing or inactive", () => {
    const catalog = makeCatalog().filter(
      ({ displayName }) => displayName !== "Other Crops",
    );
    catalog.find(({ displayName }) => displayName === "Flowers")!.isActive = false;

    expect(() => selectIntendedCategories(catalog)).toThrow(
      'inactive "Flowers", missing "Other Crops"',
    );
  });
});
