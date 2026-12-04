import { Building2, Car, CreditCard, Users } from "lucide-react";
import { Link } from "wouter";
import { useGetPartnerDashboard, useListParkingLots } from "@workspace/api-client-react";
import { formatCurrency } from "@/lib/utils";
import { PortalDataError } from "@/components/portal-data-error";

export default function PartnerDashboard() {
  const dashboard = useGetPartnerDashboard();
  const lots = useListParkingLots();
  const data = dashboard.data;
  const metrics = [
    { label: "Bãi xe", value: data?.totalParkingLots, icon: Building2 },
    { label: "Nhân sự", value: data?.totalStaff, icon: Users },
    { label: "Lượt xe hôm nay", value: data?.vehiclesToday, icon: Car },
    { label: "Phiên đang gửi", value: data?.activeSessions, icon: Car },
    { label: "Doanh thu hôm nay", value: data?.revenueToday == null ? undefined : formatCurrency(Number(data.revenueToday)), icon: CreditCard },
    { label: "Doanh thu tháng", value: data?.revenueThisMonth == null ? undefined : formatCurrency(Number(data.revenueThisMonth)), icon: CreditCard },
  ];

  return <main className="space-y-5" data-testid="partner-dashboard-live">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Partner Admin</p><h1 className="mt-1 text-2xl font-bold text-foreground">Tổng quan đối tác</h1><p className="mt-1 text-sm text-muted-foreground">Số liệu lấy từ dashboard và hồ sơ bãi xe được phân quyền.</p></div>
      <Link href="/partner/parking-lots" className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Danh sách bãi xe</Link>
    </header>
    {(dashboard.isError || lots.isError) && <PortalDataError error={dashboard.error ?? lots.error} message="Không tải đủ dữ liệu đối tác. Không dùng số mẫu thay thế."
      forbiddenMessage="Không có quyền xem một phần dữ liệu đối tác trong phạm vi được cấp. Kiểm tra phân công đối tác/bãi với quản trị viên."
      onRetry={() => { void dashboard.refetch(); void lots.refetch(); }} />}
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {metrics.map(({ label, value, icon: Icon }) => <article key={label} className="rounded-xl border border-border bg-card p-4">
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="h-4 w-4 text-primary" />{label}</p>
        <p className="mt-3 text-2xl font-bold text-foreground">{dashboard.isLoading ? "…" : value ?? "Chưa có dữ liệu"}</p>
      </article>)}
    </section>
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border p-4"><div><h2 className="font-semibold text-foreground">Bãi xe thuộc đối tác</h2><p className="text-xs text-muted-foreground">Nguồn: danh sách bãi được phân quyền</p></div><span className="text-sm text-muted-foreground">{lots.isLoading ? "Đang tải…" : lots.data?.length ?? 0} bãi</span></div>
      {lots.isLoading ? <p role="status" className="p-8 text-center text-sm text-muted-foreground">Đang tải bãi xe…</p> : lots.isError ? <PortalDataError error={lots.error} message="Không tải được danh sách bãi." onRetry={() => void lots.refetch()} className="m-4" /> : !lots.data?.length ? <p className="p-8 text-center text-sm text-muted-foreground">Chưa có bãi xe trong phạm vi đối tác.</p> :
        <div className="divide-y divide-border">{lots.data.map((lot) => <div key={lot.id} className="flex flex-wrap items-center justify-between gap-2 p-4"><div><p className="font-semibold text-foreground">{lot.name}</p><p className="text-xs text-muted-foreground">{lot.city ?? "Chưa có địa điểm"}</p></div><span className="text-xs text-muted-foreground">{lot.status ?? "—"}</span></div>)}</div>}
    </section>
  </main>;
}
