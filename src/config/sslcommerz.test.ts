import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getSslCommerzConfig,
  querySslTransactionByTranId,
  validateSslPayment,
} from "./sslcommerz.js";

describe("sslcommerz config", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: "test",
      SSLCOMMERZ_STORE_ID: "test_store",
      SSLCOMMERZ_STORE_PASSWORD: "test_password",
      SSLCOMMERZ_SUCCESS_URL: "http://localhost:5000/api/payments/callbacks/success",
      SSLCOMMERZ_FAIL_URL: "http://localhost:5000/api/payments/callbacks/fail",
      SSLCOMMERZ_CANCEL_URL: "http://localhost:5000/api/payments/callbacks/cancel",
    };
    delete process.env.SSLCOMMERZ_API_URL;
    delete process.env.SSLCOMMERZ_VALIDATION_URL;
    delete process.env.SSLCOMMERZ_QUERY_URL;
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it("uses sandbox endpoints by default outside production", () => {
    const config = getSslCommerzConfig();

    expect(config.sessionUrl).toBe(
      "https://sandbox.sslcommerz.com/gwprocess/v4/api.php",
    );
    expect(config.validationUrl).toBe(
      "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php",
    );
    expect(config.queryUrl).toBe(
      "https://sandbox.sslcommerz.com/validator/api/merchantTransIDvalidationAPI.php",
    );
  });

  it("requires explicit non-sandbox HTTPS gateway URLs in production", () => {
    process.env.NODE_ENV = "production";

    expect(() => getSslCommerzConfig()).toThrow(
      "SSLCOMMERZ_API_URL is required in production",
    );

    process.env.SSLCOMMERZ_API_URL =
      "https://securepay.sslcommerz.com/gwprocess/v4/api.php";
    process.env.SSLCOMMERZ_VALIDATION_URL =
      "https://securepay.sslcommerz.com/validator/api/validationserverAPI.php";
    process.env.SSLCOMMERZ_QUERY_URL =
      "https://securepay.sslcommerz.com/validator/api/merchantTransIDvalidationAPI.php";
    expect(getSslCommerzConfig().sessionUrl).toBe(
      "https://securepay.sslcommerz.com/gwprocess/v4/api.php",
    );

    process.env.SSLCOMMERZ_API_URL =
      "https://sandbox.sslcommerz.com/gwprocess/v4/api.php";
    expect(() => getSslCommerzConfig()).toThrow(
      "SSLCOMMERZ_API_URL must be an HTTPS production session URL",
    );
  });

  it("fails closed when validation response omits val_id and parses risk_level with timeout signal", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "VALID",
          tran_id: "KH-1",
          amount: "1030.00",
          currency: "BDT",
          risk_level: "1",
        }),
        { status: 200 },
      ),
    );

    const result = await validateSslPayment("CALLER-VAL-ID");

    expect(result).toEqual({
      status: "VALID",
      valId: "",
      tranId: "KH-1",
      amount: 1030,
      currency: "BDT",
      riskLevel: "1",
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("parses merchant transaction query responses safely with timeout signal", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          APIConnect: "DONE",
          element: [
            {
              status: "valid",
              val_id: "VAL-1",
              tran_id: "KH-1",
              amount: "1030.00",
              currency_type: "bdt",
              card_type: "BKASH",
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const result = await querySslTransactionByTranId("KH-1");

    expect(result).toEqual({
      connected: true,
      transactions: [
        {
          status: "VALID",
          valId: "VAL-1",
          tranId: "KH-1",
          amount: 1030,
          currency: "BDT",
          cardType: "BKASH",
        },
      ],
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("returns connected=false when APIConnect is not DONE", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ APIConnect: "FAILED" }), { status: 200 }),
    );

    const result = await querySslTransactionByTranId("KH-1");

    expect(result).toEqual({ connected: false, transactions: [] });
  });
});
