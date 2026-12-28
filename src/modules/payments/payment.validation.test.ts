import { describe, expect, it } from "vitest";
import { parseInitializePaymentInput } from "./payment.validation.js";

const orderId = "507f1f77bcf86cd799439011";

describe("payment validation", () => {
  it("accepts only an order id and rejects client-controlled payment values", () => {
    expect(parseInitializePaymentInput({ orderId })).toEqual({ orderId });

    for (const field of [
      "amount",
      "totalAmount",
      "currency",
      "tranId",
      "status",
      "buyerEmail",
      "operatorEmail",
      "cropName",
      "batchId",
    ]) {
      expect(() =>
        parseInitializePaymentInput({ orderId, [field]: "client value" }),
      ).toThrowError(`${field} is server-managed`);
    }

    expect(() => parseInitializePaymentInput({ orderId: "bad" })).toThrowError(
      /Invalid orderId/,
    );
  });
});
