import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import test, { after, before } from "node:test";
import pg from "pg";
import { getApiAccessTestDatabaseUrl } from "./test-db-config.mjs";

const suffix = randomBytes(8).toString("hex");
const port = 30000 + randomBytes(2).readUInt16BE(0) % 30000;
const baseUrl = `http://127.0.0.1:${port}`;
const testDatabaseUrl = getApiAccessTestDatabaseUrl();
const pool = new pg.Pool({ connectionString: testDatabaseUrl });
let apiProcess;
let apiOutput = "";
let token;
let userId;
let partnerId;
let lotId;
let deviceId;
const partnerCode = `HTTP-ROUTE-${suffix}`;
const deviceSerial = `HTTP-ROUTE-SERIAL-${suffix}`;
const testEmail = `route-errors-${suffix}@example.invalid`;

async function request(path, { method = "GET", body, authorization = token } = {}) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: {
      ...(authorization ? { Authorization: `Bearer ${authorization}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let parsedBody;
  try {
    parsedBody = JSON.parse(text);
  } catch {
    parsedBody = text;
  }
  return { status: response.status, body: parsedBody };
}

async function expectResponse(path, { method = "GET", body, status, responseBody }) {
  const response = await request(path, { method, body });
  assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(response.body)}${response.status >= 500 ? `; API: ${apiOutput}` : ""}`);
  assert.deepEqual(response.body, responseBody, `${method} ${path} response body`);
}

async function expectValidationError(path, { method = "POST", body = {} } = {}) {
  const response = await request(path, { method, body });
  assert.equal(response.status, 400, `${method} ${path}: ${JSON.stringify(response.body)}`);
  assert.ok(response.body && typeof response.body === "object", `${method} ${path} returns a JSON object`);
  assert.ok(response.body.error && typeof response.body.error === "object", `${method} ${path} keeps the structured validation error`);
  assert.ok(Array.isArray(response.body.error.issues), `${method} ${path} keeps the validation issues array`);
}

const partnerBody = {
  partnerCode,
  companyName: `Route validation partner ${suffix}`,
  taxCode: `TAX-${suffix}`,
  address: "Integration test address",
  city: "Hà Nội",
  contactPerson: "HTTP test",
  phone: "0900000000",
  email: `partner-${suffix}@example.invalid`,
  commissionRate: 10,
};

const lotBody = (withDuplicateDevice = false) => ({
  name: `HTTP route duplicate lot ${suffix}`,
  address: "Integration test address",
  city: "Hà Nội",
  partnerId,
  capacity: 100,
  motorbikeCapacity: 50,
  carCapacity: 50,
  siteType: "other",
  parkingMode: "MODE_1",
  entryLaneCount: 1,
  exitLaneCount: 1,
  openingHour: "06:00",
  closingHour: "22:00",
  ...(withDuplicateDevice ? {
    initialDevices: [{
      name: "Duplicate serial test device",
      type: "sensor",
      vendor: "Test Vendor",
      model: "Test Model",
      serialNumber: deviceSerial,
      laneCode: "ENTRY-1",
      laneDirection: "entry",
      connectionType: "LAN",
      protocol: "HTTP",
    }],
  } : {}),
});

before(async () => {
  const env = { ...process.env, DATABASE_URL: testDatabaseUrl, NODE_ENV: "development", PORT: String(port) };
  delete env.MOMO_PARTNER_CODE;
  delete env.MOMO_ACCESS_KEY;
  delete env.MOMO_SECRET_KEY;
  apiProcess = spawn(process.execPath, ["--enable-source-maps", "./dist/index.mjs"], {
    cwd: process.cwd(),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  apiProcess.stdout.on("data", (chunk) => { apiOutput = (apiOutput + chunk.toString()).slice(-6000); });
  apiProcess.stderr.on("data", (chunk) => { apiOutput = (apiOutput + chunk.toString()).slice(-6000); });

  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (apiProcess.exitCode !== null) break;
    try {
      const response = await fetch(`${baseUrl}/api/healthz`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error(`Local API did not start for the route validation test.\n${apiOutput}`);

  const userResult = await pool.query(
    `INSERT INTO users (name,email,password_hash,role,status)
     VALUES ($1,$2,'integration-test-only','super_admin','active') RETURNING id`,
    [`HTTP route validation ${suffix}`, testEmail],
  );
  userId = userResult.rows[0].id;
  token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await pool.query(
    "INSERT INTO auth_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now() + interval '1 hour')",
    [tokenHash, userId],
  );

  const partnerResult = await pool.query(
    `INSERT INTO partners (partner_code,company_name,tax_code,address,city,contact_person,phone,email,status)
     VALUES ($1,$2,$3,'test-only','Hà Nội','HTTP test','0900000000',$4,'active') RETURNING id`,
    [partnerCode, `Duplicate partner ${suffix}`, `DUP-${suffix}`, `duplicate-${suffix}@example.invalid`],
  );
  partnerId = partnerResult.rows[0].id;
  const lotResult = await pool.query(
    `INSERT INTO parking_lots (name,address,city,partner_id,capacity,status)
     VALUES ($1,'test-only','Hà Nội',$2,10,'active') RETURNING id`,
    [`HTTP route validation lot ${suffix}`, partnerId],
  );
  lotId = lotResult.rows[0].id;
  const deviceResult = await pool.query(
    `INSERT INTO devices (device_id,name,type,lot_id,serial_number)
     VALUES ($1,'HTTP duplicate serial fixture','sensor',$2,$3) RETURNING id`,
    [`HTTP-ROUTE-DEVICE-${suffix}`, lotId, deviceSerial],
  );
  deviceId = deviceResult.rows[0].id;
});

after(async () => {
  if (apiProcess && apiProcess.exitCode === null) {
    const exited = new Promise((resolve) => apiProcess.once("exit", resolve));
    apiProcess.kill("SIGTERM");
    await exited;
  }
  try {
    if (deviceId) await pool.query("DELETE FROM devices WHERE id=$1", [deviceId]);
    if (lotId) await pool.query("DELETE FROM parking_lots WHERE id=$1", [lotId]);
    if (partnerId) await pool.query("DELETE FROM partners WHERE id=$1", [partnerId]);
    if (userId) {
      await pool.query("DELETE FROM auth_sessions WHERE user_id=$1", [userId]);
      await pool.query("DELETE FROM api_audit_logs WHERE actor_user_id=$1", [userId]);
      await pool.query("DELETE FROM users WHERE id=$1", [userId]);
    }
  } finally {
    await pool.end();
  }
});

test("focused HTTP checks preserve validation, not-found, and duplicate response contracts", async () => {
  await expectResponse("/cameras", {
    method: "POST",
    body: {},
    status: 400,
    responseBody: { error: "lotId and name are required" },
  });
  await expectResponse("/cameras/2000000000", {
    status: 404,
    responseBody: { error: "Camera not found" },
  });
  await expectResponse("/cameras/2000000000", {
    method: "PATCH",
    body: { name: "Missing camera" },
    status: 404,
    responseBody: { error: "Camera not found" },
  });

  await expectResponse("/parking-gates", {
    method: "POST",
    body: {},
    status: 400,
    responseBody: { error: "lotId and name are required" },
  });
  await expectResponse("/parking-gates/2000000000", {
    method: "PATCH",
    body: { laneKey: "1:entry:1" },
    status: 404,
    responseBody: { error: "Gate not found" },
  });

  await expectValidationError("/parking-lots");
  await expectResponse("/parking-lots/2000000000", {
    status: 404,
    responseBody: { error: "Not found" },
  });
  await expectResponse("/parking-lots/2000000000", {
    method: "PUT",
    body: lotBody(),
    status: 404,
    responseBody: { error: "Not found" },
  });
  await expectResponse("/parking-lots", {
    method: "POST",
    body: lotBody(true),
    status: 409,
    responseBody: { error: "Serial thiết bị đã được đăng ký trong ParkOS." },
  });

  await expectValidationError("/partners");
  await expectResponse("/partners/2000000000", {
    status: 404,
    responseBody: { error: "Partner not found" },
  });
  await expectResponse("/partners/2000000000", {
    method: "PUT",
    body: partnerBody,
    status: 404,
    responseBody: { error: "Partner not found" },
  });
  await expectResponse("/partners", {
    method: "POST",
    body: partnerBody,
    status: 409,
    responseBody: { error: "Mã đối tác hoặc mã số thuế đã tồn tại." },
  });

  await expectValidationError("/staff");
  await expectResponse("/staff/2000000000", {
    status: 404,
    responseBody: { error: "Not found" },
  });
  await expectResponse("/staff/2000000000", {
    method: "PUT",
    body: {
      name: "Missing staff",
      phone: "0900000000",
      email: `missing-${suffix}@example.invalid`,
      role: "operator",
      shift: "morning",
    },
    status: 404,
    responseBody: { error: "Not found" },
  });

  await expectResponse("/subscriptions/plans", {
    method: "POST",
    body: {},
    status: 400,
    responseBody: { error: "name and code are required" },
  });
  await expectResponse("/subscriptions", {
    method: "POST",
    body: {},
    status: 400,
    responseBody: { error: "Required fields missing" },
  });
  await expectResponse("/subscriptions/2000000000/status", {
    method: "PATCH",
    body: { status: "cancelled" },
    status: 404,
    responseBody: { error: "Subscription not found" },
  });

  await expectResponse("/zones", {
    method: "POST",
    body: {},
    status: 400,
    responseBody: { error: "lotId and name are required" },
  });
  await expectResponse("/zones/2000000000", {
    status: 404,
    responseBody: { error: "Zone not found" },
  });
  await expectResponse("/zones/2000000000", {
    method: "PATCH",
    body: { name: "Missing zone" },
    status: 404,
    responseBody: { error: "Zone not found" },
  });
});
