import { validateProductionGatewayUrls } from "./env.js";

export type SslCommerzConfig = {
  storeId: string;
  storePassword: string;
  sessionUrl: string;
  validationUrl: string;
  queryUrl: string;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl?: string;
};

export type PaymentSessionInput = {
  tranId: string;
  amount: number;
  currency: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  customerCity: string;
  productName: string;
};

export type PaymentSessionResult = {
  gatewayUrl: string;
  sessionKey?: string;
};

export type SslValidationResult = {
  status: string;
  valId: string;
  tranId: string;
  amount: number;
  currency: string;
  riskLevel?: string;
  cardType?: string;
};

const DEFAULT_TIMEOUT_MS = 10_000;

export type SslTransactionRecord = {
  status: string;
  valId?: string;
  tranId: string;
  amount: number;
  currency: string;
  cardType?: string;
};

export type SslTransactionQueryResult = {
  connected: boolean;
  transactions: SslTransactionRecord[];
};

const requireEnv = (name: string): string => {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`${name} is missing in .env`);
  }

  return value;
};

export const getSslCommerzConfig = (): SslCommerzConfig => {
  validateProductionGatewayUrls();
  const config: SslCommerzConfig = {
    storeId: requireEnv("SSLCOMMERZ_STORE_ID"),
    storePassword: requireEnv("SSLCOMMERZ_STORE_PASSWORD"),
    sessionUrl:
      process.env.SSLCOMMERZ_API_URL?.trim() ||
      "https://sandbox.sslcommerz.com/gwprocess/v4/api.php",
    validationUrl:
      process.env.SSLCOMMERZ_VALIDATION_URL?.trim() ||
      "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php",
    queryUrl:
      process.env.SSLCOMMERZ_QUERY_URL?.trim() ||
      "https://sandbox.sslcommerz.com/validator/api/merchantTransIDvalidationAPI.php",
    successUrl: requireEnv("SSLCOMMERZ_SUCCESS_URL"),
    failUrl: requireEnv("SSLCOMMERZ_FAIL_URL"),
    cancelUrl: requireEnv("SSLCOMMERZ_CANCEL_URL"),
  };

  const ipnUrl = process.env.SSLCOMMERZ_IPN_URL?.trim();

  if (ipnUrl) {
    config.ipnUrl = ipnUrl;
  }

  return config;
};

export const createPaymentSession = async (
  input: PaymentSessionInput,
): Promise<PaymentSessionResult> => {
  const config = getSslCommerzConfig();
  const params = new URLSearchParams({
    store_id: config.storeId,
    store_passwd: config.storePassword,
    total_amount: input.amount.toFixed(2),
    currency: input.currency,
    tran_id: input.tranId,
    success_url: config.successUrl,
    fail_url: config.failUrl,
    cancel_url: config.cancelUrl,
    ipn_url: config.ipnUrl ?? "",
    emi_option: "0",
    cus_name: input.customerName,
    cus_email: input.customerEmail,
    cus_phone: input.customerPhone,
    cus_add1: input.customerAddress,
    cus_city: input.customerCity,
    cus_country: "Bangladesh",
    shipping_method: "NO",
    product_name: input.productName,
    product_category: "Agriculture",
    product_profile: "general",
  });

  const response = await fetch(config.sessionUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error("SSLCommerz session request failed");
  }

  const data = (await response.json()) as Record<string, unknown>;

  if (
    data.status !== "SUCCESS" ||
    typeof data.GatewayPageURL !== "string" ||
    !data.GatewayPageURL
  ) {
    throw new Error("SSLCommerz session was not created");
  }

  return {
    gatewayUrl: data.GatewayPageURL,
    ...(typeof data.sessionkey === "string" ? { sessionKey: data.sessionkey } : {}),
  };
};

export const validateSslPayment = async (
  valId: string,
): Promise<SslValidationResult> => {
  const config = getSslCommerzConfig();
  const params = new URLSearchParams({
    store_id: config.storeId,
    store_passwd: config.storePassword,
    val_id: valId,
    format: "json",
  });

  const response = await fetch(`${config.validationUrl}?${params.toString()}`, {
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error("SSLCommerz validation request failed");
  }

  const data = (await response.json()) as Record<string, unknown>;
  const status = typeof data.status === "string" ? data.status.toUpperCase() : "";
  const amount = Number(data.amount);
  const currencyRaw =
    typeof data.currency === "string" && data.currency.trim()
      ? data.currency
      : typeof data.currency_type === "string"
        ? data.currency_type
        : "";
  const riskLevel =
    typeof data.risk_level === "string" || typeof data.risk_level === "number"
      ? String(data.risk_level).trim()
      : undefined;
  const cardType =
    typeof data.card_type === "string"
      ? data.card_type
      : typeof data.cardType === "string"
        ? data.cardType
        : undefined;

  return {
    status,
    valId: typeof data.val_id === "string" ? data.val_id.trim() : "",
    tranId: typeof data.tran_id === "string" ? data.tran_id.trim() : "",
    amount: Number.isFinite(amount) ? amount : 0,
    currency: currencyRaw.trim().toUpperCase(),
    ...(riskLevel !== undefined && riskLevel !== "" ? { riskLevel } : {}),
    ...(cardType ? { cardType } : {}),
  };
};

const toTransactionRecord = (
  raw: Record<string, unknown>,
): SslTransactionRecord => {
  const status = typeof raw.status === "string" ? raw.status.toUpperCase() : "";
  const amount = Number(raw.amount);
  const currencyRaw =
    typeof raw.currency === "string" && raw.currency.trim()
      ? raw.currency
      : typeof raw.currency_type === "string"
        ? raw.currency_type
        : "";
  const valId =
    typeof raw.val_id === "string" && raw.val_id.trim()
      ? raw.val_id.trim()
      : undefined;
  const cardType =
    typeof raw.card_type === "string"
      ? raw.card_type
      : typeof raw.cardType === "string"
        ? raw.cardType
        : undefined;

  return {
    status,
    tranId: typeof raw.tran_id === "string" ? raw.tran_id.trim() : "",
    amount: Number.isFinite(amount) ? amount : 0,
    currency: currencyRaw.trim().toUpperCase(),
    ...(valId ? { valId } : {}),
    ...(cardType ? { cardType } : {}),
  };
};

export const querySslTransactionByTranId = async (
  tranId: string,
): Promise<SslTransactionQueryResult> => {
  const config = getSslCommerzConfig();
  const params = new URLSearchParams({
    store_id: config.storeId,
    store_passwd: config.storePassword,
    tran_id: tranId,
    format: "json",
  });

  const response = await fetch(`${config.queryUrl}?${params.toString()}`, {
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error("SSLCommerz transaction query failed");
  }

  const data = (await response.json()) as Record<string, unknown>;
  const apiConnect =
    typeof data.APIConnect === "string" ? data.APIConnect.toUpperCase() : "";

  if (apiConnect !== "DONE") {
    return {
      connected: false,
      transactions: [],
    };
  }

  const rawElements = Array.isArray(data.element)
    ? data.element
    : data.element && typeof data.element === "object"
      ? [data.element]
      : [];

  const transactions = rawElements
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === "object" && item !== null && !Array.isArray(item),
    )
    .map(toTransactionRecord);

  return {
    connected: true,
    transactions,
  };
};
