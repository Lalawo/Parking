import { randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const now = () => new Date().toISOString();
const normalizePlate = (value) => String(value ?? "").replace(/[\s.-]/g, "").toUpperCase();
function startOfLocalDay(timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  const guess = Date.UTC(Number(value.year), Number(value.month) - 1, Number(value.day));
  const atGuess = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(guess));
  const local = Object.fromEntries(atGuess.map(({ type, value: part }) => [type, part]));
  const representedAsUtc = Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day), Number(local.hour), Number(local.minute), Number(local.second));
  return new Date(guess - (representedAsUtc - guess)).toISOString();
}

function requireText(value, label, max = 120) {
  const text = String(value ?? "").trim();
  if (!text || text.length > max) throw new Error(`${label} không hợp lệ.`);
  return text;
}

export function createLocalCore({ dbPath, config }) {
  const filename = resolve(dbPath);
  mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS local_sessions (
      id TEXT PRIMARY KEY,
      lot_id TEXT NOT NULL,
      plate TEXT NOT NULL,
      vehicle_type TEXT NOT NULL,
      lane_key TEXT NOT NULL,
      entry_at TEXT NOT NULL,
      exit_at TEXT,
      status TEXT NOT NULL CHECK(status IN ('active','closed')),
      entry_source TEXT NOT NULL CHECK(entry_source IN ('manual','anpr')),
      entry_operator TEXT NOT NULL,
      exit_operator TEXT,
      fee_vnd INTEGER,
      payment_method TEXT,
      payment_reference TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_vehicle_per_lot
      ON local_sessions(lot_id, plate) WHERE status='active';
    CREATE TABLE IF NOT EXISTS local_events (
      event_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      sync_state TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT,
      last_error TEXT,
      synced_at TEXT,
      FOREIGN KEY(session_id) REFERENCES local_sessions(id)
    );
    CREATE INDEX IF NOT EXISTS local_events_sync
      ON local_events(sync_state, created_at);
  `);
  const eventColumns = db.prepare("PRAGMA table_info(local_events)").all().map((column) => column.name);
  for (const [name, definition] of [
    ["attempts", "INTEGER NOT NULL DEFAULT 0"],
    ["next_attempt_at", "TEXT"],
    ["last_error", "TEXT"],
    ["synced_at", "TEXT"],
  ]) {
    if (!eventColumns.includes(name)) db.exec(`ALTER TABLE local_events ADD COLUMN ${name} ${definition}`);
  }
  db.prepare("UPDATE local_events SET sync_state='pending' WHERE sync_state='syncing'").run();

  function addEvent(sessionId, eventType, payload, eventId = randomUUID()) {
    db.prepare("INSERT INTO local_events(event_id,session_id,event_type,payload,created_at) VALUES(?,?,?,?,?)")
      .run(eventId, sessionId, eventType, JSON.stringify(payload), now());
    return eventId;
  }

  function dashboard() {
    const active = db.prepare("SELECT COUNT(*) AS n FROM local_sessions WHERE status='active'").get().n;
    const pending = db.prepare("SELECT COUNT(*) AS n FROM local_events WHERE sync_state IN ('pending','failed','syncing')").get().n;
    const conflicts = db.prepare("SELECT COUNT(*) AS n FROM local_events WHERE sync_state='conflict'").get().n;
    const localOnly = db.prepare("SELECT COUNT(*) AS n FROM local_events WHERE sync_state='local_only'").get().n;
    const dayStart = startOfLocalDay(config.timeZone ?? "Asia/Ho_Chi_Minh");
    const entries = db.prepare("SELECT COUNT(*) AS n FROM local_sessions WHERE entry_at >= ?").get(dayStart).n;
    const exits = db.prepare("SELECT COUNT(*) AS n FROM local_sessions WHERE exit_at >= ?").get(dayStart).n;
    return {
      software: { name: "ParkOS Local Core", version: "0.1.0", mode: config.mode, demo: config.demo === true },
      lot: { id: config.lotId, name: config.lotName },
      service: "ready",
      cloudSync: config.cloudUrl ? "configured_not_verified" : "not_configured",
      deviceGateway: "not_configured",
      barriers: "manual_operation_only",
      activeSessions: Number(active),
      pendingSyncEvents: Number(pending),
      syncConflicts: Number(conflicts),
      localOnlyEvents: Number(localOnly),
      todayEntries: Number(entries),
      todayExits: Number(exits),
    };
  }

  function listSessions() {
    return db.prepare(`
      SELECT id, plate, vehicle_type AS vehicleType, lane_key AS laneKey,
        entry_at AS entryAt, entry_source AS entrySource, entry_operator AS entryOperator,
        fee_vnd AS feeVnd
      FROM local_sessions WHERE status='active' ORDER BY entry_at
    `).all().map((session) => ({ ...session, feeDueVnd: feeFor({ entry_at: session.entryAt, vehicle_type: session.vehicleType }) }));
  }

  function entry(input) {
    if (config.lotId === "UNCONFIGURED" && config.demo !== true) {
      throw new Error("Chưa cấu hình mã bãi. Sửa lotId trong config.json trước khi ghi nhận nghiệp vụ.");
    }
    const plate = normalizePlate(input.plate);
    if (plate.length < 4 || plate.length > 12) throw new Error("Biển số phải có từ 4 đến 12 ký tự.");
    const vehicleType = ["motorbike", "car", "truck"].includes(input.vehicleType) ? input.vehicleType : null;
    if (!vehicleType) throw new Error("Loại xe không hợp lệ.");
    const laneKey = requireText(input.laneKey, "Làn vào", 40);
    const operator = requireText(input.operator, "Nhân viên", 100);
    const source = input.source === "anpr" ? "anpr" : "manual";
    const id = requireText(input.requestId ?? randomUUID(), "Mã yêu cầu", 80);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new Error("Mã yêu cầu phải là UUID để đồng bộ an toàn.");
    }
    const timestamp = now();
    db.exec("BEGIN IMMEDIATE");
    try {
      const duplicate = db.prepare("SELECT payload FROM local_events WHERE event_id=?").get(id);
      if (duplicate) {
        const old = JSON.parse(duplicate.payload);
        if (old.plate !== plate || old.laneKey !== laneKey || old.operator !== operator) {
          throw new Error("Mã yêu cầu đã được sử dụng với nội dung khác.");
        }
        db.exec("COMMIT");
        return { ...old, eventId: id, duplicate: true };
      }
      if (db.prepare("SELECT 1 FROM local_sessions WHERE lot_id=? AND plate=? AND status='active'").get(config.lotId, plate)) {
        throw new Error("Biển số này đã có phiên gửi đang mở.");
      }
      const sessionId = randomUUID();
      const payload = { sessionId, lotId: config.lotId, plate, vehicleType, laneKey, entryAt: timestamp, entrySource: source, operator };
      db.prepare(`INSERT INTO local_sessions(id,lot_id,plate,vehicle_type,lane_key,entry_at,status,entry_source,entry_operator)
        VALUES(?,?,?,?,?,?,'active',?,?)`).run(sessionId, config.lotId, plate, vehicleType, laneKey, timestamp, source, operator);
      addEvent(sessionId, "vehicle_entry", payload, id);
      db.exec("COMMIT");
      return { ...payload, eventId: id };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function feeFor(session) {
    const hours = Math.max(1, Math.ceil((Date.now() - Date.parse(session.entry_at)) / 3_600_000));
    return Math.max(0, hours * Number(config.hourlyRateVnd[session.vehicle_type] ?? 0));
  }

  function closeSession(sessionId, input) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const operator = requireText(input.operator, "Nhân viên thu ngân", 100);
      const method = input.method;
      if (!["cash", "qr", "card"].includes(method)) throw new Error("Phương thức thanh toán không được hỗ trợ.");
      const session = db.prepare("SELECT * FROM local_sessions WHERE id=? AND lot_id=? AND status='active'").get(sessionId, config.lotId);
      if (!session) throw new Error("Không tìm thấy phiên xe đang hoạt động.");
      const fee = feeFor(session);
      const received = Number(input.amountVnd);
      if (!Number.isSafeInteger(received) || received < fee) throw new Error("Số tiền xác nhận phải là số nguyên VND và không thấp hơn phí.");
      let reference = null;
      if (method === "qr" || method === "card") {
        reference = requireText(input.paymentReference, "Mã xác nhận thanh toán", 160);
        if (input.paymentConfirmed !== true) throw new Error("Chỉ hoàn tất khi cổng thanh toán xác nhận thành công.");
      }
      const timestamp = now();
      const eventId = randomUUID();
      const payload = { sessionId, lotId: config.lotId, plate: session.plate, feeVnd: fee, amountVnd: received, changeVnd: method === "cash" ? received - fee : 0, paymentMethod: method, paymentReference: reference, operator, exitAt: timestamp };
      const updated = db.prepare(`UPDATE local_sessions SET status='closed',exit_at=?,exit_operator=?,fee_vnd=?,payment_method=?,payment_reference=? WHERE id=? AND status='active'`)
        .run(timestamp, operator, fee, method, reference, sessionId);
      if (Number(updated.changes) !== 1) throw new Error("Phiên xe đã được xử lý bởi một thao tác khác.");
      addEvent(sessionId, "vehicle_exit_paid", payload, eventId);
      db.exec("COMMIT");
      return { ...payload, eventId, barrier: "manual_operator_action_required" };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function recentEvents() {
    return db.prepare(`SELECT event_id AS eventId,event_type AS eventType,payload,created_at AS createdAt,
      sync_state AS syncState,attempts,last_error AS lastError,synced_at AS syncedAt
      FROM local_events ORDER BY created_at DESC LIMIT 50`).all().map((row) => ({ ...row, payload: JSON.parse(row.payload) }));
  }

  function claimSyncEvents(limit = 100) {
    return db.prepare(`SELECT event_id AS eventId,event_type AS eventType,session_id AS sessionId,
      payload,attempts FROM local_events WHERE sync_state IN ('pending','failed')
      AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at LIMIT ?`)
      .all(now(), Math.min(100, Math.max(1, limit)));
  }

  function setSyncing(eventIds) {
    const update = db.prepare("UPDATE local_events SET sync_state='syncing' WHERE event_id=? AND sync_state IN ('pending','failed')");
    for (const id of eventIds) update.run(id);
  }

  function ackSync(eventId, status) {
    if (status === "accepted" || status === "duplicate") {
      db.prepare("UPDATE local_events SET sync_state='synced',synced_at=?,last_error=NULL,next_attempt_at=NULL WHERE event_id=?")
        .run(now(), eventId);
    } else {
      throw new Error("Unsupported sync acknowledgement.");
    }
  }

  function conflictSync(eventId, reason) {
    db.prepare("UPDATE local_events SET sync_state='conflict',last_error=?,next_attempt_at=NULL WHERE event_id=?")
      .run(String(reason ?? "Cloud conflict").slice(0, 500), eventId);
  }

  function failSync(eventId, reason, retryAfterSeconds) {
    const row = db.prepare("SELECT attempts FROM local_events WHERE event_id=?").get(eventId);
    if (!row) return;
    const attempts = Number(row.attempts) + 1;
    const exponential = Math.min(900, 2 ** Math.min(attempts, 10));
    const delay = Math.min(3600, Math.max(exponential, Number(retryAfterSeconds) || 0));
    db.prepare(`UPDATE local_events SET sync_state='failed',attempts=?,last_error=?,
      next_attempt_at=? WHERE event_id=?`)
      .run(attempts, String(reason ?? "Cloud sync failed").slice(0, 500), new Date(Date.now() + delay * 1000).toISOString(), eventId);
  }

  function markLocalOnly(eventId, reason) {
    db.prepare("UPDATE local_events SET sync_state='local_only',last_error=?,next_attempt_at=NULL WHERE event_id=?")
      .run(String(reason).slice(0, 500), eventId);
  }

  function syncSummary() {
    const rows = db.prepare("SELECT sync_state AS state,COUNT(*) AS count FROM local_events GROUP BY sync_state").all();
    return Object.fromEntries(rows.map((row) => [row.state, Number(row.count)]));
  }

  function health() {
    db.prepare("SELECT 1").get();
    return { ok: true, checkedAt: now(), database: "healthy", deviceAdapters: "none_configured" };
  }

  function verifyToken(candidate) {
    if (!config.apiToken) return false;
    const a = Buffer.from(String(candidate ?? ""));
    const b = Buffer.from(config.apiToken);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  function close() { db.close(); }
  return {
    dashboard, listSessions, entry, closeSession, recentEvents, health, verifyToken, close,
    claimSyncEvents, setSyncing, ackSync, conflictSync, failSync, markLocalOnly, syncSummary,
  };
}
