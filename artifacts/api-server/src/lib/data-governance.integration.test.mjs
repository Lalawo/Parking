import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import { spawn } from "node:child_process";
import pg from "pg";
import { getApiAccessTestDatabaseUrl } from "./test-db-config.mjs";

const databaseUrl = getApiAccessTestDatabaseUrl();
const suffix = randomBytes(8).toString("hex");
const port = 33000 + (randomBytes(2).readUInt16BE(0) % 20000);
const baseUrl = `http://127.0.0.1:${port}`;
const pool = new pg.Pool({ connectionString: databaseUrl });
let server;
let serverOutput = "";
const testPassword = `Governance-${randomBytes(20).toString("hex")}`;
function passwordHash(password) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:v1:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

server = spawn(process.execPath, ["--enable-source-maps", "./dist/index.mjs"], {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: "development", PORT: String(port), REPLIT_DEPLOYMENT: undefined },
  stdio: ["ignore", "pipe", "pipe"],
});
server.stdout.on("data", (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-4000); });
server.stderr.on("data", (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-4000); });
let ready = false;
for (let attempt = 0; attempt < 80; attempt++) {
  try { if ((await fetch(`${baseUrl}/api/healthz`)).ok) { ready = true; break; } } catch {}
  await new Promise((resolve) => setTimeout(resolve, 100));
}
if (!ready) { server.kill("SIGTERM"); throw new Error(`Test API did not start: ${serverOutput}`); }

async function request(path, { token, method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => null);
  return { status: response.status, body: payload };
}
async function makeUser(role) {
  const email = `data-gov-${role}-${randomBytes(5).toString("hex")}-${suffix}@example.invalid`;
  const { rows: [user] } = await pool.query(
    "INSERT INTO users (name,email,password_hash,role,status) VALUES ($1,$2,$3,$4,'active') RETURNING id",
    [`Governance test ${role}`, email, passwordHash(testPassword), role],
  );
  return { id: user.id, email };
}
async function login(user) {
  const result = await request("/auth/login", { method: "POST", body: { email: user.email, password: testPassword } });
  assert.equal(result.status, 200, `login failed: ${JSON.stringify(result.body)}`);
  return result.body.token;
}

test("retention deletion requires preview, exact confirmation, legal-hold check, and a different reviewer; restore test stays in Development", async (t) => {
  let admin, reviewer, staff;
  let adminToken, reviewerToken, staffToken;
  let deviceLogId;
  let oldPolicy = null;
  await t.after(async () => {
    const ids = [admin?.id, reviewer?.id, staff?.id].filter(Boolean);
    if (ids.length) {
      await pool.query("DELETE FROM data_governance_requests WHERE requested_by=ANY($1::int[]) OR reviewed_by=ANY($1::int[])", [ids]);
      await pool.query("DELETE FROM data_legal_holds WHERE created_by=ANY($1::int[]) OR released_by=ANY($1::int[])", [ids]);
      await pool.query("DELETE FROM backup_verification_runs WHERE performed_by=ANY($1::int[])", [ids]);
      await pool.query("DELETE FROM system_logs WHERE user_id=ANY($1::int[])", [ids]);
      await pool.query("DELETE FROM users WHERE id=ANY($1::int[])", [ids]);
    }
    if (deviceLogId) await pool.query("DELETE FROM device_logs WHERE id=$1", [deviceLogId]);
    if (oldPolicy) await pool.query("UPDATE data_retention_policies SET retention_days=$1,enabled=$2,updated_by=$3,updated_at=$4 WHERE data_type='device_logs'", [oldPolicy.retention_days, oldPolicy.enabled, oldPolicy.updated_by, oldPolicy.updated_at]);
    else await pool.query("DELETE FROM data_retention_policies WHERE data_type='device_logs'");
    if (server.exitCode === null) { server.kill("SIGTERM"); await new Promise((resolve) => server.once("exit", resolve)); }
    await pool.end();
  });

  admin = await makeUser("super_admin");
  reviewer = await makeUser("super_admin");
  staff = await makeUser("staff");
  adminToken = await login(admin);
  reviewerToken = await login(reviewer);
  staffToken = await login(staff);
  oldPolicy = (await pool.query("SELECT * FROM data_retention_policies WHERE data_type='device_logs'")).rows[0] ?? null;
  assert.equal((await request("/platform-admin/data-governance", { token: staffToken })).status, 403);
  await request("/platform-admin/data-governance/retention/device_logs", {
    token: adminToken, method: "PUT", body: { retentionDays: 30, enabled: true },
  }).then((result) => assert.equal(result.status, 200));
  const inserted = await pool.query(
    "INSERT INTO device_logs (device_id,event_type,message,created_at) VALUES (999,'retention-test','old row',$1) RETURNING id",
    [new Date(Date.now() - 90 * 86_400_000)],
  );
  deviceLogId = inserted.rows[0].id;
  const hold = await request("/platform-admin/data-governance/legal-holds", {
    token: adminToken, method: "POST", body: { dataType: "device_logs", reason: "Preserve this test record for legal review" },
  });
  assert.equal(hold.status, 201);
  const cutoffAt = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const blocked = await request("/platform-admin/data-governance/requests/preview", {
    token: adminToken, method: "POST", body: { action: "delete", dataType: "device_logs", cutoffAt, reason: "Retention test after legal hold" },
  });
  assert.equal(blocked.status, 409, "legal hold blocks a preview");
  assert.equal((await request(`/platform-admin/data-governance/legal-holds/${hold.body.id}/release`, {
    token: adminToken, method: "POST", body: { reason: "Investigation completed and hold may end" },
  })).status, 200);
  const preview = await request("/platform-admin/data-governance/requests/preview", {
    token: adminToken, method: "POST", body: { action: "delete", dataType: "device_logs", cutoffAt, reason: "Retention test after hold release" },
  });
  assert.equal(preview.status, 201);
  assert.equal(preview.body.count, 1);
  const confirmed = await request(`/platform-admin/data-governance/requests/${preview.body.requestId}/confirm`, {
    token: adminToken, method: "POST", body: { confirmationPhrase: preview.body.confirmationPhrase },
  });
  assert.equal(confirmed.body.status, "pending_review");
  assert.equal((await request(`/platform-admin/data-governance/requests/${preview.body.requestId}/review`, {
    token: adminToken, method: "POST", body: { decision: "approve", reason: "I approve this retention deletion" },
  })).status, 409, "requester cannot self-approve");
  const approved = await request(`/platform-admin/data-governance/requests/${preview.body.requestId}/review`, {
    token: reviewerToken, method: "POST", body: { decision: "approve", reason: "Second administrator approved deletion" },
  });
  assert.equal(approved.status, 200, `${JSON.stringify(approved.body)}\n${serverOutput}`);
  assert.equal(approved.body.status, "executed");
  assert.equal((await pool.query("SELECT id FROM device_logs WHERE id=$1", [deviceLogId])).rows.length, 0);
  const restorePreview = await request("/platform-admin/data-governance/requests/preview", {
    token: adminToken, method: "POST", body: { action: "restore_test", dataType: "system_logs", reason: "Verify development restore path" },
  });
  assert.equal(restorePreview.status, 201);
  await request(`/platform-admin/data-governance/requests/${restorePreview.body.requestId}/confirm`, {
    token: adminToken, method: "POST", body: { confirmationPhrase: restorePreview.body.confirmationPhrase },
  }).then((result) => assert.equal(result.body.status, "pending_review"));
  const restore = await request(`/platform-admin/data-governance/requests/${restorePreview.body.requestId}/review`, {
    token: reviewerToken, method: "POST", body: { decision: "approve", reason: "Approved Development restore test" },
  });
  assert.equal(restore.status, 200, `${JSON.stringify(restore.body)}\n${serverOutput}`);
  assert.equal(restore.body.status, "executed");
  assert.match(restore.body.resultSummary, /Development temporary-table restore passed/);
  const { rows: audit } = await pool.query(
    "SELECT details FROM system_logs WHERE action='data_governance.delete_executed' AND entity_id=$1",
    [preview.body.requestId],
  );
  assert.match(audit[0]?.details ?? "", /Second administrator approved deletion/);
});
