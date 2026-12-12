import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, ArrowDownToLine, ArrowRight, ArrowUpFromLine, Car, CircleDollarSign, MapPin, RefreshCw } from "lucide-react";
import { Link } from "wouter";
import {
  getListParkingLotsQueryKey,
  getListAnprEventsQueryKey,
  getListParkingSessionsQueryKey,
  getSearchTransactionsQueryKey,
  useListAnprEvents,
  useListParkingLots,
  useListParkingSessions,
  useSearchTransactions,
} from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import { canAccessPortalPath } from "@/store/portal-access";
import { StaffWorkflowNav } from "@/components/staff/StaffWorkflowNav";

const currency = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const timeFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });
const shiftLabels: Record<string, string> = { morning: "Ca sáng", afternoon: "Ca chiều", night: "Ca đêm" };
type StaffAssignment = { staffId: number | null; lotId: number | null; lotName: string | null; city: string | null; shift: string | null };
function siteLabel(name?: string | null, city?: string | null) {
  if (!name) return null;
  return city && !name.toLocaleLowerCase("vi").includes(city.toLocaleLowerCase("vi")) ? `${name} · ${city}` : name;
}

function Metric({ label, value, icon: Icon, detail }: { label: string; value: string; icon: typeof Car; detail: string }) {
  return <article className="min-w-0 rounded-xl border border-border bg-card p-3 shadow-sm sm:p-5" data-testid={`staff-metric-${label}`}>
    <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground"><Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{label}</div>
    <p className="mt-2 break-words text-xl font-extrabold tracking-tight tabular-nums text-foreground sm:mt-3 sm:text-2xl">{value}</p>
    <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
  </article>;
}

export default function StaffDashboard() {
  const { user, token } = useAuthStore();
  const assignmentQuery = useQuery({
    queryKey: ["staff-assignment", user?.id, user?.parkingLotId],
    enabled: user?.role === "staff" && !!token,
    refetchInterval: 300_000,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }): Promise<StaffAssignment> => {
      const response = await fetch("/api/staff/me", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal,
      });
      if (response.status === 404) {
        return { staffId: null, lotId: user?.parkingLotId ?? null, lotName: null, city: null, shift: null };
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Không tải được phân công nhân viên.");
      return data as StaffAssignment;
    },
  });
  const lotsQuery = useListParkingLots(undefined, {
    query: { queryKey: getListParkingLotsQueryKey(), enabled: user?.role === "staff" },
  });
  const transactionParams = useMemo(() => ({ page: 1, pageSize: 50, lotId: user?.parkingLotId ?? undefined }), [user?.parkingLotId]);
  const transactionsQuery = useSearchTransactions(transactionParams, {
    query: {
      queryKey: getSearchTransactionsQueryKey(transactionParams),
      enabled: user?.role === "staff",
       refetchInterval: 300_000,
    },
  });
  const sessionsParams = useMemo(() => ({ lotId: user?.parkingLotId ?? undefined, status: "active" as const }), [user?.parkingLotId]);
  const sessionsQuery = useListParkingSessions(sessionsParams, {
    query: {
      queryKey: getListParkingSessionsQueryKey(sessionsParams),
      enabled: user?.role === "staff" && !!user.parkingLotId,
      refetchInterval: 15_000,
    },
  });
  const anprParams = useMemo(() => ({ lotId: user?.parkingLotId ?? undefined, page: 1, pageSize: 10 }), [user?.parkingLotId]);
  const anprQuery = useListAnprEvents(anprParams, {
    query: {
      queryKey: getListAnprEventsQueryKey(anprParams),
      enabled: user?.role === "staff" && !!user.parkingLotId,
      refetchInterval: 10_000,
      refetchIntervalInBackground: false,
    },
  });
  const assignedLot = lotsQuery.data?.find((lot) => lot.id === user?.parkingLotId);
  const assignmentSite = siteLabel(assignmentQuery.data?.lotName, assignmentQuery.data?.city);
  const listedSite = siteLabel(assignedLot?.name, assignedLot?.city);
  const assignedSiteLabel = assignmentSite ?? (
    lotsQuery.isLoading ? "Đang tải bãi được phân công…"
      : lotsQuery.isError ? "Không tải được thông tin bãi"
        : listedSite ?? (user?.parkingLotId ? `Bãi #${user.parkingLotId}` : "Chưa được gán bãi xe")
  );
  const shiftLabel = assignmentQuery.isLoading
    ? "Đang tải ca trực…"
    : assignmentQuery.isError
      ? "Không tải được thông tin ca trực"
      : (assignmentQuery.data?.shift && shiftLabels[assignmentQuery.data.shift]) || "Chưa có thông tin ca trực";
  const transactions = transactionsQuery.data?.items ?? [];
  const succeeded = transactions.filter((transaction) => transaction.status === "succeeded");
  const totalRecorded = succeeded.reduce((total, transaction) => total + Number(transaction.amount), 0);
  const canEnter = !!user && canAccessPortalPath(user, "/staff/entry");
  const canExit = !!user && canAccessPortalPath(user, "/staff/exit");

  return <div className="mx-auto max-w-7xl space-y-5" data-testid="local-operator-dashboard">
    <header className="relative overflow-hidden rounded-2xl border border-[#b6c9bc] bg-[#e7eee7] p-5 sm:p-7" data-testid="staff-dashboard-header">
      <div className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full border border-[#8da99a]/30" />
      <div className="relative flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.17em] text-primary">Local Operator · Tác nghiệp tại bãi</p>
          <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">Xin chào, {user?.name}</h1>
          <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground" data-testid="staff-assigned-site">
            <MapPin className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            {assignedSiteLabel}
          </div>
          {lotsQuery.isError && <button type="button" onClick={() => void lotsQuery.refetch()} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary underline" data-testid="button-retry-staff-site"><RefreshCw className="h-3 w-3" />Thử tải lại</button>}
          <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground" data-testid="staff-assigned-shift">
            <Activity className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            Ca trực: {shiftLabel}
          </div>
        </div>
        <Link href="/staff/operations-center" data-testid="link-staff-operations-center" className="inline-flex min-h-10 w-fit items-center gap-2 rounded-lg border border-border bg-card/80 px-3.5 py-2 text-sm font-bold text-foreground transition-colors hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Activity className="h-4 w-4 text-primary" /> Trung tâm vận hành <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </header>
    <StaffWorkflowNav current="/staff/dashboard" />

    {!user?.parkingLotId && <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm" role="status" data-testid="staff-unassigned-notice">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
      <p>Tài khoản chưa được gán bãi xe. Hãy liên hệ quản trị viên để cập nhật phạm vi tác nghiệp.</p>
    </div>}

    <section aria-label="Công việc được cấp" className={`grid gap-3 ${canEnter && canExit ? "sm:grid-cols-2" : "sm:grid-cols-1"}`}>
      {canEnter && <Link href="/staff/entry" data-testid="shortcut-staff-entry" className="group flex min-h-28 items-center gap-4 rounded-xl border border-border bg-card p-5 shadow-sm transition-colors hover:border-primary/40 hover:bg-primary/[0.025] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><ArrowDownToLine className="h-6 w-6" /></span>
        <span className="min-w-0 flex-1"><span className="block text-base font-bold text-foreground">Ghi nhận xe vào</span><span className="mt-1 block text-sm text-muted-foreground">Mở quy trình tiếp nhận xe tại làn được cấp</span></span>
        <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </Link>}
      {canExit && <Link href="/staff/exit" data-testid="shortcut-staff-exit" className="group flex min-h-28 items-center gap-4 rounded-xl border border-border bg-card p-5 shadow-sm transition-colors hover:border-accent/60 hover:bg-accent/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent/20 text-foreground"><ArrowUpFromLine className="h-6 w-6" /></span>
        <span className="min-w-0 flex-1"><span className="block text-base font-bold text-foreground">Ghi nhận xe ra</span><span className="mt-1 block text-sm text-muted-foreground">Tra cứu phiên và hoàn tất quy trình xe ra</span></span>
        <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </Link>}
      {!canEnter && !canExit && <div className="rounded-xl border border-dashed border-border bg-card/60 p-5 text-sm text-muted-foreground" data-testid="staff-no-lane-access">
        Tài khoản hiện chưa được cấp quyền làn vào hoặc làn ra. Liên hệ quản trị viên nếu cần thay đổi phạm vi.
      </div>}
    </section>

    <section aria-label="Tình hình tác nghiệp hiện tại" className="grid gap-4 xl:grid-cols-2" data-testid="staff-live-work">
      <article className="overflow-hidden rounded-xl border border-border bg-card">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-4 sm:px-5">
          <div><h2 className="font-bold text-foreground">Xe đang trong bãi</h2><p className="mt-1 text-xs text-muted-foreground">Phiên đang hoạt động tại bãi được gán · cập nhật 15 giây</p></div>
          <span className="rounded-full bg-primary/10 px-3 py-1 text-sm font-bold tabular-nums text-primary">{sessionsQuery.data?.length ?? "—"}</span>
        </header>
        {sessionsQuery.isLoading ? <p className="p-5 text-sm text-muted-foreground" role="status">Đang tải phiên xe…</p>
          : sessionsQuery.isError ? <div className="flex flex-wrap items-center justify-between gap-2 p-5 text-sm" role="alert"><span>Không tải được danh sách xe đang trong bãi.</span><button type="button" onClick={() => void sessionsQuery.refetch()} className="font-semibold text-primary underline">Thử lại</button></div>
            : !user?.parkingLotId ? <p className="p-5 text-sm text-muted-foreground">Tài khoản chưa được gán bãi xe.</p>
              : !sessionsQuery.data?.length ? <p className="p-5 text-sm text-muted-foreground">Hiện chưa có phiên xe đang hoạt động trong phạm vi được cấp.</p>
                : <ul className="divide-y divide-border">{sessionsQuery.data.slice(0, 5).map((session) => <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0"><p className="truncate font-mono font-bold">{session.plateNumber}</p><p className="mt-1 text-xs text-muted-foreground">{session.vehicleType === "motorbike" ? "Xe máy" : session.vehicleType === "truck" ? "Xe tải" : "Ô tô"} · {session.zone ? `Khu ${session.zone}` : session.lotName} · vào {timeFormat.format(new Date(session.entryTime))}</p></div>
                  {canExit && <Link href={`/staff/exit?plate=${encodeURIComponent(session.plateNumber)}`} className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted">Xử lý xe ra <ArrowRight className="h-3.5 w-3.5" /></Link>}
                </li>)}</ul>}
      </article>
      <article className="overflow-hidden rounded-xl border border-border bg-card">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-4 sm:px-5">
          <div><h2 className="font-bold text-foreground">Sự kiện ANPR gần nhất</h2><p className="mt-1 text-xs text-muted-foreground">Biển số đọc từ camera đã cấu hình · cập nhật 10 giây</p></div>
          <Link href="/staff/operations-center" className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted">Mở vận hành <ArrowRight className="h-3.5 w-3.5" /></Link>
        </header>
        {anprQuery.isLoading ? <p className="p-5 text-sm text-muted-foreground" role="status">Đang tải sự kiện camera…</p>
          : anprQuery.isError ? <div className="flex flex-wrap items-center justify-between gap-2 p-5 text-sm" role="alert"><span>Không tải được sự kiện ANPR của bãi.</span><button type="button" onClick={() => void anprQuery.refetch()} className="font-semibold text-primary underline">Thử lại</button></div>
            : !user?.parkingLotId ? <p className="p-5 text-sm text-muted-foreground">Tài khoản chưa được gán bãi xe.</p>
              : !anprQuery.data?.items.length ? <p className="p-5 text-sm text-muted-foreground">Chưa có sự kiện ANPR trong phạm vi bãi.</p>
                : <ul className="divide-y divide-border">{anprQuery.data.items.slice(0, 5).map((event) => <li key={event.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0"><p className="truncate font-mono font-bold">{event.plateNumber}</p><p className="mt-1 truncate text-xs text-muted-foreground">{event.eventType} · {event.cameraName} · {timeFormat.format(new Date(event.processedAt))}</p></div>
                  <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold tabular-nums">{event.confidence.toFixed(1)}%</span>
                </li>)}</ul>}
      </article>
    </section>

    <section aria-label="Tóm tắt giao dịch" className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="staff-transaction-summary">
      {transactionsQuery.isLoading ? [1, 2, 3].map((item) => <div key={item} className="h-28 animate-pulse rounded-xl bg-secondary/70" />) : transactionsQuery.isError ? (
        <div className="col-span-2 sm:col-span-3 flex flex-col items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm" role="alert" data-testid="staff-transactions-error">
          <span className="font-semibold text-foreground">Không tải được số liệu giao dịch.</span>
          <button type="button" onClick={() => void transactionsQuery.refetch()} className="inline-flex items-center gap-1 font-semibold text-primary underline" data-testid="button-retry-staff-transactions"><RefreshCw className="h-3.5 w-3.5" />Thử lại</button>
        </div>
      ) : <>
        <Metric label="Giao dịch hiển thị" value={String(transactions.length)} icon={Activity} detail="Tối đa 50 giao dịch mới nhất" />
        <Metric label="Giao dịch thành công" value={String(succeeded.length)} icon={CircleDollarSign} detail="Trong danh sách đang hiển thị" />
        <Metric label="Tổng tiền thành công" value={currency.format(totalRecorded)} icon={CircleDollarSign} detail="Chỉ cộng giao dịch thành công trong danh sách" />
      </>}
    </section>

    <section className="overflow-hidden rounded-xl border border-border bg-card" aria-labelledby="staff-recent-transactions-heading" data-testid="staff-real-transactions">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
        <div>
          <h2 id="staff-recent-transactions-heading" className="font-bold text-foreground">Giao dịch gần đây</h2>
          <p className="mt-1 text-xs text-muted-foreground">Dữ liệu thật trong phạm vi tài khoản · tự làm mới mỗi 30 giây</p>
        </div>
        <button type="button" onClick={() => void transactionsQuery.refetch()} disabled={transactionsQuery.isFetching} aria-label="Làm mới giao dịch" data-testid="button-refresh-staff-transactions" className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${transactionsQuery.isFetching ? "animate-spin" : ""}`} />Làm mới
        </button>
      </header>
      {transactionsQuery.isLoading ? <div className="space-y-3 p-5" role="status" data-testid="staff-transactions-loading">{[1, 2, 3].map((item) => <div key={item} className="h-10 animate-pulse rounded-md bg-secondary/70" />)}<span className="sr-only">Đang tải giao dịch…</span></div>
        : transactionsQuery.isError ? <div className="flex flex-wrap items-center justify-between gap-3 p-6" role="alert" data-testid="staff-transactions-table-error">
          <p className="text-sm text-destructive">Không tải được giao dịch trong phạm vi được cấp.</p>
          <button type="button" onClick={() => void transactionsQuery.refetch()} className="text-sm font-semibold text-primary underline" data-testid="button-retry-staff-transaction-list">Thử tải lại</button>
        </div>
        : transactions.length === 0 ? <div className="p-8 text-center" data-testid="staff-transactions-empty">
          <Car className="mx-auto h-8 w-8 text-muted-foreground/55" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-foreground">Chưa có giao dịch trong phạm vi tài khoản</p>
          <p className="mt-1 text-xs text-muted-foreground">Các giao dịch đã ghi nhận sẽ xuất hiện tại đây.</p>
        </div> : <div className="max-h-[480px] overflow-auto">
          <table className="w-full min-w-[700px] text-left text-sm" data-testid="staff-transactions-table">
            <thead className="sticky top-0 bg-muted/95 text-xs text-muted-foreground backdrop-blur"><tr>
              <th className="px-4 py-3 font-semibold">Mã</th><th className="px-4 py-3 font-semibold">Biển số</th><th className="px-4 py-3 font-semibold">Thanh toán</th><th className="px-4 py-3 text-right font-semibold">Số tiền</th><th className="px-4 py-3 font-semibold">Trạng thái</th><th className="px-4 py-3 text-right font-semibold">Thời điểm</th>
            </tr></thead>
            <tbody className="divide-y divide-border">{transactions.map((transaction) => <tr key={transaction.id} className="transition-colors hover:bg-muted/30" data-testid={`staff-transaction-${transaction.id}`}>
              <td className="px-4 py-3 font-mono text-xs">#{transaction.id}</td>
              <td className="px-4 py-3 font-mono font-semibold">{transaction.plateNumber}</td>
              <td className="px-4 py-3">{({ qr: "QR", cash: "Tiền mặt", card: "Thẻ", wallet: "Ví điện tử" } as const)[transaction.paymentMethod] ?? transaction.paymentMethod}</td>
              <td className="px-4 py-3 text-right tabular-nums">{currency.format(Number(transaction.amount))}</td>
              <td className="px-4 py-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${transaction.status === "succeeded" ? "bg-emerald-700/10 text-emerald-800" : transaction.status === "failed" ? "bg-rose-700/10 text-rose-800" : "bg-amber-700/10 text-amber-900"}`}>{({ pending: "Đang chờ", succeeded: "Thành công", failed: "Thất bại", refunded: "Đã hoàn tiền" } as const)[transaction.status] ?? transaction.status}</span></td>
              <td className="px-4 py-3 text-right text-xs text-muted-foreground">{timeFormat.format(new Date(transaction.createdAt))}</td>
            </tr>)}</tbody>
          </table>
        </div>}
    </section>
  </div>;
}
