import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Simple lane equipment: attach a camera by pasting its address, pick a barrier from a list.
 * Pure helpers live here so they can be tested without a database.
 */

/** Same rule as the Local Core camera adapter: 5–16 letters/digits, spaces, dots or dashes. */
function normalizePlateNumber(value: string): string | null {
  const plate = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9 .-]{3,14}[A-Z0-9]$/.test(plate) ? plate : null;
}

export const BARRIER_KINDS = [
  { value: "boom_straight", label: "Barie cần thẳng" },
  { value: "boom_folding", label: "Barie cần gập (hầm, trần thấp)" },
  { value: "boom_fence", label: "Barie cần hàng rào" },
  { value: "motorbike", label: "Barie làn xe máy (cần ngắn)" },
  { value: "sliding_gate", label: "Cổng trượt / cổng tự động" },
  { value: "bollard", label: "Trụ chặn lên xuống" },
] as const;

export const BARRIER_OPEN_METHODS = [
  { value: "camera_relay", label: "Camera mở barie (nối dây relay từ camera)", needsAddress: false },
  { value: "network_controller", label: "Bộ điều khiển qua mạng (cần địa chỉ IP)", needsAddress: true },
  { value: "local_core", label: "Máy tính tại bãi điều khiển (RS485/USB)", needsAddress: false },
  { value: "manual", label: "Mở bằng tay / nút bấm tại chốt", needsAddress: false },
] as const;

export type CameraKind = "anpr" | "overview";

/** Common RTSP paths, most used brands in Vietnam first (Hikvision/HiLook, Dahua/KBVision/Imou, then generic). */
const RTSP_PATHS = [
  "/Streaming/Channels/101",
  "/cam/realmonitor?channel=1&subtype=0",
  "/h264/ch1/main/av_stream",
  "/stream1",
  "/live",
];

export type ParsedCameraAddress = { candidates: string[]; host: string; explicit: boolean };

/**
 * Accepts either a full link (rtsp://… / http://…) or just "IP", "user:password@IP" or "IP:port".
 * Returns the links to try, in order.
 */
export function parseCameraAddress(input: unknown): ParsedCameraAddress | null {
  if (typeof input !== "string") return null;
  const value = input.trim();
  if (!value || value.length > 500 || /\s/.test(value)) return null;
  if (/^(rtsps?|https?):\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (!url.hostname) return null;
      return { candidates: [value], host: url.hostname, explicit: true };
    } catch {
      return null;
    }
  }
  if (value.includes("://")) return null;
  const at = value.lastIndexOf("@");
  const credentials = at >= 0 ? value.slice(0, at) : "";
  const hostPart = at >= 0 ? value.slice(at + 1) : value;
  const match = hostPart.match(/^([A-Za-z0-9.-]+)(?::(\d{1,5}))?$/);
  if (!match) return null;
  const host = match[1];
  const port = match[2] ? Number(match[2]) : 554;
  if (port < 1 || port > 65535) return null;
  let auth = "";
  if (credentials) {
    const colon = credentials.indexOf(":");
    const user = colon >= 0 ? credentials.slice(0, colon) : credentials;
    const password = colon >= 0 ? credentials.slice(colon + 1) : "";
    if (!user) return null;
    auth = `${encodeURIComponent(user)}${password ? `:${encodeURIComponent(password)}` : ""}@`;
  }
  return {
    candidates: RTSP_PATHS.map((path) => `rtsp://${auth}${host}${port === 554 ? "" : `:${port}`}${path}`),
    host,
    explicit: false,
  };
}

/** Hide the password of a camera link before showing it. */
export function maskCameraUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  return url.replace(/^([a-z]+:\/\/[^:/@]+):[^@/]*@/i, "$1:***@");
}

/** Secret part of the link a camera uses to send plates. Derived, so nothing extra has to be stored. */
export function cameraPushKey(cameraId: number, secret = process.env.SESSION_SECRET): string | null {
  if (!secret) return null;
  return createHmac("sha256", secret).update(`lane-camera-plate:${cameraId}`).digest("base64url").slice(0, 32);
}

export function cameraPushKeyMatches(cameraId: number, key: unknown, secret = process.env.SESSION_SECRET): boolean {
  const expected = cameraPushKey(cameraId, secret);
  if (!expected || typeof key !== "string" || key.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(key));
}

// "license" is what many LPR cameras sold for Vietnamese car parks send (AlarmInfoPlate.result.PlateResult.license).
const PLATE_KEYS = new Set(["platenumber", "licenseplate", "license_plate", "plate", "plateno", "plate_no", "plate_number", "platetext", "plate_text", "carplate", "licence_plate", "licenceplate",
  "license", "platenum", "plate_num", "carnumber", "car_number", "vehicleplate", "vehicle_plate"]);
const CONFIDENCE_KEYS = new Set(["confidence", "confidencelevel", "plateconfidence", "score", "reliability"]);

function findValue(value: unknown, keys: Set<string>, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findValue(item, keys, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (keys.has(key.toLowerCase()) && (typeof item === "string" || typeof item === "number")) return item;
  }
  for (const item of Object.values(value as Record<string, unknown>)) {
    const found = findValue(item, keys, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

function textValue(text: string, keys: string[]): string | null {
  for (const key of keys) {
    const xml = text.match(new RegExp(`<(?:[\\w.-]+:)?${key}\\b[^>]*>\\s*([^<]{1,40}?)\\s*<`, "i"));
    if (xml) return xml[1];
    const pair = text.match(new RegExp(`(?:^|[&\\s;,{"'])${key}["']?\\s*[=:]\\s*["']?([^"'&\\r\\n,;}]{1,40})`, "i"));
    if (pair) return pair[1];
  }
  return null;
}

function cleanPlate(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim().toUpperCase();
  if (!text || /^(UNKNOWN|NONE|NULL|NOPLATE|N\/A)$/.test(text)) return null;
  return normalizePlateNumber(text);
}

function cleanConfidence(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  const percent = number <= 1 ? number * 100 : number;
  return Math.max(0, Math.min(100, Math.round(percent)));
}

/**
 * Reads a plate from whatever the camera sends: JSON (any nesting), form fields, XML (e.g. Hikvision
 * ANPR alarm), or a multipart body that contains one of those.
 */
export function extractPlateEvent(body: unknown): { plateNumber: string; confidence: number } | null {
  let structured: unknown = body;
  let text: string | null = null;
  if (Buffer.isBuffer(body)) text = body.subarray(0, 2 * 1024 * 1024).toString("utf8");
  else if (typeof body === "string") text = body.slice(0, 2 * 1024 * 1024);
  if (text !== null) {
    try { structured = JSON.parse(text); } catch { structured = null; }
  }
  const fromObject = structured && typeof structured === "object" ? cleanPlate(findValue(structured, PLATE_KEYS)) : null;
  if (fromObject) {
    return { plateNumber: fromObject, confidence: cleanConfidence(findValue(structured, CONFIDENCE_KEYS)) ?? 90 };
  }
  if (text) {
    const plate = cleanPlate(textValue(text, ["licensePlate", "plateNumber", "PlateNo", "plate_number", "license_plate", "plate"]));
    if (plate) return { plateNumber: plate, confidence: cleanConfidence(textValue(text, ["confidenceLevel", "confidence", "PlateConfidence"])) ?? 90 };
  }
  return null;
}

/** Per-lot lane settings: ANPR confidence threshold, how long a plate stays on the lane screen, when a silent camera counts as offline. */
export const LANE_SETTING_LIMITS = {
  anprMinConfidence: { min: 0, max: 100, fallback: 80 },
  lanePlateHoldSeconds: { min: 15, max: 900, fallback: 90 },
  cameraOfflineMinutes: { min: 1, max: 1440, fallback: 10 },
} as const;
export type LaneSettings = { anprMinConfidence: number; lanePlateHoldSeconds: number; cameraOfflineMinutes: number };
type LaneSettingKey = keyof typeof LANE_SETTING_LIMITS;

function settingValue(key: LaneSettingKey, value: unknown): number {
  const limits = LANE_SETTING_LIMITS[key];
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(number)) return limits.fallback;
  return Math.min(limits.max, Math.max(limits.min, Math.round(number)));
}

/** Settings of a lot row, with defaults for anything missing or out of range. */
export function laneSettingsOf(row: Partial<Record<LaneSettingKey, unknown>> | null | undefined): LaneSettings {
  return {
    anprMinConfidence: settingValue("anprMinConfidence", row?.anprMinConfidence),
    lanePlateHoldSeconds: settingValue("lanePlateHoldSeconds", row?.lanePlateHoldSeconds),
    cameraOfflineMinutes: settingValue("cameraOfflineMinutes", row?.cameraOfflineMinutes),
  };
}

/** Validates a settings update: only known keys, whole numbers inside the limits. Returns an error message or the values. */
export function parseLaneSettingsUpdate(body: unknown): { error: string } | { values: Partial<LaneSettings> } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Dữ liệu cài đặt không hợp lệ." };
  const labels: Record<LaneSettingKey, string> = {
    anprMinConfidence: "Ngưỡng độ tin cậy ANPR (%)",
    lanePlateHoldSeconds: "Thời gian giữ biển số tại làn (giây)",
    cameraOfflineMinutes: "Báo camera mất kết nối sau (phút)",
  };
  const values: Partial<LaneSettings> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (!(key in LANE_SETTING_LIMITS)) return { error: `Không có cài đặt "${key}".` };
    const limits = LANE_SETTING_LIMITS[key as LaneSettingKey];
    const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
    if (!Number.isInteger(number) || number < limits.min || number > limits.max) {
      return { error: `${labels[key as LaneSettingKey]} phải là số nguyên từ ${limits.min} đến ${limits.max}.` };
    }
    values[key as LaneSettingKey] = number;
  }
  if (!Object.keys(values).length) return { error: "Chưa có cài đặt nào để lưu." };
  return { values };
}

/**
 * Whether a camera is still sending: a camera that has not pushed a plate or heartbeat (nor answered a check)
 * for longer than the lot's limit counts as offline. Cameras under maintenance or detached are left as they are.
 */
export function cameraSignal(camera: { status: string; lastOnline: Date | null }, offlineMinutes: number, now = new Date()) {
  const lastSeenAt = camera.lastOnline;
  const silentMinutes = lastSeenAt ? Math.max(0, Math.floor((now.getTime() - lastSeenAt.getTime()) / 60_000)) : null;
  if (camera.status === "maintenance") return { status: "maintenance" as const, online: false, lastSeenAt, silentMinutes };
  const stale = silentMinutes === null || now.getTime() - lastSeenAt!.getTime() > offlineMinutes * 60_000;
  const status = stale ? "offline" as const : camera.status === "error" ? "error" as const : "online" as const;
  return { status, online: status === "online", lastSeenAt, silentMinutes };
}
