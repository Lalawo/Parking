import { useEffect, useMemo, useState } from "react";
import { useListParkingLots } from "@workspace/api-client-react";
import type { ParkingLot } from "@workspace/api-client-react";
import { ExternalLink, MapPin, RefreshCw, Search } from "lucide-react";

const SITE_TYPE_LABELS: Record<string, string> = {
  residential: "Chung cư",
  shopping_mall: "Trung tâm thương mại",
  university: "Trường đại học",
  factory: "Nhà máy",
  hospital: "Bệnh viện",
  airport: "Sân bay",
  bus_terminal: "Bến xe",
  hotel: "Khách sạn",
  urban_parking: "Bãi xe đô thị",
  independent_parking_lot: "Bãi xe độc lập",
  other: "Khác",
};

const MODE_LABELS: Record<string, string> = {
  MODE_1: "MODE 01",
  MODE_2: "MODE 02",
  MODE_3: "MODE 03",
  MODE_4: "MODE 04",
  CUSTOM: "Tùy chỉnh",
};

function validCoordinates(lot: ParkingLot) {
  return Number.isFinite(lot.latitude) && Number.isFinite(lot.longitude)
    && lot.latitude !== null && lot.latitude !== undefined
    && lot.longitude !== null && lot.longitude !== undefined
    && lot.latitude >= -90 && lot.latitude <= 90
    && lot.longitude >= -180 && lot.longitude <= 180;
}

function openMapUrl(lot: ParkingLot) {
  if (lot.googleMapsUrl) return lot.googleMapsUrl;
  if (validCoordinates(lot)) {
    return `https://www.openstreetmap.org/?mlat=${lot.latitude}&mlon=${lot.longitude}#map=16/${lot.latitude}/${lot.longitude}`;
  }
  return "";
}

function mapEmbedUrl(lot: ParkingLot) {
  if (!validCoordinates(lot)) return "";
  const lat = lot.latitude!;
  const lon = lot.longitude!;
  const pad = 0.012;
  const bounds = `${lon - pad},${lat - pad},${lon + pad},${lat + pad}`;
  return `https://www.openstreetmap.org/export/embed.html?bbox=${bounds}&layer=mapnik&marker=${lat},${lon}`;
}

function lotAddress(lot: ParkingLot) {
  return [lot.address, lot.city].filter(Boolean).join(", ");
}

export default function SuperAdminPortfolioMap() {
  const query = useListParkingLots();
  const lots = query.data ?? [];
  const [search, setSearch] = useState("");
  const [cityFilter, setCityFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const cities = useMemo(
    () => [...new Set(lots.map((lot) => lot.city).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi")),
    [lots],
  );
  const filteredLots = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("vi");
    return lots.filter((lot) => {
      const matchesTerm = !term || [lot.name, lot.partnerName, lot.address, lot.city]
        .some((value) => value?.toLocaleLowerCase("vi").includes(term));
      return matchesTerm
        && (cityFilter === "all" || lot.city === cityFilter)
        && (statusFilter === "all" || lot.status === statusFilter);
    });
  }, [lots, search, cityFilter, statusFilter]);

  useEffect(() => {
    if (filteredLots.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!filteredLots.some((lot) => lot.id === selectedId)) {
      const firstMappedLot = filteredLots.find(validCoordinates);
      setSelectedId((firstMappedLot ?? filteredLots[0]).id);
    }
  }, [filteredLots, selectedId]);

  const selectedLot = filteredLots.find((lot) => lot.id === selectedId) ?? null;
  const activeCount = lots.filter((lot) => lot.status === "active").length;
  const mappedCount = lots.filter(validCoordinates).length;
  const totalCapacity = lots.reduce((total, lot) => total + (Number(lot.capacity) || 0), 0);
  const mapUrl = selectedLot ? mapEmbedUrl(selectedLot) : "";
  const externalMapUrl = selectedLot ? openMapUrl(selectedLot) : "";

  return (
    <main className="space-y-5" data-testid="super-admin-portfolio-map">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">Super Admin · Parking Network</p>
          <h1 className="mt-1 text-2xl font-bold text-foreground">Bản đồ portfolio bãi xe</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Tổng hợp từ hồ sơ bãi xe đã lưu. Vị trí trên bản đồ chỉ xuất hiện khi hồ sơ có tọa độ; không tự tạo vị trí cho bãi thiếu dữ liệu.
          </p>
        </div>
        <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />
          Làm mới
        </button>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Tổng quan mạng lưới">
        {[
          { label: "Tổng số bãi", value: query.isLoading ? "…" : query.isError ? "—" : lots.length },
          { label: "Đang hoạt động", value: query.isLoading ? "…" : query.isError ? "—" : activeCount },
          { label: "Có tọa độ bản đồ", value: query.isLoading ? "…" : query.isError ? "—" : `${mappedCount}/${lots.length}` },
          { label: "Tổng sức chứa khai báo", value: query.isLoading ? "…" : query.isError ? "—" : totalCapacity.toLocaleString("vi-VN") },
        ].map((metric) => (
          <article key={metric.label} className="rounded-xl border border-border bg-card p-4">
            <p className="text-sm text-muted-foreground">{metric.label}</p>
            <p className="mt-2 text-2xl font-bold text-foreground">{metric.value}</p>
          </article>
        ))}
      </section>

      {query.isError ? (
        <section role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
          <p className="font-semibold text-foreground">Không tải được danh sách bãi xe</p>
          <p className="mt-1 text-sm text-muted-foreground">Bản đồ không dùng dữ liệu mẫu thay thế. Hãy thử tải lại.</p>
          <button type="button" onClick={() => void query.refetch()} className="mt-3 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground">Thử lại</button>
        </section>
      ) : query.isLoading ? (
        <div role="status" className="rounded-xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">Đang tải dữ liệu bãi xe…</div>
      ) : lots.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <MapPin className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 font-semibold text-foreground">Chưa có bãi xe trong phạm vi dữ liệu</p>
          <p className="mt-1 text-sm text-muted-foreground">Tạo hồ sơ tại “Danh sách bãi & vòng đời bãi”; bản đồ sẽ tự cập nhật theo dữ liệu đã lưu.</p>
        </div>
      ) : (
        <section className="grid min-h-[560px] gap-4 xl:grid-cols-[minmax(300px,0.8fr)_minmax(0,1.6fr)]">
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card">
            <div className="space-y-3 border-b border-border p-4">
              <label className="relative block">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm bãi, đối tác, địa chỉ…"
                  className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/40" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <select aria-label="Lọc theo tỉnh/thành" value={cityFilter} onChange={(event) => setCityFilter(event.target.value)}
                  className="h-9 min-w-0 rounded-lg border border-border bg-background px-2 text-sm text-foreground">
                  <option value="all">Tất cả tỉnh/thành</option>
                  {cities.map((city) => <option key={city} value={city}>{city}</option>)}
                </select>
                <select aria-label="Lọc trạng thái" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}
                  className="h-9 min-w-0 rounded-lg border border-border bg-background px-2 text-sm text-foreground">
                  <option value="all">Mọi trạng thái</option>
                  <option value="active">Đang hoạt động</option>
                  <option value="inactive">Ngừng hoạt động</option>
                </select>
              </div>
              <p className="text-xs text-muted-foreground">Hiển thị {filteredLots.length} / {lots.length} bãi</p>
            </div>
            <div className="max-h-[600px] flex-1 space-y-2 overflow-y-auto p-3">
              {filteredLots.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Không có bãi phù hợp bộ lọc.</p>
              ) : filteredLots.map((lot) => (
                <button key={lot.id} type="button" onClick={() => setSelectedId(lot.id)}
                  aria-pressed={selectedId === lot.id}
                  className={`w-full rounded-lg border p-3 text-left transition ${selectedId === lot.id ? "border-primary bg-primary/5 ring-1 ring-primary/20" : "border-border hover:bg-muted/60"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-foreground">{lot.name}</span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${lot.status === "active" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>
                      {lot.status === "active" ? "Hoạt động" : "Ngừng"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{lotAddress(lot) || "Chưa có địa chỉ"} · {lot.partnerName || "Chưa gán đối tác"}</p>
                  <p className="mt-2 text-xs text-muted-foreground">{SITE_TYPE_LABELS[lot.siteType] ?? lot.siteType} · {MODE_LABELS[lot.parkingMode] ?? lot.parkingMode} · {lot.capacity.toLocaleString("vi-VN")} chỗ</p>
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-[420px] overflow-hidden rounded-xl border border-border bg-card">
            {selectedLot ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4">
                  <div>
                    <div className="flex items-center gap-2"><MapPin className="h-4 w-4 text-primary" /><h2 className="font-bold text-foreground">{selectedLot.name}</h2></div>
                    <p className="mt-1 text-sm text-muted-foreground">{lotAddress(selectedLot) || "Chưa khai báo địa chỉ"}</p>
                  </div>
                  {externalMapUrl && <a href={externalMapUrl} target="_blank" rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted">
                    Mở bản đồ <ExternalLink className="h-3.5 w-3.5" />
                  </a>}
                </div>
                {mapUrl ? (
                  <iframe title={`Bản đồ vị trí ${selectedLot.name}`} src={mapUrl} loading="lazy" referrerPolicy="no-referrer"
                    className="h-[380px] w-full border-0" />
                ) : (
                  <div className="flex h-[380px] flex-col items-center justify-center bg-muted/20 px-6 text-center">
                    <MapPin className="h-9 w-9 text-muted-foreground" />
                    <p className="mt-3 font-semibold text-foreground">Chưa có tọa độ để hiển thị bản đồ</p>
                    <p className="mt-1 max-w-md text-sm text-muted-foreground">
                      Hồ sơ hiện chỉ có địa chỉ hoặc link Google Maps. Bổ sung vĩ độ/kinh độ trong hồ sơ để đặt vị trí chính xác trên bản đồ.
                    </p>
                    {externalMapUrl && <a href={externalMapUrl} target="_blank" rel="noreferrer" className="mt-3 text-sm font-semibold text-primary underline">Mở link định vị đã lưu</a>}
                  </div>
                )}
                <div className="grid gap-3 border-t border-border p-4 sm:grid-cols-3">
                  <div><p className="text-xs text-muted-foreground">Mô hình triển khai</p><p className="mt-1 text-sm font-semibold text-foreground">{selectedLot.deploymentMode ?? "Chưa cấu hình"}</p></div>
                  <div><p className="text-xs text-muted-foreground">Làn vào / ra</p><p className="mt-1 text-sm font-semibold text-foreground">{selectedLot.entryLaneCount} / {selectedLot.exitLaneCount}</p></div>
                  <div><p className="text-xs text-muted-foreground">Đang sử dụng</p><p className="mt-1 text-sm font-semibold text-foreground">{selectedLot.vehiclesInside.toLocaleString("vi-VN")} xe · {Math.round(selectedLot.occupancyRate)}%</p></div>
                </div>
              </>
            ) : (
              <div className="flex h-full min-h-[420px] items-center justify-center p-6 text-sm text-muted-foreground">Chọn bãi xe để xem thông tin vị trí.</div>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
