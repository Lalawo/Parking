import { Link } from "wouter";
import {
  Activity,
  AlertTriangle,
  Building2,
  CarFront,
  CircleDollarSign,
  MapPin,
  RefreshCw,
  Users,
} from "lucide-react";
import {
  useGetSuperAdminDashboard,
  useListParkingLots,
  useListPartners,
} from "@workspace/api-client-react";
import { formatCurrency } from "@/lib/utils";

type DashboardValues = Record<string, unknown>;
type PartnerRow = { id?: number | string; companyName?: unknown; name?: unknown; status?: unknown };
type LotRow = { id?: number | string; name?: unknown; status?: unknown };

function numericValue(data: DashboardValues | undefined, key: string): number | null {
  const value = data?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function displayCount(value: number | null): string {
  return value === null ? "Chưa có dữ liệu" : new Intl.NumberFormat("vi-VN").format(value);
}

function statusLabel(value: unknown): string {
  if (value === "active") return "Đang hoạt động";
  if (value === "pending") return "Chờ duyệt";
  if (value === "suspended") return "Tạm ngưng";
  if (value === "inactive") return "Ngừng hoạt động";
  return typeof value === "string" && value ? value : "Chưa xác định";
}

function MetricCard({
  label,
  value,
  detail,
  icon: Icon,
}: {
  label: string;
  value: string;
  detail: string;
  icon: typeof Building2;
}) {
  return (
    <article className="min-w-0 rounded-2xl border border-border bg-card p-3 sm:p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 text-xs font-medium text-muted-foreground sm:text-sm">{label}</span>
        <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      </div>
      <p className="mt-2 break-words text-lg font-bold text-foreground sm:mt-3 sm:text-xl">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </article>
  );
}

export default function SuperAdminDashboard() {
  const dashboard = useGetSuperAdminDashboard();
  const partnersQuery = useListPartners();
  const lotsQuery = useListParkingLots();
  const values = dashboard.data as DashboardValues | undefined;
  const partners = (Array.isArray(partnersQuery.data) ? partnersQuery.data : []) as PartnerRow[];
  const lots = (Array.isArray(lotsQuery.data) ? lotsQuery.data : []) as LotRow[];
  const loading = dashboard.isLoading || partnersQuery.isLoading || lotsQuery.isLoading;
  const anyError = dashboard.isError || partnersQuery.isError || lotsQuery.isError;
  const refresh = () => {
    void dashboard.refetch();
    void partnersQuery.refetch();
    void lotsQuery.refetch();
  };
  const confirmedRevenue = numericValue(values, "revenueToday");
  const revenueValue = confirmedRevenue === null ? "Chưa có dữ liệu" : formatCurrency(confirmedRevenue);
  const pendingPartners = partners.filter((row) => row.status === "pending").length;
  const pendingLots = lots.filter((row) => row.status === "pending").length;

  return (
    <main className="space-y-5" data-testid="super-admin-live-dashboard">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Tổng quan Super Admin</p>
          <h1 className="mt-1 text-2xl font-bold text-foreground">Tổng quan nền tảng</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Số liệu lấy từ hồ sơ đối tác, bãi xe và API dashboard hiện có.
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground hover:bg-secondary disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Làm mới
        </button>
      </header>

      {anyError && (
        <section role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 text-amber-600" />
            <div>
              <h2 className="text-sm font-semibold text-foreground">Một số nguồn dữ liệu chưa tải được</h2>
              <p className="mt-1 text-sm text-muted-foreground">Các ô liên quan sẽ không hiển thị số liệu cho tới khi tải lại thành công.</p>
            </div>
          </div>
          <button type="button" onClick={refresh} className="rounded-lg border border-border px-3 py-2 text-sm font-semibold text-foreground hover:bg-secondary">
            Thử lại
          </button>
        </section>
      )}

      {loading ? (
        <section role="status" className="grid grid-cols-2 gap-3 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((item) => (
            <div key={item} className="h-28 animate-pulse rounded-2xl border border-border bg-card" />
          ))}
          <span className="sr-only">Đang tải dữ liệu tổng quan</span>
        </section>
      ) : (
        <>
          <section aria-label="Chỉ số nền tảng" className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <MetricCard label="Đối tác" value={partnersQuery.isError ? "Không tải được" : displayCount(partners.length)} detail={`${pendingPartners} hồ sơ chờ duyệt`} icon={Building2} />
            <MetricCard label="Bãi xe" value={lotsQuery.isError ? "Không tải được" : displayCount(lots.length)} detail={`${pendingLots} hồ sơ chờ duyệt`} icon={MapPin} />
            <MetricCard label="Nhân sự" value={displayCount(numericValue(values, "totalStaff"))} detail="API dashboard" icon={Users} />
            <MetricCard label="Lượt xe hôm nay" value={displayCount(numericValue(values, "vehiclesToday"))} detail="API dashboard" icon={CarFront} />
            <MetricCard label="Phiên đang hoạt động" value={displayCount(numericValue(values, "activeSessions"))} detail="API dashboard" icon={Activity} />
            <MetricCard label="Doanh thu hôm nay" value={revenueValue} detail="Chỉ số do API dashboard cung cấp" icon={CircleDollarSign} />
          </section>

          <section className="grid gap-4 xl:grid-cols-2">
            <article className="overflow-hidden rounded-2xl border border-border bg-card">
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <div>
                  <h2 className="font-semibold text-foreground">Đối tác</h2>
                  <p className="text-xs text-muted-foreground">Tối đa 6 hồ sơ đầu tiên từ API</p>
                </div>
                <Link href="/super-admin/partners" className="text-sm font-semibold text-primary hover:underline">Mở hồ sơ</Link>
              </div>
              {partnersQuery.isError ? (
                <p className="p-4 text-sm text-muted-foreground">Không thể tải danh sách đối tác.</p>
              ) : partners.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">Chưa có hồ sơ đối tác trong dữ liệu hiện tại.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {partners.slice(0, 6).map((partner, index) => (
                    <li key={partner.id ?? index} className="flex items-center justify-between gap-3 px-4 py-3">
                      <span className="min-w-0 truncate text-sm font-medium text-foreground">{String(partner.companyName ?? partner.name ?? "Chưa có tên")}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{statusLabel(partner.status)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </article>

            <article className="overflow-hidden rounded-2xl border border-border bg-card">
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <div>
                  <h2 className="font-semibold text-foreground">Bãi xe</h2>
                  <p className="text-xs text-muted-foreground">Tối đa 6 hồ sơ đầu tiên từ API</p>
                </div>
                <Link href="/super-admin/parking-lots" className="text-sm font-semibold text-primary hover:underline">Mở danh sách</Link>
              </div>
              {lotsQuery.isError ? (
                <p className="p-4 text-sm text-muted-foreground">Không thể tải danh sách bãi xe.</p>
              ) : lots.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">Chưa có bãi xe trong dữ liệu hiện tại.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {lots.slice(0, 6).map((lot, index) => (
                    <li key={lot.id ?? index} className="flex items-center justify-between gap-3 px-4 py-3">
                      <span className="min-w-0 truncate text-sm font-medium text-foreground">{String(lot.name ?? "Chưa có tên")}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{statusLabel(lot.status)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          </section>
        </>
      )}
    </main>
  );
}
