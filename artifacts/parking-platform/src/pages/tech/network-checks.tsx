import { useCallback, useEffect, useState } from "react";
import { Activity, CheckCircle2, ChevronDown, ChevronUp, Clock3, History, LoaderCircle, RefreshCw, Wifi, WifiOff, XCircle } from "lucide-react";
import {
  getListAssignedLocalInstallationDiagnosticsQueryKey,
  getListLocalInstallationDiagnosticHistoryQueryKey,
  getListLocalInstallationsQueryKey,
  useListAssignedLocalInstallationDiagnostics,
  useListLocalInstallationDiagnosticHistory,
  useListLocalInstallations,
  type LocalCoreClockDiagnosticCheck,
  type LocalCoreDiagnosticCheck,
  type LocalInstallationDiagnosticHistoryRecord,
  type LocalInstallationDiagnostics,
} from "@workspace/api-client-react";
import { PortalDataError } from "@/components/portal-data-error";

type CloudCheck = { state: "checking" | "ok" | "error"; latencyMs?: number; checkedAt?: Date; message?: string };

const CLOCK_MEASUREMENT_STALE_AFTER_MS = 2 * 60 * 1000;

const dateTime = (value?: string | null) => value
  ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short", hour12: false }).format(new Date(value))
  : "Chưa có dữ liệu";

const elapsedLabel = (milliseconds: number) => {
  const seconds = Math.floor(milliseconds / 1000);
  if (seconds < 60) return `${seconds} giây`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} phút${seconds % 60 ? ` ${seconds % 60} giây` : ""}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ""}`;
  const days = Math.floor(hours / 24);
  return `${days} ngày${hours % 24 ? ` ${hours % 24} giờ` : ""}`;
};

const percent = (value?: number) => value === undefined
  ? "Chưa có kết quả"
  : `${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 }).format(value)}%`;

function CheckResult({ title, check, children }: {
  title: string;
  check: LocalCoreDiagnosticCheck;
  children?: React.ReactNode;
}) {
  const label = check.status === "ok" ? "Đạt" : check.status === "error" ? "Lỗi kiểm tra" : "Chưa thể kiểm tra";
  const color = check.status === "ok" ? "text-emerald-700" : check.status === "error" ? "text-rose-700" : "text-amber-700";
  return <div className="rounded-lg border border-border p-3">
    <div className="flex items-start justify-between gap-3">
      <p className="font-medium">{title}</p>
      <span className={`text-xs font-semibold ${color}`}>{label}</span>
    </div>
    <div className="mt-2 text-sm text-muted-foreground">{children ?? "Không có chi tiết bổ sung."}</div>
    <p className="mt-2 text-xs text-muted-foreground">Kiểm tra lúc {dateTime(check.checkedAt)} · {check.durationMs} ms</p>
  </div>;
}

function ClockMeasurementAge({ check, now }: { check: LocalCoreClockDiagnosticCheck; now: number }) {
  if (check.status === "unavailable" || check.offsetMs === undefined) {
    return <p className="mt-2 text-xs font-medium text-amber-700" data-testid="clock-measurement-unavailable">
      Độ mới không khả dụng · chưa có số đo độ lệch đồng hồ.
    </p>;
  }

  const checkedAt = Date.parse(check.checkedAt);
  if (!Number.isFinite(checkedAt) || checkedAt > now) {
    return <p className="mt-2 text-xs font-medium text-amber-700" data-testid="clock-measurement-age-unknown">
      Chưa xác định được tuổi số đo đồng hồ.
    </p>;
  }

  const ageMs = now - checkedAt;
  const isStale = ageMs >= CLOCK_MEASUREMENT_STALE_AFTER_MS;
  return <p
    className={`mt-2 text-xs font-medium ${isStale ? "text-amber-700" : "text-emerald-700"}`}
    data-testid="clock-measurement-age"
    data-freshness={isStale ? "stale" : "current"}
  >
    {isStale
      ? `Số đo đã cũ · đo cách đây ${elapsedLabel(ageMs)}. Không dùng số đo này làm căn cứ chỉnh giờ; chờ agent gửi phép đo mới.`
      : `Số đo hiện tại · đo cách đây ${elapsedLabel(ageMs)}.`}
  </p>;
}

function clockUnavailableReason(check: LocalCoreClockDiagnosticCheck) {
  if (check.status !== "unavailable") {
    return "Không có số đo độ lệch.";
  }
  if (check.unavailableReason === "cloud_health_failed") {
    return "Không kiểm tra được trạng thái Cloud API.";
  }
  if (check.unavailableReason === "cloud_time_unavailable") {
    return "Cloud API không cung cấp thời gian hợp lệ.";
  }
  return "Không có số đo độ lệch.";
}

function ConnectionLabel({ item }: { item: LocalInstallationDiagnostics }) {
  const status = item.connectionStatus;
  const text = status === "connected" ? "Đang kết nối" : status === "disconnected" ? "Mất kết nối" : "Chưa có agent";
  const color = status === "connected" ? "text-emerald-700" : status === "disconnected" ? "text-rose-700" : "text-amber-700";
  return <span className={`text-sm font-semibold ${color}`}>{text}</span>;
}

function adapterStateLabel(state: string) {
  if (state === "connected") return "Đang kết nối";
  if (state === "disabled") return "Đã tắt (không kết nối)";
  if (state === "disconnected") return "Ngắt kết nối";
  return "Không xác định (chưa xác nhận kết nối)";
}

function DiagnosticHistory({ installationId }: { installationId: number }) {
  const [expanded, setExpanded] = useState(false);
  const query = useListLocalInstallationDiagnosticHistory(installationId, {
    query: {
      queryKey: getListLocalInstallationDiagnosticHistoryQueryKey(installationId),
      enabled: expanded,
    },
  });
  const statusLabel = (status: string) => status === "ok" ? "Đạt" : status === "error" ? "Lỗi" : "Chưa thể kiểm tra";

  return <section className="mt-4 border-t border-border pt-3">
    <button
      type="button"
      className="inline-flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm font-medium text-primary hover:bg-muted"
      aria-expanded={expanded}
      aria-controls={`diagnostic-history-${installationId}`}
      data-testid={`toggle-diagnostic-history-${installationId}`}
      onClick={() => setExpanded((current) => !current)}
    >
      <History className="h-4 w-4" />
      {expanded ? "Ẩn lịch sử chẩn đoán" : "Xem lịch sử chẩn đoán"}
      {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
    </button>
    {expanded && <div id={`diagnostic-history-${installationId}`} className="mt-2 space-y-2">
      {query.isLoading
        ? <p className="inline-flex items-center gap-2 p-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" />Đang tải lịch sử…</p>
        : query.isError
          ? <PortalDataError error={query.error} message="Không tải được lịch sử chẩn đoán."
            onRetry={() => void query.refetch()} className="p-3" />
          : query.data?.length
            ? <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[600px] text-left text-xs">
                <thead className="bg-muted/50 text-muted-foreground"><tr>
                  <th className="p-2.5">Nhận lúc</th><th className="p-2.5">DNS</th><th className="p-2.5">Đồng hồ</th><th className="p-2.5">Tài nguyên</th><th className="p-2.5">Adapter</th>
                </tr></thead>
                <tbody>{query.data.map((record: LocalInstallationDiagnosticHistoryRecord) => <tr key={record.id} className="border-t border-border/70">
                  <td className="whitespace-nowrap p-2.5">{dateTime(record.receivedAt)}</td>
                  <td className="p-2.5">{statusLabel(record.checks.dns.status)}</td>
                  <td className="p-2.5">
                    <span>{statusLabel(record.checks.clock.status)}</span>
                    {record.checks.clock.status === "unavailable" && <p
                      className="mt-1 text-muted-foreground"
                      data-testid="historical-clock-unavailable-reason"
                    >
                      {clockUnavailableReason(record.checks.clock)}
                    </p>}
                  </td>
                  <td className="p-2.5">{statusLabel(record.checks.resources.status)}</td>
                  <td className="p-2.5">{statusLabel(record.checks.adapters.status)}</td>
                </tr>)}</tbody>
              </table>
              <p className="border-t border-border px-2.5 py-2 text-xs text-muted-foreground">
                Hiển thị tối đa 20 báo cáo gần nhất; dữ liệu được lưu tối đa 90 ngày.
              </p>
            </div>
            : <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">Chưa có lịch sử chẩn đoán cho installation này.</p>}
    </div>}
  </section>;
}

function WorkstationDiagnostics({ item, now }: { item: LocalInstallationDiagnostics; now: number }) {
  const rejectionNotice = item.diagnosticRejection && (
    <div
      role="alert"
      className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-900"
      data-testid="diagnostic-rejection"
    >
      <p className="font-semibold">Báo cáo chẩn đoán gần nhất bị từ chối</p>
      <p className="mt-1">
        Trường <code className="rounded bg-amber-500/10 px-1 py-0.5 font-mono text-xs">{item.diagnosticRejection.field}</code>
        {" "}{item.diagnosticRejection.reason}.
      </p>
      <p className="mt-1 text-xs text-amber-800">Nhận lúc {dateTime(item.diagnosticRejection.rejectedAt)}. Gửi báo cáo đã sửa để xóa cảnh báo này.</p>
    </div>
  );

  if (!item.checks) {
    return <article className="rounded-xl border border-border bg-card p-4" data-testid={`diagnostics-${item.installationId}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h3 className="font-semibold">{item.name}</h3><p className="text-sm text-muted-foreground">{item.lotName}</p></div>
        <ConnectionLabel item={item} />
      </div>
      <p className="mt-3 text-sm text-muted-foreground">
        {item.connectionStatus === "disconnected"
          ? `Báo cáo gần nhất nhận lúc ${dateTime(item.receivedAt)}.`
          : "Chưa nhận được báo cáo kiểm tra nào từ agent tại PC này."}
      </p>
      {rejectionNotice}
    </article>;
  }

  const { dns, clock, resources, adapters } = item.checks;
  return <article className="rounded-xl border border-border bg-card p-4" data-testid={`diagnostics-${item.installationId}`}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="font-semibold">{item.name}</h3><p className="text-sm text-muted-foreground">{item.lotName}</p></div>
      <ConnectionLabel item={item} />
    </div>
    <p className="mt-2 text-xs text-muted-foreground">Nhận báo cáo từ PC lúc {dateTime(item.receivedAt)}. Các kết quả dưới đây là lần kiểm tra cuối của agent.</p>
    {rejectionNotice}
    <div className="mt-4 grid gap-3 md:grid-cols-2">
      <CheckResult title="DNS Cloud API" check={dns}>
        {dns.status === "ok" ? "Tên máy chủ Cloud API được phân giải." : dns.status === "error" ? "Không phân giải được DNS." : "Chưa thể kiểm tra DNS."}
      </CheckResult>
      <CheckResult title="Đồng hồ hệ thống" check={clock}>
        {clock.offsetMs === undefined
          ? <p data-testid="clock-unavailable-reason">{clockUnavailableReason(clock)}</p>
          : `Lệch ${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 }).format(Math.abs(clock.offsetMs) / 1000)} giây ${clock.offsetMs > 0 ? "nhanh" : clock.offsetMs < 0 ? "chậm" : "không lệch"} so với Cloud API.`}
        <ClockMeasurementAge check={clock} now={now} />
      </CheckResult>
      <CheckResult title="Tài nguyên máy" check={resources}>
        <p>CPU {percent(resources.cpuPercent)} · Bộ nhớ {percent(resources.memoryPercent)}</p>
        <p className="mt-1">Ổ đĩa {resources.diskUsedPercent?.length
          ? resources.diskUsedPercent.map((value, index) => `#${index + 1}: ${percent(value)}`).join(" · ")
          : "Chưa có kết quả"}</p>
      </CheckResult>
      <CheckResult title="Adapter mạng vật lý" check={adapters}>
        {adapters.items?.length
          ? <ul className="space-y-1">{adapters.items.map((adapter) => <li key={adapter.name}>
            {adapter.name}: {adapterStateLabel(adapter.state)}
          </li>)}</ul>
          : "Không có dữ liệu adapter."}
      </CheckResult>
    </div>
    <DiagnosticHistory installationId={item.installationId} />
  </article>;
}

export default function TechNetworkChecks() {
  const installationsQuery = useListLocalInstallations(undefined, {
    query: { queryKey: getListLocalInstallationsQueryKey(), refetchInterval: 300_000, refetchOnWindowFocus: true },
  });
  const diagnosticsQuery = useListAssignedLocalInstallationDiagnostics({
    query: { queryKey: getListAssignedLocalInstallationDiagnosticsQueryKey(), refetchInterval: 300_000, refetchOnWindowFocus: true },
  });
  const [online, setOnline] = useState(() => navigator.onLine);
  const [cloud, setCloud] = useState<CloudCheck>({ state: "checking" });
  const [checking, setChecking] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(interval);
  }, []);

  const checkCloud = useCallback(async () => {
    setChecking(true);
    const started = performance.now();
    try {
      const response = await fetch("/api/healthz", { cache: "no-store" });
      if (!response.ok) throw new Error(`Health endpoint trả HTTP ${response.status}.`);
      const health = await response.json() as { status?: string };
      if (health.status !== "ok") throw new Error("Health endpoint trả trạng thái không xác định.");
      setCloud({ state: "ok", latencyMs: Math.round(performance.now() - started), checkedAt: new Date() });
    } catch (error) {
      setCloud({ state: "error", checkedAt: new Date(), message: error instanceof Error ? error.message : "Không kết nối được API." });
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => { void checkCloud(); }, [checkCloud]);

  const installations = installationsQuery.data ?? [];
  const Card = ({ title, children, icon: Icon }: { title: string; children: React.ReactNode; icon: typeof Activity }) => (
    <article className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center gap-2 text-sm font-semibold"><Icon className="h-4 w-4 text-primary" />{title}</div>
      <div className="mt-3">{children}</div>
    </article>
  );

  return <main className="space-y-5" data-testid="technical-network-checks">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Local Admin & Setup · Kết nối</p>
        <h1 className="mt-1 text-2xl font-bold">Kiểm tra kết nối & heartbeat</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Đối chiếu kết nối trình duyệt đến Cloud API, heartbeat Local Core và kết quả agent Windows trên PC tại trạm. Agent chỉ kiểm tra DNS, đồng hồ, tài nguyên máy và adapter; không thu thập thông tin xác thực.</p>
      </div>
      <button type="button" onClick={() => { void checkCloud(); void installationsQuery.refetch(); void diagnosticsQuery.refetch(); }} disabled={checking || installationsQuery.isFetching || diagnosticsQuery.isFetching} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-60">
        <RefreshCw className={`h-4 w-4 ${checking || installationsQuery.isFetching || diagnosticsQuery.isFetching ? "animate-spin" : ""}`} />Kiểm tra lại
      </button>
    </header>

    <section className="grid gap-3 md:grid-cols-3">
      <Card title="Mạng trình duyệt" icon={online ? Wifi : WifiOff}>
        <p className={`font-semibold ${online ? "text-emerald-700" : "text-rose-700"}`}>{online ? "Đang trực tuyến" : "Đang ngoại tuyến"}</p>
        <p className="mt-1 text-xs text-muted-foreground">Trạng thái do thiết bị người dùng báo cáo.</p>
      </Card>
      <Card title="Cloud API" icon={cloud.state === "error" ? XCircle : CheckCircle2}>
        <p className={`font-semibold ${cloud.state === "error" ? "text-rose-700" : cloud.state === "ok" ? "text-emerald-700" : "text-muted-foreground"}`}>
          {cloud.state === "checking" ? "Đang kiểm tra…" : cloud.state === "ok" ? `Kết nối tốt · ${cloud.latencyMs} ms` : "Không kết nối"}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{cloud.checkedAt ? `Lần kiểm tra: ${cloud.checkedAt.toLocaleTimeString("vi-VN")}` : cloud.message}</p>
      </Card>
      <Card title="Local Core được giao" icon={Activity}>
        <p className="font-semibold">{installationsQuery.isLoading ? "Đang tải…" : installationsQuery.isError ? "Không tải được" : `${installations.length} installation`}</p>
        <p className="mt-1 text-xs text-muted-foreground">Heartbeat và báo cáo agent được lấy từ server, làm mới mỗi 30 giây.</p>
      </Card>
    </section>

    {installationsQuery.isError && <PortalDataError error={installationsQuery.error} message="Không tải được trạng thái Local Core."
      forbiddenMessage="Không có quyền xem các Local Core này. Kiểm tra phạm vi cài đặt được phân công."
      onRetry={() => void installationsQuery.refetch()} />}
    {diagnosticsQuery.isError && <PortalDataError error={diagnosticsQuery.error} message="Không tải được báo cáo agent tại trạm."
      forbiddenMessage="Không có quyền xem báo cáo agent trong các cài đặt được giao."
      onRetry={() => void diagnosticsQuery.refetch()} />}
    {!installationsQuery.isLoading && !installationsQuery.isError && installations.length === 0 && <div className="rounded-xl border border-dashed border-border p-8 text-center">
      <p className="font-semibold">Chưa có Local Installation được giao</p>
      <p className="mt-1 text-sm text-muted-foreground">Tài khoản chỉ xem được các installation được Super Admin phân công.</p>
    </div>}
    {installations.length > 0 && <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="border-b border-border p-4"><h2 className="font-semibold">Heartbeat theo installation</h2><p className="mt-1 text-sm text-muted-foreground">Đây là mốc nhận gần nhất từ server, không phải phép ping trực tiếp đến PC tại bãi.</p></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
        <thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="p-3">Local Core</th><th className="p-3">Bãi xe</th><th className="p-3">Trạng thái</th><th className="p-3">Heartbeat</th><th className="p-3">Phiên bản</th><th className="p-3">Lỗi đồng bộ</th></tr></thead>
        <tbody>{installations.map((item) => <tr key={item.id} className="border-t border-border/70">
          <td className="p-3 font-medium">{item.name}</td><td className="p-3">{item.lotName}</td>
          <td className="p-3"><span className="rounded-full bg-muted px-2 py-1 text-xs">{item.status}</span></td>
          <td className="p-3"><span className="inline-flex items-center gap-1.5"><Clock3 className="h-3.5 w-3.5 text-muted-foreground" />{dateTime(item.lastHeartbeatAt)}</span></td>
          <td className="p-3">{item.softwareVersion ?? "Chưa báo"}</td><td className="p-3">{item.errorCount}</td>
        </tr>)}</tbody>
      </table></div>
    </section>}
    {installations.length > 0 && <section className="space-y-3" aria-labelledby="station-agent-checks">
      <div><h2 id="station-agent-checks" className="text-lg font-semibold">Kiểm tra trên PC tại trạm</h2>
        <p className="text-sm text-muted-foreground">Dữ liệu do Local Core trên Windows gửi về. Nếu chưa cài agent, mất kết nối hoặc phép kiểm tra lỗi, trạng thái sẽ được hiển thị riêng.</p>
      </div>
      {diagnosticsQuery.isLoading
        ? <div className="rounded-xl border border-border p-4 text-sm text-muted-foreground">Đang tải kết quả agent…</div>
        : diagnosticsQuery.data?.length
          ? diagnosticsQuery.data.map((item) => <WorkstationDiagnostics key={item.installationId} item={item} now={now} />)
          : !diagnosticsQuery.isError && <div className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Chưa có báo cáo agent cho các installation được giao.</div>}
    </section>}
  </main>;
}
