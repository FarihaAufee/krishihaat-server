import { describe, expect, it } from "vitest";
import {
  assertConnectedSeedDatabase,
  CROP_IMAGE_SEEDS,
  makeMissingImageFilter,
  validateCropImageSeeds,
  validateImageSeedTarget,
} from "./seed-crop-images.js";

describe("development crop image seed", () => {
  it("defines 16 unique crops with direct HTTPS Wikimedia image URLs", () => {
    expect(CROP_IMAGE_SEEDS).toHaveLength(16);
    expect(new Set(CROP_IMAGE_SEEDS.map(({ name }) => name)).size).toBe(16);
    expect(CROP_IMAGE_SEEDS.map(({ name }) => name)).toEqual([
      "Tomato",
      "Eggplant",
      "Mango",
      "Guava",
      "Aman Rice",
      "Maize",
      "Lentil",
      "Mung Bean",
      "Turmeric",
      "Chili Pepper",
      "Mustard",
      "Sesame",
      "Marigold",
      "Rose",
      "Jute",
      "Sugarcane",
    ]);
    expect(() => validateCropImageSeeds(CROP_IMAGE_SEEDS)).not.toThrow();
  });

  it("rejects duplicate targets and non-HTTPS or non-Wikimedia URLs", () => {
    expect(() =>
      validateCropImageSeeds([
        CROP_IMAGE_SEEDS[0],
        { ...CROP_IMAGE_SEEDS[0], image: "http://thumb.wikimedia.org/crop.jpg" },
      ]),
    ).toThrow('Duplicate crop image target "Tomato".');

    expect(() =>
      validateCropImageSeeds([
        { ...CROP_IMAGE_SEEDS[0], image: "http://thumb.wikimedia.org/crop.jpg" },
      ]),
    ).toThrow('Unsafe image URL for "Tomato".');

    expect(() =>
      validateCropImageSeeds([
        { ...CROP_IMAGE_SEEDS[0], image: "https://example.com/crop.jpg" },
      ]),
    ).toThrow('Unsafe image URL for "Tomato".');
  });

  it("limits each update to one crop with a missing image field", () => {
    expect(makeMissingImageFilter(CROP_IMAGE_SEEDS[0])).toEqual({
      name: "Tomato",
      category: "Vegetables",
      image: { $exists: false },
    });
  });

  it("allows only non-production URIs targeting the development database", () => {
    const uri =
      "mongodb://user:password@localhost:27017/krishihaat_auth_test?authSource=admin";

    expect(validateImageSeedTarget("development", uri)).toBe(uri);
    expect(() => validateImageSeedTarget("Production", uri)).toThrow(
      "disabled in production",
    );
    expect(() =>
      validateImageSeedTarget(
        "development",
        "mongodb://localhost:27017/krishihaat",
      ),
    ).toThrow("must target exactly krishihaat_auth_test");
    expect(() => validateImageSeedTarget("development", undefined)).toThrow(
      "MONGODB_URI is required",
    );
  });

  it("refuses a connection to any other database", () => {
    expect(() => assertConnectedSeedDatabase("krishihaat_auth_test")).not.toThrow();
    expect(() => assertConnectedSeedDatabase("krishihaat")).toThrow(
      "Connected database must be exactly krishihaat_auth_test",
    );
  });
});
