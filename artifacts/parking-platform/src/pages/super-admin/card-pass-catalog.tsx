import { useEffect, useMemo, useState } from "react";
import { ArrowRight, CreditCard, Layers, RefreshCw, Search, Ticket } from "lucide-react";
import { Link } from "wouter";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
type Policy = {
  id: number;
  code: string;
  name: string;
  vehicleType: string;
  monthlyFee: number | string;
  termMonths: number;
  maxVehicles: number;
  allowedLotIds: number[];
  allowedZones: string[];
  enabled: boolean;
};
const vehicleNames: Record<string, string> = { car: "Ô tô", motorbike: "Xe máy", truck: "Xe tải" };
const currency = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });

export default function SuperAdminCardPassCatalog() {
  const token = useAuthStore((state) => state.token);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    if (!token) {
      setLoading(false);
      setError("Phiên đăng nhập đã hết hạn.");
      return () => { active = false; };
    }
    void fetch(`${API}/api/tickets/card-pass/policies`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được danh mục loại vé.");
      if (active) setPolicies(body);
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Không tải được danh mục loại vé.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, reload]);

  const visible = useMemo(() => policies.filter((policy) => (
    (filter === "all" || (filter === "enabled" ? policy.enabled : !policy.enabled)) &&
    `${policy.code} ${policy.name} ${policy.vehicleType}`.toLocaleLowerCase("vi").includes(search.trim().toLocaleLowerCase("vi"))
  )), [policies, filter, search]);

  return <div className="space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[.15em] text-emerald-700">CARD & PASS · DANH MỤC CHUẨN</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-black"><Layers className="h-6 w-6 text-primary" />Danh mục loại vé và credential</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Loại vé tháng trong danh mục lấy trực tiếp từ chính sách Card & Pass đang lưu. Các định danh credential là các trường thực tế của hồ sơ vé; không tạo bản ghi giả hoặc tách dữ liệu ra khỏi vé.</p>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />Tải lại</button>
        <Link href="/super-admin/card-pass/policies" className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground">Quản lý chính sách <ArrowRight className="h-4 w-4" /></Link>
      </div>
    </header>

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <article className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Loại vé đã cấu hình</p><p className="mt-1 text-2xl font-bold">{loading ? "…" : policies.length}</p></article>
      <article className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Đang áp dụng</p><p className="mt-1 text-2xl font-bold">{loading ? "…" : policies.filter((item) => item.enabled).length}</p></article>
      <article className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Tạm ngưng</p><p className="mt-1 text-2xl font-bold">{loading ? "…" : policies.filter((item) => !item.enabled).length}</p></article>
      <article className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Định danh hỗ trợ</p><p className="mt-1 text-sm font-semibold">Mã vé · thẻ · RFID</p></article>
    </section>

    <section className="rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="font-bold">Loại vé tháng</h2><p className="mt-1 text-xs text-muted-foreground">Danh sách là nguồn chính sách đang được bãi dùng để cấp/gia hạn vé.</p></div>
        <div className="flex flex-wrap gap-2">
          <label className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input aria-label="Tìm loại vé" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Mã, tên hoặc loại xe…" className="rounded-lg border bg-background py-2 pl-9 pr-3 text-sm" /></label>
          <select aria-label="Lọc trạng thái loại vé" value={filter} onChange={(event) => setFilter(event.target.value)} className="rounded-lg border bg-background px-3 py-2 text-sm"><option value="all">Tất cả trạng thái</option><option value="enabled">Đang áp dụng</option><option value="disabled">Tạm ngưng</option></select>
        </div>
      </div>
      {loading && <p role="status" className="py-8 text-center text-sm text-muted-foreground">Đang tải danh mục…</p>}
      {error && <div role="alert" className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{error}</div>}
      {!loading && !error && <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-3">Mã / tên loại</th><th className="pr-3">Phương tiện</th><th className="pr-3">Phí · kỳ hạn</th><th className="pr-3">Phạm vi</th><th>Trạng thái</th></tr></thead>
          <tbody>{visible.map((policy) => <tr key={policy.id} className="border-b last:border-0">
            <td className="py-3 pr-3"><p className="font-semibold">{policy.code}</p><p className="text-xs text-muted-foreground">{policy.name}</p></td>
            <td className="pr-3">{vehicleNames[policy.vehicleType] ?? policy.vehicleType}</td>
            <td className="pr-3">{currency.format(Number(policy.monthlyFee))} ₫ · {policy.termMonths} tháng</td>
            <td className="pr-3">{policy.allowedLotIds.length ? `${policy.allowedLotIds.length} bãi` : "Toàn mạng lưới"} · {policy.allowedZones.length ? policy.allowedZones.join(", ") : "mọi khu"}</td>
            <td><span className={`rounded-full px-2 py-1 text-xs font-semibold ${policy.enabled ? "bg-emerald-100 text-emerald-800" : "bg-muted text-muted-foreground"}`}>{policy.enabled ? "Đang áp dụng" : "Tạm ngưng"}</span></td>
          </tr>)}
          {!visible.length && <tr><td colSpan={5} className="py-8 text-center text-sm text-muted-foreground">{policies.length ? "Không có loại vé khớp bộ lọc." : "Chưa có loại vé. Tạo loại vé từ trang Chính sách cấp phát."}</td></tr>}</tbody>
        </table>
      </div>}
    </section>

    <section className="rounded-2xl border bg-card p-5">
      <div className="flex items-center gap-2"><CreditCard className="h-5 w-5 text-primary" /><h2 className="font-bold">Định danh credential</h2></div>
      <p className="mt-1 text-xs text-muted-foreground">Các phương thức dưới đây phản ánh trường định danh đã lưu trên hồ sơ vé. Giá trị credential cá nhân không hiển thị trong danh mục quản trị.</p>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        {[
          ["Mã vé", "ticketNumber", "Mã nghiệp vụ do hệ thống quản lý để tra cứu và ghi nhận lượt."],
          ["Số thẻ", "cardNumber", "Định danh thẻ vật lý gắn với hồ sơ vé; chỉ hiển thị trong màn hình có quyền phù hợp."],
          ["RFID", "rfid", "Mã đọc từ thẻ RFID, được dùng để xác thực credential tại thiết bị."],
        ].map(([label, field, detail]) => <article key={field} className="rounded-xl border bg-background p-4">
          <p className="text-sm font-bold">{label}</p><p className="mt-1 font-mono text-xs text-primary">{field}</p><p className="mt-2 text-xs leading-5 text-muted-foreground">{detail}</p>
        </article>)}
      </div>
      <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><Ticket className="h-4 w-4" />Thông tin chủ xe và trạng thái thanh toán vẫn theo quyền riêng của từng tài khoản; danh mục này không cấp thêm quyền xem dữ liệu nhạy cảm.</p>
    </section>
  </div>;
}
