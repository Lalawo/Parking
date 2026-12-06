import { useState } from "react";
import { Download } from "lucide-react";
import {
  Button, CardLink, DataTable, Feedback, Hint, LoadState, Page, Pager, SelectInput, Stat, StatusBadge, Tabs, TextInput,
  downloadCsv, fetchAll, fmtDateTime, fmtMoney, fmtNumber, labelsToOptions, qs, useAction, useLoad, useQueryParam, useSites, type CardSite,
} from "./shared";
import { FeesTab, type Master } from "./catalog";

/**
 * Card Fees & Deposits: every amount collected or paid back for a card (issue fee, replacement, lost or damaged
 * card fee, deposit collected, refunded or kept) with its receipt code, plus the deposits still held.
 */
type FeeRow = {
  id: number; transactionCode: string; cardId: number | null; cardCode: string | null; lotName: string; feeType: string; feeTypeLabel: string; amount: number;
  paymentMethod: string; paymentMethodLabel: string; status: string; payerName: string | null; collectorName: string | null; collectedAt: string; notes: string | null;
};
type FeeList = {
  items: FeeRow[]; total: number; totalAmount: number; byType: Array<{ feeType: string; label: string; count: number; amount: number }>;
  labels: { feeTypes: Record<string, string>; paymentMethods: Record<string, string> };
};
type DepositRow = { id: number; cardId: number; cardCode: string; cardStatus: string; cardStatusLabel: string; lotName: string; amount: number; status: string; statusLabel: string; heldAt: string; settledAt: string | null; notes: string | null };
type DepositList = { items: DepositRow[]; total: number; byStatus: Array<{ status: string; label: string; count: number; amount: number }>; statusLabels: Record<string, string> };

function SiteFilter({ sites, value, onChange }: { sites: CardSite[]; value: string; onChange: (value: string) => void }) {
  if (sites.length <= 1) return null;
  return <div className="w-56"><SelectInput ariaLabel="Bãi xe" value={value} onChange={onChange} placeholder="Mọi bãi" options={sites.map((site) => ({ value: site.siteId, label: site.name }))} /></div>;
}

function TransactionsTab({ sites }: { sites: CardSite[] }) {
  const [filters, setFilters] = useState({ lotId: "", feeType: "", paymentMethod: "", from: "", to: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const list = useLoad<FeeList>(`/cards/finance/transactions${qs({ ...query, page, pageSize: 25 })}`);
  const exporting = useAction();
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  const exportCsv = () => exporting.run(async () => {
    const rows = await fetchAll<FeeRow>(`/cards/finance/transactions${qs(query)}`);
    downloadCsv(`phieu-thu-the-${new Date().toISOString().slice(0, 10)}.csv`, ["Mã phiếu", "Thời điểm", "Thẻ", "Bãi xe", "Khoản thu", "Số tiền", "Hình thức", "Người nộp", "Người thu", "Ghi chú"],
      rows.map((row) => [row.transactionCode, fmtDateTime(row.collectedAt), row.cardCode, row.lotName, row.feeTypeLabel, row.amount, row.paymentMethodLabel, row.payerName, row.collectorName, row.notes]));
    return rows.length;
  }, (count) => `Đã xuất ${fmtNumber(count)} phiếu thu.`);
  return <div className="space-y-4">
    <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
      <SiteFilter sites={sites} value={filters.lotId} onChange={(lotId) => apply({ lotId })} />
      <div className="w-44"><SelectInput ariaLabel="Khoản thu" value={filters.feeType} onChange={(feeType) => apply({ feeType })} placeholder="Mọi khoản thu" options={labelsToOptions(list.data?.labels.feeTypes)} /></div>
      <div className="w-40"><SelectInput ariaLabel="Hình thức" value={filters.paymentMethod} onChange={(paymentMethod) => apply({ paymentMethod })} placeholder="Mọi hình thức" options={labelsToOptions(list.data?.labels.paymentMethods)} /></div>
      <TextInput className="w-36" type="date" aria-label="Từ ngày" value={filters.from} onChange={(event) => apply({ from: event.target.value })} />
      <TextInput className="w-36" type="date" aria-label="Đến ngày" value={filters.to} onChange={(event) => apply({ to: event.target.value })} />
      <TextInput className="w-52" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã phiếu, mã thẻ, người nộp" />
      <Button type="submit" variant="outline">Tìm</Button>
      <Button type="button" variant="outline" data-testid="button-export-fees" disabled={exporting.busy} onClick={() => void exportCsv()}><Download className="mr-1.5 h-4 w-4" />Tải CSV</Button>
    </form>
    {list.data && <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Tổng thu thuần trong bộ lọc" value={fmtMoney(list.data.totalAmount)} hint={`${fmtNumber(list.data.total)} phiếu`} />
      {list.data.byType.map((row) => <Stat key={row.feeType} label={row.label} value={fmtMoney(row.amount)} hint={`${fmtNumber(row.count)} phiếu`} tone={row.amount < 0 ? "bad" : undefined} />)}
    </section>}
    <Feedback error={list.error || exporting.error} notice={exporting.notice} />
    <DataTable testId="table-card-fees-all" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1150} empty="Chưa có khoản thu nào trong bộ lọc này." columns={[
      { header: "Mã phiếu", cell: (row) => <div><p className="font-mono text-xs font-semibold">{row.transactionCode}</p><p className="text-[11px] text-muted-foreground">{fmtDateTime(row.collectedAt)}</p></div> },
      { header: "Thẻ", cell: (row) => <CardLink id={row.cardId} code={row.cardCode} /> },
      { header: "Bãi xe", cell: (row) => row.lotName },
      { header: "Khoản thu", cell: (row) => row.feeTypeLabel },
      { header: "Số tiền", className: "text-right", cell: (row) => <span className={row.amount < 0 ? "font-semibold text-red-600" : "font-semibold"}>{fmtMoney(row.amount)}</span> },
      { header: "Hình thức", cell: (row) => row.paymentMethodLabel },
      { header: "Người nộp / người thu", cell: (row) => <span className="text-xs">{row.payerName ?? "—"} / {row.collectorName ?? "—"}</span> },
      { header: "Ghi chú", cell: (row) => <span className="block max-w-[220px] text-xs text-muted-foreground">{row.notes ?? ""}</span> },
    ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

function DepositsTab({ sites }: { sites: CardSite[] }) {
  const [filters, setFilters] = useState({ lotId: "", status: "HELD", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const list = useLoad<DepositList>(`/cards/finance/deposits${qs({ ...query, page, pageSize: 25 })}`);
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  return <div className="space-y-4">
    <Hint>Tiền cọc được thu khi cấp thẻ, chuyển sang thẻ mới khi đổi thẻ, hoàn hoặc giữ lại khi thu hồi. Tiền cọc không được tính là doanh thu cho tới khi bị giữ lại.</Hint>
    <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
      <SiteFilter sites={sites} value={filters.lotId} onChange={(lotId) => apply({ lotId })} />
      <div className="w-48"><SelectInput testId="select-deposit-status" ariaLabel="Trạng thái cọc" value={filters.status} onChange={(status) => apply({ status })} options={[{ value: "ALL", label: "Mọi trạng thái" }, ...labelsToOptions(list.data?.statusLabels)]} /></div>
      <TextInput className="w-52" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã thẻ, serial" />
      <Button type="submit" variant="outline">Tìm</Button>
    </form>
    {list.data && <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {list.data.byStatus.map((row) => <Stat key={row.status} label={row.label} value={fmtMoney(row.amount)} hint={`${fmtNumber(row.count)} thẻ`} tone={row.status === "HELD" ? "warn" : undefined} />)}
    </section>}
    <Feedback error={list.error} />
    <DataTable testId="table-deposits" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1000} empty="Không có khoản cọc nào trong bộ lọc này." columns={[
      { header: "Thẻ", cell: (row) => <div><CardLink id={row.cardId} code={row.cardCode} /><p className="mt-0.5"><StatusBadge status={row.cardStatus} label={row.cardStatusLabel} /></p></div> },
      { header: "Bãi xe", cell: (row) => row.lotName },
      { header: "Số tiền", className: "text-right", cell: (row) => <span className="font-semibold">{fmtMoney(row.amount)}</span> },
      { header: "Trạng thái", cell: (row) => <StatusBadge status={row.status} label={row.statusLabel} testId={`status-deposit-${row.id}`} /> },
      { header: "Thu lúc", cell: (row) => <span className="text-xs">{fmtDateTime(row.heldAt)}</span> },
      { header: "Tất toán lúc", cell: (row) => <span className="text-xs">{fmtDateTime(row.settledAt)}</span> },
      { header: "Ghi chú", cell: (row) => <span className="text-xs text-muted-foreground">{row.notes ?? ""}</span> },
    ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

export default function CardFinancePage() {
  const { sites } = useSites();
  const master = useLoad<Master>("/cards/master");
  const [tab, setTab] = useQueryParam("tab", "transactions");
  return <Page testId="page-cards-finance" title="Phí và tiền cọc thẻ"
    description="Các khoản thu chi gắn với thẻ: phí cấp, phí đổi, phí mất hoặc hỏng thẻ, thu, hoàn và giữ lại tiền cọc. Mỗi khoản có mã phiếu và người thu.">
    <Tabs tabs={[{ key: "transactions", label: "Phiếu thu chi" }, { key: "deposits", label: "Tiền cọc" }, { key: "fees", label: "Biểu phí" }]} value={tab} onChange={setTab} />
    {tab === "transactions" && <TransactionsTab sites={sites} />}
    {tab === "deposits" && <DepositsTab sites={sites} />}
    {tab === "fees" && (master.data ? <FeesTab master={master.data} sites={sites} /> : <LoadState loading={master.loading} error={master.error} onRetry={master.reload} />)}
  </Page>;
}
