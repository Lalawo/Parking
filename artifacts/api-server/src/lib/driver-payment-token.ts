import { createHash, createHmac } from "node:crypto";

function secret(): string {
  const value = process.env.SESSION_SECRET;
  if (!value) throw new Error("SESSION_SECRET is required for driver payment links.");
  return value;
}

export function createDriverPaymentToken(orderId: number, orderReference: string): string {
  return createHmac("sha256", secret())
    .update(`parkos:driver-payment:v1:${orderId}:${orderReference}`)
    .digest("base64url");
}

export function hashDriverPaymentToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
