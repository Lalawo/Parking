import { useMemo, useState } from "react";
import {
  getGetSuperAdminDashboardQueryKey,
  useGetSuperAdminDashboard,
  useListParkingLots,
  useListParkingSessions,
  useListTransactions,
} from "@workspace/api-client-react";
import type { GetSuperAdminDashboardParams, ListTransactionsParams, ParkingLot, ParkingSession, SuperAdminDashboard, Transaction } from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import { serializeCsv } from "@/lib/safe-csv";
import { PortalDataError } from "@/components/portal-data-error";
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpRight,
  BarChart3,
  CalendarDays,
  CarFront,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Database,
  MapPin,
  ParkingSquare,
  RefreshCw,
  Search,
  Server,
  SlidersHorizontal,
  Wallet,
} from "lucide-react";

const currency = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const number = new Intl.NumberFormat("vi-VN");
const dateTime = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const shortDate = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "short" });
const paymentNames: Record<string, string> = { cash: "Tiền mặt", qr: "QR", card: "Thẻ", wallet: "Ví điện tử" };
const paymentTones: Record<string, string> = {
  cash: "bg-[#e9a63a]", qr: "bg-[#318c91]", card: "bg-[#617aa3]", wallet: "bg-[#6a9c78]",
};
const siteNames: Record<string, string> = {
  residential: "Khu dân cư", shopping_mall: "Trung tâm thương mại", university: "Trường đại học",
  factory: "Nhà máy", hospital: "Bệnh viện", airport: "Sân bay", bus_terminal: "Bến xe",
  hotel: "Khách sạn", urban_parking: "Bãi đô thị", independent_parking_lot: "Bãi độc lập", other: "Khác",
};
const statusNames: Record<string, string> = {
  succeeded: "Đã xác nhận", failed: "Thất bại", refunded: "Đã hoàn tiền", pending: "Đang chờ",
};

type DashboardReportData = SuperAdminDashboard & {
  pendingPartners?: number;
  pendingLots?: number;
  matchedParkingLots?: number;
  windowStart?: string;
  windowEnd?: string;
  observedAt?: string;
  deviceHealth?: { total: number; online: number; offline: number; error: number; maintenance: number };
  anprHealth?: { total: number; averageConfidence: number };
  syncHealth?: {
    total: number; accepted: number; duplicate: number; conflict: number; latestReceivedAt?: string | null;
  };
};

function localDateInput(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const TRANSACTION_LIMIT = 5000;

function localStart(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day).getTime();
}

function localEndExclusive(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day + 1).getTime();
}

function formatCount(value: number | undefined) {
  return value == null || !Number.isFinite(Number(value)) ? "—" : number.format(Number(value));
}

function EmptyPanel({ children }: { children: string }) {
  return <div className="rounded-lg border border-dashed border-[#d8e0dc] bg-[#f7f9f7] px-4 py-7 text-center text-sm text-[#75827d]">{children}</div>;
}

function MetricCard({
  label, value, note, icon: Icon, accent = "teal",
}: {
  label: string; value: string; note: string; icon: typeof Activity; accent?: "teal" | "gold" | "blue" | "green";
}) {
  const accents = {
    teal: "bg-[#e8f3f1] text-[#317d78]",
    gold: "bg-[#f8f1e4] text-[#a7772c]",
    blue: "bg-[#edf1f7] text-[#536f99]",
    green: "bg-[#eaf3eb] text-[#54845f]",
  };
  return (
    <article className="min-w-0 rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 shadow-[0_1px_2px_rgba(29,52,45,0.035)] sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[11px] font-bold uppercase tracking-[0.11em] text-[#66756f]">{label}</p>
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${accents[accent]}`}><Icon className="h-4 w-4" /></span>
      </div>
      <p className="mt-3 break-words font-mono text-[clamp(1.35rem,2vw,1.8rem)] font-semibold leading-none tracking-tight text-[#203b35]">{value}</p>
      <p className="mt-2 text-xs leading-relaxed text-[#78847f]">{note}</p>
    </article>
  );
}

function BarRow({ label, value, max, detail, color = "#438d83" }: { label: string; value: number; max: number; detail: string; color?: string }) {
  const width = max > 0 ? Math.max(value > 0 ? 2 : 0, Math.min(100, value / max * 100)) : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm font-semibold text-[#344a43]" title={label}>{label}</span>
        <span className="shrink-0 text-xs tabular-nums text-[#66756f]">{detail}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-[#e9eeeb]" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max || 1} aria-valuenow={value}>
        <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${width}%`, backgroundColor: color }} />
      </div>
    </div>
  );
}

export default function Reports() {
  const { user } = useAuthStore();
  const [from, setFrom] = useState(() => {
    const start = new Date();
    start.setDate(start.getDate() - 6);
    return localDateInput(start);
  });
  const [to, setTo] = useState(() => localDateInput(new Date()));
  const [lotFilter, setLotFilter] = useState("all");
  const [cityFilter, setCityFilter] = useState("");
  const [siteTypeFilter, setSiteTypeFilter] = useState("");
  const [partnerFilter, setPartnerFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const lotsQuery = useListParkingLots();
  const sessionsQuery = useListParkingSessions();
  // The server filters by period and scope before its limit, so the report sees up to 5,000 transactions of the chosen period.
  const periodValid = Boolean(from && to) && localStart(from) <= localStart(to);
  const transactionsQuery = useListTransactions((periodValid ? {
    from: new Date(localStart(from)).toISOString(), to: new Date(localEndExclusive(to) - 1).toISOString(), limit: TRANSACTION_LIMIT,
  } : { limit: TRANSACTION_LIMIT }) as unknown as ListTransactionsParams);
  const lots = (lotsQuery.data ?? []) as ParkingLot[];
  const sessions = (sessionsQuery.data ?? []) as ParkingSession[];
  const transactions = (transactionsQuery.data ?? []) as Transaction[];
  const role = user?.role;
  const allowed = role === "super_admin" || role === "partner_admin" || role === "lot_admin";
  const partnerId = user?.partnerId == null ? null : Number(user.partnerId);
  const parkingLotId = user?.parkingLotId == null ? null : Number(user.parkingLotId);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "giờ địa phương";
  const dateRangeValid = Boolean(from && to) && localStart(from) <= localStart(to);
  const rangeStart = from ? localStart(from) : 0;
  const rangeEnd = to ? localEndExclusive(to) : 0;
  const dashboardParams: GetSuperAdminDashboardParams | undefined = role === "super_admin" ? {
    ...(dateRangeValid ? { from, to } : {}),
    ...(cityFilter ? { province: cityFilter } : {}),
    ...(siteTypeFilter ? { siteType: siteTypeFilter } : {}),
    ...(partnerFilter ? { partnerId: Number(partnerFilter) } : {}),
    ...(lotFilter !== "all" ? { lotId: Number(lotFilter) } : {}),
  } : undefined;
  const dashboardQuery = useGetSuperAdminDashboard(dashboardParams, {
    query: {
      enabled: role === "super_admin" && dateRangeValid,
      queryKey: getGetSuperAdminDashboardQueryKey(dashboardParams),
    },
  });
  const dashboard = dashboardQuery.data as DashboardReportData | undefined;

  const visibleLots = useMemo(() => {
    if (role === "super_admin") return lots;
    if (role === "partner_admin") return partnerId == null ? [] : lots.filter(lot => Number(lot.partnerId) === partnerId);
    if (role === "lot_admin") return parkingLotId == null ? [] : lots.filter(lot => Number(lot.id) === parkingLotId);
    return [];
  }, [lots, role, partnerId, parkingLotId]);
  const visibleLotIds = useMemo(() => new Set(visibleLots.map(lot => Number(lot.id))), [visibleLots]);
  const cityOptions = useMemo(() => [...new Set(visibleLots.map(lot => lot.city?.trim()).filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b, "vi")), [visibleLots]);
  const siteTypeOptions = useMemo(() => [...new Set(visibleLots.map(lot => lot.siteType).filter(Boolean))].sort(), [visibleLots]);
  const partnerOptions = useMemo(() => {
    const names = new Map<number, string>();
    visibleLots.forEach(lot => names.set(Number(lot.partnerId), lot.partnerName || `Đối tác #${lot.partnerId}`));
    return [...names.entries()].sort((a, b) => a[1].localeCompare(b[1], "vi"));
  }, [visibleLots]);
  const lotsInDimensions = useMemo(
    () => visibleLots
      .filter(lot => !cityFilter || lot.city === cityFilter)
      .filter(lot => !siteTypeFilter || lot.siteType === siteTypeFilter)
      .filter(lot => !partnerFilter || Number(lot.partnerId) === Number(partnerFilter)),
    [visibleLots, cityFilter, siteTypeFilter, partnerFilter],
  );
  const selectedLots = useMemo(
    () => lotsInDimensions.filter(lot => lotFilter === "all" || Number(lot.id) === Number(lotFilter)),
    [lotsInDimensions, lotFilter],
  );

  const filteredTransactions = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("vi");
    return transactions
      .filter(item => visibleLotIds.has(Number(item.lotId)))
      .filter(item => lotFilter === "all" || Number(item.lotId) === Number(lotFilter))
      .filter(item => statusFilter === "all" || item.status === statusFilter)
      .filter(item => {
        const timestamp = new Date(item.createdAt).getTime();
        return dateRangeValid && Number.isFinite(timestamp) && timestamp >= rangeStart && timestamp < rangeEnd;
      })
      .filter(item => !query || `${item.plateNumber} ${item.lotName} ${item.id} ${item.partnerId}`.toLocaleLowerCase("vi").includes(query))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [transactions, visibleLotIds, lotFilter, statusFilter, dateRangeValid, rangeStart, rangeEnd, search]);
  const confirmedTransactions = useMemo(
    () => filteredTransactions.filter(item => item.status === "succeeded"),
    [filteredTransactions],
  );
  const totalRevenue = confirmedTransactions.reduce((sum, item) => sum + Number(item.amount || 0), 0);

  const filteredSessions = useMemo(() => sessions
    .filter(item => visibleLotIds.has(Number(item.lotId)))
    .filter(item => lotFilter === "all" || Number(item.lotId) === Number(lotFilter))
    .filter(item => {
      const timestamp = new Date(item.entryTime).getTime();
      return dateRangeValid && Number.isFinite(timestamp) && timestamp >= rangeStart && timestamp < rangeEnd;
    }), [sessions, visibleLotIds, lotFilter, dateRangeValid, rangeStart, rangeEnd]);

  const dailyBreakdown = useMemo(() => {
    const totals = new Map<string, number>();
    confirmedTransactions.forEach(item => {
      const date = localDateInput(new Date(item.createdAt));
      totals.set(date, (totals.get(date) || 0) + Number(item.amount || 0));
    });
    return [...totals.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [confirmedTransactions]);
  const paymentBreakdown = useMemo(() => {
    const totals = new Map<string, { count: number; amount: number }>();
    confirmedTransactions.forEach(item => {
      const method = item.paymentMethod || "other";
      const prior = totals.get(method) || { count: 0, amount: 0 };
      totals.set(method, { count: prior.count + 1, amount: prior.amount + Number(item.amount || 0) });
    });
    return [...totals.entries()].sort((a, b) => b[1].amount - a[1].amount);
  }, [confirmedTransactions]);

  const lotPerformance = useMemo(() => {
    const byLot = new Map<number, { name: string; entries: number; revenue: number }>();
    selectedLots.forEach(lot => byLot.set(Number(lot.id), { name: lot.name, entries: 0, revenue: 0 }));
    filteredSessions.forEach(session => {
      const item = byLot.get(Number(session.lotId));
      if (item) item.entries += 1;
    });
    confirmedTransactions.forEach(transaction => {
      const item = byLot.get(Number(transaction.lotId));
      if (item) item.revenue += Number(transaction.amount || 0);
    });
    return [...byLot.entries()].map(([id, value]) => ({ id, ...value }))
      .sort((a, b) => b.revenue - a.revenue || b.entries - a.entries).slice(0, 6);
  }, [selectedLots, filteredSessions, confirmedTransactions]);
  const cityBreakdown = useMemo(() => {
    const groups = new Map<string, { lots: number; capacity: number; inside: number; entries: number; revenue: number }>();
    const cityByLot = new Map<number, string>();
    selectedLots.forEach(lot => {
      const city = lot.city?.trim() || "Chưa có thành phố";
      cityByLot.set(Number(lot.id), city);
      const item = groups.get(city) || { lots: 0, capacity: 0, inside: 0, entries: 0, revenue: 0 };
      item.lots += 1;
      item.capacity += Number(lot.capacity || 0);
      item.inside += Number(lot.vehiclesInside || 0);
      groups.set(city, item);
    });
    filteredSessions.forEach(session => {
      const city = cityByLot.get(Number(session.lotId));
      const item = city ? groups.get(city) : undefined;
      if (item) item.entries += 1;
    });
    confirmedTransactions.forEach(transaction => {
      const city = cityByLot.get(Number(transaction.lotId));
      const item = city ? groups.get(city) : undefined;
      if (item) item.revenue += Number(transaction.amount || 0);
    });
    return [...groups.entries()].map(([city, stats]) => ({ city, ...stats }))
      .sort((a, b) => b.revenue - a.revenue || b.inside - a.inside || b.lots - a.lots);
  }, [selectedLots, filteredSessions, confirmedTransactions]);
  const siteBreakdown = useMemo(() => {
    const groups = new Map<string, { lots: number; capacity: number; inside: number; entries: number; revenue: number }>();
    const typeByLot = new Map<number, string>();
    selectedLots.forEach(lot => {
      typeByLot.set(Number(lot.id), lot.siteType);
      const item = groups.get(lot.siteType) || { lots: 0, capacity: 0, inside: 0, entries: 0, revenue: 0 };
      item.lots += 1;
      item.capacity += Number(lot.capacity || 0);
      item.inside += Number(lot.vehiclesInside || 0);
      groups.set(lot.siteType, item);
    });
    filteredSessions.forEach(session => {
      const type = typeByLot.get(Number(session.lotId));
      const item = type ? groups.get(type) : undefined;
      if (item) item.entries += 1;
    });
    confirmedTransactions.forEach(transaction => {
      const type = typeByLot.get(Number(transaction.lotId));
      const item = type ? groups.get(type) : undefined;
      if (item) item.revenue += Number(transaction.amount || 0);
    });
    return [...groups.entries()].map(([type, stats]) => ({ type, ...stats }))
      .sort((a, b) => b.revenue - a.revenue || b.lots - a.lots);
  }, [selectedLots, filteredSessions, confirmedTransactions]);
  const occupancy = useMemo(() => selectedLots.reduce((sum, lot) => sum + Number(lot.vehiclesInside || 0), 0), [selectedLots]);
  const capacity = useMemo(() => selectedLots.reduce((sum, lot) => sum + Number(lot.capacity || 0), 0), [selectedLots]);
  const filteredLotCount = selectedLots.length;

  const loading = lotsQuery.isLoading || sessionsQuery.isLoading || transactionsQuery.isLoading;
  const refreshing = lotsQuery.isFetching || sessionsQuery.isFetching || transactionsQuery.isFetching ||
    (role === "super_admin" && dashboardQuery.isFetching);
  const hasError = lotsQuery.isError || sessionsQuery.isError || transactionsQuery.isError;
  const reportQueryError = lotsQuery.error ?? sessionsQuery.error ?? transactionsQuery.error;

  const exportCsv = () => {
    const headers = ["Mã giao dịch", "Mã phiên", "Mã đối tác", "Biển số", "Bãi xe", "Thành phố của bãi", "Thời điểm", "Phương thức", "Trạng thái", "Số tiền (VND)"];
    const rows = filteredTransactions.map(transaction => {
      const lot = selectedLots.find(item => Number(item.id) === Number(transaction.lotId));
      return [
        transaction.id,
        transaction.sessionId,
        transaction.partnerId,
        transaction.plateNumber,
        transaction.lotName,
        lot?.city ?? "",
        dateTime.format(new Date(transaction.createdAt)),
        paymentNames[transaction.paymentMethod] || transaction.paymentMethod,
        statusNames[transaction.status] || transaction.status,
        transaction.amount,
      ];
    });
    const content = serializeCsv([headers, ...rows]);
    const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `parkos-report-${from}-${to}.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const retry = () => {
    void lotsQuery.refetch();
    void sessionsQuery.refetch();
    void transactionsQuery.refetch();
    if (role === "super_admin") void dashboardQuery.refetch();
  };

  const exportDashboardSummaryCsv = () => {
    if (role !== "super_admin" || !dashboard) return;
    const selectedPartnerName = partnerFilter
      ? partnerOptions.find(([id]) => id === Number(partnerFilter))?.[1] ?? `Đối tác #${partnerFilter}`
      : "Tất cả đối tác";
    const selectedLotName = lotFilter === "all"
      ? "Tất cả bãi xe"
      : lots.find(lot => Number(lot.id) === Number(lotFilter))?.name ?? `Bãi #${lotFilter}`;
    const emptyResult = dashboard.matchedParkingLots === 0;
    const rows: Array<Array<string | number | null | undefined>> = [
      ["Loại", "Chỉ số / Bãi xe", "Đối tác / Chi tiết", "Giá trị", "Đơn vị", "Tỉnh/thành", "Lấp đầy (%)"],
      ["Bộ lọc", "Từ ngày", from, "", "", "", ""],
      ["Bộ lọc", "Đến ngày", to, "", "", "", ""],
      ["Bộ lọc", "Tỉnh/thành", cityFilter || "Tất cả tỉnh/thành", "", "", "", ""],
      ["Bộ lọc", "Loại hình bãi", siteTypeFilter ? siteNames[siteTypeFilter] || siteTypeFilter : "Tất cả loại hình", "", "", "", ""],
      ["Bộ lọc", "Đối tác", selectedPartnerName, "", "", "", ""],
      ["Bộ lọc", "Bãi xe", selectedLotName, "", "", "", ""],
      ["Thông tin", "Thời điểm tổng hợp", dashboard.observedAt, "", "", "", ""],
      ["Thông tin", "Kết quả", emptyResult ? "Không có bãi xe khớp bộ lọc" : "Có dữ liệu", "", "", "", ""],
      ["Chỉ số", "Đối tác đang hoạt động", dashboard.totalPartners, "đối tác", "", "", ""],
      ["Chỉ số", "Đối tác chờ duyệt", dashboard.pendingPartners ?? 0, "đối tác", "", "", ""],
      ["Chỉ số", "Bãi xe đang hoạt động", dashboard.totalParkingLots, "bãi", "", "", ""],
      ["Chỉ số", "Bãi xe chờ duyệt", dashboard.pendingLots ?? 0, "bãi", "", "", ""],
      ["Chỉ số", "Tổng bãi khớp bộ lọc", dashboard.matchedParkingLots ?? 0, "bãi", "", "", ""],
      ["Chỉ số", "Nhân viên", dashboard.totalStaff, "người", "", "", ""],
      ["Chỉ số", "Lượt xe trong kỳ", dashboard.vehiclesToday, "lượt", "", "", ""],
      ["Chỉ số", "Phiên đang hoạt động", dashboard.activeSessions, "phiên", "", "", ""],
      ["Chỉ số", "Doanh thu trong kỳ", dashboard.revenueToday, "VND", "", "", ""],
      ["Chỉ số", "Doanh thu tháng hiện tại", dashboard.revenueThisMonth, "VND", "", "", ""],
      ["Thiết bị", "Tổng thiết bị", dashboard.deviceHealth.total, "thiết bị", "", "", ""],
      ["Thiết bị", "Trực tuyến", dashboard.deviceHealth.online, "thiết bị", "", "", ""],
      ["Thiết bị", "Ngoại tuyến", dashboard.deviceHealth.offline, "thiết bị", "", "", ""],
      ["Thiết bị", "Lỗi", dashboard.deviceHealth.error, "thiết bị", "", "", ""],
      ["Thiết bị", "Bảo trì", dashboard.deviceHealth.maintenance, "thiết bị", "", "", ""],
      ["ANPR", "Lượt nhận diện", dashboard.anprHealth?.total ?? 0, "lượt", "", "", ""],
      ["ANPR", "Độ tin cậy trung bình", dashboard.anprHealth?.averageConfidence ?? 0, "%", "", "", ""],
      ["Đồng bộ", "Tổng sự kiện", dashboard.syncHealth.total, "sự kiện", "", "", ""],
      ["Đồng bộ", "Đã nhận", dashboard.syncHealth.accepted, "sự kiện", "", "", ""],
      ["Đồng bộ", "Trùng lặp", dashboard.syncHealth.duplicate, "sự kiện", "", "", ""],
      ["Đồng bộ", "Xung đột", dashboard.syncHealth.conflict, "sự kiện", "", "", ""],
      ["Đồng bộ", "Tiếp nhận gần nhất", dashboard.syncHealth.latestReceivedAt ?? "Chưa ghi nhận", "", "", "", ""],
    ];
    if (dashboard.topParkingLots.length) {
      rows.push(["Top bãi", "Bãi xe", "Đối tác", "Doanh thu", "VND", "Tỉnh/thành", "Lấp đầy (%)"]);
      dashboard.topParkingLots.forEach((lot, index) => {
        rows.push([
          "Top bãi",
          `#${index + 1} ${lot.name}`,
          lot.partnerName,
          lot.revenueToday,
          "VND",
          lot.city,
          lot.occupancyRate,
        ]);
      });
    }
    const content = serializeCsv(rows);
    const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `parkos-dashboard-summary-${from}-${to}.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (!allowed) {
    return (
      <section className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-8" data-testid="status-report-access">
        <h1 className="text-xl font-bold text-[#203b35]">Không có quyền xem báo cáo</h1>
        <p className="mt-2 text-sm text-[#718079]">Trang này chỉ dành cho quản trị nền tảng, đối tác và quản trị bãi.</p>
      </section>
    );
  }

  const rangeLabel = from && to ? `${from} – ${to}` : "Chưa chọn kỳ";
  const paymentColors = ["#438d83", "#d09b48", "#607ca4", "#709879", "#858f89"];

  return (
    <main className="mx-auto min-h-[100dvh] max-w-[1560px] space-y-5 pb-8" data-testid="page-reports">
      <header className="relative overflow-hidden rounded-2xl border border-[#d9e4df] bg-[#f1f6f2] px-5 py-5 sm:px-7 sm:py-6">
        <div className="pointer-events-none absolute -right-10 -top-24 h-64 w-64 rounded-full border-[34px] border-[#dcebe5]/80" />
        <div className="pointer-events-none absolute right-16 top-10 h-24 w-24 rounded-full border border-[#cbded6]" />
        <div className="relative flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="mb-2 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-[#397a72]">
              <BarChart3 className="h-4 w-4" /> ParkOS · Trung tâm dữ liệu
            </div>
            <h1 className="font-display text-2xl font-black tracking-tight text-[#203b35] sm:text-[32px]" data-testid="text-report-title">
              Báo cáo &amp; phân tích
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#667970]">
              Hiệu quả doanh thu, lượt xe và tình trạng vận hành trên dữ liệu bãi xe hiện có.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#718079]">
              <span className="inline-flex items-center gap-1.5"><Database className="h-3.5 w-3.5" /> Nguồn: bản ghi ParkOS</span>
              <span className="inline-flex items-center gap-1.5"><Clock3 className="h-3.5 w-3.5" /> Giờ thiết bị: {timezone}</span>
              {dashboard?.observedAt && role === "super_admin" && <span>Dashboard ghi nhận lúc {dateTime.format(new Date(dashboard.observedAt))}</span>}
            </div>
          </div>
          <div className="relative flex flex-wrap items-center gap-2">
            {role === "super_admin" && (
              <button type="button" onClick={exportDashboardSummaryCsv}
                disabled={dashboardQuery.isLoading || dashboardQuery.isFetching || dashboardQuery.isError || !dashboard}
                data-testid="button-export-dashboard-summary"
                aria-label="Tải CSV tóm tắt dashboard theo bộ lọc đang chọn"
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#286d66] bg-[#fffefa] px-3.5 text-sm font-bold text-[#286d66] transition-colors hover:bg-[#e8f1ed] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#438d83] disabled:cursor-not-allowed disabled:opacity-45">
                <ArrowDownToLine className="h-4 w-4" /> Tải tóm tắt
              </button>
            )}
            <button type="button" onClick={retry} disabled={refreshing} data-testid="button-report-refresh"
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#cbd8d2] bg-[#fffefa] px-3.5 text-sm font-semibold text-[#38574f] transition-colors hover:bg-[#e8f1ed] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#438d83] disabled:cursor-wait disabled:opacity-60">
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} /> Làm mới
            </button>
            <button type="button" onClick={exportCsv} disabled={loading || filteredTransactions.length === 0}
              data-testid="button-export-csv" aria-label="Tải danh sách giao dịch dạng CSV tương thích Excel"
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#286d66] px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#205b55] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#438d83] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-45">
              <ArrowDownToLine className="h-4 w-4" /> Tải giao dịch
            </button>
          </div>
        </div>
      </header>

      {role === "super_admin" && (
        <section aria-label="Tổng quan nền tảng" className="space-y-3" data-testid="section-report-platform">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#304840]">Toàn cảnh nền tảng</h2>
              <p className="mt-0.5 text-xs text-[#7b8781]">Số tổng hợp từ dashboard quản trị; không bị giới hạn bởi danh sách giao dịch tải dưới đây.</p>
            </div>
            {dashboard?.windowStart && dashboard?.windowEnd && (
              <span className="text-[11px] tabular-nums text-[#7b8781]">Cửa sổ dashboard: {dashboard.windowStart} – {dashboard.windowEnd}</span>
            )}
          </div>
          {dashboardQuery.isLoading ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="status" aria-label="Đang tải tổng quan dashboard">
              {[0, 1, 2, 3].map(item => <div key={item} className="h-[132px] animate-pulse rounded-xl border border-[#dfe6e2] bg-[#fffefa]" />)}
            </div>
          ) : dashboardQuery.isError ? (
            <PortalDataError error={dashboardQuery.error} message="Không thể tải chỉ số tổng hợp của nền tảng."
              onRetry={() => void dashboardQuery.refetch()} className="text-sm" />
          ) : dashboard ? (
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <MetricCard label="Đối tác đang có" value={formatCount(dashboard.totalPartners)} note={dashboard.pendingPartners == null ? "Tổng đối tác theo dashboard" : `${formatCount(dashboard.pendingPartners)} đang chờ duyệt`} icon={Activity} accent="teal" />
              <MetricCard label="Bãi xe đã đăng ký" value={formatCount(dashboard.totalParkingLots)} note={dashboard.pendingLots == null ? "Tổng bãi theo dashboard" : `${formatCount(dashboard.pendingLots)} đang chờ duyệt`} icon={ParkingSquare} accent="blue" />
              <MetricCard label="Lượt xe hôm nay" value={formatCount(dashboard.vehiclesToday)} note="Tổng hợp toàn nền tảng · dashboard" icon={CarFront} accent="gold" />
              <MetricCard label="Phiên đang hoạt động" value={formatCount(dashboard.activeSessions)} note="Tổng phiên hiện hoạt động · dashboard" icon={Clock3} accent="green" />
            </div>
          ) : (
            <EmptyPanel>Chưa có dữ liệu tổng hợp dashboard.</EmptyPanel>
          )}
          {dashboard?.deviceHealth && dashboard?.syncHealth && (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
              <article className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 sm:p-5" data-testid="panel-report-device-health">
                <div className="flex items-start justify-between gap-3">
                  <div><p className="text-[11px] font-bold uppercase tracking-[0.11em] text-[#66756f]">Sức khỏe thiết bị</p><p className="mt-1 text-xs text-[#79857f]">Trạng thái thiết bị trong cửa sổ dashboard</p></div>
                  <span className="rounded-lg bg-[#edf1f7] p-2 text-[#536f99]"><Server className="h-4 w-4" /></span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {[
                    ["Tổng", dashboard.deviceHealth.total, "text-[#344a43]"],
                    ["Trực tuyến", dashboard.deviceHealth.online, "text-[#397b61]"],
                    ["Ngoại tuyến", dashboard.deviceHealth.offline, "text-[#a7772c]"],
                    ["Lỗi", dashboard.deviceHealth.error, "text-[#a14f48]"],
                    ["Bảo trì", dashboard.deviceHealth.maintenance, "text-[#647b9c]"],
                  ].map(([label, value, tone]) => <div key={String(label)} className="rounded-lg bg-[#f5f7f5] px-3 py-2">
                    <p className="text-[10px] font-semibold text-[#77837d]">{label}</p><p className={`mt-1 font-mono text-lg font-semibold ${tone}`}>{formatCount(Number(value))}</p>
                  </div>)}
                </div>
                <p className="mt-3 text-[11px] text-[#7b8781]">Số lượng theo trạng thái hiện được lưu trong ParkOS.</p>
              </article>
              <article className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 sm:p-5" data-testid="panel-report-anpr-health">
                <div className="flex items-start justify-between gap-3">
                  <div><p className="text-[11px] font-bold uppercase tracking-[0.11em] text-[#66756f]">Hoạt động ANPR</p><p className="mt-1 text-xs text-[#79857f]">Nhật ký nhận diện trong cửa sổ dashboard</p></div>
                  <span className="rounded-lg bg-[#f8f1e4] p-2 text-[#a7772c]"><CarFront className="h-4 w-4" /></span>
                </div>
                {dashboard.anprHealth ? (
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-[#f5f7f5] px-3 py-2">
                      <p className="text-[10px] font-semibold text-[#77837d]">Lượt nhận diện</p>
                      <p className="mt-1 font-mono text-lg font-semibold text-[#344a43]">{formatCount(dashboard.anprHealth.total)}</p>
                    </div>
                    <div className="rounded-lg bg-[#f5f7f5] px-3 py-2">
                      <p className="text-[10px] font-semibold text-[#77837d]">Tin cậy trung bình</p>
                      <p className="mt-1 font-mono text-lg font-semibold text-[#344a43]">{dashboard.anprHealth.total ? `${dashboard.anprHealth.averageConfidence.toFixed(1)}%` : "—"}</p>
                    </div>
                  </div>
                ) : <div className="mt-4"><EmptyPanel>API hiện chưa trả số liệu ANPR.</EmptyPanel></div>}
                <p className="mt-3 text-[11px] text-[#7b8781]">Độ tin cậy trung bình không đồng nghĩa với tỷ lệ nhận diện chính xác.</p>
              </article>
              <article className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 sm:p-5" data-testid="panel-report-sync-health">
                <div className="flex items-start justify-between gap-3">
                  <div><p className="text-[11px] font-bold uppercase tracking-[0.11em] text-[#66756f]">Đồng bộ Cloud – Local</p><p className="mt-1 text-xs text-[#79857f]">Số liệu tiếp nhận từ dashboard</p></div>
                  <span className="rounded-lg bg-[#e8f3f1] p-2 text-[#317d78]"><Activity className="h-4 w-4" /></span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ["Sự kiện", dashboard.syncHealth.total],
                    ["Đã nhận", dashboard.syncHealth.accepted],
                    ["Trùng lặp", dashboard.syncHealth.duplicate],
                    ["Xung đột", dashboard.syncHealth.conflict],
                  ].map(([label, value]) => <div key={String(label)} className="rounded-lg bg-[#f5f7f5] px-3 py-2">
                    <p className="text-[10px] font-semibold text-[#77837d]">{label}</p><p className="mt-1 font-mono text-lg font-semibold text-[#344a43]">{formatCount(Number(value))}</p>
                  </div>)}
                </div>
                <p className="mt-3 text-[11px] text-[#7b8781]">{dashboard.syncHealth.latestReceivedAt ? `Tiếp nhận gần nhất: ${dateTime.format(new Date(dashboard.syncHealth.latestReceivedAt))}` : "Chưa có thời điểm tiếp nhận gần nhất."}</p>
              </article>
            </div>
          )}
        </section>
      )}

      <section className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 sm:p-5" aria-label="Bộ lọc báo cáo">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold text-[#304840]"><SlidersHorizontal className="h-4 w-4 text-[#438d83]" /> Phạm vi báo cáo</div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label className="space-y-1.5 text-xs font-semibold text-[#68766f]">
            Từ ngày
            <span className="relative block">
              <CalendarDays className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#819089]" />
              <input type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} data-testid="input-report-from"
                className="h-10 w-full rounded-lg border border-[#d8e0dc] bg-[#fbfcfa] pl-9 pr-3 text-sm text-[#304840] outline-none transition focus:border-[#438d83] focus:ring-2 focus:ring-[#438d83]/15" />
            </span>
          </label>
          <label className="space-y-1.5 text-xs font-semibold text-[#68766f]">
            Đến ngày
            <span className="relative block">
              <CalendarDays className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#819089]" />
              <input type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} data-testid="input-report-to"
                className="h-10 w-full rounded-lg border border-[#d8e0dc] bg-[#fbfcfa] pl-9 pr-3 text-sm text-[#304840] outline-none transition focus:border-[#438d83] focus:ring-2 focus:ring-[#438d83]/15" />
            </span>
          </label>
          <label className="space-y-1.5 text-xs font-semibold text-[#68766f]">
            Tỉnh/thành
            <span className="relative block">
              <select value={cityFilter} onChange={event => { setCityFilter(event.target.value); setLotFilter("all"); }} data-testid="select-report-city" className="h-10 w-full appearance-none rounded-lg border border-[#d8e0dc] bg-[#fbfcfa] px-3 pr-9 text-sm text-[#304840] outline-none focus:border-[#438d83] focus:ring-2 focus:ring-[#438d83]/15">
                <option value="">Tất cả tỉnh/thành</option>{cityOptions.map(city => <option key={city} value={city}>{city}</option>)}
              </select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#819089]" />
            </span>
          </label>
          <label className="space-y-1.5 text-xs font-semibold text-[#68766f]">
            Loại hình bãi
            <span className="relative block">
              <select value={siteTypeFilter} onChange={event => { setSiteTypeFilter(event.target.value); setLotFilter("all"); }} data-testid="select-report-site-type" className="h-10 w-full appearance-none rounded-lg border border-[#d8e0dc] bg-[#fbfcfa] px-3 pr-9 text-sm text-[#304840] outline-none focus:border-[#438d83] focus:ring-2 focus:ring-[#438d83]/15">
                <option value="">Tất cả loại hình</option>{siteTypeOptions.map(type => <option key={type} value={type}>{siteNames[type] || type}</option>)}
              </select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#819089]" />
            </span>
          </label>
          <label className="space-y-1.5 text-xs font-semibold text-[#68766f]">
            Đối tác
            <span className="relative block">
              <select value={partnerFilter} onChange={event => { setPartnerFilter(event.target.value); setLotFilter("all"); }} data-testid="select-report-partner" className="h-10 w-full appearance-none rounded-lg border border-[#d8e0dc] bg-[#fbfcfa] px-3 pr-9 text-sm text-[#304840] outline-none focus:border-[#438d83] focus:ring-2 focus:ring-[#438d83]/15">
                <option value="">Tất cả đối tác</option>{partnerOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#819089]" />
            </span>
          </label>
          <label className="space-y-1.5 text-xs font-semibold text-[#68766f]">
            Bãi xe
            <span className="relative block">
              <select value={lotFilter} onChange={event => setLotFilter(event.target.value)} data-testid="select-report-site"
                className="h-10 w-full appearance-none rounded-lg border border-[#d8e0dc] bg-[#fbfcfa] px-3 pr-9 text-sm text-[#304840] outline-none transition focus:border-[#438d83] focus:ring-2 focus:ring-[#438d83]/15">
                <option value="all">Tất cả bãi trong phạm vi</option>
                {lotsInDimensions.map(lot => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
              </select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#819089]" />
            </span>
          </label>
          <label className="space-y-1.5 text-xs font-semibold text-[#68766f]">
            Trạng thái giao dịch
            <span className="relative block">
              <select value={statusFilter} onChange={event => setStatusFilter(event.target.value)} data-testid="select-report-status"
                className="h-10 w-full appearance-none rounded-lg border border-[#d8e0dc] bg-[#fbfcfa] px-3 pr-9 text-sm text-[#304840] outline-none transition focus:border-[#438d83] focus:ring-2 focus:ring-[#438d83]/15">
                <option value="all">Tất cả trạng thái</option><option value="succeeded">Đã xác nhận</option>
                <option value="pending">Đang chờ</option><option value="failed">Thất bại</option><option value="refunded">Đã hoàn tiền</option>
              </select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#819089]" />
            </span>
          </label>
          <label className="space-y-1.5 text-xs font-semibold text-[#68766f]">
            Tìm giao dịch
            <span className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#819089]" />
              <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Biển số, bãi, mã giao dịch…" data-testid="input-report-search"
                className="h-10 w-full rounded-lg border border-[#d8e0dc] bg-[#fbfcfa] pl-9 pr-3 text-sm text-[#304840] outline-none transition placeholder:text-[#9ba59f] focus:border-[#438d83] focus:ring-2 focus:ring-[#438d83]/15" />
            </span>
          </label>
          <div className="flex items-end text-[11px] leading-relaxed text-[#7b8781]" data-testid="text-report-timezone">
            Ngày theo giờ địa phương<br />{timezone}
          </div>
        </div>
      </section>

      <aside className="flex gap-3 rounded-xl border border-[#e7d8b8] bg-[#faf5e9] px-4 py-3.5" data-testid="notice-report-coverage">
        <span className="mt-0.5 shrink-0 text-[#a7772c]"><AlertTriangle className="h-4 w-4" /></span>
        <div className="min-w-0 space-y-1 text-xs leading-relaxed text-[#786849]">
          <p className="font-bold text-[#72592d]">Độ phủ dữ liệu — không phải toàn bộ lịch sử mạng lưới</p>
          <p>Danh sách API bị giới hạn: tối đa 100 phiên xe gần nhất và 5.000 giao dịch gần nhất trong kỳ đã chọn; danh sách bãi cũng là tập kết quả API hiện có. Báo cáo chi tiết, thành phố, loại hình và năng lực bãi bên dưới chỉ phản ánh các bản ghi đã tải về, sau khi lọc ở giao diện.</p>
          <p>Doanh thu trong kỳ chỉ cộng giao dịch <strong>đã xác nhận</strong> (succeeded). Tên trường vị trí đang dùng là <strong>thành phố</strong> (parkingLot.city); API không cung cấp trường tỉnh/thành cấp tỉnh trong dữ liệu bãi tại đây. Bảng lot/partner dựa trên transaction.partnerId và lot.partnerName khi có bản ghi liên quan.</p>
        </div>
      </aside>

      {loading ? (
        <div className="space-y-4" role="status" data-testid="status-report-loading">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map(item => <div key={item} className="h-32 animate-pulse rounded-xl border border-[#dfe6e2] bg-[#fffefa]" />)}</div>
          <div className="h-64 animate-pulse rounded-xl border border-[#dfe6e2] bg-[#fffefa]" />
          <span className="sr-only">Đang tải báo cáo</span>
        </div>
      ) : hasError ? (
        <PortalDataError error={reportQueryError} message="Không thể tải đầy đủ dữ liệu báo cáo."
          forbiddenMessage="Tài khoản không có quyền xem một hoặc nhiều nguồn báo cáo trong phạm vi hiện tại. Hãy xác nhận quyền đối tác/bãi với quản trị viên."
          onRetry={retry} testId="status-report-error" />
      ) : (
        <>
          {!dateRangeValid && <p className="text-sm font-medium text-[#a14f48]" role="alert" data-testid="status-report-date-range">Vui lòng chọn khoảng ngày hợp lệ.</p>}
          {role !== "super_admin" && visibleLots.length === 0 && (
            <p className="rounded-lg border border-[#e7d8b8] bg-[#faf5e9] p-4 text-sm text-[#786849]" data-testid="status-report-no-sites">Không có bãi trong phạm vi tài khoản ở dữ liệu API đã tải.</p>
          )}
          <section aria-label="Chỉ số kỳ báo cáo" className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div><h2 className="text-sm font-bold text-[#304840]">Kết quả trong kỳ</h2><p className="mt-0.5 text-xs text-[#7b8781]">{rangeLabel} · phạm vi bãi đang chọn</p></div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#d8e0dc] bg-[#f8faf8] px-2.5 py-1 text-[11px] font-semibold text-[#66756f]"><Check className="h-3 w-3 text-[#438d83]" /> Doanh thu đã xác nhận</span>
            </div>
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <MetricCard label="Doanh thu xác nhận" value={currency.format(totalRevenue)} note="Chỉ giao dịch succeeded trong danh sách tải" icon={Wallet} accent="teal" />
              <MetricCard label="Giao dịch trong danh sách" value={number.format(filteredTransactions.length)} note={`${number.format(confirmedTransactions.length)} đã xác nhận · tối đa 5.000 trong kỳ`} icon={Activity} accent="gold" />
              <MetricCard label="Lượt vào đã ghi nhận" value={number.format(filteredSessions.length)} note="Đếm phiên theo thời điểm vào · tối đa 100 phiên API" icon={CarFront} accent="blue" />
              <MetricCard label="Xe trong bãi / sức chứa" value={`${number.format(occupancy)} / ${number.format(capacity)}`} note={`${number.format(filteredLotCount)} bãi trong danh sách đã tải · hiện tại`} icon={ParkingSquare} accent="green" />
            </div>
          </section>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.05fr_0.95fr]">
            <section className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 sm:p-5" data-testid="section-report-daily">
              <div className="mb-5 flex items-start justify-between gap-3">
                <div><h2 className="text-sm font-bold text-[#304840]">Doanh thu xác nhận theo ngày</h2><p className="mt-1 text-xs text-[#79857f]">Cộng giao dịch thành công · {timezone}</p></div>
                <span className="rounded-lg bg-[#e8f3f1] p-2 text-[#317d78]"><BarChart3 className="h-4 w-4" /></span>
              </div>
              {dailyBreakdown.length ? (
                <div className="space-y-3.5">
                  {dailyBreakdown.map(([day, amount]) => {
                    const peak = Math.max(...dailyBreakdown.map(([, total]) => total), 1);
                    const date = new Date(`${day}T12:00:00`);
                    return <div key={day} className="grid grid-cols-[52px_minmax(50px,1fr)_auto] items-center gap-3" data-testid={`row-report-day-${day}`}>
                      <span className="font-mono text-xs text-[#78847e]">{shortDate.format(date)}</span>
                      <div className="h-2 overflow-hidden rounded-full bg-[#e9eeeb]"><div className="h-full rounded-full bg-[#438d83]" style={{ width: `${Math.max(2, amount / peak * 100)}%` }} /></div>
                      <span className="min-w-[112px] text-right text-xs font-semibold tabular-nums text-[#344a43]">{currency.format(amount)}</span>
                    </div>;
                  })}
                </div>
              ) : <EmptyPanel>Chưa có giao dịch đã xác nhận trong kỳ và phạm vi lọc này.</EmptyPanel>}
            </section>
            <section className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 sm:p-5" data-testid="section-report-payments">
              <div className="mb-5 flex items-start justify-between gap-3">
                <div><h2 className="text-sm font-bold text-[#304840]">Phương thức thanh toán</h2><p className="mt-1 text-xs text-[#79857f]">Tỷ trọng trên doanh thu xác nhận trong kỳ</p></div>
                <span className="rounded-lg bg-[#f8f1e4] p-2 text-[#a7772c]"><Wallet className="h-4 w-4" /></span>
              </div>
              {paymentBreakdown.length ? (
                <div className="space-y-4">
                  {paymentBreakdown.map(([method, total], index) => {
                    const percent = totalRevenue > 0 ? total.amount / totalRevenue * 100 : 0;
                    return <div key={method} data-testid={`row-payment-method-${method}`}>
                      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                        <span className="font-semibold text-[#344a43]">{paymentNames[method] || "Khác"}</span>
                        <span className="text-right tabular-nums text-[#66756f]">{currency.format(total.amount)} <span className="text-xs">· {percent.toFixed(1)}%</span></span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-[#e9eeeb]"><div className="h-full rounded-full" style={{ width: `${Math.min(100, percent)}%`, backgroundColor: paymentTones[method] || paymentColors[index % paymentColors.length] }} /></div>
                      <p className="mt-1 text-[11px] text-[#79857f]">{number.format(total.count)} giao dịch đã xác nhận</p>
                    </div>;
                  })}
                </div>
              ) : <EmptyPanel>Chưa có giao dịch xác nhận để phân tích phương thức thanh toán.</EmptyPanel>}
            </section>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <section className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 sm:p-5 xl:col-span-2" data-testid="section-report-sites">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div><h2 className="text-sm font-bold text-[#304840]">Hiệu quả theo bãi xe</h2><p className="mt-1 text-xs text-[#79857f]">Doanh thu đã xác nhận và lượt vào trong kỳ lọc</p></div>
                <span className="rounded-lg bg-[#edf1f7] p-2 text-[#536f99]"><MapPin className="h-4 w-4" /></span>
              </div>
              {lotPerformance.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[460px] text-left text-sm">
                    <thead className="border-b border-[#e6ebe8] text-[10px] uppercase tracking-[0.1em] text-[#7d8983]"><tr><th className="pb-2.5 pr-3 font-bold">Bãi xe</th><th className="pb-2.5 px-3 text-right font-bold">Lượt vào</th><th className="pb-2.5 pl-3 text-right font-bold">Doanh thu xác nhận</th></tr></thead>
                    <tbody className="divide-y divide-[#edf0ee]">
                      {lotPerformance.map((item, index) => <tr key={item.id} data-testid={`row-report-lot-${item.id}`} className="transition-colors hover:bg-[#f7f9f7]">
                        <td className="py-3 pr-3"><span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded bg-[#eef3ef] font-mono text-[10px] text-[#64756d]">{index + 1}</span><span className="font-semibold text-[#344a43]">{item.name}</span></td>
                        <td className="px-3 py-3 text-right font-mono text-xs text-[#596a62]">{number.format(item.entries)}</td>
                        <td className="py-3 pl-3 text-right font-mono text-xs font-semibold text-[#344a43]">{currency.format(item.revenue)}</td>
                      </tr>)}
                    </tbody>
                  </table>
                </div>
              ) : <EmptyPanel>Không có bản ghi bãi trong phạm vi đang chọn.</EmptyPanel>}
            </section>
            <section className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 sm:p-5" data-testid="section-report-occupancy">
              <div className="mb-4"><h2 className="text-sm font-bold text-[#304840]">Năng lực hiện tại</h2><p className="mt-1 text-xs text-[#79857f]">Theo trường capacity và vehiclesInside của bãi</p></div>
              <div className="flex items-end justify-between border-b border-[#e7ece9] pb-3">
                <div><p className="text-[11px] font-semibold text-[#7b8781]">Xe trong bãi / tổng sức chứa</p><p className="mt-1 font-mono text-2xl font-semibold text-[#29463e]">{number.format(occupancy)} <span className="text-sm font-medium text-[#8a9690]">/ {number.format(capacity)}</span></p></div>
                <p className="font-mono text-sm font-semibold text-[#438d83]">{capacity > 0 ? `${(occupancy / capacity * 100).toFixed(1)}%` : "—"}</p>
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-[#79857f]">Tỷ lệ tính từ tổng sức chứa bãi đã tải. Không phải tỷ lệ cao điểm trong kỳ.</p>
              {selectedLots.length === 0 && <div className="mt-3"><EmptyPanel>Không có dữ liệu bãi để tính sức chứa.</EmptyPanel></div>}
            </section>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 sm:p-5" data-testid="section-report-city">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div><h2 className="text-sm font-bold text-[#304840]">Hiệu quả theo thành phố</h2><p className="mt-1 text-xs text-[#79857f]">Doanh thu và lượt xe · trường parkingLot.city</p></div>
                <span className="rounded-lg bg-[#e8f3f1] p-2 text-[#317d78]"><MapPin className="h-4 w-4" /></span>
              </div>
              {cityBreakdown.length ? <div className="space-y-4">
                {cityBreakdown.slice(0, 6).map(item => <BarRow key={item.city} label={item.city} value={item.revenue} max={Math.max(...cityBreakdown.map(entry => entry.revenue), 1)} detail={`${currency.format(item.revenue)} · ${number.format(item.entries)} lượt · ${number.format(item.lots)} bãi`} />)}
              </div> : <EmptyPanel>Chưa có dữ liệu thành phố trên danh sách bãi hiện tại.</EmptyPanel>}
            </section>
            <section className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 sm:p-5" data-testid="section-report-site-type">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div><h2 className="text-sm font-bold text-[#304840]">Hiệu quả theo loại hình</h2><p className="mt-1 text-xs text-[#79857f]">Doanh thu và lượt xe · trường parkingLot.siteType</p></div>
                <span className="rounded-lg bg-[#f8f1e4] p-2 text-[#a7772c]"><ParkingSquare className="h-4 w-4" /></span>
              </div>
              {siteBreakdown.length ? <div className="space-y-4">
                {siteBreakdown.map(item => <BarRow key={item.type} label={siteNames[item.type] || item.type} value={item.revenue} max={Math.max(...siteBreakdown.map(entry => entry.revenue), 1)} detail={`${currency.format(item.revenue)} · ${number.format(item.entries)} lượt · ${number.format(item.lots)} bãi`} color="#d09b48" />)}
              </div> : <EmptyPanel>Chưa có loại hình bãi trong danh sách API hiện tại.</EmptyPanel>}
            </section>
          </div>

          {role === "super_admin" && (
            <section className="rounded-xl border border-[#dfe6e2] bg-[#fffefa] p-4 sm:p-5" data-testid="section-report-partners">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div><h2 className="text-sm font-bold text-[#304840]">Đối tác trong giao dịch đã tải</h2><p className="mt-1 text-xs text-[#79857f]">Nhóm theo partnerId trên giao dịch · không đại diện toàn bộ doanh thu đối tác</p></div>
                <span className="rounded-lg bg-[#edf1f7] p-2 text-[#536f99]"><Activity className="h-4 w-4" /></span>
              </div>
              {(() => {
                const groups = new Map<number, { name: string; amount: number; count: number }>();
                confirmedTransactions.forEach(transaction => {
                  const id = Number(transaction.partnerId);
                  const lot = selectedLots.find(item => Number(item.id) === Number(transaction.lotId));
                  const group = groups.get(id) || { name: lot?.partnerName || `Đối tác #${id}`, amount: 0, count: 0 };
                  group.amount += Number(transaction.amount || 0);
                  group.count += 1;
                  groups.set(id, group);
                });
                const entries = [...groups.entries()].sort((a, b) => b[1].amount - a[1].amount);
                return entries.length ? <div className="grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
                  {entries.slice(0, 8).map(([id, group]) => <div key={id} className="flex items-center justify-between gap-3 rounded-lg bg-[#f7f9f7] px-3.5 py-3" data-testid={`row-report-partner-${id}`}>
                    <div className="min-w-0"><p className="truncate text-sm font-semibold text-[#344a43]">{group.name}</p><p className="mt-0.5 text-[11px] text-[#7b8781]">{group.count} giao dịch đã xác nhận</p></div>
                    <p className="shrink-0 text-right font-mono text-xs font-semibold text-[#344a43]">{currency.format(group.amount)}</p>
                  </div>)}
                </div> : <EmptyPanel>Không có giao dịch đã xác nhận để nhóm theo đối tác.</EmptyPanel>;
              })()}
            </section>
          )}

          <section className="overflow-hidden rounded-xl border border-[#dfe6e2] bg-[#fffefa]" data-testid="section-report-transactions">
            <div className="flex flex-col gap-2 border-b border-[#e6ebe8] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div><h2 className="text-sm font-bold text-[#304840]">Chi tiết giao dịch</h2>
                <p className="mt-1 text-xs text-[#79857f]">Đang hiển thị {number.format(filteredTransactions.length)} / tối đa 5.000 giao dịch trong kỳ · CSV sẽ tải đúng danh sách đã lọc.</p></div>
              <span className="rounded-md bg-[#f3f6f3] px-2.5 py-1 font-mono text-[11px] text-[#6f7c75]" data-testid="text-report-period">{rangeLabel}</span>
            </div>
            {filteredTransactions.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[850px] text-left text-sm">
                  <thead className="bg-[#f5f7f5] text-[10px] uppercase tracking-[0.1em] text-[#738078]">
                    <tr><th className="px-4 py-3 font-bold sm:px-5">Thời điểm</th><th className="px-4 py-3 font-bold">Biển số</th><th className="px-4 py-3 font-bold">Bãi xe</th><th className="px-4 py-3 font-bold">Thanh toán</th><th className="px-4 py-3 font-bold">Trạng thái</th><th className="px-4 py-3 text-right font-bold sm:px-5">Số tiền</th></tr>
                  </thead>
                  <tbody className="divide-y divide-[#edf0ee]">
                    {filteredTransactions.map(transaction => <tr key={transaction.id} data-testid={`row-report-transaction-${transaction.id}`} className="transition-colors hover:bg-[#f7f9f7]">
                      <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-[#738078] sm:px-5">{dateTime.format(new Date(transaction.createdAt))}</td>
                      <td className="px-4 py-3 font-mono text-xs font-bold text-[#304840]">{transaction.plateNumber || "—"}</td>
                      <td className="px-4 py-3 text-sm text-[#43554d]">{transaction.lotName || "—"}</td>
                      <td className="px-4 py-3 text-xs text-[#68766f]">{paymentNames[transaction.paymentMethod] || transaction.paymentMethod || "—"}</td>
                      <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-semibold ${transaction.status === "succeeded" ? "bg-[#eaf3eb] text-[#397b61]" : transaction.status === "failed" ? "bg-[#fbefed] text-[#a14f48]" : transaction.status === "refunded" ? "bg-[#edf1f7] text-[#536f99]" : "bg-[#faf3e5] text-[#9b702f]"}`}>{statusNames[transaction.status] || transaction.status}</span></td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums text-[#344a43] sm:px-5">{currency.format(Number(transaction.amount || 0))}</td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-5 py-12 text-center" data-testid="empty-report-transactions">
                <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-[#edf3ef] text-[#528278]"><CircleHelp className="h-5 w-5" /></div>
                <p className="font-semibold text-[#344a43]">Không có giao dịch phù hợp</p>
                <p className="mt-1 text-sm text-[#79857f]">Thử mở rộng ngày, trạng thái hoặc thay đổi phạm vi bãi / từ khóa.</p>
              </div>
            )}
            <div className="flex flex-col gap-1 border-t border-[#e6ebe8] bg-[#fafbf9] px-4 py-3 text-[11px] leading-relaxed text-[#79857f] sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <span>Doanh thu tính riêng từ trạng thái “Đã xác nhận”; các trạng thái khác vẫn được liệt kê.</span>
              <button type="button" onClick={exportCsv} disabled={loading || filteredTransactions.length === 0} data-testid="button-export-csv-table" className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-md px-2.5 text-xs font-semibold text-[#397a72] transition-colors hover:bg-[#edf4f0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#438d83] disabled:cursor-not-allowed disabled:opacity-40 sm:self-auto"><ArrowDownToLine className="h-3.5 w-3.5" /> Tải Excel-compatible CSV</button>
            </div>
          </section>

          <footer className="flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] text-[#87928c]">
            <span className="inline-flex items-center gap-1.5"><Database className="h-3 w-3" /> Số liệu chi tiết tính phía trình duyệt từ các bản ghi đã nhận</span>
            <span className="inline-flex items-center gap-1.5"><ArrowUpRight className="h-3 w-3" /> Không có chức năng lên lịch báo cáo</span>
          </footer>
        </>
      )}
    </main>
  );
}
