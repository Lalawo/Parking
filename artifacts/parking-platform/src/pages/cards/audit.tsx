import { useState } from "react";
import { Download } from "lucide-react";
import {
  AUDIT_ACTION_LABELS, AUDIT_ENTITY_LABELS, Button, DataTable, Feedback, Hint, LoadState, Modal, Page, Pager, Panel, SelectInput, SiteSelect, Stat, StatusBadge, Tabs, TextInput,
  api, downloadCsv, fetchAll, fmtDate, fmtDateTime, fmtMoney, fmtNumber, laneLabel, qs, todayVn, addDays, useAction, useCardsRole, useLoad, useQueryParam, useSiteChoice, useSites, type CardSite,
} from "./shared";
import { AuditTable } from "./audit-table";
import type { AuditRow } from "./card-actions";
import type { CardRow } from "./inventory";
import type { AccessEventRow } from "./access";

/**
 * Card Reports & Audit Logs: numbers per site and warehouse, CSV exports of the shared card ledger,
 * the audit trail, and (Super Admin) the one-off move of legacy card data into the new module.
 */
type Dashboard = {
  byLot: Array<{ siteId: number; name: string; inStock: number; activeCards: number; blockedCards: number; openRequests: number; openIncidents: number; syncVersion: number | null; syncStatus: string | null; syncStatusLabel: string | null }>;
  cards: { total: number; byStatus: Record<string, number>; labels: Record<string, string> };
};
type Warehouse = { id: number; code: string; name: string; typeLabel: string; byStatus: Record<string, number>; inStock: number; total: number; status: string };
type EntitlementRow = { id: number; entitlementCode: string; typeLabel: string; holderDisplay: string | null; lotName: string; validFrom: string; validTo: string | null; statusLabel: string; plates: string[]; cardCodes: string[] };
type FeeSummary = { total: number; totalAmount: number; byType: Array<{ feeType: string; label: string; count: number; amount: number }> };
type EventSummary = { total: number; byDecision: Record<string, number>; labels: { decisions: Record<string, string> } };
const stamp = () => todayVn();

function ReportsTab({ sites }: { sites: CardSite[] }) {
  const [siteId, setSiteId] = useSiteChoice(sites);
  const [range, setRange] = useState({ from: addDays(todayVn(), -29), to: todayVn() });
  const scope = { lotId: siteId };
  const dashboard = useLoad<Dashboard>(`/cards/dashboard${qs(scope)}`);
  const warehouses = useLoad<{ items: Warehouse[] }>("/cards/warehouses");
  const fees = useLoad<FeeSummary>(`/cards/finance/transactions${qs({ ...scope, ...range, pageSize: 1 })}`);
  const events = useLoad<EventSummary>(`/cards/access/events${qs({ ...scope, ...range, pageSize: 1 })}`);
  const expiring = useLoad<{ items: EntitlementRow[]; total: number }>(`/cards/entitlements${qs({ ...scope, status: "ACTIVE", expiringDays: 30, pageSize: 50 })}`);
  const exporting = useAction();
  const labels = dashboard.data?.cards.labels ?? {};
  const statuses = Object.keys(labels);

  const exportCards = () => exporting.run(async () => {
    const rows = await fetchAll<CardRow>(`/cards${qs(scope)}`);
    downloadCsv(`the-${stamp()}.csv`, ["Mã thẻ", "UID", "Serial", "Sản phẩm", "Loại thẻ", "Công nghệ", "Lô", "Kho hiện tại", "Trạng thái", "Người đang dùng", "Đối tượng", "Cập nhật"],
      rows.map((row) => [row.cardCode, row.cardUid ?? row.uidMasked, row.cardSerial, row.productName, row.cardTypeName, row.credentialKind, row.batchCode, row.warehouseName, row.statusLabel, row.holder?.name, row.holder?.targetTypeLabel, fmtDateTime(row.updatedAt)]));
    return rows.length;
  }, (count) => `Đã xuất ${fmtNumber(count)} thẻ.`);
  const exportEvents = () => exporting.run(async () => {
    const rows = await fetchAll<AccessEventRow>(`/cards/access/events${qs({ ...scope, ...range })}`);
    downloadCsv(`luot-ra-vao-${range.from}-${range.to}.csv`, ["Thời điểm", "Bãi xe", "Làn", "Chiều", "Nhận diện", "Thẻ", "Biển số", "Kết quả", "Lý do", "Nguồn", "Người vận hành", "Mã sự kiện"],
      rows.map((row) => [fmtDateTime(row.occurredAt), row.lotName, laneLabel(row.lane), row.directionLabel, row.credentialLabel, row.cardCode, row.plateNumber, row.decisionLabel, row.reasonLabel, row.sourceLabel, row.operatorName, row.eventId]));
    return rows.length;
  }, (count) => `Đã xuất ${fmtNumber(count)} lượt ra vào.`);
  const exportEntitlements = () => exporting.run(async () => {
    const rows = await fetchAll<EntitlementRow>(`/cards/entitlements${qs({ ...scope, status: "ALL" })}`);
    downloadCsv(`quyen-gui-xe-${stamp()}.csv`, ["Mã quyền", "Loại", "Người, xe, đơn vị", "Bãi cấp", "Từ ngày", "Đến ngày", "Trạng thái", "Biển số", "Thẻ"],
      rows.map((row) => [row.entitlementCode, row.typeLabel, row.holderDisplay, row.lotName, fmtDate(row.validFrom), row.validTo ? fmtDate(row.validTo) : "Không thời hạn", row.statusLabel, row.plates.join(" "), row.cardCodes.join(" ")]));
    return rows.length;
  }, (count) => `Đã xuất ${fmtNumber(count)} quyền gửi xe.`);
  const exportSites = () => {
    downloadCsv(`the-theo-bai-${stamp()}.csv`, ["Bãi xe", "Trong kho", "Đang sử dụng", "Khóa, mất, hỏng", "Yêu cầu đang mở", "Sự cố chờ xử lý", "Gói đồng bộ", "Trạng thái đồng bộ"],
      (dashboard.data?.byLot ?? []).map((row) => [row.name, row.inStock, row.activeCards, row.blockedCards, row.openRequests, row.openIncidents, row.syncVersion ? `v${row.syncVersion}` : "", row.syncStatusLabel]));
  };

  return <div className="space-y-5">
    <div className="flex flex-wrap items-end gap-2">
      {sites.length > 1 && <div className="w-64"><SiteSelect sites={sites} value={siteId} onChange={setSiteId} allowAll testId="select-report-site" /></div>}
      <label className="text-xs text-muted-foreground">Từ ngày<TextInput type="date" value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })} /></label>
      <label className="text-xs text-muted-foreground">Đến ngày<TextInput type="date" value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })} /></label>
    </div>
    <Feedback error={exporting.error} notice={exporting.notice} />

    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Tổng số thẻ trong phạm vi" value={fmtNumber(dashboard.data?.cards.total ?? 0)} />
      <Stat label="Tổng thu thuần trong kỳ" value={fmtMoney(fees.data?.totalAmount ?? 0)} hint={`${fmtNumber(fees.data?.total ?? 0)} phiếu thu chi`} />
      <Stat label="Lượt ra vào trong kỳ" value={fmtNumber(events.data?.total ?? 0)} hint={`Từ chối ${fmtNumber(events.data?.byDecision.DENIED ?? 0)} · thủ công ${fmtNumber(events.data?.byDecision.MANUAL_OVERRIDE ?? 0)}`} />
      <Stat label="Quyền hết hạn trong 30 ngày" value={fmtNumber(expiring.data?.total ?? 0)} tone={expiring.data?.total ? "warn" : undefined} />
    </section>

    <Panel title="Thẻ theo trạng thái" actions={<Button type="button" size="sm" variant="outline" data-testid="button-export-cards" disabled={exporting.busy} onClick={() => void exportCards()}><Download className="mr-1.5 h-4 w-4" />Tải danh sách thẻ</Button>}>
      <LoadState loading={dashboard.loading && !dashboard.data} error={dashboard.error} onRetry={dashboard.reload} />
      <div className="flex flex-wrap gap-2">
        {statuses.map((status) => <span key={status} className="inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm"><StatusBadge status={status} label={labels[status]} /><strong>{fmtNumber(dashboard.data?.cards.byStatus[status] ?? 0)}</strong></span>)}
      </div>
    </Panel>

    <Panel title="Theo bãi xe" actions={<Button type="button" size="sm" variant="outline" onClick={exportSites}><Download className="mr-1.5 h-4 w-4" />Tải CSV</Button>}>
      <DataTable testId="table-report-sites" rows={dashboard.data?.byLot ?? []} rowKey={(row) => row.siteId} loading={dashboard.loading} minWidth={900} columns={[
        { header: "Bãi xe", cell: (row) => <span className="font-medium">{row.name}</span> },
        { header: "Trong kho", className: "text-right", cell: (row) => fmtNumber(row.inStock) },
        { header: "Đang sử dụng", className: "text-right", cell: (row) => fmtNumber(row.activeCards) },
        { header: "Khóa, mất, hỏng", className: "text-right", cell: (row) => fmtNumber(row.blockedCards) },
        { header: "Yêu cầu đang mở", className: "text-right", cell: (row) => fmtNumber(row.openRequests) },
        { header: "Sự cố chờ xử lý", className: "text-right", cell: (row) => fmtNumber(row.openIncidents) },
        { header: "Đồng bộ", cell: (row) => row.syncStatus ? <span className="text-xs"><span className="font-mono">v{row.syncVersion}</span> · {row.syncStatusLabel}</span> : <span className="text-xs text-muted-foreground">Chưa có</span> },
      ]} />
    </Panel>

    <Panel title="Tồn kho theo kho">
      <DataTable testId="table-report-warehouses" rows={warehouses.data?.items ?? []} rowKey={(row) => row.id} loading={warehouses.loading} minWidth={900} columns={[
        { header: "Kho", cell: (row) => <div><p className="font-medium">{row.name}</p><p className="text-[11px] text-muted-foreground">{row.code} · {row.typeLabel}</p></div> },
        { header: "Sẵn sàng cấp", className: "text-right", cell: (row) => <strong>{fmtNumber(row.inStock)}</strong> },
        { header: "Tổng thẻ thuộc kho", className: "text-right", cell: (row) => fmtNumber(row.total) },
        { header: "Theo trạng thái", cell: (row) => <span className="text-xs">{Object.entries(row.byStatus).map(([status, total]) => `${labels[status] ?? status}: ${total}`).join(" · ") || "—"}</span> },
      ]} />
    </Panel>

    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title={`Thu chi theo khoản (${fmtDate(range.from)} đến ${fmtDate(range.to)})`}>
        <ul className="space-y-1.5 text-sm">
          {(fees.data?.byType ?? []).map((row) => <li key={row.feeType} className="flex justify-between gap-3"><span>{row.label} <span className="text-xs text-muted-foreground">({fmtNumber(row.count)} phiếu)</span></span><strong className={row.amount < 0 ? "text-red-600" : ""}>{fmtMoney(row.amount)}</strong></li>)}
          {!fees.data?.byType.length && <li className="text-muted-foreground">Không có khoản thu chi nào trong kỳ.</li>}
        </ul>
      </Panel>
      <Panel title={`Lượt ra vào theo kết quả (${fmtDate(range.from)} đến ${fmtDate(range.to)})`} actions={<Button type="button" size="sm" variant="outline" data-testid="button-export-events" disabled={exporting.busy} onClick={() => void exportEvents()}><Download className="mr-1.5 h-4 w-4" />Tải CSV</Button>}>
        <ul className="space-y-1.5 text-sm">
          {Object.entries(events.data?.labels.decisions ?? {}).map(([decision, label]) => <li key={decision} className="flex justify-between gap-3"><StatusBadge status={decision} label={label} /><strong>{fmtNumber(events.data?.byDecision[decision] ?? 0)}</strong></li>)}
        </ul>
      </Panel>
    </div>

    <Panel title="Quyền gửi xe hết hạn trong 30 ngày" actions={<Button type="button" size="sm" variant="outline" data-testid="button-export-entitlements" disabled={exporting.busy} onClick={() => void exportEntitlements()}><Download className="mr-1.5 h-4 w-4" />Tải toàn bộ quyền</Button>}>
      <DataTable testId="table-report-expiring" rows={expiring.data?.items ?? []} rowKey={(row) => row.id} loading={expiring.loading} minWidth={900} empty="Không có quyền nào sắp hết hạn." columns={[
        { header: "Mã quyền", cell: (row) => <span className="font-mono text-xs">{row.entitlementCode}</span> },
        { header: "Loại", cell: (row) => row.typeLabel },
        { header: "Người, xe, đơn vị", cell: (row) => row.holderDisplay ?? "—" },
        { header: "Bãi", cell: (row) => row.lotName },
        { header: "Hết hạn", cell: (row) => <strong>{fmtDate(row.validTo)}</strong> },
        { header: "Xe / thẻ", cell: (row) => <span className="font-mono text-xs">{[...row.plates, ...row.cardCodes].join(", ") || "—"}</span> },
      ]} />
    </Panel>
  </div>;
}

function AuditTab({ sites }: { sites: CardSite[] }) {
  const [filters, setFilters] = useState({ lotId: "", entityType: "", action: "", from: "", to: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const list = useLoad<{ items: AuditRow[]; total: number; entityTypes: string[]; actions: string[] }>(`/cards/audit${qs({ ...query, page, pageSize: 50 })}`);
  const exporting = useAction();
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  const exportCsv = () => exporting.run(async () => {
    const rows = await fetchAll<AuditRow>(`/cards/audit${qs(query)}`);
    downloadCsv(`nhat-ky-the-${stamp()}.csv`, ["Thời điểm", "Người thực hiện", "Vai trò", "Phạm vi", "Hành động", "Đối tượng", "Mã đối tượng", "Thẻ", "Bãi xe", "Lý do", "Chứng từ", "Trước", "Sau", "Nguồn", "IP"],
      rows.map((row) => [fmtDateTime(row.createdAt), row.actorName, row.actorRole, row.actorScope, AUDIT_ACTION_LABELS[row.action] ?? row.action, AUDIT_ENTITY_LABELS[row.entityType] ?? row.entityType, row.entityId,
        row.cardCode, row.lotName, row.reason, row.requestRef, row.before ? JSON.stringify(row.before) : "", row.after ? JSON.stringify(row.after) : "", row.source, row.ipAddress]));
    return rows.length;
  }, (count) => `Đã xuất ${fmtNumber(count)} dòng nhật ký.`);
  return <div className="space-y-4">
    <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
      {sites.length > 1 && <div className="w-52"><SelectInput ariaLabel="Bãi xe" value={filters.lotId} onChange={(lotId) => apply({ lotId })} placeholder="Mọi bãi" options={sites.map((site) => ({ value: site.siteId, label: site.name }))} /></div>}
      <div className="w-48"><SelectInput testId="select-audit-entity" ariaLabel="Đối tượng" value={filters.entityType} onChange={(entityType) => apply({ entityType })} placeholder="Mọi đối tượng"
        options={(list.data?.entityTypes ?? []).map((value) => ({ value, label: AUDIT_ENTITY_LABELS[value] ?? value }))} /></div>
      <div className="w-48"><SelectInput ariaLabel="Hành động" value={filters.action} onChange={(action) => apply({ action })} placeholder="Mọi hành động"
        options={(list.data?.actions ?? []).map((value) => ({ value, label: AUDIT_ACTION_LABELS[value] ?? value }))} /></div>
      <TextInput className="w-36" type="date" aria-label="Từ ngày" value={filters.from} onChange={(event) => apply({ from: event.target.value })} />
      <TextInput className="w-36" type="date" aria-label="Đến ngày" value={filters.to} onChange={(event) => apply({ to: event.target.value })} />
      <TextInput className="w-56" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Chứng từ, lý do, mã thẻ, người làm" />
      <Button type="submit" variant="outline">Tìm</Button>
      <Button type="button" variant="outline" data-testid="button-export-audit" disabled={exporting.busy} onClick={() => void exportCsv()}><Download className="mr-1.5 h-4 w-4" />Tải CSV</Button>
    </form>
    <Hint>Nhật ký chỉ được ghi thêm, không sửa hay xóa. Mỗi dòng gồm người làm, vai trò và phạm vi, đối tượng, dữ liệu trước và sau, lý do, chứng từ, nguồn thao tác và địa chỉ IP.</Hint>
    <Feedback error={list.error || exporting.error} notice={exporting.notice} />
    <AuditTable rows={list.data?.items ?? []} loading={list.loading} />
    <Pager page={page} pageSize={50} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

type Preview = { legacyStockCards: number; legacyStockAlreadyInCards: number; passesWithCardNumber: number; passesNotYetInCards: number };
type MigrationReport = { legacyMigrated: number; legacySkipped: string[]; passCardsCreated: number; passesLinked: number; passErrors: string[]; sitesTouched: number; remaining: Preview };

function MigrationTab() {
  const preview = useLoad<Preview>("/cards/migration/preview");
  const [confirming, setConfirming] = useState(false);
  const [report, setReport] = useState<MigrationReport | null>(null);
  const action = useAction(preview.reload);
  const run = async () => {
    const result = await action.run(() => api<MigrationReport>("/cards/migration/run", { body: {} }));
    setConfirming(false);
    if (result) setReport(result);
  };
  const data = preview.data;
  return <div className="space-y-4">
    <Hint>Chuyển dữ liệu thẻ của phiên bản trước sang sổ thẻ mới: thẻ trong kho thẻ cũ (Card & Pass) và số thẻ, RFID ghi trên vé tháng. Chạy lại nhiều lần an toàn: thẻ đã chuyển hoặc trùng UID được bỏ qua, không tạo bản sao khách hàng, xe hay vé tháng.</Hint>
    <LoadState loading={preview.loading && !data} error={preview.error} onRetry={preview.reload} />
    {data && <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Thẻ trong kho cũ chưa chuyển" value={fmtNumber(data.legacyStockCards)} tone={data.legacyStockCards ? "warn" : "good"} />
      <Stat label="Trong số đó đã có UID ở kho mới" value={fmtNumber(data.legacyStockAlreadyInCards)} hint="Sẽ được bỏ qua" />
      <Stat label="Vé tháng có ghi số thẻ" value={fmtNumber(data.passesWithCardNumber)} />
      <Stat label="Vé tháng chưa có thẻ ở kho mới" value={fmtNumber(data.passesNotYetInCards)} tone={data.passesNotYetInCards ? "warn" : "good"} />
    </section>}
    <Button type="button" data-testid="button-run-migration" disabled={action.busy || !data || (!data.legacyStockCards && !data.passesNotYetInCards)} onClick={() => setConfirming(true)}>Chạy chuyển dữ liệu</Button>
    <Feedback error={action.error} />
    {report && <Panel title="Kết quả lượt chuyển dữ liệu" testId="panel-migration-report">
      <ul className="space-y-1 text-sm">
        <li>Thẻ kho cũ đã chuyển: <strong>{fmtNumber(report.legacyMigrated)}</strong>, bỏ qua <strong>{fmtNumber(report.legacySkipped.length)}</strong></li>
        <li>Thẻ tạo từ vé tháng: <strong>{fmtNumber(report.passCardsCreated)}</strong>, vé tháng đã liên kết thẻ: <strong>{fmtNumber(report.passesLinked)}</strong></li>
        <li>Số bãi được tạo lại gói đồng bộ: <strong>{fmtNumber(report.sitesTouched)}</strong></li>
      </ul>
      {[...report.legacySkipped, ...report.passErrors].length > 0 && <ul className="mt-3 max-h-48 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs text-muted-foreground">
        {[...report.legacySkipped, ...report.passErrors].map((line, index) => <li key={index}>{line}</li>)}
      </ul>}
    </Panel>}
    <Modal open={confirming} onClose={() => setConfirming(false)} title="Chạy chuyển dữ liệu thẻ?" description="Thẻ cũ được nhập vào kho thẻ mới với lịch sử chuyển dữ liệu; thẻ đang gắn với vé tháng được cấp và gán cho đúng khách hàng, xe và vé tháng đang có."
      footer={<>
        <Button type="button" variant="outline" onClick={() => setConfirming(false)}>Hủy</Button>
        <Button type="button" data-testid="button-confirm-migration" disabled={action.busy} onClick={() => void run()}>{action.busy ? "Đang chạy…" : "Chạy ngay"}</Button>
      </>}>
      <p className="text-sm text-muted-foreground">Thao tác được ghi vào nhật ký. Dữ liệu cũ không bị xóa.</p>
    </Modal>
  </div>;
}

export default function CardAuditPage() {
  const { isSuper } = useCardsRole();
  const { sites } = useSites();
  const [tab, setTab] = useQueryParam("tab", "reports");
  const tabs = [{ key: "reports", label: "Báo cáo" }, { key: "audit", label: "Nhật ký thao tác" }, ...(isSuper ? [{ key: "migration", label: "Chuyển dữ liệu cũ" }] : [])];
  return <Page testId="page-cards-audit" title="Báo cáo và nhật ký thẻ" description="Số liệu thẻ theo bãi và kho, xuất dữ liệu ra CSV, và nhật ký mọi thao tác của module thẻ.">
    <Tabs tabs={tabs} value={tab} onChange={setTab} />
    {tab === "reports" && <ReportsTab sites={sites} />}
    {tab === "audit" && <AuditTab sites={sites} />}
    {tab === "migration" && isSuper && <MigrationTab />}
  </Page>;
}
