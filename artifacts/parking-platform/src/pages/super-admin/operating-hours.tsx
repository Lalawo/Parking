import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, CalendarDays, Clock3, Download, MapPin, RefreshCw, Search } from "lucide-react";
import type { ParkingLotOperatingHoursSnapshot } from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import { serializeCsv } from "@/lib/safe-csv";

type Lot = {
  id: number;
  name: string;
  address: string;
  city: string;
  partnerName?: string;
  siteType?: string;
  status?: string;
};
type Day = { dayOfWeek: number; isOpen: boolean; openTime: string | null; closeTime: string | null };
type Exception = { date: string; label: string; isOpen: boolean; openTime: string | null; closeTime: string | null };
type Schedule = { lotId: number; weeklySchedule: Day[]; exceptions: Exception[]; version: number; updatedBy: number | null; updatedAt: string | null; legacyDefaults: boolean };
type History = { id: number; lotId: number; version: number; weeklySchedule: Day[]; exceptions: Exception[]; actorUserId: number | null; actorName: string; createdAt: string };

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
const WEEKDAYS = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"];
const SITE_TYPES: Record<string, string> = {
  residential: "Chung cư", shopping_mall: "Trung tâm thương mại", university: "Trường đại học",
  factory: "Nhà máy", hospital: "Bệnh viện", airport: "Sân bay", bus_terminal: "Bến xe",
  hotel: "Khách sạn", urban_parking: "Bãi xe đô thị", independent_parking_lot: "Bãi xe độc lập", other: "Khác",
};
const readableError = (error: unknown) => error instanceof Error ? error.message : "Không thể tải dữ liệu.";

async function loadApi<T>(path: string, token: string | null): Promise<T> {
  const response = await fetch(`${API}/api${path}`, {
    credentials: "include", cache: "no-store",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Yêu cầu thất bại (${response.status}).`);
  return body as T;
}

async function postApi<T>(path: string, data: unknown, token: string | null): Promise<T> {
  const response = await fetch(`${API}/api${path}`, {
    method: "POST", credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(data),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Yêu cầu thất bại (${response.status}).`);
  return body as T;
}

function dateTime(value: string | null) {
  return value ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "Chưa lưu cấu hình riêng";
}

export default function SuperAdminOperatingHours() {
  const token = useAuthStore((state) => state.token);
  const [search, setSearch] = useState("");
  const [city, setCity] = useState("");
  const [siteType, setSiteType] = useState("");
  const [selectedId, setSelectedId] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState("");
  const lotsQuery = useQuery({
    queryKey: ["super-admin-operating-hours-lots"],
    queryFn: () => loadApi<Lot[]>("/parking-lots?status=all", token),
  });
  const lots = lotsQuery.data ?? [];
  const filteredLots = useMemo(() => lots.filter((lot) => {
    const query = search.trim().toLocaleLowerCase("vi");
    return (!query || `${lot.name} ${lot.address} ${lot.city} ${lot.partnerName ?? ""}`.toLocaleLowerCase("vi").includes(query)) &&
      (!city || lot.city === city) && (!siteType || lot.siteType === siteType);
  }), [lots, search, city, siteType]);
  const selectedLot = filteredLots.find((lot) => lot.id === selectedId) ?? filteredLots[0] ?? null;
  const effectiveLotId = selectedLot?.id ?? 0;
  const scheduleQuery = useQuery({
    queryKey: ["super-admin-operating-hours-schedule", effectiveLotId],
    queryFn: () => loadApi<Schedule>(`/parking-lots/${effectiveLotId}/operating-hours`, token),
    enabled: effectiveLotId > 0,
  });
  const historyQuery = useQuery({
    queryKey: ["super-admin-operating-hours-history", effectiveLotId],
    queryFn: () => loadApi<History[]>(`/parking-lots/${effectiveLotId}/operating-hours/history`, token),
    enabled: effectiveLotId > 0,
  });
  const cities = useMemo(() => [...new Set(lots.map((lot) => lot.city).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi")), [lots]);
  const siteTypes = useMemo(() => [...new Set(lots.map((lot) => lot.siteType).filter((value): value is string => Boolean(value)))], [lots]);
  const refresh = () => {
    void lotsQuery.refetch();
    if (effectiveLotId) {
      void scheduleQuery.refetch();
      void historyQuery.refetch();
    }
  };
  const exportFilteredLots = async () => {
    const lotsToExport = [...filteredLots];
    if (!lotsToExport.length || exporting) return;
    setExporting(true);
    setExportMessage("");
    try {
      const snapshot = await postApi<ParkingLotOperatingHoursSnapshot>(
        "/parking-lots/operating-hours/snapshot",
        { lotIds: lotsToExport.map((lot) => lot.id) },
        token,
      );
      const schedules = new Map(snapshot.schedules.map((schedule) => [schedule.lotId, schedule]));
      if (lotsToExport.some((lot) => !schedules.has(lot.id))) {
        throw new Error("Bản đối chiếu không đủ lịch cho các bãi đã chọn. Hãy tải lại danh sách và thử lại.");
      }
      const header = [
        "Mã bãi", "Tên bãi", "Đối tác", "Tỉnh/thành", "Loại bãi", "Địa chỉ",
        ...WEEKDAYS.map((day) => `Giờ ${day}`),
        "Ngoại lệ ngày", "Phiên bản lịch", "Cập nhật gần nhất", "Thời điểm đối chiếu", "Nguồn lịch",
      ];
      const rows = lotsToExport.map((lot, index) => {
        const schedule = schedules.get(lot.id)!;
        const days = new Map(schedule.weeklySchedule.map((day) => [day.dayOfWeek, day]));
        const weeklyHours = WEEKDAYS.map((_, dayOfWeek) => {
          const day = days.get(dayOfWeek);
          return !day ? "Không có dữ liệu" : day.isOpen ? `Mở ${day.openTime ?? ""}–${day.closeTime ?? ""}` : "Đóng cửa";
        });
        const exceptions = [...schedule.exceptions]
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((item) => `${item.date} · ${item.label} · ${item.isOpen ? `Mở ${item.openTime ?? ""}–${item.closeTime ?? ""}` : "Đóng cửa"}`)
          .join(" | ");
        return [
          lot.id, lot.name, lot.partnerName ?? "", lot.city, SITE_TYPES[lot.siteType ?? ""] ?? lot.siteType ?? "",
          lot.address, ...weeklyHours, exceptions, schedule.version, schedule.updatedAt ?? "", snapshot.snapshotAt,
          schedule.legacyDefaults ? "Giờ cũ của bãi" : "Lịch riêng",
        ];
      });
      const csv = serializeCsv([header, ...rows]);
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `parkos-gio-hoat-dong-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportMessage(`Đã xuất ${lotsToExport.length} bãi theo một bản đối chiếu lúc ${dateTime(snapshot.snapshotAt)}.`);
    } catch (error) {
      setExportMessage(`Không thể xuất đầy đủ lịch hoạt động: ${readableError(error)}`);
    } finally {
      setExporting(false);
    }
  };

  return <main className="mx-auto w-full max-w-7xl space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Mạng lưới bãi xe</p>
        <h1 className="mt-1 text-2xl font-bold">Rà soát giờ hoạt động & ngày nghỉ</h1>
        <p className="mt-1 text-sm text-muted-foreground">Tra cứu lịch tuần và lịch sử thay đổi của mọi bãi trên hệ thống.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void exportFilteredLots()} disabled={exporting || filteredLots.length === 0 || lotsQuery.isLoading || lotsQuery.isError} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50">
          <Download className="h-4 w-4"/>{exporting ? "Đang xuất…" : `Xuất CSV (${filteredLots.length})`}
        </button>
        <button type="button" onClick={refresh} disabled={lotsQuery.isFetching} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${lotsQuery.isFetching ? "animate-spin" : ""}`}/>Làm mới
        </button>
      </div>
    </header>
    {exportMessage && <p role="status" className={`rounded-lg border p-3 text-sm ${exportMessage.startsWith("Không thể") ? "border-red-300 bg-red-50 text-red-900" : "border-emerald-300 bg-emerald-50 text-emerald-900"}`}>{exportMessage}</p>}

    <section className="grid gap-4 lg:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.5fr)]">
      <aside className="space-y-3">
        <div className="rounded-xl border bg-card p-3">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground"/>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm tên bãi, đối tác, địa chỉ…" className="min-h-10 w-full rounded-lg border bg-background pl-9 pr-3 text-sm"/>
          </label>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <select aria-label="Lọc theo tỉnh/thành phố" value={city} onChange={(event) => setCity(event.target.value)} className="min-h-10 rounded-lg border bg-background px-2 text-sm">
              <option value="">Tất cả tỉnh/thành</option>{cities.map((name) => <option key={name}>{name}</option>)}
            </select>
            <select aria-label="Lọc theo loại bãi" value={siteType} onChange={(event) => setSiteType(event.target.value)} className="min-h-10 rounded-lg border bg-background px-2 text-sm">
              <option value="">Tất cả loại bãi</option>{siteTypes.map((value) => <option key={value} value={value}>{SITE_TYPES[value] ?? value}</option>)}
            </select>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{filteredLots.length} / {lots.length} bãi</p>
        </div>
        {lotsQuery.isLoading ? <p role="status" className="rounded-xl border p-4 text-sm">Đang tải danh sách bãi…</p>
          : lotsQuery.isError ? <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm"><p>{readableError(lotsQuery.error)}</p><button type="button" onClick={() => void lotsQuery.refetch()} className="mt-2 underline">Thử lại</button></div>
          : filteredLots.length === 0 ? <p className="rounded-xl border p-4 text-sm text-muted-foreground">{lots.length ? "Không có bãi phù hợp bộ lọc." : "Chưa có bãi xe trong danh mục."}</p>
          : <ul className="max-h-[650px] space-y-2 overflow-y-auto pr-1">{filteredLots.map((lot) => <li key={lot.id}>
            <button type="button" onClick={() => setSelectedId(lot.id)} aria-current={selectedLot?.id === lot.id ? "true" : undefined} className={`w-full rounded-xl border p-3 text-left transition-colors ${selectedLot?.id === lot.id ? "border-primary bg-primary/5" : "bg-card hover:bg-muted/40"}`}>
              <span className="block font-semibold">{lot.name}</span>
              <span className="mt-1 block text-xs text-muted-foreground">{lot.city} · {SITE_TYPES[lot.siteType ?? ""] ?? "Chưa phân loại"}</span>
              <span className="mt-1 block truncate text-xs text-muted-foreground">{lot.partnerName ?? lot.address}</span>
            </button>
          </li>)}</ul>}
      </aside>

      <section className="min-w-0 space-y-4">
        {!selectedLot ? <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Chọn một bãi để xem giờ hoạt động và lịch sử.</div>
          : <>
            <div className="rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Bãi đang chọn</p><h2 className="mt-1 text-lg font-bold">{selectedLot.name}</h2>
                  <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground"><MapPin className="h-4 w-4"/>{selectedLot.address} · {selectedLot.city}</p>
                  <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground"><Building2 className="h-4 w-4"/>{selectedLot.partnerName ?? "Chưa gán đối tác"} · {SITE_TYPES[selectedLot.siteType ?? ""] ?? "Chưa phân loại"}</p>
                </div>
                <span className="rounded-full border px-2.5 py-1 text-xs">{selectedLot.status ?? "Trạng thái chưa rõ"}</span>
              </div>
            </div>
            {scheduleQuery.isLoading ? <p role="status" className="rounded-xl border p-4 text-sm">Đang tải lịch của bãi…</p>
              : scheduleQuery.isError ? <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm"><p>{readableError(scheduleQuery.error)}</p><button type="button" onClick={() => void scheduleQuery.refetch()} className="mt-2 underline">Thử lại</button></div>
              : scheduleQuery.data && <>
                {scheduleQuery.data.legacyDefaults && <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">Bãi chưa lưu lịch riêng; đang dùng giờ mở/đóng cũ làm mặc định cho cả tuần.</p>}
                <div className="overflow-hidden rounded-xl border bg-card">
                  <div className="flex items-center gap-2 border-b px-4 py-3"><Clock3 className="h-4 w-4 text-primary"/><h3 className="font-semibold">Lịch hằng tuần</h3><span className="ml-auto text-xs text-muted-foreground">Phiên bản {scheduleQuery.data.version}</span></div>
                  <div className="divide-y">{scheduleQuery.data.weeklySchedule.map((day) => <div key={day.dayOfWeek} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                    <span className="font-medium">{WEEKDAYS[day.dayOfWeek] ?? `Ngày ${day.dayOfWeek}`}</span>
                    <span className={day.isOpen ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>{day.isOpen ? `Mở ${day.openTime} – ${day.closeTime}` : "Đóng cửa"}</span>
                  </div>)}</div>
                  <div className="border-t px-4 py-3 text-xs text-muted-foreground">Cập nhật gần nhất: {dateTime(scheduleQuery.data.updatedAt)}</div>
                </div>
                <div className="overflow-hidden rounded-xl border bg-card">
                  <div className="flex items-center gap-2 border-b px-4 py-3"><CalendarDays className="h-4 w-4 text-primary"/><h3 className="font-semibold">Ngày lễ & ngoại lệ</h3></div>
                  {!scheduleQuery.data.exceptions.length ? <p className="p-4 text-sm text-muted-foreground">Không có ngoại lệ ngày nghỉ được cấu hình.</p> :
                    <ul className="divide-y">{scheduleQuery.data.exceptions.map((item) => <li key={item.date} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"><span><strong>{new Date(`${item.date}T00:00:00`).toLocaleDateString("vi-VN")}</strong><span className="ml-2 text-muted-foreground">{item.label}</span></span><span>{item.isOpen ? `Mở ${item.openTime} – ${item.closeTime}` : "Đóng cửa"}</span></li>)}</ul>}
                </div>
              </>}
            <div className="rounded-xl border bg-card p-4">
              <h3 className="flex items-center gap-2 font-semibold"><CalendarDays className="h-4 w-4 text-primary"/>Lịch sử thay đổi</h3>
              {historyQuery.isLoading ? <p role="status" className="mt-3 text-sm text-muted-foreground">Đang tải lịch sử…</p>
                : historyQuery.isError ? <p role="alert" className="mt-3 text-sm text-destructive">{readableError(historyQuery.error)} <button type="button" onClick={() => void historyQuery.refetch()} className="underline">Thử lại</button></p>
                : historyQuery.data?.length ? <ol className="mt-3 divide-y">{historyQuery.data.map((entry) => <li key={entry.id} className="py-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-2"><strong>Phiên bản {entry.version}</strong><span className="text-muted-foreground">{dateTime(entry.createdAt)}</span></div>
                  <p className="mt-1 text-muted-foreground">Người cập nhật: {entry.actorName} · {entry.weeklySchedule.filter((day) => day.isOpen).length}/7 ngày mở · {entry.exceptions.length} ngoại lệ</p>
                </li>)}</ol>
                : <p className="mt-3 text-sm text-muted-foreground">Chưa có lịch sử; lịch sử được tạo sau lần lưu cấu hình đầu tiên.</p>}
            </div>
          </>}
      </section>
    </section>
  </main>;
}
