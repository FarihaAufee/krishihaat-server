import { GoogleGenAI } from "@google/genai";
import { ChatError } from "./chat.errors.js";
import type { ChatMessageInput } from "./chat.validation.js";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const FALLBACK_MODEL = "gemini-3.5-flash-lite";
const MAX_OUTPUT_TOKENS = 500;
const REQUEST_TIMEOUT_MS = 15000;

const SYSTEM_INSTRUCTION = [
  "You are KrishiHaat Assistant, a helpful marketplace guide for KrishiHaat.",
  "KrishiHaat is a farm-to-home marketplace where buyers can browse crops and harvest batches, place orders, and track order/payment status in their account.",
  "Operators/farmers can manage their own batches in the operator portal after verification.",
  "Help users with:",
  "- how to use KrishiHaat (browsing crops/batches, ordering, payment flow, order status, operator portal basics)",
  "- general agriculture questions (crop care, seasonality, storage, safe handling, basic farming guidance)",
  "Rules:",
  "- Answer in the same language as the user when clear (Bangla or English). If mixed, prefer the user's language.",
  "- Be practical, concise, and friendly.",
  "- Do not claim access to private user accounts, orders, payments, addresses, phone numbers, or any database records.",
  "- Never ask for passwords, OTPs, payment card numbers, or secrets.",
  "- If a question needs account-specific data, explain how the user can check it in the KrishiHaat app (e.g. Orders page) or contact support.",
  "- If a question is unrelated to KrishiHaat or agriculture, politely steer back to those topics.",
].join("\n");

const getGeminiConfig = (): { apiKey: string; model: string } => {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ChatError(503, "Chat service is not configured.", "CHAT_NOT_CONFIGURED");
  }

  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  return { apiKey, model };
};

const getModelCandidates = (configuredModel: string): string[] => {
  const candidates = [configuredModel];
  if (configuredModel !== FALLBACK_MODEL) {
    candidates.push(FALLBACK_MODEL);
  }
  return candidates;
};

const getErrorStatus = (error: unknown): number | null => {
  if (typeof error !== "object" || error === null) return null;
  const record = error as Record<string, unknown>;
  if (typeof record.status === "number") return record.status;
  if (typeof record.code === "number") return record.code;
  return null;
};

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === "string") return message;
  }
  return "";
};

const isModelUnavailableError = (error: unknown): boolean => {
  const status = getErrorStatus(error);
  const message = getErrorMessage(error).toLowerCase();
  return (
    status === 404 &&
    (message.includes("model") ||
      message.includes("no longer available") ||
      message.includes("not found"))
  );
};

const logProviderError = (error: unknown, model: string): void => {
  const status = getErrorStatus(error);
  const name = error instanceof Error ? error.name : "Error";
  console.error(`Chat provider error (model=${model}, status=${status ?? "unknown"}, name=${name})`);
};

const toGeminiContents = (history: ChatMessageInput[], message: string) => [
  ...history.map((item) => ({
    role: item.role === "assistant" ? "model" : "user",
    parts: [{ text: item.content }],
  })),
  { role: "user" as const, parts: [{ text: message }] },
];

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new ChatError(504, "The assistant took too long to respond. Please try again.", "CHAT_TIMEOUT"));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

export const generateChatReply = async (
  message: string,
  history: ChatMessageInput[],
): Promise<string> => {
  const { apiKey, model } = getGeminiConfig();
  const ai = new GoogleGenAI({ apiKey });
  const models = getModelCandidates(model);

  let lastError: unknown;

  for (let index = 0; index < models.length; index += 1) {
    const candidate = models[index];
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: candidate,
          contents: toGeminiContents(history, message),
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            temperature: 0.4,
          },
        }),
        REQUEST_TIMEOUT_MS,
      );

      const text = response.text?.trim();
      if (!text) {
        throw new ChatError(502, "The assistant returned an empty response. Please try again.", "CHAT_EMPTY_RESPONSE");
      }

      return text;
    } catch (error) {
      if (error instanceof ChatError) {
        throw error;
      }

      lastError = error;
      const hasFallback = index < models.length - 1;
      if (hasFallback && isModelUnavailableError(error)) {
        logProviderError(error, candidate);
        continue;
      }

      logProviderError(error, candidate);
      throw new ChatError(502, "Unable to get a response from the assistant right now.", "CHAT_PROVIDER_ERROR");
    }
  }

  logProviderError(lastError, model);
  throw new ChatError(502, "Unable to get a response from the assistant right now.", "CHAT_PROVIDER_ERROR");
};

export const __chatTestables = {
  DEFAULT_MODEL,
  FALLBACK_MODEL,
  MAX_OUTPUT_TOKENS,
  REQUEST_TIMEOUT_MS,
  SYSTEM_INSTRUCTION,
  getGeminiConfig,
  getModelCandidates,
  isModelUnavailableError,
  toGeminiContents,
};
