import { useMemo } from "react";
import { Link } from "wouter";
import { useListParkingLots } from "@workspace/api-client-react";
import { PROVINCES } from "@/lib/provinces";

/** Lots saved under a province that was merged in the 2025 reform are counted under the province that absorbed it. */
export function normalizeProvince(city: string) {
  const legacy: Record<string, string> = {
    "TP. Hồ Chí Minh": "Hồ Chí Minh", "Bình Dương": "Hồ Chí Minh",
    "Thừa Thiên Huế": "Huế", "Quảng Nam": "Đà Nẵng", "Bình Định": "Gia Lai",
    "Bình Thuận": "Lâm Đồng", "Đắk Nông": "Lâm Đồng", "Phú Yên": "Đắk Lắk",
    "Ninh Thuận": "Khánh Hòa", "Quảng Bình": "Quảng Trị", "Kon Tum": "Quảng Ngãi",
    "Bắc Giang": "Bắc Ninh", "Bắc Kạn": "Thái Nguyên", "Thái Bình": "Hưng Yên",
    "Nam Định": "Ninh Bình", "Vĩnh Phúc": "Phú Thọ", "Hà Nam": "Ninh Bình",
    "Hải Dương": "Hải Phòng", "Long An": "Tây Ninh", "Tiền Giang": "Đồng Tháp",
    "Bến Tre": "Vĩnh Long", "Trà Vinh": "Vĩnh Long", "Sóc Trăng": "Cần Thơ",
    "Hậu Giang": "Cần Thơ", "Kiên Giang": "An Giang", "Bạc Liêu": "Cà Mau",
    "Bình Phước": "Đồng Nai",
  };
  return legacy[city] ?? city;
}

/**
 * "Quản lý toàn quốc": number of parking lots per province, for the Super Admin Site Dashboard.
 * Each province opens the parking lot list filtered on it.
 */
export function NationalRegionPanel() {
  const { data, isLoading } = useListParkingLots();
  const lots = data ?? [];
  const counts = useMemo(() => {
    const result = Object.fromEntries(PROVINCES.map((province) => [province, 0])) as Record<string, number>;
    for (const lot of data ?? []) {
      const province = normalizeProvince(lot.city);
      if (province in result) result[province] += 1;
    }
    return result;
  }, [data]);
  const covered = PROVINCES.filter((province) => (counts[province] ?? 0) > 0).length;
  return (
    <section data-testid="national-region-hierarchy" className="overflow-hidden rounded-2xl border border-[#dce1d8] bg-[#fffefa] shadow-[0_12px_38px_rgba(38,59,45,0.035)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5e8e1] p-4 sm:p-5">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#718176]">ParkOS · Super Admin</p>
          <h2 className="mt-1 font-display text-lg font-bold text-[#26382d]">Quản lý toàn quốc</h2>
          <p className="mt-1 text-xs text-[#7a857c]">
            Số bãi xe theo tỉnh/thành{isLoading ? "" : `, có bãi ở ${covered}/${PROVINCES.length} tỉnh/thành`}. Bấm vào một tỉnh/thành để mở danh sách bãi xe của tỉnh/thành đó.
          </p>
        </div>
        <Link href="/super-admin/parking-lots" data-testid="region-all" className="rounded-xl border border-primary bg-primary px-3.5 py-2 text-xs font-bold text-primary-foreground transition">
          Toàn quốc · {isLoading ? "—" : lots.length} bãi
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 sm:p-4 lg:grid-cols-4 2xl:grid-cols-6">
        {PROVINCES.map((province) => (
          <Link key={province} href={`/super-admin/parking-lots?city=${encodeURIComponent(province)}`} data-testid={`region-${province}`}
            className="rounded-xl border border-[#e4e8e0] bg-background p-3 text-left transition hover:border-[#aebdaf] hover:bg-[#f5f7f2]">
            <span className="block truncate text-xs font-bold text-foreground">{province}</span>
            <span className="mt-1 block text-[11px] text-muted-foreground">{isLoading ? "—" : (counts[province] ?? 0).toLocaleString("vi-VN")} bãi xe</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
