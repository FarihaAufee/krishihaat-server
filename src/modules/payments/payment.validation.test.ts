import { describe, expect, it } from "vitest";
import {
  parseFailureCallback,
  parseInitializePaymentInput,
  parseIpnCallback,
  parseSuccessCallback,
} from "./payment.validation.js";

const orderId = "507f1f77bcf86cd799439011";

describe("payment validation", () => {
  it("rejects client-supplied payment amounts and trusted fields", () => {
    expect(parseInitializePaymentInput({ orderId })).toEqual({ orderId });

    expect(() =>
      parseInitializePaymentInput({ orderId, amount: 1 }),
    ).toThrowError(/amount is server-managed/);

    expect(() =>
      parseInitializePaymentInput({ orderId, tranId: "fake" }),
    ).toThrowError(/tranId is server-managed/);

    expect(() => parseInitializePaymentInput({ orderId: "bad" })).toThrowError(
      /Invalid orderId/,
    );
  });

  it("validates callback payloads", () => {
    expect(
      parseSuccessCallback({
        val_id: "VAL123",
        tran_id: "KH-TEST",
        card_type: "Visa",
      }),
    ).toEqual({
      valId: "VAL123",
      tranId: "KH-TEST",
      cardType: "Visa",
    });

    expect(() =>
      parseSuccessCallback({ tran_id: "KH-TEST" }),
    ).toThrowError(/val_id is required/);

    expect(parseFailureCallback({ tran_id: "KH-TEST" })).toEqual({
      tranId: "KH-TEST",
    });

    expect(() => parseFailureCallback({})).toThrowError(/tran_id is required/);
  });

  it("validates IPN callback payloads", () => {
    expect(
      parseIpnCallback({
        tran_id: "KH-TEST",
        val_id: "VAL123",
        status: "valid",
        card_type: "Visa",
      }),
    ).toEqual({
      tranId: "KH-TEST",
      valId: "VAL123",
      status: "VALID",
      cardType: "Visa",
    });

    expect(parseIpnCallback({ tran_id: "KH-TEST" })).toEqual({
      tranId: "KH-TEST",
    });

    expect(() => parseIpnCallback({})).toThrowError(/tran_id is required/);
  });
});
