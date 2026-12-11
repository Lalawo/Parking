import { Fragment, useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { autoRefreshAllowed } from "@/lib/auto-refresh";
import { useAuthStore } from "@/store/auth-store";
import { Button } from "@/components/ui/button";
import {
  ArrowDownToLine, BarChart3, CalendarDays, CarFront, ChevronDown, ChevronRight, Clock3, Database, Filter, Layers3,
  MapPin, RefreshCw, Search, ShieldCheck, Ticket, Users, Wallet, X,
} from "lucide-react";

// ---------------------------------------------------------------------------------------------------
// Types returned by GET /api/parking-360-export/analytics
// ---------------------------------------------------------------------------------------------------
type Segment = "monthly" | "visitor";
type CubeRow = {
  month: string; partnerId: number; city: string; lotType: string; laneMode: string; lotId: number; zone: string; vehicleType: string; segment: Segment; paymentMethod: string;
  entries: number; exits: number; active: number; fee: number; paid: number; durationSum: number; durationCount: number;
};
type LotRow = {
  id: number; name: string; siteCode: string | null; city: string; partnerId: number; partnerName: string; capacity: number;
  lotType: string; laneMode: string; modelCode: string | null; parkingMode: string | null;
  entries: number; exits: number; active: number; uniqueVehicles: number; monthlyEntries: number; visitorEntries: number;
  paid: number; avgMinutes: number | null; passesActive: number; passesExpiring: number; passesExpired: number; passValue: number; turnover: number | null;
};
type VehicleRow = {
  plateKey: string; plateNumber: string; vehicleType: string; customerId: number | null; brand: string | null; color: string | null;
  segment: Segment; activePass: string | null; lots: number; lotNames: string; entries: number; monthlyEntries: number; visitorEntries: number;
  totalMinutes: number; paid: number; firstEntry: string; lastEntry: string;
};
type PassState = "active" | "expiring" | "expired" | "scheduled" | "cancelled";
type PassRow = {
  id: number; ticketNumber: string; lotId: number; lotName: string; siteCode: string; partnerName: string; plateNumber: string; vehicleType: string;
  customerId: number | null; parkingUserType: string | null; apartmentCode: string | null; department: string | null; monthlyFee: string | null;
  startsAt: string | null; expiresAt: string | null; state: PassState; paymentStatus: string; entriesInPeriod: number; lastEntry: string | null;
};
type TrendRow = { month: string; entries: number; exits: number; monthlyEntries: number; visitorEntries: number; uniqueVehicles: number; paid: number; passValue: number; passesValid: number };
type Analytics = {
  filters: { from: string; to: string; partnerId: number | null; lotId: number | null };
  options: { partners: Array<{ id: number; name: string }>; lots: Array<{ id: number; name: string; partnerId: number; siteCode: string | null }> };
  truncated: boolean;
  months: string[];
  totals: {
    partners: number; lots: number; entries: number; exits: number; active: number; uniqueVehicles: number; monthlyEntries: number; visitorEntries: number;
    paid: number; avgMinutes: number | null; passesActive: number; passesExpiring: number; passesExpired: number; passValue: number;
  };
  trend: TrendRow[]; lots: LotRow[]; cube: CubeRow[]; heatmap: number[][];
  vehicles: VehicleRow[]; vehicleCount: number; passes: PassRow[]; passCount: number;
};
type PortalAccess = { role: string; canView: boolean; canDownload: boolean; updatedAt?: string | null };

// ---------------------------------------------------------------------------------------------------
// Labels & formatting
// ---------------------------------------------------------------------------------------------------
const api = `${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-360-export`;
const roleLabels: Record<string, string> = {
  super_admin: "Super Admin", partner_admin: "Partner Admin", lot_admin: "Site Admin", staff: "Local Operator", technical_admin: "Local Admin & Setup",
};
const VEHICLE: Record<string, string> = { motorbike: "Xe máy", car: "Ô tô", truck: "Xe tải", bus: "Xe khách", bicycle: "Xe đạp" };
const SEGMENT: Record<Segment, string> = { monthly: "Vé tháng", visitor: "Vãng lai" };
const PAYMENT: Record<string, string> = { cash: "Tiền mặt", qr: "QR", card: "Thẻ", wallet: "Ví điện tử", monthly_pass: "Vé tháng", pending: "Chưa thanh toán", unknown: "Không rõ" };
const PASS_STATE: Record<PassState, { label: string; tone: string }> = {
  active: { label: "Còn hiệu lực", tone: "bg-[#e6f2ee] text-[#1d5f52]" },
  expiring: { label: "Sắp hết hạn", tone: "bg-[#fdf0dc] text-[#8a5a12]" },
  expired: { label: "Hết hạn", tone: "bg-[#f9e3e3] text-[#9b2c2c]" },
  scheduled: { label: "Chưa bắt đầu", tone: "bg-[#e8eef8] text-[#38598a]" },
  cancelled: { label: "Đã hủy/tạm ngưng", tone: "bg-[#eceeed] text-[#55605b]" },
};
const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
// Categorical slots 1–2 of the validated reference palette: identity of the two customer segments.
const SERIES = { monthly: "#257de0", visitor: "#f47230" };
// Sequential blue ramp (light → dark) for the peak-hour heatmap.
const RAMP = ["#f4f8fd", "#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];

const nf = new Intl.NumberFormat("vi-VN");
const fmt = (value: number | null | undefined) => value === null || value === undefined ? "–" : nf.format(Math.round(value));
const money = (value: number) => value >= 1_000_000_000 ? `${(value / 1_000_000_000).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} tỷ`
  : value >= 1_000_000 ? `${(value / 1_000_000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tr` : nf.format(Math.round(value));
const monthLabel = (month: string) => `T${Number(month.slice(5, 7))}/${month.slice(2, 4)}`;
const dateLabel = (value: string | null) => value ? new Date(value.length === 10 ? `${value}T00:00:00+07:00` : value).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "–";
const pct = (part: number, whole: number) => whole ? `${((part / whole) * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%` : "–";

const vnToday = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const monthsAgoStart = (months: number) => {
  const [year, month] = vnToday().split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 - months, 1)).toISOString().slice(0, 10);
};
const PRESETS = [
  { label: "Tháng này", from: () => monthsAgoStart(0) },
  { label: "3 tháng", from: () => monthsAgoStart(2) },
  { label: "6 tháng", from: () => monthsAgoStart(5) },
  { label: "12 tháng", from: () => monthsAgoStart(11) },
];

// ---------------------------------------------------------------------------------------------------
// Pivot model over the cube
// ---------------------------------------------------------------------------------------------------
type Dim = "partnerId" | "city" | "lotType" | "laneMode" | "lotId" | "zone" | "vehicleType" | "segment" | "paymentMethod" | "month";
type Measure = "entries" | "exits" | "active" | "paid" | "fee" | "avgMinutes";
const DIMS: Array<{ key: Dim; label: string }> = [
  { key: "partnerId", label: "Đối tác" }, { key: "city", label: "Tỉnh/TP" }, { key: "lotType", label: "Loại bãi (Parking lot type)" },
  { key: "laneMode", label: "Loại lane (Lane type)" }, { key: "lotId", label: "Trạm (Bãi xe)" },
  { key: "zone", label: "Phân khu" }, { key: "vehicleType", label: "Loại xe" }, { key: "segment", label: "Nhóm khách" },
  { key: "paymentMethod", label: "Thanh toán" }, { key: "month", label: "Tháng" },
];
const MEASURES: Array<{ key: Measure; label: string; money?: boolean }> = [
  { key: "entries", label: "Lượt vào" }, { key: "exits", label: "Lượt ra" }, { key: "active", label: "Đang gửi" },
  { key: "paid", label: "Đã thu (VND)", money: true }, { key: "fee", label: "Phí ghi nhận (VND)", money: true }, { key: "avgMinutes", label: "TB phút/lượt" },
];
const DRILL_PATH: Dim[] = ["partnerId", "lotId", "zone", "vehicleType", "segment"];
type Agg = { entries: number; exits: number; active: number; paid: number; fee: number; durationSum: number; durationCount: number };
const emptyAgg = (): Agg => ({ entries: 0, exits: 0, active: 0, paid: 0, fee: 0, durationSum: 0, durationCount: 0 });
const addAgg = (agg: Agg, row: CubeRow) => {
  agg.entries += row.entries; agg.exits += row.exits; agg.active += row.active; agg.paid += row.paid; agg.fee += row.fee;
  agg.durationSum += row.durationSum; agg.durationCount += row.durationCount;
};
const measureOf = (agg: Agg | undefined, measure: Measure) => {
  if (!agg) return null;
  if (measure === "avgMinutes") return agg.durationCount ? agg.durationSum / agg.durationCount : null;
  return agg[measure];
};

// ---------------------------------------------------------------------------------------------------
// Small presentational pieces
// ---------------------------------------------------------------------------------------------------
const panel = "rounded-xl border border-[#dfe6e2] bg-[#fffefa]";
function Kpi({ icon: Icon, label, value, hint }: { icon: typeof Users; label: string; value: string; hint?: string }) {
  return <div className={`${panel} p-4`}>
    <div className="flex items-center gap-2 text-xs font-medium text-[#5f6b66]"><Icon className="h-4 w-4 text-[#1f6f63]"/>{label}</div>
    <div className="mt-2 text-2xl font-bold tracking-tight text-[#191919]">{value}</div>
    {hint && <div className="mt-1 text-xs text-[#75827d]">{hint}</div>}
  </div>;
}
function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-lg border border-dashed border-[#d8e0dc] bg-[#f7f9f7] px-4 py-8 text-center text-sm text-[#75827d]">{children}</div>;
}
const select = "mt-1 block h-9 w-full rounded-md border border-[#d8e0dc] bg-white px-2 text-sm";
const th = "whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-[#55605b]";
const td = "whitespace-nowrap px-3 py-2 tabular-nums";

// ---------------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------------
type Tab = "overview" | "pivot" | "sites" | "vehicles" | "passes" | "peak" | "access";

export default function Parking360Export() {
  const token = useAuthStore((state) => state.token);
  const role = useAuthStore((state) => state.user?.role);
  const isSuper = role === "super_admin";
  const [myAccess, setMyAccess] = useState({ canView: isSuper, canDownload: isSuper });
  const [from, setFrom] = useState(() => monthsAgoStart(5));
  const [to, setTo] = useState(vnToday);
  const [partnerId, setPartnerId] = useState("");
  const [lotId, setLotId] = useState("");
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<"" | "bi" | "raw">("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [tab, setTab] = useState<Tab>("overview");

  // Portal access for non-super-admin roles follows the Super Admin's switches live.
  useEffect(() => {
    if (!token || isSuper) return;
    let active = true;
    let latest = 0;
    const refresh = async () => {
      const id = ++latest;
      try {
        const response = await fetch(`${api}/me-access`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (active && id === latest) setMyAccess({ canView: result?.canView === true, canDownload: result?.canView === true && result?.canDownload === true });
      } catch {
        if (active && id === latest) { setMyAccess({ canView: false, canDownload: false }); setData(null); }
      }
    };
    const onChanged = () => { void refresh(); };
    const onStorage = (event: StorageEvent) => { if (event.key === "parkos:portal-access-updated") onChanged(); };
    const onFocus = () => { if (autoRefreshAllowed()) onChanged(); };
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("parkos-portal-access") : null;
    channel?.addEventListener("message", onChanged);
    window.addEventListener("parkos:portal-access-changed", onChanged);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    const poll = window.setInterval(onFocus, 15_000);
    void refresh();
    return () => {
      active = false; window.clearInterval(poll); channel?.close();
      window.removeEventListener("parkos:portal-access-changed", onChanged);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
    };
  }, [token, isSuper]);

  const params = () => {
    const search = new URLSearchParams({ from, to });
    if (partnerId) search.set("partnerId", partnerId);
    if (lotId) search.set("lotId", lotId);
    return search;
  };
  const load = async () => {
    if (!token || !myAccess.canView) return;
    setLoading(true); setError("");
    try {
      const response = await fetch(`${api}/analytics?${params()}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không tải được dữ liệu phân tích.");
      setData(body as Analytics);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không tải được dữ liệu phân tích."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [token, myAccess.canView, from, to, partnerId, lotId]);

  const download = async (kind: "bi" | "raw") => {
    setBusy(kind); setError(""); setMessage("");
    try {
      let url: string;
      if (kind === "bi") url = `${api}/bi-download?${params()}`;
      else {
        const search = new URLSearchParams();
        search.set("start", new Date(`${from}T00:00:00+07:00`).toISOString());
        search.set("end", new Date(`${to}T23:59:59+07:00`).toISOString());
        if (partnerId) search.set("partnerId", partnerId);
        if (lotId) search.set("lotId", lotId);
        url = `${api}/download?${search}`;
      }
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? "Không tải được tệp Excel.");
      }
      const href = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = href;
      link.download = kind === "bi" ? `ParkOS-Bao-cao-360_${from}_${to}.xlsx` : "ParkOS-Parking-360-du-lieu-goc.xlsx";
      link.click();
      URL.revokeObjectURL(href);
      setMessage(kind === "bi" ? "Đã tạo tệp Excel báo cáo 360 (11 sheet, gồm dữ liệu gốc). Lịch sử xuất đã được lưu." : "Đã tạo tệp dữ liệu gốc (16 sheet).");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Lỗi xuất Excel."); }
    finally { setBusy(""); }
  };

  if (!isSuper && !myAccess.canView) {
    return <main className="mx-auto max-w-4xl p-5 sm:p-8" data-testid="parking-360-export">
      <section className={`${panel} p-6 text-sm`}>Báo cáo dữ liệu 360° chưa được bật quyền xem cho portal này. Liên hệ Super Admin nếu cần truy cập.</section>
    </main>;
  }

  const lotOptions = (data?.options.lots ?? []).filter((lot) => !partnerId || String(lot.partnerId) === partnerId);
  const tabs: Array<{ key: Tab; label: string; icon: typeof Users }> = [
    { key: "overview", label: "Tổng quan", icon: BarChart3 },
    { key: "pivot", label: "Phân tích đa chiều", icon: Layers3 },
    { key: "sites", label: "Site - Bãi xe", icon: MapPin },
    { key: "vehicles", label: "Khách hàng - Xe", icon: CarFront },
    { key: "passes", label: "Vé tháng", icon: Ticket },
    { key: "peak", label: "Giờ cao điểm", icon: Clock3 },
    ...(isSuper ? [{ key: "access" as Tab, label: "Quyền portal", icon: ShieldCheck }] : []),
  ];

  return <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6" data-testid="parking-360-export">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[.16em] text-[#1f6f63]"><Database className="h-4 w-4"/>ParkOS · Dữ liệu 360° · BI</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Báo cáo dữ liệu 360°</h1>
        <p className="mt-1 max-w-3xl text-sm text-[#5f6b66]">Phân tích đa chiều: đối tác → site/bãi xe → phân khu → khách hàng/xe → lượt ra vào, vé tháng. Excel xuất kèm dữ liệu gốc (raw) của mọi lượt ra/vào, giao dịch và danh mục site – làn, đủ trường đối tác, site, loại bãi, lane type, parking model, làn vào/ra. Trạm là bãi xe.</p>
      </div>
      {(isSuper || myAccess.canDownload) ? <div className="flex flex-wrap gap-2">
        <Button onClick={() => void download("bi")} disabled={!!busy || loading} className="gap-2" data-testid="button-export-bi">
          <ArrowDownToLine className="h-4 w-4"/>{busy === "bi" ? "Đang tạo…" : "Xuất Excel báo cáo 360"}
        </Button>
        {isSuper && <Button variant="outline" onClick={() => void download("raw")} disabled={!!busy || loading} className="gap-2">
          <Database className="h-4 w-4"/>{busy === "raw" ? "Đang tạo…" : "Dữ liệu gốc (16 sheet)"}
        </Button>}
      </div> : <span className="text-sm text-[#75827d]">Portal này chỉ được xem, chưa được phép tải Excel.</span>}
    </header>

    <section className={`${panel} flex flex-wrap items-end gap-3 p-4`} aria-label="Bộ lọc">
      <div className="flex items-center gap-2 self-center text-sm font-semibold text-[#55605b]"><Filter className="h-4 w-4"/>Bộ lọc</div>
      {(data?.options.partners.length ?? 0) > 1 && <label className="w-52 text-xs font-medium text-[#55605b]">Đối tác
        <select value={partnerId} onChange={(event) => { setPartnerId(event.target.value); setLotId(""); }} className={select}>
          <option value="">Tất cả đối tác</option>{data!.options.partners.map((partner) => <option key={partner.id} value={partner.id}>{partner.name}</option>)}
        </select></label>}
      <label className="w-56 text-xs font-medium text-[#55605b]">Trạm (Bãi xe)
        <select value={lotId} onChange={(event) => setLotId(event.target.value)} className={select}>
          <option value="">Tất cả bãi được phép</option>{lotOptions.map((lot) => <option key={lot.id} value={lot.id}>{lot.siteCode ? `${lot.siteCode} · ` : ""}{lot.name}</option>)}
        </select></label>
      <label className="text-xs font-medium text-[#55605b]">Từ ngày<input type="date" value={from} max={to} onChange={(event) => event.target.value && setFrom(event.target.value)} className={select}/></label>
      <label className="text-xs font-medium text-[#55605b]">Đến ngày<input type="date" value={to} min={from} onChange={(event) => event.target.value && setTo(event.target.value)} className={select}/></label>
      <div className="flex flex-wrap gap-1">
        {PRESETS.map((preset) => {
          const presetFrom = preset.from();
          const activePreset = from === presetFrom && to === vnToday();
          return <button key={preset.label} type="button" onClick={() => { setFrom(presetFrom); setTo(vnToday()); }}
            className={`h-9 rounded-md border px-3 text-xs font-medium ${activePreset ? "border-[#1f6f63] bg-[#e6f2ee] text-[#1d5f52]" : "border-[#d8e0dc] bg-white text-[#55605b]"}`}>{preset.label}</button>;
        })}
      </div>
      <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading} className="ml-auto gap-2"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}/>Làm mới</Button>
    </section>

    <div role={error ? "alert" : "status"} className="text-sm">
      {error && <span className="text-[#b42318]">{error}</span>}
      {!error && message && <span className="text-[#1d5f52]">{message}</span>}
      {data?.truncated && <span className="ml-2 text-[#8a5a12]">Dữ liệu vượt 100.000 lượt: đang hiển thị các lượt gần nhất. Thu hẹp kỳ hoặc chọn từng bãi để xem đủ.</span>}
    </div>

    {data && <>
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" aria-label="Chỉ số chính">
        <Kpi icon={MapPin} label="Site / bãi xe" value={fmt(data.totals.lots)} hint={`${fmt(data.totals.partners)} đối tác`}/>
        <Kpi icon={CarFront} label="Lượt xe vào" value={fmt(data.totals.entries)} hint={`${fmt(data.totals.active)} xe đang trong bãi`}/>
        <Kpi icon={Users} label="Xe khác nhau" value={fmt(data.totals.uniqueVehicles)} hint="Theo biển số"/>
        <Kpi icon={Ticket} label="Tỷ lệ vé tháng" value={pct(data.totals.monthlyEntries, data.totals.entries)} hint={`${fmt(data.totals.monthlyEntries)} lượt vé tháng`}/>
        <Kpi icon={Wallet} label="Đã thu lượt gửi" value={money(data.totals.paid)} hint="VND, giao dịch thành công"/>
        <Kpi icon={CalendarDays} label="Giá trị vé tháng" value={money(data.totals.passValue)} hint={`${fmt(data.totals.passesActive)} vé hiệu lực · ${fmt(data.totals.passesExpiring)} sắp hết hạn`}/>
        <Kpi icon={Clock3} label="TB thời gian gửi" value={data.totals.avgMinutes === null ? "–" : `${fmt(data.totals.avgMinutes)} phút`}/>
      </section>

      <nav className="flex gap-1 overflow-x-auto border-b border-[#dfe6e2]" role="tablist">
        {tabs.map(({ key, label, icon: Icon }) => <button key={key} role="tab" aria-selected={tab === key} type="button" onClick={() => setTab(key)}
          className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium ${tab === key ? "border-[#1f6f63] text-[#1d5f52]" : "border-transparent text-[#5f6b66] hover:text-[#191919]"}`}>
          <Icon className="h-4 w-4"/>{label}</button>)}
      </nav>

      {tab === "overview" && <Overview data={data}/>}
      {tab === "pivot" && <Pivot data={data}/>}
      {tab === "sites" && <Sites data={data}/>}
      {tab === "vehicles" && <Vehicles data={data}/>}
      {tab === "passes" && <Passes data={data}/>}
      {tab === "peak" && <Peak data={data}/>}
    </>}
    {!data && loading && <Empty>Đang tải dữ liệu phân tích…</Empty>}
    {isSuper && tab === "access" && <AccessPanel token={token}/>}
  </main>;
}

// ---------------------------------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------------------------------
function Overview({ data }: { data: Analytics }) {
  const trend = data.trend.map((row) => ({ ...row, label: monthLabel(row.month), revenue: row.paid + row.passValue }));
  const ranking = [...data.lots].sort((a, b) => b.entries - a.entries).slice(0, 10);
  const maxEntries = Math.max(1, ...ranking.map((lot) => lot.entries));
  return <div className="grid gap-4 lg:grid-cols-5">
    <article className={`${panel} p-4 lg:col-span-3`}>
      <h2 className="font-semibold">Lượt xe vào theo tháng</h2>
      <p className="text-xs text-[#75827d]">Chia theo nhóm khách: vé tháng và vãng lai</p>
      <div className="mt-3 h-64">
        {data.totals.entries ? <ResponsiveContainer width="100%" height="100%">
          <BarChart data={trend} barCategoryGap="30%">
            <CartesianGrid vertical={false} stroke="#eef1ef"/>
            <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={12} stroke="#666"/>
            <YAxis tickLine={false} axisLine={false} fontSize={12} stroke="#666" tickFormatter={(value) => nf.format(value)} width={48}/>
            <Tooltip formatter={(value: number, name: string) => [nf.format(value), name]} cursor={{ fill: "#f2f5f3" }}/>
            <Legend iconType="square" wrapperStyle={{ fontSize: 12 }}/>
            <Bar dataKey="monthlyEntries" name="Vé tháng" stackId="a" fill={SERIES.monthly} stroke="#fffefa" strokeWidth={1}/>
            <Bar dataKey="visitorEntries" name="Vãng lai" stackId="a" fill={SERIES.visitor} stroke="#fffefa" strokeWidth={1} radius={[4, 4, 0, 0]}/>
          </BarChart>
        </ResponsiveContainer> : <Empty>Chưa có lượt xe trong kỳ.</Empty>}
      </div>
    </article>
    <article className={`${panel} p-4 lg:col-span-2`}>
      <h2 className="font-semibold">Bãi xe nhiều lượt nhất</h2>
      <p className="text-xs text-[#75827d]">Top 10 theo lượt vào trong kỳ</p>
      <ul className="mt-3 space-y-2">
        {ranking.map((lot) => <li key={lot.id} className="text-sm">
          <div className="flex justify-between gap-2"><span className="truncate">{lot.name}</span><span className="tabular-nums text-[#55605b]">{fmt(lot.entries)}</span></div>
          <div className="mt-1 h-2 rounded bg-[#eef1ef]"><div className="h-2 rounded bg-[#257de0]" style={{ width: `${(lot.entries / maxEntries) * 100}%` }}/></div>
        </li>)}
        {!ranking.length && <Empty>Không có bãi trong phạm vi.</Empty>}
      </ul>
    </article>
    <article className={`${panel} overflow-x-auto lg:col-span-5`}>
      <div className="p-4 pb-2"><h2 className="font-semibold">Doanh thu & khách theo tháng</h2><p className="text-xs text-[#75827d]">Đã thu lượt gửi + giá trị vé tháng hiệu lực trong tháng (VND)</p></div>
      <table className="w-full text-sm">
        <thead className="bg-[#f5f7f5]"><tr>{["Tháng", "Lượt vào", "Lượt ra", "Vé tháng", "Vãng lai", "Xe khác nhau", "Đã thu lượt", "Vé tháng hiệu lực", "Giá trị vé tháng", "Tổng doanh thu"].map((head) => <th key={head} className={th}>{head}</th>)}</tr></thead>
        <tbody className="divide-y divide-[#eef1ef]">
          {trend.map((row) => <tr key={row.month}>
            <td className={`${td} font-medium`}>{monthLabel(row.month)}</td><td className={td}>{fmt(row.entries)}</td><td className={td}>{fmt(row.exits)}</td>
            <td className={td}>{fmt(row.monthlyEntries)}</td><td className={td}>{fmt(row.visitorEntries)}</td><td className={td}>{fmt(row.uniqueVehicles)}</td>
            <td className={td}>{fmt(row.paid)}</td><td className={td}>{fmt(row.passesValid)}</td><td className={td}>{fmt(row.passValue)}</td><td className={`${td} font-semibold`}>{fmt(row.revenue)}</td>
          </tr>)}
        </tbody>
      </table>
    </article>
  </div>;
}

function Pivot({ data }: { data: Analytics }) {
  const [rowDim, setRowDim] = useState<Dim>("partnerId");
  const [colDim, setColDim] = useState<Dim | "">("segment");
  const [measure, setMeasure] = useState<Measure>("entries");
  const [filters, setFilters] = useState<Array<{ dim: Dim; value: string }>>([]);
  const lotById = useMemo(() => new Map(data.lots.map((lot) => [lot.id, lot])), [data.lots]);
  const partnerById = useMemo(() => new Map(data.options.partners.map((partner) => [partner.id, partner.name])), [data.options.partners]);
  const display = (dim: Dim, value: string) => {
    if (dim === "partnerId") return partnerById.get(Number(value)) ?? `Đối tác ${value}`;
    if (dim === "lotId") return lotById.get(Number(value))?.name ?? `Bãi ${value}`;
    if (dim === "vehicleType") return VEHICLE[value] ?? value;
    if (dim === "segment") return SEGMENT[value as Segment] ?? value;
    if (dim === "paymentMethod") return PAYMENT[value] ?? value;
    if (dim === "month") return monthLabel(value);
    return value;
  };
  const rows = useMemo(() => data.cube.filter((row) => filters.every((filter) => String(row[filter.dim]) === filter.value)), [data.cube, filters]);
  const pivot = useMemo(() => {
    const cells = new Map<string, Agg>();
    const rowTotals = new Map<string, Agg>();
    const colTotals = new Map<string, Agg>();
    const grand = emptyAgg();
    for (const row of rows) {
      const r = String(row[rowDim]);
      const c = colDim ? String(row[colDim]) : "";
      for (const [map, key] of [[cells, `${r}\u0001${c}`], [rowTotals, r], [colTotals, c]] as const) {
        let agg = map.get(key);
        if (!agg) { agg = emptyAgg(); map.set(key, agg); }
        addAgg(agg, row);
      }
      addAgg(grand, row);
    }
    const sortKeys = (keys: string[], dim: Dim | "") => dim === "month" ? keys.sort() : keys.sort((a, b) => (measureOf(dim === rowDim ? rowTotals.get(b) : colTotals.get(b), "entries") ?? 0) - (measureOf(dim === rowDim ? rowTotals.get(a) : colTotals.get(a), "entries") ?? 0));
    return { cells, rowTotals, colTotals, grand, rowKeys: sortKeys([...rowTotals.keys()], rowDim), colKeys: colDim ? sortKeys([...colTotals.keys()], colDim) : [] };
  }, [rows, rowDim, colDim]);
  const measureInfo = MEASURES.find((item) => item.key === measure)!;
  const show = (agg: Agg | undefined) => fmt(measureOf(agg, measure));
  const maxCell = Math.max(1, ...[...pivot.rowTotals.values()].map((agg) => measureOf(agg, measure) ?? 0));
  const drill = (value: string) => {
    const nextFilters = [...filters.filter((filter) => filter.dim !== rowDim), { dim: rowDim, value }];
    setFilters(nextFilters);
    const used = new Set(nextFilters.map((filter) => filter.dim));
    const next = DRILL_PATH.slice(DRILL_PATH.indexOf(rowDim) + 1).find((dim) => !used.has(dim) && dim !== colDim)
      ?? DIMS.map((dim) => dim.key).find((dim) => !used.has(dim) && dim !== colDim);
    if (next) setRowDim(next);
  };
  const usedDims = new Set(filters.map((filter) => filter.dim));

  return <article className={`${panel} space-y-4 p-4`}>
    <div className="flex flex-wrap items-end gap-3">
      <label className="w-44 text-xs font-medium text-[#55605b]">Hàng (Rows)
        <select value={rowDim} onChange={(event) => setRowDim(event.target.value as Dim)} className={select}>
          {DIMS.filter((dim) => dim.key !== colDim && !usedDims.has(dim.key)).map((dim) => <option key={dim.key} value={dim.key}>{dim.label}</option>)}
        </select></label>
      <label className="w-44 text-xs font-medium text-[#55605b]">Cột (Columns)
        <select value={colDim} onChange={(event) => setColDim(event.target.value as Dim | "")} className={select}>
          <option value="">(Không chia cột)</option>
          {DIMS.filter((dim) => dim.key !== rowDim).map((dim) => <option key={dim.key} value={dim.key}>{dim.label}</option>)}
        </select></label>
      <label className="w-44 text-xs font-medium text-[#55605b]">Chỉ số (Values)
        <select value={measure} onChange={(event) => setMeasure(event.target.value as Measure)} className={select}>
          {MEASURES.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select></label>
      <p className="text-xs text-[#75827d] sm:ml-auto sm:max-w-xs">Bấm vào một dòng để đi sâu: Đối tác → Trạm (bãi xe) → Phân khu → Loại xe → Nhóm khách.</p>
    </div>
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button type="button" onClick={() => { setFilters([]); setRowDim("partnerId"); }} className="font-medium text-[#1d5f52] hover:underline">Toàn bộ</button>
      {filters.map((filter, index) => <Fragment key={filter.dim}>
        <ChevronRight className="h-4 w-4 text-[#9aa5a0]"/>
        <span className="inline-flex items-center gap-1 rounded-full bg-[#e6f2ee] px-2 py-0.5 text-xs text-[#1d5f52]">
          <button type="button" className="hover:underline" onClick={() => { setFilters(filters.slice(0, index + 1)); }}>
            {DIMS.find((dim) => dim.key === filter.dim)?.label}: {display(filter.dim, filter.value)}</button>
          <button type="button" aria-label="Bỏ lọc" onClick={() => setFilters(filters.filter((item) => item.dim !== filter.dim))}><X className="h-3 w-3"/></button>
        </span>
      </Fragment>)}
    </div>
    {pivot.rowKeys.length ? <div className="overflow-x-auto rounded-lg border border-[#eef1ef]">
      <table className="w-full text-sm">
        <thead className="bg-[#f5f7f5]"><tr>
          <th className={th}>{DIMS.find((dim) => dim.key === rowDim)?.label}</th>
          {pivot.colKeys.map((key) => <th key={key} className={`${th} text-right`}>{display(colDim as Dim, key)}</th>)}
          <th className={`${th} text-right`}>Tổng · {measureInfo.label}</th>
        </tr></thead>
        <tbody className="divide-y divide-[#eef1ef]">
          {pivot.rowKeys.map((key) => {
            const total = measureOf(pivot.rowTotals.get(key), measure) ?? 0;
            return <tr key={key} className="cursor-pointer hover:bg-[#f7faf8]" onClick={() => drill(key)} title="Bấm để xem chi tiết">
              <td className="px-3 py-2 font-medium"><span className="inline-flex items-center gap-1"><ChevronRight className="h-3.5 w-3.5 text-[#9aa5a0]"/>{display(rowDim, key)}</span></td>
              {pivot.colKeys.map((col) => <td key={col} className={`${td} text-right`}>{show(pivot.cells.get(`${key}\u0001${col}`))}</td>)}
              <td className={`${td} text-right font-semibold`}>
                <div className="flex items-center justify-end gap-2">
                  {measure !== "avgMinutes" && <span className="hidden h-1.5 w-20 rounded bg-[#eef1ef] sm:block"><span className="block h-1.5 rounded bg-[#257de0]" style={{ width: `${Math.max(2, (total / maxCell) * 100)}%` }}/></span>}
                  {show(pivot.rowTotals.get(key))}
                </div>
              </td>
            </tr>;
          })}
          <tr className="bg-[#f5f7f5] font-semibold">
            <td className="px-3 py-2">Tổng cộng</td>
            {pivot.colKeys.map((col) => <td key={col} className={`${td} text-right`}>{show(pivot.colTotals.get(col))}</td>)}
            <td className={`${td} text-right`}>{show(pivot.grand)}</td>
          </tr>
        </tbody>
      </table>
    </div> : <Empty>Không có dữ liệu cho tổ hợp lọc này.</Empty>}
  </article>;
}

function Sites({ data }: { data: Analytics }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(data.lots.map((lot) => lot.partnerName)));
  const groups = useMemo(() => {
    const map = new Map<string, LotRow[]>();
    for (const lot of data.lots) map.set(lot.partnerName, [...(map.get(lot.partnerName) ?? []), lot]);
    return [...map.entries()];
  }, [data.lots]);
  const sum = (lots: LotRow[], key: keyof LotRow) => lots.reduce((total, lot) => total + Number(lot[key] ?? 0), 0);
  const heads = ["Trạm (Bãi xe)", "Tỉnh/TP", "Loại bãi", "Lane type", "Parking model", "Sức chứa", "Lượt vào", "Lượt ra", "Đang gửi", "Xe khác nhau", "% vé tháng", "Đã thu lượt", "Giá trị vé tháng", "TB phút", "Vòng quay", "Vé tháng hiệu lực", "Sắp hết hạn"];
  return <article className={`${panel} overflow-x-auto`}>
    <table className="w-full text-sm">
      <thead className="bg-[#f5f7f5]"><tr>{heads.map((head) => <th key={head} className={th}>{head}</th>)}</tr></thead>
      <tbody className="divide-y divide-[#eef1ef]">
        {groups.map(([partner, lots]) => {
          const isOpen = open.has(partner);
          return <Fragment key={partner}>
            <tr className="cursor-pointer bg-[#f9fbfa] font-semibold" onClick={() => setOpen((current) => { const next = new Set(current); if (next.has(partner)) next.delete(partner); else next.add(partner); return next; })}>
              <td className="min-w-[260px] whitespace-nowrap px-3 py-2"><span className="inline-flex items-center gap-1">{isOpen ? <ChevronDown className="h-4 w-4"/> : <ChevronRight className="h-4 w-4"/>}{partner} <span className="font-normal text-[#75827d]">· {lots.length} bãi</span></span></td>
              <td className={td}>{[...new Set(lots.map((lot) => lot.city))].join(", ")}</td><td className={td}/><td className={td}/><td className={td}/>
              <td className={td}>{fmt(sum(lots, "capacity"))}</td><td className={td}>{fmt(sum(lots, "entries"))}</td><td className={td}>{fmt(sum(lots, "exits"))}</td>
              <td className={td}>{fmt(sum(lots, "active"))}</td><td className={td}>–</td><td className={td}>{pct(sum(lots, "monthlyEntries"), sum(lots, "entries"))}</td>
              <td className={td}>{fmt(sum(lots, "paid"))}</td><td className={td}>{fmt(sum(lots, "passValue"))}</td><td className={td}>–</td><td className={td}>–</td>
              <td className={td}>{fmt(sum(lots, "passesActive"))}</td><td className={td}>{fmt(sum(lots, "passesExpiring"))}</td>
            </tr>
            {isOpen && lots.map((lot) => <tr key={lot.id}>
              <td className="min-w-[260px] whitespace-nowrap px-3 py-2 pl-9"><div className="font-medium">{lot.name}</div><div className="text-xs text-[#75827d]">{lot.siteCode ?? `#${lot.id}`}</div></td>
              <td className={td}>{lot.city}</td><td className={td}>{lot.lotType}</td><td className={td}>{lot.laneMode}</td><td className={td}>{lot.modelCode ?? lot.parkingMode ?? "–"}</td><td className={td}>{fmt(lot.capacity)}</td><td className={td}>{fmt(lot.entries)}</td><td className={td}>{fmt(lot.exits)}</td>
              <td className={td}>{fmt(lot.active)}</td><td className={td}>{fmt(lot.uniqueVehicles)}</td><td className={td}>{pct(lot.monthlyEntries, lot.entries)}</td>
              <td className={td}>{fmt(lot.paid)}</td><td className={td}>{fmt(lot.passValue)}</td><td className={td}>{fmt(lot.avgMinutes)}</td>
              <td className={td}>{lot.turnover === null ? "–" : lot.turnover.toLocaleString("vi-VN")}</td><td className={td}>{fmt(lot.passesActive)}</td><td className={td}>{fmt(lot.passesExpiring)}</td>
            </tr>)}
          </Fragment>;
        })}
      </tbody>
    </table>
    {!groups.length && <div className="p-4"><Empty>Không có bãi trong phạm vi.</Empty></div>}
  </article>;
}

function Vehicles({ data }: { data: Analytics }) {
  const [query, setQuery] = useState("");
  const [segment, setSegment] = useState<"" | Segment>("");
  const needle = query.toUpperCase().replace(/[^0-9A-Z]/g, "");
  const rows = data.vehicles.filter((row) => (!needle || row.plateKey.includes(needle)) && (!segment || row.segment === segment));
  return <article className={`${panel} overflow-x-auto`}>
    <div className="flex flex-wrap items-center gap-3 p-4">
      <label className="relative"><Search className="absolute left-2 top-2.5 h-4 w-4 text-[#9aa5a0]"/>
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tìm biển số" className="h-9 w-56 rounded-md border border-[#d8e0dc] bg-white pl-8 pr-2 text-sm"/></label>
      {(["", "monthly", "visitor"] as const).map((value) => <button key={value || "all"} type="button" onClick={() => setSegment(value)}
        className={`h-8 rounded-full border px-3 text-xs ${segment === value ? "border-[#1f6f63] bg-[#e6f2ee] text-[#1d5f52]" : "border-[#d8e0dc] text-[#55605b]"}`}>{value ? SEGMENT[value] : "Tất cả"}</button>)}
      <span className="text-xs text-[#75827d] sm:ml-auto">Hiển thị {fmt(Math.min(200, data.vehicleCount))} / {fmt(data.vehicleCount)} xe nhiều lượt nhất. Danh sách đầy đủ có trong Excel.</span>
    </div>
    <table className="w-full text-sm">
      <thead className="bg-[#f5f7f5]"><tr>{["Biển số", "Loại xe", "Mã KH", "Nhóm", "Vé tháng", "Số bãi", "Lượt vào", "Vé tháng / Vãng lai", "Tổng giờ gửi", "Đã thanh toán", "Lần đầu", "Gần nhất"].map((head) => <th key={head} className={th}>{head}</th>)}</tr></thead>
      <tbody className="divide-y divide-[#eef1ef]">
        {rows.map((row) => <tr key={row.plateKey}>
          <td className={`${td} font-semibold`}>{row.plateNumber}</td><td className={td}>{VEHICLE[row.vehicleType] ?? row.vehicleType}</td>
          <td className={td}>{row.customerId ?? "–"}</td>
          <td className={td}><span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: SERIES[row.segment] }}/>{SEGMENT[row.segment]}</span></td>
          <td className={td}>{row.activePass ?? "–"}</td><td className={td} title={row.lotNames}>{row.lots}</td><td className={td}>{fmt(row.entries)}</td>
          <td className={td}>{fmt(row.monthlyEntries)} / {fmt(row.visitorEntries)}</td><td className={td}>{fmt(row.totalMinutes / 60)}</td>
          <td className={td}>{fmt(row.paid)}</td><td className={td}>{dateLabel(row.firstEntry)}</td><td className={td}>{dateLabel(row.lastEntry)}</td>
        </tr>)}
      </tbody>
    </table>
    {!rows.length && <div className="p-4"><Empty>Không có xe phù hợp.</Empty></div>}
  </article>;
}

function Passes({ data }: { data: Analytics }) {
  const [state, setState] = useState<"" | PassState>("");
  const counts = useMemo(() => {
    const map = new Map<PassState, number>();
    for (const pass of data.passes) map.set(pass.state, (map.get(pass.state) ?? 0) + 1);
    return map;
  }, [data.passes]);
  const rows = data.passes.filter((pass) => !state || pass.state === state);
  return <article className={`${panel} overflow-x-auto`}>
    <div className="flex flex-wrap items-center gap-2 p-4">
      <button type="button" onClick={() => setState("")} className={`h-8 rounded-full border px-3 text-xs ${!state ? "border-[#1f6f63] bg-[#e6f2ee] text-[#1d5f52]" : "border-[#d8e0dc] text-[#55605b]"}`}>Tất cả · {fmt(data.passes.length)}</button>
      {(Object.keys(PASS_STATE) as PassState[]).map((key) => <button key={key} type="button" onClick={() => setState(key)}
        className={`h-8 rounded-full border px-3 text-xs ${state === key ? "border-[#1f6f63] bg-[#e6f2ee] text-[#1d5f52]" : "border-[#d8e0dc] text-[#55605b]"}`}>{PASS_STATE[key].label} · {fmt(counts.get(key) ?? 0)}</button>)}
      {data.passCount > data.passes.length && <span className="text-xs text-[#75827d] sm:ml-auto">Hiển thị {fmt(data.passes.length)} / {fmt(data.passCount)} vé. Đầy đủ trong Excel.</span>}
    </div>
    <table className="w-full text-sm">
      <thead className="bg-[#f5f7f5]"><tr>{["Bãi xe", "Số vé", "Biển số", "Loại xe", "Mã KH", "Căn hộ/Phòng ban", "Phí tháng", "Từ ngày", "Đến ngày", "Trạng thái", "Lượt vào trong kỳ", "Vào gần nhất"].map((head) => <th key={head} className={th}>{head}</th>)}</tr></thead>
      <tbody className="divide-y divide-[#eef1ef]">
        {rows.map((pass) => <tr key={pass.id}>
          <td className={td}><div>{pass.lotName}</div><div className="text-xs text-[#75827d]">{pass.partnerName}</div></td>
          <td className={`${td} font-medium`}>{pass.ticketNumber}</td><td className={td}>{pass.plateNumber}</td><td className={td}>{VEHICLE[pass.vehicleType] ?? pass.vehicleType}</td>
          <td className={td}>{pass.customerId ?? "–"}</td><td className={td}>{pass.apartmentCode ?? pass.department ?? "–"}</td>
          <td className={td}>{pass.monthlyFee === null ? "–" : fmt(Number(pass.monthlyFee))}</td><td className={td}>{dateLabel(pass.startsAt)}</td><td className={td}>{dateLabel(pass.expiresAt)}</td>
          <td className={td}><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PASS_STATE[pass.state].tone}`}>{PASS_STATE[pass.state].label}</span></td>
          <td className={td}>{fmt(pass.entriesInPeriod)}</td><td className={td}>{dateLabel(pass.lastEntry)}</td>
        </tr>)}
      </tbody>
    </table>
    {!rows.length && <div className="p-4"><Empty>Không có vé tháng phù hợp.</Empty></div>}
  </article>;
}

function Peak({ data }: { data: Analytics }) {
  const cells = data.heatmap.flat();
  const max = Math.max(1, ...cells);
  const min = Math.min(...cells.filter((value) => value > 0), max);
  // Scale between the quietest and busiest hour so differences stay visible even when traffic is even.
  const level = (value: number) => max === min ? 1 : (value - min) / (max - min);
  const shade = (value: number) => value ? RAMP[Math.min(RAMP.length - 1, 1 + Math.round(level(value) * (RAMP.length - 2)))] : RAMP[0];
  const hourTotals = Array.from({ length: 24 }, (_, hour) => data.heatmap.reduce((sum, day) => sum + day[hour], 0));
  const peakHour = hourTotals.indexOf(Math.max(...hourTotals));
  return <article className={`${panel} overflow-x-auto p-4`}>
    <h2 className="font-semibold">Lượt xe vào theo thứ × giờ</h2>
    <p className="text-xs text-[#75827d]">Giờ Việt Nam. Ô càng đậm càng nhiều xe vào.{data.totals.entries ? ` Giờ cao điểm: ${peakHour}h–${peakHour + 1}h (${fmt(hourTotals[peakHour])} lượt).` : ""}</p>
    <table className="mt-3 border-separate border-spacing-[2px] text-xs">
      <thead><tr><th/>{Array.from({ length: 24 }, (_, hour) => <th key={hour} className="w-8 font-normal text-[#75827d]">{hour}</th>)}<th className="px-2 font-normal text-[#75827d]">Tổng</th></tr></thead>
      <tbody>
        {data.heatmap.map((hours, day) => <tr key={day}>
          <td className="pr-2 font-medium text-[#55605b]">{WEEKDAYS[day]}</td>
          {hours.map((value, hour) => <td key={hour} title={`${WEEKDAYS[day]} ${hour}h: ${fmt(value)} lượt`} className="h-7 w-8 rounded text-center tabular-nums"
            style={{ background: shade(value), color: value && level(value) > 0.5 ? "#fff" : "#191919" }}>{value ? (value >= 1000 ? `${Math.round(value / 100) / 10}k` : value) : ""}</td>)}
          <td className="px-2 text-right font-semibold tabular-nums">{fmt(hours.reduce((sum, value) => sum + value, 0))}</td>
        </tr>)}
      </tbody>
    </table>
  </article>;
}

function AccessPanel({ token }: { token: string | null }) {
  const [access, setAccess] = useState<PortalAccess[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ error?: string; message?: string }>({});
  const load = async () => {
    setLoading(true);
    try {
      const response = await fetch(`${api}/access`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      if (!response.ok) throw new Error("Không tải được cấu hình quyền xuất dữ liệu.");
      setAccess(await response.json() as PortalAccess[]);
    } catch (cause) { setStatus({ error: cause instanceof Error ? cause.message : "Lỗi tải quyền." }); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [token]);
  const save = async () => {
    setBusy(true); setStatus({});
    try {
      const response = await fetch(`${api}/access`, {
        method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ access }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không lưu được quyền.");
      setStatus({ message: "Đã lưu quyền truy cập cho từng portal." });
      try { localStorage.setItem("parkos:portal-access-updated", String(Date.now())); } catch { /* storage unavailable */ }
      await load();
    } catch (cause) { setStatus({ error: cause instanceof Error ? cause.message : "Lỗi lưu quyền." }); }
    finally { setBusy(false); }
  };
  const update = (roleName: string, key: "canView" | "canDownload", value: boolean) =>
    setAccess((current) => current.map((item) => item.role === roleName
      ? { ...item, [key]: value, ...(key === "canView" && !value ? { canDownload: false } : {}) } : item));
  return <section className={`${panel} overflow-hidden`}>
    <div className="flex items-center gap-2 border-b border-[#eef1ef] p-5"><ShieldCheck className="h-5 w-5 text-[#1f6f63]"/><div>
      <h2 className="font-bold">Quyền theo portal</h2>
      <p className="mt-1 text-xs text-[#75827d]">Bật "Xem" để portal thấy báo cáo 360 trong phạm vi đối tác/bãi của mình. "Tải xuống" cho phép xuất Excel. Super Admin luôn có quyền.</p>
    </div></div>
    {loading ? <p className="p-5 text-sm text-[#75827d]">Đang tải cấu hình…</p> : <div className="divide-y divide-[#eef1ef]">
      {access.map((item) => <div key={item.role} className="grid grid-cols-[1fr_auto_auto] items-center gap-4 px-5 py-3 text-sm">
        <span className="font-medium">{roleLabels[item.role] ?? item.role}</span>
        <label className="flex items-center gap-2"><input type="checkbox" checked={item.canView} disabled={item.role === "super_admin"} onChange={(event) => update(item.role, "canView", event.target.checked)}/>Xem</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={item.canDownload} disabled={item.role === "super_admin" || !item.canView} onChange={(event) => update(item.role, "canDownload", event.target.checked)}/>Tải xuống</label>
      </div>)}
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#eef1ef] p-5">
      <div className="text-sm" role={status.error ? "alert" : "status"}>{status.error && <span className="text-[#b42318]">{status.error}</span>}{!status.error && status.message && <span className="text-[#1d5f52]">{status.message}</span>}</div>
      <Button variant="outline" onClick={() => void save()} disabled={busy || loading}>Lưu quyền portal</Button>
    </div>
  </section>;
}
