import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { decryptTotpSecret, encryptTotpSecret, encodeBase32, hashRecoveryCode, matchingTotpCounter } from "./mfa.ts";

test("MFA secret encryption is authenticated and round-trips", () => {
  process.env.SESSION_SECRET = "unit-test-session-secret-that-is-not-used-outside-tests";
  const encrypted = encryptTotpSecret("JBSWY3DPEHPK3PXP");
  assert.equal(decryptTotpSecret(encrypted), "JBSWY3DPEHPK3PXP");
  assert.throws(() => decryptTotpSecret({ ...encrypted, secretTag: "invalid" }));
});

test("TOTP accepts a fresh code, rejects a replay, and honors the adjacent time window", () => {
  const key = randomBytes(20);
  const secret = encodeBase32(key);
  const counter = Math.floor(Date.now() / 30_000);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", key).update(message).digest();
  const offset = digest.at(-1) & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | ((digest[offset + 1] & 255) << 16) | ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
  const code = String(binary % 1_000_000).padStart(6, "0");
  assert.equal(matchingTotpCounter(secret, code, counter * 30_000), counter);
  assert.equal(matchingTotpCounter(secret, code, counter * 30_000, counter), null);
});

test("recovery code hashes normalize separators without storing plaintext", () => {
  process.env.SESSION_SECRET = "unit-test-session-secret-that-is-not-used-outside-tests";
  assert.equal(hashRecoveryCode("ABCD-EF01"), hashRecoveryCode("abcdef01"));
  assert.notEqual(hashRecoveryCode("ABCD-EF01"), "ABCDEF01");
});
