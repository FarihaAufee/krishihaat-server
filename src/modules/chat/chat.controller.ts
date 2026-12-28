import type { Request, RequestHandler, Response } from "express";
import { ChatError } from "./chat.errors.js";
import { generateChatReply } from "./chat.service.js";
import { parseChatRequestInput } from "./chat.validation.js";

type RateLimitEntry = {
  count: number;
  resetAt: number;
};

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 12;
const rateLimitStore = new Map<string, RateLimitEntry>();

const getClientIp = (req: Request): string => {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded[0]) {
    return forwarded[0].split(",")[0].trim();
  }
  return req.ip || req.socket.remoteAddress || "unknown";
};

const pruneRateLimitStore = (now: number): void => {
  if (rateLimitStore.size < 500) return;
  for (const [key, entry] of rateLimitStore) {
    if (entry.resetAt <= now) rateLimitStore.delete(key);
  }
};

export const chatRateLimit: RequestHandler = (req, res, next) => {
  const now = Date.now();
  pruneRateLimitStore(now);
  const key = getClientIp(req);
  const existing = rateLimitStore.get(key);

  if (!existing || existing.resetAt <= now) {
    rateLimitStore.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    next();
    return;
  }

  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    res.setHeader("Retry-After", String(retryAfterSeconds));
    res.status(429).json({
      success: false,
      message: "Too many chat requests. Please wait a moment and try again.",
    });
    return;
  }

  existing.count += 1;
  next();
};

export const resetChatRateLimitForTests = (): void => {
  rateLimitStore.clear();
};

const handle = (
  action: (req: Request, res: Response) => Promise<void>,
): RequestHandler => {
  return async (req: Request, res: Response) => {
    try {
      await action(req, res);
    } catch (error) {
      if (error instanceof ChatError) {
        res.status(error.status).json({
          success: false,
          message: error.message,
        });
        return;
      }

      console.error("Chat request failed.");
      res.status(500).json({
        success: false,
        message: "Unable to process chat request",
      });
    }
  };
};

export const createChatReply = handle(async (req, res) => {
  const input = parseChatRequestInput(req.body);
  const reply = await generateChatReply(input.message, input.history);
  res.status(200).json({
    success: true,
    message: "Chat reply generated",
    data: { reply },
  });
});
