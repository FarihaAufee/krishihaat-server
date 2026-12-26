import { describe, expect, it } from "vitest";
import {
  parseBatchId,
  parseCreateOrderInput,
  parseOrderId,
} from "./order.validation.js";

const validBody = {
  batchId: "507f1f77bcf86cd799439011",
  quantityKg: 10,
  buyerPhone: "01700000000",
  deliveryAddress: "12 Main Road",
  deliveryDistrict: "Dhaka",
};

describe("order validation", () => {
  it("accepts only whole positive quantities", () => {
    expect(parseCreateOrderInput(validBody)).toEqual(validBody);

    expect(() =>
      parseCreateOrderInput({ ...validBody, quantityKg: 2.5 }),
    ).toThrowError(/whole number/);

    expect(() =>
      parseCreateOrderInput({ ...validBody, quantityKg: 0 }),
    ).toThrowError(/whole number/);
  });

  it("rejects client-supplied trusted fields", () => {
    expect(() =>
      parseCreateOrderInput({ ...validBody, buyerEmail: "spoof@example.com" }),
    ).toThrowError(/buyerEmail is server-managed/);

    expect(() =>
      parseCreateOrderInput({ ...validBody, totalAmount: 1 }),
    ).toThrowError(/totalAmount is server-managed/);

    expect(() =>
      parseCreateOrderInput({ ...validBody, status: "confirmed" }),
    ).toThrowError(/status is server-managed/);

    expect(() =>
      parseCreateOrderInput({ ...validBody, tranId: "made-up" }),
    ).toThrowError(/tranId is server-managed/);
  });

  it("validates object ids", () => {
    expect(parseBatchId(validBody.batchId)).toBe(validBody.batchId);
    expect(parseOrderId("507f191e810c19729de860ea")).toBe(
      "507f191e810c19729de860ea",
    );
    expect(() => parseBatchId("bad")).toThrowError(/Invalid batch id/);
    expect(() => parseOrderId("bad")).toThrowError(/Invalid order id/);
  });
});
