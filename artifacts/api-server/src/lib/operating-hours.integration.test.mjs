import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, scryptSync, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import pg from "pg";
import { getApiAccessTestDatabaseUrl } from "./test-db-config.mjs";

const databaseUrl = getApiAccessTestDatabaseUrl();
const suffix = randomBytes(8).toString("hex");
const port = 35000 + (randomBytes(2).readUInt16BE(0) % 25000);
const baseUrl = `http://127.0.0.1:${port}`;
const password = `Test-${randomBytes(24).toString("hex")}`;
const passwordHash = (() => {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:v1:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
})();
const pool = new pg.Pool({ connectionString: databaseUrl });
let serverProcess;
let serverOutput = "";

async function request(path, { token, method = "GET", body, host } = {}) {
  const target = new URL(`/api${path}`, baseUrl);
  if (host) target.hostname = host;
  const response = await fetch(target, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: response.status, body: parsed };
}

async function startApi() {
  const env = { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: "development", PORT: String(port), API_INTEGRATION_TEST_HOOKS: "1" };
  for (const key of ["MOMO_PARTNER_CODE", "MOMO_ACCESS_KEY", "MOMO_SECRET_KEY"]) delete env[key];
  serverProcess = spawn(process.execPath, ["--enable-source-maps", "./dist/index.mjs"], {
    cwd: process.cwd(), env, stdio: ["ignore", "pipe", "pipe"],
  });
  serverProcess.stdout.on("data", (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-6000); });
  serverProcess.stderr.on("data", (chunk) => { serverOutput = (serverOutput + chunk.toString()).slice(-6000); });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (serverProcess.exitCode !== null) break;
    try {
      if ((await fetch(`${baseUrl}/api/healthz`)).ok) return;
    } catch { /* wait for the child API to bind */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Isolated API did not start.\n${serverOutput}`);
}

async function stopApi() {
  if (!serverProcess || serverProcess.exitCode !== null) return;
  const exited = new Promise((resolve) => serverProcess.once("exit", resolve));
  serverProcess.kill("SIGTERM");
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
  if (serverProcess.exitCode === null) serverProcess.kill("SIGKILL");
}

function tokenHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

async function login(email, host) {
  const response = await request("/auth/login", {
    method: "POST", host, body: { email, password },
  });
  assert.equal(response.status, 200, `login failed: ${JSON.stringify(response.body)}`);
  return { token: response.body.token, userId: response.body.user.id };
}

test("operating hours enforce lot scope, persist versions, and retain history", async () => {
  let partnerId;
  let lotA;
  let lotB;
  const userIds = [];
  try {
    const [{ rows: [partner] }] = await Promise.all([
      pool.query(
        `INSERT INTO partners (company_name,tax_code,address,city,contact_person,phone,email,status)
         VALUES ($1,$2,'Test address','Hồ Chí Minh','Test contact','0900000000',$3,'active') RETURNING id`,
        [`Operating-hours test ${suffix}`, `OH${suffix}`, `operating-hours-${suffix}@example.invalid`],
      ),
    ]);
    partnerId = partner.id;
    for (const [key, email] of [["A", `operating-hours-a-${suffix}@example.invalid`], ["B", `operating-hours-b-${suffix}@example.invalid`]]) {
      const { rows: [lot] } = await pool.query(
        `INSERT INTO parking_lots (name,address,city,partner_id,capacity,status)
         VALUES ($1,'Test address','Hồ Chí Minh',$2,20,'active') RETURNING id`,
        [`Operating-hours ${key} ${suffix}`, partnerId],
      );
      if (key === "A") lotA = lot.id;
      else lotB = lot.id;
      const role = "lot_admin";
      const { rows: [user] } = await pool.query(
        `INSERT INTO users (name,email,password_hash,role,partner_id,parking_lot_id,status)
         VALUES ($1,$2,$3,$4,$5,$6,'active') RETURNING id`,
        [`Schedule Admin ${key}`, email, passwordHash, role, partnerId, lot.id],
      );
      userIds.push(user.id);
    }
    const superAdminEmail = `operating-hours-super-${suffix}@example.invalid`;
    const { rows: [superAdmin] } = await pool.query(
      `INSERT INTO users (name,email,password_hash,role,status)
       VALUES ('Schedule Super Admin',$1,$2,'super_admin','active') RETURNING id`,
      [superAdminEmail, passwordHash],
    );
    userIds.push(superAdmin.id);

    await startApi();
    const adminA = await login(`operating-hours-a-${suffix}@example.invalid`, "127.0.0.11");
    const adminB = await login(`operating-hours-b-${suffix}@example.invalid`, "127.0.0.12");
    const superAdminSession = await login(superAdminEmail, "127.0.0.10");
    const pathA = `/parking-lots/${lotA}/operating-hours`;
    const pathB = `/parking-lots/${lotB}/operating-hours`;

    const initial = await request(pathA, { token: adminA.token });
    assert.equal(initial.status, 200, `own-lot read failed: ${JSON.stringify(initial.body)}`);
    assert.equal(initial.body.version, 0);
    assert.equal(initial.body.legacyDefaults, true);
    assert.equal(initial.body.weeklySchedule.length, 7);
    const legacyPublicStatus = await request(`/parking-lots/${lotA}/public-operating-status`);
    assert.equal(legacyPublicStatus.status, 200, "customers can read public status without a session");
    assert.equal(legacyPublicStatus.body.lotId, lotA, "public status is tied to the requested lot");
    assert.equal(legacyPublicStatus.body.source, "legacy_hours");
    assert.equal(legacyPublicStatus.body.openTime, initial.body.weeklySchedule[0].openTime.slice(0, 5),
      "unconfigured lots retain the previous opening hours");
    assert.equal((await request(pathB, { token: adminA.token })).status, 403, "Site Admin cannot read another lot");
    assert.equal((await request(`${pathB}/history`, { token: adminA.token })).status, 403, "Site Admin cannot read another lot's history");

    const weeklySchedule = initial.body.weeklySchedule.map((day, index) => ({
      ...day, isOpen: index < 6, openTime: index < 6 ? "07:00" : null, closeTime: index < 6 ? "21:00" : null,
    }));
    const payload = {
      weeklySchedule,
      exceptions: [{ date: "2027-01-01", label: "Tết dương lịch", isOpen: false, openTime: null, closeTime: null }],
      expectedVersion: 0,
    };
    assert.equal((await request(pathA, { method: "PUT", token: adminA.token, body: { ...payload, weeklySchedule: weeklySchedule.slice(1) } })).status, 400,
      "incomplete weekly schedules are rejected");
    const duplicateWeekday = weeklySchedule.map((day) => ({ ...day }));
    duplicateWeekday[1].dayOfWeek = duplicateWeekday[0].dayOfWeek;
    assert.equal((await request(pathA, { method: "PUT", token: adminA.token, body: { ...payload, weeklySchedule: duplicateWeekday } })).status, 400,
      "duplicate weekdays are rejected");
    const duplicateException = [...payload.exceptions, { ...payload.exceptions[0], label: "Ngày lễ trùng" }];
    assert.equal((await request(pathA, { method: "PUT", token: adminA.token, body: { ...payload, exceptions: duplicateException } })).status, 400,
      "duplicate exception dates are rejected");
    const invalidHours = weeklySchedule.map((day, index) => index === 0 ? { ...day, openTime: "22:00", closeTime: "07:00" } : day);
    assert.equal((await request(pathA, { method: "PUT", token: adminA.token, body: { ...payload, weeklySchedule: invalidHours } })).status, 400,
      "closing before opening is rejected");
    assert.equal((await request(pathB, { method: "PUT", token: adminA.token, body: payload })).status, 403,
      "Site Admin cannot update another lot");
    const saved = await request(pathA, { method: "PUT", token: adminA.token, body: payload });
    assert.equal(saved.status, 200, `save failed: ${JSON.stringify(saved.body)}`);
    assert.equal(saved.body.version, 1);
    assert.equal(saved.body.exceptions[0].date, "2027-01-01");
    const reread = await request(pathA, { token: adminA.token });
    assert.equal(reread.status, 200);
    assert.equal(reread.body.version, 1);
    assert.equal(reread.body.weeklySchedule[0].openTime, "07:00");
    assert.equal(reread.body.exceptions[0].label, "Tết dương lịch");
    const staleSave = await request(pathA, { method: "PUT", token: adminA.token, body: payload });
    assert.equal(staleSave.status, 409, "old expectedVersion cannot overwrite the saved schedule");
    const afterConflict = await request(pathA, { token: adminA.token });
    assert.equal(afterConflict.body.version, 1);
    assert.equal(afterConflict.body.weeklySchedule[0].openTime, "07:00");
    const concurrentPayloads = ["Lễ đầu năm", "Ngày nghỉ đặc biệt"].map((label) => ({
      ...payload,
      expectedVersion: 1,
      exceptions: [{ ...payload.exceptions[0], label }],
    }));
    const concurrentResults = await Promise.all(concurrentPayloads.map((body) =>
      request(pathA, { method: "PUT", token: adminA.token, body }),
    ));
    assert.deepEqual(concurrentResults.map((result) => result.status).sort(), [200, 409],
      "only one concurrent update using the same version can succeed");
    const afterConcurrent = await request(pathA, { token: adminA.token });
    assert.equal(afterConcurrent.body.version, 2);
    assert.ok(["Lễ đầu năm", "Ngày nghỉ đặc biệt"].includes(afterConcurrent.body.exceptions[0].label));
    const history = await request(`${pathA}/history`, { token: adminA.token });
    assert.equal(history.status, 200);
    assert.equal(history.body.length, 2);
    assert.deepEqual(history.body.map((entry) => entry.version), [2, 1]);
    assert.ok(history.body.every((entry) => entry.actorUserId === adminA.userId));
    const vietnamToday = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await pool.query(
      "UPDATE parking_lot_operating_hours SET exceptions=$2::jsonb WHERE lot_id=$1",
      [lotA, JSON.stringify([{ date: vietnamToday, label: "Ngày nghỉ tại bãi", isOpen: false, openTime: null, closeTime: null }])],
    );
    const publicHolidayStatus = await request(`/parking-lots/${lotA}/public-operating-status`);
    assert.equal(publicHolidayStatus.status, 200);
    assert.equal(publicHolidayStatus.body.source, "date_exception", "date exceptions take precedence over weekly hours");
    assert.equal(publicHolidayStatus.body.isOpen, false, "a closed exception overrides an open weekday");
    assert.equal(publicHolidayStatus.body.label, "Ngày nghỉ tại bãi");

    const adminBRead = await request(pathB, { token: adminB.token });
    assert.equal(adminBRead.status, 200, "second Site Admin can read their own lot");
    const superRead = await request(pathB, { token: superAdminSession.token });
    assert.equal(superRead.status, 200, "Super Admin can read either lot");
    const superSave = await request(pathB, {
      method: "PUT", token: superAdminSession.token,
      body: { ...payload, expectedVersion: superRead.body.version },
    });
    assert.equal(superSave.status, 200, `Super Admin update failed: ${JSON.stringify(superSave.body)}`);

    const snapshotPath = "/parking-lots/operating-hours/snapshot";
    const snapshotInput = { lotIds: [lotB, lotA] };
    assert.equal((await request(snapshotPath, { method: "POST", token: adminA.token, body: snapshotInput })).status, 403,
      "Site Admin cannot request a network-wide schedule snapshot");
    assert.equal((await request(snapshotPath, { method: "POST", token: superAdminSession.token, body: { lotIds: [lotA, lotA] } })).status, 400,
      "duplicate lot IDs are rejected rather than silently changing CSV row counts");
    assert.equal((await request(snapshotPath, { method: "POST", token: superAdminSession.token, body: { lotIds: [lotA, 99999999] } })).status, 404,
      "a deleted lot aborts the full snapshot instead of producing a partial export");

    const writer = await pool.connect();
    try {
      await writer.query("BEGIN");
      await writer.query(
        "UPDATE parking_lot_operating_hours SET version=version+1, exceptions=$2::jsonb, updated_at=now() WHERE lot_id=$1",
        [lotA, JSON.stringify([{ date: "2027-02-01", label: "Cập nhật đồng thời A", isOpen: false, openTime: null, closeTime: null }])],
      );
      await writer.query(
        "UPDATE parking_lot_operating_hours SET version=version+1, exceptions=$2::jsonb, updated_at=now() WHERE lot_id=$1",
        [lotB, JSON.stringify([{ date: "2027-02-02", label: "Cập nhật đồng thời B", isOpen: false, openTime: null, closeTime: null }])],
      );
      const duringWrite = await request(snapshotPath, {
        method: "POST", token: superAdminSession.token, body: snapshotInput,
      });
      assert.equal(duringWrite.status, 200, `consistent snapshot failed: ${JSON.stringify(duringWrite.body)}`);
      assert.deepEqual(duringWrite.body.schedules.map(({ lotId }) => lotId), snapshotInput.lotIds,
        "snapshot results preserve the requested lot order");
      assert.deepEqual(duringWrite.body.schedules.map(({ version }) => version), [1, 2],
        "an export snapshot taken during a multi-lot transaction sees all old committed versions");
      assert.ok(duringWrite.body.snapshotAt, "the response identifies when the shared database snapshot was taken");
      await writer.query("COMMIT");
    } catch (error) {
      await writer.query("ROLLBACK");
      throw error;
    } finally {
      writer.release();
    }
    const afterWrite = await request(snapshotPath, {
      method: "POST", token: superAdminSession.token, body: snapshotInput,
    });
    assert.equal(afterWrite.status, 200);
    assert.deepEqual(afterWrite.body.schedules.map(({ version }) => version), [2, 3],
      "a later snapshot sees all new versions after the multi-lot transaction commits");
    assert.deepEqual(afterWrite.body.schedules.map(({ exceptions }) => exceptions[0].label),
      ["Cập nhật đồng thời B", "Cập nhật đồng thời A"]);
    await pool.query("DELETE FROM parking_lot_operating_hours WHERE lot_id=$1", [lotB]);
    const legacySnapshot = await request(snapshotPath, {
      method: "POST", token: superAdminSession.token, body: { lotIds: [lotB] },
    });
    assert.equal(legacySnapshot.status, 200);
    assert.equal(legacySnapshot.body.schedules[0].legacyDefaults, true,
      "lots without a saved schedule retain their legacy opening and closing hours in the snapshot");
    assert.equal(legacySnapshot.body.schedules[0].version, 0);
    assert.equal(legacySnapshot.body.schedules[0].weeklySchedule.length, 7);
  } finally {
    await stopApi();
    if (userIds.length) {
      await pool.query("DELETE FROM auth_sessions WHERE user_id = ANY($1::int[])", [userIds]);
      await pool.query("DELETE FROM api_audit_logs WHERE actor_user_id = ANY($1::int[])", [userIds]);
      await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [userIds]);
    }
    if (lotA || lotB) {
      const lotIds = [lotA, lotB].filter(Boolean);
      await pool.query("DELETE FROM parking_lot_operating_hours_history WHERE lot_id = ANY($1::int[])", [lotIds]);
      await pool.query("DELETE FROM parking_lot_operating_hours WHERE lot_id = ANY($1::int[])", [lotIds]);
      await pool.query("DELETE FROM parking_lots WHERE id = ANY($1::int[])", [lotIds]);
    }
    if (partnerId) await pool.query("DELETE FROM partners WHERE id=$1", [partnerId]);
    await pool.end();
  }
});
