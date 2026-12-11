import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

export type SyncState = "local_saved" | "pending_sync" | "sync_error" | "cloud_confirmed";
export type LocalEvent = {
  eventId: string;
  eventType: "vehicle_entry" | "vehicle_exit" | "credential_access";
  localSessionId: string;
  lotId: number;
  plateNumber?: string;
  vehicleType?: "motorbike" | "car" | "truck";
  zone?: string;
  paymentMethod?: "cash" | "qr" | "card" | "wallet";
  operatorId?: number;
  occurredAt: string;
  laneKey?: string;
  credentialFingerprint?: string;
  passId?: number;
  decision?: "allow" | "deny";
  decisionReason?: string;
};

export function createLocalCoreStore(filename = process.env.LOCAL_CORE_DB_PATH ?? "./data/local-core.sqlite") {
  const path = resolve(filename);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS local_sessions (
      local_session_id TEXT PRIMARY KEY, lot_id INTEGER NOT NULL, plate_number TEXT NOT NULL,
      vehicle_type TEXT NOT NULL, zone TEXT, operator_id INTEGER, entry_time TEXT NOT NULL,
      lane_key TEXT,
      exit_time TEXT, duration_minutes INTEGER, fee INTEGER, payment_method TEXT,
      state TEXT NOT NULL DEFAULT 'active'
    );
    CREATE UNIQUE INDEX IF NOT EXISTS local_active_plate
      ON local_sessions(lot_id, plate_number) WHERE state = 'active';
    CREATE TABLE IF NOT EXISTS local_outbox (
      event_id TEXT PRIMARY KEY, event_type TEXT NOT NULL, local_session_id TEXT NOT NULL,
      payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT, created_at TEXT NOT NULL, acknowledged_at TEXT, next_attempt_at TEXT
    );
    CREATE TABLE IF NOT EXISTS local_access_rules (
      lot_id INTEGER NOT NULL, pass_id INTEGER NOT NULL, fingerprint TEXT NOT NULL,
      starts_at TEXT NOT NULL, expires_at TEXT NOT NULL, cached_at TEXT NOT NULL,
      PRIMARY KEY(lot_id, pass_id, fingerprint)
    );
  `);
  const sessionColumns = db.prepare("PRAGMA table_info(local_sessions)").all() as Array<{ name: string }>;
  if (!sessionColumns.some((column) => column.name === "lane_key")) db.exec("ALTER TABLE local_sessions ADD COLUMN lane_key TEXT");
  const columns = db.prepare("PRAGMA table_info(local_outbox)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "next_attempt_at")) db.exec("ALTER TABLE local_outbox ADD COLUMN next_attempt_at TEXT");
  db.exec("UPDATE local_outbox SET status='pending' WHERE status='syncing'");

  function eventResult(eventId: string, localSessionId: string, extra: Record<string, unknown> = {}) {
    const row = db.prepare("SELECT status, created_at FROM local_outbox WHERE event_id=?").get(eventId) as { status: string; created_at: string };
    return {
      eventId, localSessionId,
      syncState: row.status === "acknowledged" ? "cloud_confirmed" : row.status === "failed" ? "sync_error" : "pending_sync",
      recordedAt: row.created_at, ...extra,
    };
  }

  function recordEntry(input: { eventId: string; localSessionId?: string; lotId: number; plateNumber: string; vehicleType: string; zone?: string; laneKey?: string; operatorId?: number; occurredAt?: string }) {
    const occurredAt = input.occurredAt ?? new Date().toISOString();
    const localSessionId = input.localSessionId ?? randomUUID();
    const previous = db.prepare("SELECT payload FROM local_outbox WHERE event_id=?").get(input.eventId) as { payload: string } | undefined;
    if (previous) {
      const saved = JSON.parse(previous.payload) as LocalEvent;
      if (saved.lotId !== input.lotId || saved.plateNumber !== input.plateNumber || saved.vehicleType !== input.vehicleType || saved.zone !== input.zone || saved.laneKey !== input.laneKey || saved.operatorId !== input.operatorId || saved.occurredAt !== occurredAt) throw new Error("Idempotency key đã được dùng cho dữ liệu khác.");
      return eventResult(input.eventId, saved.localSessionId);
    }
    if (activeSessionIdsForPlate(input.lotId, input.plateNumber).length) {
      throw new Error("Xe này đã có phiên gửi đang mở tại bãi.");
    }
    const event: LocalEvent = { eventId: input.eventId, eventType: "vehicle_entry", localSessionId, lotId: input.lotId, plateNumber: input.plateNumber, vehicleType: input.vehicleType as LocalEvent["vehicleType"], zone: input.zone, laneKey: input.laneKey, operatorId: input.operatorId, occurredAt };
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT INTO local_sessions(local_session_id,lot_id,plate_number,vehicle_type,zone,operator_id,entry_time,lane_key) VALUES(?,?,?,?,?,?,?,?)").run(localSessionId, input.lotId, input.plateNumber, input.vehicleType, input.zone ?? null, input.operatorId ?? null, occurredAt, input.laneKey ?? null);
      db.prepare("INSERT INTO local_outbox(event_id,event_type,local_session_id,payload,created_at) VALUES(?,?,?,?,?)").run(input.eventId, event.eventType, localSessionId, JSON.stringify(event), occurredAt);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    return eventResult(input.eventId, localSessionId);
  }

  /**
   * Close local sessions whose vehicle has left (its Cloud session is completed) or that the
   * Cloud never accepted. Without this, the plate stays "inside" locally and cannot re-enter.
   */
  function closeSessions(localSessionIds: string[], reason: "exited" | "rejected" = "exited") {
    if (!localSessionIds.length) return 0;
    const stmt = db.prepare("UPDATE local_sessions SET state=?, exit_time=COALESCE(exit_time, ?) WHERE local_session_id=? AND state='active'");
    const now = new Date().toISOString();
    let closed = 0;
    for (const id of localSessionIds) closed += Number(stmt.run(reason === "exited" ? "completed" : "rejected", now, id).changes);
    return closed;
  }
  function activeSessionIdsForPlate(lotId: number, plateNumber: string) {
    // Same vehicle whatever separators were used ("30E-123.45" ≡ "30E12345").
    const compact = (value: string) => value.toUpperCase().replace(/[^0-9A-Z]/g, "");
    const wanted = compact(plateNumber);
    return (db.prepare("SELECT local_session_id AS id, plate_number AS plate FROM local_sessions WHERE lot_id=? AND state='active'")
      .all(lotId) as Array<{ id: string; plate: string }>).filter(({ plate }) => compact(plate) === wanted).map(({ id }) => id);
  }
  function recordExit(_input: { eventId: string; lotId: number; plateNumber: string; paymentMethod: string; operatorId?: number; occurredAt?: string }) {
    throw new Error("Không thể hoàn tất lượt xe khi chưa có xác nhận thanh toán và quyền ra bãi hợp lệ.");
  }
  function recordAccessDecision(input: { eventId: string; lotId: number; laneKey: string; credentialFingerprint: string; passId?: number; decision: "allow" | "deny"; decisionReason: string; occurredAt?: string }) {
    const occurredAt = input.occurredAt ?? new Date().toISOString();
    const event: LocalEvent = { ...input, eventType: "credential_access", localSessionId: input.eventId, occurredAt };
    const previous = db.prepare("SELECT payload FROM local_outbox WHERE event_id=?").get(input.eventId) as { payload: string } | undefined;
    if (previous) {
      if (JSON.stringify(JSON.parse(previous.payload)) !== JSON.stringify(event)) throw new Error("Idempotency key đã được dùng cho dữ liệu khác.");
      return eventResult(input.eventId, input.eventId);
    }
    db.prepare("INSERT INTO local_outbox(event_id,event_type,local_session_id,payload,created_at) VALUES(?,?,?,?,?)")
      .run(input.eventId, event.eventType, input.eventId, JSON.stringify(event), occurredAt);
    return eventResult(input.eventId, input.eventId);
  }
  function cacheAccessRules(input: { lotId: number; rules: Array<{ passId: number; credentialFingerprints: string[]; startsAt: string; expiresAt: string }> }) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM local_access_rules WHERE lot_id=?").run(input.lotId);
      const insert = db.prepare("INSERT INTO local_access_rules(lot_id,pass_id,fingerprint,starts_at,expires_at,cached_at) VALUES(?,?,?,?,?,?)");
      const cachedAt = new Date().toISOString();
      for (const rule of input.rules) for (const fingerprint of rule.credentialFingerprints) {
        insert.run(input.lotId, rule.passId, fingerprint, rule.startsAt, rule.expiresAt, cachedAt);
      }
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  function cachedAccessRuleCount(lotId: number) {
    const row = db.prepare("SELECT count(DISTINCT pass_id) AS total FROM local_access_rules WHERE lot_id=?").get(lotId) as { total: number };
    return Number(row.total);
  }

  function pending(limit = 50) {
    return db.prepare("SELECT event_id,event_type,local_session_id,payload,attempts FROM local_outbox WHERE status IN ('pending','failed') AND (next_attempt_at IS NULL OR julianday(next_attempt_at) <= julianday(?)) ORDER BY created_at LIMIT ?").all(new Date().toISOString(), limit) as Array<{ event_id: string; event_type: string; local_session_id: string; payload: string; attempts: number }>;
  }
  function markSyncing(eventIds: string[]) {
    if (!eventIds.length) return;
    const statement = db.prepare("UPDATE local_outbox SET status='syncing' WHERE event_id=?");
    for (const eventId of eventIds) statement.run(eventId);
  }
  function activeSessions(lotId: number, laneKey?: string) {
    if (laneKey) return db.prepare("SELECT local_session_id AS localSessionId,lot_id AS lotId,plate_number AS plateNumber,vehicle_type AS vehicleType,zone,entry_time AS entryTime,lane_key AS laneKey FROM local_sessions WHERE lot_id=? AND lane_key=? AND state='active' ORDER BY entry_time").all(lotId, laneKey);
    return db.prepare("SELECT local_session_id AS localSessionId,lot_id AS lotId,plate_number AS plateNumber,vehicle_type AS vehicleType,zone,entry_time AS entryTime,lane_key AS laneKey FROM local_sessions WHERE lot_id=? AND state='active' ORDER BY entry_time").all(lotId);
  }
  function lotIds() {
    const sessions = (db.prepare("SELECT DISTINCT lot_id AS lotId FROM local_sessions ORDER BY lot_id").all() as Array<{ lotId: number }>).map(({ lotId }) => lotId);
    const events = (db.prepare("SELECT payload FROM local_outbox").all() as Array<{ payload: string }>).map(({ payload }) => {
      try { return Number((JSON.parse(payload) as LocalEvent).lotId); } catch { return 0; }
    });
    return [...new Set([...sessions, ...events].filter((lotId) => Number.isSafeInteger(lotId) && lotId > 0))].sort((a, b) => a - b);
  }
  function acknowledge(eventId: string) {
    db.prepare("UPDATE local_outbox SET status='acknowledged',last_error=NULL,acknowledged_at=? WHERE event_id=?").run(new Date().toISOString(), eventId);
  }
  function markConflict(eventId: string, reason: string) {
    db.prepare("UPDATE local_outbox SET status='conflict',last_error=?,acknowledged_at=? WHERE event_id=?").run(reason.slice(0, 500), new Date().toISOString(), eventId);
  }
  function fail(eventId: string, message: string) {
    db.prepare("UPDATE local_outbox SET status='failed',attempts=attempts+1,last_error=?,next_attempt_at=datetime('now', printf('+%d seconds', min(300, 2 << min(attempts, 7)))) WHERE event_id=?").run(message.slice(0, 500), eventId);
  }
  function outboxPayload(eventId: string) {
    const row = db.prepare("SELECT payload FROM local_outbox WHERE event_id=?").get(eventId) as { payload: string } | undefined;
    return row?.payload ?? null;
  }
  function getEvent(eventId: string) {
    const row = db.prepare("SELECT event_id,local_session_id,status,last_error,acknowledged_at,created_at,payload FROM local_outbox WHERE event_id=?").get(eventId) as { event_id: string; local_session_id: string; status: string; last_error: string | null; acknowledged_at: string | null; created_at: string; payload: string } | undefined;
    if (!row) return null;
    const event = JSON.parse(row.payload) as LocalEvent;
    return { eventId: row.event_id, localSessionId: row.local_session_id, lotId: event.lotId, laneKey: (event as { laneKey?: string }).laneKey ?? null, syncState: row.status === "acknowledged" ? "cloud_confirmed" : row.status === "failed" || row.status === "conflict" ? "sync_error" : "pending_sync", recordedAt: row.created_at, error: row.last_error, acknowledgedAt: row.acknowledged_at };
  }
  function status(cloud: "online" | "offline" | "not_configured") {
    const counts = db.prepare("SELECT status,count(*) AS total FROM local_outbox GROUP BY status").all() as Array<{ status: string; total: number }>;
    const map = Object.fromEntries(counts.map((item) => [item.status, item.total]));
    const latest = db.prepare("SELECT acknowledged_at FROM local_outbox WHERE acknowledged_at IS NOT NULL ORDER BY acknowledged_at DESC LIMIT 1").get() as { acknowledged_at: string } | undefined;
    return { localCore: "ready", cloud, pendingCount: (map.pending ?? 0) + (map.failed ?? 0), syncingCount: map.syncing ?? 0, conflictCount: map.conflict ?? 0, failedCount: map.failed ?? 0, acknowledgedCount: map.acknowledged ?? 0, lastAcknowledgedAt: latest?.acknowledged_at ?? null };
  }
  function close() { db.close(); }
  return { recordEntry, recordExit, closeSessions, activeSessionIdsForPlate, outboxPayload, recordAccessDecision, cacheAccessRules, cachedAccessRuleCount, pending, markSyncing, activeSessions, lotIds, acknowledge, markConflict, fail, getEvent, status, close };
}

export const localCoreStore = createLocalCoreStore();
