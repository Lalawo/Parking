import test from "node:test";
import assert from "node:assert/strict";
import {
  shouldRetryWebhook,
  validateWebhookEndpoint,
  webhookIdempotencyKey,
  webhookRetryDelaySeconds,
} from "./webhook-helpers.ts";

test("webhooks reject non-HTTPS, loopback, and private endpoints before delivery", async () => {
  assert.equal((await validateWebhookEndpoint("http://example.com/hook")).valid, false);
  assert.equal((await validateWebhookEndpoint("https://127.0.0.1/hook")).valid, false);
  assert.equal((await validateWebhookEndpoint("https://localhost/hook")).valid, false);
});

test("webhook retries are bounded and reuse a stable receiver idempotency key", () => {
  const key = webhookIdempotencyKey("parking_lot.created:41", "parking_lot.created");
  assert.equal(webhookIdempotencyKey("parking_lot.created:41", "parking_lot.created"), key);
  assert.equal(shouldRetryWebhook(1, "none"), false);
  assert.equal(shouldRetryWebhook(4, "standard"), true);
  assert.equal(shouldRetryWebhook(5, "standard"), false);
  assert.equal(shouldRetryWebhook(7, "extended"), true);
  assert.equal(shouldRetryWebhook(8, "extended"), false);
  assert.equal(webhookRetryDelaySeconds(2, "standard"), 30);
});
