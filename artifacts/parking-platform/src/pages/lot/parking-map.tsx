import { useMemo, useState } from "react";
import { Bike, Car, CircleAlert, RefreshCw, Wrench } from "lucide-react";
import {
  getListParkingSessionsQueryKey,
  getListParkingSlotsQueryKey,
  useListParkingSessions,
  useListParkingSlots,
  type ParkingSlot,
  type ParkingSession,
} from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import { Button } from "@/components/ui/button";

type SlotStatus = "empty" | "occupied" | "reserved" | "maintenance";
type MapSlot = {
  id: number;
  zone: string;
  number: string;
  status: SlotStatus;
  type: ParkingSlot["vehicleType"];
  session?: ParkingSession;
};

const statusText: Record<SlotStatus, string> = {
  empty: "Trống", occupied: "Có xe", reserved: "Đặt trước", maintenance: "Bảo trì",
};
const vehicleText: Record<ParkingSlot["vehicleType"], string> = {
  any: "Mọi loại xe", car: "Ô tô", motorbike: "Xe máy",
};
const statusStyle: Record<SlotStatus, string> = {
  empty: "border-emerald-500/25 bg-emerald-500/5 text-emerald-700",
  occupied: "border-red-500/30 bg-red-500/10 text-red-700",
  reserved: "border-amber-500/30 bg-amber-500/10 text-amber-800",
  maintenance: "border-gray-500/25 bg-gray-500/10 text-gray-600",
};

function formatTime(value?: string) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" }).format(date);
}

export default function ParkingMap() {
  const lotId = useAuthStore((state) => state.user?.parkingLotId);
  const assignedLotId = lotId ?? undefined;
  const [selectedGroup, setSelectedGroup] = useState("all");
  const [selectedSlotId, setSelectedSlotId] = useState<number | null>(null);
  const slotsQuery = useListParkingSlots(lotId ?? 0, {
    query: {
      queryKey: getListParkingSlotsQueryKey(lotId ?? 0),
      enabled: Number.isInteger(lotId) && Number(lotId) > 0,
      refetchInterval: 300_000,
    },
  });
  const sessionsParams = useMemo(() => ({ lotId: assignedLotId, status: "active" as const }), [assignedLotId]);
  const sessionsQuery = useListParkingSessions(sessionsParams, {
    query: {
      queryKey: getListParkingSessionsQueryKey(sessionsParams),
      enabled: Number.isInteger(lotId) && Number(lotId) > 0,
      refetchInterval: 300_000,
      refetchIntervalInBackground: false,
    },
  });

  const allSlots = useMemo<MapSlot[]>(() => {
    const activeBySlot = new Map<number, ParkingSession>();
    for (const session of sessionsQuery.data ?? []) {
      if (session.status === "active" && session.slotId != null && !activeBySlot.has(session.slotId)) {
        activeBySlot.set(session.slotId, session);
      }
    }
    return (slotsQuery.data ?? []).map((slot) => {
      const session = activeBySlot.get(slot.id);
      const status: SlotStatus = session
        ? "occupied"
        : slot.status === "reserved" || slot.status === "maintenance" ? slot.status : "empty";
      return { id: slot.id, zone: slot.zone, number: slot.slotNumber, type: slot.vehicleType, status, session };
    });
  }, [slotsQuery.data, sessionsQuery.data]);

  const groups = useMemo(() => {
    const groupMap = new Map<string, { key: string; zone: string; type: ParkingSlot["vehicleType"]; slots: MapSlot[] }>();
    for (const slot of allSlots) {
      const key = `${slot.zone}::${slot.type}`;
      const group = groupMap.get(key) ?? { key, zone: slot.zone, type: slot.type, slots: [] };
      group.slots.push(slot);
      groupMap.set(key, group);
    }
    return [...groupMap.values()].sort((a, b) => a.zone.localeCompare(b.zone, "vi") || a.type.localeCompare(b.type));
  }, [allSlots]);
  const visibleGroups = selectedGroup === "all" ? groups : groups.filter((group) => group.key === selectedGroup);
  const summary = useMemo(() => ({
    total: allSlots.length,
    occupied: allSlots.filter((slot) => slot.status === "occupied").length,
    empty: allSlots.filter((slot) => slot.status === "empty").length,
    reserved: allSlots.filter((slot) => slot.status === "reserved").length,
    maintenance: allSlots.filter((slot) => slot.status === "maintenance").length,
  }), [allSlots]);
  const selectedSlot = allSlots.find((slot) => slot.id === selectedSlotId);
  const unmatchedSessions = (sessionsQuery.data ?? []).filter((session) => session.status === "active" && session.slotId == null).length;
  const loading = slotsQuery.isLoading || sessionsQuery.isLoading;
  const failed = slotsQuery.isError || sessionsQuery.isError;
  const refresh = () => { void slotsQuery.refetch(); void sessionsQuery.refetch(); };
  const percent = (value: number) => summary.total ? Math.round(value / summary.total * 100) : 0;

  return <div className="space-y-5" data-testid="parking-map-page">
    <header className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
      <div><h1 className="text-3xl font-display font-bold text-foreground">Bản Đồ Bãi Xe</h1>
        <p className="mt-1 text-sm text-muted-foreground">Ô đỗ lấy từ cấu hình bãi; xe đang chiếm chỗ lấy từ phiên đang hoạt động.</p></div>
      <Button variant="outline" onClick={refresh} disabled={loading} data-testid="button-refresh-parking-map">
        <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />Làm mới
      </Button>
    </header>
    {!lotId && <div role="status" className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Tài khoản chưa được gán bãi xe.</div>}
    {failed && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
      <span>Không tải được cấu hình ô đỗ hoặc phiên xe đang hoạt động. Sơ đồ không hiển thị dữ liệu cũ.</span>
      <Button variant="outline" size="sm" onClick={refresh}>Thử tải lại</Button>
    </div>}
    {loading && <div role="status" className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Đang tải ô đỗ và phiên xe trong bãi…</div>}
    {!loading && !failed && lotId && <>
      {summary.total === 0 ? <div role="status" className="rounded-xl border border-dashed bg-card p-8 text-center">
        <CircleAlert className="mx-auto h-6 w-6 text-muted-foreground" />
        <p className="mt-2 font-semibold">Bãi này chưa có ô đỗ được cấu hình</p>
        <p className="mt-1 text-sm text-muted-foreground">Thêm ô đỗ và khu vực trong cấu hình Site Admin để hiển thị sơ đồ.</p>
      </div> : <>
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Tổng hợp trạng thái ô đỗ">
          {([
            ["Trống", summary.empty, "text-emerald-700", "bg-emerald-500/5"],
            ["Có xe", summary.occupied, "text-red-700", "bg-red-500/5"],
            ["Đặt trước", summary.reserved, "text-amber-800", "bg-amber-500/5"],
            ["Bảo trì", summary.maintenance, "text-gray-700", "bg-gray-500/5"],
          ] as const).map(([label, count, color, bg]) => <article key={label} className={`rounded-xl border p-4 ${bg}`}>
            <p className={`text-2xl font-extrabold tabular-nums ${color}`}>{count}</p><p className="mt-1 text-xs text-muted-foreground">{label} · {percent(count)}%</p>
          </article>)}
        </section>
        <section className="rounded-xl border bg-card p-4 sm:p-5" aria-label="Mức lấp đầy">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span className="text-muted-foreground">Ô đang có xe</span><strong>{summary.occupied}/{summary.total} · {percent(summary.occupied)}%</strong></div>
          <div className="mt-3 h-3 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-red-400 transition-all" style={{ width: `${percent(summary.occupied)}%` }} /></div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">{Object.entries(statusText).map(([status, label]) => <span key={status}>{label}: {summary[status as SlotStatus]}</span>)}</div>
        </section>
        {unmatchedSessions > 0 && <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-900">{unmatchedSessions} phiên đang hoạt động chưa được gán ô; các phiên này không được suy đoán vị trí trên sơ đồ.</p>}
        <nav aria-label="Lọc khu vực đỗ xe" className="flex flex-wrap gap-2">
          <Button variant={selectedGroup === "all" ? "default" : "outline"} onClick={() => setSelectedGroup("all")}>Tất cả khu</Button>
          {groups.map((group) => <Button key={group.key} variant={selectedGroup === group.key ? "default" : "outline"} onClick={() => setSelectedGroup(group.key)}>{group.zone} · {vehicleText[group.type]}</Button>)}
        </nav>
        {visibleGroups.map((group) => {
          const occupied = group.slots.filter((slot) => slot.status === "occupied").length;
          return <section key={group.key} className="min-w-0 rounded-xl border bg-card p-3 sm:p-5" aria-label={`Khu ${group.zone} ${vehicleText[group.type]}`}>
            <header className="mb-4 flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">{group.type === "motorbike" ? <Bike className="h-5 w-5 shrink-0 text-primary" /> : <Car className="h-5 w-5 shrink-0 text-primary" />}
                <div className="min-w-0"><h2 className="font-bold">{group.zone} · {vehicleText[group.type]}</h2><p className="text-xs text-muted-foreground">{occupied} có xe · {group.slots.length - occupied} chỗ còn lại · {group.slots.length} tổng</p></div>
              </div><span className="shrink-0 text-sm font-bold tabular-nums">{group.slots.length ? Math.round(occupied / group.slots.length * 100) : 0}%</span>
            </header>
            <div className={`grid gap-1 ${group.type === "motorbike" ? "grid-cols-8 sm:grid-cols-10 lg:grid-cols-12" : "grid-cols-6 sm:grid-cols-8 lg:grid-cols-12"}`}>
              {group.slots.map((slot) => <button key={slot.id} type="button" onClick={() => setSelectedSlotId(slot.id)}
                aria-label={`Chi tiết ô ${slot.number}: ${statusText[slot.status]}`}
                className={`relative aspect-square min-w-0 rounded-lg border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${statusStyle[slot.status]}`}>
                <span className="absolute left-1 top-1 font-mono text-[9px] font-bold">{slot.number}</span>
                <span className={`absolute right-1 top-1.5 h-1.5 w-1.5 rounded-full ${slot.status === "occupied" ? "bg-red-500" : slot.status === "empty" ? "bg-emerald-500" : slot.status === "reserved" ? "bg-amber-500" : "bg-gray-500"}`} />
                {slot.status === "occupied" && <span className="absolute inset-x-0 bottom-1 truncate px-1 text-center font-mono text-[8px] font-bold">{slot.session?.plateNumber.slice(-5)}</span>}
                {slot.status === "maintenance" && <Wrench className="absolute bottom-1 right-1 h-3 w-3" />}
              </button>)}
            </div>
          </section>;
        })}
      </>}
    </>}
    {selectedSlot && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setSelectedSlotId(null)}>
      <section role="dialog" aria-modal="true" aria-labelledby="parking-slot-detail-title" data-testid="parking-slot-detail"
        onClick={(event) => event.stopPropagation()} className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Chi tiết ô · {selectedSlot.zone}</p><h2 id="parking-slot-detail-title" className="mt-1 text-xl font-bold">{selectedSlot.number}</h2></div>
          <Button variant="outline" onClick={() => setSelectedSlotId(null)} aria-label="Đóng chi tiết chỗ đỗ">Đóng</Button></div>
        <dl className="mt-5 grid grid-cols-2 gap-4 text-sm">
          <div><dt className="text-muted-foreground">Trạng thái</dt><dd className="mt-1 font-semibold">{statusText[selectedSlot.status]}</dd></div>
          <div><dt className="text-muted-foreground">Loại xe</dt><dd className="mt-1 font-semibold">{vehicleText[selectedSlot.type]}</dd></div>
          <div><dt className="text-muted-foreground">Biển số phiên</dt><dd className="mt-1 font-mono font-semibold">{selectedSlot.session?.plateNumber ?? "Không có phiên đang hoạt động"}</dd></div>
          <div><dt className="text-muted-foreground">Thời gian vào</dt><dd className="mt-1 font-semibold">{formatTime(selectedSlot.session?.entryTime)}</dd></div>
          {selectedSlot.session && <div className="col-span-2"><dt className="text-muted-foreground">Mã lượt</dt><dd className="mt-1 font-mono font-semibold">#{selectedSlot.session.id}</dd></div>}
        </dl>
      </section>
    </div>}
  </div>;
}
