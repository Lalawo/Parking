import { useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, CheckCircle2, Clock3, Cpu, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { getGetLocalInstallationQueryKey, getListLocalInstallationsQueryKey, useGetLocalInstallation, useListLocalInstallations, type LocalCoreTimelineEvent, type LocalInstallation } from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import InstallationProjects from "./installation-projects";
import LocalCoreDeployments from "./local-core-deployments";
import { PortalDataError } from "@/components/portal-data-error";

type Status = LocalInstallation["status"];
const STATUS_LABEL: Record<Status, string> = {
  online: "Đang kết nối",
  delayed: "Heartbeat chậm",
  offline: "Mất kết nối",
  never_seen: "Chưa từng kết nối",
};
const STATUS_CLASS: Record<Status, string> = {
  online: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700",
  delayed: "border-amber-500/30 bg-amber-500/10 text-amber-700",
  offline: "border-rose-500/30 bg-rose-500/10 text-rose-700",
  never_seen: "border-border bg-muted text-muted-foreground",
};

function formatDate(value?: string | null) {
  return value ? new Date(value).toLocaleString("vi-VN") : "Chưa ghi nhận";
}

const SEVERITY_LABEL: Record<string, string> = {
  low: "Thông tin",
  medium: "Cần theo dõi",
  high: "Nghiêm trọng",
  critical: "Khẩn cấp",
};

const SEVERITY_CLASS: Record<string, string> = {
  low: "border-sky-500/30 bg-sky-500/10 text-sky-700",
  medium: "border-amber-500/30 bg-amber-500/10 text-amber-700",
  high: "border-rose-500/30 bg-rose-500/10 text-rose-700",
  critical: "border-rose-700/40 bg-rose-700/10 text-rose-800",
};

const EVENT_LABEL: Record<string, string> = {
  heartbeat: "Heartbeat",
  service_started: "Dịch vụ khởi động",
  service_restart: "Dịch vụ khởi động lại",
  local_core_heartbeat_missed: "Mất heartbeat",
  local_core_version_unsupported: "Phiên bản không được hỗ trợ",
  software_version_changed: "Thay đổi phiên bản",
};

const EVENT_STATUS_LABEL: Record<string, string> = {
  received: "Đã nhận",
  observed: "Đã ghi nhận",
  accepted: "Đã đồng bộ",
  duplicate: "Đã đồng bộ trước đó",
  failed: "Thất bại",
  conflict: "Xung đột",
  open: "Đang mở",
  acknowledged: "Đã tiếp nhận",
  resolved: "Đã xử lý",
  reported: "Đã báo cáo",
};

function eventTypeLabel(eventType: string) {
  if (EVENT_LABEL[eventType]) return EVENT_LABEL[eventType];
  if (eventType.startsWith("sync_")) return `Đồng bộ · ${eventType.slice(5)}`;
  return eventType.replaceAll("_", " ");
}

export default function TechInstallationsLive() {
  const token = useAuthStore((state) => state.token);
  const [status, setStatus] = useState<Status | "all">("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [olderEvents, setOlderEvents] = useState<LocalCoreTimelineEvent[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [olderStarted, setOlderStarted] = useState(false);
  const [olderHasMore, setOlderHasMore] = useState(true);
  const [olderLoading, setOlderLoading] = useState(false);
  const [olderError, setOlderError] = useState("");
  const queryParams = useMemo(() => ({ status: status === "all" ? undefined : status }), [status]);
  const listQuery = useListLocalInstallations(queryParams, {
    query: { queryKey: getListLocalInstallationsQueryKey(queryParams), refetchInterval: 300_000, refetchOnWindowFocus: true },
  });
  const detailQuery = useGetLocalInstallation(selectedId ?? 0, {
    query: {
      queryKey: getGetLocalInstallationQueryKey(selectedId ?? 0),
      enabled: selectedId !== null,
      refetchInterval: 300_000,
      refetchOnWindowFocus: true,
    },
  });
  const installations = listQuery.data ?? [];
  useEffect(() => {
    setOlderEvents([]);
    setOlderCursor(null);
    setOlderStarted(false);
    setOlderHasMore(true);
    setOlderError("");
  }, [selectedId]);
  const filtered = installations.filter((installation) => {
    const q = search.trim().toLocaleLowerCase("vi");
    return !q || `${installation.name} ${installation.lotName} ${installation.partnerName} ${installation.city}`.toLocaleLowerCase("vi").includes(q);
  });
  const counts = [
    { label: "Trong phạm vi được giao", value: installations.length, icon: Cpu },
    { label: "Đang kết nối", value: installations.filter((item) => item.status === "online").length, icon: CheckCircle2 },
    { label: "Cần chú ý", value: installations.filter((item) => item.status === "delayed" || item.status === "offline").length, icon: AlertTriangle },
    { label: "Lỗi đồng bộ", value: installations.reduce((sum, item) => sum + item.errorCount, 0), icon: Activity },
  ];
  const timelineEvents = [...(detailQuery.data?.timelineEvents ?? []), ...olderEvents];
  const canLoadOlder = olderStarted ? olderHasMore : Boolean(detailQuery.data?.timelineNextCursor);
  const loadOlderEvents = async () => {
    if (selectedId === null || !token || olderLoading || !canLoadOlder) return;
    const cursor = olderStarted ? olderCursor : detailQuery.data?.timelineNextCursor;
    if (!cursor) {
      setOlderHasMore(false);
      return;
    }
    setOlderLoading(true);
    setOlderError("");
    try {
      const response = await fetch(`/api/local-core/installations/${selectedId}/events/${encodeURIComponent(cursor)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Không tải được lịch sử cũ hơn.");
      const page = await response.json() as {
        items: typeof olderEvents;
        nextCursor: string | null;
        hasMore: boolean;
      };
      setOlderEvents((current) => {
        const known = new Set(current.map((event) => event.id));
        return [...current, ...page.items.filter((event) => !known.has(event.id))];
      });
      setOlderCursor(page.nextCursor);
      setOlderStarted(true);
      setOlderHasMore(page.hasMore && Boolean(page.nextCursor));
    } catch (error) {
      setOlderError(error instanceof Error ? error.message : "Không tải được lịch sử cũ hơn.");
    } finally {
      setOlderLoading(false);
    }
  };

  return (
    <main className="space-y-5" data-testid="tech-installations-live">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Kỹ thuật · Local Core</p>
          <h1 className="mt-1 text-2xl font-bold">Cài đặt Local Core được giao</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Trạng thái lấy từ heartbeat và đồng bộ thật. Phạm vi danh sách do API giới hạn theo các bãi được phân công.</p>
        </div>
        <button type="button" onClick={() => {
          void listQuery.refetch();
          if (selectedId !== null) void detailQuery.refetch();
        }} disabled={listQuery.isFetching || detailQuery.isFetching} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm font-semibold hover:bg-muted disabled:opacity-60" data-testid="button-refresh-tech-installations">
          <RefreshCw className={`h-4 w-4 ${listQuery.isFetching ? "animate-spin" : ""}`} /> Làm mới
        </button>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Tổng quan cài đặt">
        {counts.map(({ label, value, icon: Icon }) => <article key={label} className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-sm text-muted-foreground"><span>{label}</span><Icon className="h-4 w-4 text-primary" /></div>
          <p className="mt-2 text-2xl font-bold tabular-nums">{value}</p>
        </article>)}
      </section>

      {listQuery.isError && <PortalDataError error={listQuery.error} message="Không tải được danh sách cài đặt. Không thay bằng dữ liệu mẫu."
        forbiddenMessage="Tài khoản không được phân công xem các cài đặt này. Kiểm tra phạm vi cài đặt với Super Admin."
        onRetry={() => void listQuery.refetch()} />}

      <InstallationProjects installations={installations} />
      <LocalCoreDeployments />

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(300px,0.8fr)]">
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap gap-3 border-b border-border p-4">
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm node, bãi, đối tác, tỉnh/thành" aria-label="Tìm cài đặt Local Core" className="min-h-10 min-w-56 flex-1 rounded-lg border border-input bg-background px-3 text-sm" />
            <select value={status} onChange={(event) => setStatus(event.target.value as Status | "all")} aria-label="Lọc trạng thái kết nối" className="min-h-10 rounded-lg border border-input bg-background px-3 text-sm">
              <option value="all">Tất cả trạng thái</option>
              {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          {listQuery.isLoading ? <p className="p-6 text-sm text-muted-foreground">Đang tải dữ liệu được phân quyền…</p>
            : filtered.length === 0 ? <div className="p-8 text-center">
              <Cpu className="mx-auto h-8 w-8 text-muted-foreground" />
              <p className="mt-2 font-semibold">{installations.length ? "Không có kết quả phù hợp" : "Chưa có cài đặt nào được phân công"}</p>
              <p className="mt-1 text-sm text-muted-foreground">{installations.length ? "Thử thay đổi từ khóa hoặc bộ lọc." : "Dữ liệu chỉ xuất hiện sau khi Super Admin gán Local Core cho bãi và kỹ thuật viên."}</p>
            </div> : <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground"><tr>
                  <th className="px-4 py-3">Cài đặt / bãi</th><th className="px-4 py-3">Đối tác</th><th className="px-4 py-3">Kết nối</th><th className="px-4 py-3">Phiên bản</th><th className="px-4 py-3">Đồng bộ</th>
                </tr></thead>
                <tbody>{filtered.map((item) => <tr key={item.id} className={`cursor-pointer border-t border-border/70 hover:bg-muted/30 ${selectedId === item.id ? "bg-primary/5" : ""}`} onClick={() => setSelectedId(item.id)} data-testid={`row-tech-installation-${item.id}`}>
                  <td className="px-4 py-3"><p className="font-semibold">{item.name}</p><p className="text-xs text-muted-foreground">{item.lotName} · {item.city}</p></td>
                  <td className="px-4 py-3">{item.partnerName}</td>
                  <td className="px-4 py-3"><span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs font-semibold ${STATUS_CLASS[item.status]}`}>{item.status === "online" ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}{STATUS_LABEL[item.status]}</span></td>
                  <td className="px-4 py-3">{item.softwareVersion ?? "Chưa báo phiên bản"}{item.upgradeRequired && <span className="ml-2 text-xs font-semibold text-amber-700">Cần nâng cấp</span>}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">{formatDate(item.lastSyncAt)}</td>
                </tr>)}</tbody>
              </table>
            </div>}
          <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">Cập nhật tự động mỗi 30 giây. Chỉ hiển thị số liệu telemetry đã nhận từ Local Core.</p>
        </div>

        <aside className="rounded-xl border border-border bg-card p-4" aria-label="Chi tiết cài đặt">
          <h2 className="font-bold">Chi tiết cài đặt</h2>
          {selectedId === null ? <p className="mt-3 text-sm text-muted-foreground">Chọn một dòng để xem heartbeat, đồng bộ và cảnh báo.</p>
            : detailQuery.isLoading ? <p className="mt-3 text-sm text-muted-foreground">Đang tải chi tiết…</p>
              : detailQuery.isError ? <PortalDataError error={detailQuery.error} message="Không thể tải chi tiết cài đặt."
                forbiddenMessage="Cài đặt này nằm ngoài phạm vi được phân công cho tài khoản kỹ thuật."
                onRetry={() => void detailQuery.refetch()} className="mt-3" />
                : !detailQuery.data ? <p role="alert" className="mt-3 text-sm text-rose-700">Không có dữ liệu chi tiết cho cài đặt này.</p>
                : <>
                <dl className="mt-3 divide-y divide-border text-sm">
                  <div className="py-3"><dt className="text-muted-foreground">Node</dt><dd className="mt-1 font-semibold">{detailQuery.data.name}</dd></div>
                  <div className="py-3"><dt className="text-muted-foreground">Bãi / đối tác</dt><dd className="mt-1 font-semibold">{detailQuery.data.lotName} · {detailQuery.data.partnerName}</dd></div>
                  <div className="py-3"><dt className="text-muted-foreground">Heartbeat gần nhất</dt><dd className="mt-1 flex items-center gap-2"><Clock3 className="h-4 w-4" />{formatDate(detailQuery.data.lastHeartbeatAt)}</dd></div>
                  <div className="py-3"><dt className="text-muted-foreground">Đồng bộ gần nhất</dt><dd className="mt-1">{formatDate(detailQuery.data.lastSyncAt)}</dd></div>
                  <div className="py-3"><dt className="text-muted-foreground">Sự kiện lỗi</dt><dd className="mt-1 font-semibold">{detailQuery.data.errorCount}</dd></div>
                  <div className="py-3"><dt className="text-muted-foreground">Chính sách offline</dt><dd className="mt-1">{detailQuery.data.offlineAccessMode}</dd></div>
                 </dl>
                <section className="mt-5 border-t border-border pt-4" aria-label="Lịch sử heartbeat và đồng bộ">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold">Lịch sử sự kiện</h3>
                      <p className="mt-1 text-xs text-muted-foreground">Heartbeat, khởi động dịch vụ, đồng bộ và cảnh báo.</p>
                    </div>
                    <button type="button" onClick={() => void detailQuery.refetch()} disabled={detailQuery.isFetching} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-semibold hover:bg-muted disabled:opacity-60" data-testid="button-refresh-installation-history">
                      <RefreshCw className={`h-3.5 w-3.5 ${detailQuery.isFetching ? "animate-spin" : ""}`} /> Làm mới
                    </button>
                  </div>
                  {timelineEvents.length === 0
                    ? <p className="mt-3 rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground" data-testid="empty-installation-history">
                      Chưa có sự kiện heartbeat hoặc đồng bộ được ghi nhận cho cài đặt này.
                    </p>
                    : <ol className="mt-3 max-h-[28rem] space-y-3 overflow-y-auto" data-testid="installation-history">
                      {timelineEvents.map((event) => (
                        <li key={event.id} className="rounded-lg border border-border/70 p-3" data-testid={`installation-event-${event.id}`}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-semibold">{eventTypeLabel(event.eventType)}</p>
                            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${SEVERITY_CLASS[event.severity] ?? SEVERITY_CLASS.low}`}>
                              {SEVERITY_LABEL[event.severity] ?? event.severity}
                            </span>
                          </div>
                          <p className="mt-1 text-sm text-muted-foreground">{event.message}</p>
                          <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                            <time dateTime={event.occurredAt}>{formatDate(event.occurredAt)}</time>
                            <span>Trạng thái: {EVENT_STATUS_LABEL[event.status] ?? event.status}</span>
                          </div>
                        </li>
                      ))}
                    </ol>}
                  {olderError && <p role="alert" className="mt-3 text-sm text-rose-700">{olderError}</p>}
                  {canLoadOlder && <button type="button" onClick={() => void loadOlderEvents()} disabled={olderLoading} className="mt-3 min-h-10 w-full rounded-lg border border-border px-3 text-sm font-semibold hover:bg-muted disabled:opacity-60" data-testid="button-load-older-installation-events">
                    {olderLoading ? "Đang tải…" : "Tải sự kiện cũ hơn"}
                  </button>}
                  <p className="mt-2 text-xs text-muted-foreground">Tự tải lại mỗi 30 giây. Lịch sử bắt đầu được ghi từ khi tính năng này được bật.</p>
                </section>
                </>}
        </aside>
      </section>
    </main>
  );
}
