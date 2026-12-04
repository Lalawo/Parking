import { readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

function assertDevelopmentEnvironment() {
  if (process.env.NODE_ENV !== "development") {
    throw new Error("Simulated transaction cleanup can only run with NODE_ENV=development.");
  }
}

assertDevelopmentEnvironment();

const { Pool } = await import("pg");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const batchKeys = Array.from({ length: 50 }, (_, index) => `sim-anpr-session-v1:${index + 1}`);
const simulatedImagePaths = Array.from({ length: 50 }, (_, index) => {
  const number = String(index + 1).padStart(2, "0");
  return [`simulated-anpr/session-${number}-entry.svg`, `simulated-anpr/session-${number}-exit.svg`];
}).flat();
const defaultImageDirectory = fileURLToPath(new URL("../../parking-platform/public/simulated-anpr/", import.meta.url));
const imageDirectory = process.env.SIMULATED_ANPR_ASSET_DIR
  ? path.resolve(process.env.SIMULATED_ANPR_ASSET_DIR)
  : defaultImageDirectory;
const execute = process.argv.includes("--execute");

async function listBatchImages() {
  try {
    const entries = await readdir(imageDirectory, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && /^session-(0[1-9]|[1-4][0-9]|50)-(entry|exit)\.svg$/.test(entry.name))
      .map((entry) => entry.name);
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

async function cleanBatch() {
  const client = await pool.connect();
  let committed = false;
  let imageNames = [];
  try {
    await client.query("BEGIN");
    const transactions = await client.query(
      `SELECT id, session_id FROM transactions
       WHERE idempotency_key = ANY($1::text[])
       ORDER BY id
       FOR UPDATE`,
      [batchKeys],
    );
    const transactionIds = transactions.rows.map((row) => row.id);
    const sessionIds = [...new Set(transactions.rows.map((row) => row.session_id))];
    const sessionRows = sessionIds.length
      ? await client.query("SELECT id FROM parking_sessions WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE", [sessionIds])
      : { rows: [] };
    const sessions = sessionRows.rows.map((row) => row.id);

    const eventResult = sessions.length
      ? await client.query(
        `SELECT id FROM lpr_logs
         WHERE session_id = ANY($1::int[]) AND image_url = ANY($2::text[])
         FOR UPDATE`,
        [sessions, simulatedImagePaths],
      )
      : { rows: [] };
    const webhookResult = transactionIds.length
      ? await client.query(
        `SELECT id, provider_event_id FROM payment_webhook_events
         WHERE transaction_id = ANY($1::int[])
         FOR UPDATE`,
        [transactionIds],
      )
      : { rows: [] };
    const paymentOrderResult = sessions.length
      ? await client.query("SELECT id FROM payment_orders WHERE session_id = ANY($1::int[]) FOR UPDATE", [sessions])
      : { rows: [] };
    const authorizationResult = (sessions.length || transactionIds.length)
      ? await client.query(
        `SELECT id FROM exit_authorizations
         WHERE session_id = ANY($1::int[]) OR transaction_id = ANY($2::int[])
         FOR UPDATE`,
        [sessions, transactionIds],
      )
      : { rows: [] };
    const reconciliationResult = (sessions.length || transactionIds.length)
      ? await client.query(
        `SELECT id FROM payment_reconciliations
         WHERE session_id = ANY($1::int[]) OR transaction_id = ANY($2::int[])
         FOR UPDATE`,
        [sessions, transactionIds],
      )
      : { rows: [] };
    const linkedNonSimulationEventResult = sessions.length
      ? await client.query(
        `SELECT id FROM lpr_logs
         WHERE session_id = ANY($1::int[])
           AND (image_url IS NULL OR NOT (image_url = ANY($2::text[])))
         FOR UPDATE`,
        [sessions, simulatedImagePaths],
      )
      : { rows: [] };
    const unmatchedSimulationImageResult = await client.query(
      `SELECT id FROM lpr_logs
       WHERE image_url = ANY($1::text[])
         AND (session_id IS NULL OR NOT (session_id = ANY($2::int[])))
       FOR UPDATE`,
      [simulatedImagePaths, sessions],
    );
    imageNames = await listBatchImages();
    const expectedWebhookIds = new Set(transactionIds.map((id) => `DEV-DEMO-PAYMENT-EVENT-${id}`));
    const matchedWebhookCount = webhookResult.rows.filter((row) => expectedWebhookIds.has(row.provider_event_id)).length;
    const blockers = {
      paymentOrders: paymentOrderResult.rows.length,
      exitAuthorizations: authorizationResult.rows.length,
      reconciliations: reconciliationResult.rows.length,
      nonSimulationEventsLinkedToBatchSessions: linkedNonSimulationEventResult.rows.length,
      simulationImageEventsLinkedElsewhere: unmatchedSimulationImageResult.rows.length,
      missingSessions: transactions.rows.filter((row) => !sessions.includes(row.session_id)).length,
      multipleTransactionsSharingSession: transactions.rows.length - sessionIds.length,
      unexpectedWebhookEvents: webhookResult.rows.length - matchedWebhookCount,
    };
    const blockerCount = Object.values(blockers).reduce((sum, count) => sum + count, 0);

    console.log(JSON.stringify({
      mode: execute ? "execute" : "preview",
      matchedTransactions: transactionIds.length,
      matchedSessions: sessions.length,
      matchedAnprEvents: eventResult.rows.length,
      matchedWebhookEvents: matchedWebhookCount,
      matchedImages: imageNames.length,
      blockers,
    }, null, 2));

    if (blockerCount > 0) {
      throw new Error("Cleanup stopped: linked records do not match the simulated batch exactly.");
    }
    if (!execute) {
      await client.query("ROLLBACK");
      return;
    }

    if (transactionIds.length) {
      const webhookIds = webhookResult.rows
        .filter((row) => expectedWebhookIds.has(row.provider_event_id))
        .map((row) => row.id);
      if (webhookIds.length) {
        await client.query("DELETE FROM payment_webhook_events WHERE id = ANY($1::int[])", [webhookIds]);
      }
    }
    if (sessions.length) {
      await client.query(
        "DELETE FROM lpr_logs WHERE session_id = ANY($1::int[]) AND image_url = ANY($2::text[])",
        [sessions, simulatedImagePaths],
      );
    }
    if (transactionIds.length) {
      await client.query("DELETE FROM transactions WHERE id = ANY($1::int[])", [transactionIds]);
    }
    if (sessions.length) {
      await client.query("DELETE FROM parking_sessions WHERE id = ANY($1::int[])", [sessions]);
    }
    await client.query("COMMIT");
    committed = true;

    for (const name of imageNames) {
      await unlink(path.join(imageDirectory, name));
    }
    console.log(`Deleted ${transactionIds.length} simulated transactions, ${sessions.length} sessions, ${eventResult.rows.length} ANPR events, ${webhookResult.rows.length} webhook events, and ${imageNames.length} images.`);
  } catch (error) {
    if (!committed) await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

try {
  await cleanBatch();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
