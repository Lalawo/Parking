import { useEffect, useMemo, useState } from "react";
import { ArrowRight, RefreshCw, Search, Ticket } from "lucide-react";
import { Link } from "wouter";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
const LIMIT = 500;

type TransientTicket = {
  id: number;
  ticketNumber: string;
  lotId: number;
  lotName: string;
  partnerName: string;
  plateNumber: string;
  vehicleType: string;
  ticketType: string;
  entryTime: string;
  exitTime: string | null;
  status: string;
  feeAmount?: number | null;
  paymentStatus?: string | null;
  paymentMethod?: string | null;
};

const TYPE_LABELS: Record<string, string> = { hourly: "Theo giờ", daily: "Theo ngày", free: "Miễn phí" };
const VEHICLE_LABELS: Record<string, string> = { car: "Ô tô", motorbike: "Xe máy", truck: "Xe tải", bicycle: "Xe đạp" };
const STATUS_LABELS: Record<string, string> = { active: "Đang trong bãi", completed: "Đã ra", overstay: "Quá giờ", cancelled: "Đã hủy" };
const PAYMENT_LABELS: Record<string, string> = { pending: "Chờ thanh toán", paid: "Đã thanh toán", failed: "Thanh toán lỗi", refunded: "Đã hoàn tiền" };
const STATUS_STYLES: Record<string, string> = {
  active: "bg-sky-100 text-sky-800", completed: "bg-emerald-100 text-emerald-800",
  overstay: "bg-amber-100 text-amber-800", cancelled: "bg-muted text-muted-foreground",
};
const money = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });
const dateTime = (value: string | null) => value ? new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—";

/** Network-wide register of per-trip tickets (vé lượt). Monthly passes have their own pages. */
export default function SuperAdminTransientTickets() {
  const token = useAuthStore((state) => state.token);
  const [rows, setRows] = useState<TransientTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [lotId, setLotId] = useState("all");
  const [status, setStatus] = useState("all");
  const [ticketType, setTicketType] = useState("all");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    if (!token) {
      setLoading(false);
      setError("Phiên đăng nhập đã hết hạn.");
      return () => { active = false; };
    }
    void fetch(`${API}/api/tickets?businessType=transient&limit=${LIMIT}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được danh sách vé lượt.");
      if (active) setRows(body as TransientTicket[]);
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Không tải được danh sách vé lượt.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, reload]);

  const lots = useMemo(() => {
    const byId = new Map<number, string>();
    rows.forEach((row) => byId.set(row.lotId, row.lotName));
    return [...byId.entries()].sort((a, b) => a[1].localeCompare(b[1], "vi"));
  }, [rows]);
  const paymentVisible = rows.some((row) => row.paymentStatus !== undefined);
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("vi");
    return rows.filter((row) => (lotId === "all" || String(row.lotId) === lotId)
      && (status === "all" || row.status === status)
      && (ticketType === "all" || row.ticketType === ticketType)
      && (!needle || `${row.ticketNumber} ${row.plateNumber}`.toLocaleLowerCase("vi").includes(needle)));
  }, [rows, lotId, status, ticketType, query]);
  const count = (value: string) => visible.filter((row) => row.status === value).length;
  const collected = visible.reduce((sum, row) => row.paymentStatus === "paid" ? sum + Number(row.feeAmount ?? 0) : sum, 0);

  return <div className="space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[.15em] text-emerald-700">VÉ LƯỢT · QUẢN TRỊ TOÀN MẠNG LƯỚI</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-black"><Ticket className="h-6 w-6 text-primary" />Vé lượt</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Vé theo giờ, theo ngày và vé miễn phí của mọi bãi: giờ vào, giờ ra, trạng thái và thanh toán. Vé tháng xem ở các mục vé tháng trong menu này.</p>
      </div>
      <button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50">
        <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />Làm mới
      </button>
    </header>

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {[
        ["Vé lượt trong bộ lọc", visible.length],
        ["Đang trong bãi", count("active")],
        ["Quá giờ", count("overstay")],
        ["Đã ra", count("completed")],
        ["Đã thu", paymentVisible ? `${money.format(collected)} ₫` : "Cần quyền xem thanh toán"],
      ].map(([label, value]) => <article key={String(label)} className="rounded-xl border bg-card p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`mt-1 font-black ${typeof value === "number" || String(value).endsWith("₫") ? "text-2xl" : "text-sm"}`}>{loading ? "…" : value}</p>
      </article>)}
    </section>

    <section className="rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap gap-2">
        <label className="relative min-w-64 flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input aria-label="Tìm vé lượt" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Biển số hoặc mã vé…" className="w-full rounded-lg border bg-background py-2 pl-9 pr-3 text-sm" /></label>
        <select aria-label="Lọc bãi" value={lotId} onChange={(event) => setLotId(event.target.value)} className="rounded-lg border bg-background px-3 py-2 text-sm">
          <option value="all">Tất cả bãi</option>{lots.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Lọc loại vé" value={ticketType} onChange={(event) => setTicketType(event.target.value)} className="rounded-lg border bg-background px-3 py-2 text-sm">
          <option value="all">Mọi loại vé</option>{Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select aria-label="Lọc trạng thái" value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-lg border bg-background px-3 py-2 text-sm">
          <option value="all">Mọi trạng thái</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {loading && <p role="status" className="py-8 text-center text-sm text-muted-foreground">Đang tải vé lượt…</p>}
      {error && <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
        <span>{error}</span><button type="button" onClick={() => setReload((value) => value + 1)} className="font-semibold underline">Thử lại</button>
      </div>}
      {!loading && !error && <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-3">Mã vé</th><th className="pr-3">Bãi · đối tác</th><th className="pr-3">Xe</th><th className="pr-3">Giờ vào → giờ ra</th><th className="pr-3">Trạng thái</th><th>Phí · thanh toán</th></tr></thead>
          <tbody>
            {visible.map((row) => <tr key={row.id} className="border-b last:border-0">
              <td className="py-3 pr-3"><p className="font-semibold">{row.ticketNumber}</p><p className="text-xs text-muted-foreground">{TYPE_LABELS[row.ticketType] ?? row.ticketType}</p></td>
              <td className="pr-3">{row.lotName}<p className="text-xs text-muted-foreground">{row.partnerName}</p></td>
              <td className="pr-3">{row.plateNumber}<p className="text-xs text-muted-foreground">{VEHICLE_LABELS[row.vehicleType] ?? row.vehicleType}</p></td>
              <td className="pr-3 text-xs">{dateTime(row.entryTime)}<br />→ {row.exitTime ? dateTime(row.exitTime) : "Chưa ra"}</td>
              <td className="pr-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${STATUS_STYLES[row.status] ?? "bg-muted"}`}>{STATUS_LABELS[row.status] ?? row.status}</span></td>
              <td>{row.paymentStatus === undefined ? <span className="text-xs text-muted-foreground">Ẩn theo quyền</span> : <>
                {row.feeAmount === null || row.feeAmount === undefined ? "—" : `${money.format(Number(row.feeAmount))} ₫`}
                <p className="text-xs text-muted-foreground">{PAYMENT_LABELS[row.paymentStatus ?? ""] ?? row.paymentStatus ?? "Chưa ghi nhận"}</p>
              </>}</td>
            </tr>)}
            {!visible.length && <tr><td colSpan={6} className="py-8 text-center text-sm text-muted-foreground">{rows.length ? "Không có vé lượt khớp bộ lọc." : "Chưa có vé lượt nào trên mạng lưới."}</td></tr>}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-muted-foreground">Hiển thị {LIMIT} vé lượt mới nhất. Muốn xem số liệu dài hạn, dùng báo cáo doanh thu hoặc báo cáo 360°.</p>
      </div>}
      {!paymentVisible && !loading && !error && rows.length > 0 && <Link href="/super-admin/tickets" className="mt-3 inline-flex items-center gap-2 text-xs font-semibold text-primary">Cấp quyền xem thanh toán trong Cài đặt module vé tháng <ArrowRight className="h-3 w-3" /></Link>}
    </section>
  </div>;
}
