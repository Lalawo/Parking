import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { getApiAccessTestDatabaseUrl } from "./test-db-config.mjs";

process.env.DATABASE_URL = getApiAccessTestDatabaseUrl();

const { enqueueWebhookEvent } = await import("./webhook-delivery.ts");
const { pool } = await import("@workspace/db");
const configIds = [];
const eventKeys = [];

after(async () => {
  if (eventKeys.length) {
    await pool.query("DELETE FROM webhook_deliveries WHERE event_key = ANY($1::text[])", [eventKeys]);
  }
  if (configIds.length) {
    await pool.query("DELETE FROM platform_admin_configs WHERE id = ANY($1::int[])", [configIds]);
  }
  await pool.end();
});

test("webhook enqueue persists one delivery per config and distinct record event key", async () => {
  const suffix = randomUUID();
  const configuration = {
    endpointUrl: "https://webhook-test.example.invalid/events",
    eventTypes: ["partner.created", "parking_lot.created"],
    signingSecretReference: "WEBHOOK_TEST_SIGNING_SECRET",
    retryPolicy: "none",
  };

  for (const label of ["first", "second"]) {
    const { rows: [config] } = await pool.query(
      `INSERT INTO platform_admin_configs
         (category, config_key, label, enabled, status, configuration)
       VALUES ('webhook', $1, $2, true, 'published', $3::jsonb)
       RETURNING id`,
      [`HTTP-WEBHOOK-${suffix}-${label}`, `HTTP webhook ${label}`, JSON.stringify(configuration)],
    );
    configIds.push(config.id);
  }

  const firstPartnerId = 1_000_000_000 + randomInt(100_000_000);
  const secondPartnerId = firstPartnerId + 1;
  const firstPartnerEventKey = `partner.created:${firstPartnerId}`;
  const secondPartnerEventKey = `partner.created:${secondPartnerId}`;
  const parkingLotEventKey = `parking_lot.created:${firstPartnerId}`;
  eventKeys.push(firstPartnerEventKey, secondPartnerEventKey, parkingLotEventKey);

  await enqueueWebhookEvent("partner.created", { partnerId: firstPartnerId }, firstPartnerEventKey);
  await enqueueWebhookEvent("partner.created", { partnerId: firstPartnerId }, firstPartnerEventKey);
  await enqueueWebhookEvent("partner.created", { partnerId: secondPartnerId }, secondPartnerEventKey);
  await enqueueWebhookEvent("parking_lot.created", { parkingLotId: firstPartnerId }, parkingLotEventKey);

  const { rows } = await pool.query(
    `SELECT config_id, event_key, COUNT(*)::int AS delivery_count
       FROM webhook_deliveries
      WHERE config_id = ANY($1::int[]) AND event_key = ANY($2::text[])
      GROUP BY config_id, event_key
      ORDER BY config_id, event_key`,
    [configIds, eventKeys],
  );

  assert.equal(rows.length, configIds.length * eventKeys.length);
  assert.ok(rows.every((row) => row.delivery_count === 1));
  assert.deepEqual(
    [...new Set(rows.map((row) => row.event_key))].sort(),
    [...eventKeys].sort(),
    "separate records and event types retain distinct stable event keys",
  );
});
