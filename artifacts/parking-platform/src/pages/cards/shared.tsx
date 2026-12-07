import { useCallback, useEffect, useMemo, useState, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { Link, useLocation, useSearch } from "wouter";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/auth-store";
import { PORTAL_NAV_GROUPS } from "@/store/portal-routes";
import { findActiveMenuEntry } from "@/store/portal-nav-match";

/**
 * Shared building blocks for the Card & Access Management screens (docs/specs/11).
 * Every screen talks to /api/cards and reuses the ids of customers, vehicles, organisations,
 * staff, monthly passes and parking lots that already exist on the platform.
 */
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly details?: unknown) {
    super(message);
  }
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = useAuthStore.getState().token;
  const response = await fetch(`${API_BASE}/api${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  const raw = await response.text();
  let body: any = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
  if (!response.ok) {
    const issues = Array.isArray(body?.details?.issues) ? body.details.issues.map((issue: { message?: string }) => issue.message).filter(Boolean).join("; ") : "";
    const message = body?.code === "CARD_PASS_MODULE_DISABLED"
      ? "Module thẻ chưa được bật cho cổng của bạn. Super Admin bật lại trong Quyền module portal."
      : body?.code === "FEATURE_DISABLED" ? "Tính năng này đang tắt cho tài khoản của bạn." : body?.error;
    throw new ApiError([message ?? `Thao tác không thành công (HTTP ${response.status}).`, issues].filter(Boolean).join(" "), response.status, body?.code, body?.details);
  }
  return body as T;
}

/** Query string from a plain object; empty values are left out. */
export function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "" || value === "ALL_VALUES") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function useLoad<T = any>(path: string | null) {
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string; code?: string }>({ data: null, loading: Boolean(path), error: "" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) { setState({ data: null, loading: false, error: "" }); return; }
    let active = true;
    setState((previous) => ({ ...previous, loading: true, error: "" }));
    api<T>(path)
      .then((data) => { if (active) setState({ data, loading: false, error: "" }); })
      .catch((cause) => {
        if (active) setState({ data: null, loading: false, error: cause instanceof Error ? cause.message : "Không tải được dữ liệu.", code: cause instanceof ApiError ? cause.code : undefined });
      });
    return () => { active = false; };
  }, [path, tick]);
  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { ...state, reload };
}

export function useAction(onDone?: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const run = useCallback(async <T,>(work: () => Promise<T>, success?: string | ((result: T) => string)): Promise<T | undefined> => {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await work();
      if (success) setNotice(typeof success === "function" ? success(result) : success);
      onDone?.();
      return result;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Thao tác không thành công.");
      return undefined;
    } finally {
      setBusy(false);
    }
  }, [onDone]);
  return { busy, error, notice, run, setError, setNotice };
}

/** Every page of a list endpoint (200 rows a page), up to `max` rows: for CSV exports of the current filter. */
export async function fetchAll<T>(path: string, max = 5000): Promise<T[]> {
  const rows: T[] = [];
  const join = path.includes("?") ? "&" : "?";
  for (let page = 1; rows.length < max; page += 1) {
    const body = await api<{ items: T[]; total: number }>(`${path}${join}page=${page}&pageSize=200`);
    rows.push(...body.items);
    if (body.items.length < 200 || rows.length >= body.total) break;
  }
  return rows.slice(0, max);
}

/** CSV with a UTF-8 BOM so Excel opens Vietnamese text correctly. */
export function downloadCsv(filename: string, header: string[], rows: Array<Array<string | number | boolean | null | undefined>>) {
  const cell = (value: string | number | boolean | null | undefined) => {
    let text = value === null || value === undefined ? "" : String(value);
    // Text typed by users must not run as a spreadsheet formula.
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = [header, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ───────────── Formatting ─────────────

const TZ = "Asia/Ho_Chi_Minh";
export const fmtDate = (value: string | null | undefined) => {
  if (!value) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.split("-").reverse().join("/");
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("vi-VN", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
};
export const fmtDateTime = (value: string | null | undefined) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("vi-VN", { timeZone: TZ, hour12: false, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
export const fmtMoney = (value: number | string | null | undefined) => `${Number(value ?? 0).toLocaleString("vi-VN")} đ`;
export const fmtNumber = (value: number | string | null | undefined) => Number(value ?? 0).toLocaleString("vi-VN");
/** Today in Vietnam as YYYY-MM-DD, for date inputs. */
export const todayVn = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
export const addDays = (isoDate: string, days: number) => {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
export const laneLabel = (key: string | null | undefined) => {
  if (!key) return "—";
  const match = /^(\d+):(entry|exit):(\d+)$/.exec(key);
  return match ? `${match[2] === "entry" ? "Làn vào" : "Làn ra"} ${match[3]}` : key;
};
export const VEHICLE_TYPE_LABELS: Record<string, string> = { motorbike: "Xe máy", car: "Ô tô", truck: "Xe tải", bus: "Xe khách", bicycle: "Xe đạp" };
export const TARGET_TYPE_LABELS: Record<string, string> = {
  CUSTOMER: "Khách hàng cá nhân", RESIDENT: "Cư dân", EMPLOYEE: "Nhân viên doanh nghiệp", VISITOR: "Khách vãng lai",
  VEHICLE: "Xe", BUSINESS: "Doanh nghiệp", STAFF: "Nhân sự bãi",
};
export const ENTITLEMENT_TYPE_LABELS: Record<string, string> = {
  SINGLE_USE: "Vé lượt", MONTHLY_PASS: "Vé tháng", QUARTERLY_PASS: "Vé quý", YEARLY_PASS: "Vé năm", RESIDENT: "Quyền cư dân",
  EMPLOYEE: "Quyền nhân viên", CORPORATE: "Quyền doanh nghiệp", VIP: "VIP", VISITOR: "Khách vãng lai", FREE: "Miễn phí", CONTRACT: "Theo hợp đồng",
};
export const SITE_TYPE_LABELS: Record<string, string> = {
  independent_parking_lot: "Bãi giữ xe độc lập", urban_parking: "Bãi đô thị, công cộng", residential: "Khu dân cư, chung cư", shopping_mall: "Trung tâm thương mại",
  university: "Trường học", factory: "Nhà máy, khu công nghiệp", hospital: "Bệnh viện", airport: "Sân bay", bus_terminal: "Bến xe", hotel: "Khách sạn", other: "Khác hoặc hỗn hợp",
};
export const PAYMENT_METHOD_LABELS: Record<string, string> = { cash: "Tiền mặt", transfer: "Chuyển khoản", card: "Thẻ ngân hàng", qr: "QR", waived: "Miễn phí" };
export const AUDIT_ENTITY_LABELS: Record<string, string> = {
  card: "Thẻ", card_assignment: "Lần gán thẻ", card_batch: "Lô thẻ", card_distribution: "Phiếu điều phối", card_fee_policy: "Biểu phí thẻ", card_incident: "Báo mất, báo hỏng",
  card_issuance: "Phiếu cấp thẻ", card_issuance_request: "Yêu cầu cấp thẻ", card_policy: "Chính sách thẻ", card_reader: "Đầu đọc thẻ", card_replacement: "Phiếu đổi thẻ",
  card_return: "Phiếu thu hồi", card_sync_job: "Gói đồng bộ", card_warehouse: "Kho thẻ", card_access_event: "Lượt xác thực", access_profile: "Hồ sơ quyền ra vào",
  parking_entitlement: "Quyền gửi xe", migration: "Chuyển dữ liệu", card_type: "Loại thẻ", card_technology: "Công nghệ thẻ", card_format: "Định dạng mã", card_provider: "Nhà cung cấp",
  card_product: "Sản phẩm thẻ",
};
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  CREATE: "Tạo mới", UPDATE: "Cập nhật", LINK_EXISTING: "Liên kết quyền có sẵn", IMPORT_BATCH: "Nhập lô thẻ", STOCKTAKE: "Kiểm kê", SUBMIT: "Gửi duyệt", APPROVE: "Duyệt", REJECT: "Từ chối",
  CANCEL: "Hủy", SHIP: "Xuất kho", RECEIVE: "Nhận thẻ", COMPLETE: "Hoàn tất", ISSUE: "Cấp thẻ", ISSUE_REPLACEMENT: "Cấp thẻ thay thế", ADD_ASSIGNMENT: "Gán thêm", REASSIGN: "Đổi người dùng",
  REVOKE_ASSIGNMENT: "Thu hồi lần gán", LOCK: "Khóa thẻ", UNLOCK: "Mở khóa thẻ", REPORT_LOST: "Báo mất", REPORT_STOLEN: "Báo bị trộm", REPORT_DAMAGED: "Báo hỏng",
  CONFIRM_INCIDENT: "Xác nhận sự cố", REJECT_INCIDENT: "Không xác nhận sự cố", REPLACE: "Đổi thẻ", RETURN: "Thu hồi thẻ", RESTOCK: "Nhập lại kho", DESTROY: "Hủy thẻ", REOPEN: "Mở lại thẻ",
  LINK_CARD: "Gắn thẻ vào quyền", UNLINK_CARD: "Gỡ thẻ khỏi quyền", STATUS_ACTIVE: "Kích hoạt lại quyền", STATUS_SUSPENDED: "Tạm ngưng quyền", STATUS_REVOKED: "Thu hồi quyền",
  ACCESS_MANUAL_OVERRIDE: "Cho qua thủ công", ACCESS_DENY_CONFIRMED: "Xác nhận từ chối", GENERATE_SNAPSHOT: "Tạo gói đồng bộ", RUN_MIGRATION: "Chạy chuyển dữ liệu",
  CUSTOMER_ACCOUNT_LINKED: "Liên kết tài khoản khách", CUSTOMER_ACCOUNT_UNLINKED: "Gỡ liên kết tài khoản khách",
};
export const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin", partner_admin: "Đối tác", lot_admin: "Site Admin", staff: "Nhân viên làn", technical_admin: "Kỹ thuật", customer: "Khách hàng", system: "Hệ thống",
};

// ───────────── Status badge ─────────────

const TONE = {
  slate: "bg-slate-100 text-slate-700", sky: "bg-sky-100 text-sky-800", indigo: "bg-indigo-100 text-indigo-800",
  emerald: "bg-emerald-100 text-emerald-800", amber: "bg-amber-100 text-amber-800", red: "bg-red-100 text-red-800",
  orange: "bg-orange-100 text-orange-800", zinc: "bg-zinc-200 text-zinc-700", violet: "bg-violet-100 text-violet-800", teal: "bg-teal-100 text-teal-800",
};
const STATUS_TONE: Record<string, keyof typeof TONE> = {
  IN_STOCK: "slate", RESERVED: "sky", ISSUED: "indigo", ACTIVE: "emerald", SUSPENDED: "amber", LOST: "red", DAMAGED: "orange",
  RETURNED: "zinc", REPLACED: "violet", DESTROYED: "zinc",
  GRANTED: "emerald", DENIED: "red", PENDING_REVIEW: "amber", MANUAL_OVERRIDE: "violet",
  DRAFT: "slate", SUBMITTED: "amber", APPROVED: "sky", IN_TRANSIT: "indigo", RECEIVED: "teal", COMPLETED: "emerald",
  REJECTED: "red", CANCELLED: "zinc", FULFILLED: "emerald",
  PENDING: "amber", EXPIRED: "zinc", REVOKED: "red", REMOVED: "zinc",
  OPEN: "amber", CONFIRMED: "red", RESOLVED: "emerald",
  HELD: "amber", REFUNDED: "emerald", FORFEITED: "red", TRANSFERRED: "sky", PAID: "emerald",
  GENERATED: "amber", DELIVERED: "sky", ACKNOWLEDGED: "emerald", FAILED: "red", SUPERSEDED: "zinc",
  active: "emerald", inactive: "zinc", maintenance: "amber", MISSING: "red", OK: "emerald",
};
export function StatusBadge({ status, label, testId }: { status: string | null | undefined; label?: string | null; testId?: string }) {
  if (!status) return <span className="text-muted-foreground">—</span>;
  return <span data-testid={testId} data-status={status} className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[STATUS_TONE[status] ?? "slate"]}`}>{label ?? status}</span>;
}

// ───────────── Layout ─────────────

/**
 * The menu entry a card screen was opened from, so every submenu screen carries its own menu path and heading
 * (e.g. "Card & Access Management › Card Inventory › Stock Balances" over "Tồn kho thẻ").
 */
function useMenuTrail() {
  const role = useAuthStore((state) => state.user?.role);
  const [location] = useLocation();
  const search = useSearch();
  return useMemo(() => {
    const groups = role ? PORTAL_NAV_GROUPS[role as keyof typeof PORTAL_NAV_GROUPS] ?? [] : [];
    const entry = findActiveMenuEntry(groups, location, search);
    if (!entry) return null;
    const group = entry.groupLabel.replace(/^\d+\s*·\s*/, "");
    return {
      trail: entry.direct ? [group, entry.item.folder, entry.item.name].filter(Boolean).join(" › ") : group,
      heading: entry.direct ? entry.item.hint ?? null : null,
    };
  }, [role, location, search]);
}

export function Page({ eyebrow, title, description, actions, children, testId }: {
  eyebrow?: string; title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; testId?: string;
}) {
  const menu = useMenuTrail();
  return <div className="space-y-5" data-testid={testId}>
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-[.15em] text-emerald-700" data-testid="text-page-menu-trail">{eyebrow ?? menu?.trail ?? "THẺ & QUYỀN RA VÀO"}</p>
        <h1 className="mt-1 text-2xl font-black" data-testid="text-page-heading">{menu?.heading ?? title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
    {children}
  </div>;
}

export function Panel({ title, description, actions, children, className = "", testId }: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; testId?: string;
}) {
  return <section className={`rounded-2xl border bg-card p-5 ${className}`} data-testid={testId}>
    {(title || actions) && <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>{title && <h2 className="text-base font-bold">{title}</h2>}{description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>}
    {children}
  </section>;
}

export function Stat({ label, value, hint, tone, href }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "good" | "warn" | "bad"; href?: string }) {
  const color = tone === "good" ? "text-emerald-700" : tone === "warn" ? "text-amber-600" : tone === "bad" ? "text-red-600" : "";
  const body = <>
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className={`mt-1 text-2xl font-black ${color}`}>{value}</p>
    {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
  </>;
  return href
    ? <Link href={href} className="block rounded-xl border bg-card p-4 transition-colors hover:border-emerald-400">{body}</Link>
    : <div className="rounded-xl border bg-card p-4">{body}</div>;
}

export function Tabs({ tabs, value, onChange }: { tabs: Array<{ key: string; label: string; count?: number | null }>; value: string; onChange: (key: string) => void }) {
  return <div role="tablist" className="flex flex-wrap gap-1 border-b">
    {tabs.map((tab) => <button key={tab.key} type="button" role="tab" aria-selected={value === tab.key} data-testid={`tab-${tab.key}`} onClick={() => onChange(tab.key)}
      className={`-mb-px rounded-t-lg border-b-2 px-3 py-2 text-sm font-semibold transition-colors ${value === tab.key ? "border-emerald-600 text-emerald-800" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
      {tab.label}{tab.count ? <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">{tab.count}</span> : null}
    </button>)}
  </div>;
}

/** One URL query parameter kept in sync with the address bar (so a tab or a card id can be linked). */
export function useQueryParam(name: string, fallback = ""): [string, (value: string) => void] {
  const search = useSearch();
  const [location, navigate] = useLocation();
  const value = new URLSearchParams(search).get(name) ?? fallback;
  const set = useCallback((next: string) => {
    const params = new URLSearchParams(window.location.search);
    if (next && next !== fallback) params.set(name, next); else params.delete(name);
    const query = params.toString();
    navigate(`${location}${query ? `?${query}` : ""}`, { replace: true });
  }, [location, navigate, name, fallback]);
  return [value, set];
}

export type Column<T> = { header: ReactNode; cell: (row: T) => ReactNode; className?: string };
export function DataTable<T>({ columns, rows, rowKey, empty = "Chưa có dữ liệu.", loading = false, minWidth = 900, testId }: {
  columns: Array<Column<T>>; rows: T[]; rowKey: (row: T) => string | number; empty?: ReactNode; loading?: boolean; minWidth?: number; testId?: string;
}) {
  return <div className="overflow-x-auto rounded-xl border bg-card" data-testid={testId}>
    <table className="w-full text-left text-sm" style={{ minWidth }}>
      <thead className="border-b bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
        <tr>{columns.map((column, index) => <th key={index} className={`px-3 py-2.5 font-semibold ${column.className ?? ""}`}>{column.header}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row) => <tr key={rowKey(row)} className="border-b last:border-0 hover:bg-muted/30">
          {columns.map((column, index) => <td key={index} className={`px-3 py-2.5 align-top ${column.className ?? ""}`}>{column.cell(row)}</td>)}
        </tr>)}
        {!rows.length && <tr><td colSpan={columns.length} className="px-3 py-10 text-center text-sm text-muted-foreground">{loading ? "Đang tải…" : empty}</td></tr>}
      </tbody>
    </table>
  </div>;
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return <p className="text-xs text-muted-foreground">{fmtNumber(total)} dòng</p>;
  return <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
    <span>{fmtNumber(total)} dòng · trang {page}/{pages}</span>
    <span className="flex gap-2">
      <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>Trước</Button>
      <Button type="button" size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>Sau</Button>
    </span>
  </div>;
}

export function Modal({ open, onClose, title, description, children, footer, size = "md" }: {
  open: boolean; onClose: () => void; title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode; size?: "md" | "lg" | "xl";
}) {
  const width = size === "xl" ? "sm:max-w-5xl" : size === "lg" ? "sm:max-w-3xl" : "sm:max-w-xl";
  return <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
    <DialogContent className={`${width} max-h-[92vh] overflow-y-auto`}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className={description ? "" : "sr-only"}>{description ?? title}</DialogDescription>
      </DialogHeader>
      {children}
      {footer && <DialogFooter>{footer}</DialogFooter>}
    </DialogContent>
  </Dialog>;
}

export function Feedback({ error, notice }: { error?: string; notice?: string }) {
  return <>
    {error && <p role="alert" data-testid="cards-error" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>}
    {notice && <p role="status" data-testid="cards-notice" className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{notice}</p>}
  </>;
}

export function Hint({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" }) {
  return <p className={`rounded-lg border px-3 py-2 text-xs ${tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900"}`}>{children}</p>;
}

// ───────────── Form controls ─────────────

export const inputClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60";

export function Field({ label, hint, required, children, className = "" }: { label: string; hint?: ReactNode; required?: boolean; children: ReactNode; className?: string }) {
  return <label className={`block space-y-1 ${className}`}>
    <span className="text-xs font-semibold text-muted-foreground">{label}{required && <span className="text-destructive"> *</span>}</span>
    {children}
    {hint && <span className="block text-[11px] leading-snug text-muted-foreground">{hint}</span>}
  </label>;
}
export function TextInput({ className = "", ref, ...props }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input ref={ref} {...props} className={cn(inputClass, className)} />;
}
export function TextArea({ className = "", ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={3} {...props} className={cn("w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", className)} />;
}
export function SelectInput({ value, onChange, options, placeholder, disabled, testId, ariaLabel, className = "" }: {
  value: string | number; onChange: (value: string) => void; options: Array<{ value: string | number; label: string; disabled?: boolean }>;
  placeholder?: string; disabled?: boolean; testId?: string; ariaLabel?: string; className?: string;
}) {
  return <select value={String(value)} onChange={(event) => onChange(event.target.value)} disabled={disabled} data-testid={testId} aria-label={ariaLabel} className={cn(inputClass, className)}>
    {placeholder !== undefined && <option value="">{placeholder}</option>}
    {options.map((option) => <option key={option.value} value={String(option.value)} disabled={option.disabled}>{option.label}</option>)}
  </select>;
}
export function Check({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return <label className="flex items-start gap-2 text-sm">
    <input type="checkbox" className="mt-0.5 h-4 w-4" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    <span>{label}</span>
  </label>;
}
export const labelsToOptions = (labels: Record<string, string> | undefined | null) => Object.entries(labels ?? {}).map(([value, label]) => ({ value, label }));

// ───────────── Scope helpers ─────────────

export function useCardsRole() {
  const user = useAuthStore((state) => state.user);
  const role = user?.role ?? "";
  const base = role === "super_admin" ? "/super-admin/cards" : role === "partner_admin" ? "/partner/cards"
    : role === "lot_admin" ? "/lot/cards" : role === "staff" ? "/staff/cards" : "/tech/cards";
  return {
    user, role, base,
    isSuper: role === "super_admin", isPartner: role === "partner_admin", isSite: role === "lot_admin", isStaff: role === "staff",
    isAdmin: role === "super_admin" || role === "partner_admin" || role === "lot_admin",
  };
}

/** Link to the Card 360 page of a card, inside the signed-in portal. */
export function CardLink({ id, code, className = "" }: { id: number | null | undefined; code: string | null | undefined; className?: string }) {
  const { base, role } = useCardsRole();
  if (!id || !code) return <span className="text-muted-foreground">—</span>;
  if (role === "technical_admin") return <span className="font-mono text-xs">{code}</span>;
  return <Link href={`${base}/detail?id=${id}`} data-testid={`link-card-${id}`} className={`font-mono text-xs font-semibold text-emerald-800 underline-offset-2 hover:underline ${className}`}>{code}</Link>;
}

export type CardSite = {
  siteId: number; name: string; city: string | null; status: string; siteType: string | null; partnerId: number | null; partnerName: string | null;
  lanes: Array<{ key: string; direction: "ENTRY" | "EXIT"; label: string }>;
};
/** Parking sites the signed-in account may work with (existing parking-lot master data; no copy is kept). */
export function useSites() {
  const { data, loading, error } = useLoad<{ sites: CardSite[] }>("/cards/sites");
  const sites = useMemo(() => data?.sites ?? [], [data]);
  return { sites, loading, error };
}

export function SiteSelect({ sites, value, onChange, allowAll = false, testId = "select-site", disabled }: {
  sites: CardSite[]; value: number | null; onChange: (siteId: number | null) => void; allowAll?: boolean; testId?: string; disabled?: boolean;
}) {
  return <SelectInput testId={testId} ariaLabel="Bãi xe" disabled={disabled} value={value ?? ""} onChange={(next) => onChange(next ? Number(next) : null)}
    placeholder={allowAll ? "Tất cả bãi trong phạm vi" : sites.length === 1 ? undefined : "Chọn bãi xe"}
    options={sites.map((site) => ({ value: site.siteId, label: site.partnerName && sites.some((other) => other.partnerId !== site.partnerId) ? `${site.name} · ${site.partnerName}` : site.name }))} />;
}

/** The selected site: a single-site account starts on its site, a wider account starts on "all" or nothing. */
export function useSiteChoice(sites: CardSite[], options: { required?: boolean } = {}) {
  const [siteId, setSiteId] = useState<number | null>(null);
  useEffect(() => {
    if (siteId !== null && sites.some((site) => site.siteId === siteId)) return;
    if (sites.length === 1 || (options.required && sites.length > 0)) setSiteId(sites[0].siteId);
  }, [sites, siteId, options.required]);
  return [siteId, setSiteId] as const;
}

export function LoadState({ loading, error, onRetry }: { loading: boolean; error: string; onRetry?: () => void }) {
  if (error) return <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
    {error}{onRetry && <Button type="button" size="sm" variant="outline" className="ml-3" onClick={onRetry}>Thử lại</Button>}
  </div>;
  if (loading) return <p role="status" className="p-4 text-sm text-muted-foreground">Đang tải…</p>;
  return null;
}

export { Button };
