import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelCallback,
  failCallback,
  ipnCallback,
  successCallback,
} from "./payment.controller.js";

const { paymentService } = vi.hoisted(() => ({
  paymentService: {
    initializePayment: vi.fn(),
    listMyPayments: vi.fn(),
    listAdminPayments: vi.fn(),
    handleSuccessCallback: vi.fn(),
    handleFailCallback: vi.fn(),
    handleCancelCallback: vi.fn(),
    handleIpnCallback: vi.fn(),
  },
}));

vi.mock("./payment.service.js", () => paymentService);

vi.mock("../../config/env.js", () => ({
  getClientOrigins: () => ["http://localhost:3000"],
}));

const createMockRes = () => {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
    redirect: vi.fn(),
  };
  res.status.mockReturnValue(res);
  return res as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
    redirect: ReturnType<typeof vi.fn>;
  };
};

describe("payment controller", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("redirects validated success callbacks with 303 to frontend success page", async () => {
    paymentService.handleSuccessCallback.mockResolvedValue({
      payment: null,
      outcome: "confirmed",
      orderId: "order-1",
      tranId: "KH-1",
      duplicate: false,
      verified: true,
      valid: true,
      stockDeducted: true,
    });
    const res = createMockRes();

    await successCallback(
      { body: { tran_id: "KH-1", val_id: "VAL-1" } } as Request,
      res,
      vi.fn(),
    );

    expect(res.redirect).toHaveBeenCalledWith(
      303,
      "http://localhost:3000/payment/success?status=confirmed&orderId=order-1&tranId=KH-1",
    );
  });

  it("never redirects unverified success callbacks to the success page", async () => {
    paymentService.handleSuccessCallback.mockResolvedValue({
      payment: null,
      outcome: "unverified",
      orderId: "order-1",
      tranId: "KH-1",
      duplicate: false,
      verified: false,
    });
    const res = createMockRes();

    await successCallback(
      { body: { tran_id: "KH-1", val_id: "BAD" } } as Request,
      res,
      vi.fn(),
    );

    expect(res.redirect).toHaveBeenCalledWith(
      303,
      "http://localhost:3000/payment/fail?status=unverified&orderId=order-1&tranId=KH-1",
    );
  });

  it("redirects spoofed fail callback to success when payment is authoritatively VALID", async () => {
    paymentService.handleFailCallback.mockResolvedValue({
      payment: null,
      outcome: "confirmed",
      orderId: "order-1",
      tranId: "KH-1",
      duplicate: false,
      verified: true,
      valid: true,
      stockDeducted: true,
    });
    const res = createMockRes();

    await failCallback({ body: { tran_id: "KH-1" } } as Request, res, vi.fn());

    expect(res.redirect).toHaveBeenCalledWith(
      303,
      "http://localhost:3000/payment/success?status=confirmed&orderId=order-1&tranId=KH-1",
    );
  });

  it("redirects verified cancel callbacks to cancel page", async () => {
    paymentService.handleCancelCallback.mockResolvedValue({
      payment: null,
      outcome: "cancelled",
      orderId: "order-1",
      tranId: "KH-1",
      duplicate: false,
      verified: true,
      valid: false,
    });
    const res = createMockRes();

    await cancelCallback({ body: { tran_id: "KH-1" } } as Request, res, vi.fn());

    expect(res.redirect).toHaveBeenCalledWith(
      303,
      "http://localhost:3000/payment/cancel?status=cancelled&orderId=order-1&tranId=KH-1",
    );
  });

  it("returns JSON for IPN callbacks", async () => {
    const payload = {
      payment: null,
      outcome: "confirmed",
      orderId: "order-1",
      tranId: "KH-1",
      duplicate: false,
      verified: true,
      valid: true,
      stockDeducted: true,
    };
    paymentService.handleIpnCallback.mockResolvedValue(payload);
    const res = createMockRes();

    await ipnCallback(
      { body: { tran_id: "KH-1", val_id: "VAL-1", status: "VALID" } } as Request,
      res,
      vi.fn(),
    );

    expect(res.redirect).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: "IPN callback processed",
      data: payload,
    });
  });
});
