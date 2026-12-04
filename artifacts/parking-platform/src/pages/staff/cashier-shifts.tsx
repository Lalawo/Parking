import { Fragment, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Banknote, CheckCircle2, Clock3, LoaderCircle, RefreshCw } from "lucide-react";
import {
  getGetCurrentCashierShiftQueryKey,
  getListCashierShiftHistoryQueryKey,
  useCloseCashierShift,
  useGetCurrentCashierShift,
  useListCashierShiftHistory,
  useOpenCashierShift,
} from "@workspace/api-client-react";
import { StaffWorkflowNav } from "@/components/staff/StaffWorkflowNav";
import { useAuthStore } from "@/store/auth-store";

const currency = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const dateTime = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });
const apiError = (error: unknown) => error instanceof Error ? error.message : "Không thể hoàn tất thao tác. Vui lòng thử lại.";

export default function StaffCashierShifts() {
  const user = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();
  const current = useGetCurrentCashierShift({ query: { queryKey: getGetCurrentCashierShiftQueryKey(), enabled: user?.role === "staff", refetchOnWindowFocus: true } });
  const history = useListCashierShiftHistory({ query: { queryKey: getListCashierShiftHistoryQueryKey(), enabled: user?.role === "staff", refetchOnWindowFocus: true } });
  const openShift = useOpenCashierShift();
  const closeShift = useCloseCashierShift();
  const [openingCash, setOpeningCash] = useState("");
  const [openingNote, setOpeningNote] = useState("");
  const [countedCash, setCountedCash] = useState("");
  const [closingNote, setClosingNote] = useState("");
  const [message, setMessage] = useState("");
  const [expandedShiftIds, setExpandedShiftIds] = useState<Set<number>>(() => new Set());
  const shift = current.data?.shift ?? null;
  const cashReceived = current.data?.cash.amount ?? 0;
  const expected = shift ? Number(shift.openingCash) + cashReceived : 0;
  const countValue = countedCash === "" ? null : Number(countedCash);
  const difference = countValue !== null && Number.isFinite(countValue) ? countValue - expected : null;

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getGetCurrentCashierShiftQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getListCashierShiftHistoryQueryKey() }),
    ]);
  };

  const submitOpen = async (event: FormEvent) => {
    event.preventDefault();
    setMessage("");
    try {
      await openShift.mutateAsync({ data: { openingCash: Number(openingCash), openingNote: openingNote.trim() || undefined } });
      setOpeningCash(""); setOpeningNote("");
      await refresh();
      setMessage("Đã mở ca. Các khoản tiền mặt xác nhận tiếp theo sẽ được ghi vào ca này.");
    } catch (error) { setMessage(apiError(error)); }
  };

  const submitClose = async (event: FormEvent) => {
    event.preventDefault();
    if (!shift) return;
    setMessage("");
    try {
      await closeShift.mutateAsync({
        id: shift.id,
        data: { countedCash: Number(countedCash), closingNote: closingNote.trim() || undefined },
      });
      setCountedCash(""); setClosingNote("");
      await refresh();
      setMessage("Đã chốt ca và lưu kết quả đối soát.");
    } catch (error) { setMessage(apiError(error)); }
  };

  return <main className="mx-auto max-w-6xl space-y-5" data-testid="staff-cashier-shifts">
    <header className="rounded-2xl border border-border bg-card p-5 sm:p-6">
      <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-primary"><Banknote className="h-4 w-4" /> Local Operator · Thu ngân</p>
      <h1 className="mt-2 text-2xl font-extrabold tracking-tight">Mở ca, bàn giao và chốt ca</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Mỗi nhân viên quản lý ca của chính mình tại bãi được cấp. Tiền QR được giữ riêng, không cộng vào két tiền mặt.</p>
    </header>
    <StaffWorkflowNav current="/staff/shifts" />

    {message && <div role={openShift.isError || closeShift.isError ? "alert" : "status"} className={`rounded-xl border p-3 text-sm ${openShift.isError || closeShift.isError ? "border-destructive/30 bg-destructive/5 text-destructive" : "border-emerald-500/30 bg-emerald-500/5 text-emerald-800 dark:text-emerald-200"}`} data-testid="shift-action-message">{message}</div>}

    {current.isLoading ? <div role="status" className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Đang tải ca của bạn…</div>
      : current.isError ? <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">Không tải được trạng thái ca. <button className="font-bold underline" onClick={() => void current.refetch()}>Thử lại</button></div>
        : shift ? <section className="grid gap-4 lg:grid-cols-[1.15fr_.85fr]">
          <article className="rounded-xl border border-emerald-500/30 bg-card p-5" data-testid="open-cashier-shift">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><p className="text-xs font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Ca đang mở · #{shift.id}</p><h2 className="mt-1 text-lg font-bold">Bắt đầu {dateTime.format(new Date(shift.openedAt))}</h2></div>
              <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">Đang nhận giao dịch</span>
            </div>
            <dl className="mt-5 grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg bg-muted/50 p-3"><dt className="text-xs text-muted-foreground">Tiền đầu ca</dt><dd className="mt-1 font-bold">{currency.format(Number(shift.openingCash))}</dd></div>
              <div className="rounded-lg bg-muted/50 p-3"><dt className="text-xs text-muted-foreground">Tiền mặt đã xác nhận</dt><dd className="mt-1 font-bold">{currency.format(cashReceived)}</dd><dd className="text-xs text-muted-foreground">{current.data?.cash.transactionCount ?? 0} giao dịch</dd></div>
              <div className="rounded-lg bg-primary/5 p-3"><dt className="text-xs text-muted-foreground">Két tiền mặt kỳ vọng</dt><dd className="mt-1 font-bold text-primary">{currency.format(expected)}</dd></div>
            </dl>
            <p className="mt-3 rounded-lg border border-border p-3 text-xs text-muted-foreground">QR toàn bãi từ lúc mở ca: {current.data?.qrLotWide.transactionCount ?? 0} giao dịch · {currency.format(current.data?.qrLotWide.amount ?? 0)}. Đây chỉ là số tham khảo toàn bãi, không quy cho nhân viên và không cộng vào két tiền mặt.</p>
            <form onSubmit={submitClose} className="mt-5 space-y-3 border-t border-border pt-4">
              <h3 className="font-bold">Kiểm đếm và chốt ca</h3>
              <label className="grid gap-1 text-xs font-semibold">Tiền mặt thực đếm (VND)
                <input required type="number" min="0" step="1" max="9999999999" value={countedCash} onChange={(event) => setCountedCash(event.target.value)} className="rounded-lg border border-input bg-background px-3 py-2 text-sm" data-testid="input-shift-counted-cash" />
              </label>
              <label className="grid gap-1 text-xs font-semibold">Ghi chú bàn giao (không bắt buộc)
                <textarea maxLength={500} rows={2} value={closingNote} onChange={(event) => setClosingNote(event.target.value)} className="rounded-lg border border-input bg-background px-3 py-2 text-sm" />
              </label>
              {difference !== null && <p className={`rounded-lg p-3 text-sm font-bold ${difference === 0 ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-amber-500/10 text-amber-800 dark:text-amber-200"}`} data-testid="shift-cash-difference">Chênh lệch: {currency.format(difference)}</p>}
              {difference !== null && difference !== 0 && closingNote.trim().length < 8 && <p className="text-xs text-amber-800 dark:text-amber-200">Ghi chú giải trình chênh lệch tối thiểu 8 ký tự.</p>}
              <button disabled={closeShift.isPending || countValue === null || !Number.isSafeInteger(countValue) || (difference !== null && difference !== 0 && closingNote.trim().length < 8)} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50" data-testid="button-close-cashier-shift">
                {closeShift.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Chốt ca
              </button>
            </form>
          </article>
          <article className="rounded-xl border border-border bg-card p-5">
            <h2 className="font-bold">Nguyên tắc ghi nhận</h2>
            <ul className="mt-4 space-y-3 text-sm text-muted-foreground">
              <li><Clock3 className="mr-2 inline h-4 w-4 text-primary" />Mỗi nhân viên chỉ có một ca đang mở.</li>
              <li>Chỉ giao dịch tiền mặt thành công được xác nhận trong ca mới cộng vào tiền mặt kỳ vọng.</li>
              <li>Ca đã chốt không thể sửa hoặc chốt lại; kết quả và ghi chú được lưu trong lịch sử.</li>
              <li>QR được báo riêng theo toàn bãi, không tính vào két tiền mặt cá nhân.</li>
            </ul>
          </article>
        </section>
        : <form onSubmit={submitOpen} className="max-w-2xl rounded-xl border border-border bg-card p-5" data-testid="open-cashier-shift-form">
          <div className="flex items-start gap-3"><AlertCircle className="mt-0.5 h-5 w-5 text-primary" /><div><h2 className="font-bold">Chưa có ca đang mở</h2><p className="mt-1 text-sm text-muted-foreground">Nhập số tiền đầu ca để bắt đầu ghi nhận đối soát tiền mặt.</p></div></div>
          <label className="mt-5 grid gap-1 text-xs font-semibold">Tiền đầu ca (VND)
            <input required type="number" min="0" step="1" max="9999999999" value={openingCash} onChange={(event) => setOpeningCash(event.target.value)} className="rounded-lg border border-input bg-background px-3 py-2 text-sm" data-testid="input-shift-opening-cash" />
          </label>
          <label className="mt-3 grid gap-1 text-xs font-semibold">Ghi chú mở ca (không bắt buộc)
            <textarea maxLength={300} rows={2} value={openingNote} onChange={(event) => setOpeningNote(event.target.value)} className="rounded-lg border border-input bg-background px-3 py-2 text-sm" />
          </label>
          <button disabled={openShift.isPending || openingCash === "" || !Number.isSafeInteger(Number(openingCash))} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50" data-testid="button-open-cashier-shift">
            {openShift.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Banknote className="h-4 w-4" />} Mở ca
          </button>
        </form>}

    <section className="rounded-xl border border-border bg-card p-5" aria-labelledby="cashier-shift-history">
      <div className="flex items-center justify-between gap-3"><div><h2 id="cashier-shift-history" className="font-bold">Lịch sử 20 ca đã chốt</h2><p className="text-xs text-muted-foreground">Tiền mặt và QR toàn bãi được báo riêng theo khoảng thời gian từng ca. Các ca nhân viên có thể chồng thời gian, không cộng các dòng QR giữa các ca.</p></div><button type="button" onClick={() => void history.refetch()} disabled={history.isFetching} aria-label="Làm mới lịch sử ca" className="rounded-lg border border-border p-2 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${history.isFetching ? "animate-spin" : ""}`} /></button></div>
      {history.isLoading ? <p role="status" className="mt-4 text-sm text-muted-foreground">Đang tải lịch sử…</p>
        : history.isError ? <p role="alert" className="mt-4 text-sm text-destructive">Không tải được lịch sử ca.</p>
           : !(history.data?.length) ? <p className="mt-4 rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground">Chưa có ca nào được chốt.</p>
              : <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[980px] text-left text-sm"><thead className="text-xs text-muted-foreground"><tr><th className="p-2">Mã ca / thời gian</th><th className="p-2">Tiền mặt kỳ vọng</th><th className="p-2">Tiền mặt thực đếm</th><th className="p-2">Chênh lệch tiền mặt</th><th className="p-2">QR giao dịch</th><th className="p-2">QR toàn bãi</th><th className="p-2">Biên nhận</th></tr></thead><tbody>{history.data.map(({ shift: item, cashTransactions, qrLotWide }) => {
                const isExpanded = expandedShiftIds.has(item.id);
                return <Fragment key={item.id}>
                  <tr className="border-t border-border align-top">
                    <td className="p-2 font-semibold">#{item.id}<span className="mt-1 block text-xs font-normal text-muted-foreground">{dateTime.format(new Date(item.openedAt))}<br />đến {item.closedAt ? dateTime.format(new Date(item.closedAt)) : "—"}</span></td>
                    <td className="p-2 tabular-nums">{item.expectedCash === null ? "—" : currency.format(Number(item.expectedCash))}</td>
                    <td className="p-2 tabular-nums">{item.countedCash === null ? "—" : currency.format(Number(item.countedCash))}</td>
                    <td className={`p-2 font-bold tabular-nums ${Number(item.cashDifference) === 0 ? "text-emerald-700 dark:text-emerald-300" : "text-amber-800 dark:text-amber-200"}`}>{item.cashDifference === null ? "—" : currency.format(Number(item.cashDifference))}</td>
                    <td className="p-2 tabular-nums">{qrLotWide.transactionCount}</td>
                    <td className="p-2"><span className="font-semibold tabular-nums">{currency.format(qrLotWide.amount)}</span><span className="mt-1 block text-[11px] text-muted-foreground">Toàn bãi · không quy cho nhân viên</span></td>
                    <td className="p-2"><button type="button" aria-expanded={isExpanded} onClick={() => setExpandedShiftIds((previous) => {
                      const next = new Set(previous);
                      if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
                      return next;
                    })} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted">{isExpanded ? "Ẩn" : "Xem"} ({cashTransactions.length})</button></td>
                  </tr>
                  {isExpanded && <tr className="border-t border-border bg-muted/20">
                    <td colSpan={7} className="p-3">
                      {!cashTransactions.length ? <p className="text-sm text-muted-foreground">Ca này chưa có giao dịch tiền mặt thành công.</p>
                        : <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
                          <thead className="text-xs text-muted-foreground"><tr><th className="p-2">Mã giao dịch</th><th className="p-2">Số tiền</th><th className="p-2">Giờ xác nhận</th><th className="p-2">Người xác nhận</th><th className="p-2">Mã biên nhận / lý do</th></tr></thead>
                          <tbody>{cashTransactions.map((transaction) => <tr key={transaction.id} className="border-t border-border align-top">
                            <td className="p-2 font-semibold">#{transaction.id}</td>
                            <td className="p-2 font-semibold tabular-nums">{currency.format(transaction.amount)}</td>
                            <td className="p-2">{dateTime.format(new Date(transaction.confirmedAt))}</td>
                            <td className="p-2">{transaction.confirmedByName ?? `Tài khoản #${transaction.confirmedByUserId ?? "—"}`}</td>
                            <td className="p-2">{transaction.receiptReference && <span className="block font-medium">Mã: {transaction.receiptReference}</span>}{transaction.reason ?? "Không có lý do được lưu"}</td>
                          </tr>)}</tbody>
                        </table></div>}
                    </td>
                  </tr>}
                </Fragment>;
              })}</tbody></table></div>}
    </section>
  </main>;
}
