import { createHmac, randomUUID } from "node:crypto";
import https from "node:https";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { db, platformAdminConfigsTable, webhookDeliveriesTable } from "@workspace/db";
import { resolvePublicWebhookEndpoint, shouldRetryWebhook, webhookIdempotencyKey, webhookRetryDelaySeconds } from "./webhook-helpers";

const DELIVERY_TIMEOUT_MS = 8_000;

type SafeLogger = { error: (fields: unknown, message: string) => void };

async function sendSignedWebhook(endpointValue: string, secret: string, delivery: {
  eventKey: string; eventType: string; payload: Record<string, unknown>;
}) {
  const { url, address } = await resolvePublicWebhookEndpoint(endpointValue);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ id: delivery.eventKey, type: delivery.eventType, ...delivery.payload });
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return new Promise<{ status: number; summary: string }>((resolve, reject) => {
    const request = https.request({
      protocol: "https:",
      hostname: url.hostname,
      port: 443,
      path: `${url.pathname}${url.search}`,
      method: "POST",
      timeout: DELIVERY_TIMEOUT_MS,
      lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
        "X-ParkOS-Event-Id": delivery.eventKey,
        "X-ParkOS-Event-Type": delivery.eventType,
        "X-ParkOS-Timestamp": timestamp,
        "X-ParkOS-Signature": `sha256=${signature}`,
        "Idempotency-Key": webhookIdempotencyKey(delivery.eventKey, delivery.eventType),
      },
    }, (response) => {
      response.setEncoding("utf8");
      response.on("data", () => {});
      response.on("end", () => {
        const status = response.statusCode ?? 0;
        if (status >= 200 && status < 300) resolve({ status, summary: "" });
        else reject(Object.assign(new Error(`Webhook receiver returned HTTP ${status}.`), { status }));
      });
    });
    request.on("timeout", () => request.destroy(new Error("Webhook request timed out.")));
    request.on("error", reject);
    request.end(body);
  });
}

export async function enqueueWebhookEvent(eventType: string, data: Record<string, unknown>, eventKey: string = randomUUID()) {
  const configs = await db.select().from(platformAdminConfigsTable)
    .where(and(
      eq(platformAdminConfigsTable.category, "webhook"),
      eq(platformAdminConfigsTable.status, "published"),
      eq(platformAdminConfigsTable.enabled, true),
    ));
  const payload = { occurredAt: new Date().toISOString(), data };
  for (const config of configs) {
    const eventTypes = Array.isArray(config.configuration.eventTypes) ? config.configuration.eventTypes : [];
    const endpointUrl = config.configuration.endpointUrl;
    const secretReference = config.configuration.signingSecretReference;
    if (!eventTypes.includes(eventType) || typeof endpointUrl !== "string" || typeof secretReference !== "string") continue;
    await db.insert(webhookDeliveriesTable).values({
      eventKey, eventType, configId: config.id, endpointUrl,
      signingSecretReference: secretReference,
      retryPolicy: typeof config.configuration.retryPolicy === "string" ? config.configuration.retryPolicy : "standard",
      payload, status: "pending",
    }).onConflictDoNothing();
  }
  return eventKey;
}

async function claimNextDelivery() {
  const [candidate] = await db.select({ id: webhookDeliveriesTable.id })
    .from(webhookDeliveriesTable)
    .where(and(eq(webhookDeliveriesTable.status, "pending"), lte(webhookDeliveriesTable.nextAttemptAt, new Date())))
    .orderBy(asc(webhookDeliveriesTable.nextAttemptAt), asc(webhookDeliveriesTable.id))
    .limit(1);
  if (!candidate) return null;
  const [claimed] = await db.update(webhookDeliveriesTable).set({
    status: "sending", attempts: sql`${webhookDeliveriesTable.attempts} + 1`,
    lastAttemptAt: new Date(), updatedAt: new Date(),
  }).where(and(eq(webhookDeliveriesTable.id, candidate.id), eq(webhookDeliveriesTable.status, "pending"))).returning();
  return claimed ?? null;
}

export async function deliverOneWebhook(logger?: SafeLogger) {
  const delivery = await claimNextDelivery();
  if (!delivery) return false;
  const attemptTime = new Date();
  try {
    const secret = process.env[delivery.signingSecretReference];
    if (!secret) throw new Error("Webhook signing secret reference is not configured.");
    const result = await sendSignedWebhook(delivery.endpointUrl, secret, delivery);
    await db.update(webhookDeliveriesTable).set({
      status: "succeeded", httpStatus: result.status, responseSummary: result.summary,
      lastError: null, deliveredAt: new Date(), updatedAt: new Date(),
    }).where(eq(webhookDeliveriesTable.id, delivery.id));
  } catch (error) {
    const retryable = shouldRetryWebhook(delivery.attempts, delivery.retryPolicy);
    const retryAfter = webhookRetryDelaySeconds(delivery.attempts, delivery.retryPolicy);
    const message = error instanceof Error ? error.message.slice(0, 500) : "Webhook delivery failed.";
    await db.update(webhookDeliveriesTable).set({
      status: retryable ? "pending" : "failed",
      nextAttemptAt: retryable ? new Date(attemptTime.getTime() + retryAfter * 1000) : attemptTime,
      httpStatus: Number.isInteger((error as { status?: number })?.status) ? (error as { status: number }).status : null,
      responseSummary: null,
      lastError: message, updatedAt: new Date(),
    }).where(eq(webhookDeliveriesTable.id, delivery.id));
    logger?.error({ deliveryId: delivery.id, eventKey: delivery.eventKey, attempt: delivery.attempts, retryable, error: message }, "webhook delivery attempt failed");
  }
  return true;
}

export async function recoverStaleWebhookDeliveries() {
  await db.update(webhookDeliveriesTable).set({
    status: "pending", nextAttemptAt: new Date(), updatedAt: new Date(),
    lastError: "Worker restarted while delivery was in progress; retrying with the same idempotency key.",
  }).where(and(
    eq(webhookDeliveriesTable.status, "sending"),
    lte(webhookDeliveriesTable.lastAttemptAt, new Date(Date.now() - 30_000)),
  ));
}

export function startWebhookDeliveryWorker(logger: SafeLogger) {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        await recoverStaleWebhookDeliveries();
        for (let count = 0; count < 10; count++) {
          if (!await deliverOneWebhook(logger)) break;
        }
      } catch (error) {
        logger.error({ error }, "webhook delivery worker failed");
      } finally {
        running = false;
      }
    })();
  }, Number(process.env.WEBHOOK_POLL_INTERVAL_MS) || 5_000);
  timer.unref();
  return () => clearInterval(timer);
}
