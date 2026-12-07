import { useEffect, useState } from "react";
import { CreditCard, ScanLine } from "lucide-react";
import {
  api, Button, Check, Feedback, Field, Hint, LoadState, Modal, SelectInput, TextArea, TextInput, PAYMENT_METHOD_LABELS,
  fmtDate, fmtMoney, labelsToOptions, qs, useAction, useCardsRole, useLoad, useSites,
} from "./shared";
import {
  EntitlementForm, SubjectForm, defaultEntitlementType, emptyEntitlement, emptySubject, entitlementPayload, entitlementProblem, subjectPayload, subjectProblem,
  type EntitlementDraft, type SubjectDraft,
} from "./subject-form";
import type { CardRow } from "./inventory";

/**
 * The actions of a card's life after it was issued: lock, unlock, report lost or damaged, replace, return,
 * restock, destroy, reopen, change the holder, add a secondary or temporary assignment, edit.
 * Card 360, the lifecycle screen and the assignment screen all open the same dialogs, so one rule set applies.
 */
export type AssignmentView = {
  id: number; cardId: number; targetType: string; targetTypeLabel: string; lotId: number; lotName: string; zone: string | null; assignmentType: string; typeLabel: string;
  validFrom: string; validTo: string | null; status: string; statusLabel: string; apartmentCode: string | null; employeeCode: string | null; issuanceCode: string | null;
  holderName: string | null; holderPhone: string | null; holderPlate: string | null; assignedAt: string; revokedAt: string | null; revokedReason: string | null; notes: string | null;
};
export type AuditRow = {
  id: number; actorName: string | null; actorRole: string | null; actorScope: string | null; entityType: string; entityId: string | null; cardId: number | null; cardCode?: string | null; lotName?: string | null;
  action: string; before: unknown; after: unknown; reason: string | null; requestRef: string | null; ipAddress: string | null; source: string | null; createdAt: string;
};
export type CardPermissions = Record<"manage" | "issue" | "lock" | "unlock" | "reportLost" | "reportDamaged" | "replace" | "return" | "reassign" | "extraAssignment" | "restock" | "destroy" | "reopen" | "edit", boolean>;
export type CardDetail = {
  card: {
    id: number; cardCode: string; cardUid: string | null; uidMasked: string; cardSerial: string | null; status: string; statusLabel: string; statusReason: string | null;
    notes: string | null; issuedAt: string | null; activatedAt: string | null; lastUsedAt: string | null; createdAt: string; updatedAt: string;
  };
  product: { name: string; code: string; cardTypeName: string; technologyName: string; credentialKind: string; formatName: string | null; providerName: string | null };
  warehouse: { id: number; name: string; type: string; typeLabel: string; siteId: number | null };
  batch: { id: number; code: string } | null;
  currentAssignment: AssignmentView | null;
  heldDeposit: { id: number; amount: number; heldAt: string } | null;
  assignments: AssignmentView[];
  entitlements: Array<{
    id: number; entitlementCode: string; entitlementType: string; typeLabel: string; status: string; statusLabel: string; validFrom: string; validTo: string | null; lotName: string | null;
    ticketId: number | null; coversParkingFee: boolean; maxConcurrent: number | null; maxUses: number | null; usedCount: number; holderName: string | null;
    link: "CARD" | "HOLDER" | "REMOVED"; linkLabel: string; unlinkedAt: string | null;
  }>;
  accessEvents: Array<{ id: number; eventId: string; occurredAt: string; lane: string | null; direction: string; plateNumber: string | null; source: string; decision: string; decisionLabel: string; reasonCode: string; reasonLabel: string }>;
  feeTransactions: Array<{ id: number; transactionCode: string; feeType: string; feeTypeLabel: string; amount: number; paymentMethod: string; status: string; payerName: string | null; collectorName: string | null; collectedAt: string; notes: string | null }>;
  deposits: Array<{ id: number; amount: number; status: string; statusLabel: string; heldAt: string; settledAt: string | null; notes: string | null }>;
  replacements: Array<{ id: number; replacementCode: string; oldCardId: number; newCardId: number; oldCardCode: string; newCardCode: string; reasonLabel: string; feeAmount: number; entitlementsMoved: number; performerName: string | null; performedAt: string; notes: string | null; role: "OLD" | "NEW" }>;
  returns: Array<{ id: number; returnCode: string; reasonLabel: string; cardCondition: string; conditionLabel: string; depositAction: string; depositAmount: number; restocked: boolean; receiverName: string | null; receivedAt: string; notes: string | null }>;
  incidents: Array<{ id: number; reportCode: string; reportType: string; typeLabel: string; reportedByType: string; reporterName: string | null; description: string; status: string; statusLabel: string; resolutionNote: string | null; resolvedAt: string | null; createdAt: string }>;
  statusHistory: Array<{ id: number; fromStatus: string | null; toStatus: string; fromLabel: string | null; toLabel: string; reason: string | null; referenceCode: string | null; actorName: string | null; createdAt: string }>;
  stockTransactions: Array<{ id: number; transactionType: string; typeLabel: string; fromName: string | null; toName: string | null; referenceCode: string | null; note: string | null; actorName: string | null; createdAt: string }>;
  auditLogs: AuditRow[];
  permissions: CardPermissions;
  labels: { cardStatus: Record<string, string>; replacementReasons: Record<string, string>; returnReasons: Record<string, string>; conditions: Record<string, string> };
};

export type CardAction = "lock" | "unlock" | "reportLost" | "reportDamaged" | "replace" | "return" | "restock" | "destroy" | "reopen" | "reassign" | "extra" | "edit";
export type ActionTarget = { id: number; cardCode: string; status?: string; cardSerial?: string | null; notes?: string | null };
type DialogProps = { card: ActionTarget; onClose: () => void; onDone: (message: string) => void };

/** Scan or type a UID, a printed serial or a CRD code and get the card (inside the caller's scope). */
export function FindCard({ onFound, placeholder = "Đặt con trỏ ở đây rồi quẹt thẻ, hoặc nhập serial / mã CRD", buttonLabel = "Tìm thẻ", testId = "input-find-card" }: {
  onFound: (card: CardRow) => void; placeholder?: string; buttonLabel?: string; testId?: string;
}) {
  const [scan, setScan] = useState("");
  const lookup = useAction();
  const find = async () => {
    if (scan.trim().length < 3) { lookup.setError("Quét hoặc nhập ít nhất 3 ký tự của mã thẻ."); return; }
    const found = await lookup.run(() => api<CardRow>(`/cards/lookup?uid=${encodeURIComponent(scan.trim())}`));
    if (found) { setScan(""); onFound(found); }
  };
  return <div className="space-y-1.5">
    <span className="flex gap-2">
      <TextInput data-testid={testId} value={scan} onChange={(event) => setScan(event.target.value)} placeholder={placeholder}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void find(); } }} />
      <Button type="button" variant="outline" disabled={lookup.busy} data-testid={`${testId}-button`} onClick={() => void find()}><ScanLine className="mr-1.5 h-4 w-4" />{buttonLabel}</Button>
    </span>
    <Feedback error={lookup.error} />
  </div>;
}

// ───────────── Actions that only need a reason ─────────────

type ReasonConfig = { title: string; description: string; label: string; confirm: string; path: string; field: string; optional?: boolean; destructive?: boolean; done: (code: string) => string };
const REASON_ACTIONS: Partial<Record<CardAction, ReasonConfig>> = {
  lock: {
    title: "Khóa thẻ", label: "Lý do khóa", confirm: "Khóa thẻ", path: "lock", field: "reason", done: (code) => `Đã khóa thẻ ${code}.`,
    description: "Thẻ bị khóa sẽ bị từ chối tại mọi làn cho tới khi được mở khóa. Lần gán và quyền gửi xe được giữ nguyên.",
  },
  unlock: {
    title: "Mở khóa thẻ", label: "Lý do mở khóa", confirm: "Mở khóa", path: "unlock", field: "reason", done: (code) => `Đã mở khóa thẻ ${code}.`,
    description: "Thẻ trở lại trạng thái trước khi khóa. Báo mất đang chờ xác nhận của thẻ này sẽ được đóng là không xác nhận.",
  },
  reportDamaged: {
    title: "Báo hỏng thẻ", label: "Mô tả tình trạng", confirm: "Xác nhận thẻ hỏng", path: "report-damaged", field: "description", done: (code) => `Đã ghi nhận thẻ ${code} hỏng.`,
    description: "Thẻ chuyển sang trạng thái Hỏng và bị từ chối tại cổng. Sau đó có thể đổi thẻ khác cho người dùng, quyền gửi xe được chuyển sang thẻ mới.",
  },
  restock: {
    title: "Nhập lại kho", label: "Ghi chú", confirm: "Nhập lại kho", path: "restock", field: "note", optional: true, done: (code) => `Đã nhập thẻ ${code} lại kho.`,
    description: "Thẻ đã thu hồi còn tốt được đưa lại vào kho đang quản lý nó để cấp cho người khác.",
  },
  destroy: {
    title: "Hủy thẻ", label: "Lý do hủy", confirm: "Hủy thẻ vĩnh viễn", path: "destroy", field: "reason", destructive: true, done: (code) => `Đã hủy thẻ ${code}.`,
    description: "Thẻ đã hủy không dùng lại được và không hoàn tác được. Toàn bộ lịch sử của thẻ vẫn được giữ để tra cứu.",
  },
  reopen: {
    title: "Mở lại thẻ báo mất hoặc hỏng", label: "Lý do mở lại", confirm: "Mở lại thẻ", path: "reopen", field: "reason", done: (code) => `Đã mở lại thẻ ${code}.`,
    description: "Chỉ Super Admin, dùng khi báo nhầm. Thẻ trở lại đang sử dụng nếu còn lần gán, ngược lại về kho.",
  },
};

function ReasonDialog({ action, card, onClose, onDone }: DialogProps & { action: CardAction }) {
  const { isAdmin } = useCardsRole();
  const lost = action === "reportLost";
  const config: ReasonConfig = REASON_ACTIONS[action] ?? {
    title: "Báo mất thẻ", label: "Mô tả (mất ở đâu, khi nào, ai báo)", confirm: isAdmin ? "Xác nhận mất thẻ" : "Báo mất và tạm khóa", path: "report-lost", field: "description",
    done: (code) => isAdmin ? `Đã ghi nhận mất thẻ ${code}.` : `Đã báo mất và tạm khóa thẻ ${code}, chờ Site Admin xác nhận.`,
    description: isAdmin
      ? "Thẻ chuyển sang Báo mất ngay và bị từ chối tại mọi làn. Sau đó có thể đổi thẻ khác cho người dùng, quyền gửi xe được chuyển sang thẻ mới."
      : "Thẻ bị tạm khóa ngay và chờ Site Admin xác nhận. Nếu báo nhầm, Site Admin không xác nhận và thẻ được mở lại.",
  };
  const [text, setText] = useState("");
  const [stolen, setStolen] = useState(false);
  const run = useAction();
  const ready = config.optional || text.trim().length >= 3;
  const submit = async () => {
    const body: Record<string, unknown> = text.trim() ? { [config.field]: text.trim() } : {};
    if (lost && stolen) body.stolen = true;
    const result = await run.run(() => api<unknown>(`/cards/${card.id}/${config.path}`, { body }));
    if (result !== undefined) { onDone(config.done(card.cardCode)); onClose(); }
  };
  return <Modal open onClose={onClose} title={`${config.title} ${card.cardCode}`} description={config.description}
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Đóng</Button>
      <Button type="button" variant={config.destructive ? "destructive" : "default"} data-testid="button-confirm-card-action" disabled={run.busy || !ready} onClick={() => void submit()}>{run.busy ? "Đang lưu…" : config.confirm}</Button>
    </>}>
    <div className="space-y-3">
      <Field label={config.label} required={!config.optional} hint={config.optional ? undefined : "Tối thiểu 3 ký tự. Nội dung này được ghi vào lịch sử trạng thái và nhật ký của thẻ."}>
        <TextArea autoFocus data-testid="input-card-action-reason" value={text} onChange={(event) => setText(event.target.value)} />
      </Field>
      {lost && <Check label="Nghi bị trộm (ghi nhận là thẻ bị đánh cắp)" checked={stolen} onChange={setStolen} />}
      <Feedback error={run.error} />
    </div>
  </Modal>;
}

// ───────────── Replace (old card retired, rights move to the new card) ─────────────

type Quote = { fees: Record<string, number>; deposit: { id: number; amount: number } | null; siteId?: number; siteName?: string };
type ReplaceResult = { replacement: { replacementCode: string }; newCard: { id: number; cardCode: string }; entitlementsMoved: number; feeTransactions: Array<{ transactionCode: string; amount: number | string }> };
const REPLACE_REASONS: Record<string, string> = { LOST: "Mất thẻ", STOLEN: "Bị trộm", DAMAGED: "Hỏng thẻ", UPGRADE: "Nâng cấp hoặc đổi loại thẻ", OTHER: "Lý do khác" };

function ReplaceDialog({ card, onClose, onDone }: DialogProps) {
  const quote = useLoad<Quote>(`/cards/${card.id}/replacement-quote`);
  const warehouses = useLoad<{ items: Array<{ id: number; locationType: string; lotId: number | null; name: string; inStock: number }> }>("/cards/warehouses");
  const siteWarehouse = quote.data?.siteId ? warehouses.data?.items.find((warehouse) => warehouse.locationType === "SITE" && warehouse.lotId === quote.data!.siteId) ?? null : null;
  const stock = useLoad<{ items: CardRow[]; total: number }>(siteWarehouse ? `/cards${qs({ status: "IN_STOCK", warehouseId: siteWarehouse.id, pageSize: 30 })}` : null);
  const [reasonType, setReasonType] = useState(card.status === "LOST" ? "LOST" : "DAMAGED");
  const [newCard, setNewCard] = useState<CardRow | null>(null);
  const [fee, setFee] = useState("");
  const [feeTouched, setFeeTouched] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [payerName, setPayerName] = useState("");
  const [reason, setReason] = useState("");
  const run = useAction();
  useEffect(() => {
    if (!feeTouched && quote.data) setFee(String(quote.data.fees[reasonType] ?? 0));
  }, [quote.data, reasonType, feeTouched]);

  const pick = (found: CardRow) => {
    if (found.id === card.id) { run.setError("Thẻ mới phải khác thẻ đang đổi."); return; }
    if (found.status !== "IN_STOCK") { run.setError(`Thẻ ${found.cardCode} đang "${found.statusLabel}". Thẻ thay thế phải là thẻ đang trong kho.`); return; }
    run.setError(""); setNewCard(found);
  };
  const submit = async () => {
    if (!newCard) { run.setError("Chọn thẻ mới thay cho thẻ cũ."); return; }
    if (reason.trim().length < 3) { run.setError("Nhập lý do đổi thẻ, tối thiểu 3 ký tự."); return; }
    const amount = Number(fee || 0);
    const result = await run.run(() => api<ReplaceResult>(`/cards/${card.id}/replace`, { body: {
      newCardId: newCard.id, reasonType, reason: reason.trim(), feeAmount: amount, paymentMethod: amount > 0 ? paymentMethod : "waived",
      ...(payerName.trim() ? { payerName: payerName.trim() } : {}),
    } }));
    if (result) {
      onDone(`Đã đổi thẻ ${card.cardCode} sang ${result.newCard.cardCode} (phiếu ${result.replacement.replacementCode}). ${result.entitlementsMoved} quyền gửi xe đã chuyển sang thẻ mới, thẻ cũ không còn dùng được.`);
      onClose();
    }
  };
  return <Modal open onClose={onClose} size="lg" title={`Đổi thẻ ${card.cardCode}`}
    description="Thẻ cũ bị vô hiệu ngay. Người dùng, lần gán và quyền gửi xe còn hiệu lực được chuyển sang thẻ mới; lịch sử của thẻ cũ được giữ nguyên."
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Đóng</Button>
      <Button type="button" data-testid="button-confirm-replace" disabled={run.busy} onClick={() => void submit()}>{run.busy ? "Đang đổi thẻ…" : "Đổi thẻ"}</Button>
    </>}>
    <div className="space-y-3">
      <LoadState loading={quote.loading} error={quote.error} onRetry={quote.reload} />
      {quote.data && !quote.data.siteId && <Hint tone="warn">Thẻ này không có người hoặc xe đang sử dụng nên không đổi được. Hãy cấp thẻ mới từ kho.</Hint>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Lý do đổi" required><SelectInput testId="select-replace-reason" value={reasonType} onChange={setReasonType} options={labelsToOptions(REPLACE_REASONS)} /></Field>
        <Field label="Bãi xe"><TextInput disabled value={quote.data?.siteName ?? "—"} /></Field>
      </div>
      <Field label="Thẻ mới" required hint="Thẻ mới phải đang trong kho của bãi. Quẹt thẻ, nhập serial hoặc chọn trong danh sách.">
        {newCard
          ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm" data-testid="chip-new-card">
            <span className="flex items-center gap-2"><CreditCard className="h-4 w-4 text-emerald-700" /><strong className="font-mono">{newCard.cardCode}</strong><span className="font-mono text-xs text-muted-foreground">{newCard.cardUid ?? newCard.uidMasked}</span>{newCard.productName}</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => setNewCard(null)}>Chọn thẻ khác</Button>
          </div>
          : <div className="space-y-2">
            <FindCard onFound={pick} testId="input-new-card" buttonLabel="Tìm" />
            <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
              {(stock.data?.items ?? []).filter((item) => item.id !== card.id).map((item) => <button key={item.id} type="button" data-testid={`pick-new-card-${item.id}`} onClick={() => pick(item)}
                className="rounded-md border bg-background px-2 py-1 text-left text-xs hover:border-emerald-500">
                <span className="font-mono font-semibold">{item.cardCode}</span> <span className="text-muted-foreground">{item.productName}</span>
              </button>)}
            </div>
            {siteWarehouse && !stock.loading && !stock.data?.items.length && <p className="text-xs text-amber-700">Kho của bãi không còn thẻ sẵn sàng. Nhận thêm thẻ ở mục Phân bổ thẻ.</p>}
          </div>}
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Phí đổi thẻ (đ)" hint={quote.data ? `Biểu phí: ${fmtMoney(quote.data.fees[reasonType] ?? 0)}` : undefined}>
          <TextInput data-testid="input-replace-fee" type="number" min={0} value={fee} onChange={(event) => { setFeeTouched(true); setFee(event.target.value); }} />
        </Field>
        <Field label="Hình thức thu"><SelectInput value={paymentMethod} onChange={setPaymentMethod} disabled={Number(fee || 0) <= 0} options={labelsToOptions(PAYMENT_METHOD_LABELS).filter((option) => option.value !== "waived")} /></Field>
        <Field label="Người nộp tiền"><TextInput value={payerName} onChange={(event) => setPayerName(event.target.value)} /></Field>
      </div>
      {quote.data?.deposit && <Hint>Thẻ cũ đang giữ {fmtMoney(quote.data.deposit.amount)} tiền cọc. Khoản cọc này được chuyển sang thẻ mới, không thu lại.</Hint>}
      <Field label="Diễn giải" required><TextArea data-testid="input-replace-reason" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="VD: Khách báo mất thẻ ngày 05/12, đã đối chiếu CCCD" /></Field>
      <Feedback error={run.error} />
    </div>
  </Modal>;
}

// ───────────── Return (assignment closed, deposit settled) ─────────────

function ReturnDialog({ card, onClose, onDone }: DialogProps) {
  const detail = useLoad<CardDetail>(`/cards/${card.id}`);
  const deposit = detail.data?.heldDeposit ?? null;
  const current = detail.data?.currentAssignment ?? null;
  const labels = detail.data?.labels;
  const [form, setForm] = useState({ reason: "END_OF_SERVICE", condition: "GOOD", depositAction: "REFUND", refundMethod: "cash", restock: true, notes: "" });
  const run = useAction();
  const setCondition = (condition: string) => setForm((previous) => ({ ...previous, condition, depositAction: condition === "GOOD" ? "REFUND" : "FORFEIT", restock: condition === "GOOD" }));
  const submit = async () => {
    if (form.notes.trim().length < 3) { run.setError("Nhập ghi chú thu hồi, tối thiểu 3 ký tự."); return; }
    const result = await run.run(() => api<{ return: { returnCode: string } }>(`/cards/${card.id}/return`, { body: {
      reason: form.reason, condition: form.condition, depositAction: deposit ? form.depositAction : "NONE", refundMethod: form.refundMethod,
      restock: form.condition === "GOOD" && form.restock, notes: form.notes.trim(),
    } }));
    if (result) { onDone(`Đã thu hồi thẻ ${card.cardCode} (phiếu ${result.return.returnCode}). Lần gán đã đóng và thẻ không còn mở được barrier.`); onClose(); }
  };
  return <Modal open onClose={onClose} size="lg" title={`Thu hồi thẻ ${card.cardCode}`}
    description="Đóng lần gán hiện tại, gỡ thẻ khỏi các quyền gửi xe và xử lý tiền cọc. Quyền gửi xe của người dùng không bị xóa, chỉ không còn đi qua thẻ này."
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Đóng</Button>
      <Button type="button" data-testid="button-confirm-return" disabled={run.busy || !current} onClick={() => void submit()}>{run.busy ? "Đang thu hồi…" : "Thu hồi thẻ"}</Button>
    </>}>
    <div className="space-y-3">
      <LoadState loading={detail.loading} error={detail.error} onRetry={detail.reload} />
      {detail.data && !current && <Hint tone="warn">Thẻ không có lần gán đang hiệu lực nên không có gì để thu hồi.</Hint>}
      {current && <Hint>Đang gán cho <strong>{current.holderName ?? current.targetTypeLabel}</strong> ({current.targetTypeLabel}) tại {current.lotName}{current.validTo ? `, đến ${fmtDate(current.validTo)}` : ""}.</Hint>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Lý do thu hồi" required><SelectInput testId="select-return-reason" value={form.reason} onChange={(reason) => setForm({ ...form, reason })} options={labelsToOptions(labels?.returnReasons)} /></Field>
        <Field label="Tình trạng thẻ khi nhận lại" required><SelectInput testId="select-return-condition" value={form.condition} onChange={setCondition} options={labelsToOptions(labels?.conditions)} /></Field>
      </div>
      {deposit
        ? <div className="grid gap-3 sm:grid-cols-2">
          <Field label={`Tiền cọc đang giữ: ${fmtMoney(deposit.amount)}`} required>
            <SelectInput testId="select-deposit-action" value={form.depositAction} onChange={(depositAction) => setForm({ ...form, depositAction })}
              options={[{ value: "REFUND", label: "Hoàn cọc cho khách" }, { value: "FORFEIT", label: "Giữ lại cọc (thẻ hỏng, mất hoặc vi phạm)" }]} />
          </Field>
          <Field label="Hình thức hoàn"><SelectInput value={form.refundMethod} disabled={form.depositAction !== "REFUND"} onChange={(refundMethod) => setForm({ ...form, refundMethod })} options={[{ value: "cash", label: "Tiền mặt" }, { value: "transfer", label: "Chuyển khoản" }]} /></Field>
        </div>
        : detail.data && <p className="text-xs text-muted-foreground">Thẻ không giữ tiền cọc.</p>}
      {form.condition === "GOOD" && <Check label="Nhập thẻ lại kho của bãi ngay để cấp cho người khác" checked={form.restock} onChange={(restock) => setForm({ ...form, restock })} />}
      {form.condition !== "GOOD" && <Hint tone="warn">Thẻ {form.condition === "LOST" ? "không thu lại được sẽ được ghi nhận là mất" : "hỏng sẽ được ghi nhận là hỏng"} và không vào lại kho.</Hint>}
      <Field label="Ghi chú" required><TextArea data-testid="input-return-notes" rows={2} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} placeholder="VD: Cư dân chuyển đi, đã nhận lại thẻ tại quầy" /></Field>
      <Feedback error={run.error} />
    </div>
  </Modal>;
}

// ───────────── Assign: change the main holder, or add a secondary / temporary one ─────────────

type AssignKind = "PRIMARY" | "SECONDARY" | "TEMPORARY";
const ASSIGN_KIND_LABELS: Record<AssignKind, string> = {
  PRIMARY: "Gán chính: đổi người hoặc xe sử dụng thẻ", SECONDARY: "Gán phụ: thêm người dùng chung thẻ", TEMPORARY: "Gán tạm thời: dùng chung có thời hạn",
};

function AssignDialog({ card, initialKind, onClose, onDone }: DialogProps & { initialKind: AssignKind }) {
  const { sites } = useSites();
  const detail = useLoad<CardDetail>(`/cards/${card.id}`);
  const current = detail.data?.currentAssignment ?? null;
  const permissions = detail.data?.permissions;
  const [kind, setKind] = useState<AssignKind>(initialKind);
  const [subject, setSubject] = useState<SubjectDraft>(emptySubject());
  const [window, setWindow] = useState({ validFrom: "", validTo: "", zone: "", notes: "" });
  const [entitlement, setEntitlement] = useState<EntitlementDraft>(emptyEntitlement("NONE"));
  const [reason, setReason] = useState("");
  const run = useAction();
  const lotId = current?.lotId ?? null;
  const allowed = kind === "PRIMARY" ? permissions?.reassign : permissions?.extraAssignment;
  const changeSubject = (next: SubjectDraft) => {
    if (next.targetType !== subject.targetType) setEntitlement((previous) => ({ ...previous, entitlementType: defaultEntitlementType(next.targetType) }));
    setSubject(next);
  };
  const submit = async () => {
    const problem = subjectProblem(subject) ?? (kind === "PRIMARY" ? entitlementProblem(entitlement) : null)
      ?? (kind === "TEMPORARY" && !window.validTo ? "Lần gán tạm thời phải có ngày kết thúc." : null)
      ?? (window.validFrom && window.validTo && window.validTo < window.validFrom ? "Ngày kết thúc phải sau ngày bắt đầu." : null)
      ?? (kind === "PRIMARY" && reason.trim().length < 3 ? "Nhập lý do đổi người sử dụng, tối thiểu 3 ký tự." : null);
    if (problem) { run.setError(problem); return; }
    const dates = { ...(window.validFrom ? { validFrom: window.validFrom } : {}), ...(window.validTo ? { validTo: window.validTo } : {}) };
    const notes = window.notes.trim() ? { notes: window.notes.trim() } : {};
    const result = kind === "PRIMARY"
      ? await run.run(() => api<unknown>(`/cards/${card.id}/reassign`, { body: {
        subject: subjectPayload(subject), assignment: { ...dates, ...(window.zone.trim() ? { zone: window.zone.trim() } : {}), ...notes }, entitlement: entitlementPayload(entitlement), reason: reason.trim(),
      } }))
      : await run.run(() => api<unknown>(`/cards/${card.id}/assignments`, { body: { subject: subjectPayload(subject), assignmentType: kind, ...dates, ...notes } }));
    if (result !== undefined) {
      onDone(kind === "PRIMARY" ? `Đã gán thẻ ${card.cardCode} cho đối tượng mới. Lần gán cũ đã đóng và được giữ trong lịch sử.` : `Đã thêm lần gán ${kind === "SECONDARY" ? "phụ" : "tạm thời"} cho thẻ ${card.cardCode}.`);
      onClose();
    }
  };
  return <Modal open onClose={onClose} size="lg" title={`Gán thẻ ${card.cardCode}`}
    description="Gán thẻ chỉ ghi thẻ đang thuộc về ai. Quyền gửi xe được cấp riêng và có thể thay đổi mà không cần đổi thẻ."
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Đóng</Button>
      <Button type="button" data-testid="button-confirm-assign" disabled={run.busy || !allowed} onClick={() => void submit()}>{run.busy ? "Đang lưu…" : "Lưu lần gán"}</Button>
    </>}>
    <div className="space-y-3">
      <LoadState loading={detail.loading} error={detail.error} onRetry={detail.reload} />
      {detail.data && <>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Kiểu gán" required>
            <SelectInput testId="select-assign-kind" value={kind} onChange={(next) => setKind(next as AssignKind)} options={(Object.keys(ASSIGN_KIND_LABELS) as AssignKind[]).map((value) => ({ value, label: ASSIGN_KIND_LABELS[value] }))} />
          </Field>
          <Field label="Bãi xe"><TextInput disabled value={current?.lotName ?? "—"} /></Field>
        </div>
        {current
          ? <Hint>Người dùng chính hiện tại: <strong>{current.holderName ?? current.targetTypeLabel}</strong> ({current.targetTypeLabel}){current.validTo ? `, đến ${fmtDate(current.validTo)}` : ""}.
            {kind === "PRIMARY" ? " Lần gán này sẽ được đóng; các quyền gửi xe đang gắn với thẻ được gỡ ra và ở lại với người cũ." : " Lần gán chính được giữ nguyên."}</Hint>
          : <Hint tone="warn">Thẻ chưa có người dùng chính. Thẻ đang trong kho được gán lần đầu ở màn hình Cấp thẻ.</Hint>}
        {current && !allowed && <Hint tone="warn">{detail.data.card.status !== "ACTIVE"
          ? `Thẻ đang "${detail.data.card.statusLabel}". Chỉ gán được khi thẻ đang sử dụng.`
          : "Tài khoản không có quyền quản lý thẻ này, hoặc chính sách của bãi không cho phép kiểu gán này."}</Hint>}
        {current && allowed && <>
          <SubjectForm draft={subject} onChange={changeSubject} lotId={lotId} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Hiệu lực từ" hint="Bỏ trống: ngay bây giờ."><TextInput type="date" value={window.validFrom} onChange={(event) => setWindow({ ...window, validFrom: event.target.value })} /></Field>
            <Field label="Hiệu lực đến" required={kind === "TEMPORARY"} hint={kind === "TEMPORARY" ? undefined : "Bỏ trống: không thời hạn."}><TextInput data-testid="input-assign-valid-to" type="date" value={window.validTo} onChange={(event) => setWindow({ ...window, validTo: event.target.value })} /></Field>
            {kind === "PRIMARY" && <Field label="Khu vực / tầng"><TextInput value={window.zone} onChange={(event) => setWindow({ ...window, zone: event.target.value })} /></Field>}
          </div>
          {kind === "PRIMARY" && <>
            <EntitlementForm draft={entitlement} onChange={setEntitlement} lotId={lotId} sites={sites} />
            <Field label="Lý do đổi người sử dụng" required><TextArea data-testid="input-assign-reason" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
          </>}
          <Field label="Ghi chú"><TextInput value={window.notes} onChange={(event) => setWindow({ ...window, notes: event.target.value })} /></Field>
        </>}
      </>}
      <Feedback error={run.error} />
    </div>
  </Modal>;
}

// ───────────── Edit the printed serial and the note ─────────────

function EditDialog({ card, onClose, onDone }: DialogProps) {
  const [form, setForm] = useState({ cardSerial: card.cardSerial ?? "", notes: card.notes ?? "" });
  const run = useAction();
  const submit = async () => {
    const result = await run.run(() => api<unknown>(`/cards/${card.id}`, { method: "PATCH", body: { cardSerial: form.cardSerial.trim() || null, notes: form.notes.trim() || null } }));
    if (result !== undefined) { onDone(`Đã cập nhật thẻ ${card.cardCode}.`); onClose(); }
  };
  return <Modal open onClose={onClose} title={`Sửa thông tin thẻ ${card.cardCode}`} description="Mã thẻ và UID không sửa được: một thẻ vật lý chỉ có một mã duy nhất trong toàn hệ thống."
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Đóng</Button>
      <Button type="button" data-testid="button-confirm-edit-card" disabled={run.busy} onClick={() => void submit()}>Lưu</Button>
    </>}>
    <div className="space-y-3">
      <Field label="Số serial in trên thẻ"><TextInput value={form.cardSerial} onChange={(event) => setForm({ ...form, cardSerial: event.target.value.toUpperCase() })} maxLength={64} /></Field>
      <Field label="Ghi chú"><TextArea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} maxLength={1000} /></Field>
      <Feedback error={run.error} />
    </div>
  </Modal>;
}

export function CardActionDialog({ action, card, onClose, onDone }: { action: CardAction | null; card: ActionTarget | null; onClose: () => void; onDone: (message: string) => void }) {
  if (!action || !card) return null;
  const key = `${action}-${card.id}`;
  if (action === "replace") return <ReplaceDialog key={key} card={card} onClose={onClose} onDone={onDone} />;
  if (action === "return") return <ReturnDialog key={key} card={card} onClose={onClose} onDone={onDone} />;
  if (action === "reassign" || action === "extra") return <AssignDialog key={key} card={card} initialKind={action === "reassign" ? "PRIMARY" : "SECONDARY"} onClose={onClose} onDone={onDone} />;
  if (action === "edit") return <EditDialog key={key} card={card} onClose={onClose} onDone={onDone} />;
  return <ReasonDialog key={key} action={action} card={card} onClose={onClose} onDone={onDone} />;
}
