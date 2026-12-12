import { getGetParkingLotDashboardQueryKey, getListParkingLotsQueryKey, useGetParkingLotDashboard, useListParkingLots } from "@workspace/api-client-react";
import { Activity, AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Car, CircleHelp, RefreshCw, Map, ArrowRight, Ticket } from "lucide-react";
import { Link } from "wouter";
import { useAuthStore } from "@/store/auth-store";
import { canAccessPortalPath } from "@/store/portal-access";

const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const number = new Intl.NumberFormat("vi-VN");
const dateTime = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });

function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Thời gian không hợp lệ" : dateTime.format(date);
}

function MetricCard({ title, value, icon: Icon, detail }: {
  title: string;
  value: string;
  icon: typeof Car;
  detail?: string;
}) {
  return (
    <article className="min-w-0 rounded-xl border border-border bg-card p-3 shadow-sm transition-transform duration-200 hover:-translate-y-0.5 sm:p-5">
      <div className="flex items-center gap-2 text-xs text-muted-foreground sm:text-sm">
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0">{title}</span>
      </div>
      <div className="mt-2 break-words text-xl font-black tracking-tight text-foreground sm:mt-3 sm:text-2xl">{value}</div>
      {detail && <div className="mt-1 text-xs text-muted-foreground">{detail}</div>}
    </article>
  );
}

function EmptyState({ children }: { children: string }) {
  return (
    <div className="flex items-center gap-2 px-5 py-8 text-sm text-muted-foreground">
      <CircleHelp className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

export default function LotDashboard() {
  const user = useAuthStore((state) => state.user);
  const lotId = user?.parkingLotId ?? 0;
  const canEnter = !!user && canAccessPortalPath(user, "/lot/entry");
  const canExit = !!user && canAccessPortalPath(user, "/lot/exit");
  const lots = useListParkingLots(undefined, {
    query: { queryKey: getListParkingLotsQueryKey(), enabled: lotId > 0 },
  });
  const lot = lots.data?.find((item) => item.id === lotId);
  const dashboard = useGetParkingLotDashboard(lotId, {
    query: {
      queryKey: getGetParkingLotDashboardQueryKey(lotId),
      enabled: lotId > 0,
      refetchInterval: 300_000,
      refetchOnMount: "always",
    },
  });

  if (!lotId) {
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5 text-sm text-foreground" role="status" data-testid="lot-dashboard-unassigned">
        Tài khoản Site Admin chưa được gán bãi xe. Vui lòng liên hệ quản trị viên để cập nhật phạm vi truy cập.
      </div>
    );
  }

  if (dashboard.isLoading) {
    return (
      <div className="space-y-4" role="status" aria-label="Đang tải tổng quan bãi xe" data-testid="lot-dashboard-loading">
        <div className="h-36 animate-pulse rounded-2xl bg-secondary/70" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">{[1,2,3,4,5].map((item) => <div key={item} className="h-28 animate-pulse rounded-xl bg-secondary/70" />)}</div>
        <p className="text-sm text-muted-foreground">Đang tải số liệu vận hành của bãi xe…</p>
      </div>
    );
  }

  if (dashboard.isError || !dashboard.data) {
    const message = dashboard.error instanceof Error
      ? dashboard.error.message
      : "Không thể tải dữ liệu bãi xe. Vui lòng thử lại.";
    return (
      <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5" role="alert">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 text-destructive" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h1 className="font-bold text-foreground">Không tải được tổng quan bãi xe</h1>
            <p className="mt-1 break-words text-sm text-muted-foreground">{message}</p>
          </div>
          <button
            type="button"
            onClick={() => void dashboard.refetch()}
            data-testid="button-retry-lot-dashboard"
            aria-label="Thử tải lại tổng quan bãi xe"
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Thử lại
          </button>
        </div>
      </div>
    );
  }

  const data = dashboard.data;
  const metrics = [
    { title: "Xe đang trong bãi", value: number.format(data.vehiclesInside), icon: Car, detail: `Sức chứa ${number.format(data.totalCapacity)}` },
    { title: "Chỗ còn trống", value: number.format(data.availableSlots), icon: Activity, detail: `Lấp đầy ${number.format(data.occupancyRate)}%` },
    { title: "Xe vào hôm nay", value: number.format(data.entryToday), icon: ArrowDownToLine },
    { title: "Xe ra hôm nay", value: number.format(data.exitToday), icon: ArrowUpFromLine },
    { title: "Doanh thu đã ghi nhận hôm nay", value: money.format(data.revenueToday), icon: Activity, detail: "Chỉ tính giao dịch đã thanh toán thành công" },
  ];

  return (
    <div className="space-y-5" data-testid="site-admin-dashboard">
      <header className="relative overflow-hidden rounded-2xl border border-[#b6c9bc] bg-[#e7eee7] p-5 sm:p-7" data-testid="lot-dashboard-header">
        <div className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full border-[1px] border-[#8da99a]/30" />
        <div className="pointer-events-none absolute -right-2 -top-10 h-44 w-44 rounded-full border-[1px] border-[#8da99a]/30" />
        <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.17em] text-primary">Site Admin · Bảng điều hành</p>
          <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">{lot?.name ?? "Tổng quan bãi xe"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{lot?.city ? `${lot.city} · ` : ""}Dữ liệu vận hành thực tế · Bãi #{lotId}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
            {lot?.status && <span className={`rounded-full px-2.5 py-1 font-bold ${lot.status === "active" ? "bg-emerald-800/10 text-emerald-900" : lot.status === "maintenance" ? "bg-amber-700/15 text-amber-900" : "bg-muted text-muted-foreground"}`}>{lot.status === "active" ? "Đang hoạt động" : lot.status === "maintenance" ? "Đang bảo trì" : "Tạm ngưng"}</span>}
            {lot && <span className="text-muted-foreground">Sức chứa {number.format(lot.capacity)} · Xe máy {number.format(lot.motorbikeCapacity)} · Ô tô {number.format(lot.carCapacity)} · {lot.entryLaneCount} làn vào / {lot.exitLaneCount} làn ra</span>}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Hôm nay: {formatDate(data.windowStart)} – {formatDate(data.observedAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEnter && <Link href="/lot/entry" data-testid="link-dashboard-entry" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ArrowDownToLine className="h-4 w-4" /> Ghi nhận xe vào
          </Link>}
          {canExit && <Link href="/lot/exit" data-testid="link-dashboard-exit" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card/80 px-3.5 py-2 text-sm font-bold text-foreground transition-colors hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ArrowUpFromLine className="h-4 w-4" /> Ghi nhận xe ra
          </Link>}
          <button
            type="button"
            onClick={() => void dashboard.refetch()}
            disabled={dashboard.isFetching}
            aria-label="Cập nhật số liệu"
            data-testid="button-refresh-lot-dashboard"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-card/80 text-foreground hover:bg-card disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${dashboard.isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
        </div>
        </div>
      </header>

      <section aria-label="Chỉ số vận hành hôm nay" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {metrics.map((metric) => <MetricCard key={metric.title} {...metric} />)}
      </section>

      <section aria-label="Truy cập nhanh" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {[
          { href: "/lot/operations-center", label: "Trung tâm vận hành", sub: "Theo dõi hoạt động bãi", icon: Activity },
          { href: "/lot/parking-map", label: "Sơ đồ bãi xe", sub: "Theo dõi sức chứa", icon: Map },
          { href: "/lot/monthly-tickets", label: "Vé tháng", sub: "Quản lý vé hiện có", icon: Ticket },
        ].map(({ href, label, sub, icon: Icon }) => <Link key={href} href={href} data-testid={`link-dashboard-shortcut-${href.split("/").at(-1)}`} className="group flex min-h-[76px] items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 transition-colors hover:border-primary/35 hover:bg-primary/[0.035] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1"><span className="block text-sm font-bold text-foreground">{label}</span><span className="mt-0.5 block text-xs text-muted-foreground">{sub}</span></span>
          <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </Link>)}
      </section>

      <section className="overflow-hidden rounded-2xl border border-border bg-card" aria-labelledby="active-sessions-heading">
        <div className="border-b border-border px-4 py-4 sm:px-5">
          <h2 id="active-sessions-heading" className="font-bold text-foreground">Xe đang gửi</h2>
          <p className="mt-1 text-xs text-muted-foreground">Phiên gửi xe đang hoạt động trong bãi này.</p>
        </div>
        {data.activeSessions.length === 0 ? (
          <EmptyState>Hiện không có phiên gửi xe đang hoạt động.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-secondary/40 text-xs text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-semibold">Biển số</th>
                  <th className="px-5 py-3 font-semibold">Loại xe</th>
                  <th className="px-5 py-3 font-semibold">Khu vực</th>
                  <th className="px-5 py-3 font-semibold">Giờ vào</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.activeSessions.map((session) => (
                <tr key={session.id} data-testid={`row-active-session-${session.id}`}>
                    <td className="px-5 py-3 font-semibold text-foreground">{session.plateNumber}</td>
                    <td className="px-5 py-3 text-muted-foreground">{session.vehicleType}</td>
                    <td className="px-5 py-3 text-muted-foreground">{session.zone || "—"}</td>
                    <td className="px-5 py-3 text-muted-foreground">{formatDate(session.entryTime)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-2xl border border-border bg-card" aria-labelledby="recent-transactions-heading">
        <div className="border-b border-border px-4 py-4 sm:px-5">
          <h2 id="recent-transactions-heading" className="font-bold text-foreground">Giao dịch gần đây</h2>
          <p className="mt-1 text-xs text-muted-foreground">Lấy từ giao dịch đã lưu của bãi xe; doanh thu chỉ tính trạng thái thành công.</p>
        </div>
        {data.recentTransactions.length === 0 ? (
          <EmptyState>Bãi xe chưa có giao dịch được ghi nhận.</EmptyState>
        ) : (
          <div className="divide-y divide-border">
            {data.recentTransactions.map((transaction) => (
              <div key={transaction.id} data-testid={`row-recent-transaction-${transaction.id}`} className="flex flex-col gap-2 px-4 py-4 transition-colors hover:bg-muted/30 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <div>
                  <div className="font-semibold text-foreground">{transaction.plateNumber} · Phiên #{transaction.sessionId}</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {transaction.paymentMethod} · {formatDate(transaction.createdAt)}
                  </div>
                </div>
                <div className="sm:text-right">
                  <div className="font-bold text-foreground">{money.format(transaction.amount)}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{transaction.status}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
