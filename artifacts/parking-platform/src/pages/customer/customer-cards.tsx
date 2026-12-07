import { useEffect, useMemo, useState } from "react";
import { CreditCard, Download, Upload } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";
import {
  api, Button, DataTable, Feedback, Field, Hint, LoadState, Modal, Page, Pager, SelectInput, Stat, StatusBadge, Tabs, TextArea, TextInput, VEHICLE_TYPE_LABELS,
  downloadCsv, fmtDate, fmtDateTime, useAction, useLoad, useQueryParam,
} from "@/pages/cards/shared";

/**
 * Customer and Business portal: own cards and the parking rights they carry, access history, loss reports,
 * card and replacement requests, and for a business the employee and fleet card requests with CSV import/export.
 * A customer never activates a card: every request is approved and issued by the parking site.
 */
type MyCard = {
  id: number; cardCode: string; uidMasked: string; status: string; statusLabel: string; cardTypeName: string; productName: string; siteId: number; siteName: string;
  targetType: string; targetTypeLabel: string; holderName: string | null; plateNumber: string | null; apartmentCode: string | null; employeeCode: string | null;
  validFrom: string; validTo: string | null; lastUsedAt: string | null; pendingLossReport: string | null; canReportLost: boolean;
  entitlements: Array<{ entitlementCode: string; typeLabel: string; status: string; validFrom: string; validTo: string | null; siteName: string | null }>;
};
type CardsBody = { type: "individual" | "business"; cards: MyCard[]; total: number };
type RequestRow = {
  id: number; requestCode: string; requestType: string; requestTypeLabel: string; status: string; statusLabel: string; siteId: number; siteName: string | null; targetTypeLabel: string;
  holderName: string | null; plateNumber: string | null; employeeCode: string | null; quantity: number; fulfilledQuantity: number; decisionNote: string | null; notes: string | null; createdAt: string;
};
type HistoryRow = { id: number; occurredAt: string; siteName: string; directionLabel: string; cardCode: string | null; plateNumber: string | null; decision: string; decisionLabel: string; reasonLabel: string | null };
type Site = { siteId: number; name: string; city: string | null; address: string | null };
type Pass = { id: number; ticketNumber: string; plateNumber: string | null; expiresAt: string | null; membershipStatus: string | null };
const ENTITLEMENT_STATUS: Record<string, string> = { ACTIVE: "Đang hiệu lực", PENDING: "Chờ hiệu lực", SUSPENDED: "Tạm ngưng", EXPIRED: "Hết hạn", REVOKED: "Đã thu hồi" };
const BASE = "/customer-portal/cards";

function SitePicker({ value, onChange }: { value: Site | null; onChange: (site: Site | null) => void }) {
  const [q, setQ] = useState("");
  const sites = useLoad<{ sites: Site[] }>(`${BASE}/sites${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`);
  if (value) return <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm">
    <span><strong>{value.name}</strong>{value.city ? ` · ${value.city}` : ""}</span>
    <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>Đổi bãi</Button>
  </div>;
  return <div className="space-y-1">
    <TextInput data-testid="input-site-search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Tìm theo tên bãi hoặc thành phố" />
    <ul className="max-h-40 overflow-y-auto rounded-md border bg-background text-sm">
      {(sites.data?.sites ?? []).map((site) => <li key={site.siteId}><button type="button" data-testid={`pick-site-${site.siteId}`} onClick={() => onChange(site)} className="w-full px-3 py-1.5 text-left hover:bg-muted">
        <span className="font-medium">{site.name}</span> <span className="text-xs text-muted-foreground">{[site.city, site.address].filter(Boolean).join(" · ")}</span>
      </button></li>)}
      {!sites.loading && !sites.data?.sites.length && <li className="px-3 py-2 text-muted-foreground">Không tìm thấy bãi xe.</li>}
    </ul>
  </div>;
}

function RequestModal({ open, business, replaceCard, presetTarget = "EMPLOYEE", onClose, onDone }: {
  open: boolean; business: boolean; replaceCard: MyCard | null; presetTarget?: string; onClose: () => void; onDone: (message: string) => void;
}) {
  const [site, setSite] = useState<Site | null>(null);
  const [form, setForm] = useState({ target: "EMPLOYEE", employeeName: "", employeePhone: "", employeeCode: "", plateNumber: "", vehicleType: "motorbike", quantity: "1", ticketId: "", notes: "" });
  const passes = useLoad<{ passes: Pass[] }>(open && !business && !replaceCard ? "/customer-portal/passes" : null);
  const action = useAction();
  useEffect(() => {
    if (!open) return;
    setSite(replaceCard ? { siteId: replaceCard.siteId, name: replaceCard.siteName, city: null, address: null } : null);
    setForm({ target: presetTarget, employeeName: "", employeePhone: "", employeeCode: "", plateNumber: "", vehicleType: "motorbike", quantity: "1", ticketId: "", notes: "" });
    action.setError("");
  }, [open, replaceCard, presetTarget]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    if (!site) { action.setError("Chọn bãi xe nhận yêu cầu."); return; }
    if (replaceCard && form.notes.trim().length < 3) { action.setError("Ghi rõ lý do đổi thẻ."); return; }
    const body: Record<string, unknown> = { siteId: site.siteId, requestType: replaceCard ? "REPLACEMENT" : "NEW", ...(form.notes.trim() ? { notes: form.notes.trim() } : {}) };
    if (replaceCard) body.replacesCardId = replaceCard.id;
    if (form.plateNumber.trim()) { body.plateNumber = form.plateNumber.trim(); body.vehicleType = form.vehicleType; }
    if (business && !replaceCard) {
      body.target = form.target;
      if (form.target === "EMPLOYEE") {
        if (form.employeeName.trim().length < 2) { action.setError("Nhập họ tên nhân viên."); return; }
        Object.assign(body, { employeeName: form.employeeName.trim(), ...(form.employeePhone.trim() ? { employeePhone: form.employeePhone.trim() } : {}), ...(form.employeeCode.trim() ? { employeeCode: form.employeeCode.trim() } : {}) });
      }
      if (form.target === "VEHICLE" && !form.plateNumber.trim()) { action.setError("Nhập biển số xe của doanh nghiệp."); return; }
      if (form.target === "BUSINESS") body.quantity = Number(form.quantity || 1);
    }
    if (!business && form.ticketId) body.ticketId = Number(form.ticketId);
    const created = await action.run(() => api<RequestRow>(`${BASE}/requests`, { body }));
    if (created) { onDone(`Đã gửi yêu cầu ${created.requestCode} tới ${created.siteName ?? "bãi xe"}. Bãi xe sẽ duyệt và hẹn bạn nhận thẻ.`); onClose(); }
  };
  return <Modal open={open} onClose={onClose} size="lg" title={replaceCard ? `Yêu cầu đổi thẻ ${replaceCard.cardCode}` : business ? "Yêu cầu cấp thẻ cho doanh nghiệp" : "Yêu cầu cấp thẻ gửi xe"}
    description={replaceCard ? "Bãi xe sẽ đổi thẻ mới và chuyển quyền gửi xe sang thẻ mới. Có thể phát sinh phí đổi thẻ theo biểu phí của bãi." : "Yêu cầu được gửi tới bãi xe. Bạn nhận thẻ tại bãi sau khi yêu cầu được duyệt; thẻ chỉ dùng được khi bãi xe kích hoạt."}
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Hủy</Button>
      <Button type="button" data-testid="button-send-card-request" disabled={action.busy} onClick={() => void submit()}>{action.busy ? "Đang gửi…" : "Gửi yêu cầu"}</Button>
    </>}>
    <div className="space-y-3">
      <Field label="Bãi xe" required>{replaceCard ? <TextInput disabled value={replaceCard.siteName} /> : <SitePicker value={site} onChange={setSite} />}</Field>
      {business && !replaceCard && <Field label="Thẻ dành cho" required>
        <SelectInput testId="select-request-target" value={form.target} onChange={(target) => setForm({ ...form, target })}
          options={[{ value: "EMPLOYEE", label: "Một nhân viên (thẻ riêng của nhân viên)" }, { value: "VEHICLE", label: "Một xe trong đội xe của doanh nghiệp" }, { value: "BUSINESS", label: "Doanh nghiệp (thẻ chung, cần ghi rõ mục đích)" }]} />
      </Field>}
      {business && !replaceCard && form.target === "EMPLOYEE" && <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Họ tên nhân viên" required><TextInput data-testid="input-employee-name" value={form.employeeName} onChange={(event) => setForm({ ...form, employeeName: event.target.value })} /></Field>
        <Field label="Số điện thoại"><TextInput value={form.employeePhone} onChange={(event) => setForm({ ...form, employeePhone: event.target.value })} inputMode="tel" /></Field>
        <Field label="Mã nhân viên"><TextInput value={form.employeeCode} onChange={(event) => setForm({ ...form, employeeCode: event.target.value })} /></Field>
      </div>}
      {business && !replaceCard && form.target === "BUSINESS" && <Field label="Số lượng thẻ" required hint="Thẻ chung của doanh nghiệp không tự cho mọi nhân viên dùng; bãi xe sẽ cấp quyền theo thỏa thuận.">
        <TextInput type="number" min={1} max={100} value={form.quantity} onChange={(event) => setForm({ ...form, quantity: event.target.value })} />
      </Field>}
      {!replaceCard && <div className="grid gap-3 sm:grid-cols-2">
        <Field label={business && form.target === "VEHICLE" ? "Biển số xe" : "Biển số xe đi kèm"} required={business && form.target === "VEHICLE"} hint={business && form.target === "VEHICLE" ? "Xe phải có trong danh sách đội xe của doanh nghiệp." : "Không bắt buộc."}>
          <TextInput data-testid="input-request-plate" value={form.plateNumber} onChange={(event) => setForm({ ...form, plateNumber: event.target.value.toUpperCase() })} placeholder="VD: 30A-123.45" />
        </Field>
        <Field label="Loại xe"><SelectInput value={form.vehicleType} onChange={(vehicleType) => setForm({ ...form, vehicleType })} options={Object.entries(VEHICLE_TYPE_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
      </div>}
      {!business && !replaceCard && (passes.data?.passes.length ?? 0) > 0 && <Field label="Dùng thẻ cho vé tháng" hint="Không bắt buộc. Vé tháng phải thuộc đúng bãi xe đã chọn.">
        <SelectInput value={form.ticketId} onChange={(ticketId) => setForm({ ...form, ticketId })} placeholder="Không liên kết vé tháng"
          options={(passes.data?.passes ?? []).map((pass) => ({ value: pass.id, label: `${pass.ticketNumber}${pass.plateNumber ? ` · ${pass.plateNumber}` : ""}${pass.expiresAt ? ` · đến ${fmtDate(pass.expiresAt)}` : ""}` }))} />
      </Field>}
      <Field label={replaceCard ? "Lý do đổi thẻ" : "Ghi chú cho bãi xe"} required={Boolean(replaceCard)}><TextArea data-testid="input-request-notes" rows={2} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
      <Feedback error={action.error} />
    </div>
  </Modal>;
}

function LostModal({ card, onClose, onDone }: { card: MyCard | null; onClose: () => void; onDone: (message: string) => void }) {
  const [description, setDescription] = useState("");
  const action = useAction();
  useEffect(() => { setDescription(""); action.setError(""); }, [card]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    if (!card) return;
    if (description.trim().length < 3) { action.setError("Mô tả ngắn mất ở đâu, khi nào."); return; }
    const result = await action.run(() => api<{ reportCode: string; message: string }>(`${BASE}/${card.id}/report-lost`, { body: { description: description.trim() } }));
    if (result) { onDone(`${result.message} Mã báo cáo ${result.reportCode}.`); onClose(); }
  };
  return <Modal open={card !== null} onClose={onClose} title={card ? `Báo mất thẻ ${card.cardCode}` : "Báo mất thẻ"}
    description="Thẻ bị khóa ngay để không ai dùng được. Bãi xe xác nhận và liên hệ bạn để cấp thẻ thay thế; quyền gửi xe của bạn được giữ nguyên và chuyển sang thẻ mới."
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Hủy</Button>
      <Button type="button" variant="destructive" data-testid="button-confirm-report-lost" disabled={action.busy} onClick={() => void submit()}>Báo mất và khóa thẻ</Button>
    </>}>
    <Field label="Mất ở đâu, khi nào" required><TextArea data-testid="input-lost-description" value={description} onChange={(event) => setDescription(event.target.value)} /></Field>
    <Feedback error={action.error} />
  </Modal>;
}

/** Card tiles. `mode` keeps only the action of the screen: Report Lost Card shows the loss button, Request Replacement the replacement one. */
function CardsTab({ data, cards = data.cards, mode = "all", onLost, onReplace, onHistory }: {
  data: CardsBody; cards?: MyCard[]; mode?: "all" | "lost" | "replace"; onLost: (card: MyCard) => void; onReplace: (card: MyCard) => void; onHistory: (card: MyCard) => void;
}) {
  if (!cards.length) return <Hint>{data.type === "business" ? "Doanh nghiệp chưa có thẻ nào ở mục này." : "Bạn chưa có thẻ gửi xe nào."} Gửi yêu cầu cấp thẻ, bãi xe sẽ duyệt và cấp thẻ.</Hint>;
  return <div className="grid gap-4 lg:grid-cols-2" data-testid="list-my-cards">
    {cards.map((card) => <section key={card.id} className="space-y-3 rounded-2xl border bg-card p-5" data-testid={`my-card-${card.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50"><CreditCard className="h-5 w-5 text-emerald-700" /></span>
          <div><p className="font-mono text-lg font-black">{card.cardCode}</p><p className="text-xs text-muted-foreground">{card.productName} · <span className="font-mono">{card.uidMasked}</span></p></div>
        </div>
        <StatusBadge status={card.status} label={card.statusLabel} testId={`status-my-card-${card.id}`} />
      </div>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div><dt className="text-xs text-muted-foreground">Bãi xe</dt><dd className="font-medium">{card.siteName}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Người hoặc xe sử dụng</dt><dd className="font-medium">{card.holderName ?? "—"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Biển số</dt><dd className="font-mono">{card.plateNumber ?? "—"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Hiệu lực thẻ</dt><dd>{fmtDate(card.validFrom)} đến {card.validTo ? fmtDate(card.validTo) : "không thời hạn"}</dd></div>
        {card.employeeCode && <div><dt className="text-xs text-muted-foreground">Mã nhân viên</dt><dd>{card.employeeCode}</dd></div>}
        <div><dt className="text-xs text-muted-foreground">Dùng lần cuối</dt><dd>{fmtDateTime(card.lastUsedAt)}</dd></div>
      </dl>
      <div>
        <p className="text-xs font-semibold text-muted-foreground">Quyền gửi xe đi kèm</p>
        <ul className="mt-1 space-y-1 text-sm">
          {card.entitlements.map((ent) => <li key={ent.entitlementCode} className="flex flex-wrap items-center gap-2"><StatusBadge status={ent.status} label={ENTITLEMENT_STATUS[ent.status] ?? ent.status} /><span>{ent.typeLabel}</span>
            <span className="text-xs text-muted-foreground">{ent.siteName ? `${ent.siteName} · ` : ""}đến {ent.validTo ? fmtDate(ent.validTo) : "không thời hạn"}</span></li>)}
          {!card.entitlements.length && <li className="text-amber-700">Thẻ chưa có quyền gửi xe nên chưa qua được cổng. Liên hệ bãi xe.</li>}
        </ul>
      </div>
      {card.pendingLossReport && <Hint tone="warn">Đã báo mất ({card.pendingLossReport}), thẻ đang tạm khóa chờ bãi xe xác nhận.</Hint>}
      <div className="flex flex-wrap gap-2 border-t pt-3">
        {mode === "all" && <Button type="button" size="sm" variant="outline" onClick={() => onHistory(card)}>Lịch sử ra vào</Button>}
        {mode !== "replace" && card.canReportLost && !card.pendingLossReport && <Button type="button" size="sm" variant={mode === "lost" ? "destructive" : "outline"} data-testid={`button-report-lost-${card.id}`} onClick={() => onLost(card)}>Báo mất thẻ</Button>}
        {mode === "lost" && !card.canReportLost && !card.pendingLossReport && <span className="text-xs text-muted-foreground">Thẻ đang {card.statusLabel.toLowerCase()}, không cần báo mất.</span>}
        {mode !== "lost" && <Button type="button" size="sm" variant={mode === "replace" ? "default" : "outline"} data-testid={`button-request-replacement-${card.id}`} onClick={() => onReplace(card)}>Yêu cầu đổi thẻ</Button>}
      </div>
    </section>)}
  </div>;
}

function RequestsTab({ onNew, refresh, kind, target, newLabel = "Yêu cầu thẻ mới", hint }: {
  onNew?: () => void; refresh: number; kind?: "new" | "replacement"; target?: string; newLabel?: string; hint?: string;
}) {
  const [page, setPage] = useState(1);
  const filter = `${kind ? `&kind=${kind}` : ""}${target ? `&target=${target}` : ""}`;
  const list = useLoad<{ items: RequestRow[]; total: number }>(`${BASE}/requests?page=${page}&pageSize=25${filter}&refresh=${refresh}`);
  const action = useAction(list.reload);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Hint>{hint ?? "Yêu cầu được bãi xe duyệt; khi được duyệt, bạn nhận thẻ tại bãi. Bạn có thể hủy yêu cầu khi bãi xe chưa duyệt."}</Hint>
      {onNew && <Button type="button" data-testid="button-new-card-request" onClick={onNew}>{newLabel}</Button>}
    </div>
    <Feedback error={action.error || list.error} notice={action.notice} />
    <DataTable testId="table-my-requests" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={900} empty="Bạn chưa gửi yêu cầu nào." columns={[
      { header: "Mã yêu cầu", cell: (row) => <div><p className="font-mono text-xs font-semibold">{row.requestCode}</p><p className="text-[11px] text-muted-foreground">{fmtDateTime(row.createdAt)}</p></div> },
      { header: "Loại", cell: (row) => row.requestTypeLabel },
      { header: "Bãi xe", cell: (row) => row.siteName ?? "—" },
      { header: "Cho", cell: (row) => <div><p>{row.holderName ?? row.targetTypeLabel}</p><p className="font-mono text-[11px] text-muted-foreground">{[row.plateNumber, row.employeeCode].filter(Boolean).join(" · ")}</p></div> },
      { header: "Số thẻ", className: "text-right", cell: (row) => `${row.fulfilledQuantity}/${row.quantity}` },
      { header: "Trạng thái", cell: (row) => <div><StatusBadge status={row.status} label={row.statusLabel} testId={`status-my-request-${row.id}`} />{row.decisionNote && <p className="mt-0.5 text-[11px] text-muted-foreground">{row.decisionNote}</p>}</div> },
      { header: "", className: "text-right", cell: (row) => row.status === "SUBMITTED" ? <Button type="button" size="sm" variant="ghost" disabled={action.busy}
        onClick={() => void action.run(() => api(`${BASE}/requests/${row.id}/cancel`, { body: {} }), `Đã hủy yêu cầu ${row.requestCode}.`)}>Hủy yêu cầu</Button> : null },
    ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

function HistoryTab({ cards, cardId, onCard }: { cards: MyCard[]; cardId: string; onCard: (cardId: string) => void }) {
  const [page, setPage] = useState(1);
  const list = useLoad<{ items: HistoryRow[]; total: number }>(`${BASE}/history?page=${page}&pageSize=30${cardId ? `&cardId=${cardId}` : ""}`);
  return <div className="space-y-4">
    <div className="w-72"><SelectInput ariaLabel="Thẻ" value={cardId} onChange={(next) => { onCard(next); setPage(1); }} placeholder="Mọi thẻ và xe của tôi" options={cards.map((card) => ({ value: card.id, label: card.cardCode }))} /></div>
    <Feedback error={list.error} />
    <DataTable testId="table-my-history" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={760} empty="Chưa có lượt ra vào nào." columns={[
      { header: "Thời điểm", cell: (row) => <span className="text-xs">{fmtDateTime(row.occurredAt)}</span> },
      { header: "Bãi xe", cell: (row) => row.siteName },
      { header: "Chiều", cell: (row) => row.directionLabel },
      { header: "Thẻ / biển số", cell: (row) => <span className="font-mono text-xs">{[row.cardCode, row.plateNumber].filter(Boolean).join(" · ") || "—"}</span> },
      { header: "Kết quả", cell: (row) => <div><StatusBadge status={row.decision} label={row.decisionLabel} />{row.reasonLabel && <p className="mt-0.5 text-[11px] text-muted-foreground">{row.reasonLabel}</p>}</div> },
    ]} />
    <Pager page={page} pageSize={30} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

type ImportRow = { line: number; target: string; employeeName: string; employeePhone: string; employeeCode: string; plateNumber: string; vehicleType: string; notes: string; result?: string; ok?: boolean };
const TEMPLATE_HEADER = ["doi_tuong (EMPLOYEE/VEHICLE)", "ho_ten_nhan_vien", "so_dien_thoai", "ma_nhan_vien", "bien_so", "loai_xe (motorbike/car/truck/bus/bicycle)", "ghi_chu"];

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = []; let cell = ""; let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === "," || char === ";") { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((cells) => cells.map((value) => value.replace(/^﻿/, "").trim())).filter((cells) => cells.some(Boolean));
}

function BulkTab({ onDone }: { onDone: () => void }) {
  const [site, setSite] = useState<Site | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [busy, setBusy] = useState(false);
  const action = useAction();
  const token = useAuthStore((state) => state.token);
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    const parsed = parseCsv(await file.text());
    const body = parsed[0]?.[0]?.toLowerCase().startsWith("doi_tuong") ? parsed.slice(1) : parsed;
    if (!body.length) { action.setError("Tệp không có dòng dữ liệu."); return; }
    if (body.length > 200) { action.setError("Mỗi lần nhập tối đa 200 dòng."); return; }
    action.setError("");
    setRows(body.map((cells, index) => ({
      line: index + 2, target: (cells[0] || "EMPLOYEE").toUpperCase(), employeeName: cells[1] ?? "", employeePhone: cells[2] ?? "", employeeCode: cells[3] ?? "",
      plateNumber: (cells[4] ?? "").toUpperCase(), vehicleType: cells[5] || "motorbike", notes: cells[6] ?? "",
    })));
  };
  const send = async () => {
    if (!site) { action.setError("Chọn bãi xe nhận yêu cầu."); return; }
    setBusy(true);
    const next = [...rows];
    for (let index = 0; index < next.length; index += 1) {
      const row = next[index];
      if (row.ok) continue;
      try {
        const body: Record<string, unknown> = { siteId: site.siteId, requestType: "NEW", target: row.target === "VEHICLE" ? "VEHICLE" : "EMPLOYEE", ...(row.notes ? { notes: row.notes } : {}) };
        if (row.plateNumber) { body.plateNumber = row.plateNumber; body.vehicleType = VEHICLE_TYPE_LABELS[row.vehicleType] ? row.vehicleType : "motorbike"; }
        if (body.target === "EMPLOYEE") Object.assign(body, { employeeName: row.employeeName, ...(row.employeePhone ? { employeePhone: row.employeePhone } : {}), ...(row.employeeCode ? { employeeCode: row.employeeCode } : {}) });
        const created = await api<RequestRow>(`${BASE}/requests`, { body });
        next[index] = { ...row, ok: true, result: created.requestCode };
      } catch (cause) {
        next[index] = { ...row, ok: false, result: cause instanceof Error ? cause.message : "Lỗi" };
      }
      setRows([...next]);
    }
    setBusy(false);
    const sent = next.filter((row) => row.ok).length;
    action.setNotice(`Đã gửi ${sent}/${next.length} yêu cầu.${sent < next.length ? " Sửa các dòng lỗi trong tệp rồi nhập lại; dòng đã gửi sẽ được bỏ qua." : ""}`);
    onDone();
  };
  const exportCards = () => action.run(async () => {
    const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api${BASE}/export.csv`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) throw new Error("Không xuất được danh sách thẻ.");
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url; link.download = `the-doanh-nghiep-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }, "Đã tải danh sách thẻ của doanh nghiệp.");
  const counts = useMemo(() => ({ ok: rows.filter((row) => row.ok).length, failed: rows.filter((row) => row.ok === false).length }), [rows]);
  return <div className="space-y-4">
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="font-bold">Xuất danh sách thẻ</h2>
        <p className="text-sm text-muted-foreground">Mọi thẻ đang dùng của doanh nghiệp, nhân viên và đội xe: mã thẻ, người hoặc xe sử dụng, bãi xe, hiệu lực, lần dùng cuối.</p>
        <Button type="button" variant="outline" data-testid="button-export-business-cards" disabled={action.busy} onClick={() => void exportCards()}><Download className="mr-1.5 h-4 w-4" />Tải CSV</Button>
      </section>
      <section className="space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="font-bold">Nhập yêu cầu cấp thẻ hàng loạt</h2>
        <p className="text-sm text-muted-foreground">Mỗi dòng là một yêu cầu thẻ cho một nhân viên hoặc một xe của doanh nghiệp. Bãi xe duyệt từng yêu cầu.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => downloadCsv("mau-yeu-cau-the.csv", TEMPLATE_HEADER, [["EMPLOYEE", "Nguyễn Văn A", "0901234567", "NV001", "30A-123.45", "car", ""], ["VEHICLE", "", "", "", "29C-678.90", "truck", "Xe giao hàng"]])}>Tải tệp mẫu</Button>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted"><Upload className="h-4 w-4" />Chọn tệp CSV
            <input type="file" accept=".csv,text/csv" className="sr-only" data-testid="input-bulk-file" onChange={(event) => { void readFile(event.target.files?.[0]); event.target.value = ""; }} />
          </label>
        </div>
      </section>
    </div>
    {rows.length > 0 && <section className="space-y-3 rounded-2xl border bg-card p-5">
      <Field label="Bãi xe nhận các yêu cầu" required><SitePicker value={site} onChange={setSite} /></Field>
      <DataTable testId="table-bulk-rows" rows={rows} rowKey={(row) => row.line} minWidth={900} columns={[
        { header: "Dòng", cell: (row) => row.line },
        { header: "Đối tượng", cell: (row) => row.target === "VEHICLE" ? "Xe" : "Nhân viên" },
        { header: "Nhân viên", cell: (row) => <div><p>{row.employeeName || "—"}</p><p className="text-[11px] text-muted-foreground">{[row.employeePhone, row.employeeCode].filter(Boolean).join(" · ")}</p></div> },
        { header: "Biển số", cell: (row) => <span className="font-mono text-xs">{row.plateNumber || "—"}</span> },
        { header: "Kết quả", cell: (row) => row.result ? <span className={`text-xs ${row.ok ? "text-emerald-700" : "text-red-600"}`}>{row.result}</span> : <span className="text-xs text-muted-foreground">Chưa gửi</span> },
      ]} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" data-testid="button-send-bulk" disabled={busy || !site} onClick={() => void send()}>{busy ? "Đang gửi…" : `Gửi ${rows.length - counts.ok} yêu cầu`}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setRows([])}>Bỏ tệp</Button>
        {(counts.ok > 0 || counts.failed > 0) && <span className="text-sm text-muted-foreground">Thành công {counts.ok} · lỗi {counts.failed}</span>}
      </div>
    </section>}
    <Feedback error={action.error} notice={action.notice} />
  </div>;
}

const SUMMARY_BLOCKED = new Set(["SUSPENDED", "LOST", "DAMAGED"]);

/**
 * One tab per menu entry. Customer: View Cards, Request Card, Report Lost Card, Request Replacement, View Access History.
 * Business: Employee Card Requests, Vehicle Card Assignments, Bulk Import/Export, Card Monitoring (plus its access history).
 */
export default function CustomerCardsPage() {
  const data = useLoad<CardsBody>(BASE);
  const [rawTab, setTab] = useQueryParam("tab", "cards");
  const [historyCard, setHistoryCard] = useState("");
  const [requesting, setRequesting] = useState<{ target: string } | null>(null);
  const [replaceCard, setReplaceCard] = useState<MyCard | null>(null);
  const [lostCard, setLostCard] = useState<MyCard | null>(null);
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const business = data.data?.type === "business";
  const tab = rawTab === "requests" ? (business ? "employees" : "request") : rawTab;
  const done = (message: string) => { setNotice(message); data.reload(); setRefresh((value) => value + 1); };
  const cards = data.data?.cards ?? [];
  const tabs = business
    ? [{ key: "employees", label: "Yêu cầu thẻ nhân viên" }, { key: "vehicles", label: "Thẻ gán cho xe" }, { key: "bulk", label: "Nhập, xuất danh sách" },
      { key: "cards", label: "Theo dõi thẻ" }, { key: "history", label: "Lịch sử ra vào" }]
    : [{ key: "cards", label: "Thẻ của tôi" }, { key: "request", label: "Yêu cầu cấp thẻ" }, { key: "lost", label: "Báo mất thẻ" },
      { key: "replace", label: "Yêu cầu đổi thẻ" }, { key: "history", label: "Lịch sử ra vào" }];
  const openReplace = (card: MyCard) => { setReplaceCard(card); setRequesting({ target: "EMPLOYEE" }); };
  const showHistory = (card: MyCard) => { setHistoryCard(String(card.id)); setTab("history"); };
  const active = cards.filter((card) => card.status === "ACTIVE").length;
  const blocked = cards.filter((card) => SUMMARY_BLOCKED.has(card.status)).length;
  const noRight = cards.filter((card) => !card.entitlements.some((ent) => ent.status === "ACTIVE")).length;
  return <Page testId="page-customer-cards" title="Thẻ gửi xe"
    description={business
      ? "Thẻ của doanh nghiệp, nhân viên và đội xe, quyền gửi xe đi kèm, yêu cầu cấp thẻ và lịch sử ra vào. Bãi xe duyệt và kích hoạt mọi thẻ."
      : "Thẻ bạn đang dùng, quyền gửi xe đi kèm, lịch sử ra vào, báo mất và yêu cầu thẻ. Bạn không tự kích hoạt thẻ: bãi xe duyệt và cấp thẻ."}>
    <LoadState loading={data.loading && !data.data} error={data.error} onRetry={data.reload} />
    {data.data && <>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <Feedback notice={notice} />
      {tab === "cards" && <>
        {business && <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="business-card-summary">
          <Stat label="Thẻ của doanh nghiệp" value={cards.length} />
          <Stat label="Đang sử dụng" value={active} tone="good" />
          <Stat label="Tạm khóa, mất, hỏng" value={blocked} tone={blocked ? "bad" : undefined} />
          <Stat label="Chưa có quyền gửi xe hiệu lực" value={noRight} tone={noRight ? "warn" : undefined} />
        </section>}
        <CardsTab data={data.data} onLost={setLostCard} onReplace={openReplace} onHistory={showHistory} />
      </>}
      {tab === "request" && !business && <RequestsTab refresh={refresh} kind="new" onNew={() => { setReplaceCard(null); setRequesting({ target: "EMPLOYEE" }); }} />}
      {tab === "lost" && <div className="space-y-4">
        <Hint tone="warn">Báo mất ngay khi không còn giữ thẻ: thẻ bị khóa tức thì để không ai dùng được. Bãi xe xác nhận rồi đổi thẻ mới, quyền gửi xe của bạn được giữ nguyên và chuyển sang thẻ mới.</Hint>
        <CardsTab data={data.data} mode="lost" onLost={setLostCard} onReplace={openReplace} onHistory={showHistory} />
      </div>}
      {tab === "replace" && <div className="space-y-6">
        <Hint>Đổi thẻ khi thẻ hỏng, mờ, không đọc được hoặc sau khi đã báo mất. Chọn thẻ cần đổi; bãi xe duyệt, cấp thẻ mới và chuyển quyền gửi xe sang thẻ mới.</Hint>
        <CardsTab data={data.data} mode="replace" onLost={setLostCard} onReplace={openReplace} onHistory={showHistory} />
        <section className="space-y-3"><h2 className="text-base font-bold">Yêu cầu đổi thẻ đã gửi</h2>
          <RequestsTab refresh={refresh} kind="replacement" hint="Theo dõi yêu cầu đổi thẻ. Bạn có thể hủy khi bãi xe chưa duyệt." /></section>
      </div>}
      {tab === "employees" && business && <RequestsTab refresh={refresh} kind="new" target="EMPLOYEE" newLabel="Yêu cầu thẻ nhân viên"
        hint="Mỗi nhân viên nên có thẻ riêng. Bãi xe duyệt và cấp thẻ; nhiều nhân viên một lúc thì dùng mục Nhập, xuất danh sách."
        onNew={() => { setReplaceCard(null); setRequesting({ target: "EMPLOYEE" }); }} />}
      {tab === "vehicles" && business && <div className="space-y-6">
        <CardsTab data={data.data} cards={cards.filter((card) => card.targetType === "VEHICLE")} onLost={setLostCard} onReplace={openReplace} onHistory={showHistory} />
        <section className="space-y-3"><h2 className="text-base font-bold">Yêu cầu thẻ cho xe</h2>
          <RequestsTab refresh={refresh} kind="new" target="VEHICLE" newLabel="Yêu cầu thẻ cho xe"
            hint="Thẻ gắn với một xe trong đội xe của doanh nghiệp. Tại làn có camera biển số, biển số phải khớp với xe được gán."
            onNew={() => { setReplaceCard(null); setRequesting({ target: "VEHICLE" }); }} /></section>
      </div>}
      {tab === "history" && <HistoryTab cards={cards} cardId={historyCard} onCard={setHistoryCard} />}
      {tab === "bulk" && business && <BulkTab onDone={() => setRefresh((value) => value + 1)} />}
    </>}
    <RequestModal open={requesting !== null} business={business} replaceCard={replaceCard} presetTarget={requesting?.target}
      onClose={() => { setRequesting(null); setReplaceCard(null); }} onDone={done} />
    <LostModal card={lostCard} onClose={() => setLostCard(null)} onDone={done} />
  </Page>;
}
