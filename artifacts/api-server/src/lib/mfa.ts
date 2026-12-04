import {
  createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual,
} from "node:crypto";

function encryptionKey(): Buffer {
  const master = process.env.SESSION_SECRET;
  if (!master || master.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters to protect MFA secrets.");
  return createHash("sha256").update(`parkos:mfa:v1:${master}`).digest();
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function encodeBase32(input: Buffer): string {
  let bits = 0, value = 0, output = "";
  for (const byte of input) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { output += BASE32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

function decodeBase32(text: string): Buffer {
  let bits = 0, value = 0;
  const bytes: number[] = [];
  for (const char of text.toUpperCase().replace(/=+$/g, "")) {
    const digit = BASE32.indexOf(char);
    if (digit < 0) throw new Error("Invalid base32 secret.");
    value = (value << 5) | digit; bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(bytes);
}

export function makeTotpSecret(): string {
  return encodeBase32(randomBytes(20));
}

export function encryptTotpSecret(secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return { secretCiphertext: ciphertext.toString("base64url"), secretIv: iv.toString("base64url"), secretTag: cipher.getAuthTag().toString("base64url") };
}

export function decryptTotpSecret(row: { secretCiphertext: string; secretIv: string; secretTag: string }): string {
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(row.secretIv, "base64url"));
  decipher.setAuthTag(Buffer.from(row.secretTag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(row.secretCiphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

export function totpUri(secret: string, account: string): string {
  const label = encodeURIComponent(`ParkOS:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=ParkOS&algorithm=SHA1&digits=6&period=30`;
}

export function matchingTotpCounter(secret: string, rawCode: string, now = Date.now(), lastCounter = -1): number | null {
  const code = rawCode.replace(/[\s-]/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 30_000);
  const secretBytes = decodeBase32(secret);
  for (const counter of [current - 1, current, current + 1]) {
    if (counter <= lastCounter) continue;
    const message = Buffer.alloc(8);
    message.writeBigUInt64BE(BigInt(counter));
    const digest = createHmac("sha1", secretBytes).update(message).digest();
    const offset = digest[digest.length - 1] & 0x0f;
    const binary = ((digest[offset] & 0x7f) << 24) | ((digest[offset + 1] & 0xff) << 16) | ((digest[offset + 2] & 0xff) << 8) | (digest[offset + 3] & 0xff);
    const expected = String(binary % 1_000_000).padStart(6, "0");
    const actualBuffer = Buffer.from(code), expectedBuffer = Buffer.from(expected);
    if (timingSafeEqual(actualBuffer, expectedBuffer)) return counter;
  }
  return null;
}

export function issueRecoveryCodes(count = 10): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: count }, () => {
    const hex = randomBytes(8).toString("hex").toUpperCase();
    return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12)}`;
  });
  return { codes, hashes: codes.map(hashRecoveryCode) };
}

export function hashRecoveryCode(code: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters to protect recovery codes.");
  return createHmac("sha256", secret).update(code.replace(/[\s-]/g, "").toUpperCase()).digest("hex");
}
