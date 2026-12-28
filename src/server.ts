import cors from "cors";
import dotenv from "dotenv";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { toNodeHandler } from "better-auth/node";
import connectDB from "./config/db.js";
import { getAuth } from "./config/auth.js";
import { getTrustedOrigins, validateStartupConfig } from "./config/env.js";
import adminRouter from "./modules/admin/admin.routes.js";
import batchRouter from "./modules/batches/batch.routes.js";
import chatRouter from "./modules/chat/chat.routes.js";
import cropRouter from "./modules/crops/crop.routes.js";
import orderRouter from "./modules/orders/order.routes.js";
import { startPendingOrderExpiry } from "./modules/orders/order-expiry.service.js";
import {
  adminPaymentRouter,
  paymentRouter,
  stripeWebhookRouter,
} from "./modules/payments/payment.routes.js";

if (
  process.env.VERCEL !== "1" &&
  process.env.NODE_ENV !== "production" &&
  process.env.NODE_ENV !== "test"
) {
  dotenv.config();
}

export const app = express();
const PORT = process.env.PORT || 5000;
const allowedOrigins = new Set(getTrustedOrigins());
let serverInitialization: Promise<void> | undefined;

export const initializeServer = (): Promise<void> => {
  if (!serverInitialization) {
    serverInitialization = (async () => {
      validateStartupConfig();
      await connectDB();
    })().catch((error: unknown) => {
      serverInitialization = undefined;
      throw error;
    });
  }

  return serverInitialization;
};

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error("Origin not allowed by CORS"));
    },
    credentials: true,
  }),
);

app.use(async (_req, _res, next) => {
  try {
    await initializeServer();
    next();
  } catch (error) {
    next(error);
  }
});

app.all("/api/auth/*splat", async (req: Request, res: Response, next: NextFunction) => {
  try {
    await toNodeHandler(getAuth())(req, res);
  } catch (error) {
    next(error);
  }
});

app.use("/api/payments/webhook", stripeWebhookRouter);
app.use(express.json({ limit: "32kb" }));
app.use(express.urlencoded({ extended: true, limit: "32kb" }));

app.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "KrishiHaat API is running",
  });
});

app.use("/api/crops", cropRouter);
app.use("/api/batches", batchRouter);
app.use("/api/chat", chatRouter);
app.use("/api/orders", orderRouter);
app.use("/api/payments", paymentRouter);
app.use("/api/admin", adminPaymentRouter);
app.use("/api/admin", adminRouter);

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("Unhandled server error:", error);
  if (res.headersSent) {
    return;
  }
  res.status(500).json({
    success: false,
    message: "Internal server error",
  });
});

export const startServer = async (): Promise<void> => {
  await initializeServer();
  startPendingOrderExpiry();

  app.listen(PORT, () => {
    console.log(`KrishiHaat server running on port ${PORT}`);
  });
};

const entrypoint = process.argv[1];
if (
  process.env.VERCEL !== "1" &&
  entrypoint &&
  pathToFileURL(resolve(entrypoint)).href === import.meta.url
) {
  startServer().catch((error: unknown) => {
    console.error("Server startup failed:", error);
    process.exit(1);
  });
}
