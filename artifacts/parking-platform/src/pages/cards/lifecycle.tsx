import { useState } from "react";
import { askText } from "@/components/prompt-dialog";
import {
  api, Button, CardLink, DataTable, Feedback, Hint, Modal, Page, Pager, SelectInput, StatusBadge, Tabs, TextInput,
  fmtDateTime, fmtMoney, labelsToOptions, qs, useAction, useCardsRole, useLoad, useQueryParam, useSites, type CardSite,
} from "./shared";
import { CardActionDialog, FindCard, type ActionTarget, type CardAction } from "./card-actions";
import type { CardRow } from "./inventory";

/**
 * Card Lifecycle: lost and damaged reports, replacement, return and recovery, lock and unlock, cancellation.
 * Every action opens the same dialogs as Card 360, so the rules (reason required, deposit handling, rights
 * moved to the new card, history kept) are the same wherever the action starts.
 */
type Incident = {
  id: number; reportCode: string; cardId: number; cardCode: string; cardStatus: string; cardStatusLabel: string; lotName: string | null; reportType: string; typeLabel: string;
  reportedByType: string; reporterName: string | null; description: string; status: string; statusLabel: string; resolutionNote: string | null; resolvedAt: string | null; createdAt: string;
};
type Replacement = {
  id: number; replacementCode: string; oldCardId: number; newCardId: number; oldCardCode: string; newCardCode: string; reasonLabel: string; lotName: string;
  feeAmount: number | string; entitlementsMoved: number; performerName: string | null; performedAt: string; notes: string | null;
};
type ReturnRow = {
  id: number; returnCode: string; cardId: number; cardCode: string; lotName: string; reasonLabel: string; conditionLabel: string; depositAction: string;
  depositAmount: number | string; restocked: boolean; receiverName: string | null; receivedAt: string; notes: string | null;
};
const REPORTER_LABELS: Record<string, string> = { STAFF: "Quản trị bãi", OPERATOR: "Nhân viên làn", CUSTOMER: "Khách hàng", BUSINESS: "Doanh nghiệp" };

/** Scan a card, then run one lifecycle action on it. */
function StartAction({ open, action, title, description, onClose, onPick }: {
  open: boolean; action: CardAction; title: string; description: string; onClose: () => void; onPick: (card: ActionTarget, action: CardAction) => void;
}) {
  return <Modal open={open} onClose={onClose} title={title} description={description}>
    <FindCard testId="input-lifecycle-card" onFound={(card: CardRow) => onPick({ id: card.id, cardCode: card.cardCode, status: card.status, cardSerial: card.cardSerial }, action)} />
  </Modal>;
}

function SiteFilter({ sites, value, onChange }: { sites: CardSite[]; value: string; onChange: (value: string) => void }) {
  if (sites.length <= 1) return null;
  return <div className="w-56"><SelectInput ariaLabel="Bãi xe" value={value} onChange={onChange} placeholder="Mọi bãi" options={sites.map((site) => ({ value: site.siteId, label: site.name }))} /></div>;
}

/** Lost Cards (lost and stolen reports) or Damaged Cards, each with its own report button and confirmation queue. */
function IncidentsTab({ sites, onAction, kind }: { sites: CardSite[]; onAction: (action: CardAction) => void; kind: "LOST" | "DAMAGED" }) {
  const { isAdmin } = useCardsRole();
  // Lost reports from lanes and customers wait for confirmation; a damaged report is made by an admin and takes effect at once.
  const [filters, setFilters] = useState({ status: kind === "LOST" ? "OPEN" : "ALL", lotId: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const list = useLoad<{ items: Incident[]; total: number; open: number; statusLabels: Record<string, string> }>(`/cards/incidents${qs({ ...query, reportType: kind, page, pageSize: 25 })}`);
  const action = useAction(list.reload);
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  const decide = async (row: Incident, kind: "confirm" | "reject") => {
    const note = await askText(kind === "confirm"
      ? `Xác nhận ${row.reportCode}: thẻ ${row.cardCode} chuyển sang ${row.reportType === "DAMAGED" ? "Hỏng" : "Báo mất"}. Ghi chú xác nhận (tối thiểu 3 ký tự):`
      : `Không xác nhận ${row.reportCode} (thẻ đã tìm thấy hoặc báo nhầm). Thẻ được mở khóa. Lý do (tối thiểu 3 ký tự):`);
    if (note) await action.run(() => api(`/cards/incidents/${row.id}/${kind}`, { body: { note } }), kind === "confirm" ? `Đã xác nhận ${row.reportCode}.` : `Đã đóng ${row.reportCode}, thẻ ${row.cardCode} được mở lại.`);
  };
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
        <div className="w-52"><SelectInput testId="select-incident-status" ariaLabel="Trạng thái báo cáo" value={filters.status} onChange={(status) => apply({ status })} options={[{ value: "ALL", label: "Tất cả" }, ...labelsToOptions(list.data?.statusLabels)]} /></div>
        <SiteFilter sites={sites} value={filters.lotId} onChange={(lotId) => apply({ lotId })} />
        <TextInput className="w-56" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã báo cáo, mã thẻ, serial" />
        <Button type="submit" variant="outline">Tìm</Button>
      </form>
      {isAdmin && (kind === "LOST"
        ? <Button type="button" data-testid="button-start-report-lost" onClick={() => onAction("reportLost")}>Báo mất thẻ</Button>
        : <Button type="button" data-testid="button-start-report-damaged" onClick={() => onAction("reportDamaged")}>Báo hỏng thẻ</Button>)}
    </div>
    <Hint>{kind === "LOST"
      ? "Báo mất (kể cả bị lấy cắp) do nhân viên làn hoặc khách hàng gửi sẽ tạm khóa thẻ ngay và chờ xác nhận ở đây. Xác nhận: thẻ chuyển sang Báo mất, không bao giờ mở được barrier nữa, sau đó đổi thẻ mới cho người dùng. Không xác nhận (thẻ đã tìm thấy): thẻ được mở khóa."
      : "Báo hỏng khi thẻ không đọc được, gãy hoặc mờ. Báo hỏng do quản trị lập và có hiệu lực ngay: thẻ chuyển sang Hỏng và bị từ chối tại cổng. Sau đó đổi thẻ mới ở tab Đổi thẻ, quyền gửi xe chuyển sang thẻ mới."}</Hint>
    <Feedback error={action.error || list.error} notice={action.notice} />
    <DataTable testId="table-incidents" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1150} empty="Không có báo cáo nào trong bộ lọc này." columns={[
      { header: "Mã báo cáo", cell: (row) => <div><p className="font-mono text-xs font-semibold">{row.reportCode}</p><p className="text-[11px] text-muted-foreground">{fmtDateTime(row.createdAt)}</p></div> },
      { header: "Thẻ", cell: (row) => <div><CardLink id={row.cardId} code={row.cardCode} /><p className="mt-0.5"><StatusBadge status={row.cardStatus} label={row.cardStatusLabel} /></p></div> },
      { header: "Loại", cell: (row) => row.typeLabel },
      { header: "Người báo", cell: (row) => <div><p>{row.reporterName ?? "—"}</p><p className="text-[11px] text-muted-foreground">{REPORTER_LABELS[row.reportedByType] ?? row.reportedByType}{row.lotName ? ` · ${row.lotName}` : ""}</p></div> },
      { header: "Mô tả", cell: (row) => <span className="block max-w-[260px] text-xs">{row.description}</span> },
      { header: "Trạng thái", cell: (row) => <div><StatusBadge status={row.status} label={row.statusLabel} testId={`status-incident-${row.id}`} />{row.resolutionNote && <p className="mt-0.5 max-w-[200px] text-[11px] text-muted-foreground">{row.resolutionNote}</p>}</div> },
      { header: "", className: "text-right", cell: (row) => isAdmin && row.status === "OPEN" ? <span className="flex justify-end gap-1.5">
        <Button type="button" size="sm" data-testid={`button-confirm-incident-${row.id}`} disabled={action.busy} onClick={() => void decide(row, "confirm")}>Xác nhận</Button>
        <Button type="button" size="sm" variant="outline" data-testid={`button-reject-incident-${row.id}`} disabled={action.busy} onClick={() => void decide(row, "reject")}>Không xác nhận</Button>
      </span> : null },
    ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

function ReplacementsTab({ sites, onAction, refresh }: { sites: CardSite[]; onAction: (action: CardAction) => void; refresh: number }) {
  const [filters, setFilters] = useState({ lotId: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const list = useLoad<{ items: Replacement[]; total: number }>(`/cards/replacements${qs({ ...query, page, pageSize: 25, refresh })}`);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
        <SiteFilter sites={sites} value={filters.lotId} onChange={(lotId) => { const next = { ...filters, lotId }; setFilters(next); setQuery(next); }} />
        <TextInput className="w-56" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã phiếu, mã thẻ cũ hoặc mới" />
        <Button type="submit" variant="outline">Tìm</Button>
      </form>
      <Button type="button" data-testid="button-start-replace" onClick={() => onAction("replace")}>Đổi thẻ</Button>
    </div>
    <Hint>Đổi thẻ khi thẻ mất, hỏng, bị trộm hoặc cần nâng cấp. Thẻ cũ bị vô hiệu ngay; người dùng, lần gán và quyền gửi xe được chuyển sang thẻ mới mà không phải nhập lại.</Hint>
    <Feedback error={list.error} />
    <DataTable testId="table-replacements" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1100} empty="Chưa có phiếu đổi thẻ nào." columns={[
      { header: "Mã phiếu", cell: (row) => <div><p className="font-mono text-xs font-semibold">{row.replacementCode}</p><p className="text-[11px] text-muted-foreground">{fmtDateTime(row.performedAt)}</p></div> },
      { header: "Thẻ cũ", cell: (row) => <CardLink id={row.oldCardId} code={row.oldCardCode} /> },
      { header: "Thẻ mới", cell: (row) => <CardLink id={row.newCardId} code={row.newCardCode} /> },
      { header: "Lý do", cell: (row) => row.reasonLabel },
      { header: "Bãi xe", cell: (row) => row.lotName },
      { header: "Phí", className: "text-right", cell: (row) => fmtMoney(row.feeAmount) },
      { header: "Quyền chuyển", className: "text-right", cell: (row) => row.entitlementsMoved },
      { header: "Người thực hiện", cell: (row) => <span className="text-xs">{row.performerName ?? "—"}</span> },
    ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

function ReturnsTab({ sites, onAction, refresh }: { sites: CardSite[]; onAction: (action: CardAction) => void; refresh: number }) {
  const [filters, setFilters] = useState({ lotId: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const list = useLoad<{ items: ReturnRow[]; total: number }>(`/cards/returns${qs({ ...query, page, pageSize: 25, refresh })}`);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
        <SiteFilter sites={sites} value={filters.lotId} onChange={(lotId) => { const next = { ...filters, lotId }; setFilters(next); setQuery(next); }} />
        <TextInput className="w-56" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã phiếu, mã thẻ" />
        <Button type="submit" variant="outline">Tìm</Button>
      </form>
      <Button type="button" data-testid="button-start-return" onClick={() => onAction("return")}>Thu hồi thẻ</Button>
    </div>
    <Hint>Thu hồi khi hết hạn sử dụng, khách trả thẻ, nhân viên nghỉ việc hoặc vi phạm. Lần gán được đóng, tiền cọc được hoàn hoặc giữ lại, thẻ còn tốt có thể nhập lại kho để cấp cho người khác.</Hint>
    <Feedback error={list.error} />
    <DataTable testId="table-returns" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1100} empty="Chưa có phiếu thu hồi nào." columns={[
      { header: "Mã phiếu", cell: (row) => <div><p className="font-mono text-xs font-semibold">{row.returnCode}</p><p className="text-[11px] text-muted-foreground">{fmtDateTime(row.receivedAt)}</p></div> },
      { header: "Thẻ", cell: (row) => <CardLink id={row.cardId} code={row.cardCode} /> },
      { header: "Lý do", cell: (row) => row.reasonLabel },
      { header: "Tình trạng", cell: (row) => row.conditionLabel },
      { header: "Tiền cọc", cell: (row) => row.depositAction === "REFUND" ? `Hoàn ${fmtMoney(row.depositAmount)}` : row.depositAction === "FORFEIT" ? `Giữ lại ${fmtMoney(row.depositAmount)}` : "Không có" },
      { header: "Nhập lại kho", cell: (row) => row.restocked ? "Đã nhập" : "Chưa" },
      { header: "Bãi xe", cell: (row) => row.lotName },
      { header: "Người nhận", cell: (row) => <span className="text-xs">{row.receiverName ?? "—"}</span> },
    ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

/** Cards in a given state, with the one action that fits that state (unlock, restock, destroy). */
function CardStateTab({ sites, statuses, defaultStatus, note, actions, onRowAction, refresh, startLabel, onStart }: {
  sites: CardSite[]; statuses: Array<{ value: string; label: string }>; defaultStatus: string; note: string; refresh: number;
  actions: (card: CardRow) => Array<{ action: CardAction; label: string; variant?: "outline" | "destructive" | "default" }>;
  onRowAction: (card: ActionTarget, action: CardAction) => void; startLabel?: string; onStart?: () => void;
}) {
  const { isAdmin } = useCardsRole();
  const [filters, setFilters] = useState({ status: defaultStatus, lotId: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const list = useLoad<{ items: CardRow[]; total: number }>(`/cards${qs({ ...query, page, pageSize: 25, refresh })}`);
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
        <div className="w-52"><SelectInput testId="select-card-state" ariaLabel="Trạng thái thẻ" value={filters.status} onChange={(status) => apply({ status })} options={statuses} /></div>
        <SiteFilter sites={sites} value={filters.lotId} onChange={(lotId) => apply({ lotId })} />
        <TextInput className="w-60" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã thẻ, serial, tên, biển số" />
        <Button type="submit" variant="outline">Tìm</Button>
      </form>
      {isAdmin && startLabel && onStart && <Button type="button" data-testid="button-start-state-action" onClick={onStart}>{startLabel}</Button>}
    </div>
    <Hint>{note}</Hint>
    <Feedback error={list.error} />
    <DataTable testId="table-card-state" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1050} empty="Không có thẻ nào ở trạng thái này." columns={[
      { header: "Thẻ", cell: (row) => <div><CardLink id={row.id} code={row.cardCode} /><p className="font-mono text-[11px] text-muted-foreground">{row.cardUid ?? row.uidMasked}</p></div> },
      { header: "Sản phẩm", cell: (row) => <div><p>{row.productName}</p><p className="text-[11px] text-muted-foreground">{row.cardTypeName} · {row.credentialKind}</p></div> },
      { header: "Người đang dùng", cell: (row) => row.holder ? <div><p className="font-medium">{row.holder.name}</p><p className="text-[11px] text-muted-foreground">{row.holder.targetTypeLabel}</p></div> : <span className="text-muted-foreground">—</span> },
      { header: "Kho", cell: (row) => <span className="text-xs">{row.warehouseName}</span> },
      { header: "Trạng thái", cell: (row) => <div><StatusBadge status={row.status} label={row.statusLabel} />{row.statusReason && <p className="mt-0.5 max-w-[220px] truncate text-[11px] text-muted-foreground" title={row.statusReason}>{row.statusReason}</p>}</div> },
      { header: "Cập nhật", cell: (row) => <span className="text-xs">{fmtDateTime(row.updatedAt)}</span> },
      { header: "", className: "text-right", cell: (row) => isAdmin ? <span className="flex flex-wrap justify-end gap-1.5">
        {actions(row).map((item) => <Button key={item.action} type="button" size="sm" variant={item.variant ?? "outline"} data-testid={`button-${item.action}-${row.id}`}
          onClick={() => onRowAction({ id: row.id, cardCode: row.cardCode, status: row.status, cardSerial: row.cardSerial }, item.action)}>{item.label}</Button>)}
      </span> : null },
    ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

const START_TEXT: Partial<Record<CardAction, { title: string; description: string }>> = {
  reportLost: { title: "Báo mất thẻ", description: "Quẹt thẻ nếu còn, hoặc nhập serial, mã CRD của thẻ bị mất." },
  reportDamaged: { title: "Báo hỏng thẻ", description: "Quẹt thẻ hoặc nhập serial, mã CRD của thẻ bị hỏng." },
  replace: { title: "Đổi thẻ", description: "Chọn thẻ cũ cần đổi. Thẻ mới được chọn ở bước tiếp theo." },
  return: { title: "Thu hồi thẻ", description: "Quẹt thẻ người dùng trả lại, hoặc nhập serial, mã CRD." },
  lock: { title: "Khóa thẻ", description: "Quẹt thẻ hoặc nhập serial, mã CRD của thẻ cần khóa." },
};

export default function CardLifecyclePage() {
  const { sites } = useSites();
  const [rawTab, setTab] = useQueryParam("tab", "lost");
  const tab = rawTab === "incidents" ? "lost" : rawTab;
  const [start, setStart] = useState<CardAction | null>(null);
  const [dialog, setDialog] = useState<{ action: CardAction; card: ActionTarget } | null>(null);
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const openIncidents = useLoad<{ open: number; openByType: { LOST: number; DAMAGED: number } }>(`/cards/incidents?status=OPEN&pageSize=1&refresh=${refresh}`);
  const pick = (card: ActionTarget, action: CardAction) => { setStart(null); setDialog({ card, action }); };
  // Same order as the Card Lifecycle folder of the menu; lock and unlock sits next to return.
  const tabs = [
    { key: "lost", label: "Thẻ mất", count: openIncidents.data?.openByType.LOST }, { key: "damaged", label: "Thẻ hỏng", count: openIncidents.data?.openByType.DAMAGED },
    { key: "replacements", label: "Đổi thẻ" }, { key: "returns", label: "Thu hồi thẻ" }, { key: "locks", label: "Khóa và mở khóa" }, { key: "cancel", label: "Hủy thẻ" },
  ];
  return <Page testId="page-cards-lifecycle" title="Vòng đời thẻ"
    description="Xử lý thẻ sau khi cấp: báo mất, báo hỏng, đổi thẻ, thu hồi, khóa, mở khóa và hủy thẻ. Mọi thao tác cần lý do và được ghi vào lịch sử của thẻ.">
    <Tabs tabs={tabs} value={tab} onChange={setTab} />
    <Feedback notice={notice} />
    {tab === "lost" && <IncidentsTab key={`lost-${refresh}`} kind="LOST" sites={sites} onAction={setStart} />}
    {tab === "damaged" && <IncidentsTab key={`damaged-${refresh}`} kind="DAMAGED" sites={sites} onAction={setStart} />}
    {tab === "replacements" && <ReplacementsTab sites={sites} onAction={setStart} refresh={refresh} />}
    {tab === "returns" && <ReturnsTab sites={sites} onAction={setStart} refresh={refresh} />}
    {tab === "locks" && <CardStateTab sites={sites} refresh={refresh} defaultStatus="SUSPENDED" startLabel="Khóa thẻ" onStart={() => setStart("lock")} onRowAction={pick}
      statuses={[{ value: "SUSPENDED", label: "Đang tạm khóa" }, { value: "ACTIVE", label: "Đang sử dụng" }]}
      note="Khóa tạm thời giữ nguyên lần gán và quyền gửi xe, chỉ chặn thẻ tại cổng. Thẻ bị khóa do báo mất chờ xác nhận được xử lý ở tab Thẻ mất."
      actions={(card) => card.status === "SUSPENDED" ? [{ action: "unlock", label: "Mở khóa", variant: "default" }] : card.status === "ACTIVE" ? [{ action: "lock", label: "Khóa" }] : []} />}
    {tab === "cancel" && <CardStateTab sites={sites} refresh={refresh} defaultStatus="LOST" onRowAction={pick}
      statuses={[{ value: "LOST", label: "Báo mất" }, { value: "DAMAGED", label: "Hỏng" }, { value: "REPLACED", label: "Đã đổi thẻ khác" }, { value: "RETURNED", label: "Đã thu hồi, chờ nhập lại" }, { value: "DESTROYED", label: "Đã hủy" }]}
      note="Thẻ mất, hỏng, đã bị thay hoặc thu hồi mà không dùng lại được thì hủy để đóng vòng đời. Thẻ còn lần gán phải thu hồi hoặc đổi trước khi hủy. Thẻ thu hồi còn tốt có thể nhập lại kho."
      actions={(card) => card.status === "DESTROYED" ? [] : [
        ...(card.status === "RETURNED" ? [{ action: "restock" as CardAction, label: "Nhập lại kho", variant: "default" as const }] : []),
        ...(card.holder ? [] : [{ action: "destroy" as CardAction, label: "Hủy thẻ", variant: "destructive" as const }]),
      ]} />}
    {start && <StartAction open action={start} title={START_TEXT[start]?.title ?? "Chọn thẻ"} description={START_TEXT[start]?.description ?? ""} onClose={() => setStart(null)} onPick={pick} />}
    <CardActionDialog action={dialog?.action ?? null} card={dialog?.card ?? null} onClose={() => setDialog(null)}
      onDone={(message) => { setNotice(message); setRefresh((value) => value + 1); }} />
  </Page>;
}
