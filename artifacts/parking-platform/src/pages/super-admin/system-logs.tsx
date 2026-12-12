import { useState, useEffect, useCallback, useMemo, useRef, type FormEvent } from "react";
import { autoRefreshAllowed } from "@/lib/auto-refresh";
import { motion, AnimatePresence } from "framer-motion";
import { ScrollText, AlertTriangle, Bell, RefreshCw, CheckCircle2, Clock, AlertCircle, Filter, Activity, Zap, Eye, X, ShieldAlert, Database, Scale, Archive } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";
import { alertTypeLabel } from "@/lib/alert-type-labels";
import { readAlertFilterState, writeAlertFilterState } from "@/lib/alert-filter-storage";
import { askText } from "@/components/prompt-dialog";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
function useToken() { const { token } = useAuthStore(); return token; }

type AlertFilters = { status: string; alertType: string; severity: string; operator: string; createdFrom: string; createdTo: string; acknowledgedFrom: string; acknowledgedTo: string };
const EMPTY_ALERT_FILTERS: AlertFilters = { status: "all", alertType: "", severity: "all", operator: "", createdFrom: "", createdTo: "", acknowledgedFrom: "", acknowledgedTo: "" };
const ALERT_PAGE_SIZE = 25;
type AlertBreakdown = {
  severityTotals: { low: number; medium: number; high: number; critical: number };
  statusTotals: { open: number; acknowledged: number; resolved: number };
};

function alertQuery(filters: AlertFilters, cursor: string | null, pageSize = ALERT_PAGE_SIZE, includeTotal = false) {
  const query = new URLSearchParams({ cursorMode: "true", pageSize: String(pageSize) });
  if (cursor) query.set("cursor", cursor);
  if (includeTotal) query.set("includeTotal", "true");
  if (filters.status !== "all") query.set("status", filters.status);
  if (filters.alertType.trim()) query.set("alertType", filters.alertType.trim());
  if (filters.severity !== "all") query.set("severity", filters.severity);
  if (filters.operator.trim()) query.set("operator", filters.operator.trim());
  if (filters.createdFrom) query.set("createdFrom", filters.createdFrom);
  if (filters.createdTo) query.set("createdTo", filters.createdTo);
  if (filters.acknowledgedFrom) query.set("acknowledgedFrom", filters.acknowledgedFrom);
  if (filters.acknowledgedTo) query.set("acknowledgedTo", filters.acknowledgedTo);
  return query.toString();
}
function hasAlertFilters(filters: AlertFilters) {
  return filters.status !== "all" || Boolean(filters.alertType.trim()) || filters.severity !== "all" || Boolean(filters.operator.trim())
    || Boolean(filters.createdFrom) || Boolean(filters.createdTo)
    || Boolean(filters.acknowledgedFrom) || Boolean(filters.acknowledgedTo);
}
function alertBreakdownContext(filters: AlertFilters, omittedFilter: "status" | "severity") {
  const active: string[] = [];
  if (omittedFilter !== "status" && filters.status !== "all") {
    active.push(`trạng thái ${STATUS_CFG[filters.status]?.label ?? filters.status}`);
  }
  if (omittedFilter !== "severity" && filters.severity !== "all") {
    active.push(`mức độ ${SEVERITY_CFG[filters.severity]?.label ?? filters.severity}`);
  }
  if (filters.alertType.trim()) active.push(`loại ${filters.alertType.trim()}`);
  if (filters.operator.trim()) active.push(`người ghi nhận ${filters.operator.trim()}`);
  if (filters.createdFrom) active.push(`cảnh báo từ ${filters.createdFrom}`);
  if (filters.createdTo) active.push(`đến ${filters.createdTo}`);
  if (filters.acknowledgedFrom) active.push(`ghi nhận từ ${filters.acknowledgedFrom}`);
  if (filters.acknowledgedTo) active.push(`đến ${filters.acknowledgedTo}`);
  return active.length ? active.join(", ") : "không có bộ lọc nào khác";
}
async function readList<T>(response: Response): Promise<T[]> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || `Máy chủ trả về lỗi ${response.status}.`);
  if (!Array.isArray(body)) throw new Error("Dữ liệu trả về không đúng định dạng danh sách.");
  return body as T[];
}
async function readCountedList<T>(response: Response): Promise<{ items: T[]; total: number; hasMore: boolean; nextCursor: string | null } & AlertBreakdown> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || `Máy chủ trả về lỗi ${response.status}.`);
  const isValidCounts = (counts: unknown, keys: string[]) => counts != null
    && typeof counts === "object"
    && keys.every((key) => Number.isInteger((counts as Record<string, unknown>)[key])
      && (counts as Record<string, number>)[key] >= 0);
  if (!Array.isArray(body?.items) || !Number.isInteger(body?.total) || body.total < 0
    || typeof body?.hasMore !== "boolean" || !(body?.nextCursor === null || typeof body?.nextCursor === "string")
    || !isValidCounts(body?.severityTotals, ["low", "medium", "high", "critical"])
    || !isValidCounts(body?.statusTotals, ["open", "acknowledged", "resolved"])) {
    throw new Error("Dữ liệu trả về không đúng định dạng danh sách cảnh báo.");
  }
  return body as { items: T[]; total: number; hasMore: boolean; nextCursor: string | null } & AlertBreakdown;
}

function DataGovernancePanel() {
  const token = useToken();
  const headers = useMemo(() => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` }), [token]);
  const [data, setData] = useState<any>(null);
  const [dataType, setDataType] = useState("system_logs");
  const [days, setDays] = useState(730);
  const [retentionEnabled, setRetentionEnabled] = useState(false);
  const [holdReason, setHoldReason] = useState("");
  const [action, setAction] = useState<"delete" | "restore_test">("delete");
  const [cutoffAt, setCutoffAt] = useState("");
  const [requestReason, setRequestReason] = useState("");
  const [preview, setPreview] = useState<any>(null);
  const [phrase, setPhrase] = useState("");
  const [backupTimestamp, setBackupTimestamp] = useState("");
  const [backupReference, setBackupReference] = useState("");
  const [backupSummary, setBackupSummary] = useState("");
  const [backupStatus, setBackupStatus] = useState<"available" | "unavailable">("available");
  const [backupEnvironment, setBackupEnvironment] = useState<"production" | "development">("production");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const response = await fetch(`${API}/api/platform-admin/data-governance`, { headers });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.error || `Lỗi ${response.status}`);
    setData(body);
    const policy = body.policies?.find((item: any) => item.dataType === dataType);
    if (policy) { setDays(policy.retentionDays); setRetentionEnabled(policy.enabled); }
  }, [headers, dataType]);
  useEffect(() => { void load().catch((cause) => setError(cause instanceof Error ? cause.message : "Không tải được quản trị dữ liệu.")); }, [load]);
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`${API}/api/platform-admin${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.error || `Lỗi ${response.status}`);
    return result;
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await fn(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Không thể hoàn tất thao tác."); }
    finally { setBusy(false); }
  };
  const savePolicy = () => run(async () => {
    const response = await fetch(`${API}/api/platform-admin/data-governance/retention/${dataType}`, {
      method: "PUT", headers, body: JSON.stringify({ retentionDays: days, enabled: retentionEnabled }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.error || `Lỗi ${response.status}`);
    setNotice("Đã lưu chính sách lưu trữ."); await load();
  });
  const createPreview = () => run(async () => {
    const result = await post("/data-governance/requests/preview", {
      action, dataType: action === "restore_test" ? "system_logs" : dataType,
      ...(action === "delete" && cutoffAt ? { cutoffAt: new Date(cutoffAt).toISOString() } : {}),
      reason: requestReason,
    });
    setPreview(result); setPhrase(""); setNotice(result.notice);
  });
  const confirmPreview = () => run(async () => {
    await post(`/data-governance/requests/${preview.requestId}/confirm`, { confirmationPhrase: phrase });
    setPreview(null); setPhrase(""); setNotice("Đã chuyển yêu cầu sang chờ duyệt bởi Super Admin khác."); await load();
  });
  const review = (request: any, decision: "approve" | "reject") => run(async () => {
    const reason = (await askText("Lý do duyệt hoặc từ chối (ít nhất 8 ký tự):"))?.trim();
    if (!reason || reason.length < 8) return;
    await post(`/data-governance/requests/${request.id}/review`, { decision, reason });
    setNotice(decision === "approve" ? "Đã duyệt và thực thi theo preview." : "Đã từ chối yêu cầu."); await load();
  });
  const createHold = () => run(async () => {
    const response = await fetch(`${API}/api/platform-admin/data-governance/legal-holds`, { method: "POST", headers, body: JSON.stringify({ dataType, reason: holdReason }) });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.error || `Lỗi ${response.status}`);
    setHoldReason(""); setNotice("Đã bật legal hold; xóa dữ liệu thuộc nhóm này sẽ bị chặn."); await load();
  });
  const releaseHold = (id: number) => run(async () => {
    const reason = (await askText("Lý do kết thúc legal hold (ít nhất 8 ký tự):"))?.trim();
    if (!reason || reason.length < 8) return;
    const response = await fetch(`${API}/api/platform-admin/data-governance/legal-holds/${id}/release`, { method: "POST", headers, body: JSON.stringify({ reason }) });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.error || `Lỗi ${response.status}`);
    setNotice("Đã giải phóng legal hold."); await load();
  });
  const recordBackup = () => run(async () => {
    const result = await post("/data-governance/backup-verifications/provider", {
      environment: backupEnvironment, status: backupStatus,
      ...(backupStatus === "available" && backupTimestamp ? { backupTimestamp: new Date(backupTimestamp).toISOString() } : {}),
      reference: backupReference, summary: backupSummary,
    });
    setNotice(`Đã ghi nhận lần kiểm tra backup #${result.id}. Hệ thống không khởi chạy restore Production.`); setBackupSummary(""); await load();
  });
  const activeHolds = data?.holds?.filter((hold: any) => hold.status === "active") ?? [];
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-amber-500/25 bg-amber-500/5 p-4 text-sm">
        <div className="flex items-center gap-2 font-bold text-amber-300"><Database className="h-4 w-4" />Backup do Replit Database quản lý</div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{data?.backupCapability?.note ?? "Kiểm tra tại Database > Production > View all backups."} Restore Production chỉ thực hiện trong Database pane của Replit sau khi duyệt thủ công; trang này không có thao tác ghi đè Production.</p>
        <a href="https://docs.replit.com/features/data-and-storage/data-recovery" target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs text-primary underline">Hướng dẫn backup và khôi phục của Replit</a>
      </div>
      {error && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-500/10 p-3 text-sm text-emerald-300">{notice}</p>}
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
          <h2 className="flex items-center gap-2 font-bold"><Archive className="h-4 w-4 text-primary" />Chính sách thời hạn lưu</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            <select value={dataType} onChange={(e) => setDataType(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm"><option value="system_logs">Nhật ký hệ thống</option><option value="alerts">Cảnh báo</option><option value="device_logs">Nhật ký thiết bị</option></select>
            <input type="number" min={7} max={3650} value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded-lg border border-border bg-background px-3 py-2 text-sm" aria-label="Số ngày lưu" />
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={retentionEnabled} onChange={(e) => setRetentionEnabled(e.target.checked)} />Cho phép tạo yêu cầu xóa sau thời hạn lưu</label>
          <button disabled={busy} onClick={() => void savePolicy()} className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Lưu chính sách</button>
          <div className="border-t border-border pt-3"><h3 className="mb-2 flex items-center gap-2 text-sm font-bold"><Scale className="h-4 w-4 text-amber-400" />Legal hold toàn loại dữ liệu</h3>
            <textarea value={holdReason} onChange={(e) => setHoldReason(e.target.value)} rows={2} placeholder="Lý do bảo toàn theo yêu cầu pháp lý/điều tra" className="w-full rounded-lg border border-border bg-background p-2 text-sm" />
            <button disabled={busy || holdReason.trim().length < 8} onClick={() => void createHold()} className="mt-2 rounded-lg border border-amber-500/30 px-3 py-2 text-xs font-bold text-amber-300 disabled:opacity-50">Tạo hold cho {dataType}</button>
            <div className="mt-3 space-y-2">{activeHolds.map((hold: any) => <div key={hold.id} className="flex items-start justify-between gap-2 rounded-lg bg-secondary/40 p-2 text-xs"><span>{hold.dataType} · {hold.reason}</span><button disabled={busy} onClick={() => void releaseHold(hold.id)} className="shrink-0 underline">Giải phóng</button></div>)}</div>
          </div>
        </section>
        <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
          <h2 className="font-bold">Preview · xác nhận · duyệt</h2>
          <div className="flex gap-2"><select value={action} onChange={(e) => setAction(e.target.value as typeof action)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm"><option value="delete">Xóa dữ liệu hết hạn</option><option value="restore_test">Kiểm tra restore tạm trong Development</option></select>{action === "delete" && <select value={dataType} onChange={(e) => setDataType(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm"><option value="system_logs">Nhật ký hệ thống</option><option value="alerts">Cảnh báo</option><option value="device_logs">Nhật ký thiết bị</option></select>}</div>
          {action === "delete" && <label className="block text-xs text-muted-foreground">Xóa dữ liệu trước mốc<input type="datetime-local" value={cutoffAt} onChange={(e) => setCutoffAt(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" /></label>}
          <textarea value={requestReason} onChange={(e) => setRequestReason(e.target.value)} rows={2} placeholder="Lý do bắt buộc cho audit" className="w-full rounded-lg border border-border bg-background p-2 text-sm" />
          <button disabled={busy || requestReason.trim().length < 8 || (action === "delete" && !cutoffAt)} onClick={() => void createPreview()} className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Tạo preview, chưa thay đổi dữ liệu</button>
          {preview && <div className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs"><p><b>{preview.count}</b> dòng trong phạm vi · digest <code>{preview.digest.slice(0, 16)}</code></p><p>{preview.notice}</p><p>Cụm xác nhận chính xác:</p><code className="block break-all rounded bg-background p-2">{preview.confirmationPhrase}</code><input value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder="Nhập lại cụm xác nhận" className="w-full rounded-lg border border-border bg-background p-2" /><button disabled={busy || phrase !== preview.confirmationPhrase} onClick={() => void confirmPreview()} className="rounded-lg border border-primary px-3 py-2 font-bold disabled:opacity-50">Xác nhận gửi duyệt</button><button onClick={() => setPreview(null)} className="ml-2 underline">Hủy</button></div>}
          <div className="border-t border-border pt-2"><h3 className="mb-2 text-sm font-bold">Yêu cầu đang chờ / gần đây</h3>{(data?.requests ?? []).map((request: any) => <div key={request.id} className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/40 p-2 text-xs"><span>#{request.id} · {request.action} {request.dataType} · {request.previewCount} dòng · {request.status}<br /><span className="text-muted-foreground">{request.reason}</span></span>{request.status === "pending_review" && <div className="flex gap-1"><button disabled={busy} onClick={() => void review(request, "approve")} className="rounded bg-emerald-600 px-2 py-1 font-bold text-white">Duyệt</button><button disabled={busy} onClick={() => void review(request, "reject")} className="rounded bg-red-600 px-2 py-1 font-bold text-white">Từ chối</button></div>}</div>)}</div>
        </section>
      </div>
      <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
        <h2 className="font-bold">Xác minh điểm backup Production (ghi nhận thủ công)</h2>
        <p className="text-xs text-muted-foreground">Mở Database pane → Production → View all backups, kiểm tra mốc có thể khôi phục rồi ghi lại ở đây. Ứng dụng không thể tự truy vấn danh sách PITR của nhà cung cấp.</p>
        <div className="grid gap-2 md:grid-cols-4">
          <select value={backupEnvironment} onChange={(e) => setBackupEnvironment(e.target.value as typeof backupEnvironment)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm"><option value="production">Production</option><option value="development">Development</option></select>
          <select value={backupStatus} onChange={(e) => setBackupStatus(e.target.value as typeof backupStatus)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm"><option value="available">Có backup khả dụng</option><option value="unavailable">Không có backup phù hợp</option></select>
          {backupStatus === "available" && <input type="datetime-local" value={backupTimestamp} onChange={(e) => setBackupTimestamp(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm" />}
          <input value={backupReference} onChange={(e) => setBackupReference(e.target.value)} placeholder="Mã/mô tả điểm backup" className="rounded-lg border border-border bg-background px-3 py-2 text-sm" />
          <input value={backupSummary} onChange={(e) => setBackupSummary(e.target.value)} placeholder="Kết quả xác minh" className="rounded-lg border border-border bg-background px-3 py-2 text-sm md:col-span-2" />
        </div>
        <button disabled={busy || (backupStatus === "available" && !backupTimestamp) || !backupReference.trim() || backupSummary.trim().length < 8} onClick={() => void recordBackup()} className="rounded-lg border border-border bg-secondary px-3 py-2 text-xs font-bold disabled:opacity-50">Ghi nhận kết quả kiểm tra</button>
        <div className="text-xs text-muted-foreground">{(data?.verificationRuns ?? []).slice(0, 5).map((run: any) => <p key={run.id}>{new Date(run.createdAt).toLocaleString("vi-VN")} · {run.environment} · {run.verificationType} · {run.status} · {run.summary}</p>)}</div>
      </section>
    </div>
  );
}

const SEVERITY_CFG: Record<string, { label: string; color: string; bg: string; border: string }> = {
  low: { label: "Thấp", color: "text-blue-400", bg: "bg-blue-500/10", border: "border-blue-500/20" },
  medium: { label: "Trung Bình", color: "text-amber-400", bg: "bg-amber-500/10", border: "border-amber-500/20" },
  high: { label: "Cao", color: "text-orange-400", bg: "bg-orange-500/10", border: "border-orange-500/20" },
  critical: { label: "Nghiêm Trọng", color: "text-red-400", bg: "bg-red-500/10", border: "border-red-500/20" },
};

const STATUS_CFG: Record<string, { label: string; color: string }> = {
  open: { label: "Mở", color: "text-red-400" },
  acknowledged: { label: "Đã Ghi Nhận", color: "text-amber-400" },
  resolved: { label: "Đã Xử Lý", color: "text-emerald-400" },
};

const LEVEL_CFG: Record<string, { color: string; bg: string }> = {
  info: { color: "text-blue-400", bg: "bg-blue-500/10" },
  warning: { color: "text-amber-400", bg: "bg-amber-500/10" },
  error: { color: "text-red-400", bg: "bg-red-500/10" },
  critical: { color: "text-red-500", bg: "bg-red-500/15" },
};

function logSummary(log: any) {
  if (log.module !== "parking-lot-transfer") return `${log.action}${log.details ? ` — ${log.details}` : ""}`;
  try {
    const detail = JSON.parse(log.details || "{}");
    const counts = detail.resourceCounts ?? {};
    const labels: Record<string, string> = {
      accounts: "tài khoản", organizationUserLinks: "liên kết đối tác", staff: "nhân viên", devices: "thiết bị",
      cameras: "camera", gates: "cổng", gateways: "gateway",
    };
    const moved = Object.entries(counts)
      .filter(([, value]) => Number(value) > 0)
      .map(([key, value]) => `${labels[key] ?? key}: ${value}`)
      .join(" · ");
    const actor = detail.actorName || (log.userId ? `Tài khoản #${log.userId}` : "Không xác định");
    return `${actor} chuyển liên kết ${detail.sourceLotName} → ${detail.targetLotName}${moved ? ` · ${moved}` : ""}`;
  } catch {
    return log.action;
  }
}

function supportAccessAlertDetails(raw: string | null) {
  if (!raw) return null;
  try {
    const details = JSON.parse(raw);
    if (!Number.isFinite(details.supportAccessGrantId)) return null;
    return details as { supportAccessGrantId: number; requesterName?: string; lotName?: string; waitingMinutes?: number; linkTo?: string };
  } catch {
    return null;
  }
}

export default function SystemLogsPage() {
  const { token, user } = useAuthStore();
  const filterStorageKey = `parkos:super-admin-alert-filters:${user?.id ?? "anonymous"}:system-logs`;
  const [filterStorageReadyKey, setFilterStorageReadyKey] = useState(filterStorageKey);
  const [tab, setTab] = useState<"alerts" | "logs" | "data">("alerts");
  const [alerts, setAlerts] = useState<any[]>([]);
  const [alertTypeOptions, setAlertTypeOptions] = useState<string[]>([]);
  const [alertTypeOptionsError, setAlertTypeOptionsError] = useState("");
  const [alertSummaryLoaded, setAlertSummaryLoaded] = useState(false);
  const [hasAlertHistory, setHasAlertHistory] = useState<boolean | null>(null);
  const [filteredAlerts, setFilteredAlerts] = useState<any[]>([]);
  const [matchingAlertTotal, setMatchingAlertTotal] = useState<number | null>(null);
  const [matchingAlertBreakdown, setMatchingAlertBreakdown] = useState<AlertBreakdown | null>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [logsError, setLogsError] = useState("");
  const [logsRetrying, setLogsRetrying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [alertsError, setAlertsError] = useState("");
  const [actionError, setActionError] = useState("");
  const [updatingAlert, setUpdatingAlert] = useState<number | null>(null);
  const [alertFilterDraft, setAlertFilterDraft] = useState<AlertFilters>(() => readAlertFilterState(filterStorageKey, EMPTY_ALERT_FILTERS));
  const [alertFilters, setAlertFilters] = useState<AlertFilters>(() => readAlertFilterState(filterStorageKey, EMPTY_ALERT_FILTERS));
  const [alertPage, setAlertPage] = useState(1);
  const alertCursors = useRef<Array<string | null>>([null]);
  const [hasNextAlertPage, setHasNextAlertPage] = useState(false);
  const [filterLogLevel, setFilterLogLevel] = useState("all");
  const latestLoad = useRef(0);
  const latestLogRequest = useRef(0);

  useEffect(() => {
    if (filterStorageReadyKey === filterStorageKey) return;
    const restored = readAlertFilterState(filterStorageKey, EMPTY_ALERT_FILTERS);
    setAlertFilterDraft(restored);
    setAlertFilters(restored);
    setFilterStorageReadyKey(filterStorageKey);
  }, [filterStorageKey, filterStorageReadyKey]);

  useEffect(() => {
    if (filterStorageReadyKey === filterStorageKey) {
      writeAlertFilterState(filterStorageKey, alertFilters, EMPTY_ALERT_FILTERS);
    }
  }, [alertFilters, filterStorageKey, filterStorageReadyKey]);

  useEffect(() => {
    const restoreFilters = () => {
      const restored = readAlertFilterState(filterStorageKey, EMPTY_ALERT_FILTERS);
      setAlertFilterDraft(restored);
      setAlertFilters(restored);
    };
    window.addEventListener("pageshow", restoreFilters);
    window.addEventListener("popstate", restoreFilters);
    return () => {
      window.removeEventListener("pageshow", restoreFilters);
      window.removeEventListener("popstate", restoreFilters);
    };
  }, [filterStorageKey]);

  const headers = useMemo(() => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` }), [token]);

  const load = useCallback(async (silent = false) => {
    const loadId = ++latestLoad.current;
    const logRequestId = ++latestLogRequest.current;
    setLogsRetrying(false);
    const pageCursor = alertCursors.current[alertPage - 1] ?? null;
    if (!silent) setLoading(true); else setRefreshing(true);
    try {
      const [summaryResult, filteredResult, logsResult, alertTypesResult] = await Promise.allSettled([
        fetch(`${API}/api/system-logs/alerts?limit=100`, { headers }).then(readList),
        fetch(`${API}/api/system-logs/alerts?${alertQuery(alertFilters, pageCursor, ALERT_PAGE_SIZE, true)}`, { headers }).then(readCountedList),
        fetch(`${API}/api/system-logs?limit=100`, { headers }).then(readList),
        fetch(`${API}/api/system-logs/alerts/types`, { headers }).then(readList<string>),
      ]);
      if (loadId !== latestLoad.current) return;
      if (summaryResult.status === "fulfilled") {
        setAlerts(summaryResult.value);
        setHasAlertHistory(summaryResult.value.length > 0);
        setAlertSummaryLoaded(true);
      } else {
        setAlertSummaryLoaded(false);
        setHasAlertHistory(null);
      }
      if (alertTypesResult.status === "fulfilled") {
        setAlertTypeOptions(alertTypesResult.value.filter((type: unknown): type is string => typeof type === "string" && Boolean(type.trim())));
        setAlertTypeOptionsError("");
      } else {
        setAlertTypeOptionsError(alertTypesResult.reason instanceof Error ? alertTypesResult.reason.message : "Không thể tải gợi ý loại cảnh báo.");
      }
      if (filteredResult.status === "fulfilled") {
        const matchingResult = filteredResult.value;
        setAlertsError(summaryResult.status === "rejected"
          ? summaryResult.reason instanceof Error ? summaryResult.reason.message : "Không thể tải lịch sử cảnh báo."
          : "");
        setMatchingAlertTotal(matchingResult.total);
        setMatchingAlertBreakdown({
          severityTotals: matchingResult.severityTotals,
          statusTotals: matchingResult.statusTotals,
        });
        if (matchingResult.total === 0 && alertPage > 1) {
          setFilteredAlerts([]);
          setHasNextAlertPage(false);
          alertCursors.current = [null];
          setAlertPage((page) => page === alertPage ? 1 : page);
        } else if (matchingResult.items.length === 0 && alertPage > 1) {
          setFilteredAlerts([]);
          setHasNextAlertPage(false);
          alertCursors.current = alertCursors.current.slice(0, alertPage - 1);
          setAlertPage((page) => page === alertPage ? page - 1 : page);
        } else {
          setFilteredAlerts(matchingResult.items);
          setHasNextAlertPage(matchingResult.hasMore);
          const nextCursors = alertCursors.current.slice(0, alertPage);
          if (matchingResult.nextCursor) nextCursors[alertPage] = matchingResult.nextCursor;
          alertCursors.current = nextCursors;
        }
      } else {
        if (filteredResult.status === "rejected") {
          setAlertsError(filteredResult.reason instanceof Error ? filteredResult.reason.message : "Không thể tải cảnh báo.");
        }
      }
      if (logRequestId === latestLogRequest.current) {
        if (logsResult.status === "fulfilled") {
          setLogs(logsResult.value);
          setLogsError("");
        } else {
          setLogsError(logsResult.reason instanceof Error ? logsResult.reason.message : "Không thể tải nhật ký hệ thống.");
        }
      }
    } catch (error) {
      if (loadId === latestLoad.current) setAlertsError(error instanceof Error ? error.message : "Không thể tải cảnh báo.");
    } finally {
      if (loadId === latestLoad.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [alertFilters, alertPage, headers, token]);

  const retryLogs = useCallback(async () => {
    const requestId = ++latestLogRequest.current;
    setLogsRetrying(true);
    try {
      const results = await fetch(`${API}/api/system-logs?limit=100`, { headers }).then(readList);
      if (requestId === latestLogRequest.current) {
        setLogs(results);
        setLogsError("");
      }
    } catch (error) {
      if (requestId === latestLogRequest.current) {
        setLogsError(error instanceof Error ? error.message : "Không thể tải nhật ký hệ thống.");
      }
    } finally {
      if (requestId === latestLogRequest.current) setLogsRetrying(false);
    }
  }, [headers]);

  const latestLoadCallback = useRef(load);
  latestLoadCallback.current = load;

  useEffect(() => {
    if (filterStorageReadyKey !== filterStorageKey) return;
    void load();
    const timer = window.setInterval(() => { if (!autoRefreshAllowed()) return; void load(true); }, 300_000);
    return () => window.clearInterval(timer);
  }, [filterStorageKey, filterStorageReadyKey, load]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    let reconnectTimer: number | undefined;
    let connectionController: AbortController | null = null;
    let reconnectAttempt = 0;
    let hasConnected = false;
    let reconnecting = false;

    const scheduleReconnect = () => {
      if (!active || reconnectTimer !== undefined) return;
      reconnecting = true;
      const delay = Math.min(1_000 * 2 ** reconnectAttempt, 15_000);
      reconnectAttempt = Math.min(reconnectAttempt + 1, 4);
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined;
        void connect();
      }, delay);
    };

    const handleFrame = (frame: string) => {
      let eventName = "message";
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
      }
      if (eventName === "connected") {
        if (hasConnected || reconnecting) void latestLoadCallback.current(true);
        hasConnected = true;
        reconnecting = false;
        reconnectAttempt = 0;
      } else if (eventName === "alerts_changed" || eventName === "recovered") {
        void latestLoadCallback.current(true);
      }
    };

    const connect = async () => {
      connectionController = new AbortController();
      try {
        const response = await fetch(`${API}/api/system-logs/alerts/stream`, {
          headers,
          signal: connectionController.signal,
        });
        if (!response.ok || !response.body) {
          throw new Error(`Alert stream unavailable (${response.status}).`);
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (active) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let frameEnd = buffer.indexOf("\n\n");
          while (frameEnd !== -1) {
            handleFrame(buffer.slice(0, frameEnd));
            buffer = buffer.slice(frameEnd + 2);
            frameEnd = buffer.indexOf("\n\n");
          }
        }
        if (active) scheduleReconnect();
      } catch {
        if (active) scheduleReconnect();
      }
    };

    void connect();
    return () => {
      active = false;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      connectionController?.abort();
    };
  }, [headers, token]);

  const updateAlertStatus = async (id: number, status: "acknowledged" | "resolved") => {
    setUpdatingAlert(id);
    setActionError("");
    try {
      const response = await fetch(`${API}/api/system-logs/alerts/${id}/status`, {
        method: "PATCH", headers, body: JSON.stringify({ status }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Không thể cập nhật cảnh báo (${response.status}).`);
      await load(true);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Không thể cập nhật cảnh báo.");
    } finally {
      setUpdatingAlert(null);
    }
  };

  const filteredLogs = logs.filter(l => filterLogLevel === "all" || l.level === filterLogLevel);

  const openAlerts = alerts.filter(a => a.status === "open").length;
  const criticalAlerts = alerts.filter(a => a.severity === "critical" && a.status === "open").length;
  const activeAlertFilters = hasAlertFilters(alertFilters);
  const applyAlertFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    alertCursors.current = [null];
    setAlertPage(1);
    setAlertFilters({ ...alertFilterDraft, operator: alertFilterDraft.operator.trim() });
  };
  const applySeverityCount = (severity: keyof AlertBreakdown["severityTotals"]) => {
    const nextFilters = { ...alertFilters, severity };
    alertCursors.current = [null];
    setAlertPage(1);
    setAlertFilterDraft(nextFilters);
    setAlertFilters(nextFilters);
  };
  const clearAlertFilters = () => {
    alertCursors.current = [null];
    setAlertFilterDraft(EMPTY_ALERT_FILTERS);
    setAlertFilters(EMPTY_ALERT_FILTERS);
    setAlertPage(1);
  };

  if (loading) return <div className="flex items-center justify-center h-64"><div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" /></div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-foreground flex items-center gap-2"><ShieldAlert className="w-6 h-6 text-primary" />Cảnh Báo & Nhật Ký Hệ Thống</h1>
          <p className="text-sm text-muted-foreground mt-1">Giám sát sự kiện · Cảnh báo thiết bị · Audit log</p>
        </div>
        <button onClick={() => load(true)} disabled={refreshing} data-testid="button-refresh-system-logs" className="flex items-center gap-2 px-3 py-2 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground text-sm transition-all">
          <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />Làm Mới
        </button>
      </div>

      {/* Alert summary */}
      {openAlerts > 0 && (
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}
          className={`flex items-center gap-3 px-5 py-3.5 rounded-2xl border ${criticalAlerts > 0 ? "bg-red-500/10 border-red-500/20" : "bg-amber-500/10 border-amber-500/20"}`}>
          <AlertTriangle className={`w-5 h-5 shrink-0 ${criticalAlerts > 0 ? "text-red-400" : "text-amber-400"}`} />
          <div className="flex-1 text-sm">
            <span className={`font-bold ${criticalAlerts > 0 ? "text-red-400" : "text-amber-400"}`}>{openAlerts} cảnh báo đang mở</span>
            {criticalAlerts > 0 && <span className="text-muted-foreground"> — trong đó <span className="text-red-400 font-bold">{criticalAlerts} nghiêm trọng</span> cần xử lý ngay</span>}
          </div>
        </motion.div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[
          { label: "Cảnh Báo Mở", value: alertSummaryLoaded ? openAlerts : "—", color: "text-red-400", bg: "bg-red-500/10 border-red-500/20" },
          { label: "Nghiêm Trọng", value: alertSummaryLoaded ? criticalAlerts : "—", color: "text-orange-400", bg: "bg-orange-500/10 border-orange-500/20" },
          { label: "Đã Xử Lý", value: alertSummaryLoaded ? alerts.filter(a => a.status === "resolved").length : "—", color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/20" },
            { label: "Tổng Audit Log", value: logsError ? "—" : logs.length, color: "text-primary", bg: "bg-primary/10 border-primary/20" },
        ].map(s => (
          <div key={s.label} className={`rounded-2xl border p-4 ${s.bg}`}>
            <div className="text-xs text-muted-foreground mb-2">{s.label}</div>
            <div className={`text-3xl font-black ${s.color}`} data-testid={`metric-system-logs-${s.label}`}>{s.value}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex gap-2">
        <button onClick={() => setTab("alerts")} className={`px-5 py-2 rounded-xl text-sm font-bold transition-all border ${tab === "alerts" ? "bg-primary text-white border-primary" : "bg-secondary border-border text-muted-foreground"}`}>
          Cảnh Báo {openAlerts > 0 && <span className="ml-1 px-1.5 py-0.5 bg-red-500 text-white rounded-full text-[10px]">{openAlerts}</span>}
        </button>
        <button onClick={() => setTab("logs")} data-testid="tab-audit-log" className={`px-5 py-2 rounded-xl text-sm font-bold transition-all border ${tab === "logs" ? "bg-primary text-white border-primary" : "bg-secondary border-border text-muted-foreground"}`}>
          Audit Log ({logsError ? "—" : logs.length})
        </button>
        {user?.role === "super_admin" && <button onClick={() => setTab("data")} className={`px-5 py-2 rounded-xl text-sm font-bold transition-all border ${tab === "data" ? "bg-primary text-white border-primary" : "bg-secondary border-border text-muted-foreground"}`}>
          Lưu trữ & khôi phục
        </button>}
      </div>

      {tab === "alerts" && (
        <>
          <form onSubmit={applyAlertFilters} className="space-y-3 rounded-2xl border border-border bg-card p-4" data-testid="form-alert-filters">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
                <span>Trạng thái</span>
                <select value={alertFilterDraft.status} onChange={(event) => setAlertFilterDraft({ ...alertFilterDraft, status: event.target.value })}
                  data-testid="select-alert-status-filter" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground">
                  <option value="all">Tất cả trạng thái</option>
                  <option value="open">Mở</option><option value="acknowledged">Đã ghi nhận</option><option value="resolved">Đã xử lý</option>
                </select>
              </label>
              <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
                <span>Loại cảnh báo</span>
                <input value={alertFilterDraft.alertType}
                  onChange={(event) => setAlertFilterDraft({ ...alertFilterDraft, alertType: event.target.value })}
                  list="system-alert-types" placeholder="Tất cả loại cảnh báo" data-testid="input-alert-type-filter"
                  className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground" />
                <datalist id="system-alert-types">
                  {[...new Set([...alertTypeOptions, ...alerts.map((alert) => alert.alertType).filter((type: unknown): type is string => typeof type === "string" && Boolean(type.trim()))])]
                    .sort().map((type) => <option key={type} value={type} label={alertTypeLabel(type)} />)}
                </datalist>
                {alertTypeOptionsError && <p className="mt-1 text-xs text-destructive" data-testid="alert-type-options-error">Không thể tải đầy đủ gợi ý loại cảnh báo: {alertTypeOptionsError}</p>}
              </label>
              <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
                <span>Mức độ</span>
                <select value={alertFilterDraft.severity} onChange={(event) => setAlertFilterDraft({ ...alertFilterDraft, severity: event.target.value })}
                  data-testid="select-alert-severity-filter" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground">
                  <option value="all">Tất cả mức độ</option>
                  {Object.entries(SEVERITY_CFG).map(([key, severity]) => <option key={key} value={key}>{severity.label}</option>)}
                </select>
              </label>
              <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
                <span>Người ghi nhận</span>
                <input value={alertFilterDraft.operator} onChange={(event) => setAlertFilterDraft({ ...alertFilterDraft, operator: event.target.value })}
                  placeholder="Tìm theo tên nhân viên" data-testid="input-alert-operator-filter"
                  className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
                  <span>Cảnh báo từ ngày</span>
                  <input type="date" value={alertFilterDraft.createdFrom}
                    onChange={(event) => setAlertFilterDraft({ ...alertFilterDraft, createdFrom: event.target.value })}
                    data-testid="input-alert-created-from"
                    className="h-10 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-xs text-foreground" />
                </label>
                <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
                  <span>Đến ngày</span>
                  <input type="date" value={alertFilterDraft.createdTo}
                    onChange={(event) => setAlertFilterDraft({ ...alertFilterDraft, createdTo: event.target.value })}
                    data-testid="input-alert-created-to"
                    className="h-10 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-xs text-foreground" />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
                  <span>Ghi nhận từ ngày</span>
                  <input type="date" value={alertFilterDraft.acknowledgedFrom}
                    onChange={(event) => setAlertFilterDraft({ ...alertFilterDraft, acknowledgedFrom: event.target.value })}
                    data-testid="input-alert-acknowledged-from"
                    className="h-10 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-xs text-foreground" />
                </label>
                <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
                  <span>Đến ngày</span>
                  <input type="date" value={alertFilterDraft.acknowledgedTo}
                    onChange={(event) => setAlertFilterDraft({ ...alertFilterDraft, acknowledgedTo: event.target.value })}
                    data-testid="input-alert-acknowledged-to"
                    className="h-10 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-xs text-foreground" />
                </label>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" data-testid="button-apply-alert-filters"
                className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground">Áp dụng bộ lọc</button>
              <button type="button" onClick={clearAlertFilters} disabled={!activeAlertFilters && !hasAlertFilters(alertFilterDraft)}
                data-testid="button-clear-alert-filters"
                className="rounded-xl border border-border bg-secondary px-4 py-2 text-xs font-bold text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50">Xóa bộ lọc</button>
              {activeAlertFilters && <span className="text-xs text-muted-foreground" data-testid="text-active-alert-filters">Bộ lọc đang được áp dụng</span>}
            </div>
          </form>
          {actionError && <div role="alert" className="rounded-xl border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive" data-testid="error-alert-action">{actionError}</div>}
          <div className="space-y-3">
            {loading ? <div className="rounded-2xl border border-border p-8 text-center text-sm text-muted-foreground">Đang tải cảnh báo…</div> : alertsError ? <div className="rounded-xl border border-destructive/25 bg-destructive/5 p-5 text-sm text-destructive" data-testid="error-system-alerts">
              <p className="font-bold">Không tải được cảnh báo</p><p className="mt-1 text-muted-foreground">{alertsError}</p>
              <button type="button" onClick={() => void load(true)} disabled={refreshing} data-testid="button-retry-alerts"
                className="mt-3 rounded-lg bg-secondary px-3 py-1.5 text-xs font-bold text-foreground disabled:opacity-50">{refreshing ? "Đang thử lại…" : "Thử lại"}</button>
            </div> : filteredAlerts.map((alert, idx) => {
              const sv = SEVERITY_CFG[alert.severity] || SEVERITY_CFG.low;
              const st = STATUS_CFG[alert.status] || { label: alert.status, color: "text-muted-foreground" };
              return (
                <motion.div key={alert.id} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.04 }}
                  data-testid={`card-system-alert-${alert.id}`}
                  className={`rounded-2xl border p-5 bg-card ${alert.status === "open" && alert.severity === "critical" ? "border-red-500/30" : "border-border"}`}>
                  <div className="flex items-start gap-4">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${sv.bg} ${sv.border}`}>
                      <AlertTriangle className={`w-4 h-4 ${sv.color}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className="font-bold text-foreground text-sm">{alert.message}</span>
                        <span className="rounded-full border border-border bg-secondary px-2 py-0.5 text-[10px] font-semibold text-muted-foreground"
                          data-testid={`alert-type-label-${alert.id}`}>{alertTypeLabel(alert.alertType)}</span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${sv.bg} ${sv.color} ${sv.border}`}>{sv.label}</span>
                        <span className={`text-[10px] font-bold ${st.color}`} data-testid={`status-alert-${alert.id}`}>{st.label}</span>
                      </div>
                      {alert.alertType === "support_access_overdue" && supportAccessAlertDetails(alert.details) ? (
                        <div className="mb-2 text-xs text-muted-foreground">
                          {(() => {
                            const detail = supportAccessAlertDetails(alert.details);
                            return <><span>Bãi: {detail?.lotName ?? "—"} · Người yêu cầu: {detail?.requesterName ?? "—"} · Đã chờ {detail?.waitingMinutes ?? "—"} phút</span>
                              <a href={detail?.linkTo ?? "/support/operations-center"} className="ml-3 font-semibold text-primary underline">Mở yêu cầu</a></>;
                          })()}
                        </div>
                      ) : alert.details && <div className="text-xs text-muted-foreground mb-2">{alert.details}</div>}
                      <div className="text-xs text-muted-foreground">{new Date(alert.createdAt).toLocaleString("vi-VN")}</div>
                      {(alert.status === "acknowledged" || alert.acknowledgedAt) && (
                        <div className="text-xs text-muted-foreground" data-testid={`acknowledgement-alert-${alert.id}`}>
                          Ghi nhận bởi: {typeof alert.acknowledgedByName === "string" && alert.acknowledgedByName.trim() ? alert.acknowledgedByName.trim() : "Không xác định"}
                          {" · "}{alert.acknowledgedAt && !Number.isNaN(new Date(alert.acknowledgedAt).getTime())
                            ? new Date(alert.acknowledgedAt).toLocaleString("vi-VN")
                            : "—"}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {alert.status === "open" && <button disabled={updatingAlert === alert.id} onClick={() => void updateAlertStatus(alert.id, "acknowledged")} data-testid={`button-acknowledge-alert-${alert.id}`} className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20 hover:bg-amber-500/20 transition-all disabled:opacity-50">{updatingAlert === alert.id ? "Đang lưu…" : "Ghi Nhận"}</button>}
                      {alert.status !== "resolved" && <button disabled={updatingAlert === alert.id} onClick={() => void updateAlertStatus(alert.id, "resolved")} data-testid={`button-resolve-alert-${alert.id}`} className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/20 transition-all disabled:opacity-50">{updatingAlert === alert.id ? "Đang lưu…" : "Xử Lý Xong"}</button>}
                    </div>
                  </div>
                </motion.div>
              );
            })}
            {!loading && !alertsError && filteredAlerts.length === 0 && <div className="rounded-2xl border border-dashed border-border px-5 py-12 text-center text-muted-foreground" data-testid="empty-system-alerts">
              <CheckCircle2 aria-hidden="true" className="mx-auto mb-2 h-10 w-10 opacity-30" />
              <div role={activeAlertFilters ? "status" : undefined} aria-live={activeAlertFilters ? "polite" : undefined}
                aria-atomic={activeAlertFilters ? "true" : undefined} data-testid="empty-alert-announcement">
                <p className="text-sm font-bold text-foreground">{activeAlertFilters ? "Không có cảnh báo phù hợp với bộ lọc" : hasAlertHistory ? "Không có cảnh báo nào" : "Chưa có cảnh báo hệ thống"}</p>
                <p className="mt-1 text-xs">{activeAlertFilters ? "Thử thay đổi điều kiện hoặc xóa bộ lọc để xem lại toàn bộ cảnh báo." : "Cảnh báo mới sẽ xuất hiện tại đây."}</p>
              </div>
              {activeAlertFilters && <button type="button" aria-label="Xóa các bộ lọc cảnh báo đang áp dụng" onClick={clearAlertFilters}
                className="mt-3 rounded-xl border border-border px-3 py-1.5 text-xs font-bold text-foreground" data-testid="button-clear-alert-filters-empty">Xóa bộ lọc</button>}
            </div>}
            {!loading && !alertsError && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground" data-testid="alert-history-pagination">
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                <span>Trang {alertPage} · tối đa {ALERT_PAGE_SIZE} cảnh báo mỗi trang</span>
                <span data-testid="text-alert-filtered-total">Tổng {matchingAlertTotal ?? "—"} cảnh báo khớp bộ lọc</span>
                <span role="group" aria-live="polite" aria-atomic="true"
                  aria-label={`Trang ${alertPage}. So sánh mức độ, bỏ qua bộ lọc mức độ; áp dụng ${alertBreakdownContext(alertFilters, "severity")}. Số lượng: ${Object.entries(SEVERITY_CFG).map(([key, severity]) => `${severity.label} ${matchingAlertBreakdown?.severityTotals[key as keyof AlertBreakdown["severityTotals"]] ?? "chưa tải"}`).join(", ")}.`}
                  data-testid="text-alert-severity-breakdown">
                  Mức độ (bỏ qua lọc mức độ): {Object.entries(SEVERITY_CFG).map(([key, severity], index) => {
                    const count = matchingAlertBreakdown?.severityTotals[key as keyof AlertBreakdown["severityTotals"]];
                    return <span key={key} className="inline-flex items-center">
                      {index > 0 && <span aria-hidden="true" className="px-1.5">·</span>}
                      <button type="button"
                        onClick={() => applySeverityCount(key as keyof AlertBreakdown["severityTotals"])}
                        disabled={count === undefined || refreshing}
                        aria-pressed={alertFilters.severity === key}
                        aria-label={`Lọc cảnh báo mức độ ${severity.label}: ${count ?? "chưa tải"} cảnh báo`}
                        data-testid={`button-alert-severity-count-${key}`}
                        className={`rounded px-1 py-0.5 font-semibold underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60 ${alertFilters.severity === key ? "text-primary" : "text-foreground"}`}>
                        {severity.label} {count ?? "—"}
                      </button>
                    </span>;
                  })}
                  <span className="sr-only">
                    Trang {alertPage}. So sánh mức độ, bỏ qua bộ lọc mức độ; áp dụng {alertBreakdownContext(alertFilters, "severity")}.
                    {" "}Số lượng: {Object.entries(SEVERITY_CFG).map(([key, severity]) =>
                      `${severity.label} ${matchingAlertBreakdown?.severityTotals[key as keyof AlertBreakdown["severityTotals"]] ?? "chưa tải"}`).join(", ")}.
                  </span>
                </span>
                <span role="status" aria-live="polite" aria-atomic="true"
                  aria-label={`Trang ${alertPage}. So sánh trạng thái, bỏ qua bộ lọc trạng thái; áp dụng ${alertBreakdownContext(alertFilters, "status")}. Số lượng: ${Object.entries(STATUS_CFG).map(([key, status]) => `${status.label} ${matchingAlertBreakdown?.statusTotals[key as keyof AlertBreakdown["statusTotals"]] ?? "chưa tải"}`).join(", ")}.`}
                  data-testid="text-alert-status-breakdown">
                  Trạng thái (bỏ qua lọc trạng thái): {Object.entries(STATUS_CFG).map(([key, status]) =>
                    `${status.label} ${matchingAlertBreakdown?.statusTotals[key as keyof AlertBreakdown["statusTotals"]] ?? "—"}`).join(" · ")}
                  <span className="sr-only">
                    Trang {alertPage}. So sánh trạng thái, bỏ qua bộ lọc trạng thái; áp dụng {alertBreakdownContext(alertFilters, "status")}.
                    {" "}Số lượng: {Object.entries(STATUS_CFG).map(([key, status]) =>
                      `${status.label} ${matchingAlertBreakdown?.statusTotals[key as keyof AlertBreakdown["statusTotals"]] ?? "chưa tải"}`).join(", ")}.
                  </span>
                </span>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setAlertPage((page) => Math.max(1, page - 1))}
                  disabled={alertPage <= 1 || refreshing} data-testid="button-alert-page-previous"
                  className="rounded-lg border border-border px-3 py-1.5 font-semibold text-foreground disabled:cursor-not-allowed disabled:opacity-50">Trước</button>
                <button type="button" onClick={() => setAlertPage((page) => page + 1)}
                  disabled={!hasNextAlertPage || refreshing} data-testid="button-alert-page-next"
                  className="rounded-lg border border-border px-3 py-1.5 font-semibold text-foreground disabled:cursor-not-allowed disabled:opacity-50">Cũ hơn</button>
              </div>
            </div>}
          </div>
        </>
      )}

      {tab === "logs" && (
        <>
          <div className="flex gap-2">
            {["all", "info", "warning", "error", "critical"].map(f => (
              <button key={f} onClick={() => setFilterLogLevel(f)} className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${filterLogLevel === f ? "bg-primary text-white border-primary" : "bg-secondary border-border text-muted-foreground"}`}>
                {f === "all" ? "Tất Cả" : f === "info" ? "Info" : f === "warning" ? "Warning" : f === "error" ? "Error" : "Critical"}
              </button>
            ))}
          </div>
          {logsError ? <div className="rounded-2xl border border-red-500/20 bg-red-500/5 p-5" data-testid="error-system-logs">
            <div className="flex items-center gap-2 font-bold text-red-400"><AlertCircle className="w-4 h-4" />Không tải được nhật ký</div>
            <p className="mt-1 text-sm text-muted-foreground">{logsError}</p>
            <button type="button" onClick={() => void retryLogs()} disabled={logsRetrying} data-testid="button-retry-logs"
              className="mt-3 rounded-xl bg-secondary px-3 py-1.5 text-xs font-bold disabled:opacity-50">
              {logsRetrying ? "Đang thử lại…" : "Thử lại"}
            </button>
          </div> : <div className="rounded-2xl border border-border bg-card overflow-hidden">
            <div className="divide-y divide-border max-h-[60vh] overflow-y-auto">
              {filteredLogs.map((log, idx) => {
                const lc = LEVEL_CFG[log.level] || LEVEL_CFG.info;
                return (
                  <motion.div key={log.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: idx * 0.02 }}
                    className="flex items-center gap-4 px-5 py-3.5 hover:bg-secondary/20 transition-all">
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md font-mono uppercase shrink-0 ${lc.bg} ${lc.color}`}>{log.level}</span>
                    <span className="text-xs text-muted-foreground shrink-0 w-24">{log.module === "parking-lot-transfer" ? "Điều chuyển bãi" : log.module}</span>
                    <span className="text-sm text-foreground flex-1 truncate">{logSummary(log)}</span>
                    <span className="text-xs text-muted-foreground shrink-0">{new Date(log.createdAt).toLocaleString("vi-VN")}</span>
                  </motion.div>
                );
              })}
              {filteredLogs.length === 0 && <div className="text-center py-12 text-muted-foreground text-sm"><ScrollText className="w-10 h-10 mx-auto mb-2 opacity-20" />Không có log nào</div>}
            </div>
          </div>}
        </>
      )}
      {tab === "data" && <DataGovernancePanel />}
    </div>
  );
}
