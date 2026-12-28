import express from "express";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

const { capturedBody, stripeWebhook } = vi.hoisted(() => ({
  capturedBody: { value: null as unknown },
  stripeWebhook: vi.fn(),
}));

vi.mock("./payment.controller.js", () => ({
  initializePayment: vi.fn(),
  listAdminPayments: vi.fn(),
  listMyPayments: vi.fn(),
  stripeWebhook,
}));

import { stripeWebhookRouter } from "./payment.routes.js";

let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;

afterEach(async () => {
  if (server?.listening) {
    await new Promise<void>((resolve, reject) => {
      server?.close((error) => (error ? reject(error) : resolve()));
    });
  }
  server = undefined;
  vi.clearAllMocks();
});

describe("Stripe webhook route", () => {
  it("preserves the exact raw JSON body before the JSON parser", async () => {
    stripeWebhook.mockImplementation((req, res) => {
      capturedBody.value = req.body;
      res.sendStatus(200);
    });

    const app = express();
    app.use("/api/payments/webhook", stripeWebhookRouter);
    app.use(express.json());
    server = app.listen(0);
    await new Promise<void>((resolve) => server?.once("listening", resolve));

    const address = server.address() as AddressInfo;
    const rawBody = '{"id":"evt_test","type":"checkout.session.completed"}';
    const response = await fetch(`http://127.0.0.1:${address.port}/api/payments/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: rawBody,
    });

    expect(response.status).toBe(200);
    expect(Buffer.isBuffer(capturedBody.value)).toBe(true);
    expect((capturedBody.value as Buffer).toString("utf8")).toBe(rawBody);
  });
});
