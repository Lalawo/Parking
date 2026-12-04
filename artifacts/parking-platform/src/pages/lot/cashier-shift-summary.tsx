import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Banknote, Clock3, Download, RefreshCw } from "lucide-react";
import type { LucideIcon } from "lucide-react";

type SummaryFilters = {
  from: string;
  to: string;
  cashierId: string;
};

type SummaryCursor = { openedAt: string; id: number; snapshotAt: string };
type PagerHistoryState = {
  filters: SummaryFilters;
  cursorStack: Array<SummaryCursor | null>;
  pageIndex: number;
};
type CashierOptions = { lotId: number; cashiers: Array<{ id: number; name: string }> };

type ShiftSummary = {
  lotId: number;
  cashiers: Array<{ id: number; name: string }>;
  summary: {
    returnedShifts: number;
    matchedShifts: number;
    openShifts: number;
    closedShifts: number;
    cashTransactionCount: number;
    cashAmount: number;
    cashDifference: number;
    discrepancyShifts: number;
  };
  pageSummary: {
    returnedShifts: number;
    openShifts: number;
    closedShifts: number;
    cashTransactionCount: number;
    cashAmount: number;
    cashDifference: number;
    discrepancyShifts: number;
  };
  hasMore: boolean;
  nextCursor: SummaryCursor | null;
  items: Array<{
    id: number;
    operatorName: string;
    status: "open" | "closed";
    openedAt: string;
    closedAt: string | null;
    openingCash: number;
    expectedCash: number | null;
    countedCash: number | null;
    cashDifference: number | null;
    cashTransactionCount: number;
    cashAmount: number;
  }>;
};

const currency = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const dateTime = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });
const PAGER_HISTORY_STATE_KEY = "cashierShiftSummaryPager";

function readFiltersFromUrl(): SummaryFilters {
  const params = new URLSearchParams(window.location.search);
  return {
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
    cashierId: params.get("cashierId") ?? "",
  };
}

function sameFilters(left: SummaryFilters, right: SummaryFilters): boolean {
  return left.from === right.from && left.to === right.to && left.cashierId === right.cashierId;
}

function isValidCashierId(value: string): boolean {
  if (!/^\d+$/.test(value)) return false;
  const cashierId = Number(value);
  return Number.isSafeInteger(cashierId) && cashierId > 0;
}

function formatFilterDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

function formatAppliedDateRange(filters: SummaryFilters): string {
  if (filters.from && filters.to) {
    return `${formatFilterDate(filters.from)} – ${formatFilterDate(filters.to)}`;
  }
  if (filters.from) return `Từ ngày ${formatFilterDate(filters.from)}`;
  if (filters.to) return `Đến ngày ${formatFilterDate(filters.to)}`;
  return "Mọi ngày";
}

function readPagerHistoryState(filters: SummaryFilters): PagerHistoryState {
  const saved = window.history.state?.[PAGER_HISTORY_STATE_KEY] as Partial<PagerHistoryState> | undefined;
  if (
    !saved
    || saved.filters?.from !== filters.from
    || saved.filters?.to !== filters.to
    || saved.filters?.cashierId !== filters.cashierId
    || !Array.isArray(saved.cursorStack)
    || saved.cursorStack.length === 0
    || !Number.isInteger(saved.pageIndex)
    || saved.pageIndex! < 0
    || saved.pageIndex! >= saved.cursorStack.length
    || saved.cursorStack[0] !== null
    || saved.cursorStack.some((cursor) => cursor !== null && (
      typeof cursor?.openedAt !== "string"
      || !Number.isInteger(cursor.id)
      || typeof cursor.snapshotAt !== "string"
    ))
  ) {
    return { filters, cursorStack: [null], pageIndex: 0 };
  }
  return { filters, cursorStack: saved.cursorStack, pageIndex: saved.pageIndex! };
}

function writePagerHistoryState(state: PagerHistoryState, replace = true) {
  const currentState = window.history.state && typeof window.history.state === "object"
    ? window.history.state
    : {};
  const nextState = { ...currentState, [PAGER_HISTORY_STATE_KEY]: state };
  const url = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (replace) window.history.replaceState(nextState, "", url);
  else window.history.pushState(nextState, "", url);
}

function makeSummaryUrl(filters: SummaryFilters, cursor: SummaryCursor | null): string {
  const params = new URLSearchParams({ limit: "50" });
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.cashierId) params.set("cashierId", filters.cashierId);
  if (cursor) {
    params.set("beforeAt", cursor.openedAt);
    params.set("beforeId", String(cursor.id));
    params.set("snapshotAt", cursor.snapshotAt);
  }
  return `${import.meta.env.VITE_API_BASE_URL ?? ""}/api/cashier-shifts/summary?${params.toString()}`;
}

function makeSummaryExportUrl(filters: SummaryFilters): string {
  const params = new URLSearchParams();
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.cashierId) params.set("cashierId", filters.cashierId);
  return `${import.meta.env.VITE_API_BASE_URL ?? ""}/api/cashier-shifts/summary/export?${params.toString()}`;
}

async function loadSummary(filters: SummaryFilters, cursor: SummaryCursor | null, signal: AbortSignal): Promise<ShiftSummary> {
  const response = await fetch(makeSummaryUrl(filters, cursor), {
    credentials: "include",
    signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (signal.aborted) throw new DOMException("Request was aborted.", "AbortError");
  if (!response.ok) throw new Error(payload.error ?? "Không thể tải tổng hợp ca thu ngân.");
  return payload as ShiftSummary;
}

async function loadCashierOptions(signal: AbortSignal): Promise<CashierOptions> {
  const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/cashier-shifts/cashiers`, {
    credentials: "include",
    signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (signal.aborted) throw new DOMException("Request was aborted.", "AbortError");
  if (!response.ok) throw new Error(payload.error ?? "Không thể tải danh sách thu ngân.");
  return payload as CashierOptions;
}

function Metric({ label, value, icon: Icon, testId }: { label: string; value: string; icon: LucideIcon; testId?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>{label}</span><Icon className="h-4 w-4" aria-hidden="true" />
      </div>
      <p data-testid={testId} className="mt-3 text-2xl font-semibold text-foreground">{value}</p>
    </div>
  );
}

export default function CashierShiftSummary() {
  const queryClient = useQueryClient();
  const [initialPager] = useState(() => readPagerHistoryState(readFiltersFromUrl()));
  const [appliedFilters, setAppliedFilters] = useState<SummaryFilters>(initialPager.filters);
  const [draftFilters, setDraftFilters] = useState<SummaryFilters>(initialPager.filters);
  const [cursorStack, setCursorStack] = useState<Array<SummaryCursor | null>>(initialPager.cursorStack);
  const [pageIndex, setPageIndex] = useState(initialPager.pageIndex);
  const [filterError, setFilterError] = useState("");
  const [exportError, setExportError] = useState("");
  const [pagerRecoveryMessage, setPagerRecoveryMessage] = useState("");
  const [isExporting, setIsExporting] = useState(false);
  const cursor = cursorStack[pageIndex] ?? null;
  const query = useQuery({
    queryKey: ["/api/cashier-shifts/summary", appliedFilters, cursor],
    queryFn: ({ signal }) => loadSummary(appliedFilters, cursor, signal),
    refetchInterval: 300_000,
    refetchOnWindowFocus: true,
  });
  const cashierOptionsQuery = useQuery({
    queryKey: ["/api/cashier-shifts/cashiers"],
    queryFn: ({ signal }) => loadCashierOptions(signal),
    retry: false,
    refetchOnWindowFocus: true,
  });
  const data = query.data;
  const appliedCashierId = appliedFilters.cashierId;
  const summaryCashier = appliedCashierId
    ? data?.cashiers.find((cashier) => String(cashier.id) === appliedCashierId)
    : undefined;
  const appliedCashier = appliedCashierId
    ? cashierOptionsQuery.isError
      ? summaryCashier
      : cashierOptionsQuery.data?.cashiers.find((cashier) => String(cashier.id) === appliedCashierId) ?? summaryCashier
    : undefined;
  const appliedCashierLabel = appliedCashier
    ? `${appliedCashier.name} (mã ${appliedFilters.cashierId})`
    : appliedFilters.cashierId
      ? `Mã ${appliedFilters.cashierId}`
      : "Tất cả thu ngân";
  const appliedDateRange = formatAppliedDateRange(appliedFilters);

  useEffect(() => {
    function restoreFiltersFromUrl() {
      const filters = readFiltersFromUrl();
      const pager = readPagerHistoryState(filters);
      setAppliedFilters(filters);
      setDraftFilters(filters);
      setCursorStack(pager.cursorStack);
      setPageIndex(pager.pageIndex);
      setFilterError("");
      setPagerRecoveryMessage("");
    }

    window.addEventListener("popstate", restoreFiltersFromUrl);
    return () => window.removeEventListener("popstate", restoreFiltersFromUrl);
  }, []);

  useEffect(() => {
    if (pageIndex === 0 || !cursor || !data || data.items.length > 0 || data.summary.matchedShifts === 0) return;

    const firstPage: PagerHistoryState = { filters: appliedFilters, cursorStack: [null], pageIndex: 0 };
    void queryClient.invalidateQueries({
      queryKey: ["/api/cashier-shifts/summary", appliedFilters, null],
      exact: true,
    });
    setCursorStack(firstPage.cursorStack);
    setPageIndex(firstPage.pageIndex);
    writePagerHistoryState(firstPage);
    setPagerRecoveryMessage("Trang ca đã lưu không còn khả dụng. Đã quay về trang ca mới nhất; bộ lọc vẫn được giữ nguyên.");
  }, [appliedFilters, cursor, data, pageIndex, queryClient]);

  function applyFilters(nextFilters: SummaryFilters) {
    const normalized = { ...nextFilters };
    if (sameFilters(normalized, appliedFilters)) {
      setDraftFilters(normalized);
      setFilterError("");
      return;
    }
    const params = new URLSearchParams();
    if (normalized.from) params.set("from", normalized.from);
    if (normalized.to) params.set("to", normalized.to);
    if (normalized.cashierId) params.set("cashierId", normalized.cashierId);
    const queryString = params.toString();
    const url = `${window.location.pathname}${queryString ? `?${queryString}` : ""}${window.location.hash}`;
    const currentState = window.history.state && typeof window.history.state === "object"
      ? window.history.state
      : {};
    window.history.pushState({
      ...currentState,
      [PAGER_HISTORY_STATE_KEY]: { filters: normalized, cursorStack: [null], pageIndex: 0 } satisfies PagerHistoryState,
    }, "", url);
    setDraftFilters(normalized);
    setAppliedFilters(normalized);
    setCursorStack([null]);
    setPageIndex(0);
    setFilterError("");
    setPagerRecoveryMessage("");
  }

  function goToNextPage() {
    if (!data?.nextCursor || query.isFetching) return;
    setPagerRecoveryMessage("");
    const nextCursor = data.nextCursor;
    const nextStack = [...cursorStack.slice(0, pageIndex + 1), nextCursor];
    const nextIndex = pageIndex + 1;
    setCursorStack(nextStack);
    setPageIndex(nextIndex);
    writePagerHistoryState({ filters: appliedFilters, cursorStack: nextStack, pageIndex: nextIndex });
  }

  function goToNewerPage() {
    if (pageIndex === 0 || query.isFetching) return;
    setPagerRecoveryMessage("");
    const nextIndex = pageIndex - 1;
    setPageIndex(nextIndex);
    writePagerHistoryState({ filters: appliedFilters, cursorStack, pageIndex: nextIndex });
  }

  function submitFilters(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draftFilters.cashierId && !isValidCashierId(draftFilters.cashierId)) {
      setFilterError("Mã thu ngân phải là số nguyên dương hợp lệ.");
      return;
    }
    if (draftFilters.from && draftFilters.to && draftFilters.from > draftFilters.to) {
      setFilterError("Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.");
      return;
    }
    applyFilters(draftFilters);
  }

  async function downloadSummary() {
    if (data?.summary.matchedShifts === 0) return;
    setIsExporting(true);
    setExportError("");
    try {
      const response = await fetch(makeSummaryExportUrl(appliedFilters), { credentials: "include" });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error ?? "Không thể tải tệp tổng hợp ca thu ngân.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ca-thu-ngan-${appliedFilters.from || "tat-ca"}-${appliedFilters.to || "tat-ca"}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Không thể tải tệp tổng hợp ca thu ngân.");
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 md:p-6" data-testid="site-admin-cashier-shift-summary">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-primary">Tài chính & báo cáo</p>
          <h1 className="mt-1 text-2xl font-semibold text-foreground">Tổng hợp ca thu ngân</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Chỉ xem ca và đối soát trong bãi được phân quyền. Lọc theo ngày mở ca và thu ngân; mỗi trang hiển thị tối đa 50 ca.
          </p>
          {query.dataUpdatedAt > 0 && (
            <p className="mt-2 text-xs text-muted-foreground" data-testid="cashier-shift-summary-last-updated">
              Cập nhật lần cuối: {dateTime.format(new Date(query.dataUpdatedAt))}
            </p>
          )}
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void downloadSummary()}
              disabled={isExporting || data?.summary.matchedShifts === 0}
              data-testid="button-export-cashier-shifts"
              className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground disabled:opacity-60"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {isExporting ? "Đang xuất..." : "Tải CSV"}
            </button>
            <button
              type="button"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
              className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />
              Làm mới
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            CSV gồm tất cả ca phù hợp với bộ lọc, kể cả các trang chưa mở.
          </p>
          {data?.summary.matchedShifts === 0 && (
            <div data-testid="status-cashier-shift-export-empty" className="max-w-full text-xs text-muted-foreground">
              <p>Không có ca phù hợp để tải.</p>
              {(appliedFilters.from || appliedFilters.to || appliedFilters.cashierId) && (
                <div className="mt-1 flex min-w-0 flex-col gap-1">
                  <span data-testid="text-cashier-shift-export-empty-dates" className="min-w-0 [overflow-wrap:anywhere]">
                    Ngày mở ca: {appliedDateRange}
                  </span>
                  <span data-testid="text-cashier-shift-export-empty-cashier" className="min-w-0 [overflow-wrap:anywhere]">
                    Thu ngân: {appliedCashierLabel}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </header>
      {exportError && (
        <section role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {exportError}
        </section>
      )}

      <form onSubmit={submitFilters} className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1.5fr_auto_auto]" aria-label="Bộ lọc ca thu ngân">
        <label className="grid gap-1.5 text-sm font-medium text-foreground">
          Từ ngày mở ca
          <input
            type="date"
            value={draftFilters.from}
            onChange={(event) => setDraftFilters((current) => ({ ...current, from: event.target.value }))}
            data-testid="input-cashier-shift-from-date"
            className="min-h-10 rounded-lg border border-border bg-background px-3 font-normal"
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium text-foreground">
          Đến ngày mở ca
          <input
            type="date"
            value={draftFilters.to}
            onChange={(event) => setDraftFilters((current) => ({ ...current, to: event.target.value }))}
            data-testid="input-cashier-shift-to-date"
            className="min-h-10 rounded-lg border border-border bg-background px-3 font-normal"
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium text-foreground">
          Thu ngân
          {cashierOptionsQuery.data ? (
            <select
              value={draftFilters.cashierId}
              onChange={(event) => setDraftFilters((current) => ({ ...current, cashierId: event.target.value }))}
              data-testid="select-cashier-shift-cashier"
              className="min-h-10 rounded-lg border border-border bg-background px-3 font-normal"
            >
              <option value="">Tất cả thu ngân</option>
              {cashierOptionsQuery.data.cashiers.map((cashier) => <option key={cashier.id} value={String(cashier.id)}>{cashier.name}</option>)}
            </select>
          ) : cashierOptionsQuery.isError ? (
            <input
              type="text"
              inputMode="numeric"
              value={draftFilters.cashierId}
              onChange={(event) => {
                setDraftFilters((current) => ({ ...current, cashierId: event.target.value }));
                setFilterError("");
              }}
              data-testid="input-cashier-shift-cashier-id"
              aria-label="Mã thu ngân"
              placeholder="Nhập mã thu ngân"
              className="min-h-10 rounded-lg border border-border bg-background px-3 font-normal"
            />
          ) : (
            <select
              value={draftFilters.cashierId}
              onChange={(event) => setDraftFilters((current) => ({ ...current, cashierId: event.target.value }))}
              data-testid="select-cashier-shift-cashier"
              disabled
              className="min-h-10 rounded-lg border border-border bg-background px-3 font-normal"
            >
              <option value="">{cashierOptionsQuery.isPending ? "Đang tải thu ngân..." : "Không có thu ngân"}</option>
            </select>
          )}
          {cashierOptionsQuery.isError && (
            <div className="flex flex-wrap items-center gap-2 text-xs font-normal text-muted-foreground">
              <span>Danh sách tên chưa tải được; có thể lọc bằng mã thu ngân.</span>
              <button
                type="button"
                onClick={() => void cashierOptionsQuery.refetch()}
                disabled={cashierOptionsQuery.isFetching}
                data-testid="button-retry-cashier-options"
                className="inline-flex items-center gap-1 text-primary underline underline-offset-2 disabled:opacity-60"
              >
                <RefreshCw className={`h-3 w-3 ${cashierOptionsQuery.isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
                {cashierOptionsQuery.isFetching ? "Đang tải..." : "Thử tải lại danh sách tên"}
              </button>
            </div>
          )}
        </label>
        <button
          type="submit"
          data-testid="button-apply-cashier-shift-filters"
          className="self-end rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground"
        >
          Áp dụng
        </button>
        <button
          type="button"
          data-testid="button-reset-cashier-shift-filters"
          onClick={() => applyFilters({ from: "", to: "", cashierId: "" })}
          disabled={!appliedFilters.from && !appliedFilters.to && !appliedFilters.cashierId}
          className="self-end rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground disabled:opacity-50"
        >
          Xóa lọc
        </button>
        {filterError && <p role="alert" className="text-sm text-destructive sm:col-span-2 xl:col-span-5">{filterError}</p>}
      </form>

      {query.isError && !data && (
        <section role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {query.error instanceof Error ? query.error.message : "Không thể tải dữ liệu ca thu ngân."}
          <button type="button" onClick={() => void query.refetch()} className="ml-3 underline">Thử lại</button>
        </section>
      )}
      {query.isPending && !data && (
        <section role="status" className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">Đang tải dữ liệu ca...</section>
      )}
      {data && (
        <>
          {pagerRecoveryMessage && (
            <section
              role="status"
              aria-live="polite"
              data-testid="status-cashier-shift-summary-page-recovered"
              className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-900"
            >
              {pagerRecoveryMessage}
            </section>
          )}
          {query.isError && (
            <section
              role="alert"
              data-testid="status-cashier-shift-summary-stale"
              className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-800"
            >
              Không thể cập nhật dữ liệu ca thu ngân. Các số liệu đang hiển thị là từ lần tải thành công gần nhất và có thể đã cũ.
            </section>
          )}
          {data.hasMore && (
            <section
              role="status"
              data-testid="status-cashier-shift-summary-truncated"
              className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-900"
            >
              Còn ca phù hợp chưa hiển thị. Chọn “Ca cũ hơn” để tiếp tục xem hoặc thu hẹp khoảng ngày hay thu ngân.
            </section>
          )}
          {data.items.length > 0 && (
            <section className="space-y-3" aria-label="Tổng quan ca thu ngân trên trang hiện tại" data-testid="cashier-shift-summary-current-page">
              <div>
                <h2 className="font-semibold text-foreground">Số liệu trên trang hiện tại</h2>
                <p className="mt-1 text-xs text-muted-foreground">Chỉ tính các ca đang hiển thị trong trang này.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Metric label="Ca đang mở trên trang này" value={String(data.pageSummary.openShifts)} icon={Clock3} />
                <Metric label="Ca đã chốt trên trang này" value={String(data.pageSummary.closedShifts)} icon={Clock3} />
                <Metric label="Tiền mặt trên trang này" value={currency.format(data.pageSummary.cashAmount)} icon={Banknote} testId="cashier-shift-page-cash-amount" />
                <Metric label="Ca lệch trên trang này" value={String(data.pageSummary.discrepancyShifts)} icon={AlertTriangle} />
              </div>
            </section>
          )}
          {data.summary.matchedShifts > 0 && (
            <section className="space-y-3" aria-label="Tổng số liệu của tất cả ca phù hợp" data-testid="cashier-shift-summary-all-matching">
              <div>
                <h2 className="font-semibold text-foreground">Tổng của tất cả ca phù hợp</h2>
                <p className="mt-1 text-xs text-muted-foreground">Theo bộ lọc ngày và thu ngân; không đổi khi chuyển trang.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Metric label="Tổng số ca phù hợp" value={String(data.summary.matchedShifts)} icon={Clock3} testId="cashier-shift-total-matched" />
                <Metric label="Ca đang mở (tất cả)" value={String(data.summary.openShifts)} icon={Clock3} testId="cashier-shift-total-open" />
                <Metric label="Ca đã chốt (tất cả)" value={String(data.summary.closedShifts)} icon={Clock3} testId="cashier-shift-total-closed" />
                <Metric label="Tổng tiền mặt đã thu" value={currency.format(data.summary.cashAmount)} icon={Banknote} testId="cashier-shift-total-cash-amount" />
                <Metric label="Giao dịch tiền mặt (tất cả)" value={String(data.summary.cashTransactionCount)} icon={Banknote} testId="cashier-shift-total-cash-transactions" />
                <Metric label="Chênh lệch ròng (tất cả)" value={currency.format(data.summary.cashDifference)} icon={Banknote} testId="cashier-shift-total-cash-difference" />
                <Metric label="Ca lệch (tất cả)" value={String(data.summary.discrepancyShifts)} icon={AlertTriangle} testId="cashier-shift-total-discrepancies" />
              </div>
            </section>
          )}
          <section className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div>
                <h2 className="font-semibold text-foreground">Ca gần đây</h2>
                {data.items.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {data.pageSummary.cashTransactionCount} giao dịch tiền mặt trên trang · Chênh lệch ròng {currency.format(data.pageSummary.cashDifference)}
                  </p>
                )}
              </div>
              <span data-testid="cashier-shift-summary-page-position" className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                Trang {pageIndex + 1} · {data.items.length} ca / {data.summary.matchedShifts} ca phù hợp
              </span>
            </div>
            {data.items.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1100px] text-left text-sm">
                  <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Nhân viên</th>
                      <th className="px-4 py-3">Trạng thái</th>
                      <th className="px-4 py-3">Mở / đóng</th>
                      <th className="px-4 py-3 text-right">Tiền đầu ca</th>
                      <th className="px-4 py-3 text-right">Tiền mặt thu</th>
                      <th className="px-4 py-3 text-right">Kỳ vọng trong két</th>
                      <th className="px-4 py-3 text-right">Đã kiểm đếm</th>
                      <th className="px-4 py-3 text-right">Chênh lệch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((shift) => (
                      <tr key={shift.id} data-testid={`cashier-shift-row-${shift.id}`} className="border-t border-border/70">
                        <td className="px-4 py-3 font-medium text-foreground">{shift.operatorName}</td>
                        <td className="px-4 py-3">
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${shift.status === "open" ? "bg-emerald-500/10 text-emerald-700" : "bg-muted text-muted-foreground"}`}>
                            {shift.status === "open" ? "Đang mở" : "Đã chốt"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{dateTime.format(new Date(shift.openedAt))} → {shift.closedAt ? dateTime.format(new Date(shift.closedAt)) : "—"}</td>
                        <td data-testid={`cashier-shift-opening-cash-${shift.id}`} className="px-4 py-3 text-right tabular-nums">{currency.format(shift.openingCash)}</td>
                        <td data-testid={`cashier-shift-cash-amount-${shift.id}`} className="px-4 py-3 text-right tabular-nums">
                          {currency.format(shift.cashAmount)}
                          <span className="ml-1 text-xs text-muted-foreground">({shift.cashTransactionCount})</span>
                        </td>
                        <td data-testid={`cashier-shift-expected-cash-${shift.id}`} className="px-4 py-3 text-right tabular-nums">
                          {shift.expectedCash === null ? "—" : currency.format(shift.expectedCash)}
                        </td>
                        <td data-testid={`cashier-shift-counted-cash-${shift.id}`} className="px-4 py-3 text-right tabular-nums">
                          {shift.countedCash === null ? "—" : currency.format(shift.countedCash)}
                        </td>
                        <td data-testid={`cashier-shift-cash-difference-${shift.id}`} className={`px-4 py-3 text-right tabular-nums ${shift.cashDifference !== null && shift.cashDifference !== 0 ? "font-semibold text-amber-700" : "text-muted-foreground"}`}>
                          {shift.cashDifference === null ? "—" : currency.format(shift.cashDifference)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-6 text-sm text-muted-foreground">
                <p data-testid="status-cashier-shift-summary-empty">
                  {data.summary.matchedShifts === 0
                    ? appliedFilters.from || appliedFilters.to || appliedFilters.cashierId
                      ? "Không có ca thu ngân phù hợp với bộ lọc đã chọn."
                      : "Bãi này chưa có ca thu ngân được ghi nhận."
                    : pageIndex > 0
                      ? "Không còn ca cũ hơn để hiển thị."
                      : appliedFilters.from || appliedFilters.to || appliedFilters.cashierId
                        ? "Không có ca thu ngân phù hợp với bộ lọc đã chọn."
                        : "Bãi này chưa có ca thu ngân được ghi nhận."}
                </p>
                {data.summary.matchedShifts === 0 && (appliedFilters.from || appliedFilters.to || appliedFilters.cashierId) && (
                  <div
                    data-testid="status-cashier-shift-no-match-filters"
                    className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs"
                  >
                    <span data-testid="text-cashier-shift-no-match-dates">
                      Ngày mở ca: {appliedDateRange}
                    </span>
                    <span
                      data-testid="text-cashier-shift-no-match-cashier"
                      className="min-w-0 [overflow-wrap:anywhere]"
                    >
                      Thu ngân: {appliedCashierLabel}
                    </span>
                  </div>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {data.nextCursor ? "Còn ca cũ hơn." : pageIndex > 0 ? "Đã đến ca cũ nhất." : "Đang hiển thị tất cả ca phù hợp."}
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={goToNewerPage} disabled={pageIndex === 0 || query.isFetching} className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50">Ca mới hơn</button>
                <button type="button" onClick={goToNextPage} disabled={!data.nextCursor || query.isFetching} className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50">Ca cũ hơn</button>
              </div>
            </div>
            <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
              Không hiển thị email, ghi chú riêng hoặc chi tiết từng giao dịch. Số tiền QR không gộp vào đối soát tiền mặt.
            </p>
          </section>
        </>
      )}
    </main>
  );
}
