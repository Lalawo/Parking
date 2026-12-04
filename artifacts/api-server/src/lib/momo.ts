import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export type MomoCredentials = {
  partnerCode: string;
  accessKey: string;
  secretKey: string;
};

export type MomoCreateResponse = {
  partnerCode: string;
  orderId: string;
  requestId: string;
  amount: number;
  resultCode: number;
  message: string;
  payUrl?: string;
  qrCodeUrl?: string;
  signature?: string;
};

export type MomoIpn = {
  partnerCode: string;
  orderId: string;
  requestId: string;
  amount: number;
  orderInfo: string;
  orderType: string;
  transId: number;
  resultCode: number;
  message: string;
  payType: string;
  responseTime: number;
  extraData: string;
  signature: string;
};

export function getMomoCredentials(): MomoCredentials | null {
  const { MOMO_PARTNER_CODE, MOMO_ACCESS_KEY, MOMO_SECRET_KEY } = process.env;
  if (!MOMO_PARTNER_CODE || !MOMO_ACCESS_KEY || !MOMO_SECRET_KEY) return null;
  return { partnerCode: MOMO_PARTNER_CODE, accessKey: MOMO_ACCESS_KEY, secretKey: MOMO_SECRET_KEY };
}

function signatureMatches(data: string, signature: string | undefined, secretKey: string): boolean {
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secretKey).update(data).digest();
  const actual = Buffer.from(signature, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function signMomoCreateRequest(
  input: { partnerCode: string; requestId: string; orderId: string; amount: number; orderInfo: string; redirectUrl: string; ipnUrl: string; extraData: string },
  credentials: MomoCredentials,
): string {
  const data = [
    `accessKey=${credentials.accessKey}`,
    `amount=${input.amount}`,
    `extraData=${input.extraData}`,
    `ipnUrl=${input.ipnUrl}`,
    `orderId=${input.orderId}`,
    `orderInfo=${input.orderInfo}`,
    `partnerCode=${input.partnerCode}`,
    `redirectUrl=${input.redirectUrl}`,
    `requestId=${input.requestId}`,
    "requestType=captureWallet",
  ].join("&");
  return createHmac("sha256", credentials.secretKey).update(data).digest("hex");
}

export function verifyMomoCreateResponse(response: MomoCreateResponse, request: {
  orderId: string; requestId: string; amount: number;
}, credentials: MomoCredentials): boolean {
  if (response.partnerCode !== credentials.partnerCode
    || response.orderId !== request.orderId
    || response.requestId !== request.requestId
    || Number(response.amount) !== request.amount) return false;
  const data = [
    `accessKey=${credentials.accessKey}`,
    `amount=${response.amount}`,
    `message=${response.message}`,
    `orderId=${response.orderId}`,
    `partnerCode=${response.partnerCode}`,
    `payUrl=${response.payUrl ?? ""}`,
    `requestId=${response.requestId}`,
    `responseTime=${(response as MomoCreateResponse & { responseTime?: number }).responseTime ?? ""}`,
    `resultCode=${response.resultCode}`,
  ].join("&");
  return signatureMatches(data, response.signature, credentials.secretKey);
}

export function verifyMomoIpn(ipn: MomoIpn, credentials: MomoCredentials): boolean {
  if (ipn.partnerCode !== credentials.partnerCode) return false;
  const data = [
    `accessKey=${credentials.accessKey}`,
    `amount=${ipn.amount}`,
    `extraData=${ipn.extraData}`,
    `message=${ipn.message}`,
    `orderId=${ipn.orderId}`,
    `orderInfo=${ipn.orderInfo}`,
    `orderType=${ipn.orderType}`,
    `partnerCode=${ipn.partnerCode}`,
    `payType=${ipn.payType}`,
    `requestId=${ipn.requestId}`,
    `responseTime=${ipn.responseTime}`,
    `resultCode=${ipn.resultCode}`,
    `transId=${ipn.transId}`,
  ].join("&");
  return signatureMatches(data, ipn.signature, credentials.secretKey);
}

export function momoApiBase(partnerCode: string): string {
  return /test/i.test(partnerCode)
    ? "https://test-payment.momo.vn/v2/gateway/api"
    : "https://payment.momo.vn/v2/gateway/api";
}

function normalizedHttpsOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:"
      || !url.hostname
      || url.username
      || url.password
      || url.pathname !== "/"
      || url.search
      || url.hash
    ) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function publicAppUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.PUBLIC_APP_URL?.trim();
  if (configured) return normalizedHttpsOrigin(configured);

  const domain = env.REPLIT_DOMAINS?.split(",").map((value) => value.trim()).find(Boolean)
    ?? env.REPLIT_DEV_DOMAIN?.trim();
  if (!domain || /[/\\?#]/.test(domain)) return null;
  return `https://${domain}`;
}

export function publicMomoCallbackUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const configuredApiUrl = env.PUBLIC_API_URL?.trim();
  const apiOrigin = configuredApiUrl
    ? normalizedHttpsOrigin(configuredApiUrl)
    : publicAppUrl(env);
  if (apiOrigin) return new URL("/api/transactions/webhooks/momo", apiOrigin).toString();
  if (configuredApiUrl) return null;

  const appUrl = env.PUBLIC_APP_URL?.trim();
  if (appUrl) {
    try {
      const url = new URL(appUrl);
      return normalizedHttpsOrigin(appUrl)
        ? new URL("/api/transactions/webhooks/momo", url.origin).toString()
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function createMomoQr(input: {
  orderId: string;
  amount: number;
  requestId: string;
  callbackUrl: string;
  redirectUrl: string;
}, credentials: MomoCredentials): Promise<MomoCreateResponse> {
  const request = {
    partnerCode: credentials.partnerCode,
    requestId: input.requestId,
    orderId: input.orderId,
    amount: input.amount,
    orderInfo: `Thanh toan bai xe ${input.orderId}`,
    redirectUrl: input.redirectUrl,
    ipnUrl: input.callbackUrl,
    requestType: "captureWallet",
    extraData: "",
    lang: "vi",
  };
  const body = { ...request, signature: signMomoCreateRequest(request, credentials) };
  const response = await fetch(`${momoApiBase(credentials.partnerCode)}/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`MoMo create request failed (${response.status})`);
  const result = await response.json() as MomoCreateResponse;
  if (!verifyMomoCreateResponse(result, input, credentials) || result.resultCode !== 0 || !result.qrCodeUrl) {
    throw new Error("MoMo did not return a verified QR payment");
  }
  return result;
}

export async function queryMomoOrder(input: {
  orderId: string;
}, credentials: MomoCredentials): Promise<{ partnerCode: string; orderId: string; requestId: string; amount: number; resultCode: number; transId: number; signature: string }> {
  const requestId = randomUUID();
  const data = [
    `accessKey=${credentials.accessKey}`,
    `orderId=${input.orderId}`,
    `partnerCode=${credentials.partnerCode}`,
    `requestId=${requestId}`,
  ].join("&");
  const response = await fetch(`${momoApiBase(credentials.partnerCode)}/query`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      partnerCode: credentials.partnerCode,
      orderId: input.orderId,
      requestId,
      lang: "vi",
      signature: createHmac("sha256", credentials.secretKey).update(data).digest("hex"),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`MoMo status query failed (${response.status})`);
  const result = await response.json() as { partnerCode: string; orderId: string; requestId: string; amount: number; resultCode: number; transId: number; signature: string; message: string; responseTime: number };
  if (result.partnerCode !== credentials.partnerCode || result.orderId !== input.orderId || result.requestId !== requestId) {
    throw new Error("MoMo status response does not match the payment order");
  }
  const responseData = [
    `accessKey=${credentials.accessKey}`,
    `amount=${result.amount}`,
    `orderId=${result.orderId}`,
    `partnerCode=${result.partnerCode}`,
    `requestId=${result.requestId}`,
    `responseTime=${result.responseTime}`,
    `resultCode=${result.resultCode}`,
    `transId=${result.transId}`,
  ].join("&");
  // MoMo's query response is authenticated over TLS; validate its HMAC when the
  // account/API version supplies one, while still checking merchant/order/request IDs.
  if (result.signature && !signatureMatches(responseData, result.signature, credentials.secretKey)) {
    throw new Error("MoMo status response signature is invalid");
  }
  return result;
}

