import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Bike, Car, Download, RefreshCw, Search, Truck } from "lucide-react";

/** Partner view of vehicle sessions across the partner's own sites (live data from /api/parking-sessions). */
type Session = {
  id: number; plateNumber: string; vehicleType: "car" | "motorbike" | "truck"; lotId: number; lotName: string; zone: string | null;
  entryTime: string; exitTime: string | null; duration: number | null; fee: number | null; paymentMethod: string | null; status: string;
};
type Lot = { id: number; name: string; capacity: number; vehiclesInside: number; occupancyRate: number };

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Không tải được dữ liệu (${response.status}).`);
  return body as T;
}
const VEHICLE = { car: { label: "Ô tô", icon: Car }, motorbike: { label: "Xe máy", icon: Bike }, truck: { label: "Xe tải", icon: Truck } } as const;
const STATUS: Record<string, string> = { active: "Đang gửi", completed: "Đã ra", cancelled: "Đã hủy" };
const money = (value: number | null) => value == null ? "—" : new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(value);
const durationText = (session: Session) => {
  const minutes = session.duration ?? Math.max(0, Math.round(((session.exitTime ? new Date(session.exitTime) : new Date()).getTime() - new Date(session.entryTime).getTime()) / 60000));
  return minutes < 60 ? `${minutes} phút` : `${Math.floor(minutes / 60)} giờ ${minutes % 60} phút`;
};
const PAGE_SIZE = 50;

export default function PartnerVehicleList() {
  const [search, setSearch] = useState("");
  const [lotId, setLotId] = useState<number | "all">("all");
  const [status, setStatus] = useState("all");
  const [vehicleType, setVehicleType] = useState("all");
  const [page, setPage] = useState(1);
  const sessionsQuery = useQuery({ queryKey: ["partner-vehicle-sessions"], queryFn: () => getJson<Session[]>("/api/parking-sessions"), refetchInterval: 30_000 });
  const lotsQuery = useQuery({ queryKey: ["partner-vehicle-lots"], queryFn: () => getJson<Lot[]>("/api/parking-lots") });

  const rows = useMemo(() => (sessionsQuery.data ?? [])
    .filter((session) => lotId === "all" || session.lotId === lotId)
    .filter((session) => status === "all" || session.status === status)
    .filter((session) => vehicleType === "all" || session.vehicleType === vehicleType)
    .filter((session) => !search.trim() || session.plateNumber.toUpperCase().includes(search.trim().toUpperCase()))
    .sort((a, b) => b.entryTime.localeCompare(a.entryTime)), [sessionsQuery.data, lotId, status, vehicleType, search]);
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const inside = (sessionsQuery.data ?? []).filter((session) => session.status === "active");
  const today = new Date().toDateString();
  const todayRevenue = (sessionsQuery.data ?? []).filter((session) => session.exitTime && new Date(session.exitTime).toDateString() === today).reduce((sum, session) => sum + (session.fee ?? 0), 0);

  const exportCsv = () => {
    const quote = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const lines = [["Mã lượt", "Biển số", "Loại xe", "Bãi", "Khu", "Giờ vào", "Giờ ra", "Thời lượng", "Phí", "Thanh toán", "Trạng thái"].join(","),
      ...rows.map((s) => [s.id, s.plateNumber, VEHICLE[s.vehicleType]?.label ?? s.vehicleType, s.lotName, s.zone, s.entryTime, s.exitTime, durationText(s), s.fee, s.paymentMethod, STATUS[s.status] ?? s.status].map(quote).join(","))];
    const url = URL.createObjectURL(new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: `parkos-partner-vehicles-${new Date().toISOString().slice(0, 10)}.csv` });
    link.click(); URL.revokeObjectURL(url);
  };
  const reset = (fn: () => void) => { fn(); setPage(1); };

  return <main className="mx-auto w-full max-w-7xl space-y-5" data-testid="partner-vehicle-list">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Site Services</p><h1 className="mt-1 text-2xl font-bold">Danh sách xe & lượt gửi</h1><p className="mt-1 text-sm text-muted-foreground">Lượt xe vào/ra tại các bãi thuộc đối tác, cập nhật mỗi 30 giây.</p></div>
      <div className="flex gap-2">
        <button type="button" onClick={() => { void sessionsQuery.refetch(); void lotsQuery.refetch(); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold"><RefreshCw className={`h-4 w-4 ${sessionsQuery.isFetching ? "animate-spin" : ""}`}/>Làm mới</button>
        <button type="button" onClick={exportCsv} disabled={!rows.length} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50"><Download className="h-4 w-4"/>Xuất CSV</button>
      </div>
    </header>

    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">Xe đang trong bãi</p><p className="mt-1 text-2xl font-bold">{inside.length}</p></div>
      {(["motorbike", "car", "truck"] as const).map((type) => { const Icon = VEHICLE[type].icon; return <div key={type} className="rounded-xl border bg-card p-4"><p className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="h-4 w-4"/>{VEHICLE[type].label} đang gửi</p><p className="mt-1 text-2xl font-bold">{inside.filter((s) => s.vehicleType === type).length}</p></div>; })}
    </section>
    <p className="text-sm text-muted-foreground">Doanh thu từ lượt ra hôm nay: <strong className="text-foreground">{money(todayRevenue)}</strong></p>

    {(lotsQuery.data ?? []).length > 0 && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{lotsQuery.data!.map((lot) => <button key={lot.id} type="button" onClick={() => reset(() => setLotId(lotId === lot.id ? "all" : lot.id))} className={`rounded-xl border bg-card p-3 text-left ${lotId === lot.id ? "border-primary" : ""}`}>
      <p className="font-medium">{lot.name}</p>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className="h-2 rounded-full bg-primary" style={{ width: `${Math.min(100, lot.occupancyRate)}%` }}/></div>
      <p className="mt-1 text-xs text-muted-foreground">{lot.vehiclesInside}/{lot.capacity} chỗ · {lot.occupancyRate}%</p>
    </button>)}</section>}

    <section className="flex flex-wrap gap-3">
      <label className="relative flex-1"><Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground"/><input value={search} onChange={(e) => reset(() => setSearch(e.target.value))} placeholder="Tìm biển số" className="min-h-10 w-full rounded-md border bg-background pl-8 pr-2 text-sm uppercase"/></label>
      <select aria-label="Bãi" value={lotId} onChange={(e) => reset(() => setLotId(e.target.value === "all" ? "all" : Number(e.target.value)))} className="min-h-10 rounded-md border bg-background px-2 text-sm"><option value="all">Tất cả bãi</option>{(lotsQuery.data ?? []).map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}</select>
      <select aria-label="Trạng thái" value={status} onChange={(e) => reset(() => setStatus(e.target.value))} className="min-h-10 rounded-md border bg-background px-2 text-sm"><option value="all">Mọi trạng thái</option>{Object.entries(STATUS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      <select aria-label="Loại xe" value={vehicleType} onChange={(e) => reset(() => setVehicleType(e.target.value))} className="min-h-10 rounded-md border bg-background px-2 text-sm"><option value="all">Mọi loại xe</option>{Object.entries(VEHICLE).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}</select>
    </section>

    {sessionsQuery.isError && <p role="alert" className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900"><AlertCircle className="h-4 w-4"/>{(sessionsQuery.error as Error).message}</p>}
    <section className="overflow-x-auto rounded-xl border bg-card">
      {sessionsQuery.isLoading ? <p role="status" className="p-5 text-sm">Đang tải lượt xe…</p> : <table className="w-full min-w-[900px] text-sm">
        <thead className="bg-muted/40 text-left text-xs uppercase text-muted-foreground"><tr><th className="px-4 py-2">Biển số</th><th className="px-4 py-2">Loại</th><th className="px-4 py-2">Bãi · khu</th><th className="px-4 py-2">Giờ vào</th><th className="px-4 py-2">Giờ ra</th><th className="px-4 py-2">Thời lượng</th><th className="px-4 py-2 text-right">Phí</th><th className="px-4 py-2">Trạng thái</th></tr></thead>
        <tbody>{pageRows.length ? pageRows.map((session) => <tr key={session.id} className="border-t">
          <td className="px-4 py-3 font-mono font-semibold">{session.plateNumber}</td>
          <td className="px-4 py-3">{VEHICLE[session.vehicleType]?.label ?? session.vehicleType}</td>
          <td className="px-4 py-3">{session.lotName}{session.zone ? ` · ${session.zone}` : ""}</td>
          <td className="whitespace-nowrap px-4 py-3">{new Date(session.entryTime).toLocaleString("vi-VN")}</td>
          <td className="whitespace-nowrap px-4 py-3">{session.exitTime ? new Date(session.exitTime).toLocaleString("vi-VN") : "—"}</td>
          <td className="px-4 py-3">{durationText(session)}</td>
          <td className="px-4 py-3 text-right tabular-nums">{money(session.fee)}</td>
          <td className="px-4 py-3">{STATUS[session.status] ?? session.status}</td>
        </tr>) : <tr><td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">Không có lượt xe phù hợp bộ lọc.</td></tr>}</tbody>
      </table>}
    </section>
    {pages > 1 && <nav className="flex items-center justify-end gap-2 text-sm"><button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="min-h-9 rounded-md border px-3 disabled:opacity-50">Trước</button><span>Trang {page}/{pages}</span><button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} className="min-h-9 rounded-md border px-3 disabled:opacity-50">Sau</button></nav>}
  </main>;
}
