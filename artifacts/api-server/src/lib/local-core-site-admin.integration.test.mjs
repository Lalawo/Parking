import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import test, { after, before } from "node:test";
import pg from "pg";
import { createServer } from "node:net";
import { getApiAccessTestDatabaseUrl } from "./test-db-config.mjs";

const suffix = randomBytes(8).toString("hex");
const portProbe = createServer();
await new Promise((resolve, reject) => {
  portProbe.once("error", reject);
  portProbe.listen(0, "0.0.0.0", resolve);
});
const port = portProbe.address().port;
await new Promise((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()));
const baseUrl = `http://127.0.0.1:${port}`;
const databaseUrl = getApiAccessTestDatabaseUrl();
const pool = new pg.Pool({ connectionString: databaseUrl });
const userIds = [];
const lotIds = [];
const installationIds = [];
const receiptIds = [];
const alertIds = [];
const sessions = [];
let partnerId;
let apiProcess;
let apiOutput = "";
const tokens = {
  first: randomBytes(32).toString("base64url"),
  second: randomBytes(32).toString("base64url"),
  technical: randomBytes(32).toString("base64url"),
};

async function request(token, query = "") {
  const response = await fetch(`${baseUrl}/api/local-core/site-admin/operations${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: response.status, body: await response.json() };
}

async function createLotAdmin(name, lotId, token) {
  const { rows: [user] } = await pool.query(
    `INSERT INTO users (name,email,password_hash,role,status,parking_lot_id)
     VALUES ($1,$2,'integration-test-only','lot_admin','active',$3) RETURNING id`,
    [name, `${name.replaceAll(" ", "-").toLowerCase()}-${suffix}@example.invalid`, lotId],
  );
  userIds.push(user.id);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await pool.query(
    "INSERT INTO auth_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now() + interval '1 hour')",
    [tokenHash, user.id],
  );
  sessions.push(tokenHash);
}

before(async () => {
  apiProcess = spawn(process.execPath, ["--enable-source-maps", "./dist/index.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: "development", PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  apiProcess.stdout.on("data", (chunk) => { apiOutput = (apiOutput + chunk.toString()).slice(-5000); });
  apiProcess.stderr.on("data", (chunk) => { apiOutput = (apiOutput + chunk.toString()).slice(-5000); });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (apiProcess.exitCode !== null) break;
    try {
      if ((await fetch(`${baseUrl}/api/healthz`)).ok) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error(`Local API did not start for the Site Admin Local Core test.\n${apiOutput}`);

  const { rows: [partner] } = await pool.query(
    `INSERT INTO partners (partner_code,company_name,tax_code,address,city,contact_person,phone,email,status)
     VALUES ($1,$2,$3,'test-only','Hà Nội','test','0900000000',$4,'active') RETURNING id`,
    [`HTTP-LOCAL-SCOPE-${suffix}`, `Local scope ${suffix}`, `TAX-${suffix}`, `local-${suffix}@example.invalid`],
  );
  partnerId = partner.id;
  for (const label of ["first", "second"]) {
    const { rows: [lot] } = await pool.query(
      `INSERT INTO parking_lots (name,address,city,partner_id,capacity,status)
       VALUES ($1,'test-only','Hà Nội',$2,10,'active') RETURNING id`,
      [`HTTP Local Core ${label} ${suffix}`, partnerId],
    );
    lotIds.push(lot.id);
    const { rows: [installation] } = await pool.query(
      `INSERT INTO local_installations (lot_id,name,software_version,last_heartbeat_at,last_sync_at,offline_access_mode)
       VALUES ($1,$2,'2.4.0',now(),now(),'cached_valid_passes') RETURNING id`,
      [lot.id, `HTTP Local Core ${label} ${suffix}`],
    );
    installationIds.push(installation.id);
    const eventId = `HTTP-LOCAL-SYNC-${label}-${suffix}`;
    receiptIds.push(eventId);
    await pool.query(
      `INSERT INTO local_sync_receipts (event_id,event_type,local_session_id,payload_hash,lot_id,status,reason)
       VALUES ($1,'vehicle_entry',$2,'test-hash',$3,'failed',$4)`,
      [eventId, `session-${label}-${suffix}`, lot.id, `failure-${label}`],
    );
  }
  const { rows: [alert] } = await pool.query(
    `INSERT INTO alerts (lot_id,local_installation_id,partner_id,alert_type,severity,message,status,resolved_at)
     VALUES ($1,$2,$3,'local_core_heartbeat_missed','high','Test heartbeat outage','resolved',now())
     RETURNING id`,
    [lotIds[0], installationIds[0], partnerId],
  );
  alertIds.push(alert.id);
  await createLotAdmin(`HTTP Lot Admin One ${suffix}`, lotIds[0], tokens.first);
  await createLotAdmin(`HTTP Lot Admin Two ${suffix}`, lotIds[1], tokens.second);
  const { rows: [technical] } = await pool.query(
    `INSERT INTO users (name,email,password_hash,role,status)
     VALUES ($1,$2,'integration-test-only','technical_admin','active') RETURNING id`,
    [`HTTP Technical ${suffix}`, `technical-${suffix}@example.invalid`],
  );
  userIds.push(technical.id);
  const technicalHash = createHash("sha256").update(tokens.technical).digest("hex");
  await pool.query(
    "INSERT INTO auth_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now() + interval '1 hour')",
    [technicalHash, technical.id],
  );
  sessions.push(technicalHash);
});

after(async () => {
  if (apiProcess && apiProcess.exitCode === null) {
    const exited = new Promise((resolve) => apiProcess.once("exit", resolve));
    apiProcess.kill("SIGTERM");
    await exited;
  }
  try {
    if (alertIds.length) await pool.query("DELETE FROM alerts WHERE id = ANY($1::int[])", [alertIds]);
    if (receiptIds.length) await pool.query("DELETE FROM local_sync_receipts WHERE event_id = ANY($1::text[])", [receiptIds]);
    if (installationIds.length) await pool.query("DELETE FROM local_installations WHERE id = ANY($1::int[])", [installationIds]);
    if (userIds.length) {
      await pool.query("DELETE FROM auth_sessions WHERE user_id = ANY($1::int[])", [userIds]);
      await pool.query("DELETE FROM api_audit_logs WHERE actor_user_id = ANY($1::int[])", [userIds]);
    }
    if (lotIds.length) {
      await pool.query("DELETE FROM users WHERE parking_lot_id = ANY($1::int[])", [lotIds]);
      await pool.query("DELETE FROM parking_lots WHERE id = ANY($1::int[])", [lotIds]);
    }
    if (partnerId) await pool.query("DELETE FROM partners WHERE id = $1", [partnerId]);
    if (userIds.length) await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [userIds]);
  } finally {
    await pool.end();
  }
});

test("Site Admin Local Core data is limited to the assigned parking lot", async () => {
  const first = await request(tokens.first);
  assert.equal(first.status, 200, `${JSON.stringify(first.body)}; API: ${apiOutput}`);
  assert.equal(first.body.lotId, lotIds[0], "query parameters cannot switch the Site Admin's lot");
  assert.equal(first.body.installation.id, installationIds[0]);
  assert.equal(first.body.installation.eligiblePassCount, 0);
  assert.deepEqual(first.body.syncErrors.map((item) => item.eventId), [receiptIds[0]]);
  assert.deepEqual(first.body.transitionEvents.map((item) => item.eventType).sort(), ["offline", "recovered"]);
  const crossLotRequest = await request(tokens.first, `?lotId=${lotIds[1]}`);
  assert.equal(crossLotRequest.status, 403, "a Site Admin cannot override the assigned lot in the query");

  const second = await request(tokens.second);
  assert.equal(second.status, 200);
  assert.equal(second.body.lotId, lotIds[1]);
  assert.deepEqual(second.body.syncErrors.map((item) => item.eventId), [receiptIds[1]]);
  assert.equal(second.body.transitionEvents.length, 0);

  const technical = await request(tokens.technical);
  assert.equal(technical.status, 403, "technical accounts do not receive this Site Admin endpoint");
});
