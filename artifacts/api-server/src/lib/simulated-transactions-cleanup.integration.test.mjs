import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { getApiAccessTestDatabaseUrl } from "./test-db-config.mjs";

const cleanupScript = fileURLToPath(new URL("../cleanup-simulated-transactions.mjs", import.meta.url));
const testDatabaseUrl = getApiAccessTestDatabaseUrl();
const suffix = randomBytes(8).toString("hex");
const pool = new pg.Pool({ connectionString: testDatabaseUrl });

test("simulated batch cleanup previews, removes only its exact records, and is development-only", async (t) => {
  const guard = spawnSync(process.execPath, [cleanupScript], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: "production", DATABASE_URL: "" },
    encoding: "utf8",
  });
  assert.notEqual(guard.status, 0);
  assert.match(guard.stderr, /NODE_ENV=development/);
  assert.doesNotMatch(guard.stderr, /DATABASE_URL/);

  const { rows: [partner] } = await pool.query(
    `INSERT INTO partners (partner_code,company_name,tax_code,address,city,contact_person,phone,email,status)
     VALUES ($1,$2,$3,'test','test','cleanup test','0000000000',$4,'active') RETURNING id`,
    [`CLEAN-${suffix}`, `Cleanup test ${suffix}`, suffix, `cleanup-${suffix}@example.invalid`],
  );
  const { rows: [lot] } = await pool.query(
    `INSERT INTO parking_lots (name,address,city,partner_id,capacity,status)
     VALUES ($1,'test','test',$2,10,'active') RETURNING id`,
    [`Cleanup test lot ${suffix}`, partner.id],
  );
  const transactionIds = [];
  const sessionIds = [];
  const imageDirectory = await mkdtemp(path.join(os.tmpdir(), "simulated-anpr-cleanup-"));
  const env = { ...process.env, NODE_ENV: "development", DATABASE_URL: testDatabaseUrl, SIMULATED_ANPR_ASSET_DIR: imageDirectory };

  try {
    for (let index = 1; index <= 50; index++) {
      const { rows: [session] } = await pool.query(
        `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,zone,exit_time,duration,fee,payment_method,status)
         VALUES ($1,'car',$2,'demo',now(),20,10000,'cash','completed') RETURNING id`,
        [`SIM-${suffix}-${index}`, lot.id],
      );
      sessionIds.push(session.id);
      const { rows: [transaction] } = await pool.query(
        `INSERT INTO transactions
           (session_id,lot_id,partner_id,amount,payment_method,status,idempotency_key,provider_payment_id)
         VALUES ($1,$2,$3,10000,'cash','succeeded',$4,$5) RETURNING id`,
        [session.id, lot.id, partner.id, `sim-anpr-session-v1:${index}`, `sim-anpr-session-v1-PAY-${suffix}-${index}`],
      );
      transactionIds.push(transaction.id);
      await pool.query(
        `INSERT INTO lpr_logs (camera_id,lot_id,plate_number,confidence,event_type,image_url,session_id)
         VALUES (1,$1,$2,97,'entry',$3,$4),(2,$1,$2,96,'exit',$5,$4)`,
        [lot.id, `SIM-${suffix}-${index}`, `simulated-anpr/session-${String(index).padStart(2, "0")}-entry.svg`,
          session.id, `simulated-anpr/session-${String(index).padStart(2, "0")}-exit.svg`],
      );
      await pool.query(
        `INSERT INTO payment_webhook_events (provider_event_id,transaction_id,event_type,provider_payment_id,amount)
         VALUES ($1,$2,'payment.succeeded',$3,10000)`,
        [`DEV-DEMO-PAYMENT-EVENT-${transaction.id}`, transaction.id, `sim-anpr-session-v1-PAY-${suffix}-${index}`],
      );
    }
    const { rows: [blockingEvent] } = await pool.query(
      `INSERT INTO lpr_logs (camera_id,lot_id,plate_number,confidence,event_type,image_url,session_id)
       VALUES (4,$1,$2,99,'entry','assets/real-capture.jpg',$3) RETURNING id`,
      [lot.id, `SIM-${suffix}-1`, sessionIds[0]],
    );
    const { rows: [unrelatedSession] } = await pool.query(
      `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status)
       VALUES ($1,'car',$2,'active') RETURNING id`,
      [`KEEP-${suffix}`, lot.id],
    );
    const { rows: [unrelatedTransaction] } = await pool.query(
      `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status,idempotency_key)
       VALUES ($1,$2,$3,500,'cash','pending',$4) RETURNING id`,
      [unrelatedSession.id, lot.id, partner.id, `keep-cleanup-${suffix}`],
    );
    await pool.query(
      `INSERT INTO lpr_logs (camera_id,lot_id,plate_number,confidence,event_type,image_url,session_id)
       VALUES (3,$1,$2,99,'entry','assets/real-capture.jpg',$3)`,
      [lot.id, `KEEP-${suffix}`, unrelatedSession.id],
    );
    await pool.query(
      `INSERT INTO vehicles (plate_number,vehicle_type,owner_name,partner_id)
       VALUES ($1,'car','Keep this master record',$2)`,
      [`SIM-${suffix}-1`, partner.id],
    );
    await writeFile(path.join(imageDirectory, "session-01-entry.svg"), "<svg/>");
    await writeFile(path.join(imageDirectory, "session-50-exit.svg"), "<svg/>");
    await writeFile(path.join(imageDirectory, "session-51-entry.svg"), "<svg/>");
    await writeFile(path.join(imageDirectory, "keep-this.txt"), "unrelated");

    const runCleanup = (args = []) => spawnSync(process.execPath, [cleanupScript, ...args], {
      cwd: process.cwd(), env, encoding: "utf8",
    });
    const blockedExecution = runCleanup(["--execute"]);
    assert.notEqual(blockedExecution.status, 0);
    const blockedSummary = JSON.parse(blockedExecution.stdout);
    assert.equal(blockedSummary.blockers.nonSimulationEventsLinkedToBatchSessions, 1);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM transactions WHERE id = ANY($1::int[])", [transactionIds])).rows[0].count, 50);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM parking_sessions WHERE id = ANY($1::int[])", [sessionIds])).rows[0].count, 50);
    await pool.query("DELETE FROM lpr_logs WHERE id=$1", [blockingEvent.id]);

    const preview = runCleanup();
    assert.equal(preview.status, 0, preview.stderr);
    const previewSummary = JSON.parse(preview.stdout);
    assert.equal(previewSummary.mode, "preview");
    assert.equal(previewSummary.matchedTransactions, 50);
    assert.equal(previewSummary.matchedSessions, 50);
    assert.equal(previewSummary.matchedAnprEvents, 100);
    assert.equal(previewSummary.matchedWebhookEvents, 50);
    assert.equal(previewSummary.matchedImages, 2);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM transactions WHERE id = ANY($1::int[])", [transactionIds])).rows[0].count, 50);

    const execution = runCleanup(["--execute"]);
    assert.equal(execution.status, 0, execution.stderr);
    assert.match(execution.stdout, /Deleted 50 simulated transactions, 50 sessions, 100 ANPR events, 50 webhook events, and 2 images/);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM transactions WHERE id = ANY($1::int[])", [transactionIds])).rows[0].count, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM parking_sessions WHERE id = ANY($1::int[])", [sessionIds])).rows[0].count, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM lpr_logs WHERE session_id = ANY($1::int[])", [sessionIds])).rows[0].count, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM payment_webhook_events WHERE transaction_id = ANY($1::int[])", [transactionIds])).rows[0].count, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM transactions WHERE id = $1", [unrelatedTransaction.id])).rows[0].count, 1);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM parking_sessions WHERE id = $1", [unrelatedSession.id])).rows[0].count, 1);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM lpr_logs WHERE session_id = $1 AND image_url='assets/real-capture.jpg'", [unrelatedSession.id])).rows[0].count, 1);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM vehicles WHERE plate_number = $1", [`SIM-${suffix}-1`])).rows[0].count, 1);
    const remainingFiles = (await readdir(imageDirectory)).sort();
    assert.deepEqual(remainingFiles, ["keep-this.txt", "session-51-entry.svg"]);
  } finally {
    await pool.query("DELETE FROM payment_webhook_events WHERE transaction_id IN (SELECT id FROM transactions WHERE idempotency_key LIKE 'sim-anpr-session-v1:%') AND provider_event_id LIKE 'DEV-DEMO-PAYMENT-EVENT-%'").catch(() => undefined);
    await pool.query("DELETE FROM lpr_logs WHERE session_id IN (SELECT id FROM parking_sessions WHERE lot_id=$1) AND lot_id=$1", [lot.id]).catch(() => undefined);
    await pool.query("DELETE FROM transactions WHERE lot_id=$1", [lot.id]).catch(() => undefined);
    await pool.query("DELETE FROM parking_sessions WHERE lot_id=$1", [lot.id]).catch(() => undefined);
    await pool.query("DELETE FROM vehicles WHERE partner_id=$1", [partner.id]).catch(() => undefined);
    await pool.query("DELETE FROM parking_lots WHERE id=$1", [lot.id]).catch(() => undefined);
    await pool.query("DELETE FROM partners WHERE id=$1", [partner.id]).catch(() => undefined);
    await rm(imageDirectory, { recursive: true, force: true });
  }
});

test.after(async () => {
  await pool.end();
});
