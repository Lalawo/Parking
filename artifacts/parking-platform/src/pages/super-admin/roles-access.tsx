import { useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, Info, Search, ShieldCheck, Ticket } from "lucide-react";
import {
  PORTAL_HOME,
  PORTAL_NAV_GROUPS,
  PORTAL_ROUTE_ACCESS,
  type PortalRoutePath,
} from "@/store/portal-routes";
import type { UserRole } from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";

const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: "Super Admin",
  technical_admin: "Technical Admin",
  partner_admin: "Partner Admin",
  lot_admin: "Site Admin",
  staff: "Local Operator",
  support_noc: "Support & NOC",
  individual_customer: "Khách hàng cá nhân",
  business_customer_admin: "Quản trị doanh nghiệp",
};

const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  super_admin: "Phạm vi toàn nền tảng",
  technical_admin: "Vận hành kỹ thuật và hạ tầng",
  partner_admin: "Phạm vi đối tác được giao",
  lot_admin: "Phạm vi bãi xe được giao",
  staff: "Nghiệp vụ tại làn được phân công",
  support_noc: "Chẩn đoán chỉ đọc theo tỉnh/thành được giao; quyền đọc giao dịch cần duyệt và tự hết hạn.",
  individual_customer: "Hồ sơ cá nhân đã liên kết rõ ràng với tài khoản.",
  business_customer_admin: "Phương tiện và nhân sự trong đúng doanh nghiệp được liên kết.",
};

const ROLES: UserRole[] = ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin", "support_noc", "individual_customer", "business_customer_admin"];
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";
const ACCESS_EVENT = "parkos:portal-access-changed";
const ACCESS_STORAGE_KEY = "parkos:portal-access-updated";
const ACCESS_CHANNEL = "parkos-portal-access";
const VIETNAM_TIME_ZONE = "Asia/Ho_Chi_Minh";

type CardPassAccess = { role: UserRole; enabled: boolean; updatedAt: string | null };
type Parking360Access = { role: UserRole; canView: boolean; canDownload: boolean; updatedAt: string | null };
type PortalAccessHistoryEvent = {
  id: number;
  source: "card_pass" | "parking_360";
  actor: { id: number; name: string; email: string } | null;
  createdAt: string;
  changes: Array<{
    role: string;
    before: Record<string, boolean>;
    after: Record<string, boolean>;
  }>;
};

function announcePortalAccessChange() {
  window.dispatchEvent(new Event(ACCESS_EVENT));
  window.dispatchEvent(new Event("parkos:card-pass-access-changed"));
  try {
    window.localStorage.setItem(ACCESS_STORAGE_KEY, String(Date.now()));
    window.localStorage.setItem("parkos:card-pass-access-updated", String(Date.now()));
  } catch {}
  if (typeof BroadcastChannel !== "undefined") {
    for (const channelName of [ACCESS_CHANNEL, "parkos-card-pass-access"]) {
      const channel = new BroadcastChannel(channelName);
      channel.postMessage({ type: "portal-access-changed" });
      channel.close();
    }
  }
}

function roleCanOpen(path: PortalRoutePath, role: UserRole): boolean {
  return (PORTAL_ROUTE_ACCESS[path] as readonly UserRole[]).includes(role);
}

export default function SuperAdminRoles() {
  const token = useAuthStore((state) => state.token);
  const [selectedRole, setSelectedRole] = useState<UserRole>("super_admin");
  const [search, setSearch] = useState("");
  const [cardAccess, setCardAccess] = useState<CardPassAccess[]>([]);
  const [exportAccess, setExportAccess] = useState<Parking360Access[]>([]);
  const [loadingCardAccess, setLoadingCardAccess] = useState(true);
  const [loadingExportAccess, setLoadingExportAccess] = useState(true);
  const [savingCardAccess, setSavingCardAccess] = useState(false);
  const [savingExportAccess, setSavingExportAccess] = useState(false);
  const [cardAccessError, setCardAccessError] = useState("");
  const [exportAccessError, setExportAccessError] = useState("");
  const [cardAccessMessage, setCardAccessMessage] = useState("");
  const [exportAccessMessage, setExportAccessMessage] = useState("");
  const [accessHistory, setAccessHistory] = useState<PortalAccessHistoryEvent[]>([]);
  const [loadingAccessHistory, setLoadingAccessHistory] = useState(true);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
  const [cardHistoryCursor, setCardHistoryCursor] = useState<string | null>(null);
  const [exportHistoryCursor, setExportHistoryCursor] = useState<string | null>(null);
  const [accessHistoryError, setAccessHistoryError] = useState("");
  const [historyModule, setHistoryModule] = useState<"all" | "card_pass" | "parking_360">("all");
  const [historyRole, setHistoryRole] = useState<UserRole | "all">("all");
  const [historyFromDate, setHistoryFromDate] = useState("");
  const [historyToDate, setHistoryToDate] = useState("");
  const [historyDownloadError, setHistoryDownloadError] = useState("");
  const [reloadVersion, setReloadVersion] = useState(0);

  useEffect(() => {
    let active = true;
    const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
    const load = async (endpoint: string, setter: (value: any[]) => void, setError: (value: string) => void, setLoading: (value: boolean) => void) => {
      setLoading(true);
      try {
        const response = await fetch(`${API_BASE}${endpoint}`, { headers, cache: "no-store" });
        const body = await response.json();
        if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được cấu hình portal.");
        if (active) setter(body);
      } catch (error) {
        if (active) setError(error instanceof Error ? error.message : "Không tải được cấu hình portal.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void Promise.all([
      load("/api/tickets/portal-access", setCardAccess, setCardAccessError, setLoadingCardAccess),
      load("/api/parking-360-export/access", setExportAccess, setExportAccessError, setLoadingExportAccess),
    ]);
    return () => { active = false; };
  }, [token, reloadVersion]);

  useEffect(() => {
    let active = true;
    const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
    setLoadingAccessHistory(true);
    setAccessHistory([]);
    setCardHistoryCursor(null);
    setExportHistoryCursor(null);
    setAccessHistoryError("");
    const loadHistory = async () => {
      try {
        const params = new URLSearchParams();
        if (historyRole !== "all") params.set("role", historyRole);
        if (historyFromDate) params.set("fromDate", historyFromDate);
        if (historyToDate) params.set("toDate", historyToDate);
        params.set("limit", "100");
        const query = params.size ? `?${params.toString()}` : "";
        const [cardResponse, exportResponse] = await Promise.all([
          fetch(`${API_BASE}/api/tickets/portal-access/history${query}`, { headers, cache: "no-store" }),
          fetch(`${API_BASE}/api/parking-360-export/access/history${query}`, { headers, cache: "no-store" }),
        ]);
        const [cardBody, exportBody] = await Promise.all([cardResponse.json(), exportResponse.json()]);
        if (!cardResponse.ok || !Array.isArray(cardBody.items)) throw new Error(cardBody.error ?? "Không tải được lịch sử Card & Pass.");
        if (!exportResponse.ok || !Array.isArray(exportBody.items)) throw new Error(exportBody.error ?? "Không tải được lịch sử Parking 360.");
        if (active) {
          setCardHistoryCursor(cardBody.nextCursor ?? null);
          setExportHistoryCursor(exportBody.nextCursor ?? null);
          setAccessHistory([
            ...cardBody.items.map((event: Omit<PortalAccessHistoryEvent, "source">) => ({ ...event, source: "card_pass" as const })),
            ...exportBody.items.map((event: Omit<PortalAccessHistoryEvent, "source">) => ({ ...event, source: "parking_360" as const })),
          ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)));
        }
      } catch (error) {
        if (active) setAccessHistoryError(error instanceof Error ? error.message : "Không tải được lịch sử quyền portal.");
      } finally {
        if (active) setLoadingAccessHistory(false);
      }
    };
    void loadHistory();
    return () => { active = false; };
  }, [token, reloadVersion, historyRole, historyFromDate, historyToDate]);

  const loadOlderHistory = async () => {
    if (!token || loadingMoreHistory || (!cardHistoryCursor && !exportHistoryCursor)) return;
    setLoadingMoreHistory(true);
    setAccessHistoryError("");
    try {
      const params = new URLSearchParams();
      if (historyRole !== "all") params.set("role", historyRole);
      if (historyFromDate) params.set("fromDate", historyFromDate);
      if (historyToDate) params.set("toDate", historyToDate);
      params.set("limit", "100");
      const query = (cursor: string | null) => {
        const pageParams = new URLSearchParams(params);
        if (cursor) pageParams.set("cursor", cursor);
        return `?${pageParams.toString()}`;
      };
      const headers = { Authorization: `Bearer ${token}` };
      const [cardResponse, exportResponse] = await Promise.all([
        cardHistoryCursor ? fetch(`${API_BASE}/api/tickets/portal-access/history${query(cardHistoryCursor)}`, { headers, cache: "no-store" }) : null,
        exportHistoryCursor ? fetch(`${API_BASE}/api/parking-360-export/access/history${query(exportHistoryCursor)}`, { headers, cache: "no-store" }) : null,
      ]);
      const cardBody = cardResponse ? await cardResponse.json() : { items: [], nextCursor: null };
      const exportBody = exportResponse ? await exportResponse.json() : { items: [], nextCursor: null };
      if (cardResponse && (!cardResponse.ok || !Array.isArray(cardBody.items))) throw new Error(cardBody.error ?? "Không tải thêm được lịch sử Card & Pass.");
      if (exportResponse && (!exportResponse.ok || !Array.isArray(exportBody.items))) throw new Error(exportBody.error ?? "Không tải thêm được lịch sử Parking 360.");
      if (cardResponse) setCardHistoryCursor(cardBody.nextCursor ?? null);
      if (exportResponse) setExportHistoryCursor(exportBody.nextCursor ?? null);
      setAccessHistory((previous) => [
        ...previous,
        ...cardBody.items.map((event: Omit<PortalAccessHistoryEvent, "source">) => ({ ...event, source: "card_pass" as const })),
        ...exportBody.items.map((event: Omit<PortalAccessHistoryEvent, "source">) => ({ ...event, source: "parking_360" as const })),
      ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)));
    } catch (error) {
      setAccessHistoryError(error instanceof Error ? error.message : "Không tải thêm được lịch sử quyền portal.");
    } finally {
      setLoadingMoreHistory(false);
    }
  };

  const downloadAccessHistory = async () => {
    if (!token || loadingAccessHistory || accessHistoryError || visibleAccessHistory.length === 0) return;
    setHistoryDownloadError("");
    try {
      const params = new URLSearchParams();
      if (historyModule !== "all") params.set("module", historyModule);
      if (historyRole !== "all") params.set("role", historyRole);
      if (historyFromDate) params.set("fromDate", historyFromDate);
      if (historyToDate) params.set("toDate", historyToDate);
      const query = params.size ? `?${params.toString()}` : "";
      const response = await fetch(`${API_BASE}/api/tickets/portal-access/history.csv${query}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? "Không tải được CSV lịch sử quyền portal.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "portal-access-history.csv";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setHistoryDownloadError(error instanceof Error ? error.message : "Không tải được CSV lịch sử quyền portal.");
    }
  };

  const visibleAccessHistory = accessHistory.filter((event) => historyModule === "all" || event.source === historyModule);
  const hasMoreHistory = historyModule === "card_pass"
    ? Boolean(cardHistoryCursor)
    : historyModule === "parking_360" ? Boolean(exportHistoryCursor) : Boolean(cardHistoryCursor || exportHistoryCursor);

  const saveCardAccess = async () => {
    if (!token || loadingCardAccess || cardAccessError || savingCardAccess) return;
    const desired = cardAccess;
    setSavingCardAccess(true);
    setCardAccessError("");
    setCardAccessMessage("");
    let saveStatus = 0;
    try {
      const response = await fetch(`${API_BASE}/api/tickets/portal-access`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ access: cardAccess }),
      });
      saveStatus = response.status;
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không lưu được cấu hình Card & Pass.");
      if (!Array.isArray(body.access)) throw new Error("Máy chủ chưa trả về phiên bản mới của cấu hình Card & Pass.");
      setCardAccess(body.access);
      announcePortalAccessChange();
      setCardAccessMessage("Đã lưu. Các portal đang mở sẽ cập nhật quyền.");
      setReloadVersion((value) => value + 1);
    } catch (error) {
      const saveError = error instanceof Error ? error.message : "Không lưu được cấu hình Card & Pass.";
      try {
        const response = await fetch(`${API_BASE}/api/tickets/portal-access`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        const persisted: CardPassAccess[] = await response.json();
        if (!response.ok || !Array.isArray(persisted)) throw new Error("Không tải được cấu hình đã lưu.");
        setCardAccess(persisted);
        if (saveStatus === 409) {
          setCardAccessError(`${saveError} Đã tải lại cấu hình mới nhất; hãy kiểm tra trước khi gửi lại.`);
          setReloadVersion((value) => value + 1);
        } else if (persisted.length === desired.length && desired.every((item) =>
          persisted.some((saved) => saved.role === item.role && saved.enabled === item.enabled))) {
          announcePortalAccessChange();
          setCardAccessMessage("Phản hồi lưu bị gián đoạn; đã đối chiếu và xác nhận cấu hình đã được lưu.");
          setReloadVersion((value) => value + 1);
        } else setCardAccessError(`${saveError} Đã tải lại cấu hình thực tế từ máy chủ; thay đổi chưa được xác nhận.`);
      } catch {
        setCardAccessError("Không xác định được kết quả lưu và không tải được trạng thái máy chủ. Hãy đối chiếu lại cấu hình trước khi lưu tiếp.");
      }
    } finally {
      setSavingCardAccess(false);
    }
  };

  const saveExportAccess = async () => {
    if (!token || loadingExportAccess || exportAccessError || savingExportAccess) return;
    const desired = exportAccess;
    setSavingExportAccess(true);
    setExportAccessError("");
    setExportAccessMessage("");
    let saveStatus = 0;
    try {
      const response = await fetch(`${API_BASE}/api/parking-360-export/access`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ access: exportAccess }),
      });
      saveStatus = response.status;
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không lưu được cấu hình Parking 360.");
      if (!Array.isArray(body.access)) throw new Error("Máy chủ chưa trả về phiên bản mới của cấu hình Parking 360.");
      setExportAccess(body.access);
      announcePortalAccessChange();
      setExportAccessMessage("Đã lưu. Quyền xem/tải được áp dụng ở các portal.");
      setReloadVersion((value) => value + 1);
    } catch (error) {
      const saveError = error instanceof Error ? error.message : "Không lưu được cấu hình Parking 360.";
      try {
        const response = await fetch(`${API_BASE}/api/parking-360-export/access`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        const persisted: Parking360Access[] = await response.json();
        if (!response.ok || !Array.isArray(persisted)) throw new Error("Không tải được cấu hình đã lưu.");
        setExportAccess(persisted);
        if (saveStatus === 409) {
          setExportAccessError(`${saveError} Đã tải lại cấu hình mới nhất; hãy kiểm tra trước khi gửi lại.`);
          setReloadVersion((value) => value + 1);
        } else if (persisted.length === desired.length && desired.every((item) =>
          persisted.some((saved) => saved.role === item.role
            && saved.canView === item.canView && saved.canDownload === item.canDownload))) {
          announcePortalAccessChange();
          setExportAccessMessage("Phản hồi lưu bị gián đoạn; đã đối chiếu và xác nhận cấu hình đã được lưu.");
          setReloadVersion((value) => value + 1);
        } else setExportAccessError(`${saveError} Đã tải lại cấu hình thực tế từ máy chủ; thay đổi chưa được xác nhận.`);
      } catch {
        setExportAccessError("Không xác định được kết quả lưu và không tải được trạng thái máy chủ. Hãy đối chiếu lại cấu hình trước khi lưu tiếp.");
      }
    } finally {
      setSavingExportAccess(false);
    }
  };

  const updateCardAccess = (role: UserRole, enabled: boolean) =>
    setCardAccess((rows) => rows.map((row) => row.role === role ? { ...row, enabled } : row));
  const updateExportAccess = (role: UserRole, field: "canView" | "canDownload", enabled: boolean) =>
    setExportAccess((rows) => rows.map((row) => row.role === role
      ? { ...row, [field]: enabled, ...(field === "canView" && !enabled ? { canDownload: false } : {}) }
      : row));

  const query = search.trim().toLocaleLowerCase("vi");
  const groups = useMemo(() => PORTAL_NAV_GROUPS[selectedRole]
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (!item.path || !roleCanOpen(item.path as PortalRoutePath, selectedRole)) return false;
        return !query || `${item.name} ${item.hint ?? ""} ${item.folder ?? ""} ${item.path}`.toLocaleLowerCase("vi").includes(query);
      }),
    }))
    .filter((group) => group.items.length > 0), [selectedRole, query]);
  const routeCount = groups.reduce((total, group) => total + group.items.length, 0);

  return (
    <main className="space-y-5" data-testid="super-admin-roles">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Người dùng & phân quyền</p>
        <h1 className="mt-1 text-2xl font-bold text-foreground">Cấu hình giao diện & chức năng portal</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Bật/tắt các module hiện có quyền portal độc lập. Khi tắt, menu và trang bị ẩn; API tương ứng từ chối truy cập.
        </p>
      </header>

      <section className="space-y-4" aria-label="Cấu hình module theo portal">
        <div className="grid gap-4 xl:grid-cols-2">
          <section className="overflow-hidden rounded-2xl border border-border bg-card">
            <div className="flex items-start gap-3 border-b border-border p-4">
              <Ticket className="mt-0.5 h-5 w-5 text-primary" />
              <div>
                <h2 className="font-semibold text-foreground">Card & Pass</h2>
                <p className="mt-1 text-xs text-muted-foreground">Bật hoặc tắt menu, trang và API Card & Pass theo vai trò.</p>
              </div>
            </div>
            {loadingCardAccess ? <p className="p-4 text-sm text-muted-foreground" role="status">Đang tải quyền Card & Pass…</p> : (
              <>
                {cardAccessError && <p className="m-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{cardAccessError}</p>}
                <div className="divide-y divide-border px-4">
                  {ROLES.map((role) => {
                    const row = cardAccess.find((item) => item.role === role);
                    return <label key={role} className="flex min-h-12 items-center justify-between gap-3 py-2 text-sm">
                      <span className="font-medium">{ROLE_LABELS[role]}</span>
                      <input
                        type="checkbox"
                        aria-label={`Bật Card & Pass cho ${ROLE_LABELS[role]}`}
                        checked={role === "super_admin" || row?.enabled === true}
                        disabled={role === "super_admin" || !row || Boolean(cardAccessError) || savingCardAccess}
                        onChange={(event) => updateCardAccess(role, event.target.checked)}
                        className="h-4 w-4 accent-primary"
                      />
                    </label>;
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4">
                  <p className="text-xs text-muted-foreground" role="status">{cardAccessMessage}</p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => { setCardAccessMessage(""); setExportAccessMessage(""); setCardAccessError(""); setExportAccessError(""); setLoadingCardAccess(true); setLoadingExportAccess(true); setReloadVersion((value) => value + 1); }} disabled={savingCardAccess || savingExportAccess || loadingCardAccess || loadingExportAccess} className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50">Đối chiếu đã lưu</button>
                    <button type="button" onClick={() => void saveCardAccess()} disabled={savingCardAccess || loadingCardAccess || Boolean(cardAccessError)} className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                      {savingCardAccess ? "Đang lưu…" : "Lưu Card & Pass"}
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>

          <section className="overflow-hidden rounded-2xl border border-border bg-card">
            <div className="flex items-start gap-3 border-b border-border p-4">
              <ArrowDownToLine className="mt-0.5 h-5 w-5 text-primary" />
              <div>
                <h2 className="font-semibold text-foreground">Parking 360 Data Export</h2>
                <p className="mt-1 text-xs text-muted-foreground">Quyền xem và tải báo cáo được lưu riêng; tải chỉ bật khi quyền xem đã bật.</p>
              </div>
            </div>
            {loadingExportAccess ? <p className="p-4 text-sm text-muted-foreground" role="status">Đang tải quyền Parking 360…</p> : (
              <>
                {exportAccessError && <p className="m-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{exportAccessError}</p>}
                <div className="hidden grid-cols-[1fr_5.5rem_5.5rem] gap-2 border-b border-border bg-secondary/30 px-4 py-2 text-xs font-semibold text-muted-foreground sm:grid">
                  <span>Portal</span><span className="text-center">Xem</span><span className="text-center">Tải</span>
                </div>
                <div className="divide-y divide-border px-4">
                  {ROLES.map((role) => {
                    const row = exportAccess.find((item) => item.role === role);
                    const locked = role === "super_admin";
                    return <div key={role} className="grid min-h-12 grid-cols-[1fr_5.5rem_5.5rem] items-center gap-2 py-2 text-sm">
                      <span className="font-medium">{ROLE_LABELS[role]}{locked && <span className="ml-2 text-xs text-muted-foreground">Luôn bật</span>}</span>
                      <label className="flex items-center justify-center gap-1 text-xs sm:justify-self-center">
                        <span className="sm:sr-only">Xem</span>
                        <input type="checkbox" aria-label={`Cho phép xem Parking 360 cho ${ROLE_LABELS[role]}`} checked={locked || row?.canView === true} disabled={locked || !row || Boolean(exportAccessError) || savingExportAccess} onChange={(event) => updateExportAccess(role, "canView", event.target.checked)} className="h-4 w-4 accent-primary" />
                      </label>
                      <label className="flex items-center justify-center gap-1 text-xs sm:justify-self-center">
                        <span className="sm:sr-only">Tải</span>
                        <input type="checkbox" aria-label={`Cho phép tải Parking 360 cho ${ROLE_LABELS[role]}`} checked={locked || row?.canDownload === true} disabled={locked || !row?.canView || Boolean(exportAccessError) || savingExportAccess} onChange={(event) => updateExportAccess(role, "canDownload", event.target.checked)} className="h-4 w-4 accent-primary" />
                      </label>
                    </div>;
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4">
                  <p className="text-xs text-muted-foreground" role="status">{exportAccessMessage}</p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => { setCardAccessMessage(""); setExportAccessMessage(""); setCardAccessError(""); setExportAccessError(""); setLoadingCardAccess(true); setLoadingExportAccess(true); setReloadVersion((value) => value + 1); }} disabled={savingCardAccess || savingExportAccess || loadingCardAccess || loadingExportAccess} className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50">Đối chiếu đã lưu</button>
                    <button type="button" onClick={() => void saveExportAccess()} disabled={savingExportAccess || loadingExportAccess || Boolean(exportAccessError)} className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                      {savingExportAccess ? "Đang lưu…" : "Lưu Parking 360"}
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4">
          <div>
            <h2 className="font-semibold text-foreground">Lịch sử thay đổi quyền portal</h2>
            <p className="mt-1 text-xs text-muted-foreground">Hiển thị người thực hiện, thời điểm và thay đổi quyền gần đây; chỉ Super Admin có thể xem.</p>
          </div>
          <button
            type="button"
            onClick={() => void downloadAccessHistory()}
            disabled={loadingAccessHistory || Boolean(accessHistoryError) || visibleAccessHistory.length === 0}
            data-testid="button-download-portal-access-history"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm font-semibold text-foreground transition-colors hover:bg-secondary/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ArrowDownToLine className="h-4 w-4" />
            Tải CSV
          </button>
        </div>
        <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-2 xl:grid-cols-4">
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Module
            <select aria-label="Lọc lịch sử theo module" value={historyModule} onChange={(event) => setHistoryModule(event.target.value as typeof historyModule)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm text-foreground">
              <option value="all">Tất cả module</option>
              <option value="card_pass">Card & Pass</option>
              <option value="parking_360">Parking 360 Data Export</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Vai trò
            <select aria-label="Lọc lịch sử theo vai trò" value={historyRole} onChange={(event) => setHistoryRole(event.target.value as typeof historyRole)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm text-foreground">
              <option value="all">Tất cả vai trò</option>
              {ROLES.filter((role) => role !== "super_admin").map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Từ ngày
            <input aria-label="Lọc lịch sử từ ngày" type="date" value={historyFromDate} onChange={(event) => setHistoryFromDate(event.target.value)} max={historyToDate || undefined} className="h-10 rounded-lg border border-border bg-background px-3 text-sm text-foreground" />
          </label>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Đến ngày
            <input aria-label="Lọc lịch sử đến ngày" type="date" value={historyToDate} onChange={(event) => setHistoryToDate(event.target.value)} min={historyFromDate || undefined} className="h-10 rounded-lg border border-border bg-background px-3 text-sm text-foreground" />
          </label>
          <p className="text-xs text-muted-foreground sm:col-span-2 xl:col-span-4">
            Ngày lọc và thời gian lịch sử theo giờ Việt Nam (UTC+7).
          </p>
        </div>
        {accessHistoryError ? (
          <p className="m-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{accessHistoryError}</p>
        ) : loadingAccessHistory ? (
          <p className="p-4 text-sm text-muted-foreground" role="status">Đang tải lịch sử quyền portal…</p>
        ) : visibleAccessHistory.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Chưa có thay đổi quyền portal được ghi nhận.</p>
        ) : (
          <ol className="divide-y divide-border">
            {visibleAccessHistory.map((event) => (
              <li key={`${event.source}-${event.id}`} className="space-y-2 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <p className="text-sm font-semibold text-foreground">
                    {event.source === "card_pass" ? "Card & Pass" : "Parking 360 Data Export"}
                    <span className="font-normal text-muted-foreground"> · {event.actor?.name ?? "Tài khoản không xác định"}</span>
                  </p>
                  <time className="text-xs text-muted-foreground" dateTime={event.createdAt}>
                    {new Intl.DateTimeFormat("vi-VN", {
                      timeZone: VIETNAM_TIME_ZONE,
                      dateStyle: "short",
                      timeStyle: "medium",
                    }).format(new Date(event.createdAt))}
                  </time>
                </div>
                {event.actor?.email && <p className="text-xs text-muted-foreground">{event.actor.email}</p>}
                <ul className="flex flex-wrap gap-2">
                  {event.changes.map((change) => {
                    const fields = event.source === "card_pass"
                      ? [`Module: ${change.before.enabled ? "Bật" : "Tắt"} → ${change.after.enabled ? "Bật" : "Tắt"}`]
                      : [
                        `Xem: ${change.before.canView ? "Bật" : "Tắt"} → ${change.after.canView ? "Bật" : "Tắt"}`,
                        `Tải: ${change.before.canDownload ? "Bật" : "Tắt"} → ${change.after.canDownload ? "Bật" : "Tắt"}`,
                      ].filter((value, index) => {
                        const key = index === 0 ? "canView" : "canDownload";
                        return change.before[key] !== change.after[key];
                      });
                    return (
                      <li key={change.role} className="rounded-md bg-secondary/60 px-2 py-1 text-xs text-foreground">
                        {ROLE_LABELS[change.role as UserRole] ?? change.role}: {fields.join(" · ")}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ol>
        )}
        {!accessHistoryError && hasMoreHistory && (
          <div className="border-t border-border p-4 text-center">
            <button type="button" onClick={() => void loadOlderHistory()} disabled={loadingMoreHistory}
              className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-foreground disabled:opacity-50">
              {loadingMoreHistory ? "Đang tải thêm…" : "Tải các thay đổi cũ hơn"}
            </button>
          </div>
        )}
        {historyDownloadError && <p className="m-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{historyDownloadError}</p>}
      </section>

      <section role="status" className="flex items-start gap-3 rounded-xl border border-sky-500/25 bg-sky-500/5 p-4">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
        <div className="text-sm">
          <p className="font-semibold text-foreground">Phạm vi quyền của vai trò vẫn được giữ nguyên</p>
          <p className="mt-1 text-muted-foreground">
            Bảng dưới đây dùng để đối chiếu các trang đã khai báo cho từng vai trò. Những menu nghiệp vụ khác vẫn theo quyền vai trò hiện hành; cấu hình module không tự cấp thêm quyền.
          </p>
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" aria-label="Chọn vai trò">
        {ROLES.map((role) => {
          const count = PORTAL_NAV_GROUPS[role].reduce(
            (total, group) => total + group.items.filter((item) =>
              item.path && roleCanOpen(item.path as PortalRoutePath, role)).length,
            0,
          );
          return (
            <button
              key={role}
              type="button"
              aria-pressed={selectedRole === role}
              onClick={() => setSelectedRole(role)}
              className={`rounded-xl border p-4 text-left transition-colors ${
                selectedRole === role ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-secondary/50"
              }`}
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <ShieldCheck className="h-4 w-4 text-primary" />{ROLE_LABELS[role]}
              </span>
              <span className="mt-2 block text-2xl font-bold text-foreground">{count}</span>
              <span className="mt-1 block text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[role]} · màn hình</span>
            </button>
          );
        })}
      </section>

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <div>
            <h2 className="font-semibold text-foreground">{ROLE_LABELS[selectedRole]}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{routeCount} màn hình phù hợp bộ lọc</p>
          </div>
          <label className="relative block w-full sm:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Tìm tên màn hình hoặc đường dẫn"
              className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm outline-none focus:border-primary"
              aria-label="Tìm phạm vi truy cập"
            />
          </label>
        </div>

        <div className="divide-y divide-border">
          {groups.map((group) => (
            <section key={group.label} aria-label={group.label}>
              <h3 className="bg-secondary/30 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.label}</h3>
              <ul className="divide-y divide-border/70">
                {group.items.map((item) => (
                  <li key={`${item.path}?${item.query ?? ""}#${item.name}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="text-sm font-medium text-foreground">{item.folder ? `${item.folder} › ${item.name}` : item.name}</span>
                    <code className="text-xs text-muted-foreground">{item.path}{item.query ? `?${item.query}` : ""}</code>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {groups.length === 0 && (
            <p className="p-8 text-center text-sm text-muted-foreground">Không có màn hình nào khớp với nội dung tìm kiếm.</p>
          )}
        </div>
      </section>
    </main>
  );
}
