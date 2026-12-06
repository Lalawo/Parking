import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import type { Request, Response } from "express";

/** Card & Access Management shared helpers — spec docs/specs/11-the-va-quyen-ra-vao. */

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Executor = typeof db | Tx;

export class CardError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: unknown) {
    super(message);
  }
}
export function fail(status: number, message: string, code?: string, details?: unknown): never {
  throw new CardError(status, message, code, details);
}

/** Route wrapper: returns the handler result as JSON and turns CardError / DB errors into clean responses. */
export function handle(fn: (req: Request, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const result = await fn(req, res);
      if (result !== undefined && !res.headersSent) res.json(result);
    } catch (error) {
      if (res.headersSent) return;
      if (error instanceof CardError) {
        res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}), ...(error.details ? { details: error.details } : {}) });
        return;
      }
      const pg = (error as { code?: string; cause?: { code?: string; constraint?: string }; constraint?: string });
      const code = pg.code ?? pg.cause?.code;
      const constraint = pg.constraint ?? pg.cause?.constraint;
      if (code === "23505") {
        res.status(409).json({ error: `Dữ liệu bị trùng (${constraint ?? "khóa duy nhất"}). Kiểm tra lại mã, UID hoặc số serial.`, code: "DUPLICATE" });
        return;
      }
      if (code === "23514" || code === "23503") {
        res.status(400).json({ error: `Dữ liệu không thỏa ràng buộc (${constraint ?? "ràng buộc"}).`, code: "CONSTRAINT" });
        return;
      }
      req.log?.error({ err: error, path: req.path }, "card module request failed");
      res.status(500).json({ error: "Không xử lý được yêu cầu của module thẻ." });
    }
  };
}

// ───────────── Normalisation & fingerprints ─────────────

/** Card UID / card number as stored: trimmed, internal spaces removed, upper case (TQ-11). */
export function normalizeUid(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");
}
/** SHA-256 of the normalised credential. Same formula as legacy pass fingerprints (sha256(trim().toUpperCase())). */
export function fingerprintOf(value: unknown): string {
  return createHash("sha256").update(normalizeUid(value)).digest("hex");
}
export function maskUid(uid: string | null | undefined): string | null {
  if (!uid) return null;
  if (uid.length <= 4) return "••••";
  return `${"•".repeat(Math.min(6, uid.length - 4))}${uid.slice(-4)}`;
}
export function normalizePlate(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");
}
/** Plate without separators, for comparisons ("51A-123.45" ≡ "51A12345"). */
export function compactPlate(value: unknown): string {
  return normalizePlate(value).replace(/[^0-9A-Z]/g, "");
}
export const compactPlateSql = (column: unknown) => sql`regexp_replace(upper(coalesce(${column}, '')), '[^0-9A-Z]', '', 'g')`;
export function digitsOnly(value: unknown): string {
  return String(value ?? "").replace(/\D/g, "");
}

// ───────────── Vietnam time ─────────────

const VN_TZ = "Asia/Ho_Chi_Minh";
function vnParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: VN_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), weekday: get("weekday") };
}
export function vnDate(date = new Date()): string {
  const p = vnParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}
export function vnYearMonth(date = new Date()): string {
  const p = vnParts(date);
  return `${p.year}${p.month}`;
}
const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
/** ISO weekday (1 = Monday) and "HH:MM" in Vietnam time. */
export function vnClock(date = new Date()): { weekday: number; time: string } {
  const p = vnParts(date);
  return { weekday: WEEKDAYS[p.weekday] ?? 1, time: `${p.hour}:${p.minute}` };
}
export const isIsoDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`));
/** Start of a Vietnam calendar day. */
export const vnDayStart = (isoDate: string) => new Date(`${isoDate}T00:00:00.000+07:00`);
/** Last millisecond of a Vietnam calendar day (validity "to" dates are inclusive for people). */
export const vnDayEnd = (isoDate: string) => new Date(`${isoDate}T23:59:59.999+07:00`);
export function formatVnDate(value: Date | string | null | undefined): string {
  if (!value) return "";
  const iso = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : vnDate(new Date(value));
  return iso.split("-").reverse().join("/");
}

// ───────────── Reference codes (TQ-03) ─────────────

const pad = (value: number, size: number) => String(value).padStart(size, "0");

/** Reserves serial ids so a document code can be written in the same INSERT. */
export async function reserveIds(ex: Executor, table: string, count = 1): Promise<number[]> {
  if (count < 1) return [];
  const result = await ex.execute(sql`select nextval(pg_get_serial_sequence(${table}, 'id'))::int as id from generate_series(1, ${count})`);
  return (result.rows as Array<{ id: number }>).map((row) => Number(row.id));
}
export const CODE_PREFIX = {
  card: "CRD", batch: "LO", distribution: "PB", request: "YC", issuance: "ISS", entitlement: "QG",
  incident: "BC", replacement: "DT", return: "TH", fee: "PT", reader: "DD", profile: "HS", policy: "CS",
} as const;
export function documentCode(kind: keyof typeof CODE_PREFIX, id: number): string {
  if (kind === "card") return `CRD-${pad(id, 7)}`;
  if (kind === "reader" || kind === "profile" || kind === "policy") return `${CODE_PREFIX[kind]}-${pad(id, 4)}`;
  return `${CODE_PREFIX[kind]}-${vnYearMonth()}-${pad(id, 4)}`;
}

// ───────────── Parsing helpers ─────────────

export function positiveInt(value: unknown): number | null {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isSafeInteger(number) && number > 0 ? number : null;
}
export function pageParams(query: Record<string, unknown>, defaultSize = 25) {
  const page = Math.max(1, positiveInt(query.page) ?? 1);
  const pageSize = Math.min(200, Math.max(1, positiveInt(query.pageSize) ?? defaultSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
}
export function text(value: unknown, max = 500): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}
export function requireReason(value: unknown, label = "Lý do"): string {
  const reason = text(value, 500);
  if (!reason || reason.length < 3) fail(400, `${label} bắt buộc, tối thiểu 3 ký tự.`, "REASON_REQUIRED");
  return reason;
}
export const money = (value: unknown): number => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : 0;
};
export const moneyText = (value: number) => value.toFixed(2);

// ───────────── Vietnamese labels ─────────────

export const CARD_STATUS_LABELS: Record<string, string> = {
  IN_STOCK: "Trong kho", RESERVED: "Đã giữ chỗ", ISSUED: "Đã cấp (chưa kích hoạt)", ACTIVE: "Đang sử dụng",
  SUSPENDED: "Tạm khóa", LOST: "Báo mất", DAMAGED: "Hỏng", RETURNED: "Đã thu hồi (chờ nhập lại)",
  REPLACED: "Đã đổi thẻ khác", DESTROYED: "Đã hủy",
};
export const TARGET_TYPE_LABELS: Record<string, string> = {
  CUSTOMER: "Khách hàng cá nhân", RESIDENT: "Cư dân", EMPLOYEE: "Nhân viên doanh nghiệp", VISITOR: "Khách vãng lai",
  VEHICLE: "Xe", BUSINESS: "Doanh nghiệp", STAFF: "Nhân sự bãi",
};
export const ENTITLEMENT_TYPE_LABELS: Record<string, string> = {
  SINGLE_USE: "Vé lượt", MONTHLY_PASS: "Vé tháng", QUARTERLY_PASS: "Vé quý", YEARLY_PASS: "Vé năm",
  RESIDENT: "Quyền cư dân", EMPLOYEE: "Quyền nhân viên", CORPORATE: "Quyền doanh nghiệp", VIP: "VIP",
  VISITOR: "Khách vãng lai", FREE: "Miễn phí", CONTRACT: "Theo hợp đồng",
};
export const DECISION_LABELS: Record<string, string> = {
  GRANTED: "Cho phép", DENIED: "Từ chối", PENDING_REVIEW: "Chờ nhân viên xác nhận", MANUAL_OVERRIDE: "Ghi đè thủ công",
};
export const REASON_LABELS: Record<string, string> = {
  OK: "Hợp lệ",
  CARD_NOT_FOUND: "Thẻ chưa đăng ký trong hệ thống",
  CARD_NOT_ACTIVE: "Thẻ chưa được cấp/kích hoạt",
  CARD_LOST: "Thẻ đã báo mất",
  CARD_SUSPENDED: "Thẻ đang tạm khóa",
  CARD_DAMAGED: "Thẻ đã báo hỏng",
  CARD_REPLACED: "Thẻ đã được đổi sang thẻ khác",
  CARD_RETURNED: "Thẻ đã thu hồi",
  CARD_DESTROYED: "Thẻ đã hủy",
  NO_ACTIVE_ASSIGNMENT: "Thẻ không có người/xe sử dụng đang hiệu lực",
  NO_ENTITLEMENT: "Không có quyền gửi xe",
  ENTITLEMENT_NOT_STARTED: "Quyền gửi xe chưa đến ngày hiệu lực",
  ENTITLEMENT_EXPIRED: "Quyền gửi xe đã hết hạn",
  ENTITLEMENT_SUSPENDED: "Quyền gửi xe đang tạm ngưng",
  ENTITLEMENT_REVOKED: "Quyền gửi xe đã bị thu hồi",
  SITE_NOT_PERMITTED: "Quyền gửi xe không áp dụng cho bãi này",
  LANE_NOT_PERMITTED: "Làn này không được phép",
  DIRECTION_NOT_PERMITTED: "Chiều ra/vào không được phép",
  OUTSIDE_SCHEDULE: "Ngoài khung giờ được phép",
  VEHICLE_BLACKLISTED: "Xe nằm trong danh sách cấm",
  PLATE_MISMATCH: "Biển số không khớp với xe đăng ký",
  PLATE_REQUIRED: "Cần biển số để đối chiếu",
  VEHICLE_TYPE_NOT_PERMITTED: "Loại xe không được phép",
  CONCURRENCY_LIMIT: "Vượt số xe được gửi cùng lúc",
  USAGE_LIMIT: "Đã dùng hết số lượt",
  LEGACY_PASS_CREDENTIAL: "Thẻ ghi trên vé tháng cũ, chưa đăng ký kho thẻ",
  OFFLINE_DECISION: "Quyết định tại bãi khi mất kết nối (theo gói đồng bộ)",
};

export const BLOCKED_CARD_REASON: Record<string, string> = {
  IN_STOCK: "CARD_NOT_ACTIVE", RESERVED: "CARD_NOT_ACTIVE", ISSUED: "CARD_NOT_ACTIVE",
  SUSPENDED: "CARD_SUSPENDED", LOST: "CARD_LOST", DAMAGED: "CARD_DAMAGED",
  RETURNED: "CARD_RETURNED", REPLACED: "CARD_REPLACED", DESTROYED: "CARD_DESTROYED",
};
/** Statuses in which the card physically sits in a warehouse and counts as stock. */
export const STOCK_STATUSES = ["IN_STOCK", "RESERVED"] as const;
/** Statuses that block a credential everywhere (gate, pass forms, snapshots). */
export const UNUSABLE_CARD_STATUSES = ["SUSPENDED", "LOST", "DAMAGED", "RETURNED", "REPLACED", "DESTROYED"] as const;

export function sqlList(values: readonly (string | number)[]) {
  return sql.join(values.map((value) => sql`${value}`), sql`, `);
}

/** Runs a list query only when needed; keeps the element type when skipped (avoids `never[]` in Promise.all). */
export async function when<T>(condition: boolean, query: () => PromiseLike<T[]>): Promise<T[]> {
  return condition ? query() : [];
}

export const STOCK_TYPE_LABELS: Record<string, string> = {
  RECEIVE: "Nhập kho", TRANSFER_OUT: "Xuất chuyển kho", TRANSFER_IN: "Nhận chuyển kho", RESERVE: "Giữ chỗ", RELEASE: "Bỏ giữ chỗ", ISSUE: "Cấp cho người dùng",
  RETURN: "Thu hồi về kho", ADJUST: "Điều chỉnh", WRITE_OFF: "Ghi giảm", DESTROY: "Hủy thẻ", STOCKTAKE: "Kiểm kê", MIGRATION: "Chuyển dữ liệu",
};
