import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { autoRefreshAllowed } from "@/lib/auto-refresh";
import { Download, LoaderCircle, RefreshCw, ShieldCheck, ToggleLeft, ToggleRight } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";
import { serializeCsv } from "@/lib/safe-csv";
import {
  LOT_ADMIN_MODULE_ACCESS_GROUPS,
  PARTNER_ADMIN_MODULE_ACCESS_GROUPS,
  PORTAL_NAV_GROUPS,
  STAFF_MODULE_ACCESS_GROUPS,
  SUPER_ADMIN_MODULE_ACCESS_GROUPS,
  TECHNICAL_ADMIN_MODULE_ACCESS_GROUPS,
} from "@/store/portal-routes";
import type { UserRole } from "@workspace/api-client-react";
import { announcePortalModuleAccessChange } from "@/store/portal-access-events";

const ROLES: UserRole[] = ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin", "support_noc"];
const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: "Super Admin", partner_admin: "Partner", lot_admin: "Site Admin",
  staff: "Local Operator", technical_admin: "Local Admin & Setup", support_noc: "Support & NOC",
  individual_customer: "Khách hàng cá nhân", business_customer_admin: "Quản trị doanh nghiệp",
};
const PROTECTED_PATH = "/super-admin/system-config/portal-modules";
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";
const pendingPermissionMutationNotices = new Map<string, string>();
const PERMISSION_HISTORY_PAGE_SIZE = 25;
const API_BY_PATH: Record<string, string[]> = {
  "/vehicle-cards": ["/tickets"],
  "/lot/parking-map": ["/parking-lots", "/parking-sessions"],
  "/tech/installations": ["/local-core"],
  "/tech/lot-setup": ["/parking-lots", "/devices"],
  "/tech/monitoring": ["/dashboard", "/system-logs", "/local-core"],
  "/tech/network-checks": ["/local-core"],
  "/tech/maintenance": ["/devices", "/local-core"],
  "/tech/upgrades": ["/devices", "/local-core"],
  "/tech/diagnostics": ["/local-core", "/system-logs"],
  "/tech/logs": ["/system-logs"],
  "/tech/credential-sync": ["/tickets", "/local-core"],
  "/tech/sync-status": ["/local-core"],
  "/tech/offline-policies": ["/local-core"],
};
const API_BY_SEGMENT: Record<string, string[]> = {
  "audit-logs": ["/audit-logs", "/system-logs"], "blacklist": ["/vehicles"], "card-pass": ["/tickets"],
  "cashier-shifts": ["/cashier-shifts"], "customers": ["/vehicles", "/tickets"], "dashboard": ["/dashboard"],
  "discounts": ["/pricing"], "entry": ["/parking-sessions", "/parking-gates"], "exit": ["/parking-sessions", "/parking-gates"],
  "failover": ["/local-core"], "lane-topology": ["/parking-lots", "/devices"], "live-parking": ["/parking-sessions"],
  "local": ["/local-core", "/devices"], "monthly-tickets": ["/tickets"], "operations-center": ["/dashboard", "/system-logs"],
  "parking-map": ["/parking-lots", "/parking-sessions"], "parking-lots": ["/parking-lots"], "pricing": ["/pricing"],
  "rate-plans": ["/pricing"], "reconciliation": ["/transactions"], "refunds": ["/transactions"],
  "shifts": ["/cashier-shifts"], "staff": ["/staff"], "tickets": ["/tickets"],
  "transactions": ["/transactions"], "vehicle-categories": ["/vehicles"], "vehicle-history": ["/vehicles", "/parking-sessions"],
  "vehicles": ["/vehicles"], "vehicle-cards": ["/tickets"], "zones": ["/zones"], "reports": ["/transactions", "/parking-sessions", "/cashier-shifts"],
  "lookup": ["/vehicles", "/parking-sessions"], "organization": ["/partners"],
  "partners": ["/partners"], "contracts": ["/partners"], "subscriptions": ["/subscriptions"],
  "approvals": ["/partners", "/parking-lots"], "site-configuration": ["/parking-lots", "/pricing"], "lot-templates": ["/parking-lots"], "portfolio-map": ["/parking-lots"],
  "devices": ["/devices"], "device-catalog": ["/devices"], "camera-config": ["/cameras"],
  "cameras-live": ["/cameras"], "iot-gateways": ["/iot-gateways"], "local-installations": ["/local-core"],
  "installations": ["/local-core"], "lot-setup": ["/parking-lots", "/devices"],
  "monitoring": ["/system-logs"], "network-checks": ["/local-core"],
  "maintenance": ["/devices", "/local-core"], "upgrades": ["/devices", "/local-core"],
  "diagnostics": ["/local-core"], "logs": ["/system-logs"],
  "credential-sync": ["/tickets"], "sync-status": ["/local-core"],
  "offline-policies": ["/local-core"],
  "accounts": ["/users"], "roles": ["/users"], "departments": ["/departments"],
  "support-tickets": ["/support-tickets"], "support": ["/support-access"], "requests": ["/support-tickets"],
  "financial": ["/transactions"], "payment-providers": ["/payment-orders"],
  "synchronization": ["/local-core"], "system-logs": ["/system-logs"],
  "permissions": ["/users"], "operating-hours": ["/parking-lots"], "site-information": ["/parking-lots"],
  "membership": ["/tickets"], "devices-live": ["/devices"], "vehicle-list": ["/vehicles"],
  "parking-360-export": ["/parking-360-export"],
  "grace-period": ["/pricing"], "holidays": ["/pricing"],
  "hourly-daily": ["/pricing"], "monthly": ["/pricing"], "manual": ["/parking-sessions"],
  "lost-damaged": ["/tickets"], "adjustments": ["/transactions"], "fees": ["/tickets", "/transactions"],
  "partners-sites": ["/partners", "/parking-lots"], "policies": ["/tickets"], "access-history": ["/tickets"],
  "catalog": ["/tickets"], "credential": ["/tickets"],
  "organization-site-roles": ["/organization-site-roles"], "parking-gates": ["/parking-gates"],
};
function apiPrefixesForPaths(paths: string[]) {
  const prefixes = new Set<string>();
  const protectedApiPrefixes = new Set<string>();
  for (const path of paths) {
    if (path.startsWith("/super-admin/integrations/") || path.startsWith("/super-admin/system-config/") ||
        path === "/super-admin/payment-providers" || path === "/super-admin/lot-templates") {
      protectedApiPrefixes.add("/platform-admin");
      continue;
    }
    // Card & Access Management pages all read the /cards API (segment names such as "dashboard" would mislead).
    if (/^\/(super-admin|partner|lot|staff|tech)\/cards\//.test(path)) {
      prefixes.add("/cards");
      continue;
    }
    const parts = path.split("/").filter(Boolean);
    const exact = API_BY_PATH[path] ?? (path.includes("/card-pass/requests") ? ["/tickets"] : undefined);
    const mapped = exact ?? [...parts].reverse().map((part) => API_BY_SEGMENT[part]).find(Boolean);
    const fallback: Record<string, string[]> = {
      "super-admin": ["/dashboard"], partner: ["/parking-lots"], lot: ["/parking-sessions"],
      staff: ["/parking-sessions"], tech: ["/local-core"], support: ["/support-access"],
    };
    for (const prefix of mapped ?? fallback[parts[0]] ?? ["/dashboard"]) prefixes.add(prefix);
  }
  return { apiPrefixes: [...prefixes], protectedApiPrefixes: [...protectedApiPrefixes] };
}
type ConfigRecord = {
  id: number; configKey: string; label: string; enabled: boolean; status: string;
  version: number; configuration: Record<string, unknown>;
};
type PermissionSessionSnapshot = { confirmed: ConfigRecord[]; staleCounts: Array<[number, number]> };
const permissionSessionSnapshotKey = (userId: number | undefined) =>
  `parkos:super-admin:portal-module-access:confirmed-snapshot:${userId ?? "unknown"}`;
function readPermissionSessionSnapshot(key: string): PermissionSessionSnapshot {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(key) ?? "{}");
    return {
      confirmed: Array.isArray(parsed.confirmed)
        ? parsed.confirmed.filter((record: unknown): record is ConfigRecord =>
          Boolean(record && typeof record === "object" &&
            typeof (record as ConfigRecord).id === "number" &&
            typeof (record as ConfigRecord).version === "number"))
        : [],
      staleCounts: Array.isArray(parsed.staleCounts)
        ? parsed.staleCounts.filter((entry: unknown): entry is [number, number] =>
          Array.isArray(entry) && typeof entry[0] === "number" && typeof entry[1] === "number")
        : [],
    };
  } catch {
    return { confirmed: [], staleCounts: [] };
  }
}
function writePermissionSessionSnapshot(key: string, confirmed: Map<number, ConfigRecord>, staleCounts: Map<number, number>) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify({
      confirmed: [...confirmed.values()],
      staleCounts: [...staleCounts.entries()],
    }));
  } catch {
    // Live page state continues to work if session storage is unavailable.
  }
}
type PortalAccessAuditEvent = {
  auditId: number; configId: number | null; configKey: string; moduleKey: string; role: UserRole;
  beforeEnabled: boolean; afterEnabled: boolean; actorUserId: number | null; actorName: string; occurredAt: string;
};
type PortalAccessHistoryPage = { items: PortalAccessAuditEvent[]; nextCursor: string | null; snapshot: string | null; total: number };
type PortalAccessHistoryFilters = { portal: string; moduleKey: string; actor: string };
type RequestError = Error & { status?: number };
type ModuleRow = { role: UserRole; label: string; parentSection?: string; paths: string[]; key: string; record?: ConfigRecord };
type ModuleDisplaySection = { key: string; label?: string; rows: ModuleRow[] };
const slug = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
  .replace(/đ/g, "d").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
type PermissionModuleGroup = {
  label: string;
  displayLabel?: string;
  configKey?: string;
  parentSection?: string;
  paths: string[];
};
const moduleAccessGroupsForRole = (role: UserRole): PermissionModuleGroup[] => {
  if (role === "super_admin") return SUPER_ADMIN_MODULE_ACCESS_GROUPS;
  if (role === "lot_admin") return LOT_ADMIN_MODULE_ACCESS_GROUPS;
  if (role === "partner_admin") return PARTNER_ADMIN_MODULE_ACCESS_GROUPS;
  if (role === "staff") return STAFF_MODULE_ACCESS_GROUPS;
  if (role === "technical_admin") return TECHNICAL_ADMIN_MODULE_ACCESS_GROUPS;
  return PORTAL_NAV_GROUPS[role].map((group) => ({
    label: group.label,
    paths: group.items.flatMap((item) => item.path ? [item.path] : []),
  }));
};
const permissionModuleLabel = (role: UserRole, moduleKey: string) => {
  const group = moduleAccessGroupsForRole(role).find((item) =>
    (item.configKey ?? `portal.${role}.${slug(item.label)}`) === moduleKey);
  return group?.displayLabel ?? group?.label.replace(/^\d+\s*[·.-]\s*/, "") ?? moduleKey;
};
const permissionHistoryEventKey = (event: PortalAccessAuditEvent) =>
  `${event.auditId}:${event.role}:${event.moduleKey}`;
function reconcilePermissionHistoryPageStarts(
  items: PortalAccessAuditEvent[],
  existing: string[],
  reset = false,
) {
  if (!items.length) return [];
  const keys = items.map(permissionHistoryEventKey);
  if (reset || !existing.length) {
    return keys.filter((_, index) => index % PERMISSION_HISTORY_PAGE_SIZE === 0);
  }

  const positions = new Map(keys.map((key, index) => [key, index]));
  const starts = existing.filter((key) => positions.has(key));
  if (starts.length) starts[0] = keys[0];
  else starts.push(keys[0]);
  while (true) {
    const lastPosition = positions.get(starts.at(-1)!);
    if (lastPosition === undefined || lastPosition + PERMISSION_HISTORY_PAGE_SIZE >= keys.length) break;
    starts.push(keys[lastPosition + PERMISSION_HISTORY_PAGE_SIZE]);
  }
  return starts;
}
function parsePortalAccessHistoryPage(value: unknown): PortalAccessHistoryPage {
  if (!value || typeof value !== "object" || !Array.isArray((value as PortalAccessHistoryPage).items) ||
    !((value as PortalAccessHistoryPage).nextCursor === null ||
      typeof (value as PortalAccessHistoryPage).nextCursor === "string") ||
    !((value as PortalAccessHistoryPage).snapshot === null ||
      typeof (value as PortalAccessHistoryPage).snapshot === "string") ||
    !Number.isInteger((value as PortalAccessHistoryPage).total) ||
    (value as PortalAccessHistoryPage).total < 0) {
    throw new Error("Máy chủ trả về trang lịch sử quyền không hợp lệ.");
  }
  return value as PortalAccessHistoryPage;
}
function portalAccessHistoryUrl(
  limit: number,
  filters: PortalAccessHistoryFilters,
  cursor?: string | null,
  snapshot?: string | null,
) {
  const query = new URLSearchParams({ limit: String(limit) });
  if (filters.portal) query.set("portal", filters.portal);
  if (filters.moduleKey) query.set("moduleKey", filters.moduleKey);
  if (filters.actor) query.set("actor", filters.actor);
  if (cursor) query.set("cursor", cursor);
  if (snapshot) query.set("snapshot", snapshot);
  return `/api/platform-admin/configurations/portal-access-history?${query.toString()}`;
}
function mergePortalAccessHistory(
  current: PortalAccessAuditEvent[],
  incoming: PortalAccessAuditEvent[],
  preferIncoming = false,
) {
  if (preferIncoming) {
    const incomingKeys = new Set(incoming.map(permissionHistoryEventKey));
    return [...incoming, ...current.filter((event) => !incomingKeys.has(permissionHistoryEventKey(event)))];
  }
  const byKey = new Map(current.map((event) => [permissionHistoryEventKey(event), event]));
  for (const event of incoming) byKey.set(permissionHistoryEventKey(event), event);
  return [...byKey.values()];
}

export default function PortalModuleAccess() {
  const token = useAuthStore((state) => state.token);
  const userId = useAuthStore((state) => state.user?.id);
  const sessionSnapshotKey = permissionSessionSnapshotKey(userId);
  const initialSessionSnapshot = readPermissionSessionSnapshot(sessionSnapshotKey);
  const [role, setRole] = useState<UserRole>("super_admin");
  const [portalPreferenceLoading, setPortalPreferenceLoading] = useState(true);
  const [portalPreferenceSaving, setPortalPreferenceSaving] = useState(false);
  const [portalPreferenceError, setPortalPreferenceError] = useState("");
  const [records, setRecords] = useState<ConfigRecord[]>(() => initialSessionSnapshot.confirmed);
  const [configStatus, setConfigStatus] = useState<"loading" | "unverified" | "verified">("loading");
  const [lastConfirmedAt, setLastConfirmedAt] = useState<string | null>(null);
  const configStatusRef = useRef<"loading" | "unverified" | "verified">("loading");
  const [permissionHistory, setPermissionHistory] = useState<PortalAccessAuditEvent[]>([]);
  const permissionHistoryRef = useRef<PortalAccessAuditEvent[]>([]);
  const [historyPageStarts, setHistoryPageStarts] = useState<string[]>([]);
  const historyPageStartsRef = useRef<string[]>([]);
  const [historyNextCursor, setHistoryNextCursor] = useState<string | null>(null);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [historyLoadMoreError, setHistoryLoadMoreError] = useState("");
  const [historyPortalFilter, setHistoryPortalFilter] = useState("");
  const [historyGroupFilter, setHistoryGroupFilter] = useState("");
  const [historyActorFilter, setHistoryActorFilter] = useState("");
  const historyFiltersRef = useRef<PortalAccessHistoryFilters>({ portal: "", moduleKey: "", actor: "" });
  const historyRequestGenerationRef = useRef(0);
  const [historyVisiblePage, setHistoryVisiblePage] = useState(1);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [historyExporting, setHistoryExporting] = useState(false);
  const [historyExportError, setHistoryExportError] = useState("");
  const historyNextCursorRef = useRef<string | null>(null);
  const historyHasPaginatedRef = useRef(false);
  const historyLoadingMoreRef = useRef(false);
  const commitPermissionHistory = useCallback((items: PortalAccessAuditEvent[], resetPageStarts = false) => {
    permissionHistoryRef.current = items;
    const starts = reconcilePermissionHistoryPageStarts(
      items,
      historyPageStartsRef.current,
      resetPageStarts,
    );
    historyPageStartsRef.current = starts;
    setPermissionHistory(items);
    setHistoryPageStarts(starts);
  }, []);
  const [busy, setBusy] = useState("");
  const busyRef = useRef(false);
  const refreshInFlightRef = useRef(false);
  const configReadInFlightRef = useRef<Promise<unknown> | null>(null);
  const recentConfigReadRef = useRef<{ startedAt: number; promise: Promise<unknown> } | null>(null);
  const refreshEventTimerRef = useRef<number | null>(null);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState("");
  const snapshotOwnerKeyRef = useRef(sessionSnapshotKey);
  const portalPreferenceOwnerRef = useRef({ userId, token });
  const mutationOwnerKey = (owner: { userId: number | undefined; token: string | null }) =>
    `${owner.userId ?? "anonymous"}`;
  const isMutationOwnerCurrent = (owner: { userId: number | undefined; token: string | null }) =>
    portalPreferenceOwnerRef.current.userId === owner.userId &&
    portalPreferenceOwnerRef.current.token === owner.token &&
    snapshotOwnerKeyRef.current === permissionSessionSnapshotKey(owner.userId);
  const reportMutationOutcome = (owner: { userId: number | undefined; token: string | null }, message: string) => {
    const key = mutationOwnerKey(owner);
    pendingPermissionMutationNotices.set(key, message);
    if (isMutationOwnerCurrent(owner)) setNotice(message);
  };
  const sessionOwnerChanged = snapshotOwnerKeyRef.current !== sessionSnapshotKey;
  const confirmedRecordsRef = useRef(new Map(initialSessionSnapshot.confirmed.map((record) => [record.id, record])));
  const staleAutoRefreshCountsRef = useRef(new Map(initialSessionSnapshot.staleCounts));
  const staleNoticeRecordIdRef = useRef<number | null>(null);
  if (snapshotOwnerKeyRef.current !== sessionSnapshotKey) {
    const snapshot = readPermissionSessionSnapshot(sessionSnapshotKey);
    confirmedRecordsRef.current = new Map(snapshot.confirmed.map((record) => [record.id, record]));
    staleAutoRefreshCountsRef.current = new Map(snapshot.staleCounts);
    staleNoticeRecordIdRef.current = null;
    snapshotOwnerKeyRef.current = sessionSnapshotKey;
  }
  useLayoutEffect(() => {
    portalPreferenceOwnerRef.current = { userId, token };
  }, [userId, token]);
  useLayoutEffect(() => {
    setRole("super_admin");
    setPortalPreferenceLoading(true);
    setPortalPreferenceSaving(false);
    setPortalPreferenceError("");
    configStatusRef.current = "loading";
    setConfigStatus("loading");
    if (sessionOwnerChanged) setRecords([]);
    commitPermissionHistory([], true);
    historyNextCursorRef.current = null;
    historyHasPaginatedRef.current = false;
    historyLoadingMoreRef.current = false;
    setHistoryNextCursor(null);
    setHistoryLoadingMore(false);
    setHistoryLoadMoreError("");
    setHistoryPortalFilter("");
    setHistoryGroupFilter("");
    setHistoryActorFilter("");
    setHistoryLoading(true);
    setHistoryError("");
    setHistoryExporting(false);
    setHistoryExportError("");
    setLastConfirmedAt(null);
    setError("");
    setConflict(false);
    const noticeKey = mutationOwnerKey({ userId, token });
    const ownerNotice = pendingPermissionMutationNotices.get(noticeKey);
    setNotice(ownerNotice ?? "");
    setBusy("");
    busyRef.current = false;
    refreshInFlightRef.current = false;
    configReadInFlightRef.current = null;
    recentConfigReadRef.current = null;
    if (refreshEventTimerRef.current !== null) window.clearTimeout(refreshEventTimerRef.current);
    refreshEventTimerRef.current = null;
    const stale = [...staleAutoRefreshCountsRef.current.entries()].find(([, count]) => count >= 2);
    if (stale) {
      const [id] = stale;
      const confirmed = confirmedRecordsRef.current.get(id);
      if (confirmed) {
        staleNoticeRecordIdRef.current = id;
        setNotice(`Máy chủ chưa đồng bộ kịp quyền “${confirmed.label}”. Đang giữ phiên bản ${confirmed.version}; chờ máy chủ xác nhận phiên bản này.`);
      }
    }
  }, [sessionSnapshotKey, token]);
  const request = useCallback(async (path: string, init?: RequestInit) => {
    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token ?? ""}`, ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(body?.error ?? `Không thể lưu cấu hình (HTTP ${response.status}).`) as RequestError;
      error.status = response.status;
      throw error;
    }
    return body;
  }, [token]);
  useEffect(() => {
    let active = true;
    setPortalPreferenceLoading(true);
    setPortalPreferenceError("");
    if (!token || userId === undefined) {
      setRole("super_admin");
      setPortalPreferenceLoading(false);
      return () => { active = false; };
    }
    void request("/api/auth/portal-preference", { cache: "no-store" })
      .then((preference) => {
        if (!active) return;
        setRole(ROLES.includes(preference?.portalRole) ? preference.portalRole : "super_admin");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setRole("super_admin");
        setPortalPreferenceError(cause instanceof Error
          ? `Không thể tải portal đã chọn từ hồ sơ: ${cause.message}`
          : "Không thể tải portal đã chọn từ hồ sơ.");
      })
      .finally(() => {
        if (active) setPortalPreferenceLoading(false);
      });
    return () => { active = false; };
  }, [request, token, userId]);
  const selectRole = async (nextRole: UserRole) => {
    if (portalPreferenceSaving || portalPreferenceLoading) return;
    const owner = { userId, token };
    setPortalPreferenceSaving(true);
    setPortalPreferenceError("");
    try {
      const preference = await request("/api/auth/portal-preference", {
        method: "PUT",
        body: JSON.stringify({ portalRole: nextRole }),
      });
      if (portalPreferenceOwnerRef.current.userId !== owner.userId ||
          portalPreferenceOwnerRef.current.token !== owner.token) return;
      if (!ROLES.includes(preference?.portalRole)) throw new Error("Máy chủ trả về lựa chọn portal không hợp lệ.");
      setRole(preference.portalRole);
    } catch (cause) {
      if (portalPreferenceOwnerRef.current.userId !== owner.userId ||
          portalPreferenceOwnerRef.current.token !== owner.token) return;
      setPortalPreferenceError(cause instanceof Error
        ? `Không thể lưu portal đã chọn: ${cause.message}`
        : "Không thể lưu portal đã chọn.");
    } finally {
      if (portalPreferenceOwnerRef.current.userId === owner.userId &&
          portalPreferenceOwnerRef.current.token === owner.token) setPortalPreferenceSaving(false);
    }
  };
  const readConfigurations = useCallback((init?: RequestInit, force = false) => {
    if (configReadInFlightRef.current) return configReadInFlightRef.current;
    const recent = recentConfigReadRef.current;
    if (!force && recent && Date.now() - recent.startedAt < 600) return recent.promise;
    const pending = request("/api/platform-admin/configurations?category=feature_flag", init);
    configReadInFlightRef.current = pending;
    recentConfigReadRef.current = { startedAt: Date.now(), promise: pending };
    const clear = () => {
      if (configReadInFlightRef.current === pending) configReadInFlightRef.current = null;
    };
    void pending.then(clear, () => {
      clear();
      if (recentConfigReadRef.current?.promise === pending) recentConfigReadRef.current = null;
    });
    return pending;
  }, [request]);
  const rememberRecord = useCallback((record: ConfigRecord) => {
    if (snapshotOwnerKeyRef.current !== sessionSnapshotKey) return;
    confirmedRecordsRef.current.set(record.id, record);
    writePermissionSessionSnapshot(sessionSnapshotKey, confirmedRecordsRef.current, staleAutoRefreshCountsRef.current);
    setRecords((current) => current.some((item) => item.id === record.id)
      ? current.map((item) => item.id === record.id ? record : item)
      : [...current, record]);
  }, [sessionSnapshotKey]);
  const reconcileRecords = useCallback((incoming: ConfigRecord[], options?: { autoRefresh?: boolean }) => {
    const incomingById = new Map(incoming.map((record) => [record.id, record]));
    for (const [id, confirmed] of confirmedRecordsRef.current) {
      const fromServer = incomingById.get(id);
      // The API keeps revoked configs in its full list with status "disabled" and a newer version.
      // Any same-or-newer listed version is authoritative, so retire the local fallback.
      if (fromServer && fromServer.version < confirmed.version) {
        if (options?.autoRefresh) {
          const count = (staleAutoRefreshCountsRef.current.get(id) ?? 0) + 1;
          staleAutoRefreshCountsRef.current.set(id, count);
          writePermissionSessionSnapshot(sessionSnapshotKey, confirmedRecordsRef.current, staleAutoRefreshCountsRef.current);
          if (count >= 2) {
            staleNoticeRecordIdRef.current = id;
            setNotice(`Máy chủ chưa đồng bộ kịp quyền “${confirmed.label}”. Đang giữ phiên bản ${confirmed.version}; máy chủ hiện trả về phiên bản ${fromServer.version}.`);
          }
        }
      } else if (fromServer && fromServer.version >= confirmed.version) {
        confirmedRecordsRef.current.delete(id);
        staleAutoRefreshCountsRef.current.delete(id);
        writePermissionSessionSnapshot(sessionSnapshotKey, confirmedRecordsRef.current, staleAutoRefreshCountsRef.current);
        if (staleNoticeRecordIdRef.current === id) {
          staleNoticeRecordIdRef.current = null;
          setNotice((current) => current.startsWith("Máy chủ chưa đồng bộ kịp quyền ") ? "" : current);
        }
      }
    }
    setRecords((current) => {
      const currentById = new Map(current.map((record) => [record.id, record]));
      const merged = incoming.map((record) => {
        const existing = currentById.get(record.id);
        if (existing && existing.version > record.version) return existing;
        const confirmed = confirmedRecordsRef.current.get(record.id);
        return confirmed && confirmed.version > record.version ? confirmed : record;
      });
      const includedIds = new Set(incoming.map((record) => record.id));
      for (const [id, confirmed] of confirmedRecordsRef.current) {
        if (includedIds.has(id)) continue;
        const existing = currentById.get(id);
        merged.push(existing && existing.version > confirmed.version ? existing : confirmed);
      }
      return merged;
    });
  }, [sessionSnapshotKey]);
  const load = useCallback(async (options?: {
    afterSave?: boolean;
    forceConfigRefresh?: boolean;
    savedRecord?: ConfigRecord;
    moduleLabel?: string;
  }) => {
    const historyGeneration = ++historyRequestGenerationRef.current;
    setError("");
    setHistoryError("");
    setHistoryLoadMoreError("");
    setHistoryLoading(true);
    if (configStatusRef.current !== "verified") {
      configStatusRef.current = "loading";
      setConfigStatus("loading");
    }
    const [configResult, historyResult] = await Promise.allSettled([
      readConfigurations(undefined, Boolean(options?.afterSave || options?.forceConfigRefresh)),
      request(portalAccessHistoryUrl(1000, historyFiltersRef.current), { cache: "no-store" }),
    ]);
    if (snapshotOwnerKeyRef.current !== sessionSnapshotKey) return;
    if (configResult.status === "fulfilled" && Array.isArray(configResult.value)) {
      const incoming = configResult.value as ConfigRecord[];
      reconcileRecords(incoming);
      setLastConfirmedAt(new Date().toISOString());
      configStatusRef.current = "verified";
      setConfigStatus("verified");
      const newerAfterSave = options?.savedRecord
        ? incoming.find((record) => record.id === options.savedRecord?.id && record.version > options.savedRecord.version)
        : undefined;
      if (newerAfterSave && options?.savedRecord) {
        const role = options.savedRecord.configuration.portalRole as UserRole;
        const access = newerAfterSave.configuration.portalAccess;
        const newerEnabled = newerAfterSave.status === "published" &&
          !(access && typeof access === "object" && (access as Record<string, unknown>)[role] === false);
        setNotice(`Một phiên quản trị khác đã cập nhật nhóm “${options.moduleLabel ?? newerAfterSave.label}” sau khi bạn lưu. Đang hiển thị trạng thái mới nhất: ${newerEnabled ? "đang bật" : "đã tắt"} (phiên bản ${newerAfterSave.version}).`);
      }
      setConflict(false);
    } else {
      const cause = configResult.status === "rejected" ? configResult.reason : null;
      const detail = cause instanceof Error ? cause.message : "Dữ liệu cấu hình không hợp lệ.";
      const hasPreviousConfirmation = configStatusRef.current === "verified";
      if (!hasPreviousConfirmation) {
        configStatusRef.current = "unverified";
        setConfigStatus("unverified");
      }
      setError(options?.afterSave
        ? `Đã lưu quyền ở máy chủ, nhưng chưa thể tải lại cấu hình để xác minh. Công tắc đang hiển thị trạng thái vừa lưu; hãy chọn “Tải lại” để đồng bộ. ${detail}`
        : hasPreviousConfirmation
          ? `Không thể tải lại cấu hình quyền. Trạng thái đang hiển thị là lần máy chủ xác nhận trước đó. Hãy thử tải lại để đồng bộ. ${detail}`
          : `Không thể xác minh quyền từ máy chủ. Trạng thái hiển thị chưa được xác nhận; hãy tải lại trước khi thao tác. ${detail}`);
    }
    if (historyGeneration === historyRequestGenerationRef.current && historyResult.status === "fulfilled") {
      try {
        const page = parsePortalAccessHistoryPage(historyResult.value);
        setHistoryTotal(page.total);
        if (page.items.length === 0 && page.nextCursor === null) {
          commitPermissionHistory([], true);
          historyNextCursorRef.current = null;
          historyHasPaginatedRef.current = false;
          setHistoryNextCursor(null);
        } else {
          commitPermissionHistory(mergePortalAccessHistory(permissionHistoryRef.current, page.items, true));
        }
        if (!historyHasPaginatedRef.current && historyNextCursorRef.current === null && page.nextCursor) {
          historyNextCursorRef.current = page.nextCursor;
          setHistoryNextCursor(page.nextCursor);
        }
      } catch (cause) {
        setHistoryError(cause instanceof Error ? cause.message : "Máy chủ trả về lịch sử quyền không hợp lệ.");
      }
    } else if (historyResult.status === "rejected" && historyGeneration === historyRequestGenerationRef.current) {
      setHistoryError(historyResult.reason instanceof Error
        ? historyResult.reason.message
        : "Không tải được nhật ký thay đổi quyền.");
    }
    if (historyGeneration === historyRequestGenerationRef.current) setHistoryLoading(false);
  }, [commitPermissionHistory, readConfigurations, reconcileRecords, request]);
  const refreshWhileOpen = useCallback(async () => {
    if (document.visibilityState !== "visible" || busyRef.current || refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    const historyGeneration = historyRequestGenerationRef.current;
    try {
      const [configResult, historyResult] = await Promise.allSettled([
        readConfigurations({ cache: "no-store" }),
        request(portalAccessHistoryUrl(1000, historyFiltersRef.current), { cache: "no-store" }),
      ]);
      if (snapshotOwnerKeyRef.current !== sessionSnapshotKey) return;
      if (document.visibilityState !== "visible" || busyRef.current) return;
      if (configResult.status === "fulfilled" && Array.isArray(configResult.value)) {
        const recoveringUnverifiedState = configStatusRef.current !== "verified";
        reconcileRecords(configResult.value, { autoRefresh: true });
        setLastConfirmedAt(new Date().toISOString());
        configStatusRef.current = "verified";
        setConfigStatus("verified");
        if (recoveringUnverifiedState) {
          setError((current) => current.startsWith("Không thể xác minh quyền từ máy chủ.") ? "" : current);
        }
      }
      if (historyGeneration === historyRequestGenerationRef.current && historyResult.status === "fulfilled") {
        try {
          const page = parsePortalAccessHistoryPage(historyResult.value);
          setHistoryTotal(page.total);
          if (page.items.length === 0 && page.nextCursor === null) {
            commitPermissionHistory([], true);
            historyNextCursorRef.current = null;
            historyHasPaginatedRef.current = false;
            setHistoryNextCursor(null);
          } else {
            commitPermissionHistory(mergePortalAccessHistory(permissionHistoryRef.current, page.items, true));
          }
          if (!historyHasPaginatedRef.current && historyNextCursorRef.current === null && page.nextCursor) {
            historyNextCursorRef.current = page.nextCursor;
            setHistoryNextCursor(page.nextCursor);
          }
        } catch (cause) {
          setHistoryError(cause instanceof Error ? cause.message : "Máy chủ trả về lịch sử quyền không hợp lệ.");
        }
      }
    } finally {
      refreshInFlightRef.current = false;
    }
  }, [commitPermissionHistory, readConfigurations, reconcileRecords, request]);
  useEffect(() => {
    const scheduleRefresh = () => {
      if (refreshEventTimerRef.current !== null) window.clearTimeout(refreshEventTimerRef.current);
      refreshEventTimerRef.current = window.setTimeout(() => {
        refreshEventTimerRef.current = null;
        void refreshWhileOpen();
      }, 200);
    };
    const timer = window.setInterval(() => { if (autoRefreshAllowed()) void scheduleRefresh(); }, 15_000);
    const autoFocusscheduleRefresh = () => { if (autoRefreshAllowed()) scheduleRefresh(); }; window.addEventListener("focus", autoFocusscheduleRefresh);
    document.addEventListener("visibilitychange", autoFocusscheduleRefresh);
    return () => {
      window.clearInterval(timer);
      if (refreshEventTimerRef.current !== null) window.clearTimeout(refreshEventTimerRef.current);
      refreshEventTimerRef.current = null;
      document.removeEventListener("visibilitychange", autoFocusscheduleRefresh);
      window.removeEventListener("focus", autoFocusscheduleRefresh);
    };
  }, [refreshWhileOpen]);
  useEffect(() => { void load(); }, [load, sessionSnapshotKey]);
  const showMutationError = (cause: unknown, fallback: string) => {
    if (cause instanceof Error && (cause as RequestError).status === 409) {
      setConflict(true);
      setError("Thay đổi chưa được lưu vì cấu hình module đã được cập nhật ở phiên khác. Hãy tải lại để xem trạng thái quyền mới nhất; thao tác bị từ chối không ghi đè cấu hình đã lưu.");
      return;
    }
    setError(cause instanceof Error ? cause.message : fallback);
  };

  const rows = useMemo<ModuleRow[]>(() => {
    const groups = moduleAccessGroupsForRole(role);
    return groups.map((group) => {
    const paths = group.paths.filter((path) => path !== PROTECTED_PATH);
    // Persisted keys are module identity; display sections and labels must not change them.
    const configuredKey = group.configKey;
    const key = configuredKey ?? `portal.${role}.${slug(group.label)}`;
    return { role, label: group.displayLabel ?? group.label.replace(/^\d+\s*[·.-]\s*/, ""), parentSection: group.parentSection, paths, key,
      record: records.find((record) =>
        !sessionOwnerChanged && record.configuration.moduleKey === key && record.configuration.portalRole === role) };
  }).filter((row) => row.paths.length > 0);
  }, [role, records, sessionOwnerChanged]);

  // Keep server order: the API sorts on PostgreSQL's microsecond timestamp key.
  const orderedPermissionHistory = permissionHistory;
  const permissionHistoryPortals = ROLES;
  const filteredPermissionHistory = orderedPermissionHistory;
  const historyPageCount = Math.max(1, historyPageStarts.length);
  const currentHistoryPage = Math.min(historyVisiblePage, historyPageCount);
  const currentHistoryPageStartKey = historyPageStarts[currentHistoryPage - 1];
  const currentHistoryPageStart = Math.max(
    0,
    currentHistoryPageStartKey
      ? filteredPermissionHistory.findIndex((event) => permissionHistoryEventKey(event) === currentHistoryPageStartKey)
      : (currentHistoryPage - 1) * PERMISSION_HISTORY_PAGE_SIZE,
  );
  const nextHistoryPageStartKey = historyPageStarts[currentHistoryPage];
  const nextHistoryPageStart = nextHistoryPageStartKey
    ? filteredPermissionHistory.findIndex((event) => permissionHistoryEventKey(event) === nextHistoryPageStartKey)
    : -1;
  const currentHistoryPageEnd = nextHistoryPageStart > currentHistoryPageStart
    ? nextHistoryPageStart
    : Math.min(currentHistoryPageStart + PERMISSION_HISTORY_PAGE_SIZE, filteredPermissionHistory.length);
  const paginatedPermissionHistory = useMemo(() => {
    return filteredPermissionHistory.slice(currentHistoryPageStart, currentHistoryPageEnd);
  }, [filteredPermissionHistory, currentHistoryPageStart, currentHistoryPageEnd]);
  const hasPermissionHistoryFilters = Boolean(
    historyFiltersRef.current.portal || historyFiltersRef.current.moduleKey || historyFiltersRef.current.actor,
  );
  const loadOlderPermissionHistory = async () => {
    const cursor = historyNextCursorRef.current;
    if (!cursor || historyLoadingMoreRef.current) return;
    const ownerKey = sessionSnapshotKey;
    historyLoadingMoreRef.current = true;
    setHistoryLoadingMore(true);
    setHistoryLoadMoreError("");
    const generation = historyRequestGenerationRef.current;
    try {
      const page = parsePortalAccessHistoryPage(await request(
        portalAccessHistoryUrl(1000, historyFiltersRef.current, cursor),
        { cache: "no-store" },
      ));
      if (snapshotOwnerKeyRef.current !== ownerKey) return;
      if (generation !== historyRequestGenerationRef.current) return;
      commitPermissionHistory(mergePortalAccessHistory(permissionHistoryRef.current, page.items));
      setHistoryTotal(page.total);
      historyHasPaginatedRef.current = true;
      historyNextCursorRef.current = page.nextCursor;
      setHistoryNextCursor(page.nextCursor);
    } catch (cause) {
      if (snapshotOwnerKeyRef.current !== ownerKey || historyRequestGenerationRef.current !== generation) return;
      setHistoryLoadMoreError(cause instanceof Error ? cause.message : "Không tải được các sự kiện cũ hơn.");
    } finally {
      if (snapshotOwnerKeyRef.current === ownerKey && historyRequestGenerationRef.current === generation) {
        historyLoadingMoreRef.current = false;
        setHistoryLoadingMore(false);
      }
    }
  };
  const clearPermissionHistoryFilters = () => {
    setHistoryPortalFilter("");
    setHistoryGroupFilter("");
    setHistoryActorFilter("");
    historyFiltersRef.current = { portal: "", moduleKey: "", actor: "" };
    commitPermissionHistory([], true);
    setHistoryTotal(0);
    historyHasPaginatedRef.current = false;
    historyNextCursorRef.current = null;
    setHistoryNextCursor(null);
    void load();
    setHistoryVisiblePage(1);
  };
  const applyPermissionHistoryFilters = () => {
    historyFiltersRef.current = {
      portal: historyPortalFilter,
      moduleKey: historyGroupFilter.trim(),
      actor: historyActorFilter.trim(),
    };
    commitPermissionHistory([], true);
    setHistoryTotal(0);
    historyHasPaginatedRef.current = false;
    historyNextCursorRef.current = null;
    setHistoryNextCursor(null);
    setHistoryVisiblePage(1);
    void load();
  };
  const changeHistoryFilter = (update: (value: string) => void, value: string) => {
    update(value);
    setHistoryVisiblePage(1);
  };
  const exportPermissionHistory = async () => {
    if (!historyTotal || historyExporting) return;
    const owner = { userId, token };
    const filters = { ...historyFiltersRef.current };
    setHistoryExporting(true);
    setHistoryExportError("");
    try {
      const allEvents: PortalAccessAuditEvent[] = [];
      const seenEventKeys = new Set<string>();
      const seenCursors = new Set<string>();
      let cursor: string | null = null;
      let snapshot: string | null = null;
      let snapshotTotal: number | null = null;
      do {
        const page = parsePortalAccessHistoryPage(await request(
          portalAccessHistoryUrl(1000, filters, cursor, snapshot),
          { cache: "no-store" },
        ));
        if (!isMutationOwnerCurrent(owner)) return;
        if (snapshotTotal === null) {
          snapshotTotal = page.total;
          snapshot = page.snapshot;
        } else if (page.total !== snapshotTotal || page.snapshot !== snapshot) {
          throw new Error("Lịch sử quyền đã thay đổi trong lúc xuất. Chưa tải CSV; hãy thử xuất lại để tạo bản nhất quán.");
        }
        for (const event of page.items) {
          const key = permissionHistoryEventKey(event);
          if (seenEventKeys.has(key)) {
            throw new Error("Máy chủ trả về sự kiện lặp trong bản xuất. Chưa tải CSV; hãy thử lại sau.");
          }
          seenEventKeys.add(key);
          allEvents.push(event);
        }
        cursor = page.nextCursor;
        if (cursor && !snapshot) {
          throw new Error("Máy chủ không cung cấp mốc snapshot cho lịch sử. Chưa tải CSV; hãy thử lại.");
        }
        if (cursor && seenCursors.has(cursor)) {
          throw new Error("Máy chủ lặp lại con trỏ lịch sử; không thể xuất đầy đủ dữ liệu.");
        }
        if (cursor) seenCursors.add(cursor);
      } while (cursor);
      if (!allEvents.length) {
        setHistoryExportError("Không có sự kiện nào phù hợp với bộ lọc hiện tại để xuất.");
        return;
      }
      if (snapshotTotal !== null && allEvents.length !== snapshotTotal) {
        throw new Error(`Bản xuất không nhất quán: dự kiến ${snapshotTotal} sự kiện nhưng tải được ${allEvents.length}. Chưa tải CSV; hãy thử xuất lại.`);
      }
      const rows = [
        ["Thời điểm", "Portal", "Nhóm quyền", "Khóa nhóm quyền", "Người thực hiện", "Tài khoản thực hiện", "Trạng thái trước", "Trạng thái sau"],
        ...allEvents.map((event) => [
          event.occurredAt,
          ROLE_LABELS[event.role] ?? event.role,
          permissionModuleLabel(event.role, event.moduleKey),
          event.moduleKey,
          event.actorName,
          event.actorUserId === null ? "" : `#${event.actorUserId}`,
          event.beforeEnabled ? "Bật" : "Tắt",
          event.afterEnabled ? "Bật" : "Tắt",
        ]),
      ];
      const blob = new Blob([serializeCsv(rows)], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "parkos-portal-permission-history.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      if (!isMutationOwnerCurrent(owner)) return;
      setHistoryExportError(cause instanceof Error
        ? `Không thể xuất toàn bộ lịch sử quyền: ${cause.message}`
        : "Không thể xuất toàn bộ lịch sử quyền.");
    } finally {
      if (isMutationOwnerCurrent(owner)) setHistoryExporting(false);
    }
  };

  const displaySections = useMemo<ModuleDisplaySection[]>(() => {
    const sections: ModuleDisplaySection[] = [];
    for (const row of rows) {
      if (!row.parentSection) {
        sections.push({ key: row.key, rows: [row] });
        continue;
      }
      let section = sections.find((candidate) => candidate.label === row.parentSection);
      if (!section) {
        section = { key: `section-${slug(row.parentSection)}`, label: row.parentSection, rows: [] };
        sections.push(section);
      }
      section.rows.push(row);
    }
    return sections;
  }, [rows]);

  const enabled = (row: ModuleRow) => {
    if (row.record && row.record.status !== "published") return false;
    const access = row.record?.configuration.portalAccess;
    return !(access && typeof access === "object" && (access as Record<string, unknown>)[role] === false);
  };
  const retryPublish = async (row: ModuleRow) => {
    if (!row.record || row.record.status !== "draft" || busy) return;
    const owner = { userId, token };
    busyRef.current = true;
    setBusy(row.key); setError(""); setNotice("");
    pendingPermissionMutationNotices.set(mutationOwnerKey(owner), `Đang áp dụng bản nháp “${row.label}” dưới tài khoản này.`);
    try {
      const published = await request(`/api/platform-admin/configurations/${row.record.id}/actions`, {
        method: "POST", body: JSON.stringify({ action: "publish" }),
      });
      if (!isMutationOwnerCurrent(owner)) {
        reportMutationOutcome(owner, `Yêu cầu áp dụng “${row.label}” đã được máy chủ phản hồi sau khi đổi tài khoản. Đăng nhập lại tài khoản đã gửi yêu cầu rồi tải lại để xác nhận.`);
        return;
      }
      const savedRecord = { ...row.record, ...published, status: "published" } as ConfigRecord;
      rememberRecord(savedRecord);
      const access = row.record.configuration.portalAccess;
      announcePortalModuleAccessChange({
        role, moduleKey: row.key, menuPaths: row.paths,
        enabled: Boolean(access && typeof access === "object" && (access as Record<string, unknown>)[role] === true),
      });
      const outcome = `Đã áp dụng cấu hình nhóm “${row.label}” cho ${ROLE_LABELS[role]}.`;
      reportMutationOutcome(owner, outcome);
      await load({ afterSave: true, savedRecord, moduleLabel: row.label });
      if (isMutationOwnerCurrent(owner)) pendingPermissionMutationNotices.delete(mutationOwnerKey(owner));
    } catch (cause) {
      if (!isMutationOwnerCurrent(owner)) {
        reportMutationOutcome(owner, `Yêu cầu áp dụng “${row.label}” đã có phản hồi lỗi sau khi đổi tài khoản. Đăng nhập lại tài khoản đã gửi yêu cầu để kiểm tra trạng thái trước khi thử lại.`);
      } else {
        pendingPermissionMutationNotices.delete(mutationOwnerKey(owner));
        showMutationError(cause, "Chưa thể áp dụng bản nháp. Có thể thử lại.");
      }
    } finally {
      if (isMutationOwnerCurrent(owner)) { busyRef.current = false; setBusy(""); }
    }
  };
  const mappingOutdated = (row: ModuleRow) => {
    if (!row.record) return false;
    const expected = apiPrefixesForPaths(row.paths);
    const currentApi = Array.isArray(row.record.configuration.apiPrefixes) ? row.record.configuration.apiPrefixes : [];
    const currentProtected = Array.isArray(row.record.configuration.protectedApiPrefixes) ? row.record.configuration.protectedApiPrefixes : [];
    return JSON.stringify([...currentApi].sort()) !== JSON.stringify([...expected.apiPrefixes].sort()) ||
      JSON.stringify([...currentProtected].sort()) !== JSON.stringify([...expected.protectedApiPrefixes].sort());
  };
  const saveMapping = async (row: ModuleRow) => {
    if (!row.record || busy) return;
    const owner = { userId, token };
    busyRef.current = true;
    setBusy(row.key); setError(""); setNotice("");
    pendingPermissionMutationNotices.set(mutationOwnerKey(owner), `Đang cập nhật ánh xạ API cho “${row.label}” dưới tài khoản này.`);
    try {
      const mapping = apiPrefixesForPaths(row.paths);
      const saved = await request(`/api/platform-admin/configurations/${row.record.id}`, { method: "PATCH",
        body: JSON.stringify({ configuration: { ...row.record.configuration, ...mapping }, expectedVersion: row.record.version }) });
      if (!isMutationOwnerCurrent(owner)) {
        reportMutationOutcome(owner, `Máy chủ đã phản hồi yêu cầu cập nhật ánh xạ API cho “${row.label}” sau khi đổi tài khoản. Đăng nhập lại tài khoản đã gửi yêu cầu rồi tải lại để xác nhận.`);
        return;
      }
      rememberRecord(saved);
      reportMutationOutcome(owner, `Đã cập nhật ánh xạ API cho nhóm “${row.label}”.`);
      await load({ afterSave: true });
      if (isMutationOwnerCurrent(owner)) pendingPermissionMutationNotices.delete(mutationOwnerKey(owner));
    } catch (cause) {
      if (!isMutationOwnerCurrent(owner)) {
        reportMutationOutcome(owner, `Yêu cầu cập nhật ánh xạ API cho “${row.label}” đã có phản hồi lỗi sau khi đổi tài khoản. Đăng nhập lại tài khoản đã gửi yêu cầu để kiểm tra trạng thái.`);
      } else {
        pendingPermissionMutationNotices.delete(mutationOwnerKey(owner));
        showMutationError(cause, "Không thể cập nhật ánh xạ API.");
      }
    } finally {
      if (isMutationOwnerCurrent(owner)) { busyRef.current = false; setBusy(""); }
    }
  };
  const toggle = async (row: ModuleRow) => {
    if (!row.paths.length || busy) return;
    const owner = { userId, token };
    busyRef.current = true;
    setBusy(row.key); setError(""); setNotice("");
    pendingPermissionMutationNotices.set(mutationOwnerKey(owner), `Đang lưu thay đổi quyền “${row.label}” dưới tài khoản này.`);
    let savedRecordForRefresh: ConfigRecord | undefined;
    try {
      const next = !enabled(row);
      if (row.record) {
        const mapping = apiPrefixesForPaths(row.paths);
        const existingAccess = row.record.configuration.portalAccess;
        const access = existingAccess && typeof existingAccess === "object" && !Array.isArray(existingAccess)
          ? existingAccess as Record<string, unknown> : {};
        const config = { ...row.record.configuration, ...mapping, portalAccess: { ...access, [role]: next } };
        const saved = await request(`/api/platform-admin/configurations/${row.record.id}`, { method: "PATCH",
          body: JSON.stringify({ configuration: config, expectedVersion: row.record.version }) });
        if (!isMutationOwnerCurrent(owner)) {
          reportMutationOutcome(owner, `Máy chủ đã nhận thay đổi quyền “${row.label}”, nhưng phản hồi đến sau khi đổi tài khoản. Đăng nhập lại tài khoản đã gửi yêu cầu rồi tải lại để xác nhận.`);
          return;
        }
        rememberRecord(saved);
        savedRecordForRefresh = saved;
      } else {
        const apiMapping = apiPrefixesForPaths(row.paths);
        const created = await request("/api/platform-admin/configurations", { method: "POST", body: JSON.stringify({
          category: "feature_flag", configKey: row.key, label: `${ROLE_LABELS[role]} · ${row.label}`,
          enabled: false, configuration: { moduleKey: row.key, portalRole: role, menuPaths: row.paths,
            ...apiMapping, portalAccess: { [role]: false }, rolloutPercent: 100 },
        }) }) as ConfigRecord;
        if (!isMutationOwnerCurrent(owner)) {
          reportMutationOutcome(owner, `Bản nháp quyền “${row.label}” đã được tạo, nhưng chưa áp dụng vì tài khoản đã đổi. Đăng nhập lại tài khoản đã gửi yêu cầu để kiểm tra và hoàn tất.`);
          return;
        }
        rememberRecord(created);
        try {
          const published = await request(`/api/platform-admin/configurations/${created.id}/actions`, {
            method: "POST", body: JSON.stringify({ action: "publish" }),
          });
          if (!isMutationOwnerCurrent(owner)) {
            reportMutationOutcome(owner, `Yêu cầu áp dụng quyền “${row.label}” đã được gửi và phản hồi sau khi đổi tài khoản. Đăng nhập lại tài khoản đã gửi yêu cầu rồi tải lại để xác nhận.`);
            return;
          }
          savedRecordForRefresh = { ...created, ...published, status: "published" } as ConfigRecord;
          rememberRecord(savedRecordForRefresh);
        } catch (cause) {
          if (!isMutationOwnerCurrent(owner)) {
            reportMutationOutcome(owner, `Bản nháp quyền “${row.label}” đã được tạo nhưng kết quả áp dụng chưa được xác nhận sau khi đổi tài khoản. Đăng nhập lại tài khoản đã gửi yêu cầu để kiểm tra trước khi thử lại.`);
            return;
          }
          const detail = cause instanceof Error ? cause.message : "Lỗi không xác định.";
          setError(`Bản nháp của nhóm “${row.label}” đã được tạo nhưng chưa áp dụng. ${detail} Dùng “Thử áp dụng lại” trên nhóm này để hoàn tất mà không tạo bản ghi mới.`);
          pendingPermissionMutationNotices.delete(mutationOwnerKey(owner));
          return;
        }
      }
      announcePortalModuleAccessChange({ role, moduleKey: row.key, menuPaths: row.paths, enabled: next });
      reportMutationOutcome(owner, `${next ? "Đã bật" : "Đã tắt"} nhóm “${row.label}” cho ${ROLE_LABELS[role]}.`);
      await load({ afterSave: true, savedRecord: savedRecordForRefresh, moduleLabel: row.label });
      if (isMutationOwnerCurrent(owner)) pendingPermissionMutationNotices.delete(mutationOwnerKey(owner));
    } catch (cause) {
      if (!isMutationOwnerCurrent(owner)) {
        reportMutationOutcome(owner, `Yêu cầu thay đổi quyền “${row.label}” đã có phản hồi lỗi sau khi đổi tài khoản. Đăng nhập lại tài khoản đã gửi yêu cầu để kiểm tra trước khi thử lại.`);
      } else {
        pendingPermissionMutationNotices.delete(mutationOwnerKey(owner));
        showMutationError(cause, "Không lưu được thay đổi.");
      }
    } finally {
      if (isMutationOwnerCurrent(owner)) { busyRef.current = false; setBusy(""); }
    }
  };

  const renderRow = (row: ModuleRow) => {
    const isEnabled = enabled(row);
    const isDraft = row.record?.status === "draft";
    const Icon = isEnabled ? ToggleRight : ToggleLeft;
    return <article key={row.key} data-testid="portal-module-access-row" data-module-key={row.key}
      className="flex flex-col justify-between gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center">
      <div className="min-w-0">
        <h2 className="font-semibold">{row.label}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{row.paths.length} trang · {configStatus !== "verified"
          ? configStatus === "loading" ? "Đang tải quyền từ máy chủ…"
            : row.record ? `Phiên bản ${row.record.version} · Chưa xác minh quyền từ máy chủ`
              : "Chưa xác minh quyền từ máy chủ"
          : row.record ? `Phiên bản ${row.record.version}${isDraft ? " · Bản nháp — chưa áp dụng" : ""}`
            : "Mặc định đang bật"}</p>
        <p className="mt-2 break-all text-xs text-muted-foreground">{row.paths.join(" · ")}</p>
        <p className="mt-2 break-all text-xs text-muted-foreground">
          API: {[...apiPrefixesForPaths(row.paths).apiPrefixes, ...apiPrefixesForPaths(row.paths).protectedApiPrefixes.map((prefix) => `${prefix} (được bảo vệ)`)].join(" · ") || "Không có API thao tác"}
        </p>
        {configStatus === "verified" && mappingOutdated(row) && <button disabled={Boolean(busy)} onClick={() => void saveMapping(row)} className="mt-2 rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-50">Cập nhật ánh xạ API</button>}
      </div>
      {isDraft
        ? <button data-testid={`button-retry-publish-${row.key}`} disabled={Boolean(busy) || configStatus !== "verified"}
            onClick={() => void retryPublish(row)}
            className="inline-flex min-w-36 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold text-amber-700 disabled:opacity-50">
            {busy === row.key ? <LoaderCircle className="h-4 w-4 animate-spin"/> : <RefreshCw className="h-4 w-4"/>}
            {configStatus === "verified" ? "Thử áp dụng lại" : "Chưa xác minh"}
          </button>
        : <button disabled={Boolean(busy) || configStatus !== "verified"} onClick={() => void toggle(row)}
            aria-pressed={configStatus === "verified" ? isEnabled : undefined}
            className={`inline-flex min-w-36 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50 ${isEnabled ? "text-emerald-700" : "text-muted-foreground"}`}>
            {busy === row.key ? <LoaderCircle className="h-4 w-4 animate-spin"/> : configStatus === "verified" ? <Icon className="h-5 w-5"/> : null}
            {configStatus === "loading" ? "Đang tải quyền…" : configStatus === "unverified" ? "Chưa xác minh" : isEnabled ? "Đang bật" : "Đã tắt"}
          </button>}
    </article>;
  };

  return <div className="mx-auto w-full max-w-6xl space-y-5 p-4 md:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-sm font-medium text-primary">Super Admin · Cấu hình hệ thống</p>
        <h1 className="mt-1 text-2xl font-bold">Quyền module theo portal</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">Bật hoặc tắt cả nhóm menu cho từng vai trò. Thay đổi được lưu thành phiên bản cấu hình và ghi nhật ký. Trang này luôn được giữ quyền truy cập.</p>
        <p className="mt-1 text-xs text-muted-foreground">Tự cập nhật quyền khi trang đang mở.</p>
        <p data-testid="portal-module-access-sync-status" data-sync-time={lastConfirmedAt ?? ""}
          className="mt-1 text-xs text-muted-foreground" aria-live="polite">
          Trạng thái đồng bộ: {configStatus === "verified" ? "Đã xác nhận"
            : configStatus === "loading" ? "Đang tải"
              : confirmedRecordsRef.current.size > 0 ? "Chưa xác minh · đang giữ bản đã xác nhận gần nhất"
                : "Chưa xác minh"}
          {lastConfirmedAt && <>
            {" · "}Lần cuối máy chủ xác nhận:{" "}
            <time dateTime={lastConfirmedAt}>
              {new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" })
                .format(new Date(lastConfirmedAt))}
            </time>
          </>}
        </p></div>
      <button data-testid="button-refresh-portal-permissions" disabled={Boolean(busy)} onClick={() => void load({ forceConfigRefresh: true })} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50"><RefreshCw className="h-4 w-4"/>Tải lại</button>
    </header>
    <section className="rounded-xl border bg-card p-4">
      <label htmlFor="portal-role" className="text-sm font-semibold">Portal cần cấu hình</label>
      <select id="portal-role" value={role} disabled={portalPreferenceLoading || portalPreferenceSaving}
        onChange={(event) => void selectRole(event.target.value as UserRole)}
        className="mt-2 block min-h-10 w-full max-w-sm rounded-lg border bg-background px-3 disabled:opacity-60">
        {ROLES.map((item) => <option key={item} value={item}>{ROLE_LABELS[item]}</option>)}
      </select>
      <p className="mt-2 text-xs text-muted-foreground" role="status" aria-live="polite">
        {portalPreferenceLoading ? "Đang tải portal đã chọn từ hồ sơ…"
          : portalPreferenceSaving ? "Đang lưu portal đã chọn…"
            : "Lựa chọn này được lưu trong hồ sơ tài khoản của bạn."}
      </p>
      {portalPreferenceError && <p className="mt-2 text-sm text-destructive" role="alert">{portalPreferenceError}</p>}
    </section>
    {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
      <p>{error}</p>
      {conflict && <button data-testid="button-reload-portal-permissions" disabled={Boolean(busy)} onClick={() => void load({ forceConfigRefresh: true })}
        className="shrink-0 rounded-md border border-destructive/30 px-3 py-1.5 font-semibold hover:bg-destructive/10">
        Tải lại quyền hiện tại
      </button>}
    </div>}
    {!sessionOwnerChanged && notice && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-700">{notice}</p>}
    <section className="space-y-3 rounded-xl border bg-card p-4" aria-labelledby="portal-permission-history-heading"
      data-testid="portal-permission-history-panel">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="portal-permission-history-heading" className="font-semibold">Lịch sử thay đổi quyền</h2>
          <p className="mt-1 text-xs text-muted-foreground">Bộ lọc tìm trên toàn bộ lịch sử máy chủ trước khi phân trang.</p>
        </div>
        {!historyLoading && !historyError && <div className="flex items-center gap-2">
          <span data-testid="portal-permission-history-count" className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium">
            {hasPermissionHistoryFilters
              ? `${historyTotal} kết quả phù hợp · ${orderedPermissionHistory.length} đã tải`
              : `${historyTotal} sự kiện · ${orderedPermissionHistory.length} đã tải`}
          </span>
          <button type="button"
            data-testid="button-export-portal-permission-history-csv"
            onClick={() => void exportPermissionHistory()} disabled={historyTotal === 0 || historyExporting}
            className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50">
            {historyExporting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {historyExporting ? "Đang tải toàn bộ lịch sử…" : "Xuất toàn bộ CSV"}
          </button>
        </div>}
      </header>
      {historyExportError && <p role="alert" data-testid="portal-permission-history-export-error"
        className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
        {historyExportError}
      </p>}
      {historyLoading && <p data-testid="portal-permission-history-loading" role="status"
        className="rounded-lg border p-4 text-sm text-muted-foreground">Đang tải lịch sử thay đổi quyền…</p>}
      {!historyLoading && historyError && <div role="alert" data-testid="portal-permission-history-error"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
        <p>Không thể tải lịch sử thay đổi quyền: {historyError}</p>
        <button disabled={Boolean(busy)} onClick={() => void load({ forceConfigRefresh: true })}
          className="shrink-0 rounded-md border border-destructive/30 px-3 py-1.5 font-semibold hover:bg-destructive/10 disabled:opacity-50">
          Thử tải lại lịch sử
        </button>
      </div>}
      {!historyError && <>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1.5fr_1fr_auto_auto]">
          <label className="text-xs font-medium text-muted-foreground">
            Portal
            <select data-testid="select-portal-permission-history-portal" value={historyPortalFilter}
              onChange={(event) => changeHistoryFilter(setHistoryPortalFilter, event.target.value)}
              className="mt-1 block min-h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground">
              <option value="">Tất cả portal</option>
              {permissionHistoryPortals.map((portal) =>
                <option key={portal} value={portal}>{ROLE_LABELS[portal]}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Nhóm quyền (tìm theo khóa)
            <input data-testid="select-portal-permission-history-group" type="search" value={historyGroupFilter}
              onChange={(event) => changeHistoryFilter(setHistoryGroupFilter, event.target.value)}
              placeholder="Nhập từ khóa nhóm quyền"
              className="mt-1 block min-h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground" />
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Người thực hiện (tên hoặc user:id)
            <input data-testid="select-portal-permission-history-actor" type="search" value={historyActorFilter}
              onChange={(event) => changeHistoryFilter(setHistoryActorFilter, event.target.value)}
              placeholder="Nhập tên hoặc user:123"
              className="mt-1 block min-h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground" />
          </label>
          <button type="button" data-testid="button-apply-portal-permission-history-filters"
            onClick={applyPermissionHistoryFilters}
            className="self-end rounded-lg bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground">
            Lọc lịch sử
          </button>
          <button type="button" data-testid="button-clear-portal-permission-history-filters"
            onClick={clearPermissionHistoryFilters}
            disabled={!historyPortalFilter && !historyGroupFilter && !historyActorFilter}
            className="self-end rounded-lg border px-3 py-2.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50">
            Xóa bộ lọc
          </button>
        </div>
      </>}
      {!historyLoading && !historyError && historyTotal === 0 && !hasPermissionHistoryFilters &&
        <p data-testid="portal-permission-history-empty" className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">
          Chưa có sự kiện thay đổi quyền portal được ghi nhận.
        </p>}
      {!historyLoading && !historyError && historyTotal === 0 && hasPermissionHistoryFilters &&
        <p data-testid="portal-permission-history-filtered-empty" role="status"
          className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">
          Không có sự kiện nào phù hợp với bộ lọc hiện tại.
        </p>}
      {!historyLoading && !historyError && filteredPermissionHistory.length > 0 &&
        <div className="overflow-x-auto rounded-lg border">
          <table data-testid="portal-permission-history-table" className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2.5">Thời điểm</th>
                <th scope="col" className="px-3 py-2.5">Portal</th>
                <th scope="col" className="px-3 py-2.5">Nhóm quyền</th>
                <th scope="col" className="px-3 py-2.5">Người thực hiện</th>
                <th scope="col" className="px-3 py-2.5">Thay đổi</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {paginatedPermissionHistory.map((event, index) => <tr key={`${event.auditId}-${event.role}-${event.moduleKey}-${index}`}
                data-testid="portal-permission-history-row" data-audit-id={event.auditId}>
                <td className="whitespace-nowrap px-3 py-3">
                  <time dateTime={event.occurredAt}>
                    {new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" })
                      .format(new Date(event.occurredAt))}
                  </time>
                </td>
                <td className="whitespace-nowrap px-3 py-3">{ROLE_LABELS[event.role] ?? event.role}</td>
                <td className="px-3 py-3">
                  <span className="font-medium">{permissionModuleLabel(event.role, event.moduleKey)}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{event.moduleKey}</span>
                </td>
                <td className="px-3 py-3">
                  <span>{event.actorName}</span>
                  {event.actorUserId !== null && <span className="mt-0.5 block text-xs text-muted-foreground">Tài khoản #{event.actorUserId}</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-medium">
                  {event.beforeEnabled ? "Bật" : "Tắt"} <span aria-hidden="true">→</span> {event.afterEnabled ? "Bật" : "Tắt"}
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
      {!historyLoading && !historyError && filteredPermissionHistory.length > PERMISSION_HISTORY_PAGE_SIZE &&
        <nav aria-label="Phân trang lịch sử thay đổi quyền"
          className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <p data-testid="portal-permission-history-page-summary" role="status" className="text-sm text-muted-foreground">
            Trang {currentHistoryPage} / {historyPageCount} · Hiển thị {currentHistoryPageStart + 1}–{currentHistoryPageEnd} / {filteredPermissionHistory.length} kết quả
          </p>
          <div className="flex items-center gap-2">
            <button type="button" data-testid="button-previous-portal-permission-history-page"
              disabled={currentHistoryPage <= 1}
              onClick={() => setHistoryVisiblePage((current) => Math.max(1, current - 1))}
              className="rounded-lg border px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50">
              Trang trước
            </button>
            <button type="button" data-testid="button-next-portal-permission-history-page"
              disabled={currentHistoryPage >= historyPageCount}
              onClick={() => setHistoryVisiblePage((current) => Math.min(historyPageCount, current + 1))}
              className="rounded-lg border px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50">
              Trang sau
            </button>
          </div>
        </nav>}
      {!historyLoading && !historyError && historyLoadMoreError &&
        <p role="alert" data-testid="portal-permission-history-more-error" className="text-sm text-destructive">
          Không thể tải các sự kiện cũ hơn: {historyLoadMoreError}
        </p>}
      {!historyLoading && !historyError && historyNextCursor && <>
        <button type="button" data-testid="button-load-older-portal-permission-history"
          onClick={() => void loadOlderPermissionHistory()} disabled={historyLoadingMore}
          className="w-full rounded-lg border px-3 py-2.5 text-sm font-medium hover:bg-muted disabled:cursor-wait disabled:opacity-60">
          {historyLoadingMore ? "Đang tải sự kiện cũ hơn…" : "Xem sự kiện cũ hơn"}
        </button>
      </>}
    </section>
    <div className="space-y-3">
      {displaySections.map((section) => section.label
        ? <section key={section.key} data-testid="portal-module-access-section" data-section-label={section.label}
            className="space-y-2 rounded-xl border bg-muted/20 p-3">
            <h2 className="px-1 font-semibold">{section.label}</h2>
            <div className="space-y-2">{section.rows.map(renderRow)}</div>
          </section>
        : <div key={section.key} className="space-y-2">{section.rows.map(renderRow)}</div>)}
      {!rows.length && <p className="rounded-xl border p-6 text-sm text-muted-foreground">Portal này chưa có nhóm menu có trang.</p>}
    </div>
    <p className="flex items-start gap-2 text-xs text-muted-foreground"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0"/>Tắt nhóm sẽ ẩn menu, chặn mở trực tiếp và áp dụng ánh xạ API của nhóm. API dùng chung vẫn hoạt động nếu còn nhóm cùng vai trò đang bật; API cấu hình nền tảng luôn được bảo vệ.</p>
  </div>;
}
