import { useEffect, useState } from "react";
import { ArrowRight, Building2, CreditCard, RefreshCw, ShieldAlert } from "lucide-react";
import { Link, useLocation } from "wouter";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
type Overview = {
  items: Array<{ id: number; ticketNumber: string; lotName: string; plateNumber: string; effectiveStatus: string; expiresAt: string | null }>;
  total: number;
  page: number;
  pageCount: number;
  summary: { total: number; active: number; expiringSoon: number; expired: number; suspended: number; revoked: number };
  lots: Array<{ id: number; name: string; city: string | null; total: number; active: number; expiringSoon: number }>;
};

const links = [
  { label: "Tổng quan vé tháng", href: "/partner/card-pass/overview" },
  { label: "Kho thẻ và phân bổ", href: "/partner/cards/inventory" },
  { label: "Yêu cầu đăng ký vé tháng", href: "/partner/card-pass/requests" },
];

export default function PartnerCardPassOverview() {
  const token = useAuthStore((state) => state.token);
  const [path] = useLocation();
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({
      page: "1", pageSize: "100", q: "", status: "all",
      // No partnerId: the API scopes a partner to its own sites, and any partnerId other than its own is refused.
      lotId: "all", vehicleType: "all", paymentStatus: "all",
    });
    void fetch(`${API}/api/tickets/monthly/network?${params}`, {
      headers: { Authorization: `Bearer ${token ?? ""}` }, cache: "no-store",
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok || !Array.isArray(body.items) || !body.summary || !Array.isArray(body.lots)) {
        throw new Error(body.error ?? "Không tải được dữ liệu Card & Pass của đối tác.");
      }
      if (current) setData(body as Overview);
    }).catch((cause) => {
      if (current) setError(cause instanceof Error ? cause.message : "Không tải được dữ liệu Card & Pass.");
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [token, reload]);

  const summary = data?.summary;
  return <main className="space-y-5" data-testid="partner-card-pass-overview">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[.15em] text-primary">Partner Admin · Card & Pass</p>
        <h1 className="mt-1 text-2xl font-black">Vé tháng tại các bãi được giao</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Theo dõi số lượng và hạn dùng theo phạm vi đối tác. Thông tin khách hàng, mã credential và thanh toán không hiển thị tại màn hình tổng quan.</p>
      </div>
      <button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50" data-testid="button-refresh-partner-card-pass">
        <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />Làm mới
      </button>
    </header>
    <nav className="flex flex-wrap gap-2" aria-label="Các trang Card & Pass của đối tác">
      {links.map((item) => <Link key={item.href} href={item.href} aria-current={path === item.href ? "page" : undefined} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${path === item.href ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground"}`}>{item.label}</Link>)}
    </nav>
    {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{error}</p>}
    {loading && <p role="status" className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">Đang tải dữ liệu từ các bãi được phân quyền…</p>}
    {!loading && !error && data && <>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Tổng pass", value: summary?.total ?? 0, icon: CreditCard },
          { label: "Đang hiệu lực", value: summary?.active ?? 0, icon: CreditCard },
          { label: "Sắp hết hạn · 7 ngày", value: summary?.expiringSoon ?? 0, icon: ShieldAlert },
          { label: "Bãi có pass", value: data.lots.length, icon: Building2 },
        ].map(({ label, value, icon: MetricIcon }) =>
          <article key={label} className="rounded-xl border bg-card p-4" data-testid={`metric-partner-card-pass-${label.replaceAll(" ", "-")}`}>
            <p className="flex items-center gap-2 text-xs text-muted-foreground"><MetricIcon className="h-4 w-4 text-primary" />{label}</p>
            <p className="mt-2 text-2xl font-black">{value}</p>
          </article>,
        )}
      </section>
      <section className="grid gap-4 lg:grid-cols-2">
        <article className="rounded-xl border bg-card p-5">
          <h2 className="font-bold">Theo dõi hạn dùng</h2>
          <p className="mt-2 text-sm text-muted-foreground">{summary?.expiringSoon ?? 0} pass sắp hết hạn trong 7 ngày; {summary?.expired ?? 0} pass đã hết hạn; {summary?.suspended ?? 0} pass tạm ngưng.</p>
          <Link href="/partner/cards/entitlements" className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-primary">Mở quyền gửi xe gắn thẻ <ArrowRight className="h-4 w-4" /></Link>
        </article>
        <article className="rounded-xl border bg-card p-5">
          <h2 className="font-bold">Yêu cầu cần xử lý</h2>
          <p className="mt-2 text-sm text-muted-foreground">Mở danh sách yêu cầu cấp mới, thay thế và ngoại lệ trong phạm vi các bãi được giao.</p>
          <Link href="/partner/card-pass/requests" className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-primary">Xem yêu cầu <ArrowRight className="h-4 w-4" /></Link>
        </article>
      </section>
      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="border-b p-4"><h2 className="font-bold">Phân bổ theo bãi</h2><p className="mt-1 text-xs text-muted-foreground">Nguồn dữ liệu: sổ pass dùng chung, đã giới hạn theo đối tác và danh sách bãi được cấp quyền.</p></div>
        {!data.lots.length ? <p className="p-8 text-center text-sm text-muted-foreground">Chưa có pass tại các bãi được phân quyền.</p> : <div className="divide-y">
          {data.lots.map((lot) => {
            return <div key={lot.id} className="flex flex-wrap items-center justify-between gap-2 p-4" data-testid={`row-partner-card-pass-lot-${lot.id}`}>
              <div><p className="font-semibold">{lot.name}</p><p className="text-xs text-muted-foreground">{lot.city ?? "Chưa có thành phố"}</p></div>
              <span className="text-right text-sm"><strong>{lot.total}</strong> pass · {lot.active} đang hiệu lực<br /><span className="text-xs text-muted-foreground">{lot.expiringSoon} sắp hết hạn</span></span>
            </div>;
          })}
        </div>}
      </section>
      <p className="text-xs text-muted-foreground">Đang đọc trang {data.page} / {data.pageCount} của sổ pass; tổng hợp phạm vi có thể lớn hơn số hồ sơ trong trang.</p>
    </>}
  </main>;
}
