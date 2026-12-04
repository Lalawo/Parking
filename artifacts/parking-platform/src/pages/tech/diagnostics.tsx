import { useMemo, useState } from "react";
import { Download, FileJson, RefreshCw, ShieldCheck } from "lucide-react";
import { getListLocalInstallationsQueryKey, useListLocalInstallations } from "@workspace/api-client-react";
import { PortalDataError } from "@/components/portal-data-error";

export default function TechDiagnostics() {
  const query = useListLocalInstallations(undefined, {
    query: { queryKey: getListLocalInstallationsQueryKey(), refetchOnWindowFocus: true, staleTime: 15_000 },
  });
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const installations = query.data ?? [];
  const selected = useMemo(() => installations.filter((item) => selectedIds.includes(item.id)), [installations, selectedIds]);
  const toggle = (id: number) => setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);

  const exportBundle = () => {
    if (selected.length === 0) return;
    const bundle = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      scope: "Assigned Local Installations",
      redaction: "Allowlisted operational metadata only; no credentials, tokens, payment data, customer data, or raw configuration.",
      installations: selected.map((item) => ({
        installationId: item.id,
        name: item.name,
        parkingLot: item.lotName,
        city: item.city,
        status: item.status,
        softwareVersion: item.softwareVersion,
        lastHeartbeatAt: item.lastHeartbeatAt,
        lastSyncAt: item.lastSyncAt,
        offlineAccessMode: item.offlineAccessMode,
        heartbeatAlertStatus: item.heartbeatAlertStatus,
        versionAlertStatus: item.versionAlertStatus,
        upgradeRequired: item.upgradeRequired,
        syncErrorCount: item.errorCount,
      })),
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `parkos-diagnostics-${new Date().toISOString().replaceAll(":", "-")}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return <main className="space-y-5" data-testid="technical-diagnostics">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Local Admin & Setup · Chẩn đoán</p>
        <h1 className="mt-1 text-2xl font-bold">Xuất gói chẩn đoán đã lọc</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Chọn các Local Core được giao để tạo tệp JSON phục vụ hỗ trợ. Tệp chỉ gồm thông tin vận hành được cho phép, không chứa bí mật hoặc dữ liệu khách hàng.</p>
      </div>
      <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-60">
        <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />Làm mới
      </button>
    </header>

    <section className="flex items-start gap-3 rounded-xl border border-emerald-600/20 bg-emerald-600/5 p-4">
      <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
      <div><h2 className="font-semibold">Dữ liệu được lọc trước khi tải</h2><p className="mt-1 text-sm text-muted-foreground">Gói xuất không bao gồm mật khẩu, access key, token, dữ liệu thanh toán, biển số xe, cấu hình kết nối thô hoặc nội dung yêu cầu hỗ trợ.</p></div>
    </section>

    {query.isError && <PortalDataError error={query.error} message="Không tải được danh sách Local Core trong phạm vi tài khoản."
      forbiddenMessage="Không có quyền xem các Local Core này. Kiểm tra danh sách cài đặt được phân công."
      onRetry={() => void query.refetch()} />}
    {!query.isLoading && !query.isError && installations.length === 0 && <div className="rounded-xl border border-dashed border-border p-8 text-center">
      <p className="font-semibold">Không có installation được giao</p><p className="mt-1 text-sm text-muted-foreground">Không thể tạo gói chẩn đoán khi chưa có dữ liệu nguồn.</p>
    </div>}
    {installations.length > 0 && <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
        <div><h2 className="font-semibold">Phạm vi xuất</h2><p className="mt-1 text-sm text-muted-foreground">Đã chọn {selected.length}/{installations.length} Local Core.</p></div>
        <button type="button" onClick={exportBundle} disabled={!selected.length} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Download className="h-4 w-4" />Tải gói JSON</button>
      </div>
      <div className="divide-y divide-border/70">{installations.map((item) => <label key={item.id} className="flex cursor-pointer items-center gap-3 p-4 hover:bg-muted/30">
        <input type="checkbox" checked={selectedIds.includes(item.id)} onChange={() => toggle(item.id)} className="h-4 w-4 accent-primary" />
        <FileJson className="h-4 w-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1"><span className="block font-medium">{item.name} · {item.lotName}</span><span className="text-xs text-muted-foreground">{item.status} · {item.softwareVersion ?? "Chưa báo phiên bản"} · {item.errorCount} lỗi đồng bộ</span></span>
      </label>)}</div>
    </section>}
  </main>;
}
