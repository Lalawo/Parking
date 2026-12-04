import { useMemo, useState } from "react";
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PortalDataError } from "@/components/portal-data-error";
import { AlertCircle, Camera, CarFront, Cpu, RefreshCw, Search, Shield, Wifi, X } from "lucide-react";
import {
  getListDeviceCompatibilityHistoryQueryKey,
  useConfirmDeviceCompatibility,
  useListDeviceCompatibilityHistory,
  useListDevices,
} from "@workspace/api-client-react";
import type { Device, DeviceStatus, DeviceType } from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

const statusMeta: Record<DeviceStatus, { label: string; color: string }> = {
  online: { label: "Đang kết nối", color: "bg-emerald-500/10 text-emerald-700" },
  offline: { label: "Ngoại tuyến", color: "bg-slate-500/10 text-slate-600" },
  error: { label: "Có lỗi", color: "bg-rose-500/10 text-rose-700" },
  maintenance: { label: "Bảo trì", color: "bg-amber-500/10 text-amber-800" },
};
const typeMeta: Record<DeviceType, { label: string; Icon: typeof Camera }> = {
  lpr_camera: { label: "Camera ANPR/LPR", Icon: Camera },
  barrier: { label: "Barie", Icon: Shield },
  ticket_machine: { label: "Máy phát vé", Icon: CarFront },
  qr_scanner: { label: "Đầu đọc QR", Icon: Wifi },
  sensor: { label: "Cảm biến", Icon: Cpu },
};
const dateTime = (value?: string | Date | null) => value
  ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short", hour12: false }).format(value instanceof Date ? value : new Date(value))
  : "Chưa ghi nhận";
const hasMatchedDocumentation = (device: Device) =>
  device.compatibility?.documentationStatus === "matched"
  && Boolean(device.compatibility.documentationUrl);
const documentationReason = (device: Device) => {
  const message = device.compatibility?.documentationMessage ?? "";
  if (!device.firmwareVersion?.trim()) return "Thiếu firmware để đối chiếu";
  if (/nhiều tài liệu/i.test(message)) return "Nhiều tài liệu cùng khớp firmware";
  if (/không có tài liệu|không thuộc dải|không khớp/i.test(message)) return "Không có tài liệu khớp firmware";
  if (/chưa có hoặc không đọc được|không đọc được firmware/i.test(message)) return "Không đọc được firmware để đối chiếu";
  if (device.compatibility?.documentationStatus === "not_provided") return "Chưa có tài liệu hãng đăng ký";
  return "Chưa xác định được tài liệu hãng";
};

const resultMeta = {
  compatible: { label: "Đã xác nhận tương thích", color: "bg-emerald-500/10 text-emerald-700" },
  mismatch: { label: "Có sai lệch", color: "bg-amber-500/10 text-amber-800" },
  not_applicable: { label: "Chưa thể kết luận", color: "bg-slate-500/10 text-slate-600" },
} as const;
export default function TechDevices() {
  const queryClient = useQueryClient();
  const token = useAuthStore((state) => state.token);
  const query = useListDevices();
  const [search, setSearch] = useState("");
  const [type, setType] = useState<DeviceType | "">("");
  const [status, setStatus] = useState<DeviceStatus | "">("");
  const [lotId, setLotId] = useState(() => new URLSearchParams(window.location.search).get("lotId") ?? "");
  const [documentationFilter, setDocumentationFilter] = useState<"all" | "matched" | "unresolved">(() =>
    new URLSearchParams(window.location.search).get("documentation") === "unresolved" ? "unresolved" : "all",
  );
  const [selected, setSelected] = useState<Device | null>(null);
  const [confirmationNote, setConfirmationNote] = useState("");
  const [confirmationResult, setConfirmationResult] = useState<"compatible" | "mismatch" | "not_applicable">("not_applicable");
  const [confirmationMessage, setConfirmationMessage] = useState("");
  const [confirmationBusy, setConfirmationBusy] = useState(false);
  const [barrierCommissioning, setBarrierCommissioning] = useState<any>(null);
  const [barrierBusy, setBarrierBusy] = useState(false);
  const [barrierMessage, setBarrierMessage] = useState("");
  const [barrierTimeout, setBarrierTimeout] = useState(1000);
  const [barrierSimulateAck, setBarrierSimulateAck] = useState(true);
  const historyParams = selected ? { deviceId: selected.id } : undefined;
  const historyQueryKey = getListDeviceCompatibilityHistoryQueryKey(historyParams);
  const historyQuery = useListDeviceCompatibilityHistory(historyParams, {
    query: { enabled: Boolean(selected), queryKey: historyQueryKey },
  });
  const confirmationMutation = useConfirmDeviceCompatibility();
  useEffect(() => {
    if (!selected || selected.type !== "barrier" || !token) {
      setBarrierCommissioning(null);
      return;
    }
    let active = true;
    setBarrierCommissioning(null);
    void fetch(`${API}/api/local-core/barriers/commissioning`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    }).then(async (response) => {
      const data = await response.json().catch(() => []);
      if (!response.ok) throw new Error(data.error ?? "Không tải được thông tin nghiệm thu barrier.");
      if (active) setBarrierCommissioning(Array.isArray(data) ? data.find((item) => item.deviceId === selected.id) ?? {
        gateId: null, gateName: null, laneKey: null, adapterKey: null, commissioningReady: false,
        compatibility: { status: "not_found" },
      } : { gateId: null, laneKey: null, commissioningReady: false, compatibility: { status: "invalid_response" } });
    }).catch((error) => {
      if (active) setBarrierMessage(error instanceof Error ? error.message : "Không tải được thông tin nghiệm thu.");
    });
    return () => { active = false; };
  }, [selected?.id, selected?.type, token]);
  const runBarrierCommissioning = async () => {
    if (!selected || !barrierCommissioning?.gateId || !barrierCommissioning?.laneKey) return;
    setBarrierBusy(true); setBarrierMessage("");
    try {
      const response = await fetch(`${API}/api/local-core/barriers/${selected.id}/commission`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          gateId: barrierCommissioning.gateId, laneKey: barrierCommissioning.laneKey,
          mode: "test", timeoutMs: barrierTimeout, simulateAck: barrierSimulateAck,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "Không chạy được kiểm tra adapter.");
      setBarrierMessage(result.note);
      void queryClient.invalidateQueries({ queryKey: historyQueryKey });
    } catch (error) {
      setBarrierMessage(error instanceof Error ? error.message : "Không chạy được kiểm tra adapter.");
    } finally { setBarrierBusy(false); }
  };
  const devices = query.data ?? [];
  const lots = useMemo(() => [...new Map(devices.map((device) => [device.lotId, device.lotName])).entries()]
    .map(([id, name]) => ({ id, name })), [devices]);
  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("vi");
    return devices.filter((device) => {
      const matches = [device.deviceId, device.name, device.lotName, device.model ?? "", device.serialNumber ?? "", device.ipAddress ?? ""]
        .some((value) => value.toLocaleLowerCase("vi").includes(term));
      return (!term || matches) && (!type || device.type === type)
        && (!status || device.status === status) && (!lotId || device.lotId === Number(lotId))
        && (documentationFilter === "all"
          || (documentationFilter === "matched" && hasMatchedDocumentation(device))
          || (documentationFilter === "unresolved" && !hasMatchedDocumentation(device)));
    });
  }, [devices, search, type, status, lotId, documentationFilter]);
  const documentationCounts = useMemo(() => {
    const matched = devices.filter(hasMatchedDocumentation).length;
    return { matched, unresolved: devices.length - matched };
  }, [devices]);
  const counts = useMemo(() => ({
    total: devices.length,
    online: devices.filter((device) => device.status === "online").length,
    attention: devices.filter((device) => device.status === "error" || device.status === "offline").length,
    maintenance: devices.filter((device) => device.status === "maintenance").length,
  }), [devices]);

  return <main className="space-y-5" data-testid="technical-device-inventory">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Technical Admin · Thiết bị</p><h1 className="mt-1 text-2xl font-bold">Danh mục thiết bị theo bãi</h1><p className="mt-1 text-sm text-muted-foreground">Dữ liệu lấy từ hồ sơ thiết bị được phân quyền; trang này không gửi lệnh điều khiển đến phần cứng.</p></div>
      <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching} className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />Làm mới</button>
    </header>
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[["Tổng thiết bị", counts.total], ["Đang kết nối", counts.online], ["Cần kiểm tra", counts.attention], ["Bảo trì", counts.maintenance]].map(([label, value]) => <article key={label} className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : value}</p></article>)}
    </section>
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex flex-wrap gap-3 border-b border-border p-4">
        <label className="relative min-w-[230px] flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm mã, tên, model, serial, IP hoặc bãi" className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm" /></label>
        <select aria-label="Lọc loại thiết bị" value={type} onChange={(event) => setType(event.target.value as DeviceType | "")} className="h-10 rounded-lg border border-border bg-background px-3 text-sm"><option value="">Tất cả loại</option>{Object.entries(typeMeta).map(([key, meta]) => <option key={key} value={key}>{meta.label}</option>)}</select>
        <select aria-label="Lọc trạng thái thiết bị" value={status} onChange={(event) => setStatus(event.target.value as DeviceStatus | "")} className="h-10 rounded-lg border border-border bg-background px-3 text-sm"><option value="">Tất cả trạng thái</option>{Object.entries(statusMeta).map(([key, meta]) => <option key={key} value={key}>{meta.label}</option>)}</select>
        <select aria-label="Lọc bãi xe" value={lotId} onChange={(event) => setLotId(event.target.value)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm"><option value="">Tất cả bãi được cấp</option>{lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}</select>
        <select aria-label="Lọc tình trạng tài liệu hãng" value={documentationFilter} onChange={(event) => setDocumentationFilter(event.target.value as typeof documentationFilter)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm">
          <option value="all">Tất cả tài liệu ({devices.length})</option>
          <option value="matched">Tài liệu khớp ({documentationCounts.matched})</option>
          <option value="unresolved">Chưa xác định ({documentationCounts.unresolved})</option>
        </select>
      </div>
      {query.isLoading ? <p role="status" className="p-8 text-center text-sm text-muted-foreground">Đang tải danh mục thiết bị…</p>
        : query.isError ? <PortalDataError error={query.error} message="Không tải được danh mục thiết bị. Không hiển thị dữ liệu mẫu."
          forbiddenMessage="Tài khoản không có quyền xem thiết bị ngoài phạm vi Local Installation được giao."
          onRetry={() => void query.refetch()} className="m-4" />
        : filtered.length === 0 ? <p className="p-10 text-center text-sm text-muted-foreground">{devices.length === 0 ? "Chưa có thiết bị nào trong phạm vi được cấp." : documentationFilter === "matched" ? "Không có thiết bị có tài liệu hãng khớp với firmware." : documentationFilter === "unresolved" ? "Không có thiết bị chưa xác định được tài liệu hãng." : "Không có thiết bị khớp các bộ lọc hiện tại."}</p>
        : <div className="overflow-x-auto"><table className="w-full min-w-[1000px] text-left text-sm"><thead className="bg-secondary/40 text-xs text-muted-foreground"><tr><th className="p-3">Thiết bị</th><th>Loại</th><th>Bãi / làn</th><th>Kết nối</th><th>Model / serial</th><th>Firmware</th><th>Tài liệu hãng</th><th>Trạng thái</th><th /></tr></thead><tbody>{filtered.map((device) => {
          const meta = typeMeta[device.type];
          const Icon = meta.Icon;
          const documentation = device.compatibility;
          return <tr key={device.id} className="border-t border-border hover:bg-secondary/20"><td className="p-3"><p className="font-semibold">{device.name}</p><p className="font-mono text-xs text-muted-foreground">{device.deviceId}</p></td><td><span className="inline-flex items-center gap-2"><Icon className="h-4 w-4 text-muted-foreground" />{meta.label}</span></td><td>{device.lotName}<span className="block text-xs text-muted-foreground">{device.laneCode ?? "Chưa gán làn"}</span></td><td>{device.connectionType ?? "—"}{device.protocol ? <span className="block text-xs text-muted-foreground">{device.protocol}</span> : null}</td><td>{device.model ?? "—"}<span className="block font-mono text-xs text-muted-foreground">{device.serialNumber ?? "Chưa có serial"}</span></td><td>{device.firmwareVersion ?? "—"}{device.compatibility && device.compatibility.status !== "compatible" && <span className="mt-1 block text-xs font-semibold text-amber-700">{device.compatibility.status === "unregistered" ? "Model chưa đăng ký" : device.compatibility.status === "incomplete" ? "Thiếu dữ liệu" : "Sai lệch"}</span>}</td><td className="max-w-[220px] py-2 pr-2 text-xs">
            {hasMatchedDocumentation(device) && documentation?.documentationUrl
              ? <><a href={documentation.documentationUrl} target="_blank" rel="noreferrer" title={documentation.documentationMessage} className="font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2">{documentation.documentationName ?? "Tài liệu hãng"}</a><span className="mt-1 block text-muted-foreground">{documentation.documentationFirmwareMin ?? "không giới hạn dưới"} – {documentation.documentationFirmwareMax ?? "không giới hạn trên"}</span></>
              : <span role="status" title={documentation?.documentationMessage ?? "Chưa xác định được tài liệu hãng áp dụng"} className="block max-w-[190px] truncate font-semibold text-amber-700">{documentationReason(device)}</span>}
          </td><td><span className={`rounded-full px-2 py-1 text-xs ${statusMeta[device.status].color}`}>{statusMeta[device.status].label}</span></td><td><button type="button" onClick={() => { setSelected(device); setConfirmationNote(""); setConfirmationMessage(""); setConfirmationResult(device.compatibility?.status === "compatible" ? "compatible" : device.compatibility?.status === "mismatch" ? "mismatch" : "not_applicable"); }} className="rounded-md border px-2 py-1 text-xs font-semibold">Chi tiết</button></td></tr>;
        })}</tbody></table></div>}
      <footer className="border-t border-border px-4 py-3 text-xs text-muted-foreground">Hiển thị {filtered.length} / {devices.length} thiết bị · tài liệu khớp {documentationCounts.matched} · chưa xác định {documentationCounts.unresolved}.</footer>
    </section>
    <p className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-4 text-sm text-muted-foreground">Thông tin cấu hình và đăng ký thiết bị được quản lý tập trung ở Super Admin. Màn Technical Admin này chỉ tra cứu; thao tác điều khiển chỉ bật khi Gateway và quyền điều khiển được cấu hình thật.</p>
    {selected && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={() => setSelected(null)}><section role="dialog" aria-modal="true" aria-labelledby="device-detail-title" onClick={(event) => event.stopPropagation()} className="w-full max-w-xl rounded-2xl border border-border bg-card p-5 shadow-xl"><header className="flex items-start justify-between"><div><p className="text-xs uppercase tracking-wider text-muted-foreground">Thiết bị #{selected.id}</p><h2 id="device-detail-title" className="mt-1 text-xl font-bold">{selected.name}</h2><p className="font-mono text-sm text-muted-foreground">{selected.deviceId}</p></div><button type="button" aria-label="Đóng chi tiết thiết bị" onClick={() => setSelected(null)} className="rounded-lg p-2 hover:bg-secondary"><X className="h-4 w-4" /></button></header><dl className="mt-5 grid grid-cols-2 gap-4 text-sm">{[
      ["Loại", typeMeta[selected.type].label], ["Trạng thái", statusMeta[selected.status].label], ["Bãi", selected.lotName],
      ["Làn", selected.laneCode ?? "Chưa gán"], ["Hướng", selected.laneDirection ?? "Chưa cấu hình"], ["Nhà sản xuất", selected.vendor ?? "—"],
      ["Model", selected.model ?? "—"], ["Serial", selected.serialNumber ?? "—"], ["Địa chỉ IP", selected.ipAddress ?? "—"],
      ["Cổng / kết nối", [selected.port ?? null, selected.connectionType ?? null].filter(Boolean).join(" · ") || "—"],
      ["Giao thức", selected.protocol ?? "—"], ["Firmware", selected.firmwareVersion ?? "—"], ["Online lần cuối", dateTime(selected.lastOnline)],
     ].map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="mt-1 break-words font-medium">{value}</dd></div>)}</dl>
      {selected.type === "barrier" && <section className="mt-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm" aria-label="Nghiệm thu adapter barrier">
        <h3 className="font-semibold">Nghiệm thu adapter · chỉ test an toàn</h3>
        <p className="mt-1 text-xs text-amber-950">Bước này chỉ mô phỏng ACK/timeout, không gửi lệnh vật lý và không mở barie. Lệnh mở thật bị khóa cho đến khi có driver phần cứng được kiểm định.</p>
        {!barrierCommissioning ? <p role="status" className="mt-3 text-xs">Đang tải thiết bị, cổng và lane binding…</p> : <>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
            <div><dt className="text-muted-foreground">Controller / adapter</dt><dd className="mt-1 break-all font-medium">{barrierCommissioning.adapterKey ?? "Chưa có adapter tương thích"}</dd></div>
            <div><dt className="text-muted-foreground">Cổng / lane</dt><dd className="mt-1 font-medium">{barrierCommissioning.gateName ?? "Chưa gán cổng"} · {barrierCommissioning.laneKey ?? "Chưa gán lane"}</dd></div>
            <div><dt className="text-muted-foreground">Đối chiếu model</dt><dd className="mt-1 font-medium">{barrierCommissioning.compatibility?.status ?? "Chưa xác định"}</dd></div>
            <div><dt className="text-muted-foreground">Điều kiện</dt><dd className="mt-1 font-medium">{barrierCommissioning.commissioningReady ? "Đủ dữ liệu để chạy test" : "Chưa đủ điều kiện nghiệm thu"}</dd></div>
          </dl>
          {!barrierCommissioning.commissioningReady && barrierCommissioning.readinessReasons?.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-amber-950">{barrierCommissioning.readinessReasons.map((reason: string) => <li key={reason}>{reason}</li>)}</ul>}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label className="text-xs">Timeout (ms)
              <select value={barrierTimeout} onChange={(event) => setBarrierTimeout(Number(event.target.value))} className="ml-2 h-9 rounded-md border bg-background px-2">
                {[500, 1000, 2000, 5000].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={barrierSimulateAck} onChange={(event) => setBarrierSimulateAck(event.target.checked)} />Mô phỏng ACK (bỏ chọn để kiểm timeout)</label>
            <button type="button" onClick={() => void runBarrierCommissioning()} disabled={!barrierCommissioning.commissioningReady || barrierBusy} className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">{barrierBusy ? "Đang kiểm tra…" : "Chạy test adapter"}</button>
          </div>
        </>}
        {barrierMessage && <p role="status" className="mt-3 rounded-md border bg-background p-2 text-xs">{barrierMessage}</p>}
      </section>}
      {selected.compatibility && <section className={`mt-5 rounded-xl border p-4 text-sm ${hasMatchedDocumentation(selected) ? "border-emerald-300 bg-emerald-50" : "border-amber-300 bg-amber-50"}`}>
        <h3 className="font-semibold">{hasMatchedDocumentation(selected) ? "Tài liệu hãng áp dụng cho firmware này" : "Chưa xác định được tài liệu hãng áp dụng"}</h3>
        <p className="mt-1 text-sm">{selected.compatibility.documentationMessage}</p>
        {selected.compatibility.documentationUrl && <a href={selected.compatibility.documentationUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block font-semibold text-indigo-700 underline">{selected.compatibility.documentationName || "Mở tài liệu nhà sản xuất"}</a>}
        {(selected.compatibility.documentationFirmwareMin || selected.compatibility.documentationFirmwareMax) && <p className="mt-1 text-xs">Dải áp dụng: {selected.compatibility.documentationFirmwareMin ?? "không giới hạn dưới"} – {selected.compatibility.documentationFirmwareMax ?? "không giới hạn trên"}</p>}
        {selected.compatibility.documentationReference && <p className="mt-1 text-xs">Tham chiếu: {selected.compatibility.documentationReference}</p>}
      </section>}
     <section className="mt-6 border-t border-border pt-4" aria-labelledby="compatibility-history-title">
       <div className="flex items-center justify-between gap-3"><h3 id="compatibility-history-title" className="font-semibold">Lịch sử xác nhận tương thích</h3><button type="button" onClick={() => void historyQuery.refetch()} disabled={historyQuery.isFetching} className="text-xs font-medium text-primary disabled:opacity-50" data-testid="button-refresh-compatibility-history">Làm mới</button></div>
       {historyQuery.isLoading ? <p role="status" className="py-4 text-sm text-muted-foreground" data-testid="status-compatibility-history-loading">Đang tải lịch sử…</p>
         : historyQuery.isError ? <PortalDataError error={historyQuery.error} message="Không tải được lịch sử xác nhận."
           onRetry={() => void historyQuery.refetch()} testId="status-compatibility-history-error" />
         : !historyQuery.data?.length ? <p className="py-4 text-sm text-muted-foreground" data-testid="status-compatibility-history-empty">Thiết bị chưa có xác nhận nào.</p>
         : <ol className="mt-3 max-h-56 space-y-3 overflow-y-auto pr-1" data-testid="list-compatibility-history">{historyQuery.data.map((entry) => {
           const result = resultMeta[entry.result as keyof typeof resultMeta];
           return <li key={entry.id} className="rounded-lg border border-border bg-background p-3" data-testid={`item-compatibility-history-${entry.id}`}>
             <div className="flex flex-wrap items-center justify-between gap-2"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${result?.color ?? "bg-secondary text-secondary-foreground"}`}>{result?.label ?? entry.result}</span><time className="text-xs text-muted-foreground">{dateTime(entry.createdAt)}</time></div>
             <p className="mt-2 text-xs text-muted-foreground">Người xác nhận: <span className="font-medium text-foreground">{entry.actorName ?? "Tài khoản không còn tồn tại"}</span></p>
             <p className="mt-2 whitespace-pre-wrap break-words text-sm">{entry.note}</p>
           </li>;
         })}</ol>}
     </section>
     <form className="mt-6 space-y-3 border-t border-border pt-4" onSubmit={async (event) => {
       event.preventDefault(); setConfirmationBusy(true); setConfirmationMessage("");
       try {
         const record = await confirmationMutation.mutateAsync({
           id: selected.id,
           data: { note: confirmationNote, result: confirmationResult },
         });
         queryClient.setQueryData(historyQueryKey, (current: typeof historyQuery.data) => [
           record,
           ...(current ?? []).filter((entry) => entry.id !== record.id),
         ]);
         void queryClient.invalidateQueries({ queryKey: historyQueryKey });
         setConfirmationMessage("Đã lưu xác nhận kỹ thuật vào lịch sử. Cấu hình thiết bị không bị thay đổi.");
         setConfirmationNote("");
       } catch (error) { setConfirmationMessage(error instanceof Error ? error.message : "Không lưu được xác nhận."); }
       finally { setConfirmationBusy(false); }
     }}>
       <h3 className="font-semibold">Xác nhận kiểm tra tương thích</h3>
       <select aria-label="Kết quả tương thích" value={confirmationResult} onChange={(event) => setConfirmationResult(event.target.value as typeof confirmationResult)} className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"><option value="compatible">Đã xác nhận tương thích</option><option value="mismatch">Xác nhận có sai lệch</option><option value="not_applicable">Chưa thể kết luận</option></select>
       <textarea required minLength={8} maxLength={500} value={confirmationNote} onChange={(event) => setConfirmationNote(event.target.value)} placeholder="Ghi chú kiểm tra thực tế (tối thiểu 8 ký tự)" className="min-h-20 w-full rounded-md border border-border bg-background p-3 text-sm"/>
       <button disabled={confirmationBusy} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{confirmationBusy ? "Đang lưu…" : "Lưu xác nhận"}</button>
       {confirmationMessage && <p role="status" className="text-sm text-muted-foreground">{confirmationMessage}</p>}
     </form></section></div>}
  </main>;
}
