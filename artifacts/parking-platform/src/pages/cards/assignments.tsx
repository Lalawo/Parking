import { useState } from "react";
import { Link } from "wouter";
import { askText } from "@/components/prompt-dialog";
import {
  api, Button, CardLink, DataTable, Feedback, Hint, Modal, Page, Pager, SelectInput, StatusBadge, Tabs, TextInput,
  fmtDate, labelsToOptions, qs, useAction, useCardsRole, useLoad, useQueryParam, useSites,
} from "./shared";
import { CardActionDialog, FindCard, type ActionTarget, type CardAction } from "./card-actions";
import type { CardRow } from "./inventory";

/**
 * Card Assignment: which card belongs to whom, where and until when. Kept apart from issuance (the stock
 * document) and from entitlements (the parking right): an assignment only names the holder of a card.
 */
type AssignmentRow = {
  id: number; cardId: number; cardCode: string; cardStatus: string; cardStatusLabel: string; targetType: string; targetTypeLabel: string; holderName: string | null;
  lotId: number; lotName: string; zone: string | null; assignmentType: string; validFrom: string; validTo: string | null; status: string; statusLabel: string;
  apartmentCode: string | null; employeeCode: string | null; assignedAt: string; revokedAt: string | null; revokedReason: string | null; notes: string | null;
};
type AssignmentList = { items: AssignmentRow[]; total: number; page: number; pageSize: number; statusLabels: Record<string, string> };

// One tab per menu entry: Customer, Vehicle, Business, Employee, Resident Cards and Visitor Access.
const TARGET_TABS = [
  { key: "all", label: "Tất cả" }, { key: "CUSTOMER", label: "Thẻ khách hàng" }, { key: "VEHICLE", label: "Thẻ theo xe" }, { key: "BUSINESS", label: "Thẻ doanh nghiệp" },
  { key: "EMPLOYEE", label: "Thẻ nhân viên" }, { key: "RESIDENT", label: "Thẻ cư dân" }, { key: "VISITOR", label: "Khách vãng lai" }, { key: "STAFF", label: "Nhân sự bãi" },
];
const TAB_TITLES: Record<string, string> = {
  all: "Gán thẻ", CUSTOMER: "Thẻ khách hàng", VEHICLE: "Thẻ theo xe", BUSINESS: "Thẻ doanh nghiệp", EMPLOYEE: "Thẻ nhân viên",
  RESIDENT: "Thẻ cư dân", VISITOR: "Quyền ra vào khách vãng lai", STAFF: "Thẻ nhân sự bãi",
};
const ASSIGNMENT_TYPE_LABELS: Record<string, string> = { PRIMARY: "Chính", SECONDARY: "Phụ", TEMPORARY: "Tạm thời" };
const TAB_NOTE: Record<string, string> = {
  CUSTOMER: "Thẻ theo người: một khách hàng có thể đi nhiều xe, xe được phép nằm ở quyền gửi xe.",
  VEHICLE: "Thẻ theo xe: thẻ gắn với một biển số. Tại làn có ANPR, biển số đọc được phải khớp với xe đã gán.",
  BUSINESS: "Thẻ của doanh nghiệp. Gán cho doanh nghiệp không có nghĩa mọi nhân viên được dùng: mỗi nhân viên nên có thẻ riêng.",
  EMPLOYEE: "Thẻ của nhân viên thuộc doanh nghiệp thuê chỗ. Khi nhân viên nghỉ việc, thu hồi thẻ để đóng lần gán.",
  RESIDENT: "Thẻ cư dân theo căn hộ. Số xe được phép do quyền cư dân giới hạn.",
  VISITOR: "Thẻ khách vãng lai: gán có thời hạn và thu hồi khi khách rời đi.",
  STAFF: "Thẻ quản lý của nhân sự vận hành bãi.",
};

function StartAssign({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (card: CardRow) => void }) {
  const { base } = useCardsRole();
  const [found, setFound] = useState<CardRow | null>(null);
  const close = () => { setFound(null); onClose(); };
  const pick = (card: CardRow) => {
    if (card.status === "ACTIVE" && card.holder) { setFound(null); onPick(card); return; }
    setFound(card);
  };
  return <Modal open={open} onClose={close} title="Gán thẻ" description="Chọn thẻ cần gán. Thẻ đang sử dụng có thể đổi người dùng chính, thêm lần gán phụ hoặc gán tạm thời.">
    <div className="space-y-3">
      <FindCard onFound={pick} testId="input-assign-card" />
      {found && <div className="space-y-2 rounded-lg border p-3 text-sm" data-testid="assign-card-state">
        <p><strong className="font-mono">{found.cardCode}</strong> · {found.productName} · <StatusBadge status={found.status} label={found.statusLabel} /></p>
        {found.status === "IN_STOCK"
          ? <>
            <p className="text-muted-foreground">Thẻ đang trong kho và chưa có người dùng. Lần gán đầu tiên được lập cùng phiếu cấp thẻ.</p>
            <Button asChild size="sm"><Link href={`${base}/issuance`}>Mở màn hình Cấp thẻ</Link></Button>
          </>
          : <p className="text-muted-foreground">Chỉ gán được thẻ đang sử dụng và đã có người dùng chính. Mở hồ sơ thẻ để xem lý do và xử lý: <CardLink id={found.id} code={found.cardCode} /></p>}
      </div>}
    </div>
  </Modal>;
}

export default function CardAssignmentsPage() {
  const { isAdmin } = useCardsRole();
  const { sites } = useSites();
  const [tab, setTab] = useQueryParam("tab", "all");
  const [filters, setFilters] = useState({ status: "CURRENT", lotId: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const [starting, setStarting] = useState(false);
  const [dialog, setDialog] = useState<{ action: CardAction; card: ActionTarget } | null>(null);
  const list = useLoad<AssignmentList>(`/cards/assignments${qs({ ...query, targetType: tab === "all" ? "" : tab, page, pageSize: 25 })}`);
  const action = useAction(list.reload);
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  const revoke = async (row: AssignmentRow) => {
    const reason = await askText(`Lý do thu hồi lần gán ${ASSIGNMENT_TYPE_LABELS[row.assignmentType]?.toLowerCase()} của thẻ ${row.cardCode} (tối thiểu 3 ký tự):`);
    if (reason) await action.run(() => api(`/cards/assignments/${row.id}/revoke`, { body: { reason } }), `Đã thu hồi lần gán của ${row.holderName ?? row.targetTypeLabel} trên thẻ ${row.cardCode}.`);
  };
  const current = (row: AssignmentRow) => row.status === "ACTIVE" || row.status === "PENDING";

  return <Page testId="page-cards-assignments" title={TAB_TITLES[tab] ?? "Gán thẻ"}
    description="Thẻ nào đang thuộc về ai, tại bãi nào, đến khi nào. Một thẻ chỉ có một lần gán chính đang hiệu lực; lần gán phụ và tạm thời chỉ có khi chính sách cho phép."
    actions={isAdmin ? <Button type="button" data-testid="button-start-assign" onClick={() => setStarting(true)}>Gán thẻ</Button> : undefined}>
    <Tabs tabs={TARGET_TABS} value={tab} onChange={(next) => { setTab(next); setPage(1); }} />
    {TAB_NOTE[tab] && <Hint>{TAB_NOTE[tab]}</Hint>}
    <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
      <div className="w-56"><SelectInput testId="select-assignment-status" ariaLabel="Trạng thái lần gán" value={filters.status} onChange={(status) => apply({ status })}
        options={[{ value: "CURRENT", label: "Đang hiệu lực và chờ hiệu lực" }, { value: "ALL", label: "Tất cả, gồm lịch sử" }, ...labelsToOptions(list.data?.statusLabels)]} /></div>
      {sites.length > 1 && <div className="w-56"><SelectInput ariaLabel="Bãi xe" value={filters.lotId} onChange={(lotId) => apply({ lotId })} placeholder="Mọi bãi" options={sites.map((site) => ({ value: site.siteId, label: site.name }))} /></div>}
      <TextInput className="w-72" data-testid="input-assignment-search" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã thẻ, tên, SĐT, biển số, căn hộ, mã NV" />
      <Button type="submit" variant="outline">Tìm</Button>
    </form>
    <Feedback error={action.error || list.error} notice={action.notice} />
    <DataTable testId="table-assignments" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1040}
      empty="Chưa có lần gán nào trong bộ lọc này." columns={[
        { header: "Thẻ", cell: (row) => <div><CardLink id={row.cardId} code={row.cardCode} /><p className="mt-0.5"><StatusBadge status={row.cardStatus} label={row.cardStatusLabel} /></p></div> },
        { header: "Đối tượng", cell: (row) => <div><p className="font-medium">{row.holderName ?? "—"}</p>
          <p className="text-[11px] text-muted-foreground">{[row.targetTypeLabel, row.apartmentCode ? `Căn hộ ${row.apartmentCode}` : null, row.employeeCode ? `Mã NV ${row.employeeCode}` : null].filter(Boolean).join(" · ")}</p></div> },
        { header: "Bãi xe / khu vực", cell: (row) => <div><p>{row.lotName}</p>{row.zone && <p className="text-[11px] text-muted-foreground">{row.zone}</p>}</div> },
        { header: "Kiểu gán", cell: (row) => ASSIGNMENT_TYPE_LABELS[row.assignmentType] ?? row.assignmentType },
        { header: "Hiệu lực", cell: (row) => <span className="text-xs">{fmtDate(row.validFrom)} đến {row.validTo ? fmtDate(row.validTo) : "không thời hạn"}</span> },
        { header: "Trạng thái", cell: (row) => <div><StatusBadge status={row.status} label={row.statusLabel} testId={`status-assignment-${row.id}`} />
          {row.revokedReason && <p className="mt-0.5 max-w-[220px] truncate text-[11px] text-muted-foreground" title={row.revokedReason}>{row.revokedReason}</p>}</div> },
        { header: "", className: "text-right", cell: (row) => isAdmin && current(row) ? <span className="flex flex-wrap justify-end gap-1.5">
          {row.assignmentType === "PRIMARY"
            ? <>
              <Button type="button" size="sm" variant="outline" data-testid={`button-reassign-${row.id}`} onClick={() => setDialog({ action: "reassign", card: { id: row.cardId, cardCode: row.cardCode, status: row.cardStatus } })}>Đổi người dùng</Button>
              <Button type="button" size="sm" variant="ghost" data-testid={`button-return-${row.id}`} onClick={() => setDialog({ action: "return", card: { id: row.cardId, cardCode: row.cardCode, status: row.cardStatus } })}>Thu hồi thẻ</Button>
            </>
            : <Button type="button" size="sm" variant="outline" data-testid={`button-revoke-assignment-${row.id}`} disabled={action.busy} onClick={() => void revoke(row)}>Thu hồi lần gán</Button>}
        </span> : null },
      ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
    <StartAssign open={starting} onClose={() => setStarting(false)} onPick={(card) => { setStarting(false); setDialog({ action: "extra", card: { id: card.id, cardCode: card.cardCode, status: card.status } }); }} />
    <CardActionDialog action={dialog?.action ?? null} card={dialog?.card ?? null} onClose={() => setDialog(null)} onDone={(message) => { action.setNotice(message); list.reload(); }} />
  </Page>;
}
