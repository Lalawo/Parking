import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { CreditCard, RefreshCw } from "lucide-react";
import {
  Button, CardLink, DataTable, Feedback, Hint, LoadState, Page, Panel, StatusBadge, Tabs,
  PAYMENT_METHOD_LABELS, fmtDate, fmtDateTime, fmtMoney, laneLabel, useCardsRole, useLoad, useQueryParam, useSites,
} from "./shared";
import { CardActionDialog, FindCard, type CardAction, type CardDetail } from "./card-actions";
import { AuditTable } from "./audit-table";
import { EntitlementDetailModal } from "./entitlements";

/**
 * Card 360: everything about one physical card in one place: who holds it, which rights it carries,
 * where it was used, what was collected, how it was replaced or returned, and who changed what.
 */
const SOURCE_LABELS: Record<string, string> = { CLOUD_PORTAL: "Cổng web", LOCAL_CORE: "Local Core", READER: "Đầu đọc", CUSTOMER_APP: "Ứng dụng khách" };
const DIRECTION_LABELS: Record<string, string> = { ENTRY: "Vào", EXIT: "Ra", LOOKUP: "Tra cứu" };

function Info({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-0.5 text-sm font-medium">{children ?? "—"}</dd></div>;
}

const ACTIONS: Array<{ key: CardAction; permission: keyof CardDetail["permissions"]; label: string; variant?: "outline" | "destructive" | "default" }> = [
  { key: "lock", permission: "lock", label: "Khóa thẻ", variant: "outline" },
  { key: "unlock", permission: "unlock", label: "Mở khóa", variant: "default" },
  { key: "reportLost", permission: "reportLost", label: "Báo mất", variant: "outline" },
  { key: "reportDamaged", permission: "reportDamaged", label: "Báo hỏng", variant: "outline" },
  { key: "replace", permission: "replace", label: "Đổi thẻ", variant: "default" },
  { key: "reassign", permission: "reassign", label: "Đổi người dùng", variant: "outline" },
  { key: "extra", permission: "extraAssignment", label: "Gán thêm", variant: "outline" },
  { key: "return", permission: "return", label: "Thu hồi thẻ", variant: "outline" },
  { key: "restock", permission: "restock", label: "Nhập lại kho", variant: "outline" },
  { key: "reopen", permission: "reopen", label: "Mở lại thẻ", variant: "outline" },
  { key: "edit", permission: "edit", label: "Sửa thông tin", variant: "outline" },
  { key: "destroy", permission: "destroy", label: "Hủy thẻ", variant: "destructive" },
];

function Overview({ data }: { data: CardDetail }) {
  const { card, product, warehouse, batch, currentAssignment: current } = data;
  const activeRights = data.entitlements.filter((ent) => ent.link !== "REMOVED" && ent.status === "ACTIVE");
  const openIncidents = data.incidents.filter((incident) => incident.status === "OPEN");
  return <div className="grid gap-4 lg:grid-cols-2">
    <Panel title="Thẻ vật lý">
      <dl className="grid gap-3 sm:grid-cols-2">
        <Info label="Mã thẻ"><span className="font-mono">{card.cardCode}</span></Info>
        <Info label="UID"><span className="font-mono" data-testid="text-card-uid">{card.cardUid ?? card.uidMasked}</span></Info>
        <Info label="Số serial in trên thẻ">{card.cardSerial}</Info>
        <Info label="Sản phẩm">{product.name}</Info>
        <Info label="Loại thẻ">{product.cardTypeName}</Info>
        <Info label="Công nghệ">{product.technologyName} ({product.credentialKind})</Info>
        <Info label="Định dạng mã">{product.formatName}</Info>
        <Info label="Nhà cung cấp">{product.providerName}</Info>
        <Info label="Lô nhập">{batch?.code}</Info>
        <Info label="Kho quản lý">{warehouse.name}</Info>
        <Info label="Nhập kho lúc">{fmtDateTime(card.createdAt)}</Info>
        <Info label="Lần dùng gần nhất">{fmtDateTime(card.lastUsedAt)}</Info>
      </dl>
      {card.notes && <p className="mt-3 text-sm text-muted-foreground">Ghi chú: {card.notes}</p>}
    </Panel>
    <div className="space-y-4">
      <Panel title="Người đang sử dụng">
        {current
          ? <dl className="grid gap-3 sm:grid-cols-2" data-testid="current-assignment">
            <Info label="Đối tượng">{current.holderName ?? "—"} <span className="text-xs font-normal text-muted-foreground">({current.targetTypeLabel})</span></Info>
            <Info label="Điện thoại">{current.holderPhone}</Info>
            <Info label="Biển số">{current.holderPlate}</Info>
            <Info label="Căn hộ / mã nhân viên">{[current.apartmentCode, current.employeeCode].filter(Boolean).join(" · ") || "—"}</Info>
            <Info label="Bãi xe">{current.lotName}{current.zone ? ` · ${current.zone}` : ""}</Info>
            <Info label="Hiệu lực">{fmtDate(current.validFrom)} đến {current.validTo ? fmtDate(current.validTo) : "không thời hạn"}</Info>
            <Info label="Phiếu cấp">{current.issuanceCode ? <span className="font-mono">{current.issuanceCode}</span> : "—"}</Info>
            <Info label="Trạng thái lần gán"><StatusBadge status={current.status} label={current.statusLabel} /></Info>
          </dl>
          : <p className="text-sm text-muted-foreground">Thẻ chưa được gán cho ai.{card.status === "IN_STOCK" ? " Thẻ đang trong kho, sẵn sàng cấp." : ""}</p>}
      </Panel>
      <Panel title="Quyền gửi xe và tiền cọc">
        <ul className="space-y-1.5 text-sm">
          <li>Quyền đang hiệu lực qua thẻ: <strong data-testid="text-active-rights">{activeRights.length}</strong>{activeRights.length ? `: ${activeRights.map((ent) => `${ent.entitlementCode} (${ent.typeLabel})`).join(", ")}` : ". Thẻ sẽ bị từ chối tại cổng vì chưa có quyền gửi xe."}</li>
          <li>Tiền cọc đang giữ: <strong>{data.heldDeposit ? fmtMoney(data.heldDeposit.amount) : "không có"}</strong></li>
          {openIncidents.length > 0 && <li className="text-amber-700">Có {openIncidents.length} báo cáo mất hoặc hỏng đang chờ xác nhận.</li>}
        </ul>
      </Panel>
      <Panel title="Diễn biến trạng thái">
        <ol className="max-h-72 space-y-2 overflow-y-auto text-sm" data-testid="list-status-history">
          {data.statusHistory.map((entry) => <li key={entry.id} className="border-l-2 border-emerald-200 pl-3">
            <p><span className="text-muted-foreground">{entry.fromLabel ?? "Mới"}</span> → <strong>{entry.toLabel}</strong> <span className="text-xs text-muted-foreground">{fmtDateTime(entry.createdAt)}</span></p>
            <p className="text-xs text-muted-foreground">{[entry.reason, entry.referenceCode, entry.actorName].filter(Boolean).join(" · ")}</p>
          </li>)}
          {!data.statusHistory.length && <li className="text-muted-foreground">Chưa có thay đổi trạng thái.</li>}
        </ol>
      </Panel>
    </div>
  </div>;
}

function CardDetailView({ id }: { id: number }) {
  const { base, isAdmin } = useCardsRole();
  const { sites } = useSites();
  const detail = useLoad<CardDetail>(`/cards/${id}`);
  const [tab, setTab] = useQueryParam("tab", "overview");
  const [dialog, setDialog] = useState<CardAction | null>(null);
  const [notice, setNotice] = useState("");
  const [entitlementId, setEntitlementId] = useState<number | null>(null);
  const data = detail.data;
  if (!data) return <LoadState loading={detail.loading} error={detail.error} onRetry={detail.reload} />;
  const { card, permissions } = data;
  const actions = ACTIONS.filter((action) => permissions[action.permission]);
  const tabs = [
    { key: "overview", label: "Tổng quan" }, { key: "assignments", label: "Lịch sử gán", count: null }, { key: "entitlements", label: "Quyền gửi xe" },
    { key: "access", label: "Lịch sử ra vào" }, { key: "transactions", label: "Thu phí và cọc" }, { key: "lifecycle", label: "Đổi, thu hồi, sự cố" },
    { key: "audit", label: "Nhật ký" },
  ];
  return <div className="space-y-5">
    <section className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border bg-card p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50"><CreditCard className="h-6 w-6 text-emerald-700" /></span>
        <div>
          <h2 className="font-mono text-2xl font-black" data-testid="text-card-code">{card.cardCode}</h2>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <StatusBadge status={card.status} label={card.statusLabel} testId="status-card" />
            <span>{data.product.cardTypeName} · {data.product.credentialKind}</span>
            <span>UID <span className="font-mono">{card.cardUid ?? card.uidMasked}</span></span>
          </p>
          {card.statusReason && <p className="mt-1 text-xs text-muted-foreground">Lý do trạng thái: {card.statusReason}</p>}
        </div>
      </div>
      <div className="flex max-w-xl flex-wrap justify-end gap-1.5">
        {permissions.issue && <Button asChild size="sm"><Link href={`${base}/issuance`}>Cấp thẻ này</Link></Button>}
        {actions.map((action) => <Button key={action.key} type="button" size="sm" variant={action.variant} data-testid={`button-card-${action.key}`} onClick={() => setDialog(action.key)}>{action.label}</Button>)}
        <Button type="button" size="sm" variant="ghost" aria-label="Làm mới" onClick={detail.reload}><RefreshCw className="h-4 w-4" /></Button>
      </div>
    </section>
    {!isAdmin && permissions.reportLost && <Hint>Nhân viên làn chỉ báo mất được: thẻ bị tạm khóa ngay và chờ Site Admin xác nhận.</Hint>}
    <Feedback error={detail.error} notice={notice} />
    <Tabs tabs={tabs} value={tab} onChange={setTab} />

    {tab === "overview" && <Overview data={data} />}

    {tab === "assignments" && <DataTable testId="table-card-assignments" rows={data.assignments} rowKey={(row) => row.id} minWidth={1000} empty="Thẻ chưa từng được gán." columns={[
      { header: "Đối tượng", cell: (row) => <div><p className="font-medium">{row.holderName ?? "—"}</p><p className="text-[11px] text-muted-foreground">{[row.targetTypeLabel, row.holderPlate, row.apartmentCode, row.employeeCode].filter(Boolean).join(" · ")}</p></div> },
      { header: "Kiểu gán", cell: (row) => row.typeLabel },
      { header: "Bãi xe", cell: (row) => <div><p>{row.lotName}</p>{row.zone && <p className="text-[11px] text-muted-foreground">{row.zone}</p>}</div> },
      { header: "Hiệu lực", cell: (row) => <span className="text-xs">{fmtDate(row.validFrom)} đến {row.validTo ? fmtDate(row.validTo) : "không thời hạn"}</span> },
      { header: "Phiếu cấp", cell: (row) => <span className="font-mono text-xs">{row.issuanceCode ?? "—"}</span> },
      { header: "Trạng thái", cell: (row) => <div><StatusBadge status={row.status} label={row.statusLabel} />{row.revokedReason && <p className="mt-0.5 text-[11px] text-muted-foreground">{row.revokedReason}</p>}</div> },
      { header: "Gán lúc", cell: (row) => <span className="text-xs">{fmtDateTime(row.assignedAt)}</span> },
    ]} />}

    {tab === "entitlements" && <div className="space-y-3">
      <Hint>Thẻ chỉ là phương tiện nhận diện. Quyền gửi xe đến từ hai nguồn: quyền gắn trực tiếp với thẻ, và quyền của người hoặc xe đang giữ thẻ.</Hint>
      <DataTable testId="table-card-entitlements" rows={data.entitlements} rowKey={(row) => `${row.id}-${row.link}`} minWidth={1000} empty="Thẻ chưa có quyền gửi xe nào. Thẻ sẽ bị từ chối tại cổng." columns={[
        { header: "Mã quyền", cell: (row) => <button type="button" className="font-mono text-xs font-semibold text-emerald-800 hover:underline" onClick={() => setEntitlementId(row.id)}>{row.entitlementCode}</button> },
        { header: "Loại", cell: (row) => <div><p>{row.typeLabel}</p>{row.ticketId && <p className="text-[11px] text-muted-foreground">Vé tháng #{row.ticketId}</p>}</div> },
        { header: "Người hưởng", cell: (row) => row.holderName ?? "—" },
        { header: "Bãi", cell: (row) => row.lotName ?? "—" },
        { header: "Hiệu lực", cell: (row) => <span className="text-xs">{fmtDate(row.validFrom)} đến {row.validTo ? fmtDate(row.validTo) : "không thời hạn"}</span> },
        { header: "Liên kết", cell: (row) => <span className="text-xs">{row.linkLabel}{row.unlinkedAt ? ` (${fmtDate(row.unlinkedAt)})` : ""}</span> },
        { header: "Trạng thái", cell: (row) => <StatusBadge status={row.status} label={row.statusLabel} /> },
      ]} />
    </div>}

    {tab === "access" && <DataTable testId="table-card-access" rows={data.accessEvents} rowKey={(row) => row.id} minWidth={960} empty="Thẻ chưa có lượt quẹt nào." columns={[
      { header: "Thời điểm", cell: (row) => <span className="whitespace-nowrap text-xs">{fmtDateTime(row.occurredAt)}</span> },
      { header: "Làn", cell: (row) => laneLabel(row.lane) },
      { header: "Chiều", cell: (row) => DIRECTION_LABELS[row.direction] ?? row.direction },
      { header: "Biển số", cell: (row) => <span className="font-mono text-xs">{row.plateNumber ?? "—"}</span> },
      { header: "Nguồn", cell: (row) => SOURCE_LABELS[row.source] ?? row.source },
      { header: "Kết quả", cell: (row) => <div><StatusBadge status={row.decision} label={row.decisionLabel} /><p className="mt-0.5 text-[11px] text-muted-foreground">{row.reasonLabel}</p></div> },
    ]} />}

    {tab === "transactions" && <div className="space-y-4">
      <Panel title="Phiếu thu của thẻ">
        <DataTable testId="table-card-fees" rows={data.feeTransactions} rowKey={(row) => row.id} minWidth={900} empty="Chưa có khoản thu nào." columns={[
          { header: "Mã phiếu", cell: (row) => <span className="font-mono text-xs">{row.transactionCode}</span> },
          { header: "Khoản thu", cell: (row) => row.feeTypeLabel },
          { header: "Số tiền", className: "text-right", cell: (row) => <span className={row.amount < 0 ? "text-red-600" : ""}>{fmtMoney(row.amount)}</span> },
          { header: "Hình thức", cell: (row) => PAYMENT_METHOD_LABELS[row.paymentMethod] ?? row.paymentMethod },
          { header: "Người nộp / người thu", cell: (row) => <span className="text-xs">{row.payerName ?? "—"} / {row.collectorName ?? "—"}</span> },
          { header: "Thời điểm", cell: (row) => <span className="text-xs">{fmtDateTime(row.collectedAt)}</span> },
        ]} />
      </Panel>
      <Panel title="Tiền cọc">
        <DataTable testId="table-card-deposits" rows={data.deposits} rowKey={(row) => row.id} minWidth={700} empty="Thẻ không có tiền cọc." columns={[
          { header: "Số tiền", cell: (row) => fmtMoney(row.amount) },
          { header: "Trạng thái", cell: (row) => <StatusBadge status={row.status} label={row.statusLabel} /> },
          { header: "Thu lúc", cell: (row) => <span className="text-xs">{fmtDateTime(row.heldAt)}</span> },
          { header: "Tất toán lúc", cell: (row) => <span className="text-xs">{fmtDateTime(row.settledAt)}</span> },
          { header: "Ghi chú", cell: (row) => <span className="text-xs">{row.notes ?? "—"}</span> },
        ]} />
      </Panel>
    </div>}

    {tab === "lifecycle" && <div className="space-y-4">
      <Panel title="Đổi thẻ">
        <DataTable testId="table-card-replacements" rows={data.replacements} rowKey={(row) => row.id} minWidth={900} empty="Thẻ chưa từng đổi." columns={[
          { header: "Mã phiếu", cell: (row) => <span className="font-mono text-xs">{row.replacementCode}</span> },
          { header: "Vai trò", cell: (row) => row.role === "OLD" ? "Thẻ cũ bị thay" : "Thẻ mới thay thế" },
          { header: "Thẻ cũ → thẻ mới", cell: (row) => <span className="flex items-center gap-1"><CardLink id={row.oldCardId} code={row.oldCardCode} /> → <CardLink id={row.newCardId} code={row.newCardCode} /></span> },
          { header: "Lý do", cell: (row) => row.reasonLabel },
          { header: "Phí", className: "text-right", cell: (row) => fmtMoney(row.feeAmount) },
          { header: "Quyền chuyển", className: "text-right", cell: (row) => row.entitlementsMoved },
          { header: "Thực hiện", cell: (row) => <span className="text-xs">{row.performerName ?? "—"} · {fmtDateTime(row.performedAt)}</span> },
        ]} />
      </Panel>
      <Panel title="Thu hồi thẻ">
        <DataTable testId="table-card-returns" rows={data.returns} rowKey={(row) => row.id} minWidth={900} empty="Thẻ chưa từng thu hồi." columns={[
          { header: "Mã phiếu", cell: (row) => <span className="font-mono text-xs">{row.returnCode}</span> },
          { header: "Lý do", cell: (row) => row.reasonLabel },
          { header: "Tình trạng", cell: (row) => row.conditionLabel },
          { header: "Tiền cọc", cell: (row) => row.depositAction === "REFUND" ? `Hoàn ${fmtMoney(row.depositAmount)}` : row.depositAction === "FORFEIT" ? `Giữ lại ${fmtMoney(row.depositAmount)}` : "Không có" },
          { header: "Nhập lại kho", cell: (row) => row.restocked ? "Có" : "Chưa" },
          { header: "Nhận bởi", cell: (row) => <span className="text-xs">{row.receiverName ?? "—"} · {fmtDateTime(row.receivedAt)}</span> },
        ]} />
      </Panel>
      <Panel title="Báo mất, báo hỏng">
        <DataTable testId="table-card-incidents" rows={data.incidents} rowKey={(row) => row.id} minWidth={900} empty="Chưa có báo cáo nào." columns={[
          { header: "Mã báo cáo", cell: (row) => <span className="font-mono text-xs">{row.reportCode}</span> },
          { header: "Loại", cell: (row) => row.typeLabel },
          { header: "Người báo", cell: (row) => row.reporterName ?? "—" },
          { header: "Mô tả", cell: (row) => <span className="text-xs">{row.description}</span> },
          { header: "Trạng thái", cell: (row) => <div><StatusBadge status={row.status} label={row.statusLabel} />{row.resolutionNote && <p className="mt-0.5 text-[11px] text-muted-foreground">{row.resolutionNote}</p>}</div> },
          { header: "Thời điểm", cell: (row) => <span className="text-xs">{fmtDateTime(row.createdAt)}</span> },
        ]} />
      </Panel>
    </div>}

    {tab === "audit" && <div className="space-y-4">
      <Panel title="Sổ kho của thẻ" description="Mọi lần thẻ nhập, xuất, chuyển kho, cấp, thu hồi hoặc hủy.">
        <DataTable testId="table-card-stock" rows={data.stockTransactions} rowKey={(row) => row.id} minWidth={900} empty="Chưa có giao dịch kho." columns={[
          { header: "Thời điểm", cell: (row) => <span className="text-xs">{fmtDateTime(row.createdAt)}</span> },
          { header: "Giao dịch", cell: (row) => row.typeLabel },
          { header: "Từ kho", cell: (row) => <span className="text-xs">{row.fromName ?? "—"}</span> },
          { header: "Đến kho", cell: (row) => <span className="text-xs">{row.toName ?? "—"}</span> },
          { header: "Chứng từ", cell: (row) => <span className="font-mono text-xs">{row.referenceCode ?? "—"}</span> },
          { header: "Người thực hiện", cell: (row) => <span className="text-xs">{row.actorName ?? "—"}</span> },
        ]} />
      </Panel>
      {isAdmin
        ? <Panel title="Nhật ký thao tác" description="Ai làm gì, trong phạm vi nào, trước và sau thay đổi, lý do và nguồn thao tác.">
          <AuditTable rows={data.auditLogs} showCard={false} testId="table-card-audit" />
        </Panel>
        : <Hint>Nhật ký thao tác chi tiết chỉ hiển thị với tài khoản quản trị.</Hint>}
    </div>}

    <CardActionDialog action={dialog} card={dialog ? { id: card.id, cardCode: card.cardCode, status: card.status, cardSerial: card.cardSerial, notes: card.notes } : null}
      onClose={() => setDialog(null)} onDone={(message) => { setNotice(message); detail.reload(); }} />
    <EntitlementDetailModal id={entitlementId} onClose={() => setEntitlementId(null)} onChanged={detail.reload} sites={sites} />
  </div>;
}

export default function Card360Page() {
  const { base } = useCardsRole();
  const [, navigate] = useLocation();
  const [idParam] = useQueryParam("id", "");
  const id = Number(idParam);
  return <Page testId="page-card-360" title="Hồ sơ thẻ (Card 360)"
    description="Toàn bộ vòng đời của một thẻ vật lý: người đang dùng, quyền gửi xe, lịch sử ra vào, khoản thu, đổi và thu hồi thẻ, nhật ký thao tác."
    actions={<div className="w-[420px] max-w-full"><FindCard testId="input-open-card" buttonLabel="Mở thẻ" onFound={(card) => navigate(`${base}/detail?id=${card.id}`)} /></div>}>
    {Number.isInteger(id) && id > 0
      ? <CardDetailView key={id} id={id} />
      : <Hint>Quẹt thẻ, nhập số serial hoặc mã CRD ở ô phía trên để mở hồ sơ thẻ. Từ danh sách kho thẻ, gán thẻ hoặc lịch sử ra vào, bấm vào mã thẻ để mở trực tiếp.</Hint>}
  </Page>;
}
