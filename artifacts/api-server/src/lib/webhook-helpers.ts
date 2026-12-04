import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_ATTEMPTS = 5;
const RETRY_SECONDS = [5, 30, 120, 600];
const EXTENDED_RETRY_SECONDS = [5, 30, 120, 600, 1_800, 3_600, 7_200];

export const webhookIdempotencyKey = (eventKey: string, eventType: string) => `${eventKey}:${eventType}`;
export const shouldRetryWebhook = (attempts: number, policy = "standard") =>
  attempts < (policy === "none" ? 1 : policy === "extended" ? 8 : MAX_ATTEMPTS);
export const webhookRetryDelaySeconds = (attempt: number, policy = "standard") => {
  const schedule = policy === "extended" ? EXTENDED_RETRY_SECONDS : RETRY_SECONDS;
  return schedule[Math.max(0, attempt - 1)] ?? schedule.at(-1)!;
};

function publicIp(address: string) {
  const version = isIP(address);
  if (version === 4) {
    const octets = address.split(".").map(Number);
    const [a, b] = octets;
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) ||
      (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51) || (a === 203 && b === 0));
  }
  if (version !== 6) return false;
  const ip = address.toLowerCase();
  if (ip.startsWith("::ffff:")) return publicIp(ip.slice(7));
  return /^2[0-9a-f]{3}:/.test(ip) && !ip.startsWith("2001:db8:");
}

export async function resolvePublicWebhookEndpoint(endpointValue: string) {
  const url = new URL(endpointValue);
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Webhook endpoint must be a credential-free HTTPS URL on the standard port.");
  }
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !publicIp(address))) {
    throw new Error("Webhook endpoint resolved to a private, reserved, or unsupported address.");
  }
  return { url, address: addresses[0] };
}

export async function validateWebhookEndpoint(endpointValue: unknown) {
  if (typeof endpointValue !== "string") return { valid: false, message: "Cần cấu hình URL webhook." };
  try {
    await resolvePublicWebhookEndpoint(endpointValue);
    return { valid: true, message: "Endpoint HTTPS công khai hợp lệ." };
  } catch (error) {
    return { valid: false, message: error instanceof Error ? error.message : "Endpoint webhook không hợp lệ." };
  }
}
