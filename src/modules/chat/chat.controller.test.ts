import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const { generateContentMock, GoogleGenAICtor } = vi.hoisted(() => {
  const generateContentMock = vi.fn();
  const GoogleGenAICtor = vi.fn(function GoogleGenAIMock() {
    return {
      models: {
        generateContent: generateContentMock,
      },
    };
  });
  return { generateContentMock, GoogleGenAICtor };
});

vi.mock("@google/genai", () => ({
  GoogleGenAI: GoogleGenAICtor,
}));

import { chatRateLimit, createChatReply, resetChatRateLimitForTests } from "./chat.controller.js";

const createMockRes = () => {
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as unknown,
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as unknown as Response & {
    statusCode: number;
    body: any;
    headers: Record<string, string>;
  };
};

describe("chat controller", () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_MODEL;

  beforeEach(() => {
    vi.clearAllMocks();
    resetChatRateLimitForTests();
    process.env.GEMINI_API_KEY = "test-key";
    process.env.GEMINI_MODEL = "gemini-test-model";
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = originalModel;
  });

  it("returns a reply from Gemini", async () => {
    generateContentMock.mockResolvedValue({ text: "You can browse batches on the homepage." });

    const req = {
      body: { message: "How do I buy?", history: [] },
      headers: {},
      ip: "127.0.0.1",
      socket: { remoteAddress: "127.0.0.1" },
    } as unknown as Request;
    const res = createMockRes();
    const next = vi.fn();

    await createChatReply(req, res, next);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.reply).toContain("browse batches");
    expect(GoogleGenAICtor).toHaveBeenCalledWith({ apiKey: "test-key" });
    expect(generateContentMock).toHaveBeenCalledTimes(1);
    const call = generateContentMock.mock.calls[0][0];
    expect(call.model).toBe("gemini-test-model");
    expect(call.config.maxOutputTokens).toBe(500);
  });

  it("returns 503 when Gemini is not configured", async () => {
    delete process.env.GEMINI_API_KEY;

    const req = {
      body: { message: "Hi" },
      headers: {},
      ip: "127.0.0.1",
      socket: { remoteAddress: "127.0.0.1" },
    } as unknown as Request;
    const res = createMockRes();

    await createChatReply(req, res, vi.fn());

    expect(res.statusCode).toBe(503);
    expect(res.body.success).toBe(false);
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it("rate limits excessive requests per IP", () => {
    const req = {
      headers: {},
      ip: "203.0.113.10",
      socket: { remoteAddress: "203.0.113.10" },
    } as unknown as Request;
    const next = vi.fn();

    for (let i = 0; i < 12; i += 1) {
      const res = createMockRes();
      chatRateLimit(req, res, next);
      expect(res.statusCode).toBe(200);
    }

    const limitedRes = createMockRes();
    chatRateLimit(req, limitedRes, next);
    expect(limitedRes.statusCode).toBe(429);
    expect(limitedRes.body.success).toBe(false);
    expect(next).toHaveBeenCalledTimes(12);
  });
});
