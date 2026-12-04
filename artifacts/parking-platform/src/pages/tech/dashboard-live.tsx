import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, BookOpen, Cpu, MapPin, RefreshCw } from "lucide-react";
import { Link } from "wouter";
import { useListDevices } from "@workspace/api-client-react";
import type { LocalInstallationDetail } from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import { PortalDataError } from "@/components/portal-data-error";

const API = import.meta.env.VITE_API_BASE_URL ?? "";

const deviceNames: Record<string, string> = {
  lpr_camera: "Camera ANPR", barrier: "Barie", ticket_machine: "Máy phát vé",
  qr_scanner: "Máy quét QR", sensor: "Cảm biến",
};

export default function TechDashboard() {
  const { user, token } = useAuthStore();
  const ids = user?.assignedInstallationIds ?? [];
  const idsKey = useMemo(
    () => [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))].sort((a, b) => a - b).join(","),
    [ids],
  );
  const devicesQuery = useListDevices({});
  const [installations, setInstallations] = useState<LocalInstallationDetail[]>([]);
  const [installationsLoading, setInstallationsLoading] = useState(true);
  const [installationsError, setInstallationsError] = useState("");
  const [installationsStatus, setInstallationsStatus] = useState<number | null>(null);
  const [installationReload, setInstallationReload] = useState(0);
  useEffect(() => {
    let active = true;
    if (!token || !idsKey) {
      setInstallations([]);
      setInstallationsLoading(false);
      setInstallationsError("");
      setInstallationsStatus(null);
      return () => { active = false; };
    }
    setInstallationsLoading(true);
    setInstallationsError("");
    setInstallationsStatus(null);
    void Promise.all(idsKey.split(",").map(async (id) => {
      const response = await fetch(`${API}/api/local-core/installations/${id}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) { setInstallationsStatus(response.status); throw new Error(body.error ?? `Không tải được Local Installation #${id}.`); }
      return body as LocalInstallationDetail;
    })).then((data) => { if (active) setInstallations(data); })
      .catch((cause) => { if (active) setInstallationsError(cause instanceof Error ? cause.message : "Không tải được Local Installation."); })
      .finally(() => { if (active) setInstallationsLoading(false); });
    return () => { active = false; };
  }, [token, idsKey, installationReload]);
  const devices = devicesQuery.data ?? [];
  const offline = devices.filter((device) => device.status !== "online").length;
  const unresolvedManuals = devices.filter((device) => device.compatibility?.documentationStatus !== "matched").length;
  // Local Installation is unique per lot, so the device API's lotId is the
  // authoritative association for this breakdown (the device record has no installationId).
  const installationManualCounts = installations.map((installation) => {
    const lotDevices = devices.filter((device) => device.lotId === installation.lotId);
    const unresolved = lotDevices.filter((device) => device.compatibility?.documentationStatus !== "matched").length;
    return { installation, deviceCount: lotDevices.length, unresolved };
  });
  const metrics = [
    { title: "Local Installation được gán", value: installationsLoading ? "…" : installationsError ? "—" : installations.length },
    { title: "Thiết bị đã đăng ký", value: devicesQuery.isLoading ? "…" : devicesQuery.isError ? "—" : devices.length },
    { title: "Thiết bị cần kiểm tra", value: devicesQuery.isLoading ? "…" : devicesQuery.isError ? "—" : offline },
  ];

  return <main className="space-y-5" data-testid="technical-dashboard-live">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Technical Admin</p><h1 className="mt-1 text-2xl font-bold text-foreground">Tổng quan kỹ thuật</h1><p className="mt-1 text-sm text-muted-foreground">Chỉ số được tổng hợp từ hồ sơ thiết bị và Local Installation hiện có.</p></div>
      <Link href="/tech/devices" className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Mở danh mục thiết bị</Link>
    </header>
    {(devicesQuery.isError || installationsError) && <PortalDataError error={devicesQuery.error ?? (installationsStatus ? { status: installationsStatus } : null)}
      message={`Không tải đủ dữ liệu kỹ thuật. Không thay thế bằng số minh họa. ${installationsError}`}
      forbiddenMessage="Không có quyền xem thiết bị hoặc Local Core được phân công. Hãy kiểm tra phân công kỹ thuật với Super Admin."
      onRetry={() => { void devicesQuery.refetch(); setInstallationReload((value) => value + 1); }} />}
     <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
       {metrics.map((metric, index) => <article key={metric.title} className="rounded-xl border border-border bg-card p-4"><p className="flex items-center gap-2 text-sm text-muted-foreground">{index === 0 ? <MapPin className="h-4 w-4" /> : index === 1 ? <Cpu className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}{metric.title}</p><p className="mt-3 text-2xl font-bold text-foreground">{metric.value}</p></article>)}
       <Link href="/tech/devices?documentation=unresolved" data-testid="metric-unresolved-manual-count" aria-label={`${devicesQuery.isLoading ? "Đang tải" : devicesQuery.isError ? "Không tải được" : unresolvedManuals} thiết bị chưa xác định được tài liệu hãng`} className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 transition-colors hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
         <p className="flex items-center gap-2 text-sm text-amber-800"><BookOpen className="h-4 w-4" />Tài liệu hãng chưa xác định</p>
         <p className="mt-3 text-2xl font-bold text-foreground">{devicesQuery.isLoading ? "…" : devicesQuery.isError ? "—" : unresolvedManuals}</p>
         <span className="mt-1 block text-xs text-muted-foreground">Mở danh sách thiết bị cần rà soát</span>
       </Link>
     </section>
     <section className="overflow-hidden rounded-2xl border border-border bg-card" aria-labelledby="installation-manual-count-title">
       <div className="border-b border-border p-4">
         <h2 id="installation-manual-count-title" className="font-semibold text-foreground">Tài liệu theo Local Installation</h2>
         <p className="mt-1 text-xs text-muted-foreground">Thiết bị được nhóm theo bãi của Local Installation; mỗi bãi chỉ có một Local Installation.</p>
       </div>
       {installationsLoading ? <p role="status" className="p-5 text-sm text-muted-foreground">Đang tải Local Installation được gán…</p>
         : installationsError ? <p role="alert" className="p-5 text-sm text-destructive">Không tải được danh sách Local Installation; không thể phân nhóm số liệu.</p>
           : installations.length === 0 ? <p className="p-5 text-sm text-muted-foreground">Tài khoản chưa được gán Local Installation.</p>
             : devicesQuery.isLoading ? <p role="status" className="p-5 text-sm text-muted-foreground">Đang tải thiết bị để đối chiếu tài liệu…</p>
               : devicesQuery.isError ? <p role="alert" className="p-5 text-sm text-destructive">Không tải được thiết bị; không thể tính số tài liệu chưa xác định.</p>
                 : <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
                   {installationManualCounts.map(({ installation, deviceCount, unresolved }) => (
                     <Link
                       key={installation.id}
                       href={`/tech/devices?lotId=${installation.lotId}&documentation=unresolved`}
                       data-testid={`installation-manual-count-${installation.id}`}
                       aria-label={`${installation.name}: ${unresolved} thiết bị chưa xác định tài liệu`}
                       className="rounded-xl border border-border p-4 transition-colors hover:border-primary/40 hover:bg-secondary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                     >
                       <span className="block font-semibold text-foreground">{installation.name}</span>
                       <span className="mt-1 block text-xs text-muted-foreground">{installation.lotName}</span>
                       <span className="mt-4 flex items-baseline gap-2">
                         <span className={`text-2xl font-bold ${unresolved > 0 ? "text-amber-700" : "text-emerald-700"}`}>{unresolved}</span>
                         <span className="text-sm text-muted-foreground">chưa xác định tài liệu</span>
                       </span>
                       <span className="mt-1 block text-xs text-muted-foreground">
                         {deviceCount === 0 ? "Chưa có thiết bị được đăng ký" : unresolved === 0 ? `${deviceCount} thiết bị · không có tài liệu cần rà soát` : `${deviceCount} thiết bị · cần rà soát`}
                       </span>
                     </Link>
                   ))}
                 </div>}
     </section>
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="border-b border-border p-4"><h2 className="font-semibold text-foreground">Tình trạng thiết bị</h2><p className="text-xs text-muted-foreground">Trạng thái lấy từ kho thiết bị; chưa có heartbeat thì không tự suy diễn trạng thái online.</p></div>
      {devicesQuery.isLoading ? <p role="status" className="p-8 text-center text-sm text-muted-foreground">Đang tải thiết bị…</p> : devicesQuery.isError ? <p role="alert" className="p-8 text-center text-sm text-muted-foreground">Không tải được danh mục thiết bị.</p> : devices.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">Chưa có thiết bị đăng ký.</p> :
        <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-secondary/40 text-xs text-muted-foreground"><tr><th className="p-3">Thiết bị</th><th>Bãi xe</th><th>Loại</th><th>Làn</th><th>Trạng thái</th></tr></thead><tbody>{devices.slice(0, 20).map((device) => <tr key={device.id} className="border-t border-border"><td className="p-3 font-semibold text-foreground">{device.name}<span className="block font-mono text-xs text-muted-foreground">{device.deviceId}</span></td><td>{device.lotName}</td><td>{deviceNames[device.type] ?? device.type}</td><td>{device.laneCode ?? "Chưa gán"}</td><td>{device.status}</td></tr>)}</tbody></table></div>}
    </section>
  </main>;
}
