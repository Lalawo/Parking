import { useState, useCallback, useEffect, useRef } from "react";
import { autoRefreshAllowed } from "@/lib/auto-refresh";
import { motion, AnimatePresence } from "framer-motion";
import { format } from "date-fns";
import { formatCurrency } from "@/lib/utils";
import {
  Camera, CheckCircle, AlertTriangle, RefreshCw, Car, Bike, Truck,
  Shield, LogIn, Edit2, Keyboard, MapPin, X
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LocalCoreSyncStatus } from "./LocalCoreSyncStatus";
import { StaffWorkflowNav } from "@/components/staff/StaffWorkflowNav";
import { LaneWorkflowDemo } from "@/components/staff/LaneWorkflowDemo";
import { LaneOperationPanel } from "@/components/lane-operation-panel";
import { MonthlyPassGateCard, verifyGateCard, type GateCard } from "@/components/card-pass/MonthlyPassGateCard";
import { BarrierStatus, type BarrierOpenResult } from "@/components/barrier-status";
import { useAuthStore } from "@/store/auth-store";
import { configuredLaneLabel, getAssignedLaneGates, type ConfiguredLaneGate } from "@/store/portal-access";

type VehicleType = "car" | "motorbike" | "truck";
type Phase = "idle" | "scanning" | "detected" | "confirmed" | "error";
type EntryRecord = { id: number; plate: string; type: VehicleType; time: string; source: string; ticket: string; syncState?: string };
type PublicOperatingStatus = { isOpen: boolean; date: string; openTime: string | null; closeTime: string | null; label: string | null; source: string };

let gId = 2000;

export default function LotEntry() {
  const { user, token } = useAuthStore();
  const lotId = user?.parkingLotId ?? null;
  const [laneGates, setLaneGates] = useState<ConfiguredLaneGate[]>([]);
  const [activeLaneKey, setActiveLaneKey] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [scanPct, setScanPct] = useState(0);
  const [plate, setPlate] = useState("");
  const [vtype, setVtype] = useState<VehicleType>("car");
  const [entrySource, setEntrySource] = useState("Thủ công");
  const [manualOpen, setManualOpen] = useState(false);
  const [manualInput, setManualInput] = useState("");
  const [manualType, setManualType] = useState<VehicleType>("car");
  const [entryTime, setEntryTime] = useState<Date | null>(null);
  const [ticket, setTicket] = useState("");
  const [syncState, setSyncState] = useState<string>();
  const [syncEventId, setSyncEventId] = useState<string>();
  const [operationError, setOperationError] = useState("");
  const [history, setHistory] = useState<EntryRecord[]>([]);
  const [operatingStatus, setOperatingStatus] = useState<PublicOperatingStatus | null>(null);
  const [operatingStatusFailed, setOperatingStatusFailed] = useState(false);
  const [gateCard, setGateCard] = useState<GateCard | null>(null);
  const [gateResetKey, setGateResetKey] = useState(0);
  const [cardNotice, setCardNotice] = useState("");
  const [barrier, setBarrier] = useState<BarrierOpenResult | null>(null);
  // A valid card swiped while the plate is already on screen records the entry at once (and opens the barrier).
  const [autoConfirm, setAutoConfirm] = useState(false);
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      if (!lotId) { setOperatingStatus(null); return; }
      try {
        const response = await fetch(`/api/parking-lots/${lotId}/public-operating-status`, { cache: "no-store" });
        if (!response.ok) throw new Error("status unavailable");
        const status = await response.json() as PublicOperatingStatus;
        if (alive) { setOperatingStatus(status); setOperatingStatusFailed(false); }
      } catch {
        if (alive) { setOperatingStatus(null); setOperatingStatusFailed(true); }
      }
    };
    void refresh();
    const timer = window.setInterval(() => autoRefreshAllowed() && void refresh(), 60_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [lotId]);
  useEffect(() => {
    let alive = true;
    if (!lotId || !token) { setLaneGates([]); setActiveLaneKey(null); return () => { alive = false; }; }
    void fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-gates?lotId=${lotId}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    }).then(async (response) => {
      if (!response.ok) throw new Error("Không tải được làn được phân công.");
      const gates = await response.json() as ConfiguredLaneGate[];
      const lanes = getAssignedLaneGates(gates, user, "entry");
      if (alive) {
        setLaneGates(lanes);
        setActiveLaneKey((current) => lanes.some((lane) => lane.laneKey === current) ? current : lanes[0]?.laneKey ?? null);
      }
    }).catch(() => { if (alive) { setLaneGates([]); setActiveLaneKey(null); } });
    return () => { alive = false; };
  }, [lotId, token, user?.assignedLanes]);
  const activeLane = laneGates.find((lane) => lane.laneKey === activeLaneKey) ?? null;
  const doScan = useCallback((manualPlate?: string, manualVType?: VehicleType) => {
    const normalizedPlate = manualPlate?.trim().toUpperCase();
    if (!normalizedPlate || normalizedPlate.length < 7) return;
    setOperationError("");
    setPlate(normalizedPlate);
    setVtype(manualVType ?? manualType);
    setEntrySource("Thủ công");
    setPhase("detected");
  }, [manualType]);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  // A plate sent by the lane camera fills the form; the operator still checks it and presses "Đúng xe".
  const onCameraPlate = useCallback((plateNumber: string) => {
    if (phaseRef.current === "scanning") return;
    setOperationError("");
    setPlate(plateNumber);
    setEntrySource("Camera ANPR");
    setPhase("detected");
  }, []);

  const confirmEntry = useCallback(async (laneKey: string) => {
    if (!laneGates.some((lane) => lane.laneKey === laneKey)) {
      setOperationError("Làn này không nằm trong phạm vi được phân công.");
      setPhase("error");
      return;
    }
    if (!user || !lotId || !token) {
      setOperationError("Tài khoản chưa có phiên hợp lệ hoặc chưa được gán bãi xe.");
      setPhase("error");
      return;
    }
    const t = new Date();
    const eventId = crypto.randomUUID();
    try {
      const res = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/local-core/events/entry`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ eventId, lotId, laneKey, plateNumber: plate, vehicleType: vtype, operatorId: user.id, occurredAt: t.toISOString() }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Không thể lưu sự kiện tại Local Core.");
      setEntryTime(t);
      setTicket(`L-${String(body.localSessionId).slice(0, 8)}`);
      setSyncState(body.syncState);
      setSyncEventId(eventId);
      setOperationError("");
      setBarrier((body.barrier as BarrierOpenResult | null | undefined) ?? null);
      setPhase("confirmed");
      const card = gateCard;
      const source = card ? `Thẻ ${card.verdict.card?.cardCode ?? card.credential}` : entrySource;
      setHistory(h => [{ id: gId++, plate, type: vtype, time: format(t, "HH:mm:ss"), source, ticket: `L-${String(body.localSessionId).slice(0, 8)}`, syncState: body.syncState }, ...h].slice(0,20));
      setCardNotice("");
      if (card?.verdict.recorded) {
        // Already logged at the lane (let through by hand with a reason): nothing more to record.
        setCardNotice(`Thẻ ${card.verdict.card?.cardCode ?? card.credential} được cho qua thủ công cùng lượt vào này.`);
        setGateCard(null);
      } else if (card) {
        // The card read at the lane is recorded with this visit: it counts one use and shows in the card access history.
        try {
          const recorded = await verifyGateCard(token, {
            lotId, laneKey, direction: "ENTRY", credential: card.credential, plateNumber: plate, vehicleType: vtype, record: true, eventId: crypto.randomUUID(),
          });
          setCardNotice(recorded.decision === "GRANTED"
            ? `Đã ghi thẻ ${card.verdict.card?.cardCode ?? card.credential} cùng lượt vào.`
            : `Thẻ ${card.verdict.card?.cardCode ?? card.credential}: ${recorded.reasonLabel}. Xem lại ở Lịch sử truy cập thẻ.`);
        } catch (cardError) {
          setCardNotice(`Xe đã vào nhưng chưa ghi được thẻ: ${cardError instanceof Error ? cardError.message : "lỗi không rõ"}.`);
        }
        setGateCard(null);
      }
    } catch (error) {
      setSyncState("sync_error");
      setOperationError(error instanceof Error ? error.message : "Không thể lưu tại Local Core.");
      setPhase("error");
    }
  }, [user, token, lotId, plate, vtype, entrySource, laneGates, gateCard]);

  const resetAll = () => { setPhase("idle"); setPlate(""); setScanPct(0); setManualInput(""); setManualOpen(false); setGateCard(null); setCardNotice(""); setBarrier(null); setAutoConfirm(false); setGateResetKey((key) => key + 1); };

  useEffect(() => {
    if (!autoConfirm) return;
    setAutoConfirm(false);
    if (gateCard && phase === "detected" && activeLaneKey && plate.trim().length >= 5) void confirmEntry(activeLaneKey);
  }, [autoConfirm, gateCard, phase, activeLaneKey, plate, confirmEntry]);
  const submitManual = () => {
    if (manualInput.trim().length < 7) return;
    setManualOpen(false);
    doScan(manualInput.toUpperCase(), manualType);
  };

  return (
    <div>
    <LocalCoreSyncStatus eventState={syncState} eventId={syncEventId} />
    <div className="mx-auto mt-4 max-w-7xl px-4 sm:px-6"><StaffWorkflowNav current="/staff/entry" /></div>
    {user?.role === "staff" && <LaneWorkflowDemo direction="entry" />}
    <div className="mx-auto mt-3 max-w-7xl px-4 sm:px-6">
      {operatingStatus && <section role={operatingStatus.isOpen ? "status" : "alert"} className={`rounded-xl border p-3 text-sm ${operatingStatus.isOpen ? "border-emerald-300 bg-emerald-50 text-emerald-950" : "border-amber-300 bg-amber-50 text-amber-950"}`}>
        <strong>{operatingStatus.isOpen ? "Bãi đang mở cửa" : "Bãi đang đóng cửa"}</strong>
        <span className="ml-2">{operatingStatus.openTime && operatingStatus.closeTime ? `Giờ hôm nay ${operatingStatus.openTime}–${operatingStatus.closeTime}` : "Không có giờ hoạt động hôm nay"}</span>
        {operatingStatus.label && <span className="ml-2">· {operatingStatus.label}</span>}
        <span className="ml-2 text-xs">· {operatingStatus.source === "date_exception" ? "Ngoại lệ ngày đặc biệt" : operatingStatus.source === "legacy_hours" ? "Giờ cũ của bãi" : "Lịch tuần"} · {operatingStatus.date}</span>
      </section>}
      {operatingStatusFailed && <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Chưa thể kiểm tra giờ mở cửa của bãi. Hãy xác nhận trực tiếp với nhân viên trước khi đến.</p>}
    </div>
    {laneGates.length === 0 ? (
      <div className="mx-auto mt-8 max-w-2xl rounded-xl border border-dashed border-border p-8 text-center">
        <h1 className="text-xl font-bold">Chưa có làn vào được phân công</h1>
        <p className="mt-2 text-sm text-muted-foreground">Hãy kiểm tra phân quyền làn và cấu hình cổng vào của bãi xe.</p>
      </div>
    ) : <>
    <div className="mb-4 flex flex-wrap gap-2" aria-label="Chọn làn vào">
      {laneGates.map((lane) => <Button key={lane.laneKey} variant={lane.laneKey === activeLaneKey ? "default" : "outline"} size="sm" onClick={() => { setActiveLaneKey(lane.laneKey); setPhase("idle"); setPlate(""); setOperationError(""); }}>
        {configuredLaneLabel(lane)}
      </Button>)}
    </div>
    {/* The lane screen has no side column any more, so the camera and processing panel use the full width. */}
    <div className="grid grid-cols-1 gap-5">

      {/* ══ Camera + LPR ══ */}
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-display font-black text-foreground">Cổng Vào · Nhận Diện Biển Số (LPR)</h1>
          <p className="text-muted-foreground text-sm mt-0.5">Cổng vào · {activeLane ? configuredLaneLabel(activeLane) : ""} · {format(new Date(),"HH:mm dd/MM/yyyy")}</p>
        </div>
        <LaneOperationPanel
          direction="entry"
          laneName={activeLane ? configuredLaneLabel(activeLane) : ""}
          lotId={lotId}
          laneKey={activeLaneKey}
          plateNumber={plate}
          hasVehicle={phase === "detected"}
          busy={phase === "scanning"}
          onPlateNumberChange={setPlate}
          onConfirmVehicle={() => activeLaneKey && confirmEntry(activeLaneKey)}
          onRejectVehicle={() => setOperationError("")}
          onPlateDetected={onCameraPlate}
        />
        <MonthlyPassGateCard
          lotId={lotId}
          plate={plate}
          direction="entry"
          laneKey={activeLaneKey}
          vehicleType={vtype}
          resetKey={gateResetKey}
          onCardChange={(card) => {
            setGateCard(card);
            // A card that may pass and carries no plate still opens the form, so the operator can type the plate.
            if (card && phaseRef.current === "idle") { setEntrySource("Thẻ"); setPhase("detected"); }
            else if (card && phaseRef.current === "detected") setAutoConfirm(true);
          }}
          onUsePlate={(passPlate, passVehicleType) => {
            setOperationError("");
            setPlate(passPlate);
            if (passVehicleType === "car" || passVehicleType === "motorbike" || passVehicleType === "truck") setVtype(passVehicleType);
            setEntrySource("Thẻ tháng");
            setPhase("detected");
          }}
        />

        {/* Camera */}
        {/* The saved-entry result can be taller than a 16:9 frame on a phone, so the frame grows with it. */}
        <div className={`relative rounded-2xl overflow-hidden border border-border bg-black ${phase === "confirmed" ? "" : "min-h-[15rem] sm:min-h-0 sm:aspect-video"}`}>
          <div className="absolute inset-0 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950" />
          {["tl","tr","bl","br"].map(c => (
            <div key={c} className={`absolute w-7 h-7 border-primary/70 ${c[0]==="t"?"top-3":"bottom-3"} ${c[1]==="l"?"left-3":"right-3"} ${c[0]==="t"?"border-t":"border-b"}-2 ${c[1]==="l"?"border-l":"border-r"}-2`} />
          ))}
          <div className="absolute top-3 left-1/2 z-10 -translate-x-1/2 flex max-w-[calc(100%-5rem)] flex-wrap items-center justify-center gap-x-4 gap-y-0.5 whitespace-nowrap bg-black/60 px-4 py-1.5 rounded-full border border-white/10 text-[10px] font-mono text-white/50">
            <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-slate-400" />CAMERA FEED</span>
            <span className="hidden sm:inline">{activeLane ? configuredLaneLabel(activeLane).toLocaleUpperCase("vi-VN") : ""} · XỬ LÝ</span>
            <span>{phase === "scanning" ? "ĐANG XỬ LÝ" : "SẴN SÀNG"}</span>
          </div>

          <AnimatePresence mode="wait">
            {phase === "idle" && (
              <motion.div key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="absolute inset-0 flex flex-col items-center justify-center gap-4">
                <div className="text-center text-white/30 mb-2">
                  <Camera className="w-12 h-12 mx-auto mb-2 opacity-50" />
                  <p className="text-sm font-mono">Camera đang chờ xe vào cổng...</p>
                </div>
                <p className="text-center text-xs text-white/40">Chờ sự kiện xe vào từ ANPR · nhập tay khi camera chưa kết nối</p>
              </motion.div>
            )}

            {phase === "scanning" && (
              <motion.div key="scanning" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0">
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="relative w-3/5 h-2/5 border-2 border-primary/80 rounded-xl shadow-[0_0_40px_hsl(var(--primary)/0.3)]">
                    <motion.div
                      className="absolute left-0 right-0 h-0.5 bg-gradient-to-r from-transparent via-primary to-transparent shadow-[0_0_15px_hsl(var(--primary))]"
                      animate={{ top: ["5%","95%","5%"] }}
                      transition={{ duration: 1.2, repeat: Infinity, ease: "linear" }}
                    />
                    {["tl","tr","bl","br"].map(c => (
                      <div key={c} className={`absolute w-5 h-5 border-primary ${c[0]==="t"?"top-0 border-t":"bottom-0 border-b"}-2 ${c[1]==="l"?"left-0 border-l":"right-0 border-r"}-2`} />
                    ))}
                    <div className="absolute -top-7 left-1/2 -translate-x-1/2 text-primary text-xs font-bold whitespace-nowrap">▼ ĐỌC BIỂN SỐ XE ▼</div>
                  </div>
                </div>
                <div className="absolute bottom-5 left-1/2 -translate-x-1/2 w-52 text-center">
                  <p className="text-xs text-white/60 font-mono mb-2">Đang nhận diện... {Math.round(scanPct)}%</p>
                  <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                    <div className="h-full bg-primary rounded-full shadow-[0_0_8px_hsl(var(--primary))] transition-all" style={{ width: `${scanPct}%` }} />
                  </div>
                </div>
              </motion.div>
            )}

            {phase === "error" && (
              <motion.div key="detected" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 flex items-center justify-center">
                <div className="text-center">
                  <AlertTriangle className="mx-auto mb-2 h-10 w-10 text-red-400" />
                  <p role="alert" className="max-w-md text-sm text-red-300">{operationError || "Không thể lưu lượt xe vào."}</p>
                  <Button size="sm" onClick={resetAll} variant="outline" className="mt-4 border-white/20 text-white/70 hover:bg-white/10"><X className="mr-1 h-3.5 w-3.5" />Đóng</Button>
                </div>
              </motion.div>
            )}

            {phase === "confirmed" && (
              <motion.div key="confirmed" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="relative flex min-h-[20rem] flex-col items-center justify-center px-4 pb-10 pt-16 text-center">
                <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 200, damping: 15 }}>
                  <CheckCircle className="w-20 h-20 text-emerald-400 mb-4 mx-auto drop-shadow-[0_0_25px_rgba(16,185,129,0.8)]" />
                </motion.div>
                <div className="text-3xl font-black font-mono tracking-widest text-white mb-2 sm:text-4xl">{plate}</div>
                <div className="text-emerald-400 font-bold text-lg mb-1">ĐÃ LƯU XE VÀO TẠI BÃI</div>
                <div className="text-white/70 text-xs mb-1">{syncState === "cloud_confirmed" ? "Cloud đã xác nhận" : syncState === "sync_error" ? "Lỗi đồng bộ — dữ liệu vẫn lưu tại bãi" : "Đang chờ Cloud xác nhận"}</div>
                {cardNotice && <div className="mb-1 text-xs text-sky-300" data-testid="entry-card-notice">{cardNotice}</div>}
                <BarrierStatus result={barrier} className="mb-2 max-w-md" />
                <div className="text-white/60 text-sm font-mono">Phiếu: <span className="text-yellow-400 font-bold">{ticket}</span> · {activeLane ? configuredLaneLabel(activeLane) : "Làn chưa xác định"} · {entryTime ? format(entryTime,"HH:mm:ss") : ""}</div>
                <Button onClick={resetAll} className="mt-5 bg-primary hover:bg-primary/90 font-bold"><RefreshCw className="w-4 h-4 mr-2" />Tiếp Theo</Button>
              </motion.div>
            )}
          </AnimatePresence>
          <div className="absolute bottom-3 left-4 text-[10px] font-mono text-white/30">{format(new Date(),"dd/MM/yyyy HH:mm")}</div>
        </div>

        {/* Nhập tay */}
        <div className="bg-card border border-border rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-muted-foreground" />
            <h3 className="font-bold text-foreground text-sm">Nhập Thủ Công (Khi Camera Không Đọc Được)</h3>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => setManualOpen((open) => !open)}>
              {manualOpen ? "Đóng" : "Nhập thủ công"}
            </Button>
          </div>
          {manualOpen && <div className="mt-4 flex gap-3 flex-wrap">
            <Input data-testid="lane-manual-plate" value={manualInput} onChange={e => setManualInput(e.target.value.toUpperCase())}
              placeholder="VD: 29A-12345" maxLength={14}
              className="font-mono text-lg font-bold tracking-widest uppercase text-center flex-1 min-w-[160px]"
              onKeyDown={e => e.key === "Enter" && submitManual()} />
            <div className="flex gap-2">
              {(["car","motorbike","truck"] as VehicleType[]).map(t => (
                <button key={t} onClick={() => setManualType(t)} className={`px-3 py-2 rounded-xl text-xl transition-all ${manualType === t ? "bg-primary text-white shadow-lg" : "bg-secondary text-muted-foreground hover:bg-secondary/70"}`}>
                  {t === "car" ? "🚗" : t === "motorbike" ? "🏍️" : "🚛"}
                </button>
              ))}
            </div>
            <Button data-testid="lane-manual-submit" onClick={submitManual} disabled={manualInput.trim().length < 7} className="bg-primary hover:bg-primary/90 font-bold">
              <Edit2 className="w-4 h-4 mr-1" />Xử Lý
            </Button>
          </div>}
        </div>

        {/* Lịch sử */}
        <div className="bg-card border border-border rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <h3 className="font-bold text-foreground text-sm">Lịch Sử Xe Vào Hôm Nay</h3>
            <span className="text-xs text-muted-foreground">{history.length} xe</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50 text-muted-foreground uppercase tracking-wider text-xs border-b border-border">
                <tr>
                  <th className="px-5 py-3 text-left">Biển Số</th>
                  <th className="px-5 py-3 text-left">Loại Xe</th>
                  <th className="px-5 py-3 text-left">Nguồn ghi nhận</th>
                  <th className="px-5 py-3 text-left">Giờ Vào</th>
                  <th className="px-5 py-3 text-left">Phiếu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                <AnimatePresence initial={false}>
                  {history.map(r => (
                    <motion.tr key={r.id} initial={{ opacity: 0, backgroundColor: "hsl(var(--primary)/0.1)" }} animate={{ opacity: 1, backgroundColor: "transparent" }} className="hover:bg-secondary/30 transition-colors">
                      <td className="px-5 py-3 font-black font-mono text-base text-foreground">{r.plate}</td>
                      <td className="px-5 py-3 text-muted-foreground">{r.type === "motorbike" ? "🏍️ Xe Máy" : r.type === "car" ? "🚗 Ô Tô" : "🚛 Xe Tải"}</td>
                      <td className="px-5 py-3"><span className="rounded-lg bg-muted px-2.5 py-1 text-xs font-semibold">{r.source}</span></td>
                      <td className="px-5 py-3 font-mono text-muted-foreground text-sm">{r.time}</td>
                      <td className="px-5 py-3 font-mono text-yellow-400 font-bold text-xs">{r.ticket}<div className="mt-1 text-[10px] text-muted-foreground">{r.syncState === "cloud_confirmed" ? "Cloud đã xác nhận" : r.syncState === "sync_error" ? "Lỗi đồng bộ" : "Chờ đồng bộ"}</div></td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <aside className="space-y-4">
        <section className="rounded-2xl border border-border bg-card p-5" aria-labelledby="entry-lane-context">
          <h3 id="entry-lane-context" className="font-bold text-foreground">Làn đang tác nghiệp</h3>
          <p className="mt-2 text-sm font-semibold">{activeLane ? configuredLaneLabel(activeLane) : "Chưa chọn làn"}</p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Ảnh camera chỉ được đánh dấu trực tiếp khi có luồng hình ảnh thật. Biển số nhập tay được lưu với nguồn “Thủ công”, không tự tạo độ tin cậy ANPR.</p>
        </section>
        <section className="rounded-2xl border border-border bg-card p-5" aria-labelledby="entry-steps">
          <h3 id="entry-steps" className="font-bold text-foreground">Quy trình ghi nhận xe vào</h3>
          <ol className="mt-3 space-y-3 text-sm text-muted-foreground">
            <li><span className="font-bold text-foreground">1.</span> Chọn đúng làn vào được phân công.</li>
            <li><span className="font-bold text-foreground">2.</span> Kiểm tra camera và xác nhận lại biển số.</li>
            <li><span className="font-bold text-foreground">3.</span> Lưu sự kiện vào Local Core; theo dõi trạng thái đồng bộ ở đầu trang.</li>
          </ol>
        </section>
      </aside>
    </div>
    </>}
    </div>
  );
}
