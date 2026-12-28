import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { connectDB, startPendingOrderExpiry } = vi.hoisted(() => ({
  connectDB: vi.fn(),
  startPendingOrderExpiry: vi.fn(),
}));

vi.mock("./config/db.js", () => ({
  default: connectDB,
}));

vi.mock("./modules/orders/order-expiry.service.js", () => ({
  startPendingOrderExpiry,
}));

const originalEnv = process.env;
const productionEnv = (overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  ...originalEnv,
  NODE_ENV: "production",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "https://api.krishihaat.com",
  CLIENT_URL: "https://krishihaat.com",
  TRUSTED_ORIGINS: "",
  STRIPE_SECRET_KEY: "sk_test_example",
  ...overrides,
});

type ServerModule = typeof import("./server.js");
type VercelModule = typeof import("../api/index.js");

let httpServer: ReturnType<typeof createServer> | undefined;

const loadModules = async (): Promise<{
  server: ServerModule;
  vercel: VercelModule;
}> => {
  vi.resetModules();
  return {
    server: await import("./server.js"),
    vercel: await import("../api/index.js"),
  };
};

const startHttpServer = async (
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<number> => {
  httpServer = createServer(handler);
  await new Promise<void>((resolve) => httpServer?.listen(0, resolve));
  return (httpServer.address() as AddressInfo).port;
};

describe("Vercel production deployment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    if (httpServer?.listening) {
      await new Promise<void>((resolve, reject) => {
        httpServer?.close((error) => (error ? reject(error) : resolve()));
      });
    }
    httpServer = undefined;
    process.env = originalEnv;
  });

  it("serves non-webhook routes without STRIPE_WEBHOOK_SECRET and returns 503 from the webhook", async () => {
    process.env = productionEnv();
    delete process.env.STRIPE_WEBHOOK_SECRET;

    const { server, vercel } = await loadModules();
    expect(typeof vercel.default).toBe("function");
    expect(process.env.STRIPE_WEBHOOK_SECRET).toBeUndefined();
    await server.initializeServer();
    const port = await startHttpServer(vercel.default);

    const rootResponse = await fetch(`http://127.0.0.1:${port}/`);
    expect(rootResponse.status).toBe(200);
    expect(await rootResponse.json()).toEqual({
      success: true,
      message: "KrishiHaat API is running",
    });
    expect(connectDB).toHaveBeenCalledTimes(1);

    const webhookResponse = await fetch(
      `http://127.0.0.1:${port}/api/payments/webhook`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      },
    );
    expect(webhookResponse.status).toBe(503);
    expect(await webhookResponse.json()).toEqual({
      received: false,
      message: "Webhook is unavailable",
    });
  });

  it("keeps webhook signature verification mandatory once a valid secret is configured", async () => {
    process.env = productionEnv({ STRIPE_WEBHOOK_SECRET: "whsec_example" });

    const { server, vercel } = await loadModules();
    await server.initializeServer();
    const port = await startHttpServer(vercel.default);

    const webhookResponse = await fetch(
      `http://127.0.0.1:${port}/api/payments/webhook`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": "invalid_signature",
        },
        body: "{}",
      },
    );
    expect(webhookResponse.status).toBe(400);
    expect(await webhookResponse.json()).toEqual({
      received: false,
      message: "Invalid webhook signature",
    });
  });
});
