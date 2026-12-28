import { afterEach, describe, expect, it, vi } from "vitest";

const { generateContentMock, GoogleGenAICtor } = vi.hoisted(() => {
  const generateContentMock = vi.fn();
  const GoogleGenAICtor = vi.fn(function GoogleGenAIMock() {
    return { models: { generateContent: generateContentMock } };
  });
  return { generateContentMock, GoogleGenAICtor };
});

vi.mock("@google/genai", () => ({
  GoogleGenAI: GoogleGenAICtor,
}));

import { generateChatReply, __chatTestables } from "./chat.service.js";

describe("chat service", () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_MODEL;

  afterEach(() => {
    vi.clearAllMocks();
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = originalModel;
  });

  it("uses configured model and returns reply", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.GEMINI_MODEL = "gemini-3.5-flash-lite";
    generateContentMock.mockResolvedValue({ text: "Hello" });

    const reply = await generateChatReply("Hi", []);

    expect(reply).toBe("Hello");
    expect(generateContentMock.mock.calls[0][0].model).toBe("gemini-3.5-flash-lite");
  });

  it("falls back when configured model is unavailable (404)", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.GEMINI_MODEL = "gemini-2.5-flash";
    generateContentMock
      .mockRejectedValueOnce(Object.assign(new Error("model no longer available"), { status: 404 }))
      .mockResolvedValueOnce({ text: "Fallback reply" });

    const reply = await generateChatReply("Hi", []);

    expect(reply).toBe("Fallback reply");
    expect(generateContentMock).toHaveBeenCalledTimes(2);
    expect(generateContentMock.mock.calls[0][0].model).toBe("gemini-2.5-flash");
    expect(generateContentMock.mock.calls[1][0].model).toBe(__chatTestables.FALLBACK_MODEL);
  });

  it("does not fallback on non-model errors", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.GEMINI_MODEL = "gemini-3.5-flash-lite";
    generateContentMock.mockRejectedValueOnce(Object.assign(new Error("permission denied"), { status: 403 }));

    await expect(generateChatReply("Hi", [])).rejects.toMatchObject({
      status: 502,
      code: "CHAT_PROVIDER_ERROR",
    });
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });
});
