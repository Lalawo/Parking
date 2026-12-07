import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import pg from "pg";
import ExcelJS from "exceljs";
import { PARKING_SITE_TYPES } from "@workspace/card-pass-policy";
import { getApiAccessTestDatabaseUrl } from "./test-db-config.mjs";
import { buildRejectedMonthlyPassImportCsv } from "../../../parking-platform/src/lib/monthly-pass-import-csv.ts";
import { serializeCsv } from "../../../parking-platform/src/lib/safe-csv.ts";
import { buildTechLogsCsv } from "../../../parking-platform/src/lib/tech-logs-csv.ts";
import { isSupportAccessOverdue } from "../../../parking-platform/src/lib/support-access-sla.ts";
import { ReceiveLocalCoreSyncBatchBody } from "../../../../lib/api-zod/src/generated/api.ts";
import {
  cleanupLocalCoreHeartbeatHistory,
  LOCAL_CORE_HEARTBEAT_RETENTION_DAYS,
  runLocalCoreHeartbeatRetentionSweep,
} from "./local-core-heartbeat-retention.ts";

test("card-pass category map matches every parking site type in OpenAPI", () => {
  const openApi = readFileSync(new URL("../../../../lib/api-spec/openapi.yaml", import.meta.url), "utf8");
  const enumMatch = openApi.match(/siteType:\s*\n\s+type:\s+string\s*\n\s+enum:\s+\[([^\]]+)\]/);
  assert.ok(enumMatch, "OpenAPI must declare a parking siteType enum");
  const declaredTypes = enumMatch[1].split(",").map((value) => value.trim()).sort();
  assert.deepEqual([...PARKING_SITE_TYPES].sort(), declaredTypes);
});

test("generated Local Core batch schema validates credential and existing vehicle event shapes", () => {
  const base = {
    eventId: randomUUID(),
    localSessionId: randomUUID(),
    lotId: 1,
    occurredAt: new Date().toISOString(),
  };
  const vehicleEntry = { ...base, eventType: "vehicle_entry", plateNumber: "ABC123" };
  const vehicleExit = { ...base, eventType: "vehicle_exit", plateNumber: "ABC123" };
  const credentialAccess = {
    ...base,
    eventType: "credential_access",
    laneKey: "1:exit:1",
    credentialFingerprint: "a".repeat(64),
    decision: "allow",
    decisionReason: "Pass is active",
  };

  assert.equal(ReceiveLocalCoreSyncBatchBody.safeParse({ events: [vehicleEntry, vehicleExit, credentialAccess] }).success, true);
  assert.equal(ReceiveLocalCoreSyncBatchBody.safeParse({
    events: [{ ...credentialAccess, credentialFingerprint: "not-a-fingerprint" }],
  }).success, false);
  assert.equal(ReceiveLocalCoreSyncBatchBody.safeParse({
    events: [{ ...credentialAccess, decisionReason: "  " }],
  }).success, false);
  assert.equal(ReceiveLocalCoreSyncBatchBody.safeParse({
    events: [{ ...credentialAccess, decision: "pending" }],
  }).success, false);
});

test("Support/NOC overdue classification changes at the exact configured SLA boundary", () => {
  const slaMs = 30 * 60_000;
  assert.equal(isSupportAccessOverdue(slaMs - 1, 30), false, "one millisecond before the SLA is not overdue");
  assert.equal(isSupportAccessOverdue(slaMs, 30), true, "a request becomes overdue exactly at the SLA");
  assert.equal(isSupportAccessOverdue(slaMs + 1, 30), true, "one millisecond after the SLA remains overdue");
});

test("rejected monthly-pass CSV preserves columns and values without exposing private fields or formulas", () => {
  const csv = buildRejectedMonthlyPassImportCsv([
    {
      rowNumber: 12,
      plateNumber: `=HYPERLINK("https://evil.test","plate")`,
      errors: ["Sai vùng, cần chọn \"A\"", "Lỗi thứ hai"],
      ownerName: "Sensitive Owner",
      ownerPhone: "0900000000",
      cardNumber: "CARD-SECRET",
      rfid: "RFID-SECRET",
      monthlyFee: "987654",
    },
    { rowNumber: 13, plateNumber: "+SUM(1,1)", errors: ["=1+1"] },
    { rowNumber: 14, plateNumber: "-1+1", errors: ["@SUM(A1:A2)"] },
    { rowNumber: 15, plateNumber: "  =CMD()", errors: ["Dòng có ký tự đặc biệt, tiếp tục kiểm tra"] },
    { rowNumber: 16, plateNumber: "\u00a0=SUM(1,1)", errors: ["Biển số không hợp lệ"] },
  ]);
  assert.ok(csv.startsWith("\uFEFF"), "CSV includes a UTF-8 BOM");
  const parseCsv = (text) => {
    const rows = [];
    let row = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted && char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = !quoted;
      else if (char === "," && !quoted) { row.push(cell); cell = ""; }
      else if (char === "\r" && text[i + 1] === "\n" && !quoted) {
        row.push(cell); rows.push(row); row = []; cell = ""; i++;
      } else cell += char;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  };
  const rows = parseCsv(csv.replace(/^\uFEFF/, ""));
  assert.deepEqual(rows[0], ["rowNumber", "plateNumber", "status", "rejectionReason"]);
  assert.deepEqual(rows.slice(1), [
    ["12", `'=HYPERLINK("https://evil.test","plate")`, "rejected", `Sai vùng, cần chọn "A" Lỗi thứ hai`],
    ["13", "'+SUM(1,1)", "rejected", "'=1+1"],
    ["14", "'-1+1", "rejected", "'@SUM(A1:A2)"],
    ["15", "'  =CMD()", "rejected", "Dòng có ký tự đặc biệt, tiếp tục kiểm tra"],
    ["16", "'\u00a0=SUM(1,1)", "rejected", "Biển số không hợp lệ"],
  ]);
  for (const privateValue of ["Sensitive Owner", "0900000000", "CARD-SECRET", "RFID-SECRET", "987654"]) {
    assert.equal(csv.includes(privateValue), false, `CSV must not include ${privateValue}`);
  }
});

test("report and technical-log CSV builders neutralize formulas and retain comma/quote characters", () => {
  const expectedSafeValues = [
    ["'=1+1", "'+SUM(1,1)", "'-1+1", "'@SUM(A1:A2)", "' =CMD()", 'Nội dung, có "dấu ngoặc kép"'],
  ];
  const rows = serializeCsv([
    ["equals", "plus", "minus", "at", "unicode space", "quoted text"],
    ["=1+1", "+SUM(1,1)", "-1+1", "@SUM(A1:A2)", " =CMD()", 'Nội dung, có "dấu ngoặc kép"'],
  ]);
  assert.ok(rows.startsWith("\uFEFF"));
  assert.ok(rows.includes(`"${expectedSafeValues[0][0]}"`));
  assert.ok(rows.includes(`"${expectedSafeValues[0][1]}"`));
  assert.ok(rows.includes(`"${expectedSafeValues[0][2]}"`));
  assert.ok(rows.includes(`"${expectedSafeValues[0][3]}"`));
  assert.ok(rows.includes(`"${expectedSafeValues[0][4]}"`));
  assert.ok(rows.includes('"Nội dung, có ""dấu ngoặc kép"""'));
  assert.ok(serializeCsv([[-12500]]).endsWith('"-12500"'), "trusted negative numeric values remain numeric in spreadsheets");

  const logCsv = buildTechLogsCsv([{
    id: "L-1", time: "2026-10-16", user: "=HYPERLINK(1)", role: "Tech, Admin",
    type: "auth", action: 'Lệnh "restart"', target: "+CMD()", lot: "@SUM(A1)",
    result: "success", detail: "Ghi chú, có \"trích dẫn\"",
  }]);
  assert.ok(logCsv.startsWith("\uFEFF"));
  assert.ok(logCsv.includes(`,"'=HYPERLINK(1)",`));
  assert.ok(logCsv.includes('"Tech, Admin"'));
  assert.ok(logCsv.includes('"Lệnh ""restart"""'));
  assert.ok(logCsv.includes(`,"'+CMD()"`));
  assert.ok(logCsv.includes(`,"'@SUM(A1)"`));
  assert.ok(logCsv.includes('"Ghi chú, có ""trích dẫn"""'));
});

let serverProcess;
let serverOutput = "";
const testDatabaseUrl = getApiAccessTestDatabaseUrl();
const port = 30000 + (randomBytes(2).readUInt16BE(0) % 30000);
const syncToken = randomBytes(32).toString("hex");
const integrationEnv = { ...process.env };
delete integrationEnv.MOMO_PARTNER_CODE;
delete integrationEnv.MOMO_ACCESS_KEY;
delete integrationEnv.MOMO_SECRET_KEY;
serverProcess = spawn(process.execPath, ["--enable-source-maps", "./dist/index.mjs"], {
  cwd: process.cwd(),
  env: { ...integrationEnv, DATABASE_URL: testDatabaseUrl, NODE_ENV: "development", PORT: String(port), LOCAL_CORE_SYNC_TOKEN: syncToken, API_INTEGRATION_TEST_HOOKS: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
serverProcess.stdout.on("data", (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-6000); });
serverProcess.stderr.on("data", (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-6000); });
const baseUrl = `http://127.0.0.1:${port}`;
let ready = false;
for (let attempt = 0; attempt < 80; attempt++) {
  if (serverProcess.exitCode !== null) break;
  try {
    const response = await fetch(`${baseUrl}/api/healthz`);
    if (response.ok) { ready = true; break; }
  } catch { /* wait for the local test server to bind */ }
  await new Promise((resolve) => setTimeout(resolve, 100));
}
if (!ready) {
  serverProcess.kill("SIGTERM");
  throw new Error(`Local API did not start for the integration test.\n${serverOutput}`);
}
async function restartIntegrationApi() {
  const previousProcess = serverProcess;
  if (previousProcess && previousProcess.exitCode === null) {
    const exited = new Promise((resolve) => previousProcess.once("exit", resolve));
    previousProcess.kill("SIGTERM");
    await exited;
  }
  serverOutput = "";
  serverProcess = spawn(process.execPath, ["--enable-source-maps", "./dist/index.mjs"], {
    cwd: process.cwd(),
    env: { ...integrationEnv, DATABASE_URL: testDatabaseUrl, NODE_ENV: "development", PORT: String(port), LOCAL_CORE_SYNC_TOKEN: syncToken, API_INTEGRATION_TEST_HOOKS: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProcess.stdout.on("data", (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-6000); });
  serverProcess.stderr.on("data", (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-6000); });
  for (let attempt = 0; attempt < 80; attempt++) {
    if (serverProcess.exitCode !== null) break;
    try {
      const response = await fetch(`${baseUrl}/api/healthz`);
      if (response.ok) return;
    } catch { /* wait for the restarted test server to bind */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Local API did not restart for the integration test.\n${serverOutput}`);
}
const pool = new pg.Pool({ connectionString: testDatabaseUrl });
function retentionDatabaseFor(databasePool, intercept = (sql, values, executor) => executor.query(sql, values)) {
  return {
    query: (sql, values) => intercept(sql, values, databasePool),
    connect: async () => {
      const client = await databasePool.connect();
      return {
        query: (sql, values) => intercept(sql, values, client),
        release: () => client.release(),
      };
    },
  };
}
const suffix = randomBytes(8).toString("hex");
const password = `Test-${randomBytes(24).toString("hex")}`;
const expiredHashes = [];
const testHostBase = 10 + (randomBytes(1)[0] % 220);
const roleHost = (role) => {
  const roleIndex = ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin"].indexOf(role);
  return `127.0.0.${testHostBase + roleIndex}`;
};
const email = (role) => `http-access-${role}-${suffix}@example.invalid`;
const tokenHash = (token) => createHash("sha256").update(token).digest("hex");
function passwordHash(value) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:v1:${salt}:${scryptSync(value, salt, 64).toString("hex")}`;
}
async function issueToken(userId) {
  const token = randomBytes(32).toString("base64url");
  await pool.query(
    "INSERT INTO auth_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)",
    [tokenHash(token), userId, new Date(Date.now() + 60 * 60 * 1000)],
  );
  return token;
}

async function request(path, { token, method = "GET", body, host, idempotencyKey, headers = {} } = {}) {
  const target = new URL(`/api${path}`, baseUrl);
  if (host) target.hostname = host;
  const submissionKey = idempotencyKey
    ?? (method === "POST" && path === "/tickets/registration-requests" ? randomUUID() : undefined);
  const response = await fetch(target, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(submissionKey ? { "Idempotency-Key": submissionKey } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let responseBody;
  try { responseBody = JSON.parse(text); } catch { responseBody = text || null; }
  return { status: response.status, body: responseBody, headers: response.headers };
}
async function expectStatus(response, code, context) {
  assert.equal(response.status, code, `${context}; response=${JSON.stringify(response.body)}${response.status >= 500 ? `; server=${serverOutput}` : ""}`);
  if (code === 403) {
    assert.ok(response.body && typeof response.body.error === "string", `${context} must not return protected data`);
    assert.ok(!("companyName" in response.body) && !("name" in response.body), `${context} leaked a protected record`);
  }
}
async function login(role) {
  const result = await request("/auth/login", {
    method: "POST",
    host: roleHost(role),
    body: { email: email(role), password },
  });
  assert.equal(result.status, 200, `Login failed for ${role}: ${JSON.stringify(result.body)}`);
  return { token: result.body.token, userId: result.body.user.id };
}
async function makeSessionToken(userId) {
  const token = randomBytes(32).toString("base64url");
  await pool.query(
    "INSERT INTO auth_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now() + interval '1 hour')",
    [tokenHash(token), userId],
  );
  return token;
}
async function auditContains(actorId, actions, resource = null) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const { rows } = await pool.query(
      `SELECT DISTINCT action FROM api_audit_logs
       WHERE actor_user_id=$1 AND outcome='failure' AND action=ANY($2::text[])
       AND ($3::text IS NULL OR resource=$3)`,
      [actorId, actions, resource],
    );
    if (actions.every((action) => rows.some((row) => row.action === action))) return;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  assert.fail(`Blocked ${actions.join(", ")} operations were not recorded in api_audit_logs.`);
}
async function makePartner(label) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO partners (partner_code,company_name,tax_code,address,city,contact_person,phone,email,status)
     VALUES ($1,$2,$3,'test-only','test','API Test','0000000000',$4,'active') RETURNING id`,
    [`HTTP-${suffix}-${label}`, `API scope test ${label} ${suffix}`, `${suffix}${label}`, `p-${label}-${suffix}@example.invalid`],
  );
  return row.id;
}
async function makeOrganization(label) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO organizations (organization_code,organization_name,organization_type,status)
     VALUES ($1,$2,'operator','active') RETURNING id`,
    [`HTTP-${suffix}-${label}`, `API role test ${label} ${suffix}`],
  );
  return row.id;
}
async function makeLot(partnerId, label) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO parking_lots (name,address,city,partner_id,capacity,status)
     VALUES ($1,'test-only','test',$2,10,'active') RETURNING id`,
    [`API lot ${label} ${suffix}`, partnerId],
  );
  return row.id;
}
async function makeSession(lotId, label, status = "active") {
  const { rows: [row] } = await pool.query(
    `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status)
     VALUES ($1,'car',$2,$3) RETURNING id`,
    [`KEEP${suffix}-${label}`, lotId, status],
  );
  return row.id;
}
async function makeTransaction(partnerId, lotId, sessionId) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status)
     VALUES ($1,$2,$3,12.50,'cash','pending') RETURNING id`,
    [sessionId, lotId, partnerId],
  );
  return row.id;
}
async function makeUser(role, partnerId, parkingLotId = null, userEmail = email(role)) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (name,email,password_hash,role,status,partner_id,parking_lot_id)
     VALUES ($1,$2,$3,$4,'active',$5,$6) RETURNING id`,
    [`HTTP ${role}`, userEmail, passwordHash(password), role, partnerId, parkingLotId],
  );
  if (role === "technical_admin" && parkingLotId) {
    const { rows: [installation] } = await pool.query(
      `INSERT INTO local_installations (lot_id) VALUES ($1)
       ON CONFLICT (lot_id) DO UPDATE SET lot_id=EXCLUDED.lot_id RETURNING id`,
      [parkingLotId],
    );
    await pool.query(
      "INSERT INTO user_local_installations (user_id,installation_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
      [row.id, installation.id],
    );
  }
  return row.id;
}
async function seedScopedRecords(partnerA, partnerB, lotA, lotB) {
  const txIds = [];
  const ticketIds = [];
  const staffIds = [];
  const subscriptionIds = [];
  const pricingIds = [];
  const deviceIds = [];
  const cameraIds = [];
  const gatewayIds = [];
  const gateIds = [];
  const { rows: [sessionA] } = await pool.query(
    `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status)
     VALUES ($1,'car',$2,'active') RETURNING id`,
    [`KEEP${suffix}`, lotA],
  );
  const { rows: [plan] } = await pool.query(
    `INSERT INTO subscription_plans (name,code,price_monthly,price_yearly)
     VALUES ($1,$2,100,1000) RETURNING id`,
    [`HTTP plan ${suffix}`, `HTTP-${suffix}`],
  );
  for (const [label, partnerId, lotId] of [["a", partnerA, lotA], ["b", partnerB, lotB]]) {
    const { rows: [transaction] } = await pool.query(
      `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status)
       VALUES ($1,$2,$3,12.50,'cash','pending') RETURNING id`,
      [sessionA.id, lotId, partnerId],
    );
    txIds.push(transaction.id);
    const { rows: [ticket] } = await pool.query(
      `INSERT INTO tickets (ticket_number,lot_id,partner_id,plate_number)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [`HTTP-${suffix}-${label}`, lotId, partnerId, `TEST${label.toUpperCase()}${suffix.slice(0, 6)}`],
    );
    ticketIds.push(ticket.id);
    const { rows: [staff] } = await pool.query(
      `INSERT INTO staff (name,employee_id,phone,email,role,lot_id,partner_id)
       VALUES ($1,$2,'0000000000',$3,'operator',$4,$5) RETURNING id`,
      [`HTTP staff ${label} ${suffix}`, `HTTP-${suffix}-${label}`, `staff-${label}-${suffix}@example.invalid`, lotId, partnerId],
    );
    staffIds.push(staff.id);
    const { rows: [subscription] } = await pool.query(
      `INSERT INTO subscriptions (partner_id,plan_id,billing_cycle,status,end_date,amount)
       VALUES ($1,$2,'monthly','active',now() + interval '30 days',100) RETURNING id`,
      [partnerId, plan.id],
    );
    subscriptionIds.push(subscription.id);
    const { rows: [pricing] } = await pool.query(
      `INSERT INTO pricing_rules (lot_id,name,vehicle_type,pricing_type,price_per_hour)
       VALUES ($1,$2,'car','hourly',10) RETURNING id`,
      [lotId, `HTTP pricing ${label} ${suffix}`],
    );
    pricingIds.push(pricing.id);
    const { rows: [device] } = await pool.query(
      `INSERT INTO devices (device_id,name,type,lot_id,status)
       VALUES ($1,$2,$3,$4,'online') RETURNING id`,
      [`HTTP-${suffix}-${label}`, `HTTP device ${label} ${suffix}`, label === "a" ? "ticket_machine" : "sensor", lotId],
    );
    deviceIds.push(device.id);
    await pool.query(
      `INSERT INTO device_logs (device_id,event_type,message,level)
       VALUES ($1,'workstation_test','Recorded test event','info')`,
      [device.id],
    );
    const { rows: [camera] } = await pool.query(
      `INSERT INTO cameras (name,lot_id) VALUES ($1,$2) RETURNING id`,
      [`HTTP camera ${label} ${suffix}`, lotId],
    );
    cameraIds.push(camera.id);
    const { rows: [gateway] } = await pool.query(
      `INSERT INTO iot_gateways (name,serial_number,lot_id)
       VALUES ($1,$2,$3) RETURNING id`,
      [`HTTP gateway ${label} ${suffix}`, `HTTP-${suffix}-${label}`, lotId],
    );
    gatewayIds.push(gateway.id);
    const { rows: [gate] } = await pool.query(
      "INSERT INTO parking_gates (name,lot_id) VALUES ($1,$2) RETURNING id",
      [`HTTP gate ${label} ${suffix}`, lotId],
    );
    gateIds.push(gate.id);
  }
  return {
    sessionA: sessionA.id,
    transactionA: txIds[0], transactionB: txIds[1],
    ticketA: ticketIds[0], ticketB: ticketIds[1],
    staffA: staffIds[0], staffB: staffIds[1],
    subscriptionA: subscriptionIds[0], subscriptionB: subscriptionIds[1],
    pricingA: pricingIds[0], pricingB: pricingIds[1],
    deviceA: deviceIds[0], deviceB: deviceIds[1],
    cameraA: cameraIds[0], cameraB: cameraIds[1],
    gatewayA: gatewayIds[0], gatewayB: gatewayIds[1],
    gateA: gateIds[0], gateB: gateIds[1],
  };
}

async function seedDashboardFixtures() {
  const partnerId = await makePartner("dashboard");
  const emptyPartnerId = await makePartner("dashboard-empty");
  const lotId = await makeLot(partnerId, "dashboard-main");
  const otherLotId = await makeLot(partnerId, "dashboard-other");
  await pool.query(
    "UPDATE parking_lots SET city='Hà Nội',site_type='mall',status='active' WHERE id=$1",
    [lotId],
  );
  await pool.query(
    "UPDATE parking_lots SET city='Đà Nẵng',site_type='street',status='active' WHERE id=$1",
    [otherLotId],
  );

  const sessions = {};
  for (const [key, lot, label, status, entry, exit] of [
    ["todayActive", lotId, "dashboard-active", "active", "now() - interval '2 hours'", null],
    ["todayCompleted", lotId, "dashboard-completed", "completed", "now() - interval '3 hours'", "now() - interval '1 hour'"],
    ["previousDay", lotId, "dashboard-previous", "completed", "now() - interval '1 day'", "now() - interval '23 hours'"],
    ["otherLot", otherLotId, "dashboard-other", "active", "now() - interval '1 hour'", null],
  ]) {
    const { rows: [session] } = await pool.query(
      `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status,entry_time,exit_time)
       VALUES ($1,'car',$2,$3,${entry},${exit ?? "NULL"}) RETURNING id`,
      [`KEEP${suffix}-${label}`, lot, status],
    );
    sessions[key] = session.id;
  }

  const transactionIds = [];
  for (const [lot, partner, sessionId, amount, status, createdAt] of [
    [lotId, partnerId, sessions.todayActive, 25.5, "succeeded", "now() - interval '30 minutes'"],
    [lotId, partnerId, sessions.todayActive, 100, "pending", "now() - interval '20 minutes'"],
    [lotId, partnerId, sessions.todayActive, 200, "failed", "now() - interval '10 minutes'"],
    [lotId, partnerId, sessions.previousDay, 7.25, "succeeded", "now() - interval '1 day'"],
    [otherLotId, partnerId, sessions.otherLot, 900, "succeeded", "now() - interval '15 minutes'"],
  ]) {
    const { rows: [transaction] } = await pool.query(
      `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status,created_at)
       VALUES ($1,$2,$3,$4,'cash',$5,${createdAt}) RETURNING id`,
      [sessionId, lot, partner, amount, status],
    );
    transactionIds.push(transaction.id);
  }

  const deviceIds = [];
  for (const [label, lot, status] of [
    ["dashboard-online", lotId, "online"],
    ["dashboard-offline", lotId, "offline"],
    ["dashboard-error", lotId, "error"],
    ["dashboard-maintenance", lotId, "maintenance"],
    ["dashboard-other-device", otherLotId, "online"],
  ]) {
    const { rows: [device] } = await pool.query(
      `INSERT INTO devices (device_id,name,type,lot_id,status)
       VALUES ($1,$2,'sensor',$3,$4) RETURNING id`,
      [`HTTP-${suffix}-${label}`, label, lot, status],
    );
    deviceIds.push(device.id);
  }
  for (const [lot, status, receivedAt] of [
    [lotId, "accepted", "now() - interval '30 minutes'"],
    [lotId, "duplicate", "now() - interval '20 minutes'"],
    [lotId, "conflict", "now() - interval '10 minutes'"],
    [otherLotId, "accepted", "now() - interval '15 minutes'"],
  ]) {
    await pool.query(
      `INSERT INTO local_sync_receipts (event_id,event_type,local_session_id,payload_hash,lot_id,status,received_at)
       VALUES ($1,'entry',$2,$3,$4,$5,${receivedAt})`,
      [randomUUID(), randomUUID(), randomUUID(), lot, status],
    );
  }
  await pool.query(
    `INSERT INTO staff (name,employee_id,phone,email,role,lot_id,partner_id)
     VALUES ($1,$2,'0000000000',$3,'operator',$4,$5)`,
    [`Dashboard fixture ${suffix}`, `HTTP-${suffix}-dashboard`, `dashboard-${suffix}@example.invalid`, lotId, partnerId],
  );

  const vietnamToday = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const todayStart = new Date(`${vietnamToday}T00:00:00+07:00`);
  const previousDayStart = new Date(todayStart.getTime() - 24 * 60 * 60 * 1000);
  const previousDay = new Date(previousDayStart.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const boundaryPartnerId = await makePartner("dashboard-midnight");
  const boundaryLotId = await makeLot(boundaryPartnerId, "dashboard-midnight");
  await pool.query(
    "UPDATE parking_lots SET city='Hà Nội',site_type='mall',status='active' WHERE id=$1",
    [boundaryLotId],
  );
  const boundarySessionIds = [];
  for (const [label, entryTime] of [
    ["previous-day-start", previousDayStart],
    ["before-midnight", new Date(todayStart.getTime() - 1)],
    ["at-midnight", todayStart],
  ]) {
    const { rows: [session] } = await pool.query(
      `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status,entry_time)
       VALUES ($1,'car',$2,'completed',$3) RETURNING id`,
      [`KEEP${suffix}-boundary-${label}`, boundaryLotId, entryTime],
    );
    boundarySessionIds.push(session.id);
  }
  for (const [sessionId, amount, createdAt] of [
    [boundarySessionIds[1], 4.25, new Date(todayStart.getTime() - 1)],
    [boundarySessionIds[2], 8.5, todayStart],
  ]) {
    await pool.query(
      `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status,created_at)
       VALUES ($1,$2,$3,$4,'cash','succeeded',$5)`,
      [sessionId, boundaryLotId, boundaryPartnerId, amount, createdAt],
    );
  }
  for (const [status, receivedAt] of [
    ["accepted", previousDayStart],
    ["duplicate", new Date(todayStart.getTime() - 1)],
    ["conflict", todayStart],
  ]) {
    await pool.query(
      `INSERT INTO local_sync_receipts (event_id,event_type,local_session_id,payload_hash,lot_id,status,received_at)
       VALUES ($1,'entry',$2,$3,$4,$5,$6)`,
      [randomUUID(), randomUUID(), randomUUID(), boundaryLotId, status, receivedAt],
    );
  }

  const monthPartnerId = await makePartner("dashboard-month");
  const monthLotId = await makeLot(monthPartnerId, "dashboard-month");
  const monthStart = new Date(`${vietnamToday.slice(0, 7)}-01T00:00:00+07:00`);
  const { rows: [monthSession] } = await pool.query(
    `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status)
     VALUES ($1,'car',$2,'completed') RETURNING id`,
    [`KEEP${suffix}-month`, monthLotId],
  );
  for (const [amount, status, createdAt] of [
    [11.11, "succeeded", new Date(monthStart.getTime() - 1)],
    [22.22, "succeeded", monthStart],
    [100, "pending", new Date(monthStart.getTime() + 1)],
    [200, "failed", new Date(monthStart.getTime() + 2)],
  ]) {
    await pool.query(
      `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status,created_at)
       VALUES ($1,$2,$3,$4,'cash',$5,$6)`,
      [monthSession.id, monthLotId, monthPartnerId, amount, status, createdAt],
    );
  }

  return {
    partnerId, emptyPartnerId, lotId, otherLotId, sessions, transactionIds, deviceIds,
    boundaryPartnerId, boundaryLotId, previousDay, vietnamToday, todayStart,
    monthPartnerId,
  };
}

let cleanupPromise;
async function cleanupFixtures() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    try {
      if (serverProcess && serverProcess.exitCode === null) {
        serverProcess.kill("SIGTERM");
        await new Promise((resolve) => serverProcess.once("exit", resolve));
      }
      await pool.query(
        `DELETE FROM auth_sessions WHERE user_id IN
         (SELECT id FROM users WHERE email LIKE $1)`,
        [`http-access-%-${suffix}@example.invalid`],
      );
      await pool.query(
        "DELETE FROM api_audit_logs WHERE action='ADMIN_CREDENTIAL_RECOVERY' AND resource='auth'",
      );
      await pool.query(
        `DELETE FROM auth_sessions WHERE user_id IN
         (SELECT id FROM users WHERE email LIKE $1)`,
        [`http-portal-pref-%-${suffix}@example.invalid`],
      );
      await pool.query(
        `DELETE FROM auth_sessions WHERE user_id IN
         (SELECT id FROM users WHERE email LIKE $1)`,
        [`http-lost-ticket-foreign-%-${suffix}@example.invalid`],
      );
      await pool.query(
        `DELETE FROM auth_sessions WHERE user_id IN
         (SELECT id FROM users WHERE email LIKE $1)`,
        [`http-promotion-foreign-${suffix}@example.invalid`],
      );
      await pool.query(
        `DELETE FROM api_audit_logs WHERE actor_user_id IN
         (SELECT id FROM users WHERE email LIKE $1)`,
        [`http-access-%-${suffix}@example.invalid`],
      );
      await pool.query(
        `DELETE FROM api_audit_logs WHERE actor_user_id IN
         (SELECT id FROM users WHERE email LIKE $1)`,
        [`http-portal-pref-%-${suffix}@example.invalid`],
      );
      await pool.query(
        `DELETE FROM api_audit_logs WHERE actor_user_id IN
         (SELECT id FROM users WHERE email LIKE $1)`,
        [`http-lost-ticket-foreign-%-${suffix}@example.invalid`],
      );
      await pool.query(
        `DELETE FROM api_audit_logs WHERE actor_user_id IN
         (SELECT id FROM users WHERE email LIKE $1)`,
        [`http-promotion-foreign-${suffix}@example.invalid`],
      );
      await pool.query(
        `DELETE FROM notifications WHERE user_id IN
         (SELECT id FROM users WHERE email LIKE $1)`,
        [`http-access-%-${suffix}@example.invalid`],
      );
      await pool.query("DELETE FROM parking360_export_logs WHERE actor_user_id IN (SELECT id FROM users WHERE email LIKE $1)", [`http-access-%-${suffix}@example.invalid`]);
      await pool.query("DELETE FROM parking360_portal_access");
      await pool.query("DELETE FROM system_logs WHERE action LIKE $1", [`P360-${suffix}-%`]);
      await pool.query("DELETE FROM api_audit_logs WHERE actor_user_id IS NULL AND action='GET' AND resource='partners'");
      await pool.query("DELETE FROM auth_sessions WHERE token_hash=ANY($1::text[])", [expiredHashes]);
      await pool.query("DELETE FROM payment_reconciliations WHERE transaction_id IN (SELECT id FROM transactions WHERE partner_id IN (SELECT id FROM partners WHERE partner_code LIKE $1))", [`HTTP-${suffix}-%`]);
      await pool.query("DELETE FROM capacity_snapshots WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $1)", [`API lot % ${suffix}`]);
       await pool.query("DELETE FROM transaction_adjustment_requests WHERE transaction_id IN (SELECT id FROM transactions WHERE partner_id IN (SELECT id FROM partners WHERE partner_code LIKE $1))", [`HTTP-${suffix}-%`]);
       await pool.query("DELETE FROM pricing_promotion_redemptions WHERE promotion_id IN (SELECT id FROM pricing_promotions WHERE code ILIKE $1)", [`HTTP-${suffix}-%`]);
      await pool.query("DELETE FROM transactions WHERE partner_id IN (SELECT id FROM partners WHERE partner_code LIKE $1)", [`HTTP-${suffix}-%`]);
      await pool.query("DELETE FROM cashier_shifts WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $1)", [`API lot % ${suffix}`]);
      await pool.query("DELETE FROM payment_orders WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $1)", [`API lot % ${suffix}`]);
      await pool.query("DELETE FROM alerts WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $1)", [`API lot % ${suffix}`]);
      await pool.query("DELETE FROM support_tickets WHERE requester_id IN (SELECT id FROM users WHERE email LIKE $1)", [`http-access-%-${suffix}@example.invalid`]);
      await pool.query("DELETE FROM local_sync_receipts WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $1)", [`API lot % ${suffix}`]);
      await pool.query("DELETE FROM local_access_events WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $1)", [`API lot % ${suffix}`]);
      await pool.query("DELETE FROM customers WHERE source_key IN (SELECT 'vehicle:' || id::text FROM vehicles WHERE plate_number LIKE $1) OR source_key IN (SELECT 'ticket:' || id::text FROM tickets WHERE ticket_number LIKE $2)", [`P360-${suffix}%`, `P360-${suffix}%`]);
       await pool.query(
         `DELETE FROM card_pass_registration_requests
          WHERE created_by IN (SELECT id FROM users WHERE email LIKE $1)
             OR ticket_id IN (
               SELECT id FROM tickets
               WHERE ticket_number LIKE $2
                  OR plate_number LIKE $3
                  OR lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $4)
             )`,
         [`http-access-%-${suffix}@example.invalid`, `HTTP-${suffix}-%`, `HP${suffix.slice(0, 10).toUpperCase()}%`, `API lot % ${suffix}`],
       );
       await pool.query("DELETE FROM lost_damaged_ticket_cases WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $1)", [`API lot % ${suffix}`]);
      await pool.query("DELETE FROM tickets WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $1)", [`API lot % ${suffix}`]);
      await pool.query("DELETE FROM card_pass_policies WHERE code LIKE $1", [`DIRECT-${suffix}-%`]);
      await pool.query("DELETE FROM card_pass_policies WHERE code LIKE $1", [`CHANGE-${suffix}-%`]);
      await pool.query("DELETE FROM card_pass_policies WHERE code LIKE $1", [`RACE-${suffix}-%`]);
      await pool.query("DELETE FROM card_pass_policies WHERE code LIKE $1", [`ISSUE-${suffix}-%`]);
      await pool.query("DELETE FROM tickets WHERE ticket_number LIKE $1", [`HTTP-${suffix}-%`]);
       await pool.query("DELETE FROM pricing_promotions WHERE code ILIKE $1", [`HTTP-${suffix}-%`]);
      await pool.query("DELETE FROM tickets WHERE plate_number LIKE $1", [`HP${suffix.slice(0, 10).toUpperCase()}%`]);
      await pool.query("DELETE FROM vehicles WHERE plate_number LIKE $1", [`P360-${suffix}%`]);
      await pool.query("DELETE FROM vehicles WHERE plate_number LIKE $1", [`PRIVATE-${suffix}%`]);
      await pool.query("DELETE FROM tickets WHERE owner_name='Integration Pass' AND plate_number LIKE 'HP%'");
      await pool.query("DELETE FROM staff WHERE employee_id LIKE $1", [`HTTP-${suffix}-%`]);
      await pool.query("DELETE FROM staff WHERE employee_id LIKE 'HTTP-DASH-%'");
      await pool.query("DELETE FROM subscriptions WHERE partner_id IN (SELECT id FROM partners WHERE partner_code LIKE $1)", [`HTTP-${suffix}-%`]);
      await pool.query("DELETE FROM pricing_rules WHERE name LIKE $1", [`HTTP pricing % ${suffix}`]);
      await pool.query("DELETE FROM lpr_logs WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $1)", [`API lot % ${suffix}`]);
      await pool.query(
        "DELETE FROM parking_sessions WHERE plate_number LIKE $1 OR lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $2)",
        [`KEEP${suffix}%`, `API lot % ${suffix}`],
      );
      await pool.query("DELETE FROM cameras WHERE name LIKE $1", [`HTTP camera % ${suffix}`]);
      await pool.query("DELETE FROM parking_gates WHERE name LIKE $1", [`HTTP gate % ${suffix}`]);
      await pool.query("DELETE FROM iot_gateways WHERE serial_number LIKE $1", [`HTTP-${suffix}-%`]);
      await pool.query("DELETE FROM device_compatibility_history WHERE device_id IN (SELECT id FROM devices WHERE device_id LIKE $1)", [`HTTP-${suffix}-%`]);
      await pool.query("DELETE FROM devices WHERE device_id LIKE $1", [`HTTP-${suffix}-%`]);
      await pool.query("DELETE FROM subscription_plans WHERE code=$1", [`HTTP-${suffix}`]);
      await pool.query(
        `DELETE FROM support_access_grants
         WHERE requester_id IN (SELECT id FROM users WHERE email LIKE $1)
            OR approved_by IN (SELECT id FROM users WHERE email LIKE $1)
            OR lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $2)`,
        [`http-access-%-${suffix}@example.invalid`, `API lot % ${suffix}`],
      );
      await pool.query("DELETE FROM users WHERE email LIKE $1", [`http-access-%-${suffix}@example.invalid`]);
      await pool.query("DELETE FROM users WHERE email LIKE $1", [`http-portal-pref-%-${suffix}@example.invalid`]);
      await pool.query("DELETE FROM users WHERE email LIKE $1", [`http-lost-ticket-foreign-%-${suffix}@example.invalid`]);
      await pool.query("DELETE FROM users WHERE email LIKE $1", [`http-promotion-foreign-${suffix}@example.invalid`]);
      await pool.query(
        `DELETE FROM organization_site_roles
         WHERE organization_id IN (SELECT id FROM organizations WHERE organization_code LIKE $1)
            OR parking_lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $2)`,
        [`HTTP-${suffix}-%`, `API lot % ${suffix}`],
      );
      await pool.query("DELETE FROM monthly_pass_import_batches WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE $1)", [`API lot % ${suffix}`]);
      await pool.query("DELETE FROM parking_lots WHERE name LIKE $1", [`API lot % ${suffix}`]);
      await pool.query("DELETE FROM partners WHERE partner_code LIKE $1", [`HTTP-${suffix}-%`]);
      await pool.query("DELETE FROM organizations WHERE organization_code LIKE $1", [`HTTP-${suffix}-%`]);
    } finally {
      await pool.end();
    }
  })();
  return cleanupPromise;
}

const handleSignal = (signal) => {
  void cleanupFixtures().catch(() => {}).finally(() => {
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
};
process.once("SIGINT", handleSignal);
process.once("SIGTERM", handleSignal);

test("isolated Local Core credential assignment scope", {
  skip: process.env.API_LOCAL_CORE_CREDENTIAL_SCOPE_ONLY !== "1",
}, async (t) => {
  t.after(async () => {
    try {
      await cleanupFixtures();
    } finally {
      process.off("SIGINT", handleSignal);
      process.off("SIGTERM", handleSignal);
    }
  });

  const partnerId = await makePartner("credential-scope");
  const assignedLotId = await makeLot(partnerId, "credential-assigned");
  const unassignedLotId = await makeLot(partnerId, "credential-unassigned");
  const superAdminId = await makeUser("super_admin", null);
  await makeUser("technical_admin", partnerId, assignedLotId);
  const unassignedTechnicianId = await makeUser(
    "technical_admin",
    partnerId,
    null,
    `http-access-technical_admin-unassigned-${suffix}@example.invalid`,
  );
  const { rows: [assignedInstallation] } = await pool.query(
    "SELECT id FROM local_installations WHERE lot_id=$1",
    [assignedLotId],
  );
  const { rows: [unassignedInstallation] } = await pool.query(
    "INSERT INTO local_installations (lot_id) VALUES ($1) RETURNING id",
    [unassignedLotId],
  );
  const superAdminToken = await makeSessionToken(superAdminId);
  const technicianToken = (await login("technical_admin")).token;
  const unassignedTechnicianToken = await makeSessionToken(unassignedTechnicianId);

  const issued = await request(`/local-core/installations/${assignedInstallation.id}/sync-credential`, {
    method: "POST",
    token: superAdminToken,
    body: {},
  });
  await expectStatus(issued, 201, "Super Admin issues a credential for the assigned installation");

  const assignedStatus = await request(
    `/local-core/installations/${assignedInstallation.id}/sync-credential`,
    { token: technicianToken },
  );
  await expectStatus(assignedStatus, 200, "assigned technician reads non-secret credential status");
  assert.equal(assignedStatus.body.active, true);
  assert.equal("token" in assignedStatus.body, false);

  await expectStatus(await request(
    `/local-core/installations/${unassignedInstallation.id}/sync-credential`,
    { token: technicianToken },
  ), 404, "assigned technician cannot inspect a different installation");
  await expectStatus(await request(
    `/local-core/installations/${assignedInstallation.id}/sync-credential`,
    { token: unassignedTechnicianToken },
  ), 403, "technician without installations cannot inspect credential status");
});

test("portal permission history keyset pagination handles concurrent insertions", async (t) => {
  const fixturePrefix = `portal-history-page-${suffix}-`;
  const adminId = await makeUser(
    "super_admin",
    null,
    null,
    `portal-history-cursor-${suffix}@example.invalid`,
  );
  const adminToken = await makeSessionToken(adminId);
  t.after(async () => {
    await pool.query(
      "DELETE FROM system_logs WHERE action = 'portal_module.permission_changed' AND details LIKE $1",
      [`%${fixturePrefix}%`],
    );
    await pool.query("DELETE FROM auth_sessions WHERE user_id=$1", [adminId]);
    await pool.query("DELETE FROM users WHERE id=$1", [adminId]);
    if (process.env.API_PORTAL_HISTORY_CURSOR_ONLY === "1") {
      if (serverProcess && serverProcess.exitCode === null) {
        serverProcess.kill("SIGTERM");
        await new Promise((resolve) => serverProcess.once("exit", resolve));
      }
      await pool.end();
      process.off("SIGINT", handleSignal);
      process.off("SIGTERM", handleSignal);
    }
  });

  await pool.query(
    `INSERT INTO system_logs (action, module, entity_type, details, created_at)
     SELECT 'portal_module.permission_changed', 'platform_admin', 'portal_module',
       json_build_object(
         'configKey', $1 || event_number::text,
         'moduleKey', $1 || event_number::text,
         'changes', json_build_array(json_build_object(
           'role', 'super_admin', 'beforeEnabled', false, 'afterEnabled', true
         ))
       )::text,
       now() + interval '1 day'
     FROM generate_series(1, 1005) AS events(event_number)`,
    [fixturePrefix],
  );
  const firstPage = await request(
    `/platform-admin/configurations/portal-access-history?limit=1000&moduleKey=${encodeURIComponent(fixturePrefix)}`,
    {
    token: adminToken,
    },
  );
  await expectStatus(firstPage, 200, "the history API returns the first 1,000 events");
  assert.equal(firstPage.body.items.length, 1000);
  assert.ok(firstPage.body.nextCursor, "a full page has a continuation cursor");
  assert.ok(firstPage.body.snapshot, "history pages expose a filter-scoped export snapshot");
  const unfilteredCursor = JSON.parse(Buffer.from(firstPage.body.nextCursor, "base64url").toString("utf8"));
  assert.equal(unfilteredCursor.changeIndex, 0, "cursor preserves the event position within a multi-role audit row");
  const mismatchedFilterCursor = await request(
    `/platform-admin/configurations/portal-access-history?limit=1&portal=partner_admin&cursor=${encodeURIComponent(firstPage.body.nextCursor)}`,
    { token: adminToken },
  );
  await expectStatus(mismatchedFilterCursor, 400, "a cursor cannot be reused with different filters");
  const firstFixtureIds = firstPage.body.items
    .filter((event) => event.configKey.startsWith(fixturePrefix))
    .map((event) => event.auditId);
  assert.equal(firstFixtureIds.length, 1000, "the first page contains the 1,000 newest fixture events");

  await pool.query(
    `INSERT INTO system_logs (user_id, action, module, entity_type, details, created_at)
     VALUES ($1, 'portal_module.permission_changed', 'platform_admin', 'portal_module', $2, now() - interval '30 days')`,
    [adminId, JSON.stringify({
      configKey: `portal-history-deep-${suffix}`,
      moduleKey: `${fixturePrefix}old-match`,
      changes: [{ role: "partner_admin", beforeEnabled: true, afterEnabled: false }],
    })],
  );
  const deepFilteredMatch = await request(
    `/platform-admin/configurations/portal-access-history?limit=1&portal=partner_admin&moduleKey=${encodeURIComponent(`${fixturePrefix}old-match`)}&actor=user:${adminId}`,
    { token: adminToken },
  );
  await expectStatus(deepFilteredMatch, 200, "server filters find matches outside the newest 1,000 events");
  assert.equal(deepFilteredMatch.body.total, 1, "the total includes the older matching event");
  assert.equal(deepFilteredMatch.body.items.length, 1);
  assert.equal(deepFilteredMatch.body.items[0].configKey, `portal-history-deep-${suffix}`);
  assert.equal(deepFilteredMatch.body.items[0].role, "partner_admin");

  await pool.query(
    `INSERT INTO system_logs (action, module, entity_type, details, created_at)
     VALUES ('portal_module.permission_changed', 'platform_admin', 'portal_module', $1, now() + interval '2 days')`,
    [JSON.stringify({
      configKey: `${fixturePrefix}new`,
      moduleKey: `${fixturePrefix}new`,
      changes: [{ role: "super_admin", beforeEnabled: false, afterEnabled: true }],
    })],
  );
  const olderPage = await request(
    `/platform-admin/configurations/portal-access-history?limit=1000&moduleKey=${encodeURIComponent(fixturePrefix)}&cursor=${encodeURIComponent(firstPage.body.nextCursor)}&snapshot=${encodeURIComponent(firstPage.body.snapshot)}`,
    { token: adminToken },
  );
  await expectStatus(olderPage, 200, "the history API accepts its continuation cursor");
  const olderFixtureIds = olderPage.body.items
    .filter((event) => event.configKey.startsWith(fixturePrefix))
    .map((event) => event.auditId);
  assert.equal(olderFixtureIds.length, 5, "the next page contains the five remaining original events");
  assert.equal(olderPage.body.total, firstPage.body.total,
    "snapshot pagination keeps the original total after a new event arrives");
  assert.equal(olderPage.body.items.some((event) => event.configKey === `${fixturePrefix}new`), false,
    "a newly inserted event must not shift older pages");
  assert.equal(new Set([...firstFixtureIds, ...olderFixtureIds]).size, 1005,
    "keyset pages contain every original event exactly once");

  await pool.query(
    `INSERT INTO system_logs (user_id, action, module, entity_type, details, created_at)
     SELECT $1, 'portal_module.permission_changed', 'platform_admin', 'portal_module',
       json_build_object(
         'configKey', $2 || 'filtered-' || event_number::text,
         'moduleKey', $2 || 'filtered-module',
         'changes', json_build_array(json_build_object(
           'role', 'partner_admin', 'beforeEnabled', false, 'afterEnabled', true
         ))
       )::text,
       now() + interval '1 day' - event_number * interval '1 minute'
     FROM generate_series(1, 7) AS events(event_number)`,
    [adminId, fixturePrefix],
  );
  const filteredUrl = `/platform-admin/configurations/portal-access-history?limit=3&portal=partner_admin&moduleKey=${encodeURIComponent(`${fixturePrefix}filtered-module`)}&actor=user:${adminId}`;
  const filteredPageOne = await request(filteredUrl, { token: adminToken });
  await expectStatus(filteredPageOne, 200, "filtered permission history returns its first page");
  assert.equal(filteredPageOne.body.total, 7, "the filtered total counts every matching event across pages");
  assert.deepEqual(filteredPageOne.body.items.map((event) => event.configKey),
    Array.from({ length: 3 }, (_, index) => `${fixturePrefix}filtered-${index + 1}`),
    "the filtered first page is newest-first");
  assert.ok(filteredPageOne.body.nextCursor, "a filtered full page exposes a continuation cursor");

  const changedFilterCursor = await request(
    `${filteredUrl}&actor=user:${adminId + 1}&cursor=${encodeURIComponent(filteredPageOne.body.nextCursor)}`,
    { token: adminToken },
  );
  await expectStatus(changedFilterCursor, 400, "a filtered cursor is rejected when any filter changes");

  await pool.query(
    `INSERT INTO system_logs (user_id, action, module, entity_type, details, created_at)
     VALUES ($1, 'portal_module.permission_changed', 'platform_admin', 'portal_module', $2, now() + interval '3 days')`,
    [adminId, JSON.stringify({
      configKey: `${fixturePrefix}filtered-new`,
      moduleKey: `${fixturePrefix}filtered-module`,
      changes: [{ role: "partner_admin", beforeEnabled: false, afterEnabled: true }],
    })],
  );
  const filteredPageTwo = await request(
    `${filteredUrl}&cursor=${encodeURIComponent(filteredPageOne.body.nextCursor)}`,
    { token: adminToken },
  );
  await expectStatus(filteredPageTwo, 200, "the original filter can continue with its cursor after a new event arrives");
  assert.equal(filteredPageTwo.body.total, 8, "later filtered pages report the current matching total");
  assert.deepEqual(filteredPageTwo.body.items.map((event) => event.configKey),
    Array.from({ length: 3 }, (_, index) => `${fixturePrefix}filtered-${index + 4}`),
    "the second filtered page continues after its original cursor without shifting");
  assert.ok(filteredPageTwo.body.nextCursor, "the second filtered page continues to the final original event");

  const filteredPageThree = await request(
    `${filteredUrl}&cursor=${encodeURIComponent(filteredPageTwo.body.nextCursor)}`,
    { token: adminToken },
  );
  await expectStatus(filteredPageThree, 200, "the same filters continue through the final page");
  assert.deepEqual(filteredPageThree.body.items.map((event) => event.configKey), [`${fixturePrefix}filtered-7`],
    "the final filtered page contains the sole remaining original event");
  assert.equal(filteredPageThree.body.nextCursor, null, "the final filtered page has no continuation cursor");
  const pagedFilteredKeys = [
    ...filteredPageOne.body.items,
    ...filteredPageTwo.body.items,
    ...filteredPageThree.body.items,
  ].map((event) => event.configKey);
  assert.deepEqual(pagedFilteredKeys, Array.from({ length: 7 }, (_, index) => `${fixturePrefix}filtered-${index + 1}`),
    "filtered keyset pagination returns every original event exactly once and in order");
  assert.equal(pagedFilteredKeys.includes(`${fixturePrefix}filtered-new`), false,
    "a newly arrived event before the cursor boundary is not mixed into older pages");

  const refreshedFilteredPage = await request(filteredUrl, { token: adminToken });
  await expectStatus(refreshedFilteredPage, 200, "refreshing filtered history returns the newly arrived event");
  assert.equal(refreshedFilteredPage.body.total, 8, "a refreshed first page includes the new matching event in its total");
  assert.equal(refreshedFilteredPage.body.items[0].configKey, `${fixturePrefix}filtered-new`,
    "a refreshed filtered first page starts with the newest matching event");

  const refreshedPage = await request("/platform-admin/configurations/portal-access-history?limit=1000", {
    token: adminToken,
  });
  await expectStatus(refreshedPage, 200, "refreshing the first page sees newly arrived events");
  assert.equal(refreshedPage.body.items[0].configKey, `${fixturePrefix}filtered-new`,
    "the refreshed unfiltered first page starts with the newest event of any matching filter");
  assert.ok(refreshedPage.body.items.some((event) => event.configKey === `${fixturePrefix}new`),
    "the refreshed unfiltered page also includes the earlier newly arrived event");
  assert.notEqual(refreshedPage.body.nextCursor, firstPage.body.nextCursor,
    "a fresh first page advances its boundary when a newer event arrives");
  const invalidCursor = await request(
    "/platform-admin/configurations/portal-access-history?limit=1000&cursor=not-a-valid-cursor",
    { token: adminToken },
  );
  await expectStatus(invalidCursor, 400, "malformed history cursors are rejected");

  const largeModuleKey = `${fixturePrefix}large-module`;
  await pool.query(
    `INSERT INTO system_logs (user_id, action, module, entity_type, details, created_at)
     SELECT $1, 'portal_module.permission_changed', 'platform_admin', 'portal_module',
       json_build_object(
         'configKey', $2::text || 'large-' || event_number::text,
         'moduleKey', $3::text,
         'changes', json_build_array(json_build_object(
           'role', 'partner_admin', 'beforeEnabled', false, 'afterEnabled', true
         ))
       )::text,
       now() + interval '10 days' - event_number * interval '1 second'
     FROM generate_series(1, 20000) AS events(event_number)`,
    [adminId, fixturePrefix, largeModuleKey],
  );

  const largeHistoryUrl = `/platform-admin/configurations/portal-access-history?limit=50&portal=partner_admin&moduleKey=${encodeURIComponent(largeModuleKey)}&actor=user:${adminId}`;
  const largeQueryStartedAt = performance.now();
  const largePageOne = await request(largeHistoryUrl, { token: adminToken });
  const largeQueryDurationMs = performance.now() - largeQueryStartedAt;
  await expectStatus(largePageOne, 200, "large permission history is filtered and paged in the database");
  assert.ok(largeQueryDurationMs < 10000, `large history query should complete promptly; took ${Math.round(largeQueryDurationMs)}ms`);
  assert.equal(largePageOne.body.total, 20000, "large filtered history retains the exact total");
  assert.equal(largePageOne.body.items.length, 50, "the large query returns only one page");
  assert.deepEqual(largePageOne.body.items.map((event) => event.configKey),
    Array.from({ length: 50 }, (_, index) => `${fixturePrefix}large-${index + 1}`),
    "large history preserves newest-first order");
  assert.ok(largePageOne.body.nextCursor, "large history includes a continuation cursor");

  await pool.query(
    `INSERT INTO system_logs (user_id, action, module, entity_type, details, created_at)
     VALUES
       ($1, 'portal_module.permission_changed', 'platform_admin', 'portal_module', $2, now() + interval '11 days'),
       ($1, 'portal_module.permission_changed', 'platform_admin', 'portal_module', $3, now() + interval '11 days' - interval '1 second'),
       ($1, 'portal_module.permission_changed', 'platform_admin', 'portal_module', $4, now() + interval '11 days' - interval '2 seconds'),
       ($1, 'portal_module.permission_changed', 'platform_admin', 'portal_module', $5, now() + interval '11 days' - interval '3 seconds')`,
    [
      adminId,
      `{"configKey":"${fixturePrefix}invalid-json","moduleKey":"${largeModuleKey}","changes":[`,
      JSON.stringify({ configKey: `${fixturePrefix}invalid-changes`, moduleKey: largeModuleKey, changes: { role: "partner_admin" } }),
      JSON.stringify({ configKey: `${fixturePrefix}invalid-role`, moduleKey: largeModuleKey, changes: [{ role: "unknown", beforeEnabled: false, afterEnabled: true }] }),
      JSON.stringify({ configKey: `${fixturePrefix}invalid-booleans`, moduleKey: largeModuleKey, changes: [{ role: "partner_admin", beforeEnabled: "false", afterEnabled: true }] }),
    ],
  );

  const largePageTwo = await request(
    `${largeHistoryUrl}&cursor=${encodeURIComponent(largePageOne.body.nextCursor)}`,
    { token: adminToken },
  );
  await expectStatus(largePageTwo, 200, "large permission history continues safely after malformed detail rows");
  assert.equal(largePageTwo.body.total, 20000, "malformed or invalid details do not affect the exact filtered total");
  assert.deepEqual(largePageTwo.body.items.map((event) => event.configKey),
    Array.from({ length: 50 }, (_, index) => `${fixturePrefix}large-${index + 51}`),
    "large keyset pages continue in order without duplicates");

  const tiedModuleKey = `${fixturePrefix}timestamp-tie`;
  const tiedChanges = [
    { role: "partner_admin", beforeEnabled: false, afterEnabled: true },
    { role: "partner_admin", beforeEnabled: true, afterEnabled: false },
  ];
  await pool.query(
    `INSERT INTO system_logs (user_id, action, module, entity_type, details, created_at)
     VALUES
       ($1, 'portal_module.permission_changed', 'platform_admin', 'portal_module', $2, $4::timestamp),
       ($1, 'portal_module.permission_changed', 'platform_admin', 'portal_module', $3, $4::timestamp)`,
    [
      adminId,
      JSON.stringify({ configKey: `${fixturePrefix}tie-first`, moduleKey: tiedModuleKey, changes: tiedChanges }),
      JSON.stringify({ configKey: `${fixturePrefix}tie-second`, moduleKey: tiedModuleKey, changes: tiedChanges }),
      "2026-10-21 12:34:56.123456",
    ],
  );
  const tiedHistoryUrl = `/platform-admin/configurations/portal-access-history?limit=1&portal=partner_admin&moduleKey=${encodeURIComponent(tiedModuleKey)}&actor=user:${adminId}`;
  const tiedPageOne = await request(tiedHistoryUrl, { token: adminToken });
  await expectStatus(tiedPageOne, 200, "permission entries with identical timestamps are returned");
  assert.equal(tiedPageOne.body.total, 4, "each valid change is counted as a separate history event");
  assert.equal(tiedPageOne.body.items[0].configKey, `${fixturePrefix}tie-second`,
    "identical timestamps are ordered by descending audit ID");
  assert.ok(tiedPageOne.body.nextCursor);
  assert.equal(JSON.parse(Buffer.from(tiedPageOne.body.nextCursor, "base64url").toString("utf8")).changeIndex, 0);

  const tiedPageTwo = await request(
    `${tiedHistoryUrl}&cursor=${encodeURIComponent(tiedPageOne.body.nextCursor)}`,
    { token: adminToken },
  );
  await expectStatus(tiedPageTwo, 200, "the cursor continues within one multi-change audit row");
  assert.equal(tiedPageTwo.body.items[0].configKey, `${fixturePrefix}tie-second`);
  assert.equal(JSON.parse(Buffer.from(tiedPageTwo.body.nextCursor, "base64url").toString("utf8")).changeIndex, 1);

  const tiedPageThree = await request(
    `${tiedHistoryUrl}&cursor=${encodeURIComponent(tiedPageTwo.body.nextCursor)}`,
    { token: adminToken },
  );
  await expectStatus(tiedPageThree, 200, "the cursor advances to the next audit row with the same timestamp");
  assert.equal(tiedPageThree.body.items[0].configKey, `${fixturePrefix}tie-first`);
  assert.ok(tiedPageThree.body.nextCursor);

  const tiedPageFour = await request(
    `${tiedHistoryUrl}&cursor=${encodeURIComponent(tiedPageThree.body.nextCursor)}`,
    { token: adminToken },
  );
  await expectStatus(tiedPageFour, 200, "the final change in a tied audit row is returned once");
  assert.equal(tiedPageFour.body.items[0].configKey, `${fixturePrefix}tie-first`);
  assert.equal(tiedPageFour.body.nextCursor, null);
});

test("real HTTP sessions enforce tenant and lot scope and audit denied mutations", async (t) => {
  const cardPassPortalRoles = ["partner_admin", "lot_admin", "staff", "technical_admin"];
  const previousCardPassAccess = await pool.query(
    "SELECT role, enabled FROM vehicle_card_portal_access WHERE role = ANY($1::text[])",
    [cardPassPortalRoles],
  );
  t.after(async () => {
    try {
      const previousByRole = new Map(previousCardPassAccess.rows.map((row) => [row.role, row.enabled]));
      for (const role of cardPassPortalRoles) {
        if (previousByRole.has(role)) {
          await pool.query("UPDATE vehicle_card_portal_access SET enabled=$1 WHERE role=$2", [previousByRole.get(role), role]);
        } else {
          await pool.query("DELETE FROM vehicle_card_portal_access WHERE role=$1", [role]);
        }
      }
    } finally {
      await cleanupFixtures();
      process.off("SIGINT", handleSignal);
      process.off("SIGTERM", handleSignal);
    }
  });
  for (const role of cardPassPortalRoles) {
    await pool.query(
      `INSERT INTO vehicle_card_portal_access (role, enabled) VALUES ($1, true)
       ON CONFLICT (role) DO UPDATE SET enabled=true`,
      [role],
    );
  }

  const partnerA = await makePartner("a");
  const partnerB = await makePartner("b");
  const lotA = await makeLot(partnerA, "a");
  const lotA2 = await makeLot(partnerA, "a2");
  const lotB = await makeLot(partnerB, "b");
  const scoped = await seedScopedRecords(partnerA, partnerB, lotA, lotB);
  const dashboardFixtures = await seedDashboardFixtures();
  const superAdminId = await makeUser("super_admin", null);
  const partnerAdminUserId = await makeUser("partner_admin", partnerA);
  const lotAdminUserId = await makeUser("lot_admin", partnerA, lotA);
  const staffUserId = await makeUser("staff", partnerA, lotA);
  const technicalAdminId = await makeUser("technical_admin", partnerA, lotA);
  await t.test("lost or damaged ticket cases stay linked to one session and the assigned lot", async (testContext) => {
    const testTokens = [];
    testContext.after(async () => {
      if (testTokens.length) {
        await pool.query("DELETE FROM auth_sessions WHERE token_hash = ANY($1::text[])", [testTokens.map(tokenHash)]);
      }
    });
    const sessionId = await makeSession(lotA, "lost-ticket-source", "completed");
    const foreignSessionId = await makeSession(lotB, "lost-ticket-foreign", "completed");
    const ticketNumber = `HTTP-${suffix}-LOST-01`;
    const plateNumber = `KEEP${suffix}-lost-ticket-source`;
    await pool.query(
      `INSERT INTO tickets (ticket_number,session_id,lot_id,partner_id,plate_number,vehicle_type,ticket_type,status)
       VALUES ($1,$2,$3,$4,$5,'car','hourly','active')`,
      [ticketNumber, sessionId, lotA, partnerA, plateNumber],
    );
    const lotAdminToken = await makeSessionToken(lotAdminUserId);
    const staffToken = await makeSessionToken(staffUserId);
    testTokens.push(lotAdminToken, staffToken);
    const search = await request(`/tickets/lost-damaged/sessions?q=${encodeURIComponent(plateNumber)}`, { token: lotAdminToken });
    await expectStatus(search, 200, "Site Admin searches sessions inside the assigned lot");
    assert.equal(search.body.length, 1);
    assert.equal(search.body[0].id, sessionId);
    assert.equal(search.body[0].ticketNumber, ticketNumber);

    const input = { sessionId, type: "lost", reason: "Khách báo làm mất vé giấy", evidence: "Đã đối chiếu camera tại cổng vào" };
    const crossLotCreate = await request("/tickets/lost-damaged/cases", {
      method: "POST", token: lotAdminToken,
      body: { ...input, sessionId: foreignSessionId },
    });
    await expectStatus(crossLotCreate, 403, "Site Admin cannot submit a case for another lot's session");
    const created = await request("/tickets/lost-damaged/cases", { method: "POST", token: lotAdminToken, body: input });
    await expectStatus(created, 201, "Site Admin submits a lot-scoped case");
    assert.equal(created.body.sessionId, sessionId);
    assert.equal(created.body.lotId, lotA);
    assert.equal(created.body.ticketNumber, ticketNumber);
    assert.equal(created.body.status, "pending");
    assert.equal(created.body.submittedBy, lotAdminUserId);
    const duplicate = await request("/tickets/lost-damaged/cases", { method: "POST", token: lotAdminToken, body: input });
    await expectStatus(duplicate, 409, "a session cannot receive a duplicate lost/damaged case");
    const sessionSearchAfterCreate = await request(`/tickets/lost-damaged/sessions?q=${encodeURIComponent(plateNumber)}`, { token: lotAdminToken });
    assert.deepEqual(sessionSearchAfterCreate.body, [], "sessions with an existing case are omitted from new-case search");

    const staffReview = await request(`/tickets/lost-damaged/cases/${created.body.id}/review`, {
      method: "POST", token: staffToken, body: { decision: "approved", reason: "Đã xác minh hồ sơ" },
    });
    await expectStatus(staffReview, 403, "staff cannot decide lost/damaged ticket cases");
    const reviewed = await request(`/tickets/lost-damaged/cases/${created.body.id}/review`, {
      method: "POST", token: lotAdminToken, body: { decision: "approved", reason: "Đã xác minh hồ sơ" },
    });
    await expectStatus(reviewed, 200, "authorized Site Admin records a decision");
    assert.equal(reviewed.body.status, "approved");
    assert.equal(reviewed.body.reviewedBy, lotAdminUserId);
    assert.equal(reviewed.body.reviewReason, "Đã xác minh hồ sơ");
    assert.ok(reviewed.body.reviewedAt);
    const repeatedReview = await request(`/tickets/lost-damaged/cases/${created.body.id}/review`, {
      method: "POST", token: lotAdminToken, body: { decision: "rejected", reason: "Thử quyết định lần hai" },
    });
    await expectStatus(repeatedReview, 409, "a reviewed case cannot be decided again");
    const foreignLotAdminId = await makeUser("lot_admin", partnerB, lotB, `http-lost-ticket-foreign-${suffix}@example.invalid`);
    const foreignLotAdminToken = await makeSessionToken(foreignLotAdminId);
    testTokens.push(foreignLotAdminToken);
    await expectStatus(await request(`/tickets/lost-damaged/cases/${created.body.id}/review`, {
      method: "POST", token: foreignLotAdminToken, body: { decision: "rejected", reason: "Ngoài phạm vi bãi" },
    }), 404, "another Site Admin cannot locate or review this case");
    const { rows: [ticketCount] } = await pool.query("SELECT count(*)::int AS count FROM tickets WHERE session_id=$1", [sessionId]);
    assert.equal(ticketCount.count, 1, "the case workflow never creates a duplicate ticket record");
    const cases = await request("/tickets/lost-damaged/cases", { token: lotAdminToken });
    await expectStatus(cases, 200, "Site Admin reloads persisted cases");
    assert.equal(cases.body.length, 1);
    assert.equal(cases.body[0].status, "approved");
    assert.equal(cases.body[0].reviewedBy, lotAdminUserId);
  });
  await t.test("limited promotions serialize concurrent exits and idempotent retries", async (testContext) => {
    const testTokens = [];
    testContext.after(async () => {
      if (testTokens.length) {
        await pool.query("DELETE FROM auth_sessions WHERE token_hash = ANY($1::text[])", [testTokens.map(tokenHash)]);
      }
    });
    await pool.query("UPDATE parking_lots SET payment_mode='cash' WHERE id=$1", [lotA]);
    // Fees come from the lot's pricing rules; pin a realistic default tariff so the
    // fixed 1,000 VND promotion leaves an amount that still needs cash confirmation.
    const { rows: [tariff] } = await pool.query(
      `INSERT INTO pricing_rules (lot_id,name,vehicle_type,pricing_type,price_per_hour,is_default)
       VALUES ($1,'Promotion test tariff','car','hourly','15000',true) RETURNING id`,
      [lotA],
    );
    testContext.after(async () => { await pool.query("DELETE FROM pricing_rules WHERE id=$1", [tariff.id]); });
    const superAdminToken = await makeSessionToken(superAdminId);
    testTokens.push(superAdminToken);
    const sessionA = await makeSession(lotA, "promo-limit-a", "active");
    const sessionB = await makeSession(lotA, "promo-limit-b", "active");
    await pool.query(
      "UPDATE parking_sessions SET entry_time=now()-interval '2 hours', duration=120 WHERE id=ANY($1::int[])",
      [[sessionA, sessionB]],
    );
    const code = `HTTP-${suffix}-LIMIT-1`.toUpperCase();
    const { rows: [promotion] } = await pool.query(
      `INSERT INTO pricing_promotions
        (code,name,lot_id,vehicle_type,discount_type,discount_value,starts_at,ends_at,max_uses,status,submitted_by,approved_by,approved_at)
       VALUES ($1,'Concurrent final-use test',$2,'all','fixed','1000',now()-interval '1 hour',now()+interval '1 hour',1,'approved',$3,$3,now())
       RETURNING id`,
      [code, lotA, superAdminId],
    );
    const keys = [`${suffix}-promo-exit-a`, `${suffix}-promo-exit-b`];
    const attempts = await Promise.all([
      request(`/parking-sessions/${sessionA}/exit`, {
        method: "POST", token: superAdminToken, idempotencyKey: keys[0],
        body: { paymentMethod: "cash", promotionCode: code },
      }),
      request(`/parking-sessions/${sessionB}/exit`, {
        method: "POST", token: superAdminToken, idempotencyKey: keys[1],
        body: { paymentMethod: "cash", promotionCode: code },
      }),
    ]);
    assert.deepEqual(attempts.map((item) => item.status).sort(), [202, 409],
      "only one simultaneous checkout can reserve the last promotion use");
    const acceptedIndex = attempts.findIndex((item) => item.status === 202);
    const acceptedSessionId = acceptedIndex === 0 ? sessionA : sessionB;
    const rejectedSessionId = acceptedIndex === 0 ? sessionB : sessionA;
    const accepted = attempts[acceptedIndex];
    assert.equal(accepted.body.payment.status, "pending");
    const retry = await request(`/parking-sessions/${acceptedSessionId}/exit`, {
      method: "POST", token: superAdminToken, idempotencyKey: keys[acceptedIndex],
      body: { paymentMethod: "cash", promotionCode: code },
    });
    await expectStatus(retry, 202, "retry with the same key returns the existing promotion payment");
    assert.equal(retry.body.payment.transactionId, accepted.body.payment.transactionId);
    const { rows: redemptions } = await pool.query(
      `SELECT redemption.session_id,redemption.payment_order_id,redemption.snapshot,order_record.pricing_snapshot
       FROM pricing_promotion_redemptions AS redemption
       JOIN payment_orders AS order_record ON order_record.id=redemption.payment_order_id
       WHERE redemption.promotion_id=$1`,
      [promotion.id],
    );
    assert.equal(redemptions.length, 1, "one redemption is recorded for the remaining use");
    assert.equal(redemptions[0].session_id, acceptedSessionId);
    assert.equal(Number(redemptions[0].snapshot.discountAmount), 1000);
    assert.equal(redemptions[0].pricing_snapshot.promotionId, promotion.id);
    assert.equal(redemptions[0].pricing_snapshot.promotionCode, code);
    const { rows: [transactionCounts] } = await pool.query(
      `SELECT count(*) FILTER (WHERE session_id=$1)::int AS accepted,
              count(*) FILTER (WHERE session_id=$2)::int AS rejected
       FROM transactions WHERE session_id=ANY($3::int[])`,
      [acceptedSessionId, rejectedSessionId, [sessionA, sessionB]],
    );
    assert.equal(transactionCounts.accepted, 1, "idempotent retry does not create another transaction");
    assert.equal(transactionCounts.rejected, 0, "the losing checkout creates no payment record");
  });
  await t.test("Site Admin sees only the rejection reason for its own promotion and can resubmit", async (testContext) => {
    const testTokens = [];
    testContext.after(async () => {
      if (testTokens.length) {
        await pool.query("DELETE FROM auth_sessions WHERE token_hash = ANY($1::text[])", [testTokens.map(tokenHash)]);
      }
    });
    const lotAdminToken = await makeSessionToken(lotAdminUserId);
    const superAdminToken = await makeSessionToken(superAdminId);
    testTokens.push(lotAdminToken, superAdminToken);
    const foreignAdminId = await makeUser("lot_admin", partnerB, lotB, `http-promotion-foreign-${suffix}@example.invalid`);
    const foreignAdminToken = await makeSessionToken(foreignAdminId);
    testTokens.push(foreignAdminToken);
    const now = new Date();
    const promotion = await request("/pricing/site-promotions", {
      method: "POST", token: lotAdminToken,
      body: {
        code: `P-${suffix.toUpperCase()}-R`, name: "Ưu đãi cần bổ sung thông tin",
        vehicleType: "all", discountType: "fixed", discountValue: 1000,
        startsAt: new Date(now.getTime() - 60_000).toISOString(),
        endsAt: new Date(now.getTime() + 60 * 60_000).toISOString(),
        maxUses: 20, reviewReason: "Không được tự ghi lý do",
      },
    });
    await expectStatus(promotion, 201, "Site Admin creates a lot-scoped draft");
    assert.equal(promotion.body.lotId, lotA);
    assert.equal(promotion.body.reviewReason, null, "Site Admin cannot write a reviewer reason");
    const submitted = await request(`/pricing/site-promotions/${promotion.body.id}/submit`, {
      method: "POST", token: lotAdminToken,
    });
    await expectStatus(submitted, 200, "Site Admin submits the draft for review");
    const rejectionReason = "Cần bổ sung căn cứ áp dụng ưu đãi.";
    const rejected = await request(`/pricing/promotions/${promotion.body.id}/review`, {
      method: "POST", token: superAdminToken, body: { decision: "reject", reason: rejectionReason },
    });
    await expectStatus(rejected, 200, "Super Admin rejects the promotion with a reason");
    assert.equal(rejected.body.reviewReason, rejectionReason);
    const sitePromotions = await request("/pricing/site-promotions", { token: lotAdminToken });
    await expectStatus(sitePromotions, 200, "Site Admin reads promotions for its own lot");
    assert.equal(sitePromotions.body.find((item) => item.id === promotion.body.id)?.reviewReason, rejectionReason);
    const foreignPromotions = await request("/pricing/site-promotions", { token: foreignAdminToken });
    await expectStatus(foreignPromotions, 200, "another Site Admin reads only its own promotions");
    assert.equal(foreignPromotions.body.some((item) => item.id === promotion.body.id), false);
    const resubmitted = await request(`/pricing/site-promotions/${promotion.body.id}/submit`, {
      method: "POST", token: lotAdminToken,
    });
    await expectStatus(resubmitted, 200, "Site Admin resubmits after correcting the draft");
    assert.equal(resubmitted.body.status, "pending_approval");
    assert.equal(resubmitted.body.reviewReason, null, "the old decision reason is cleared for the new review round");
  });
  await t.test("portal preferences are private to each authenticated account", async () => {
    const accountAId = await makeUser("super_admin", null, null, `http-portal-pref-a-${suffix}@example.invalid`);
    const accountBId = await makeUser("super_admin", null, null, `http-portal-pref-b-${suffix}@example.invalid`);
    const accountAToken = await makeSessionToken(accountAId);
    const accountBToken = await makeSessionToken(accountBId);

    await expectStatus(await request("/auth/portal-preference"), 401, "portal preference requires authentication");
    await expectStatus(await request("/auth/portal-preference", {
      method: "PUT", body: { portalRole: "lot_admin" },
    }), 401, "portal preference updates require authentication");

    const initialA = await request("/auth/portal-preference", { token: accountAToken });
    const initialB = await request("/auth/portal-preference", { token: accountBToken });
    await expectStatus(initialA, 200, "account A reads its default portal preference");
    await expectStatus(initialB, 200, "account B reads its default portal preference");
    assert.deepEqual(initialA.body, { portalRole: "super_admin" });
    assert.deepEqual(initialB.body, { portalRole: "super_admin" });

    await expectStatus(await request("/auth/portal-preference", {
      token: accountAToken, method: "PUT", body: { portalRole: "lot_admin", userId: accountBId },
    }), 200, "account A saves its own preference even when an unrelated user ID is supplied");
    await expectStatus(await request("/auth/portal-preference", {
      token: accountBToken, method: "PUT", body: { portalRole: "support_noc" },
    }), 200, "account B saves a separate preference");
    await expectStatus(await request("/auth/portal-preference", {
      token: accountAToken, method: "PUT", body: { portalRole: "not_a_portal" },
    }), 400, "unsupported portal roles are rejected");

    const savedA = await request("/auth/portal-preference", { token: accountAToken });
    const savedB = await request("/auth/portal-preference", { token: accountBToken });
    assert.deepEqual(savedA.body, { portalRole: "lot_admin" }, "account A reads only its own saved portal");
    assert.deepEqual(savedB.body, { portalRole: "support_noc" }, "account B reads only its own saved portal");
    const accountProfile = await request("/auth/me", { token: accountAToken });
    assert.equal(accountProfile.body.preferredPortalRole, "lot_admin", "the saved choice is part of the user's profile");
  });
  const localEventA = randomUUID();
  const localEventB = randomUUID();

  await t.test("Super Admin can inspect and revoke account sessions; other roles cannot", async () => {
    const admin = await login("super_admin");
    const staffToken = await makeSessionToken(staffUserId);
    const sessions = await request(`/users/${staffUserId}/sessions`, { token: admin.token });
    await expectStatus(sessions, 200, "Super Admin can list account sessions");
    const session = sessions.body.find((item) => item.id && item.revokedAt === null);
    assert.ok(session, "session has a public identifier");
    assert.equal(JSON.stringify(sessions.body).includes("tokenHash"), false, "session hashes are not returned");
    assert.equal(JSON.stringify(sessions.body).includes(staffToken), false, "bearer tokens are not returned");

    await expectStatus(await request(`/users/${staffUserId}/sessions`, { token: (await login("staff")).token }), 403, "staff cannot inspect sessions");
    await expectStatus(await request(`/users/${staffUserId}/sessions/${session.id}/revoke`, {
      token: (await login("staff")).token, method: "POST", body: { reason: "unauthorized test attempt" },
    }), 403, "staff cannot revoke sessions");

    const revoked = await request(`/users/${staffUserId}/sessions/${session.id}/revoke`, {
      token: admin.token, method: "POST", body: { reason: "test revocation for security verification" },
    });
    await expectStatus(revoked, 200, "Super Admin revokes session");
    await expectStatus(await request("/auth/me", { token: staffToken }), 401, "revoked token can no longer authenticate");
    const { rows } = await pool.query(
      "SELECT actor_user_id,outcome FROM api_audit_logs WHERE action='AUTH_SESSION_REVOKED' AND resource_id=$1 ORDER BY id DESC LIMIT 1",
      [String(session.id)],
    );
    assert.equal(rows[0]?.actor_user_id, admin.userId, "audit identifies reviewer/actor");
    assert.match(rows[0]?.outcome ?? "", /test revocation for security verification/, "audit stores the reason");
  });

  await t.test("heartbeat retention warning threshold persists across API restart", async (retentionTest) => {
    retentionTest.after(async () => {
      await pool.query("UPDATE local_core_heartbeat_retention_status SET failure_alert_threshold=3 WHERE id=1");
    });
    const { rows: [installation] } = await pool.query(
      "SELECT id FROM local_installations WHERE lot_id=$1",
      [lotA],
    );
    assert.ok(installation, "test installation exists for the lot");
    await pool.query(
      `INSERT INTO local_core_heartbeat_history
         (installation_id,event_type,severity,status,message,occurred_at)
       VALUES ($1,'heartbeat','low','received',$2,now() - interval '181 days')`,
      [installation.id, `Status retention ${suffix}`],
    );
    const logger = { info() {}, error() {} };
    const firstSweep = await runLocalCoreHeartbeatRetentionSweep(
      retentionDatabaseFor(pool),
      logger,
    );
    assert.equal(firstSweep.status, "completed");
    assert.ok(firstSweep.deletedRows >= 1);

    const adminToken = await makeSessionToken(superAdminId);
    await expectStatus(await request("/local-core/heartbeat-retention/failure-threshold", {
      token: adminToken, method: "PUT", body: { failureAlertThreshold: 3 },
    }), 200, "Super Admin establishes a known heartbeat warning threshold");
    const thresholdBeforeUpdate = await request("/local-core/heartbeat-retention", { token: adminToken });
    await expectStatus(thresholdBeforeUpdate, 200, "Super Admin reads the current threshold before changing it");
    const thresholdHistoryBeforeUpdate = await request(
      "/local-core/heartbeat-retention/threshold-history?page=1&pageSize=10",
      { token: adminToken },
    );
    await expectStatus(thresholdHistoryBeforeUpdate, 200, "Super Admin reads threshold change history");
    const savedThreshold = await request("/local-core/heartbeat-retention/failure-threshold", {
      token: adminToken, method: "PUT", body: { failureAlertThreshold: 5 },
    });
    await expectStatus(savedThreshold, 200, "Super Admin saves heartbeat cleanup warning threshold");
    assert.equal(savedThreshold.body.failureAlertThreshold, 5);
    const sameThreshold = await request("/local-core/heartbeat-retention/failure-threshold", {
      token: adminToken, method: "PUT", body: { failureAlertThreshold: 5 },
    });
    await expectStatus(sameThreshold, 200, "saving the same threshold remains successful");
    const invalidThresholdPayloads = [
      { label: "missing threshold", body: {} },
      { label: "string threshold", body: { failureAlertThreshold: "6" } },
      { label: "null threshold", body: { failureAlertThreshold: null } },
      { label: "boolean threshold", body: { failureAlertThreshold: true } },
      ...[0, 11, 2.5].map((failureAlertThreshold) => ({
        label: `out-of-range or decimal threshold ${failureAlertThreshold}`,
        body: { failureAlertThreshold },
      })),
    ];
    for (const { label, body } of invalidThresholdPayloads) {
      const invalidThreshold = await request("/local-core/heartbeat-retention/failure-threshold", {
        token: adminToken, method: "PUT", body,
      });
      await expectStatus(invalidThreshold, 400, `direct request with ${label} is rejected`);
      const unchangedStatus = await request("/local-core/heartbeat-retention", { token: adminToken });
      await expectStatus(unchangedStatus, 200, "Super Admin can verify the saved warning threshold after a rejected request");
      assert.equal(
        unchangedStatus.body.failureAlertThreshold,
        5,
        `rejected ${label} must not change the saved setting or warning threshold`,
      );
    }
    const thresholdHistoryAfterRejectedUpdate = await request(
      "/local-core/heartbeat-retention/threshold-history?page=1&pageSize=10",
      { token: adminToken },
    );
    await expectStatus(thresholdHistoryAfterRejectedUpdate, 200, "Super Admin re-reads threshold change history");
    assert.equal(
      thresholdHistoryAfterRejectedUpdate.body.total,
      thresholdHistoryBeforeUpdate.body.total + 1,
      "an actual threshold change creates one history row; same-value and rejected updates do not",
    );
    const change = thresholdHistoryAfterRejectedUpdate.body.items[0];
    assert.equal(change.previousThreshold, thresholdBeforeUpdate.body.failureAlertThreshold);
    assert.equal(change.newThreshold, 5);
    assert.equal(change.changedByUserId, superAdminId);
    assert.equal(change.changedByName, "HTTP super_admin");
    assert.ok(change.changedAt, "threshold change history has a timestamp");

    for (const failureAlertThreshold of [1, 10]) {
      const boundaryThreshold = await request("/local-core/heartbeat-retention/failure-threshold", {
        token: adminToken, method: "PUT", body: { failureAlertThreshold },
      });
      await expectStatus(
        boundaryThreshold,
        200,
        `direct API request accepts heartbeat threshold boundary ${failureAlertThreshold}`,
      );
      assert.equal(boundaryThreshold.body.failureAlertThreshold, failureAlertThreshold);
      const persistedBoundary = await request("/local-core/heartbeat-retention", { token: adminToken });
      assert.equal(
        persistedBoundary.body.failureAlertThreshold,
        failureAlertThreshold,
        `API persists valid boundary threshold ${failureAlertThreshold}`,
      );
    }
    const restoredThreshold = await request("/local-core/heartbeat-retention/failure-threshold", {
      token: adminToken, method: "PUT", body: { failureAlertThreshold: 5 },
    });
    await expectStatus(restoredThreshold, 200, "Super Admin restores the test threshold before cleanup failure checks");
    const beforeHistoryInsertFailureStatus = await request("/local-core/heartbeat-retention", { token: adminToken });
    await expectStatus(beforeHistoryInsertFailureStatus, 200, "Super Admin reads the threshold before simulating an audit-history failure");
    const beforeHistoryInsertFailureHistory = await request(
      "/local-core/heartbeat-retention/threshold-history?page=1&pageSize=10",
      { token: adminToken },
    );
    await expectStatus(beforeHistoryInsertFailureHistory, 200, "Super Admin reads history before simulating an audit-history failure");
    const historyFailureSuffix = randomUUID().replaceAll("-", "");
    const historyFailureFunction = `reject_threshold_history_${historyFailureSuffix}`;
    const historyFailureTrigger = `reject_threshold_history_insert_${historyFailureSuffix}`;
    await pool.query(`
      CREATE FUNCTION ${historyFailureFunction}() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.new_threshold = 4 THEN
          RAISE EXCEPTION 'simulated threshold history insert failure';
        END IF;
        RETURN NEW;
      END
      $$;
    `);
    await pool.query(`
      CREATE TRIGGER ${historyFailureTrigger}
      BEFORE INSERT ON local_core_heartbeat_retention_threshold_history
      FOR EACH ROW EXECUTE FUNCTION ${historyFailureFunction}()
    `);
    try {
      const rejectedByHistoryFailure = await request("/local-core/heartbeat-retention/failure-threshold", {
        token: adminToken, method: "PUT", body: { failureAlertThreshold: 4 },
      });
      await expectStatus(rejectedByHistoryFailure, 500, "database history insert failure returns an API error");
      assert.equal(rejectedByHistoryFailure.body.error, "Không thể cập nhật ngưỡng cảnh báo heartbeat.");

      const afterHistoryInsertFailureStatus = await request("/local-core/heartbeat-retention", { token: adminToken });
      await expectStatus(afterHistoryInsertFailureStatus, 200, "Super Admin verifies the threshold after failed history insert");
      assert.equal(
        afterHistoryInsertFailureStatus.body.failureAlertThreshold,
        beforeHistoryInsertFailureStatus.body.failureAlertThreshold,
        "failed history insert rolls back the threshold update",
      );
      const afterHistoryInsertFailureHistory = await request(
        "/local-core/heartbeat-retention/threshold-history?page=1&pageSize=10",
        { token: adminToken },
      );
      await expectStatus(afterHistoryInsertFailureHistory, 200, "Super Admin verifies history after failed history insert");
      assert.equal(
        afterHistoryInsertFailureHistory.body.total,
        beforeHistoryInsertFailureHistory.body.total,
        "failed history insert leaves no partial audit-history row",
      );
    } finally {
      await pool.query(`DROP TRIGGER IF EXISTS ${historyFailureTrigger} ON local_core_heartbeat_retention_threshold_history`);
      await pool.query(`DROP FUNCTION IF EXISTS ${historyFailureFunction}()`);
    }
    const successfulResponse = await request("/local-core/heartbeat-retention", { token: adminToken });
    await expectStatus(successfulResponse, 200, "Super Admin reads successful retention run status");
    assert.equal(successfulResponse.body.failureAlertThreshold, 5);
    assert.ok(successfulResponse.body.lastCompletedAt);
    assert.ok(successfulResponse.body.lastDeletedRows >= 1);

    const competingPool = new pg.Pool({ connectionString: testDatabaseUrl, max: 1 });
    retentionTest.after(() => competingPool.end());
    await pool.query(
      `INSERT INTO local_core_heartbeat_history
         (installation_id,event_type,severity,status,message,occurred_at)
       VALUES ($1,'heartbeat','low','received',$2,now() - interval '181 days')`,
      [installation.id, `Concurrent retention ${suffix}`],
    );
    let unblockFirstDelete;
    let signalFirstDelete;
    const firstDeleteStarted = new Promise((resolve) => { signalFirstDelete = resolve; });
    const firstDeleteGate = new Promise((resolve) => { unblockFirstDelete = resolve; });
    const firstInstanceDatabase = retentionDatabaseFor(pool, async (sql, values, executor) => {
        if (sql.includes("DELETE FROM local_core_heartbeat_history")) {
          signalFirstDelete();
          await firstDeleteGate;
        }
        return executor.query(sql, values);
      });
    let firstInstanceRun;
    try {
      const [{ maxRunIdBeforeConcurrentSweep }] = (await pool.query(
        "SELECT COALESCE(MAX(id),0) AS \"maxRunIdBeforeConcurrentSweep\" FROM local_core_heartbeat_retention_runs",
      )).rows;
      firstInstanceRun = runLocalCoreHeartbeatRetentionSweep(firstInstanceDatabase, logger);
      await firstDeleteStarted;
      const [activeRun] = (await pool.query(
        `SELECT id,status,error FROM local_core_heartbeat_retention_runs
         WHERE status='running' AND id>$1 ORDER BY id DESC LIMIT 1`,
        [maxRunIdBeforeConcurrentSweep],
      )).rows;
      assert.ok(activeRun, "first database instance has an active retention run");
      const competingInstanceRun = await runLocalCoreHeartbeatRetentionSweep(
        retentionDatabaseFor(competingPool),
        logger,
      );
      assert.deepEqual(competingInstanceRun, { status: "skipped" }, "a second database instance cannot overlap the active sweep");
      const [stillActiveRun] = (await pool.query(
        "SELECT status,error FROM local_core_heartbeat_retention_runs WHERE id=$1",
        [activeRun.id],
      )).rows;
      assert.equal(stillActiveRun.status, "running", "the competing instance does not mark an active run as failed");
      assert.equal(stillActiveRun.error, null);

      unblockFirstDelete();
      const firstInstanceResult = await firstInstanceRun;
      assert.equal(firstInstanceResult.status, "completed");

      await pool.query(
        `INSERT INTO local_core_heartbeat_history
           (installation_id,event_type,severity,status,message,occurred_at)
         VALUES ($1,'heartbeat','low','received',$2,now() - interval '181 days')`,
        [installation.id, `Released retention ${suffix}`],
      );
      const afterRelease = await runLocalCoreHeartbeatRetentionSweep(
        retentionDatabaseFor(competingPool),
        logger,
      );
      assert.equal(afterRelease.status, "completed", "the next instance can acquire the released lease");
      assert.ok(afterRelease.deletedRows >= 1);

      await pool.query(
        `UPDATE local_core_heartbeat_retention_status
         SET lease_owner='simulated-crashed-instance',lease_expires_at=now() - interval '1 second'
         WHERE id=1`,
      );
      await pool.query(
        `INSERT INTO local_core_heartbeat_history
           (installation_id,event_type,severity,status,message,occurred_at)
         VALUES ($1,'heartbeat','low','received',$2,now() - interval '181 days')`,
        [installation.id, `Expired retention lease ${suffix}`],
      );
      const afterExpiredLease = await runLocalCoreHeartbeatRetentionSweep(
        retentionDatabaseFor(competingPool),
        logger,
      );
      assert.equal(afterExpiredLease.status, "completed", "a process-failure lease expiry allows a later sweep to recover");
      assert.ok(afterExpiredLease.deletedRows >= 1);
    } finally {
      unblockFirstDelete();
      if (firstInstanceRun) await firstInstanceRun;
    }

    const [{ maxRunIdBeforeCrash }] = (await pool.query(
      "SELECT COALESCE(MAX(id),0) AS \"maxRunIdBeforeCrash\" FROM local_core_heartbeat_retention_runs",
    )).rows;
    const workerScript = [
      'import pg from "pg";',
      'import { runLocalCoreHeartbeatRetentionSweep } from "./src/lib/local-core-heartbeat-retention.ts";',
      'const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });',
      'const database = { async query(sql, values) {',
      '  const result = await pool.query(sql, values);',
      '  if (sql.includes("DELETE FROM local_core_heartbeat_history")) {',
      '    process.stdout.write("SWEEP_HELD\\n");',
      '    await new Promise(() => {});',
      '  }',
      '  return result;',
      '} };',
      'await runLocalCoreHeartbeatRetentionSweep(database, { info() {}, error() {} });',
    ].join("\n");
    const crashProcess = spawn(
      process.execPath,
      ["--experimental-strip-types", "--input-type=module", "-e", workerScript],
      {
        cwd: process.cwd(),
        env: { ...integrationEnv, DATABASE_URL: testDatabaseUrl },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let workerOutput = "";
    let workerError = "";
    crashProcess.stdout.on("data", (chunk) => { workerOutput += chunk.toString(); });
    crashProcess.stderr.on("data", (chunk) => { workerError += chunk.toString(); });
    try {
      let leaseHeld = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (workerOutput.includes("SWEEP_HELD")) {
          leaseHeld = true;
          break;
        }
        if (crashProcess.exitCode !== null) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(leaseHeld, true, `worker reaches cleanup while holding lease; stderr=${workerError}`);
      const [crashedRun] = (await pool.query(
        `SELECT id,status FROM local_core_heartbeat_retention_runs
         WHERE id>$1 AND status='running' ORDER BY id DESC LIMIT 1`,
        [maxRunIdBeforeCrash],
      )).rows;
      assert.ok(crashedRun, "the process holds a persisted running sweep");
      const [heldLease] = (await pool.query(
        "SELECT lease_owner,lease_expires_at FROM local_core_heartbeat_retention_status WHERE id=1",
      )).rows;
      assert.ok(heldLease.lease_owner, "the process holds the database lease");
      assert.ok(new Date(heldLease.lease_expires_at).getTime() > Date.now());

      const workerExit = new Promise((resolve) => crashProcess.once("exit", resolve));
      crashProcess.kill("SIGKILL");
      await workerExit;
      const [runAfterCrash] = (await pool.query(
        "SELECT status,error FROM local_core_heartbeat_retention_runs WHERE id=$1",
        [crashedRun.id],
      )).rows;
      assert.equal(runAfterCrash.status, "running", "the killed process cannot write a graceful failure state");

      await pool.query(
        `UPDATE local_core_heartbeat_retention_status
         SET lease_expires_at=now() + interval '500 milliseconds'
         WHERE id=1 AND lease_owner IS NOT NULL`,
      );
      let leaseExpired = false;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const { rows: [leaseState] } = await pool.query(
          "SELECT lease_expires_at <= now() AS expired FROM local_core_heartbeat_retention_status WHERE id=1",
        );
        if (leaseState?.expired) {
          leaseExpired = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(leaseExpired, true, "the lease expires after the crashed worker stops renewing it");

      const replacementSweep = await runLocalCoreHeartbeatRetentionSweep(
        { query: pool.query.bind(pool) },
        logger,
      );
      assert.equal(replacementSweep.status, "completed", "a new worker takes over after the lease expires");
      const [settledOldRun] = (await pool.query(
        "SELECT status,error FROM local_core_heartbeat_retention_runs WHERE id=$1",
        [crashedRun.id],
      )).rows;
      assert.equal(settledOldRun.status, "error");
      assert.equal(settledOldRun.error, "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết.");
      const [replacementRun] = (await pool.query(
        "SELECT id,status FROM local_core_heartbeat_retention_runs ORDER BY id DESC LIMIT 1",
      )).rows;
      assert.ok(replacementRun.id > crashedRun.id);
      assert.equal(replacementRun.status, "completed");
    } finally {
      // A process stopped by a signal keeps exitCode null (signalCode is set); waiting for "exit" again would never resolve.
      if (crashProcess.exitCode === null && crashProcess.signalCode === null) {
        const workerExit = new Promise((resolve) => crashProcess.once("exit", resolve));
        crashProcess.kill("SIGKILL");
        await workerExit;
      }
    }

    const beforeCleanupMarker = `Crash before cleanup ${suffix}`;
    await pool.query(
      `INSERT INTO local_core_heartbeat_history
         (installation_id,event_type,severity,status,message,occurred_at)
       VALUES ($1,'heartbeat','low','received',$2,now() - interval '181 days')`,
      [installation.id, beforeCleanupMarker],
    );
    const [{ maxRunIdBeforeEarlyCrash }] = (await pool.query(
      "SELECT COALESCE(MAX(id),0) AS \"maxRunIdBeforeEarlyCrash\" FROM local_core_heartbeat_retention_runs",
    )).rows;
    const beforeCleanupWorkerScript = [
      'import pg from "pg";',
      'import { runLocalCoreHeartbeatRetentionSweep } from "./src/lib/local-core-heartbeat-retention.ts";',
      'const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });',
      'const database = { async query(sql, values) {',
      '  if (sql.includes("DELETE FROM local_core_heartbeat_history")) {',
      '    process.stdout.write("BEFORE_CLEANUP\\n");',
      '    await new Promise(() => {});',
      '  }',
      '  return pool.query(sql, values);',
      '} };',
      'await runLocalCoreHeartbeatRetentionSweep(database, { info() {}, error() {} });',
    ].join("\n");
    const earlyCrashProcess = spawn(
      process.execPath,
      ["--experimental-strip-types", "--input-type=module", "-e", beforeCleanupWorkerScript],
      {
        cwd: process.cwd(),
        env: { ...integrationEnv, DATABASE_URL: testDatabaseUrl },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let earlyWorkerOutput = "";
    let earlyWorkerError = "";
    earlyCrashProcess.stdout.on("data", (chunk) => { earlyWorkerOutput += chunk.toString(); });
    earlyCrashProcess.stderr.on("data", (chunk) => { earlyWorkerError += chunk.toString(); });
    try {
      let stoppedBeforeCleanup = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (earlyWorkerOutput.includes("BEFORE_CLEANUP")) {
          stoppedBeforeCleanup = true;
          break;
        }
        if (earlyCrashProcess.exitCode !== null) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(
        stoppedBeforeCleanup,
        true,
        `worker stops after persisting its run but before issuing cleanup; stderr=${earlyWorkerError}`,
      );
      const [earlyCrashedRun] = (await pool.query(
        `SELECT id,status FROM local_core_heartbeat_retention_runs
         WHERE id>$1 AND status='running' ORDER BY id DESC LIMIT 1`,
        [maxRunIdBeforeEarlyCrash],
      )).rows;
      assert.ok(earlyCrashedRun, "the pre-cleanup process has persisted its running sweep");
      const [{ rows: [earlyLease] }, { rows: [preservedMarker] }] = await Promise.all([
        pool.query("SELECT lease_owner,lease_expires_at FROM local_core_heartbeat_retention_status WHERE id=1"),
        pool.query("SELECT id FROM local_core_heartbeat_history WHERE message=$1", [beforeCleanupMarker]),
      ]);
      assert.ok(earlyLease.lease_owner, "the pre-cleanup process holds the database lease");
      assert.ok(new Date(earlyLease.lease_expires_at).getTime() > Date.now());
      assert.ok(preservedMarker, "the heartbeat remains untouched before cleanup starts");

      const earlyWorkerExit = new Promise((resolve) => earlyCrashProcess.once("exit", resolve));
      earlyCrashProcess.kill("SIGKILL");
      await earlyWorkerExit;
      const [stillRunningEarlyRun] = (await pool.query(
        "SELECT status,error FROM local_core_heartbeat_retention_runs WHERE id=$1",
        [earlyCrashedRun.id],
      )).rows;
      assert.equal(stillRunningEarlyRun.status, "running", "the killed pre-cleanup process cannot finalize its run");

      await pool.query(
        `UPDATE local_core_heartbeat_retention_status
         SET lease_expires_at=now() + interval '500 milliseconds'
         WHERE id=1 AND lease_owner IS NOT NULL`,
      );
      let earlyLeaseExpired = false;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const { rows: [leaseState] } = await pool.query(
          "SELECT lease_expires_at <= now() AS expired FROM local_core_heartbeat_retention_status WHERE id=1",
        );
        if (leaseState?.expired) {
          earlyLeaseExpired = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(earlyLeaseExpired, true, "the pre-cleanup lease expires after the worker stops");

      const recoveredBeforeCleanup = await runLocalCoreHeartbeatRetentionSweep(
        { query: pool.query.bind(pool) },
        logger,
      );
      assert.equal(recoveredBeforeCleanup.status, "completed");
      assert.ok(recoveredBeforeCleanup.deletedRows >= 1, "replacement cleanup removes the untouched expired heartbeat");
      const [settledEarlyRun] = (await pool.query(
        "SELECT status,error FROM local_core_heartbeat_retention_runs WHERE id=$1",
        [earlyCrashedRun.id],
      )).rows;
      assert.equal(settledEarlyRun.status, "error", "replacement sweep finalizes the pre-cleanup run as interrupted");
      assert.equal(settledEarlyRun.error, "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết.");
      const [{ rows: [removedMarker] }, { rows: [replacementAfterEarlyCrash] }] = await Promise.all([
        pool.query("SELECT id FROM local_core_heartbeat_history WHERE message=$1", [beforeCleanupMarker]),
        pool.query("SELECT id,status FROM local_core_heartbeat_retention_runs ORDER BY id DESC LIMIT 1"),
      ]);
      assert.equal(removedMarker, undefined, "replacement cleanup removes the row left untouched by the crashed process");
      assert.ok(replacementAfterEarlyCrash.id > earlyCrashedRun.id);
      assert.equal(replacementAfterEarlyCrash.status, "completed");
    } finally {
      if (earlyCrashProcess.exitCode === null && earlyCrashProcess.signalCode === null) {
        const earlyWorkerExit = new Promise((resolve) => earlyCrashProcess.once("exit", resolve));
        earlyCrashProcess.kill("SIGKILL");
        await earlyWorkerExit;
      }
      await pool.query(
        `UPDATE local_core_heartbeat_retention_status
         SET lease_expires_at=now() - interval '1 second'
         WHERE id=1 AND lease_owner IS NOT NULL
           AND EXISTS (
             SELECT 1 FROM local_core_heartbeat_retention_runs
             WHERE id>$1 AND status='running'
           )`,
        [maxRunIdBeforeEarlyCrash],
      );
    }

    const slowQueryMarker = `Lease timeout fence ${suffix}`;
    const slowQueryFunction = `expire_heartbeat_lease_${suffix}`;
    const slowQueryTrigger = `expire_heartbeat_lease_trigger_${suffix}`;
    await pool.query(`
      CREATE FUNCTION ${slowQueryFunction}() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE local_core_heartbeat_retention_status
        SET lease_expires_at=now() - interval '1 millisecond'
        WHERE id=1;
        PERFORM pg_sleep(0.5);
        RETURN OLD;
      END
      $$
    `);
    await pool.query(`
      CREATE TRIGGER ${slowQueryTrigger}
      BEFORE DELETE ON local_core_heartbeat_history
      FOR EACH ROW WHEN (OLD.message = '${slowQueryMarker}')
      EXECUTE FUNCTION ${slowQueryFunction}()
    `);
    try {
      await pool.query(
        `INSERT INTO local_core_heartbeat_history
           (installation_id,event_type,severity,status,message,occurred_at)
         VALUES ($1,'heartbeat','low','received',$2,now() - interval '181 days')`,
        [installation.id, slowQueryMarker],
      );
      let signalSlowDelete;
      const slowDeleteStarted = new Promise((resolve) => { signalSlowDelete = resolve; });
      const slowQueryDatabase = retentionDatabaseFor(pool, async (sql, values, executor) => {
        if (sql.includes("DELETE FROM local_core_heartbeat_history") && !slowDeleteStartedResolved) {
          slowDeleteStartedResolved = true;
          signalSlowDelete();
        }
        return executor.query(sql, values);
      });
      let slowDeleteStartedResolved = false;
      const firstRunBeforeFence = Number((await pool.query(
        "SELECT COALESCE(MAX(id),0) AS id FROM local_core_heartbeat_retention_runs",
      )).rows[0].id);
      const slowQueryRun = runLocalCoreHeartbeatRetentionSweep(
        slowQueryDatabase,
        logger,
        new Date(),
        { leaseMs: 200 },
      );
      await slowDeleteStarted;
      await new Promise((resolve) => setTimeout(resolve, 75));
      const competingRun = runLocalCoreHeartbeatRetentionSweep(
        retentionDatabaseFor(competingPool),
        logger,
      );
      const competingResult = await competingRun;
      assert.equal(competingResult.status, "skipped", "a competing instance cannot acquire the row lock while the expired lease holder is still executing");
      const firstResult = await slowQueryRun;
      assert.equal(firstResult.status, "skipped", "the expired owner stops before its next write");
      const recoveryResult = await runLocalCoreHeartbeatRetentionSweep(
        retentionDatabaseFor(competingPool),
        logger,
      );
      assert.equal(recoveryResult.status, "completed", "a fresh attempt acquires the lease after the long query releases its fence");
      const fencedRuns = (await pool.query(
        `SELECT status FROM local_core_heartbeat_retention_runs
         WHERE id > $1 ORDER BY id ASC`,
        [firstRunBeforeFence],
      )).rows;
      assert.deepEqual(
        fencedRuns.map((run) => run.status),
        ["error", "completed"],
        "the expired owner's run is recovered by the new owner instead of being marked complete by the old query",
      );
    } finally {
      await pool.query(`DROP TRIGGER IF EXISTS ${slowQueryTrigger} ON local_core_heartbeat_history`);
      await pool.query(`DROP FUNCTION IF EXISTS ${slowQueryFunction}()`);
    }

    const [{ maxRunIdBeforeRestart }] = (await pool.query(
      "SELECT COALESCE(MAX(id),0) AS \"maxRunIdBeforeRestart\" FROM local_core_heartbeat_retention_runs",
    )).rows;
    await restartIntegrationApi();
    const restartedStatus = await request("/local-core/heartbeat-retention", { token: adminToken });
    await expectStatus(restartedStatus, 200, "saved warning threshold survives a fresh API process");
    assert.equal(restartedStatus.body.failureAlertThreshold, 5);
    let readyRetentionStatus = restartedStatus;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const { rows: [latestRun] } = await pool.query(
        `SELECT id,status FROM local_core_heartbeat_retention_runs
         ORDER BY id DESC LIMIT 1`,
      );
      if (
        latestRun
        && latestRun.id > Number(maxRunIdBeforeRestart)
        && latestRun.status === "completed"
        && readyRetentionStatus.body.status === "completed"
      ) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
      readyRetentionStatus = await request("/local-core/heartbeat-retention", { token: adminToken });
      await expectStatus(readyRetentionStatus, 200, "API startup cleanup settles before failure-persistence assertions");
    }
    assert.equal(readyRetentionStatus.body.status, "completed", "API startup retention run settles before the failure tests");
    const lastCompletedAt = readyRetentionStatus.body.lastCompletedAt;
    const lastDeletedRows = readyRetentionStatus.body.lastDeletedRows;
    const invalidAfterRestart = await request("/local-core/heartbeat-retention/failure-threshold", {
      token: adminToken, method: "PUT", body: { failureAlertThreshold: 11 },
    });
    await expectStatus(invalidAfterRestart, 400, "invalid threshold remains rejected after API restart");
    assert.equal((await request("/local-core/heartbeat-retention", { token: adminToken })).body.failureAlertThreshold, 5);
    assert.ok(lastCompletedAt);
    assert.ok(lastDeletedRows >= 0);

    const failingDatabase = retentionDatabaseFor(pool, (sql, values, executor) =>
      sql.includes("DELETE FROM local_core_heartbeat_history")
        ? Promise.reject(new Error("connection password=private-test-value"))
        : executor.query(sql, values));
    const failedSweep = await runLocalCoreHeartbeatRetentionSweep(failingDatabase, logger);
    assert.equal(failedSweep.status, "error");
    assert.equal((await runLocalCoreHeartbeatRetentionSweep(failingDatabase, logger)).status, "error");
    assert.equal((await runLocalCoreHeartbeatRetentionSweep(failingDatabase, logger)).status, "error");

    const failedResponse = await request("/local-core/heartbeat-retention", { token: adminToken });
    await expectStatus(failedResponse, 200, "Super Admin reads status after a failed sweep");
    assert.equal(failedResponse.body.status, "error");
    assert.equal(failedResponse.body.consecutiveFailures, 3);
    assert.equal(failedResponse.body.failureAlertThreshold, 5);
    assert.ok(failedResponse.body.lastFailureAt);
    assert.equal(failedResponse.body.lastCompletedAt, lastCompletedAt);
    assert.equal(failedResponse.body.lastDeletedRows, lastDeletedRows);
    assert.equal(failedResponse.body.lastError, "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết.");
    assert.equal(JSON.stringify(failedResponse.body).includes("private-test-value"), false);

    const failedHistoryResponse = await request("/local-core/heartbeat-retention/history?page=1&pageSize=10", { token: adminToken });
    await expectStatus(failedHistoryResponse, 200, "Super Admin reads sanitized retention history");
    assert.ok(failedHistoryResponse.body.items.filter((run) => run.status === "error").every((run) =>
      run.error === "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết."));
    assert.equal(JSON.stringify(failedHistoryResponse.body).includes("private-test-value"), false);

    const legacyRunStartedAt = new Date(Date.now() - 2 * 60 * 60_000);
    const legacyRunInsert = await pool.query(
      `INSERT INTO local_core_heartbeat_retention_runs
         (started_at, completed_at, status, deleted_rows, error)
       VALUES ($1, $2, 'error', 0, $3)
       RETURNING id`,
      [
        legacyRunStartedAt,
        new Date(legacyRunStartedAt.getTime() + 30_000),
        "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết.",
      ],
    );
    const legacyHistoryResponse = await request(
      "/local-core/heartbeat-retention/history?page=1&pageSize=100",
      { token: adminToken },
    );
    await expectStatus(legacyHistoryResponse, 200, "history validates rows inserted without the recovery-count column");
    const legacyRun = legacyHistoryResponse.body.items.find((run) => run.id === legacyRunInsert.rows[0].id);
    assert.ok(legacyRun, "the pre-recovery run remains present in history");
    assert.equal(legacyRun.recoveredAbandonedRuns, 0);
    assert.equal(legacyRun.status, "error");
    assert.equal(legacyRun.error, "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết.");

    const recoveredSweep = await runLocalCoreHeartbeatRetentionSweep(
      retentionDatabaseFor(pool),
      logger,
    );
    assert.equal(recoveredSweep.status, "completed");
    const recoveredResponse = await request("/local-core/heartbeat-retention", { token: adminToken });
    await expectStatus(recoveredResponse, 200, "Super Admin sees the warning reset after a successful sweep");
    assert.equal(recoveredResponse.body.consecutiveFailures, 0);
    assert.equal(recoveredResponse.body.lastFailureAt, null);

    let rejectRunErrorUpdate = true;
    let rejectHistoryDelete = true;
    const runErrorWriteFailureDatabase = retentionDatabaseFor(pool, (sql, values, executor) => {
        if (rejectHistoryDelete && sql.includes("DELETE FROM local_core_heartbeat_history")) {
          rejectHistoryDelete = false;
          return Promise.reject(new Error("simulated retention sweep failure"));
        }
        if (rejectRunErrorUpdate && sql.includes("UPDATE local_core_heartbeat_retention_runs") && sql.includes("status='error'")) {
          rejectRunErrorUpdate = false;
          return Promise.reject(new Error("simulated run error-state write failure"));
        }
        return executor.query(sql, values);
      });
    const failedRunStateWrite = await runLocalCoreHeartbeatRetentionSweep(runErrorWriteFailureDatabase, logger);
    assert.deepEqual(failedRunStateWrite, { status: "error" });
    const runWriteFailureStatus = await request("/local-core/heartbeat-retention", { token: adminToken });
    await expectStatus(runWriteFailureStatus, 200, "Super Admin sees a failure when run history cannot be updated");
    assert.equal(runWriteFailureStatus.body.status, "error", "the overall status write is attempted independently");
    const runWriteFailureHistory = await request("/local-core/heartbeat-retention/history?page=1&pageSize=10", { token: adminToken });
    await expectStatus(runWriteFailureHistory, 200, "Super Admin inspects the run with an unpersisted failure state");
    const recentOrphanedRun = runWriteFailureHistory.body.items[0];
    assert.equal(recentOrphanedRun.status, "running", "a recent unresolved sweep remains running in history");
    assert.ok(recentOrphanedRun.id);
    const staleStartedAt = new Date(Date.now() - 61 * 60_000);
    await pool.query(
      "UPDATE local_core_heartbeat_retention_runs SET started_at=$1 WHERE id=$2",
      [staleStartedAt, recentOrphanedRun.id],
    );
    const staleRunHistory = await request("/local-core/heartbeat-retention/history?page=1&pageSize=100", { token: adminToken });
    await expectStatus(staleRunHistory, 200, "Super Admin sees an unresolved stale sweep as a failure");
    const staleOrphanedRun = staleRunHistory.body.items.find((run) => run.id === recentOrphanedRun.id);
    assert.equal(staleOrphanedRun.status, "error", "stale running rows are projected as errors");
    assert.equal(staleOrphanedRun.error, "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết.");
    const [stillUnresolvedRun] = (await pool.query(
      "SELECT status,error FROM local_core_heartbeat_retention_runs WHERE id=$1",
      [recentOrphanedRun.id],
    )).rows;
    assert.equal(stillUnresolvedRun.status, "running", "history projection does not prematurely mutate persistence");
    assert.equal(stillUnresolvedRun.error, null);

    const recoveredOrphanSweep = await runLocalCoreHeartbeatRetentionSweep(
      retentionDatabaseFor(pool),
      logger,
    );
    assert.equal(recoveredOrphanSweep.status, "completed");
    const recoveredOrphanHistory = await request("/local-core/heartbeat-retention/history?page=1&pageSize=100", { token: adminToken });
    await expectStatus(recoveredOrphanHistory, 200, "Super Admin sees older failed runs settled after a successful retry");
    const recoveredOrphan = recoveredOrphanHistory.body.items.find((run) => run.id === recentOrphanedRun.id);
    assert.equal(recoveredOrphan.status, "error");
    assert.equal(recoveredOrphan.error, "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết.");
    const recoveryRun = recoveredOrphanHistory.body.items.find((run) => run.recoveredAbandonedRuns > 0);
    assert.ok(recoveryRun, "history identifies the successful run that recovered an abandoned predecessor");
    assert.ok(recoveryRun.recoveredAbandonedRuns >= 1);
    const directlyLinkedRecoveryRun = await request(
      `/local-core/heartbeat-retention/history?runId=${recoveryRun.id}`,
      { token: adminToken },
    );
    await expectStatus(directlyLinkedRecoveryRun, 200, "Super Admin can open a recovery sweep by ID");
    assert.equal(directlyLinkedRecoveryRun.body.items.length, 1);
    assert.equal(directlyLinkedRecoveryRun.body.items[0].id, recoveryRun.id);
    const missingRecoveryRun = await request(
      `/local-core/heartbeat-retention/history?runId=${recoveryRun.id + 987654321}`,
      { token: adminToken },
    );
    await expectStatus(missingRecoveryRun, 200, "a pruned sweep is safely returned as an empty history result");
    assert.deepEqual(missingRecoveryRun.body.items, []);
    const invalidRecoveryRunId = await request(
      `/local-core/heartbeat-retention/history?runId=${recoveryRun.id}.5`,
      { token: adminToken },
    );
    await expectStatus(invalidRecoveryRunId, 400, "fractional recovery run IDs are rejected");
    const linkedRecoveryRunForPartner = await request(
      `/local-core/heartbeat-retention/history?runId=${recoveryRun.id}`,
      { token: await makeSessionToken(partnerAdminUserId) },
    );
    await expectStatus(linkedRecoveryRunForPartner, 403, "partner admin cannot open Super Admin recovery history");
    const [persistedRecoveredOrphan] = (await pool.query(
      "SELECT status,error FROM local_core_heartbeat_retention_runs WHERE id=$1",
      [recentOrphanedRun.id],
    )).rows;
    assert.equal(persistedRecoveredOrphan.status, "error", "a successful retry settles the persisted stale run");
    assert.equal(persistedRecoveredOrphan.error, "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết.");
    const recoveredOrphanStatus = await request("/local-core/heartbeat-retention", { token: adminToken });
    assert.equal(recoveredOrphanStatus.body.status, "completed");
    const recoveryAlertNonAdmin = await request("/local-core/heartbeat-retention", {
      token: await makeSessionToken(partnerAdminUserId),
    });
    await expectStatus(recoveryAlertNonAdmin, 403, "partner admin cannot read global recovery-warning status");
    assert.equal(JSON.stringify(recoveryAlertNonAdmin.body).includes("recentRecoveryRuns"), false);

    const recoveryAlertFixtureIds = [];
    const alertHistoryFixtureIds = [];
    const siteFeedAlertFixtureIds = [];
    const alertOperatorFixtureUserIds = [];
    try {
      await pool.query(
        "DELETE FROM alerts WHERE alert_type=$1 AND local_installation_id IS NULL",
        ["local_core_heartbeat_retention_recovery"],
      );
      const { rows: fixtures } = await pool.query(
        `INSERT INTO local_core_heartbeat_retention_runs
           (started_at,completed_at,status,deleted_rows,recovered_abandoned_runs,error)
         SELECT now() + ((61 - n) * interval '1 second'),
                now() + ((61 - n) * interval '1 second'),
                'completed',0,CASE WHEN n=1 THEN 1 ELSE 0 END,NULL
         FROM generate_series(1,10) AS n
         RETURNING id`,
      );
      recoveryAlertFixtureIds.push(...fixtures.map((row) => row.id));

      const oneRecovery = await request("/local-core/heartbeat-retention", { token: adminToken });
      await expectStatus(oneRecovery, 200, "Super Admin status uses the persisted recent retention history");
      assert.equal(oneRecovery.body.recentRecoveryRuns, 1, "one real recovered run remains below the warning threshold");
      assert.equal(oneRecovery.body.recoveryAlertThreshold, 2);
      assert.ok(oneRecovery.body.recentRecoveryRuns < oneRecovery.body.recoveryAlertThreshold);
      const belowThresholdAlerts = await request("/system-logs/alerts?limit=100", { token: adminToken });
      await expectStatus(belowThresholdAlerts, 200, "Super Admin checks the central alert center below recovery threshold");
      assert.equal(
        belowThresholdAlerts.body.some((alert) => alert.alertType === "local_core_heartbeat_retention_recovery"),
        false,
        "the central recovery alert stays closed below threshold",
      );

      await pool.query(
        "UPDATE local_core_heartbeat_retention_runs SET recovered_abandoned_runs=1 WHERE id=$1",
        [recoveryAlertFixtureIds[1]],
      );
      const thresholdRecoverySweep = await runLocalCoreHeartbeatRetentionSweep(
        retentionDatabaseFor(pool),
        logger,
      );
      assert.equal(thresholdRecoverySweep.status, "completed");
      const atRecoveryThreshold = await request("/local-core/heartbeat-retention", { token: adminToken });
      await expectStatus(atRecoveryThreshold, 200, "Super Admin receives recovery counts from recent persisted runs");
      assert.equal(atRecoveryThreshold.body.recentRecoveryRuns, 2);
      assert.equal(atRecoveryThreshold.body.recoveryAlertThreshold, 2);
      assert.ok(atRecoveryThreshold.body.recentRecoveryRuns >= atRecoveryThreshold.body.recoveryAlertThreshold);
      assert.ok(atRecoveryThreshold.body.lastRecoveryAt);
      assert.equal(JSON.stringify(atRecoveryThreshold.body).includes("private-test-value"), false);
      const activeRecoveryAlerts = await request("/system-logs/alerts?limit=100", { token: adminToken });
      await expectStatus(activeRecoveryAlerts, 200, "Super Admin sees the recurring recovery signal in the central alert center");
      const recoveryAlert = activeRecoveryAlerts.body.find((alert) =>
        alert.alertType === "local_core_heartbeat_retention_recovery");
      assert.ok(recoveryAlert, "the threshold creates a central recovery alert");
      assert.equal(recoveryAlert.status, "open");
      assert.equal(recoveryAlert.severity, "medium");
      assert.ok(recoveryAlert.message.includes("2 lượt bị gián đoạn"));
      assert.ok(recoveryAlert.message.includes("cảnh báo về phục hồi thành công"));
      assert.ok(recoveryAlert.message.includes("lỗi cleanup hiện tại (nếu có) được cảnh báo riêng"));
      assert.ok(recoveryAlert.details.includes("Cảnh báo lỗi cleanup theo chuỗi thất bại là tín hiệu riêng"));
      assert.ok(recoveryAlert.details.includes(`Lượt #${recoveryAlertFixtureIds[0]}`));
      assert.ok(recoveryAlert.details.includes(`Lượt #${recoveryAlertFixtureIds[1]}`));
      assert.equal((recoveryAlert.details.match(/Lượt #/g) ?? []).length, 2, "the warning identifies exactly the two recovery sweeps counted when it opens");
      assert.equal(JSON.stringify(recoveryAlert).includes("private-test-value"), false);
      const { rows: [lot] } = await pool.query("SELECT city FROM parking_lots WHERE id=$1", [lotA]);
      const supportUserId = await makeUser("support_noc", null, null, email("support_noc-global-alert"));
      await pool.query("UPDATE users SET assigned_provinces=$1::text[] WHERE id=$2", [[lot.city], supportUserId]);
      const { rows: [siteInstallation] } = await pool.query(
        "SELECT id FROM local_installations WHERE lot_id=$1",
        [lotA],
      );
      assert.ok(siteInstallation, "a site installation exists for scoped alert-feed checks");
      const siteAlertMessage = `Site-scoped heartbeat warning ${suffix}`;
      const { rows: [siteAlert] } = await pool.query(
        `INSERT INTO alerts
           (lot_id,local_installation_id,partner_id,alert_type,severity,message,status)
         VALUES ($1,$2,$3,'local_core_heartbeat_missed','high',$4,'open')
         RETURNING id`,
        [lotA, siteInstallation.id, partnerA, siteAlertMessage],
      );
      siteFeedAlertFixtureIds.push(siteAlert.id);
      const cleanupFailureMessage = `Global cleanup failure warning ${suffix}`;
      const cleanupFailureDetails = `Global cleanup failure details ${suffix}`;
      const { rows: [cleanupFailureAlert] } = await pool.query(
        `INSERT INTO alerts (alert_type,severity,message,details,status)
         VALUES ('local_core_heartbeat_retention_failure','high',$1,$2,'open')
         RETURNING id`,
        [cleanupFailureMessage, cleanupFailureDetails],
      );
      siteFeedAlertFixtureIds.push(cleanupFailureAlert.id);
      const hiddenGlobalCleanupValues = [
        recoveryAlert.message,
        recoveryAlert.details,
        cleanupFailureMessage,
        cleanupFailureDetails,
      ];
      const assertGlobalCleanupWarningsHidden = (responseBody, context) => {
        const serialized = JSON.stringify(responseBody);
        for (const value of hiddenGlobalCleanupValues) {
          assert.equal(serialized.includes(value), false, `${context} leaked global cleanup warning content`);
        }
      };
      const supportOperations = await request("/local-core/operations?range=all", {
        token: await makeSessionToken(supportUserId),
      });
      await expectStatus(supportOperations, 200, "Support/NOC reads its authorized site operations feed");
      const scopedOperationsAlert = supportOperations.body.find((event) => event.id === `alert-${siteAlert.id}`);
      assert.equal(scopedOperationsAlert?.lotId, lotA, "site-scoped operations retain the authorized site alert");
      assert.equal(scopedOperationsAlert?.message, siteAlertMessage);
      assertGlobalCleanupWarningsHidden(supportOperations.body, "Support/NOC operations feed");
      for (const [roleName, userId] of [
        ["site admin", lotAdminUserId],
        ["installation admin", technicalAdminId],
      ]) {
        const token = await makeSessionToken(userId);
        const installationDetail = await request(`/local-core/installations/${siteInstallation.id}`, { token });
        await expectStatus(installationDetail, 200, `${roleName} reads its authorized installation alert feed`);
        const detailAlert = installationDetail.body.timelineEvents.find((event) => event.id === `alert-${siteAlert.id}`);
        assert.equal(detailAlert?.message, siteAlertMessage, `${roleName} retains normal site-scoped alert history`);
        assertGlobalCleanupWarningsHidden(installationDetail.body, `${roleName} installation detail`);
        const installationEvents = await request(`/local-core/installations/${siteInstallation.id}/events`, { token });
        await expectStatus(installationEvents, 200, `${roleName} reads its authorized installation event feed`);
        assert.ok(
          installationEvents.body.items.some((event) => event.id === `alert-${siteAlert.id}` && event.message === siteAlertMessage),
          `${roleName} retains the site alert in the paginated installation feed`,
        );
        assertGlobalCleanupWarningsHidden(installationEvents.body, `${roleName} installation event feed`);
      }
      const nonSuperAdminAlertUsers = [
        ["partner admin", partnerAdminUserId],
        ["lot admin", lotAdminUserId],
        ["staff", staffUserId],
        ["technical admin", technicalAdminId],
        ["Support/NOC", supportUserId],
      ];
      for (const [roleName, userId] of nonSuperAdminAlertUsers) {
        const token = await issueToken(userId);
        const hiddenAlerts = await request("/system-logs/alerts?limit=100", { token });
        await expectStatus(hiddenAlerts, 403, `${roleName} cannot read global cleanup alerts`);
        assert.equal(JSON.stringify(hiddenAlerts.body).includes(recoveryAlert.message), false);
        assert.equal(JSON.stringify(hiddenAlerts.body).includes(recoveryAlert.details), false);
        for (const status of ["acknowledged", "resolved"]) {
          const deniedUpdate = await request(`/system-logs/alerts/${recoveryAlert.id}/status`, {
            token, method: "PATCH", body: { status },
          });
          await expectStatus(deniedUpdate, 403, `${roleName} cannot set global cleanup alert status to ${status}`);
          assert.equal(JSON.stringify(deniedUpdate.body).includes(recoveryAlert.message), false);
          assert.equal(JSON.stringify(deniedUpdate.body).includes(recoveryAlert.details), false);
        }
      }
      const unchangedGlobalAlert = await pool.query(
        "SELECT status FROM alerts WHERE id=$1",
        [recoveryAlert.id],
      );
      assert.equal(unchangedGlobalAlert.rows[0]?.status, "open", "denied roles cannot acknowledge or resolve the global alert");
      const acknowledgedRecoveryAlert = await request(
        `/system-logs/alerts/${recoveryAlert.id}/status`,
        { token: adminToken, method: "PATCH", body: { status: "acknowledged" } },
      );
      await expectStatus(acknowledgedRecoveryAlert, 200, "Super Admin acknowledges the recurring recovery warning");
      assert.equal(acknowledgedRecoveryAlert.body.status, "acknowledged");
      assert.ok(acknowledgedRecoveryAlert.body.acknowledgedAt);
      const { rows: [acknowledger] } = await pool.query("SELECT name FROM users WHERE id=$1", [superAdminId]);
      assert.equal(acknowledgedRecoveryAlert.body.acknowledgedByName, acknowledger.name);
      assert.equal("acknowledgedBy" in acknowledgedRecoveryAlert.body, false, "the response does not expose the operator's internal user ID");
      const acknowledgedAt = acknowledgedRecoveryAlert.body.acknowledgedAt;
      const listedAcknowledgedAlerts = await request("/system-logs/alerts?limit=100", { token: adminToken });
      const listedRecoveryAlert = listedAcknowledgedAlerts.body.find((alert) => alert.id === recoveryAlert.id);
      assert.equal(listedRecoveryAlert.acknowledgedByName, acknowledger.name, "the alert list includes the operator display name");
      assert.equal("acknowledgedBy" in listedRecoveryAlert, false, "the alert list does not expose the operator's internal user ID");
      await pool.query("UPDATE alerts SET acknowledged_by=$2 WHERE id=$1", [recoveryAlert.id, 2147483647]);
      const missingAcknowledgerAlerts = await request("/system-logs/alerts?limit=100", { token: adminToken });
      const missingAcknowledgerAlert = missingAcknowledgerAlerts.body.find((alert) => alert.id === recoveryAlert.id);
      assert.equal(missingAcknowledgerAlert.acknowledgedByName, null, "a missing operator resolves to a safe null display name");
      assert.equal("acknowledgedBy" in missingAcknowledgerAlert, false, "a missing operator's internal ID is not returned");
      await pool.query("UPDATE alerts SET acknowledged_by=$2 WHERE id=$1", [recoveryAlert.id, superAdminId]);
      await pool.query(
        "UPDATE local_core_heartbeat_retention_runs SET recovered_abandoned_runs=1 WHERE id=$1",
        [recoveryAlertFixtureIds[2]],
      );
      const repeatedThresholdSweep = await runLocalCoreHeartbeatRetentionSweep(
        retentionDatabaseFor(pool),
        logger,
      );
      assert.equal(repeatedThresholdSweep.status, "completed");
      const repeatedThresholdAlerts = await request("/system-logs/alerts?limit=100", { token: adminToken });
      const repeatedRecoveryAlerts = repeatedThresholdAlerts.body.filter((alert) =>
        alert.alertType === "local_core_heartbeat_retention_recovery");
      assert.equal(repeatedRecoveryAlerts.length, 1, "repeated successful sweeps update one recovery alert instead of duplicating it");
      assert.equal(repeatedRecoveryAlerts[0].id, recoveryAlert.id);
      assert.equal(repeatedRecoveryAlerts[0].status, "acknowledged", "refreshing an active alert preserves its acknowledged status");
      assert.equal(repeatedRecoveryAlerts[0].acknowledgedAt, acknowledgedAt, "refreshing an alert preserves its acknowledgement timestamp");
      assert.ok(repeatedRecoveryAlerts[0].message.includes("3 lượt bị gián đoạn"), "the alert center refreshes the safe recovery count");
      assert.ok(repeatedRecoveryAlerts[0].details.includes(`Lượt #${recoveryAlertFixtureIds[0]}`));
      assert.ok(repeatedRecoveryAlerts[0].details.includes(`Lượt #${recoveryAlertFixtureIds[1]}`));
      assert.ok(repeatedRecoveryAlerts[0].details.includes(`Lượt #${recoveryAlertFixtureIds[2]}`));
      assert.equal((repeatedRecoveryAlerts[0].details.match(/Lượt #/g) ?? []).length, 3, "an active warning refreshes its contributing-run context");

      await pool.query(
        "UPDATE local_core_heartbeat_retention_runs SET recovered_abandoned_runs=0 WHERE id=ANY($1::integer[])",
        [[recoveryAlertFixtureIds[1], recoveryAlertFixtureIds[2]]],
      );
      const belowThresholdRecoverySweep = await runLocalCoreHeartbeatRetentionSweep(
        retentionDatabaseFor(pool),
        logger,
      );
      assert.equal(belowThresholdRecoverySweep.status, "completed");
      const belowRecoveryThreshold = await request("/local-core/heartbeat-retention", { token: adminToken });
      await expectStatus(belowRecoveryThreshold, 200, "Super Admin status clears the recovery warning below threshold");
      assert.equal(belowRecoveryThreshold.body.recentRecoveryRuns, 1);
      assert.ok(belowRecoveryThreshold.body.recentRecoveryRuns < belowRecoveryThreshold.body.recoveryAlertThreshold);
      assert.equal(JSON.stringify(belowRecoveryThreshold.body).includes("private-test-value"), false);
      const resolvedRecoveryAlerts = await request("/system-logs/alerts?limit=100", { token: adminToken });
      await expectStatus(resolvedRecoveryAlerts, 200, "Super Admin confirms the central recovery alert is cleared below threshold");
      const resolvedRecoveryAlert = resolvedRecoveryAlerts.body.find((alert) =>
        alert.alertType === "local_core_heartbeat_retention_recovery");
      assert.equal(resolvedRecoveryAlert?.status, "resolved");
      assert.equal(resolvedRecoveryAlert?.id, recoveryAlert.id, "the original recovery warning remains available in history");
      assert.equal(resolvedRecoveryAlert?.details, repeatedRecoveryAlerts[0].details, "resolving the warning preserves its latest contributing-run snapshot");

      const { rows: laterRecoveryRuns } = await pool.query(
        `INSERT INTO local_core_heartbeat_retention_runs
           (started_at,completed_at,status,deleted_rows,recovered_abandoned_runs,error)
         SELECT now() + ((60 + n) * interval '1 second'),
                now() + ((60 + n) * interval '1 second'),
                'completed',0,1,NULL
         FROM generate_series(1,2) AS n
         RETURNING id`,
      );
      recoveryAlertFixtureIds.push(...laterRecoveryRuns.map((run) => run.id));
      const freshThresholdSweep = await runLocalCoreHeartbeatRetentionSweep(
        retentionDatabaseFor(pool),
        logger,
      );
      assert.equal(freshThresholdSweep.status, "completed");
      const freshThresholdAlerts = await request("/system-logs/alerts?limit=100", { token: adminToken });
      await expectStatus(freshThresholdAlerts, 200, "Super Admin sees a fresh warning when recovery activity reaches threshold again");
      const recoveryAlertsAfterRepeat = freshThresholdAlerts.body.filter((alert) =>
        alert.alertType === "local_core_heartbeat_retention_recovery");
      const newRecoveryAlert = recoveryAlertsAfterRepeat.find((alert) => alert.status === "open");
      const preservedResolvedAlert = recoveryAlertsAfterRepeat.find((alert) => alert.id === recoveryAlert.id);
      assert.ok(newRecoveryAlert, "a new open warning is created after the threshold is reached again");
      assert.notEqual(newRecoveryAlert.id, recoveryAlert.id, "the new warning has a fresh audit record");
      assert.ok(newRecoveryAlert.details.includes(`Lượt #${laterRecoveryRuns[0].id}`));
      assert.ok(newRecoveryAlert.details.includes(`Lượt #${laterRecoveryRuns[1].id}`));
      assert.equal(preservedResolvedAlert?.status, "resolved", "the previous warning remains resolved in history");

      const { rows: newerAlertFixtures } = await pool.query(
        `INSERT INTO alerts (alert_type,severity,message,status,created_at)
         SELECT 'alert_history_pagination_fixture','low','Newer pagination fixture','open',
                now() + (((n - 1) / 7) * interval '1 second')
         FROM generate_series(1,10005) AS n
         RETURNING id`,
      );
      alertHistoryFixtureIds.push(...newerAlertFixtures.map((row) => row.id));
      const { rows: alertHistoryIndexes } = await pool.query(
        `SELECT indexname FROM pg_indexes
         WHERE schemaname = 'public' AND tablename = 'alerts'`,
      );
      const alertHistoryIndexNames = new Set(alertHistoryIndexes.map(({ indexname }) => indexname));
      for (const indexName of [
        "alerts_history_created_at_idx",
        "alerts_history_status_severity_idx",
        "alerts_history_type_idx",
        "alerts_acknowledged_at_idx",
        "alerts_acknowledged_by_idx",
      ]) {
        assert.ok(alertHistoryIndexNames.has(indexName), `alert history index ${indexName} is installed`);
      }
      const newestAlertPage = await request("/system-logs/alerts", { token: adminToken });
      await expectStatus(newestAlertPage, 200, "Super Admin can fetch a bounded newest-alert page");
      assert.equal(newestAlertPage.body.length, 100, "alert history returns no more than its default page size");
      assert.equal(
        newestAlertPage.body.some((alert) => alert.id === recoveryAlert.id),
        false,
        "the older resolved recovery warning has fallen outside the newest-alert page",
      );
      for (const page of [1, 2]) {
        const summaryStartedAt = performance.now();
        const countedAlertPage = await request(
          `/system-logs/alerts?alertType=alert_history_pagination_fixture&status=open&severity=low&page=${page}&pageSize=25&includeTotal=true`,
          { token: adminToken },
        );
        const summaryRequestMs = performance.now() - summaryStartedAt;
        await expectStatus(countedAlertPage, 200, `alert history returns a filtered total on page ${page}`);
        assert.equal(countedAlertPage.body.total, 10005, `page ${page} reports all matching alerts`);
        assert.equal(countedAlertPage.body.items.length, 25, `page ${page} contains only its 25 requested alerts`);
        assert.deepEqual(countedAlertPage.body.severityTotals, { low: 10005, medium: 0, high: 0, critical: 0 },
          `page ${page} reports filtered severity totals across every page`);
        assert.deepEqual(countedAlertPage.body.statusTotals, { open: 10005, acknowledged: 0, resolved: 0 },
          `page ${page} reports filtered status totals across every page`);
        if (page === 1) {
          retentionTest.diagnostic(
            `Exact alert total plus severity/status breakdown at 10,005 matches: ${summaryRequestMs.toFixed(1)}ms end-to-end (includes HTTP/auth overhead).`,
          );
        }
      }
      const { rows: [fixtureDay] } = await pool.query(
        `SELECT to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day
         FROM alerts WHERE alert_type='alert_history_pagination_fixture'
         ORDER BY created_at DESC, id DESC LIMIT 1`,
      );
      const dateJumpPage = await request(
        `/system-logs/alerts?alertType=alert_history_pagination_fixture&status=open&severity=low&createdFrom=${fixtureDay.day}&createdTo=${fixtureDay.day}&cursorMode=true&pageSize=25&includeTotal=true`,
        { token: adminToken },
      );
      await expectStatus(dateJumpPage, 200, "alert history can jump directly to a historical date range");
      assert.equal(dateJumpPage.body.total, 10005, "date-range navigation preserves exact matching totals");
      assert.equal(dateJumpPage.body.items.length, 25, "date-range navigation starts at the newest row within the selected day");
      assert.deepEqual(dateJumpPage.body.severityTotals, { low: 10005, medium: 0, high: 0, critical: 0 },
        "severity facets retain date-range constraints");
      assert.deepEqual(dateJumpPage.body.statusTotals, { open: 10005, acknowledged: 0, resolved: 0 },
        "status facets retain date-range constraints");
      const cursorFilter = "alertType=alert_history_pagination_fixture&status=open&severity=low";
      const legacyFirstPage = await request(
        `/system-logs/alerts?${cursorFilter}&page=1&pageSize=25`,
        { token: adminToken },
      );
      const cursorFirstPage = await request(
        `/system-logs/alerts?${cursorFilter}&cursorMode=true&pageSize=25&includeTotal=true`,
        { token: adminToken },
      );
      await expectStatus(cursorFirstPage, 200, "alert history starts an explicitly requested cursor session");
      assert.deepEqual(
        cursorFirstPage.body.items.map((alert) => alert.id),
        legacyFirstPage.body.map((alert) => alert.id),
        "cursor and legacy offset pagination begin in the same deterministic order",
      );
      assert.equal(cursorFirstPage.body.total, 10005, "cursor pagination reports the exact filtered total");
      assert.deepEqual(cursorFirstPage.body.severityTotals, { low: 10005, medium: 0, high: 0, critical: 0 },
        "cursor page one reports severity totals over every matching alert");
      assert.deepEqual(cursorFirstPage.body.statusTotals, { open: 10005, acknowledged: 0, resolved: 0 },
        "cursor page one reports status totals over every matching alert");
      assert.equal(cursorFirstPage.body.hasMore, true);
      assert.equal(typeof cursorFirstPage.body.nextCursor, "string");
      const legacySecondPage = await request(
        `/system-logs/alerts?${cursorFilter}&page=2&pageSize=25`,
        { token: adminToken },
      );
      const { rows: [insertedAfterFirstPage] } = await pool.query(
        `INSERT INTO alerts (alert_type,severity,message,status,created_at)
         VALUES ('alert_history_pagination_fixture','low','Inserted between cursor pages','open',now() + interval '1 day')
         RETURNING id`,
      );
      alertHistoryFixtureIds.push(insertedAfterFirstPage.id);
      const cursorSecondPage = await request(
        `/system-logs/alerts?${cursorFilter}&cursorMode=true&pageSize=25&includeTotal=true&cursor=${encodeURIComponent(cursorFirstPage.body.nextCursor)}`,
        { token: adminToken },
      );
      await expectStatus(cursorSecondPage, 200, "alert history reads the next page after an opaque cursor");
      assert.deepEqual(
        cursorSecondPage.body.items.map((alert) => alert.id),
        legacySecondPage.body.map((alert) => alert.id),
        "a newer alert inserted after page one does not shift the next cursor page",
      );
      assert.equal(cursorSecondPage.body.total, cursorFirstPage.body.total + 1,
        "the second page reports the exact total after the new matching alert arrives");
      assert.deepEqual(cursorSecondPage.body.severityTotals, { low: 10006, medium: 0, high: 0, critical: 0 },
        "cursor page two updates severity totals to include a newly matching alert");
      assert.deepEqual(cursorSecondPage.body.statusTotals, { open: 10006, acknowledged: 0, resolved: 0 },
        "cursor page two updates status totals to include a newly matching alert");
      assert.equal(
        cursorSecondPage.body.items.some((alert) => cursorFirstPage.body.items.some((first) => first.id === alert.id)),
        false,
        "cursor pages do not repeat rows",
      );
      const deepPageNumber = 400;
      const deepOffset = (deepPageNumber - 1) * 25;
      const { rows: [deepPageAnchor] } = await pool.query(
        `SELECT id, to_char(created_at, 'YYYY-MM-DD HH24:MI:SS.US') AS "createdAt" FROM alerts
         WHERE alert_type='alert_history_pagination_fixture' AND status='open' AND severity='low'
         ORDER BY created_at DESC, id DESC OFFSET $1 LIMIT 1`,
        [deepOffset - 1],
      );
      const deepPageCursor = Buffer.from(JSON.stringify({
        createdAt: deepPageAnchor.createdAt,
        id: deepPageAnchor.id,
      })).toString("base64url");
      const deepOffsetQuery = `/system-logs/alerts?${cursorFilter}&page=${deepPageNumber}&pageSize=25`;
      const deepCursorQuery = `/system-logs/alerts?${cursorFilter}&cursorMode=true&pageSize=25&cursor=${encodeURIComponent(deepPageCursor)}`;
      const offsetStartedAt = performance.now();
      const deepOffsetPage = await request(deepOffsetQuery, { token: adminToken });
      const offsetRequestMs = performance.now() - offsetStartedAt;
      const cursorStartedAt = performance.now();
      const deepCursorPage = await request(deepCursorQuery, { token: adminToken });
      const cursorRequestMs = performance.now() - cursorStartedAt;
      await expectStatus(deepOffsetPage, 200, "large filtered history still supports a deep legacy offset page");
      await expectStatus(deepCursorPage, 200, "large filtered history supports the equivalent deep cursor page");
      assert.deepEqual(
        deepCursorPage.body.items.map((alert) => alert.id),
        deepOffsetPage.body.map((alert) => alert.id),
        "a deep cursor page exactly matches the legacy offset page ordering",
      );
      assert.equal(deepCursorPage.body.hasMore, true, "cursor pagination identifies remaining results after a deep page");
      retentionTest.diagnostic(
        `Alert-history request timing with 10,006 filtered rows: offset page ${deepPageNumber} ${offsetRequestMs.toFixed(1)}ms; equivalent cursor page ${cursorRequestMs.toFixed(1)}ms (includes HTTP/auth overhead; no total-count query).`,
      );
      const invalidAlertCursor = await request(
        `/system-logs/alerts?cursorMode=true&pageSize=25&cursor=not-a-valid-cursor`,
        { token: adminToken },
      );
      await expectStatus(invalidAlertCursor, 400, "alert history rejects malformed cursor values");
      const mixedAlertPagination = await request(
        `/system-logs/alerts?cursorMode=true&page=2&pageSize=25`,
        { token: adminToken },
      );
      await expectStatus(mixedAlertPagination, 400, "alert history rejects combining cursor and offset pagination");
      const zeroCountFilteredPage = await request(
        "/system-logs/alerts?alertType=alert_history_pagination_fixture&status=open&severity=critical&page=1&pageSize=25&includeTotal=true",
        { token: adminToken },
      );
      await expectStatus(zeroCountFilteredPage, 200, "alert history returns zero for a different filter combination");
      assert.deepEqual(zeroCountFilteredPage.body, {
        items: [], total: 0,
        severityTotals: { low: 10006, medium: 0, high: 0, critical: 0 },
        statusTotals: { open: 0, acknowledged: 0, resolved: 0 },
      },
        "the result total is zero while the severity facet still compares severities under the other filters");
      const noSharedMatchesQuery = new URLSearchParams({
        alertType: `alert_history_absent_${suffix}`,
        includeTotal: "true",
      });
      const noSharedMatches = await request(
        `/system-logs/alerts?${noSharedMatchesQuery}`,
        { token: adminToken },
      );
      await expectStatus(noSharedMatches, 200, "alert history summarizes a shared filter with no matching rows");
      assert.deepEqual(noSharedMatches.body, {
        items: [], total: 0,
        severityTotals: { low: 0, medium: 0, high: 0, critical: 0 },
        statusTotals: { open: 0, acknowledged: 0, resolved: 0 },
      }, "empty shared filters return exact zero totals and zeroed facets");

      const resolvedRecoveryHistory = await request(
        "/system-logs/alerts?alertType=local_core_heartbeat_retention_recovery&status=resolved&page=1&pageSize=10",
        { token: adminToken },
      );
      await expectStatus(resolvedRecoveryHistory, 200, "Super Admin can narrow alert history by type and status");
      assert.ok(
        resolvedRecoveryHistory.body.some((alert) => alert.id === recoveryAlert.id && alert.status === "resolved"),
        "the older resolved recovery warning remains reachable through filtered history",
      );
      const pagedRecoveryHistory = await request(
        "/system-logs/alerts?alertType=local_core_heartbeat_retention_recovery&page=2&pageSize=1",
        { token: adminToken },
      );
      await expectStatus(pagedRecoveryHistory, 200, "alert history supports retrieving a later filtered page");
      assert.equal(pagedRecoveryHistory.body[0]?.id, recoveryAlert.id);

      const storedRecoveryRunLines = [...resolvedRecoveryAlert.details.matchAll(
        /^- Lượt #(\d+) — hoàn tất ([^—]+) — khôi phục (\d+) lượt bị gián đoạn$/gm,
      )];
      assert.ok(storedRecoveryRunLines.length >= 2, "the resolved alert keeps a snapshot of its contributing sweeps");
      const storedRecoveryRunIds = storedRecoveryRunLines.map(([, id]) => Number(id));
      const { rows: sourceRecoveryRuns } = await pool.query(
        `SELECT id,completed_at,recovered_abandoned_runs
         FROM local_core_heartbeat_retention_runs
         WHERE id=ANY($1::integer[])`,
        [storedRecoveryRunIds],
      );
      assert.equal(sourceRecoveryRuns.length, storedRecoveryRunIds.length, "every snapshotted sweep still exists before pruning");
      for (const [, idText, completedAtText, recoveredCountText] of storedRecoveryRunLines) {
        const sourceRun = sourceRecoveryRuns.find((run) => run.id === Number(idText));
        assert.ok(sourceRun, `source sweep ${idText} exists before pruning`);
        assert.equal(completedAtText.trim(), new Date(sourceRun.completed_at).toISOString());
        assert.equal(Number(recoveredCountText), Number(sourceRun.recovered_abandoned_runs));
      }
      const prunedRecoveryRuns = await pool.query(
        "DELETE FROM local_core_heartbeat_retention_runs WHERE id=ANY($1::integer[]) RETURNING id",
        [storedRecoveryRunIds],
      );
      assert.equal(prunedRecoveryRuns.rows.length, storedRecoveryRunIds.length, "contributing source sweeps are removed");

      const alertAfterRunPruning = await request(
        "/system-logs/alerts?alertType=local_core_heartbeat_retention_recovery&status=resolved&page=1&pageSize=10",
        { token: adminToken },
      );
      await expectStatus(alertAfterRunPruning, 200, "Super Admin can still read recovery evidence after source sweeps are pruned");
      const preservedRecoveryAlert = alertAfterRunPruning.body.find((alert) => alert.id === recoveryAlert.id);
      assert.ok(preservedRecoveryAlert, "the historical recovery warning remains available");
      assert.equal(preservedRecoveryAlert.details, resolvedRecoveryAlert.details, "the alert retains its exact stored evidence snapshot");
      for (const [, idText, completedAtText, recoveredCountText] of storedRecoveryRunLines) {
        assert.ok(preservedRecoveryAlert.details.includes(`Lượt #${idText}`), "the stored sweep ID remains visible");
        assert.ok(preservedRecoveryAlert.details.includes(completedAtText.trim()), "the completion timestamp remains visible");
        assert.ok(preservedRecoveryAlert.details.includes(`${recoveredCountText} lượt bị gián đoạn`), "the recovery count remains visible");
      }
      const deniedPrunedRecoveryEvidence = await request(
        "/system-logs/alerts?alertType=local_core_heartbeat_retention_recovery&status=resolved&page=1&pageSize=10",
        { token: await issueToken(lotAdminUserId) },
      );
      await expectStatus(deniedPrunedRecoveryEvidence, 403, "non-Super Admin cannot read stored recovery evidence after pruning");
      assert.equal(JSON.stringify(deniedPrunedRecoveryEvidence.body).includes(resolvedRecoveryAlert.details), false);

      const { rows: acknowledgmentFixtures } = await pool.query(
        `INSERT INTO alerts (alert_type,severity,message,status,acknowledged_by,acknowledged_at)
         VALUES
           ('alert_history_confirmation_filter','high','Confirmation in range','acknowledged',$1,TIMESTAMP '2024-02-02 12:00:00'),
           ('alert_history_confirmation_filter','high','Confirmation outside range','acknowledged',$1,TIMESTAMP '2024-02-04 12:00:00'),
           ('alert_history_confirmation_filter','high','Unacknowledged alert','open',NULL,NULL),
           ('alert_history_confirmation_filter','medium','Other severity in range','acknowledged',$1,TIMESTAMP '2024-02-02 13:00:00'),
           ('alert_history_confirmation_filter','high','Other status in range','resolved',$1,TIMESTAMP '2024-02-02 14:00:00')
         RETURNING id`,
        [superAdminId],
      );
      alertHistoryFixtureIds.push(...acknowledgmentFixtures.map((row) => row.id));
      const { rows: [alertOperator] } = await pool.query("SELECT name FROM users WHERE id=$1", [superAdminId]);
      const confirmationQuery = new URLSearchParams({
        status: "acknowledged",
        severity: "high",
        operator: alertOperator.name.slice("HTTP ".length),
        acknowledgedFrom: "2024-02-01",
        acknowledgedTo: "2024-02-03",
      });
      const filteredConfirmationHistory = await request(
        `/system-logs/alerts?${confirmationQuery}`,
        { token: adminToken },
      );
      await expectStatus(filteredConfirmationHistory, 200, "alert history filters acknowledger and Vietnam confirmation dates with status and severity");
      assert.ok(
        filteredConfirmationHistory.body.some((alert) => alert.id === acknowledgmentFixtures[0].id),
        "the matching confirmed alert appears in the combined filter result",
      );
      assert.equal(
        filteredConfirmationHistory.body.some((alert) => alert.id === acknowledgmentFixtures[1].id),
        false,
        "a confirmation outside the inclusive date range is excluded",
      );
      assert.equal(
        filteredConfirmationHistory.body.some((alert) => alert.id === acknowledgmentFixtures[2].id),
        false,
        "unacknowledged alerts are excluded when filtering by operator and confirmation dates",
      );
      assert.equal(
        filteredConfirmationHistory.body.find((alert) => alert.id === acknowledgmentFixtures[0].id)?.acknowledgedByName,
        alertOperator.name,
        "filtered alert history preserves the operator display name",
      );
      const countedConfirmationHistory = await request(
        `/system-logs/alerts?${confirmationQuery}&page=1&pageSize=1&includeTotal=true`,
        { token: adminToken },
      );
      await expectStatus(countedConfirmationHistory, 200, "alert history returns totals for combined acknowledgement filters");
      assert.equal(countedConfirmationHistory.body.total, 1,
        "the total follows status, severity, operator, and acknowledgement-date filters");
      assert.deepEqual(countedConfirmationHistory.body.severityTotals, { low: 0, medium: 1, high: 1, critical: 0 },
        "severity totals omit only the severity filter while retaining status, operator, and date filters");
      assert.deepEqual(countedConfirmationHistory.body.statusTotals, { open: 0, acknowledged: 1, resolved: 1 },
        "status totals omit only the status filter while retaining severity, operator, and date filters");
      assert.equal(countedConfirmationHistory.body.items.length, 1);
      const laterCountedConfirmationPage = await request(
        `/system-logs/alerts?${confirmationQuery}&page=2&pageSize=1&includeTotal=true`,
        { token: adminToken },
      );
      await expectStatus(laterCountedConfirmationPage, 200, "a later filtered page still returns the total");
      assert.equal(laterCountedConfirmationPage.body.total, 1,
        "the total is stable across pages even when the later page has no rows");
      assert.equal(laterCountedConfirmationPage.body.items.length, 0);
      assert.deepEqual(laterCountedConfirmationPage.body.severityTotals, { low: 0, medium: 1, high: 1, critical: 0 });
      assert.deepEqual(laterCountedConfirmationPage.body.statusTotals, { open: 0, acknowledged: 1, resolved: 1 });

      const literalPercentOperatorId = await makeUser(
        "staff", partnerA, lotA, email("alert-percent-operator-literal"),
      );
      const wildcardCollisionOperatorId = await makeUser(
        "staff", partnerA, lotA, email("alert-percent-operator-collision"),
      );
      alertOperatorFixtureUserIds.push(literalPercentOperatorId, wildcardCollisionOperatorId);
      await pool.query("UPDATE users SET name=$1 WHERE id=$2", ["Nguyễn% An", literalPercentOperatorId]);
      await pool.query("UPDATE users SET name=$1 WHERE id=$2", ["Nguyễn Văn An", wildcardCollisionOperatorId]);
      const { rows: percentOperatorAlerts } = await pool.query(
        `INSERT INTO alerts
           (alert_type,severity,message,status,acknowledged_by,acknowledged_at)
         VALUES
           ('alert_history_operator_percent','high','Literal percent operator alert','acknowledged',$1,now()),
           ('alert_history_operator_percent','medium','Wildcard collision operator alert','acknowledged',$2,now())
         RETURNING id,message`,
        [literalPercentOperatorId, wildcardCollisionOperatorId],
      );
      alertHistoryFixtureIds.push(...percentOperatorAlerts.map((alert) => alert.id));
      const literalPercentOperatorAlert = percentOperatorAlerts.find((alert) =>
        alert.message === "Literal percent operator alert");
      assert.ok(literalPercentOperatorAlert, "the literal-percent operator fixture was inserted");
      const literalPercentQuery = new URLSearchParams({
        alertType: "alert_history_operator_percent",
        status: "acknowledged",
        operator: "Nguyễn% An",
        includeTotal: "true",
      });
      const literalPercentHistory = await request(
        `/system-logs/alerts?${literalPercentQuery}`,
        { token: adminToken },
      );
      await expectStatus(literalPercentHistory, 200, "alert history treats percent signs in operator names literally");
      assert.equal(literalPercentHistory.body.total, 1, "literal percent search counts only one matching operator alert");
      assert.deepEqual(
        literalPercentHistory.body.items.map((alert) => alert.id),
        [literalPercentOperatorAlert.id],
        "literal percent search excludes names that only match SQL wildcard semantics",
      );
      assert.equal(literalPercentHistory.body.items[0].acknowledgedByName, "Nguyễn% An");

      const multiMatchSearch = `Shared Operator ${suffix}`;
      const sharedOperatorAId = await makeUser(
        "staff", partnerA, lotA, email("alert-multi-operator-a"),
      );
      const sharedOperatorBId = await makeUser(
        "staff", partnerA, lotA, email("alert-multi-operator-b"),
      );
      alertOperatorFixtureUserIds.push(sharedOperatorAId, sharedOperatorBId);
      const sharedOperatorAName = `${multiMatchSearch} North`;
      const sharedOperatorBName = `${multiMatchSearch} South`;
      await pool.query(
        "UPDATE users SET name=$1 WHERE id=$2",
        [sharedOperatorAName, sharedOperatorAId],
      );
      await pool.query(
        "UPDATE users SET name=$1 WHERE id=$2",
        [sharedOperatorBName, sharedOperatorBId],
      );
      const { rows: multiOperatorAlerts } = await pool.query(
        `INSERT INTO alerts
           (alert_type,severity,message,status,acknowledged_by,acknowledged_at,created_at)
         VALUES
           ('alert_history_operator_multi_match','high','Shared operator A acknowledged','acknowledged',$1,now(),now()+interval '1 second'),
           ('alert_history_operator_multi_match','medium','Shared operator B acknowledged','acknowledged',$2,now(),now()+interval '2 seconds'),
           ('alert_history_operator_multi_match','low','Shared operator A resolved','resolved',$1,now(),now()+interval '3 seconds'),
           ('alert_history_operator_multi_match','critical','Shared operator B resolved','resolved',$2,now(),now()+interval '4 seconds')
         RETURNING id, acknowledged_by`,
        [sharedOperatorAId, sharedOperatorBId],
      );
      alertHistoryFixtureIds.push(...multiOperatorAlerts.map((alert) => alert.id));
      const multiOperatorQuery = new URLSearchParams({
        alertType: "alert_history_operator_multi_match",
        operator: multiMatchSearch,
        pageSize: "2",
        includeTotal: "true",
      });
      const multiOperatorPageOne = await request(
        `/system-logs/alerts?${multiOperatorQuery}&page=1`,
        { token: adminToken },
      );
      await expectStatus(multiOperatorPageOne, 200, "operator substring search includes alerts from every matching operator on page one");
      const multiOperatorPageTwo = await request(
        `/system-logs/alerts?${multiOperatorQuery}&page=2`,
        { token: adminToken },
      );
      await expectStatus(multiOperatorPageTwo, 200, "operator substring search includes alerts from every matching operator on page two");
      const expectedMultiOperatorIds = multiOperatorAlerts
        .map((alert) => alert.id)
        .sort((left, right) => right - left);
      assert.deepEqual(
        multiOperatorPageOne.body.items.map((alert) => alert.id),
        expectedMultiOperatorIds.slice(0, 2),
        "the first page contains the two newest alerts from the full multi-operator result",
      );
      assert.deepEqual(
        multiOperatorPageTwo.body.items.map((alert) => alert.id),
        expectedMultiOperatorIds.slice(2),
        "the second page contains the remaining alerts from the full multi-operator result",
      );
      for (const page of [multiOperatorPageOne.body, multiOperatorPageTwo.body]) {
        assert.equal(page.total, 4, "every page reports the total across both matching operators");
        assert.deepEqual(
          [...new Set(page.items.map((alert) => alert.acknowledgedByName))].sort(),
          [sharedOperatorAName, sharedOperatorBName].sort(),
          "each page contains alerts acknowledged by both matching operators",
        );
        assert.deepEqual(page.severityTotals, { low: 1, medium: 1, high: 1, critical: 1 },
          "severity totals cover all matching alerts, not only the current page");
        assert.deepEqual(page.statusTotals, { open: 0, acknowledged: 2, resolved: 2 },
          "status totals cover all matching alerts, not only the current page");
      }

      const reversedConfirmationRange = await request(
        "/system-logs/alerts?acknowledgedFrom=2024-02-03&acknowledgedTo=2024-02-01",
        { token: adminToken },
      );
      await expectStatus(reversedConfirmationRange, 400, "alert history rejects a reversed confirmation date range");
      const reversedAlertCreatedRange = await request(
        "/system-logs/alerts?createdFrom=2024-02-03&createdTo=2024-02-01",
        { token: adminToken },
      );
      await expectStatus(reversedAlertCreatedRange, 400, "alert history rejects a reversed creation date range");

      const oversizedAlertPage = await request("/system-logs/alerts?pageSize=101", { token: adminToken });
      await expectStatus(oversizedAlertPage, 400, "alert history rejects page sizes above its bound");
      const invalidAlertStatus = await request("/system-logs/alerts?status=acknowledging", { token: adminToken });
      await expectStatus(invalidAlertStatus, 400, "alert history rejects unsupported statuses");
      const malformedAlertPage = await request("/system-logs/alerts?page=not-a-number", { token: adminToken });
      await expectStatus(malformedAlertPage, 400, "alert history rejects non-numeric page values");
      const zeroAlertPage = await request("/system-logs/alerts?page=0", { token: adminToken });
      await expectStatus(zeroAlertPage, 400, "alert history rejects pages below one");
      const conflictingAlertPagination = await request("/system-logs/alerts?limit=10&pageSize=10", { token: adminToken });
      await expectStatus(conflictingAlertPagination, 400, "alert history rejects combining legacy limit with pageSize");
      const validLegacyAlertLimit = await request("/system-logs/alerts?limit=1", { token: adminToken });
      await expectStatus(validLegacyAlertLimit, 200, "legacy alert limit requests remain supported");
      assert.ok(Array.isArray(validLegacyAlertLimit.body));
      assert.equal(validLegacyAlertLimit.body.length, 1, "legacy limit returns exactly the requested number of rows when enough alerts exist");
    } finally {
      if (siteFeedAlertFixtureIds.length) {
        await pool.query("DELETE FROM alerts WHERE id = ANY($1::integer[])", [siteFeedAlertFixtureIds]);
      }
      if (alertHistoryFixtureIds.length) {
        await pool.query("DELETE FROM alerts WHERE id = ANY($1::integer[])", [alertHistoryFixtureIds]);
      }
      if (alertOperatorFixtureUserIds.length) {
        await pool.query("DELETE FROM users WHERE id = ANY($1::integer[])", [alertOperatorFixtureUserIds]);
      }
      if (recoveryAlertFixtureIds.length) {
        await pool.query(
          "DELETE FROM local_core_heartbeat_retention_runs WHERE id = ANY($1::integer[])",
          [recoveryAlertFixtureIds],
        );
      }
      await pool.query(
        "DELETE FROM alerts WHERE alert_type=$1 AND local_installation_id IS NULL",
        ["local_core_heartbeat_retention_recovery"],
      );
    }

    let rejectOverallErrorUpdate = true;
    let rejectSecondHistoryDelete = true;
    const overallErrorWriteFailureDatabase = retentionDatabaseFor(pool, (sql, values, executor) => {
        if (rejectSecondHistoryDelete && sql.includes("DELETE FROM local_core_heartbeat_history")) {
          rejectSecondHistoryDelete = false;
          return Promise.reject(new Error("simulated retention sweep failure"));
        }
        if (rejectOverallErrorUpdate && sql.includes("UPDATE local_core_heartbeat_retention_status") && sql.includes("SET last_error")) {
          rejectOverallErrorUpdate = false;
          return Promise.reject(new Error("simulated overall error-state write failure"));
        }
        return executor.query(sql, values);
      });
    const failedOverallStateWrite = await runLocalCoreHeartbeatRetentionSweep(overallErrorWriteFailureDatabase, logger);
    assert.deepEqual(failedOverallStateWrite, { status: "error" });
    const runOnlyFailureStatus = await request("/local-core/heartbeat-retention", { token: adminToken });
    await expectStatus(runOnlyFailureStatus, 200, "Super Admin reads status when only the run error record was saved");
    assert.equal(runOnlyFailureStatus.body.status, "error", "the failed run record prevents a false running or healthy status");
    const recoveredOverallSweep = await runLocalCoreHeartbeatRetentionSweep(
      retentionDatabaseFor(pool),
      logger,
    );
    assert.equal(recoveredOverallSweep.status, "completed");
    const recoveredOverallStatus = await request("/local-core/heartbeat-retention", { token: adminToken });
    assert.equal(recoveredOverallStatus.body.status, "completed", "a later successful sweep restores the current status");

    let rejectBothHistoryDelete = true;
    let rejectBothRunErrorUpdate = true;
    let rejectBothOverallErrorUpdate = true;
    const unavailableFailureStateDatabase = retentionDatabaseFor(pool, (sql, values, executor) => {
        if (rejectBothHistoryDelete && sql.includes("DELETE FROM local_core_heartbeat_history")) {
          rejectBothHistoryDelete = false;
          return Promise.reject(new Error("simulated retention database outage"));
        }
        if (rejectBothRunErrorUpdate && sql.includes("UPDATE local_core_heartbeat_retention_runs") && sql.includes("status='error'")) {
          rejectBothRunErrorUpdate = false;
          return Promise.reject(new Error("simulated run-state database outage"));
        }
        if (rejectBothOverallErrorUpdate && sql.includes("UPDATE local_core_heartbeat_retention_status") && sql.includes("SET last_error")) {
          rejectBothOverallErrorUpdate = false;
          return Promise.reject(new Error("simulated status database outage"));
        }
        return executor.query(sql, values);
      });
    assert.deepEqual(
      await runLocalCoreHeartbeatRetentionSweep(unavailableFailureStateDatabase, logger),
      { status: "error" },
      "the sweep reports failure even when neither failure-state write can be persisted",
    );
    const [unrecordedRun] = (await pool.query(
      `SELECT id FROM local_core_heartbeat_retention_runs
       WHERE status='running' ORDER BY id DESC LIMIT 1`,
    )).rows;
    assert.ok(unrecordedRun, "the simulated total write failure leaves a pending run to recover");
    await pool.query(
      `UPDATE local_core_heartbeat_retention_runs
       SET started_at=now() - interval '61 minutes'
       WHERE id=$1`,
      [unrecordedRun.id],
    );
    await pool.query(
      `UPDATE local_core_heartbeat_retention_status
       SET last_started_at=now() - interval '61 minutes',
           last_completed_at=now() - interval '62 minutes'
       WHERE id=1`,
    );
    const unrecordedFailureStatus = await request("/local-core/heartbeat-retention", { token: adminToken });
    await expectStatus(unrecordedFailureStatus, 200, "Super Admin can inspect a run whose failure state could not be saved");
    assert.equal(unrecordedFailureStatus.body.status, "error");
    assert.equal(unrecordedFailureStatus.body.lastError, "Không hoàn tất được lượt dọn heartbeat; xem log API để biết chi tiết.");
    assert.equal(unrecordedFailureStatus.body.schedulerStale, true);
    const recoveredUnrecordedSweep = await runLocalCoreHeartbeatRetentionSweep(
      retentionDatabaseFor(pool),
      logger,
    );
    assert.equal(recoveredUnrecordedSweep.status, "completed");
    const [settledUnrecordedRun] = (await pool.query(
      "SELECT status FROM local_core_heartbeat_retention_runs WHERE id=$1",
      [unrecordedRun.id],
    )).rows;
    assert.equal(settledUnrecordedRun.status, "error", "retry permanently settles the previously running history row");
    const recoveredUnrecordedStatus = await request("/local-core/heartbeat-retention", { token: adminToken });
    assert.equal(recoveredUnrecordedStatus.body.status, "completed");

    await pool.query(
      `UPDATE local_core_heartbeat_retention_status
       SET last_started_at=now() - interval '61 minutes',
           last_completed_at=now() - interval '61 minutes',
           last_error=NULL
       WHERE id=1`,
    );
    const staleResponse = await request("/local-core/heartbeat-retention", { token: adminToken });
    await expectStatus(staleResponse, 200, "Super Admin sees a stalled scheduler without a recorded failure");
    assert.equal(staleResponse.body.status, "completed");
    assert.equal(staleResponse.body.schedulerStale, true);
    assert.equal(staleResponse.body.schedulerStaleAfterMinutes, 60);
    assert.equal(staleResponse.body.schedulerStaleReason, "no_recent_completion");

    const freshSweep = await runLocalCoreHeartbeatRetentionSweep(
      retentionDatabaseFor(pool),
      logger,
    );
    assert.equal(freshSweep.status, "completed");
    const freshResponse = await request("/local-core/heartbeat-retention", { token: adminToken });
    await expectStatus(freshResponse, 200, "Super Admin sees stale warning clear after a successful sweep");
    assert.equal(freshResponse.body.schedulerStale, false);
    assert.equal(freshResponse.body.schedulerStaleReason, null);
    await request("/local-core/heartbeat-retention/failure-threshold", {
      token: adminToken, method: "PUT", body: { failureAlertThreshold: 3 },
    });

    const deniedSessions = [
      ["Partner Admin", partnerAdminUserId, 403],
      ["Site Admin", lotAdminUserId, 403],
      ["Staff", staffUserId, 403],
      ["Technical Admin", technicalAdminId, 403],
      ["Unauthenticated visitor", null, 401],
    ];
    for (const [label, userId, expectedStatus] of deniedSessions) {
      const token = userId ? await makeSessionToken(userId) : undefined;
      for (const path of [
        "/local-core/heartbeat-retention",
        "/local-core/heartbeat-retention/history?page=1&pageSize=10",
        "/local-core/heartbeat-retention/threshold-history?page=1&pageSize=10",
      ]) {
        const deniedResponse = await request(path, { token });
        await expectStatus(deniedResponse, expectedStatus, `${label} cannot inspect heartbeat retention`);
        assert.deepEqual(
          Object.keys(deniedResponse.body).sort(),
          ["error"],
          `${label} receives no operational heartbeat-retention data from ${path}`,
        );
      }
    }
  });

  await t.test("device profiles save and return hardware and connection fields without inventing legacy values", async () => {
    const adminToken = await makeSessionToken(superAdminId);
    const initialProfile = {
      deviceId: `HTTP-${suffix}-profile`,
      name: `Device profile ${suffix}`,
      type: "lpr_camera",
      lotId: lotA,
      vendor: `Integration Test Vendor ${suffix}`,
      model: `ANPR-100 ${suffix}`,
      serialNumber: `SERIAL-${suffix}-A`,
      laneCode: "ENTRY-01",
      laneDirection: "entry",
      connectionType: "LAN",
      protocol: "ONVIF",
      ipAddress: "192.0.2.10",
      port: 8080,
      firmwareVersion: "1.9.9",
      status: "offline",
    };
    const created = await request("/devices", {
      method: "POST",
      token: adminToken,
      body: initialProfile,
    });
    await expectStatus(created, 201, "create a device profile with hardware and connection details");
    for (const field of [
      "vendor", "model", "serialNumber", "laneCode", "laneDirection",
      "connectionType", "protocol", "ipAddress", "port", "firmwareVersion", "status",
    ]) {
      assert.equal(created.body[field], initialProfile[field], `created device should return ${field}`);
    }

    const updatedProfile = {
      ...initialProfile,
      model: `ANPR-200 ${suffix}`,
      serialNumber: `SERIAL-${suffix}-B`,
      laneCode: "EXIT-01",
      laneDirection: "exit",
      connectionType: "SERIAL",
      protocol: "RS-485",
      ipAddress: null,
      port: 2,
      firmwareVersion: "1.10.0",
      status: "maintenance",
    };
    const updated = await request(`/devices/${created.body.id}`, {
      method: "PUT",
      token: adminToken,
      body: updatedProfile,
    });
    await expectStatus(updated, 200, "update the device's hardware and connection details");

    const catalogResponse = await request("/devices/model-catalog", {
      method: "POST",
      token: adminToken,
      body: {
        manufacturer: updatedProfile.vendor,
        model: updatedProfile.model,
        deviceType: "lpr_camera",
        connectionTypes: ["SERIAL"],
        protocols: ["RS-485"],
        firmwareMin: "1.10.0",
        firmwareMax: "1.12.4",
        documentationName: `Acme ANPR manual ${suffix}`,
        documentationUrl: "https://vendor.example/anpr-manual.pdf",
        documentationReference: "Page 24 · firmware 1.10",
        documentationSources: [
          { name: `Acme ANPR manual v1 ${suffix}`, url: "https://vendor.example/anpr-v1.pdf", reference: "Page 24", firmwareMin: "1.10.0", firmwareMax: "1.10.9" },
          { name: `Acme ANPR manual v2 ${suffix}`, url: "https://vendor.example/anpr-v2.pdf", reference: "Page 31", firmwareMin: "1.11.0", firmwareMax: "1.12.4" },
        ],
        active: true,
      },
    });
    await expectStatus(catalogResponse, 201, "create a bounded compatibility profile");
    const catalogId = catalogResponse.body.id;
    assert.equal(catalogResponse.body.documentationSources.length, 2);
    assert.equal(catalogResponse.body.documentationSources[0].firmwareMin, "1.10.0");
    assert.equal(catalogResponse.body.documentationSources[1].firmwareMax, "1.12.4");

    const checkCompatibility = async (changes, expectedStatus, issueText, label) => {
      const candidate = { ...updatedProfile, ...changes };
      const deviceUpdate = await request(`/devices/${created.body.id}`, { method: "PUT", token: adminToken, body: candidate });
      await expectStatus(deviceUpdate, 200, `save device configuration for ${label}`);
      const listedDevices = await request(`/devices?lotId=${lotA}`, { token: adminToken });
      await expectStatus(listedDevices, 200, `check compatibility for ${label}`);
      const row = listedDevices.body.find((device) => device.id === created.body.id);
      assert.ok(row, `device should remain visible for ${label}`);
      assert.equal(row.compatibility.status, expectedStatus, `compatibility state for ${label}`);
      if (issueText) assert.match(row.compatibility.issues.join(" "), issueText);
      const { rows: [stored] } = await pool.query(
        "SELECT type,vendor,model,connection_type,protocol,firmware_version FROM devices WHERE id=$1",
        [created.body.id],
      );
      assert.deepEqual(stored, {
        type: candidate.type, vendor: candidate.vendor, model: candidate.model,
        connection_type: candidate.connectionType, protocol: candidate.protocol,
        firmware_version: candidate.firmwareVersion,
      }, `compatibility read must not modify the saved device (${label})`);
      return row;
    };

    await checkCompatibility({ firmwareVersion: "1.9.9" }, "mismatch", /thấp hơn mức tối thiểu/, "firmware below minimum");
    const v1Manual = await checkCompatibility({ firmwareVersion: "1.10.0" }, "compatible", null, "firmware at minimum");
    assert.equal(v1Manual.compatibility.documentationStatus, "matched");
    assert.equal(v1Manual.compatibility.documentationName, `Acme ANPR manual v1 ${suffix}`);
    const v2Manual = await checkCompatibility({ firmwareVersion: "1.11.10" }, "compatible", null, "firmware between bounds");
    assert.equal(v2Manual.compatibility.documentationStatus, "matched");
    assert.equal(v2Manual.compatibility.documentationName, `Acme ANPR manual v2 ${suffix}`);
    const documentationGap = await checkCompatibility({ firmwareVersion: "1.10.10" }, "compatible", null, "firmware in documentation gap");
    assert.equal(documentationGap.compatibility.documentationStatus, "unknown");
    assert.equal(documentationGap.compatibility.documentationUrl, null);
    assert.match(documentationGap.compatibility.documentationMessage, /không có tài liệu/i);
    await checkCompatibility({ firmwareVersion: "1.12.4" }, "compatible", null, "firmware at maximum");
    await checkCompatibility({ firmwareVersion: "1.12.5" }, "mismatch", /cao hơn mức tối đa/, "firmware above maximum");
    await checkCompatibility({ firmwareVersion: "invalid-fw" }, "mismatch", /Không thể đọc phiên bản/, "unparsable firmware");
    await checkCompatibility({ firmwareVersion: null }, "mismatch", /Thiếu firmware/, "missing firmware");
    await checkCompatibility({ connectionType: "USB", firmwareVersion: "1.10.0" }, "mismatch", /Phương thức kết nối/, "unsupported connection");
    await checkCompatibility({ protocol: "RTSP", firmwareVersion: "1.10.0" }, "mismatch", /Giao thức/, "unsupported protocol");
    await checkCompatibility({ type: "barrier", firmwareVersion: "1.10.0" }, "unregistered", /Model chưa có/, "wrong device type");
    await checkCompatibility({ model: `Unknown ${suffix}`, firmwareVersion: "1.10.0" }, "unregistered", /Model chưa có/, "unregistered model");
    await checkCompatibility({ firmwareVersion: "1.10.0" }, "compatible", null, "restore matching device");

    const impactDraft = {
      ...catalogResponse.body,
      protocols: ["ONVIF"],
      documentationSources: catalogResponse.body.documentationSources.map((source, index) => index === 0 ? { ...source, reference: "Page 27 · revised notes" } : source),
    };
    const impactPreview = await request(`/devices/model-catalog/${catalogId}/impact-preview`, {
      method: "POST", token: adminToken, body: impactDraft,
    });
    await expectStatus(impactPreview, 200, "preview device effects before saving a changed model profile");
    assert.ok(impactPreview.body.affectedDevices.some((device) => device.deviceId === created.body.id));
    const { rows: [deviceBeforeProfileEdit] } = await pool.query(
      "SELECT connection_type,protocol,firmware_version FROM devices WHERE id=$1",
      [created.body.id],
    );
    const profileEdit = await request(`/devices/model-catalog/${catalogId}`, {
      method: "PUT", token: adminToken,
      body: { ...impactDraft, expectedImpactFingerprint: impactPreview.body.impactFingerprint },
    });
    await expectStatus(profileEdit, 200, "save the reviewed model profile change");
    assert.ok(profileEdit.body.impactRecordedCount > 0, "profile edit should persist per-device impact events");
    const deviceListAfterEdit = await request(`/devices?lotId=${lotA}`, { token: adminToken });
    const deviceAfterEdit = deviceListAfterEdit.body.find((device) => device.id === created.body.id);
    assert.equal(deviceAfterEdit.compatibility.documentationName, `Acme ANPR manual v1 ${suffix}`);
    assert.equal(deviceAfterEdit.compatibility.documentationUrl, "https://vendor.example/anpr-v1.pdf");
    assert.equal(deviceAfterEdit.compatibility.documentationReference, "Page 27 · revised notes");
    const { rows: [deviceAfterProfileEdit] } = await pool.query(
      "SELECT connection_type,protocol,firmware_version FROM devices WHERE id=$1",
      [created.body.id],
    );
    assert.deepEqual(deviceAfterProfileEdit, deviceBeforeProfileEdit, "saving a model warning must not modify device configuration");
    const impactHistory = await request(`/devices/compatibility-history?deviceId=${created.body.id}`, { token: adminToken });
    await expectStatus(impactHistory, 200, "read the persisted device impact history");
    assert.ok(impactHistory.body.some((event) => event.eventType === "catalog_impact" && event.catalogId === catalogId));
    const catalogHistory = await request("/devices/compatibility-history", { token: adminToken });
    await expectStatus(catalogHistory, 200, "read source-reference changes from catalog history");
    const sourceChange = catalogHistory.body.find((event) => event.eventType === "catalog_updated" && event.catalogId === catalogId);
    assert.equal(sourceChange.beforeSnapshot.documentationSources[0].reference, "Page 24");
    assert.equal(sourceChange.afterSnapshot.documentationSources[0].reference, "Page 27 · revised notes");

    const overlappingDraft = {
      ...profileEdit.body,
      documentationSources: profileEdit.body.documentationSources.map((source, index) => index === 0
        ? { ...source, firmwareMax: "1.11.2" }
        : { ...source, firmwareMin: "1.11.0" }),
    };
    const overlapPreview = await request(`/devices/model-catalog/${catalogId}/impact-preview`, { method: "POST", token: adminToken, body: overlappingDraft });
    await expectStatus(overlapPreview, 200, "preview overlapping manual ranges");
    const overlapEdit = await request(`/devices/model-catalog/${catalogId}`, {
      method: "PUT", token: adminToken,
      body: { ...overlappingDraft, expectedImpactFingerprint: overlapPreview.body.impactFingerprint },
    });
    await expectStatus(overlapEdit, 200, "persist overlapping manual ranges");
    const overlapDevice = await checkCompatibility({ firmwareVersion: "1.11.0", protocol: "ONVIF" }, "compatible", null, "overlapping documentation ranges");
    assert.equal(overlapDevice.compatibility.documentationStatus, "unknown");
    assert.match(overlapDevice.compatibility.documentationMessage, /nhiều tài liệu/i);

    const archiveDraft = { ...overlapEdit.body, active: false, documentationSources: [] };
    const archivePreview = await request(`/devices/model-catalog/${catalogId}/impact-preview`, {
      method: "POST",
      token: adminToken,
      body: archiveDraft,
    });
    await expectStatus(archivePreview, 200, "preview devices affected by archiving the profile");
    const archivedProfile = await request(`/devices/model-catalog/${catalogId}`, {
      method: "PUT",
      token: adminToken,
      body: { ...archiveDraft, expectedImpactFingerprint: archivePreview.body.impactFingerprint },
    });
    await expectStatus(archivedProfile, 200, "archive the compatibility profile");
    assert.deepEqual(archivedProfile.body.documentationSources, [], "removing documentation sources should persist");
    const catalogAfterRemoval = await request("/devices/model-catalog", { token: adminToken });
    await expectStatus(catalogAfterRemoval, 200, "read the catalog after source removal");
    assert.deepEqual(catalogAfterRemoval.body.find((profile) => profile.id === catalogId).documentationSources, []);
    await checkCompatibility({ firmwareVersion: "1.10.0" }, "unregistered", /Model chưa có/, "archived model profile");
    await pool.query("DELETE FROM device_compatibility_history WHERE catalog_id=$1 OR device_id=$2", [catalogId, created.body.id]);
    await pool.query("DELETE FROM device_model_catalog WHERE id=$1", [catalogId]);

    const listed = await request(`/devices?lotId=${lotA}`, { token: adminToken });
    await expectStatus(listed, 200, "read device profiles from the API");
    const persisted = listed.body.find((device) => device.id === created.body.id);
    assert.ok(persisted, "updated device should still be present in the assigned lot");
    for (const [field, value] of Object.entries(updatedProfile)) {
      if (field === "deviceId" || field === "name" || field === "type" || field === "lotId") continue;
      assert.equal(persisted[field], value, `updated device should retain ${field}`);
    }

    const { rows: [legacy] } = await pool.query(
      `INSERT INTO devices (device_id,name,type,lot_id,status)
       VALUES ($1,$2,'sensor',$3,'offline') RETURNING id`,
      [`HTTP-${suffix}-legacy-device`, `Legacy device ${suffix}`, lotA],
    );
    const afterLegacyInsert = await request(`/devices?lotId=${lotA}`, { token: adminToken });
    await expectStatus(afterLegacyInsert, 200, "read an existing device without hardware metadata");
    const legacyDevice = afterLegacyInsert.body.find((device) => device.id === legacy.id);
    assert.ok(legacyDevice, "legacy device record should remain visible");
    for (const field of [
      "vendor", "model", "serialNumber", "laneCode", "laneDirection",
      "connectionType", "protocol", "ipAddress", "port", "firmwareVersion",
    ]) {
      assert.equal(legacyDevice[field], null, `legacy ${field} must remain null, not be replaced with sample data`);
    }
  });

  await t.test("parking lot payment modes reject disabled methods before creating payment records", async () => {
    const { rows: [lotBefore] } = await pool.query(
      "SELECT payment_mode FROM parking_lots WHERE id=$1",
      [lotA],
    );
    const originalPaymentMode = lotBefore.payment_mode;
    const staffToken = await makeSessionToken(staffUserId);
    const paymentConfig = await request(`/parking-lots/${lotA}`, { token: staffToken });
    await expectStatus(paymentConfig, 200, "retrieve current lot payment configuration");
    assert.ok(["cash", "qr", "cash_qr"].includes(paymentConfig.body.paymentMode));
    assert.equal(typeof paymentConfig.body.qrProviderReady, "boolean", "readiness exposes only a boolean, not provider credentials");
    const testSessionIds = [];
    let attemptNumber = 0;

    const attempt = async (paymentMode, paymentMethod, expectedStatus, label) => {
      await pool.query("UPDATE parking_lots SET payment_mode=$1 WHERE id=$2", [paymentMode, lotA]);
      const sessionId = await makeSession(lotA, `payment-mode-${label}`);
      testSessionIds.push(sessionId);
      const response = await request(`/parking-sessions/${sessionId}/exit`, {
        method: "POST",
        token: staffToken,
        body: { paymentMethod, laneKey: `${lotA}:exit:1` },
        idempotencyKey: `payment-mode-${suffix}-${++attemptNumber}`,
      });
      await expectStatus(response, expectedStatus, `${paymentMode} mode ${paymentMethod} exit`);

      const { rows: [counts] } = await pool.query(
        `SELECT
           (SELECT count(*) FROM payment_orders WHERE session_id=$1)::int AS orders,
           (SELECT count(*) FROM transactions WHERE session_id=$1)::int AS transactions`,
        [sessionId],
      );
      if (expectedStatus === 202) {
        assert.equal(counts.orders, 1, `${label}: accepted payment should create one payment order`);
        assert.equal(counts.transactions, 1, `${label}: accepted payment should create one transaction`);
        assert.equal(response.body.paymentMethod, paymentMethod);
      } else {
        assert.equal(counts.orders, 0, `${label}: rejected payment must not leave a payment order`);
        assert.equal(counts.transactions, 0, `${label}: rejected payment must not leave a transaction`);
      }
      if (expectedStatus === 503) {
        assert.match(response.body.error, /QR chưa được tích hợp/, `${label}: mode permits QR, but provider is unavailable`);
      }
    };

    try {
      await attempt("cash", "cash", 202, "cash-only accepts cash");
      await attempt("cash", "qr", 409, "cash-only rejects QR");
      await attempt("cash", "card", 409, "cash-only rejects card");
      await attempt("cash", "wallet", 409, "cash-only rejects wallet");

      await attempt("qr", "cash", 409, "QR-only rejects cash");
      await attempt("qr", "qr", 503, "QR-only permits QR but provider is not configured");

      await attempt("cash_qr", "cash", 202, "combined mode accepts cash");
      await attempt("cash_qr", "qr", 503, "combined mode permits QR but provider is not configured");
      await attempt("cash_qr", "card", 409, "combined mode rejects card");
      await attempt("cash_qr", "wallet", 409, "combined mode rejects wallet");

      const makePublicOrder = async (label, tokenExpiresAt) => {
        const sessionId = await makeSession(lotA, `public-payment-${label}`);
        testSessionIds.push(sessionId);
        const orderReference = `PARKOS-${lotA}-PUBLIC-${suffix}-${label}`;
        const { rows: [order] } = await pool.query(
          `INSERT INTO payment_orders (order_reference,session_id,lot_id,partner_id,payment_method,provider_id,amount,currency,status,expires_at,public_token_expires_at)
           VALUES ($1,$2,$3,$4,'qr','momo',5000,'VND','pending',now()+interval '15 minutes',$5) RETURNING id`,
          [orderReference, sessionId, lotA, partnerA, tokenExpiresAt],
        );
        const token = createHmac("sha256", process.env.SESSION_SECRET)
          .update(`parkos:driver-payment:v1:${order.id}:${orderReference}`).digest("base64url");
        await pool.query("UPDATE payment_orders SET public_token_hash=$1 WHERE id=$2", [tokenHash(token), order.id]);
        const staffOrder = await request(`/payment-orders/${order.id}`, { token: staffToken });
        await expectStatus(staffOrder, 200, "authenticated staff can retrieve the driver payment link");
        assert.equal(staffOrder.body.driverPaymentToken, token, "the authenticated link matches the stored token hash");
        const { rows: [payment] } = await pool.query(
          `INSERT INTO transactions (session_id,payment_order_id,lot_id,partner_id,amount,payment_method,status)
           VALUES ($1,$2,$3,$4,5000,'qr','pending') RETURNING id`,
          [sessionId, order.id, lotA, partnerA],
        );
        return { id: order.id, token, paymentId: payment.id };
      };
      const pending = await makePublicOrder("replay", new Date(Date.now() + 86400000));
      assert.equal((await request(`/payment-orders/public/${pending.token}`)).status, 200, "valid token reads the order");
      const replayed = await request(`/payment-orders/public/${pending.token}`);
      assert.equal(replayed.status, 200, "replaying a read-only token is safe");
      assert.equal(replayed.body.status, "pending", "a page read must never mark payment successful");
      assert.equal("sessionId" in replayed.body, false, "public response must not expose session identifiers");
      assert.equal("lotId" in replayed.body, false, "public response must not expose internal lot identifiers");
      const { rows: [pendingCount] } = await pool.query(
        "SELECT count(*)::int AS count FROM transactions WHERE payment_order_id=$1", [pending.id],
      );
      assert.equal(pendingCount.count, 1, "replayed token does not duplicate a transaction");
      await pool.query(
        "UPDATE transactions SET status='succeeded',provider_payment_id=$1,updated_at=now() WHERE id=$2",
        [`MOMO-${suffix}`, pending.paymentId],
      );
      await pool.query("UPDATE payment_orders SET status='succeeded' WHERE id=$1", [pending.id]);
      const settled = await request(`/payment-orders/public/${pending.token}`);
      assert.equal(settled.status, 200);
      assert.equal(settled.body.status, "succeeded");
      assert.equal(settled.body.receipt.receiptReference, `MOMO-${suffix}`);
      assert.equal(settled.body.receipt.amount, 5000);
      assert.equal((await request(`/payment-orders/public/${"A".repeat(43)}`)).status, 404, "unknown tokens are hidden");
      const expired = await makePublicOrder("expired", new Date(Date.now() - 1000));
      assert.equal((await request(`/payment-orders/public/${expired.token}`)).status, 410, "expired tokens are rejected");
    } finally {
      if (testSessionIds.length) {
        await pool.query("DELETE FROM transactions WHERE session_id=ANY($1::integer[])", [testSessionIds]);
        await pool.query("DELETE FROM payment_orders WHERE session_id=ANY($1::integer[])", [testSessionIds]);
        await pool.query("DELETE FROM parking_sessions WHERE id=ANY($1::integer[])", [testSessionIds]);
      }
      await pool.query("UPDATE parking_lots SET payment_mode=$1 WHERE id=$2", [originalPaymentMode, lotA]);
    }
  });

  await t.test("manual exit authorization is idempotent, serialized per gate, and never closes before passage", async () => {
    const staffToken = await makeSessionToken(staffUserId);
    const adminToken = await makeSessionToken(lotAdminUserId);
    const laneKey = `${lotA}:exit:1`;
    const { rows: [device] } = await pool.query(
      "INSERT INTO devices (device_id,name,type,lot_id,status) VALUES ($1,$2,'barrier',$3,'online') RETURNING id",
      [`exit-controller-${suffix}`, "Exit controller test", lotA],
    );
    const { rows: [gate] } = await pool.query(
      "INSERT INTO parking_gates (lot_id,name,gate_type,device_id,lane_key) VALUES ($1,$2,'exit',$3,$4) RETURNING id",
      [lotA, `Exit gate test ${suffix}`, device.id, laneKey],
    );
    const sessionIds = [await makeSession(lotA, `exit-auth-a-${suffix}`), await makeSession(lotA, `exit-auth-b-${suffix}`)];
    await pool.query("UPDATE parking_sessions SET fee='0' WHERE id=ANY($1::int[])", [sessionIds]);
    const createdAuthIds = [];
    const createAuth = (sessionId, key) => request(`/parking-sessions/${sessionId}/exit-authorization`, {
      method: "POST", token: staffToken, body: { laneKey, gateId: gate.id }, idempotencyKey: key,
    });
    try {
      const attempts = await Promise.all(sessionIds.map((sessionId) => createAuth(sessionId, `exit-auth-${suffix}-${sessionId}`)));
      assert.equal(attempts.filter((result) => result.status === 201).length, 1, "only one session may reserve a gate at once");
      assert.equal(attempts.filter((result) => result.status === 409).length, 1, "concurrent second gate reservation must fail closed");
      const accepted = attempts.find((result) => result.status === 201);
      assert.ok(accepted?.body?.id);
      createdAuthIds.push(accepted.body.id);
      const retry = await createAuth(accepted.body.sessionId, `exit-auth-${suffix}-${accepted.body.sessionId}`);
      assert.equal(retry.status, 200, "same idempotency key returns the same authorization");
      assert.equal(retry.body.id, accepted.body.id);
      const authPath = `/parking-sessions/${accepted.body.sessionId}/exit-authorization/${accepted.body.id}`;
      const approval = await request(`${authPath}/approve`, { method: "POST", token: adminToken, body: { reason: "Miễn phí hợp lệ; duyệt thủ công." } });
      assert.equal(approval.status, 200, JSON.stringify(approval.body));
      const barrier = await request(`${authPath}/barrier-open`, { method: "POST", token: staffToken, body: { reason: "Nhân viên quan sát barie mở bằng tay." } });
      assert.equal(barrier.status, 200, JSON.stringify(barrier.body));
      let { rows: [session] } = await pool.query("SELECT status FROM parking_sessions WHERE id=$1", [accepted.body.sessionId]);
      assert.equal(session.status, "active", "barrier-open attestation alone must not close the session");
      const passed = await request(`${authPath}/vehicle-passed`, { method: "POST", token: staffToken, body: { reason: "Nhân viên xác nhận xe đã qua làn ra." } });
      assert.equal(passed.status, 200, JSON.stringify(passed.body));
      ({ rows: [session] } = await pool.query("SELECT status FROM parking_sessions WHERE id=$1", [accepted.body.sessionId]));
      assert.equal(session.status, "completed");

      const deviceFailureSession = sessionIds.find((id) => id !== accepted.body.sessionId);
      const { rows: [lot] } = await pool.query("SELECT partner_id FROM parking_lots WHERE id=$1", [lotA]);
      const { rows: [order] } = await pool.query(
        `INSERT INTO payment_orders (order_reference,session_id,lot_id,partner_id,payment_method,provider_id,amount,currency,status,expires_at)
         VALUES ($1,$2,$3,$4,'qr','test',15000,'VND','succeeded',now()+interval '15 minutes') RETURNING id`,
        [`exit-paid-${suffix}`, deviceFailureSession, lotA, lot.partner_id],
      );
      await pool.query("UPDATE parking_sessions SET fee=15000 WHERE id=$1", [deviceFailureSession]);
      await pool.query(
        `INSERT INTO transactions (session_id,payment_order_id,lot_id,partner_id,amount,payment_method,status,idempotency_key)
         VALUES ($1,$2,$3,$4,15000,'qr','succeeded',$5)`,
        [deviceFailureSession, order.id, lotA, lot.partner_id, `exit-paid-tx-${suffix}`],
      );
      const paidAuthorization = await createAuth(deviceFailureSession, `exit-paid-auth-${suffix}`);
      assert.equal(paidAuthorization.status, 201, JSON.stringify(paidAuthorization.body));
      createdAuthIds.push(paidAuthorization.body.id);
      const paidPath = `/parking-sessions/${deviceFailureSession}/exit-authorization/${paidAuthorization.body.id}`;
      // A fully paid, verified session is approved automatically; otherwise a Site Admin approves it.
      if (paidAuthorization.body.status !== "manual_approved") {
        assert.equal((await request(`${paidPath}/approve`, { method: "POST", token: adminToken, body: { reason: "Đối chiếu giao dịch QR đã thành công." } })).status, 200);
      }
      const deviceError = await request(`${paidPath}/device-error`, { method: "POST", token: staffToken, body: { reason: "Mất kết nối bộ điều khiển; chưa thể xác nhận barie mở." } });
      assert.equal(deviceError.status, 200);
      ({ rows: [session] } = await pool.query("SELECT status FROM parking_sessions WHERE id=$1", [deviceFailureSession]));
      assert.equal(session.status, "active", "paid session remains open after device failure");
      const noBlindRetry = await createAuth(deviceFailureSession, `exit-paid-retry-${suffix}`);
      assert.equal(noBlindRetry.status, 409, "device error locks the gate/session until a human review");
    } finally {
      if (createdAuthIds.length) {
        await pool.query("DELETE FROM exit_authorization_events WHERE authorization_id=ANY($1::int[])", [createdAuthIds]);
        await pool.query("DELETE FROM exit_authorizations WHERE id=ANY($1::int[])", [createdAuthIds]);
      }
      await pool.query("DELETE FROM parking_gates WHERE id=$1", [gate.id]);
      await pool.query("DELETE FROM devices WHERE id=$1", [device.id]);
      await pool.query("DELETE FROM transactions WHERE session_id=ANY($1::int[])", [sessionIds]);
      await pool.query("DELETE FROM payment_orders WHERE session_id=ANY($1::int[])", [sessionIds]);
      await pool.query("DELETE FROM parking_sessions WHERE id=ANY($1::int[])", [sessionIds]);
    }
  });

  await t.test("an active session immediately loses API access when its site scope is revoked", async () => {
    const token = await makeSessionToken(lotAdminUserId);
    const allowedPlate = `SCOPE-OK-${suffix}`;
    const deniedPlate = `SCOPE-DENIED-${suffix}`;
    const entryBody = (plateNumber) => ({
      lotId: lotA,
      laneKey: `${lotA}:entry:1`,
      plateNumber,
    });

    const allowed = await request("/tickets/entry", {
      method: "POST",
      token,
      body: entryBody(allowedPlate),
    });
    await expectStatus(allowed, 201, "site admin can create a ticket before the scope is revoked");

    await pool.query("UPDATE users SET parking_lot_id=NULL WHERE id=$1", [lotAdminUserId]);
    try {
      const stillSignedIn = await request("/auth/me", { token });
      await expectStatus(stillSignedIn, 200, "the existing session remains active after its site scope changes");
      assert.equal(stillSignedIn.body.id, lotAdminUserId);
      assert.equal(stillSignedIn.body.role, "lot_admin");
      assert.equal(stillSignedIn.body.parkingLotId, null);

      const denied = await request("/tickets/entry", {
        method: "POST",
        token,
        body: entryBody(deniedPlate),
      });
      await expectStatus(denied, 403, "the API rejects a previously permitted ticket write after scope revocation");
      assert.match(denied.body.error, /no assigned site scope/i);

      const { rows: [ticket] } = await pool.query(
        "SELECT count(*)::int AS count FROM tickets WHERE plate_number=$1",
        [deniedPlate],
      );
      assert.equal(ticket.count, 0, "a denied request must not create a ticket");
      await auditContains(lotAdminUserId, ["POST"], "tickets");
    } finally {
      await pool.query("UPDATE users SET parking_lot_id=$1 WHERE id=$2", [lotA, lotAdminUserId]);
    }
  });

  await t.test("Local Core minimum-version policy changes retain actor and prior values", async () => {
    const adminToken = await makeSessionToken(superAdminId);
    const limitedToken = await makeSessionToken(lotAdminUserId);
    const first = await request("/local-core/version-policy", {
      method: "PUT",
      token: adminToken,
      body: { minimumSupportedVersion: "0.8.0" },
    });
    await expectStatus(first, 200, "set initial supported-version policy");
    const repeated = await request("/local-core/version-policy", {
      method: "PUT",
      token: adminToken,
      body: { minimumSupportedVersion: "0.8.0" },
    });
    await expectStatus(repeated, 200, "saving an unchanged policy remains idempotent");
    const second = await request("/local-core/version-policy", {
      method: "PUT",
      token: adminToken,
      body: { minimumSupportedVersion: "1.2.0" },
    });
    await expectStatus(second, 200, "update supported-version threshold");
    const history = await request("/local-core/version-policy/history?page=1&pageSize=10", { token: adminToken });
    await expectStatus(history, 200, "read supported-version history");
    assert.equal(history.body.total, 2, "same-value saves must not create change records");
    assert.equal(history.body.items[0].previousMinimumVersion, "0.8.0");
    assert.equal(history.body.items[0].newMinimumVersion, "1.2.0");
    assert.equal(history.body.items[0].changedByUserId, superAdminId);
    assert.equal(history.body.items[0].changedByName, "HTTP super_admin");
    assert.ok(history.body.items[0].changedAt);
    assert.equal(history.body.items[1].previousMinimumVersion, null);
    assert.equal(history.body.items[1].newMinimumVersion, "0.8.0");
    await expectStatus(await request("/local-core/version-policy/history", { token: limitedToken }), 403, "history is restricted to Super Admin");

    const policyBeforeHistoryFailure = await request("/local-core/version-policy", { token: adminToken });
    await expectStatus(policyBeforeHistoryFailure, 200, "read current policy before simulating a history-write failure");
    const historyBeforeFailure = await pool.query("SELECT count(*)::int AS count FROM local_core_version_policy_history");
    const historyFailureSuffix = randomUUID().replaceAll("-", "");
    const historyFailureFunction = `reject_version_policy_history_${historyFailureSuffix}`;
    const historyFailureTrigger = `reject_version_policy_history_insert_${historyFailureSuffix}`;
    await pool.query(`
      CREATE FUNCTION ${historyFailureFunction}() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.new_minimum_version = '2.0.0' THEN
          RAISE EXCEPTION 'simulated Local Core version-policy history insert failure';
        END IF;
        RETURN NEW;
      END
      $$;
    `);
    await pool.query(`
      CREATE TRIGGER ${historyFailureTrigger}
      BEFORE INSERT ON local_core_version_policy_history
      FOR EACH ROW EXECUTE FUNCTION ${historyFailureFunction}()
    `);
    try {
      const rejectedByHistoryFailure = await request("/local-core/version-policy", {
        method: "PUT",
        token: adminToken,
        body: { minimumSupportedVersion: "2.0.0" },
      });
      await expectStatus(rejectedByHistoryFailure, 500, "database history insert failure returns an API error");
      assert.equal(
        rejectedByHistoryFailure.body.error,
        "Không thể cập nhật chính sách phiên bản Local Core.",
        "the database error is replaced with a safe API message",
      );

      const policyAfterHistoryFailure = await request("/local-core/version-policy", { token: adminToken });
      await expectStatus(policyAfterHistoryFailure, 200, "read policy after the failed history insert");
      assert.equal(
        policyAfterHistoryFailure.body.minimumSupportedVersion,
        policyBeforeHistoryFailure.body.minimumSupportedVersion,
        "failed history insert rolls back the policy update",
      );
      const historyAfterFailure = await pool.query("SELECT count(*)::int AS count FROM local_core_version_policy_history");
      assert.equal(
        historyAfterFailure.rows[0].count,
        historyBeforeFailure.rows[0].count,
        "failed history insert leaves no partial audit-history row",
      );
    } finally {
      await pool.query(`DROP TRIGGER IF EXISTS ${historyFailureTrigger} ON local_core_version_policy_history`);
      await pool.query(`DROP FUNCTION IF EXISTS ${historyFailureFunction}()`);
    }
  });

  await t.test("Support/NOC operations history combines scoped sync failures and alerts with filters", async () => {
    const operationsPartner = await makePartner("noc-operations");
    const outsidePartner = await makePartner("noc-operations-outside");
    const operationsLot = await makeLot(operationsPartner, "noc-operations");
    const outsideLot = await makeLot(outsidePartner, "noc-operations-outside");
    const assignedProvince = `NOC Province ${suffix}`;
    await pool.query("UPDATE parking_lots SET city=$1 WHERE id=$2", [assignedProvince, operationsLot]);
    await pool.query("UPDATE parking_lots SET city=$1 WHERE id=$2", [`Outside Province ${suffix}`, outsideLot]);
    const { rows: [installation] } = await pool.query(
      `INSERT INTO local_installations (lot_id,name,last_heartbeat_at)
       VALUES ($1,$2,now()-interval '1 minute') RETURNING id`,
      [operationsLot, `NOC Node ${suffix}`],
    );
    const { rows: [outsideInstallation] } = await pool.query(
      `INSERT INTO local_installations (lot_id,name,last_heartbeat_at)
       VALUES ($1,$2,now()-interval '1 minute') RETURNING id`,
      [outsideLot, `Outside Node ${suffix}`],
    );
    const { rows: [operationsAlert] } = await pool.query(
      `INSERT INTO alerts (lot_id,local_installation_id,partner_id,alert_type,severity,message,status,created_at)
       VALUES ($1,$2,$3,'local_core_heartbeat_missed','high',$4,'open',now()-interval '2 minutes') RETURNING id`,
      [operationsLot, installation.id, operationsPartner, `Heartbeat missed ${suffix}`],
    );
    const syncEventId = randomUUID();
    await pool.query(
      `INSERT INTO local_sync_receipts (event_id,event_type,local_session_id,payload_hash,lot_id,status,reason,received_at)
       VALUES ($1,'entry',$2,$3,$4,'failed',$5,now()-interval '1 minute')`,
      [syncEventId, randomUUID(), `hash-${suffix}`, operationsLot, `Cloud sync failed ${suffix}`],
    );
    await pool.query(
      `INSERT INTO alerts (lot_id,local_installation_id,partner_id,alert_type,severity,message,status)
       VALUES ($1,$2,$3,'private_outside_alert','critical',$4,'open')`,
      [outsideLot, outsideInstallation.id, outsidePartner, `Must not be visible ${suffix}`],
    );
    await pool.query(
      `INSERT INTO local_sync_receipts (event_id,event_type,local_session_id,payload_hash,lot_id,status,reason,received_at)
       VALUES ($1,'entry',$2,$3,$4,'conflict',$5,now()-interval '31 days')`,
      [randomUUID(), randomUUID(), `old-hash-${suffix}`, operationsLot, `Old sync conflict ${suffix}`],
    );

    const supportUserId = await makeUser("support_noc", null, null, email("support-noc-operations"));
    await pool.query("UPDATE users SET assigned_provinces=$1::text[] WHERE id=$2", [[assignedProvince], supportUserId]);
    const supportToken = await makeSessionToken(supportUserId);
    const recent = await request("/local-core/operations?range=24h", { token: supportToken });
    await expectStatus(recent, 200, "Support/NOC reads recent operations in its assigned province");
    assert.equal(recent.body.length, 2, "recent results include the heartbeat alert and failed sync receipt only");
    assert.deepEqual(new Set(recent.body.map((event) => event.lotId)), new Set([operationsLot]));
    assert.deepEqual(new Set(recent.body.map((event) => event.nodeName)), new Set([`NOC Node ${suffix}`]));
    assert.equal(recent.body.find((event) => event.id === `alert-${operationsAlert.id}`).status, "open");
    const syncFailure = recent.body.find((event) => event.id === `sync-${syncEventId}`);
    assert.equal(syncFailure.status, "failed");
    assert.equal(syncFailure.message, `Cloud sync failed ${suffix}`);
    assert.ok(syncFailure.firstSeenAt);
    assert.ok(syncFailure.lastSeenAt);
    const severityFiltered = await request("/local-core/operations?range=24h&severity=critical", { token: supportToken });
    await expectStatus(severityFiltered, 200, "severity filter applies within the Support/NOC scope");
    assert.deepEqual(severityFiltered.body, []);
    const allHistory = await request("/local-core/operations?range=all", { token: supportToken });
    await expectStatus(allHistory, 200, "all-history filter includes older scoped records");
    assert.equal(allHistory.body.length, 3);
    await expectStatus(
      await request(`/local-core/operations?lotId=${outsideLot}`, { token: supportToken }),
      403,
      "site filters outside assigned provinces are denied",
    );
    await expectStatus(
      await request("/local-core/operations?severity=urgent", { token: supportToken }),
      400,
      "invalid severity filters are rejected",
    );
    await expectStatus(
      await request("/local-core/operations", { method: "POST", token: supportToken }),
      403,
      "Support/NOC operations history is read-only",
    );
    await expectStatus(await request("/local-core/operations"), 401, "operations history requires authentication");
  });

  await t.test("operational alerts link idempotently to scoped incidents with audited dispatch and SLA", async () => {
    const { rows: [device] } = await pool.query(
      `INSERT INTO devices (device_id,name,type,lot_id,status)
       VALUES ($1,$2,'sensor',$3,'offline') RETURNING id`,
      [`HTTP-${suffix}-incident`, `Incident source ${suffix}`, lotA],
    );
    const requesterToken = await makeSessionToken(lotAdminUserId);
    const outsideUserEmail = `http-access-lot-outside-${suffix}@example.invalid`;
    const { rows: [outsideUser] } = await pool.query(
      `INSERT INTO users (name,email,password_hash,role,status,partner_id,parking_lot_id)
       VALUES ('Outside lot',$1,$2,'lot_admin','active',$3,$4) RETURNING id`,
      [outsideUserEmail, passwordHash(password), partnerB, lotB],
    );
    const outsideToken = await makeSessionToken(outsideUser.id);
    const sourcePayload = {
      subject: `Investigate offline device ${suffix}`,
      description: "Device returned an active offline warning.",
      category: "incident:device",
      priority: "high",
      sourceType: "device",
      sourceId: String(device.id),
    };
    const created = await request("/support-tickets", { token: requesterToken, method: "POST", body: sourcePayload });
    await expectStatus(created, 201, "create incident from an in-scope offline device");
    assert.equal(created.body.sourceType, "device");
    assert.equal(created.body.sourceId, String(device.id));
    assert.equal(created.body.sourceLotId, lotA);
    assert.match(created.body.sourceLabel, /offline/);

    const linked = await request("/support-tickets", { token: requesterToken, method: "POST", body: sourcePayload });
    await expectStatus(linked, 200, "link the already-created incident instead of duplicating it");
    assert.equal(linked.body.id, created.body.id);

    const visible = await request("/support-tickets", { token: requesterToken });
    assert.ok(visible.body.some((ticket) => ticket.id === created.body.id), "requester should see incident in assigned lot");
    const hidden = await request("/support-tickets", { token: outsideToken });
    assert.ok(!hidden.body.some((ticket) => ticket.id === created.body.id), "other site must not see source-linked incident");
    await expectStatus(await request(`/support-tickets/${created.body.id}`, { token: outsideToken }), 403, "deny detail across site scope");

    const adminToken = await makeSessionToken(superAdminId);
    const updated = await request(`/support-tickets/${created.body.id}`, {
      token: adminToken,
      method: "PATCH",
      body: { assignedTo: superAdminId, status: "in_progress", priority: "urgent", note: "Đã điều phối kỹ thuật kiểm tra." },
    });
    await expectStatus(updated, 200, "assign and update incident status, priority, note, and SLA");
    assert.equal(updated.body.status, "in_progress");
    assert.equal(updated.body.priority, "urgent");
    assert.ok(new Date(updated.body.slaDueAt).getTime() <= Date.now() + 4 * 60 * 60 * 1000);
    const detail = await request(`/support-tickets/${created.body.id}`, { token: adminToken });
    const actions = detail.body.events.map((event) => event.action);
    for (const action of ["assignment", "status", "priority", "sla", "note"]) assert.ok(actions.includes(action), `history should include ${action}`);
  });

  await t.test("network transaction search filters, paginates stably, and flags only review-worthy states", async () => {
    const { rows: [existingSession] } = await pool.query(
      "SELECT id FROM parking_sessions WHERE lot_id=$1 ORDER BY id LIMIT 1",
      [lotA],
    );
    const sessionId = existingSession.id;
    const createdAt = new Date(Date.now() - 5 * 60_000);
    const insertTx = async (status, lotId = lotA, partnerId = partnerA, ageMs = 60_000) => {
      const { rows: [row] } = await pool.query(
        `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status,created_at,refunded_at)
         VALUES ($1,$2,$3,12.50,'cash',$4,$5,$6) RETURNING id`,
        [sessionId, lotId, partnerId, status, new Date(Date.now() - ageMs), status === "refunded" ? new Date() : null],
      );
      return row.id;
    };
    const failedId = await insertTx("failed", lotA, partnerA, 4 * 60_000);
    const stalePendingId = await insertTx("pending", lotA, partnerA, 40 * 60_000);
    const recentPendingId = await insertTx("pending", lotA, partnerA, 3 * 60_000);
    const refundedId = await insertTx("refunded", lotA, partnerA, 2 * 24 * 60 * 60_000);
    await insertTx("failed", lotB, partnerB, 2 * 60_000);
    const adminToken = await makeSessionToken(superAdminId);
    const partnerToken = await makeSessionToken(partnerAdminUserId);
    const lotToken = await makeSessionToken(lotAdminUserId);

    const firstPage = await request(`/transactions/search?lotId=${lotA}&page=1&pageSize=3`, { token: adminToken });
    await expectStatus(firstPage, 200, "server-paginated network search");
    assert.equal(firstPage.body.total, 5);
    assert.equal(firstPage.body.needsReviewTotal, 2);
    assert.equal(firstPage.body.items.length, 3);
    const secondPage = await request(`/transactions/search?lotId=${lotA}&page=2&pageSize=3`, { token: adminToken });
    await expectStatus(secondPage, 200, "second stable page");
    assert.equal(secondPage.body.items.length, 2);
    const pageIds = [...firstPage.body.items, ...secondPage.body.items].map((row) => row.id);
    assert.equal(new Set(pageIds).size, 5, "stable order must not duplicate rows between pages");

    const reviewOnly = await request(`/transactions/search?lotId=${lotA}&anomaly=review&pageSize=10`, { token: adminToken });
    await expectStatus(reviewOnly, 200, "review-rule filter");
    assert.deepEqual(new Set(reviewOnly.body.items.map((row) => row.id)), new Set([failedId, stalePendingId]));
    assert.ok(reviewOnly.body.items.every((row) => row.needsReview && row.reviewReason));
    assert.ok(!reviewOnly.body.items.some((row) => row.id === refundedId || row.id === recentPendingId));

    const byId = await request(`/transactions/search?transactionId=${failedId}&status=failed&lotId=${lotA}&from=${encodeURIComponent(createdAt.toISOString())}`, { token: adminToken });
    await expectStatus(byId, 200, "ID, status, lot, and time filters");
    assert.equal(byId.body.total, 1);
    assert.equal(byId.body.items[0].id, failedId);
    assert.equal(byId.body.items[0].partnerName, `API scope test a ${suffix}`);
    assert.equal(byId.body.items[0].reconciliationStatus, "failed");
    const bySession = await request(`/transactions/search?sessionId=${sessionId}&anomaly=review&pageSize=100`, { token: adminToken });
    await expectStatus(bySession, 200, "filter by stored parking session");
    assert.ok(bySession.body.items.every((row) => row.sessionId === sessionId));
    const { rows: [audit] } = await pool.query(
      "SELECT outcome FROM api_audit_logs WHERE actor_user_id=$1 AND action='transaction.reconciliation_report' ORDER BY created_at DESC LIMIT 1",
      [superAdminId],
    );
    assert.ok(audit, "each generated reconciliation report should be audited");
    assert.match(audit.outcome, /resultCount/);

    const scopedPartner = await request(`/transactions/search?partnerId=${partnerA}&pageSize=100`, { token: partnerToken });
    await expectStatus(scopedPartner, 200, "partner-scope search");
    assert.ok(scopedPartner.body.items.every((row) => row.partnerId === partnerA));
    await expectStatus(await request(`/transactions/search?partnerId=${partnerB}`, { token: partnerToken }), 403, "deny out-of-scope partner filter");
    const scopedLot = await request(`/transactions/search?lotId=${lotA}&pageSize=100`, { token: lotToken });
    await expectStatus(scopedLot, 200, "lot-scope search");
    assert.ok(scopedLot.body.items.every((row) => row.lotId === lotA));
    await expectStatus(await request(`/transactions/search?lotId=${lotB}`, { token: lotToken }), 403, "deny out-of-scope lot filter");
  });

  await t.test("cash confirmation and cash refunds require scoped policy, evidence, and a separate approver", async () => {
    const { rows: [session] } = await pool.query("SELECT id FROM parking_sessions WHERE lot_id=$1 ORDER BY id LIMIT 1", [lotA]);
    const insertTransaction = async (status) => {
      const { rows: [row] } = await pool.query(
        `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status)
         VALUES ($1,$2,$3,15000,'cash',$4) RETURNING id`,
        [session.id, lotA, partnerA, status],
      );
      return row.id;
    };
    const pendingCashId = await insertTransaction("pending");
    const succeededCashId = await insertTransaction("succeeded");
    const adminToken = await makeSessionToken(superAdminId);
    const lotToken = await makeSessionToken(lotAdminUserId);

    await expectStatus(await request("/transactions/adjustment-policies", {
      token: adminToken, method: "PUT",
      body: { policies: [{
        scopeType: "global", scopeId: null, enabled: true,
        requesterRoles: ["lot_admin"], approverRoles: ["lot_admin", "super_admin"],
      }] },
    }), 200, "save global request and approval policy");
    await expectStatus(await request("/transactions/adjustment-policies", { token: lotToken }), 403, "policy management is Super Admin only");

    const cashRequest = await request("/transactions/adjustment-requests", {
      token: lotToken, method: "POST",
      body: { transactionId: pendingCashId, requestType: "cash_confirmation", reason: "Đã nhận tiền mặt tại quầy.", evidenceReference: "RECEIPT-DEV-001" },
    });
    await expectStatus(cashRequest, 201, "submit cash confirmation with evidence");
    const { rows: [beforeApproval] } = await pool.query("SELECT status FROM transactions WHERE id=$1", [pendingCashId]);
    assert.equal(beforeApproval.status, "pending", "request creation must not confirm payment");
    await expectStatus(await request(`/transactions/adjustment-requests/${cashRequest.body.id}/decision`, {
      token: lotToken, method: "POST", body: { decision: "approve", reason: "Tự duyệt không được phép." },
    }), 403, "requester cannot approve their own request");
    await expectStatus(await request(`/transactions/adjustment-requests/${cashRequest.body.id}/decision`, {
      token: adminToken, method: "POST", body: { decision: "approve", reason: "Đã đối chiếu chứng từ tiền mặt." },
    }), 200, "approve the cash confirmation");
    const { rows: [confirmed] } = await pool.query("SELECT status FROM transactions WHERE id=$1", [pendingCashId]);
    assert.equal(confirmed.status, "succeeded");

    const refundRequest = await request("/transactions/adjustment-requests", {
      token: lotToken, method: "POST",
      body: { transactionId: succeededCashId, requestType: "refund", reason: "Thu nhầm khoản phí.", evidenceReference: "CASH-RETURN-DEV-002" },
    });
    await expectStatus(refundRequest, 201, "submit cash refund with evidence");
    await expectStatus(await request(`/transactions/adjustment-requests/${refundRequest.body.id}/decision`, {
      token: adminToken, method: "POST", body: { decision: "approve", reason: "Đã xác nhận tiền được trả lại." },
    }), 200, "approve the cash refund");
    const { rows: [refunded] } = await pool.query("SELECT status FROM transactions WHERE id=$1", [succeededCashId]);
    assert.equal(refunded.status, "refunded");
    const { rows: [audit] } = await pool.query(
      "SELECT outcome FROM api_audit_logs WHERE resource_id=$1 AND action='transaction.adjustment_approved' ORDER BY created_at DESC LIMIT 1",
      [String(refundRequest.body.id)],
    );
    assert.match(audit.outcome, /CASH-RETURN-DEV-002/, "decision audit keeps evidence reference");
    await pool.query("DELETE FROM transaction_adjustment_requests WHERE transaction_id = ANY($1::int[])", [[pendingCashId, succeededCashId]]);
    await pool.query("DELETE FROM transactions WHERE id = ANY($1::int[])", [[pendingCashId, succeededCashId]]);
  });

  await t.test("primary manager intervals reject overlap and preserve ended versions", async () => {
    const { rows: [adminUser] } = await pool.query("SELECT id FROM users WHERE email=$1", [email("super_admin")]);
    const admin = { token: await makeSessionToken(adminUser.id) };
    const rolePartner = await makePartner("role-interval");
    const roleLot = await makeLot(rolePartner, "role-interval");
    const [orgA, orgB, orgC] = await Promise.all([
      makeOrganization("role-a"),
      makeOrganization("role-b"),
      makeOrganization("role-c"),
    ]);
    const createRole = (organizationId, validFrom, validTo) => request("/organization-site-roles", {
      method: "POST",
      token: admin.token,
      body: {
        organizationId,
        parkingLotId: roleLot,
        relationshipRole: "operator",
        isPrimaryManager: true,
        validFrom,
        validTo,
      },
    });

    const futureAssignment = await createRole(orgA, "2031-04-01T00:00:00.000Z", "2031-05-01T00:00:00.000Z");
    await expectStatus(futureAssignment, 201, "create a future-dated primary manager assignment");
    const overlappingAssignment = await createRole(orgB, "2031-04-15T00:00:00.000Z", "2031-05-15T00:00:00.000Z");
    await expectStatus(overlappingAssignment, 409, "reject another organization over a future overlapping period");
    const adjacentAssignment = await createRole(orgC, "2031-05-01T00:00:00.000Z", "2031-06-01T00:00:00.000Z");
    await expectStatus(adjacentAssignment, 201, "allow an assignment starting exactly when the prior one ends");

    const raceLot = await makeLot(rolePartner, "role-race");
    const [raceOrgA, raceOrgB] = await Promise.all([
      makeOrganization("role-race-a"),
      makeOrganization("role-race-b"),
    ]);
    const raceCreate = (organizationId) => request("/organization-site-roles", {
      method: "POST",
      token: admin.token,
      body: {
        organizationId,
        parkingLotId: raceLot,
        relationshipRole: "operator",
        isPrimaryManager: true,
        validFrom: "2032-01-01T00:00:00.000Z",
        validTo: "2032-02-01T00:00:00.000Z",
      },
    });
    const raceResults = await Promise.all([raceCreate(raceOrgA), raceCreate(raceOrgB)]);
    assert.deepEqual(
      raceResults.map((result) => result.status).sort(),
      [201, 409],
      "only one concurrent create may claim a primary-manager interval on the same lot",
    );
    const { rows: [raceManagerCount] } = await pool.query(
      `SELECT count(*)::int AS count FROM organization_site_roles
       WHERE parking_lot_id=$1 AND is_primary_manager=true AND status='active'`,
      [raceLot],
    );
    assert.equal(raceManagerCount.count, 1, "the database must retain exactly one active manager from the concurrent requests");

    const historyLot = await makeLot(rolePartner, "role-history");
    const historyOrg = await makeOrganization("role-history");
    const { rows: [adminDetails] } = await pool.query("SELECT id,name,email FROM users WHERE email=$1", [email("super_admin")]);
    const initialVersion = await request("/organization-site-roles", {
      method: "POST",
      token: admin.token,
      body: {
        organizationId: historyOrg,
        parkingLotId: historyLot,
        relationshipRole: "operator",
        isPrimaryManager: true,
        validFrom: "2024-01-01T00:00:00.000Z",
      },
    });
    await expectStatus(initialVersion, 201, "create a current primary-manager version");
    assert.equal(initialVersion.body.changedBy, adminDetails.id);
    assert.equal(initialVersion.body.changedByName, adminDetails.name);
    assert.equal(initialVersion.body.changedByEmail, adminDetails.email);
    const editedVersion = await request(`/organization-site-roles/${initialVersion.body.id}`, {
      method: "PATCH",
      token: admin.token,
      body: { relationshipRole: "owner" },
    });
    await expectStatus(editedVersion, 200, "edit a relationship by creating a new version");
    assert.notEqual(editedVersion.body.id, initialVersion.body.id);
    assert.equal(editedVersion.body.relationshipRole, "owner");
    assert.equal(editedVersion.body.changedBy, adminDetails.id);
    const roleHistory = await request("/organization-site-roles", { token: admin.token });
    await expectStatus(roleHistory, 200, "list organization roles with actor history");
    const historyVersions = roleHistory.body.filter((role) => role.parkingLotId === historyLot);
    assert.equal(historyVersions.length, 2);
    assert.ok(historyVersions.every((role) => role.changedBy === adminDetails.id));
    assert.ok(historyVersions.every((role) => role.changedByName === adminDetails.name));
    const { rows: editedHistory } = await pool.query(
      `SELECT id,status,relationship_role,valid_from,valid_to
       FROM organization_site_roles WHERE parking_lot_id=$1 ORDER BY id`,
      [historyLot],
    );
    assert.equal(editedHistory.length, 2, "editing must retain both relationship versions");
    assert.equal(editedHistory[0].status, "ended");
    assert.equal(editedHistory[0].relationship_role, "operator");
    assert.ok(editedHistory[0].valid_to, "the previous version must receive an end boundary");
    assert.equal(editedHistory[1].status, "active");
    assert.equal(editedHistory[1].relationship_role, "owner");

    const endedVersion = await request(`/organization-site-roles/${editedVersion.body.id}/end`, {
      method: "POST",
      token: admin.token,
    });
    await expectStatus(endedVersion, 200, "end the active version without deleting its history");
    assert.equal(endedVersion.body.status, "ended");
    assert.equal(endedVersion.body.changedBy, adminDetails.id);
    assert.ok(endedVersion.body.validTo);
    const afterEndPatch = await request(`/organization-site-roles/${editedVersion.body.id}`, {
      method: "PATCH",
      token: admin.token,
      body: { relationshipRole: "investor" },
    });
    await expectStatus(afterEndPatch, 404, "reject edits to a relationship version that has ended");
    const afterEndAgain = await request(`/organization-site-roles/${editedVersion.body.id}/end`, {
      method: "POST",
      token: admin.token,
    });
    await expectStatus(afterEndAgain, 404, "reject ending a relationship version more than once");
    const { rows: finalHistory } = await pool.query(
      `SELECT status,relationship_role,valid_to
       FROM organization_site_roles WHERE parking_lot_id=$1 ORDER BY id`,
      [historyLot],
    );
    assert.deepEqual(finalHistory.map(({ status, relationship_role }) => [status, relationship_role]), [
      ["ended", "operator"],
      ["ended", "owner"],
    ]);
    assert.ok(finalHistory.every((version) => version.valid_to), "ended versions must retain their effective end time");

    const legacyLot = await makeLot(rolePartner, "role-legacy");
    const legacyCreated = await request(`/partners/${rolePartner}/sites`, {
      method: "POST",
      token: admin.token,
      body: { parkingLotId: legacyLot, relationshipRole: "operator" },
    });
    await expectStatus(legacyCreated, 201, "create a relationship through the legacy partner API");
    assert.equal(legacyCreated.body.changedBy, adminDetails.id);
    assert.equal(legacyCreated.body.changedByName, adminDetails.name);
    assert.equal(legacyCreated.body.changedByEmail, adminDetails.email);
    const legacyList = await request(`/partners/${rolePartner}/sites`, { token: admin.token });
    await expectStatus(legacyList, 200, "list legacy relationships with actor details");
    const legacyRole = legacyList.body.find((role) => role.id === legacyCreated.body.id);
    assert.equal(legacyRole.changedBy, adminDetails.id);
    assert.equal(legacyRole.changedByName, adminDetails.name);
    assert.equal(legacyRole.changedByEmail, adminDetails.email);
    const legacyEnded = await request(`/partners/${rolePartner}/sites/${legacyCreated.body.id}`, {
      method: "DELETE",
      token: admin.token,
    });
    await expectStatus(legacyEnded, 200, "end a relationship through the legacy partner API");
    const { rows: [legacyHistory] } = await pool.query(
      "SELECT status,changed_by FROM organization_site_roles WHERE id=$1",
      [legacyCreated.body.id],
    );
    assert.equal(legacyHistory.status, "ended");
    assert.equal(legacyHistory.changed_by, adminDetails.id);
  });

  await t.test("support requests persist, stay requester-scoped, and record assignment and status history", async () => {
    const staffToken = await issueToken(staffUserId);
    const adminToken = await issueToken(superAdminId);
    const partnerAdminToken = await issueToken(partnerAdminUserId);

    const created = await request("/support-tickets", {
      method: "POST",
      token: staffToken,
      body: {
        subject: "Kiểm tra cổng vào",
        description: "Cổng vào phản hồi chậm trong ca trực.",
        category: "Thiết bị",
        priority: "high",
      },
    });
    await expectStatus(created, 201, "staff can create a support request");
    assert.equal(created.body.requesterId, staffUserId);
    assert.equal(created.body.status, "open");
    assert.equal(created.body.assignedTo, null);
    assert.ok(
      new Date(created.body.slaDueAt).getTime() > Date.now(),
      JSON.stringify({ slaDueAt: created.body.slaDueAt, createdAt: created.body.createdAt, now: new Date().toISOString() }),
    );

    const ownTickets = await request("/support-tickets", { token: staffToken });
    await expectStatus(ownTickets, 200, "requester lists own support requests");
    assert.ok(ownTickets.body.some((ticket) => ticket.id === created.body.id));
    const unrelatedList = await request("/support-tickets", { token: partnerAdminToken });
    await expectStatus(unrelatedList, 200, "another role gets only its own support requests");
    assert.ok(!unrelatedList.body.some((ticket) => ticket.id === created.body.id));
    await expectStatus(await request(`/support-tickets/${created.body.id}`, { token: partnerAdminToken }), 403, "requester scope protects ticket detail");
    await expectStatus(await request("/support-tickets/agents", { token: partnerAdminToken }), 403, "only support managers list assignees");
    await expectStatus(await request(`/support-tickets/${created.body.id}`, {
      method: "PATCH", token: partnerAdminToken, body: { status: "resolved" },
    }), 403, "non-manager cannot update support ticket");

    const updated = await request(`/support-tickets/${created.body.id}`, {
      method: "PATCH",
      token: adminToken,
      body: { status: "in_progress", assignedTo: superAdminId, note: "Đang kiểm tra thiết bị tại bãi." },
    });
    await expectStatus(updated, 200, "support manager assigns and updates ticket");
    assert.equal(updated.body.status, "in_progress");
    assert.equal(updated.body.assignedTo, superAdminId);

    const detail = await request(`/support-tickets/${created.body.id}`, { token: staffToken });
    await expectStatus(detail, 200, "requester reads persisted ticket history");
    assert.equal(detail.body.ticket.id, created.body.id);
    assert.deepEqual(detail.body.events.map((event) => event.action), ["note", "assignment", "status", "created"]);
    assert.ok(detail.body.events.every((event) => event.createdAt));
    assert.equal(detail.body.events[0].note, "Đang kiểm tra thiết bị tại bãi.");
    assert.equal(detail.body.events[1].note, null);
  });

  await t.test("first-time sensitive access grants serialize concurrent writes", async () => {
    const firstGrantAdminId = await makeUser(
      "super_admin", null, null, email("super-admin-first-grant"),
    );
    const firstGrantToken = await makeSessionToken(firstGrantAdminId);
    const { rows: [before] } = await pool.query(
      "SELECT count(*)::int AS count FROM vehicle_card_sensitive_access WHERE user_id=$1",
      [firstGrantAdminId],
    );
    assert.equal(before.count, 0, "the test account starts without a sensitive-access row");

    const initialPermissions = await request("/tickets/sensitive-access", { token: firstGrantToken });
    await expectStatus(initialPermissions, 200, "Super Admin reads permissions before its first grant");
    const initial = initialPermissions.body.find((entry) => entry.id === firstGrantAdminId);
    assert.equal(initial.updatedAt, null, "an account without a grant row has a null initial version");

    const drafts = [
      { ownerData: true, paymentData: false, expectedUpdatedAt: null },
      { ownerData: false, paymentData: true, expectedUpdatedAt: null },
    ];
    const actorTokens = [firstGrantToken, await makeSessionToken(superAdminId)];
    const results = await Promise.all(drafts.map((body, index) => request(`/tickets/sensitive-access/${firstGrantAdminId}`, {
      method: "PUT",
      token: actorTokens[index],
      body,
    })));
    const saved = results.find((result) => result.status === 200);
    const rejected = results.find((result) => result.status === 409);
    assert.ok(saved, "one first-time permission draft should create the grant");
    assert.ok(rejected, "the competing draft using the same null version should receive a conflict");
    await expectStatus(saved, 200, "one concurrent first-time grant is saved");
    await expectStatus(rejected, 409, "the other concurrent first-time grant is rejected");
    assert.deepEqual(rejected.body.current, {
      ownerData: saved.body.ownerData,
      paymentData: saved.body.paymentData,
      updatedAt: saved.body.updatedAt,
    }, "409 response returns the settings created by the winning request");

    const reloaded = await request("/tickets/sensitive-access", { token: firstGrantToken });
    await expectStatus(reloaded, 200, "Super Admin reloads first-time permission after the race");
    const persisted = reloaded.body.find((entry) => entry.id === firstGrantAdminId);
    assert.deepEqual(
      { ownerData: persisted.ownerData, paymentData: persisted.paymentData, updatedAt: persisted.updatedAt },
      { ownerData: saved.body.ownerData, paymentData: saved.body.paymentData, updatedAt: saved.body.updatedAt },
      "persisted first-time permission must match the only successful response",
    );
    const { rows: [databaseState] } = await pool.query(
      "SELECT owner_data_enabled AS \"ownerData\", payment_data_enabled AS \"paymentData\" FROM vehicle_card_sensitive_access WHERE user_id=$1",
      [firstGrantAdminId],
    );
    assert.deepEqual(databaseState, { ownerData: saved.body.ownerData, paymentData: saved.body.paymentData });
  });

  await t.test("super admin reads broadly; missing, expired, and revoked sessions fail", async () => {
    const auditStart = new Date();
    await expectStatus(await request("/partners"), 401, "missing token");
    const admin = await login("super_admin");
    const { rows: [installation] } = await pool.query(
      "SELECT id FROM local_installations WHERE lot_id=$1", [lotA],
    );
    const { rows: [otherInstallation] } = await pool.query(
      `INSERT INTO local_installations (lot_id) VALUES ($1)
       ON CONFLICT (lot_id) DO UPDATE SET lot_id=EXCLUDED.lot_id RETURNING id`,
      [lotB],
    );
    await pool.query(
      `INSERT INTO local_installations (lot_id,name,last_heartbeat_at,last_sync_at,software_version)
       VALUES ($1,'[DEV DEMO] (offline) Demo Core',now(),now(),'1.0.0')
       ON CONFLICT (lot_id) DO UPDATE SET name=EXCLUDED.name,last_heartbeat_at=EXCLUDED.last_heartbeat_at,
         last_sync_at=EXCLUDED.last_sync_at,software_version=EXCLUDED.software_version`,
      [lotB],
    );
    await pool.query(
      `INSERT INTO local_sync_receipts
         (event_id,event_type,local_session_id,payload_hash,lot_id,status,reason)
       VALUES ($1,'vehicle_entry',$2,'demo-hash',$3,'failed','[DEV DEMO] Sample failure, not live telemetry')`,
      [randomUUID(), randomUUID(), lotB],
    );
    const partnerToken = await makeSessionToken(partnerAdminUserId);
    const lotToken = await makeSessionToken(lotAdminUserId);
    await pool.query("DELETE FROM parking360_portal_access");
    const partner360Access = await request("/parking-360-export/me-access", { token: partnerToken });
    await expectStatus(partner360Access, 200, "partner export access is denied until explicitly enabled");
    assert.equal(partner360Access.body.canView, false);
    await expectStatus(await request("/parking-360-export/summary", { token: partnerToken }), 403, "disabled portal cannot view summary");
    await expectStatus(await request("/parking-360-export/download", { token: partnerToken }), 403, "disabled portal cannot download");
    await expectStatus(await request("/parking-360-export/access", { token: partnerToken }), 403, "partner cannot manage portal permissions");
    const super360Access = await request("/parking-360-export/me-access", { token: admin.token });
    await expectStatus(super360Access, 200, "Super Admin export access is always enabled");
    assert.deepEqual(super360Access.body, { canView: true, canDownload: true });
    const initial360Permissions = await request("/parking-360-export/access", { token: admin.token });
    await expectStatus(initial360Permissions, 200, "Super Admin can configure portal permissions");
    const initialPartner360 = initial360Permissions.body.find((entry) => entry.role === "partner_admin");
    const initialLot360 = initial360Permissions.body.find((entry) => entry.role === "lot_admin");
    const defaultDeny360 = await request("/parking-360-export/access", {
      method: "PUT", token: admin.token, body: { access: [
        { ...initialPartner360, canView: false, canDownload: false },
        { ...initial360Permissions.body.find((entry) => entry.role === "staff"), canView: false, canDownload: false },
      ] },
    });
    await expectStatus(defaultDeny360, 200, "saving implicit Parking 360 deny access does not create rows");
    assert.equal(defaultDeny360.body.access.find((entry) => entry.role === "partner_admin").updatedAt, null);
    assert.equal(defaultDeny360.body.access.find((entry) => entry.role === "staff").updatedAt, null);
    const { rows: [defaultDeny360Rows] } = await pool.query(
      "SELECT count(*)::int AS count FROM parking360_portal_access WHERE role = ANY($1::text[])",
      [["partner_admin", "staff"]],
    );
    assert.equal(defaultDeny360Rows.count, 0, "implicit default-deny roles remain absent from Parking 360 settings");
    const differentRole360Draft = await request("/parking-360-export/access", {
      method: "PUT", token: admin.token, body: { access: [
        { ...initialLot360, canView: true, canDownload: false },
      ] },
    });
    await expectStatus(differentRole360Draft, 200,
      "saving unchanged defaults for other roles does not invalidate the lot-admin draft");
    assert.equal(differentRole360Draft.body.access.find((entry) => entry.role === "partner_admin").updatedAt, null);
    const unchanged360Save = await request("/parking-360-export/access", {
      method: "PUT", token: admin.token, body: { access: [
        { ...initialPartner360, canView: false, canDownload: false },
      ] },
    });
    await expectStatus(unchanged360Save, 200, "unchanged Parking 360 deny access preserves the loaded draft version");
    assert.equal(unchanged360Save.body.access.find((entry) => entry.role === "partner_admin").updatedAt, null);
    const changed360Save = await request("/parking-360-export/access", {
      method: "PUT", token: admin.token, body: { access: [
        { ...initialPartner360, canView: true, canDownload: false },
      ] },
    });
    await expectStatus(changed360Save, 200, "a changed Parking 360 draft still saves after a no-op save");
    const stale360Save = await request("/parking-360-export/access", {
      method: "PUT", token: admin.token, body: { access: [
        { ...initialPartner360, canView: false, canDownload: false },
      ] },
    });
    await expectStatus(stale360Save, 409, "a draft based on a version before a real Parking 360 change receives 409");
    assert.deepEqual(stale360Save.body.current, changed360Save.body.access,
      "Parking 360 conflict returns the latest permissions and versions");
    const racedPartner360 = changed360Save.body.access.find((entry) => entry.role === "partner_admin");
    const explicit360Change = await request("/parking-360-export/access", {
      method: "PUT", token: admin.token,
      body: { access: [{ ...racedPartner360, canView: !racedPartner360.canView, canDownload: false }] },
    });
    await expectStatus(explicit360Change, 200, "Super Admin can explicitly change Parking 360 access after resolving a conflict");
    const p360History = await request("/parking-360-export/access/history", { token: admin.token });
    await expectStatus(p360History, 200, "Super Admin can read Parking 360 permission history");
    assert.ok(p360History.body.items.some((event) => event.actor?.id === superAdminId
      && event.changes.some((change) => change.role === "partner_admin"
        && change.before.canView !== change.after.canView)),
    "Parking 360 history records the administrator and role before/after values");
    const p360HistoryDay = p360History.body.items[0].createdAt.slice(0, 10);
    const filteredP360History = await request(
      `/parking-360-export/access/history?role=partner_admin&fromDate=${p360HistoryDay}&toDate=${p360HistoryDay}`,
      { token: admin.token },
    );
    await expectStatus(filteredP360History, 200, "Parking 360 history supports role and date filters");
    assert.ok(filteredP360History.body.items.length > 0);
    assert.ok(filteredP360History.body.items.every((event) => event.changes.every((change) => change.role === "partner_admin")),
      "Parking 360 role filter returns only matching role changes");
    assert.deepEqual(await request("/parking-360-export/access/history?fromDate=2026-02-31", { token: admin.token })
      .then(({ status }) => status), 400, "Parking 360 history rejects impossible date filters");
    const p360BoundaryIds = [];
    for (const timestamp of [
      "2026-02-09T16:59:59.999Z",
      "2026-02-09T17:00:00.000Z",
      "2026-02-10T16:59:59.999Z",
      "2026-02-10T17:00:00.000Z",
    ]) {
      const { rows: [row] } = await pool.query(
        `INSERT INTO api_audit_logs (actor_user_id,action,resource,resource_id,outcome,created_at)
         VALUES ($1,'portal_access.parking360_changed','portal_access','parking_360',$2,$3::timestamptz) RETURNING id`,
        [superAdminId, JSON.stringify([{ role: "partner_admin", before: { canView: false, canDownload: false }, after: { canView: true, canDownload: false } }]), timestamp],
      );
      p360BoundaryIds.push(row.id);
    }
    const p360BoundaryResult = await request(
      "/parking-360-export/access/history?role=partner_admin&fromDate=2026-02-10&toDate=2026-02-10",
      { token: admin.token },
    );
    await expectStatus(p360BoundaryResult, 200, "Parking 360 date range uses complete Vietnam calendar days");
    assert.deepEqual(new Set(p360BoundaryResult.body.items.map((event) => event.id)),
      new Set(p360BoundaryIds.slice(1, 3)),
      "Parking 360 includes local-day start/end and excludes adjacent-day boundary events");
    for (const daysAgo of [3, 4]) {
      await pool.query(
        `INSERT INTO api_audit_logs (actor_user_id,action,resource,resource_id,outcome,created_at)
         VALUES ($1,'portal_access.parking360_changed','portal_access','parking_360',$2,now()-($3::int * interval '1 day'))`,
        [superAdminId, JSON.stringify([{ role: "partner_admin", before: { canView: false, canDownload: false }, after: { canView: true, canDownload: false } }]), daysAgo],
      );
    }
    const firstP360Page = await request("/parking-360-export/access/history?role=partner_admin&limit=1", { token: admin.token });
    await expectStatus(firstP360Page, 200, "Parking 360 history returns a cursor for older results");
    assert.equal(firstP360Page.body.items.length, 1);
    assert.ok(firstP360Page.body.nextCursor);
    const { rows: [newParkingAudit] } = await pool.query(
      `INSERT INTO api_audit_logs (actor_user_id,action,resource,resource_id,outcome,created_at)
       VALUES ($1,'portal_access.parking360_changed','portal_access','parking_360',$2,now()+interval '1 day') RETURNING id`,
      [superAdminId, JSON.stringify([{ role: "partner_admin", before: { canView: false, canDownload: false }, after: { canView: true, canDownload: true } }])],
    );
    const secondP360Page = await request(
      `/parking-360-export/access/history?role=partner_admin&limit=1&cursor=${encodeURIComponent(firstP360Page.body.nextCursor)}`,
      { token: admin.token },
    );
    await expectStatus(secondP360Page, 200, "Parking 360 cursor page remains stable after a newer event arrives");
    assert.equal(secondP360Page.body.items.length, 1);
    assert.notEqual(secondP360Page.body.items[0].id, firstP360Page.body.items[0].id);
    assert.notEqual(secondP360Page.body.items[0].id, newParkingAudit.id);
    await expectStatus(await request("/parking-360-export/access/history", { token: partnerToken }), 403,
      "Partner Admin cannot read Parking 360 permission history");
    const p360AuditCountBeforeNoOp = (await pool.query(
      "SELECT count(*)::int AS count FROM api_audit_logs WHERE action='portal_access.parking360_changed'",
    )).rows[0].count;
    await expectStatus(await request("/parking-360-export/access", {
      method: "PUT", token: admin.token, body: { access: explicit360Change.body.access },
    }), 200, "Parking 360 accepts an unchanged save");
    const p360AuditCountAfterNoOp = (await pool.query(
      "SELECT count(*)::int AS count FROM api_audit_logs WHERE action='portal_access.parking360_changed'",
    )).rows[0].count;
    assert.equal(p360AuditCountAfterNoOp, p360AuditCountBeforeNoOp,
      "unchanged Parking 360 saves must not create misleading audit events");
    const latest360Permissions = (await request("/parking-360-export/access", { token: admin.token })).body;
    const viewOnly = await request("/parking-360-export/access", {
      method: "PUT", token: admin.token,
      body: { access: [
        { ...latest360Permissions.find((entry) => entry.role === "partner_admin"), canView: true, canDownload: false },
        { ...latest360Permissions.find((entry) => entry.role === "lot_admin"), canView: true, canDownload: true },
      ] },
    });
    await expectStatus(viewOnly, 200, "Super Admin grants view-only access separately from download");
    const partnerViewOnly = await request("/parking-360-export/me-access", { token: partnerToken });
    assert.deepEqual(partnerViewOnly.body, { canView: true, canDownload: false });
    await expectStatus(await request("/parking-360-export/summary", { token: partnerToken }), 200, "view permission allows summary");
    await expectStatus(await request("/parking-360-export/download", { token: partnerToken }), 403, "view permission does not imply download");
    const plate = `P360-${suffix}-CAR`;
    const ownerNameMarker = `P360-OWNER-${suffix}`;
    const ownerPhoneMarker = `0987${suffix.slice(0, 6)}`;
    const paymentMethodMarker = `P360-PAYMENT-${suffix}`;
    const { rows: [vehicle] } = await pool.query(
      `INSERT INTO vehicles (plate_number,vehicle_type,owner_name,owner_phone,owner_email)
       VALUES ($1,'car',$2,$3,$4) RETURNING id`,
      [plate, ownerNameMarker, ownerPhoneMarker, `${suffix}@owner.example.invalid`],
    );
    const { rows: [session] } = await pool.query(
      `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status,fee,entry_time)
       VALUES ($1,'car',$2,'completed',25000,'2000-01-01T00:00:00Z') RETURNING id`,
      [plate, lotA],
    );
    const { rows: [ticket] } = await pool.query(
      `INSERT INTO tickets (ticket_number,lot_id,partner_id,plate_number,vehicle_type,owner_name,owner_phone,
        payment_status,payment_method,fee_amount)
       VALUES ($1,$2,$3,$4,'car',$5,$6,'paid',$7,'987654321') RETURNING id`,
      [`P360-${suffix}-TICKET`, lotA, partnerA, plate, ownerNameMarker, ownerPhoneMarker, paymentMethodMarker],
    );
    const { rows: [guestTicket] } = await pool.query(
      `INSERT INTO tickets (ticket_number,lot_id,partner_id,plate_number,vehicle_type)
       VALUES ($1,$2,$3,$4,'motorbike') RETURNING id`,
      [`P360-${suffix}-GUEST`, lotA, partnerA, `GUEST-${suffix}`],
    );
    const { rows: [payment] } = await pool.query(
      `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status,provider_payload,created_at)
       VALUES ($1,$2,$3,25000,'cash','succeeded',$4::jsonb,'2000-01-01T00:00:00Z') RETURNING id`,
      [session.id, lotA, partnerA, JSON.stringify({ token: `P360-TOKEN-${suffix}`, password: `P360-PASSWORD-${suffix}`, webhookPayload: `P360-WEBHOOK-${suffix}` })],
    );
    const imageUrlSentinel = `https://images.invalid/P360-${suffix}.jpg`;
    const auditDetailSentinel = `P360-AUDIT-DETAIL-${suffix}`;
    await pool.query(
      `INSERT INTO lpr_logs (camera_id,lot_id,plate_number,image_url)
       VALUES (9999,$1,$2,$3)`,
      [lotA, plate, imageUrlSentinel],
    );
    await pool.query(
      `INSERT INTO system_logs (action,module,details,level)
       VALUES ($1,'parking360-test',$2,'info')`,
      [`P360-${suffix}-SENSITIVE`, auditDetailSentinel],
    );
    const workbookResponse = await fetch(new URL("/api/parking-360-export/download", baseUrl), {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    assert.equal(workbookResponse.status, 200, "Super Admin can download the Excel workbook");
    assert.match(workbookResponse.headers.get("content-type") ?? "", /spreadsheetml\.sheet/);
    const workbookBytes = Buffer.from(await workbookResponse.arrayBuffer());
    assert.deepEqual(workbookBytes.subarray(0, 2), Buffer.from("PK"), "download is a valid ZIP-based XLSX container");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(workbookBytes);
    assert.equal(workbook.worksheets.length, 16, "Parking 360 workbook keeps its 16-sheet contract");
    assert.ok(workbook.getWorksheet("04 Customers").rowCount > 1, "customer source rows appear in the workbook");
    assert.ok(workbook.getWorksheet("10 Reconciliation").rowCount > 1, "reconciliation rows appear in the workbook");
    assert.ok(workbook.getWorksheet("13 Capacity Snapshots").rowCount >= 4, "capacity snapshot includes each configured vehicle type row");
    const allWorkbookText = workbook.worksheets.flatMap((sheet) => sheet.getSheetValues().flat())
      .map((value) => typeof value === "string" ? value : JSON.stringify(value))
      .join("\n");
    for (const sentinel of [`P360-TOKEN-${suffix}`, `P360-PASSWORD-${suffix}`, `P360-WEBHOOK-${suffix}`, imageUrlSentinel, auditDetailSentinel]) {
      assert.ok(!allWorkbookText.includes(sentinel), `workbook must not include sensitive field value ${sentinel}`);
    }
    for (const sentinel of [ownerNameMarker, ownerPhoneMarker, paymentMethodMarker, "987654321"]) {
      assert.ok(!allWorkbookText.includes(sentinel), `workbook must omit sensitive data without individual Super Admin grants: ${sentinel}`);
    }
    const exportPermissions = await request("/tickets/sensitive-access", { token: await makeSessionToken(superAdminId) });
    const exportPermission = exportPermissions.body.find((entry) => entry.id === superAdminId);
    const exportGrant = await request(`/tickets/sensitive-access/${superAdminId}`, {
      method: "PUT", token: await makeSessionToken(superAdminId), body: {
        ownerData: true, paymentData: true, expectedUpdatedAt: exportPermission.updatedAt,
      },
    });
    await expectStatus(exportGrant, 200, "Super Admin may separately grant owner and payment data before exporting");
    const grantedWorkbookResponse = await fetch(new URL("/api/parking-360-export/download", baseUrl), {
      headers: { Authorization: `Bearer ${await makeSessionToken(superAdminId)}` },
    });
    assert.equal(grantedWorkbookResponse.status, 200);
    const grantedWorkbook = new ExcelJS.Workbook();
    await grantedWorkbook.xlsx.load(Buffer.from(await grantedWorkbookResponse.arrayBuffer()));
    const grantedWorkbookText = grantedWorkbook.worksheets.flatMap((sheet) => sheet.getSheetValues().flat())
      .map((value) => typeof value === "string" ? value : JSON.stringify(value))
      .join("\n");
    assert.ok(grantedWorkbookText.includes(ownerNameMarker), "owner data appears in exports only after its grant");
    assert.ok(grantedWorkbookText.includes(paymentMethodMarker), "ticket payment data appears in exports only after its grant");
    const { rows: exportAudits } = await pool.query(
      `SELECT DISTINCT action FROM api_audit_logs WHERE actor_user_id=$1 AND resource='parking360_export'
       AND action IN ('card_pass.owner_data_exported','card_pass.payment_data_exported')`,
      [superAdminId],
    );
    assert.ok(exportAudits.some((row) => row.action === "card_pass.owner_data_exported"));
    assert.ok(exportAudits.some((row) => row.action === "card_pass.payment_data_exported"));
    const revokeExportGrant = await request(`/tickets/sensitive-access/${superAdminId}`, {
      method: "PUT", token: await makeSessionToken(superAdminId), body: {
        ownerData: false, paymentData: false, expectedUpdatedAt: exportGrant.body.updatedAt,
      },
    });
    await expectStatus(revokeExportGrant, 200, "Super Admin can revoke export access to owner and payment data");
    const { rows: [superExportLog] } = await pool.query(
      "SELECT sheet_counts FROM parking360_export_logs WHERE actor_user_id=$1 ORDER BY id DESC LIMIT 1",
      [superAdminId],
    );
    assert.equal(superExportLog.sheet_counts["04 Customers"], grantedWorkbook.getWorksheet("04 Customers").rowCount - 1);
    assert.equal(superExportLog.sheet_counts["10 Reconciliation"], grantedWorkbook.getWorksheet("10 Reconciliation").rowCount - 1);
    assert.equal(superExportLog.sheet_counts["13 Capacity Snapshots"], grantedWorkbook.getWorksheet("13 Capacity Snapshots").rowCount - 1);
    const { rows: [linkedVehicle] } = await pool.query("SELECT customer_id FROM vehicles WHERE id=$1", [vehicle.id]);
    const { rows: [linkedTicket] } = await pool.query("SELECT customer_id FROM tickets WHERE id=$1", [ticket.id]);
    const { rows: [guestCustomer] } = await pool.query(
      `SELECT c.customer_kind FROM customers c JOIN tickets t ON t.customer_id=c.id WHERE t.id=$1`,
      [guestTicket.id],
    );
    assert.ok(linkedVehicle.customer_id, "legacy vehicle owner is represented by a canonical customer ID");
    assert.equal(linkedTicket.customer_id, linkedVehicle.customer_id, "ticket links to the same customer through the registered vehicle");
    assert.equal(guestCustomer.customer_kind, "anonymous", "a guest without owner details is represented without inferred identity");
    const { rows: [reconciliation] } = await pool.query("SELECT internal_status, external_status, difference_amount FROM payment_reconciliations WHERE transaction_id=$1", [payment.id]);
    assert.deepEqual(reconciliation, { internal_status: "matched_internal_records", external_status: "not_verified", difference_amount: "0.00" });
    const { rows: [snapshot] } = await pool.query(
      "SELECT count(*)::int AS count FROM capacity_snapshots WHERE snapshot_id=(SELECT snapshot_id FROM capacity_snapshots WHERE lot_id=$1 ORDER BY snapshot_at DESC LIMIT 1) AND lot_id=$1",
      [lotA],
    );
    assert.equal(snapshot.count, 3, "one capacity row is persisted for car, motorbike, and unconfigured truck");
    const latest360ForDownload = await request("/parking-360-export/access", { token: admin.token });
    const partnerAllowed = await request("/parking-360-export/access", {
      method: "PUT", token: admin.token,
      body: { access: [
        { ...latest360ForDownload.body.find((entry) => entry.role === "partner_admin"), canView: true, canDownload: true },
        { ...latest360ForDownload.body.find((entry) => entry.role === "lot_admin"), canView: true, canDownload: true },
      ] },
    });
    await expectStatus(partnerAllowed, 200, "Super Admin enables partner download");
    const partnerWorkbookResponse = await fetch(new URL(`/api/parking-360-export/download?partnerId=${partnerA}`, baseUrl), {
      headers: { Authorization: `Bearer ${partnerToken}` },
    });
    assert.equal(partnerWorkbookResponse.status, 200, "enabled partner can download its scoped workbook");
    const partnerWorkbook = new ExcelJS.Workbook();
    await partnerWorkbook.xlsx.load(Buffer.from(await partnerWorkbookResponse.arrayBuffer()));
    const partnerLotSheet = partnerWorkbook.getWorksheet("02 Parking Lots");
    const partnerLotHeader = partnerLotSheet.getRow(1).values.slice(1);
    const partnerIdColumn = partnerLotHeader.indexOf("partnerId") + 1;
    for (let row = 2; row <= partnerLotSheet.rowCount; row++) {
      const partnerIdValue = partnerLotSheet.getRow(row).getCell(partnerIdColumn).value;
      if (typeof partnerIdValue === "number") assert.equal(partnerIdValue, partnerA, "partner export cannot contain another partner's lot");
    }
    const siteWorkbookResponse = await fetch(new URL(`/api/parking-360-export/download?lotId=${lotA}`, baseUrl), {
      headers: { Authorization: `Bearer ${lotToken}` },
    });
    assert.equal(siteWorkbookResponse.status, 200, "enabled site admin can download its scoped workbook");
    const siteWorkbook = new ExcelJS.Workbook();
    await siteWorkbook.xlsx.load(Buffer.from(await siteWorkbookResponse.arrayBuffer()));
    const siteLotSheet = siteWorkbook.getWorksheet("02 Parking Lots");
    const siteLotHeader = siteLotSheet.getRow(1).values.slice(1);
    const siteLotIdColumn = siteLotHeader.indexOf("id") + 1;
    for (let row = 2; row <= siteLotSheet.rowCount; row++) {
      const lotIdValue = siteLotSheet.getRow(row).getCell(siteLotIdColumn).value;
      if (typeof lotIdValue === "number") assert.equal(lotIdValue, lotA, "site export cannot contain another site's lot");
    }
    const partnerOutOfScopeResponse = await fetch(new URL(`/api/parking-360-export/download?partnerId=${partnerB}&lotId=${lotB}`, baseUrl), {
      headers: { Authorization: `Bearer ${partnerToken}` },
    });
    assert.equal(partnerOutOfScopeResponse.status, 403, "partner filter outside assignment is denied before export");
    const siteOutOfScopeResponse = await fetch(new URL(`/api/parking-360-export/download?lotId=${lotB}`, baseUrl), {
      headers: { Authorization: `Bearer ${lotToken}` },
    });
    assert.equal(siteOutOfScopeResponse.status, 403, "site filter outside assignment is denied before export");
    const { rows: [partnerExportLog] } = await pool.query(
      "SELECT sheet_counts FROM parking360_export_logs WHERE actor_user_id=$1 AND filters->>'partnerId'=$2 ORDER BY id DESC LIMIT 1",
      [partnerAdminUserId, String(partnerA)],
    );
    assert.equal(partnerExportLog.sheet_counts["02 Parking Lots"], partnerLotSheet.rowCount - 1, "export history count equals actual workbook detail rows");
    const partnerInstallations = await request("/local-core/installations", { token: partnerToken });
    await expectStatus(partnerInstallations, 200, "partner reads assigned Local Core health");
    assert.deepEqual(partnerInstallations.body.map((row) => row.id), [installation.id]);
    const lotInstallations = await request("/local-core/installations", { token: lotToken });
    await expectStatus(lotInstallations, 200, "site admin reads assigned Local Core health");
    assert.deepEqual(lotInstallations.body.map((row) => row.id), [installation.id]);
    await expectStatus(await request(`/local-core/installations/${otherInstallation.id}`, { token: lotToken }), 404, "site admin cannot read another site's installation");
    const demoInstallations = await request(`/local-core/installations?lotId=${lotB}`, { token: admin.token });
    await expectStatus(demoInstallations, 200, "demo Local Core records are explicitly not treated as real telemetry");
    assert.equal(demoInstallations.body[0].status, "never_seen");
    assert.equal(demoInstallations.body[0].lastHeartbeatAt, null);
    assert.equal(demoInstallations.body[0].lastSyncAt, null);
    assert.equal(demoInstallations.body[0].softwareVersion, null);
    assert.equal(demoInstallations.body[0].errorCount, 0);
    const unassignedBatch = await request("/local-core/sync/batch", {
      method: "POST",
      token: syncToken,
      body: { events: [{
        eventId: randomUUID(),
        eventType: "vehicle_entry",
        localSessionId: randomUUID(),
        lotId: lotA2,
        plateNumber: "UNASSIGNED",
         occurredAt: new Date().toISOString(),
      }] },
    });
    await expectStatus(unassignedBatch, 403, "reject batch events from a lot without an assigned Local Installation");
    const hostileBatchField = `privateField-${suffix}`;
    const hostileBatchValue = `private-value-${suffix}`;
    const malformedNestedBatch = await request("/local-core/sync/batch", {
      method: "POST",
      token: syncToken,
      body: {
        events: [{
          eventId: randomUUID(),
          eventType: "vehicle_entry",
          localSessionId: randomUUID(),
          lotId: lotA,
          plateNumber: "BATCH-TEST",
          occurredAt: new Date().toISOString(),
          [hostileBatchField]: { value: hostileBatchValue },
        }],
      },
    });
    await expectStatus(malformedNestedBatch, 400, "reject batch events containing unknown nested fields");
    assert.deepEqual(malformedNestedBatch.body, {
      error: "Batch chứa dữ liệu sự kiện không hợp lệ.",
      code: "INVALID_SYNC_BATCH",
    });
    assert.equal(JSON.stringify(malformedNestedBatch.body).includes(hostileBatchField), false);
    assert.equal(JSON.stringify(malformedNestedBatch.body).includes(hostileBatchValue), false);
    const invalidSyncIdentifiers = [
      {
        label: "event ID",
        eventId: `invalid-event-id-${suffix}`,
        localSessionId: randomUUID(),
      },
      {
        label: "local session ID",
        eventId: randomUUID(),
        localSessionId: `invalid-session-id-${suffix}`,
      },
    ];
    for (const { label, eventId, localSessionId } of invalidSyncIdentifiers) {
      const precedingValidEventId = randomUUID();
      const precedingValidSessionId = randomUUID();
      const nearbyUntrustedValue = `untrusted-sync-value-${label.replaceAll(" ", "-")}-${suffix}`;
      const invalidIdentifierBatch = await request("/local-core/sync/batch", {
        method: "POST",
        token: syncToken,
        body: {
          events: [
            {
              eventId: precedingValidEventId,
              eventType: "vehicle_entry",
              localSessionId: precedingValidSessionId,
              lotId: lotA,
              plateNumber: nearbyUntrustedValue,
              occurredAt: new Date().toISOString(),
            },
            {
              eventId,
              eventType: "vehicle_entry",
              localSessionId,
              lotId: lotA,
              plateNumber: nearbyUntrustedValue,
              occurredAt: new Date().toISOString(),
            },
          ],
        },
      });
      await expectStatus(invalidIdentifierBatch, 400, `reject malformed sync ${label}`);
      assert.deepEqual(invalidIdentifierBatch.body, {
        error: "Batch chứa dữ liệu sự kiện không hợp lệ.",
        code: "INVALID_SYNC_BATCH",
      });
      const responseText = JSON.stringify(invalidIdentifierBatch.body);
      assert.equal(responseText.includes(eventId), false, `response must not echo the invalid ${label}`);
      assert.equal(responseText.includes(localSessionId), false, "response must not echo the session ID");
      assert.equal(responseText.includes(precedingValidEventId), false, "response must not echo a valid event from the rejected batch");
      assert.equal(responseText.includes(nearbyUntrustedValue), false, "response must not echo nearby untrusted fields");
      assert.equal(invalidIdentifierBatch.body.acknowledgements, undefined, "rejected batches must not produce acknowledgements");
      const { rows: [receiptCount] } = await pool.query(
        "SELECT count(*)::int AS count FROM local_sync_receipts WHERE event_id = ANY($1::text[])",
        [[eventId, precedingValidEventId]],
      );
      assert.equal(receiptCount.count, 0, "rejected batches must not create receipts for any event");
    }
    const credentialAccessEventId = randomUUID();
    const credentialAccessBatch = await request("/local-core/sync/batch", {
      method: "POST",
      token: syncToken,
      body: {
        events: [{
          eventId: credentialAccessEventId,
          eventType: "credential_access",
          localSessionId: credentialAccessEventId,
          lotId: lotA,
          occurredAt: new Date().toISOString(),
          laneKey: `${lotA}:exit:1`,
          credentialFingerprint: "a".repeat(64),
          decision: "allow",
          decisionReason: "Pass is active",
        }],
      },
    });
    await expectStatus(credentialAccessBatch, 200, "accept credential-access sync events without a vehicle plate");
    assert.equal(credentialAccessBatch.body.acknowledgements[0].status, "accepted");
    const { rows: [syncedCredentialAccess] } = await pool.query(
      "SELECT event_id,lot_id,lane_key,credential_fingerprint,decision,reason FROM local_access_events WHERE event_id=$1",
      [credentialAccessEventId],
    );
    assert.deepEqual(syncedCredentialAccess, {
      event_id: credentialAccessEventId,
      lot_id: lotA,
      lane_key: `${lotA}:exit:1`,
      credential_fingerprint: "a".repeat(64),
      decision: "allow",
      reason: "Pass is active",
    });
    const matchingPassEventId = randomUUID();
    const matchingPassBatch = await request("/local-core/sync/batch", {
      method: "POST",
      token: syncToken,
      body: {
        events: [{
          eventId: matchingPassEventId,
          eventType: "credential_access",
          localSessionId: matchingPassEventId,
          lotId: lotA,
          passId: scoped.ticketA,
          occurredAt: new Date().toISOString(),
          laneKey: `${lotA}:exit:1`,
          credentialFingerprint: "c".repeat(64),
          decision: "allow",
          decisionReason: "Matching lot pass",
        }],
      },
    });
    await expectStatus(matchingPassBatch, 200, "accept credential event whose pass belongs to the same lot");
    assert.equal(matchingPassBatch.body.acknowledgements[0].status, "accepted");
    const { rows: [matchingPassAccess] } = await pool.query(
      "SELECT lot_id,pass_id FROM local_access_events WHERE event_id=$1",
      [matchingPassEventId],
    );
    assert.deepEqual(
      { lotId: matchingPassAccess.lot_id, passId: matchingPassAccess.pass_id },
      { lotId: lotA, passId: scoped.ticketA },
      "matching pass ID is retained in the correct lot's access history",
    );

    const mismatchedPassEventId = randomUUID();
    const mismatchedPassBatch = await request("/local-core/sync/batch", {
      method: "POST",
      token: syncToken,
      body: {
        events: [{
          eventId: mismatchedPassEventId,
          eventType: "credential_access",
          localSessionId: mismatchedPassEventId,
          lotId: lotA,
          passId: scoped.ticketB,
          occurredAt: new Date().toISOString(),
          laneKey: `${lotA}:exit:1`,
          credentialFingerprint: "d".repeat(64),
          decision: "allow",
          decisionReason: "Mismatched lot pass",
        }],
      },
    });
    await expectStatus(mismatchedPassBatch, 200, "record a safe conflict when a pass belongs to another lot");
    assert.deepEqual(mismatchedPassBatch.body.acknowledgements[0], {
      eventId: mismatchedPassEventId,
      status: "conflict",
      reason: "Thẻ/vé không thuộc bãi xe của sự kiện.",
    });
    const { rows: [mismatchedAccessCount] } = await pool.query(
      "SELECT count(*)::int AS count FROM local_access_events WHERE event_id=$1",
      [mismatchedPassEventId],
    );
    assert.equal(mismatchedAccessCount.count, 0, "a cross-lot pass must not create misleading access history");

    const malformedCredentialBatch = await request("/local-core/sync/batch", {
      method: "POST",
      token: syncToken,
      body: {
        events: [{
          eventId: randomUUID(),
          eventType: "credential_access",
          localSessionId: randomUUID(),
          lotId: lotA,
          occurredAt: new Date().toISOString(),
          laneKey: `${lotA}:exit:1`,
          credentialFingerprint: "invalid",
          decision: "allow",
          decisionReason: "Pass is active",
        }],
      },
    });
    await expectStatus(malformedCredentialBatch, 400, "reject malformed credential-access fingerprints");
    assert.deepEqual(malformedCredentialBatch.body, {
      error: "Batch chứa dữ liệu sự kiện không hợp lệ.",
      code: "INVALID_SYNC_BATCH",
    });
    const neverSeen = await request(`/local-core/installations?partnerId=${partnerA}&lotId=${lotA}`, { token: admin.token });
    await expectStatus(neverSeen, 200, "installation without a real heartbeat");
    assert.equal(neverSeen.body[0].status, "never_seen");
    assert.equal(neverSeen.body[0].heartbeatAlertStatus, null, "sample/unseen installations must not create alerts");
    assert.equal(neverSeen.body[0].versionAlertStatus, null, "sample/unseen installations must not create version alerts");
    const versionNotReported = await request(
      `/local-core/installations?partnerId=${partnerA}&lotId=${lotA}&status=never_seen&versionReported=not_reported`,
      { token: admin.token },
    );
    await expectStatus(versionNotReported, 200, "version-not-reported filter combines with partner, site, and status filters");
    assert.deepEqual(versionNotReported.body.map((item) => item.id), [installation.id]);
    const versionNotReportedWrongPartner = await request(
      `/local-core/installations?partnerId=${partnerA + 1}&lotId=${lotA}&versionReported=not_reported`,
      { token: admin.token },
    );
    await expectStatus(versionNotReportedWrongPartner, 200, "version-not-reported filter respects a mismatched partner");
    assert.deepEqual(versionNotReportedWrongPartner.body, []);

    await expectStatus(await request("/local-core/version-policy", {
      method: "PUT",
      token: admin.token,
      body: { minimumSupportedVersion: "2.0.0" },
    }), 200, "configure the minimum supported Local Core version");

    await t.test("installation-scoped credentials cover batch, heartbeat, and diagnostics", async () => {
      const credentialIssue = await request(`/local-core/installations/${installation.id}/sync-credential`, {
        method: "POST", token: admin.token, body: {},
      });
      await expectStatus(credentialIssue, 201, "Super Admin issues a scoped Local Core credential");
      const technicalCredentialStatus = await request(
        `/local-core/installations/${installation.id}/sync-credential`,
        { token: (await login("technical_admin")).token },
      );
      await expectStatus(technicalCredentialStatus, 200, "assigned Local Admin reads credential health without the secret");
      assert.equal(technicalCredentialStatus.body.active, true);
      assert.equal("token" in technicalCredentialStatus.body, false);
      await expectStatus(await request(
        `/local-core/installations/${otherInstallation.id}/sync-credential`,
        { token: (await login("technical_admin")).token },
      ), 404, "Local Admin cannot enumerate an unassigned installation credential");
      const installationHeaders = {
        "x-local-core-installation-token": credentialIssue.body.token,
        "x-local-core-installation-id": String(installation.id),
      };
      const scopedHeartbeat = await request("/local-core/sync/heartbeat", {
        method: "POST", headers: installationHeaders,
        body: { lotId: lotA, softwareVersion: "1.0.0", serviceStartedAt: new Date().toISOString() },
      });
      await expectStatus(scopedHeartbeat, 200, "installation credential authenticates its heartbeat");
      await expectStatus(await request("/local-core/sync/heartbeat", {
        method: "POST",
        headers: { ...installationHeaders, "x-local-core-installation-id": String(otherInstallation.id) },
        body: { lotId: lotA, softwareVersion: "1.0.0" },
      }), 401, "credential cannot claim a different Local Installation");
      await expectStatus(await request("/local-core/sync/heartbeat", {
        method: "POST", headers: installationHeaders,
        body: { lotId: lotB, softwareVersion: "1.0.0" },
      }), 403, "credential cannot report for another lot");
      const diagnosticCheckedAt = new Date().toISOString();
      const scopedDiagnostics = {
        lotId: lotA,
        agentReportedAt: diagnosticCheckedAt,
        checks: {
          dns: { status: "ok", checkedAt: diagnosticCheckedAt, durationMs: 1 },
          clock: { status: "ok", checkedAt: diagnosticCheckedAt, durationMs: 1 },
          resources: { status: "ok", checkedAt: diagnosticCheckedAt, durationMs: 1, cpuPercent: 12, memoryPercent: 40 },
          adapters: { status: "ok", checkedAt: diagnosticCheckedAt, durationMs: 1, items: [{ name: "Adapter 1", state: "connected" }] },
        },
      };
      await expectStatus(await request("/local-core/sync/diagnostics", {
        method: "POST", headers: installationHeaders, body: scopedDiagnostics,
      }), 200, "installation credential authenticates diagnostics");
      const scopedBatch = await request("/local-core/sync/batch", {
        method: "POST", headers: installationHeaders,
        body: { events: [{
          eventId: randomUUID(), eventType: "vehicle_entry", localSessionId: randomUUID(),
          lotId: lotA, plateNumber: `SCOPED-${suffix}`, vehicleType: "car",
          occurredAt: new Date().toISOString(),
        }] },
      });
      await expectStatus(scopedBatch, 200, "installation credential continues to authenticate event batches");
      await expectStatus(await request(`/local-core/installations/${installation.id}/sync-credential/revoke`, {
        method: "POST", token: admin.token, body: {},
      }), 200, "Super Admin revokes the station credential");
      await expectStatus(await request("/local-core/sync/heartbeat", {
        method: "POST", headers: installationHeaders,
        body: { lotId: lotA, softwareVersion: "1.0.0" },
      }), 401, "revoked station credential cannot send heartbeats");
      await expectStatus(await request("/local-core/sync/diagnostics", {
        method: "POST", headers: installationHeaders, body: scopedDiagnostics,
      }), 401, "revoked station credential cannot upload diagnostics");
    });

    const firstServiceStartedAt = new Date(Date.now() - 60_000).toISOString();
    const heartbeat = await request("/local-core/sync/heartbeat", {
      method: "POST",
      token: syncToken,
      body: { lotId: lotA, softwareVersion: "1.0.0", serviceStartedAt: firstServiceStartedAt },
    });
    await expectStatus(heartbeat, 200, "authenticated Local Core heartbeat");
    assert.equal(heartbeat.body.lotId, lotA);
    const actualHeartbeatAt = heartbeat.body.observedAt;
    const unsupportedHeartbeat = await request("/local-core/sync/heartbeat", {
      method: "POST",
      token: syncToken,
      body: { lotId: lotA, softwareVersion: "1.0.0", serviceStartedAt: firstServiceStartedAt },
    });
    await expectStatus(unsupportedHeartbeat, 200, "repeated unsupported-version heartbeat");
    const { rows: [unsupportedAlertCount] } = await pool.query(
      `SELECT count(*)::int AS count FROM alerts
       WHERE alert_type='local_core_version_unsupported' AND local_installation_id=$1
         AND status IN ('open', 'acknowledged')`,
      [installation.id],
    );
    assert.equal(unsupportedAlertCount.count, 1, "repeated unsupported heartbeats must keep a single active alert");
    const { rows: [unsupportedAlert] } = await pool.query(
      `SELECT local_installation_id, partner_id, lot_id, status, message, details FROM alerts
       WHERE alert_type='local_core_version_unsupported' AND local_installation_id=$1
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      [installation.id],
    );
    assert.deepEqual(
      { installationId: unsupportedAlert.local_installation_id, partnerId: unsupportedAlert.partner_id, lotId: unsupportedAlert.lot_id, status: unsupportedAlert.status },
      { installationId: installation.id, partnerId: partnerA, lotId: lotA, status: "open" },
      "unsupported-version alert must identify its installation, partner, and lot",
    );
    assert.match(unsupportedAlert.message, /1\.0\.0/);
    assert.equal(JSON.parse(unsupportedAlert.details).minimumSupportedVersion, "2.0.0");

    const eventId = randomUUID();
    const batch = await request("/local-core/sync/batch", {
      method: "POST",
      token: syncToken,
      body: {
        softwareVersion: "1.0.0",
        events: [{
          eventId,
          eventType: "unsupported_test_event",
          localSessionId: randomUUID(),
          lotId: lotA,
          plateNumber: "MONITOR-TEST",
          occurredAt: new Date().toISOString(),
        }],
      },
    });
    await expectStatus(batch, 200, "Local Core sync event batch");
    assert.equal(batch.body.acknowledgements[0].status, "conflict");
    const { rows: [unsupportedAfterBatchCount] } = await pool.query(
      `SELECT count(*)::int AS count FROM alerts
       WHERE alert_type='local_core_version_unsupported' AND local_installation_id=$1
         AND status IN ('open', 'acknowledged')`,
      [installation.id],
    );
    assert.equal(unsupportedAfterBatchCount.count, 1, "sync batch version reports must not create a duplicate active alert");

    const list = await request(`/local-core/installations?partnerId=${partnerA}&lotId=${lotA}&status=online`, { token: admin.token });
    await expectStatus(list, 200, "filtered installation list");
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].id, installation.id);
    assert.equal(list.body[0].softwareVersion, "1.0.0");
    assert.equal(list.body[0].upgradeRequired, true);
    assert.equal(list.body[0].versionAlertStatus, "open");
    assert.equal(list.body[0].errorCount, 1);
    assert.ok(list.body[0].lastHeartbeatAt);
    assert.ok(list.body[0].lastSyncAt);
    const exactVersion = await request(`/local-core/installations?partnerId=${partnerA}&lotId=${lotA}&status=online&softwareVersion=1.0.0`, { token: admin.token });
    await expectStatus(exactVersion, 200, "exact software-version filter combined with existing filters");
    assert.deepEqual(exactVersion.body.map((item) => item.id), [installation.id]);
    const otherVersion = await request(`/local-core/installations?partnerId=${partnerA}&lotId=${lotA}&status=online&softwareVersion=2.0.0`, { token: admin.token });
    await expectStatus(otherVersion, 200, "nonmatching software-version filter");
    assert.deepEqual(otherVersion.body, []);
    const staleNotReported = await request(
      `/local-core/installations?partnerId=${partnerA}&lotId=${lotA}&status=online&versionReported=not_reported`,
      { token: admin.token },
    );
    await expectStatus(staleNotReported, 200, "reported heartbeat no longer matches the not-reported version filter");
    assert.deepEqual(staleNotReported.body, []);
    const { rows: [heartbeatAfterBatch] } = await pool.query(
      "SELECT last_heartbeat_at FROM local_installations WHERE id=$1",
      [installation.id],
    );
    assert.equal(
      Date.parse(heartbeatAfterBatch.last_heartbeat_at),
      Math.floor(Date.parse(actualHeartbeatAt) / 1000) * 1000,
      "sync batches must not masquerade as heartbeats",
    );
    assert.equal(list.body[0].heartbeatAlertStatus, null);

    await pool.query(
      "UPDATE local_installations SET last_heartbeat_at=now()-interval '16 minutes' WHERE id=$1",
      [installation.id],
    );
    const stale = await request(`/local-core/installations?partnerId=${partnerA}&lotId=${lotA}`, { token: admin.token });
    await expectStatus(stale, 200, "stale real heartbeat detection");
    assert.equal(stale.body[0].status, "offline");
    assert.equal(stale.body[0].heartbeatAlertStatus, "open");
    const { rows: [heartbeatAlert] } = await pool.query(
      `SELECT local_installation_id, partner_id, lot_id, status FROM alerts
       WHERE alert_type='local_core_heartbeat_missed' AND local_installation_id=$1
       ORDER BY created_at DESC LIMIT 1`,
      [installation.id],
    );
    assert.deepEqual(
      { installationId: heartbeatAlert.local_installation_id, partnerId: heartbeatAlert.partner_id, lotId: heartbeatAlert.lot_id, status: heartbeatAlert.status },
      { installationId: installation.id, partnerId: partnerA, lotId: lotA, status: "open" },
      "heartbeat alert must link to the exact installation, partner, and lot",
    );
    const restartedServiceStartedAt = new Date().toISOString();
    const recoveredHeartbeat = await request("/local-core/sync/heartbeat", {
      method: "POST",
      token: syncToken,
      body: { lotId: lotA, softwareVersion: "2.0.0", serviceStartedAt: restartedServiceStartedAt },
    });
    await expectStatus(recoveredHeartbeat, 200, "heartbeat recovery");
    const repeatedUpgradeHeartbeat = await request("/local-core/sync/heartbeat", {
      method: "POST",
      token: syncToken,
      body: { lotId: lotA, softwareVersion: "2.0.0", serviceStartedAt: restartedServiceStartedAt },
    });
    await expectStatus(repeatedUpgradeHeartbeat, 200, "repeated heartbeat after upgrade");
    const delayedOldServiceHeartbeat = await request("/local-core/sync/heartbeat", {
      method: "POST",
      token: syncToken,
      body: { lotId: lotA, softwareVersion: "2.0.0", serviceStartedAt: firstServiceStartedAt },
    });
    await expectStatus(delayedOldServiceHeartbeat, 200, "delayed heartbeat from an older Local Core process");
    const { rows: [resolvedVersionAlert] } = await pool.query(
      `SELECT status, resolved_at FROM alerts
       WHERE alert_type='local_core_version_unsupported' AND local_installation_id=$1
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      [installation.id],
    );
    assert.equal(resolvedVersionAlert.status, "resolved", "supported version reports resolve the unsupported-version alert");
    assert.ok(resolvedVersionAlert.resolved_at, "resolved version alerts retain their resolution time");

    const detail = await request(`/local-core/installations/${installation.id}`, { token: admin.token });
    await expectStatus(detail, 200, "installation detail");
    assert.equal(detail.body.status, "online");
    assert.equal(detail.body.heartbeatAlertStatus, "resolved");
    assert.equal(detail.body.versionAlertStatus, "resolved");
    assert.equal(detail.body.recentEvents[0].eventId, eventId);
    assert.equal(detail.body.recentEvents[0].status, "conflict");
    assert.equal(detail.body.recentEvents[0].reason, "Loại sự kiện không được hỗ trợ.");
    assert.ok(detail.body.timelineEvents.some((event) =>
      event.eventType === "service_restart" && event.status === "observed" && event.severity === "medium",
    ), "installation timeline reports detected service restarts");
    assert.equal(
      detail.body.timelineEvents.filter((event) => event.eventType === "service_restart").length,
      1,
      "a delayed heartbeat from an older process must not create a false restart event",
    );
    assert.ok(detail.body.timelineEvents.some((event) =>
      event.eventType === "heartbeat" && event.status === "received" && event.severity === "low",
    ), "installation timeline records received heartbeat events");
    assert.ok(detail.body.timelineEvents.some((event) =>
      event.eventType === "sync_unsupported_test_event" && event.status === "conflict" && event.severity === "medium",
    ), "installation timeline includes sync conflicts with severity and handling status");
    assert.equal(detail.body.versionHistory.length, 2, "repeated version reports must not add duplicate history rows");
    assert.deepEqual(
      detail.body.versionHistory.map(({ oldVersion, newVersion }) => [oldVersion, newVersion]),
      [["1.0.0", "2.0.0"], [null, "1.0.0"]],
      "version history must record each actual change with its previous and reported version",
    );
    assert.ok(
      detail.body.versionHistory.every((change) => Number.isFinite(Date.parse(change.reportedAt))),
      "version report timestamps must be serialized as usable ISO date strings",
    );
    const { rows: [versionCount] } = await pool.query(
      "SELECT count(*)::int AS count FROM local_core_version_history WHERE installation_id=$1",
      [installation.id],
    );
    assert.equal(versionCount.count, 2);
    await expectStatus(await request("/local-core/installations"), 401, "installation list requires an admin session");
    await expectStatus(await request("/local-core/sync/heartbeat", {
      method: "POST", token: "wrong-sync-token", body: { lotId: lotA },
    }), 401, "heartbeat requires the Local Core sync credential");
    const vietnamToday = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const previousDay = new Date(new Date(`${vietnamToday}T00:00:00.000Z`).getTime() - 24 * 60 * 60 * 1000)
      .toISOString().slice(0, 10);
    const dashboardFilter = `partnerId=${dashboardFixtures.partnerId}&province=${encodeURIComponent("Hà Nội")}&siteType=mall&status=active`;
    const defaultDashboard = await request(`/dashboard/super-admin?${dashboardFilter}`, { token: admin.token });
    await expectStatus(defaultDashboard, 200, "super admin dashboard defaults to today's activity with all selected filters");
    assert.equal(
      defaultDashboard.body.windowStart,
      new Date(new Date(`${vietnamToday}T00:00:00.000Z`).getTime() - 7 * 60 * 60 * 1000).toISOString(),
    );
    assert.equal(defaultDashboard.body.totalPartners, 1);
    assert.equal(defaultDashboard.body.totalParkingLots, 1);
    assert.equal(defaultDashboard.body.matchedParkingLots, 1);
    assert.equal(defaultDashboard.body.totalStaff, 1);
    assert.equal(defaultDashboard.body.vehiclesToday, 2, "today vehicle count must include only fixture sessions in the matched lot");
    assert.equal(defaultDashboard.body.activeSessions, 1);
    assert.equal(defaultDashboard.body.revenueToday, 25.5, "only succeeded transactions in matched lots count toward revenue");
    assert.equal(
      defaultDashboard.body.revenueThisMonth,
      25.5 + (previousDay.slice(0, 7) === vietnamToday.slice(0, 7) ? 7.25 : 0),
      "month revenue must exclude successful transactions from the previous Vietnam month",
    );
    assert.equal(defaultDashboard.body.deviceHealth.total, 4);
    assert.deepEqual({
      online: defaultDashboard.body.deviceHealth.online,
      offline: defaultDashboard.body.deviceHealth.offline,
      error: defaultDashboard.body.deviceHealth.error,
      maintenance: defaultDashboard.body.deviceHealth.maintenance,
    }, { online: 1, offline: 1, error: 1, maintenance: 1 });
    assert.deepEqual({
      total: defaultDashboard.body.syncHealth.total,
      accepted: defaultDashboard.body.syncHealth.accepted,
      duplicate: defaultDashboard.body.syncHealth.duplicate,
      conflict: defaultDashboard.body.syncHealth.conflict,
    }, { total: 3, accepted: 1, duplicate: 1, conflict: 1 });
    assert.ok(
      defaultDashboard.body.syncHealth.latestReceivedAt,
      "sync summary must return the latest receipt timestamp in the selected window",
    );
    assert.ok(defaultDashboard.body.recentSessions.every((session) => session.lotId === dashboardFixtures.lotId));
    assert.ok(defaultDashboard.body.topParkingLots.every((lot) => lot.id === dashboardFixtures.lotId));

    let dashboardWriterRunning = true;
    let dashboardWriterError;
    let dashboardWriteCount = 0;
    const dashboardWriter = (async () => {
      while (dashboardWriterRunning) {
        await pool.query(
          `UPDATE parking_sessions
           SET status=CASE WHEN status='active' THEN 'completed'::session_status ELSE 'active'::session_status END
           WHERE id=$1`,
          [dashboardFixtures.sessions.todayActive],
        );
        dashboardWriteCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 3));
      }
    })().catch((error) => { dashboardWriterError = error; });
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const concurrentDashboard = await request(
          `/dashboard/super-admin?partnerId=${dashboardFixtures.partnerId}&lotId=${dashboardFixtures.lotId}`,
          { token: admin.token },
        );
        await expectStatus(concurrentDashboard, 200, "dashboard snapshot while sessions change");
        assert.equal(
          concurrentDashboard.body.activeSessions,
          concurrentDashboard.body.topParkingLots.find((lot) => lot.id === dashboardFixtures.lotId)?.vehiclesInside,
          "dashboard totals and per-lot occupancy must come from the same database snapshot",
        );
      }
    } finally {
      dashboardWriterRunning = false;
      await dashboardWriter;
      await pool.query(
        "UPDATE parking_sessions SET status='active' WHERE id=$1",
        [dashboardFixtures.sessions.todayActive],
      );
    }
    assert.equal(dashboardWriterError, undefined, "concurrent fixture writer must complete cleanly");
    assert.ok(dashboardWriteCount > 0, "dashboard requests must overlap with database writes");

    const rangedDashboard = await request(
      `/dashboard/super-admin?${dashboardFilter}&from=${previousDay}&to=${vietnamToday}`,
      { token: admin.token },
    );
    await expectStatus(rangedDashboard, 200, "super admin dashboard date range");
    assert.equal(rangedDashboard.body.vehiclesToday, 3, "date range must include the fixture's previous-day session");
    assert.equal(rangedDashboard.body.revenueToday, 32.75, "date range must sum successful payments across both days");
    assert.equal(rangedDashboard.body.syncHealth.total, 3, "sync status is limited to filtered lots and selected dates");

    const midnightFilter = `partnerId=${dashboardFixtures.boundaryPartnerId}`;
    const previousDayDashboard = await request(
      `/dashboard/super-admin?${midnightFilter}&from=${dashboardFixtures.previousDay}&to=${dashboardFixtures.previousDay}`,
      { token: admin.token },
    );
    await expectStatus(previousDayDashboard, 200, "dashboard counts events from the full previous Vietnam calendar day");
    assert.equal(previousDayDashboard.body.windowEnd, dashboardFixtures.todayStart.toISOString(),
      "a custom single-day range must end exclusively at the next Vietnam midnight");
    assert.equal(previousDayDashboard.body.vehiclesToday, 2,
      "the session immediately before midnight belongs to the previous day, while the session at midnight does not");
    assert.equal(previousDayDashboard.body.revenueToday, 4.25,
      "succeeded revenue immediately before midnight belongs only to the previous day");
    assert.deepEqual({
      total: previousDayDashboard.body.syncHealth.total,
      accepted: previousDayDashboard.body.syncHealth.accepted,
      duplicate: previousDayDashboard.body.syncHealth.duplicate,
      conflict: previousDayDashboard.body.syncHealth.conflict,
    }, { total: 2, accepted: 1, duplicate: 1, conflict: 0 },
    "sync receipts at the exclusive end boundary belong to the next day");
    assert.equal(previousDayDashboard.body.syncHealth.latestReceivedAt,
      new Date(dashboardFixtures.todayStart.getTime() - 1).toISOString(),
      "latest sync receipt must honor the selected date range and exclusive end boundary");

    const todayBoundaryDashboard = await request(
      `/dashboard/super-admin?${midnightFilter}&from=${dashboardFixtures.vietnamToday}&to=${dashboardFixtures.vietnamToday}`,
      { token: admin.token },
    );
    await expectStatus(todayBoundaryDashboard, 200, "dashboard counts events beginning exactly at Vietnam midnight");
    assert.equal(todayBoundaryDashboard.body.windowStart, dashboardFixtures.todayStart.toISOString());
    assert.equal(todayBoundaryDashboard.body.vehiclesToday, 1,
      "the session exactly at midnight belongs to today, not the previous calendar day");
    assert.equal(todayBoundaryDashboard.body.revenueToday, 8.5,
      "succeeded revenue exactly at midnight belongs only to today");
    assert.deepEqual({
      total: todayBoundaryDashboard.body.syncHealth.total,
      accepted: todayBoundaryDashboard.body.syncHealth.accepted,
      duplicate: todayBoundaryDashboard.body.syncHealth.duplicate,
      conflict: todayBoundaryDashboard.body.syncHealth.conflict,
    }, { total: 1, accepted: 0, duplicate: 0, conflict: 1 });
    assert.equal(todayBoundaryDashboard.body.syncHealth.latestReceivedAt, dashboardFixtures.todayStart.toISOString(),
      "latest sync receipt includes the event at the selected window start");

    const monthBoundaryDashboard = await request(
      `/dashboard/super-admin?partnerId=${dashboardFixtures.monthPartnerId}`,
      { token: admin.token },
    );
    await expectStatus(monthBoundaryDashboard, 200, "dashboard reports revenue for the selected Vietnam month");
    assert.equal(monthBoundaryDashboard.body.revenueThisMonth, 22.22,
      "month revenue includes succeeded transactions from the selected month, excluding the prior month and unsuccessful transactions");

    const noMatchingLots = await request(
      `/dashboard/super-admin?partnerId=${dashboardFixtures.partnerId}&province=${encodeURIComponent("Cần Thơ")}`,
      { token: admin.token },
    );
    await expectStatus(noMatchingLots, 200, "dashboard returns empty totals for a nonmatching filter");
    assert.equal(noMatchingLots.body.matchedParkingLots, 0);
    assert.equal(noMatchingLots.body.totalPartners, 0);
    assert.equal(noMatchingLots.body.vehiclesToday, 0);
    assert.equal(noMatchingLots.body.revenueToday, 0);
    assert.equal(noMatchingLots.body.deviceHealth.total, 0);
    assert.deepEqual({
      online: noMatchingLots.body.deviceHealth.online,
      offline: noMatchingLots.body.deviceHealth.offline,
      error: noMatchingLots.body.deviceHealth.error,
      maintenance: noMatchingLots.body.deviceHealth.maintenance,
    }, { online: 0, offline: 0, error: 0, maintenance: 0 });
    assert.equal(noMatchingLots.body.syncHealth.total, 0);
    assert.deepEqual({
      accepted: noMatchingLots.body.syncHealth.accepted,
      duplicate: noMatchingLots.body.syncHealth.duplicate,
      conflict: noMatchingLots.body.syncHealth.conflict,
      latestReceivedAt: noMatchingLots.body.syncHealth.latestReceivedAt,
    }, { accepted: 0, duplicate: 0, conflict: 0, latestReceivedAt: null });
    assert.deepEqual(noMatchingLots.body.topParkingLots, []);

    const partnerWithoutLots = await request(
      `/dashboard/super-admin?partnerId=${dashboardFixtures.emptyPartnerId}`,
      { token: admin.token },
    );
    await expectStatus(partnerWithoutLots, 200, "dashboard partner with no parking lots");
    assert.equal(partnerWithoutLots.body.totalPartners, 1);
    assert.equal(partnerWithoutLots.body.matchedParkingLots, 0);
    assert.equal(partnerWithoutLots.body.vehiclesToday, 0);
    assert.equal(partnerWithoutLots.body.revenueToday, 0);

    for (const query of [
      `from=2026-02-30&to=${vietnamToday}`,
      `from=${vietnamToday}&to=${previousDay}`,
      "partnerId=not-a-number",
      "status=unknown",
    ]) {
      await expectStatus(
        await request(`/dashboard/super-admin?${query}`, { token: admin.token }),
        400,
        `dashboard rejects invalid query ${query}`,
      );
    }

    for (const [eventId, lotId, plateNumber] of [
      [localEventA, lotA, `LOCAL-A-${suffix}`],
      [localEventB, lotB, `LOCAL-B-${suffix}`],
    ]) {
      await expectStatus(await request("/local-core/events/entry", {
        method: "POST",
        token: admin.token,
        body: { eventId, lotId, plateNumber, vehicleType: "car" },
      }), 201, "record Local Core test event");
    }
    const installations = await request("/users/local-installations", { token: admin.token });
    await expectStatus(installations, 200, "list Local Installations for account assignment");
    const installationA = installations.body.find((installation) => installation.lotId === lotA);
    const installationA2 = installations.body.find((installation) => installation.lotId === lotA2);
    const installationB = installations.body.find((installation) => installation.lotId === lotB);
    assert.ok(installationA && installationA2 && installationB, "existing parking lots must have assignable Local Installation records");
    const privilegedAccount = await request("/users", {
      method: "POST",
      token: admin.token,
      body: {
        name: "Additional platform administrator",
        email: email("super-admin-created"),
        password: `Valid-password-${suffix}`,
        role: "super_admin",
        partnerId: null,
        parkingLotId: null,
        assignedProvinces: [],
        assignedLanes: [],
        localInstallationIds: [],
      },
    });
    await expectStatus(privilegedAccount, 201, "Super Admin can create another Super Admin without a tenant scope");
    assert.equal(privilegedAccount.body.role, "super_admin");
    assert.equal(privilegedAccount.body.partnerId, null);
    assert.equal(privilegedAccount.body.parkingLotId, null);
    await expectStatus(await request("/users", {
      method: "POST",
      token: partnerToken,
      body: {
        name: "Unauthorized platform administrator",
        email: email("partner-created-super-admin"),
        password: `Valid-password-${suffix}`,
        role: "super_admin",
        partnerId: null,
        parkingLotId: null,
        assignedProvinces: [],
        assignedLanes: [],
        localInstallationIds: [],
      },
    }), 403, "Partner cannot create a Super Admin");
    await expectStatus(await request(`/users/${privilegedAccount.body.id}`, {
      method: "PATCH",
      token: admin.token,
      body: { name: "Changed platform administrator" },
    }), 403, "Super Admin account remains protected from standard edits");
    const technicalAccount = await request("/users", {
      method: "POST",
      token: admin.token,
      body: {
        name: "Technical assignment",
        email: email("technical-created"),
        password: `Valid-password-${suffix}`,
        role: "technical_admin",
        partnerId: partnerA,
        parkingLotId: null,
        assignedProvinces: [],
        assignedLanes: [],
        localInstallationIds: [installationA.id, installationA2.id],
      },
    });
    await expectStatus(technicalAccount, 201, "create a technical account with a Local Installation");
    assert.deepEqual([...technicalAccount.body.localInstallationIds].sort(), [installationA.id, installationA2.id].sort());
    assert.deepEqual([...technicalAccount.body.localInstallationNames].sort(), [
      `API lot a ${suffix} · Local Core`,
      `API lot a2 ${suffix} · Local Core`,
    ].sort());
    await expectStatus(await request(`/users/${technicalAccount.body.id}`, {
      method: "PATCH", token: admin.token, body: { localInstallationIds: [installationB.id] },
    }), 400, "reject an installation owned by another partner");
    await expectStatus(await request(`/users/${technicalAccount.body.id}`, {
      method: "PATCH", token: admin.token, body: { localInstallationIds: [] },
    }), 400, "reject removing every installation from a technical account");
    const provinceRestrictedLot = await makeLot(partnerA, "province-restricted");
    await pool.query("UPDATE parking_lots SET city='unassigned' WHERE id=$1", [provinceRestrictedLot]);
    const assignedEmail = `http-access-lane-scope-${suffix}@example.invalid`;
    const assignedPassword = `Valid-password-${suffix}`;
    const assignedAccount = await request("/users", {
      method: "POST",
      token: admin.token,
      body: {
        name: "Assigned province and lane",
        email: assignedEmail,
        password: assignedPassword,
        role: "partner_admin",
        partnerId: partnerA,
        parkingLotId: null,
        assignedProvinces: ["test"],
        assignedLanes: [`${lotA}:entry:1`],
      },
    });
    await expectStatus(assignedAccount, 201, "create account with a province and lane assignment");
    await expectStatus(await request(`/users/${assignedAccount.body.id}`, {
      method: "PATCH",
      token: admin.token,
      body: {
        assignedProvinces: ["test"],
        assignedLanes: [`${lotA}:entry:1`, `${provinceRestrictedLot}:entry:1`],
      },
    }), 400, "reject a lane outside the assigned provinces");
    const signedIn = await request("/auth/login", {
      method: "POST",
      host: "127.0.0.254",
      body: { email: assignedEmail, password: assignedPassword },
    });
    assert.equal(signedIn.status, 200, `Assigned account login failed: ${JSON.stringify(signedIn.body)}`);
    const assignedToken = signedIn.body.token;
    const assignedLots = await request("/parking-lots", { token: assignedToken });
    await expectStatus(assignedLots, 200, "assigned lot list");
    assert.deepEqual(assignedLots.body.map((lot) => lot.id), [lotA], "assigned account must see only the lot with an assigned lane");
    await expectStatus(await request(`/parking-lots/${provinceRestrictedLot}`, { token: assignedToken }), 403, "read another province inside the same partner");
    await expectStatus(await request(`/parking-lots?lotId=${lotB}`, { token: assignedToken }), 403, "query another province's lot");
    await expectStatus(await request("/parking-lots?province=unassigned", { token: assignedToken }), 403, "query an unassigned province");
    await expectStatus(await request("/parking-lots?laneId=" + encodeURIComponent(`${lotA}:exit:1`), { token: assignedToken }), 403, "query an unassigned lane");
    await expectStatus(await request("/tickets/entry", {
      method: "POST", token: assignedToken, body: { lotId: lotA, plateNumber: `LANE-${suffix}`, laneKey: `${lotA}:exit:1` },
    }), 403, "create an entry ticket through an unassigned lane");
    await expectStatus(await request("/tickets/entry", {
      method: "POST", token: assignedToken, body: { lotId: lotB, plateNumber: `OTHER-${suffix}`, laneKey: `${lotA}:entry:1` },
    }), 403, "use an assigned lane at another lot");
    const createdTicket = await request("/tickets/entry", {
      method: "POST", token: assignedToken, body: { lotId: lotA, plateNumber: `LANE-${suffix}`, laneKey: `${lotA}:entry:1` },
    });
    await expectStatus(createdTicket, 201, "create a ticket through an assigned entry lane");
    assert.equal(createdTicket.body.businessType, "transient", "walk-in entry data must be explicitly classified as transient");
    await expectStatus(await request("/tickets/entry", {
      method: "POST", token: assignedToken, body: { lotId: lotA, plateNumber: `MONTHLY-${suffix}`, ticketType: "monthly", laneKey: `${lotA}:entry:1` },
    }), 400, "monthly passes must not be created through transient entry");
    await expectStatus(await request(`/tickets/${createdTicket.body.id}/exit`, {
      method: "POST", token: assignedToken, body: { laneKey: `${lotA}:entry:1` },
    }), 403, "process an exit through an entry-only lane");
    const laneLotId = await makeLot(partnerA, "lane-reduction");
    await pool.query(
      "UPDATE parking_lots SET parking_mode='CUSTOM', entry_lane_count=2, exit_lane_count=2 WHERE id=$1",
      [laneLotId],
    );
    const laneLot = await request(`/parking-lots/${laneLotId}`, { token: admin.token });
    await expectStatus(laneLot, 200, "read current lane counts before testing a reduction");
    const laneToRemove = laneLot.body.entryLaneCount;
    const reducedLanePayload = {
      name: laneLot.body.name,
      address: laneLot.body.address,
      city: laneLot.body.city,
      partnerId: laneLot.body.partnerId,
      capacity: laneLot.body.capacity,
      motorbikeCapacity: laneLot.body.motorbikeCapacity,
      carCapacity: laneLot.body.carCapacity,
      siteType: laneLot.body.siteType,
      parkingMode: "CUSTOM",
      entryLaneCount: laneToRemove - 1,
      exitLaneCount: laneLot.body.exitLaneCount,
      openingHour: laneLot.body.openingHour,
      closingHour: laneLot.body.closingHour,
      latitude: 10.762622,
      longitude: 106.660172,
    };
    const laneAccountUpdate = await request(`/users/${assignedAccount.body.id}`, {
      method: "PATCH",
      token: admin.token,
      body: {
        assignedProvinces: ["test"],
        assignedLanes: [`${laneLotId}:entry:${laneToRemove}`],
      },
    });
    await expectStatus(laneAccountUpdate, 200, "assign an account to the entry lane that is about to be removed");
    const laneImpact = await request(`/parking-lots/${laneLotId}/lane-assignment-impact/${reducedLanePayload.entryLaneCount}/${reducedLanePayload.exitLaneCount}`, { token: admin.token });
    await expectStatus(laneImpact, 200, "preview accounts affected by a lane reduction");
    assert.deepEqual(laneImpact.body.affectedAccounts.map((account) => account.id), [assignedAccount.body.id]);
    assert.deepEqual(laneImpact.body.affectedAccounts[0].lanes, [`${laneLotId}:entry:${laneToRemove}`]);
    const blockedLaneReduction = await request(`/parking-lots/${laneLotId}`, {
      method: "PUT", token: admin.token, body: reducedLanePayload,
    });
    await expectStatus(blockedLaneReduction, 409, "block a lane reduction while an account is still assigned");
    assert.deepEqual(blockedLaneReduction.body.affectedAccounts.map((account) => account.id), [assignedAccount.body.id]);
    const unchangedLot = await request(`/parking-lots/${laneLotId}`, { token: admin.token });
    assert.equal(unchangedLot.body.entryLaneCount, laneLot.body.entryLaneCount, "blocked lane reduction must leave the configured count unchanged");
    await expectStatus(await request(`/users/${assignedAccount.body.id}`, {
      method: "PATCH",
      token: admin.token,
      body: {
        assignedProvinces: ["test"],
        assignedLanes: [`${laneLotId}:entry:1`],
      },
    }), 200, "reassign the account to a lane that remains available");
    const clearedImpact = await request(`/parking-lots/${laneLotId}/lane-assignment-impact/${reducedLanePayload.entryLaneCount}/${reducedLanePayload.exitLaneCount}`, { token: admin.token });
    await expectStatus(clearedImpact, 200, "confirm the lane reduction no longer affects accounts");
    assert.deepEqual(clearedImpact.body.affectedAccounts, []);
    const savedMapCoordinates = await request(`/parking-lots/${laneLotId}`, {
      method: "PUT", token: admin.token, body: reducedLanePayload,
    });
    await expectStatus(savedMapCoordinates, 200, "save the lane reduction after account access is corrected");
    assert.equal(savedMapCoordinates.body.latitude, reducedLanePayload.latitude, "lot update response must preserve its map latitude");
    assert.equal(savedMapCoordinates.body.longitude, reducedLanePayload.longitude, "lot update response must preserve its map longitude");
    const listedMapLots = await request("/parking-lots", { token: admin.token });
    const listedMapLot = listedMapLots.body.find((lot) => lot.id === laneLotId);
    assert.equal(listedMapLot.latitude, reducedLanePayload.latitude, "lot list must expose the saved map latitude");
    assert.equal(listedMapLot.longitude, reducedLanePayload.longitude, "lot list must expose the saved map longitude");
    await expectStatus(await request("/tickets/entry", {
      method: "POST", token: assignedToken, body: { lotId: laneLotId, plateNumber: `REMOVED-${suffix}`, laneKey: `${laneLotId}:entry:${laneToRemove}` },
    }), 403, "deny use of a lane after it is removed from the lot configuration");
    await expectStatus(await request("/partners", { token: admin.token }), 200, "super admin partner list");
    await expectStatus(await request(`/partners/${partnerB}`, { token: admin.token }), 200, "super admin partner detail");
    await expectStatus(await request(`/parking-lots/${lotB}`, { token: admin.token }), 200, "super admin lot detail");
    const pricingRule = await request("/pricing", {
      method: "POST", token: admin.token,
      body: { lotId: lotA, name: `HTTP price edit ${suffix}`, vehicleType: "car", pricingType: "daily", pricePerDay: 25000 },
    });
    await expectStatus(pricingRule, 201, "create a real pricing rule");
    const updatedPricingRule = await request(`/pricing/${pricingRule.body.id}`, {
      method: "PUT", token: admin.token,
      body: { lotId: null, name: `HTTP price edit ${suffix}`, vehicleType: "car", pricingType: "daily", pricePerDay: 30000 },
    });
    await expectStatus(updatedPricingRule, 200, "update a pricing rule and change it to global scope");
    assert.equal(updatedPricingRule.body.lotId, null, "global scope must persist");
    assert.equal(updatedPricingRule.body.pricePerDay, 30000, "update response must return the saved daily price");
    await expectStatus(await request(`/pricing/${pricingRule.body.id}`, { method: "DELETE", token: admin.token }), 200, "delete a pricing rule");
    const missingPartnerId = Math.max(partnerA, partnerB) + 1000000;
    const invalidLot = {
      name: `Invalid partner lot ${suffix}`, address: "test", city: "test",
      partnerId: missingPartnerId, capacity: 10, motorbikeCapacity: 0, carCapacity: 0,
      siteType: "other", parkingMode: "MODE_1", entryLaneCount: 1, exitLaneCount: 1,
      openingHour: "06:00", closingHour: "22:00",
    };
    await expectStatus(await request("/parking-lots", { method: "POST", token: admin.token, body: invalidLot }), 400, "create lot with missing partner");
    await expectStatus(await request(`/parking-lots/${lotA}`, { method: "PUT", token: admin.token, body: invalidLot }), 400, "update lot with missing partner");
    await expectStatus(await request("/users", {
      method: "POST", token: admin.token,
      body: { name: "Invalid scope", email: `orphan-${suffix}@example.invalid`, password: `Valid-password-${suffix}`, role: "partner_admin", partnerId: missingPartnerId, parkingLotId: null },
    }), 400, "create account with missing partner");
    await expectStatus(await request(`/users/${lotAdminUserId}`, {
      method: "PATCH", token: admin.token, body: { partnerId: missingPartnerId },
    }), 400, "update account with missing partner");
    await expectStatus(await request(`/parking-lots/${lotA}`, { method: "DELETE", token: admin.token }), 409, "cannot delete lot with operational history and users");
    await expectStatus(await request(`/partners/${partnerA}`, { method: "DELETE", token: admin.token }), 409, "cannot delete partner with lots and records");
    const { rows: [preserved] } = await pool.query(
      `SELECT
        (SELECT count(*) FROM parking_sessions WHERE id=$1 AND lot_id=$2) AS sessions,
        (SELECT count(*) FROM transactions WHERE id=$3 AND lot_id=$2 AND partner_id=$4) AS transactions,
        (SELECT count(*) FROM users WHERE partner_id=$4 AND parking_lot_id=$2) AS users,
        (SELECT count(*) FROM devices WHERE id=$5 AND lot_id=$2) AS devices,
        (SELECT count(*) FROM cameras WHERE id=$6 AND lot_id=$2) AS cameras,
        (SELECT count(*) FROM iot_gateways WHERE id=$7 AND lot_id=$2) AS gateways`,
      [scoped.sessionA, lotA, scoped.transactionA, partnerA, scoped.deviceA, scoped.cameraA, scoped.gatewayA],
    );
    for (const table of ["sessions", "transactions", "users", "devices", "cameras", "gateways"]) {
      assert.ok(Number(preserved[table]) > 0, `${table} must remain after blocked deletions`);
    }
    const expired = randomBytes(32).toString("base64url");
    const hash = tokenHash(expired);
    expiredHashes.push(hash);
    await pool.query("INSERT INTO auth_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)", [
      hash, admin.userId, new Date(Date.now() - 60_000),
    ]);
    await expectStatus(await request("/partners", { token: expired }), 401, "expired session");
    await expectStatus(await request("/auth/logout", { method: "POST", token: admin.token }), 200, "logout");
    await expectStatus(await request("/partners", { token: admin.token }), 401, "revoked session");
    const deadline = Date.now() + 3000;
    let unauthenticatedDeniedReads = 0;
    while (Date.now() < deadline && unauthenticatedDeniedReads < 3) {
      const { rows } = await pool.query(
        `SELECT count(*)::int AS count FROM api_audit_logs
         WHERE actor_user_id IS NULL AND action='GET' AND outcome='failure' AND resource='partners' AND created_at >= $1`,
        [auditStart],
      );
      unauthenticatedDeniedReads = rows[0].count;
      if (unauthenticatedDeniedReads < 3) await new Promise((resolve) => setTimeout(resolve, 60));
    }
    assert.ok(unauthenticatedDeniedReads >= 3, "missing, expired, and revoked-session reads must be audited");
  });

  await t.test("partner admin cannot cross partner boundaries", async () => {
    const user = await login("partner_admin");
    const partnerList = await request("/partners", { token: user.token });
    await expectStatus(partnerList, 200, "partner list");
    assert.ok(partnerList.body.every((partner) => partner.id === partnerA), "partner list leaked another organization");
    await expectStatus(await request(`/partners?partnerId=${partnerB}`, { token: user.token }), 403, "partner list query outside scope");
    await expectStatus(await request(`/partners/${partnerA}`, { token: user.token }), 200, "own partner");
    await expectStatus(await request(`/partners/${partnerB}`, { token: user.token }), 403, "other partner");
    await expectStatus(await request(`/partners/${partnerA}/cleanup-preview`, { token: user.token }), 403, "partner admin cannot preview cleanup");
    await expectStatus(await request(`/parking-lots/${lotB}`, { token: user.token }), 403, "other partner's lot");
    await expectStatus(await request(`/partners/${partnerB}/contracts`, { method: "POST", token: user.token, body: {} }), 403, "POST other partner");
    await expectStatus(await request(`/partners/${partnerB}`, { method: "PATCH", token: user.token, body: {} }), 403, "PATCH other partner");
    await expectStatus(await request(`/partners/${partnerB}`, { method: "DELETE", token: user.token }), 403, "DELETE other partner");
    await expectStatus(await request(`/partners/${partnerA}/status`, { method: "PATCH", token: user.token, body: { status: "suspended" } }), 403, "change partner status");
    await pool.query("UPDATE users SET partner_id=NULL WHERE id=$1", [user.userId]);
    await expectStatus(await request("/partners", { token: user.token }), 403, "partner account without organization assignment");
    await pool.query("UPDATE users SET partner_id=$2 WHERE id=$1", [user.userId, partnerA]);
    await auditContains(user.userId, ["GET", "POST", "PATCH", "DELETE"]);
  });

  await t.test("partner admin cannot read or mutate another partner's operational records", async () => {
    const user = await login("partner_admin");
    const transactions = await request("/transactions", { token: user.token });
    await expectStatus(transactions, 200, "partner transaction list");
    assert.ok(transactions.body.every((row) => row.partnerId === partnerA), "transactions leaked another partner");
    await expectStatus(await request(`/transactions/${scoped.transactionB}`, { token: user.token }), 403, "other transaction");
    await expectStatus(await request(`/transactions/${scoped.transactionB}`, { method: "POST", token: user.token, body: { partnerId: partnerB, lotId: lotB } }), 403, "POST other transaction");
    await expectStatus(await request(`/transactions/${scoped.transactionB}`, { method: "PATCH", token: user.token, body: { partnerId: partnerB } }), 403, "PATCH other transaction");
    await expectStatus(await request(`/transactions/${scoped.transactionB}`, { method: "DELETE", token: user.token }), 403, "DELETE other transaction");

    const tickets = await request("/tickets", { token: user.token });
    await expectStatus(tickets, 200, "partner ticket list");
    assert.ok(tickets.body.every((row) => row.partnerId === partnerA), "tickets leaked another partner");
    await expectStatus(await request(`/tickets/${scoped.ticketB}`, { token: user.token }), 403, "other ticket");
    await expectStatus(await request("/tickets/entry", { method: "POST", token: user.token, body: { lotId: lotB, plateNumber: "CROSS-SCOPE" } }), 403, "POST ticket at other partner");
    await expectStatus(await request(`/tickets/${scoped.ticketB}/exit`, { method: "POST", token: user.token, body: {} }), 403, "exit other partner ticket");
    await expectStatus(await request(`/tickets/${scoped.ticketB}`, { method: "PATCH", token: user.token, body: { partnerId: partnerB } }), 403, "PATCH other partner ticket");
    await expectStatus(await request(`/tickets/${scoped.ticketB}`, { method: "DELETE", token: user.token }), 403, "DELETE other ticket");

    const staff = await request("/staff", { token: user.token });
    await expectStatus(staff, 200, "partner staff list");
    assert.ok(staff.body.every((row) => row.partnerId === partnerA), "staff list leaked another partner");
    await expectStatus(await request(`/staff/${scoped.staffB}`, { token: user.token }), 403, "other partner staff detail");
    await expectStatus(await request("/staff", { method: "POST", token: user.token, body: { name: "Other", partnerId: partnerB, lotId: lotB } }), 403, "POST staff for other partner");
    await expectStatus(await request(`/staff/${scoped.staffB}`, { method: "PUT", token: user.token, body: {} }), 403, "PUT other partner staff");
    await expectStatus(await request(`/staff/${scoped.staffB}`, { method: "PATCH", token: user.token, body: { partnerId: partnerB } }), 403, "PATCH other partner staff");
    await expectStatus(await request(`/staff/${scoped.staffB}`, { method: "DELETE", token: user.token }), 403, "DELETE other partner staff");

    const subscriptions = await request("/subscriptions", { token: user.token });
    await expectStatus(subscriptions, 200, "partner subscription list");
    assert.ok(subscriptions.body.every((row) => row.partnerId === partnerA), "subscriptions leaked another partner");
    await expectStatus(await request(`/subscriptions/${scoped.subscriptionB}`, { token: user.token }), 403, "other partner subscription");
    await expectStatus(await request("/subscriptions", { method: "POST", token: user.token, body: { partnerId: partnerB, planId: 1, endDate: "2030-01-01", amount: 1 } }), 403, "POST subscription for other partner");
    await expectStatus(await request(`/subscriptions/${scoped.subscriptionB}/status`, { method: "PATCH", token: user.token, body: { status: "cancelled" } }), 403, "PATCH other partner subscription");
    await expectStatus(await request(`/subscriptions/${scoped.subscriptionB}`, { method: "DELETE", token: user.token }), 403, "DELETE other partner subscription");

    const pricing = await request("/pricing", { token: user.token });
    await expectStatus(pricing, 200, "partner pricing list");
    assert.ok(pricing.body.every((row) => row.lotId !== lotB), "pricing leaked another partner");
    await expectStatus(await request(`/pricing?lotId=${lotB}`, { token: user.token }), 403, "other partner pricing filter");
    await expectStatus(await request(`/pricing/${scoped.pricingB}`, { token: user.token }), 403, "other partner pricing rule");
    const pricingBody = { lotId: lotB, name: "cross scope", vehicleType: "car", pricingType: "hourly", pricePerHour: 10 };
    await expectStatus(await request("/pricing", { method: "POST", token: user.token, body: pricingBody }), 403, "POST pricing for other partner");
    await expectStatus(await request(`/pricing/${scoped.pricingB}`, { method: "PUT", token: user.token, body: pricingBody }), 403, "PUT other partner pricing");
    await expectStatus(await request(`/pricing/${scoped.pricingB}`, { method: "PATCH", token: user.token, body: pricingBody }), 403, "PATCH other partner pricing");
    await expectStatus(await request(`/pricing/${scoped.pricingB}`, { method: "DELETE", token: user.token }), 403, "DELETE other partner pricing");
    await expectStatus(await request("/devices", { token: user.token }), 403, "partner admin device list");
    await expectStatus(await request("/devices", { method: "POST", token: user.token, body: { lotId: lotA } }), 403, "partner admin cannot create device");
    await expectStatus(await request(`/devices/${scoped.deviceB}`, { method: "PATCH", token: user.token, body: {} }), 403, "partner admin cannot control device");
    await expectStatus(await request(`/devices/${scoped.deviceB}`, { method: "DELETE", token: user.token }), 403, "partner admin cannot delete device");
    await auditContains(user.userId, ["GET", "POST", "PATCH", "DELETE"], "transactions");
    await auditContains(user.userId, ["GET", "POST", "PATCH", "DELETE"], "tickets");
    await auditContains(user.userId, ["GET", "POST", "PUT", "PATCH", "DELETE"], "staff");
    await auditContains(user.userId, ["GET", "POST", "PATCH", "DELETE"], "subscriptions");
    await auditContains(user.userId, ["GET", "POST", "PUT", "PATCH", "DELETE"], "pricing");
    await auditContains(user.userId, ["GET", "POST", "PATCH", "DELETE"], "devices");
  });

  await t.test("lot admin and staff cannot read or mutate another lot", async () => {
    const admin = await login("lot_admin");
    const staffAccount = { token: await makeSessionToken(staffUserId) };
    await pool.query("DELETE FROM staff WHERE email=$1", [email("staff")]);
    await pool.query(
      `INSERT INTO staff (name,employee_id,phone,email,role,lot_id,partner_id,shift,status)
       VALUES ($1,$2,$3,$4,'operator',$5,$6,'night','active')`,
      [`HTTP dashboard staff ${suffix}`, `HTTP-${suffix}-DASH`, "0900000000", email("staff"), lotA, partnerA],
    );
    const ownAssignment = await request("/staff/me", { token: staffAccount.token });
    await expectStatus(ownAssignment, 200, "staff dashboard assignment");
    assert.equal(ownAssignment.body.lotId, lotA);
    assert.equal(ownAssignment.body.shift, "night");
    assert.ok(typeof ownAssignment.body.lotName === "string" && ownAssignment.body.lotName.length > 0);
    const scopedLookupPlate = `LOOKUP${suffix.slice(0, 8).toUpperCase()}`;
    const lookupTicketCode = `LOOKUP-TICKET-${suffix}`;
    const { rows: [lookupSession] } = await pool.query(
      `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status,zone)
       VALUES ($1,'car',$2,'active','Lookup Zone') RETURNING id`,
      [scopedLookupPlate, lotA],
    );
    await pool.query(
      `INSERT INTO tickets (ticket_number,session_id,lot_id,partner_id,plate_number,vehicle_type,status,
        owner_name,owner_phone,customer_id)
       VALUES ($1,$2,$3,$4,$5,'car','active','Private Lookup Owner','0900000000',NULL)`,
      [lookupTicketCode, lookupSession.id, lotA, partnerA, scopedLookupPlate],
    );
    const otherLotLookupPlate = `OTHER${suffix.slice(0, 8).toUpperCase()}`;
    await pool.query(
      `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status)
       VALUES ($1,'motorbike',$2,'active')`,
      [otherLotLookupPlate, lotB],
    );
    const searchByPlate = await request(`/parking-sessions/lookup?q=${scopedLookupPlate}`, { token: staffAccount.token });
    await expectStatus(searchByPlate, 200, "Local Operator may search by plate in assigned site");
    assert.equal(searchByPlate.body.length, 1);
    assert.equal(searchByPlate.body[0].plateNumber, scopedLookupPlate);
    assert.equal(searchByPlate.body[0].sessionId, lookupSession.id);
    assert.equal(searchByPlate.body[0].ticketNumber, lookupTicketCode);
    const searchBySession = await request(`/parking-sessions/lookup?q=${lookupSession.id}`, { token: staffAccount.token });
    await expectStatus(searchBySession, 200, "Local Operator may search by session code");
    assert.equal(searchBySession.body[0].sessionId, lookupSession.id);
    const searchByTicket = await request(`/parking-sessions/lookup?q=${lookupTicketCode}`, { token: staffAccount.token });
    await expectStatus(searchByTicket, 200, "Local Operator may search by ticket code");
    assert.equal(searchByTicket.body[0].ticketId > 0, true);
    assert.equal(searchByTicket.body[0].ticketNumber, lookupTicketCode);
    const allowedLookupFields = [
      "entryTime", "exitTime", "plateNumber", "sessionId", "sessionStatus",
      "ticketId", "ticketNumber", "vehicleType", "zone",
    ].sort();
    assert.deepEqual(Object.keys(searchByTicket.body[0]).sort(), allowedLookupFields);
    for (const privateField of ["ownerName", "ownerPhone", "email", "phone", "customerId", "paymentStatus", "feeAmount"]) {
      assert.equal(Object.hasOwn(searchByTicket.body[0], privateField), false, `Local Operator lookup leaked ${privateField}`);
    }
    const crossLotSearch = await request(`/parking-sessions/lookup?q=${otherLotLookupPlate}`, { token: staffAccount.token });
    await expectStatus(crossLotSearch, 200, "Local Operator lookup never returns another site's matching vehicle");
    assert.deepEqual(crossLotSearch.body, []);
    await expectStatus(await request(`/parking-sessions/lookup?q=${scopedLookupPlate}&lotId=${lotB}`, { token: staffAccount.token }), 403,
      "Local Operator cannot change the lookup lot through a query parameter");
    await expectStatus(await request(`/parking-sessions/lookup?q=${scopedLookupPlate}`, { token: admin.token }), 403,
      "site administrators cannot use the Local Operator lookup");
    await expectStatus(await request("/parking-sessions/lookup?q=x", { token: staffAccount.token }), 400,
      "lookup rejects too-short search terms");
    await pool.query("DELETE FROM tickets WHERE ticket_number=$1", [lookupTicketCode]);
    await pool.query("DELETE FROM parking_sessions WHERE id=$1", [lookupSession.id]);
    await pool.query("DELETE FROM parking_sessions WHERE plate_number=$1", [otherLotLookupPlate]);
    await pool.query("DELETE FROM staff WHERE email=$1", [email("staff")]);
    const lotList = await request("/parking-lots", { token: admin.token });
    await expectStatus(lotList, 200, "lot admin lot list");
    assert.ok(lotList.body.every((lot) => lot.id === lotA), "lot list leaked another site");
    await expectStatus(await request(`/local-core/sessions?lotId=${lotA}`, { token: admin.token }), 403, "lane-scoped session lookup requires an assigned lane");
    await expectStatus(await request("/local-core/events/entry", {
      method: "POST",
      token: admin.token,
      body: { eventId: crypto.randomUUID(), lotId: lotA, laneKey: `${lotA}:entry:unassigned`, plateNumber: `LANE-${suffix}`, vehicleType: "car" },
    }), 403, "entry events cannot be confirmed for an unassigned lane");
    await expectStatus(await request(`/parking-lots?lotId=${lotB}`, { token: admin.token }), 403, "lot list query outside scope");
    await expectStatus(await request(`/parking-lots/${lotA}`, { token: admin.token }), 200, "own lot");
    await expectStatus(await request(`/parking-lots/${lotB}`, { token: admin.token }), 403, "other lot");
    const { rows: [completedSession] } = await pool.query(
      `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status,entry_time,exit_time,fee)
       VALUES ($1,'car',$2,'completed',now() - interval '25 minutes',now() - interval '5 minutes',12.50)
       RETURNING id`,
      [`KEEP${suffix}-done`, lotA],
    );
    await pool.query(
      `UPDATE transactions SET session_id=$1,status='succeeded',created_at=now() WHERE id=$2`,
      [completedSession.id, scoped.transactionA],
    );
    const dashboard = await request(`/dashboard/parking-lot/${lotA}`, { token: admin.token });
    await expectStatus(dashboard, 200, "site dashboard uses recorded data");
    assert.equal(dashboard.body.vehiclesInside, 1, "occupancy must use active site sessions");
    assert.equal(dashboard.body.entryToday, 2, "today's entries must count recorded sessions");
    assert.equal(dashboard.body.exitToday, 1, "today's exits must count completed sessions");
    assert.equal(dashboard.body.revenueToday, 12.5, "revenue must sum successful site payments only");
    assert.ok(dashboard.body.windowStart && dashboard.body.observedAt, "dashboard must report its actual query window");
    assert.ok(dashboard.body.activeSessions.every((session) => session.lotId === lotA), "active sessions leaked another site");
    assert.ok(dashboard.body.recentTransactions.every((transaction) => transaction.lotId === lotA), "transactions leaked another site");
    await expectStatus(await request(`/dashboard/parking-lot/${lotB}`, { token: admin.token }), 403, "other site dashboard");
    await expectStatus(await request("/dashboard/super-admin", { token: admin.token }), 403, "super admin dashboard");
    await expectStatus(await request("/partners", { token: admin.token }), 403, "partner API");
    await expectStatus(await request(`/parking-lots/${lotB}`, { method: "PATCH", token: admin.token, body: { status: "inactive" } }), 403, "PATCH other lot");
    await expectStatus(await request(`/parking-lots/${lotB}`, { method: "DELETE", token: admin.token }), 403, "DELETE other lot");
    await expectStatus(await request("/parking-lots", { method: "POST", token: admin.token, body: { partnerId: partnerA } }), 403, "POST lot under another partner");
    await pool.query("UPDATE users SET parking_lot_id=NULL WHERE id=$1", [admin.userId]);
    await expectStatus(await request("/parking-lots", { token: admin.token }), 403, "site account without site assignment");
    await pool.query("UPDATE users SET parking_lot_id=$2 WHERE id=$1", [admin.userId, lotA]);
    await auditContains(admin.userId, ["GET", "POST", "PATCH", "DELETE"]);

    const staff = await login("staff");
    await pool.query(
      `INSERT INTO lpr_logs (camera_id,lot_id,plate_number,confidence,event_type,image_url,session_id,processed_at)
       VALUES
         ($1,$2,$3,74,'exit','/assets/anpr/exit-test.jpg',$4,now() - interval '20 minutes'),
         ($1,$2,$5,98,'entry','/assets/anpr/entry-test.jpg',$4,now() - interval '30 minutes')`,
      [scoped.cameraA, lotA, `MISMATCH${suffix}`, completedSession.id, `KEEP${suffix}`],
    );
    const evidence = await request(`/transactions/${scoped.transactionA}/evidence`, { token: staff.token });
    await expectStatus(evidence, 200, "staff may view linked session and ANPR evidence in assigned site");
    assert.equal(evidence.body.session.id, completedSession.id);
    assert.equal(evidence.body.session.plateNumber, `KEEP${suffix}-done`, "the captured plate mismatch must not rewrite the session record");
    assert.deepEqual(
      { id: evidence.body.transaction.id, amount: evidence.body.transaction.amount, paymentMethod: evidence.body.transaction.paymentMethod, status: evidence.body.transaction.status },
      { id: scoped.transactionA, amount: 12.5, paymentMethod: "cash", status: "succeeded" },
      "the evidence dossier must carry the exact transaction amount and payment state",
    );
    assert.ok(Number.isFinite(Date.parse(evidence.body.transaction.createdAt)), "transaction timestamp must be serializable");
    assert.equal(evidence.body.confidenceThreshold, 80, "evidence must use the shared ANPR low-confidence threshold");
    assert.deepEqual(evidence.body.anprEvents.map((event) => event.eventType), ["entry", "exit"], "entry evidence must precede exit evidence");
    assert.equal(evidence.body.anprEvents[0].cameraName, `HTTP camera a ${suffix}`);
    assert.equal(evidence.body.anprEvents[0].confidence, 98);
    assert.equal(evidence.body.anprEvents[0].imageUrl, "/assets/anpr/entry-test.jpg");
    assert.equal(evidence.body.anprEvents[1].plateNumber, `MISMATCH${suffix}`, "the original exit recognition must be preserved");
    assert.equal(evidence.body.anprEvents[1].confidence, 74);
    const partnerToken = await makeSessionToken(partnerAdminUserId);
    const partnerEvidence = await request(`/transactions/${scoped.transactionA}/evidence`, { token: partnerToken });
    await expectStatus(partnerEvidence, 200, "partner admin may view in-scope ANPR evidence");
    assert.equal(partnerEvidence.body.confidenceThreshold, 80);
    const partnerOutsideEvidence = await request(`/transactions/${scoped.transactionB}/evidence`, { token: partnerToken });
    assert.ok([403, 404].includes(partnerOutsideEvidence.status), "partner evidence must stay inside assigned lots");
    const superAdminEvidence = await request(`/transactions/${scoped.transactionA}/evidence`, {
      token: await makeSessionToken(superAdminId),
    });
    await expectStatus(superAdminEvidence, 200, "super admin may view ANPR evidence");
    assert.equal(superAdminEvidence.body.anprEvents[1].plateNumber, `MISMATCH${suffix}`);
    const siteAdminEvidence = await request(`/transactions/${scoped.transactionA}/evidence`, { token: admin.token });
    await expectStatus(siteAdminEvidence, 200, "site admin may view in-scope ANPR evidence");
    const siteOutsideEvidence = await request(`/transactions/${scoped.transactionB}/evidence`, { token: admin.token });
    assert.ok([403, 404].includes(siteOutsideEvidence.status), "site-admin evidence must stay inside assigned lots");
    const { rows: [lotBeforeShiftTest] } = await pool.query("SELECT payment_mode FROM parking_lots WHERE id=$1", [lotA]);
    await pool.query("UPDATE parking_lots SET payment_mode='cash' WHERE id=$1", [lotA]);
    const startCashPayment = async (label) => {
      const sessionId = await makeSession(lotA, `shift-cash-${label}`);
      await pool.query("UPDATE parking_sessions SET fee=12000 WHERE id=$1", [sessionId]);
      const response = await request(`/parking-sessions/${sessionId}/exit`, {
        method: "POST", token: staff.token,
        body: { paymentMethod: "cash", laneKey: `${lotA}:exit:1` },
        idempotencyKey: `shift-cash-${suffix}-${label}`,
      });
      await expectStatus(response, 202, `${label}: initiate cash payment through the parking exit flow`);
      assert.equal(response.body.payment.status, "pending");
      return { sessionId, transactionId: response.body.payment.transactionId };
    };

    const noShiftPayment = await startCashPayment("no-shift");
    await expectStatus(await request(`/parking-sessions/${noShiftPayment.sessionId}/cash-payment/confirm`, {
      method: "POST", token: staff.token,
      body: { transactionId: noShiftPayment.transactionId, reason: "Đã nhận tiền tại quầy", receiptReference: `NO-SHIFT-${suffix}` },
    }), 409, "cash payment cannot be confirmed without the operator's open shift");
    const { rows: [noShiftRows] } = await pool.query(
      `SELECT t.status,t.operator_shift_id,o.status AS order_status
       FROM transactions t JOIN payment_orders o ON o.id=t.payment_order_id WHERE t.id=$1`,
      [noShiftPayment.transactionId],
    );
    assert.deepEqual(noShiftRows, { status: "pending", operator_shift_id: null, order_status: "pending" }, "missing shift must not record cash");

    const openAttempts = await Promise.all([1, 2].map(() => request("/cashier-shifts/open", {
      method: "POST", token: staff.token, body: { openingCash: 100000, openingNote: `HTTP test ${suffix}` },
    })));
    assert.deepEqual(
      openAttempts.map((response) => response.status).sort(),
      [201, 409],
      `concurrent opens must leave exactly one active shift; responses=${JSON.stringify(openAttempts)}; server=${serverOutput}`,
    );
    const openedShift = openAttempts.find((response) => response.status === 201)?.body.shift;
    assert.ok(openedShift?.id, "the successful open must return the persisted shift");
    const secondStaffUserId = await makeUser("staff", partnerA, lotA, email(`staff-race-${suffix}`));
    const secondStaffToken = await makeSessionToken(secondStaffUserId);
    const secondOpen = await request("/cashier-shifts/open", {
      method: "POST", token: secondStaffToken, body: { openingCash: 50000, openingNote: `HTTP race test ${suffix}` },
    });
    await expectStatus(secondOpen, 201, "a second operator opens their own shift at the same site");
    const secondOpenedShift = secondOpen.body.shift;

    const raceUserId = await makeUser("staff", partnerA, lotA, email(`staff-close-confirm-race-${suffix}`));
    const raceToken = await makeSessionToken(raceUserId);
    const raceOpen = await request("/cashier-shifts/open", {
      method: "POST", token: raceToken, body: { openingCash: 20000, openingNote: `HTTP close race ${suffix}` },
    });
    await expectStatus(raceOpen, 201, "a separate operator opens a shift for the close/confirmation race");
    const raceShift = raceOpen.body.shift;
    const racePayment = await startCashPayment("close-confirm-race");
    const [raceConfirmation, raceClose] = await Promise.all([
      request(`/parking-sessions/${racePayment.sessionId}/cash-payment/confirm`, {
        method: "POST", token: raceToken,
        body: {
          transactionId: racePayment.transactionId,
          reason: "Xác nhận thu tiền trong lúc chốt ca",
          receiptReference: `CLOSE-RACE-${suffix}`,
        },
      }),
      request(`/cashier-shifts/${raceShift.id}/close`, {
        method: "POST", token: raceToken,
        body: { countedCash: 32000, closingNote: "Đã kiểm đếm khi có yêu cầu thu đồng thời" },
      }),
    ]);
    await expectStatus(raceClose, 200, "the concurrent close succeeds after serializing with cash confirmation");
    assert.ok(
      [200, 409].includes(raceConfirmation.status),
      "cash confirmation either commits before close or is rejected after close",
    );
    const confirmationWon = raceConfirmation.status === 200;
    assert.equal(Number(raceClose.body.shift.expectedCash), confirmationWon ? 32000 : 20000);
    assert.equal(raceClose.body.cashTransactionCount, confirmationWon ? 1 : 0);
    assert.equal(Number(raceClose.body.shift.countedCash), 32000);
    assert.equal(Number(raceClose.body.shift.cashDifference), confirmationWon ? 0 : 12000);
    if (confirmationWon) {
      assert.equal(raceConfirmation.body.status, "succeeded");
      assert.equal(raceConfirmation.body.transactionId, racePayment.transactionId);
    } else {
      assert.match(raceConfirmation.body.error, /Mở ca của bạn trước khi xác nhận tiền mặt/);
    }
    const { rows: [raceState] } = await pool.query(
      `SELECT t.status,t.operator_shift_id,o.status AS order_status,s.status AS shift_status,
              s.expected_cash::float8 AS expected_cash,s.counted_cash::float8 AS counted_cash,
              s.cash_difference::float8 AS cash_difference
       FROM transactions t
       JOIN payment_orders o ON o.id=t.payment_order_id
       JOIN cashier_shifts s ON s.id=$2
       WHERE t.id=$1`,
      [racePayment.transactionId, raceShift.id],
    );
    assert.deepEqual(
      raceState,
      confirmationWon
        ? {
            status: "succeeded", operator_shift_id: raceShift.id, order_status: "succeeded",
            shift_status: "closed", expected_cash: 32000, counted_cash: 32000, cash_difference: 0,
          }
        : {
            status: "pending", operator_shift_id: null, order_status: "pending",
            shift_status: "closed", expected_cash: 20000, counted_cash: 32000, cash_difference: 12000,
          },
      "transaction, payment order, and closed shift reflect one serialized outcome",
    );
    const { rows: [raceAuditCounts] } = await pool.query(
      `SELECT
         (SELECT count(*)::int FROM api_audit_logs
          WHERE action='parking.cash_payment.confirmed' AND resource_id=$1) AS confirmation_count,
         (SELECT count(*)::int FROM api_audit_logs
          WHERE action='cashier_shift.closed' AND resource_id=$2) AS close_count`,
      [String(racePayment.sessionId), String(raceShift.id)],
    );
    assert.deepEqual(
      raceAuditCounts,
      { confirmation_count: confirmationWon ? 1 : 0, close_count: 1 },
      "success logs are emitted only for committed confirmation and close operations",
    );
    if (confirmationWon) {
      const { rows: [raceConfirmationAudit] } = await pool.query(
        "SELECT outcome FROM api_audit_logs WHERE action='parking.cash_payment.confirmed' AND resource_id=$1",
        [String(racePayment.sessionId)],
      );
      const confirmationOutcome = JSON.parse(raceConfirmationAudit.outcome);
      assert.equal(confirmationOutcome.result, "success");
      assert.equal(confirmationOutcome.operatorShiftId, raceShift.id);
    }
    const { rows: [raceCloseAudit] } = await pool.query(
      "SELECT outcome FROM api_audit_logs WHERE action='cashier_shift.closed' AND resource_id=$1",
      [String(raceShift.id)],
    );
    assert.equal(JSON.parse(raceCloseAudit.outcome).expectedCash, confirmationWon ? 32000 : 20000);

    const confirmedCashPayment = await startCashPayment("open-shift");
    const confirmationAttempts = await Promise.all([
      request(`/parking-sessions/${confirmedCashPayment.sessionId}/cash-payment/confirm`, {
        method: "POST", token: staff.token,
        body: { transactionId: confirmedCashPayment.transactionId, reason: "Nhân viên thứ nhất xác nhận tiền", receiptReference: `RECEIPT-${suffix}-A` },
      }),
      request(`/parking-sessions/${confirmedCashPayment.sessionId}/cash-payment/confirm`, {
        method: "POST", token: secondStaffToken,
        body: { transactionId: confirmedCashPayment.transactionId, reason: "Nhân viên thứ hai xác nhận tiền", receiptReference: `RECEIPT-${suffix}-B` },
      }),
    ]);
    assert.deepEqual(
      confirmationAttempts.map((response) => response.status).sort(),
      [200, 409],
      "two operators racing to confirm one cash payment must produce one success and one conflict",
    );
    const winningIndex = confirmationAttempts.findIndex((response) => response.status === 200);
    const winnerUserId = winningIndex === 0 ? staffUserId : secondStaffUserId;
    const winnerToken = winningIndex === 0 ? staff.token : secondStaffToken;
    const winnerShift = winningIndex === 0 ? openedShift : secondOpenedShift;
    const loserShift = winningIndex === 0 ? secondOpenedShift : openedShift;
    const loserUserId = winningIndex === 0 ? secondStaffUserId : staffUserId;
    const winnerOpeningCash = winningIndex === 0 ? 100000 : 50000;
    const loserOpeningCash = winningIndex === 0 ? 50000 : 100000;
    const winningReceipt = `RECEIPT-${suffix}-${winningIndex === 0 ? "A" : "B"}`;
    const winningReason = winningIndex === 0 ? "Nhân viên thứ nhất xác nhận tiền" : "Nhân viên thứ hai xác nhận tiền";
    const successfulConfirmation = confirmationAttempts[winningIndex];
    const rejectedConfirmation = confirmationAttempts[1 - winningIndex];
    assert.equal(successfulConfirmation.body.status, "succeeded");
    assert.equal(successfulConfirmation.body.transactionId, confirmedCashPayment.transactionId);
    assert.match(rejectedConfirmation.body.error, /Không tìm thấy giao dịch tiền mặt đang chờ xác nhận/);
    assert.equal(rejectedConfirmation.body.audited, true);
    assert.equal("actorUserId" in rejectedConfirmation.body, false, "cashier conflict response must not reveal another operator");
    assert.equal("actorName" in rejectedConfirmation.body, false);
    assert.equal(JSON.stringify(rejectedConfirmation.body).includes("receiptReference"), false);
    assert.equal(JSON.stringify(rejectedConfirmation.body).includes("Nhân viên thứ"), false);
    const { rows: [deniedConfirmationAudit] } = await pool.query(
      "SELECT actor_user_id, outcome FROM api_audit_logs WHERE action='parking.cash_payment.confirmation_denied' AND resource_id=$1 ORDER BY created_at DESC, id DESC LIMIT 1",
      [String(confirmedCashPayment.sessionId)],
    );
    const deniedOutcome = JSON.parse(deniedConfirmationAudit.outcome);
    assert.equal(deniedConfirmationAudit.actor_user_id, loserUserId);
    assert.equal(deniedOutcome.transactionId, confirmedCashPayment.transactionId);
    assert.equal(deniedOutcome.reasonCode, "transaction_not_pending");
    assert.equal(JSON.stringify(deniedOutcome).includes("receiptReference"), false);
    assert.equal(JSON.stringify(deniedOutcome).includes("Nhân viên thứ"), false);
    const cursorTimestamp = new Date(Date.now() + 60_000).toISOString();
    await pool.query(
      `INSERT INTO api_audit_logs (actor_user_id,action,resource,resource_id,outcome,created_at)
       VALUES ($1,'parking.cash_payment.confirmation_denied','parking_session',$2,$3,$4),
              ($1,'parking.cash_payment.confirmation_denied','parking_session',$2,$5,$4)`,
      [
        loserUserId,
        String(confirmedCashPayment.sessionId),
        JSON.stringify({ transactionId: confirmedCashPayment.transactionId, reasonCode: "page_tie_first" }),
        cursorTimestamp,
        JSON.stringify({ transactionId: confirmedCashPayment.transactionId, reasonCode: "page_tie_second" }),
      ],
    );
    const lotAuditActors = await request(
      `/audit-logs/cash-payment-confirmations/actors?lotId=${lotA}`,
      { token: admin.token },
    );
    await expectStatus(lotAuditActors, 200, "site manager can list only employees with cash audit events at the assigned site");
    assert.ok(lotAuditActors.body.some((actor) => actor.id === loserUserId));
    const denialReasons = await request("/audit-logs/cash-payment-confirmations/reasons", { token: admin.token });
    await expectStatus(denialReasons, 200, "site manager can read the supported denial reason catalog");
    assert.ok(denialReasons.body.some((reason) =>
      reason.code === "transaction_not_pending" && reason.label === "Giao dịch không còn chờ xác nhận"));
    assert.ok(denialReasons.body.every((reason) =>
      Object.keys(reason).sort().join(",") === "code,label"),
    "reason catalog contains only public code and label fields");
    const foreignLotAuditActors = await request(
      `/audit-logs/cash-payment-confirmations/actors?lotId=${lotB}`,
      { token: admin.token },
    );
    await expectStatus(foreignLotAuditActors, 403, "site manager cannot enumerate cash audit employees at another site");
    await expectStatus(
      await request(`/audit-logs/cash-payment-confirmations?lotId=${lotA}&actorUserId=invalid`, { token: admin.token }),
      400,
      "invalid cash audit employee filter is rejected",
    );
    await expectStatus(
      await request(`/audit-logs/cash-payment-confirmations?lotId=${lotA}&reasonCode=bad-code`, { token: admin.token }),
      400,
      "invalid cash audit reason filter is rejected",
    );
    const managerAudit = await request(
      `/audit-logs/cash-payment-confirmations?lotId=${lotA}&transactionId=${confirmedCashPayment.transactionId}&actorUserId=${loserUserId}&limit=2`,
      { token: admin.token },
    );
    await expectStatus(managerAudit, 200, "site manager can query denied cash confirmations by lot and transaction");
    assert.equal(managerAudit.body.items.length, 2);
    assert.ok(managerAudit.body.items.every((entry) =>
      entry.sessionId === confirmedCashPayment.sessionId
      && entry.transactionId === confirmedCashPayment.transactionId
      && entry.actorUserId === loserUserId));
    assert.ok(managerAudit.body.nextCursor);
    assert.deepEqual(
      managerAudit.body.items.map((entry) => entry.reasonCode),
      ["page_tie_second", "page_tie_first"],
      "same-timestamp audit events must be ordered by descending audit ID",
    );
    const secondManagerAuditPage = await request(
      `/audit-logs/cash-payment-confirmations?lotId=${lotA}&transactionId=${confirmedCashPayment.transactionId}&actorUserId=${loserUserId}&limit=2&cursor=${encodeURIComponent(managerAudit.body.nextCursor)}`,
      { token: admin.token },
    );
    await expectStatus(secondManagerAuditPage, 200, "site manager can load the next filtered audit page");
    assert.equal(secondManagerAuditPage.body.items.length, 1);
    assert.equal(secondManagerAuditPage.body.items[0].reasonCode, "transaction_not_pending");
    assert.equal(secondManagerAuditPage.body.nextCursor, null);
    assert.ok(secondManagerAuditPage.body.items.every((entry) =>
      entry.lotId === lotA && entry.transactionId === confirmedCashPayment.transactionId));
    const reasonFilteredManagerAudit = await request(
      `/audit-logs/cash-payment-confirmations?lotId=${lotA}&transactionId=${confirmedCashPayment.transactionId}&actorUserId=${loserUserId}&reasonCode=transaction_not_pending`,
      { token: admin.token },
    );
    await expectStatus(reasonFilteredManagerAudit, 200, "site manager can filter denial history by reason code");
    assert.ok(reasonFilteredManagerAudit.body.items.length > 0);
    assert.ok(reasonFilteredManagerAudit.body.items.every((entry) =>
      entry.reasonCode === "transaction_not_pending"
      && entry.lotId === lotA
      && entry.transactionId === confirmedCashPayment.transactionId
      && entry.actorUserId === loserUserId));
    await expectStatus(
      await request("/audit-logs/cash-payment-confirmations?cursor=invalid", { token: admin.token }),
      400,
      "invalid cash audit cursor is rejected",
    );
    const managerAuditCsv = await request(
      `/audit-logs/cash-payment-confirmations/export?lotId=${lotA}&transactionId=${confirmedCashPayment.transactionId}&actorUserId=${loserUserId}&reasonCode=transaction_not_pending`,
      { token: admin.token },
    );
    await expectStatus(managerAuditCsv, 200, "site manager can export cash audit filtered by reason");
    assert.match(managerAuditCsv.headers.get("content-type") ?? "", /text\/csv/i);
    assert.match(managerAuditCsv.headers.get("content-disposition") ?? "", /attachment/);
    const exportedAuditLines = managerAuditCsv.body.replace(/^\uFEFF/, "").split("\r\n");
    assert.equal(exportedAuditLines[0], '"Thời điểm","Phiên","Giao dịch","Mã lý do","Actor"');
    assert.equal(exportedAuditLines.length, reasonFilteredManagerAudit.body.items.length + 1,
      "CSV export uses the same reason filter as the paginated query");
    assert.ok(exportedAuditLines[1].includes(`"${confirmedCashPayment.sessionId}"`));
    assert.ok(exportedAuditLines[1].includes(`"${confirmedCashPayment.transactionId}"`));
    assert.ok(exportedAuditLines.some((line) => line.includes('"transaction_not_pending"')));
    assert.ok(exportedAuditLines.slice(1).every((line) => line.includes('"transaction_not_pending"')),
      "exported rows must match the selected denial reason");
    assert.equal(managerAuditCsv.body.includes(winningReceipt), false, "CSV must not expose the payment receipt");
    assert.equal(managerAuditCsv.body.includes("receiptReference"), false, "CSV must not expose receipt fields");
    assert.equal(managerAuditCsv.body.includes("MOMO_SECRET_KEY"), false, "CSV must not expose payment secrets");

    const seedCashDenialAudit = async (auditLotId, auditPartnerId, label) => {
      const { rows: [auditSession] } = await pool.query(
        `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status)
         VALUES ($1,'car',$2,'active') RETURNING id`,
        [`AUDIT-${suffix}-${label}`, auditLotId],
      );
      const { rows: [auditTransaction] } = await pool.query(
        `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status)
         VALUES ($1,$2,$3,1000,'cash','pending') RETURNING id`,
        [auditSession.id, auditLotId, auditPartnerId],
      );
      await pool.query(
        `INSERT INTO api_audit_logs (actor_user_id,action,resource,resource_id,outcome)
         VALUES ($1,'parking.cash_payment.confirmation_denied','parking_session',$2,$3)`,
        [loserUserId, String(auditSession.id), JSON.stringify({ transactionId: auditTransaction.id, reasonCode: "test_scope" })],
      );
      return { sessionId: auditSession.id, transactionId: auditTransaction.id };
    };
    const ownPartnerLotAudit = await seedCashDenialAudit(lotA2, partnerA, "partner-lot");
    const outsidePartnerLotAudit = await seedCashDenialAudit(lotB, partnerB, "other-partner-lot");
    await pool.query(
      `INSERT INTO api_audit_logs (actor_user_id,action,resource,resource_id,outcome)
       VALUES ($1,'parking.cash_payment.confirmation_denied','parking_session',$2,$3)`,
      [loserUserId, String(confirmedCashPayment.sessionId), JSON.stringify({
        transactionId: outsidePartnerLotAudit.transactionId,
        reasonCode: "cross_lot_transaction",
      })],
    );

    await expectStatus(
      await request(`/audit-logs/cash-payment-confirmations?lotId=${lotB}&reasonCode=transaction_not_pending`, { token: admin.token }),
      403,
      "site manager cannot change the lot filter to another site's cash audit even with a reason filter",
    );
    await expectStatus(
      await request(`/audit-logs/cash-payment-confirmations/export?lotId=${lotB}`, { token: admin.token }),
      403,
      "site manager cannot export another site's cash audit",
    );
    const siteManagerUnfilteredAudit = await request("/audit-logs/cash-payment-confirmations", { token: admin.token });
    await expectStatus(siteManagerUnfilteredAudit, 200, "site manager can omit the lot filter without leaving the assigned site");
    assert.ok(siteManagerUnfilteredAudit.body.items.length > 0);
    assert.ok(siteManagerUnfilteredAudit.body.items.every((entry) => entry.lotId === lotA));
    const crossLotTransactionAudit = await request(
      `/audit-logs/cash-payment-confirmations?lotId=${lotA}&transactionId=${outsidePartnerLotAudit.transactionId}`,
      { token: admin.token },
    );
    await expectStatus(crossLotTransactionAudit, 200, "site manager can search but not resolve a transaction from another lot");
    assert.deepEqual(crossLotTransactionAudit.body.items, [], "a foreign-lot transaction must not reveal an in-scope session audit");

    const cashAuditPartnerToken = await makeSessionToken(partnerAdminUserId);
    await expectStatus(
      await request(`/audit-logs/cash-payment-confirmations?lotId=${lotB}&reasonCode=transaction_not_pending`, { token: cashAuditPartnerToken }),
      403,
      "partner manager cannot change the lot filter to another partner even with a reason filter",
    );
    await expectStatus(
      await request(`/audit-logs/cash-payment-confirmations/export?lotId=${lotB}`, { token: cashAuditPartnerToken }),
      403,
      "partner manager cannot export another partner's cash audit",
    );
    const partnerUnfilteredAudit = await request("/audit-logs/cash-payment-confirmations", { token: cashAuditPartnerToken });
    await expectStatus(partnerUnfilteredAudit, 200, "partner manager can omit the lot filter and sees only their partner's sites");
    assert.ok(partnerUnfilteredAudit.body.items.some((entry) => entry.lotId === lotA));
    assert.ok(partnerUnfilteredAudit.body.items.some((entry) => entry.lotId === lotA2 && entry.sessionId === ownPartnerLotAudit.sessionId));
    assert.ok(partnerUnfilteredAudit.body.items.every((entry) => entry.lotId !== lotB));
    const partnerLotFilter = await request(
      `/audit-logs/cash-payment-confirmations?lotId=${lotA2}`,
      { token: cashAuditPartnerToken },
    );
    await expectStatus(partnerLotFilter, 200, "partner manager can filter to another site within their own partner");
    assert.ok(partnerLotFilter.body.items.length > 0 && partnerLotFilter.body.items.every((entry) => entry.lotId === lotA2));
    const partnerReasonFilter = await request(
      `/audit-logs/cash-payment-confirmations?lotId=${lotA2}&reasonCode=test_scope`,
      { token: cashAuditPartnerToken },
    );
    await expectStatus(partnerReasonFilter, 200, "partner manager can filter cash audits by denial reason at an assigned site");
    assert.ok(partnerReasonFilter.body.items.length > 0);
    assert.ok(partnerReasonFilter.body.items.every((entry) => entry.lotId === lotA2 && entry.reasonCode === "test_scope"));
    const partnerAuditActors = await request(
      `/audit-logs/cash-payment-confirmations/actors?lotId=${lotA2}`,
      { token: cashAuditPartnerToken },
    );
    await expectStatus(partnerAuditActors, 200, "partner manager can list employees with events at an assigned partner site");
    assert.ok(partnerAuditActors.body.some((actor) => actor.id === loserUserId));
    await expectStatus(
      await request(`/audit-logs/cash-payment-confirmations/actors?lotId=${lotB}`, { token: cashAuditPartnerToken }),
      403,
      "partner manager cannot enumerate employees at another partner's site",
    );
    const partnerActorFirstPage = await request(
      `/audit-logs/cash-payment-confirmations?lotId=${lotA}&actorUserId=${loserUserId}&limit=1`,
      { token: cashAuditPartnerToken },
    );
    await expectStatus(partnerActorFirstPage, 200, "partner manager can filter audit history by an employee");
    assert.equal(partnerActorFirstPage.body.items.length, 1);
    assert.equal(partnerActorFirstPage.body.items[0].actorUserId, loserUserId);
    assert.ok(partnerActorFirstPage.body.nextCursor);
    const partnerActorSecondPage = await request(
      `/audit-logs/cash-payment-confirmations?lotId=${lotA}&actorUserId=${loserUserId}&limit=1&cursor=${encodeURIComponent(partnerActorFirstPage.body.nextCursor)}`,
      { token: cashAuditPartnerToken },
    );
    await expectStatus(partnerActorSecondPage, 200, "partner employee filter is preserved on the next audit page");
    assert.ok(partnerActorSecondPage.body.items.length > 0);
    assert.ok(partnerActorSecondPage.body.items.every((entry) =>
      entry.actorUserId === loserUserId && entry.lotId === lotA));
    const partnerFirstPage = await request("/audit-logs/cash-payment-confirmations?limit=1", { token: cashAuditPartnerToken });
    await expectStatus(partnerFirstPage, 200, "partner manager can request the first page of audit results");
    assert.equal(partnerFirstPage.body.items.length, 1);
    assert.ok(partnerFirstPage.body.nextCursor);
    const partnerSecondPage = await request(
      `/audit-logs/cash-payment-confirmations?limit=1&cursor=${encodeURIComponent(partnerFirstPage.body.nextCursor)}`,
      { token: cashAuditPartnerToken },
    );
    await expectStatus(partnerSecondPage, 200, "partner manager can request the next page of audit results");
    assert.ok(partnerSecondPage.body.items.length > 0);
    assert.ok(partnerSecondPage.body.items.every((entry) => entry.lotId === lotA || entry.lotId === lotA2));

    const globalSuperAdminToken = await makeSessionToken(superAdminId);
    const globalAudit = await request("/audit-logs/cash-payment-confirmations", { token: globalSuperAdminToken });
    await expectStatus(globalAudit, 200, "super admin can query cash confirmation audits across all lots");
    assert.ok(globalAudit.body.items.some((entry) => entry.lotId === lotA2 && entry.sessionId === ownPartnerLotAudit.sessionId));
    assert.ok(globalAudit.body.items.some((entry) => entry.lotId === lotB && entry.sessionId === outsidePartnerLotAudit.sessionId));

    const staffAudit = await request(
      `/audit-logs/cash-payment-confirmations?lotId=${lotA}&transactionId=${confirmedCashPayment.transactionId}`,
      { token: staff.token },
    );
    await expectStatus(staffAudit, 403, "cashier cannot browse audit identities");
    await expectStatus(
      await request("/audit-logs/cash-payment-confirmations/reasons", { token: staff.token }),
      403,
      "cashier cannot access the management denial reason catalog endpoint",
    );
    const staffAuditExport = await request(
      `/audit-logs/cash-payment-confirmations/export?lotId=${lotA}&transactionId=${confirmedCashPayment.transactionId}`,
      { token: staff.token },
    );
    await expectStatus(staffAuditExport, 403, "cashier cannot export audit identities");
    const { rows: [concurrentCashTotals] } = await pool.query(
      `SELECT count(*)::int AS transaction_count,coalesce(sum(amount),0)::float8 AS amount
       FROM transactions WHERE id=$1 AND status='succeeded' AND operator_shift_id=$2`,
      [confirmedCashPayment.transactionId, winnerShift.id],
    );
    assert.deepEqual(concurrentCashTotals, { transaction_count: 1, amount: 12000 }, "the successful cash payment is attached exactly once to the winning shift");
    const { rows: [loserCashTotals] } = await pool.query(
      `SELECT count(*)::int AS transaction_count,coalesce(sum(amount),0)::float8 AS amount
       FROM transactions WHERE id=$1 AND status='succeeded' AND operator_shift_id=$2`,
      [confirmedCashPayment.transactionId, loserShift.id],
    );
    assert.deepEqual(loserCashTotals, { transaction_count: 0, amount: 0 }, "the losing operator's shift receives no duplicate cash");
    const { rows: [confirmationAuditCount] } = await pool.query(
      "SELECT count(*)::int AS count FROM api_audit_logs WHERE action='parking.cash_payment.confirmed' AND resource_id=$1",
      [String(confirmedCashPayment.sessionId)],
    );
    assert.equal(confirmationAuditCount.count, 1, "only the successful confirmation writes a success audit record");
    await pool.query(
      `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status,created_at)
       VALUES ($1,$2,$3,90000,'qr','succeeded',$4::timestamptz - interval '1 second')`,
      [completedSession.id, lotA, partnerA, openedShift.openedAt],
    );
    await pool.query(
      `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status)
       VALUES ($1,$2,$3,25000,'qr','succeeded')`,
      [completedSession.id, lotA, partnerA],
    );
    const afterShiftCashPayment = await startCashPayment("after-close");
    const closedShift = await request(`/cashier-shifts/${winnerShift.id}/close`, {
      method: "POST", token: winnerToken, body: { countedCash: winnerOpeningCash + 12000, closingNote: "Đã kiểm đếm" },
    });
    await expectStatus(closedShift, 200, "the winning operator closes their own shift");
    assert.equal(Number(closedShift.body.shift.expectedCash), winnerOpeningCash + 12000, "expected cash includes opening float and the successful cash payment once");
    assert.equal(Number(closedShift.body.shift.cashDifference), 0, "matching counted cash reconciles to zero");
    assert.equal(closedShift.body.cashTransactionCount, 1, "the winning shift counts the transaction once");
    assert.deepEqual(closedShift.body.qrLotWide, { transactionCount: 1, amount: 25000 }, "closed shift QR includes only successful lot-wide payments in its time interval");
    const loserClosedShift = await request(`/cashier-shifts/${loserShift.id}/close`, {
      method: "POST", token: winningIndex === 0 ? secondStaffToken : staff.token,
      body: { countedCash: loserOpeningCash, closingNote: "Đã kiểm đếm ca không thu khoản này" },
    });
    await expectStatus(loserClosedShift, 200, "the losing operator closes their independent shift without the payment");
    assert.equal(Number(loserClosedShift.body.shift.expectedCash), loserOpeningCash);
    assert.equal(loserClosedShift.body.cashTransactionCount, 0, "the losing shift total remains unchanged");
    await expectStatus(await request(`/parking-sessions/${afterShiftCashPayment.sessionId}/cash-payment/confirm`, {
      method: "POST", token: staff.token,
      body: { transactionId: afterShiftCashPayment.transactionId, reason: "Đã nhận tiền tại quầy", receiptReference: `AFTER-CLOSE-${suffix}` },
    }), 409, "cash payment cannot be confirmed after the operator's shift is closed");
    const { rows: [afterCloseRows] } = await pool.query(
      `SELECT t.status,t.operator_shift_id,o.status AS order_status
       FROM transactions t JOIN payment_orders o ON o.id=t.payment_order_id WHERE t.id=$1`,
      [afterShiftCashPayment.transactionId],
    );
    assert.deepEqual(afterCloseRows, { status: "pending", operator_shift_id: null, order_status: "pending" }, "closed shift conflict must not record cash");
    const { rows: [confirmedCash] } = await pool.query(
      "SELECT operator_shift_id,status,provider_status,provider_payload FROM transactions WHERE id=$1",
      [confirmedCashPayment.transactionId],
    );
    assert.deepEqual(
      { operatorShiftId: confirmedCash.operator_shift_id, status: confirmedCash.status, providerStatus: confirmedCash.provider_status },
      { operatorShiftId: winnerShift.id, status: "succeeded", providerStatus: "manual_cash_confirmed" },
      "successful cash payment is attached to this operator's shift",
    );
    assert.deepEqual(
      { source: confirmedCash.provider_payload.source, actorUserId: confirmedCash.provider_payload.actorUserId, reason: confirmedCash.provider_payload.reason, receiptReference: confirmedCash.provider_payload.receiptReference },
      { source: "operator_cash_confirmation", actorUserId: winnerUserId, reason: winningReason, receiptReference: winningReceipt },
      "payment trace records confirmer, reason, and receipt reference",
    );
    assert.ok(Number.isFinite(Date.parse(confirmedCash.provider_payload.confirmedAt)), "payment trace preserves the confirmation timestamp");
    assert.equal(closedShift.body.cashTransactionCount, 1, "close summary counts the cash payment confirmed through the API");
    const { rows: [cashOrder] } = await pool.query(
      "SELECT status FROM payment_orders WHERE id=(SELECT payment_order_id FROM transactions WHERE id=$1)",
      [confirmedCashPayment.transactionId],
    );
    assert.equal(cashOrder.status, "succeeded", "the real cash confirmation flow also settles its payment order");
    const { rows: [cashConfirmationAudit] } = await pool.query(
      "SELECT outcome FROM api_audit_logs WHERE actor_user_id=$1 AND action='parking.cash_payment.confirmed' AND resource_id=$2 ORDER BY created_at DESC LIMIT 1",
      [winnerUserId, String(confirmedCashPayment.sessionId)],
    );
    assert.ok(cashConfirmationAudit, "the winning confirmer has a success audit record");
    assert.ok(cashConfirmationAudit.outcome.includes(winningReceipt));
    assert.match(cashConfirmationAudit.outcome, /operatorShiftId/);
    const shiftHistory = await request("/cashier-shifts/history", { token: winnerToken });
    await expectStatus(shiftHistory, 200, "the winning staff member can view their own closed shift history");
    const historyItem = shiftHistory.body.find((item) => item.shift.id === winnerShift.id);
    assert.ok(historyItem, "closed shift appears in history");
    assert.deepEqual(historyItem.qrLotWide, { transactionCount: 1, amount: 25000 }, "history keeps QR separate from cash and excludes QR before the shift");
    assert.equal(historyItem.cashTransactions.length, 1, "history includes only this shift's successful cash receipt, not lot-wide QR");
    assert.deepEqual(
      {
        id: historyItem.cashTransactions[0].id,
        amount: historyItem.cashTransactions[0].amount,
        confirmedAt: historyItem.cashTransactions[0].confirmedAt,
        confirmedByUserId: historyItem.cashTransactions[0].confirmedByUserId,
        receiptReference: historyItem.cashTransactions[0].receiptReference,
        reason: historyItem.cashTransactions[0].reason,
      },
      {
        id: confirmedCashPayment.transactionId,
        amount: 12000,
        confirmedAt: confirmedCash.provider_payload.confirmedAt,
        confirmedByUserId: winnerUserId,
        receiptReference: winningReceipt,
        reason: winningReason,
      },
      "cash receipt details include amount, confirmation time, confirmer, reference, and reason",
    );
    const { rows: [staffName] } = await pool.query("SELECT name FROM users WHERE id=$1", [winnerUserId]);
    assert.equal(historyItem.cashTransactions[0].confirmedByName, staffName.name, "cash receipt identifies the confirming staff member by name");
    assert.equal(Number(historyItem.shift.expectedCash), winnerOpeningCash + 12000);
    assert.equal(Number(historyItem.shift.countedCash), winnerOpeningCash + 12000);
    assert.equal(Number(historyItem.shift.cashDifference), 0);
    const historyRaceSessionId = await makeSession(lotA, "cashier-history-snapshot-race", "completed");
    const historyRaceResponse = await fetch(`${baseUrl}/api/cashier-shifts/history`, {
      headers: {
        Authorization: `Bearer ${winnerToken}`,
        "x-test-history-pause-after-shift-read": "1",
      },
    });
    assert.equal(historyRaceResponse.headers.get("x-test-history-shifts-read"), "1",
      "history pauses after reading the shift row so concurrent changes happen between its queries");
    const historyRaceTransactionIds = [];
    try {
      const { rows: [addedCash] } = await pool.query(
        `INSERT INTO transactions (session_id,lot_id,partner_id,operator_shift_id,amount,payment_method,status)
         SELECT $1,$2,partner_id,$3,15000,'cash','succeeded'
         FROM transactions WHERE id=$4 RETURNING id`,
        [historyRaceSessionId, lotA, winnerShift.id, confirmedCashPayment.transactionId],
      );
      historyRaceTransactionIds.push(Number(addedCash.id));
      const { rows: [addedQr] } = await pool.query(
        `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status,created_at)
         SELECT $1,$2,partner_id,17000,'qr','succeeded',
           (SELECT (opened_at AT TIME ZONE 'UTC') + interval '1 second' FROM cashier_shifts WHERE id=$3)
         FROM transactions WHERE id=$4 RETURNING id`,
        [historyRaceSessionId, lotA, winnerShift.id, confirmedCashPayment.transactionId],
      );
      historyRaceTransactionIds.push(Number(addedQr.id));
      await pool.query(
        `UPDATE cashier_shifts SET expected_cash=999999,counted_cash=1,cash_difference=-999998 WHERE id=$1`,
        [winnerShift.id],
      );
      await pool.query(
        "UPDATE users SET name='Renamed during history snapshot' WHERE id=$1",
        [winnerUserId],
      );
      const racedHistory = await historyRaceResponse.json();
      const racedHistoryItem = racedHistory.find((item) => item.shift.id === winnerShift.id);
      assert.equal(Number(racedHistoryItem.shift.expectedCash), winnerOpeningCash + 12000,
        "history uses the shift values captured before a concurrent close-record update");
      assert.equal(racedHistoryItem.cashTransactions.length, 1);
      assert.equal(racedHistoryItem.cashTransactions[0].amount, 12000,
        "history excludes a cash receipt inserted after its snapshot");
      assert.equal(racedHistoryItem.cashTransactions[0].confirmedByName, staffName.name,
        "the confirmer name comes from the same history snapshot");
      assert.deepEqual(racedHistoryItem.qrLotWide, { transactionCount: 1, amount: 25000 },
        "the lot-wide QR total shares the same snapshot as the shift and cash receipts");
    } finally {
      await pool.query(
        "DELETE FROM transactions WHERE id=ANY($1::int[])",
        [historyRaceTransactionIds],
      );
      await pool.query(
        `UPDATE cashier_shifts SET expected_cash=$2,counted_cash=$2,cash_difference=0 WHERE id=$1`,
        [winnerShift.id, winnerOpeningCash + 12000],
      );
      await pool.query("UPDATE users SET name=$2 WHERE id=$1", [winnerUserId, staffName.name]);
    }
    await expectStatus(await request(`/cashier-shifts/${winnerShift.id}/close`, {
      method: "POST", token: winnerToken, body: { countedCash: winnerOpeningCash + 12000 },
    }), 409, "closed shifts cannot be overwritten");
    await expectStatus(await request("/cashier-shifts/current", { token: admin.token }), 403, "site admin cannot read an operator shift");
    const otherShiftOperatorId = await makeUser("staff", partnerB, lotB, email(`other-site-shift-${suffix}`));
    await pool.query(
      `INSERT INTO cashier_shifts (lot_id,operator_user_id,status,opening_cash,opening_note)
       VALUES ($1,$2,'open',777,'private test note')`,
      [lotB, otherShiftOperatorId],
    );
    await expectStatus(await request(`/cashier-shifts/summary?lotId=${lotB}`, { token: admin.token }), 403,
      "site admin cannot request a cashier summary outside their assigned lot");
    const lotShiftSummary = await request("/cashier-shifts/summary", { token: admin.token });
    await expectStatus(lotShiftSummary, 200, "site admin can read a read-only shift summary");
    assert.equal(lotShiftSummary.body.lotId, lotA, "summary is derived from the authenticated site assignment");
    assert.ok(lotShiftSummary.body.items.every((shift) => !Object.hasOwn(shift, "operatorUserId") && !Object.hasOwn(shift, "openingNote") && !Object.hasOwn(shift, "closingNote")),
      "summary excludes operator IDs and private shift notes");
    assert.ok(!lotShiftSummary.body.items.some((shift) => shift.openingCash === 777), "summary does not include another site's shifts");
    const snapshotOperatorId = await makeUser("staff", partnerA, lotA, email(`shift-snapshot-${suffix}`));
    const { rows: [snapshotShift] } = await pool.query(
      `INSERT INTO cashier_shifts (lot_id,operator_user_id,status,opening_cash)
       VALUES ($1,$2,'open',100) RETURNING id`,
      [lotA, snapshotOperatorId],
    );
    const snapshotSessionId = await makeSession(lotA, "shift-summary-snapshot");
    const snapshotReader = await pool.connect();
    try {
      await snapshotReader.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const { rows: [initialSnapshotShift] } = await snapshotReader.query(
        "SELECT status FROM cashier_shifts WHERE id=$1",
        [snapshotShift.id],
      );
      assert.equal(initialSnapshotShift.status, "open");

      const concurrentWriter = await pool.connect();
      try {
        await concurrentWriter.query("BEGIN");
        await concurrentWriter.query(
          `UPDATE cashier_shifts
           SET status='closed',closed_at=now(),expected_cash=100,counted_cash=100,cash_difference=0,updated_at=now()
           WHERE id=$1`,
          [snapshotShift.id],
        );
        await concurrentWriter.query(
          `INSERT INTO transactions (session_id,operator_shift_id,lot_id,partner_id,amount,payment_method,status)
           VALUES ($1,$2,$3,$4,2500,'cash','succeeded')`,
          [snapshotSessionId, snapshotShift.id, lotA, partnerA],
        );
        await concurrentWriter.query("COMMIT");
      } catch (error) {
        await concurrentWriter.query("ROLLBACK");
        throw error;
      } finally {
        concurrentWriter.release();
      }

      const { rows: [consistentShift] } = await snapshotReader.query(
        "SELECT status FROM cashier_shifts WHERE id=$1",
        [snapshotShift.id],
      );
      const { rows: [consistentCash] } = await snapshotReader.query(
        `SELECT count(*)::int AS transaction_count,coalesce(sum(amount),0)::float8 AS amount
         FROM transactions WHERE operator_shift_id=$1 AND payment_method='cash' AND status='succeeded'`,
        [snapshotShift.id],
      );
      assert.deepEqual(consistentShift, { status: "open" },
        "the shift row remains at the original snapshot after a concurrent close commits");
      assert.deepEqual(consistentCash, { transaction_count: 0, amount: 0 },
        "cash totals do not include a transaction committed after the snapshot began");
      await snapshotReader.query("COMMIT");
    } finally {
      await snapshotReader.query("ROLLBACK").catch(() => {});
      snapshotReader.release();
    }
    const postCommitSummary = await request(`/cashier-shifts/summary?cashierId=${snapshotOperatorId}`, { token: admin.token });
    await expectStatus(postCommitSummary, 200, "summary shows the concurrent shift and transaction after they commit");
    assert.equal(postCommitSummary.body.summary.closedShifts, 1);
    assert.equal(postCommitSummary.body.summary.cashTransactionCount, 1);
    assert.equal(postCommitSummary.body.summary.cashAmount, 2500);
    assert.deepEqual(
      {
        status: postCommitSummary.body.items[0].status,
        cashTransactionCount: postCommitSummary.body.items[0].cashTransactionCount,
        cashAmount: postCommitSummary.body.items[0].cashAmount,
      },
      { status: "closed", cashTransactionCount: 1, cashAmount: 2500 },
      "the API summary rows and aggregate totals agree after the concurrent update commits",
    );
    const { rows: [otherShiftOperator] } = await pool.query("SELECT name FROM users WHERE id=$1", [otherShiftOperatorId]);
    assert.ok(!lotShiftSummary.body.cashiers.some((cashier) => cashier.id === otherShiftOperatorId),
      "cashier suggestions exclude operators assigned to another site");
    const lotCashierOptions = await request("/cashier-shifts/cashiers", { token: admin.token });
    await expectStatus(lotCashierOptions, 200, "lot admin can fetch cashier options independently from summary totals");
    assert.equal(lotCashierOptions.body.lotId, lotA, "cashier options are scoped to the authenticated lot");
    assert.ok(lotCashierOptions.body.cashiers.some((cashier) => cashier.id === winnerUserId),
      "independent cashier options include operators with shifts in the assigned lot");
    assert.ok(!lotCashierOptions.body.cashiers.some((cashier) => cashier.id === otherShiftOperatorId),
      "independent cashier options do not disclose operators with shifts at another lot");
    await expectStatus(await request("/cashier-shifts/cashiers", { token: winnerToken }), 403,
      "cashier names are not exposed to staff accounts");
    await expectStatus(await request(`/cashier-shifts/cashiers?lotId=${lotB}`, { token: admin.token }), 403,
      "cashier options cannot be requested for another lot");
    await expectStatus(await request("/cashier-shifts/summary?from=2026-02-30", { token: admin.token }), 400,
      "summary rejects invalid calendar dates");
    await expectStatus(await request("/cashier-shifts/summary?from=2026-10-21&to=2026-10-20", { token: admin.token }), 400,
      "summary rejects reversed date ranges");
    const invalidCashierIds = ["0", "1.5", "not-a-number", "9007199254740992"];
    for (const endpoint of ["/cashier-shifts/summary", "/cashier-shifts/summary/export"]) {
      for (const cashierId of invalidCashierIds) {
        await expectStatus(
          await request(`${endpoint}?cashierId=${encodeURIComponent(cashierId)}`, { token: admin.token }),
          400,
          `${endpoint} rejects invalid cashierId ${cashierId}`,
        );
      }
    }
    const { rows: [winnerName] } = await pool.query("SELECT name FROM users WHERE id=$1", [winnerUserId]);
    const winnerVietnamDate = new Date(new Date(winnerShift.openedAt).getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const qrCashSummaryBefore = await request(
      `/cashier-shifts/summary?from=${winnerVietnamDate}&to=${winnerVietnamDate}&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(qrCashSummaryBefore, 200, "capture cash totals before adding a lot-wide QR payment");
    const qrCashExportBefore = await request(
      `/cashier-shifts/summary/export?from=${winnerVietnamDate}&to=${winnerVietnamDate}&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(qrCashExportBefore, 200, "capture CSV cash totals before adding a lot-wide QR payment");
    const qrOnlySessionId = await makeSession(lotA, "cashier-qr-exclusion");
    const matchingShiftDate = new Date(winnerShift.openedAt).toISOString();
    const { rows: [lotWideQr] } = await pool.query(
      `INSERT INTO transactions (
         session_id,lot_id,partner_id,amount,payment_method,status,created_at,updated_at
       ) VALUES ($1,$2,$3,9000000,'qr','succeeded',$4,$4)
       RETURNING id,created_at,operator_shift_id`,
      [qrOnlySessionId, lotA, partnerA, matchingShiftDate],
    );
    assert.equal(lotWideQr.operator_shift_id, null, "lot-wide QR payments are not attributed to a cashier shift");
    assert.equal(
      new Date(new Date(lotWideQr.created_at).getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10),
      winnerVietnamDate,
      "the lot-wide QR fixture must fall on the same Vietnam date as the cashier shift",
    );
    const filteredLotSummary = await request(
      `/cashier-shifts/summary?from=${winnerVietnamDate}&to=${winnerVietnamDate}&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(filteredLotSummary, 200, "lot admin can filter the assigned site's shifts by inclusive Vietnam date and selected cashier");
    assert.equal(filteredLotSummary.body.summary.cashTransactionCount, qrCashSummaryBefore.body.summary.cashTransactionCount,
      "a lot-wide QR payment in the same lot/date does not increase cashier cash transaction count");
    assert.equal(filteredLotSummary.body.summary.cashAmount, qrCashSummaryBefore.body.summary.cashAmount,
      "a lot-wide QR payment in the same lot/date does not increase cashier cash amount");
    assert.ok(filteredLotSummary.body.items.some((shift) => shift.id === winnerShift.id),
      "the matching operator shift remains findable after server-side filtering");
    assert.ok(filteredLotSummary.body.items.every((shift) => shift.operatorName === winnerName.name),
      "cashier filtering is applied by the summary API before returning rows");
    assert.ok(filteredLotSummary.body.cashiers.some((cashier) => cashier.id === winnerUserId && cashier.name === winnerName.name),
      "cashier suggestions include operators with shifts in the assigned lot");
    assert.ok(lotCashierOptions.body.cashiers.some((cashier) => cashier.id === winnerUserId && cashier.name === winnerName.name),
      "cashier options expose the selected operator's name for retrying a summary filter");
    const filteredShiftExport = await request(
      `/cashier-shifts/summary/export?from=${winnerVietnamDate}&to=${winnerVietnamDate}&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(filteredShiftExport, 200, "lot admin can download the same date-and-cashier-filtered shifts");
    assert.match(filteredShiftExport.headers.get("content-type") ?? "", /^text\/csv/i,
      "cashier shift export is served as a CSV file");
    assert.equal(filteredShiftExport.body, qrCashExportBefore.body,
      "adding a same-lot, same-date QR payment does not change cashier CSV totals or rows");
    assert.ok(filteredShiftExport.body.includes(String(winnerShift.id)) && filteredShiftExport.body.includes(winnerName.name),
      "the CSV contains the selected cashier's matching shift");
    assert.ok(!filteredShiftExport.body.includes("777") && !filteredShiftExport.body.includes(String(otherShiftOperatorId)),
      "the CSV contains no shift or cashier from another authorized lot");
    assert.ok(filteredShiftExport.body.includes(`"TỔNG CỘNG","Số ca phù hợp","${filteredLotSummary.body.summary.matchedShifts}"`),
      "CSV totals include every matching shift rather than only the visible page");
    assert.ok(filteredShiftExport.body.includes(`"TỔNG CỘNG","Tiền mặt thu (VND)","${filteredLotSummary.body.summary.cashAmount}"`),
      "CSV cash totals match the summary for the same filters");
    const unconfirmedCashierId = await makeUser("staff", partnerA, lotA, email(`shift-open-pending-${suffix}`));
    const { rows: [unconfirmedOpenShift] } = await pool.query(
      `INSERT INTO cashier_shifts (lot_id,operator_user_id,status,opening_cash)
       VALUES ($1,$2,'open',50000) RETURNING id,opened_at`,
      [lotA, unconfirmedCashierId],
    );
    const unconfirmedSessionId = await makeSession(lotA, "shift-open-unconfirmed-cash");
    await pool.query(
      `INSERT INTO transactions (session_id,operator_shift_id,lot_id,partner_id,amount,payment_method,status)
       VALUES ($1,$2,$3,$4,7654321,'cash','pending')`,
      [unconfirmedSessionId, unconfirmedOpenShift.id, lotA, partnerA],
    );
    const openShiftVietnamDate = new Date(new Date(unconfirmedOpenShift.opened_at).getTime() + 7 * 60 * 60 * 1000)
      .toISOString().slice(0, 10);
    const openShiftSummary = await request(
      `/cashier-shifts/summary?from=${openShiftVietnamDate}&to=${openShiftVietnamDate}&cashierId=${unconfirmedCashierId}`,
      { token: admin.token },
    );
    await expectStatus(openShiftSummary, 200, "open-shift summary includes a matching open shift");
    assert.equal(openShiftSummary.body.items.length, 1);
    assert.equal(openShiftSummary.body.items[0].id, unconfirmedOpenShift.id);
    assert.equal(openShiftSummary.body.items[0].status, "open");
    assert.equal(openShiftSummary.body.items[0].cashTransactionCount, 0);
    assert.equal(openShiftSummary.body.items[0].cashAmount, 0);
    assert.equal(openShiftSummary.body.items[0].expectedCash, null);
    assert.equal(openShiftSummary.body.summary.openShifts, 1);
    assert.equal(openShiftSummary.body.summary.matchedShifts, 1);
    assert.equal(openShiftSummary.body.summary.cashTransactionCount, 0);
    assert.equal(openShiftSummary.body.summary.cashAmount, 0);
    const openShiftExport = await request(
      `/cashier-shifts/summary/export?from=${openShiftVietnamDate}&to=${openShiftVietnamDate}&cashierId=${unconfirmedCashierId}`,
      { token: admin.token },
    );
    await expectStatus(openShiftExport, 200, "open-shift CSV includes the matching shift");
    assert.ok(openShiftExport.body.includes(`"${unconfirmedOpenShift.id}"`));
    assert.ok(openShiftExport.body.includes('"Đang mở"'));
    assert.ok(openShiftExport.body.includes('"TỔNG CỘNG","Số ca phù hợp","1"'));
    assert.ok(openShiftExport.body.includes('"TỔNG CỘNG","Ca đang mở","1"'));
    assert.ok(openShiftExport.body.includes('"TỔNG CỘNG","Giao dịch tiền mặt","0"'));
    assert.ok(openShiftExport.body.includes('"TỔNG CỘNG","Tiền mặt thu (VND)","0"'));
    assert.equal(openShiftExport.body.includes("7654321"), false,
      "pending cash is neither listed nor counted in an open shift's CSV");
    assert.equal(
      openShiftExport.body.includes('"TỔNG CỘNG","Tiền mặt thu (VND)","7654321"'),
      false,
      "open-shift CSV cash totals agree with the summary and exclude unconfirmed cash",
    );
    await expectStatus(await request(
      `/cashier-shifts/summary/export?lotId=${lotB}`,
      { token: admin.token },
    ), 403, "cashier shift exports cannot be requested for a different lot");
    await expectStatus(await request("/cashier-shifts/summary/export", { token: winnerToken }), 403,
      "staff accounts cannot download the manager's lot-wide cashier shift export");
    const emptyFilteredSummary = await request(
      `/cashier-shifts/summary?from=${winnerVietnamDate}&to=${winnerVietnamDate}&cashierId=${otherShiftOperatorId}`,
      { token: admin.token },
    );
    await expectStatus(emptyFilteredSummary, 200, "a valid filter with no matching shifts returns an empty summary");
    assert.equal(emptyFilteredSummary.body.items.length, 0, "empty filtered results do not borrow shifts from another employee");
    assert.deepEqual(emptyFilteredSummary.body.summary, {
      returnedShifts: 0, matchedShifts: 0, openShifts: 0, closedShifts: 0,
      cashTransactionCount: 0, cashAmount: 0, cashDifference: 0, discrepancyShifts: 0,
    }, "empty filtered results return zero metrics instead of unfiltered totals");
    const { rows: largeMatchingShifts } = await pool.query(
      `INSERT INTO cashier_shifts (
         lot_id,operator_user_id,status,opening_cash,opened_at,closed_at,
         expected_cash,counted_cash,cash_difference
       )
       SELECT $1,$2,'closed',0,
         timestamptz '2001-01-01 00:00:00+07' + (n * interval '1 second'),
         timestamptz '2001-01-01 01:00:00+07' + (n * interval '1 second'),
         100,80,-20
       FROM generate_series(1,105) AS n
       RETURNING id`,
      [lotA, winnerUserId],
    );
    const addConfirmedShiftCash = async (operatorShiftId, label, amount) => {
      const sessionId = await makeSession(lotA, label);
      await pool.query(
        `INSERT INTO transactions (session_id,operator_shift_id,lot_id,partner_id,amount,payment_method,status)
         VALUES ($1,$2,$3,$4,$5,'cash','succeeded')`,
        [sessionId, operatorShiftId, lotA, partnerA, amount],
      );
    };
    await addConfirmedShiftCash(largeMatchingShifts[0].id, "cashier-range-selected", 100);
    const largeFilteredSummary = await request(
      `/cashier-shifts/summary?limit=100&from=2001-01-01&to=2001-01-01&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(largeFilteredSummary, 200, "large date-and-cashier filters return a summary");
    assert.equal(largeFilteredSummary.body.items.length, 100,
      "the summary row limit still caps the visible reconciliation list");
    assert.equal(largeFilteredSummary.body.summary.returnedShifts, 100,
      "the returned-shift count preserves the visible row count");
    assert.equal(largeFilteredSummary.body.summary.matchedShifts, 105,
      "the matched-shift count includes rows beyond the visible limit");
    assert.equal(largeFilteredSummary.body.hasMore, true,
      "the summary explicitly reports matching rows beyond the requested limit");
    assert.equal(largeFilteredSummary.body.summary.closedShifts, 105,
      "shift totals include every matching closed shift");
    assert.equal(largeFilteredSummary.body.summary.cashDifference, -2100,
      "cash difference totals include every matching shift beyond the visible limit");
    assert.equal(largeFilteredSummary.body.pageSummary.returnedShifts, 100,
      "page totals describe only the currently returned shifts");
    assert.equal(largeFilteredSummary.body.pageSummary.cashDifference, -2000,
      "page cash totals do not include older shifts beyond the current page");
    assert.ok(largeFilteredSummary.body.nextCursor, "the summary exposes a cursor when older matching shifts remain");
    const { rows: [otherCashierSameDateShift] } = await pool.query(
      `INSERT INTO cashier_shifts (
         lot_id,operator_user_id,status,opening_cash,opened_at,closed_at,
         expected_cash,counted_cash,cash_difference
       ) VALUES ($1,$2,'closed',0,timestamptz '2001-01-01 00:30:00+07',
         timestamptz '2001-01-01 01:00:00+07',400,400,0)
       RETURNING id`,
      [lotA, snapshotOperatorId],
    );
    await addConfirmedShiftCash(otherCashierSameDateShift.id, "cashier-range-other", 400);
    const largeShiftExport = await request(
      `/cashier-shifts/summary/export?from=2001-01-01&to=2001-01-01&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(largeShiftExport, 200, "the CSV export includes shifts beyond the on-screen page limit");
    const largeExportIds = [...largeShiftExport.body.matchAll(/^"(\d+)",/gm)]
      .map((match) => Number(match[1]));
    assert.equal(largeExportIds.length, 105,
      "the CSV includes every matching shift, not just the first 100");
    const largeExportIdSet = new Set(largeExportIds);
    assert.ok(largeMatchingShifts.every((shift) => largeExportIdSet.has(Number(shift.id))),
      "the CSV includes every inserted matching shift, including rows beyond the first page");
    assert.ok(!largeShiftExport.body.includes(`"${otherCashierSameDateShift.id}"`),
      "the CSV excludes another cashier's shift from the same lot and date");
    assert.ok(largeShiftExport.body.includes('"TỔNG CỘNG","Số ca phù hợp","105"'),
      "the exported total counts all 105 matching shifts");
    const { rows: boundaryExportShifts } = await pool.query(
      `INSERT INTO cashier_shifts (
         lot_id,operator_user_id,status,opening_cash,opened_at,closed_at,
         expected_cash,counted_cash,cash_difference
       ) VALUES
         ($1,$2,'closed',0,timestamptz '2000-12-31 23:59:59.999999+07',
          timestamptz '2001-01-01 00:30:00+07',500,500,0),
         ($1,$2,'closed',0,timestamptz '2001-01-02 00:00:00+07',
          timestamptz '2001-01-02 01:00:00+07',600,600,0)
       RETURNING id,opened_at`,
      [lotA, winnerUserId],
    );
    const [beforeDateShift, afterDateShift] = boundaryExportShifts;
    await addConfirmedShiftCash(beforeDateShift.id, "cashier-range-before", 500);
    await addConfirmedShiftCash(afterDateShift.id, "cashier-range-after", 600);
    const exactDateShiftExport = await request(
      `/cashier-shifts/summary/export?from=2001-01-01&to=2001-01-01&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(exactDateShiftExport, 200,
      "the exact-date CSV still exports all matching shifts after adjacent-date rows exist");
    const exactDateExportIds = [...exactDateShiftExport.body.matchAll(/^"(\d+)",/gm)]
      .map((match) => Number(match[1]));
    assert.equal(exactDateExportIds.length, 105,
      "the exact-date CSV contains all 105 shifts for the selected cashier and no extras");
    assert.ok(!exactDateExportIds.includes(Number(otherCashierSameDateShift.id)),
      "the exact-date CSV excludes another cashier even when the shift falls on the selected date");
    assert.ok(!exactDateExportIds.includes(Number(beforeDateShift.id)),
      "the exact-date CSV excludes the selected cashier's shift from the previous date");
    assert.ok(!exactDateExportIds.includes(Number(afterDateShift.id)),
      "the exact-date CSV excludes the selected cashier's shift from the next date");
    const fromOnlyShiftExport = await request(
      `/cashier-shifts/summary/export?from=2001-01-01&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(fromOnlyShiftExport, 200, "CSV export accepts a start-only cashier date filter");
    const fromOnlyExportIds = [...fromOnlyShiftExport.body.matchAll(/^"(\d+)",/gm)]
      .map((match) => Number(match[1]));
    assert.ok(fromOnlyExportIds.includes(Number(afterDateShift.id)),
      "start-only export includes rows after the selected start date");
    assert.ok(!fromOnlyExportIds.includes(Number(beforeDateShift.id)),
      "start-only export excludes rows before the selected start date");
    assert.equal(fromOnlyExportIds.length, 106,
      "start-only export contains all 105 matching boundary-day rows plus the later sentinel");
    const toOnlyShiftExport = await request(
      `/cashier-shifts/summary/export?to=2001-01-01&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(toOnlyShiftExport, 200, "CSV export accepts an end-only cashier date filter");
    const toOnlyExportIds = [...toOnlyShiftExport.body.matchAll(/^"(\d+)",/gm)]
      .map((match) => Number(match[1]));
    assert.ok(toOnlyExportIds.includes(Number(beforeDateShift.id)),
      "end-only export includes rows before the selected end date");
    assert.ok(!toOnlyExportIds.includes(Number(afterDateShift.id)),
      "end-only export excludes rows after the selected end date");
    assert.equal(toOnlyExportIds.length, 106,
      "end-only export contains all 105 matching boundary-day rows plus the earlier sentinel");
    const assertOneSidedExportMatchesSummary = async ({
      filter,
      exportResponse,
      ids,
      includedBoundaryShift,
      excludedBoundaryShift,
      expectedCashAmount,
      label,
    }) => {
      const filteredSummary = await request(`/cashier-shifts/summary?${filter}`, { token: admin.token });
      await expectStatus(filteredSummary, 200, `${label} summary and export use the same filters`);
      const summary = filteredSummary.body.summary;
      assert.equal(summary.matchedShifts, 106,
        `${label} summary counts the 105 boundary-day shifts and one in-range sentinel`);
      assert.equal(summary.cashTransactionCount, 2,
        `${label} summary excludes transactions from the other cashier and out-of-range date`);
      assert.equal(summary.cashAmount, expectedCashAmount,
        `${label} summary cash total includes only the selected cashier's in-range transactions`);
      assert.equal(ids.length, summary.matchedShifts,
        `${label} CSV row count matches the filtered summary`);
      assert.ok(ids.every((id) => largeMatchingShifts.some((shift) => Number(shift.id) === id)
        || id === Number(includedBoundaryShift.id)),
      `${label} CSV includes all matching cashier shifts and the in-range date sentinel`);
      assert.ok(!ids.includes(Number(excludedBoundaryShift.id)),
        `${label} CSV excludes the selected cashier's shift beyond the date boundary`);
      assert.ok(!ids.includes(Number(otherCashierSameDateShift.id)),
        `${label} CSV excludes the other cashier even though that shift falls on an included date`);
      assert.ok(exportResponse.body.includes(`"TỔNG CỘNG","Số ca phù hợp","${summary.matchedShifts}"`),
        `${label} CSV shift-count footer matches the report summary`);
      assert.ok(exportResponse.body.includes(`"TỔNG CỘNG","Giao dịch tiền mặt","${summary.cashTransactionCount}"`),
        `${label} CSV cash-transaction footer matches the report summary`);
      assert.ok(exportResponse.body.includes(`"TỔNG CỘNG","Tiền mặt thu (VND)","${summary.cashAmount}"`),
        `${label} CSV cash-amount footer matches the report summary`);
    };
    await assertOneSidedExportMatchesSummary({
      filter: `from=2001-01-01&cashierId=${winnerUserId}`,
      exportResponse: fromOnlyShiftExport,
      ids: fromOnlyExportIds,
      includedBoundaryShift: afterDateShift,
      excludedBoundaryShift: beforeDateShift,
      expectedCashAmount: 700,
      label: "start-only",
    });
    await assertOneSidedExportMatchesSummary({
      filter: `to=2001-01-01&cashierId=${winnerUserId}`,
      exportResponse: toOnlyShiftExport,
      ids: toOnlyExportIds,
      includedBoundaryShift: beforeDateShift,
      excludedBoundaryShift: afterDateShift,
      expectedCashAmount: 600,
      label: "end-only",
    });
    const { rows: vietnamMidnightShifts } = await pool.query(
      `INSERT INTO cashier_shifts (
         lot_id,operator_user_id,status,opening_cash,opened_at,closed_at,
         expected_cash,counted_cash,cash_difference
       ) VALUES
         ($1,$2,'closed',0,timestamptz '2001-03-01 23:59:59.999999+07',
          timestamptz '2001-03-02 00:30:00+07',0,0,0),
         ($1,$2,'closed',0,timestamptz '2001-03-02 00:00:00+07',
          timestamptz '2001-03-02 01:00:00+07',0,0,0),
         ($1,$2,'closed',0,timestamptz '2001-03-02 00:00:00.000001+07',
          timestamptz '2001-03-02 01:00:00+07',0,0,0)
       RETURNING id`,
      [lotA, winnerUserId],
    );
    const [beforeVietnamMidnight, atVietnamMidnight, afterVietnamMidnight] = vietnamMidnightShifts
      .map((shift) => Number(shift.id));
    const startAtVietnamMidnight = await request(
      `/cashier-shifts/summary/export?from=2001-03-02&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(startAtVietnamMidnight, 200,
      "start-only export accepts a filter starting at Vietnam-local midnight");
    const startAtMidnightIds = [...startAtVietnamMidnight.body.matchAll(/^"(\d+)",/gm)]
      .map((match) => Number(match[1]));
    assert.ok(startAtMidnightIds.includes(atVietnamMidnight),
      "start-only export includes a shift opened exactly at Vietnam-local midnight");
    assert.ok(startAtMidnightIds.includes(afterVietnamMidnight),
      "start-only export includes a shift opened just after Vietnam-local midnight");
    assert.ok(!startAtMidnightIds.includes(beforeVietnamMidnight),
      "start-only export excludes a shift opened one microsecond before Vietnam-local midnight");
    const endBeforeVietnamMidnight = await request(
      `/cashier-shifts/summary/export?to=2001-03-01&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(endBeforeVietnamMidnight, 200,
      "end-only export accepts the Vietnam-local day immediately before midnight");
    const endBeforeMidnightIds = [...endBeforeVietnamMidnight.body.matchAll(/^"(\d+)",/gm)]
      .map((match) => Number(match[1]));
    assert.ok(endBeforeMidnightIds.includes(beforeVietnamMidnight),
      "end-only export includes a shift opened one microsecond before Vietnam-local midnight");
    assert.ok(!endBeforeMidnightIds.includes(atVietnamMidnight),
      "end-only export excludes a shift opened exactly at the next Vietnam-local midnight");
    assert.ok(!endBeforeMidnightIds.includes(afterVietnamMidnight),
      "end-only export excludes a shift opened just after the next Vietnam-local midnight");
    const { rows: sameTimestampRows } = await pool.query(
      `INSERT INTO cashier_shifts (
         lot_id,operator_user_id,status,opening_cash,opened_at,closed_at,
         expected_cash,counted_cash,cash_difference
       )
       SELECT $1,$2,'open',0,timestamptz '2001-02-01 00:00:00.123456+07',NULL,NULL,NULL,NULL
       FROM generate_series(1,5) RETURNING id`,
      [lotA, winnerUserId],
    );
    const stableFirstPage = await request(
      `/cashier-shifts/summary?limit=2&from=2001-02-01&to=2001-02-01&cashierId=${winnerUserId}`,
      { token: admin.token },
    );
    await expectStatus(stableFirstPage, 200, "summary paging returns the first stable page");
    assert.match(stableFirstPage.body.nextCursor.openedAt, /\.123456Z$/,
      "page cursor preserves PostgreSQL microsecond timestamp precision");
    const firstPageIds = stableFirstPage.body.items.map((shift) => shift.id);
    assert.equal(stableFirstPage.body.pageSummary.returnedShifts, 2);
    const { rows: [insertedBetweenPages] } = await pool.query(
      `INSERT INTO cashier_shifts (
         lot_id,operator_user_id,status,opening_cash,opened_at,closed_at,
         expected_cash,counted_cash,cash_difference
       ) VALUES ($1,$2,'closed',0,timestamptz '2001-02-01 00:00:00.123456+07',NULL,10,5,-5)
       RETURNING id`,
      [lotA, winnerUserId],
    );
    const mutationTargetId = sameTimestampRows.map((row) => Number(row.id))
      .sort((left, right) => right - left)[2];
    const mutationSessionId = await makeSession(lotA, "cashier-snapshot-mutation", "completed");
    await pool.query(
      `UPDATE cashier_shifts
       SET status='closed',closed_at=now(),expected_cash=15,counted_cash=10,cash_difference=-5
       WHERE id=$1`,
      [mutationTargetId],
    );
    await pool.query(
      `INSERT INTO transactions (session_id,lot_id,partner_id,operator_shift_id,amount,payment_method,status)
       SELECT $1,$2,partner_id,$3,15,'cash','succeeded'
       FROM transactions WHERE id=$4`,
      [mutationSessionId, lotA, mutationTargetId, confirmedCashPayment.transactionId],
    );
    const cursorParams = new URLSearchParams({
      limit: "2", from: "2001-02-01", to: "2001-02-01",
      cashierId: String(winnerUserId),
      beforeAt: stableFirstPage.body.nextCursor.openedAt,
      beforeId: String(stableFirstPage.body.nextCursor.id),
      snapshotAt: stableFirstPage.body.nextCursor.snapshotAt,
    });
    const stableSecondPage = await request(`/cashier-shifts/summary?${cursorParams}`, { token: admin.token });
    await expectStatus(stableSecondPage, 200, "the next page accepts the full-precision cursor");
    const secondPageIds = stableSecondPage.body.items.map((shift) => shift.id);
    assert.equal(secondPageIds.length, 2);
    assert.equal(secondPageIds.some((id) => firstPageIds.includes(id)), false, "keyset paging never repeats rows after a new same-time shift is inserted");
    assert.equal(secondPageIds.includes(Number(insertedBetweenPages.id)), false, "a newer same-time insertion cannot shift rows across the cursor boundary");
    assert.deepEqual([...firstPageIds, ...secondPageIds], [
      ...sameTimestampRows.map((row) => Number(row.id)).sort((left, right) => right - left).slice(0, 2),
      ...sameTimestampRows.map((row) => Number(row.id)).sort((left, right) => right - left).slice(2, 4),
    ], "the id tie-breaker preserves every original same-timestamp row exactly once");
    assert.equal(stableSecondPage.body.pageSummary.cashDifference, 0,
      "page two totals reflect the original open-shift snapshot");
    const snapshotMutationTarget = stableSecondPage.body.items.find((shift) => shift.id === mutationTargetId);
    assert.equal(snapshotMutationTarget.status, "open",
      "a shift closed after page one remains open in the report snapshot");
    assert.equal(snapshotMutationTarget.cashDifference, null);
    assert.equal(snapshotMutationTarget.cashTransactionCount, 0,
      "a cash transaction added after page one does not change the snapshot row");
    assert.equal(stableSecondPage.body.summary.matchedShifts, 5,
      "global matched totals remain fixed despite a new matching shift");
    assert.equal(stableSecondPage.body.summary.cashTransactionCount, 0,
      "global cash totals exclude transactions added after page one");
    assert.ok(stableSecondPage.body.nextCursor, "a third page is available for the remaining original shift");
    const finalCursorParams = new URLSearchParams({
      limit: "2", from: "2001-02-01", to: "2001-02-01",
      cashierId: String(winnerUserId),
      beforeAt: stableSecondPage.body.nextCursor.openedAt,
      beforeId: String(stableSecondPage.body.nextCursor.id),
      snapshotAt: stableSecondPage.body.nextCursor.snapshotAt,
    });
    const stableFinalPage = await request(`/cashier-shifts/summary?${finalCursorParams}`, { token: admin.token });
    await expectStatus(stableFinalPage, 200, "the last page remains available after concurrent inserts");
    assert.equal(stableFinalPage.body.hasMore, false, "the final page explicitly reports no older matches");
    assert.deepEqual(stableFinalPage.body.items.map((shift) => shift.id), [
      ...sameTimestampRows.map((row) => Number(row.id)).sort((left, right) => right - left).slice(4),
    ]);
    assert.equal(stableFinalPage.body.nextCursor, null, "the final page reports that no older shifts remain");
    await expectStatus(
      await request(`/cashier-shifts/summary?lotId=${lotB}&from=${winnerVietnamDate}&cashierId=${winnerUserId}`, { token: admin.token }),
      403,
      "date and cashier filters cannot expand the summary beyond the assigned lot",
    );
    await expectStatus(await request("/cashier-shifts/history", { token: admin.token }), 403, "site admin cannot read operator shift history");
    await expectStatus(await request("/cashier-shifts/open", { method: "POST", token: admin.token, body: { openingCash: 10 } }), 403,
      "site admin cannot open an operator shift");
    const cashAudit = await pool.query(
      "SELECT action FROM api_audit_logs WHERE actor_user_id=$1 AND resource='cashier_shift' AND resource_id=$2",
      [winnerUserId, String(winnerShift.id)],
    );
    assert.deepEqual(cashAudit.rows.map((row) => row.action).sort(), ["cashier_shift.closed", "cashier_shift.opened"]);
    await expectStatus(await request(`/transactions/${scoped.transactionB}/evidence`, { token: staff.token }), 403, "transaction evidence cannot cross site scope");
    await pool.query("UPDATE parking_lots SET payment_mode=$1 WHERE id=$2", [lotBeforeShiftTest.payment_mode, lotA]);

    const { rows: [emptySession] } = await pool.query(
      `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,status)
       VALUES ($1,'car',$2,'completed') RETURNING id`,
      [`EMPTY${suffix}`, lotA],
    );
    const { rows: [emptyEvidenceTransaction] } = await pool.query(
      `INSERT INTO transactions (session_id,lot_id,partner_id,amount,payment_method,status)
       VALUES ($1,$2,$3,5,'cash','succeeded') RETURNING id`,
      [emptySession.id, lotA, partnerA],
    );
    const emptyEvidence = await request(`/transactions/${emptyEvidenceTransaction.id}/evidence`, { token: staff.token });
    await expectStatus(emptyEvidence, 200, "a session without images still returns transaction evidence");
    assert.equal(emptyEvidence.body.session.id, emptySession.id);
    assert.deepEqual(emptyEvidence.body.anprEvents, []);
    const staffTransactions = await request("/transactions/search?page=1&pageSize=50", { token: staff.token });
    await expectStatus(staffTransactions, 200, "staff may read recent transactions in the assigned site");
    assert.ok(staffTransactions.body.items.every((row) => row.lotId === lotA), "staff transaction search leaked another site");
    assert.ok(staffTransactions.body.items.some((row) => row.id === scoped.transactionA), "staff transaction search omitted the assigned site's transaction");
    await expectStatus(await request(`/transactions/search?lotId=${lotB}`, { token: staff.token }), 403, "staff cannot request another site's transactions");
    await expectStatus(await request("/transactions", {
      method: "POST", token: staff.token, body: { lotId: lotA, partnerId: partnerA },
    }), 403, "staff cannot create transactions");
    await expectStatus(await request(`/transactions/${scoped.transactionA}`, {
      method: "PATCH", token: staff.token, body: { amount: 0 },
    }), 403, "staff cannot update transactions");
    await expectStatus(await request("/tickets/monthly/import-preview", {
      method: "POST", token: staff.token, body: { rows: [{
        rowNumber: 2, plateNumber: "TEST-IMPORT", vehicleType: "car", ownerName: "Staff",
        ownerPhone: "", cardNumber: "", rfid: "", startsAt: "2026-10-10",
        expiresAt: "2027-10-10", zone: "", monthlyFee: "1000",
      }] },
    }), 403, "staff cannot import monthly passes");
    await expectStatus(await request("/tickets/monthly/import-history", { token: staff.token }), 403, "staff cannot read monthly pass import history");
    const lookupPlate = `SAFE${suffix.slice(0, 8).toUpperCase()}`;
    const { rows: [lookupPass] } = await pool.query(
      `INSERT INTO tickets (ticket_number,lot_id,partner_id,plate_number,vehicle_type,ticket_type,status,
        payment_status,payment_method,fee_amount,owner_name,owner_phone,card_number,rfid,starts_at,expires_at,membership_status)
       VALUES ($1,$2,$3,$4,'car','monthly','active','paid','cash',1000,'Private owner','0900000000',$5,$6,'2020-01-01','2099-01-01','active')
       RETURNING id`,
      [`SAFE-${suffix}`, lotA, partnerA, lookupPlate, `LOOKUP-CARD-${suffix}`, `LOOKUP-RFID-${suffix}`],
    );
    const accessResult = await request(`/tickets/access-lookup?q=${lookupPlate}`, { token: staff.token });
    await expectStatus(accessResult, 200, "staff safe monthly-pass access lookup");
    assert.equal(accessResult.body.length, 1);
    assert.equal(accessResult.body[0].allowed, true);
    assert.equal(accessResult.body[0].plateNumber, lookupPlate);
    for (const privateField of ["ownerName", "ownerPhone", "paymentStatus", "paymentMethod", "feeAmount", "monthlyFee", "notes"]) {
      assert.equal(Object.hasOwn(accessResult.body[0], privateField), false, `access lookup leaked ${privateField}`);
    }
    const staffTicketList = await request("/tickets", { token: staff.token });
    await expectStatus(staffTicketList, 200, "staff ticket list uses restricted projection");
    assert.ok(staffTicketList.body.every((row) => !Object.hasOwn(row, "ownerName") && !Object.hasOwn(row, "paymentStatus")));
    const staffTicketDetail = await request(`/tickets/${lookupPass.id}`, { token: staff.token });
    await expectStatus(staffTicketDetail, 200, "staff ticket detail uses restricted projection");
    assert.equal(Object.hasOwn(staffTicketDetail.body, "ownerPhone"), false);
    const staffTicketStats = await request("/tickets/stats", { token: staff.token });
    await expectStatus(staffTicketStats, 200, "staff ticket summary omits payment totals");
    assert.equal(Object.hasOwn(staffTicketStats.body, "totalRevenue"), false);
    await expectStatus(await request("/payment-orders/2147483647", { token: staff.token }), 404, "staff may read scoped payment orders");
    await expectStatus(await request("/payment-orders/2147483647/refresh", { token: staff.token }), 404, "staff may request a provider status refresh");
    const staffLots = await request("/parking-lots", { token: staff.token });
    await expectStatus(staffLots, 200, "staff lot list");
    assert.ok(staffLots.body.every((lot) => lot.id === lotA), "staff list leaked another site");
    await expectStatus(await request(`/parking-lots/${lotA}`, { token: staff.token }), 200, "staff own lot");
    await expectStatus(await request(`/parking-lots/${lotB}`, { token: staff.token }), 403, "staff other lot");
    await expectStatus(await request(`/dashboard/parking-lot/${lotA}`, { token: staff.token }), 403, "staff dashboard API");
    await expectStatus(await request("/partners", { token: staff.token }), 403, "staff partner API");
    await expectStatus(await request("/parking-sessions", {
      method: "POST", token: staff.token, body: { lotId: lotB, plateNumber: `TEST-${suffix}`, vehicleType: "car" },
    }), 403, "staff session in other lot");
    await auditContains(staff.userId, ["GET", "POST"]);
  });

  await t.test("lot admin cannot cross site scope for transactions, tickets, staff, or pricing", async () => {
    const user = await login("lot_admin");
    const moduleSettingsAdminToken = await makeSessionToken(superAdminId);
    const originalAccess = await request("/tickets/portal-access", { token: moduleSettingsAdminToken });
    await expectStatus(originalAccess, 200, "Super Admin reads the current portal module settings");
    const originalLotRow = originalAccess.body.find((entry) => entry.role === "lot_admin");
    const originalLotAccess = originalLotRow?.enabled === true;
    await pool.query("DELETE FROM vehicle_card_portal_access WHERE role='technical_admin'");
    const missingModuleAccess = await request("/tickets/portal-access", { token: moduleSettingsAdminToken });
    await expectStatus(missingModuleAccess, 200, "Super Admin reads default module access after a role row is removed");
    const missingTechnicalAdmin = missingModuleAccess.body.find((entry) => entry.role === "technical_admin");
    assert.equal(missingTechnicalAdmin.enabled, false);
    assert.equal(missingTechnicalAdmin.updatedAt, null);
    const defaultDenyModuleSave = await request("/tickets/portal-access", {
      method: "PUT", token: moduleSettingsAdminToken,
      body: { access: [{ ...missingTechnicalAdmin, enabled: false }] },
    });
    await expectStatus(defaultDenyModuleSave, 200, "saving implicit Card & Pass deny access does not create a row");
    assert.equal(
      defaultDenyModuleSave.body.access.find((entry) => entry.role === "technical_admin").updatedAt,
      null,
    );
    const { rows: [defaultDenyModuleRows] } = await pool.query(
      "SELECT count(*)::int AS count FROM vehicle_card_portal_access WHERE role='technical_admin'",
    );
    assert.equal(defaultDenyModuleRows.count, 0, "implicit default-deny module access remains absent");
    await pool.query(
      `INSERT INTO vehicle_card_portal_access (role, enabled) VALUES ('technical_admin', true)
       ON CONFLICT (role) DO UPDATE SET enabled=true`,
    );
    const originalStaffRow = originalAccess.body.find((entry) => entry.role === "staff");
    const unchangedStaffSave = await request("/tickets/portal-access", {
      method: "PUT", token: moduleSettingsAdminToken,
      body: { access: [{ ...originalStaffRow, enabled: originalStaffRow.enabled }] },
    });
    await expectStatus(unchangedStaffSave, 200, "saving unchanged staff access succeeds");
    assert.equal(
      unchangedStaffSave.body.access.find((entry) => entry.role === "staff").updatedAt,
      originalStaffRow.updatedAt,
      "unchanged staff permissions keep their version",
    );
    assert.equal(
      unchangedStaffSave.body.access.find((entry) => entry.role === "lot_admin").updatedAt,
      originalLotRow.updatedAt,
      "saving staff permissions leaves the lot-admin draft version unchanged",
    );
    const unchangedLotSave = await request("/tickets/portal-access", {
      method: "PUT", token: moduleSettingsAdminToken,
      body: { access: [{ ...originalLotRow, enabled: originalLotAccess }] },
    });
    await expectStatus(unchangedLotSave, 200, "unchanged lot-admin access preserves the loaded draft version");
    assert.equal(
      unchangedLotSave.body.access.find((entry) => entry.role === "lot_admin").updatedAt,
      originalLotRow.updatedAt,
    );
    const changedLotSave = await request("/tickets/portal-access", {
      method: "PUT", token: moduleSettingsAdminToken,
      body: { access: [{ ...originalLotRow, enabled: !originalLotAccess }] },
    });
    await expectStatus(changedLotSave, 200, "a changed lot-admin draft still saves after a no-op save");
    const staleLotSave = await request("/tickets/portal-access", {
      method: "PUT", token: moduleSettingsAdminToken,
      body: { access: [{ ...originalLotRow, enabled: originalLotAccess }] },
    });
    await expectStatus(staleLotSave, 409, "a draft based on a version before a real change receives 409");
    assert.deepEqual(staleLotSave.body.current, changedLotSave.body.access,
      "Card & Pass conflict returns the latest permissions and versions");
    const racedLotRow = changedLotSave.body.access.find((entry) => entry.role === "lot_admin");
    const explicitCardChange = await request("/tickets/portal-access", {
      method: "PUT", token: moduleSettingsAdminToken,
      body: { access: [{ ...racedLotRow, enabled: !racedLotRow.enabled }] },
    });
    await expectStatus(explicitCardChange, 200, "Super Admin can explicitly change Card & Pass access after resolving a conflict");
    const cardHistory = await request("/tickets/portal-access/history", { token: moduleSettingsAdminToken });
    await expectStatus(cardHistory, 200, "Super Admin can read Card & Pass portal permission history");
    assert.ok(cardHistory.body.items.some((event) => event.actor?.id === superAdminId
      && event.changes.some((change) => change.role === "lot_admin" && change.before.enabled !== change.after.enabled)),
    "Card & Pass history records the administrator and role before/after values");
    const exportActorId = await makeUser(
      "super_admin", null, null, `http-access-export-${suffix}@example.invalid`,
    );
    await pool.query(
      "UPDATE users SET name=$2,email=$3 WHERE id=$1",
      [exportActorId, '=HYPERLINK("https://evil.test","Admin")', `+formula-${suffix}@example.invalid`],
    );
    await pool.query(
      `INSERT INTO api_audit_logs (actor_user_id,action,resource,resource_id,outcome,ip_address)
       VALUES ($1,'portal_access.card_pass_changed','portal_access','card_pass',$2,'127.0.0.1'),
              ($1,'portal_access.parking360_changed','portal_access','parking_360',$3,'127.0.0.1')`,
      [
        exportActorId,
        JSON.stringify([{ role: "lot_admin", before: { enabled: false }, after: { enabled: true } }]),
        JSON.stringify([{
          role: "lot_admin",
          before: { canView: false, canDownload: false },
          after: { canView: true, canDownload: false },
        }]),
      ],
    );
    const accessHistoryCsvResponse = await fetch(new URL("/api/tickets/portal-access/history.csv", baseUrl), {
      headers: { Authorization: `Bearer ${moduleSettingsAdminToken}` },
    });
    const accessHistoryCsv = Buffer.from(await accessHistoryCsvResponse.arrayBuffer()).toString("utf8");
    assert.equal(accessHistoryCsvResponse.status, 200,
      `Super Admin downloads portal permission history as CSV; response=${accessHistoryCsv}`);
    assert.match(accessHistoryCsvResponse.headers.get("content-type") ?? "", /text\/csv/);
    assert.match(accessHistoryCsvResponse.headers.get("content-disposition") ?? "", /portal-access-history\.csv/);
    assert.ok(accessHistoryCsv.startsWith("\uFEFF"), "portal access CSV includes a UTF-8 BOM");
    assert.ok(accessHistoryCsv.startsWith('\uFEFF"actor","actor_email","time","role","module","before","after"'),
      "portal access CSV includes the audit fields shown in the on-screen history");
    assert.ok(accessHistoryCsv.includes('"Site Admin"'));
    assert.ok(accessHistoryCsv.includes('"Card & Pass"'));
    assert.ok(accessHistoryCsv.includes('"Parking 360 Data Export"'));
    assert.ok(accessHistoryCsv.includes('"Tắt"') && accessHistoryCsv.includes('"Bật"'));
    assert.ok(accessHistoryCsv.includes('"Xem: Tắt; Tải: Tắt"'));
    assert.ok(accessHistoryCsv.includes('"Xem: Bật; Tải: Tắt"'));
    assert.ok(accessHistoryCsv.includes("\"'=HYPERLINK("),
      "formula-leading actor names are prefixed before CSV quoting");
    assert.ok(accessHistoryCsv.includes(`"'+formula-${suffix}@example.invalid"`),
      "formula-leading actor email values are prefixed before CSV quoting");
    const filteredAccessHistoryCsv = await request(
      "/tickets/portal-access/history.csv?module=card_pass&role=lot_admin",
      { token: moduleSettingsAdminToken },
    );
    await expectStatus(filteredAccessHistoryCsv, 200, "CSV export follows the selected module and role filters");
    assert.ok(filteredAccessHistoryCsv.body.includes('"Card & Pass"'));
    assert.equal(filteredAccessHistoryCsv.body.includes('"Parking 360 Data Export"'), false);
    await expectStatus(await request("/tickets/portal-access/history.csv?module=unknown", {
      token: moduleSettingsAdminToken,
    }), 400, "CSV export rejects invalid module filters");
    await expectStatus(await request("/tickets/portal-access/history.csv", { token: user.token }), 403,
      "Site Admin cannot download portal permission history");
    const cardHistoryDay = cardHistory.body.items[0].createdAt.slice(0, 10);
    const filteredCardHistory = await request(
      `/tickets/portal-access/history?role=lot_admin&fromDate=${cardHistoryDay}&toDate=${cardHistoryDay}`,
      { token: moduleSettingsAdminToken },
    );
    await expectStatus(filteredCardHistory, 200, "Card & Pass history supports role and date filters");
    assert.ok(filteredCardHistory.body.items.length > 0);
    assert.ok(filteredCardHistory.body.items.every((event) => event.changes.every((change) => change.role === "lot_admin")),
      "Card & Pass role filter returns only matching role changes");
    assert.deepEqual(await request("/tickets/portal-access/history?toDate=2026-02-31", { token: moduleSettingsAdminToken })
      .then(({ status }) => status), 400, "Card & Pass history rejects impossible date filters");
    const cardBoundaryIds = [];
    for (const timestamp of [
      "2026-02-09T16:59:59.999Z",
      "2026-02-09T17:00:00.000Z",
      "2026-02-10T16:59:59.999Z",
      "2026-02-10T17:00:00.000Z",
    ]) {
      const { rows: [row] } = await pool.query(
        `INSERT INTO api_audit_logs (actor_user_id,action,resource,resource_id,outcome,created_at)
         VALUES ($1,'portal_access.card_pass_changed','portal_access','card_pass',$2,$3::timestamptz) RETURNING id`,
        [superAdminId, JSON.stringify([{ role: "lot_admin", before: { enabled: false }, after: { enabled: true } }]), timestamp],
      );
      cardBoundaryIds.push(row.id);
    }
    const cardBoundaryResult = await request(
      "/tickets/portal-access/history?role=lot_admin&fromDate=2026-02-10&toDate=2026-02-10",
      { token: moduleSettingsAdminToken },
    );
    await expectStatus(cardBoundaryResult, 200, "Card & Pass date range uses complete Vietnam calendar days");
    assert.deepEqual(new Set(cardBoundaryResult.body.items.map((event) => event.id)),
      new Set(cardBoundaryIds.slice(1, 3)),
      "Card & Pass includes local-day start/end and excludes adjacent-day boundary events");
    for (const daysAgo of [3, 4]) {
      await pool.query(
        `INSERT INTO api_audit_logs (actor_user_id,action,resource,resource_id,outcome,created_at)
         VALUES ($1,'portal_access.card_pass_changed','portal_access','card_pass',$2,now()-($3::int * interval '1 day'))`,
        [superAdminId, JSON.stringify([{ role: "lot_admin", before: { enabled: false }, after: { enabled: true } }]), daysAgo],
      );
    }
    const firstCardPage = await request("/tickets/portal-access/history?role=lot_admin&limit=1", { token: moduleSettingsAdminToken });
    await expectStatus(firstCardPage, 200, "Card & Pass history returns a cursor for older results");
    assert.equal(firstCardPage.body.items.length, 1);
    assert.ok(firstCardPage.body.nextCursor);
    const { rows: [newCardAudit] } = await pool.query(
      `INSERT INTO api_audit_logs (actor_user_id,action,resource,resource_id,outcome,created_at)
       VALUES ($1,'portal_access.card_pass_changed','portal_access','card_pass',$2,now()+interval '1 day') RETURNING id`,
      [superAdminId, JSON.stringify([{ role: "lot_admin", before: { enabled: false }, after: { enabled: true } }])],
    );
    const secondCardPage = await request(
      `/tickets/portal-access/history?role=lot_admin&limit=1&cursor=${encodeURIComponent(firstCardPage.body.nextCursor)}`,
      { token: moduleSettingsAdminToken },
    );
    await expectStatus(secondCardPage, 200, "Card & Pass cursor page remains stable after a newer event arrives");
    assert.equal(secondCardPage.body.items.length, 1);
    assert.notEqual(secondCardPage.body.items[0].id, firstCardPage.body.items[0].id);
    assert.notEqual(secondCardPage.body.items[0].id, newCardAudit.id);
    await expectStatus(await request("/tickets/portal-access/history", { token: user.token }), 403,
      "Site Admin cannot read portal permission history");
    const cardAuditCountBeforeNoOp = (await pool.query(
      "SELECT count(*)::int AS count FROM api_audit_logs WHERE action='portal_access.card_pass_changed'",
    )).rows[0].count;
    await expectStatus(await request("/tickets/portal-access", {
      method: "PUT", token: moduleSettingsAdminToken, body: { access: explicitCardChange.body.access },
    }), 200, "Card & Pass accepts an unchanged save");
    const cardAuditCountAfterNoOp = (await pool.query(
      "SELECT count(*)::int AS count FROM api_audit_logs WHERE action='portal_access.card_pass_changed'",
    )).rows[0].count;
    assert.equal(cardAuditCountAfterNoOp, cardAuditCountBeforeNoOp,
      "unchanged Card & Pass saves must not create misleading audit events");
    try {
      const latestLotAccess = (await request("/tickets/portal-access", { token: moduleSettingsAdminToken })).body
        .find((entry) => entry.role === "lot_admin");
      await expectStatus(await request("/tickets/portal-access", {
        method: "PUT", token: moduleSettingsAdminToken, body: { access: [{ ...latestLotAccess, enabled: false }] },
      }), 200, "Super Admin disables Card & Pass for Site Admin");
      const disabledAccess = await request("/tickets/portal-access/me", { token: user.token });
      await expectStatus(disabledAccess, 200, "Site Admin can read its module access state");
      assert.deepEqual(disabledAccess.body, { enabled: false });
      await expectStatus(await request("/tickets/monthly", { token: user.token }), 403,
        "direct monthly-pass API calls are blocked when the module is disabled");
      await expectStatus(await request("/tickets/card-pass/policies", { token: user.token }), 403,
        "direct card-pass catalog API calls are blocked when the module is disabled");
      await expectStatus(await request("/tickets/access-history", { token: user.token }), 403,
        "direct card-pass history API calls are blocked when the module is disabled");
      await expectStatus(await request("/tickets/card-pass/policies", { token: moduleSettingsAdminToken }), 200,
        "Super Admin access remains available while Site Admin's module is disabled");

      const currentLotAccess = (await request("/tickets/portal-access", { token: moduleSettingsAdminToken })).body
        .find((entry) => entry.role === "lot_admin");
      await expectStatus(await request("/tickets/portal-access", {
        method: "PUT", token: moduleSettingsAdminToken, body: { access: [{ ...currentLotAccess, enabled: true }] },
      }), 200, "Super Admin re-enables Card & Pass for Site Admin");
      await expectStatus(await request("/tickets/monthly", { token: user.token }), 200,
        "monthly-pass API access returns after the module is enabled");
    } finally {
      const currentLotAccess = (await request("/tickets/portal-access", { token: moduleSettingsAdminToken })).body
        .find((entry) => entry.role === "lot_admin");
      await request("/tickets/portal-access", {
        method: "PUT", token: moduleSettingsAdminToken,
        body: { access: [{ ...currentLotAccess, enabled: originalLotAccess }] },
      });
    }
    const filterPreferencesPath = "/tickets/registration-requests/notification-filters";
    const defaultFilters = { read: "all", fromDate: "", toDate: "" };
    const initialFilters = await request(filterPreferencesPath, { token: user.token });
    await expectStatus(initialFilters, 200, "Site Admin loads default notification filters");
    assert.deepEqual(initialFilters.body, defaultFilters);
    const savedFilters = { read: "unread", fromDate: "2026-10-17", toDate: "2026-10-21" };
    const updatedFilters = await request(filterPreferencesPath, { method: "PUT", token: user.token, body: savedFilters });
    await expectStatus(updatedFilters, 200, "Site Admin saves notification filters");
    assert.deepEqual(updatedFilters.body, savedFilters);
    assert.deepEqual((await request(filterPreferencesPath, { token: user.token })).body, savedFilters,
      "the preference should persist when fetched again");
    const secondDeviceToken = await makeSessionToken(user.userId);
    assert.deepEqual((await request(filterPreferencesPath, { token: secondDeviceToken })).body, savedFilters,
      "a second signed-in device for the same account should restore the same filters");
    const secondLotAdminId = await makeUser(
      "lot_admin", partnerA, lotA, `http-access-lot-admin-filter-${suffix}@example.invalid`,
    );
    const secondLotAdminToken = await makeSessionToken(secondLotAdminId);
    assert.deepEqual((await request(filterPreferencesPath, { token: secondLotAdminToken })).body, defaultFilters,
      "another Site Admin must not inherit the first user's filters");
    const secondUserFilters = { read: "read", fromDate: null, toDate: "2026-10-31" };
    await expectStatus(await request(filterPreferencesPath, {
      method: "PUT", token: secondLotAdminToken, body: secondUserFilters,
    }), 200, "another Site Admin saves an independent preference");
    assert.deepEqual((await request(filterPreferencesPath, { token: user.token })).body, savedFilters,
      "saving another user's filters must not overwrite the first user's preference");
    await expectStatus(await request(filterPreferencesPath, {
      method: "PUT", token: user.token, body: { ...savedFilters, fromDate: "2026-02-31" },
    }), 400, "invalid calendar dates are rejected");
    await expectStatus(await request(filterPreferencesPath, { token: await makeSessionToken(partnerAdminUserId) }),
      403, "Partner Admin cannot read Site Admin notification preferences");

    const transactions = await request("/transactions", { token: user.token });
    await expectStatus(transactions, 200, "site transaction list");
    assert.ok(transactions.body.every((row) => row.lotId === lotA), "transactions leaked another site");
    await expectStatus(await request(`/transactions/${scoped.transactionB}`, { token: user.token }), 403, "other site transaction");
    await expectStatus(await request(`/transactions/${scoped.transactionB}`, { method: "POST", token: user.token, body: { lotId: lotB } }), 403, "POST other site transaction");
    await expectStatus(await request(`/transactions/${scoped.transactionB}`, { method: "PATCH", token: user.token, body: { lotId: lotB } }), 403, "PATCH other site transaction");
    await expectStatus(await request(`/transactions/${scoped.transactionB}`, { method: "DELETE", token: user.token }), 403, "DELETE other site transaction");

    const tickets = await request("/tickets", { token: user.token });
    await expectStatus(tickets, 200, "site ticket list");
    assert.ok(tickets.body.every((row) => row.lotId === lotA), "tickets leaked another site");
    const passInput = {
      plateNumber: `HP${suffix.slice(0, 10).toUpperCase()}01`,
      vehicleType: "car",
      ownerName: "Integration Pass",
      ownerPhone: "0900000000",
      cardNumber: `CARD-${suffix}`,
      rfid: `RFID-${suffix}`,
      zone: "A",
      monthlyFee: 1250000,
      startsAt: new Date().toISOString().slice(0, 10),
      months: 1,
    };
    const createdPass = await request("/tickets/monthly", { method: "POST", token: user.token, body: passInput });
    await expectStatus(createdPass, 201, "issue monthly pass");
    assert.equal(createdPass.body.businessType, "monthly", "monthly pass records must be explicitly classified as monthly");
    assert.equal(createdPass.body.plateNumber, passInput.plateNumber);
    assert.equal(createdPass.body.membershipStatus, "active");
    assert.equal(createdPass.body.paymentStatus, "pending", "the system must not pretend a payment was received");
    const passId = createdPass.body.id;
    const superAdminToken = await makeSessionToken(superAdminId);
    const privateVehiclePlate = `PRIVATE-${suffix}`;
    const privateVehicleOwner = `PRIVATE-OWNER-${suffix}`;
    const privateVehiclePhone = `0976${suffix.slice(0, 6)}`;
    await pool.query(
      `INSERT INTO vehicles (plate_number,vehicle_type,owner_name,owner_phone)
       VALUES ($1,'car',$2,$3)`,
      [privateVehiclePlate, privateVehicleOwner, privateVehiclePhone],
    );
    const restrictedVehicle = await request(`/vehicles/${privateVehiclePlate}`, { token: superAdminToken });
    await expectStatus(restrictedVehicle, 200, "Super Admin can inspect vehicle records without receiving owner data");
    assert.equal(Object.hasOwn(restrictedVehicle.body, "ownerName"), false);
    assert.equal(Object.hasOwn(restrictedVehicle.body, "ownerPhone"), false);
    const hiddenOwnerSearch = await request(`/vehicles?search=${encodeURIComponent(privateVehicleOwner)}`, { token: superAdminToken });
    await expectStatus(hiddenOwnerSearch, 200, "owner-name search is unavailable without owner-data access");
    assert.ok(!hiddenOwnerSearch.body.some((vehicle) => vehicle.plateNumber === privateVehiclePlate));
    const restrictedNetworkPasses = await request(
      `/tickets/monthly/network?q=${encodeURIComponent(passInput.plateNumber)}&page=1&pageSize=10&status=active&vehicleType=car&lotId=${lotA}&partnerId=${partnerA}`,
      { token: superAdminToken },
    );
    await expectStatus(restrictedNetworkPasses, 200, "Super Admin can browse the pass registry without sensitive-data access");
    assert.equal(restrictedNetworkPasses.body.sensitiveAccess.ownerData, false);
    assert.equal(restrictedNetworkPasses.body.sensitiveAccess.paymentData, false);
    assert.equal(Object.hasOwn(restrictedNetworkPasses.body.items[0], "ownerName"), false);
    assert.equal(Object.hasOwn(restrictedNetworkPasses.body.items[0], "ownerPhone"), false);
    assert.equal(Object.hasOwn(restrictedNetworkPasses.body.items[0], "monthlyFee"), false);
    assert.equal(Object.hasOwn(restrictedNetworkPasses.body.items[0], "paymentStatus"), false);
    assert.equal(Object.hasOwn(restrictedNetworkPasses.body.summary, "paymentPending"), false);
    const partnerPassOverview = await request(
      `/tickets/monthly/network?q=${encodeURIComponent(passInput.plateNumber)}&page=1&pageSize=10`,
      { token: await makeSessionToken(partnerAdminUserId) },
    );
    await expectStatus(partnerPassOverview, 200, "Partner Admin can view assigned-lot Card & Pass aggregates");
    assert.ok(partnerPassOverview.body.summary.total >= partnerPassOverview.body.items.length,
      "Partner summary counts all assigned passes, while the table honors its search filter");
    assert.equal(partnerPassOverview.body.items[0].partnerId, partnerA);
    assert.ok(partnerPassOverview.body.lots.every((lot) => lot.id === lotA || lot.id === lotA2),
      "Partner Card & Pass overview must not return another partner's parking lots");
    for (const field of ["ownerName", "ownerPhone", "cardNumber", "rfid", "monthlyFee", "paymentStatus"]) {
      assert.equal(Object.hasOwn(partnerPassOverview.body.items[0], field), false,
        `Partner Card & Pass overview must omit ${field}`);
    }
    await expectStatus(await request(`/tickets/monthly/network?partnerId=${partnerB}`, {
      token: await makeSessionToken(partnerAdminUserId),
    }), 403, "Partner Admin cannot filter the Card & Pass registry to another partner");
    const permissionList = await request("/tickets/sensitive-access", { token: superAdminToken });
    await expectStatus(permissionList, 200, "Super Admin can review account-specific sensitive-data permissions");
    const selfPermission = permissionList.body.find((entry) => entry.id === superAdminId);
    assert.deepEqual({ ownerData: selfPermission.ownerData, paymentData: selfPermission.paymentData }, { ownerData: false, paymentData: false });
    const historyBeforeWrites = await request("/tickets/sensitive-access/history", { token: superAdminToken });
    await expectStatus(historyBeforeWrites, 200, "Super Admin can review sensitive-data permission history");
    const knownHistoryIds = new Set(historyBeforeWrites.body.map((entry) => entry.id));
    const noOpPermissionSave = await request(`/tickets/sensitive-access/${superAdminId}`, {
      method: "PUT", token: superAdminToken, body: {
        ownerData: false, paymentData: false, expectedUpdatedAt: selfPermission.updatedAt,
      },
    });
    await expectStatus(noOpPermissionSave, 200, "unchanged sensitive-data permissions can be saved without creating a change event");
    const invalidPermissionSave = await request(`/tickets/sensitive-access/${superAdminId}`, {
      method: "PUT", token: superAdminToken, body: {
        ownerData: true, paymentData: "yes", expectedUpdatedAt: noOpPermissionSave.body.updatedAt,
      },
    });
    await expectStatus(invalidPermissionSave, 400, "invalid sensitive-data permission changes are rejected");
    const unchangedHistory = await request("/tickets/sensitive-access/history", { token: superAdminToken });
    await expectStatus(unchangedHistory, 200, "Super Admin can reload sensitive-data permission history");
    assert.deepEqual(unchangedHistory.body.map((entry) => entry.id), [...knownHistoryIds],
      "no-op and rejected permission saves must not create audit history");
    await expectStatus(await request("/tickets/sensitive-access/history", { token: user.token }), 403,
      "site admins cannot review sensitive-data permission history");
    await expectStatus(await request(
      `/tickets/monthly/network?q=${encodeURIComponent(passInput.plateNumber)}&paymentStatus=pending`,
      { token: superAdminToken },
    ), 403, "payment filter requires specific payment-data access");
    await expectStatus(await request("/tickets/sensitive-access", { token: user.token }), 403, "site admin cannot manage sensitive-data access");
    await expectStatus(await request(`/tickets/sensitive-access/${superAdminId}`, {
      method: "PUT", token: user.token, body: { ownerData: true, paymentData: true },
    }), 403, "site admin cannot grant sensitive-data access");
    const simultaneousOwnerGrants = await Promise.all([1, 2].map(() => request(`/tickets/sensitive-access/${superAdminId}`, {
      method: "PUT", token: superAdminToken, body: {
        ownerData: true, paymentData: false, expectedUpdatedAt: noOpPermissionSave.body.updatedAt,
      },
    })));
    const ownerGrant = simultaneousOwnerGrants.find((result) => result.status === 200);
    const staleGrant = simultaneousOwnerGrants.find((result) => result.status === 409);
    assert.ok(ownerGrant, "one concurrent permission update should commit");
    assert.ok(staleGrant, "the competing update using the older version should be rejected");
    await expectStatus(ownerGrant, 200, "Super Admin can grant owner-data access separately");
    await expectStatus(staleGrant, 409, "a concurrent Super Admin permission draft is rejected as stale");
    assert.deepEqual(staleGrant.body.current, {
      ownerData: true, paymentData: false, updatedAt: ownerGrant.body.updatedAt,
    }, "a stale update returns the authoritative permission state");
    const grantedVehicle = await request(`/vehicles/${privateVehiclePlate}`, { token: superAdminToken });
    await expectStatus(grantedVehicle, 200, "owner-data permission also applies to vehicle details");
    assert.equal(grantedVehicle.body.ownerName, privateVehicleOwner);
    assert.equal(grantedVehicle.body.ownerPhone, privateVehiclePhone);
    const { rows: vehicleViewAudits } = await pool.query(
      `SELECT count(*)::int AS count FROM api_audit_logs
       WHERE actor_user_id=$1 AND resource='vehicle' AND resource_id=$2 AND action='vehicle.owner_data_viewed'`,
      [superAdminId, String((await pool.query("SELECT id FROM vehicles WHERE plate_number=$1", [privateVehiclePlate])).rows[0].id)],
    );
    assert.ok(vehicleViewAudits[0].count >= 1, "authorized vehicle-owner views should be audited");
    const ownerOnlyPasses = await request(
      `/tickets/monthly/network?q=${encodeURIComponent(passInput.plateNumber)}&page=1&pageSize=10&status=active&vehicleType=car&lotId=${lotA}&partnerId=${partnerA}`,
      { token: superAdminToken },
    );
    await expectStatus(ownerOnlyPasses, 200, "owner-data grant reveals only owner fields");
    assert.equal(ownerOnlyPasses.body.items[0].ownerName, passInput.ownerName);
    assert.equal(ownerOnlyPasses.body.items[0].ownerPhone, passInput.ownerPhone);
    assert.equal(Object.hasOwn(ownerOnlyPasses.body.items[0], "paymentStatus"), false);
    const fullGrant = await request(`/tickets/sensitive-access/${superAdminId}`, {
      method: "PUT", token: superAdminToken, body: {
        ownerData: true, paymentData: true, expectedUpdatedAt: ownerGrant.body.updatedAt,
      },
    });
    await expectStatus(fullGrant, 200, "Super Admin can grant payment-data access independently");
    const networkPasses = await request(
      `/tickets/monthly/network?q=${encodeURIComponent(passInput.plateNumber)}&page=1&pageSize=10&status=active&vehicleType=car&paymentStatus=pending&lotId=${lotA}&partnerId=${partnerA}`,
      { token: superAdminToken },
    );
    await expectStatus(networkPasses, 200, "super admin can search the live network-wide pass registry");
    assert.equal(networkPasses.body.total, 1);
    assert.equal(networkPasses.body.items[0].id, passId);
    assert.equal(networkPasses.body.items[0].lotName, `API lot a ${suffix}`);
    assert.equal(networkPasses.body.items[0].effectiveStatus, "active");
    assert.equal(networkPasses.body.items[0].ownerName, passInput.ownerName);
    assert.equal(networkPasses.body.items[0].ownerPhone, passInput.ownerPhone);
    assert.equal(networkPasses.body.items[0].paymentStatus, "pending");
    assert.equal(Number(networkPasses.body.items[0].monthlyFee), passInput.monthlyFee);
    assert.ok(networkPasses.body.summary.total >= 1);
    await expectStatus(await request(`/tickets/${passId}`, { token: superAdminToken }), 200, "Super Admin can read a pass detail");
    const { rows: sensitiveViewAudits } = await pool.query(
      `SELECT action FROM api_audit_logs WHERE actor_user_id=$1 AND resource='card_pass' AND resource_id=$2
       AND action IN ('card_pass.owner_data_viewed','card_pass.payment_data_viewed')`,
      [superAdminId, String(passId)],
    );
    assert.ok(sensitiveViewAudits.some((row) => row.action === "card_pass.owner_data_viewed"), "owner-data views should be audited");
    assert.ok(sensitiveViewAudits.some((row) => row.action === "card_pass.payment_data_viewed"), "payment-data views should be audited");
    const revokeSensitiveAccess = await request(`/tickets/sensitive-access/${superAdminId}`, {
      method: "PUT", token: superAdminToken, body: {
        ownerData: false, paymentData: false, expectedUpdatedAt: fullGrant.body.updatedAt,
      },
    });
    await expectStatus(revokeSensitiveAccess, 200, "Super Admin can revoke both sensitive-data grants");
    const restrictedTicketDetail = await request(`/tickets/${passId}`, { token: superAdminToken });
    await expectStatus(restrictedTicketDetail, 200, "Super Admin detail remains available after permissions are revoked");
    assert.equal(Object.hasOwn(restrictedTicketDetail.body, "ownerName"), false);
    assert.equal(Object.hasOwn(restrictedTicketDetail.body, "paymentStatus"), false);
    const restrictedTicketList = await request("/tickets", { token: superAdminToken });
    await expectStatus(restrictedTicketList, 200, "Super Admin ticket list stays available after revocation");
    const restrictedTicketRow = restrictedTicketList.body.find((row) => row.id === passId);
    assert.ok(restrictedTicketRow);
    assert.equal(Object.hasOwn(restrictedTicketRow, "ownerPhone"), false);
    assert.equal(Object.hasOwn(restrictedTicketRow, "paymentMethod"), false);
    const restrictedTicketStats = await request("/tickets/stats", { token: superAdminToken });
    await expectStatus(restrictedTicketStats, 200, "Super Admin stats stay available after payment access is revoked");
    assert.equal(Object.hasOwn(restrictedTicketStats.body, "totalRevenue"), false);
    const { rows: permissionAudits } = await pool.query(
      `SELECT count(*)::int AS count FROM api_audit_logs
       WHERE actor_user_id=$1 AND action='card_pass.sensitive_access_changed' AND resource_id=$2`,
      [superAdminId, String(superAdminId)],
    );
    assert.ok(permissionAudits[0].count >= 3, "grant and revocation changes should be audited");
    const permissionHistory = await request("/tickets/sensitive-access/history", { token: superAdminToken });
    await expectStatus(permissionHistory, 200, "Super Admin can reload persisted permission history");
    const targetHistory = permissionHistory.body.filter((entry) =>
      entry.affectedAccount?.id === superAdminId && !knownHistoryIds.has(entry.id),
    );
    assert.equal(targetHistory.length, 3, "only actual permission changes should be represented in history");
    assert.equal(targetHistory[0].actor.id, superAdminId);
    assert.equal(targetHistory[0].actor.name, "HTTP super_admin");
    assert.equal(targetHistory[0].affectedAccount.email, email("super_admin"));
    assert.deepEqual(targetHistory[0].changes, [
      { field: "ownerData", before: true, after: false },
      { field: "paymentData", before: true, after: false },
    ]);
    assert.ok(Number.isFinite(Date.parse(targetHistory[0].createdAt)), "history entries include a timestamp");
    assert.deepEqual(targetHistory[1].changes, [{ field: "paymentData", before: false, after: true }],
      "history records only the permission field that changed");
    await expectStatus(await request("/tickets/monthly/network", { token: user.token }), 403, "site admin cannot access the global pass registry");
    const policyCode = `TEST-${suffix}`;
    const policyCreate = await request("/tickets/card-pass/policies", {
      method: "POST", token: await makeSessionToken(superAdminId), body: {
        code: policyCode, name: `Integration ${suffix}`, vehicleType: "car", monthlyFee: 125000,
        termMonths: 2, maxVehicles: 1, allowedLotIds: [lotA], allowedZones: ["A"], renewalWindowDays: 14, enabled: true,
      },
    });
    await expectStatus(policyCreate, 201, "Super Admin creates an auditable scoped card-pass policy");
    const visiblePolicies = await request("/tickets/card-pass/policies", { token: user.token });
    assert.ok(visiblePolicies.body.some((policy) => policy.id === policyCreate.body.id), "Site Admin sees active policy assigned to its lot");
    const issuePolicy = await request("/tickets/card-pass/policies", {
      method: "POST", token: await makeSessionToken(superAdminId), body: {
        code: `ISSUE-${suffix}-TRUCK`, name: `Issue test ${suffix}`, vehicleType: "truck",
        monthlyFee: 125000, termMonths: 2, maxVehicles: 2, allowedLotIds: [lotA],
        allowedZones: ["A"], renewalWindowDays: 14, enabled: true,
      },
    });
    await expectStatus(issuePolicy, 201, "Super Admin creates a policy for request issuance");
    const registrationKey = randomUUID();
    const registrationBody = {
        lotId: lotA, credentialType: "RFID", plateNumber: `RI${suffix.slice(0, 12).toUpperCase()}`,
        parkingUserType: "employee", employeeCode: `EMP-${suffix}`, department: "Vận hành",
        vehicleType: "truck", ownerName: "Request Issue Owner", ownerPhone: "0901234567",
        cardNumber: `RI-CARD-${suffix}`, rfid: `RI-RFID-${suffix}`, zone: "A",
        verificationSource: "Thẻ nhân viên", verificationIssuer: "Phòng nhân sự",
        startsAt: new Date().toISOString().slice(0, 10),
        relationshipValidUntil: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
        termMonths: 2, monthlyFee: 125000,
    };
    const missingEmployeeCode = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, idempotencyKey: randomUUID(),
      body: { ...registrationBody, employeeCode: "" },
    });
    await expectStatus(missingEmployeeCode, 400, "employee registration requires an employee code");
    const missingVerificationSource = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, idempotencyKey: randomUUID(),
      body: { ...registrationBody, verificationSource: "" },
    });
    await expectStatus(missingVerificationSource, 400, "long-term registration requires a verification source");
    const missingApartment = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, idempotencyKey: randomUUID(),
      body: { ...registrationBody, parkingUserType: "resident", employeeCode: "", apartmentCode: "", residencyType: "owner" },
    });
    await expectStatus(missingApartment, 400, "resident registration requires an apartment");
    await pool.query("UPDATE parking_lots SET site_type='residential' WHERE id=$1", [lotA]);
    const residentRegistration = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, idempotencyKey: randomUUID(),
      body: { ...registrationBody, parkingUserType: "resident", employeeCode: "", department: "", apartmentCode: "B-1205", residencyType: "tenant" },
    });
    await expectStatus(residentRegistration, 201, "resident registration captures apartment and occupancy type");
    assert.equal(residentRegistration.body.apartmentCode, "B-1205");
    assert.equal(residentRegistration.body.residencyType, "tenant");
    await pool.query("UPDATE parking_lots SET site_type='urban_parking' WHERE id=$1", [lotA]);
    const missingSubscriberExpiry = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, idempotencyKey: randomUUID(),
      body: { ...registrationBody, parkingUserType: "monthly_subscriber", employeeCode: "", affiliationCode: "SUB-001", relationshipValidUntil: undefined },
    });
    await expectStatus(missingSubscriberExpiry, 400, "contract subscribers must have a contract end date");
    const monthlySubscriber = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, idempotencyKey: randomUUID(),
      body: {
        ...registrationBody, parkingUserType: "monthly_subscriber", employeeCode: "",
        affiliationCode: `SUB-${suffix}`, affiliationUnit: "Khu B",
        relationshipValidUntil: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10),
      },
    });
    await expectStatus(monthlySubscriber, 201, "urban parking accepts verified monthly subscribers with a contract end date");
    assert.equal(monthlySubscriber.body.affiliationCode, `SUB-${suffix}`);
    await pool.query("UPDATE parking_lots SET site_type='other' WHERE id=$1", [lotA]);
    const invalidSiteCategory = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, idempotencyKey: randomUUID(),
      body: { ...registrationBody, parkingUserType: "student", employeeCode: "", affiliationCode: "STU-001" },
    });
    await expectStatus(invalidSiteCategory, 400, "student categories are rejected for a generic parking lot");
    await pool.query("UPDATE parking_lots SET site_type='university' WHERE id=$1", [lotA]);
    const studentRegistration = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, idempotencyKey: randomUUID(),
      body: { ...registrationBody, parkingUserType: "student", employeeCode: "", affiliationCode: `STU-${suffix}`, affiliationUnit: "Khoa CNTT" },
    });
    await expectStatus(studentRegistration, 201, "university student passes require and persist a school affiliation");
    assert.equal(studentRegistration.body.affiliationCode, `STU-${suffix}`);
    assert.equal(studentRegistration.body.affiliationUnit, "Khoa CNTT");
    const eligibleGroupBySite = {
      residential: "resident",
      shopping_mall: "mall_tenant",
      university: "student",
      factory: "contractor",
      hospital: "medical_staff",
      airport: "airline_staff",
      bus_terminal: "transport_operator",
      hotel: "hotel_staff",
      urban_parking: "monthly_subscriber",
      independent_parking_lot: "monthly_subscriber",
      other: "tenant",
    };
    assert.deepEqual(Object.keys(eligibleGroupBySite).sort(), [...PARKING_SITE_TYPES].sort());
    for (const siteType of PARKING_SITE_TYPES) {
      await pool.query("UPDATE parking_lots SET site_type=$1 WHERE id=$2", [siteType, lotA]);
      const validCategory = eligibleGroupBySite[siteType];
      const validBody = {
        ...registrationBody,
        parkingUserType: validCategory,
        employeeCode: validCategory === "employee" ? registrationBody.employeeCode : "",
        apartmentCode: validCategory === "resident" ? `A-${suffix}` : undefined,
        residencyType: validCategory === "resident" ? "tenant" : undefined,
        affiliationCode: ["employee", "resident"].includes(validCategory) ? undefined : `REL-${suffix}`,
        affiliationUnit: "Đơn vị kiểm thử",
      };
      const accepted = await request("/tickets/registration-requests", {
        method: "POST", token: user.token, idempotencyKey: randomUUID(), body: validBody,
      });
      await expectStatus(accepted, 201, `${siteType} accepts its configured ${validCategory} group`);

      const invalidCategory = siteType === "university" ? "resident" : "student";
      const invalidBody = {
        ...registrationBody,
        parkingUserType: invalidCategory,
        employeeCode: "",
        apartmentCode: invalidCategory === "resident" ? `A-${suffix}` : undefined,
        residencyType: invalidCategory === "resident" ? "tenant" : undefined,
        affiliationCode: invalidCategory === "resident" ? undefined : `STU-${suffix}`,
      };
      const rejected = await request("/tickets/registration-requests", {
        method: "POST", token: user.token, idempotencyKey: randomUUID(), body: invalidBody,
      });
      await expectStatus(rejected, 400, `${siteType} rejects an ineligible ${invalidCategory} group`);
    }
    await pool.query("UPDATE parking_lots SET site_type='other' WHERE id=$1", [lotA]);
    const registrationAttempts = await Promise.all([1, 2].map(() => request("/tickets/registration-requests", {
      method: "POST", token: user.token, idempotencyKey: registrationKey, body: registrationBody,
    })));
    const registration = registrationAttempts.find((attempt) => attempt.status === 201);
    const retriedRegistration = registrationAttempts.find((attempt) => attempt.status === 200);
    assert.ok(registration, `one idempotent registration attempt should create the request; responses=${JSON.stringify(registrationAttempts)}`);
    assert.ok(retriedRegistration, `the concurrent retry should resolve to the existing request; responses=${JSON.stringify(registrationAttempts)}`);
    await expectStatus(registration, 201, "Site Admin creates a card-pass issuance request");
    await expectStatus(retriedRegistration, 200, "retry returns the original registration request");
    assert.equal(retriedRegistration.body.id, registration.body.id, "same idempotency key resolves to the same request");
    assert.equal(retriedRegistration.body.requestCode, registration.body.requestCode);
    assert.equal(registration.body.verificationSource, "Thẻ nhân viên");
    assert.equal(registration.body.verificationIssuer, "Phòng nhân sự");
    const registrationStatus = await request("/tickets/registration-requests/submission-status", {
      token: user.token, idempotencyKey: registrationKey,
    });
    await expectStatus(registrationStatus, 200, "submitter can check the idempotency key status");
    assert.equal(registrationStatus.body.state, "received");
    assert.equal(registrationStatus.body.request.id, registration.body.id);
    const unknownRegistrationStatus = await request("/tickets/registration-requests/submission-status", {
      token: user.token, idempotencyKey: randomUUID(),
    });
    await expectStatus(unknownRegistrationStatus, 200, "an unused idempotency key has an explicit not-found state");
    assert.equal(unknownRegistrationStatus.body.state, "not_found");
    const registrationCount = await pool.query(
      "SELECT count(*)::int AS count FROM card_pass_registration_requests WHERE created_by=$1 AND request_code=$2",
      [lotAdminUserId, registration.body.requestCode],
    );
    assert.equal(registrationCount.rows[0].count, 1, "a registration retry creates only one row");
    const approvedRegistration = await request(`/tickets/registration-requests/${registration.body.id}/review`, {
      method: "PATCH", token: user.token, body: { decision: "approved", note: "Đối chiếu thẻ với hồ sơ nhân sự." },
    });
    await expectStatus(approvedRegistration, 200, "Site Admin approves the registration request");
    const approvalHistory = await request(`/tickets/registration-requests/${registration.body.id}/history`, { token: user.token });
    assert.ok(approvalHistory.body.some((event) => event.action === "registration_approved" && event.details.note === "Đối chiếu thẻ với hồ sơ nhân sự."),
      "approval decision and reason are recorded in request history");
    const concurrentIssues = await Promise.all([1, 2].map(() => request(
      `/tickets/registration-requests/${registration.body.id}/issue`,
      { method: "POST", token: user.token, body: {} },
    )));
    const createdIssue = concurrentIssues.find((result) => result.status === 201);
    const repeatedIssue = concurrentIssues.find((result) => result.status === 200);
    assert.ok(createdIssue, `one concurrent issue request must create the ticket; responses=${JSON.stringify(concurrentIssues)}`);
    assert.ok(repeatedIssue, `the other concurrent issue request must return the linked ticket; responses=${JSON.stringify(concurrentIssues)}`);
    const issuedRegistration = createdIssue;
    await expectStatus(issuedRegistration, 201, "Site Admin issues a real monthly ticket from the approved request");
    await expectStatus(repeatedIssue, 200, "concurrent repeat returns the already-created ticket");
    assert.equal(repeatedIssue.body.alreadyIssued, true);
    assert.equal(repeatedIssue.body.ticket.id, issuedRegistration.body.ticket.id, "simultaneous issue requests resolve to one ticket");
    assert.equal(issuedRegistration.body.ticket.plateNumber, registration.body.plateNumber);
    assert.equal(issuedRegistration.body.ticket.parkingUserType, "employee");
    assert.equal(issuedRegistration.body.ticket.employeeCode, registrationBody.employeeCode);
    assert.equal(issuedRegistration.body.ticket.relationshipValidUntil, registrationBody.relationshipValidUntil);
    assert.equal(issuedRegistration.body.ticket.expiresAt, registrationBody.relationshipValidUntil,
      "monthly access must not outlive the employee relationship");
    assert.equal(issuedRegistration.body.ticket.cardPassPolicyId, issuePolicy.body.id);
    assert.equal(issuedRegistration.body.request.ticketId, issuedRegistration.body.ticket.id);
    assert.equal(issuedRegistration.body.request.issuedBy, lotAdminUserId);
    assert.ok(issuedRegistration.body.request.issuedAt);
    const duplicateIssue = await request(`/tickets/registration-requests/${registration.body.id}/issue`, {
      method: "POST", token: user.token, body: {},
    });
    await expectStatus(duplicateIssue, 200, "repeat issuance returns the already-created ticket");
    assert.equal(duplicateIssue.body.alreadyIssued, true);
    assert.equal(duplicateIssue.body.ticket.id, issuedRegistration.body.ticket.id, "repeated requests must resolve to the same ticket");
    const linkedTicketCount = await pool.query("SELECT count(*)::int AS count FROM tickets WHERE ticket_number=$1", [issuedRegistration.body.ticket.ticketNumber]);
    assert.equal(linkedTicketCount.rows[0].count, 1, "a request can create only one ticket");
    const overEmployeeLimit = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, idempotencyKey: randomUUID(),
      body: {
        ...registrationBody,
        plateNumber: `R2${suffix.slice(0, 10).toUpperCase()}`,
        cardNumber: `R2-CARD-${suffix}`, rfid: `R2-RFID-${suffix}`,
      },
    });
    await expectStatus(overEmployeeLimit, 409, "a second vehicle is rejected when the employee policy limit is already reserved");
    const expiredRelationship = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    await pool.query(
      "UPDATE tickets SET relationship_valid_until=$1, expires_at=$1 WHERE id=$2",
      [expiredRelationship, issuedRegistration.body.ticket.id],
    );
    const registrationAfterRelationshipExpiry = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, idempotencyKey: randomUUID(),
      body: {
        ...registrationBody,
        plateNumber: `R3${suffix.slice(0, 10).toUpperCase()}`,
        cardNumber: `R3-CARD-${suffix}`, rfid: `R3-RFID-${suffix}`,
      },
    });
    await expectStatus(registrationAfterRelationshipExpiry, 201,
      "an expired relationship no longer consumes an employee's pass allowance");
    const renewedEligibilityApproval = await request(
      `/tickets/registration-requests/${registrationAfterRelationshipExpiry.body.id}/review`,
      { method: "PATCH", token: user.token, body: { decision: "approved", note: "Hồ sơ quan hệ mới còn hiệu lực." } },
    );
    await expectStatus(renewedEligibilityApproval, 200, "Site Admin approves a renewed eligibility request");
    const renewedEligibilityIssue = await request(
      `/tickets/registration-requests/${registrationAfterRelationshipExpiry.body.id}/issue`,
      { method: "POST", token: user.token, body: {} },
    );
    await expectStatus(renewedEligibilityIssue, 201,
      "an expired pass no longer blocks issuance under the shared card-pass policy");
    const relatedEmployeeVehicles = await request(
      `/tickets/registration-requests/related-vehicles?employeeCode=${encodeURIComponent(registrationBody.employeeCode)}`,
      { token: user.token },
    );
    await expectStatus(relatedEmployeeVehicles, 200, "Site Admin can search monthly passes by employee code");
    assert.ok(relatedEmployeeVehicles.body.some((vehicle) => vehicle.id === issuedRegistration.body.ticket.id),
      "employee lookup returns the related monthly pass");
    const refreshedRequests = await request("/tickets/registration-requests", { token: user.token });
    await expectStatus(refreshedRequests, 200, "Site Admin reloads registration requests with linked ticket data");
    const refreshedRequest = refreshedRequests.body.find((row) => row.id === registration.body.id);
    assert.equal(refreshedRequest.issuedTicket.ticketNumber, issuedRegistration.body.ticket.ticketNumber);
    assert.equal(refreshedRequest.issuedTicket.startsAt, issuedRegistration.body.ticket.startsAt);
    assert.equal(refreshedRequest.issuedTicket.expiresAt, issuedRegistration.body.ticket.expiresAt);
    assert.equal(refreshedRequest.issuedTicket.paymentStatus, "pending");
    const policyPass = await request("/tickets/monthly", {
      method: "POST", token: user.token, body: { ...passInput, plateNumber: `P${suffix.slice(0, 16)}`, cardNumber: `PC-${suffix}`, rfid: `PR-${suffix}`, policyId: policyCreate.body.id, zone: "A" },
    });
    await expectStatus(policyPass, 201, "Site Admin issues a pass under the selected policy");
    assert.equal(policyPass.body.monthlyFee, 125000, "policy fee overrides client-supplied fee");
    const gateOperatorToken = await makeSessionToken(staffUserId);
    const accessAllowed = await request(`/tickets/access-lookup?q=${encodeURIComponent(`P${suffix.slice(0, 16)}`)}`, { token: gateOperatorToken });
    await expectStatus(accessAllowed, 200, "Local Operator validates a pass inside the policy's allowed zone");
    assert.equal(accessAllowed.body[0].allowed, true);
    const historyEventId = randomUUID();
    await pool.query(
      `INSERT INTO local_access_events (event_id,lot_id,lane_key,credential_fingerprint,pass_id,decision,reason,occurred_at)
       VALUES ($1,$2,$3,$4,$5,'allow','Credential matches active pass',now()),
              ($6,$2,$3,$7,NULL,'deny','Credential not recognized',now())`,
      [historyEventId, lotA, `${lotA}:exit:1`, "a".repeat(64), policyPass.body.id,
        randomUUID(), "b".repeat(64)],
    );
    const accessHistory = await request(`/tickets/access-history?laneKey=${encodeURIComponent(`${lotA}:exit:1`)}`, { token: gateOperatorToken });
    await expectStatus(accessHistory, 200, "Local Operator reads access events only from assigned lanes");
    assert.equal(accessHistory.body.length, 2);
    assert.ok(accessHistory.body.some((row) => row.decision === "allow" && row.plateNumber === policyPass.body.plateNumber));
    assert.ok(accessHistory.body.some((row) => row.decision === "deny" && row.plateNumber === null));
    assert.equal(accessHistory.body[0].credentialFingerprint, undefined, "history must not expose the full credential fingerprint");
    await expectStatus(await request(`/tickets/access-history?lotId=${lotB}`, { token: gateOperatorToken }), 403, "Local Operator cannot request another lot's access history");
    const siteHistory = await request("/tickets/access-history", { token: user.token });
    await expectStatus(siteHistory, 200, "Site Admin reads access history in its assigned site");
    assert.equal(siteHistory.body.length, 2);
    assert.ok(siteHistory.body.every((row) => row.lotId === lotA));
    await expectStatus(await request(`/tickets/access-history?lotId=${lotB}`, { token: user.token }), 403, "Site Admin cannot request another lot's access history");
    const superAdminHistory = await request(`/tickets/access-history?lotId=${lotA}`, { token: await makeSessionToken(superAdminId) });
    await expectStatus(superAdminHistory, 200, "Super Admin can read access history with optional lot filter");
    assert.equal(superAdminHistory.body.length, 2);
    const policyLimit = await request("/tickets/monthly", {
      method: "POST", token: user.token, body: { ...passInput, plateNumber: `Q${suffix.slice(0, 16)}`, cardNumber: `QC-${suffix}`, rfid: `QR-${suffix}`, policyId: policyCreate.body.id, zone: "A" },
    });
    await expectStatus(policyLimit, 409, "policy vehicle limit is enforced");
    const racePolicy = await request("/tickets/card-pass/policies", {
      method: "POST", token: await makeSessionToken(superAdminId), body: {
        code: `RACE-${suffix}-${suffix.slice(0, 4)}`, name: `Race limit ${suffix}`,
        vehicleType: "truck", monthlyFee: 35000, termMonths: 1, maxVehicles: 1,
        allowedLotIds: [lotA], allowedZones: ["R"], renewalWindowDays: 10, enabled: true,
      },
    });
    await expectStatus(racePolicy, 201, "Super Admin creates a one-slot policy for concurrent issuance");
    const raceRequests = await Promise.all(["RA", "RB"].map((prefix) => request("/tickets/registration-requests", {
      method: "POST", token: user.token, body: {
        lotId: lotA, credentialType: "RFID",
        parkingUserType: "employee", employeeCode: `EMP-${prefix}-${suffix}`,
        plateNumber: `${prefix}${suffix.slice(0, 12).toUpperCase()}`,
        vehicleType: "truck", ownerName: "Concurrent Request Owner", ownerPhone: "0901234567",
        verificationSource: "Thẻ nhân viên", verificationIssuer: "Phòng nhân sự",
        cardNumber: `${prefix}-CARD-${suffix}`, rfid: `${prefix}-RFID-${suffix}`, zone: "R",
        startsAt: new Date().toISOString().slice(0, 10), termMonths: 1, monthlyFee: 35000,
      },
    })));
    for (const requestResult of raceRequests) await expectStatus(requestResult, 201, "Site Admin creates a competing request");
    const raceApprovals = await Promise.all(raceRequests.map((requestResult) =>
      request(`/tickets/registration-requests/${requestResult.body.id}/review`, {
        method: "PATCH", token: user.token, body: { decision: "approved", note: "Đối chiếu hồ sơ nhân sự." },
      }),
    ));
    for (const approval of raceApprovals) await expectStatus(approval, 200, "Site Admin approves both competing requests");
    const raceIssues = await Promise.all(raceRequests.map((requestResult) =>
      request(`/tickets/registration-requests/${requestResult.body.id}/issue`, {
        method: "POST", token: user.token, body: {},
      }),
    ));
    assert.equal(raceIssues.filter((result) => result.status === 201).length, 1, "only one competing request can consume the last policy slot");
    assert.equal(raceIssues.filter((result) => result.status === 409).length, 1, "the other concurrent issue must be rejected at the policy limit");
    const refreshedRaceRequests = await request("/tickets/registration-requests", { token: user.token });
    const raceRequestRows = raceRequests.map((item) => refreshedRaceRequests.body.find((row) => row.id === item.body.id));
    assert.equal(raceRequestRows.filter((row) => row.status === "issued" && row.ticketId).length, 1);
    assert.equal(raceRequestRows.filter((row) => row.status === "approved" && row.ticketId === null).length, 1,
      "the losing request remains approved and unlinked");
    for (const row of raceRequestRows) {
      assert.deepEqual(row.policyCapacity && {
        policyId: row.policyCapacity.policyId,
        activeVehicles: row.policyCapacity.activeVehicles,
        maxVehicles: row.policyCapacity.maxVehicles,
        remainingVehicles: row.policyCapacity.remainingVehicles,
      }, {
        policyId: racePolicy.body.id,
        activeVehicles: 1,
        maxVehicles: 1,
        remainingVehicles: 0,
      }, "request rows report live capacity without exposing ticket/customer records");
    }
    const visibleRacePolicies = await request("/tickets/card-pass/policies", { token: user.token });
    const visibleRacePolicy = visibleRacePolicies.body.find((policy) => policy.id === racePolicy.body.id);
    assert.equal(visibleRacePolicy.activeVehicles, 1);
    assert.equal(visibleRacePolicy.remainingVehicles, 0);
    const { rows: [raceTicketCount] } = await pool.query(
      "SELECT count(*)::int AS total FROM tickets WHERE card_pass_policy_id=$1 AND lot_id=$2",
      [racePolicy.body.id, lotA],
    );
    assert.equal(raceTicketCount.total, 1, "the losing transaction must not create an orphan ticket");
    const changePolicy = await request("/tickets/card-pass/policies", {
      method: "POST", token: await makeSessionToken(superAdminId), body: {
        code: `CHANGE-${suffix}-${suffix.slice(0, 4)}`, name: `Concurrent policy change ${suffix}`,
        vehicleType: "truck", monthlyFee: 12000, termMonths: 3, maxVehicles: 2,
        allowedLotIds: [lotA], allowedZones: ["C"], renewalWindowDays: 10, enabled: true,
      },
    });
    await expectStatus(changePolicy, 201, "Super Admin creates a policy for concurrent policy change");
    const changeRequest = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, body: {
        lotId: lotA, credentialType: "RFID", plateNumber: `CH${suffix.slice(0, 12).toUpperCase()}`,
        parkingUserType: "employee", employeeCode: `EMP-CH-${suffix}`,
        vehicleType: "truck", ownerName: "Policy Change Owner", ownerPhone: "0901234567",
        verificationSource: "Thẻ nhân viên", verificationIssuer: "Phòng nhân sự",
        cardNumber: `CH-CARD-${suffix}`, rfid: `CH-RFID-${suffix}`, zone: "C",
        startsAt: new Date().toISOString().slice(0, 10), termMonths: 3, monthlyFee: 12000,
      },
    });
    await expectStatus(changeRequest, 201, "Site Admin creates a request under the changeable policy");
    await expectStatus(await request(`/tickets/registration-requests/${changeRequest.body.id}/review`, {
      method: "PATCH", token: user.token, body: { decision: "approved", note: "Đã xác minh thẻ nhân viên." },
    }), 200, "Site Admin approves the request before concurrent policy change");
    const [changedPolicyIssue, disablePolicy] = await Promise.all([
      request(`/tickets/registration-requests/${changeRequest.body.id}/issue`, {
        method: "POST", token: user.token, body: {},
      }),
      request(`/tickets/card-pass/policies/${changePolicy.body.id}`, {
        method: "PATCH", token: await makeSessionToken(superAdminId), body: { enabled: false },
      }),
    ]);
    await expectStatus(disablePolicy, 200, "Super Admin disables the policy during issuance");
    assert.ok([201, 409].includes(changedPolicyIssue.status),
      `issuance must serialize with the policy change; responses=${JSON.stringify(changedPolicyIssue)}`);
    const changedRequestList = await request("/tickets/registration-requests", { token: user.token });
    const changedRequestRow = changedRequestList.body.find((row) => row.id === changeRequest.body.id);
    const { rows: [changeTicketCount] } = await pool.query(
      "SELECT count(*)::int AS total FROM tickets WHERE card_pass_policy_id=$1 AND lot_id=$2",
      [changePolicy.body.id, lotA],
    );
    if (changedPolicyIssue.status === 201) {
      assert.equal(changedPolicyIssue.body.ticket.cardPassPolicyId, changePolicy.body.id,
        "an issuance serialized before disable must use the matching policy");
      assert.equal(changedRequestRow.status, "issued");
      assert.equal(changeTicketCount.total, 1);
    } else {
      assert.equal(changedRequestRow.status, "policy_review", "the request is explicitly marked for policy review if disable wins the lock");
      assert.equal(changedRequestRow.ticketId, null, "the losing request remains unlinked");
      assert.equal(changeTicketCount.total, 0, "a disabled policy must not produce a ticket");
    }
    const recoveryRequest = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, body: {
        lotId: lotA, credentialType: "RFID", plateNumber: `RV${suffix.slice(0, 12).toUpperCase()}`,
        parkingUserType: "employee", employeeCode: `EMP-RV-${suffix}`,
        vehicleType: "truck", ownerName: "Replacement Policy Owner", ownerPhone: "0901234567",
        verificationSource: "Thẻ nhân viên", verificationIssuer: "Phòng nhân sự",
        cardNumber: `RV-CARD-${suffix}`, rfid: `RV-RFID-${suffix}`, zone: "C",
        startsAt: new Date().toISOString().slice(0, 10), termMonths: 3, monthlyFee: 12000,
      },
    });
    await expectStatus(recoveryRequest, 201, "Site Admin creates a request for the replacement-policy flow");
    await expectStatus(await request(`/tickets/registration-requests/${recoveryRequest.body.id}/review`, {
      method: "PATCH", token: user.token, body: { decision: "approved", note: "Đã đối chiếu hồ sơ nhân sự." },
    }), 200, "Site Admin approves the original request before its policy is unusable");
    const blockedRecoveryIssue = await request(`/tickets/registration-requests/${recoveryRequest.body.id}/issue`, {
      method: "POST", token: user.token, body: {},
    });
    await expectStatus(blockedRecoveryIssue, 409, "A request with a disabled policy requires explicit review");
    const [replacementPolicy] = await Promise.all([request("/tickets/card-pass/policies", {
      method: "POST", token: await makeSessionToken(superAdminId), body: {
        code: `REPLACE-${suffix}-${suffix.slice(0, 4)}`, name: `Replacement policy ${suffix}`,
        vehicleType: "truck", monthlyFee: 18000, termMonths: 6, maxVehicles: 4,
        allowedLotIds: [lotA], allowedZones: ["C"], renewalWindowDays: 10, enabled: true,
      },
    })]);
    await expectStatus(replacementPolicy, 201, "Super Admin creates the replacement policy");
    const proposal = await request(`/tickets/registration-requests/${recoveryRequest.body.id}/policy-proposal`, {
      method: "POST", token: user.token, body: {
        policyId: replacementPolicy.body.id, reason: "Bãi xe đã thay đổi bảng giá và kỳ hạn",
      },
    });
    await expectStatus(proposal, 200, "Site Admin proposes the replacement policy");
    assert.equal(proposal.body.status, "policy_review");
    assert.equal(Number(proposal.body.monthlyFee), 12000, "proposal must not silently change the approved fee");
    assert.equal(proposal.body.termMonths, 3, "proposal must not silently change the approved term");
    assert.equal(proposal.body.cardNumber, `RV-CARD-${suffix}`);
    assert.equal(proposal.body.rfid, `RV-RFID-${suffix}`);
    await expectStatus(await request(`/tickets/registration-requests/${recoveryRequest.body.id}/review`, {
      method: "PATCH", token: user.token, body: { decision: "approved", note: "Site Admin đề xuất chính sách nên không tự duyệt được." },
    }), 409, "The proposing Site Admin cannot approve their own change");
    const proposalTicketCount = await request("/tickets/registration-requests", { token: user.token });
    const pendingRecovery = proposalTicketCount.body.find((row) => row.id === recoveryRequest.body.id);
    assert.equal(pendingRecovery.status, "policy_review");
    assert.equal(pendingRecovery.proposedPolicy.id, replacementPolicy.body.id);
    const approvedProposal = await request(`/tickets/registration-requests/${recoveryRequest.body.id}/review`, {
      method: "PATCH", token: await makeSessionToken(superAdminId), body: { decision: "approved", note: "Đã kiểm tra đề xuất với chính sách mới." },
    });
    await expectStatus(approvedProposal, 200, "A different Super Admin approves the proposal");
    assert.equal(approvedProposal.body.status, "approved");
    assert.equal(Number(approvedProposal.body.monthlyFee), 18000);
    assert.equal(approvedProposal.body.termMonths, 6);
    assert.equal(approvedProposal.body.policyId, replacementPolicy.body.id);
    assert.equal(approvedProposal.body.cardNumber, `RV-CARD-${suffix}`);
    const requestHistory = await request(`/tickets/registration-requests/${recoveryRequest.body.id}/history`, { token: user.token });
    await expectStatus(requestHistory, 200, "Site Admin can view in-scope registration history");
    const proposedEvent = requestHistory.body.find((event) => event.action === "registration_policy_proposed");
    const approvedEvent = requestHistory.body.find((event) => event.action === "registration_policy_proposal_approved");
    assert.ok(proposedEvent && approvedEvent, "history should show both proposal and independent approval");
    assert.ok(proposedEvent.actorName, "history should resolve the proposing user's name");
    assert.ok(approvedEvent.actorName, "history should resolve the reviewing user's name");
    assert.equal(Number(proposedEvent.details.originalMonthlyFee), 12000);
    assert.equal(Number(proposedEvent.details.proposedMonthlyFee), 18000);
    assert.equal(proposedEvent.details.originalTermMonths, 3);
    assert.equal(proposedEvent.details.proposedTermMonths, 6);
    assert.equal(proposedEvent.details.policyBefore.id, changePolicy.body.id);
    assert.equal(proposedEvent.details.policyAfter.id, replacementPolicy.body.id);
    assert.equal(proposedEvent.details.credentialBefore, proposedEvent.details.credentialAfter);
    assert.equal(JSON.stringify(requestHistory.body).includes(`RV-CARD-${suffix}`), false, "audit history must not expose raw card credentials");
    const networkRequestHistory = await request(`/tickets/registration-requests/${recoveryRequest.body.id}/history`, {
      token: await makeSessionToken(superAdminId),
    });
    await expectStatus(networkRequestHistory, 200, "Super Admin can view network-wide request history");
    assert.ok(networkRequestHistory.body.some((event) => event.actorName === approvedEvent.actorName));
    const recoveredIssue = await request(`/tickets/registration-requests/${recoveryRequest.body.id}/issue`, {
      method: "POST", token: user.token, body: {},
    });
    await expectStatus(recoveredIssue, 201, "Site Admin issues only after explicit policy approval");
    assert.equal(recoveredIssue.body.ticket.cardPassPolicyId, replacementPolicy.body.id);
    assert.equal(Number(recoveredIssue.body.ticket.monthlyFee), 18000);
    assert.equal(recoveredIssue.body.ticket.startsAt, recoveryRequest.body.startsAt);
    const rejectedRequest = await request("/tickets/registration-requests", {
      method: "POST", token: user.token, body: {
        lotId: lotA, credentialType: "RFID", plateNumber: `RJ${suffix.slice(0, 12).toUpperCase()}`,
        parkingUserType: "employee", employeeCode: `EMP-RJ-${suffix}`,
        vehicleType: "truck", ownerName: "Rejected Proposal Owner", ownerPhone: "0901234567",
        verificationSource: "Thẻ nhân viên", verificationIssuer: "Phòng nhân sự",
        cardNumber: `RJ-CARD-${suffix}`, rfid: `RJ-RFID-${suffix}`, zone: "C",
        startsAt: new Date().toISOString().slice(0, 10), termMonths: 3, monthlyFee: 12000,
      },
    });
    await expectStatus(rejectedRequest, 201, "Site Admin creates the rejection-path request");
    await expectStatus(await request(`/tickets/registration-requests/${rejectedRequest.body.id}/review`, {
      method: "PATCH", token: user.token, body: { decision: "approved", note: "Đã xác nhận với đơn vị sử dụng." },
    }), 200, "Site Admin approves the original terms");
    await expectStatus(await request(`/tickets/registration-requests/${rejectedRequest.body.id}/issue`, {
      method: "POST", token: user.token, body: {},
    }), 409, "The disabled original policy requires review");
    const firstRejectedProposal = await request(`/tickets/registration-requests/${rejectedRequest.body.id}/policy-proposal`, {
      method: "POST", token: user.token, body: { policyId: replacementPolicy.body.id, reason: "Đề xuất giá mới lần một" },
    });
    await expectStatus(firstRejectedProposal, 200, "Site Admin submits a replacement proposal before rejection");
    const rejectionNote = "Không phù hợp ngân sách của khách hàng";
    const rejectedDecision = await request(`/tickets/registration-requests/${rejectedRequest.body.id}/review`, {
      method: "PATCH", token: await makeSessionToken(superAdminId), body: { decision: "rejected", note: rejectionNote },
    });
    await expectStatus(rejectedDecision, 200, "A different reviewer rejects the replacement proposal with a reason");
    assert.equal(rejectedDecision.body.status, "policy_review");
    assert.equal(Number(rejectedDecision.body.monthlyFee), 12000);
    assert.equal(rejectedDecision.body.termMonths, 3);
    assert.equal(rejectedDecision.body.plateNumber, rejectedRequest.body.plateNumber);
    assert.equal(rejectedDecision.body.cardNumber, `RJ-CARD-${suffix}`);
    assert.equal(rejectedDecision.body.rfid, `RJ-RFID-${suffix}`);
    const userNotifications = await request("/tickets/registration-requests/notifications", { token: user.token });
    await expectStatus(userNotifications, 200, "Site Admin can view their own registration notifications");
    const rejectionNotification = userNotifications.body.filter((item) =>
      item.linkTo?.includes(`requestId=${rejectedRequest.body.id}`));
    assert.equal(rejectionNotification.length, 1, "a rejection should create exactly one linked notification");
    assert.equal(rejectionNotification[0].title, "Đề xuất chính sách bị từ chối");
    assert.ok(rejectionNotification[0].message.includes(rejectionNote));
    assert.ok(rejectionNotification[0].createdAt);
    assert.match(rejectionNotification[0].linkTo, /showHistory=1/);
    await expectStatus(await request(`/tickets/registration-requests/${rejectedRequest.body.id}/review`, {
      method: "PATCH", token: await makeSessionToken(superAdminId), body: { decision: "rejected", note: rejectionNote },
    }), 409, "Retrying an already completed rejection does not repeat the transition");
    const retriedNotifications = await request("/tickets/registration-requests/notifications", { token: user.token });
    assert.equal(retriedNotifications.body.filter((item) => item.linkTo?.includes(`requestId=${rejectedRequest.body.id}`)).length, 1,
      "a retry must not duplicate the rejection notification");
    const rejectedHistory = await request(`/tickets/registration-requests/${rejectedRequest.body.id}/history`, { token: user.token });
    await expectStatus(rejectedHistory, 200, "Site Admin can inspect the rejection history");
    const rejectionEvent = rejectedHistory.body.find((event) => event.action === "registration_policy_proposal_rejected");
    assert.ok(rejectionEvent?.actorName, "history must identify the rejecting reviewer");
    assert.equal(rejectionEvent.details.reviewNote, rejectionNote);
    const alternatePolicy = await request("/tickets/card-pass/policies", {
      method: "POST", token: await makeSessionToken(superAdminId), body: {
        code: `RETRY-${suffix}-${suffix.slice(0, 4)}`, name: `Retry policy ${suffix}`,
        vehicleType: "truck", monthlyFee: 22000, termMonths: 12, maxVehicles: 4,
        allowedLotIds: [lotA], allowedZones: ["C"], renewalWindowDays: 10, enabled: true,
      },
    });
    await expectStatus(alternatePolicy, 201, "Super Admin creates a second candidate policy");
    const { rows: [competingAdmin] } = await pool.query(
      `INSERT INTO users (name,email,password_hash,role,status,partner_id,parking_lot_id)
       VALUES ($1,$2,$3,'lot_admin','active',$4,$5) RETURNING id`,
      [`HTTP concurrent lot admin ${suffix}`, `http-access-lot-admin-concurrent-${suffix}@example.invalid`,
        passwordHash(password), partnerA, lotA],
    );
    const concurrentProposals = await Promise.all([
      request(`/tickets/registration-requests/${rejectedRequest.body.id}/policy-proposal`, {
        method: "POST", token: user.token,
        body: { policyId: alternatePolicy.body.id, reason: "Đề xuất phương án phù hợp hơn" },
      }),
      request(`/tickets/registration-requests/${rejectedRequest.body.id}/policy-proposal`, {
        method: "POST", token: await makeSessionToken(competingAdmin.id),
        body: { policyId: replacementPolicy.body.id, reason: "Đề xuất phương án thay thế đồng thời" },
      }),
    ]);
    assert.deepEqual(concurrentProposals.map((proposal) => proposal.status).sort(), [200, 409],
      "only one of two concurrent Site Admin proposals may succeed");
    const retryProposal = concurrentProposals.find((proposal) => proposal.status === 200);
    const conflictingProposal = concurrentProposals.find((proposal) => proposal.status === 409);
    assert.ok(retryProposal);
    assert.equal(conflictingProposal.body.error, "This request already has a pending policy proposal.");
    assert.equal(conflictingProposal.body.code, "CARD_PASS_PROPOSAL_ALREADY_PENDING");
    assert.equal(retryProposal.body.status, "policy_review");
    assert.ok([alternatePolicy.body.id, replacementPolicy.body.id].includes(retryProposal.body.proposedPolicyId));
    assert.equal(Number(retryProposal.body.monthlyFee), 12000);
    assert.equal(retryProposal.body.termMonths, 3);
    assert.equal(retryProposal.body.plateNumber, rejectedRequest.body.plateNumber);
    assert.equal(retryProposal.body.cardNumber, `RJ-CARD-${suffix}`);
    assert.equal(retryProposal.body.rfid, `RJ-RFID-${suffix}`);
    const { rows: [persistedRetry] } = await pool.query(
      `SELECT status, monthly_fee, term_months, plate_number, card_number, rfid, proposed_policy_id
       FROM card_pass_registration_requests WHERE id=$1`,
      [rejectedRequest.body.id],
    );
    assert.equal(persistedRetry.status, "policy_review");
    assert.equal(Number(persistedRetry.monthly_fee), 12000);
    assert.equal(persistedRetry.term_months, 3);
    assert.equal(persistedRetry.plate_number, rejectedRequest.body.plateNumber);
    assert.equal(persistedRetry.card_number, `RJ-CARD-${suffix}`);
    assert.equal(persistedRetry.rfid, `RJ-RFID-${suffix}`);
    assert.equal(persistedRetry.proposed_policy_id, retryProposal.body.proposedPolicyId);
    const concurrentProposalHistory = await request(`/tickets/registration-requests/${rejectedRequest.body.id}/history`, { token: user.token });
    await expectStatus(concurrentProposalHistory, 200, "Site Admin can verify the single winning concurrent proposal");
    assert.equal(concurrentProposalHistory.body.filter((event) => event.action === "registration_policy_proposed").length, 2,
      "history should contain the original proposal and exactly one resubmitted proposal");
    const competingPolicyId = retryProposal.body.proposedPolicyId === alternatePolicy.body.id
      ? replacementPolicy.body.id
      : alternatePolicy.body.id;
    const approvalRace = await Promise.all([
      request(`/tickets/registration-requests/${rejectedRequest.body.id}/review`, {
        method: "PATCH", token: await makeSessionToken(superAdminId), body: { decision: "approved", note: "Super Admin đã xác nhận thay đổi." },
      }),
      request(`/tickets/registration-requests/${rejectedRequest.body.id}/policy-proposal`, {
        method: "POST", token: user.token,
        body: { policyId: competingPolicyId, reason: "Đề xuất gửi đồng thời khi đang duyệt" },
      }),
    ]);
    assert.deepEqual(approvalRace.map((result) => result.status).sort(), [200, 409],
      "approval wins the valid pending transition and a competing proposal conflicts");
    const approvalRaceResult = approvalRace.find((result) => result.status === 200);
    const competingResubmission = approvalRace.find((result) => result.status === 409);
    assert.equal(approvalRaceResult.body.status, "approved");
    assert.ok(["This request is not awaiting a replacement policy proposal.", "This request already has a pending policy proposal."]
      .includes(competingResubmission.body.error));
    const approvedPolicyId = retryProposal.body.proposedPolicyId;
    const expectedApprovedPolicy = [alternatePolicy.body, replacementPolicy.body].find((policy) => policy.id === approvedPolicyId);
    assert.equal(approvalRaceResult.body.policyId, approvedPolicyId);
    assert.equal(Number(approvalRaceResult.body.monthlyFee), Number(expectedApprovedPolicy.monthlyFee));
    assert.equal(approvalRaceResult.body.termMonths, expectedApprovedPolicy.termMonths);
    assert.equal(approvalRaceResult.body.plateNumber, rejectedRequest.body.plateNumber);
    assert.equal(approvalRaceResult.body.cardNumber, `RJ-CARD-${suffix}`);
    assert.equal(approvalRaceResult.body.rfid, `RJ-RFID-${suffix}`);
    const finalRequestHistory = await request(`/tickets/registration-requests/${rejectedRequest.body.id}/history`, { token: user.token });
    await expectStatus(finalRequestHistory, 200, "Site Admin can verify final history after the competing operations");
    assert.equal(finalRequestHistory.body.filter((event) => event.action === "registration_policy_proposed").length, 2,
      "the conflicting proposal must not create an extra history event");
    assert.equal(finalRequestHistory.body.filter((event) => event.action === "registration_policy_proposal_approved").length, 1);
    assert.equal(finalRequestHistory.body.filter((event) => event.action === "registration_policy_proposal_rejected").length, 1);
    const notificationsAfterApprovalRace = await request("/tickets/registration-requests/notifications", { token: user.token });
    assert.equal(notificationsAfterApprovalRace.body.filter((item) =>
      item.linkTo?.includes(`requestId=${rejectedRequest.body.id}`)).length, 1,
      "approval-versus-resubmission must not duplicate the prior rejection notification");
    const directPolicy = await request("/tickets/card-pass/policies", {
      method: "POST", token: await makeSessionToken(superAdminId), body: {
        code: `DIRECT-${suffix}-${suffix.slice(0, 4)}`, name: `Direct race ${suffix}`,
        vehicleType: "truck", monthlyFee: 46000, termMonths: 2, maxVehicles: 1,
        allowedLotIds: [lotA], allowedZones: ["D"], renewalWindowDays: 10, enabled: true,
      },
    });
    await expectStatus(directPolicy, 201, "Super Admin creates a one-slot policy for direct issuance");
    const directIssues = await Promise.all(["DA", "DB"].map((prefix) => request("/tickets/monthly", {
      method: "POST", token: user.token, body: {
        ...passInput, vehicleType: "truck", plateNumber: `${prefix}${suffix.slice(0, 12).toUpperCase()}`,
        cardNumber: `${prefix}-CARD-${suffix}`, rfid: `${prefix}-RFID-${suffix}`,
        policyId: directPolicy.body.id, zone: "D",
      },
    })));
    assert.equal(directIssues.filter((result) => result.status === 201).length, 1,
      "only one direct issue may consume the final policy slot");
    assert.equal(directIssues.filter((result) => result.status === 409).length, 1,
      "the other direct issue is rejected after the policy lock is released");
    const { rows: [directTicketCount] } = await pool.query(
      "SELECT count(*)::int AS total FROM tickets WHERE card_pass_policy_id=$1 AND lot_id=$2",
      [directPolicy.body.id, lotA],
    );
    assert.equal(directTicketCount.total, 1, "the losing direct issue must not leave an extra ticket");
    await expectStatus(await request(`/tickets/card-pass/policies/${policyCreate.body.id}`, { method: "PATCH", token: await makeSessionToken(superAdminId), body: { allowedZones: ["B"] } }), 200, "Super Admin updates access zones");
    const accessDenied = await request(`/tickets/access-lookup?q=${encodeURIComponent(`P${suffix.slice(0, 16)}`)}`, { token: gateOperatorToken });
    assert.equal(accessDenied.body[0].allowed, false, "Local Operator must deny a credential outside its policy zone");
    const importPolicy = await request("/tickets/card-pass/policies", {
      method: "POST", token: await makeSessionToken(superAdminId), body: {
        code: `IMP-${suffix}`, name: `Import ${suffix}`, vehicleType: "car", monthlyFee: 220000,
        termMonths: 2, maxVehicles: 5, allowedLotIds: [lotA], allowedZones: ["A"], renewalWindowDays: 10, enabled: true,
      },
    });
    await expectStatus(importPolicy, 201, "Super Admin creates policy for CSV issuance");
    const importMotorbikePolicy = await request("/tickets/card-pass/policies", {
      method: "POST", token: await makeSessionToken(superAdminId), body: {
        code: `IMB-${suffix}`, name: `Import motorbike ${suffix}`, vehicleType: "motorbike", monthlyFee: 90000,
        termMonths: 1, maxVehicles: 1, allowedLotIds: [lotA], allowedZones: ["M"], renewalWindowDays: 10, enabled: true,
      },
    });
    await expectStatus(importMotorbikePolicy, 201, "Super Admin creates a second CSV policy for another vehicle type");
    const startsAt = new Date().toISOString().slice(0, 10);
    const expires = new Date(`${startsAt}T00:00:00Z`);
    expires.setUTCMonth(expires.getUTCMonth() + 2);
    const expiresAt = expires.toISOString().slice(0, 10);
    const motorbikeExpires = new Date(`${startsAt}T00:00:00Z`);
    motorbikeExpires.setUTCMonth(motorbikeExpires.getUTCMonth() + 1);
    const motorbikeExpiresAt = motorbikeExpires.toISOString().slice(0, 10);
    const policyImportRows = [
      { rowNumber: 2, policyCode: importPolicy.body.code, plateNumber: `B${suffix.slice(0, 15)}`, vehicleType: "car", ownerName: "CSV valid car", ownerPhone: "0900000000", cardNumber: `IC-${suffix}`, rfid: `IR-${suffix}`, startsAt, expiresAt, zone: "A", monthlyFee: "bad-csv-fee" },
      { rowNumber: 3, policyCode: importPolicy.body.code, plateNumber: `C${suffix.slice(0, 15)}`, vehicleType: "car", ownerName: "CSV invalid zone", ownerPhone: "0900000001", cardNumber: `JC-${suffix}`, rfid: `JR-${suffix}`, startsAt, expiresAt, zone: "B", monthlyFee: "220000" },
      { rowNumber: 4, policyCode: importMotorbikePolicy.body.code, plateNumber: `D${suffix.slice(0, 15)}`, vehicleType: "motorbike", ownerName: "CSV valid motorbike", ownerPhone: "0900000002", cardNumber: `KC-${suffix}`, rfid: `KR-${suffix}`, startsAt, expiresAt: motorbikeExpiresAt, zone: "M", monthlyFee: "90000" },
      { rowNumber: 5, policyCode: importMotorbikePolicy.body.code, plateNumber: `E${suffix.slice(0, 15)}`, vehicleType: "motorbike", ownerName: "CSV over limit", ownerPhone: "0900000003", cardNumber: `LC-${suffix}`, rfid: `LR-${suffix}`, startsAt, expiresAt: motorbikeExpiresAt, zone: "M", monthlyFee: "90000" },
      { rowNumber: 6, policyCode: `UNKNOWN-${suffix}`, plateNumber: `F${suffix.slice(0, 15)}`, vehicleType: "car", ownerName: "CSV invalid policy", ownerPhone: "0900000004", cardNumber: `MC-${suffix}`, rfid: `MR-${suffix}`, startsAt, expiresAt, zone: "A", monthlyFee: "220000" },
      { rowNumber: 7, policyCode: importPolicy.body.code, plateNumber: `G${suffix.slice(0, 15)}`, vehicleType: "motorbike", ownerName: "CSV wrong type", ownerPhone: "0900000005", cardNumber: `NC-${suffix}`, rfid: `NR-${suffix}`, startsAt, expiresAt, zone: "A", monthlyFee: "220000" },
    ];
    const csvPreview = await request("/tickets/monthly/import-preview", {
      method: "POST", token: user.token, body: { rows: policyImportRows },
    });
    await expectStatus(csvPreview, 200, "Site Admin previews mixed CSV rows against each row's policy code");
    assert.equal(csvPreview.body.validCount, 2);
    assert.equal(csvPreview.body.invalidCount, 4);
    assert.ok(csvPreview.body.rows[0].errors.length === 0);
    assert.equal(Number(csvPreview.body.rows[0].monthlyFee), 220000, "policy fee replaces a CSV fee");
    assert.equal(csvPreview.body.rows[0].policyCode, importPolicy.body.code);
    assert.ok(csvPreview.body.rows[1].errors.some((error) => error.includes("Khu vực")));
    assert.ok(csvPreview.body.rows[3].errors.some((error) => error.includes("giới hạn")));
    assert.ok(csvPreview.body.rows[4].errors.some((error) => error.includes("Mã chính sách")));
    assert.ok(csvPreview.body.rows[5].errors.some((error) => error.includes("chỉ áp dụng cho loại xe")));
    const csvImport = await request("/tickets/monthly/import", {
      method: "POST", token: user.token, body: { rows: policyImportRows },
    });
    await expectStatus(csvImport, 200, "CSV import revalidates per-row policies and saves only valid rows transactionally");
    assert.equal(csvImport.body.importedCount, 2);
    assert.equal(csvImport.body.rejectedRows.length, 4);
    const importedPolicyPass = await pool.query("SELECT card_pass_policy_id FROM tickets WHERE plate_number=$1", [policyImportRows[0].plateNumber.toUpperCase()]);
    assert.equal(importedPolicyPass.rows[0].card_pass_policy_id, importPolicy.body.id);
    const importedMotorbikePass = await pool.query("SELECT card_pass_policy_id FROM tickets WHERE plate_number=$1", [policyImportRows[2].plateNumber.toUpperCase()]);
    assert.equal(importedMotorbikePass.rows[0].card_pass_policy_id, importMotorbikePolicy.body.id);
    await pool.query("DELETE FROM tickets WHERE card_pass_policy_id=$1 OR card_pass_policy_id=$2", [importPolicy.body.id, importMotorbikePolicy.body.id]);
    await pool.query("DELETE FROM card_pass_policies WHERE id=$1", [importMotorbikePolicy.body.id]);
    await pool.query("DELETE FROM card_pass_policies WHERE id=$1", [importPolicy.body.id]);
    await expectStatus(await request(`/tickets/card-pass/policies/${policyCreate.body.id}`, { method: "PATCH", token: user.token, body: { enabled: false } }), 403, "Site Admin cannot change network policy");
    await pool.query("DELETE FROM tickets WHERE card_pass_policy_id=$1", [policyCreate.body.id]);
    await pool.query("DELETE FROM card_pass_policies WHERE id=$1", [policyCreate.body.id]);
    await expectStatus(await request("/tickets/monthly", { method: "POST", token: user.token, body: passInput }), 409, "reject duplicate active pass");
    const importRows = [
      {
        rowNumber: 2, plateNumber: `IM${suffix.slice(0, 8).toUpperCase()}01`, vehicleType: "motorbike",
        ownerName: "Imported Monthly Owner", ownerPhone: "0901234567", cardNumber: `IM-CARD-${suffix}`,
        rfid: `IM-RFID-${suffix}`, startsAt: "2026-10-10", expiresAt: "2027-10-10", zone: "A", monthlyFee: "550000",
      },
      {
        rowNumber: 3, plateNumber: `IM${suffix.slice(0, 8).toUpperCase()}01`, vehicleType: "motorbike",
        ownerName: "Duplicate Monthly Owner", ownerPhone: "0901234567", cardNumber: `IM-CARD-${suffix}-2`,
        rfid: `IM-RFID-${suffix}-2`, startsAt: "2026-10-10", expiresAt: "2027-10-10", zone: "A", monthlyFee: "550000",
      },
      {
        rowNumber: 4, plateNumber: passInput.plateNumber, vehicleType: "car", ownerName: "Existing Pass Duplicate", ownerPhone: "0900000000",
        cardNumber: `IM-CARD-EXISTING-${suffix}`, rfid: `IM-RFID-EXISTING-${suffix}`,
        startsAt: "2026-10-10", expiresAt: "2027-10-10", zone: "A", monthlyFee: "550000",
      },
      {
        rowNumber: 5, plateNumber: "", vehicleType: "spaceship", ownerName: "", ownerPhone: "",
        cardNumber: "", rfid: "", startsAt: "not-a-date", expiresAt: "2020-01-01", zone: "", monthlyFee: "bad",
      },
    ];
    const importPreview = await request("/tickets/monthly/import-preview", {
      method: "POST", token: user.token, body: { rows: importRows },
    });
    await expectStatus(importPreview, 200, "preview monthly pass import");
    assert.equal(importPreview.body.validCount, 1);
    assert.equal(importPreview.body.invalidCount, 3);
    assert.equal(importPreview.body.duplicateCount, 2);
    const imported = await request("/tickets/monthly/import", {
      method: "POST", token: user.token, body: { rows: importRows },
    });
    await expectStatus(imported, 200, "import valid monthly pass rows");
    assert.equal(imported.body.importedCount, 1);
    assert.equal(imported.body.importedPasses[0].lotId, lotA, "import must use the assigned site, not a client-supplied lot");
    assert.equal(imported.body.importedPasses[0].paymentStatus, "pending");
    assert.deepEqual(imported.body.rejectedRows.map((row) => row.rowNumber), [3, 4, 5]);
    assert.deepEqual(
      imported.body.rejectedRows.map((row) => row.plateNumber),
      importRows.filter((row) => [3, 4, 5].includes(row.rowNumber))
        .map((row) => row.plateNumber.trim().toLocaleUpperCase("en-US")),
      "rejected results retain each original row's normalized plate number",
    );
    const importedList = await request("/tickets/monthly", { token: user.token });
    assert.ok(importedList.body.some((pass) => pass.plateNumber === importRows[0].plateNumber));
    const importHistory = await request("/tickets/monthly/import-history", { token: user.token });
    await expectStatus(importHistory, 200, "site admin can list its completed monthly pass imports");
    const savedBatch = importHistory.body.find((batch) => batch.totalRows === importRows.length && batch.importedCount === 1);
    assert.ok(savedBatch, "completed import history should record row totals and outcomes");
    const importHistoryDetail = await request(`/tickets/monthly/import-history/${savedBatch.id}`, { token: user.token });
    await expectStatus(importHistoryDetail, 200, "site admin can reload row outcomes for its import");
    assert.deepEqual(importHistoryDetail.body.rows.map((row) => row.status), ["imported", "rejected", "rejected", "rejected"]);
    assert.deepEqual(importHistoryDetail.body.rows.map((row) => row.rowNumber), [2, 3, 4, 5]);
    assert.deepEqual(importHistoryDetail.body.rows.map((row) => row.plateNumber), importRows.map((row) => row.plateNumber.trim().toLocaleUpperCase("en-US")));
    assert.ok(importHistoryDetail.body.rows.every((row) => row.status !== "rejected" || row.rejectionReason), "rejected rows retain a reason");
    for (const privateField of ["ownerName", "ownerPhone", "cardNumber", "rfid", "policyCode"]) {
      assert.equal(Object.hasOwn(importHistoryDetail.body, privateField), false, `import history leaked ${privateField}`);
      assert.ok(importHistoryDetail.body.rows.every((row) => !Object.hasOwn(row, privateField)), `import rows leaked ${privateField}`);
    }
    await pool.query("UPDATE users SET parking_lot_id=$2 WHERE id=$1", [user.userId, lotB]);
    const otherLotHistory = await request("/tickets/monthly/import-history", { token: user.token });
    await expectStatus(otherLotHistory, 200, "site admin history remains scoped to its assigned lot");
    assert.equal(otherLotHistory.body.some((batch) => batch.id === savedBatch.id), false, "other lot history leaked into the list");
    await expectStatus(await request(`/tickets/monthly/import-history/${savedBatch.id}`, { token: user.token }), 404, "site admin cannot read another lot's import results");
    await pool.query("UPDATE users SET parking_lot_id=$2 WHERE id=$1", [user.userId, lotA]);
    const importAfterConflict = await request("/tickets/monthly/import", {
      method: "POST", token: user.token, body: { rows: [importRows[0]] },
    });
    await expectStatus(importAfterConflict, 200, "recheck duplicate pass before save");
    assert.equal(importAfterConflict.body.importedCount, 0);
    assert.equal(importAfterConflict.body.rejectedRows.length, 1);
    const otherPassInput = {
      ...passInput,
      plateNumber: `HP${suffix.slice(0, 10).toUpperCase()}02`,
      cardNumber: `CARD-OTHER-${suffix}`,
      rfid: `RFID-OTHER-${suffix}`,
    };
    const otherPass = await request("/tickets/monthly", { method: "POST", token: user.token, body: otherPassInput });
    await expectStatus(otherPass, 201, "issue second monthly pass for duplicate checks");
    const relationshipValidUntil = (days) => new Date(
      Date.parse(`${passInput.startsAt}T00:00:00.000Z`) + days * 86_400_000,
    ).toISOString().slice(0, 10);
    const updatedDetails = {
      plateNumber: `HP${suffix.slice(0, 10).toUpperCase()}03`,
      vehicleType: "motorbike",
      ownerName: "Corrected Pass Owner",
      ownerPhone: "0912345678",
      cardNumber: `CARD-CORRECTED-${suffix}`,
      rfid: `RFID-CORRECTED-${suffix}`,
      zone: "B",
      employeeCode: `EMP-CORRECTED-${suffix}`,
      department: "Vận hành",
      apartmentCode: null,
      residencyType: null,
      relationshipValidUntil: relationshipValidUntil(20),
    };
    await expectStatus(await request(`/tickets/${passId}/monthly-details`, {
      method: "PATCH", token: user.token,
      body: { ...updatedDetails, plateNumber: otherPassInput.plateNumber },
    }), 409, "reject duplicate active plate");
    await expectStatus(await request(`/tickets/${passId}/monthly-details`, {
      method: "PATCH", token: user.token,
      body: { ...updatedDetails, cardNumber: otherPassInput.cardNumber },
    }), 409, "reject duplicate active card");
    await expectStatus(await request(`/tickets/${passId}/monthly-details`, {
      method: "PATCH", token: user.token,
      body: { ...updatedDetails, rfid: otherPassInput.rfid },
    }), 409, "reject duplicate active RFID");
    const invalidDetails = await request(`/tickets/${passId}/monthly-details`, {
      method: "PATCH", token: user.token,
      body: { ...updatedDetails, ownerPhone: "123" },
    });
    await expectStatus(invalidDetails, 400, "validate holder details");
    const passes = await request("/tickets/monthly", { token: user.token });
    await expectStatus(passes, 200, "list monthly passes");
    assert.ok(passes.body.some((pass) => pass.id === passId), "new pass was not persisted");
    await expectStatus(await request(`/tickets/${passId}/monthly-status`, { method: "PATCH", token: user.token, body: { membershipStatus: "suspended" } }), 200, "suspend pass");
    await expectStatus(await request(`/tickets/${passId}/monthly-renewals`, { method: "POST", token: user.token, body: { months: 1, monthlyFee: 1250000 } }), 409, "reject renewal while suspended");
    await expectStatus(await request(`/tickets/${passId}/monthly-status`, { method: "PATCH", token: user.token, body: { membershipStatus: "active" } }), 200, "reactivate pass");
    const renewed = await request(`/tickets/${passId}/monthly-renewals`, { method: "POST", token: user.token, body: { months: 1, monthlyFee: 1300000 } });
    await expectStatus(renewed, 200, "renew pass");
    assert.equal(renewed.body.paymentStatus, "pending");
    const { rows: [beforeDetailsEdit] } = await pool.query(
      "SELECT payment_status, fee_amount, payment_method, monthly_fee, starts_at, expires_at FROM tickets WHERE id=$1",
      [passId],
    );
    await pool.query("UPDATE tickets SET parking_user_type='employee' WHERE id=$1", [passId]);
    const missingEmployeePassCode = await request(`/tickets/${passId}/monthly-details`, {
      method: "PATCH", token: user.token, body: { ...updatedDetails, employeeCode: null },
    });
    await expectStatus(missingEmployeePassCode, 400, "require employee code for an employee pass");
    const edited = await request(`/tickets/${passId}/monthly-details`, {
      method: "PATCH", token: user.token, body: updatedDetails,
    });
    await expectStatus(edited, 200, "edit monthly pass details");
    assert.equal(edited.body.plateNumber, updatedDetails.plateNumber);
    assert.equal(edited.body.ownerName, updatedDetails.ownerName);
    assert.equal(edited.body.vehicleType, updatedDetails.vehicleType);
    assert.equal(edited.body.cardNumber, updatedDetails.cardNumber);
    assert.equal(edited.body.rfid, updatedDetails.rfid);
    assert.equal(edited.body.zone, updatedDetails.zone);
    assert.equal(edited.body.employeeCode, updatedDetails.employeeCode);
    assert.equal(edited.body.department, updatedDetails.department);
    assert.equal(edited.body.relationshipValidUntil, updatedDetails.relationshipValidUntil);
    assert.equal(edited.body.expiresAt, updatedDetails.relationshipValidUntil,
      "pass expiry is capped by the updated relationship end date");
    assert.equal(edited.body.paymentStatus, renewed.body.paymentStatus);
    const { rows: [afterDetailsEdit] } = await pool.query(
      "SELECT payment_status, fee_amount, payment_method, monthly_fee, starts_at, expires_at FROM tickets WHERE id=$1",
      [passId],
    );
    assert.deepEqual(
      { ...afterDetailsEdit, expires_at: beforeDetailsEdit.expires_at },
      beforeDetailsEdit,
      "editing holder and card details must not alter payment or other pass term history",
    );
    const auditRows = await pool.query(
      "SELECT outcome FROM api_audit_logs WHERE resource='card_pass' AND resource_id=$1 AND action='card_pass.details_changed' ORDER BY id DESC LIMIT 1",
      [String(passId)],
    );
    const auditDetails = JSON.parse(auditRows.rows[0].outcome);
    assert.equal(auditDetails.before.employeeCode, null);
    assert.equal(auditDetails.after.employeeCode, updatedDetails.employeeCode);
    assert.equal(auditDetails.before.relationshipValidUntil, null);
    assert.equal(auditDetails.after.relationshipValidUntil, updatedDetails.relationshipValidUntil);
    await pool.query("UPDATE tickets SET parking_user_type='resident' WHERE id=$1", [passId]);
    const residentDetails = {
      ...updatedDetails,
      employeeCode: null,
      department: null,
      apartmentCode: `B-${suffix}`,
      residencyType: "tenant",
      relationshipValidUntil: relationshipValidUntil(90),
    };
    const missingResidentPassApartment = await request(`/tickets/${passId}/monthly-details`, {
      method: "PATCH", token: user.token,
      body: { ...residentDetails, apartmentCode: null, residencyType: null },
    });
    await expectStatus(missingResidentPassApartment, 400, "require apartment and residency type for a resident pass");
    const updatedResidence = await request(`/tickets/${passId}/monthly-details`, {
      method: "PATCH", token: user.token, body: residentDetails,
    });
    await expectStatus(updatedResidence, 200, "update resident apartment and relationship details");
    assert.equal(updatedResidence.body.apartmentCode, residentDetails.apartmentCode);
    assert.equal(updatedResidence.body.residencyType, "tenant");
    assert.equal(updatedResidence.body.relationshipValidUntil, relationshipValidUntil(90));
    assert.equal(updatedResidence.body.expiresAt, updatedDetails.relationshipValidUntil,
      "extending relationship validity does not extend already-paid pass time");
    await expectStatus(await request(`/tickets/${passId}/monthly-status`, {
      method: "PATCH", token: user.token, body: { membershipStatus: "suspended" },
    }), 200, "suspend pass after relationship update");
    await expectStatus(await request(`/tickets/${passId}/monthly-status`, {
      method: "PATCH", token: user.token, body: { membershipStatus: "active" },
    }), 200, "reactivate pass using updated relationship validity");
    const renewedWithUpdatedRelationship = await request(`/tickets/${passId}/monthly-renewals`, {
      method: "POST", token: user.token, body: { months: 1, monthlyFee: 1300000 },
    });
    await expectStatus(renewedWithUpdatedRelationship, 200, "renew pass using updated relationship validity");
    const reloadedPasses = await request("/tickets/monthly", { token: user.token });
    await expectStatus(reloadedPasses, 200, "reload monthly passes after edit");
    assert.ok(reloadedPasses.body.some((pass) => pass.id === passId && pass.plateNumber === updatedDetails.plateNumber), "edited pass details did not persist");
    await expectStatus(await request(`/tickets/${scoped.ticketB}/monthly-details`, {
      method: "PATCH", token: user.token, body: updatedDetails,
    }), 403, "cannot edit another site's pass");
    await expectStatus(await request(`/tickets/${scoped.ticketB}/monthly-status`, { method: "PATCH", token: user.token, body: { membershipStatus: "suspended" } }), 403, "cannot change another site's pass");
    await expectStatus(await request(`/tickets/${scoped.ticketB}`, { token: user.token }), 403, "other site ticket");
    await expectStatus(await request("/tickets/entry", { method: "POST", token: user.token, body: { lotId: lotB, plateNumber: "CROSS-SITE" } }), 403, "POST ticket at other site");
    await expectStatus(await request(`/tickets/${scoped.ticketB}`, { method: "PATCH", token: user.token, body: { lotId: lotB } }), 403, "PATCH other site ticket");
    await expectStatus(await request(`/tickets/${scoped.ticketB}/exit`, { method: "POST", token: user.token, body: {} }), 403, "exit other site ticket");
    await expectStatus(await request(`/tickets/${scoped.ticketB}`, { method: "DELETE", token: user.token }), 403, "DELETE other site ticket");

    const staff = await request("/staff", { token: user.token });
    await expectStatus(staff, 200, "site staff list");
    assert.ok(staff.body.every((row) => row.lotId === lotA), "staff leaked another site");
    const siteAccess = await request("/staff/site-access", { token: user.token });
    await expectStatus(siteAccess, 200, "site admin can inspect effective staff access");
    assert.ok(siteAccess.body.accounts.every((account) => account.parkingLotId === lotA), "effective staff access leaked another site");
    await expectStatus(await request(`/staff/${scoped.staffB}`, { token: user.token }), 403, "other site staff");
    await expectStatus(await request("/staff", { method: "POST", token: user.token, body: { name: "Other", partnerId: partnerB, lotId: lotB } }), 403, "POST staff at other site");
    await expectStatus(await request(`/staff/${scoped.staffB}`, { method: "PUT", token: user.token, body: {} }), 403, "PUT other site staff");
    await expectStatus(await request(`/staff/${scoped.staffB}`, { method: "PATCH", token: user.token, body: { lotId: lotB } }), 403, "PATCH other site staff");
    await expectStatus(await request(`/staff/${scoped.staffB}`, { method: "DELETE", token: user.token }), 403, "DELETE other site staff");

    const pricing = await request("/pricing", { token: user.token });
    await expectStatus(pricing, 200, "site pricing list");
    assert.ok(pricing.body.every((row) => row.lotId === lotA || row.lotId === null), "pricing leaked another site");
    await expectStatus(await request(`/pricing?lotId=${lotB}`, { token: user.token }), 403, "other site pricing filter");
    await expectStatus(await request(`/pricing/${scoped.pricingB}`, { token: user.token }), 403, "other site pricing");
    const body = { lotId: lotB, name: "cross site", vehicleType: "car", pricingType: "hourly", pricePerHour: 10 };
    await expectStatus(await request("/pricing", { method: "POST", token: user.token, body }), 403, "POST pricing at other site");
    await expectStatus(await request(`/pricing/${scoped.pricingB}`, { method: "PUT", token: user.token, body }), 403, "PUT other site pricing");
    await expectStatus(await request(`/pricing/${scoped.pricingB}`, { method: "PATCH", token: user.token, body }), 403, "PATCH other site pricing");
    await expectStatus(await request(`/pricing/${scoped.pricingB}`, { method: "DELETE", token: user.token }), 403, "DELETE other site pricing");

    await expectStatus(await request("/subscriptions", { token: user.token }), 403, "site admin subscription list");
    const deviceList = await request("/devices", { token: user.token });
    await expectStatus(deviceList, 200, "site admin device list");
    assert.ok(deviceList.body.every((row) => row.lotId === lotA), "devices leaked another site");
    const monitoring = await request(`/devices/monitoring?lotId=${lotA}`, { token: user.token });
    await expectStatus(monitoring, 200, "site-scoped device monitoring");
    assert.ok(monitoring.body.devices.every((row) => row.lotId === lotA), "monitoring leaked another site's devices");
    assert.equal(monitoring.body.workstations.length, 1, "monitoring included a device from another site or a non-workstation");
    assert.equal(monitoring.body.workstations[0].deviceId, scoped.deviceA);
    assert.equal(monitoring.body.workstations[0].eventCount24h, 1, "workstation activity was not derived from the recorded event");
    await expectStatus(await request(`/devices/monitoring?lotId=${lotB}`, { token: user.token }), 403, "other site device monitoring");
    await auditContains(user.userId, ["GET", "POST", "PATCH", "DELETE"], "transactions");
    await auditContains(user.userId, ["GET", "POST", "PATCH", "DELETE"], "tickets");
    await auditContains(user.userId, ["GET", "POST", "PUT", "PATCH", "DELETE"], "staff");
    await auditContains(user.userId, ["GET", "POST", "PUT", "PATCH", "DELETE"], "pricing");
  });

  await t.test("technical admin is limited to equipment endpoints", async () => {
    const user = await login("technical_admin");
    await expectStatus(await request("/local-core/heartbeat-retention", { token: user.token }), 403, "technical admin cannot inspect global heartbeat retention status");
    const { rows: [installation] } = await pool.query(
      "SELECT id FROM local_installations WHERE lot_id=$1", [lotA],
    );
    const allAssignedInstallationsBeforeSelection = await request("/local-core/installations", { token: user.token });
    await expectStatus(allAssignedInstallationsBeforeSelection, 200, "technical admin lists all assigned installations without choosing a lot");
    assert.deepEqual(allAssignedInstallationsBeforeSelection.body.map((row) => row.id), [installation.id]);
    await pool.query("DELETE FROM user_local_installations WHERE user_id=$1", [user.userId]);
    await expectStatus(await request("/devices", { token: user.token }), 403, "technical account without an installation assignment");
    await expectStatus(await request("/local-core/status", { token: user.token }), 403, "Local Core denied without an installation assignment");
    await pool.query(
      "INSERT INTO user_local_installations (user_id,installation_id) VALUES ($1,$2)",
      [user.userId, installation.id],
    );
    const diagnosticsBeforeAgent = await request("/local-core/installations/diagnostics", { token: user.token });
    await expectStatus(diagnosticsBeforeAgent, 200, "technician reads assigned workstation status");
    assert.deepEqual(diagnosticsBeforeAgent.body.map((row) => row.installationId), [installation.id]);
    assert.equal(diagnosticsBeforeAgent.body[0].connectionStatus, "not_seen", "an installation without an agent is not reported as healthy");
    const diagnosticCheckedAt = new Date().toISOString();
    const diagnosticInput = {
      lotId: lotA,
      agentReportedAt: diagnosticCheckedAt,
      checks: {
        dns: { status: "ok", checkedAt: diagnosticCheckedAt, durationMs: 12, credential: "do-not-store" },
        clock: { status: "error", checkedAt: diagnosticCheckedAt, durationMs: 18, offsetMs: 600_000 },
        resources: { status: "unavailable", checkedAt: diagnosticCheckedAt, durationMs: 1 },
        adapters: {
          status: "error",
          checkedAt: diagnosticCheckedAt,
          durationMs: 4,
          items: [{
            name: "Adapter 1",
            state: "disconnected",
            interfaceDescription: "Private Ethernet",
            macAddress: "02-00-00-00-00-01",
            ipAddress: "192.0.2.2",
          }],
        },
      },
      apiKey: "do-not-store",
    };
    await expectStatus(await request("/local-core/sync/diagnostics", {
      method: "POST", body: diagnosticInput,
    }), 401, "workstation diagnostics require the Local Core sync credential");
    await expectStatus(await request("/local-core/sync/diagnostics", {
      method: "POST", token: syncToken, body: diagnosticInput,
    }), 200, "Local Core uploads real workstation diagnostics");
    const receivedDiagnostics = await request("/local-core/installations/diagnostics", { token: user.token });
    await expectStatus(receivedDiagnostics, 200, "technician reads the latest assigned workstation report");
    assert.deepEqual(receivedDiagnostics.body.map((row) => row.installationId), [installation.id], "diagnostics did not leak an unassigned installation");
    const workstationReport = receivedDiagnostics.body[0];
    assert.equal(workstationReport.connectionStatus, "connected");
    assert.equal(workstationReport.agentReportedAt, diagnosticCheckedAt);
    assert.ok(Number.isFinite(Date.parse(workstationReport.receivedAt)), "the cloud records when it received the report");
    assert.deepEqual(Object.fromEntries(["dns", "clock", "resources", "adapters"].map((key) => [
      key, workstationReport.checks[key].checkedAt,
    ])), {
      dns: diagnosticCheckedAt,
      clock: diagnosticCheckedAt,
      resources: diagnosticCheckedAt,
      adapters: diagnosticCheckedAt,
    }, "every diagnostic result preserves its own check timestamp");
    assert.equal(workstationReport.checks.dns.status, "ok");
    assert.equal(workstationReport.checks.clock.status, "error", "a failed clock check is not represented as success");
    assert.equal(workstationReport.checks.clock.offsetMs, 600_000);
    assert.equal(workstationReport.checks.resources.status, "unavailable");
    assert.equal(workstationReport.checks.adapters.status, "error");
    assert.deepEqual(workstationReport.checks.adapters.items, [{ name: "Adapter 1", state: "disconnected" }],
      "adapter details are reduced to a generic name and state");
    assert.equal(workstationReport.checks.dns.credential, undefined, "credential-like fields are discarded before storage");
    assert.equal(workstationReport.checks.adapters.items[0].macAddress, undefined);
    assert.equal(workstationReport.checks.adapters.items[0].ipAddress, undefined);
    assert.equal(JSON.stringify(workstationReport.checks).includes("Private Ethernet"), false,
      "adapter interface descriptions are not retained");
    const diagnosticHistory = await request(`/local-core/installations/${installation.id}/diagnostics/history?limit=20`, { token: user.token });
    await expectStatus(diagnosticHistory, 200, "technician reads history for an assigned installation");
    assert.equal(diagnosticHistory.body.length, 1);
    assert.equal(diagnosticHistory.body[0].checks.dns.credential, undefined, "history does not retain credential-like fields");
    const unavailableClockReasons = ["cloud_health_failed", "cloud_time_unavailable"];
    for (const unavailableReason of unavailableClockReasons) {
      const reasonReport = structuredClone(diagnosticInput);
      reasonReport.agentReportedAt = new Date().toISOString();
      reasonReport.checks.clock = {
        status: "unavailable",
        checkedAt: reasonReport.agentReportedAt,
        durationMs: 18,
        unavailableReason,
      };
      await expectStatus(await request("/local-core/sync/diagnostics", {
        method: "POST", token: syncToken, body: reasonReport,
      }), 200, `sync accepts clock unavailable reason ${unavailableReason}`);
    }

    const diagnosticsWithReason = await request("/local-core/installations/diagnostics", { token: user.token });
    await expectStatus(diagnosticsWithReason, 200, "technician reads clock reason codes from current diagnostics");
    assert.equal(
      diagnosticsWithReason.body[0].checks.clock.unavailableReason,
      "cloud_time_unavailable",
      "the latest reason code survives current-diagnostics storage",
    );
    const diagnosticHistoryWithReasons = await request(
      `/local-core/installations/${installation.id}/diagnostics/history?limit=20`,
      { token: user.token },
    );
    await expectStatus(diagnosticHistoryWithReasons, 200, "technician reads clock reason codes from diagnostic history");
    assert.deepEqual(
      new Set(diagnosticHistoryWithReasons.body.map((record) => record.checks.clock.unavailableReason).filter(Boolean)),
      new Set(unavailableClockReasons),
      "both allowed reason codes survive history storage",
    );

    for (const status of ["ok", "error"]) {
      const contradictoryReport = structuredClone(diagnosticInput);
      contradictoryReport.agentReportedAt = new Date().toISOString();
      contradictoryReport.checks.clock = {
        status,
        checkedAt: contradictoryReport.agentReportedAt,
        durationMs: 18,
        unavailableReason: "cloud_time_unavailable",
      };
      const contradictoryResponse = await request("/local-core/sync/diagnostics", {
        method: "POST", token: syncToken, body: contradictoryReport,
      });
      await expectStatus(contradictoryResponse, 400, `clock unavailable reason is rejected with status ${status}`);
      assert.equal(
        JSON.stringify(contradictoryResponse.body).includes("cloud_time_unavailable"),
        false,
        "validation does not echo submitted reason details",
      );
    }

    const rawErrorText = "raw cloud failure detail: private-token-should-not-persist";
    const invalidReasonReport = structuredClone(diagnosticInput);
    invalidReasonReport.agentReportedAt = new Date().toISOString();
    invalidReasonReport.checks.clock = {
      status: "unavailable",
      checkedAt: invalidReasonReport.agentReportedAt,
      durationMs: 18,
      unavailableReason: rawErrorText,
    };
    const invalidReasonResponse = await request("/local-core/sync/diagnostics", {
      method: "POST", token: syncToken, body: invalidReasonReport,
    });
    await expectStatus(invalidReasonResponse, 400, "unknown clock reason codes are rejected before storage");
    assert.equal(JSON.stringify(invalidReasonResponse.body).includes(rawErrorText), false, "validation does not echo raw error text");
    for (const checkName of ["dns", "resources", "adapters"]) {
      const invalidNonClockReasonReport = structuredClone(diagnosticInput);
      invalidNonClockReasonReport.agentReportedAt = new Date().toISOString();
      invalidNonClockReasonReport.checks[checkName] = {
        status: "unavailable",
        checkedAt: invalidNonClockReasonReport.agentReportedAt,
        durationMs: 18,
        unavailableReason: "cloud_time_unavailable",
      };
      const invalidNonClockReasonResponse = await request("/local-core/sync/diagnostics", {
        method: "POST", token: syncToken, body: invalidNonClockReasonReport,
      });
      await expectStatus(invalidNonClockReasonResponse, 400, `clock-only reason is rejected on ${checkName}`);
      assert.equal(
        JSON.stringify(invalidNonClockReasonResponse.body).includes("cloud_time_unavailable"),
        false,
        "validation does not echo an invalid non-clock reason",
      );
    }
    const diagnosticsAfterInvalidReason = await request("/local-core/installations/diagnostics", { token: user.token });
    const historyAfterInvalidReason = await request(
      `/local-core/installations/${installation.id}/diagnostics/history?limit=20`,
      { token: user.token },
    );
    assert.equal(diagnosticsAfterInvalidReason.body[0].checks.clock.unavailableReason, "cloud_time_unavailable");
    assert.equal(
      diagnosticsAfterInvalidReason.body[0].checks.clock.status,
      "unavailable",
      "contradictory statuses do not update current diagnostics",
    );
    assert.equal(historyAfterInvalidReason.body.length, 3, "an invalid reason is not written to history");
    assert.equal(
      historyAfterInvalidReason.body[0].checks.clock.status,
      "unavailable",
      "contradictory statuses do not create a diagnostic history row",
    );
    assert.equal(
      JSON.stringify([diagnosticsAfterInvalidReason.body, historyAfterInvalidReason.body]).includes(rawErrorText),
      false,
      "raw error text is never persisted in current or historical diagnostics",
    );

    const unassignedDiagnosticHistory = await request("/local-core/installations/999999/diagnostics/history", { token: user.token });
    await expectStatus(unassignedDiagnosticHistory, 404, "technician cannot enumerate unassigned diagnostic history");
    await pool.query(
      "UPDATE local_core_diagnostics SET received_at=now()-interval '3 minutes' WHERE installation_id=$1",
      [installation.id],
    );
    const disconnectedDiagnostics = await request("/local-core/installations/diagnostics", { token: user.token });
    assert.equal(disconnectedDiagnostics.body[0].connectionStatus, "disconnected", "stale reports have a distinct connection state");
    const deviceList = await request("/devices", { token: user.token });
    await expectStatus(deviceList, 200, "device list");
    assert.ok(deviceList.body.some((row) => row.id === scoped.deviceA), "technical admin cannot see assigned installation equipment");
    assert.ok(deviceList.body.every((row) => row.lotId === lotA), "technical admin saw equipment outside its installation");
    const installationList = await request(`/local-core/installations?lotId=${lotA}`, { token: user.token });
    await expectStatus(installationList, 200, "technical admin reads selected installation health");
    assert.ok(installationList.body.every((row) => row.lotId === lotA), "technical admin saw another installation's health");
    const allAssignedInstallations = await request("/local-core/installations", { token: user.token });
    await expectStatus(allAssignedInstallations, 200, "technical admin can list all assigned installations");
    assert.deepEqual(allAssignedInstallations.body.map((row) => row.id), [installation.id]);
    const assignedInstallationDetail = await request(`/local-core/installations/${installation.id}`, { token: user.token });
    await expectStatus(assignedInstallationDetail, 200, "technical admin reads assigned installation history");
    assert.ok(Array.isArray(assignedInstallationDetail.body.timelineEvents));
    const retentionAdminToken = await makeSessionToken(superAdminId);
    await expectStatus(await request("/local-core/installations/diagnostics", { token: retentionAdminToken }), 403, "only assigned technical accounts may read workstation diagnostics");
    await expectStatus(await request(`/local-core/installations/${installation.id}/diagnostics/history`, { token: retentionAdminToken }), 403, "only technical accounts may read workstation diagnostic history");
    const retentionStatus = await request("/local-core/heartbeat-retention", { token: retentionAdminToken });
    await expectStatus(retentionStatus, 200, "Super Admin reads persisted heartbeat retention status");
    assert.equal(retentionStatus.body.retentionDays, 180);
    assert.ok(["not_run", "running", "completed", "error"].includes(retentionStatus.body.status));
    assert.equal(typeof retentionStatus.body.lastDeletedRows, "number");
    await pool.query(
      `INSERT INTO local_core_heartbeat_history (installation_id,event_type,severity,status,message,occurred_at)
       SELECT $1,'heartbeat','low','received','Pagination fixture ' || value,
         now() - (value::text || ' seconds')::interval
       FROM generate_series(1,120) AS value`,
      [installation.id],
    );
    const newestPage = await request(`/local-core/installations/${installation.id}/events`, { token: user.token });
    await expectStatus(newestPage, 200, "read first chronological Local Core event page");
    assert.equal(newestPage.body.items.length, 50);
    assert.equal(newestPage.body.hasMore, true);
    assert.ok(newestPage.body.nextCursor);
    const olderPage = await request(`/local-core/installations/${installation.id}/events/${encodeURIComponent(newestPage.body.nextCursor)}`, { token: user.token });
    await expectStatus(olderPage, 200, "read next Local Core event page");
    assert.equal(olderPage.body.items.length, 50);
    assert.equal(new Set([...newestPage.body.items, ...olderPage.body.items].map((event) => event.id)).size, 100, "chronological pages must not overlap");
    const olderTimes = olderPage.body.items.map((event) => Date.parse(event.occurredAt));
    assert.ok(olderTimes.every((time, index) => index === 0 || olderTimes[index - 1] >= time), "each page is ordered newest-to-oldest");
    const retentionNow = new Date();
    const retentionCutoff = new Date(retentionNow.getTime() - LOCAL_CORE_HEARTBEAT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const expiredAt = new Date(retentionNow.getTime() - (LOCAL_CORE_HEARTBEAT_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000);
    const oneMillisecondExpiredAt = new Date(retentionCutoff.getTime() - 1);
    const batchMessagePrefix = `Retention batch heartbeat ${suffix}-`;
    const syncReceiptId = `retention-sync-${suffix}`;
    const { rows: retentionRows } = await pool.query(
      `INSERT INTO local_core_heartbeat_history
         (installation_id,event_type,severity,status,message,occurred_at)
       VALUES
         ($1,'heartbeat','low','received','Retention expired heartbeat ${suffix}',$2),
         ($1,'heartbeat','low','received','Retention recent heartbeat ${suffix}',$3),
         ($1,'heartbeat','low','received','Retention exact-cutoff heartbeat ${suffix}',$4),
         ($1,'heartbeat','low','received','Retention one-ms-expired heartbeat ${suffix}',$5)
       RETURNING id,message`,
      [installation.id, expiredAt, retentionNow, retentionCutoff, oneMillisecondExpiredAt],
    );
    await pool.query(
      `INSERT INTO local_core_heartbeat_history
         (installation_id,event_type,severity,status,message,occurred_at)
       SELECT $1,'heartbeat','low','received',$2 || row_number::text,$3
       FROM generate_series(1,5001) AS seq(row_number)`,
      [installation.id, batchMessagePrefix, oneMillisecondExpiredAt],
    );
    const { rows: [expiredCountBeforeCleanup] } = await pool.query(
      "SELECT count(*)::integer AS count FROM local_core_heartbeat_history WHERE occurred_at < $1",
      [retentionCutoff],
    );
    await pool.query(
      `INSERT INTO local_sync_receipts
         (event_id,event_type,local_session_id,payload_hash,lot_id,status,received_at)
       VALUES ($1,'retention_test',$2,'retention-test-hash',$3,'failed',$4)`,
      [syncReceiptId, `retention-session-${suffix}`, lotA, expiredAt],
    );
    try {
      const retentionResult = await cleanupLocalCoreHeartbeatHistory({ query: pool.query.bind(pool) }, retentionNow);
      assert.equal(retentionResult.deletedRows, expiredCountBeforeCleanup.count, "cleanup reports the exact number of rows deleted");
      assert.ok(retentionResult.deletedRows >= 5_000, "more than one cleanup batch is processed");
      const { rows: remainingRetentionRows } = await pool.query(
        `SELECT id,message FROM local_core_heartbeat_history
         WHERE id = ANY($1::integer[]) OR message LIKE $2 || '%'`,
        [retentionRows.map((row) => row.id), batchMessagePrefix],
      );
      assert.ok(!remainingRetentionRows.some((row) => row.message.includes("expired heartbeat")), "expired heartbeat history is removed");
      assert.ok(remainingRetentionRows.some((row) => row.message.includes("recent heartbeat")), "recent incident context is retained");
      assert.ok(remainingRetentionRows.some((row) => row.message.includes("exact-cutoff heartbeat")), "heartbeat exactly at the 180-day cutoff is retained");
      assert.ok(!remainingRetentionRows.some((row) => row.message.includes("one-ms-expired heartbeat")), "heartbeat just beyond the cutoff is deleted");
      assert.equal(remainingRetentionRows.filter((row) => row.message.startsWith(batchMessagePrefix)).length, 0, "all rows across multiple batches are removed");
      const { rows: retainedSyncReceipt } = await pool.query(
        "SELECT event_id FROM local_sync_receipts WHERE event_id=$1",
        [syncReceiptId],
      );
      assert.equal(retainedSyncReceipt.length, 1, "retention is scoped to the dedicated heartbeat-history table");
      const newestAfterCleanup = await request(`/local-core/installations/${installation.id}`, { token: user.token });
      await expectStatus(newestAfterCleanup, 200, "newest Local Core history remains available after retention");
      assert.ok(newestAfterCleanup.body.timelineEvents.some((event) => event.message.includes(`recent heartbeat ${suffix}`)));
    } finally {
      await pool.query("DELETE FROM local_sync_receipts WHERE event_id=$1", [syncReceiptId]);
    }
    await pool.query(
      "INSERT INTO local_installations (lot_id,name) VALUES ($1,$2) ON CONFLICT (lot_id) DO NOTHING",
      [lotB, `Unassigned Local Core ${suffix}`],
    );
    const { rows: [unassignedInstallation] } = await pool.query(
      "SELECT id FROM local_installations WHERE lot_id=$1",
      [lotB],
    );
    await expectStatus(
      await request(`/local-core/installations/${unassignedInstallation.id}`, { token: user.token }),
      404,
      "technical admin cannot read the history of an unassigned installation",
    );
    await expectStatus(
      await request(`/local-core/installations/${unassignedInstallation.id}/events/${encodeURIComponent(newestPage.body.nextCursor)}`, { token: user.token }),
      404,
      "every older-event page must re-enforce installation assignment scope",
    );
    await expectStatus(await request(`/local-core/installations?lotId=${lotB}`, { token: user.token }), 403, "technical admin cannot query another installation health");
    await expectStatus(await request(`/devices?lotId=${lotB}`, { token: user.token }), 403, "technical admin cannot query another installation");
    await expectStatus(await request(`/devices/${scoped.deviceB}`, { token: user.token }), 403, "technical admin cannot read another installation device");
    const superAdminToken = await makeSessionToken(superAdminId);
    const outsideConfirmation = await request(`/devices/${scoped.deviceB}/compatibility-confirmations`, {
      method: "POST",
      token: superAdminToken,
      body: { result: "compatible", note: "Xác nhận thiết bị ngoài bãi kỹ thuật." },
    });
    await expectStatus(outsideConfirmation, 201, "create an out-of-scope history record for the authorization check");
    const confirmation = await request(`/devices/${scoped.deviceA}/compatibility-confirmations`, {
      method: "POST",
      token: user.token,
      body: { result: "mismatch", note: "Kiểm tra giao thức thực tế tại thiết bị." },
    });
    await expectStatus(confirmation, 201, "technical admin confirms an assigned device");
    assert.equal(confirmation.body.actorUserId, user.userId, "confirmation records the current technician");
    assert.equal(confirmation.body.actorName, "HTTP technical_admin", "confirmation response includes the technician's name");
    const allowedHistory = await request(`/devices/compatibility-history?deviceId=${scoped.deviceA}`, { token: user.token });
    await expectStatus(allowedHistory, 200, "technical admin reads assigned device confirmation history");
    assert.ok(allowedHistory.body.some((entry) => entry.id === confirmation.body.id), "new confirmation appears immediately in device history");
    const savedConfirmation = allowedHistory.body.find((entry) => entry.id === confirmation.body.id);
    assert.equal(savedConfirmation.actorName, "HTTP technical_admin", "history identifies the technician");
    assert.equal(savedConfirmation.result, "mismatch", "history preserves the confirmation result");
    assert.equal(savedConfirmation.note, "Kiểm tra giao thức thực tế tại thiết bị.", "history preserves the technician's note");
    assert.ok(savedConfirmation.createdAt, "history includes the confirmation time");
    await expectStatus(
      await request(`/devices/compatibility-history?deviceId=${scoped.deviceB}`, { token: user.token }),
      404,
      "technical admin cannot read history for a device outside assigned installations",
    );
    await expectStatus(
      await request(`/devices/${scoped.deviceB}/compatibility-confirmations`, {
        method: "POST",
        token: user.token,
        body: { result: "compatible", note: "Xác nhận thiết bị ngoài bãi kỹ thuật." },
      }),
      403,
      "technical admin cannot record a confirmation outside assigned installations",
    );
    const scopedHistory = await request("/devices/compatibility-history", { token: user.token });
    await expectStatus(scopedHistory, 200, "technical admin reads history in assigned installations");
    assert.ok(scopedHistory.body.every((entry) => entry.deviceId !== scoped.deviceB), "unfiltered technical history excludes other installations");
    await expectStatus(
      await request("/devices/compatibility-history?deviceId=invalid", { token: user.token }),
      400,
      "invalid device history filter is rejected",
    );
    const cameraList = await request("/cameras", { token: user.token });
    await expectStatus(cameraList, 200, "installation camera list");
    assert.ok(cameraList.body.every((row) => row.lotId === lotA), "camera list leaked another installation");
    assert.ok(cameraList.body.every((row) => !("rtspUrl" in row) && !("streamUrl" in row)), "camera list must not expose private stream addresses or credentials");
    await expectStatus(await request(`/cameras/${scoped.cameraB}`, { token: user.token }), 403, "camera from another installation");
    const cameraDetails = await request(`/cameras/${scoped.cameraA}`, { token: user.token });
    await expectStatus(cameraDetails, 200, "authorized camera details");
    assert.ok(!("rtspUrl" in cameraDetails.body) && !("streamUrl" in cameraDetails.body), "camera details must redact private stream addresses and credentials");
    await expectStatus(await request(`/camera-streams/lane?lotId=${lotA}&direction=entry`), 401, "camera stream ticket endpoint requires authentication");
    await expectStatus(await request("/camera-streams/1/stream?ticket=invalid"), 401, "camera stream rejects unsigned playback tickets");
    const gatewayList = await request("/iot-gateways", { token: user.token });
    await expectStatus(gatewayList, 200, "installation gateway list");
    assert.ok(gatewayList.body.every((row) => row.lotId === lotA), "gateway list leaked another installation");
    await expectStatus(await request(`/iot-gateways/${scoped.gatewayB}`, { token: user.token }), 403, "gateway from another installation");
    const gateList = await request("/parking-gates", { token: user.token });
    await expectStatus(gateList, 200, "installation gate list");
    assert.ok(gateList.body.every((row) => row.lotId === lotA), "gate list leaked another installation");
    await expectStatus(await request(`/parking-gates/${scoped.gateB}`, { token: user.token }), 403, "gate from another installation");
    const freshEventId = randomUUID();
    const superAdmin = { token: await makeSessionToken(superAdminId) };
    await expectStatus(await request("/local-core/events/entry", {
      method: "POST", token: superAdmin.token,
      body: { eventId: freshEventId, lotId: lotA, plateNumber: `TECH-${suffix}`, vehicleType: "car" },
    }), 201, "record a Local Core event for the assigned installation");
    await expectStatus(await request(`/local-core/events/${freshEventId}`, { token: user.token }), 200, "read event from assigned installation");
    const unassignedEventId = randomUUID();
    const adminForOtherEvent = { token: await makeSessionToken(superAdminId) };
    await expectStatus(await request("/local-core/events/entry", {
      method: "POST", token: adminForOtherEvent.token,
      body: { eventId: unassignedEventId, lotId: lotB, plateNumber: `UNASSIGNED-${suffix}`, vehicleType: "car" },
    }), 201, "record a Local Core event for another installation");
    await expectStatus(await request(`/local-core/events/${unassignedEventId}`, { token: user.token }), 403, "read event from unassigned installation");
    await expectStatus(await request(`/local-core/status?lotId=${lotA}`, { token: user.token }), 200, "read Local Core status for assigned installation");
    await expectStatus(await request(`/local-core/sessions?lotId=${lotA}`, { token: user.token }), 200, "read Local Core sessions for assigned installation");
    await expectStatus(await request("/local-core/sessions?lotId=" + lotB, { token: user.token }), 403, "Local Core sessions cannot cross installation scope");
    await expectStatus(await request("/local-core/events/entry", {
      method: "POST", token: user.token,
      body: { eventId: randomBytes(16).toString("hex"), lotId: lotA, plateNumber: "BLOCKED", vehicleType: "car" },
    }), 403, "technical accounts cannot submit Local Core entry events");
    await expectStatus(await request("/partners", { token: user.token }), 403, "partner API");
    await expectStatus(await request(`/parking-lots/${lotA}`, { token: user.token }), 403, "parking lot");
    await expectStatus(await request("/partners", { method: "POST", token: user.token, body: {} }), 403, "POST partner");
    await expectStatus(await request("/partners/1", { method: "PATCH", token: user.token, body: {} }), 403, "PATCH partner");
    await expectStatus(await request("/partners/1", { method: "DELETE", token: user.token }), 403, "DELETE partner");
    await auditContains(user.userId, ["GET", "POST", "PATCH", "DELETE"]);
    await pool.query("DELETE FROM user_local_installations WHERE user_id=$1", [user.userId]);
    await expectStatus(await request("/devices", { token: user.token }), 403, "revoke installation access from an existing session");
    await expectStatus(await request("/local-core/installation-projects", { token: user.token }), 403, "revoke project access when the installation assignment is removed");
  });

  await t.test("installation project records persist and enforce installation scope", async () => {
    const assignedTechnicianId = await makeUser(
      "technical_admin", partnerA, lotA, email("installation-project-assigned"),
    );
    const otherTechnicianId = await makeUser(
      "technical_admin", partnerB, lotB, email("installation-project-other"),
    );
    const assignedToken = await makeSessionToken(assignedTechnicianId);
    const otherInstallationToken = await makeSessionToken(otherTechnicianId);
    const superAdminToken = await makeSessionToken(superAdminId);
    const { rows: [assignedInstallation] } = await pool.query(
      "SELECT id FROM local_installations WHERE lot_id=$1", [lotA],
    );
    const { rows: [otherInstallation] } = await pool.query(
      "SELECT id FROM local_installations WHERE lot_id=$1", [lotB],
    );

    const eligibleOwners = await request(
      `/local-core/installation-project-assignees?installationId=${assignedInstallation.id}`,
      { token: assignedToken },
    );
    await expectStatus(eligibleOwners, 200, "technician lists owners assigned to their installation");
    assert.ok(eligibleOwners.body.some((assignee) => assignee.id === assignedTechnicianId));

    const projectInput = {
      localInstallationId: assignedInstallation.id,
      name: `Installation project ${suffix}`,
      description: "Persisted project integration fixture",
      ownerUserId: assignedTechnicianId,
      status: "in_progress",
      progress: 25,
      startDate: "2026-10-19",
      targetHandoverDate: "2026-11-30",
      milestones: [{ title: `Handover milestone ${suffix}`, dueDate: "2026-11-20", status: "planned" }],
    };
    const createdProject = await request("/local-core/installation-projects", {
      method: "POST", token: assignedToken, body: projectInput,
    });
    await expectStatus(createdProject, 201, "technician creates a project for an assigned installation");
    assert.equal(createdProject.body.partnerId, partnerA);
    assert.equal(createdProject.body.lotId, lotA);
    assert.equal(createdProject.body.ownerUserId, assignedTechnicianId);
    assert.equal(createdProject.body.milestones[0].title, projectInput.milestones[0].title);
    assert.equal(createdProject.body.history[0].changedByUserId, assignedTechnicianId);
    assert.equal(createdProject.body.history[0].changedByName, "HTTP technical_admin");

    const projectUpdate = await request(`/local-core/installation-projects/${createdProject.body.id}`, {
      method: "PATCH",
      token: assignedToken,
      body: {
        status: "blocked",
        progress: 55,
        milestones: [{ title: `Handover milestone updated ${suffix}`, dueDate: "2026-11-25", status: "in_progress" }],
      },
    });
    await expectStatus(projectUpdate, 200, "technician updates project progress, status, and milestones");
    assert.equal(projectUpdate.body.status, "blocked");
    assert.equal(projectUpdate.body.progress, 55);
    assert.equal(projectUpdate.body.milestones[0].title, `Handover milestone updated ${suffix}`);
    assert.equal(projectUpdate.body.history[0].eventType, "status_and_progress_changed");
    assert.equal(projectUpdate.body.history[0].previousStatus, "in_progress");
    assert.equal(projectUpdate.body.history[0].newStatus, "blocked");
    assert.equal(projectUpdate.body.history[0].previousProgress, 25);
    assert.equal(projectUpdate.body.history[0].newProgress, 55);
    assert.equal(projectUpdate.body.history[0].changedByUserId, assignedTechnicianId);
    assert.ok(projectUpdate.body.history[0].changedAt);

    const { rows: [savedProject] } = await pool.query(
      "SELECT status, progress FROM installation_projects WHERE id=$1", [createdProject.body.id],
    );
    assert.deepEqual(savedProject, { status: "blocked", progress: 55 }, "project update reached PostgreSQL");
    const { rows: [savedMilestone] } = await pool.query(
      "SELECT title, status FROM installation_project_milestones WHERE project_id=$1", [createdProject.body.id],
    );
    assert.deepEqual(savedMilestone, {
      title: `Handover milestone updated ${suffix}`,
      status: "in_progress",
    }, "milestone update reached PostgreSQL");
    const { rows: historyRows } = await pool.query(
      `SELECT previous_status, new_status, previous_progress, new_progress, changed_by_user_id
       FROM installation_project_history WHERE project_id=$1 ORDER BY id DESC LIMIT 1`,
      [createdProject.body.id],
    );
    assert.deepEqual(historyRows[0], {
      previous_status: "in_progress",
      new_status: "blocked",
      previous_progress: 25,
      new_progress: 55,
      changed_by_user_id: assignedTechnicianId,
    }, "history values and actor reached PostgreSQL");

    const otherProject = await request("/local-core/installation-projects", {
      method: "POST",
      token: superAdminToken,
      body: {
        ...projectInput,
        localInstallationId: otherInstallation.id,
        name: `Out-of-scope project ${suffix}`,
        ownerUserId: otherTechnicianId,
      },
    });
    await expectStatus(otherProject, 201, "super admin creates a project in another installation");
    const assignedProjects = await request("/local-core/installation-projects", { token: assignedToken });
    await expectStatus(assignedProjects, 200, "technician lists projects in assigned scope");
    assert.ok(assignedProjects.body.some((project) => project.id === createdProject.body.id));
    assert.ok(!assignedProjects.body.some((project) => project.id === otherProject.body.id), "project list leaked another installation");
    await expectStatus(
      await request(`/local-core/installation-projects/${otherProject.body.id}`, {
        method: "PATCH", token: assignedToken, body: { progress: 60 },
      }),
      404,
      "technician cannot update a project in another installation",
    );
    await expectStatus(
      await request("/local-core/installation-projects", {
        method: "POST",
        token: assignedToken,
        body: { ...projectInput, localInstallationId: otherInstallation.id, ownerUserId: otherTechnicianId },
      }),
      404,
      "technician cannot create a project in another installation",
    );
    await expectStatus(
      await request(`/local-core/installation-project-assignees?installationId=${otherInstallation.id}`, { token: assignedToken }),
      404,
      "technician cannot list owners from another installation",
    );
    await expectStatus(
      await request("/local-core/installation-projects", {
        method: "POST", token: assignedToken, body: { ...projectInput, ownerUserId: otherTechnicianId },
      }),
      400,
      "project owner must be assigned to the same installation",
    );
    const otherProjects = await request("/local-core/installation-projects", { token: otherInstallationToken });
    await expectStatus(otherProjects, 200, "second technician can read their assigned installation projects");
    assert.ok(otherProjects.body.some((project) => project.id === otherProject.body.id));
    await expectStatus(
      await request("/local-core/installation-projects", { token: await makeSessionToken(partnerAdminUserId) }),
      403,
      "partner administrators cannot access technical project records",
    );
    await expectStatus(
      await request("/local-core/installation-projects", { token: superAdminToken }),
      200,
      "super admin can read project records across installations",
    );

    await pool.query("DELETE FROM user_local_installations WHERE user_id=$1", [assignedTechnicianId]);
    await expectStatus(
      await request("/local-core/installation-projects", { token: assignedToken }),
      403,
      "project access ends when installation assignment is removed",
    );
    await expectStatus(
      await request(`/local-core/installation-projects/${createdProject.body.id}`, {
        method: "PATCH", token: assignedToken, body: { progress: 60 },
      }),
      403,
      "technician cannot update a project after its installation assignment is revoked",
    );
  });

  await t.test("global alert decisions audit the actor and outcome without storing alert contents", async () => {
    const superAdminToken = await issueToken(superAdminId);
    const nonAdminToken = await issueToken(lotAdminUserId);
    const sensitiveMarker = `private-alert-detail-${suffix}`;
    const { rows: [alert] } = await pool.query(
      `INSERT INTO alerts (alert_type,severity,message,details,status)
       VALUES ('cleanup_warning_audit_test','high',$1,$2,'open') RETURNING id`,
      [`Cleanup warning ${sensitiveMarker}`, JSON.stringify({ evidence: sensitiveMarker })],
    );
    try {
      await expectStatus(await request(`/system-logs/alerts/${alert.id}/status`, {
        method: "PATCH", token: superAdminToken, body: { status: "acknowledged" },
      }), 200, "Super Admin acknowledgement succeeds");
      await expectStatus(await request(`/system-logs/alerts/${alert.id}/status`, {
        method: "PATCH", token: superAdminToken, body: { status: "resolved" },
      }), 200, "Super Admin resolution succeeds");
      await expectStatus(await request(`/system-logs/alerts/${alert.id}/status`, {
        method: "PATCH", token: nonAdminToken, body: { status: "acknowledged" },
      }), 403, "non-Super Admin alert decision is denied");

      const expected = [
        { action: "alert.acknowledged", actor: superAdminId, outcome: "success" },
        { action: "alert.resolved", actor: superAdminId, outcome: "success" },
        { action: "alert.acknowledged", actor: lotAdminUserId, outcome: "failure" },
      ];
      const deadline = Date.now() + 3000;
      let auditRows = [];
      while (Date.now() < deadline) {
        const result = await pool.query(
          `SELECT action, resource, resource_id, actor_user_id, outcome
           FROM api_audit_logs
           WHERE resource='global_alert' AND resource_id=$1
           ORDER BY id`,
          [String(alert.id)],
        );
        auditRows = result.rows;
        if (auditRows.length === expected.length) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.deepEqual(auditRows.map((row) => ({
        action: row.action, actor: row.actor_user_id, outcome: row.outcome,
      })), expected, "each decision records its action, actor, and HTTP outcome");
      assert.ok(auditRows.every((row) => row.resource === "global_alert" && row.resource_id === String(alert.id)));
      assert.ok(!JSON.stringify(auditRows).includes(sensitiveMarker), "audit rows do not copy alert message or details");
    } finally {
      await pool.query("DELETE FROM alerts WHERE id=$1", [alert.id]);
      await pool.query(
        "DELETE FROM api_audit_logs WHERE resource='global_alert' AND resource_id=$1",
        [String(alert.id)],
      );
    }
  });

  await t.test("cleanup previews are read-only, require exact names, and preserve new links", async () => {
    const admin = await login("super_admin");
    const emptyPartner = await makePartner("cleanup-empty");
    const emptyPartnerPreview = await request(`/partners/${emptyPartner}/cleanup-preview`, { token: admin.token });
    await expectStatus(emptyPartnerPreview, 200, "read-only partner cleanup preview");
    assert.equal(emptyPartnerPreview.body.action, "delete");
    const { rows: [partnerAfterPreview] } = await pool.query("SELECT status FROM partners WHERE id=$1", [emptyPartner]);
    assert.equal(partnerAfterPreview.status, "active", "preview must not mutate a partner");

    const wrongPartnerName = await request(`/partners/${emptyPartner}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: `${emptyPartnerPreview.body.target.name} `, previewToken: emptyPartnerPreview.body.previewToken },
    });
    await expectStatus(wrongPartnerName, 400, "partner cleanup with a mismatched confirmation name");
    assert.ok(wrongPartnerName.body.preview, "mismatched partner confirmation returns the current preview");
    await expectStatus(await request(`/partners/${emptyPartner}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: emptyPartnerPreview.body.target.name, previewToken: emptyPartnerPreview.body.previewToken },
    }), 200, "confirm deletion of an unlinked partner");
    const { rows: [deletedPartner] } = await pool.query("SELECT id FROM partners WHERE id=$1", [emptyPartner]);
    assert.equal(deletedPartner, undefined, "confirmed unlinked partner is deleted");

    const lotPartner = await makePartner("cleanup-lot-empty");
    const emptyLot = await makeLot(lotPartner, "cleanup-empty");
    const emptyLotPreview = await request(`/parking-lots/${emptyLot}/cleanup-preview`, { token: admin.token });
    await expectStatus(emptyLotPreview, 200, "read-only parking lot cleanup preview");
    assert.equal(emptyLotPreview.body.action, "delete");
    const { rows: [lotAfterPreview] } = await pool.query("SELECT status FROM parking_lots WHERE id=$1", [emptyLot]);
    assert.equal(lotAfterPreview.status, "active", "preview must not mutate a parking lot");
    const wrongLotName = await request(`/parking-lots/${emptyLot}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: `${emptyLotPreview.body.target.name} `, previewToken: emptyLotPreview.body.previewToken },
    });
    await expectStatus(wrongLotName, 400, "parking lot cleanup with a mismatched confirmation name");
    assert.ok(wrongLotName.body.preview, "mismatched lot confirmation returns the current preview");
    await expectStatus(await request(`/parking-lots/${emptyLot}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: emptyLotPreview.body.target.name, previewToken: emptyLotPreview.body.previewToken },
    }), 200, "confirm deletion of an unlinked parking lot");

    const changingPartner = await makePartner("cleanup-partner-changed");
    const originalPartnerPreview = await request(`/partners/${changingPartner}/cleanup-preview`, { token: admin.token });
    const newLinkedLot = await makeLot(changingPartner, "cleanup-partner-new-link");
    const stalePartnerConfirmation = await request(`/partners/${changingPartner}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: originalPartnerPreview.body.target.name, previewToken: originalPartnerPreview.body.previewToken },
    });
    await expectStatus(stalePartnerConfirmation, 409, "reject stale partner preview token");
    assert.equal(stalePartnerConfirmation.body.preview.beforeCounts.parkingLots, 1, "stale token response contains fresh partner counts");
    assert.equal(stalePartnerConfirmation.body.preview.action, "deactivate");
    const { rows: [unchangedPartner] } = await pool.query("SELECT status FROM partners WHERE id=$1", [changingPartner]);
    assert.equal(unchangedPartner.status, "active", "stale preview must not change partner status");
    const freshPartnerPreview = stalePartnerConfirmation.body.preview;
    const deactivatePartner = await request(`/partners/${changingPartner}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: freshPartnerPreview.target.name, previewToken: freshPartnerPreview.previewToken },
    });
    await expectStatus(deactivatePartner, 200, "confirm deactivation with fresh partner preview");
    assert.equal(deactivatePartner.body.action, "deactivate");
    const { rows: [preservedPartnerLink] } = await pool.query(
      `SELECT p.status, count(l.id)::int AS lots
       FROM partners p LEFT JOIN parking_lots l ON l.partner_id=p.id
       WHERE p.id=$1 GROUP BY p.id`,
      [changingPartner],
    );
    assert.equal(preservedPartnerLink.status, "suspended");
    assert.equal(preservedPartnerLink.lots, 1, `linked lot ${newLinkedLot} must not be deleted`);

    const changedLotPartner = await makePartner("cleanup-lot-changed");
    const changedLot = await makeLot(changedLotPartner, "cleanup-lot-changed");
    const originalLotPreview = await request(`/parking-lots/${changedLot}/cleanup-preview`, { token: admin.token });
    const linkedSession = await makeSession(changedLot, "cleanup-new-session", "completed");
    const staleLotConfirmation = await request(`/parking-lots/${changedLot}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: originalLotPreview.body.target.name, previewToken: originalLotPreview.body.previewToken },
    });
    await expectStatus(staleLotConfirmation, 409, "reject stale parking lot preview token");
    assert.equal(staleLotConfirmation.body.preview.beforeCounts.sessions, 1, "stale token response contains fresh session counts");
    assert.equal(staleLotConfirmation.body.preview.action, "deactivate");
    const freshLotPreview = staleLotConfirmation.body.preview;
    const deactivateLot = await request(`/parking-lots/${changedLot}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: freshLotPreview.target.name, previewToken: freshLotPreview.previewToken },
    });
    await expectStatus(deactivateLot, 200, "confirm deactivation with fresh parking lot preview");
    assert.equal(deactivateLot.body.action, "deactivate");
    const { rows: [preservedLotLink] } = await pool.query(
      `SELECT l.status, count(s.id)::int AS sessions
       FROM parking_lots l LEFT JOIN parking_sessions s ON s.lot_id=l.id
       WHERE l.id=$1 GROUP BY l.id`,
      [changedLot],
    );
    assert.equal(preservedLotLink.status, "inactive");
    assert.equal(preservedLotLink.sessions, 1, `linked session ${linkedSession} must not be deleted`);
  });

  await t.test("financial transactions and active sessions block cleanup", async () => {
    const admin = await login("super_admin");
    const activePartner = await makePartner("cleanup-active-session");
    const activeLot = await makeLot(activePartner, "cleanup-active-session");
    await makeSession(activeLot, "cleanup-active-session");
    const partnerPreview = await request(`/partners/${activePartner}/cleanup-preview`, { token: admin.token });
    const lotPreview = await request(`/parking-lots/${activeLot}/cleanup-preview`, { token: admin.token });
    assert.equal(partnerPreview.body.action, "blocked");
    assert.equal(partnerPreview.body.beforeCounts.activeSessions, 1);
    assert.equal(lotPreview.body.action, "blocked");
    assert.equal(lotPreview.body.beforeCounts.activeSessions, 1);
    await expectStatus(await request(`/partners/${activePartner}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: partnerPreview.body.target.name, previewToken: partnerPreview.body.previewToken },
    }), 409, "active session blocks partner cleanup");
    await expectStatus(await request(`/parking-lots/${activeLot}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: lotPreview.body.target.name, previewToken: lotPreview.body.previewToken },
    }), 409, "active session blocks parking lot cleanup");

    const transactionPartner = await makePartner("cleanup-transaction");
    const transactionLot = await makeLot(transactionPartner, "cleanup-transaction");
    const completedSession = await makeSession(transactionLot, "cleanup-transaction", "completed");
    await makeTransaction(transactionPartner, transactionLot, completedSession);
    const partnerTransactionPreview = await request(`/partners/${transactionPartner}/cleanup-preview`, { token: admin.token });
    const lotTransactionPreview = await request(`/parking-lots/${transactionLot}/cleanup-preview`, { token: admin.token });
    assert.equal(partnerTransactionPreview.body.action, "blocked");
    assert.equal(partnerTransactionPreview.body.beforeCounts.transactions, 1);
    assert.equal(lotTransactionPreview.body.action, "blocked");
    assert.equal(lotTransactionPreview.body.beforeCounts.transactions, 1);
    await expectStatus(await request(`/partners/${transactionPartner}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: partnerTransactionPreview.body.target.name, previewToken: partnerTransactionPreview.body.previewToken },
    }), 409, "financial transaction blocks partner cleanup");
    await expectStatus(await request(`/parking-lots/${transactionLot}/cleanup`, {
      method: "POST", token: admin.token,
      body: { confirmation: lotTransactionPreview.body.target.name, previewToken: lotTransactionPreview.body.previewToken },
    }), 409, "financial transaction blocks parking lot cleanup");
    const { rows: [preservedBlockers] } = await pool.query(
      `SELECT p.status AS partner_status, l.status AS lot_status,
              (SELECT count(*)::int FROM transactions WHERE partner_id=p.id) AS transactions,
              (SELECT count(*)::int FROM parking_sessions WHERE lot_id=l.id AND status='active') AS active_sessions
       FROM partners p JOIN parking_lots l ON l.partner_id=p.id WHERE p.id=$1`,
      [transactionPartner],
    );
    assert.equal(preservedBlockers.partner_status, "active");
    assert.equal(preservedBlockers.lot_status, "active");
    assert.equal(preservedBlockers.transactions, 1);
    assert.equal(preservedBlockers.active_sessions, 0);
  });

  await t.test("Support/NOC transaction access requires a same-site active grant and records its lifecycle", async () => {
    const partner = await makePartner("support-noc-lifecycle");
    const assignedLot = await makeLot(partner, "support-noc-assigned");
    const anotherAssignedLot = await makeLot(partner, "support-noc-another-assigned");
    const outsideLot = await makeLot(partner, "support-noc-outside");
    await pool.query("UPDATE parking_lots SET city='Hà Nội' WHERE id=$1", [assignedLot]);
    await pool.query("UPDATE parking_lots SET city='Hà Nội' WHERE id=$1", [anotherAssignedLot]);
    await pool.query("UPDATE parking_lots SET city='Đà Nẵng' WHERE id=$1", [outsideLot]);
    const assignedSession = await makeSession(assignedLot, "support-noc-assigned", "completed");
    const outsideSession = await makeSession(outsideLot, "support-noc-outside", "completed");
    const assignedTransaction = await makeTransaction(partner, assignedLot, assignedSession);
    const outsideTransaction = await makeTransaction(partner, outsideLot, outsideSession);
    const supportUserId = await makeUser("support_noc", null, null, email("support-noc-lifecycle"));
    await pool.query("UPDATE users SET assigned_provinces=$1::text[] WHERE id=$2", [["Hà Nội"], supportUserId]);
    const otherSupportUserId = await makeUser("support_noc", null, null, email("support-noc-peer"));
    await pool.query("UPDATE users SET assigned_provinces=$1::text[] WHERE id=$2", [["Hà Nội"], otherSupportUserId]);
    const secondAdminId = await makeUser("super_admin", null, null, email("support-noc-reviewer-race"));
    const supportToken = await makeSessionToken(supportUserId);
    const otherSupportToken = await makeSessionToken(otherSupportUserId);
    const adminToken = await makeSessionToken(superAdminId);
    const secondAdminToken = await makeSessionToken(secondAdminId);
    await pool.query("DELETE FROM support_access_sla_settings");
    const supportSla = await request("/support-access/sla", { token: supportToken });
    await expectStatus(supportSla, 200, "Support/NOC can read the default shared SLA threshold when no setting exists");
    assert.equal(supportSla.body.overdueAfterMinutes, 30);
    assert.equal(supportSla.body.defaultOverdueAfterMinutes, 30);
    const adminSla = await request("/support-access/sla", { token: adminToken });
    await expectStatus(adminSla, 200, "Super Admin reads the same shared SLA threshold");
    assert.equal(adminSla.body.overdueAfterMinutes, supportSla.body.overdueAfterMinutes);
    await expectStatus(await request("/support-access/sla", { token: supportToken, method: "PUT", body: { overdueAfterMinutes: 45 } }), 403,
      "Support/NOC cannot change the shared SLA threshold");
    for (const overdueAfterMinutes of [0, 1441, 30.5, "45", null]) {
      await expectStatus(await request("/support-access/sla", {
        token: adminToken, method: "PUT", body: { overdueAfterMinutes },
      }), 400, `invalid SLA threshold ${JSON.stringify(overdueAfterMinutes)} is rejected`);
    }
    const updatedSla = await request("/support-access/sla", {
      token: adminToken, method: "PUT", body: { overdueAfterMinutes: 45 },
    });
    await expectStatus(updatedSla, 200, "Super Admin can update a valid SLA threshold");
    assert.equal(updatedSla.body.overdueAfterMinutes, 45);
    const sharedUpdatedSla = await request("/support-access/sla", { token: supportToken });
    assert.equal(sharedUpdatedSla.body.overdueAfterMinutes, 45, "Support/NOC observes the Super Admin's persisted value");
    const { rows: [slaAudit] } = await pool.query(
      `SELECT actor_user_id, action, outcome FROM api_audit_logs
       WHERE resource='support_access_sla' AND resource_id='1'
       ORDER BY id DESC LIMIT 1`,
    );
    assert.equal(slaAudit.actor_user_id, superAdminId);
    assert.equal(slaAudit.action, "support_access.sla_updated");
    assert.deepEqual(JSON.parse(slaAudit.outcome), {
      previousOverdueAfterMinutes: 30,
      overdueAfterMinutes: 45,
    });
    await pool.query("UPDATE support_access_sla_settings SET overdue_after_minutes=30 WHERE id=1");

    await expectStatus(await request(`/transactions?lotId=${assignedLot}`, { token: supportToken }), 403,
      "Support/NOC cannot read transactions without an approved grant");
    await expectStatus(await request("/support-access", {
      method: "POST", token: supportToken,
      body: { lotId: outsideLot, reason: "Check a reported issue outside my assigned sites" },
    }), 403, "Support/NOC cannot request access outside its assigned province");

    const concurrentRequests = await Promise.all([
      request("/support-access", {
        method: "POST", token: supportToken,
        body: { lotId: assignedLot, reason: "Investigate a reported payment discrepancy for this site" },
      }),
      request("/support-access", {
        method: "POST", token: supportToken,
        body: { lotId: assignedLot, reason: "Review a concurrent request for the same site" },
      }),
    ]);
    assert.deepEqual(concurrentRequests.map((response) => response.status).sort(), [201, 409],
      "concurrent requests for the same user and site produce one pending request");
    const firstRequest = concurrentRequests.find((response) => response.status === 201);
    const conflictRequest = concurrentRequests.find((response) => response.status === 409);
    assert.equal(conflictRequest.body.error, "Đã có yêu cầu truy cập chờ duyệt cho bãi này.");
    const { rows: pendingRequestRows } = await pool.query(
      "SELECT count(*)::int AS count FROM support_access_grants WHERE requester_id=$1 AND lot_id=$2 AND status='requested'",
      [supportUserId, assignedLot],
    );
    assert.equal(pendingRequestRows[0].count, 1, "database contains only one pending request");
    const pendingToReject = await request("/support-access", {
      method: "POST", token: supportToken,
      body: { lotId: anotherAssignedLot, reason: "Investigate a separate assigned site issue" },
    });
    await expectStatus(pendingToReject, 201, "the same requester can have a pending request for a different site");
    const rejectedGrantId = pendingToReject.body.id;
    await pool.query("UPDATE support_access_grants SET created_at=now() - interval '2 hours' WHERE id=$1", [rejectedGrantId]);
    const overdueBeforeReject = await request("/support-access/alerts", { token: supportToken });
    await expectStatus(overdueBeforeReject, 200, "Support/NOC can view overdue-access alerts for assigned sites");
    const rejectionOverdueAlert = overdueBeforeReject.body.find((alert) =>
      JSON.parse(alert.details).supportAccessGrantId === rejectedGrantId);
    assert.ok(rejectionOverdueAlert, "an overdue pending request creates an alert");
    const rejectionAlertDetails = JSON.parse(rejectionOverdueAlert.details);
    assert.match(rejectionAlertDetails.lotName, /support-noc-another-assigned/);
    assert.equal(rejectionAlertDetails.requesterName, "HTTP support_noc");
    assert.ok(rejectionAlertDetails.waitingMinutes >= 120);
    assert.match(rejectionAlertDetails.linkTo, new RegExp(`requestId=${rejectedGrantId}$`));
    const alertsAfterRepeatedRead = await request("/support-access/alerts", { token: supportToken });
    assert.equal(alertsAfterRepeatedRead.body.filter((alert) =>
      JSON.parse(alert.details).supportAccessGrantId === rejectedGrantId).length, 1,
    "re-reading alerts does not create duplicates");
    await expectStatus(await request("/support-access", {
      method: "POST", token: otherSupportToken,
      body: { lotId: assignedLot, reason: "Investigate the same site under a separate support account" },
    }), 201, "a different requester can have a pending request for the same site");
    const firstGrantId = firstRequest.body.id;
    await pool.query("UPDATE support_access_grants SET created_at=now() - interval '2 hours' WHERE id=$1", [firstGrantId]);
    const overdueForApproval = await request("/support-access/alerts", { token: supportToken });
    assert.ok(overdueForApproval.body.some((alert) =>
      JSON.parse(alert.details).supportAccessGrantId === firstGrantId),
    "overdue alert is generated for an access request that will later be approved");
    await pool.query(
      `UPDATE support_access_grants
       SET rejected_by=$1, rejected_at=now(), rejection_reason=$2
       WHERE id=$3`,
      [superAdminId, "Stale rejection details must remain private", firstGrantId],
    );
    const rejectionReason = "Request does not include a valid incident reference";
    await expectStatus(await request(`/support-access/${rejectedGrantId}/reject`, {
      method: "POST", token: supportToken, body: { reason: rejectionReason },
    }), 403, "only Super Admin can reject a temporary access request");
    await expectStatus(await request(`/support-access/${rejectedGrantId}/reject`, {
      method: "POST", token: adminToken, body: { reason: "short" },
    }), 400, "rejection requires a reason with sufficient detail");
    const rejected = await request(`/support-access/${rejectedGrantId}/reject`, {
      method: "POST", token: adminToken, body: { reason: rejectionReason },
    });
    await expectStatus(rejected, 200, "Super Admin can reject a pending request with a reason");
    assert.equal(rejected.body.status, "rejected");
    assert.equal(rejected.body.rejectionReason, rejectionReason);
    assert.equal(rejected.body.rejectedBy, superAdminId);
    assert.ok(rejected.body.rejectedAt);
    const rejectionAlertHistory = await request("/system-logs/alerts?limit=100", { token: adminToken });
    const resolvedAfterRejection = rejectionAlertHistory.body.find((alert) =>
      JSON.parse(alert.details ?? "{}").supportAccessGrantId === rejectedGrantId);
    assert.equal(resolvedAfterRejection.status, "resolved", "rejecting a request closes its overdue alert");
    await expectStatus(await request(`/support-access/${rejectedGrantId}/approve`, {
      method: "POST", token: adminToken, body: { hours: 1 },
    }), 409, "rejected requests cannot be approved later");
    await expectStatus(await request(`/support-access/${rejectedGrantId}/reject`, {
      method: "POST", token: adminToken, body: { reason: rejectionReason },
    }), 409, "a request can only be rejected once");
    const requesterGrantRows = await request("/support-access", { token: supportToken });
    await expectStatus(requesterGrantRows, 200, "requester can view their access request history");
    const requesterPendingGrant = requesterGrantRows.body.find((grant) => grant.id === firstGrantId);
    assert.equal(requesterPendingGrant.status, "requested");
    assert.ok(requesterPendingGrant.createdAt, "pending access history includes its request time for the wait indicator");
    assert.ok(Number.isFinite(Date.parse(requesterPendingGrant.createdAt)), "pending request time is serialized as a valid timestamp");
    assert.equal(requesterPendingGrant.approvedBy, null, "pending history does not expose an approval reviewer ID");
    assert.equal(requesterPendingGrant.approvedByName, null, "pending history does not expose an approval reviewer");
    assert.equal(requesterPendingGrant.approvedAt, null, "pending history does not expose an approval time");
    assert.equal(requesterPendingGrant.rejectedBy, null, "pending history does not expose a rejection reviewer ID");
    assert.equal(requesterPendingGrant.rejectedByName, null, "pending history does not expose a rejection reviewer");
    assert.equal(requesterPendingGrant.rejectedAt, null, "pending history does not expose a rejection time");
    assert.equal(requesterPendingGrant.rejectionReason, null, "pending history does not expose a rejection reason");
    const visibleRejectedGrant = requesterGrantRows.body.find((grant) => grant.id === rejectedGrantId);
    assert.equal(visibleRejectedGrant.status, "rejected");
    assert.equal(visibleRejectedGrant.rejectionReason, rejectionReason, "requester can see the rejection reason");
    assert.equal(visibleRejectedGrant.rejectedBy, superAdminId);
    assert.equal(visibleRejectedGrant.rejectedByName, "HTTP super_admin", "requester can see who rejected their request");
    assert.ok(visibleRejectedGrant.rejectedAt, "requester can see when the request was rejected");
    assert.equal(visibleRejectedGrant.approvedBy, null, "rejected history does not expose an approval reviewer ID");
    assert.equal(visibleRejectedGrant.approvedByName, null, "rejected history does not expose an approval reviewer");
    assert.equal(visibleRejectedGrant.approvedAt, null, "rejected history does not expose an approval time");
    const adminGrantRows = await request("/support-access", { token: adminToken });
    await expectStatus(adminGrantRows, 200, "Super Admin can view access request history");
    const adminPendingGrant = adminGrantRows.body.find((grant) => grant.id === firstGrantId);
    assert.equal(adminPendingGrant.status, "requested");
    assert.equal(adminPendingGrant.rejectedBy, null, "Super Admin history does not expose a pending grant's stale reviewer ID");
    assert.equal(adminPendingGrant.rejectedByName, null, "Super Admin history does not expose a pending grant's stale reviewer");
    assert.equal(adminPendingGrant.rejectedAt, null, "Super Admin history does not expose a pending grant's stale rejection time");
    assert.equal(adminPendingGrant.rejectionReason, null, "Super Admin history does not expose a pending grant's stale rejection reason");
    const adminRejectedGrant = adminGrantRows.body.find((grant) => grant.id === rejectedGrantId);
    assert.equal(adminRejectedGrant.rejectedByName, "HTTP super_admin", "Super Admin sees the reviewer name in history");
    assert.ok(adminRejectedGrant.rejectedAt, "Super Admin sees the decision time in history");
    const otherRequesterGrantRows = await request("/support-access", { token: otherSupportToken });
    await expectStatus(otherRequesterGrantRows, 200, "another requester can view their own access history");
    assert.equal(otherRequesterGrantRows.body.some((grant) => grant.id === rejectedGrantId), false,
      "another requester cannot see the rejected request or reviewer identity");
    const partnerAdminToken = await makeSessionToken(partnerAdminUserId);
    await expectStatus(await request("/support-access", { token: partnerAdminToken }), 403,
      "roles without access-history permission cannot read reviewer details");
    await expectStatus(await request(`/support-access/${firstGrantId}/approve`, {
      method: "POST", token: supportToken, body: { hours: 1 },
    }), 403, "a requester cannot approve their own temporary access");
    await expectStatus(await request(`/support-access/${firstGrantId}/approve`, {
      method: "POST", token: adminToken, body: { hours: 5 },
    }), 400, "approval cannot exceed the four-hour maximum");
    const approved = await request(`/support-access/${firstGrantId}/approve`, {
      method: "POST", token: adminToken, body: { hours: 1 },
    });
    await expectStatus(approved, 200, "Super Admin approves a bounded access window");
    assert.equal(approved.body.status, "approved");
    assert.equal(approved.body.approvedBy, superAdminId);
    assert.ok(new Date(approved.body.expiresAt).getTime() > Date.now());
    const approvedGrantHistory = await request("/support-access", { token: adminToken });
    await expectStatus(approvedGrantHistory, 200, "Super Admin can inspect approved access history");
    const approvedGrantRow = approvedGrantHistory.body.find((grant) => grant.id === firstGrantId);
    assert.equal(approvedGrantRow.status, "approved");
    assert.equal(approvedGrantRow.approvedBy, superAdminId);
    assert.equal(approvedGrantRow.approvedByName, "HTTP super_admin", "approved history identifies the approving administrator");
    assert.ok(approvedGrantRow.approvedAt, "approved history identifies the approval time");
    assert.equal(new Date(approvedGrantRow.approvedAt).toISOString(), approved.body.reviewedAt,
      "approval history time matches the decision time recorded during approval");
    assert.equal(approvedGrantRow.rejectedBy, null, "approved history does not expose a stale rejection reviewer ID");
    assert.equal(approvedGrantRow.rejectedByName, null, "approved history does not expose a stale rejection reviewer");
    assert.equal(approvedGrantRow.rejectedAt, null, "approved history does not expose a stale rejection time");
    assert.equal(approvedGrantRow.rejectionReason, null, "approved history does not expose a stale rejection reason");
    const requesterApprovedHistory = await request("/support-access", { token: supportToken });
    const requesterApprovedGrantRow = requesterApprovedHistory.body.find((grant) => grant.id === firstGrantId);
    assert.equal(requesterApprovedGrantRow.approvedByName, "HTTP super_admin");
    assert.ok(requesterApprovedGrantRow.approvedAt);
    const approvedAlertHistory = await request("/system-logs/alerts?limit=100", { token: adminToken });
    const resolvedAfterApproval = approvedAlertHistory.body.find((alert) =>
      JSON.parse(alert.details ?? "{}").supportAccessGrantId === firstGrantId);
    assert.equal(resolvedAfterApproval.status, "resolved", "approving a request closes its overdue alert");
    assert.equal(requesterApprovedGrantRow.approvedAt, approvedGrantRow.approvedAt,
      "requester and Super Admin see the same approval time for the requester's grant");
    const otherRequesterApprovedHistory = await request("/support-access", { token: otherSupportToken });
    assert.equal(otherRequesterApprovedHistory.body.some((grant) => grant.id === firstGrantId), false,
      "another requester cannot see the approved request or reviewer identity");

    const allowedRead = await request(`/transactions?lotId=${assignedLot}`, { token: supportToken });
    await expectStatus(allowedRead, 200, "active grant permits transaction reads for its site");
    assert.ok(allowedRead.body.some((row) => row.id === assignedTransaction));
    await expectStatus(await request(`/transactions?lotId=${outsideLot}`, { token: supportToken }), 403,
      "an active grant cannot be reused for another site");
    await expectStatus(await request("/payment-orders", {
      method: "POST", token: supportToken, body: { lotId: assignedLot, amount: 12 },
    }), 403, "temporary read access never authorizes payment actions");
    await expectStatus(await request(`/transactions/${assignedTransaction}/refund`, {
      method: "POST", token: supportToken, body: { reason: "support test" },
    }), 403, "temporary read access never authorizes refunds");
    await expectStatus(await request(`/parking-gates/${scoped.gateA}/open`, {
      method: "POST", token: supportToken, body: { reason: "support test" },
    }), 403, "temporary read access never authorizes barrier control");
    await expectStatus(await request(`/support-access/${firstGrantId}/revoke`, {
      method: "POST", token: supportToken,
    }), 403, "only Super Admin can revoke a grant");

    await pool.query("UPDATE support_access_grants SET expires_at=now() - interval '1 second' WHERE id=$1", [firstGrantId]);
    await expectStatus(await request(`/transactions?lotId=${assignedLot}`, { token: supportToken }), 403,
      "expired grants stop permitting transaction reads");
    const expiredHistory = await request("/support-access", { token: supportToken });
    const expiredGrantRow = expiredHistory.body.find((grant) => grant.id === firstGrantId);
    assert.equal(expiredGrantRow.approvedBy, superAdminId, "expired access history retains the approval reviewer ID");
    assert.equal(expiredGrantRow.approvedByName, "HTTP super_admin", "expired access history retains who approved the grant");
    assert.equal(new Date(expiredGrantRow.approvedAt).toISOString(), approved.body.reviewedAt,
      "expired access history retains the approval time");

    const secondRequest = await request("/support-access", {
      method: "POST", token: supportToken,
      body: { lotId: assignedLot, reason: "Continue investigation after the first access window expired" },
    });
    await expectStatus(secondRequest, 201, "a new request can be made after an earlier grant expires");
    const secondGrantId = secondRequest.body.id;
    await expectStatus(await request(`/support-access/${secondGrantId}/approve`, {
      method: "POST", token: adminToken, body: { hours: 1 },
    }), 200, "Super Admin approves the second request");
    await expectStatus(await request(`/transactions?lotId=${assignedLot}`, { token: supportToken }), 200,
      "second active grant restores only the permitted read");
    await expectStatus(await request(`/support-access/${secondGrantId}/revoke`, {
      method: "POST", token: adminToken,
    }), 200, "Super Admin can revoke an active grant");
    const revokedHistory = await request("/support-access", { token: supportToken });
    const revokedGrantRow = revokedHistory.body.find((grant) => grant.id === secondGrantId);
    assert.equal(revokedGrantRow.status, "revoked");
    assert.equal(revokedGrantRow.approvedBy, superAdminId, "revoked access history retains the approval reviewer ID");
    assert.equal(revokedGrantRow.approvedByName, "HTTP super_admin", "revoked access history retains who approved the grant");
    assert.ok(revokedGrantRow.approvedAt, "revoked access history retains the approval time");
    await expectStatus(await request(`/transactions?lotId=${assignedLot}`, { token: supportToken }), 403,
      "revoked grants stop permitting transaction reads immediately");

    const raceRequest = await request("/support-access", {
      method: "POST", token: supportToken,
      body: { lotId: anotherAssignedLot, reason: "Competing reviewer decision for the same request" },
    });
    await expectStatus(raceRequest, 201, "requester can submit a new request after a previous one was rejected");
    const raceGrantId = raceRequest.body.id;
    const reviewDecisions = await Promise.all([
      request(`/support-access/${raceGrantId}/approve`, {
        method: "POST", token: adminToken, body: { hours: 1 },
      }),
      request(`/support-access/${raceGrantId}/reject`, {
        method: "POST", token: secondAdminToken, body: { reason: "Review found no active incident for this request" },
      }),
    ]);
    assert.deepEqual(reviewDecisions.map((response) => response.status).sort(), [200, 409],
      "simultaneous approval and rejection must produce one winner and one conflict");
    const winningDecision = reviewDecisions.find((response) => response.status === 200);
    const losingDecision = reviewDecisions.find((response) => response.status === 409);
    assert.ok(["approved", "rejected"].includes(winningDecision.body.status));
    assert.equal(losingDecision.body.error, "Yêu cầu không còn ở trạng thái chờ duyệt.");
    const { rows: [finalRaceGrant] } = await pool.query(
      "SELECT status, approved_by, rejected_by FROM support_access_grants WHERE id=$1",
      [raceGrantId],
    );
    assert.equal(finalRaceGrant.status, winningDecision.body.status, "database state matches the winning response");
    const { rows: raceDecisionAudits } = await pool.query(
      `SELECT action, actor_user_id FROM api_audit_logs
       WHERE resource='support_access_grant' AND resource_id=$1
       AND action IN ('support_access.approved','support_access.rejected')`,
      [String(raceGrantId)],
    );
    assert.equal(raceDecisionAudits.length, 1, "only one review decision is written to the audit log");
    assert.equal(raceDecisionAudits[0].action, `support_access.${winningDecision.body.status}`);
    assert.equal(raceDecisionAudits[0].actor_user_id,
      winningDecision.body.status === "approved" ? superAdminId : secondAdminId);
    if (winningDecision.body.status === "approved") {
      await expectStatus(await request(`/support-access/${raceGrantId}/revoke`, {
        method: "POST", token: adminToken,
      }), 200, "test cleanup revokes the winning temporary approval");
    }

    const { rows: auditRows } = await pool.query(
      `SELECT action, actor_user_id, resource_id, outcome FROM api_audit_logs
       WHERE resource='support_access_grant' AND resource_id=ANY($1::text[])
       ORDER BY id`,
      [[String(firstGrantId), String(rejectedGrantId), String(secondGrantId)]],
    );
    assert.equal(auditRows.filter((row) => row.action === "support_access.requested" && row.actor_user_id === supportUserId).length, 3);
    assert.equal(auditRows.filter((row) => row.action === "support_access.approved" && row.actor_user_id === superAdminId).length, 2);
    assert.equal(auditRows.filter((row) => row.action === "support_access.revoked" && row.actor_user_id === superAdminId).length, 1);
    assert.equal(auditRows.filter((row) => row.action === "support_access.rejected" && row.actor_user_id === superAdminId).length, 1);
    const rejectionAudit = auditRows.find((row) => row.action === "support_access.rejected" && row.resource_id === String(rejectedGrantId));
    assert.equal(JSON.parse(rejectionAudit.outcome).reason, rejectionReason, "audit log retains the review reason");
    assert.ok(!auditRows.some((row) => row.actor_user_id === supportUserId && row.action === "support_access.approved"));
    assert.ok(assignedTransaction > 0 && outsideTransaction > 0);
  });

  await t.test("published runtime feature flags and API limits affect requests and rollback cleanly", async () => {
    const adminToken = await makeSessionToken(superAdminId);
    const lotToken = await makeSessionToken(lotAdminUserId);
    const featureKey = `http-feature-${suffix}`;
    const rateKey = `http-rate-${suffix}`;
    const createdConfigIds = [];
    try {
      const deniedCreate = await request("/platform-admin/configurations", {
        method: "POST", token: lotToken,
        body: { category: "feature_flag", configKey: featureKey, label: `Feature ${suffix}`, configuration: {} },
      });
      await expectStatus(deniedCreate, 403, "non-Super Admin cannot publish runtime configuration");

      const featureCreated = await request("/platform-admin/configurations", {
        method: "POST", token: adminToken,
        body: {
          category: "feature_flag", configKey: featureKey, label: `Feature ${suffix}`,
          configuration: {
            menuPath: "/lot/transactions", apiPrefixes: ["/transactions"],
            rolloutPercent: 0, environments: ["development"], targetRoles: ["lot_admin"],
          },
        },
      });
      await expectStatus(featureCreated, 201, "Super Admin creates a mapped feature flag");
      const featureId = featureCreated.body.id;
      createdConfigIds.push(featureId);
      const publishedFeature = await request(`/platform-admin/configurations/${featureId}/actions`, {
        method: "POST", token: adminToken, body: { action: "publish" },
      });
      await expectStatus(publishedFeature, 200, "Super Admin publishes the feature flag");
      const runtimeMenu = await request("/platform-admin/runtime/features?path=%2Flot%2Ftransactions", { token: lotToken });
      await expectStatus(runtimeMenu, 200, "non-admin can read only their effective runtime feature access");
      assert.equal(runtimeMenu.body.enabled, false);
      assert.ok(runtimeMenu.body.disabledMenuPaths.includes("/lot/transactions"));
      await expectStatus(await request(`/transactions?lotId=${lotA}`, { token: lotToken }), 403,
        "published feature flags block mapped APIs for excluded users");
      await expectStatus(await request(`/transactions?lotId=${lotA}`, { token: adminToken }), 200,
        "target-role feature flags do not block Super Admin access outside the target cohort");

      await expectStatus(await request(`/platform-admin/configurations/${featureId}/actions`, {
        method: "POST", token: adminToken, body: { action: "disable" },
      }), 200, "disabling a feature flag restores the previous default access");
      await expectStatus(await request(`/transactions?lotId=${lotA}`, { token: lotToken }), 200,
        "disabled feature configuration no longer blocks its mapped API");
      await expectStatus(await request(`/platform-admin/configurations/${featureId}/actions`, {
        method: "POST", token: adminToken, body: { action: "rollback" },
      }), 200, "rollback restores the prior published feature state");
      await expectStatus(await request(`/transactions?lotId=${lotA}`, { token: lotToken }), 403,
        "rollback reactivates the restored feature restriction");
      await expectStatus(await request(`/platform-admin/configurations/${featureId}/actions`, {
        method: "POST", token: adminToken, body: { action: "disable" },
      }), 200, "test cleanup disables the feature flag");

      const createModuleFlag = async (configKey, label, portalRole, menuPath, access, apiPrefixes = ["/transactions"], moduleKey = configKey) => {
        const created = await request("/platform-admin/configurations", {
          method: "POST", token: adminToken,
          body: {
            category: "feature_flag", configKey, label,
            configuration: {
              moduleKey, portalRole, menuPaths: [menuPath],
              apiPrefixes, portalAccess: { [portalRole]: access },
            },
          },
        });
        await expectStatus(created, 201, `Super Admin creates portal module ${configKey}`);
        createdConfigIds.push(created.body.id);
        const published = await request(`/platform-admin/configurations/${created.body.id}/actions`, {
          method: "POST", token: adminToken, body: { action: "publish" },
        });
        await expectStatus(published, 200, `Super Admin publishes portal module ${configKey}`);
        return published.body;
      };
      const createFeatureDraft = async (configKey, apiPrefixes) => {
        const created = await request("/platform-admin/configurations", {
          method: "POST", token: adminToken,
          body: {
            category: "feature_flag", configKey, label: `Prefix validation ${configKey}`,
            configuration: {
              moduleKey: configKey, portalRole: "lot_admin", menuPaths: ["/lot/transactions"],
              apiPrefixes, portalAccess: { lot_admin: true },
            },
          },
        });
        await expectStatus(created, 201, `Super Admin can save draft ${configKey} before route validation`);
        createdConfigIds.push(created.body.id);
        return created.body;
      };
      for (const [suffixLabel, invalidPrefix] of [
        ["typo", "/transactionz"],
        ["stale", "/transactions/old-monthly-report"],
      ]) {
        const draft = await createFeatureDraft(`api-prefix-${suffixLabel}-${suffix}`, [invalidPrefix]);
        const publish = await request(`/platform-admin/configurations/${draft.id}/actions`, {
          method: "POST", token: adminToken, body: { action: "publish" },
        });
        await expectStatus(publish, 400, `${suffixLabel} API prefix is rejected before module publication`);
        assert.deepEqual(publish.body.invalidApiPrefixes, [invalidPrefix], "response identifies the invalid prefix");
      }
      const nestedRouteDraft = await createFeatureDraft(`api-prefix-nested-${suffix}`, ["/transactions/search"]);
      const nestedRoutePublish = await request(`/platform-admin/configurations/${nestedRouteDraft.id}/actions`, {
        method: "POST", token: adminToken, body: { action: "publish" },
      });
      await expectStatus(nestedRoutePublish, 200, "a valid nested API route prefix can be published");

      await createModuleFlag(`module-off-${suffix}`, `Disabled module ${suffix}`, "lot_admin", "/lot/transactions", false);
      const createdPermissionHistory = await request("/platform-admin/configurations/portal-access-history?limit=100", {
        token: adminToken,
      });
      await expectStatus(createdPermissionHistory, 200, "Super Admin can review first-saved module permission changes");
      const createdPermissionEvent = createdPermissionHistory.body.items.find((event) =>
        event.configKey === `module-off-${suffix}` && event.role === "lot_admin");
      assert.ok(createdPermissionEvent, "first-saved disabled permissions are recorded in authoritative audit history");
      assert.equal(createdPermissionEvent.beforeEnabled, true);
      assert.equal(createdPermissionEvent.afterEnabled, false);
      const disabledMenu = await request("/platform-admin/runtime/features?path=%2Flot%2Ftransactions", { token: lotToken });
      await expectStatus(disabledMenu, 200, "runtime reports the module route as disabled");
      assert.equal(disabledMenu.body.enabled, false);
      assert.ok(disabledMenu.body.disabledMenuPaths.includes("/lot/transactions"));

      const activeSharedModule = await createModuleFlag(`module-on-${suffix}`, `Active shared module ${suffix}`, "lot_admin", "/lot/dashboard", true);
      await expectStatus(await request(`/transactions?lotId=${lotA}`, { token: lotToken }), 200,
        "shared API remains available while another portal module is enabled");
      const partnerToken = await makeSessionToken(partnerAdminUserId);
      await createModuleFlag(`partner-module-off-${suffix}`, `Disabled partner module ${suffix}`, "partner_admin", "/partner/transactions", false);
      const partnerMenu = await request("/platform-admin/runtime/features?path=%2Fpartner%2Ftransactions", { token: partnerToken });
      await expectStatus(partnerMenu, 200, "runtime evaluates a menu module for the partner role");
      assert.equal(partnerMenu.body.enabled, false);
      await expectStatus(await request(`/transactions?lotId=${lotA}`, { token: partnerToken }), 403,
        "an enabled lot-admin module does not keep the shared API open for a partner whose module is disabled");
      await expectStatus(await request(`/transactions?lotId=${lotA}`, { token: lotToken }), 200,
        "the shared API remains available to the role with an enabled dependent module");
      const turnedOff = await request(`/platform-admin/configurations/${activeSharedModule.id}`, {
        method: "PATCH", token: adminToken,
        body: {
          configuration: { ...activeSharedModule.configuration, portalAccess: { lot_admin: false } },
          expectedVersion: activeSharedModule.version,
        },
      });
      await expectStatus(turnedOff, 200, "Super Admin turns off the remaining shared API module");
      const portalPermissionHistory = await request("/platform-admin/configurations/portal-access-history?limit=100", {
        token: adminToken,
      });
      await expectStatus(portalPermissionHistory, 200, "Super Admin can read the authoritative portal permission audit history");
      const portalPermissionEvent = portalPermissionHistory.body.items.find((event) =>
        event.configId === activeSharedModule.id && event.role === "lot_admin");
      assert.ok(portalPermissionEvent, "the saved module permission change appears in audit history");
      assert.equal(portalPermissionEvent.moduleKey, activeSharedModule.configuration.moduleKey);
      assert.equal(portalPermissionEvent.beforeEnabled, true);
      assert.equal(portalPermissionEvent.afterEnabled, false);
      assert.equal(portalPermissionEvent.actorUserId, superAdminId);
      assert.ok(portalPermissionEvent.actorName, "audit history resolves the administrator name");
      assert.ok(Number.isFinite(Date.parse(portalPermissionEvent.occurredAt)), "audit history includes the server timestamp");

      await expectStatus(await request("/platform-admin/configurations/portal-access-history", { token: lotToken }), 403,
        "non-admins cannot read portal permission audit history");
      await expectStatus(await request(`/transactions?lotId=${lotA}`, { token: lotToken }), 403,
        "shared API is denied when every mapped module is disabled");
      const protectedManager = await request("/platform-admin/runtime/features?path=%2Fsuper-admin%2Fsystem-config%2Fportal-modules", { token: adminToken });
      await expectStatus(protectedManager, 200, "portal module manager remains accessible");
      assert.equal(protectedManager.body.enabled, true);

      const legacyModules = [
        { key: "portal.lot_admin.01-site-dashboard", label: "Site dashboard", menuPath: "/lot/dashboard", apiPrefixes: ["/dashboard"], probe: `/dashboard/parking-lot/${lotA}` },
        { key: "portal.lot_admin.02-van-hanh-xe-xu-ly-ngoai-le", label: "Vehicle operations", menuPath: "/lot/entry", apiPrefixes: ["/parking-sessions", "/parking-gates", "/dashboard", "/system-logs", "/tickets"], probe: `/parking-sessions?lotId=${lotA}` },
        { key: "portal.lot_admin.03-customers-vehicles", label: "Customers and vehicles", menuPath: "/lot/customers", apiPrefixes: ["/vehicles", "/tickets", "/parking-sessions"], probe: `/vehicles/customer-ledger?lotId=${lotA}` },
        { key: "portal.lot_admin.04-card-pass-management", label: "Card and Pass", menuPath: "/lot/card-pass/requests", apiPrefixes: ["/tickets"], probe: "/tickets/portal-access/me" },
        { key: "portal.lot_admin.05-payments-cashier", label: "Payments and cashier", menuPath: "/lot/transactions", apiPrefixes: ["/transactions", "/cashier-shifts", "/pricing"], probe: `/transactions?lotId=${lotA}` },
        { key: "portal.lot_admin.06-pricing-rules", label: "Pricing rules", menuPath: "/lot/rate-plans", apiPrefixes: ["/pricing", "/vehicles"], probe: "/pricing" },
        { key: "portal.lot_admin.07-bai-xe-lan-thiet-bi", label: "Lot and devices", menuPath: "/lot/site-information", apiPrefixes: ["/parking-lots", "/zones", "/devices", "/local-core"], probe: `/parking-lots?lotId=${lotA}` },
        { key: "portal.lot_admin.08-reports-analytics", label: "Reports and exports", menuPath: "/lot/monthly-tickets", apiPrefixes: ["/transactions", "/parking-sessions", "/cashier-shifts", "/parking-360-export"], probe: `/parking-360-export?lotId=${lotA}` },
        { key: "portal.lot_admin.09-nhan-su-kiem-soat", label: "Staff and access", menuPath: "/lot/staff", apiPrefixes: ["/staff", "/cashier-shifts", "/users", "/audit-logs", "/system-logs"], probe: `/staff?lotId=${lotA}` },
        { key: "portal.lot_admin.10-he-thong-dong-bo-ho-tro", label: "Sync and support", menuPath: "/lot/synchronization", apiPrefixes: ["/parking-sessions", "/local-core", "/system-logs", "/support-tickets"], probe: "/support-tickets" },
      ];
      const legacyModuleConfigs = new Map();
      for (const module of legacyModules) {
        const config = await createModuleFlag(
          `${module.key}-${suffix}`, `Legacy ${module.label} ${suffix}`, "lot_admin",
          module.menuPath, false, module.apiPrefixes, module.key,
        );
        legacyModuleConfigs.set(module.key, config);
      }
      const setModuleAccess = async (moduleKey, enabled, role = "lot_admin") => {
        const module = legacyModuleConfigs.get(moduleKey);
        const updated = await request(`/platform-admin/configurations/${module.id}`, {
          method: "PATCH", token: adminToken,
          body: {
            configuration: {
              ...module.configuration,
              portalAccess: { ...module.configuration.portalAccess, [role]: enabled },
            },
            expectedVersion: module.version,
          },
        });
        await expectStatus(updated, 200, `Super Admin ${enabled ? "enables" : "disables"} ${moduleKey} for ${role}`);
        legacyModuleConfigs.set(moduleKey, updated.body);
        return updated;
      };
      // Cashier-shift endpoints are Local Operator-only, so expose these Site Admin module fixtures to staff as well
      // to exercise the shared-prefix policy on a valid cashier-shift route without broadening production access.
      for (const moduleKey of [
        "portal.lot_admin.05-payments-cashier",
        "portal.lot_admin.08-reports-analytics",
        "portal.lot_admin.09-nhan-su-kiem-soat",
      ]) {
        await setModuleAccess(moduleKey, false, "staff");
      }
      for (const module of legacyModules) {
        const denied = await request(module.probe, { token: lotToken });
        await expectStatus(denied, 403, `${module.key} API prefix is denied while its module is disabled`);
        assert.equal(denied.body.code, "FEATURE_DISABLED",
          `${module.key} denial must come from the disabled module policy, not only the role policy`);
      }
      const sharedApiCases = [
        {
          prefix: "/cashier-shifts",
          probe: "/cashier-shifts/current",
          enabledModule: "portal.lot_admin.08-reports-analytics",
          role: "staff",
          allowedStatus: 200,
        },
        {
          prefix: "/pricing",
          probe: "/pricing",
          enabledModule: "portal.lot_admin.05-payments-cashier",
          allowedStatus: 200,
        },
        {
          prefix: "/tickets",
          probe: `/tickets?lotId=${lotA}`,
          enabledModule: "portal.lot_admin.03-customers-vehicles",
          allowedStatus: 200,
        },
        {
          prefix: "/dashboard",
          probe: `/dashboard/parking-lot/${lotA}`,
          enabledModule: "portal.lot_admin.02-van-hanh-xe-xu-ly-ngoai-le",
          allowedStatus: 200,
        },
      ];
      const staffToken = await makeSessionToken(staffUserId);
      for (const sharedApi of sharedApiCases) {
        const denied = await request(sharedApi.probe, { token: sharedApi.role === "staff" ? staffToken : lotToken });
        await expectStatus(denied, 403, `${sharedApi.prefix} is denied while every mapped Site Admin module is disabled`);
        assert.equal(denied.body.code, "FEATURE_DISABLED",
          `${sharedApi.prefix} denial must come from the module policy, not only the role policy`);
      }

      const reportsModule = legacyModuleConfigs.get("portal.lot_admin.08-reports-analytics");
      const reportsEnabled = await request(`/platform-admin/configurations/${reportsModule.id}`, {
        method: "PATCH", token: adminToken,
        body: {
          configuration: { ...reportsModule.configuration, portalAccess: { lot_admin: true } },
          expectedVersion: reportsModule.version,
        },
      });
      await expectStatus(reportsEnabled, 200, "Super Admin enables the reports module that also requires transactions");
      await expectStatus(await request(`/transactions?lotId=${lotA}`, { token: lotToken }), 200,
        "shared transactions prefix remains available through enabled reports while payments stays disabled");
      await expectStatus(await request(`/parking-sessions?lotId=${lotA}`, { token: lotToken }), 200,
        "shared parking-session prefix remains available through enabled reports while operations stays disabled");
      legacyModuleConfigs.set("portal.lot_admin.08-reports-analytics", reportsEnabled.body);

      for (const sharedApi of sharedApiCases) {
        await setModuleAccess(sharedApi.enabledModule, true, sharedApi.role ?? "lot_admin");
        const allowedByModule = await request(sharedApi.probe, {
          token: sharedApi.role === "staff" ? staffToken : lotToken,
        });
        await expectStatus(allowedByModule, sharedApi.allowedStatus,
          `${sharedApi.prefix} passes the module policy when ${sharedApi.enabledModule} is enabled`);
        await setModuleAccess(sharedApi.enabledModule, false, sharedApi.role ?? "lot_admin");
        const deniedAgain = await request(sharedApi.probe, {
          token: sharedApi.role === "staff" ? staffToken : lotToken,
        });
        await expectStatus(deniedAgain, 403, `${sharedApi.prefix} closes again after its dependent module is disabled`);
        assert.equal(deniedAgain.body.code, "FEATURE_DISABLED",
          `${sharedApi.prefix} must be denied by module policy after all dependent modules are disabled`);
      }

      const currentReportsModule = legacyModuleConfigs.get("portal.lot_admin.08-reports-analytics");
      const reportsDisabled = await request(`/platform-admin/configurations/${currentReportsModule.id}`, {
        method: "PATCH", token: adminToken,
        body: {
          configuration: { ...currentReportsModule.configuration, portalAccess: { lot_admin: false } },
          expectedVersion: currentReportsModule.version,
        },
      });
      await expectStatus(reportsDisabled, 200, "Super Admin disables reports after shared-prefix access is checked");
      await expectStatus(await request(`/transactions?lotId=${lotA}`, { token: lotToken }), 403,
        "shared transactions prefix is denied again when no enabled module requires it");
      const paymentModule = legacyModuleConfigs.get("portal.lot_admin.05-payments-cashier");
      const summaryDenied = await request("/cashier-shifts/summary", { token: lotToken });
      await expectStatus(summaryDenied, 403, "Site Admin shift summary is denied when both payment and reports modules are disabled");
      assert.equal(summaryDenied.body.code, "FEATURE_DISABLED");
      await setModuleAccess("portal.lot_admin.05-payments-cashier", true);
      await expectStatus(await request("/cashier-shifts/summary", { token: lotToken }), 200,
        "Site Admin shift summary is available when a dependent payments module is enabled");
      const cashierOptionsEnabled = await request("/cashier-shifts/cashiers", { token: lotToken });
      await expectStatus(cashierOptionsEnabled, 200,
        "lot admin can load cashier options while the payments-and-cashier module is enabled");

      const restrictedCashierRoles = [
        { role: "partner_admin", partnerId: partnerA, parkingLotId: null },
        { role: "technical_admin", partnerId: partnerA, parkingLotId: lotA },
        { role: "support_noc", partnerId: null, parkingLotId: null },
      ];
      for (const restrictedRole of restrictedCashierRoles) {
        const userId = await makeUser(
          restrictedRole.role,
          restrictedRole.partnerId,
          restrictedRole.parkingLotId,
          email(`cashier-options-${restrictedRole.role}`),
        );
        const token = await makeSessionToken(userId);
        await setModuleAccess("portal.lot_admin.05-payments-cashier", true, restrictedRole.role);
        const denied = await request("/cashier-shifts/cashiers", { token });
        await expectStatus(denied, 403,
          `${restrictedRole.role} cannot read cashier options even when the matching module is enabled`);
        assert.equal(denied.body.error, "Role is not permitted to access this API.",
          `${restrictedRole.role} denial must come from role authorization, not a disabled module`);
        await setModuleAccess("portal.lot_admin.05-payments-cashier", false, restrictedRole.role);
      }

      await setModuleAccess("portal.lot_admin.05-payments-cashier", false);
      await setModuleAccess("portal.lot_admin.08-reports-analytics", true);
      const reportsCashierOptions = await request("/cashier-shifts/cashiers", { token: lotToken });
      await expectStatus(reportsCashierOptions, 200,
        "lot admin can load cashier options when reports alone grants the cashier-shifts prefix");
      await setModuleAccess("portal.lot_admin.08-reports-analytics", false);
      const reportsCashierOptionsDenied = await request("/cashier-shifts/cashiers", { token: lotToken });
      await expectStatus(reportsCashierOptionsDenied, 403,
        "cashier options close when the reports module is the only granting module and is disabled");
      assert.equal(reportsCashierOptionsDenied.body.code, "FEATURE_DISABLED");

      await setModuleAccess("portal.lot_admin.09-nhan-su-kiem-soat", true);
      const staffAccessCashierOptions = await request("/cashier-shifts/cashiers", { token: lotToken });
      await expectStatus(staffAccessCashierOptions, 200,
        "lot admin can load cashier options when staff/access alone grants the cashier-shifts prefix");
      await setModuleAccess("portal.lot_admin.09-nhan-su-kiem-soat", false);
      const staffAccessCashierOptionsDenied = await request("/cashier-shifts/cashiers", { token: lotToken });
      await expectStatus(staffAccessCashierOptionsDenied, 403,
        "cashier options close when staff/access is the only granting module and is disabled");
      assert.equal(staffAccessCashierOptionsDenied.body.code, "FEATURE_DISABLED");

      await setModuleAccess("portal.lot_admin.05-payments-cashier", true, "staff");
      const staffCashierOptions = await request("/cashier-shifts/cashiers", { token: staffToken });
      await expectStatus(staffCashierOptions, 403,
        "staff cannot access the manager-only cashier options route even when the module is enabled for staff");
      assert.equal(staffCashierOptions.body.error, "Role is not permitted to access this API.",
        "the staff cashier-options denial must come from role policy rather than disabled-module access");

      await setModuleAccess("portal.lot_admin.05-payments-cashier", false);
      await expectStatus(await request("/cashier-shifts/summary", { token: lotToken }), 403,
        "Site Admin shift summary is denied again when all dependent modules are disabled");
      const cashierOptionsDenied = await request("/cashier-shifts/cashiers", { token: lotToken });
      await expectStatus(cashierOptionsDenied, 403,
        "cashier options are denied when payments, reports, and staff modules are all disabled");
      assert.equal(cashierOptionsDenied.body.code, "FEATURE_DISABLED",
        "cashier options must be denied by the module policy when no dependent module is enabled");

      const rateCreated = await request("/platform-admin/configurations", {
        method: "POST", token: adminToken,
        body: {
          category: "rate_limit", configKey: rateKey, label: `Rate ${suffix}`,
          configuration: { scope: "/users", requestsPerMinute: 1, burst: 0, windowSeconds: 60 },
        },
      });
      await expectStatus(rateCreated, 201, "Super Admin creates a route-scoped rate limit");
      const rateId = rateCreated.body.id;
      createdConfigIds.push(rateId);
      await expectStatus(await request(`/platform-admin/configurations/${rateId}/actions`, {
        method: "POST", token: adminToken, body: { action: "publish" },
      }), 200, "Super Admin publishes the rate limit");
      await expectStatus(await request("/users", { token: adminToken }), 200, "first request is within the route limit");
      const limited = await request("/users", { token: adminToken });
      await expectStatus(limited, 429, "additional requests beyond the configured rate return HTTP 429");
      assert.equal(limited.body.code, "RATE_LIMITED");
      assert.ok(Number(limited.headers.get("retry-after")) >= 1);
      await expectStatus(await request(`/platform-admin/configurations/${rateId}/actions`, {
        method: "POST", token: adminToken, body: { action: "disable" },
      }), 200, "disabling a rate limit restores the prior request behavior");
      await expectStatus(await request("/users", { token: adminToken }), 200, "disabled rate limit no longer rejects requests");
    } finally {
      if (createdConfigIds.length) {
        await pool.query("DELETE FROM platform_admin_configs WHERE id = ANY($1::int[])", [createdConfigIds]);
      }
    }
  });

});

test("one-time Super Admin recovery creates a hashed credential and rejects reuse", async (t) => {
  t.after(async () => cleanupFixtures());
  assert.ok(process.env.SESSION_SECRET, "integration server must have the bootstrap secret configured");
  const recoveryEmail = email("recovery");
  const recoveryPassword = `Recovery-${randomBytes(24).toString("hex")}`;
  const recoveryBody = {
    name: "Recovered Super Admin",
    email: recoveryEmail,
    password: recoveryPassword,
  };

  await expectStatus(await request("/auth/recover-super-admin", {
    method: "POST",
    body: recoveryBody,
  }), 401, "recovery requires the bootstrap secret");

  const created = await request("/auth/recover-super-admin", {
    method: "POST",
    body: recoveryBody,
    headers: { "x-bootstrap-secret": process.env.SESSION_SECRET },
  });
  await expectStatus(created, 201, "owner can create a Super Admin through one-time recovery");
  assert.equal(created.body.created, true);
  assert.equal("password" in created.body, false, "recovery never returns a plaintext password");

  const { rows: [recoveredUser] } = await pool.query(
    "SELECT role, status, password_hash FROM users WHERE email=$1",
    [recoveryEmail],
  );
  assert.deepEqual({ role: recoveredUser.role, status: recoveredUser.status }, {
    role: "super_admin",
    status: "active",
  });
  assert.ok(recoveredUser.password_hash.startsWith("scrypt:v1:"), "recovery stores only a password hash");
  assert.notEqual(recoveredUser.password_hash, recoveryPassword);

  const signedIn = await request("/auth/login", {
    method: "POST",
    host: roleHost("super_admin"),
    body: { email: recoveryEmail, password: recoveryPassword },
  });
  await expectStatus(signedIn, 200, "recovered credentials can sign in");
  assert.equal(signedIn.body.user.role, "super_admin");

  await expectStatus(await request("/auth/recover-super-admin", {
    method: "POST",
    body: { ...recoveryBody, email: email("recovery-second") },
    headers: { "x-bootstrap-secret": process.env.SESSION_SECRET },
  }), 409, "the recovery secret cannot be reused");
});
