import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import test from "node:test";
import pg from "pg";
import { getApiAccessTestDatabaseUrl } from "./test-db-config.mjs";

const testDatabaseUrl = getApiAccessTestDatabaseUrl();
const pool = new pg.Pool({ connectionString: testDatabaseUrl });
const suffix = randomBytes(8).toString("hex");
const partnerCode = `DIAG-${suffix}`;
const lotName = `Clock diagnostics ${suffix}`;
const otherLotName = `Clock diagnostics other lot ${suffix}`;
const userEmail = `clock-diagnostics-${suffix}@example.invalid`;
const syncToken = randomBytes(32).toString("hex");
const sessionToken = randomBytes(32).toString("base64url");
const sessionHash = createHash("sha256").update(sessionToken).digest("hex");
const reasonCodes = ["cloud_health_failed", "cloud_time_unavailable"];
let apiProcess;
let apiOutput = "";
let baseUrl;

async function findAvailablePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    await new Promise((resolve) => server.close(resolve));
    throw new Error("Could not reserve a local API test port.");
  }
  const port = address.port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function startApi() {
  const port = await findAvailablePort();
  baseUrl = `http://127.0.0.1:${port}`;
  apiProcess = spawn(process.execPath, ["--enable-source-maps", "./dist/index.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DATABASE_URL: testDatabaseUrl,
      NODE_ENV: "development",
      PORT: String(port),
      LOCAL_CORE_SYNC_TOKEN: syncToken,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  apiProcess.stdout.on("data", (chunk) => { apiOutput = (apiOutput + chunk.toString()).slice(-6000); });
  apiProcess.stderr.on("data", (chunk) => { apiOutput = (apiOutput + chunk.toString()).slice(-6000); });

  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (apiProcess.exitCode !== null) break;
    try {
      const response = await fetch(`${baseUrl}/api/healthz`);
      if (response.ok) return;
    } catch { /* Wait for the test API to bind. */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Local API did not start for the diagnostics test.\n${apiOutput}`);
}

async function stopApi() {
  if (!apiProcess || apiProcess.exitCode !== null) return;
  const exited = new Promise((resolve) => apiProcess.once("exit", resolve));
  apiProcess.kill("SIGTERM");
  let timeoutId;
  const timeout = new Promise((resolve) => { timeoutId = setTimeout(() => resolve("timeout"), 3000); });
  const result = await Promise.race([exited.then(() => "exit"), timeout]);
  clearTimeout(timeoutId);
  if (result === "timeout") {
    apiProcess.kill("SIGKILL");
    await exited;
  }
}

async function request(path, { token, method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let parsedBody;
  try { parsedBody = JSON.parse(text); } catch { parsedBody = text || null; }
  return { status: response.status, body: parsedBody };
}

function assertStatus(response, expected, context) {
  assert.equal(
    response.status,
    expected,
    `${context}; response=${JSON.stringify(response.body)}${response.status >= 500 ? `; server=${apiOutput}` : ""}`,
  );
}

async function createFixture() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: [partner] } = await client.query(
      `INSERT INTO partners
         (partner_code,company_name,tax_code,address,city,contact_person,phone,email,status)
       VALUES ($1,$2,$3,'test-only','test','API diagnostics test','0000000000',$4,'active')
       RETURNING id`,
      [partnerCode, `Diagnostics test ${suffix}`, `D${suffix}`, `diagnostics-${suffix}@example.invalid`],
    );
    const { rows: [lot] } = await client.query(
      `INSERT INTO parking_lots (name,address,city,partner_id,capacity,status)
       VALUES ($1,'test-only','test',$2,1,'active') RETURNING id`,
      [lotName, partner.id],
    );
    const { rows: [otherLot] } = await client.query(
      `INSERT INTO parking_lots (name,address,city,partner_id,capacity,status)
       VALUES ($1,'test-only','test',$2,1,'active') RETURNING id`,
      [otherLotName, partner.id],
    );
    const { rows: [matchingPass] } = await client.query(
      `INSERT INTO tickets (ticket_number,lot_id,partner_id,plate_number,ticket_type)
       VALUES ($1,$2,$3,'MATCHPASS','monthly') RETURNING id`,
      [`DIAG-MATCH-${suffix}`, lot.id, partner.id],
    );
    const { rows: [otherLotPass] } = await client.query(
      `INSERT INTO tickets (ticket_number,lot_id,partner_id,plate_number,ticket_type)
       VALUES ($1,$2,$3,'OTHERPASS','monthly') RETURNING id`,
      [`DIAG-OTHER-${suffix}`, otherLot.id, partner.id],
    );
    const { rows: [installation] } = await client.query(
      "INSERT INTO local_installations (lot_id,name) VALUES ($1,$2) RETURNING id",
      [lot.id, `Diagnostic test ${suffix}`],
    );
    const { rows: [user] } = await client.query(
      `INSERT INTO users (name,email,password_hash,role,status,partner_id,parking_lot_id)
       VALUES ($1,$2,'test-session-only','technical_admin','active',$3,$4) RETURNING id`,
      [`Diagnostics technician ${suffix}`, userEmail, partner.id, lot.id],
    );
    await client.query(
      "INSERT INTO user_local_installations (user_id,installation_id) VALUES ($1,$2)",
      [user.id, installation.id],
    );
    await client.query(
      "INSERT INTO auth_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now() + interval '1 hour')",
      [sessionHash, user.id],
    );
    await client.query("COMMIT");
    return {
      lotId: lot.id,
      installationId: installation.id,
      userId: user.id,
      matchingPassId: matchingPass.id,
      otherLotPassId: otherLotPass.id,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function cleanupFixture() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `DELETE FROM api_audit_logs
       WHERE actor_user_id IN (SELECT id FROM users WHERE email=$1)`,
      [userEmail],
    );
    await client.query("DELETE FROM auth_sessions WHERE token_hash=$1", [sessionHash]);
    await client.query(
      "DELETE FROM local_access_events WHERE lot_id IN (SELECT id FROM parking_lots WHERE name = ANY($1::text[]))",
      [[lotName, otherLotName]],
    );
    await client.query(
      "DELETE FROM local_sync_receipts WHERE lot_id IN (SELECT id FROM parking_lots WHERE name = ANY($1::text[]))",
      [[lotName, otherLotName]],
    );
    await client.query(
      `DELETE FROM local_core_diagnostic_history
       WHERE installation_id IN (SELECT id FROM local_installations WHERE lot_id IN
         (SELECT id FROM parking_lots WHERE name=$1))`,
      [lotName],
    );
    await client.query(
      `DELETE FROM local_core_diagnostics
       WHERE installation_id IN (SELECT id FROM local_installations WHERE lot_id IN
         (SELECT id FROM parking_lots WHERE name=$1))`,
      [lotName],
    );
    await client.query("DELETE FROM users WHERE email=$1", [userEmail]);
    await client.query(
      "DELETE FROM tickets WHERE lot_id IN (SELECT id FROM parking_lots WHERE name = ANY($1::text[]))",
      [[lotName, otherLotName]],
    );
    await client.query("DELETE FROM local_installations WHERE lot_id IN (SELECT id FROM parking_lots WHERE name=$1)", [lotName]);
    await client.query("DELETE FROM parking_lots WHERE name = ANY($1::text[])", [[lotName, otherLotName]]);
    await client.query("DELETE FROM partners WHERE partner_code=$1", [partnerCode]);
    const { rows: [remaining] } = await client.query(
      `SELECT
         (SELECT count(*) FROM partners WHERE partner_code=$1) AS partners,
         (SELECT count(*) FROM parking_lots WHERE name=$2) AS lots,
         (SELECT count(*) FROM users WHERE email=$3) AS users,
         (SELECT count(*) FROM local_installations WHERE name=$4) AS installations,
         (SELECT count(*) FROM auth_sessions WHERE token_hash=$5) AS sessions`,
      [partnerCode, lotName, userEmail, `Diagnostic test ${suffix}`, sessionHash],
    );
    assert.deepEqual(
      Object.values(remaining).map(Number),
      [0, 0, 0, 0, 0],
      "the diagnostics test removes all of its fixture rows",
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

test("clock unavailable reason codes persist in current and historical diagnostics", { timeout: 60_000 }, async (t) => {
  t.after(async () => {
    try {
      await stopApi();
      await cleanupFixture();
    } finally {
      await pool.end();
    }
  });

  const { lotId, installationId, matchingPassId, otherLotPassId } = await createFixture();
  await startApi();

  const malformedJsonFragment = `{"submittedFragment":"must-not-leak-${suffix}",`;
  for (const endpoint of ["diagnostics", "heartbeat"]) {
    const malformedJsonResponse = await fetch(`${baseUrl}/api/local-core/sync/${endpoint}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${syncToken}`, "Content-Type": "application/json" },
      body: malformedJsonFragment,
    });
    assert.equal(malformedJsonResponse.status, 400);
    assert.equal(malformedJsonResponse.headers.get("content-type")?.includes("application/json"), true);
    const responseText = await malformedJsonResponse.text();
    assert.equal(responseText, JSON.stringify({ error: "Invalid JSON request body.", code: "INVALID_JSON" }));
    assert.equal(responseText.includes(malformedJsonFragment), false);
    assert.equal(responseText.includes("SyntaxError"), false);
    assert.equal(responseText.includes("Unexpected"), false);
  }

  const otherApiMalformedJson = await fetch(`${baseUrl}/api/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: malformedJsonFragment,
  });
  assert.equal(otherApiMalformedJson.status, 400);
  assert.equal(otherApiMalformedJson.headers.get("content-type")?.includes("text/html"), true,
    "non-Local Core parser errors keep the existing Express response");
  assert.notEqual(await otherApiMalformedJson.text(), JSON.stringify({
    error: "Invalid JSON request body.", code: "INVALID_JSON",
  }));

  const nestedBatchField = `privateField-${suffix}`;
  const nestedBatchValue = `privateValue-${suffix}`;
  const malformedNestedBatch = await request("/local-core/sync/batch", {
    method: "POST",
    token: syncToken,
    body: {
      events: [{
        eventId: `batch-event-${suffix}`,
        eventType: "vehicle_entry",
        localSessionId: `local-session-${suffix}`,
        lotId,
        plateNumber: "BATCH-TEST",
        occurredAt: new Date().toISOString(),
        [nestedBatchField]: { value: nestedBatchValue },
      }],
    },
  });
  assertStatus(malformedNestedBatch, 400, "malformed nested Local Core batch event is rejected");
  assert.deepEqual(malformedNestedBatch.body, {
    error: "Batch chứa dữ liệu sự kiện không hợp lệ.",
    code: "INVALID_SYNC_BATCH",
  });
  assert.equal(JSON.stringify(malformedNestedBatch.body).includes(nestedBatchField), false,
    "batch validation does not expose unknown nested field names");
  assert.equal(JSON.stringify(malformedNestedBatch.body).includes(nestedBatchValue), false,
    "batch validation does not expose submitted nested values");

  const credentialAccessBatch = (eventId, passId) => ({
    events: [{
      eventId,
      eventType: "credential_access",
      localSessionId: eventId,
      lotId,
      passId,
      occurredAt: new Date().toISOString(),
      laneKey: `${lotId}:exit:1`,
      credentialFingerprint: "a".repeat(64),
      decision: "allow",
      decisionReason: "Pass is active",
    }],
  });
  const matchingPassEventId = `matching-pass-${suffix}`;
  const matchingPassResponse = await request("/local-core/sync/batch", {
    method: "POST",
    token: syncToken,
    body: credentialAccessBatch(matchingPassEventId, matchingPassId),
  });
  assertStatus(matchingPassResponse, 200, "matching lot/pass credential event is accepted");
  assert.equal(matchingPassResponse.body.acknowledgements[0].status, "accepted");
  const { rows: [matchingPassHistory] } = await pool.query(
    "SELECT lot_id,pass_id FROM local_access_events WHERE event_id=$1",
    [matchingPassEventId],
  );
  assert.deepEqual(
    { lotId: matchingPassHistory.lot_id, passId: matchingPassHistory.pass_id },
    { lotId, passId: matchingPassId },
    "matching credential decisions preserve the pass-to-lot relationship",
  );

  const mismatchedPassEventId = `mismatched-pass-${suffix}`;
  const mismatchedPassResponse = await request("/local-core/sync/batch", {
    method: "POST",
    token: syncToken,
    body: credentialAccessBatch(mismatchedPassEventId, otherLotPassId),
  });
  assertStatus(mismatchedPassResponse, 200, "cross-lot credential event is safely recorded as a conflict");
  assert.deepEqual(mismatchedPassResponse.body.acknowledgements[0], {
    eventId: mismatchedPassEventId,
    status: "conflict",
    reason: "Thẻ/vé không thuộc bãi xe của sự kiện.",
  });
  const { rows: [mismatchedPassHistory] } = await pool.query(
    "SELECT count(*)::int AS count FROM local_access_events WHERE event_id=$1",
    [mismatchedPassEventId],
  );
  assert.equal(mismatchedPassHistory.count, 0, "a pass from another lot is never written to access history");
  const { rows: [mismatchedPassReceipt] } = await pool.query(
    "SELECT status,reason FROM local_sync_receipts WHERE event_id=$1",
    [mismatchedPassEventId],
  );
  assert.deepEqual(mismatchedPassReceipt, {
    status: "conflict",
    reason: "Thẻ/vé không thuộc bãi xe của sự kiện.",
  }, "the safe conflict is retained for idempotent sync retries");

  const checkedAt = new Date().toISOString();
  const makeReport = (unavailableReason, timestamp = new Date().toISOString()) => ({
    lotId,
    agentReportedAt: timestamp,
    checks: {
      dns: { status: "ok", checkedAt: timestamp, durationMs: 12 },
      clock: { status: "unavailable", checkedAt: timestamp, durationMs: 18, unavailableReason },
      resources: { status: "ok", checkedAt: timestamp, durationMs: 1 },
      adapters: { status: "ok", checkedAt: timestamp, durationMs: 4, items: [] },
    },
  });

  const rejectedInputValue = `private-diagnostic-value-${suffix}`;
  const rejectedBeforeFirstSuccess = makeReport("cloud_time_unavailable");
  rejectedBeforeFirstSuccess.checks.resources.cpuPercent = rejectedInputValue;
  const firstRejectedResponse = await request("/local-core/sync/diagnostics", {
    method: "POST",
    token: syncToken,
    body: rejectedBeforeFirstSuccess,
  });
  assertStatus(firstRejectedResponse, 400, "invalid first diagnostics report is rejected");
  const initialDiagnostics = await request("/local-core/installations/diagnostics", { token: sessionToken });
  assertStatus(initialDiagnostics, 200, "technician reads rejection before any valid diagnostic report");
  assert.equal(initialDiagnostics.body[0].checks, null, "rejected input does not create a diagnostic report");
  assert.deepEqual({
    field: initialDiagnostics.body[0].diagnosticRejection.field,
    reason: initialDiagnostics.body[0].diagnosticRejection.reason,
  }, {
    field: "checks.resources.cpuPercent",
    reason: "has the wrong data type",
  });
  assert.equal(JSON.stringify(initialDiagnostics.body).includes(rejectedInputValue), false,
    "rejected field values are not stored or returned");

  for (const reasonCode of reasonCodes) {
    const response = await request("/local-core/sync/diagnostics", {
      method: "POST",
      token: syncToken,
      body: makeReport(reasonCode, new Date(Date.parse(checkedAt) + reasonCodes.indexOf(reasonCode)).toISOString()),
    });
    assertStatus(response, 200, `sync accepts ${reasonCode}`);
  }

  const current = await request("/local-core/installations/diagnostics", { token: sessionToken });
  assertStatus(current, 200, "technician reads current diagnostics");
  assert.equal(current.body.length, 1);
  assert.equal(current.body[0].installationId, installationId);
  assert.equal(current.body[0].checks.clock.unavailableReason, "cloud_time_unavailable");
  assert.equal(current.body[0].checks.clock.status, "unavailable");
  assert.equal(current.body[0].diagnosticRejection, null,
    "the first successful report clears a rejection received before any valid report");

  const history = await request(
    `/local-core/installations/${installationId}/diagnostics/history?limit=20`,
    { token: sessionToken },
  );
  assertStatus(history, 200, "technician reads diagnostic history");
  assert.deepEqual(
    new Set(history.body.map((record) => record.checks.clock.unavailableReason)),
    new Set(reasonCodes),
    "history retains both accepted reason codes",
  );
  assert.equal(history.body.length, 2, "each accepted report adds one history row");

  const rawErrorText = `unrecognized cloud failure ${suffix}`;
  const rejected = await request("/local-core/sync/diagnostics", {
    method: "POST",
    token: syncToken,
    body: makeReport(rawErrorText, new Date(Date.now() + 10).toISOString()),
  });
  assertStatus(rejected, 400, "unknown clock reason code is rejected");
  assert.equal(JSON.stringify(rejected.body).includes(rawErrorText), false, "error response does not echo raw details");

  const malformedClockReport = makeReport("cloud_time_unavailable", new Date(Date.now() + 15).toISOString());
  const malformedClockValue = "sensitive-clock-input";
  malformedClockReport.checks.clock.checkedAt = malformedClockValue;
  const malformedClockResponse = await request("/local-core/sync/diagnostics", {
    method: "POST", token: syncToken, body: malformedClockReport,
  });
  assertStatus(malformedClockResponse, 400, "malformed clock timestamp is rejected");
  assert.equal(malformedClockResponse.body.details?.[0]?.field, "checks.clock.checkedAt");
  assert.equal(JSON.stringify(malformedClockResponse.body).includes(malformedClockValue), false,
    "clock validation errors identify the field without echoing its value");

  const invalidResourceReport = makeReport("cloud_time_unavailable", new Date(Date.now() + 16).toISOString());
  invalidResourceReport.checks.resources.durationMs = -1;
  const invalidResourceResponse = await request("/local-core/sync/diagnostics", {
    method: "POST", token: syncToken, body: invalidResourceReport,
  });
  assertStatus(invalidResourceResponse, 400, "invalid resource duration is rejected");
  assert.equal(invalidResourceResponse.body.details?.[0]?.field, "checks.resources.durationMs");

  const malformedAdapterReport = makeReport("cloud_time_unavailable", new Date(Date.now() + 18).toISOString());
  const malformedAdapterValue = "sensitive-adapter-state";
  malformedAdapterReport.checks.adapters.items = [
    { name: "Adapter 1", state: malformedAdapterValue },
  ];
  const malformedAdapterResponse = await request("/local-core/sync/diagnostics", {
    method: "POST",
    token: syncToken,
    body: malformedAdapterReport,
  });
  assertStatus(malformedAdapterResponse, 400, "malformed adapter item is rejected");
  assert.equal(malformedAdapterResponse.body.details?.[0]?.field, "checks.adapters.items[0].state");
  assert.equal(JSON.stringify(malformedAdapterResponse.body).includes(malformedAdapterValue), false,
    "adapter validation errors identify the field without echoing its value");

  for (const [index, checkName] of ["dns", "clock", "resources", "adapters"].entries()) {
    const timestamp = new Date(Date.now() + 20 + index).toISOString();
    const unsupportedReport = makeReport("cloud_time_unavailable", timestamp);
    unsupportedReport.checks[checkName].unexpectedField = "must-not-be-stored";
    const unsupportedResponse = await request("/local-core/sync/diagnostics", {
      method: "POST",
      token: syncToken,
      body: unsupportedReport,
    });
    assertStatus(unsupportedResponse, 400, `unknown field on ${checkName} check is rejected`);
  }

  const nestedUnsupportedReport = makeReport("cloud_time_unavailable", new Date(Date.now() + 30).toISOString());
  nestedUnsupportedReport.checks.adapters.items = [
    { name: "Adapter 1", state: "connected", unexpectedField: "must-not-be-stored" },
  ];
  const nestedUnsupportedResponse = await request("/local-core/sync/diagnostics", {
    method: "POST",
    token: syncToken,
    body: nestedUnsupportedReport,
  });
  assertStatus(nestedUnsupportedResponse, 400, "unknown field on an adapter item is rejected");
  assert.equal(nestedUnsupportedResponse.body.details?.[0]?.field, "checks.adapters.items[0]");

  const hostileUnknownKey = `hostile-field-${suffix}`;
  const hostileUnknownValue = `hostile-value-${suffix}`;
  const hostileUnknownReport = makeReport("cloud_time_unavailable", new Date(Date.now() + 31).toISOString());
  hostileUnknownReport.checks.adapters.items = [
    { name: "Adapter 1", state: "connected", [hostileUnknownKey]: hostileUnknownValue },
  ];
  const hostileUnknownResponse = await request("/local-core/sync/diagnostics", {
    method: "POST",
    token: syncToken,
    body: hostileUnknownReport,
  });
  assertStatus(hostileUnknownResponse, 400, "hostile unknown adapter field is rejected");
  assert.equal(hostileUnknownResponse.body.details?.[0]?.field, "checks.adapters.items[0]",
    "unknown keys are reported at their safe parent path");
  assert.equal(JSON.stringify(hostileUnknownResponse.body).includes(hostileUnknownKey), false,
    "error response does not echo an attacker-controlled field name");
  assert.equal(JSON.stringify(hostileUnknownResponse.body).includes(hostileUnknownValue), false,
    "error response does not echo an attacker-controlled field value");

  const currentAfterRejectedReport = await request("/local-core/installations/diagnostics", { token: sessionToken });
  assertStatus(currentAfterRejectedReport, 200, "technician rereads current diagnostics after rejection");
  assert.equal(currentAfterRejectedReport.body[0].checks.clock.unavailableReason, "cloud_time_unavailable");
  assert.deepEqual(currentAfterRejectedReport.body[0].diagnosticRejection && {
    field: currentAfterRejectedReport.body[0].diagnosticRejection.field,
    reason: currentAfterRejectedReport.body[0].diagnosticRejection.reason,
  }, {
    field: "checks.adapters.items[0]",
    reason: "contains unsupported fields",
  }, "latest rejection exposes only its safe field and correction reason");
  assert.equal(typeof currentAfterRejectedReport.body[0].diagnosticRejection.rejectedAt, "string");
  assert.equal(
    currentAfterRejectedReport.body[0].agentReportedAt,
    new Date(Date.parse(checkedAt) + 1).toISOString(),
    "rejected reports do not replace current diagnostics",
  );
  assert.equal(JSON.stringify(currentAfterRejectedReport.body).includes(rawErrorText), false);
  const historyAfterRejectedReport = await request(
    `/local-core/installations/${installationId}/diagnostics/history?limit=20`,
    { token: sessionToken },
  );
  assertStatus(historyAfterRejectedReport, 200, "technician rereads history after rejection");
  assert.equal(historyAfterRejectedReport.body.length, 2, "invalid report does not create a history record");
  assert.equal(JSON.stringify(historyAfterRejectedReport.body).includes(rawErrorText), false);
  assert.equal(JSON.stringify(currentAfterRejectedReport.body).includes(hostileUnknownKey), false,
    "rejected input keys and values are never returned to the UI");
  assert.equal(JSON.stringify(currentAfterRejectedReport.body).includes(hostileUnknownValue), false,
    "rejected input values are never returned to the UI");

  const laterAcceptedResponse = await request("/local-core/sync/diagnostics", {
    method: "POST",
    token: syncToken,
    body: makeReport("cloud_time_unavailable", new Date(Date.now() + 40).toISOString()),
  });
  assertStatus(laterAcceptedResponse, 200, "a later valid diagnostics report is accepted");
  const currentAfterAcceptedReport = await request("/local-core/installations/diagnostics", { token: sessionToken });
  assertStatus(currentAfterAcceptedReport, 200, "technician rereads diagnostics after a valid report");
  assert.equal(currentAfterAcceptedReport.body[0].diagnosticRejection, null,
    "a successful diagnostics report clears the previous rejection");
});
