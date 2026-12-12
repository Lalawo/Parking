import { useState, type FormEvent } from "react";
import { useSearchTransactions, getSearchTransactionsQueryKey } from "@workspace/api-client-react";
import type { SearchTransactionsParams, TransactionSearchItem } from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import {
  AlertCircle,
  ArrowDownUp,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Filter,
  Link2,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  Wallet,
} from "lucide-react";

type TxStatus = NonNullable<SearchTransactionsParams["status"]>;
type AnomalyFilter = NonNullable<SearchTransactionsParams["anomaly"]>;
type ReconciledTransaction = TransactionSearchItem & {
  orderReference?: string | null;
  providerReference?: string | null;
  sessionStatus?: string | null;
  exitAuthorizationStatus?: string | null;
  reconciliationStatus?: "matched" | "paid_not_exited" | "mismatch" | "pending" | "failed" | "refunded";
  pricingSnapshot?: { promotionId?: number | null; baseAmount?: number; discountAmount?: number; totalAmount?: number; promotionReason?: string | null; approvedById?: number | null } | null;
};

const STATUS_FILTERS: { value: TxStatus | ""; label: string }[] = [
  { value: "", label: "Tất cả trạng thái" },
  { value: "pending", label: "Đang chờ" },
  { value: "succeeded", label: "Thành công" },
  { value: "failed", label: "Thất bại" },
  { value: "refunded", label: "Đã hoàn tiền" },
];

const STATUS_META: Record<TxStatus, { label: string; className: string }> = {
  pending: { label: "Đang chờ", className: "border-amber-300 bg-amber-50 text-amber-800" },
  succeeded: { label: "Thành công", className: "border-teal-200 bg-teal-50 text-teal-800" },
  failed: { label: "Thất bại", className: "border-rose-200 bg-rose-50 text-rose-800" },
  refunded: { label: "Đã hoàn tiền", className: "border-violet-200 bg-violet-50 text-violet-800" },
};

const METHOD_META: Record<string, { label: string; Icon: typeof Wallet }> = {
  cash: { label: "Tiền mặt", Icon: CircleDollarSign },
  qr: { label: "Quét mã QR", Icon: QrCode },
  card: { label: "Thẻ", Icon: CreditCard },
  wallet: { label: "Ví điện tử", Icon: Wallet },
};

function formatMoney(amount: number) {
  return new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(amount);
}

function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function toBoundary(date: string, end = false) {
  if (!date) return undefined;
  return `${date}T${end ? "23:59:59.999" : "00:00:00.000"}+07:00`;
}

function readTransactionPrefill() {
  const params = new URLSearchParams(window.location.search);
  const transactionId = params.get("transactionId") ?? "";
  const lotId = params.get("lotId") ?? "";
  return {
    transactionId: /^\d+$/.test(transactionId) && Number(transactionId) > 0 ? transactionId : "",
    lotId: /^\d+$/.test(lotId) && Number(lotId) > 0 ? lotId : "",
  };
}

function TransactionRow({
  item,
  auditPath,
  transactionPath,
}: {
  item: ReconciledTransaction;
  auditPath: string;
  transactionPath: string;
}) {
  const status = STATUS_META[item.status];
  const method = METHOD_META[item.paymentMethod] ?? { label: item.paymentMethod, Icon: Wallet };
  const MethodIcon = method.Icon;
  const [formOpen, setFormOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState("");
  const [requestMessage, setRequestMessage] = useState("");
  const [requestBusy, setRequestBusy] = useState(false);
  const requestType = item.status === "pending" && item.paymentMethod === "cash" ? "cash_confirmation" : "refund";
  const canRequest = requestType === "cash_confirmation" || item.status === "succeeded";
  const returnTo = `${transactionPath}?transactionId=${item.id}&lotId=${item.lotId}`;
  const auditParams = new URLSearchParams({
    lotId: String(item.lotId),
    transactionId: String(item.id),
    returnTo,
  });

  const submitAdjustmentRequest = async (event: FormEvent) => {
    event.preventDefault();
    setRequestBusy(true);
    setRequestMessage("");
    try {
      const response = await fetch("/api/transactions/adjustment-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId: item.id, requestType, reason, evidenceReference: evidence }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Không gửi được yêu cầu.");
      setRequestMessage("Đã gửi yêu cầu chờ phê duyệt.");
      setReason(""); setEvidence(""); setFormOpen(false);
    } catch (error) {
      setRequestMessage(error instanceof Error ? error.message : "Không gửi được yêu cầu.");
    } finally { setRequestBusy(false); }
  };

  return (
    <tr className={`group border-b border-[#e7e9e5] align-top transition-colors hover:bg-[#f5f7f3] ${item.needsReview ? "bg-[#fffaf0]" : ""}`}
      data-testid={`row-transaction-${item.id}`}>
      <td className="px-5 py-4">
        <div className="flex min-w-[168px] items-start gap-3">
          <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${item.needsReview ? "bg-[#fff0ca] text-[#986112]" : "bg-[#eaf2ed] text-[#2d6651]"}`}>
            {item.needsReview ? <ShieldAlert className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
          </span>
          <div>
            <p className="font-mono text-[13px] font-bold tracking-tight text-[#24332d]" data-testid={`text-transaction-id-${item.id}`}>
              TX-{item.id}
            </p>
            <p className="mt-1 text-xs text-[#7a8780]">{formatDate(item.createdAt)}</p>
            {item.orderReference && <p className="mt-1 max-w-[190px] truncate font-mono text-[10px] text-[#536b5c]" title={item.orderReference}>Order: {item.orderReference}</p>}
            {item.providerReference && <p className="mt-1 max-w-[190px] truncate font-mono text-[10px] text-[#7a8780]" title={item.providerReference}>Cổng: {item.providerReference}</p>}
          </div>
        </div>
      </td>
      <td className="px-5 py-4">
        <p className="font-mono text-[13px] font-semibold text-[#34443c]" data-testid={`text-session-id-${item.id}`}>
          SES-{item.sessionId}
        </p>
        <p className="mt-1 text-xs text-[#7a8780]">Mã lượt gửi xe</p>
      </td>
      <td className="px-5 py-4">
        <p className="max-w-[190px] truncate text-sm font-semibold text-[#34443c]" title={item.lotName}>{item.lotName}</p>
        <p className="mt-1 text-xs text-[#7a8780]">{item.partnerName}</p>
      </td>
      <td className="px-5 py-4">
        <p className="whitespace-nowrap font-mono text-sm font-bold tabular-nums text-[#26362f]" data-testid={`text-amount-${item.id}`}>
          {formatMoney(item.amount)}
        </p>
        {item.pricingSnapshot?.promotionId && <div className="mt-1 text-xs text-[#536b5c]" data-testid={`transaction-discount-${item.id}`}>
          <p>Giá gốc {formatMoney(item.pricingSnapshot.baseAmount ?? item.amount)} · giảm {formatMoney(item.pricingSnapshot.discountAmount ?? 0)}</p>
          <p>{item.pricingSnapshot.promotionReason || "Ưu đãi đã duyệt"} · duyệt bởi {item.pricingSnapshot.approvedById ? `tài khoản #${item.pricingSnapshot.approvedById}` : "Super Admin"}</p>
        </div>}
        <div className="mt-1.5 flex items-center gap-1.5 text-xs text-[#78857e]">
          <MethodIcon className="h-3.5 w-3.5" />
          {method.label}
        </div>
      </td>
      <td className="px-5 py-4">
        <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold ${status.className}`}
          data-testid={`status-transaction-${item.id}`}>
          {item.status === "succeeded" && <Check className="h-3 w-3" />}
          {item.status === "pending" && <Clock3 className="h-3 w-3" />}
          {status.label}
        </span>
        {item.failureReason && <p className="mt-2 max-w-[210px] text-xs leading-5 text-rose-700">{item.failureReason}</p>}
        {item.refundedAt && <p className="mt-2 text-xs text-violet-700">Hoàn lúc {formatDate(item.refundedAt)}</p>}
      </td>
      <td className="px-5 py-4">
        {item.needsReview ? (
          <div className="max-w-[210px]">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#fff0ca] px-2 py-1 text-[11px] font-bold text-[#80500c]">
              <ShieldAlert className="h-3.5 w-3.5" /> Cần rà soát
            </span>
            {item.reviewReason && <p className="mt-2 text-xs leading-5 text-[#765d35]" data-testid={`text-review-reason-${item.id}`}>{item.reviewReason}</p>}
          </div>
        ) : <span className="text-xs text-[#9aa49e]">—</span>}
        <p className="mt-2 text-[11px] font-semibold text-[#536b5c]">
          {item.reconciliationStatus === "paid_not_exited" ? "Đã thu · chưa xác nhận xe ra"
            : item.reconciliationStatus === "mismatch" ? "Lệch dữ liệu"
            : item.reconciliationStatus === "matched" ? (item.sessionStatus === "completed" ? "Đã ra bãi" : "Đã đối chiếu") : ""}
        </p>
        {item.exitAuthorizationStatus && <p className="mt-1 text-[10px] text-[#7a8780]">Quyền ra: {item.exitAuthorizationStatus.replaceAll("_", " ")}</p>}
      </td>
      <td className="px-5 py-4">
        {canRequest ? <>
          <button type="button" onClick={() => setFormOpen((open) => !open)} className="rounded-md border border-[#cbd9cf] px-2.5 py-1.5 text-xs font-semibold text-[#355c45] hover:bg-[#f0f5f1]">
            {requestType === "cash_confirmation" ? "Gửi xác nhận tiền mặt" : "Yêu cầu hoàn phí"}
          </button>
          {formOpen && <form onSubmit={submitAdjustmentRequest} className="mt-2 min-w-56 space-y-2">
            <textarea required minLength={8} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Lý do (ít nhất 8 ký tự)" className="w-full rounded border p-2 text-xs"/>
            <input required minLength={3} maxLength={300} value={evidence} onChange={(event) => setEvidence(event.target.value)} placeholder="Mã chứng từ / tham chiếu" className="w-full rounded border p-2 text-xs"/>
            <button disabled={requestBusy} className="rounded bg-[#285c42] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{requestBusy ? "Đang gửi…" : "Gửi để duyệt"}</button>
          </form>}
        </> : <span className="text-xs text-[#9aa49e]">—</span>}
        {requestMessage && <p role="status" className="mt-2 max-w-56 text-xs text-[#355c45]">{requestMessage}</p>}
        {item.paymentMethod === "cash" && (
          <a href={`${auditPath}?${auditParams.toString()}`}
            data-testid={`link-transaction-cash-audit-${item.id}`}
            className="mt-2 inline-flex text-xs font-semibold text-[#315c46] underline decoration-[#a9c0ae] underline-offset-2 hover:text-[#203f2e]">
            Nhật ký từ chối tiền mặt
          </a>
        )}
      </td>
    </tr>
  );
}

function SkeletonRows() {
  return (
    <div className="divide-y divide-[#e7e9e5]" aria-label="Đang tải giao dịch" data-testid="loading-transactions">
      {[0, 1, 2, 3, 4].map((row) => (
        <div key={row} className="grid grid-cols-2 gap-5 px-5 py-5 md:grid-cols-6">
          {[0, 1, 2, 3, 4, 5].map((cell) => (
            <div key={cell} className="h-8 animate-pulse rounded-md bg-[#edf0eb]" />
          ))}
        </div>
      ))}
    </div>
  );
}

export default function LotTransactions() {
  const user = useAuthStore((state) => state.user);
  const isPartnerAdmin = user?.role === "partner_admin";
  const transactionPath = isPartnerAdmin ? "/partner/transactions" : "/lot/transactions";
  const auditPath = isPartnerAdmin ? "/partner/audit-logs" : "/lot/audit-logs";
  const [prefill] = useState(readTransactionPrefill);
  const [draftId, setDraftId] = useState(prefill.transactionId);
  const [draftSession, setDraftSession] = useState("");
  const [draftReference, setDraftReference] = useState("");
  const [draftLot, setDraftLot] = useState(prefill.lotId);
  const [draftStatus, setDraftStatus] = useState<TxStatus | "">("");
  const [draftAnomaly, setDraftAnomaly] = useState<AnomalyFilter>("all");
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [filters, setFilters] = useState<SearchTransactionsParams>({
    ...(prefill.transactionId ? { transactionId: Number(prefill.transactionId) } : {}),
    ...(prefill.lotId ? { lotId: Number(prefill.lotId) } : {}),
    page: 1,
    pageSize: 20,
  });

  const { data, isLoading, isFetching, isError, error, refetch } = useSearchTransactions(filters, {
    query: { queryKey: getSearchTransactionsQueryKey(filters) },
  });
  const reportTotals = data as (NonNullable<typeof data> & {
    succeededAmount: number; refundedAmount: number; qrSucceededAmount: number; qrWithReferenceAmount: number;
  }) | undefined;

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsedId = draftId.trim() ? Number(draftId.trim()) : undefined;
    setFilters({
      ...(parsedId && Number.isInteger(parsedId) && parsedId > 0 ? { transactionId: parsedId } : {}),
      ...(Number(draftSession) > 0 ? { sessionId: Number(draftSession) } : {}),
      ...(Number(draftLot) > 0 ? { lotId: Number(draftLot) } : {}),
      ...(draftReference.trim() ? { reference: draftReference.trim() } : {}),
      ...(draftStatus ? { status: draftStatus } : {}),
      ...(draftAnomaly !== "all" ? { anomaly: draftAnomaly } : {}),
      ...(draftFrom ? { from: toBoundary(draftFrom) } : {}),
      ...(draftTo ? { to: toBoundary(draftTo, true) } : {}),
      page: 1,
      pageSize: 20,
    });
  };

  const clearFilters = () => {
    setDraftId("");
    setDraftSession("");
    setDraftReference("");
    setDraftLot("");
    setDraftStatus("");
    setDraftAnomaly("all");
    setDraftFrom("");
    setDraftTo("");
    setFilters({ page: 1, pageSize: 20 });
  };

  const goToPage = (page: number) => setFilters((current) => ({ ...current, page }));
  const page = data?.page ?? filters.page ?? 1;
  const pageCount = data?.pageCount ?? 0;
  const firstRecord = data?.total ? (page - 1) * (data.pageSize || 20) + 1 : 0;
  const lastRecord = data?.total ? Math.min(page * (data.pageSize || 20), data.total) : 0;

  return (
    <main className="min-h-[100dvh] space-y-6 pb-10" data-testid="page-payment-transactions">
      <header className="relative overflow-hidden rounded-2xl border border-[#dce4dd] bg-[#f2f6f1] px-6 py-6 md:px-8 md:py-7">
        <div className="pointer-events-none absolute -right-8 -top-14 h-56 w-56 rounded-full border-[26px] border-[#dfe9e0] opacity-70" />
        <div className="pointer-events-none absolute right-20 top-10 h-24 w-24 rounded-full border border-[#d5e1d6]" />
        <div className="relative flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
          <div>
            <div className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.15em] text-[#587263]">
              <span className="h-px w-6 bg-[#789482]" /> {isPartnerAdmin ? "Partner Admin" : "Site Admin"} <span className="text-[#a0aaa3]">/</span> Tài chính
            </div>
            <h1 className="text-2xl font-black tracking-tight text-[#20332a] sm:text-[30px]">Giao dịch thanh toán</h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-[#62736a]">
              Đối chiếu từng khoản thanh toán với đúng lượt gửi xe. Phạm vi bãi được xác định từ phiên đăng nhập.
            </p>
          </div>
          <div className="flex items-center gap-2 self-start rounded-lg border border-[#d7e1d9] bg-[#fbfcfa] px-3 py-2 text-xs font-medium text-[#52665a] sm:self-auto">
            <span className="h-2 w-2 rounded-full bg-[#3c8a67]" />
            Dữ liệu giao dịch qua API
          </div>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Tổng quan giao dịch">
        <div className="flex items-center justify-between rounded-xl border border-[#e1e7e1] bg-[#fbfcfa] px-3 py-3 sm:px-5 sm:py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[#7b8980]">Tổng giao dịch phù hợp</p>
            <p className="mt-2 font-mono text-xl font-bold sm:text-2xl tabular-nums text-[#23372c]" data-testid="text-transaction-total">
              {data ? data.total.toLocaleString("vi-VN") : "—"}
            </p>
          </div>
          <span className="hidden h-10 w-10 shrink-0 items-center sm:flex justify-center rounded-xl bg-[#e8f0e9] text-[#456b53]"><ArrowDownUp className="h-5 w-5" /></span>
        </div>
        <div className="flex items-center justify-between rounded-xl border border-[#eadfbe] bg-[#fffaf0] px-3 py-3 sm:px-5 sm:py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[#927442]">Cần rà soát</p>
            <p className="mt-2 font-mono text-xl font-bold sm:text-2xl tabular-nums text-[#73551f]" data-testid="text-review-total">
              {data ? data.needsReviewTotal.toLocaleString("vi-VN") : "—"}
            </p>
          </div>
          <span className="hidden h-10 w-10 shrink-0 items-center sm:flex justify-center rounded-xl bg-[#fff0ca] text-[#956617]"><ShieldAlert className="h-5 w-5" /></span>
        </div>
        <div className="flex items-center justify-between rounded-xl border border-[#dce7df] bg-[#f4f8f4] px-3 py-3 sm:px-5 sm:py-4">
          <div><p className="text-xs font-semibold uppercase tracking-[0.08em] text-[#7b8980]">QR có mã tham chiếu</p>
            <p className="mt-2 font-mono text-lg font-bold tabular-nums text-[#23372c]">{reportTotals ? formatMoney(reportTotals.qrWithReferenceAmount) : "—"}</p>
            <p className="text-[10px] text-[#77847c]">Tổng QR thành công: {reportTotals ? formatMoney(reportTotals.qrSucceededAmount) : "—"}</p>
          </div><QrCode className="h-5 w-5 text-[#456b53]" />
        </div>
        <div className="flex items-center justify-between rounded-xl border border-[#e7dff0] bg-[#faf7fd] px-3 py-3 sm:px-5 sm:py-4">
          <div><p className="text-xs font-semibold uppercase tracking-[0.08em] text-[#7b8980]">Đã hoàn tiền</p>
            <p className="mt-2 font-mono text-lg font-bold tabular-nums text-violet-800">{reportTotals ? formatMoney(reportTotals.refundedAmount) : "—"}</p>
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-[#e0e6e0] bg-[#fbfcfa]">
        <div className="border-b border-[#e7ebe6] px-5 py-4">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-[#587263]" />
            <h2 className="text-sm font-bold text-[#2b3d33]">Bộ lọc giao dịch</h2>
            <span className="ml-auto text-[11px] text-[#849087]">Chọn điều kiện rồi áp dụng</span>
          </div>
        </div>
        <form onSubmit={applyFilters} className="grid gap-4 p-5 sm:grid-cols-2 xl:grid-cols-4 xl:items-end">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-[#5d6d63]">Mã giao dịch chính xác</span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8b978f]" />
              <input type="number" min="1" inputMode="numeric" value={draftId} onChange={(event) => setDraftId(event.target.value)}
                placeholder="Ví dụ: 2048" aria-label="Tìm theo mã giao dịch" data-testid="input-transaction-id"
                className="h-10 w-full rounded-lg border border-[#dbe2dc] bg-white pl-9 pr-3 font-mono text-sm text-[#2d3c33] outline-none transition focus:border-[#6d9079] focus:ring-2 focus:ring-[#6d9079]/15" />
            </div>
          </label>
          <label className="block"><span className="mb-1.5 block text-xs font-semibold text-[#5d6d63]">Mã lượt</span>
            <input type="number" min="1" value={draftSession} onChange={(event) => setDraftSession(event.target.value)} className="h-10 w-full rounded-lg border border-[#dbe2dc] bg-white px-3 font-mono text-sm" />
          </label>
          <label className="block"><span className="mb-1.5 block text-xs font-semibold text-[#5d6d63]">Mã bãi (trong phạm vi)</span>
            <input type="number" min="1" value={draftLot} onChange={(event) => setDraftLot(event.target.value)} className="h-10 w-full rounded-lg border border-[#dbe2dc] bg-white px-3 font-mono text-sm" />
          </label>
          <label className="block"><span className="mb-1.5 block text-xs font-semibold text-[#5d6d63]">Order / mã tham chiếu cổng</span>
            <input value={draftReference} onChange={(event) => setDraftReference(event.target.value)} placeholder="Mã order hoặc provider reference" className="h-10 w-full rounded-lg border border-[#dbe2dc] bg-white px-3 text-sm" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-[#5d6d63]">Trạng thái</span>
            <select value={draftStatus} onChange={(event) => setDraftStatus(event.target.value as TxStatus | "")}
              aria-label="Lọc trạng thái giao dịch" data-testid="select-transaction-status"
              className="h-10 w-full rounded-lg border border-[#dbe2dc] bg-white px-3 text-sm text-[#34443b] outline-none focus:border-[#6d9079] focus:ring-2 focus:ring-[#6d9079]/15">
              {STATUS_FILTERS.map((option) => <option key={option.value || "all"} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-[#5d6d63]">Đối chiếu</span>
            <select value={draftAnomaly} onChange={(event) => setDraftAnomaly(event.target.value as AnomalyFilter)}
              aria-label="Lọc giao dịch cần rà soát" data-testid="select-transaction-review"
              className="h-10 w-full rounded-lg border border-[#dbe2dc] bg-white px-3 text-sm text-[#34443b] outline-none focus:border-[#6d9079] focus:ring-2 focus:ring-[#6d9079]/15">
              <option value="all">Tất cả giao dịch</option>
              <option value="review">Chỉ cần rà soát</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-[#5d6d63]">Từ ngày</span>
            <div className="relative">
              <CalendarDays className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8b978f]" />
              <input type="date" value={draftFrom} onChange={(event) => setDraftFrom(event.target.value)} aria-label="Ngày bắt đầu"
                data-testid="input-transaction-from" className="h-10 w-full rounded-lg border border-[#dbe2dc] bg-white pl-9 pr-2 text-sm text-[#34443b] outline-none focus:border-[#6d9079] focus:ring-2 focus:ring-[#6d9079]/15" />
            </div>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-[#5d6d63]">Đến ngày</span>
            <div className="relative">
              <CalendarDays className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8b978f]" />
              <input type="date" value={draftTo} onChange={(event) => setDraftTo(event.target.value)} aria-label="Ngày kết thúc"
                data-testid="input-transaction-to" className="h-10 w-full rounded-lg border border-[#dbe2dc] bg-white pl-9 pr-2 text-sm text-[#34443b] outline-none focus:border-[#6d9079] focus:ring-2 focus:ring-[#6d9079]/15" />
            </div>
          </label>
          <div className="flex gap-2 xl:justify-end">
            <button type="submit" data-testid="button-apply-filters" className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-[#315c46] px-4 text-sm font-bold text-white transition hover:bg-[#274c39] focus:outline-none focus:ring-2 focus:ring-[#315c46]/30 xl:flex-none">
              <Search className="h-4 w-4" /> Lọc
            </button>
            <button type="button" onClick={clearFilters} data-testid="button-clear-filters" className="h-10 rounded-lg border border-[#dbe2dc] px-3 text-xs font-semibold text-[#66756b] transition hover:bg-[#f0f3ef] focus:outline-none focus:ring-2 focus:ring-[#6d9079]/20">
              Xóa
            </button>
          </div>
        </form>
      </section>

      <section className="overflow-hidden rounded-xl border border-[#e0e6e0] bg-[#fbfcfa]" aria-label="Danh sách giao dịch">
        <div className="flex flex-col gap-3 border-b border-[#e7ebe6] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#2b3d33]">Sổ giao dịch</h2>
            <p className="mt-1 text-xs text-[#849087]">Mỗi dòng liên kết trực tiếp tới mã lượt gửi xe</p>
          </div>
          <button type="button" onClick={() => void refetch()} disabled={isFetching} data-testid="button-refresh-transactions"
            className="inline-flex h-9 items-center justify-center gap-2 self-start rounded-lg border border-[#dbe2dc] bg-white px-3 text-xs font-semibold text-[#52665a] transition hover:bg-[#f2f5f1] disabled:cursor-wait disabled:opacity-60 sm:self-auto">
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} /> Làm mới
          </button>
        </div>

        {isError ? (
          <div className="flex flex-col items-center px-6 py-14 text-center" role="alert" data-testid="error-transactions">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-700"><AlertCircle className="h-5 w-5" /></span>
            <h3 className="mt-4 text-sm font-bold text-[#35453c]">Không thể tải giao dịch</h3>
            <p className="mt-1 max-w-md text-xs leading-5 text-[#77847c]">{error instanceof Error ? error.message : "Đã xảy ra lỗi khi truy vấn dữ liệu giao dịch."}</p>
            <button type="button" onClick={() => void refetch()} data-testid="button-retry-transactions" className="mt-4 rounded-lg bg-[#315c46] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#274c39]">
              Thử tải lại
            </button>
          </div>
        ) : isLoading ? (
          <SkeletonRows />
        ) : !data?.items.length ? (
          <div className="flex flex-col items-center px-6 py-14 text-center" data-testid="empty-transactions">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#edf2ed] text-[#708276]"><Search className="h-5 w-5" /></span>
            <h3 className="mt-4 text-sm font-bold text-[#35453c]">Không có giao dịch phù hợp</h3>
            <p className="mt-1 max-w-sm text-xs leading-5 text-[#77847c]">Thử thay đổi bộ lọc hoặc xóa điều kiện để xem lại dữ liệu trong phạm vi bãi được cấp quyền.</p>
            <button type="button" onClick={clearFilters} data-testid="button-empty-clear-filters" className="mt-4 rounded-lg border border-[#dbe2dc] px-4 py-2 text-xs font-semibold text-[#52665a] transition hover:bg-[#f2f5f1]">Xóa bộ lọc</button>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#6d9079]"
              tabIndex={0} role="region" aria-label="Bảng giao dịch có thể cuộn ngang trên màn hình nhỏ" data-testid="transaction-table-scroll">
              <table className="w-full min-w-[1080px] border-collapse text-left">
                <thead className="bg-[#f3f6f2]">
                  <tr className="border-b border-[#e4e9e3] text-[10px] font-bold uppercase tracking-[0.1em] text-[#78867d]">
                    <th scope="col" className="px-5 py-3.5">Giao dịch / tham chiếu</th>
                    <th scope="col" className="px-5 py-3.5">Lượt gửi xe</th>
                    <th scope="col" className="px-5 py-3.5">Bãi / đối tác</th>
                    <th scope="col" className="px-5 py-3.5">Số tiền / phương thức</th>
                    <th scope="col" className="px-5 py-3.5">Trạng thái</th>
                    <th scope="col" className="px-5 py-3.5">Rà soát</th>
                    <th scope="col" className="px-5 py-3.5">Yêu cầu</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => <TransactionRow key={item.id} item={item as ReconciledTransaction} auditPath={auditPath} transactionPath={transactionPath} />)}
                </tbody>
              </table>
            </div>
            <footer className="flex flex-col gap-3 border-t border-[#e7ebe6] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-[#7b8980]" data-testid="text-pagination-range">
                Đang hiển thị <span className="font-semibold text-[#46584d]">{firstRecord.toLocaleString("vi-VN")}–{lastRecord.toLocaleString("vi-VN")}</span> trên {data.total.toLocaleString("vi-VN")} giao dịch
              </p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => goToPage(page - 1)} disabled={page <= 1} aria-label="Trang trước" data-testid="button-page-previous"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#dbe2dc] text-[#63736a] transition hover:bg-[#f0f3ef] disabled:cursor-not-allowed disabled:opacity-40">
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="min-w-[100px] text-center font-mono text-xs text-[#66756b]" data-testid="text-page-number">Trang {page} / {pageCount || 1}</span>
                <button type="button" onClick={() => goToPage(page + 1)} disabled={page >= pageCount} aria-label="Trang sau" data-testid="button-page-next"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#dbe2dc] text-[#63736a] transition hover:bg-[#f0f3ef] disabled:cursor-not-allowed disabled:opacity-40">
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </footer>
          </>
        )}
      </section>
      <p className="flex items-center justify-center gap-2 px-4 text-center text-[11px] leading-5 text-[#8a968e]" data-testid="text-scope-note">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" /> Trạng thái hiển thị theo bản ghi giao dịch từ hệ thống; trang này không suy luận thanh toán hoàn tất từ trạng thái vé.
      </p>
    </main>
  );
}
