import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { publicAppUrl, publicMomoCallbackUrl, signMomoCreateRequest, verifyMomoCreateResponse, verifyMomoIpn } from "./momo.ts";

const credentials = {
  partnerCode: "MOMOTEST",
  accessKey: "test-access",
  secretKey: "test-secret",
};

const digest = (value) => createHmac("sha256", credentials.secretKey).update(value).digest("hex");

test("MoMo callback URL supports the configured external HTTPS domain", () => {
  assert.equal(
    publicMomoCallbackUrl({ PUBLIC_APP_URL: "https://parking.example.com" }),
    "https://parking.example.com/api/transactions/webhooks/momo",
  );
  assert.equal(publicAppUrl({ PUBLIC_APP_URL: "https://parking.example.com" }), "https://parking.example.com");
  assert.equal(
    publicMomoCallbackUrl({
      PUBLIC_APP_URL: "https://parking.example.com",
      PUBLIC_API_URL: "https://api.parking.example.com",
    }),
    "https://api.parking.example.com/api/transactions/webhooks/momo",
  );
  assert.equal(publicMomoCallbackUrl({ PUBLIC_APP_URL: "http://parking.example.com" }), null);
  assert.equal(publicMomoCallbackUrl({ PUBLIC_APP_URL: "https://parking.example.com/path" }), null);
});

test("MoMo callback URL falls back to Replit domains when no external origin is configured", () => {
  assert.equal(
    publicMomoCallbackUrl({ REPLIT_DOMAINS: "parkos.replit.app,other.replit.app" }),
    "https://parkos.replit.app/api/transactions/webhooks/momo",
  );
});

test("MoMo create responses require matching order fields and a valid response signature", () => {
  const request = {
    orderId: "PARKOS-1-7b66a8ec-ea9f-48c6-a8fb-754810f6c8bb",
    requestId: "1-7b66a8ec-ea9f-48c6-a8fb-754810f6c8bb",
    amount: 25000,
  };
  const response = {
    partnerCode: credentials.partnerCode,
    ...request,
    message: "Successful.",
    resultCode: 0,
    payUrl: "https://payment.example.test",
    qrCodeUrl: "000201010212",
    responseTime: 1750000000000,
  };
  response.signature = digest([
    `accessKey=${credentials.accessKey}`,
    `amount=${response.amount}`,
    `message=${response.message}`,
    `orderId=${response.orderId}`,
    `partnerCode=${response.partnerCode}`,
    `payUrl=${response.payUrl}`,
    `requestId=${response.requestId}`,
    `responseTime=${response.responseTime}`,
    `resultCode=${response.resultCode}`,
  ].join("&"));
  assert.equal(verifyMomoCreateResponse(response, request, credentials), true);
  assert.equal(verifyMomoCreateResponse({ ...response, amount: 25001 }, request, credentials), false);
});

test("MoMo IPNs require valid HMAC and cannot be altered after signing", () => {
  const ipn = {
    partnerCode: credentials.partnerCode,
    orderId: "PARKOS-1-7b66a8ec-ea9f-48c6-a8fb-754810f6c8bb",
    requestId: "1-7b66a8ec-ea9f-48c6-a8fb-754810f6c8bb",
    amount: 25000,
    orderInfo: "Parking payment",
    orderType: "momo_wallet",
    transId: 987654321,
    resultCode: 0,
    message: "Successful.",
    payType: "qr",
    responseTime: 1750000000000,
    extraData: "",
  };
  ipn.signature = digest([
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
  ].join("&"));
  assert.equal(verifyMomoIpn(ipn, credentials), true);
  assert.equal(verifyMomoIpn({ ...ipn, amount: 25001 }, credentials), false);
  assert.equal(verifyMomoIpn({ ...ipn, partnerCode: "OTHER" }, credentials), false);
});
