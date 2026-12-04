import { createHash, timingSafeEqual, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";

const dataDir = resolve(process.env.PARKOS_ANPR_HOME ?? (process.platform === "win32"
  ? join(process.env.ProgramData ?? "C:\\ProgramData", "ParkOS", "AnprConnector")
  : join(homedir(), ".local", "share", "parkos-anpr-connector")));
mkdirSync(dataDir, { recursive: true });
const host = process.env.PARKOS_ANPR_BIND_HOST ?? "127.0.0.1";
const port = Number(process.env.PARKOS_ANPR_PORT ?? 18765);
const coreUrl = process.env.PARKOS_LOCAL_CORE_URL ?? "http://127.0.0.1:8765";
const tokenHash = process.env.PARKOS_ANPR_CAMERA_TOKEN
  ? createHash("sha256").update(process.env.PARKOS_ANPR_CAMERA_TOKEN).digest()
  : null;
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("PARKOS_ANPR_PORT phải từ 1024 đến 65535.");
if (host !== "127.0.0.1" && !tokenHash) throw new Error("Khi nhận kết nối LAN, phải cấu hình PARKOS_ANPR_CAMERA_TOKEN.");
const parsedCoreUrl = new URL(coreUrl);
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsedCoreUrl.hostname) || parsedCoreUrl.protocol !== "http:") {
  throw new Error("Local Core phải dùng HTTP loopback; không gửi sự kiện ANPR qua mạng ngoài.");
}

const db = new DatabaseSync(join(dataDir, "anpr-events.sqlite"));
db.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS camera_events (
    event_id TEXT PRIMARY KEY,
    camera_id TEXT NOT NULL,
    plate TEXT NOT NULL,
    lane_key TEXT NOT NULL,
    direction TEXT NOT NULL,
    vehicle_type TEXT,
    confidence REAL NOT NULL,
    occurred_at TEXT NOT NULL,
    review_status TEXT NOT NULL DEFAULT 'needs_review',
    session_id TEXT,
    created_at TEXT NOT NULL,
    reviewed_at TEXT,
    reviewed_by TEXT
  );
  CREATE INDEX IF NOT EXISTS camera_events_reviewed ON camera_events(review_status, occurred_at DESC);
`);
const existingColumns = db.prepare("PRAGMA table_info(camera_events)").all().map((column) => column.name);
if (!existingColumns.includes("reviewed_by")) db.exec("ALTER TABLE camera_events ADD COLUMN reviewed_by TEXT");
const json = (res, status, body) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
  });
  res.end(JSON.stringify(body));
};
async function getRecognitionEngineHealth() {
  const engineUrl = process.env.PARKOS_ANPR_ENGINE_URL ?? "http://127.0.0.1:18766";
  try {
    const parsed = new URL(engineUrl);
    if (parsed.protocol !== "http:" || !["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname)) {
      return { state: "degraded", ready: false };
    }
    const response = await fetch(`${parsed.origin}/health`, { signal: AbortSignal.timeout(750) });
    if (!response.ok) return { state: "degraded", ready: false };
    const health = await response.json();
    return {
      state: typeof health.recognitionEngine === "string" ? health.recognitionEngine : "degraded",
      ready: health.ready === true,
      detail: typeof health.detail === "string" ? health.detail : undefined,
    };
  } catch {
    return { state: "not_installed", ready: false };
  }
}
const loopback = (address) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address ?? "");
function authorized(req) {
  if (!tokenHash) return loopback(req.socket.remoteAddress);
  const candidate = req.headers["x-camera-token"];
  if (typeof candidate !== "string" || candidate.length > 512) return false;
  const digest = createHash("sha256").update(candidate).digest();
  return timingSafeEqual(tokenHash, digest);
}
async function readBody(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 16_384) throw new Error("Kích thước sự kiện vượt giới hạn.");
  }
  try { return JSON.parse(body); } catch { throw new Error("JSON sự kiện không hợp lệ."); }
}
function normalizeEvent(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Dữ liệu sự kiện không hợp lệ.");
  const eventId = String(input.eventId ?? "").trim();
  const cameraId = String(input.cameraId ?? "").trim();
  const plate = String(input.plateNumber ?? "").toUpperCase().replace(/[\s.-]/g, "");
  const laneKey = String(input.laneKey ?? "").trim();
  const direction = input.direction;
  const confidence = Number(input.confidence);
  const occurredAt = new Date(input.occurredAt ?? "");
  const vehicleType = ["motorbike", "car", "truck"].includes(input.vehicleType) ? input.vehicleType : null;
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) throw new Error("eventId phải là UUID duy nhất do camera cung cấp.");
  if (!cameraId || cameraId.length > 100 || !laneKey || laneKey.length > 40) throw new Error("Camera ID và laneKey là bắt buộc.");
  if (!/^[0-9A-Z]{4,12}$/.test(plate)) throw new Error("Biển số cần có từ 4 đến 12 ký tự chữ/số.");
  if (!["entry", "exit"].includes(direction)) throw new Error("direction phải là entry hoặc exit.");
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error("confidence phải từ 0 đến 1.");
  if (!Number.isFinite(occurredAt.getTime()) || Math.abs(Date.now() - occurredAt.getTime()) > 86_400_000) {
    throw new Error("Thời điểm sự kiện phải hợp lệ và trong vòng 24 giờ.");
  }
  return {
    eventId, cameraId, plate, laneKey, direction, vehicleType, confidence,
    occurredAt: occurredAt.toISOString(),
  };
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  if (req.method === "GET" && url.pathname === "/health") {
    const engine = await getRecognitionEngineHealth();
    return json(res, 200, {
      service: "parkos-anpr-connector",
      ready: true,
      recognitionEngine: engine.state,
      recognitionReady: engine.ready,
      engineDetail: engine.detail,
      version: "0.2.0",
    });
  }
  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
    return res.end(readFileSync(new URL("./public/index.html", import.meta.url)));
  }
  if (!authorized(req)) return json(res, 401, { error: "Camera token không hợp lệ hoặc truy cập không phải loopback." });
  if (req.method === "GET" && url.pathname === "/api/events") {
    const rows = db.prepare(`SELECT event_id AS eventId,camera_id AS cameraId,plate,lane_key AS laneKey,
      direction,vehicle_type AS vehicleType,confidence,occurred_at AS occurredAt,
      review_status AS reviewStatus,session_id AS sessionId,created_at AS createdAt,reviewed_by AS reviewedBy
      FROM camera_events ORDER BY occurred_at DESC LIMIT 250`).all();
    return json(res, 200, rows);
  }
  if (req.method === "POST" && url.pathname === "/api/camera-events") {
    try {
      const event = normalizeEvent(await readBody(req));
      const result = db.prepare(`INSERT INTO camera_events(event_id,camera_id,plate,lane_key,direction,vehicle_type,confidence,occurred_at,created_at)
        VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING`).run(
        event.eventId, event.cameraId, event.plate, event.laneKey, event.direction, event.vehicleType,
        event.confidence, event.occurredAt, new Date().toISOString(),
      );
      return json(res, result.changes ? 201 : 200, { ok: true, duplicate: result.changes === 0, reviewStatus: "needs_review" });
    } catch (error) {
      return json(res, 400, { error: error instanceof Error ? error.message : "Không nhận được sự kiện." });
    }
  }
  const review = req.method === "POST" && url.pathname.match(/^\/api\/events\/([0-9a-f-]{36})\/review$/i);
  if (review) {
    try {
      const event = db.prepare("SELECT * FROM camera_events WHERE event_id=?").get(review[1]);
      if (!event) return json(res, 404, { error: "Không tìm thấy sự kiện." });
      if (event.review_status !== "needs_review") return json(res, 409, { error: "Sự kiện đã được xử lý." });
      const body = await readBody(req);
      const operator = String(body.operator ?? "").trim();
      if (!operator || operator.length > 100) return json(res, 400, { error: "Cần tên nhân viên xử lý để lưu vết." });
      if (body.decision === "reject") {
        db.prepare("UPDATE camera_events SET review_status='rejected',reviewed_at=?,reviewed_by=? WHERE event_id=?")
          .run(new Date().toISOString(), operator, event.event_id);
        return json(res, 200, { ok: true, reviewStatus: "rejected" });
      }
      if (body.decision === "ignore") {
        db.prepare("UPDATE camera_events SET review_status='ignored',reviewed_at=?,reviewed_by=? WHERE event_id=?")
          .run(new Date().toISOString(), operator, event.event_id);
        return json(res, 200, { ok: true, reviewStatus: "ignored" });
      }
      if (body.decision !== "accept" || !["motorbike", "car", "truck"].includes(body.vehicleType)
          ) {
        return json(res, 400, { error: "Chấp nhận sự kiện cần vehicleType hợp lệ." });
      }
      if (event.direction !== "entry") return json(res, 409, { error: "Sự kiện xe ra cần xử lý trong phiên xe Local Core; connector không tự đóng phiên." });
      const requestId = randomUUID();
      const response = await fetch(`${coreUrl}/api/entry`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestId, plate: event.plate, vehicleType: body.vehicleType, laneKey: event.lane_key,
          operator, source: "anpr",
        }),
        signal: AbortSignal.timeout(4_000),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) return json(res, 502, { error: result.error ?? "Local Core chưa xác nhận phiên xe." });
      db.prepare("UPDATE camera_events SET review_status='accepted',session_id=?,reviewed_at=?,reviewed_by=? WHERE event_id=?")
        .run(result.sessionId, new Date().toISOString(), operator, event.event_id);
      return json(res, 200, { ok: true, reviewStatus: "accepted", sessionId: result.sessionId });
    } catch (error) {
      return json(res, 400, { error: error instanceof Error ? error.message : "Không xử lý được sự kiện." });
    }
  }
  return json(res, 404, { error: "Không tìm thấy chức năng." });
});
server.listen(port, host, () => console.log(`ParkOS ANPR Connector listening on ${host}:${port}; engine=not_installed`));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
  server.close(() => { db.close(); process.exit(0); });
});
