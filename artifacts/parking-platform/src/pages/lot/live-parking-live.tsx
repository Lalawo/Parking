import { useMemo, useState } from "react";
import { RefreshCw, Search, CarFront, Bike, Truck, ChevronRight, CircleAlert } from "lucide-react";
import { getListParkingSessionsQueryKey, useListParkingSessions } from "@workspace/api-client-react";
import type { ParkingSession } from "@workspace/api-client-react";

type StatusFilter = "all" | "active" | "completed";
const statusLabel: Record<ParkingSession["status"], string> = { active: "Đang trong bãi", completed: "Đã hoàn tất" };
const vehicleLabel: Record<ParkingSession["vehicleType"], string> = { car: "Ô tô", motorbike: "Xe máy", truck: "Xe tải" };
const icons = { car: CarFront, motorbike: Bike, truck: Truck };
const dateTime = (value?: string | null) => value
  ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short", hour12: false }).format(new Date(value))
  : "—";
const money = (value?: number | null) => value == null
  ? "Chưa tính"
  : new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(value);

export default function LotLiveParking() {
  const query = useListParkingSessions(undefined, {
    query: { queryKey: getListParkingSessionsQueryKey(), refetchInterval: 300_000, staleTime: 300_000 },
  });
  const [status, setStatus] = useState<StatusFilter>("active");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<ParkingSession | null>(null);
  const sessions = query.data ?? [];
  const filtered = useMemo(() => sessions.filter((session) =>
    (status === "all" || session.status === status) &&
    (!search.trim() || [session.plateNumber, session.lotName, session.zone ?? ""]
      .some((value) => value.toLocaleLowerCase("vi").includes(search.trim().toLocaleLowerCase("vi")))),
  ), [sessions, status, search]);
  const activeCount = sessions.filter((session) => session.status === "active").length;
  const completedCount = sessions.filter((session) => session.status === "completed").length;

  return <main className="space-y-5" data-testid="lot-live-parking">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Site Admin · Vận hành</p><h1 className="mt-1 text-2xl font-bold">Lượt xe trong bãi</h1><p className="mt-1 text-sm text-muted-foreground">Dữ liệu lượt gửi thật trong phạm vi bãi được cấp; tự làm mới mỗi 30 giây.</p></div>
      <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching} className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} /> Làm mới</button>
    </header>
    <section className="grid gap-3 sm:grid-cols-3">
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Lượt đang trong bãi</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : activeCount}</p></article>
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Lượt đã hoàn tất trong kết quả</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : completedCount}</p></article>
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Bản ghi được trả về</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : sessions.length}<span className="ml-2 text-xs font-normal text-muted-foreground">tối đa 100 lượt mới nhất</span></p></article>
    </section>
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex flex-wrap gap-3 border-b border-border p-4">
        <label className="relative min-w-[220px] flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm biển số, bãi hoặc khu vực" className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm" /></label>
        <select aria-label="Lọc trạng thái lượt xe" value={status} onChange={(event) => setStatus(event.target.value as StatusFilter)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm"><option value="active">Đang trong bãi</option><option value="completed">Đã hoàn tất</option><option value="all">Tất cả trạng thái</option></select>
      </div>
      {query.isLoading ? <p role="status" className="p-10 text-center text-sm text-muted-foreground">Đang tải lượt xe…</p>
        : query.isError ? <div role="alert" className="p-8 text-center"><CircleAlert className="mx-auto h-8 w-8 text-destructive" /><p className="mt-3 font-semibold">Không tải được dữ liệu lượt xe</p><p className="mt-1 text-sm text-muted-foreground">Không hiển thị dữ liệu mẫu. Thử làm mới hoặc kiểm tra quyền truy cập.</p></div>
        : filtered.length === 0 ? <p className="p-10 text-center text-sm text-muted-foreground">{sessions.length ? "Không có lượt nào khớp bộ lọc." : "Chưa có lượt xe được ghi nhận tại bãi này."}</p>
        : <div className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          tabIndex={0} role="region" aria-label="Bảng lượt xe có thể cuộn ngang trên màn hình nhỏ" data-testid="live-parking-table-scroll"><table className="w-full min-w-[780px] text-left text-sm"><thead className="bg-secondary/40 text-xs text-muted-foreground"><tr><th className="p-3">Phương tiện</th><th>Loại xe</th><th>Bãi / khu vực</th><th>Vào bãi</th><th>Thời lượng</th><th>Phí</th><th>Trạng thái</th><th /></tr></thead><tbody>{filtered.map((session) => {
          const Icon = icons[session.vehicleType];
          return <tr key={session.id} className="border-t border-border hover:bg-secondary/20"><td className="p-3 font-mono font-bold">{session.plateNumber}</td><td><span className="inline-flex items-center gap-2"><Icon className="h-4 w-4 text-muted-foreground" />{vehicleLabel[session.vehicleType]}</span></td><td>{session.lotName}{session.zone ? <span className="block text-xs text-muted-foreground">Khu {session.zone}</span> : null}</td><td>{dateTime(session.entryTime)}</td><td>{session.duration == null ? "Đang tính" : `${session.duration} phút`}</td><td>{money(session.fee)}</td><td><span className={`rounded-full px-2 py-1 text-xs ${session.status === "active" ? "bg-emerald-500/10 text-emerald-700" : "bg-secondary text-muted-foreground"}`}>{statusLabel[session.status]}</span></td><td><button type="button" aria-label={`Chi tiết lượt ${session.plateNumber}`} onClick={() => setSelected(session)} className="rounded p-1 text-muted-foreground hover:bg-secondary"><ChevronRight className="h-4 w-4" /></button></td></tr>;
        })}</tbody></table></div>}
    </section>
    {selected && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={() => setSelected(null)}><section role="dialog" aria-modal="true" aria-labelledby="session-detail-title" onClick={(event) => event.stopPropagation()} className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-xl">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0 flex-1"><p className="text-xs uppercase tracking-wider text-muted-foreground">Lượt #{selected.id}</p><h2 id="session-detail-title" className="mt-1 break-all text-xl font-bold">{selected.plateNumber}</h2></div><button type="button" onClick={() => setSelected(null)} aria-label="Đóng chi tiết" className="shrink-0 rounded-lg px-2 py-1 text-muted-foreground hover:bg-secondary">Đóng</button></div>
      <dl className="mt-5 grid grid-cols-2 gap-4 text-sm"><div><dt className="text-muted-foreground">Trạng thái</dt><dd className="mt-1 font-medium">{statusLabel[selected.status]}</dd></div><div><dt className="text-muted-foreground">Loại xe</dt><dd className="mt-1 font-medium">{vehicleLabel[selected.vehicleType]}</dd></div><div><dt className="text-muted-foreground">Bãi</dt><dd className="mt-1 font-medium">{selected.lotName}</dd></div><div><dt className="text-muted-foreground">Khu vực</dt><dd className="mt-1 font-medium">{selected.zone ?? "Chưa ghi nhận"}</dd></div><div><dt className="text-muted-foreground">Thời điểm vào</dt><dd className="mt-1 font-medium">{dateTime(selected.entryTime)}</dd></div><div><dt className="text-muted-foreground">Thời điểm ra</dt><dd className="mt-1 font-medium">{dateTime(selected.exitTime)}</dd></div><div><dt className="text-muted-foreground">Phương thức thanh toán</dt><dd className="mt-1 font-medium">{selected.paymentMethod ?? "Chưa thanh toán"}</dd></div><div><dt className="text-muted-foreground">Phí</dt><dd className="mt-1 font-medium">{money(selected.fee)}</dd></div></dl>
    </section></div>}
  </main>;
}
