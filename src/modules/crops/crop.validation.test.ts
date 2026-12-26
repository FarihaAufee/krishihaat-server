import { describe, expect, it } from "vitest";
import {
  parseCreateCropInput,
  parseCropId,
  parseUpdateCropInput,
} from "./crop.validation.js";

describe("crop validation", () => {
  it("accepts non-empty catalog keys or legacy display names", () => {
    expect(parseCreateCropInput({ name: " Mango ", category: "Fruit" })).toEqual({
      name: "Mango",
      category: "Fruit",
    });
    expect(
      parseCreateCropInput({ name: "Mango", category: "fruit-key" }).category,
    ).toBe("fruit-key");
    expect(() =>
      parseCreateCropInput({ name: "Mango", category: " " }),
    ).toThrowError(/category is required/);
  });

  it("requires a non-empty name", () => {
    expect(() => parseCreateCropInput({ name: "  ", category: "Fruit" })).toThrowError(
      /name cannot be empty/,
    );
  });

  it("requires at least one field when updating", () => {
    expect(() => parseUpdateCropInput({})).toThrowError(/At least one crop field/);
  });

  it("validates crop ids", () => {
    expect(parseCropId("507f1f77bcf86cd799439011")).toBe(
      "507f1f77bcf86cd799439011",
    );
    expect(() => parseCropId("admin")).toThrowError(/Invalid crop id/);
  });
});
