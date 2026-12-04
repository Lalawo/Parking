import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Layers, Plus, Edit2, Trash2, ChevronDown, ChevronUp, MapPin, Car, Bike, X, CheckCircle2, Building, Search } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
function useToken() { const { token } = useAuthStore(); return token; }

const ZONE_TYPE_LABEL: Record<string, { label: string; color: string }> = {
  indoor: { label: "Trong Nhà", color: "text-blue-400" },
  outdoor: { label: "Ngoài Trời", color: "text-emerald-400" },
  underground: { label: "Tầng Hầm", color: "text-amber-400" },
  rooftop: { label: "Tầng Thượng", color: "text-purple-400" },
};

const PROVINCES = [
  "An Giang", "Bắc Ninh", "Cà Mau", "Cao Bằng", "Đắk Lắk", "Điện Biên",
  "Đồng Nai", "Đồng Tháp", "Gia Lai", "Hà Tĩnh", "Hưng Yên", "Khánh Hòa",
  "Lai Châu", "Lâm Đồng", "Lạng Sơn", "Lào Cai", "Nghệ An", "Ninh Bình",
  "Phú Thọ", "Quảng Ngãi", "Quảng Ninh", "Quảng Trị", "Sơn La", "Tây Ninh",
  "Thái Nguyên", "Thanh Hóa", "Tuyên Quang", "Vĩnh Long", "Hà Nội", "Hải Phòng",
  "Huế", "Đà Nẵng", "Cần Thơ", "Hồ Chí Minh",
];

const LEGACY_PROVINCES: Record<string, string> = {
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

const SITE_TYPE_LABEL: Record<string, string> = {
  residential: "Chung cư", shopping_mall: "Trung tâm thương mại", university: "Trường đại học",
  factory: "Nhà máy", hospital: "Bệnh viện", airport: "Sân bay", bus_terminal: "Bến xe",
  hotel: "Khách sạn", urban_parking: "Bãi xe đô thị", independent_parking_lot: "Bãi xe độc lập", other: "Khác",
};
const SITE_TYPES = Object.entries(SITE_TYPE_LABEL).map(([value, label]) => ({ value, label }));

export default function ZonesPage() {
  const token = useToken();
  const [zones, setZones] = useState<any[]>([]);
  const [lots, setLots] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterLotId, setFilterLotId] = useState("all");
  const [view, setView] = useState<"provinces" | "site-types" | "lot-zones">("provinces");
  const [selectedProvince, setSelectedProvince] = useState("");
  const [selectedSiteType, setSelectedSiteType] = useState("");
  const [provinceSiteTypeFilter, setProvinceSiteTypeFilter] = useState("all");
  const [siteTypeProvinceFilter, setSiteTypeProvinceFilter] = useState("all");
  const [lotSearch, setLotSearch] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [editZone, setEditZone] = useState<any>(null);
  const [form, setForm] = useState({ lotId: "", name: "", floor: "1", zoneType: "indoor", carCapacity: "", motorbikeCapacity: "", description: "" });

  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

  const load = async () => {
    setLoading(true);
    try {
      const [zRes, lRes] = await Promise.all([
        fetch(`${API}/api/zones`, { headers }),
        fetch(`${API}/api/parking-lots?status=all`, { headers }),
      ]);
      setZones(await zRes.json());
      setLots(await lRes.json());
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const resetForm = () => setForm({ lotId: "", name: "", floor: "1", zoneType: "indoor", carCapacity: "", motorbikeCapacity: "", description: "" });

  const handleSubmit = async () => {
    if (!form.lotId || !form.name) return;
    const body = { lotId: parseInt(form.lotId), name: form.name, floor: form.floor, zoneType: form.zoneType, carCapacity: parseInt(form.carCapacity) || 0, motorbikeCapacity: parseInt(form.motorbikeCapacity) || 0, capacity: (parseInt(form.carCapacity) || 0) + (parseInt(form.motorbikeCapacity) || 0), description: form.description };
    if (editZone) {
      await fetch(`${API}/api/zones/${editZone.id}`, { method: "PATCH", headers, body: JSON.stringify(body) });
      setEditZone(null);
    } else {
      await fetch(`${API}/api/zones`, { method: "POST", headers, body: JSON.stringify(body) });
      setShowAdd(false);
    }
    resetForm(); load();
  };

  const handleDelete = async (id: number) => {
    if (!confirm("Xóa khu này?")) return;
    await fetch(`${API}/api/zones/${id}`, { method: "DELETE", headers });
    load();
  };

  const startEdit = (z: any) => {
    setForm({ lotId: String(z.lotId), name: z.name, floor: z.floor, zoneType: z.zoneType, carCapacity: String(z.carCapacity), motorbikeCapacity: String(z.motorbikeCapacity), description: z.description || "" });
    setEditZone(z);
  };

  const grouped = lots.map(l => ({ lot: l, zones: zones.filter(z => z.lotId === l.id && (filterLotId === "all" || String(l.id) === filterLotId)) })).filter(g => g.zones.length > 0 || filterLotId === "all");
  const provinceLots = lots.filter(l => (LEGACY_PROVINCES[l.city] ?? l.city) === selectedProvince)
    .filter(l => provinceSiteTypeFilter === "all" || l.siteType === provinceSiteTypeFilter)
    .filter(l => !lotSearch || `${l.name} ${l.address} ${l.partnerName} ${l.siteType}`.toLocaleLowerCase("vi").includes(lotSearch.toLocaleLowerCase("vi")));
  const siteTypeLots = lots.filter(l => l.siteType === selectedSiteType)
    .filter(l => siteTypeProvinceFilter === "all" || (LEGACY_PROVINCES[l.city] ?? l.city) === siteTypeProvinceFilter)
    .filter(l => !lotSearch || `${l.name} ${l.address} ${l.partnerName} ${l.city}`.toLocaleLowerCase("vi").includes(lotSearch.toLocaleLowerCase("vi")));
  const activeModal = showAdd || !!editZone;

  const FormModal = () => (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => e.target === e.currentTarget && (setShowAdd(false), setEditZone(null))}>
      <motion.div initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }}
        className="bg-card border border-border rounded-3xl w-full max-w-md p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-black">{editZone ? "Chỉnh Sửa Khu" : "Thêm Khu Bãi Xe"}</h2>
          <button onClick={() => { setShowAdd(false); setEditZone(null); resetForm(); }} className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center hover:bg-red-500/20 transition-all"><X className="w-4 h-4" /></button>
        </div>
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Bãi Xe <span className="text-red-400">*</span></label>
            <select value={form.lotId} onChange={e => setForm(p => ({ ...p, lotId: e.target.value }))} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50">
              <option value="">-- Chọn bãi xe --</option>
              {lots.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Tên Khu <span className="text-red-400">*</span></label>
            <input value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="VD: Khu A - Tầng Hầm B1" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Tầng</label>
              <input value={form.floor} onChange={e => setForm(p => ({ ...p, floor: e.target.value }))} placeholder="1, B1, R..." className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50" />
            </div>
            <div>
              <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Loại Khu</label>
              <select value={form.zoneType} onChange={e => setForm(p => ({ ...p, zoneType: e.target.value }))} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50">
                <option value="indoor">Trong Nhà</option>
                <option value="outdoor">Ngoài Trời</option>
                <option value="underground">Tầng Hầm</option>
                <option value="rooftop">Tầng Thượng</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Ô Tô</label>
              <input type="number" value={form.carCapacity} onChange={e => setForm(p => ({ ...p, carCapacity: e.target.value }))} placeholder="0" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50" />
            </div>
            <div>
              <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Xe Máy</label>
              <input type="number" value={form.motorbikeCapacity} onChange={e => setForm(p => ({ ...p, motorbikeCapacity: e.target.value }))} placeholder="0" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Mô Tả</label>
            <textarea value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} rows={2} placeholder="Ghi chú về khu này..." className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 resize-none" />
          </div>
        </div>
        <div className="flex gap-3 mt-6">
          <button onClick={() => { setShowAdd(false); setEditZone(null); resetForm(); }} className="flex-1 py-2.5 rounded-xl bg-secondary text-muted-foreground text-sm font-bold hover:bg-secondary/80 transition-all">Hủy</button>
          <button onClick={handleSubmit} disabled={!form.lotId || !form.name}
            className="flex-1 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-bold transition-all disabled:opacity-50">{editZone ? "Lưu Thay Đổi" : "Thêm Khu"}</button>
        </div>
      </motion.div>
    </motion.div>
  );

  if (loading) return <div className="flex items-center justify-center h-64"><div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" /></div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">ParkOS · Super Admin</p>
          <h1 className="mt-1 text-2xl font-black text-foreground flex items-center gap-2"><Layers className="w-6 h-6 text-primary" />Quản Lý Khu Bãi Xe</h1>
          <p className="text-sm text-muted-foreground mt-1">Quản lý bãi xe toàn quốc theo 34 tỉnh/thành phố</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        <button type="button" onClick={() => setView("provinces")} className={`rounded-xl px-4 py-2 text-sm font-bold ${view === "provinces" ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"}`}>Tỉnh/thành phố</button>
        <button type="button" onClick={() => setView("site-types")} className={`rounded-xl px-4 py-2 text-sm font-bold ${view === "site-types" ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"}`}>Loại hình bãi xe</button>
      </div>

      {view === "provinces" ? (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(250px,300px)_minmax(0,1fr)]">
          <aside className="overflow-hidden rounded-2xl border border-border bg-card" aria-label="Danh sách 34 tỉnh thành">
            <div className="border-b border-border p-4">
              <h2 className="font-bold text-foreground">34 tỉnh/thành phố</h2>
              <p className="mt-1 text-xs text-muted-foreground">Chọn tỉnh/thành để lọc bãi xe</p>
              <p className="mt-2 text-xs font-semibold text-primary">{lots.length.toLocaleString("vi-VN")} bãi toàn quốc</p>
            </div>
            <nav className="max-h-[min(68vh,680px)] min-h-[360px] overflow-y-auto overscroll-contain p-2" aria-label="Chọn tỉnh/thành">
              <div className="space-y-1">
                {PROVINCES.map((province) => {
                  const count = lots.filter((lot) => (LEGACY_PROVINCES[lot.city] ?? lot.city) === province).length;
                  const selected = selectedProvince === province;
                  return (
                    <button
                      key={province}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => { setSelectedProvince(province); setLotSearch(""); }}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition ${selected ? "border-primary bg-primary/10 ring-1 ring-primary/20" : "border-transparent hover:border-border hover:bg-secondary/50"}`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <MapPin className={`h-4 w-4 shrink-0 ${selected ? "text-primary" : "text-muted-foreground"}`} />
                        <span className={`truncate text-sm font-semibold ${selected ? "text-primary" : "text-foreground"}`}>{province}</span>
                      </span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${selected ? "bg-primary/10 text-primary" : "bg-secondary text-muted-foreground"}`}>{count}</span>
                    </button>
                  );
                })}
              </div>
            </nav>
          </aside>

          <section className="min-h-[480px] overflow-hidden rounded-2xl border border-border bg-card">
            {selectedProvince ? <>
              <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">Danh sách địa bàn</p>
                  <h2 className="mt-1 truncate text-lg font-bold text-foreground">Bãi xe tại {selectedProvince}</h2>
                  <p className="mt-1 text-xs text-muted-foreground">{provinceLots.length.toLocaleString("vi-VN")} bãi phù hợp</p>
                </div>
                <label className="flex w-full items-center gap-2 rounded-xl border border-border bg-background px-3 py-2 sm:max-w-md">
                  <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <select aria-label="Lọc theo loại hình bãi" value={provinceSiteTypeFilter} onChange={(e) => setProvinceSiteTypeFilter(e.target.value)} className="max-w-40 bg-transparent text-xs outline-none">
                    <option value="all">Mọi loại hình</option>
                    {SITE_TYPES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <input aria-label="Tìm bãi xe trong tỉnh/thành" value={lotSearch} onChange={(e) => setLotSearch(e.target.value)} placeholder="Tìm bãi..." className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
                </label>
              </div>
              {provinceLots.length ? (
                <div className="max-h-[min(68vh,680px)] divide-y divide-border overflow-y-auto">
                  {provinceLots.map((lot) => (
                    <article key={lot.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] sm:items-center">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-sm font-bold text-foreground">{lot.name}</h3>
                          {String(lot.name).startsWith("SIM-LOT-") && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-700">Mô phỏng</span>}
                        </div>
                        <p className="mt-1 truncate text-xs text-muted-foreground">{lot.address || `Địa chỉ mô phỏng · ${selectedProvince}`}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{lot.partnerName || "Chưa gán đối tác"}</p>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span>{SITE_TYPE_LABEL[lot.siteType] || "Chưa phân loại"}</span>
                        <span>{Number(lot.capacity || 0).toLocaleString("vi-VN")} chỗ</span>
                      </div>
                      <span className="w-fit rounded-full bg-secondary px-2.5 py-1 text-[11px] font-semibold text-foreground">{lot.status}</span>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="p-10 text-center text-sm text-muted-foreground">Không có bãi xe phù hợp tại {selectedProvince}.</div>
              )}
            </> : (
              <div className="flex min-h-[480px] flex-col items-center justify-center p-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><MapPin className="h-5 w-5" /></div>
                <h2 className="mt-4 font-bold text-foreground">Chọn tỉnh/thành phố</h2>
                <p className="mt-1 max-w-sm text-sm text-muted-foreground">Danh sách bãi xe sẽ hiển thị tại đây theo tỉnh/thành đã chọn.</p>
              </div>
            )}
          </section>
        </div>
      ) : view === "site-types" ? (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(250px,300px)_minmax(0,1fr)]">
          <aside className="overflow-hidden rounded-2xl border border-border bg-card" aria-label="Danh sách loại hình bãi xe">
            <div className="border-b border-border p-4">
              <h2 className="font-bold text-foreground">Loại hình bãi xe</h2>
              <p className="mt-1 text-xs text-muted-foreground">Chọn loại hình để lọc danh sách bãi</p>
              <p className="mt-2 text-xs font-semibold text-primary">{lots.length.toLocaleString("vi-VN")} bãi toàn quốc</p>
            </div>
            <nav className="max-h-[min(68vh,680px)] min-h-[360px] overflow-y-auto overscroll-contain p-2" aria-label="Chọn loại hình">
              <div className="space-y-1">
                {SITE_TYPES.map(({ value, label }) => {
                  const count = lots.filter((lot) => lot.siteType === value).length;
                  const selected = selectedSiteType === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => { setSelectedSiteType(value); setLotSearch(""); }}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition ${selected ? "border-primary bg-primary/10 ring-1 ring-primary/20" : "border-transparent hover:border-border hover:bg-secondary/50"}`}
                    >
                      <span className={`min-w-0 truncate text-sm font-semibold ${selected ? "text-primary" : "text-foreground"}`}>{label}</span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${selected ? "bg-primary/10 text-primary" : "bg-secondary text-muted-foreground"}`}>{count}</span>
                    </button>
                  );
                })}
              </div>
            </nav>
          </aside>

          <section className="min-h-[480px] overflow-hidden rounded-2xl border border-border bg-card">
            {selectedSiteType ? <>
              <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">Danh mục site type</p>
                  <h2 className="mt-1 truncate text-lg font-bold text-foreground">Bãi xe · {SITE_TYPE_LABEL[selectedSiteType]}</h2>
                  <p className="mt-1 text-xs text-muted-foreground">{siteTypeLots.length.toLocaleString("vi-VN")} bãi phù hợp</p>
                </div>
                <label className="flex w-full items-center gap-2 rounded-xl border border-border bg-background px-3 py-2 sm:max-w-md">
                  <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <select aria-label="Lọc theo tỉnh/thành" value={siteTypeProvinceFilter} onChange={(e) => setSiteTypeProvinceFilter(e.target.value)} className="max-w-40 bg-transparent text-xs outline-none">
                    <option value="all">Toàn quốc</option>
                    {PROVINCES.map((province) => <option key={province} value={province}>{province}</option>)}
                  </select>
                  <input aria-label="Tìm bãi xe theo loại hình" value={lotSearch} onChange={(e) => setLotSearch(e.target.value)} placeholder="Tìm bãi..." className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
                </label>
              </div>
              {siteTypeLots.length ? (
                <div className="max-h-[min(68vh,680px)] divide-y divide-border overflow-y-auto">
                  {siteTypeLots.map((lot) => (
                    <article key={lot.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] sm:items-center">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-sm font-bold text-foreground">{lot.name}</h3>
                          {String(lot.name).startsWith("SIM-LOT-") && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-700">Mô phỏng</span>}
                        </div>
                        <p className="mt-1 truncate text-xs text-muted-foreground">{lot.address || `Địa chỉ mô phỏng · ${lot.city}`}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{lot.partnerName || "Chưa gán đối tác"} · {LEGACY_PROVINCES[lot.city] ?? lot.city}</p>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span>{SITE_TYPE_LABEL[lot.siteType] || "Chưa phân loại"}</span>
                        <span>{Number(lot.capacity || 0).toLocaleString("vi-VN")} chỗ</span>
                      </div>
                      <span className="w-fit rounded-full bg-secondary px-2.5 py-1 text-[11px] font-semibold text-foreground">{lot.status}</span>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="p-10 text-center text-sm text-muted-foreground">Chưa có bãi xe phù hợp với loại hình và bộ lọc đã chọn.</div>
              )}
            </> : (
              <div className="flex min-h-[480px] flex-col items-center justify-center p-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Building className="h-5 w-5" /></div>
                <h2 className="mt-4 font-bold text-foreground">Chọn loại hình bãi xe</h2>
                <p className="mt-1 max-w-sm text-sm text-muted-foreground">Danh sách bãi xe sẽ hiển thị ở đây khi chọn loại hình.</p>
              </div>
            )}
          </section>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "Tổng Khu", value: zones.length, icon: Layers, color: "text-primary", bg: "bg-primary/10 border-primary/20" },
                { label: "Tổng Sức Chứa", value: zones.reduce((s, z) => s + z.capacity, 0), icon: Building, color: "text-blue-400", bg: "bg-blue-500/10 border-blue-500/20" },
                { label: "Ô Tô", value: zones.reduce((s, z) => s + z.carCapacity, 0), icon: Car, color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/20" },
                { label: "Xe Máy", value: zones.reduce((s, z) => s + z.motorbikeCapacity, 0), icon: Bike, color: "text-amber-400", bg: "bg-amber-500/10 border-amber-500/20" },
              ].map(s => (
                <motion.div key={s.label} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className={`rounded-2xl border p-4 ${s.bg}`}>
                  <div className="mb-2 flex items-center justify-between"><span className="text-xs text-muted-foreground">{s.label}</span><s.icon className={`h-4 w-4 ${s.color}`} /></div>
                  <div className={`text-3xl font-black ${s.color}`}>{s.value}</div>
                </motion.div>
              ))}
            </div>
            <button onClick={() => setShowAdd(true)} className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white transition-all hover:bg-primary/90">
              <Plus className="h-4 w-4" />Thêm Khu
            </button>
          </div>

          <div className="flex gap-2 flex-wrap">
            <button onClick={() => setFilterLotId("all")} className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-all border ${filterLotId === "all" ? "bg-primary text-white border-primary" : "bg-secondary border-border text-muted-foreground hover:text-foreground"}`}>Tất Cả Bãi</button>
            {lots.map(l => (
              <button key={l.id} onClick={() => setFilterLotId(String(l.id))} className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-all border ${filterLotId === String(l.id) ? "bg-primary text-white border-primary" : "bg-secondary border-border text-muted-foreground hover:text-foreground"}`}>{l.name}</button>
            ))}
          </div>

      {/* Grouped by lot */}
      <div className="space-y-4">
        {lots.filter(l => filterLotId === "all" || String(l.id) === filterLotId).map(lot => {
          const lotZones = zones.filter(z => z.lotId === lot.id);
          if (filterLotId !== "all" && lotZones.length === 0) return null;
          return (
            <div key={lot.id} className="rounded-2xl border border-border bg-card overflow-hidden">
              <div className="px-5 py-3 border-b border-border bg-secondary/30 flex items-center gap-3">
                <MapPin className="w-4 h-4 text-primary" />
                <span className="font-bold text-foreground text-sm">{lot.name}</span>
                <span className="text-xs text-muted-foreground">({lot.address}, {lot.city})</span>
                <span className="ml-auto text-xs text-muted-foreground">{lotZones.length} khu</span>
              </div>
              {lotZones.length === 0 ? (
                <div className="py-8 text-center text-muted-foreground text-sm">Chưa có khu nào. <button className="text-primary hover:underline" onClick={() => { setShowAdd(true); setForm(p => ({ ...p, lotId: String(lot.id) })); }}>Thêm khu đầu tiên</button></div>
              ) : (
                <div className="divide-y divide-border">
                  {lotZones.map((zone, idx) => {
                    const typeInfo = ZONE_TYPE_LABEL[zone.zoneType] || { label: zone.zoneType, color: "text-muted-foreground" };
                    return (
                      <motion.div key={zone.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: idx * 0.05 }}
                        className="flex items-center gap-4 px-5 py-4 hover:bg-secondary/20 transition-all">
                        <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
                          <Layers className="w-4 h-4 text-primary" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-foreground text-sm">{zone.name}</span>
                            <span className={`text-[10px] font-bold ${typeInfo.color}`}>({typeInfo.label})</span>
                          </div>
                          <div className="text-xs text-muted-foreground mt-0.5">Tầng {zone.floor}</div>
                        </div>
                        <div className="flex items-center gap-6 text-center shrink-0">
                          <div><div className="text-sm font-black text-foreground">{zone.carCapacity}</div><div className="text-[9px] text-muted-foreground uppercase">Ô Tô</div></div>
                          <div><div className="text-sm font-black text-foreground">{zone.motorbikeCapacity}</div><div className="text-[9px] text-muted-foreground uppercase">Xe Máy</div></div>
                          <div><div className="text-sm font-black text-primary">{zone.capacity}</div><div className="text-[9px] text-muted-foreground uppercase">Tổng</div></div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button onClick={() => startEdit(zone)} className="w-8 h-8 rounded-lg bg-secondary hover:bg-primary/20 hover:text-primary flex items-center justify-center text-muted-foreground transition-all"><Edit2 className="w-3.5 h-3.5" /></button>
                          <button onClick={() => handleDelete(zone.id)} className="w-8 h-8 rounded-lg bg-secondary hover:bg-red-500/20 hover:text-red-400 flex items-center justify-center text-muted-foreground transition-all"><Trash2 className="w-3.5 h-3.5" /></button>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
        </>
      )}

      <AnimatePresence>{activeModal && <FormModal />}</AnimatePresence>
    </div>
  );
}
