import { useCallback, useEffect, useState } from "react";
import { Camera, Check, CircleAlert, VideoOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthStore } from "@/store/auth-store";

type LaneDirection = "entry" | "exit";

type LaneOperationPanelProps = {
  direction: LaneDirection;
  laneName: string;
  lotId: number | null;
  laneKey: string | null;
  plateNumber: string;
  hasVehicle: boolean;
  busy?: boolean;
  onPlateNumberChange: (value: string) => void;
  onConfirmVehicle: () => void;
  onRejectVehicle: () => void;
  /** Called once for each new plate the lane camera sends. */
  onPlateDetected?: (plateNumber: string) => void;
};

type FeedCamera = { kind: "ANPR" | "OVERVIEW"; id: number | null; name: string | null; streamUrl: string | null };

function LiveCameraFeed({ kind, direction, laneName, lotId, laneKey }: Pick<LaneOperationPanelProps, "direction" | "laneName" | "lotId" | "laneKey"> & { kind: FeedCamera["kind"] }) {
  const token = useAuthStore((state) => state.token);
  const [cameras, setCameras] = useState<FeedCamera[]>([]);
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [live, setLive] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});

  const loadStreams = useCallback(async (signal?: AbortSignal) => {
    if (!lotId || !token) {
      setCameras([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const params = new URLSearchParams({ lotId: String(lotId), direction });
      if (laneKey) params.set("laneKey", laneKey);
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/camera-streams/lane?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal,
      });
      if (!response.ok) throw new Error("Không thể tải cấu hình luồng camera.");
      const data = await response.json() as { cameras?: FeedCamera[] };
      setCameras(data.cameras ?? []);
      setLive({});
      setFailed({});
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setCameras([]);
      setFailed({ ANPR: true, OVERVIEW: true });
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [direction, laneKey, lotId, token]);

  useEffect(() => {
    const controller = new AbortController();
    void loadStreams(controller.signal);
    return () => controller.abort();
  }, [loadStreams, retryCount]);

  useEffect(() => {
    if (!Object.values(failed).some(Boolean) || !cameras.some((camera) => camera.streamUrl)) return;
    const timer = window.setTimeout(() => setRetryCount((count) => count + 1), 5_000);
    return () => window.clearTimeout(timer);
  }, [cameras, failed]);

  const camera = cameras.find((item) => item.kind === kind);
  const retry = () => {
    setFailed({});
    setRetryCount((count) => count + 1);
  };

  return (
    <div className="relative flex aspect-video flex-col items-center justify-center gap-2 bg-slate-950 text-center text-slate-300">
      {loading ? (
        <><span className="h-6 w-6 animate-spin rounded-full border-2 border-slate-500 border-t-white" /><span className="text-xs">Đang kết nối camera…</span></>
      ) : camera?.streamUrl && !failed[kind] ? (
        <>
          <img
            key={camera.streamUrl}
            src={camera.streamUrl}
            alt={`${kind === "ANPR" ? "Camera ANPR" : "Camera quan sát"} ${laneName}`}
            className="absolute inset-0 h-full w-full object-contain"
            onLoad={() => setLive((value) => ({ ...value, [kind]: true }))}
            onError={() => setFailed((value) => ({ ...value, [kind]: true }))}
          />
          <span className={`absolute left-2 top-2 z-10 rounded px-2 py-1 text-[10px] font-bold ${live[kind] ? "bg-emerald-600 text-white" : "bg-amber-500 text-black"}`}>
            {live[kind] ? "TRỰC TIẾP" : "ĐANG KẾT NỐI"}
          </span>
        </>
      ) : (
        <>
          <VideoOff className="h-7 w-7 text-slate-500" aria-hidden="true" />
          <span className="text-xs font-medium">{failed[kind] ? "Mất kết nối luồng camera" : "Chưa cấu hình luồng hình ảnh thật"}</span>
          <span className="text-[10px] text-slate-500">{camera?.name ?? `${laneName} · không có camera được gán`}</span>
          <Button type="button" size="sm" variant="outline" onClick={retry} className="mt-1 h-7 border-slate-600 text-xs text-slate-200">Kết nối lại</Button>
        </>
      )}
    </div>
  );
}

type LanePlate = { id: number; plateNumber: string; confidence: number; lowConfidence?: boolean };
type LaneCameraSignal = { online: boolean; status: string; lastSeenAt: string | null; silentMinutes: number | null; offlineAfterMinutes: number };
type LanePlateState = { cameraAttached: boolean; camera: LaneCameraSignal | null; minConfidence: number | null; lowPlate: LanePlate | null; dismissLowPlate: () => void };

const timeVi = (value: string | null) => value ? new Date(value).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }) : null;

/**
 * Polls the plate the lane's camera last sent and reports each new one once. A plate read below the lot's
 * confidence threshold is not filled in: it is offered to the operator, who checks the vehicle first.
 */
function useLanePlate(lotId: number | null, laneKey: string | null, onPlate?: (plate: string) => void): LanePlateState {
  const token = useAuthStore((state) => state.token);
  const [cameraAttached, setCameraAttached] = useState(false);
  const [camera, setCamera] = useState<LaneCameraSignal | null>(null);
  const [minConfidence, setMinConfidence] = useState<number | null>(null);
  const [lowPlate, setLowPlate] = useState<LanePlate | null>(null);
  useEffect(() => {
    setLowPlate(null);
    if (!lotId || !laneKey || !token || !onPlate) return;
    let alive = true;
    let lastId: number | null | undefined;
    const poll = async () => {
      try {
        const params = new URLSearchParams({ lotId: String(lotId), laneKey });
        const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/lane-equipment/lane-plate?${params}`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        if (!response.ok || !alive) return;
        const data = await response.json() as { cameraAttached?: boolean; camera?: LaneCameraSignal; minConfidence?: number; plate: LanePlate | null };
        setCameraAttached(Boolean(data.cameraAttached));
        setCamera(data.camera ?? null);
        setMinConfidence(typeof data.minConfidence === "number" ? data.minConfidence : null);
        const id = data.plate?.id ?? null;
        // The first answer only sets the baseline, so an old plate is not filled in when the screen opens.
        if (lastId !== undefined && id !== null && id !== lastId && data.plate) {
          if (data.plate.lowConfidence) setLowPlate(data.plate);
          else { setLowPlate(null); onPlate(data.plate.plateNumber); }
        }
        lastId = id ?? lastId ?? null;
      } catch { /* keep polling */ }
    };
    void poll();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void poll(); }, 2_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [lotId, laneKey, token, onPlate]);
  return { cameraAttached, camera, minConfidence, lowPlate, dismissLowPlate: () => setLowPlate(null) };
}

export function LaneOperationPanel({
  direction,
  laneName,
  lotId,
  laneKey,
  plateNumber,
  hasVehicle,
  busy = false,
  onPlateNumberChange,
  onConfirmVehicle,
  onRejectVehicle,
  onPlateDetected,
}: LaneOperationPanelProps) {
  const [rejected, setRejected] = useState(false);
  const lanePlate = useLanePlate(lotId, laneKey, onPlateDetected);
  const cameraSendsPlates = lanePlate.cameraAttached && lanePlate.camera?.online !== false;
  const cameraSilent = lanePlate.cameraAttached && lanePlate.camera?.online === false;
  const isEntry = direction === "entry";

  useEffect(() => setRejected(false), [plateNumber, hasVehicle]);

  return (
    <section className="space-y-3" aria-label={`Vận hành ${isEntry ? "làn vào" : "làn ra"} ${laneName}`}>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {[
          { title: "Camera nhận diện biển số (ANPR)", type: "ANPR" as const },
          { title: "Camera quan sát làn xe", type: "OVERVIEW" as const },
        ].map((camera) => (
          <div key={camera.type} data-testid="lane-camera-preview" className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <Camera className="h-4 w-4 shrink-0 text-primary" />
                <span className="truncate text-sm font-semibold">{camera.title}</span>
              </div>
              <span className="rounded-md bg-muted px-2 py-1 font-mono text-[10px] text-muted-foreground">{camera.type}</span>
            </div>
            <LiveCameraFeed kind={camera.type} direction={direction} laneName={laneName} lotId={lotId} laneKey={laneKey} />
          </div>
        ))}
      </div>

      {cameraSendsPlates && (
        <p className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-400" data-testid="lane-plate-auto">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />Camera đã gắn: biển số sẽ tự điền khi xe tới.
        </p>
      )}

      {cameraSilent && (
        <p role="alert" className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/5 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-400" data-testid="lane-camera-offline">
          <VideoOff className="h-4 w-4 shrink-0" />
          {lanePlate.camera?.lastSeenAt
            ? `Camera biển số mất kết nối: không gửi tín hiệu từ ${timeVi(lanePlate.camera.lastSeenAt)} (quá ${lanePlate.camera.offlineAfterMinutes} phút).`
            : "Camera biển số chưa gửi tín hiệu lần nào."}
          {" "}Nhập biển số bằng tay và báo kỹ thuật kiểm tra camera.
        </p>
      )}

      {lanePlate.lowPlate && onPlateDetected && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-300" data-testid="lane-plate-low-confidence">
          <CircleAlert className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">
            Camera đọc được <strong className="font-mono">{lanePlate.lowPlate.plateNumber}</strong> nhưng độ tin cậy chỉ {lanePlate.lowPlate.confidence}% (ngưỡng {lanePlate.minConfidence ?? 80}%).
            {" "}Nhìn biển số thật của xe trước khi dùng, hoặc tự gõ biển số.
          </span>
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => { const plate = lanePlate.lowPlate!.plateNumber; lanePlate.dismissLowPlate(); onPlateDetected(plate); }}>
            Đã kiểm tra, dùng biển này
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={lanePlate.dismissLowPlate}>Bỏ qua</Button>
        </div>
      )}

      <section className="rounded-xl border border-border bg-card p-3 sm:p-4" aria-label={`Các bước ${isEntry ? "xe vào" : "xe ra"}`} data-testid={`lane-process-steps-${direction}`}>
        <h3 className="text-sm font-bold text-foreground">{isEntry ? "Quy trình xe vào" : "Quy trình xe ra"}</h3>
        {/* Phones show the steps as a compact strip (number and name); the explanations appear from tablet width up. */}
        <ol className={`mt-3 grid gap-2 ${isEntry ? "grid-cols-3" : "grid-cols-4 sm:grid-cols-2 xl:grid-cols-4"}`}>
          {(isEntry
            ? [
                ["01", "Nhận diện", "Chờ sự kiện thật từ ANPR; nếu chưa kết nối, nhập biển số thủ công."],
                ["02", "Đối chiếu", "Kiểm tra biển số và loại xe trước khi ghi nhận."],
                ["03", "Ghi lượt vào", "Lưu sự kiện vào Local Core rồi theo dõi đồng bộ."],
              ]
            : [
                ["01", "Nhận diện", "Chọn sự kiện ANPR hoặc nhập biển số để tra cứu."],
                ["02", "Tìm phiên", "Chỉ tiếp tục khi khớp đúng một phiên đang hoạt động."],
                ["03", "Thanh toán", "Dùng báo giá máy chủ và phương thức được bãi bật."],
                ["04", "Xác nhận ra", "Quyền ra, mở barie và xác nhận xe qua là các bước riêng."],
              ]
          ).map(([number, title, detail]) => (
            <li key={number} className="min-w-0 rounded-lg border border-border bg-muted/30 p-2 sm:p-3">
              <p className="text-[10px] font-extrabold tracking-widest text-primary">{number}</p>
              <p className="mt-1 text-[11px] font-bold leading-tight text-foreground sm:text-xs">{title}</p>
              <p className="mt-1 hidden text-xs leading-relaxed text-muted-foreground sm:block">{detail}</p>
            </li>
          ))}
        </ol>
      </section>

      {hasVehicle && (
        <div data-testid="lane-plate-review" className={`grid gap-3 rounded-xl border p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end ${rejected ? "border-red-500/40 bg-red-500/5" : "border-primary/30 bg-primary/5"}`}>
          <label className="grid min-w-0 gap-1.5 text-xs font-semibold text-muted-foreground">
            Biển số xe nhận diện
            <Input
              aria-label="Biển số xe nhận diện"
              value={plateNumber}
              onChange={(event) => onPlateNumberChange(event.target.value.toUpperCase())}
              autoComplete="off"
              className="h-12 border-border bg-background text-center font-mono text-xl font-black tracking-wider text-foreground"
            />
          </label>
          <Button
            type="button"
            disabled={busy || rejected || !plateNumber.trim()}
            onClick={onConfirmVehicle}
            className="h-12 min-w-32 bg-emerald-600 font-bold text-white hover:bg-emerald-700 disabled:bg-muted disabled:text-muted-foreground"
          >
            <Check className="mr-2 h-4 w-4" />Đúng xe
          </Button>
          <Button
            type="button"
            disabled={busy}
            aria-pressed={rejected}
            onClick={() => {
              setRejected(true);
              onRejectVehicle();
            }}
            variant="outline"
            className={`h-12 min-w-32 border-red-500/50 font-bold text-red-600 hover:bg-red-500/10 dark:text-red-400 ${rejected ? "bg-red-500/10" : ""}`}
          >
            <X className="mr-2 h-4 w-4" />Sai biển số
          </Button>
          {rejected && (
            <p className="flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 sm:col-span-3" role="alert">
              <CircleAlert className="h-4 w-4" />Biển số không khớp. Sửa lại ô biển số rồi xác nhận.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
