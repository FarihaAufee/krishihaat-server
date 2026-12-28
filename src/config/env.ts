import { isIP } from "node:net";
import { isValidStripeWebhookSecret } from "./stripe.js";

const DEFAULT_CLIENT_URL = "http://localhost:3000";
const MIN_AUTH_SECRET_LENGTH = 32;
const NON_PUBLIC_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".localdomain",
  ".internal",
  ".test",
  ".invalid",
  ".example",
  ".onion",
  ".home.arpa",
  ".lan",
  ".home",
  ".intranet",
  ".corp",
];
const NON_PUBLIC_IPV4_RANGES: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

export const getBetterAuthSecret = (): string => {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();

  if (!secret || secret.length < MIN_AUTH_SECRET_LENGTH) {
    throw new Error(
      "BETTER_AUTH_SECRET must be set to a secret of at least 32 characters",
    );
  }

  return secret;
};

const stripQuotes = (value: string): string => {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
};

const splitOrigins = (value?: string): string[] =>
  (value ?? "")
    .split(/[\s,]+/)
    .map(stripQuotes)
    .filter(Boolean);

const isInIpv4Range = (
  address: string,
  network: string,
  prefixLength: number,
): boolean => {
  const addressParts = address.split(".").map(Number);
  const networkParts = network.split(".").map(Number);

  return addressParts.every((part, index) => {
    const remainingBits = prefixLength - index * 8;
    if (remainingBits <= 0) return true;
    const mask = remainingBits >= 8 ? 0xff : (0xff << (8 - remainingBits)) & 0xff;
    return (part & mask) === (networkParts[index] & mask);
  });
};

const ipv6Words = (address: string): number[] | null => {
  if (address.includes(".")) return null;

  const sections = address.split("::");
  if (sections.length > 2) return null;

  const parseSection = (section: string): number[] =>
    section
      ? section.split(":").map((word) => Number.parseInt(word, 16))
      : [];
  const left = parseSection(sections[0]);
  const right = parseSection(sections[1] ?? "");
  const missingWords = 8 - left.length - right.length;

  if (
    (sections.length === 1 && missingWords !== 0) ||
    (sections.length === 2 && missingWords < 1)
  ) {
    return null;
  }

  return [...left, ...Array<number>(missingWords).fill(0), ...right];
};

const isPublicHostname = (hostname: string): boolean => {
  const normalized = hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
  const ipVersion = isIP(normalized);

  if (ipVersion === 4) {
    return !NON_PUBLIC_IPV4_RANGES.some(([network, prefixLength]) =>
      isInIpv4Range(normalized, network, prefixLength),
    );
  }

  if (ipVersion === 6) {
    const words = ipv6Words(normalized);
    if (!words) return false;

    const firstWord = words[0];
    const secondWord = words[1];
    const isGlobalUnicast = firstWord >= 0x2000 && firstWord <= 0x3fff;
    const isIetfSpecialPurpose = firstWord === 0x2001 && secondWord <= 0x01ff;
    const isDocumentationRange = firstWord === 0x2001 && secondWord === 0x0db8;

    return (
      isGlobalUnicast &&
      !isIetfSpecialPurpose &&
      !isDocumentationRange &&
      firstWord !== 0x2002
    );
  }

  if (!normalized.includes(".")) return false;

  return !NON_PUBLIC_HOST_SUFFIXES.some(
    (suffix) => normalized === suffix.slice(1) || normalized.endsWith(suffix),
  );
};

const getProductionHttpsUrlError = (
  value: string,
  requireOriginOnly: boolean,
): string => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "value is not a valid absolute URL; remove surrounding quotes and extra characters";
  }

  if (url.protocol !== "https:") {
    return "use https:// rather than http:// or another protocol";
  }
  if (url.username !== "" || url.password !== "") {
    return "remove embedded credentials from the URL";
  }
  if (!isPublicHostname(url.hostname)) {
    return "use a public hostname; localhost, private IPs, and local domains are rejected";
  }
  if (url.hash !== "") {
    return "remove the URL fragment";
  }
  if (requireOriginOnly && (url.pathname !== "/" || url.search !== "")) {
    return "use an origin only; remove any path such as /api or /api/auth and any query string";
  }

  return "";
};

const validateProductionHttpsUrl = (
  name: string,
  value: string,
  requireOriginOnly: boolean,
): void => {
  const reason = getProductionHttpsUrlError(value, requireOriginOnly);
  if (reason) {
    throw new Error(
      `${name} must be a public HTTPS ${requireOriginOnly ? "origin" : "URL"} in production (${reason})`,
    );
  }
};

const validateProductionOrigins = (): void => {
  const authUrl = stripQuotes(process.env.BETTER_AUTH_URL ?? "");
  if (!authUrl) {
    throw new Error("BETTER_AUTH_URL is required in production");
  }
  validateProductionHttpsUrl("BETTER_AUTH_URL", authUrl, true);

  const clientUrls = splitOrigins(process.env.CLIENT_URL);
  if (clientUrls.length === 0) {
    throw new Error("CLIENT_URL is required in production");
  }
  clientUrls.forEach((clientUrl, index) => {
    const reason = getProductionHttpsUrlError(clientUrl, true);
    if (reason) {
      throw new Error(
        `CLIENT_URL must be a public HTTPS origin in production (entry ${index + 1}: ${reason})`,
      );
    }
  });

  for (const trustedOrigin of splitOrigins(process.env.TRUSTED_ORIGINS)) {
    validateProductionHttpsUrl("TRUSTED_ORIGINS", trustedOrigin, true);
  }
};

const validateStripeConfig = (): void => {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();

  if (secretKey && !secretKey.startsWith("sk_test_")) {
    throw new Error("STRIPE_SECRET_KEY must be a Stripe test-mode secret key");
  }
  if (webhookSecret && !isValidStripeWebhookSecret(webhookSecret)) {
    throw new Error("STRIPE_WEBHOOK_SECRET must be a Stripe webhook signing secret");
  }

  if (process.env.NODE_ENV === "production" && !secretKey) {
    throw new Error("STRIPE_SECRET_KEY is required in production");
  }
};

export const validateStartupConfig = (): void => {
  getBetterAuthSecret();
  validateStripeConfig();
  if (process.env.NODE_ENV !== "production") return;

  validateProductionOrigins();
};

const normalizeOrigin = (origin: string): string | null => {
  try {
    return new URL(origin).origin;
  } catch {
    return null;
  }
};

const uniqueOrigins = (origins: string[]): string[] => {
  const normalized = origins
    .map(normalizeOrigin)
    .filter((origin): origin is string => origin !== null);

  return [...new Set(normalized)];
};

export const getServerUrl = (): string => {
  const configured = stripQuotes(process.env.BETTER_AUTH_URL ?? "");

  if (configured) {
    return normalizeOrigin(configured) ?? configured.replace(/\/$/, "");
  }

  return `http://localhost:${process.env.PORT?.trim() || "5000"}`;
};

export const getClientOrigins = (): string[] =>
  uniqueOrigins(splitOrigins(process.env.CLIENT_URL || DEFAULT_CLIENT_URL));

export const getTrustedOrigins = (): string[] =>
  uniqueOrigins([
    ...getClientOrigins(),
    ...splitOrigins(process.env.TRUSTED_ORIGINS),
    getServerUrl(),
  ]);
