import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import {
  firstDocument,
  normalizeAmount,
  normalizeBatchStatus,
  normalizeCount,
  normalizeDate,
  normalizeDocuments,
  normalizeGatewayPaymentStatus,
  normalizeObjectId,
  normalizeOrderPaymentStatus,
  normalizeOrderStatus,
  normalizeResolutionOutcome,
  normalizeString,
  toUtcDayKey,
} from "./admin.overview.validation.js";

describe("admin overview aggregation validation", () => {
  it("normalizes counts and amounts safely", () => {
    expect(normalizeCount(12.9)).toBe(12);
    expect(normalizeCount("7")).toBe(7);
    expect(normalizeCount(-4)).toBe(0);
    expect(normalizeCount(Number.NaN)).toBe(0);
    expect(normalizeCount(undefined)).toBe(0);
    expect(normalizeAmount(10.126)).toBe(10.13);
    expect(normalizeAmount("100.5")).toBe(100.5);
    expect(normalizeAmount(-2)).toBe(0);
    expect(normalizeAmount(Infinity)).toBe(0);
  });

  it("only accepts record arrays for aggregation results", () => {
    expect(normalizeDocuments([{ count: 1 }, null, 5, ["bad"]])).toEqual([
      { count: 1 },
    ]);
    expect(normalizeDocuments(null)).toEqual([]);
    expect(normalizeDocuments({ count: 1 })).toEqual([]);
    expect(firstDocument([{ count: 2 }])).toEqual({ count: 2 });
    expect(firstDocument([])).toEqual({});
    expect(firstDocument(undefined)).toEqual({});
  });

  it("validates dates, ids, strings, and known status values", () => {
    const id = new ObjectId("507f1f77bcf86cd799439011");
    expect(normalizeDate(new Date("2026-06-01T12:00:00.000Z"))?.toISOString()).toBe(
      "2026-06-01T12:00:00.000Z",
    );
    expect(normalizeDate("2026-06-01T12:00:00.000Z")?.toISOString()).toBe(
      "2026-06-01T12:00:00.000Z",
    );
    expect(normalizeDate("not-a-date")).toBeNull();
    expect(normalizeDate(null)).toBeNull();
    expect(toUtcDayKey(new Date("2026-06-01T23:59:59.000Z"))).toBe("2026-06-01");

    expect(normalizeObjectId(id)).toBe(id.toHexString());
    expect(normalizeObjectId(id.toHexString().toUpperCase())).toBe(id.toHexString());
    expect(normalizeObjectId("invalid")).toBeNull();
    expect(normalizeString(undefined, "BDT")).toBe("BDT");

    expect(normalizeOrderStatus("confirmed")).toBe("confirmed");
    expect(normalizeOrderStatus("unknown")).toBeNull();
    expect(normalizeOrderPaymentStatus("paid")).toBe("paid");
    expect(normalizeOrderPaymentStatus("unknown")).toBeNull();
    expect(normalizeBatchStatus("open")).toBe("open");
    expect(normalizeBatchStatus("unknown")).toBeNull();
    expect(normalizeGatewayPaymentStatus("VALID")).toBe("VALID");
    expect(normalizeGatewayPaymentStatus("PENDING")).toBeNull();
    expect(normalizeResolutionOutcome("refund_pending")).toBe("refund_pending");
    expect(normalizeResolutionOutcome("other")).toBeUndefined();
  });
});
