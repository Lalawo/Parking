import { useEffect, useState } from "react";
import { Activity, ArrowRight, Building2, CreditCard, RefreshCw, ShieldAlert } from "lucide-react";
import { Link } from "wouter";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
type PolicyRow = { id: number; lotName: string; partnerName: string; ticketNumber: string; plateNumber: string; vehicleType: string; effectiveStatus: string; monthlyFee?: number | null; paymentStatus?: string | null };
type NetworkResponse = {
  items: PolicyRow[];
  total: number;
  page: number;
  pageCount: number;
  summary: { total: number; active: number; scheduled: number; suspended: number; expired: number; revoked: number; cancelled: number; expiringSoon: number; paymentPending?: number };
  sensitiveAccess: { ownerData: boolean; paymentData: boolean };
  lots: Array<{ id: number; name: string; city: string | null }>;
  partners: Array<{ id: number; name: string }>;
};
const titles = {
  dashboard: "Tổng quan vé tháng",
  partners: "Đối tác và bãi có vé tháng",
  fees: "Phí vé tháng và thanh toán",
} as const;
const PAYMENT_STATUS_LABELS: Record<string, string> = {
  pending: "Chờ thanh toán", paid: "Đã thanh toán", failed: "Thanh toán lỗi", refunded: "Đã hoàn tiền",
};
// Physical card stock comes from the Card & Access module (GET /api/cards/dashboard).
type CardStock = { total: number; byStatus: Record<string, number> };

export default function SuperAdminCardPassOverview() {
  const token = useAuthStore((state) => state.token);
  const pathname = window.location.pathname;
  const mode = pathname.endsWith("/partners-sites") ? "partners" : pathname.endsWith("/fees") ? "fees" : "dashboard";
  const [data, setData] = useState<NetworkResponse | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [stock, setStock] = useState<CardStock | null>(null);
  useEffect(() => {
    if (mode !== "dashboard" || !token) return;
    let current = true;
    void fetch(`${API}/api/cards/dashboard`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
      .then(async (response) => response.ok ? response.json() : null)
      .then((body) => { if (current) setStock(body?.cards && typeof body.cards.total === "number" ? { total: body.cards.total, byStatus: body.cards.byStatus ?? {} } : null); })
      .catch(() => { if (current) setStock(null); });
    return () => { current = false; };
  }, [token, mode, reload]);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({
      page: String(page), pageSize: "100", q: "", status: "all",
      lotId: "all", partnerId: "all", vehicleType: "all", paymentStatus: "all",
    });
    void fetch(`${API}/api/tickets/monthly/network?${params}`, {
      headers: { Authorization: `Bearer ${token ?? ""}` }, cache: "no-store",
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok || !Array.isArray(body.items) || !body.summary || !body.sensitiveAccess || !Array.isArray(body.lots) || !Array.isArray(body.partners)) {
        throw new Error(body.error ?? "Dữ liệu tổng quan Card & Pass không hợp lệ.");
      }
      if (current) setData(body as NetworkResponse);
    }).catch((cause) => {
      if (current) setError(cause instanceof Error ? cause.message : "Không tải được dữ liệu Card & Pass.");
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [token, page, reload]);

  const title = titles[mode];
  const summary = data?.summary;
  return <div className="space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[.15em] text-emerald-700">VÉ THÁNG · QUẢN TRỊ TOÀN MẠNG LƯỚI</p>
        <h1 className="mt-1 text-2xl font-black">{title}</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          {mode === "dashboard" && "Chỉ số vé tháng, trạng thái vòng đời và cảnh báo sắp hết hạn lấy từ sổ vé dùng chung."}
          {mode === "partners" && "Phạm vi đối tác và bãi xe có hồ sơ vé tháng; danh sách được lấy theo ID nền tảng, không tạo bản sao tổ chức."}
          {mode === "fees" && "Đối chiếu phí tháng và trạng thái thanh toán trên hồ sơ vé. Đây không phải sổ cái thanh toán; giao dịch vẫn do Payment/Finance quản lý."}
        </p>
      </div>
      <button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50">
        <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />Làm mới
      </button>
    </header>

    {error && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{error}</div>}
    {loading && <p role="status" className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">Đang tải hồ sơ Card & Pass…</p>}
    {!loading && !error && data && mode === "dashboard" && <>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["Tổng vé tháng", summary?.total ?? 0, "Tất cả hồ sơ được cấu hình"],
          ["Đang hiệu lực", summary?.active ?? 0, "Theo ngày hiệu lực Việt Nam"],
          ["Sắp hết hạn · 7 ngày", summary?.expiringSoon ?? 0, "Cần theo dõi gia hạn"],
          ["Tạm khóa / đã thu hồi", (summary?.suspended ?? 0) + (summary?.revoked ?? 0), "Theo trạng thái vòng đời"],
        ].map(([label, value, note]) => <article key={String(label)} className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-black">{value}</p><p className="mt-1 text-xs text-muted-foreground">{note}</p></article>)}
      </section>
      <section className="grid gap-4 lg:grid-cols-2">
        <article className="rounded-xl border bg-card p-5"><h2 className="flex items-center gap-2 font-bold"><CreditCard className="h-4 w-4 text-primary" />Trạng thái vé</h2>
          <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
            {[["Sắp hiệu lực", summary?.scheduled], ["Hết hạn", summary?.expired], ["Đã hủy", summary?.cancelled], ["Tổng hồ sơ", summary?.total]].map(([label, value]) => <div key={String(label)} className="rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-bold">{value ?? 0}</p></div>)}
          </div>
        </article>
        <article className="rounded-xl border bg-card p-5"><h2 className="flex items-center gap-2 font-bold"><ShieldAlert className="h-4 w-4 text-amber-600" />Cần chú ý</h2>
          <p className="mt-3 text-sm">{summary?.expiringSoon ?? 0} vé sẽ hết hạn trong 7 ngày.</p>
          {data.sensitiveAccess.paymentData ? <p className="mt-2 text-sm">{summary?.paymentPending ?? 0} hồ sơ đang chờ thanh toán.</p> : <p className="mt-2 text-xs text-muted-foreground">Số liệu thanh toán bị ẩn vì tài khoản chưa được cấp quyền xem.</p>}
          <Link href="/super-admin/tickets" className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-primary">Mở sổ vé <ArrowRight className="h-4 w-4" /></Link>
        </article>
      </section>
    </>}
    {!loading && !error && mode === "dashboard" && stock && <section className="rounded-xl border bg-card p-5" data-testid="card-stock-overview">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="flex items-center gap-2 font-bold"><CreditCard className="h-4 w-4 text-primary" />Kho thẻ vật lý</h2>
        <Link href="/super-admin/cards/dashboard" className="inline-flex items-center gap-2 text-sm font-semibold text-primary">Mở module thẻ <ArrowRight className="h-4 w-4" /></Link></div>
      <div className="mt-4 grid grid-cols-2 gap-3 text-sm md:grid-cols-5">
        {[["Tổng thẻ", stock.total], ["Trong kho, sẵn sàng cấp", stock.byStatus.IN_STOCK], ["Đã cấp, chờ kích hoạt", (stock.byStatus.RESERVED ?? 0) + (stock.byStatus.ISSUED ?? 0)], ["Đang sử dụng", stock.byStatus.ACTIVE], ["Khóa / mất / hỏng", (stock.byStatus.SUSPENDED ?? 0) + (stock.byStatus.LOST ?? 0) + (stock.byStatus.DAMAGED ?? 0)]].map(([label, value]) =>
          <div key={String(label)} className="rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-bold">{value ?? 0}</p></div>)}
      </div>
    </section>}
    {!loading && !error && data && mode === "partners" && <>
      <section className="grid gap-3 sm:grid-cols-2"><article className="rounded-xl border bg-card p-4"><p className="flex items-center gap-2 text-xs text-muted-foreground"><Building2 className="h-4 w-4" />Đối tác có vé tháng</p><p className="mt-1 text-2xl font-black">{data.partners.length}</p></article><article className="rounded-xl border bg-card p-4"><p className="flex items-center gap-2 text-xs text-muted-foreground"><Activity className="h-4 w-4" />Bãi có vé tháng</p><p className="mt-1 text-2xl font-black">{data.lots.length}</p></article></section>
      <section className="grid gap-4 lg:grid-cols-2">
        <article className="rounded-xl border bg-card p-5"><h2 className="font-bold">Đối tác</h2><div className="mt-3 divide-y">{data.partners.map((partner) => <div key={partner.id} className="flex justify-between gap-3 py-3 text-sm"><span>{partner.name}</span><span className="text-xs text-muted-foreground">ID {partner.id}</span></div>)}{!data.partners.length && <p className="py-5 text-sm text-muted-foreground">Chưa có đối tác gắn với vé tháng.</p>}</div></article>
        <article className="rounded-xl border bg-card p-5"><h2 className="font-bold">Bãi xe</h2><div className="mt-3 divide-y">{data.lots.map((lot) => <div key={lot.id} className="flex justify-between gap-3 py-3 text-sm"><span>{lot.name}<span className="ml-2 text-xs text-muted-foreground">{lot.city ?? "Chưa có thành phố"}</span></span><span className="text-xs text-muted-foreground">ID {lot.id}</span></div>)}{!data.lots.length && <p className="py-5 text-sm text-muted-foreground">Chưa có bãi gắn với vé tháng.</p>}</div></article>
      </section>
    </>}
    {!loading && !error && data && mode === "fees" && <>
      {!data.sensitiveAccess.paymentData ? <section className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">
        <h2 className="font-bold">Chưa được cấp quyền xem phí và trạng thái thanh toán</h2>
        <p className="mt-2">Quyền này được cấp riêng cho từng tài khoản Super Admin. Không có quyền thì trang không tải hoặc hiển thị giá trị thanh toán.</p>
        <Link href="/super-admin/tickets" className="mt-3 inline-flex items-center gap-2 font-semibold underline">Mở cấu hình quyền dữ liệu nhạy cảm <ArrowRight className="h-4 w-4" /></Link>
      </section> : <>
        <section className="grid gap-3 sm:grid-cols-3"><article className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Vé đang chờ thanh toán</p><p className="mt-1 text-2xl font-black">{summary?.paymentPending ?? 0}</p></article><article className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Hồ sơ trong trang</p><p className="mt-1 text-2xl font-black">{data.items.length} / {data.total}</p></article><article className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Sổ giao dịch</p><Link href="/super-admin/transactions" className="mt-1 inline-flex items-center gap-2 text-sm font-semibold text-primary">Mở Finance <ArrowRight className="h-4 w-4" /></Link></article></section>
        <section className="overflow-x-auto rounded-xl border bg-card p-5"><h2 className="font-bold">Phí và trạng thái trên vé tháng · trang {data.page} / {data.pageCount}</h2><table className="mt-4 w-full min-w-[760px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-2">Mã vé</th><th>Bãi / đối tác</th><th>Biển số</th><th>Phí tháng</th><th>Thanh toán</th></tr></thead><tbody>{data.items.map((item) => <tr key={item.id} className="border-b last:border-0"><td className="py-3">{item.ticketNumber}</td><td>{item.lotName} · {item.partnerName}</td><td>{item.plateNumber}</td><td>{Number(item.monthlyFee ?? 0).toLocaleString("vi-VN")} ₫</td><td>{PAYMENT_STATUS_LABELS[item.paymentStatus ?? ""] ?? item.paymentStatus ?? "Chưa ghi nhận"}</td></tr>)}{!data.items.length && <tr><td colSpan={5} className="py-6 text-center text-muted-foreground">Chưa có vé tháng trong phạm vi.</td></tr>}</tbody></table>
          <div className="mt-4 flex items-center justify-between text-sm"><span>Đang xem tối đa 100 hồ sơ mỗi trang</span><div className="flex gap-2"><button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || loading} className="rounded-lg border px-3 py-1.5 disabled:opacity-40">Trước</button><button type="button" onClick={() => setPage((value) => Math.min(data.pageCount, value + 1))} disabled={page >= data.pageCount || loading} className="rounded-lg border px-3 py-1.5 disabled:opacity-40">Sau</button></div></div>
        </section>
      </>}
    </>}
  </div>;
}
