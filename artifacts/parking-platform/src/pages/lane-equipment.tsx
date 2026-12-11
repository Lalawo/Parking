import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useListParkingLots } from "@workspace/api-client-react";
import { Camera, Check, ChevronDown, Copy, DoorOpen, Loader2, Unplug, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthStore } from "@/store/auth-store";

/**
 * Gắn camera & barie vào làn — chỉ những thông tin tối thiểu:
 *  - camera: dán link hoặc nhập IP (kèm tài khoản), hệ thống tự dò đường dẫn video;
 *  - barie: chọn loại barie và cách mở trong danh sách, chỉ cần IP khi mở qua mạng.
 */
type Option = { value: string; label: string; needsAddress?: boolean };
type CameraInfo = { id: number; name: string; address: string | null; status: string; lastSeenAt?: string | null; silentMinutes?: number | null; pushPath: string | null; lastPlate: string | null; lastPlateAt: string | null } | null;
type Lane = {
  gateId: number; name: string; laneKey: string | null; direction: "entry" | "exit";
  camera: CameraInfo; overviewCamera: CameraInfo;
  barrier: { id: number; kind: string | null; openMethod: string | null; address: string | null } | null;
};
type LaneSettings = { anprMinConfidence: number; lanePlateHoldSeconds: number; cameraOfflineMinutes: number };
type Limits = Record<keyof LaneSettings, { min: number; max: number; fallback: number }>;
type Equipment = { lotId: number; lanes: Lane[]; barrierKinds: Option[]; barrierOpenMethods: Option[]; settings?: LaneSettings; settingLimits?: Limits };

function timeVi(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  const time = date.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });
  const day = date.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });
  const today = new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });
  return day === today ? time : `${time} ngày ${day}`;
}
type Notice = { kind: "ok" | "error"; text: string };

const apiBase = import.meta.env.VITE_API_BASE_URL ?? "";

function useApi() {
  const token = useAuthStore((state) => state.token);
  return async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`${apiBase}${path}`, {
      ...init,
      cache: "no-store",
      headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Không kết nối được máy chủ.");
    return body;
  };
}

function Select({ id, value, options, placeholder, onChange }: { id: string; value: string; options: Option[]; placeholder: string; onChange: (value: string) => void }) {
  return (
    <span className="relative block">
      <select id={id} data-testid={id} value={value} onChange={(event) => onChange(event.target.value)}
        className="w-full appearance-none rounded-lg border border-border bg-background px-3 py-2 pr-9 text-sm">
        <option value="">{placeholder}</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
    </span>
  );
}

function CameraSlot({ lane, kind, onSaved }: { lane: Lane; kind: "anpr" | "overview"; onSaved: () => void }) {
  const api = useApi();
  const camera = kind === "anpr" ? lane.camera : lane.overviewCamera;
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [copied, setCopied] = useState(false);
  const title = kind === "anpr" ? "Camera nhận diện biển số" : "Camera toàn cảnh (không bắt buộc)";
  const pushUrl = camera?.pushPath ? `${window.location.origin}${camera.pushPath}` : null;

  const save = async () => {
    setBusy(true); setNotice(null);
    try {
      const result = await api(`/api/lane-equipment/${lane.gateId}/camera`, { method: "PUT", body: JSON.stringify({ kind, address }) });
      setNotice({ kind: result.reachable ? "ok" : "error", text: result.message });
      setEditing(false); setAddress("");
      onSaved();
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally { setBusy(false); }
  };
  const detach = async () => {
    setBusy(true); setNotice(null);
    try {
      await api(`/api/lane-equipment/${lane.gateId}/camera?kind=${kind}`, { method: "DELETE" });
      setNotice({ kind: "ok", text: "Đã gỡ camera khỏi làn." });
      onSaved();
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally { setBusy(false); }
  };

  return (
    <div className="rounded-lg border border-border p-3" data-testid={`lane-${lane.gateId}-${kind}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold">
          {kind === "anpr" ? <Camera className="h-4 w-4 text-primary" /> : <Video className="h-4 w-4 text-primary" />}{title}
        </p>
        {camera && <span data-testid={`lane-${lane.gateId}-${kind}-status`} className={`rounded px-2 py-0.5 text-[11px] font-semibold ${camera.status === "online" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : kind === "anpr" ? "bg-red-500/15 text-red-700 dark:text-red-400" : "bg-amber-500/15 text-amber-700 dark:text-amber-400"}`}>
          {camera.status === "online" ? "Đang kết nối"
            : kind !== "anpr" ? "Chưa thấy hình"
            : camera.lastSeenAt ? `Mất tín hiệu từ ${timeVi(camera.lastSeenAt)}` : "Chưa gửi tín hiệu"}
        </span>}
      </div>
      {camera && !editing && <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{camera.address ?? "—"}</p>}
      {(!camera || editing) ? (
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <Input aria-label={`Địa chỉ ${title}`} value={address} onChange={(event) => setAddress(event.target.value)} autoComplete="off"
            placeholder="Dán link rtsp://… hoặc nhập admin:matkhau@192.168.1.64" className="font-mono text-sm" />
          <Button type="button" disabled={busy || !address.trim()} onClick={save} className="shrink-0">
            {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Đang dò camera…</> : <><Check className="mr-2 h-4 w-4" />Gắn camera</>}
          </Button>
          {editing && <Button type="button" variant="ghost" onClick={() => setEditing(false)}>Hủy</Button>}
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>Đổi camera</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={detach}><Unplug className="mr-1 h-4 w-4" />Gỡ</Button>
        </div>
      )}
      {kind === "anpr" && camera && pushUrl && !editing && (
        <div className="mt-3 rounded-md bg-muted/50 p-2 text-xs">
          <p className="font-medium text-foreground">Link để camera gửi biển số (dán vào mục “Máy chủ nhận sự kiện / HTTP push” của camera):</p>
          <div className="mt-1 flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all text-[11px] text-muted-foreground">{pushUrl}</code>
            <Button type="button" size="sm" variant="outline" className="h-7 shrink-0" onClick={() => {
              void navigator.clipboard?.writeText(pushUrl).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); });
            }}><Copy className="mr-1 h-3.5 w-3.5" />{copied ? "Đã chép" : "Chép"}</Button>
          </div>
          <p className="mt-1 text-muted-foreground">
            {camera.lastPlate ? `Biển số gần nhất: ${camera.lastPlate} · ${new Date(camera.lastPlateAt!).toLocaleString("vi-VN")}` : "Chưa nhận biển số nào từ camera này."}
          </p>
        </div>
      )}
      {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`mt-2 text-xs ${notice.kind === "error" ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}`}>{notice.text}</p>}
    </div>
  );
}

function BarrierSlot({ lane, kinds, methods, onSaved }: { lane: Lane; kinds: Option[]; methods: Option[]; onSaved: () => void }) {
  const api = useApi();
  const [kind, setKind] = useState(lane.barrier?.kind ?? "");
  const [openMethod, setOpenMethod] = useState(lane.barrier?.openMethod ?? "");
  const [address, setAddress] = useState(lane.barrier?.address ?? "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const needsAddress = methods.find((method) => method.value === openMethod)?.needsAddress ?? false;
  const unchanged = kind === (lane.barrier?.kind ?? "") && openMethod === (lane.barrier?.openMethod ?? "") && address === (lane.barrier?.address ?? "");

  const save = async () => {
    setBusy(true); setNotice(null);
    try {
      await api(`/api/lane-equipment/${lane.gateId}/barrier`, { method: "PUT", body: JSON.stringify({ kind, openMethod, address: needsAddress ? address : "" }) });
      setNotice({ kind: "ok", text: "Đã gắn barie vào làn." });
      onSaved();
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally { setBusy(false); }
  };

  return (
    <div className="rounded-lg border border-border p-3" data-testid={`lane-${lane.gateId}-barrier`}>
      <p className="flex items-center gap-2 text-sm font-semibold"><DoorOpen className="h-4 w-4 text-primary" />Barie</p>
      <div className="mt-2 grid gap-2">
        <Select id={`barrier-kind-${lane.gateId}`} value={kind} options={kinds} placeholder="Chọn loại barie" onChange={setKind} />
        <Select id={`barrier-method-${lane.gateId}`} value={openMethod} options={methods} placeholder="Chọn cách mở" onChange={setOpenMethod} />
        {needsAddress && <Input aria-label="IP bộ điều khiển barie" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="IP, ví dụ 192.168.1.50" className="font-mono text-sm" />}
      </div>
      <div className="mt-2 flex items-center gap-3">
        <Button type="button" size="sm" disabled={busy || !kind || !openMethod || (needsAddress && !address.trim()) || unchanged} onClick={save}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}Lưu barie
        </Button>
        {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-destructive" : "text-emerald-700 dark:text-emerald-400"}`}>{notice.text}</p>}
      </div>
    </div>
  );
}

const SETTING_FIELDS: Array<{ key: keyof LaneSettings; label: string; unit: string; help: string }> = [
  { key: "anprMinConfidence", label: "Ngưỡng độ tin cậy ANPR", unit: "%", help: "Biển số camera đọc thấp hơn mức này không tự điền, nhân viên phải kiểm tra trước." },
  { key: "lanePlateHoldSeconds", label: "Giữ biển số tại làn", unit: "giây", help: "Biển số mới nhất của camera được giữ trên màn Xe vào/Xe ra trong khoảng này." },
  { key: "cameraOfflineMinutes", label: "Báo camera mất kết nối sau", unit: "phút", help: "Camera biển số không gửi biển số hay tín hiệu nào lâu hơn mức này sẽ hiện mất kết nối." },
];

function LaneSettingsCard({ lotId, settings, limits, onSaved }: { lotId: number; settings: LaneSettings; limits?: Limits; onSaved: () => void }) {
  const api = useApi();
  const asText = (value: LaneSettings): Record<keyof LaneSettings, string> => ({
    anprMinConfidence: String(value.anprMinConfidence), lanePlateHoldSeconds: String(value.lanePlateHoldSeconds), cameraOfflineMinutes: String(value.cameraOfflineMinutes),
  });
  const [values, setValues] = useState(() => asText(settings));
  const saved = JSON.stringify(settings);
  useEffect(() => { setValues(asText(JSON.parse(saved) as LaneSettings)); }, [saved]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const changed = SETTING_FIELDS.some((field) => values[field.key] !== String(settings[field.key]));
  const save = async () => {
    setBusy(true); setNotice(null);
    try {
      const body = Object.fromEntries(SETTING_FIELDS.map((field) => [field.key, Number(values[field.key])]));
      await api(`/api/lane-equipment/settings?lotId=${lotId}`, { method: "PUT", body: JSON.stringify(body) });
      setNotice({ kind: "ok", text: "Đã lưu cài đặt làn." });
      onSaved();
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
    } finally { setBusy(false); }
  };
  return (
    <section className="rounded-xl border border-border bg-card p-4" data-testid="lane-settings" aria-labelledby="lane-settings-title">
      <h2 id="lane-settings-title" className="text-base font-bold">Cài đặt nhận diện biển số của bãi</h2>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {SETTING_FIELDS.map((field) => (
          <label key={field.key} className="block text-sm">
            <span className="font-medium">{field.label} ({field.unit})</span>
            <Input type="number" data-testid={`lane-setting-${field.key}`} value={values[field.key]} min={limits?.[field.key].min} max={limits?.[field.key].max}
              onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))} className="mt-1" />
            <span className="mt-1 block text-xs text-muted-foreground">{field.help}{limits ? ` Từ ${limits[field.key].min} đến ${limits[field.key].max}, mặc định ${limits[field.key].fallback}.` : ""}</span>
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button size="sm" data-testid="lane-settings-save" disabled={busy || !changed} onClick={() => void save()}>{busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Check className="mr-1 h-4 w-4" />}Lưu cài đặt</Button>
        {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-destructive" : "text-emerald-700 dark:text-emerald-400"}`}>{notice.text}</p>}
      </div>
    </section>
  );
}

export default function LaneEquipmentPage() {
  const user = useAuthStore((state) => state.user);
  const api = useApi();
  const queryClient = useQueryClient();
  const ownLotId = user?.role === "lot_admin" ? user.parkingLotId ?? null : null;
  const lotsQuery = useListParkingLots({ query: { enabled: !ownLotId } } as never) as { data?: Array<{ id: number; name: string; city: string }>; isLoading: boolean };
  const lots = lotsQuery.data ?? [];
  const [pickedLotId, setPickedLotId] = useState<number | null>(null);
  const lotId = ownLotId ?? pickedLotId ?? lots[0]?.id ?? null;
  const equipment = useQuery<Equipment>({
    queryKey: ["/api/lane-equipment", lotId],
    queryFn: () => api(`/api/lane-equipment?lotId=${lotId}`),
    enabled: Boolean(lotId),
  });
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ["/api/lane-equipment", lotId] }); };

  return (
    <main className="space-y-5" data-testid="page-lane-equipment">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Thiết bị tại làn</p>
          <h1 className="mt-1 text-2xl font-bold text-foreground">Gắn camera & barie vào làn</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Camera: dán link camera hoặc chỉ nhập IP kèm tài khoản, hệ thống tự tìm đường dẫn video. Sau đó chép “link gửi biển số” vào camera để biển số tự hiện ở màn hình làn vào/ra.
            Barie: chọn loại và cách mở là xong.
          </p>
        </div>
        {!ownLotId && <label className="block w-full text-sm sm:w-80">
          <span className="mb-1 block font-medium">Bãi xe</span>
          <Select id="lane-equipment-lot" value={lotId ? String(lotId) : ""} placeholder="Chọn bãi"
            options={lots.map((lot) => ({ value: String(lot.id), label: `${lot.name} · ${lot.city}` }))}
            onChange={(value) => setPickedLotId(value ? Number(value) : null)} />
        </label>}
      </header>

      {equipment.isError && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">{(equipment.error as Error).message}</p>}
      {lotId && equipment.isLoading && <p role="status" className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Đang tải danh sách làn…</p>}
      {!lotId && !lotsQuery.isLoading && <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Chưa có bãi nào trong phạm vi của bạn.</p>}
      {equipment.data && equipment.data.lanes.length === 0 && <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Bãi chưa có làn. Hãy chọn số làn ở màn hình “Cấu hình bãi” trước.</p>}

      {equipment.data && (() => {
        const silent = equipment.data.lanes.filter((lane) => lane.camera && lane.camera.status !== "online" && lane.camera.status !== "maintenance");
        return silent.length > 0 && <p role="alert" data-testid="lane-cameras-offline" className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-700 dark:text-red-400">
          {silent.length} camera biển số đang mất kết nối: {silent.map((lane) => lane.name).join(", ")}. Nhân viên làn sẽ phải nhập biển số bằng tay cho tới khi camera gửi lại.
        </p>;
      })()}

      {equipment.data?.settings && lotId && <LaneSettingsCard key={lotId} lotId={lotId}
        settings={equipment.data.settings} limits={equipment.data.settingLimits} onSaved={refresh} />}

      <div className="grid gap-4 xl:grid-cols-2">
        {equipment.data?.lanes.map((lane) => (
          <section key={lane.gateId} className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label={lane.name}>
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">{lane.name}</h2>
              <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${lane.direction === "entry" ? "bg-sky-500/15 text-sky-700 dark:text-sky-400" : "bg-violet-500/15 text-violet-700 dark:text-violet-400"}`}>
                {lane.direction === "entry" ? "Làn vào" : "Làn ra"}
              </span>
            </div>
            <CameraSlot lane={lane} kind="anpr" onSaved={refresh} />
            <CameraSlot lane={lane} kind="overview" onSaved={refresh} />
            <BarrierSlot key={`${lane.gateId}-${lane.barrier?.kind}-${lane.barrier?.openMethod}-${lane.barrier?.address}`} lane={lane}
              kinds={equipment.data!.barrierKinds} methods={equipment.data!.barrierOpenMethods} onSaved={refresh} />
          </section>
        ))}
      </div>
    </main>
  );
}
