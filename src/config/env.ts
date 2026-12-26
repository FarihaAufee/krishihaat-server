import { isIP } from "node:net";

const DEFAULT_CLIENT_URL = "http://localhost:3000";
const MIN_AUTH_SECRET_LENGTH = 32;
const APPROVED_SSL_COMMERZ_PRODUCTION_HOSTS = new Set([
  "securepay.sslcommerz.com",
]);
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

export const validateProductionGatewayUrls = (): void => {
  if (process.env.NODE_ENV !== "production") {
    return;
  }

  const endpoints = [
    ["SSLCOMMERZ_API_URL", "session"],
    ["SSLCOMMERZ_VALIDATION_URL", "validation"],
    ["SSLCOMMERZ_QUERY_URL", "query"],
  ] as const;

  for (const [name, label] of endpoints) {
    const value = process.env[name]?.trim();

    if (!value) {
      throw new Error(`${name} is required in production`);
    }

    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error(`${name} must be an HTTPS production ${label} URL`);
    }

    if (
      url.protocol !== "https:" ||
      !APPROVED_SSL_COMMERZ_PRODUCTION_HOSTS.has(url.hostname) ||
      url.username !== "" ||
      url.password !== "" ||
      url.port !== ""
    ) {
      throw new Error(`${name} must be an HTTPS production ${label} URL`);
    }
  }
};

const splitOrigins = (value?: string): string[] =>
  (value ?? "")
    .split(",")
    .map((origin) => origin.trim())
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

const validateProductionHttpsUrl = (
  name: string,
  value: string,
  requireOriginOnly: boolean,
): void => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(
      `${name} must be a public HTTPS ${requireOriginOnly ? "origin" : "URL"} in production`,
    );
  }

  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    !isPublicHostname(url.hostname) ||
    url.hash !== "" ||
    (requireOriginOnly && (url.pathname !== "/" || url.search !== ""))
  ) {
    throw new Error(
      `${name} must be a public HTTPS ${requireOriginOnly ? "origin" : "URL"} in production`,
    );
  }
};

const validateProductionOrigins = (): void => {
  const authUrl = process.env.BETTER_AUTH_URL?.trim();
  if (!authUrl) {
    throw new Error("BETTER_AUTH_URL is required in production");
  }
  validateProductionHttpsUrl("BETTER_AUTH_URL", authUrl, true);

  const clientUrls = splitOrigins(process.env.CLIENT_URL);
  if (clientUrls.length === 0) {
    throw new Error("CLIENT_URL is required in production");
  }
  for (const clientUrl of clientUrls) {
    validateProductionHttpsUrl("CLIENT_URL", clientUrl, true);
  }

  for (const trustedOrigin of splitOrigins(process.env.TRUSTED_ORIGINS)) {
    validateProductionHttpsUrl("TRUSTED_ORIGINS", trustedOrigin, true);
  }
};

const validateProductionCallbackUrls = (): void => {
  const requiredNames = [
    "SSLCOMMERZ_SUCCESS_URL",
    "SSLCOMMERZ_FAIL_URL",
    "SSLCOMMERZ_CANCEL_URL",
  ] as const;

  for (const name of requiredNames) {
    const value = process.env[name]?.trim();
    if (!value) {
      throw new Error(`${name} is required in production`);
    }
    validateProductionHttpsUrl(name, value, false);
  }

  const ipnUrl = process.env.SSLCOMMERZ_IPN_URL?.trim();
  if (ipnUrl) {
    validateProductionHttpsUrl("SSLCOMMERZ_IPN_URL", ipnUrl, false);
  }
};

export const validateStartupConfig = (): void => {
  getBetterAuthSecret();
  if (process.env.NODE_ENV !== "production") return;

  validateProductionGatewayUrls();
  validateProductionOrigins();
  validateProductionCallbackUrls();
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
  const configured = process.env.BETTER_AUTH_URL?.trim();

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
