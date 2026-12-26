import { describe, expect, it } from "vitest";
import {
  parseBatchStatus,
  parseCreateBatchInput,
  parseUpdateBatchInput,
} from "./batch.validation.js";

const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

const validBody = {
  cropId: "507f1f77bcf86cd799439011",
  title: "Fresh Mango Harvest",
  district: "Dhaka",
  harvestDate: futureDate,
  totalKg: 100,
  pricePerKg: 120,
  minOrderKg: 5,
  deliveryCharge: 40,
};

describe("batch validation", () => {
  it("requires a future harvest date and positive numbers", () => {
    expect(parseCreateBatchInput(validBody)).toMatchObject({
      cropId: validBody.cropId,
      title: "Fresh Mango Harvest",
      totalKg: 100,
    });

    expect(() =>
      parseCreateBatchInput({
        ...validBody,
        harvestDate: new Date(Date.now() - 86_400_000).toISOString(),
      }),
    ).toThrowError(/harvestDate must be in the future/);

    expect(() =>
      parseCreateBatchInput({ ...validBody, totalKg: 0 }),
    ).toThrowError(/totalKg must be a positive number/);

    expect(() =>
      parseCreateBatchInput({ ...validBody, deliveryCharge: -1 }),
    ).toThrowError(/deliveryCharge must be a positive number/);
  });

  it("rejects copied, derived, and operator identity fields", () => {
    expect(() =>
      parseCreateBatchInput({
        ...validBody,
        operatorEmail: "spoofed@example.com",
      }),
    ).toThrowError(/operatorEmail is server-managed/);

    expect(() =>
      parseCreateBatchInput({ ...validBody, status: "delivered" }),
    ).toThrowError(/status is server-managed/);

    expect(() =>
      parseUpdateBatchInput({ availableKg: 10 }),
    ).toThrowError(/availableKg is server-managed/);

    expect(() =>
      parseUpdateBatchInput({ cropId: validBody.cropId }),
    ).toThrowError(/cropId is server-managed/);
  });

  it("accepts only exact batch statuses", () => {
    expect(parseBatchStatus("dispatched")).toBe("dispatched");
    expect(parseBatchStatus("delivered")).toBe("delivered");
    expect(parseBatchStatus("cancelled")).toBe("cancelled");
    expect(() => parseBatchStatus("shipped")).toThrowError(
      /status must be one of/,
    );
  });
});
