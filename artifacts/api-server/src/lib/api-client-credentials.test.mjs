import test from "node:test";
import assert from "node:assert/strict";
import { apiClientScopeAllows, apiKeyMatches, credentialIsUsable, digestApiKey } from "./api-client-credentials.ts";

test("API keys require a matching digest and an active, unexpired credential", () => {
  const key = `parkos_api_${"a".repeat(43)}`;
  const digest = digestApiKey(key);
  assert.equal(apiKeyMatches(key, digest), true);
  assert.equal(apiKeyMatches(`${key}x`, digest), false);
  assert.equal(credentialIsUsable("revoked", null), false);
  assert.equal(credentialIsUsable("active", new Date(Date.now() - 1000)), false);
  assert.equal(credentialIsUsable("active", null), true);
});

test("API client permissions are exact, read-only method/path scopes", () => {
  const scopes = ["GET:/parking-lots", "GET:/parking-sessions"];
  assert.equal(apiClientScopeAllows(scopes, "GET", "/parking-lots"), true);
  assert.equal(apiClientScopeAllows(scopes, "GET", "/transactions"), false);
  assert.equal(apiClientScopeAllows(scopes, "POST", "/parking-lots"), false);
});
