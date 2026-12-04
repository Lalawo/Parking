import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle, AlertTriangle, BellRing, CheckCircle2, Clock3, RefreshCw,
  ScrollText, ShieldAlert,
} from "lucide-react";
import { Link } from "wouter";
import { useAuthStore } from "@/store/auth-store";
import { alertTypeLabel } from "@/lib/alert-type-labels";
import { readAlertFilterState, writeAlertFilterState } from "@/lib/alert-filter-storage";

type SystemAlert = {
  id: number;
  message: string;
  details?: string | null;
  severity: string;
  status: string;
  createdAt: string;
  alertType?: string;
  acknowledgedByName?: string | null;
  acknowledgedAt?: string | null;
  [key: string]: unknown;
};
type AlertFilters = {
  status: string;
  alertType: string;
  severity: string;
  operator: string;
  createdFrom: string;
  createdTo: string;
  acknowledgedFrom: string;
  acknowledgedTo: string;
};
type SystemLog = {
  id: number;
  level: string;
  module: string;
  action: string;
  details?: string | null;
  userId?: number | null;
  createdAt: string;
  [key: string]: unknown;
};

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
const SEVERITY_CFG: Record<string, { label: string; color: string; bg: string; border: string }> = {
  low: { label: "Thấp", color: "text-sky-300", bg: "bg-sky-400/10", border: "border-sky-400/20" },
  medium: { label: "Trung bình", color: "text-amber-300", bg: "bg-amber-400/10", border: "border-amber-400/20" },
  high: { label: "Cao", color: "text-orange-300", bg: "bg-orange-400/10", border: "border-orange-400/20" },
  critical: { label: "Nghiêm trọng", color: "text-rose-300", bg: "bg-rose-400/10", border: "border-rose-400/20" },
};
const LEVEL_CFG: Record<string, { color: string; bg: string }> = {
  info: { color: "text-sky-300", bg: "bg-sky-400/10" },
  warning: { color: "text-amber-300", bg: "bg-amber-400/10" },
  warn: { color: "text-amber-300", bg: "bg-amber-400/10" },
  error: { color: "text-rose-300", bg: "bg-rose-400/10" },
  critical: { color: "text-rose-200", bg: "bg-rose-500/15" },
};
const STATUS_LABELS: Record<string, string> = { open: "Mở", acknowledged: "Đã ghi nhận", resolved: "Đã xử lý" };
const STATUS_FILTERS = [
  { key: "all", label: "Tất cả" }, { key: "open", label: "Mở" },
  { key: "acknowledged", label: "Đã ghi nhận" }, { key: "resolved", label: "Đã xử lý" },
];
const LOG_FILTERS = [
  { key: "all", label: "Tất cả" }, { key: "info", label: "Info" },
  { key: "warning", label: "Warning" }, { key: "error", label: "Error" }, { key: "critical", label: "Critical" },
];
const EMPTY_ALERT_FILTERS: AlertFilters = {
  status: "all",
  alertType: "",
  severity: "all",
  operator: "",
  createdFrom: "",
  createdTo: "",
  acknowledgedFrom: "",
  acknowledgedTo: "",
};
const ALERT_PAGE_SIZE = 25;

function messageFor(error: unknown) {
  return error instanceof Error ? error.message : "Đã xảy ra lỗi khi kết nối máy chủ.";
}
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
function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("vi-VN", { dateStyle: "medium", timeStyle: "medium" });
}
async function readList<T>(response: Response): Promise<T[]> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || body?.message || `Máy chủ trả về lỗi ${response.status}.`);
  if (!Array.isArray(body)) throw new Error("Dữ liệu trả về không đúng định dạng danh sách.");
  return body as T[];
}
async function readCountedList<T>(response: Response): Promise<{ items: T[]; total: number; hasMore: boolean; nextCursor: string | null }> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || body?.message || `Máy chủ trả về lỗi ${response.status}.`);
  if (!Array.isArray(body?.items) || !Number.isInteger(body?.total) || body.total < 0
    || typeof body?.hasMore !== "boolean" || !(body?.nextCursor === null || typeof body?.nextCursor === "string")) {
    throw new Error("Dữ liệu trả về không đúng định dạng danh sách cảnh báo.");
  }
  return body as { items: T[]; total: number; hasMore: boolean; nextCursor: string | null };
}

export default function SuperAdminMonitoring() {
  const token = useAuthStore((state) => state.token);
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const filterStorageKey = `parkos:super-admin-alert-filters:${userId ?? "anonymous"}:monitoring`;
  const [filterStorageReadyKey, setFilterStorageReadyKey] = useState(filterStorageKey);
  const [tab, setTab] = useState<"alerts" | "logs">("alerts");
  const [alerts, setAlerts] = useState<SystemAlert[]>([]);
  const [alertTypeOptions, setAlertTypeOptions] = useState<string[]>([]);
  const [alertTypeOptionsError, setAlertTypeOptionsError] = useState("");
  const [alertSummaryLoaded, setAlertSummaryLoaded] = useState(false);
  const [alertSummaryError, setAlertSummaryError] = useState("");
  const [alertSummaryRetrying, setAlertSummaryRetrying] = useState(false);
  const [hasAlertHistory, setHasAlertHistory] = useState<boolean | null>(null);
  const [filteredAlerts, setFilteredAlerts] = useState<SystemAlert[]>([]);
  const [matchingAlertTotal, setMatchingAlertTotal] = useState<number | null>(null);
  const [alertPage, setAlertPage] = useState(1);
  const alertCursors = useRef<Array<string | null>>([null]);
  const [hasNextAlertPage, setHasNextAlertPage] = useState(false);
  const [alertPageNavigationPending, setAlertPageNavigationPending] = useState(false);
  const [logs, setLogs] = useState<SystemLog[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(true);
  const [logsLoading, setLogsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [alertsError, setAlertsError] = useState("");
  const [logsError, setLogsError] = useState("");
  const [actionError, setActionError] = useState("");
  const [updatingAlert, setUpdatingAlert] = useState<number | null>(null);
  const [alertFilterDraft, setAlertFilterDraft] = useState<AlertFilters>(() => readAlertFilterState(filterStorageKey, EMPTY_ALERT_FILTERS));
  const [alertFilters, setAlertFilters] = useState<AlertFilters>(() => readAlertFilterState(filterStorageKey, EMPTY_ALERT_FILTERS));
  const [logFilter, setLogFilter] = useState("all");
  const latestLoad = useRef(0);
  const latestAlertSummaryRequest = useRef(0);
  const alertPageNavigationPendingRef = useRef(false);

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

  const load = useCallback(async (silent = false) => {
    const loadId = ++latestLoad.current;
    const summaryRequestId = ++latestAlertSummaryRequest.current;
    setAlertSummaryRetrying(false);
    const pageCursor = alertCursors.current[alertPage - 1] ?? null;
    if (!silent) {
      setAlertsLoading(true);
      setLogsLoading(true);
    } else {
      setRefreshing(true);
    }
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const summaryRequest = fetch(`${API}/api/system-logs/alerts?limit=100`, { headers }).then(readList<SystemAlert>);
    const alertTypesRequest = fetch(`${API}/api/system-logs/alerts/types`, { headers }).then(readList<string>);
    const filteredRequest = fetch(`${API}/api/system-logs/alerts?${alertQuery(alertFilters, pageCursor, ALERT_PAGE_SIZE, true)}`, { headers })
      .then(readCountedList<SystemAlert>);
    const [summaryRequestResult, filteredRequestResult, logResult, alertTypesResult] = await Promise.allSettled([
      summaryRequest,
      filteredRequest,
      fetch(`${API}/api/system-logs?limit=100`, { headers }).then(readList<SystemLog>),
      alertTypesRequest,
    ]);
    if (loadId !== latestLoad.current) return;
    if (summaryRequestId === latestAlertSummaryRequest.current) {
      if (summaryRequestResult.status === "fulfilled") {
        setAlerts(summaryRequestResult.value);
        setHasAlertHistory(summaryRequestResult.value.length > 0);
        setAlertSummaryLoaded(true);
        setAlertSummaryError("");
      } else {
        setAlertSummaryLoaded(false);
        setHasAlertHistory(null);
        setAlertSummaryError(messageFor(summaryRequestResult.reason));
      }
    }
    if (alertTypesResult.status === "fulfilled") {
      setAlertTypeOptions(alertTypesResult.value.filter((type): type is string => typeof type === "string" && Boolean(type.trim())));
      setAlertTypeOptionsError("");
    } else {
      setAlertTypeOptionsError(messageFor(alertTypesResult.reason));
    }
    if (filteredRequestResult.status === "fulfilled") {
      const matchingResult = filteredRequestResult.value;
      setAlertsError("");
      setMatchingAlertTotal(matchingResult.total);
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
      if (filteredRequestResult.status === "rejected") setAlertsError(messageFor(filteredRequestResult.reason));
    }
    if (logResult.status === "fulfilled") {
      setLogsError("");
      setLogs(logResult.value);
    } else setLogsError(messageFor(logResult.reason));
    if (loadId === latestLoad.current) {
      setAlertsLoading(false);
      setLogsLoading(false);
      setRefreshing(false);
      alertPageNavigationPendingRef.current = false;
      setAlertPageNavigationPending(false);
    }
  }, [alertFilters, alertPage, token]);

  const retryAlertSummary = useCallback(async () => {
    const requestId = ++latestAlertSummaryRequest.current;
    setAlertSummaryRetrying(true);
    try {
      const summary = await fetch(`${API}/api/system-logs/alerts?limit=100`, {
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      }).then(readList<SystemAlert>);
      if (requestId !== latestAlertSummaryRequest.current) return;
      setAlerts(summary);
      setHasAlertHistory(summary.length > 0);
      setAlertSummaryLoaded(true);
      setAlertSummaryError("");
    } catch (error) {
      if (requestId !== latestAlertSummaryRequest.current) return;
      setAlertSummaryLoaded(false);
      setHasAlertHistory(null);
      setAlertSummaryError(messageFor(error));
    } finally {
      if (requestId === latestAlertSummaryRequest.current) setAlertSummaryRetrying(false);
    }
  }, [token]);

  const latestLoadCallback = useRef(load);
  latestLoadCallback.current = load;

  useEffect(() => {
    if (filterStorageReadyKey === filterStorageKey) void load();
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
          headers: { Authorization: `Bearer ${token}` },
          signal: connectionController.signal,
        });
        if (!response.ok || !response.body) throw new Error(`Alert stream unavailable (${response.status}).`);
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
  }, [token]);

  const updateAlert = async (id: number, status: "acknowledged" | "resolved") => {
    setUpdatingAlert(id);
    setActionError("");
    try {
      const response = await fetch(`${API}/api/system-logs/alerts/${id}/status`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || body?.message || `Không thể cập nhật cảnh báo (${response.status}).`);
      await load(true);
    } catch (error) {
      setActionError(messageFor(error));
    } finally {
      setUpdatingAlert(null);
    }
  };

  const filteredLogs = useMemo(
    () => logs.filter((log) => logFilter === "all" || log.level === logFilter || (logFilter === "warning" && log.level === "warn")),
    [logs, logFilter],
  );
  const openAlerts = alerts.filter((alert) => alert.status === "open").length;
  const criticalAlerts = alerts.filter((alert) => alert.severity === "critical" && alert.status === "open").length;
  const activeAlertFilters = hasAlertFilters(alertFilters);
  const applyAlertFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    alertCursors.current = [null];
    setAlertPage(1);
    setAlertFilters({ ...alertFilterDraft, operator: alertFilterDraft.operator.trim() });
  };
  const clearAlertFilters = () => {
    alertCursors.current = [null];
    setAlertFilterDraft(EMPTY_ALERT_FILTERS);
    setAlertFilters(EMPTY_ALERT_FILTERS);
    setAlertPage(1);
  };
  const navigateAlertPage = (nextPage: number) => {
    if (alertPageNavigationPendingRef.current || nextPage === alertPage) return;
    alertPageNavigationPendingRef.current = true;
    setAlertPageNavigationPending(true);
    setAlertPage(nextPage);
  };

  return (
    <div className="space-y-6" data-testid="page-system-monitoring">
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
            <ShieldAlert className="h-4 w-4" /> Vận hành nền tảng
          </div>
          <h1 className="font-display text-2xl font-black text-foreground sm:text-3xl">Giám sát hệ thống</h1>
          <p className="mt-1 text-sm text-muted-foreground">Cảnh báo và nhật ký được đồng bộ trực tiếp từ hệ thống.</p>
        </div>
        <button type="button" onClick={() => void load(true)} disabled={refreshing}
          data-testid="button-refresh-monitoring"
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-secondary px-4 text-sm font-semibold text-foreground transition-colors hover:bg-secondary/70 disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} /> Làm mới
        </button>
      </header>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Tổng hợp dữ liệu hệ thống" data-testid="monitoring-summary">
        {[
          { label: "Cảnh báo đang mở", value: alertSummaryLoaded ? openAlerts : "—", tone: "text-rose-300" },
          { label: "Nghiêm trọng", value: alertSummaryLoaded ? criticalAlerts : "—", tone: "text-orange-300" },
          { label: "Cảnh báo đã xử lý", value: alertSummaryLoaded ? alerts.filter((item) => item.status === "resolved").length : "—", tone: "text-emerald-300" },
          { label: "Nhật ký tải về", value: logsError ? "—" : logs.length, tone: "text-primary" },
        ].map((item) => <div key={item.label} className="rounded-xl border border-border bg-card px-4 py-3">
          <div className={`font-display text-2xl font-black ${item.tone}`} data-testid={`metric-monitor-${item.label}`}>{item.value}</div>
          <div className="mt-0.5 text-xs font-medium text-muted-foreground">{item.label}</div>
        </div>)}
      </section>

      {alertSummaryError && <div role="alert" className="flex flex-col gap-3 rounded-xl border border-amber-400/25 bg-amber-400/5 p-4 sm:flex-row sm:items-center sm:justify-between"
        data-testid="error-alert-summary">
        <div>
          <p className="text-sm font-bold text-amber-200">Không thể cập nhật số liệu tổng quan</p>
          <p className="mt-1 text-xs text-muted-foreground">Các số liệu tổng quan đang để trống. Danh sách cảnh báo vẫn hoạt động riêng.</p>
          <p className="mt-1 text-xs text-muted-foreground">{alertSummaryError}</p>
        </div>
        <button type="button" onClick={() => void retryAlertSummary()} disabled={alertSummaryRetrying}
          data-testid="button-retry-alert-summary"
          className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg border border-border bg-secondary px-3 text-xs font-bold text-foreground disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${alertSummaryRetrying ? "animate-spin" : ""}`} />
          {alertSummaryRetrying ? "Đang thử lại…" : "Thử tải lại số liệu"}
        </button>
      </div>}

      {alertSummaryLoaded && criticalAlerts > 0 && <div className="flex items-center gap-3 rounded-xl border border-rose-400/20 bg-rose-400/5 px-4 py-3" data-testid="notice-critical-alerts">
        <AlertTriangle className="h-5 w-5 shrink-0 text-rose-300" />
        <p className="text-sm text-foreground"><strong className="text-rose-300">{criticalAlerts} cảnh báo nghiêm trọng</strong> đang mở cần được kiểm tra.</p>
      </div>}

      <div className="flex gap-2 border-b border-border" role="tablist" aria-label="Dữ liệu giám sát">
        <button type="button" role="tab" aria-selected={tab === "alerts"} onClick={() => setTab("alerts")}
          data-testid="tab-monitor-alerts"
          className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-bold transition-colors ${tab === "alerts" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
          <BellRing className="h-4 w-4" /> Cảnh báo <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[10px]">{alertSummaryLoaded ? openAlerts : "—"}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "logs"} onClick={() => setTab("logs")}
          className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-bold transition-colors ${tab === "logs" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
          <ScrollText className="h-4 w-4" /> Nhật ký hệ thống <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[10px]">{logsError ? "—" : logs.length}</span>
        </button>
      </div>

      {tab === "alerts" && <section className="space-y-4" role="tabpanel" data-testid="panel-system-alerts">
        <form onSubmit={applyAlertFilters} className="space-y-3 rounded-2xl border border-border bg-card p-4" data-testid="form-alert-filters">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
              <span>Trạng thái</span>
              <select value={alertFilterDraft.status} onChange={(event) => setAlertFilterDraft({ ...alertFilterDraft, status: event.target.value })}
                data-testid="select-alert-status-filter" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground">
                {STATUS_FILTERS.map((filter) => <option key={filter.key} value={filter.key}>{filter.label}</option>)}
              </select>
            </label>
            <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">
              <span>Loại cảnh báo</span>
              <input value={alertFilterDraft.alertType}
                onChange={(event) => setAlertFilterDraft({ ...alertFilterDraft, alertType: event.target.value })}
                list="monitoring-alert-types" placeholder="Tất cả loại cảnh báo" data-testid="input-alert-type-filter"
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground" />
              <datalist id="monitoring-alert-types">
                {[...new Set([...alertTypeOptions, ...alerts.map((alert) => alert.alertType).filter((type): type is string => typeof type === "string" && Boolean(type.trim()))])]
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
              className="h-9 rounded-lg bg-primary px-4 text-xs font-bold text-primary-foreground hover:opacity-90">Áp dụng bộ lọc</button>
            <button type="button" onClick={clearAlertFilters} disabled={!activeAlertFilters && !hasAlertFilters(alertFilterDraft)}
              data-testid="button-clear-alert-filters"
              className="h-9 rounded-lg border border-border bg-secondary px-4 text-xs font-bold text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50">Xóa bộ lọc</button>
            {activeAlertFilters && <span className="text-xs text-muted-foreground" data-testid="text-active-alert-filters">Bộ lọc đang được áp dụng</span>}
          </div>
        </form>
        {actionError && <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive" data-testid="error-alert-action">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{actionError}
        </div>}
        {alertsLoading ? <div className="space-y-3" aria-label="Đang tải cảnh báo">
          {[0, 1, 2].map((item) => <div key={item} className="h-28 animate-pulse rounded-2xl bg-secondary/70" />)}
        </div> : alertsError ? <div className="rounded-xl border border-destructive/25 bg-destructive/5 p-5" data-testid="error-system-alerts">
          <div className="flex items-center gap-2 font-bold text-destructive"><AlertCircle className="h-4 w-4" />Không tải được cảnh báo</div>
          <p className="mt-1 text-sm text-muted-foreground">{alertsError}</p>
          <button type="button" onClick={() => void load(true)} disabled={refreshing} data-testid="button-retry-alerts" className="mt-3 rounded-lg bg-secondary px-3 py-1.5 text-xs font-bold disabled:opacity-50">{refreshing ? "Đang thử lại…" : "Thử lại"}</button>
        </div> : filteredAlerts.length === 0 ? <div className="rounded-2xl border border-dashed border-border px-5 py-12 text-center" data-testid="empty-system-alerts">
          <CheckCircle2 aria-hidden="true" className="mx-auto h-9 w-9 text-emerald-300/70" />
          <div role={activeAlertFilters ? "status" : undefined} aria-live={activeAlertFilters ? "polite" : undefined}
            aria-atomic={activeAlertFilters ? "true" : undefined} data-testid="empty-alert-announcement">
            <p className="mt-3 text-sm font-bold text-foreground">{activeAlertFilters ? "Không có cảnh báo phù hợp với bộ lọc" : hasAlertHistory ? "Không có cảnh báo ở trạng thái này" : "Chưa có cảnh báo hệ thống"}</p>
            <p className="mt-1 text-xs text-muted-foreground">{activeAlertFilters ? "Thử thay đổi điều kiện hoặc xóa bộ lọc để xem lại toàn bộ cảnh báo." : "Danh sách sẽ cập nhật khi hệ thống ghi nhận cảnh báo mới."}</p>
          </div>
          {activeAlertFilters && <button type="button" aria-label="Xóa các bộ lọc cảnh báo đang áp dụng" onClick={clearAlertFilters}
            className="mt-3 rounded-lg border border-border px-3 py-1.5 text-xs font-bold text-foreground hover:bg-secondary" data-testid="button-clear-alert-filters-empty">Xóa bộ lọc</button>}
        </div> : <div className="space-y-3">
          {filteredAlerts.map((alert) => {
            const severity = SEVERITY_CFG[alert.severity] ?? SEVERITY_CFG.low;
            const statusLabel = STATUS_LABELS[alert.status] ?? alert.status;
            return <article key={alert.id} className={`rounded-2xl border bg-card p-4 sm:p-5 ${alert.status === "open" && alert.severity === "critical" ? "border-rose-400/30" : "border-border"}`}
              data-testid={`card-system-alert-${alert.id}`}>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${severity.bg} ${severity.border}`}>
                  <AlertTriangle className={`h-4 w-4 ${severity.color}`} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-foreground" data-testid={`text-alert-message-${alert.id}`}>{alert.message}</h2>
                    <span className="rounded-full border border-border bg-secondary px-2 py-0.5 text-[10px] font-semibold text-muted-foreground"
                      data-testid={`alert-type-label-${alert.id}`}>{alertTypeLabel(alert.alertType)}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${severity.bg} ${severity.border} ${severity.color}`} data-testid={`severity-alert-${alert.id}`}>{severity.label}</span>
                    <span className="text-[10px] font-bold text-muted-foreground" data-testid={`status-alert-${alert.id}`}>{statusLabel}</span>
                  </div>
                  {alert.details && <div className="mt-2 whitespace-pre-wrap text-xs leading-5 text-muted-foreground">
                    {alert.alertType === "local_core_heartbeat_retention_recovery"
                      ? alert.details.split(/\r?\n/).map((line, index) => {
                        const match = line.match(/^- Lượt #(\d+)\s+—(.*)$/);
                        if (!match) return <div key={`detail-${index}`}>{line}</div>;
                        const runId = Number(match[1]);
                        return <div key={`run-${runId}`} className="flex flex-wrap items-baseline gap-x-2">
                          <span>{`- Lượt #${runId} —${match[2]}`}</span>
                          <Link
                            href={`/super-admin/local-installations?retentionRunId=${runId}#heartbeat-retention-history`}
                            className="font-semibold text-primary underline underline-offset-2 hover:no-underline"
                            data-testid={`link-recovery-run-${alert.id}-${runId}`}
                          >
                            Mở lượt trong lịch sử
                          </Link>
                        </div>;
                      })
                      : alert.details}
                  </div>}
                  <time className="mt-2 block text-[11px] text-muted-foreground">{formatDate(alert.createdAt)}</time>
                  {(alert.status === "acknowledged" || alert.acknowledgedAt) && <p className="mt-1 text-[11px] text-muted-foreground" data-testid={`acknowledgement-alert-${alert.id}`}>
                    Ghi nhận bởi: {alert.acknowledgedByName?.trim() || "Không xác định"} · {alert.acknowledgedAt ? formatDate(alert.acknowledgedAt) : "—"}
                  </p>}
                </div>
                <div className="flex shrink-0 gap-2 sm:pt-0.5">
                  {alert.status === "open" && <button type="button" disabled={updatingAlert === alert.id} onClick={() => void updateAlert(alert.id, "acknowledged")}
                    data-testid={`button-acknowledge-alert-${alert.id}`}
                    className="rounded-lg border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-xs font-bold text-amber-300 transition-colors hover:bg-amber-400/20 disabled:opacity-50">
                    {updatingAlert === alert.id ? "Đang lưu…" : "Ghi nhận"}
                  </button>}
                  {alert.status !== "resolved" && <button type="button" disabled={updatingAlert === alert.id} onClick={() => void updateAlert(alert.id, "resolved")}
                    data-testid={`button-resolve-alert-${alert.id}`}
                    className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-3 py-2 text-xs font-bold text-emerald-300 transition-colors hover:bg-emerald-400/20 disabled:opacity-50">
                    {updatingAlert === alert.id ? "Đang lưu…" : "Đã xử lý"}
                  </button>}
                </div>
              </div>
            </article>;
          })}
        </div>}
        {!alertsLoading && !alertsError && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground" data-testid="alert-history-pagination">
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            <span>Trang {alertPage} · tối đa {ALERT_PAGE_SIZE} cảnh báo mỗi trang</span>
            <span data-testid="text-alert-filtered-total">Tổng {matchingAlertTotal ?? "—"} cảnh báo khớp bộ lọc</span>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => navigateAlertPage(Math.max(1, alertPage - 1))}
              disabled={alertPage <= 1 || refreshing || alertPageNavigationPending} data-testid="button-alert-page-previous"
              className="rounded-lg border border-border px-3 py-1.5 font-semibold text-foreground disabled:cursor-not-allowed disabled:opacity-50">Trước</button>
            <button type="button" onClick={() => navigateAlertPage(alertPage + 1)}
              disabled={!hasNextAlertPage || refreshing || alertPageNavigationPending} data-testid="button-alert-page-next"
              className="rounded-lg border border-border px-3 py-1.5 font-semibold text-foreground disabled:cursor-not-allowed disabled:opacity-50">Cũ hơn</button>
          </div>
        </div>}
      </section>}

      {tab === "logs" && <section className="space-y-4" role="tabpanel" data-testid="panel-system-logs">
        <div className="flex flex-wrap gap-2">
          {LOG_FILTERS.map((filter) => <button key={filter.key} type="button" onClick={() => setLogFilter(filter.key)}
            aria-pressed={logFilter === filter.key} data-testid={`filter-log-${filter.key}`}
            className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${logFilter === filter.key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-secondary text-muted-foreground hover:text-foreground"}`}>
            {filter.label}
          </button>)}
        </div>
        {logsLoading ? <div className="space-y-1 overflow-hidden rounded-2xl border border-border bg-card" aria-label="Đang tải nhật ký">
          {[0, 1, 2, 3, 4].map((item) => <div key={item} className="h-[58px] animate-pulse border-b border-border bg-secondary/50 last:border-0" />)}
        </div> : logsError ? <div className="rounded-xl border border-destructive/25 bg-destructive/5 p-5" data-testid="error-system-logs">
          <div className="flex items-center gap-2 font-bold text-destructive"><AlertCircle className="h-4 w-4" />Không tải được nhật ký</div>
          <p className="mt-1 text-sm text-muted-foreground">{logsError}</p>
          <button type="button" onClick={() => void load(true)} disabled={refreshing} data-testid="button-retry-logs" className="mt-3 rounded-lg bg-secondary px-3 py-1.5 text-xs font-bold disabled:opacity-50">{refreshing ? "Đang thử lại…" : "Thử lại"}</button>
        </div> : filteredLogs.length === 0 ? <div className="rounded-2xl border border-dashed border-border px-5 py-12 text-center" data-testid="empty-system-logs">
          <ScrollText className="mx-auto h-9 w-9 text-muted-foreground/50" />
          <p className="mt-3 text-sm font-bold text-foreground">{logs.length ? "Không có nhật ký ở cấp độ này" : "Chưa có nhật ký hệ thống"}</p>
          <p className="mt-1 text-xs text-muted-foreground">Nhật ký mới sẽ xuất hiện khi có hoạt động được ghi nhận.</p>
        </div> : <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <div className="divide-y divide-border">
            {filteredLogs.map((log) => {
              const level = LEVEL_CFG[log.level] ?? LEVEL_CFG.info;
              const description = log.module === "parking-lot-transfer" ? transferSummary(log) : `${log.action}${log.details ? ` — ${log.details}` : ""}`;
              return <div key={log.id} className="flex flex-col gap-2 px-4 py-3.5 transition-colors hover:bg-secondary/30 sm:flex-row sm:items-center sm:gap-4 sm:px-5"
                data-testid={`row-system-log-${log.id}`}>
                <span className={`w-fit shrink-0 rounded-md px-2 py-1 font-mono text-[10px] font-bold uppercase ${level.bg} ${level.color}`} data-testid={`level-system-log-${log.id}`}>{log.level}</span>
                <span className="w-36 shrink-0 truncate text-xs font-semibold text-muted-foreground">{log.module === "parking-lot-transfer" ? "Điều chuyển bãi" : log.module}</span>
                <span className="min-w-0 flex-1 text-sm text-foreground" data-testid={`text-system-log-${log.id}`}>{description}</span>
                <time className="shrink-0 text-[11px] text-muted-foreground" data-testid={`time-system-log-${log.id}`}>{formatDate(log.createdAt)}</time>
              </div>;
            })}
          </div>
        </div>}
      </section>}
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <Clock3 className="h-3.5 w-3.5" /> Mỗi lần làm mới tải tối đa 100 bản ghi từ API.
      </div>
    </div>
  );
}

function transferSummary(log: SystemLog) {
  try {
    const detail = JSON.parse(log.details || "{}");
    const counts = detail.resourceCounts ?? {};
    const labels: Record<string, string> = {
      accounts: "tài khoản", organizationUserLinks: "liên kết đối tác", staff: "nhân viên",
      devices: "thiết bị", cameras: "camera", gates: "cổng", gateways: "gateway",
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
