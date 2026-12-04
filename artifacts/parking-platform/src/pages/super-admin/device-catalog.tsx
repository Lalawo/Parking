import { useCallback, useEffect, useState } from "react";
import { autoRefreshAllowed } from "@/lib/auto-refresh";
import { AlertTriangle, Check, LoaderCircle, Plus, RefreshCw, Save, X } from "lucide-react";
import type { DeviceType } from "@workspace/api-client-react";

type Profile = {
  id: number; manufacturer: string; model: string; deviceType: DeviceType;
  connectionTypes: string[]; protocols: string[]; firmwareMin: string | null;
  firmwareMax: string | null; documentationName: string | null; documentationUrl: string | null;
  documentationReference: string | null;
  documentationCheckStatus: DocumentationCheckStatus;
  documentationCheckedAt: string | null;
  documentationCheckMessage: string | null;
  active: boolean; updatedAt: string;
  documentationSources: DocumentationSource[];
};
type DocumentationCheckStatus = "unchecked" | "checking" | "reachable" | "redirected" | "unreachable" | "blocked";
type DocumentationSource = {
  id?: number;
  name: string;
  url: string;
  reference: string | null;
  firmwareMin: string | null;
  firmwareMax: string | null;
  checkStatus?: DocumentationCheckStatus;
  checkedAt?: string | null;
  checkMessage?: string | null;
};
type History = { id: number; deviceId: number | null; catalogId: number | null; eventType: string; result: string; note: string; beforeSnapshot?: unknown; afterSnapshot?: unknown; createdAt: string; actorUserId: number | null };
type Draft = Omit<Profile, "id" | "updatedAt" | "documentationCheckStatus" | "documentationCheckedAt" | "documentationCheckMessage">;
type ImpactDevice = { deviceId: number; name: string; lotId: number; lotName: string; laneCode: string | null; before: { status: string; issues: string[] }; after: { status: string; issues: string[] } };
type ImpactPreview = { catalogId: number; affectedCount: number; affectedDevices: ImpactDevice[]; impactFingerprint: string };
const blank: Draft = { manufacturer: "", model: "", deviceType: "lpr_camera", connectionTypes: ["LAN"], protocols: ["ONVIF"], firmwareMin: null, firmwareMax: null, documentationName: null, documentationUrl: null, documentationReference: null, documentationSources: [], active: true };
const types: { value: DeviceType; label: string }[] = [
  { value: "lpr_camera", label: "Camera ANPR" }, { value: "barrier", label: "Barie" },
  { value: "ticket_machine", label: "Máy phát vé" }, { value: "qr_scanner", label: "Máy quét QR" }, { value: "sensor", label: "Cảm biến" },
];
const connections = ["LAN", "SERIAL", "USB", "GPIO", "VIRTUAL"];
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/devices/${path}`, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Máy chủ trả về ${response.status}`);
  return data as T;
}

function DocumentationLinkStatus({ source, onEdit }: { source: DocumentationSource; onEdit: () => void }) {
  const status = source.checkStatus ?? "unchecked";
  const warning = status === "unreachable" || status === "redirected" || status === "blocked";
  return <div role={warning ? "alert" : "status"} aria-live="polite" className={`mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border p-2 text-xs ${status === "reachable" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : status === "unchecked" || status === "checking" ? "border-slate-200 bg-slate-50 text-slate-600" : "border-amber-300 bg-amber-50 text-amber-950"}`}>
    {status === "reachable" ? <Check className="h-3.5 w-3.5"/> : <AlertTriangle className="h-3.5 w-3.5"/>}
    <span className="font-semibold">{status === "reachable" ? "Liên kết truy cập được" : status === "checking" ? "Đang kiểm tra liên kết" : status === "redirected" ? "Liên kết chuyển hướng, chưa xác minh đích mới" : status === "unreachable" ? "Cảnh báo: tài liệu không truy cập được" : status === "blocked" ? "Không thể kiểm tra URL theo chính sách an toàn" : "Chưa kiểm tra liên kết"}</span>
    {source.checkMessage && <span>{source.checkMessage}</span>}
    {source.checkedAt && <span>Kiểm tra lần cuối: {new Date(source.checkedAt).toLocaleString("vi-VN")}</span>}
    {status !== "reachable" && <button type="button" onClick={onEdit} className="font-bold underline">Cập nhật URL</button>}
  </div>;
}
function documentationFromSnapshot(snapshot: unknown) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return null;
  const row = snapshot as Record<string, unknown>;
  return {
    name: typeof row.documentationName === "string" ? row.documentationName : null,
    url: typeof row.documentationUrl === "string" ? row.documentationUrl : null,
    reference: typeof row.documentationReference === "string" ? row.documentationReference : null,
  };
}

export default function DeviceCatalog() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [history, setHistory] = useState<History[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  const [protocolText, setProtocolText] = useState("ONVIF");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [impactPreview, setImpactPreview] = useState<(ImpactPreview & { fingerprint: string }) | null>(null);
  const [impactAcknowledged, setImpactAcknowledged] = useState(false);
  const load = useCallback(async () => {
    try {
      const [catalog, events] = await Promise.all([api<Profile[]>("model-catalog"), api<History[]>("compatibility-history")]);
      setProfiles(catalog); setHistory(events);
    } catch (e) { setError(e instanceof Error ? e.message : "Không tải được dữ liệu."); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => autoRefreshAllowed() && void load(), 300_000);
    return () => window.clearInterval(timer);
  }, [load]);
  const startEdit = (profile?: Profile) => {
    setEditingId(profile?.id ?? null);
    setDraft(profile ? { manufacturer: profile.manufacturer, model: profile.model, deviceType: profile.deviceType, connectionTypes: profile.connectionTypes, protocols: profile.protocols, firmwareMin: profile.firmwareMin, firmwareMax: profile.firmwareMax, documentationName: profile.documentationName, documentationUrl: profile.documentationUrl, documentationReference: profile.documentationReference, documentationSources: profile.documentationSources ?? [], active: profile.active } : { ...blank });
    setProtocolText(profile?.protocols.join(", ") ?? "");
    setImpactPreview(null); setImpactAcknowledged(false);
    setError(""); setMessage("");
  };
  const buildPayload = () => ({ ...draft, manufacturer: draft.manufacturer.trim(), model: draft.model.trim(), protocols: protocolText.split(",").map((value) => value.trim()).filter(Boolean) });
  const previewFingerprint = (payload: ReturnType<typeof buildPayload>) => JSON.stringify(payload);
  const previewImpact = async () => {
    if (!editingId) return;
    setBusy(true); setError(""); setMessage(""); setImpactAcknowledged(false);
    const payload = buildPayload();
    try {
      const response = await api<ImpactPreview>(`model-catalog/${editingId}/impact-preview`, { method: "POST", body: JSON.stringify(payload) });
      setImpactPreview({ ...response, fingerprint: previewFingerprint(payload) });
    } catch (e) { setImpactPreview(null); setError(e instanceof Error ? e.message : "Không xem trước được ảnh hưởng."); }
    finally { setBusy(false); }
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const payload = buildPayload();
    if (editingId && (!impactPreview || impactPreview.fingerprint !== previewFingerprint(payload))) {
      setError("Hãy xem trước ảnh hưởng của hồ sơ trước khi lưu."); return;
    }
    if (editingId && impactPreview && impactPreview.affectedCount > 0 && !impactAcknowledged) {
      setError("Cần xác nhận đã xem các thiết bị bị ảnh hưởng trước khi lưu."); return;
    }
    setBusy(true); setError(""); setMessage("");
    try {
      let successMessage = "Đã lưu hồ sơ. Cấu hình thiết bị tại bãi không bị thay đổi.";
      if (editingId) {
        const saved = await api<Profile & { impactRecordedCount?: number }>(`model-catalog/${editingId}`, { method: "PUT", body: JSON.stringify({ ...payload, expectedImpactFingerprint: impactPreview!.impactFingerprint }) });
        successMessage = `Đã lưu hồ sơ. Đã ghi lịch sử ảnh hưởng cho ${saved.impactRecordedCount ?? impactPreview?.affectedCount ?? 0} thiết bị; cấu hình thiết bị không bị thay đổi.`;
      }
      else await api("model-catalog", { method: "POST", body: JSON.stringify(payload) });
      startEdit(); setMessage(successMessage); await load();
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Không lưu được hồ sơ.";
      if (reason.includes("xem trước lại")) { setImpactPreview(null); setImpactAcknowledged(false); }
      setError(reason);
    }
    finally { setBusy(false); }
  };
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => { setImpactPreview(null); setImpactAcknowledged(false); setDraft((current) => ({ ...current, [key]: value })); };
  const toggleConnection = (value: string) => update("connectionTypes", draft.connectionTypes.includes(value) ? draft.connectionTypes.filter((item) => item !== value) : [...draft.connectionTypes, value]);

  return <main className="mx-auto max-w-7xl space-y-6 p-5 md:p-8">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-[.18em] text-indigo-700">Super Admin · Device & Edge Fleet</p><h1 className="mt-2 text-2xl font-bold">Danh mục model & tương thích thiết bị</h1><p className="mt-1 max-w-3xl text-sm text-slate-600">Hồ sơ dùng chung theo nhà sản xuất, model và loại thiết bị. Đối chiếu chỉ tạo cảnh báo; không tự đổi giao thức, kết nối hay firmware tại bãi.</p></div>
      <button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"><RefreshCw className="h-4 w-4"/>Làm mới</button>
    </header>
    {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {message && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(340px,.85fr)]">
      <section className="overflow-hidden rounded-xl border bg-white">
        <div className="flex items-center justify-between border-b p-4"><h2 className="font-bold">Model đã đăng ký ({profiles.length})</h2><button onClick={() => startEdit()} className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white"><Plus className="h-4 w-4"/>Thêm model</button></div>
        {profiles.length === 0 ? <div className="p-8 text-center text-sm text-slate-500">Chưa có danh mục model tương thích. Tạo hồ sơ từ tài liệu kỹ thuật của nhà sản xuất.</div> :
          <div className="divide-y">{profiles.map((item) => <article key={item.id} className="flex flex-wrap items-start justify-between gap-4 p-4">
            <div><div className="flex items-center gap-2"><h3 className="font-semibold">{item.manufacturer} · {item.model}</h3><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${item.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{item.active ? "Đang dùng" : "Đã lưu trữ"}</span></div>
              <p className="mt-1 text-xs text-slate-600">{types.find((type) => type.value === item.deviceType)?.label} · {item.connectionTypes.join(", ")}</p>
              <p className="mt-1 text-xs text-slate-600">Protocol: {item.protocols.join(", ")}</p>
              <p className="mt-1 text-xs text-slate-500">Firmware: {item.firmwareMin ?? "chưa đặt"} – {item.firmwareMax ?? "chưa đặt"}</p>
              <p className="mt-2 text-xs font-semibold text-slate-700">Tài liệu hãng: {item.documentationSources?.length ?? (item.documentationUrl ? 1 : 0)}</p>
              {(item.documentationSources?.length ? item.documentationSources : item.documentationUrl ? [{
                name: item.documentationName ?? "Tài liệu cũ",
                url: item.documentationUrl,
                reference: item.documentationReference,
                firmwareMin: null,
                firmwareMax: null,
                checkStatus: item.documentationCheckStatus,
                checkedAt: item.documentationCheckedAt,
                checkMessage: item.documentationCheckMessage,
              }] : []).map((source, index) => <div key={source.id ?? index} className="mt-1 text-xs">
                <p><a href={source.url} target="_blank" rel="noreferrer" className="font-semibold text-indigo-700 underline">{source.name}</a><span className="ml-2 text-slate-500">Firmware {source.firmwareMin ?? "mọi phiên bản"} – {source.firmwareMax ?? "mọi phiên bản"}{source.reference ? ` · ${source.reference}` : ""}</span></p>
                <DocumentationLinkStatus source={{ ...source, checkStatus: source.checkStatus ?? item.documentationCheckStatus, checkedAt: source.checkedAt ?? item.documentationCheckedAt, checkMessage: source.checkMessage ?? item.documentationCheckMessage }} onEdit={() => startEdit(item)}/>
              </div>)}
            </div><button onClick={() => startEdit(item)} className="rounded-md border px-3 py-1.5 text-xs font-semibold">Chỉnh sửa</button>
          </article>)}</div>}
      </section>
      <section className="rounded-xl border bg-white p-5">
        <h2 className="mb-4 font-bold">{editingId ? `Sửa hồ sơ #${editingId}` : "Hồ sơ model mới"}</h2>
        <form onSubmit={save} className="space-y-3">
          <label className="block text-sm font-medium">Nhà sản xuất<input required maxLength={120} value={draft.manufacturer} onChange={(e) => update("manufacturer", e.target.value)} className="mt-1 w-full rounded-md border p-2"/></label>
          <label className="block text-sm font-medium">Model<input required maxLength={120} value={draft.model} onChange={(e) => update("model", e.target.value)} className="mt-1 w-full rounded-md border p-2"/></label>
          <label className="block text-sm font-medium">Loại thiết bị<select value={draft.deviceType} onChange={(e) => update("deviceType", e.target.value as DeviceType)} className="mt-1 w-full rounded-md border p-2">{types.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}</select></label>
          <fieldset><legend className="mb-1 text-sm font-medium">Phương thức kết nối tương thích</legend><div className="flex flex-wrap gap-x-4 gap-y-2">{connections.map((connection) => <label key={connection} className="inline-flex items-center gap-1 text-sm"><input type="checkbox" checked={draft.connectionTypes.includes(connection)} onChange={() => toggleConnection(connection)}/>{connection}</label>)}</div></fieldset>
          <label className="block text-sm font-medium">Giao thức (phân tách bằng dấu phẩy)<input required value={protocolText} onChange={(e) => { setProtocolText(e.target.value); setImpactPreview(null); setImpactAcknowledged(false); }} placeholder="ONVIF, RTSP" className="mt-1 w-full rounded-md border p-2"/></label>
          <div className="grid grid-cols-2 gap-3"><label className="text-sm font-medium">Firmware tối thiểu<input value={draft.firmwareMin ?? ""} onChange={(e) => update("firmwareMin", e.target.value || null)} placeholder="1.2.0" className="mt-1 w-full rounded-md border p-2"/></label><label className="text-sm font-medium">Firmware tối đa<input value={draft.firmwareMax ?? ""} onChange={(e) => update("firmwareMax", e.target.value || null)} placeholder="2.9.9" className="mt-1 w-full rounded-md border p-2"/></label></div>
          <fieldset className="space-y-3 rounded-lg border p-3"><legend className="px-1 text-sm font-semibold">Tài liệu hãng theo phiên bản firmware</legend>
            {draft.documentationSources.map((source, index) => <div key={index} className="space-y-2 rounded-md bg-slate-50 p-3">
              <div className="flex items-center justify-between"><span className="text-xs font-bold">Nguồn {index + 1}</span><button type="button" onClick={() => update("documentationSources", draft.documentationSources.filter((_, i) => i !== index))} className="text-xs text-rose-700">Xóa</button></div>
              <input aria-label={`Tên tài liệu ${index + 1}`} maxLength={200} value={source.name} onChange={(e) => update("documentationSources", draft.documentationSources.map((item, i) => i === index ? { ...item, name: e.target.value } : item))} placeholder="Tên tài liệu / hướng dẫn" className="w-full rounded-md border p-2 text-sm"/>
              <input aria-label={`URL tài liệu ${index + 1}`} type="url" maxLength={1000} value={source.url} onChange={(e) => update("documentationSources", draft.documentationSources.map((item, i) => i === index ? { ...item, url: e.target.value } : item))} placeholder="https://vendor.example/manual.pdf" className="w-full rounded-md border p-2 text-sm"/>
              <div className="grid grid-cols-2 gap-2"><input aria-label="Firmware từ" value={source.firmwareMin ?? ""} onChange={(e) => update("documentationSources", draft.documentationSources.map((item, i) => i === index ? { ...item, firmwareMin: e.target.value || null } : item))} placeholder="Firmware từ (ví dụ 1.0)" className="rounded-md border p-2 text-sm"/><input aria-label="Firmware đến" value={source.firmwareMax ?? ""} onChange={(e) => update("documentationSources", draft.documentationSources.map((item, i) => i === index ? { ...item, firmwareMax: e.target.value || null } : item))} placeholder="Firmware đến (ví dụ 1.9)" className="rounded-md border p-2 text-sm"/></div>
              <input aria-label="Trang hoặc mục tham khảo" maxLength={200} value={source.reference ?? ""} onChange={(e) => update("documentationSources", draft.documentationSources.map((item, i) => i === index ? { ...item, reference: e.target.value || null } : item))} placeholder="Trang / phiên bản / mục tham khảo" className="w-full rounded-md border p-2 text-sm"/>
            </div>)}
            <button type="button" onClick={() => update("documentationSources", [...draft.documentationSources, { name: "", url: "", reference: null, firmwareMin: null, firmwareMax: null }])} className="rounded-md border px-3 py-2 text-xs font-semibold">+ Thêm tài liệu</button>
            <p className="text-[11px] text-slate-500">Nếu dải firmware chồng lấn hoặc không xác định được firmware thiết bị, hệ thống sẽ không tự chọn tài liệu.</p>
          </fieldset>
          {editingId && <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.active} onChange={(e) => update("active", e.target.checked)}/>Model được dùng để đối chiếu mới</label>}
          {editingId && <button type="button" disabled={busy || !draft.connectionTypes.length || !protocolText.trim()} onClick={() => void previewImpact()} className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-bold text-amber-900 disabled:opacity-50"><AlertTriangle className="h-4 w-4"/>{busy ? "Đang tính ảnh hưởng…" : "Xem trước ảnh hưởng"}</button>}
          {impactPreview && <section aria-live="polite" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/70 p-3">
            <div><h3 className="font-bold text-amber-950">{impactPreview.affectedCount ? `${impactPreview.affectedCount} thiết bị có kết quả đối chiếu thay đổi` : "Không có thiết bị đổi kết quả đối chiếu"}</h3><p className="text-xs text-amber-900">Đây chỉ là cảnh báo dự kiến. Giá trị cấu hình đang lưu trên thiết bị sẽ được giữ nguyên.</p></div>
            {impactPreview.affectedDevices.length > 0 && <div className="max-h-64 space-y-2 overflow-auto">{impactPreview.affectedDevices.map((device) => <article key={device.deviceId} className="rounded-lg border border-amber-200 bg-white p-3 text-xs">
              <p className="font-bold">{device.name} · #{device.deviceId} · {device.lotName}{device.laneCode ? ` · ${device.laneCode}` : ""}</p>
              <p className="mt-1 text-slate-600">Hiện tại: <b>{device.before.status}</b>{device.before.issues.length ? ` — ${device.before.issues.join(" ")}` : " — Không có sai lệch."}</p>
              <p className="mt-1 text-amber-900">Sau khi lưu: <b>{device.after.status}</b>{device.after.issues.length ? ` — ${device.after.issues.join(" ")}` : " — Không có sai lệch."}</p>
            </article>)}</div>}
            {impactPreview.affectedCount > 0 && <label className="flex items-start gap-2 text-xs font-semibold text-amber-950"><input type="checkbox" checked={impactAcknowledged} onChange={(e) => setImpactAcknowledged(e.target.checked)}/>Tôi đã xem danh sách và đồng ý lưu hồ sơ dùng chung; cấu hình thực tế tại bãi không bị sửa.</label>}
          </section>}
          <div className="flex gap-2 pt-2"><button disabled={busy || !draft.connectionTypes.length || !protocolText.trim() || Boolean(editingId && (!impactPreview || impactPreview.fingerprint !== previewFingerprint(buildPayload()) || (impactPreview.affectedCount > 0 && !impactAcknowledged)))} className="inline-flex items-center gap-2 rounded-lg bg-indigo-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? <LoaderCircle className="h-4 w-4 animate-spin"/> : <Save className="h-4 w-4"/>}Lưu thay đổi</button>{editingId && <button type="button" onClick={() => startEdit()} className="inline-flex items-center gap-1 rounded-lg border px-4 py-2 text-sm"><X className="h-4 w-4"/>Hủy sửa</button>}</div>
        </form>
      </section>
    </div>
    <section className="overflow-hidden rounded-xl border bg-white"><div className="flex items-center gap-2 border-b p-4"><AlertTriangle className="h-4 w-4 text-amber-600"/><h2 className="font-bold">Lịch sử model và xác nhận kỹ thuật</h2></div>
      {!history.length ? <p className="p-5 text-sm text-slate-500">Chưa có thay đổi hoặc xác nhận kỹ thuật được ghi nhận.</p> : <div className="divide-y">{history.map((event) => {
        const beforeSource = documentationFromSnapshot(event.beforeSnapshot);
        const afterSource = documentationFromSnapshot(event.afterSnapshot);
        const sourceChanged = event.eventType === "catalog_updated" && JSON.stringify(beforeSource) !== JSON.stringify(afterSource);
        return <div key={event.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><div><b>{event.eventType === "technical_confirmation" ? `Thiết bị #${event.deviceId} · xác nhận kỹ thuật` : event.eventType === "catalog_impact" ? `Thiết bị #${event.deviceId} · bị ảnh hưởng bởi thay đổi model` : `Model #${event.catalogId} · ${event.eventType === "catalog_created" ? "tạo hồ sơ" : "cập nhật hồ sơ"}`}</b><p className="text-xs text-slate-500">{event.note} · người thao tác #{event.actorUserId ?? "đã xóa"}</p>
          {sourceChanged && <div className="mt-2 space-y-1 text-xs"><p><b>Nguồn trước:</b> {beforeSource?.name ?? "Không có"}{beforeSource?.url ? ` · ${beforeSource.url}` : ""}{beforeSource?.reference ? ` · ${beforeSource.reference}` : ""}</p><p><b>Nguồn sau:</b> {afterSource?.name ?? "Không có"}{afterSource?.url ? ` · ${afterSource.url}` : ""}{afterSource?.reference ? ` · ${afterSource.reference}` : ""}</p></div>}
        </div><span className="text-xs text-slate-500">{new Date(event.createdAt).toLocaleString("vi-VN")}</span></div>;
      })}</div>}
      <div className="p-3 text-xs text-slate-500"><Check className="mr-1 inline h-3.5 w-3.5"/>Chỉ ghi nhận xác nhận và cảnh báo; thay đổi cấu hình thực tế vẫn cần thao tác riêng có thẩm quyền.</div>
    </section>
  </main>;
}
