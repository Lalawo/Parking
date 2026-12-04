import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, Camera, CheckCircle2, Cpu, Lock, Radio, RefreshCw, Terminal, Thermometer, WifiOff } from "lucide-react";

/**
 * Technical monitoring backed by real records: device status/last-online from
 * /api/devices, 24h device-log activity from /api/devices/monitoring and gateway
 * heartbeats (CPU/RAM/temperature) from /api/iot-gateways. Nothing is simulated.
 */
type Device = {
  id: number; deviceId: string; name: string; type: string; lotId: number; lotName?: string;
  model: string | null; ipAddress: string | null; firmwareVersion: string | null; laneCode: string | null;
  status: string; lastOnline: string | null;
};
type Monitoring = {
  observedAt: string;
  devices: Device[];
  workstations: { deviceId: number; eventCount24h: number; lastEventAt: string | null; lastEventType: string | null; lastEventLevel: string | null }[];
};
type Gateway = {
  id: number; lotId: number; name: string; status: string; cpuUsage: number | null; memoryUsage: number | null;
  temperature: number | null; connectedDevices: number | null; lastHeartbeat: string | null; lotName?: string; firmwareVersion: string | null;
};

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Không tải được dữ liệu (${response.status}).`);
  return body as T;
}

const STATUS: Record<string, { label: string; tone: string }> = {
  online: { label: "Online", tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-500" },
  offline: { label: "Offline", tone: "border-red-500/30 bg-red-500/10 text-red-500" },
  error: { label: "Lỗi", tone: "border-red-500/30 bg-red-500/10 text-red-500" },
  maintenance: { label: "Bảo trì", tone: "border-amber-500/30 bg-amber-500/10 text-amber-500" },
  warning: { label: "Cảnh báo", tone: "border-amber-500/30 bg-amber-500/10 text-amber-500" },
};
const TYPE_ICON: Record<string, typeof Cpu> = { camera: Camera, anpr_camera: Camera, barrier: Lock, sensor: Radio, ticket_machine: Terminal, qr_scanner: Terminal };
const since = (value: string | null) => {
  if (!value) return "Chưa ghi nhận";
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 1) return "Vừa xong";
  if (minutes < 60) return `${minutes} phút trước`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} giờ trước`;
  return new Date(value).toLocaleString("vi-VN");
};

export default function TechMonitoring() {
  const [statusFilter, setStatusFilter] = useState("all");
  const [lotFilter, setLotFilter] = useState<number | "all">("all");
  const devicesQuery = useQuery({ queryKey: ["tech-monitoring", "devices"], queryFn: () => getJson<Device[]>("/api/devices"), refetchInterval: 30_000 });
  const gatewaysQuery = useQuery({ queryKey: ["tech-monitoring", "gateways"], queryFn: () => getJson<Gateway[]>("/api/iot-gateways"), refetchInterval: 30_000 });
  const lots = useMemo(() => {
    const map = new Map<number, string>();
    for (const device of devicesQuery.data ?? []) map.set(device.lotId, device.lotName ?? `Bãi #${device.lotId}`);
    return [...map.entries()];
  }, [devicesQuery.data]);
  const selectedLot = lotFilter === "all" ? (lots.length === 1 ? lots[0][0] : null) : lotFilter;
  const activityQuery = useQuery({
    queryKey: ["tech-monitoring", "activity", selectedLot],
    queryFn: () => getJson<Monitoring>(`/api/devices/monitoring?lotId=${selectedLot}`),
    enabled: selectedLot !== null,
    refetchInterval: 30_000,
  });

  const devices = (devicesQuery.data ?? []).filter((device) =>
    (lotFilter === "all" || device.lotId === lotFilter) && (statusFilter === "all" || device.status === statusFilter));
  const all = devicesQuery.data ?? [];
  const counts = {
    total: all.length,
    online: all.filter((d) => d.status === "online").length,
    offline: all.filter((d) => d.status === "offline").length,
    problem: all.filter((d) => d.status === "error" || d.status === "maintenance").length,
  };
  const activity = new Map((activityQuery.data?.workstations ?? []).map((item) => [item.deviceId, item]));
  const refresh = () => { void devicesQuery.refetch(); void gatewaysQuery.refetch(); void activityQuery.refetch(); };
  const gateways = (gatewaysQuery.data ?? []).filter((gateway) => lotFilter === "all" || gateway.lotId === lotFilter);

  return <main className="mx-auto w-full max-w-7xl space-y-5" data-testid="tech-monitoring">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Network & Service Health</p>
        <h1 className="mt-1 text-2xl font-bold">Giám sát thiết bị</h1>
        <p className="mt-1 text-sm text-muted-foreground">Trạng thái lấy từ bản ghi thiết bị và heartbeat gateway của các installation được phân công. Tự làm mới mỗi 30 giây.</p>
      </div>
      <button type="button" onClick={refresh} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold"><RefreshCw className={`h-4 w-4 ${devicesQuery.isFetching ? "animate-spin" : ""}`}/>Làm mới</button>
    </header>

    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {[
        { label: "Tổng thiết bị", value: counts.total, icon: Cpu, tone: "text-primary" },
        { label: "Online", value: counts.online, icon: CheckCircle2, tone: "text-emerald-500" },
        { label: "Offline", value: counts.offline, icon: WifiOff, tone: "text-red-500" },
        { label: "Lỗi / bảo trì", value: counts.problem, icon: AlertTriangle, tone: "text-amber-500" },
      ].map((card) => <div key={card.label} className="rounded-xl border bg-card p-4"><div className="flex items-center justify-between text-sm text-muted-foreground">{card.label}<card.icon className={`h-4 w-4 ${card.tone}`}/></div><p className="mt-2 text-2xl font-bold tabular-nums">{card.value}</p></div>)}
    </section>

    <section className="flex flex-wrap gap-3">
      <select value={lotFilter} onChange={(e) => setLotFilter(e.target.value === "all" ? "all" : Number(e.target.value))} className="min-h-10 rounded-md border bg-background px-2 text-sm" aria-label="Lọc theo bãi">
        <option value="all">Tất cả bãi được phân công</option>
        {lots.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="min-h-10 rounded-md border bg-background px-2 text-sm" aria-label="Lọc theo trạng thái">
        <option value="all">Mọi trạng thái</option>
        {Object.entries(STATUS).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
      </select>
    </section>

    {devicesQuery.isError && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">{(devicesQuery.error as Error).message}</p>}

    <section className="overflow-x-auto rounded-xl border bg-card">
      <div className="flex items-center gap-2 border-b px-4 py-3"><Activity className="h-4 w-4 text-primary"/><h2 className="font-semibold">Thiết bị ({devices.length})</h2></div>
      {devicesQuery.isLoading ? <p role="status" className="p-5 text-sm">Đang tải thiết bị…</p> :
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-muted/40 text-left text-xs uppercase text-muted-foreground"><tr><th className="px-4 py-2">Thiết bị</th><th className="px-4 py-2">Bãi · làn</th><th className="px-4 py-2">IP · firmware</th><th className="px-4 py-2">Trạng thái</th><th className="px-4 py-2">Online lần cuối</th><th className="px-4 py-2">Sự kiện 24h</th></tr></thead>
          <tbody>{devices.length ? devices.map((device) => {
            const Icon = TYPE_ICON[device.type] ?? Cpu;
            const status = STATUS[device.status] ?? { label: device.status, tone: "border-border text-muted-foreground" };
            const events = activity.get(device.id);
            return <tr key={device.id} className="border-t" data-testid={`monitor-device-${device.id}`}>
              <td className="px-4 py-3"><div className="flex items-center gap-2"><Icon className="h-4 w-4 text-muted-foreground"/><div><p className="font-medium">{device.name}</p><p className="font-mono text-xs text-muted-foreground">{device.deviceId} · {device.type}{device.model ? ` · ${device.model}` : ""}</p></div></div></td>
              <td className="px-4 py-3">{device.lotName ?? `#${device.lotId}`}{device.laneCode ? ` · ${device.laneCode}` : ""}</td>
              <td className="px-4 py-3 font-mono text-xs">{device.ipAddress ?? "—"} · {device.firmwareVersion ?? "—"}</td>
              <td className="px-4 py-3"><span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${status.tone}`}>{status.label}</span></td>
              <td className="px-4 py-3">{since(device.lastOnline)}</td>
              <td className="px-4 py-3 text-xs">{events ? `${events.eventCount24h} sự kiện · ${events.lastEventType ?? ""}` : selectedLot === null ? "Chọn một bãi để xem" : "—"}</td>
            </tr>;
          }) : <tr><td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">Không có thiết bị phù hợp bộ lọc.</td></tr>}</tbody>
        </table>}
    </section>

    <section className="rounded-xl border bg-card">
      <div className="flex items-center gap-2 border-b px-4 py-3"><Radio className="h-4 w-4 text-primary"/><h2 className="font-semibold">Gateway IoT ({gateways.length})</h2></div>
      {gatewaysQuery.isLoading ? <p role="status" className="p-5 text-sm">Đang tải gateway…</p>
        : gatewaysQuery.isError ? <p role="alert" className="p-5 text-sm text-destructive">{(gatewaysQuery.error as Error).message}</p>
        : gateways.length === 0 ? <p className="p-5 text-sm text-muted-foreground">Chưa có gateway được đăng ký cho phạm vi này.</p>
        : <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-3">{gateways.map((gateway) => {
          const status = STATUS[gateway.status] ?? { label: gateway.status, tone: "border-border" };
          return <article key={gateway.id} className="rounded-lg border p-4">
            <div className="flex items-start justify-between gap-2"><div><p className="font-semibold">{gateway.name}</p><p className="text-xs text-muted-foreground">{gateway.lotName} · fw {gateway.firmwareVersion ?? "—"}</p></div><span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${status.tone}`}>{status.label}</span></div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-md bg-muted/40 p-2"><dt className="text-muted-foreground">CPU</dt><dd className="text-base font-bold">{gateway.cpuUsage ?? "—"}%</dd></div>
              <div className="rounded-md bg-muted/40 p-2"><dt className="text-muted-foreground">RAM</dt><dd className="text-base font-bold">{gateway.memoryUsage ?? "—"}%</dd></div>
              <div className="rounded-md bg-muted/40 p-2"><dt className="flex items-center justify-center gap-1 text-muted-foreground"><Thermometer className="h-3 w-3"/>Nhiệt</dt><dd className="text-base font-bold">{gateway.temperature ?? "—"}°C</dd></div>
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">Heartbeat: {since(gateway.lastHeartbeat)} · {gateway.connectedDevices ?? 0} thiết bị kết nối</p>
          </article>;
        })}</div>}
    </section>
  </main>;
}
