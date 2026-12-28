import { ChatError } from "./chat.errors.js";

export type ChatRole = "user" | "assistant";

export type ChatMessageInput = {
  role: ChatRole;
  content: string;
};

export type ChatRequestInput = {
  message: string;
  history: ChatMessageInput[];
};

const MAX_MESSAGE_LENGTH = 1200;
const MAX_HISTORY_MESSAGES = 12;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function fail(message: string): never {
  throw new ChatError(400, message, "INVALID_CHAT_INPUT");
}

const readMessageContent = (value: unknown, field: string): string => {
  if (typeof value !== "string") {
    fail(`${field} must be a string`);
  }

  const text = value.trim();
  if (!text) {
    fail(`${field} cannot be empty`);
  }
  if (text.length > MAX_MESSAGE_LENGTH) {
    fail(`${field} cannot exceed ${MAX_MESSAGE_LENGTH} characters`);
  }

  return text;
};

const readRole = (value: unknown): ChatRole => {
  if (value !== "user" && value !== "assistant") {
    fail("history role must be either 'user' or 'assistant'");
  }
  return value;
};

export const parseChatRequestInput = (body: unknown): ChatRequestInput => {
  if (!isRecord(body)) {
    fail("Request body must be an object");
  }

  for (const key of Object.keys(body)) {
    if (key !== "message" && key !== "history") {
      fail(`${key} is not supported`);
    }
  }

  const message = readMessageContent(body.message, "message");

  let history: ChatMessageInput[] = [];
  if (body.history !== undefined) {
    if (!Array.isArray(body.history)) {
      fail("history must be an array");
    }
    if (body.history.length > MAX_HISTORY_MESSAGES) {
      fail(`history cannot contain more than ${MAX_HISTORY_MESSAGES} messages`);
    }

    history = body.history.map((item, index) => {
      if (!isRecord(item)) {
        fail(`history[${index}] must be an object`);
      }
      for (const key of Object.keys(item)) {
        if (key !== "role" && key !== "content") {
          fail(`history[${index}].${key} is not supported`);
        }
      }
      return {
        role: readRole(item.role),
        content: readMessageContent(item.content, `history[${index}].content`),
      };
    });
  }

  return { message, history };
};
