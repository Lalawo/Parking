/**
 * Rules for Super Admin master data records (see lib/db schema platform-master-data). The portal defines each module's
 * fields; the server keeps the record envelope honest: module key, code, name, status and a bounded attribute object.
 */

export const MODULE_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const MAX_ATTRIBUTES_BYTES = 64 * 1024;
/** A location link (attribute `googleMapsUrl`, e.g. a Site): an https Google Maps link, the same rule as a parking lot's. */
export const GOOGLE_MAPS_URL_PATTERN = /^https:\/\/(?:(?:www|maps)\.)?google\.com(?:\.vn)?\/|^https:\/\/maps\.app\.goo\.gl\/|^https:\/\/goo\.gl\/maps/;

export const SIMPLE_STATUSES = ["active", "inactive"] as const;
export const WORKFLOW_STATUSES = ["draft", "in_review", "approved", "published", "retired"] as const;

export const CASE_STATUSES = ["open", "in_progress", "resolved", "rejected", "closed"] as const;

/** Modules whose records go through review and publishing (a Parking Model is versioned and published). */
export const WORKFLOW_MODULES = new Set(["parking-model"]);

/**
 * Modules whose records are cases worked to an outcome: violations, manual gate openings, session exceptions,
 * device transfers, reconciliations, partner settlements and site commissioning.
 */
export const CASE_MODULES = new Set([
  "violation", "manual-gate-event", "session-exception", "device-transfer", "reconciliation", "partner-settlement", "site-commissioning",
]);

const CASE_TRANSITIONS: Record<string, string[]> = {
  open: ["in_progress", "rejected"],
  in_progress: ["resolved", "rejected", "open"],
  resolved: ["closed", "in_progress"],
  rejected: ["open"],
  closed: ["open"],
};

const TRANSITIONS: Record<string, string[]> = {
  draft: ["in_review"],
  in_review: ["approved", "draft"],
  approved: ["published", "draft"],
  published: ["retired"],
  retired: ["draft"],
};

export const isWorkflowModule = (moduleKey: string) => WORKFLOW_MODULES.has(moduleKey);
export const isCaseModule = (moduleKey: string) => CASE_MODULES.has(moduleKey);
export const initialStatus = (moduleKey: string) => isWorkflowModule(moduleKey) ? "draft" : isCaseModule(moduleKey) ? "open" : "active";

export function statusAllowed(moduleKey: string, status: string) {
  const statuses: readonly string[] = isWorkflowModule(moduleKey) ? WORKFLOW_STATUSES : isCaseModule(moduleKey) ? CASE_STATUSES : SIMPLE_STATUSES;
  return statuses.includes(status);
}

/** Whether a status change is allowed. Simple modules switch freely between active and inactive. */
export function transitionAllowed(moduleKey: string, from: string, to: string) {
  if (from === to) return true;
  if (isWorkflowModule(moduleKey)) return TRANSITIONS[from]?.includes(to) ?? false;
  if (isCaseModule(moduleKey)) return CASE_TRANSITIONS[from]?.includes(to) ?? false;
  return statusAllowed(moduleKey, to);
}

/** Editing the content of a record under review, approved or published starts a new draft version. */
export function statusAfterEdit(moduleKey: string, current: string) {
  return isWorkflowModule(moduleKey) && current !== "draft" ? "draft" : current;
}

export function normalizeCode(value: unknown) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

export function normalizeName(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

/** Attributes must be a plain JSON object of bounded size with no prototype-polluting keys. */
export function validateAttributes(value: unknown): { ok: true; attributes: Record<string, unknown> } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, attributes: {} };
  if (!isPlainObject(value)) return { ok: false, error: "Thuộc tính phải là một đối tượng." };
  const text = JSON.stringify(value);
  if (text.length > MAX_ATTRIBUTES_BYTES) return { ok: false, error: "Dữ liệu quá lớn (tối đa 64 KB)." };
  if (/"(__proto__|constructor|prototype)"\s*:/.test(text)) return { ok: false, error: "Tên trường không hợp lệ." };
  const mapsUrl = (value as Record<string, unknown>).googleMapsUrl;
  if (mapsUrl !== undefined && mapsUrl !== null && mapsUrl !== ""
    && (typeof mapsUrl !== "string" || mapsUrl.length > 2048 || !GOOGLE_MAPS_URL_PATTERN.test(mapsUrl))) {
    return { ok: false, error: "Vị trí Google Maps phải là link https của Google Maps (ví dụ https://maps.app.goo.gl/…)." };
  }
  return { ok: true, attributes: JSON.parse(text) as Record<string, unknown> };
}

export type RecordInput = { code: string; name: string; status: string; attributes: Record<string, unknown> };

export function validateCreate(moduleKey: string, body: Record<string, unknown>): { ok: true; value: RecordInput } | { ok: false; error: string } {
  if (!MODULE_KEY_PATTERN.test(moduleKey)) return { ok: false, error: "Mã module không hợp lệ." };
  const code = normalizeCode(body.code);
  if (!CODE_PATTERN.test(code)) return { ok: false, error: "Mã chỉ gồm chữ, số, dấu chấm, gạch ngang, gạch dưới (tối đa 64 ký tự)." };
  const name = normalizeName(body.name);
  if (!name || name.length > 200) return { ok: false, error: "Tên bắt buộc, tối đa 200 ký tự." };
  const status = typeof body.status === "string" && body.status ? body.status : initialStatus(moduleKey);
  const fixedStart = isWorkflowModule(moduleKey) || isCaseModule(moduleKey);
  if (fixedStart ? status !== initialStatus(moduleKey) : !statusAllowed(moduleKey, status)) {
    return { ok: false, error: "Trạng thái không hợp lệ." };
  }
  const attributes = validateAttributes(body.attributes);
  if (!attributes.ok) return attributes;
  return { ok: true, value: { code, name, status, attributes: attributes.attributes } };
}
