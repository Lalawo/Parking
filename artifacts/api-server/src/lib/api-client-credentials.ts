import { createHash, timingSafeEqual } from "node:crypto";

export const digestApiKey = (token: string) => createHash("sha256").update(token).digest("hex");

export function apiKeyMatches(token: string, storedDigest: string) {
  const actual = Buffer.from(digestApiKey(token), "hex");
  const expected = Buffer.from(storedDigest, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function credentialIsUsable(status: string, expiresAt: Date | null, now = Date.now()) {
  return status === "active" && (!expiresAt || expiresAt.getTime() > now);
}

export function apiClientScopeAllows(scopes: string[], method: string, path: string) {
  return method === "GET" && scopes.includes(`GET:${path}`);
}
