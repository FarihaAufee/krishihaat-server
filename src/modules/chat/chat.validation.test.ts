import { describe, expect, it } from "vitest";
import { parseChatRequestInput } from "./chat.validation.js";

describe("parseChatRequestInput", () => {
  it("accepts a message with bounded history", () => {
    const result = parseChatRequestInput({
      message: "How do I place an order?",
      history: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello! How can I help?" },
      ],
    });

    expect(result.message).toBe("How do I place an order?");
    expect(result.history).toHaveLength(2);
  });

  it("rejects empty messages", () => {
    expect(() => parseChatRequestInput({ message: "   " })).toThrow(
      "message cannot be empty",
    );
  });

  it("rejects oversized messages", () => {
    expect(() =>
      parseChatRequestInput({ message: "a".repeat(1201) }),
    ).toThrow("message cannot exceed 1200 characters");
  });

  it("rejects oversized history", () => {
    const history = Array.from({ length: 13 }, () => ({
      role: "user" as const,
      content: "hi",
    }));
    expect(() => parseChatRequestInput({ message: "ok", history })).toThrow(
      "history cannot contain more than 12 messages",
    );
  });

  it("rejects invalid history roles and extra fields", () => {
    expect(() =>
      parseChatRequestInput({
        message: "ok",
        history: [{ role: "system", content: "x" }],
      }),
    ).toThrow("history role must be either 'user' or 'assistant'");

    expect(() =>
      parseChatRequestInput({ message: "ok", secret: "x" }),
    ).toThrow("secret is not supported");
  });
});
