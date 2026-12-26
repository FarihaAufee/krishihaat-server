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
import cropRouter from "./modules/crops/crop.routes.js";
import orderRouter from "./modules/orders/order.routes.js";
import { startPendingOrderExpiry } from "./modules/orders/order-expiry.service.js";
import {
  adminPaymentRouter,
  paymentRouter,
} from "./modules/payments/payment.routes.js";

dotenv.config();

export const app = express();
const PORT = process.env.PORT || 5000;
const allowedOrigins = new Set(getTrustedOrigins());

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

app.all("/api/auth/*splat", async (req: Request, res: Response, next: NextFunction) => {
  try {
    await toNodeHandler(getAuth())(req, res);
  } catch (error) {
    next(error);
  }
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "KrishiHaat API is running",
  });
});

app.use("/api/crops", cropRouter);
app.use("/api/batches", batchRouter);
app.use("/api/orders", orderRouter);
app.use("/api/payments", paymentRouter);
app.use("/api/admin", adminPaymentRouter);
app.use("/api/admin", adminRouter);

export const startServer = async (): Promise<void> => {
  validateStartupConfig();
  await connectDB();
  startPendingOrderExpiry();

  app.listen(PORT, () => {
    console.log(`KrishiHaat server running on port ${PORT}`);
  });
};

const entrypoint = process.argv[1];
if (entrypoint && pathToFileURL(resolve(entrypoint)).href === import.meta.url) {
  startServer().catch((error: unknown) => {
    console.error("Server startup failed:", error);
    process.exit(1);
  });
}
