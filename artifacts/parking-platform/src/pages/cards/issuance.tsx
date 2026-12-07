import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { CheckCircle2, CreditCard, ScanLine } from "lucide-react";
import { askText } from "@/components/prompt-dialog";
import {
  api, Button, CardLink, DataTable, Feedback, Field, Hint, LoadState, Modal, Page, Pager, Panel, SelectInput, StatusBadge, Tabs, TextArea, TextInput,
  ENTITLEMENT_TYPE_LABELS, PAYMENT_METHOD_LABELS, SITE_TYPE_LABELS, SiteSelect, TARGET_TYPE_LABELS, VEHICLE_TYPE_LABELS,
  fmtDate, fmtDateTime, fmtMoney, labelsToOptions, qs, useAction, useCardsRole, useLoad, useQueryParam, useSiteChoice, useSites, type CardSite,
} from "./shared";
import {
  EntitlementForm, SubjectForm, defaultEntitlementType, emptyEntitlement, emptySubject, entitlementPayload, entitlementProblem, subjectPayload, subjectProblem,
  type EntitlementDraft, type SubjectDraft,
} from "./subject-form";
import type { CardRow } from "./inventory";

/**
 * Card Issuance: the counter screen. One form in five parts (A issuance info, B who receives the card,
 * C the physical card, D the parking right, E fees), plus the issuance requests and the issued documents.
 */
export type RequestRow = {
  id: number; requestCode: string; requestType: string; source: string; sourceLabel: string; lotId: number; lotName: string; targetType: string; targetTypeLabel: string;
  holderDisplay: string | null; plateNumber: string | null; vehicleType: string | null; apartmentCode: string | null; employeeCode: string | null;
  cardTypeId: number | null; cardTypeName: string | null; productId: number | null; quantity: number; fulfilledQuantity: number; entitlementType: string | null; ticketId: number | null;
  validFrom: string | null; validTo: string | null; proposedFee: string | null; proposedDeposit: string | null; status: string; statusLabel: string; decisionNote: string | null; notes: string | null;
  createdAt: string; needsHigherApproval: boolean; canApprove: boolean; canIssue: boolean;
};
type Master = {
  types: Array<{ id: number; code: string; name: string; defaultTargetType: string; status: string }>;
  products: Array<{ id: number; name: string; cardTypeId: number; cardTypeName: string; technologyName: string; credentialKind: string; status: string }>;
};
type Effective = { rules: Record<string, boolean | number | string | null>; fees: Record<string, number | null> };
type IssueResult = {
  issuance: { id: number; issuanceCode: string }; card: { id: number; cardCode: string; uidMasked: string };
  assignment: { id: number }; entitlement: { id: number; entitlementCode: string; entitlementType: string } | null;
  feeTransactions: Array<{ transactionCode: string; feeType: string; amount: number | string }>; deposit: { amount: number | string } | null;
};
const REQUEST_TYPE_LABELS: Record<string, string> = { NEW: "Cấp mới", ADDITIONAL: "Cấp bổ sung", REPLACEMENT: "Đổi thẻ" };
// Suggested order of target types per kind of site (section IV of the design); every type stays available unless a policy restricts it.
const TARGETS_BY_SITE: Record<string, string[]> = {
  residential: ["RESIDENT", "VEHICLE", "VISITOR", "CUSTOMER", "STAFF", "EMPLOYEE", "BUSINESS"],
  shopping_mall: ["EMPLOYEE", "CUSTOMER", "BUSINESS", "VEHICLE", "VISITOR", "STAFF", "RESIDENT"],
  university: ["EMPLOYEE", "CUSTOMER", "VEHICLE", "VISITOR", "STAFF", "BUSINESS", "RESIDENT"],
  factory: ["EMPLOYEE", "BUSINESS", "VEHICLE", "VISITOR", "STAFF", "CUSTOMER", "RESIDENT"],
  hospital: ["EMPLOYEE", "VISITOR", "VEHICLE", "CUSTOMER", "STAFF", "BUSINESS", "RESIDENT"],
};
const DEFAULT_TARGETS = ["CUSTOMER", "VEHICLE", "RESIDENT", "EMPLOYEE", "BUSINESS", "VISITOR", "STAFF"];

function SectionTitle({ letter, title, note }: { letter: string; title: string; note?: string }) {
  return <div className="flex items-baseline gap-2 border-b pb-2">
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-xs font-bold text-white">{letter}</span>
    <h2 className="text-base font-bold">{title}</h2>
    {note && <span className="text-xs text-muted-foreground">{note}</span>}
  </div>;
}

function IssueForm({ request, onDone, sites }: { request: RequestRow | null; onDone: () => void; sites: CardSite[] }) {
  const { base, isSite } = useCardsRole();
  const [siteId, setSiteId] = useSiteChoice(sites, { required: sites.length === 1 });
  const [issueType, setIssueType] = useState("NEW");
  const [subject, setSubject] = useState<SubjectDraft>(emptySubject());
  const [productId, setProductId] = useState("");
  const [card, setCard] = useState<CardRow | null>(null);
  const [scan, setScan] = useState("");
  const [assignment, setAssignment] = useState({ assignmentType: "PRIMARY", validFrom: "", validTo: "", zone: "", notes: "" });
  const [entitlement, setEntitlement] = useState<EntitlementDraft>(emptyEntitlement("NEW"));
  const [payment, setPayment] = useState({ feeAmount: "", depositAmount: "", paymentMethod: "cash", payerName: "" });
  const [feeTouched, setFeeTouched] = useState(false);
  const [notes, setNotes] = useState("");
  const [result, setResult] = useState<IssueResult | null>(null);
  const action = useAction();
  const lookup = useAction();

  const lotId = request?.lotId ?? siteId;
  const site = sites.find((item) => item.siteId === lotId) ?? null;
  const master = useLoad<Master>("/cards/master");
  const warehouses = useLoad<{ items: Array<{ id: number; locationType: string; lotId: number | null; name: string; inStock: number }> }>("/cards/warehouses");
  const siteWarehouse = warehouses.data?.items.find((warehouse) => warehouse.locationType === "SITE" && warehouse.lotId === lotId) ?? null;
  const product = master.data?.products.find((item) => String(item.id) === productId) ?? null;
  const cardTypeId = card ? (master.data?.products.find((item) => item.id === card.productId)?.cardTypeId ?? null) : product?.cardTypeId ?? null;
  const effective = useLoad<Effective>(lotId ? `/cards/policies/effective${qs({ lotId, cardTypeId })}` : null);
  const stock = useLoad<{ items: CardRow[]; total: number }>(siteWarehouse ? `/cards${qs({ status: "IN_STOCK", warehouseId: siteWarehouse.id, productId, pageSize: 40 })}` : null);
  const rules = effective.data?.rules ?? {};
  const allowedByPolicy = typeof rules.ALLOWED_TARGET_TYPES === "string" && rules.ALLOWED_TARGET_TYPES ? rules.ALLOWED_TARGET_TYPES.split(",").map((value) => value.trim()) : null;
  const targetOrder = useMemo(() => (TARGETS_BY_SITE[site?.siteType ?? ""] ?? DEFAULT_TARGETS).filter((type) => !allowedByPolicy || allowedByPolicy.includes(type)), [site?.siteType, allowedByPolicy?.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  // A request fixes the site and the subject; the form then only needs the card, the right and the fees.
  useEffect(() => {
    if (!request) return;
    setIssueType(request.requestType === "ADDITIONAL" ? "ADDITIONAL" : "NEW");
    if (request.productId) setProductId(String(request.productId));
    setEntitlement((previous) => request.ticketId
      ? { ...previous, mode: "PASS", pass: { id: request.ticketId, label: `Vé tháng #${request.ticketId}`, detail: "theo yêu cầu" } }
      : { ...previous, mode: request.entitlementType ? "NEW" : previous.mode, entitlementType: request.entitlementType && !request.entitlementType.endsWith("_PASS") ? request.entitlementType : defaultEntitlementType(request.targetType),
        validFrom: request.validFrom?.slice(0, 10) ?? previous.validFrom, validTo: request.validTo?.slice(0, 10) ?? previous.validTo, plates: request.plateNumber ?? "" });
    if (request.proposedFee !== null || request.proposedDeposit !== null) {
      setPayment((previous) => ({ ...previous, feeAmount: request.proposedFee === null ? previous.feeAmount : String(Number(request.proposedFee)), depositAmount: request.proposedDeposit === null ? previous.depositAmount : String(Number(request.proposedDeposit)) }));
      setFeeTouched(true);
    }
  }, [request]);
  // First suggestion of the site type, while nothing has been entered yet.
  useEffect(() => {
    if (request || subject.picked || subject.holderName || subject.plateNumber || !targetOrder.length) return;
    const suggested = targetOrder[0];
    const notAllowed = !targetOrder.includes(subject.targetType);
    const stillDefault = subject.targetType === "CUSTOMER" && suggested !== "CUSTOMER" && Boolean(TARGETS_BY_SITE[site?.siteType ?? ""]);
    if (!notAllowed && !stillDefault) return;
    setSubject(emptySubject(suggested));
    setEntitlement((previous) => ({ ...previous, entitlementType: defaultEntitlementType(suggested) }));
  }, [targetOrder, site?.siteType]); // eslint-disable-line react-hooks/exhaustive-deps
  // Suggested fee and deposit from the fee policies in force.
  useEffect(() => {
    if (feeTouched || !effective.data) return;
    setPayment((previous) => ({ ...previous, feeAmount: effective.data!.fees.ISSUE_FEE === null ? "" : String(effective.data!.fees.ISSUE_FEE), depositAmount: effective.data!.fees.DEPOSIT === null ? "" : String(effective.data!.fees.DEPOSIT) }));
  }, [effective.data, feeTouched]);
  useEffect(() => { setCard(null); }, [lotId]);

  const changeSubject = (next: SubjectDraft) => {
    if (next.targetType !== subject.targetType) setEntitlement((previous) => ({ ...previous, entitlementType: defaultEntitlementType(next.targetType) }));
    setSubject(next);
  };
  const findCard = async () => {
    if (scan.trim().length < 3) { lookup.setError("Quét hoặc nhập ít nhất 3 ký tự của mã thẻ."); return; }
    const found = await lookup.run(() => api<CardRow>(`/cards/lookup?uid=${encodeURIComponent(scan.trim())}`));
    if (!found) return;
    if (found.status !== "IN_STOCK") { lookup.setError(`Thẻ ${found.cardCode} đang "${found.statusLabel}", chỉ cấp được thẻ đang trong kho.`); return; }
    if (siteWarehouse && found.warehouseId !== siteWarehouse.id) { lookup.setError(`Thẻ ${found.cardCode} đang ở "${found.warehouseName}". Phân bổ thẻ về kho của bãi trước khi cấp.`); return; }
    setCard(found); setScan(""); setProductId(String(found.productId));
  };
  const total = Number(payment.feeAmount || 0) + Number(payment.depositAmount || 0);
  const needsApproval = Boolean(rules.REQUIRE_ISSUANCE_APPROVAL) && isSite && !request;
  const submit = async () => {
    if (!lotId) { action.setError("Chọn bãi xe."); return; }
    const problem = (request ? null : subjectProblem(subject)) ?? (card ? null : "Chọn thẻ vật lý cần cấp ở phần C.") ?? entitlementProblem(entitlement)
      ?? (assignment.validFrom && assignment.validTo && assignment.validTo < assignment.validFrom ? "Ngày kết thúc lần gán phải sau ngày bắt đầu." : null);
    if (problem) { action.setError(problem); return; }
    const body = {
      lotId, cardId: card!.id, issueType, ...(request ? { requestId: request.id } : { subject: subjectPayload(subject) }),
      assignment: { assignmentType: assignment.assignmentType, ...(assignment.validFrom ? { validFrom: assignment.validFrom } : {}), ...(assignment.validTo ? { validTo: assignment.validTo } : {}),
        ...(assignment.zone.trim() ? { zone: assignment.zone.trim() } : {}), ...(assignment.notes.trim() ? { notes: assignment.notes.trim() } : {}) },
      entitlement: entitlementPayload(entitlement),
      payment: { paymentMethod: total > 0 ? payment.paymentMethod : "waived", ...(payment.feeAmount !== "" ? { feeAmount: Number(payment.feeAmount) } : {}),
        ...(payment.depositAmount !== "" ? { depositAmount: Number(payment.depositAmount) } : {}), ...(payment.payerName.trim() ? { payerName: payment.payerName.trim() } : {}) },
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    };
    const issued = await action.run(() => api<IssueResult>("/cards/issuances", { body }));
    if (issued) { setResult(issued); stock.reload(); warehouses.reload(); }
  };
  const reset = () => {
    setResult(null); setCard(null); setSubject(emptySubject(targetOrder[0] ?? "CUSTOMER")); setEntitlement(emptyEntitlement("NEW")); setNotes(""); setFeeTouched(false);
    setAssignment({ assignmentType: "PRIMARY", validFrom: "", validTo: "", zone: "", notes: "" }); action.setError("");
    if (request) onDone();
  };

  if (result) return <Panel testId="panel-issue-result">
    <div className="flex flex-col items-center gap-3 py-6 text-center">
      <CheckCircle2 className="h-10 w-10 text-emerald-600" />
      <h2 className="text-xl font-black">Đã cấp thẻ {result.card.cardCode}</h2>
      <p className="text-sm text-muted-foreground">Phiếu cấp <strong data-testid="text-issuance-code" className="font-mono">{result.issuance.issuanceCode}</strong>. Thẻ đã kích hoạt, lần gán đã được ghi và gói đồng bộ của bãi đang được tạo lại cho Local Core.</p>
      <ul className="text-sm">
        <li>Quyền gửi xe: {result.entitlement ? <strong>{result.entitlement.entitlementCode} · {ENTITLEMENT_TYPE_LABELS[result.entitlement.entitlementType] ?? result.entitlement.entitlementType}</strong> : <strong className="text-amber-700">chưa cấp, thẻ chưa mở được barrier</strong>}</li>
        {result.feeTransactions.map((txn) => <li key={txn.transactionCode}>Phiếu thu <span className="font-mono">{txn.transactionCode}</span>: {fmtMoney(txn.amount)}</li>)}
        {!result.feeTransactions.length && <li>Không phát sinh khoản thu.</li>}
      </ul>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <Button asChild><Link href={`${base}/detail?id=${result.card.id}`} data-testid="link-issued-card">Mở hồ sơ thẻ</Link></Button>
        <Button type="button" variant="outline" data-testid="button-issue-another" onClick={reset}>Cấp thẻ khác</Button>
      </div>
    </div>
  </Panel>;

  return <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
    <div className="space-y-5">
      <Panel>
        <div className="space-y-4">
          <SectionTitle letter="A" title="Thông tin cấp thẻ" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Mã phiếu"><TextInput disabled value="Tự sinh khi lưu (ISS-…)" /></Field>
            <Field label="Loại yêu cầu" required>
              <SelectInput testId="select-issue-type" value={issueType} onChange={setIssueType} disabled={Boolean(request)} options={[{ value: "NEW", label: "Cấp mới" }, { value: "ADDITIONAL", label: "Cấp bổ sung" }]} />
            </Field>
            <Field label="Bãi xe" required><SiteSelect sites={sites} value={lotId} onChange={setSiteId} disabled={Boolean(request)} testId="select-issue-site" /></Field>
            <Field label="Loại hình bãi xe"><TextInput disabled value={site ? SITE_TYPE_LABELS[site.siteType ?? "other"] ?? "Khác" : "Chọn bãi xe"} /></Field>
          </div>
          {request && <Hint>Cấp theo yêu cầu <strong className="font-mono">{request.requestCode}</strong> ({request.sourceLabel}): đã cấp {request.fulfilledQuantity}/{request.quantity} thẻ.{request.notes ? ` Ghi chú của người yêu cầu: ${request.notes}` : ""}</Hint>}
          {needsApproval && <Hint tone="warn">Chính sách của bãi yêu cầu Đối tác hoặc Super Admin duyệt trước khi cấp. Hãy tạo yêu cầu ở tab "Yêu cầu cấp thẻ"; khi yêu cầu được duyệt, bấm "Cấp thẻ" ngay trên dòng yêu cầu.</Hint>}
        </div>
      </Panel>

      <Panel>
        <div className="space-y-4">
          <SectionTitle letter="B" title="Đối tượng nhận thẻ" note="Trường nhập thay đổi theo đối tượng" />
          {request
            ? <dl className="grid gap-3 text-sm sm:grid-cols-3" data-testid="request-subject">
              <div><dt className="text-xs text-muted-foreground">Đối tượng</dt><dd className="font-medium">{request.targetTypeLabel}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Người hoặc đơn vị nhận</dt><dd className="font-medium">{request.holderDisplay ?? "—"}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Xe, căn hộ, mã nhân viên</dt><dd className="font-medium">{[request.plateNumber, request.vehicleType ? VEHICLE_TYPE_LABELS[request.vehicleType] : null, request.apartmentCode, request.employeeCode].filter(Boolean).join(" · ") || "—"}</dd></div>
            </dl>
            : <SubjectForm draft={subject} onChange={changeSubject} lotId={lotId} allowedTypes={targetOrder} />}
        </div>
      </Panel>

      <Panel>
        <div className="space-y-4">
          <SectionTitle letter="C" title="Thông tin thẻ" note={siteWarehouse ? `${siteWarehouse.name}: còn ${siteWarehouse.inStock} thẻ sẵn sàng` : undefined} />
          {!lotId && <p className="text-sm text-muted-foreground">Chọn bãi xe ở phần A để xem thẻ trong kho của bãi.</p>}
          {lotId && <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Sản phẩm thẻ" hint="Lọc thẻ trong kho theo sản phẩm (loại thẻ + công nghệ).">
                <SelectInput testId="select-issue-product" value={productId} onChange={(value) => { setProductId(value); setCard(null); }} placeholder="Mọi sản phẩm thẻ"
                  options={(master.data?.products ?? []).filter((item) => item.status === "active").map((item) => ({ value: item.id, label: `${item.name} · ${item.credentialKind}` }))} />
              </Field>
              <Field label="Quét hoặc nhập thẻ" hint="UID đọc từ đầu đọc, số serial in trên thẻ hoặc mã CRD.">
                <span className="flex gap-2">
                  <TextInput data-testid="input-scan-card" value={scan} onChange={(event) => setScan(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void findCard(); } }} placeholder="Đặt con trỏ ở đây rồi quẹt thẻ" />
                  <Button type="button" variant="outline" disabled={lookup.busy} data-testid="button-find-card" onClick={() => void findCard()}><ScanLine className="mr-1.5 h-4 w-4" />Tìm</Button>
                </span>
              </Field>
            </div>
            <Feedback error={lookup.error} />
            {card
              ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm" data-testid="chip-selected-card">
                <span className="flex items-center gap-2"><CreditCard className="h-4 w-4 text-emerald-700" /><strong className="font-mono">{card.cardCode}</strong><span className="font-mono text-xs text-muted-foreground">{card.cardUid ?? card.uidMasked}</span>{card.productName} · {card.credentialKind}</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => setCard(null)}>Chọn thẻ khác</Button>
              </div>
              : <div>
                <p className="mb-1.5 text-xs font-semibold text-muted-foreground">Thẻ chưa cấp trong kho của bãi {stock.data ? `(${stock.data.total})` : ""}</p>
                {stock.loading && <p className="text-sm text-muted-foreground">Đang tải…</p>}
                {!stock.loading && !stock.data?.items.length && <Hint tone="warn">Kho của bãi không còn thẻ {product ? `"${product.name}"` : ""} sẵn sàng cấp. Gửi yêu cầu cấp phát ở mục Phân bổ thẻ để nhận thêm thẻ.</Hint>}
                <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                  {(stock.data?.items ?? []).map((item) => <button key={item.id} type="button" data-testid={`pick-card-${item.id}`} onClick={() => { setCard(item); setProductId(String(item.productId)); }}
                    className="rounded-md border bg-background px-2 py-1 text-left text-xs hover:border-emerald-500">
                    <span className="font-mono font-semibold">{item.cardCode}</span> <span className="font-mono text-muted-foreground">{item.cardUid ?? item.uidMasked}</span>
                  </button>)}
                </div>
              </div>}
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Kiểu gán" required>
                <SelectInput testId="select-assignment-type" value={assignment.assignmentType} onChange={(assignmentType) => setAssignment({ ...assignment, assignmentType })}
                  options={[{ value: "PRIMARY", label: "Gán chính" }, { value: "TEMPORARY", label: "Gán tạm thời (có hạn)" }]} />
              </Field>
              <Field label="Gán từ ngày" hint="Bỏ trống: ngay bây giờ."><TextInput type="date" value={assignment.validFrom} onChange={(event) => setAssignment({ ...assignment, validFrom: event.target.value })} /></Field>
              <Field label="Gán đến ngày" hint="Bỏ trống: không thời hạn."><TextInput type="date" value={assignment.validTo} onChange={(event) => setAssignment({ ...assignment, validTo: event.target.value })} /></Field>
              <Field label="Khu vực / tầng"><TextInput value={assignment.zone} onChange={(event) => setAssignment({ ...assignment, zone: event.target.value })} /></Field>
            </div>
          </>}
        </div>
      </Panel>

      <Panel>
        <div className="space-y-4">
          <SectionTitle letter="D" title="Quyền sử dụng" note="Tách khỏi việc gán thẻ: gán thẻ chỉ nói thẻ của ai" />
          <EntitlementForm draft={entitlement} onChange={setEntitlement} lotId={lotId} sites={sites} />
        </div>
      </Panel>

      <Panel>
        <div className="space-y-4">
          <SectionTitle letter="E" title="Chi phí" note="Khoản thu được ghi thành phiếu thu của thẻ trong sổ thu chung" />
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Phí cấp thẻ (đ)" hint={effective.data?.fees.ISSUE_FEE === null || !effective.data ? "Chưa có biểu phí, tự nhập." : `Biểu phí: ${fmtMoney(effective.data.fees.ISSUE_FEE)}`}>
              <TextInput data-testid="input-issue-fee" type="number" min={0} value={payment.feeAmount} onChange={(event) => { setFeeTouched(true); setPayment({ ...payment, feeAmount: event.target.value }); }} />
            </Field>
            <Field label="Tiền đặt cọc (đ)" required={Boolean(rules.REQUIRE_DEPOSIT)} hint={rules.REQUIRE_DEPOSIT ? "Chính sách bắt buộc thu cọc." : "Hoàn lại khi thu hồi thẻ còn tốt."}>
              <TextInput data-testid="input-issue-deposit" type="number" min={0} value={payment.depositAmount} onChange={(event) => { setFeeTouched(true); setPayment({ ...payment, depositAmount: event.target.value }); }} />
            </Field>
            <Field label="Hình thức thu"><SelectInput value={payment.paymentMethod} onChange={(paymentMethod) => setPayment({ ...payment, paymentMethod })} disabled={total <= 0} options={labelsToOptions(PAYMENT_METHOD_LABELS).filter((option) => option.value !== "waived")} /></Field>
            <Field label="Người nộp tiền"><TextInput value={payment.payerName} onChange={(event) => setPayment({ ...payment, payerName: event.target.value })} /></Field>
          </div>
          <Field label="Ghi chú"><TextArea rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
        </div>
      </Panel>
    </div>

    <aside className="space-y-4 xl:sticky xl:top-4 xl:self-start">
      <Panel title="Tóm tắt phiếu cấp" testId="panel-issue-summary">
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Bãi xe</dt><dd className="text-right font-medium">{site?.name ?? "Chưa chọn"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Đối tượng</dt><dd className="text-right font-medium">{request ? `${request.targetTypeLabel}: ${request.holderDisplay ?? ""}` : `${TARGET_TYPE_LABELS[subject.targetType]}${subject.picked ? `: ${subject.picked.label}` : subject.holderName ? `: ${subject.holderName}` : subject.plateNumber ? `: ${subject.plateNumber}` : ""}`}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Thẻ</dt><dd className="text-right font-medium">{card ? card.cardCode : "Chưa chọn"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Quyền gửi xe</dt><dd className="text-right font-medium">{entitlement.mode === "NONE" ? "Chưa cấp quyền" : entitlement.mode === "PASS" ? entitlement.pass?.label ?? "Vé tháng" : entitlement.mode === "EXISTING" ? entitlement.existing?.label ?? "Quyền có sẵn" : `${ENTITLEMENT_TYPE_LABELS[entitlement.entitlementType]}${entitlement.validTo ? ` đến ${fmtDate(entitlement.validTo)}` : ""}`}</dd></div>
          <div className="flex justify-between gap-3 border-t pt-2"><dt className="text-muted-foreground">Tổng thu</dt><dd className="text-right text-lg font-black" data-testid="text-issue-total">{fmtMoney(total)}</dd></div>
        </dl>
        <div className="mt-4 space-y-2">
          <Feedback error={action.error} />
          <Button type="button" className="w-full" data-testid="button-issue-card" disabled={action.busy || needsApproval} onClick={() => void submit()}>{action.busy ? "Đang cấp thẻ…" : "Cấp thẻ và kích hoạt"}</Button>
          {request && <Button type="button" variant="outline" className="w-full" onClick={onDone}>Quay lại danh sách yêu cầu</Button>}
        </div>
      </Panel>
      <Panel title="Chính sách đang áp dụng">
        <ul className="space-y-1 text-xs text-muted-foreground">
          <li>Phiên bản: <span className="font-mono">{String(rules.version ?? "—")}</span></li>
          <li>Số thẻ tối đa của một chủ thể: <strong>{String(rules.MAX_CARDS_PER_HOLDER ?? "không giới hạn")}</strong></li>
          <li>Cho phép một thẻ có nhiều lần gán: <strong>{rules.ALLOW_SHARED_CARD ? "Có" : "Không"}</strong></li>
          <li>Phải duyệt trước khi cấp: <strong>{rules.REQUIRE_ISSUANCE_APPROVAL ? "Có" : "Không"}</strong></li>
          <li>Bắt buộc đối chiếu biển số: <strong>{rules.REQUIRE_PLATE_MATCH ? "Có" : "Không"}</strong></li>
          <li>Đối tượng được cấp: <strong>{allowedByPolicy ? allowedByPolicy.map((type) => TARGET_TYPE_LABELS[type] ?? type).join(", ") : "Mọi đối tượng"}</strong></li>
        </ul>
      </Panel>
    </aside>
  </div>;
}

// ───────────── Requests ─────────────

function RequestModal({ open, onClose, onCreated, sites, master }: { open: boolean; onClose: () => void; onCreated: (code: string) => void; sites: CardSite[]; master: Master | null }) {
  const [siteId, setSiteId] = useSiteChoice(sites, { required: sites.length === 1 });
  const [subject, setSubject] = useState<SubjectDraft>(emptySubject());
  const [form, setForm] = useState({ requestType: "NEW", cardTypeId: "", quantity: "1", entitlementType: "", validFrom: "", validTo: "", proposedFee: "", proposedDeposit: "", notes: "" });
  const action = useAction();
  const submit = async (send: boolean) => {
    if (!siteId) { action.setError("Chọn bãi xe."); return; }
    const problem = subjectProblem(subject);
    if (problem) { action.setError(problem); return; }
    const created = await action.run(() => api<{ requestCode: string }>("/cards/requests", { body: {
      lotId: siteId, requestType: form.requestType, subject: subjectPayload(subject), quantity: Number(form.quantity || 1), submit: send,
      ...(form.cardTypeId ? { cardTypeId: Number(form.cardTypeId) } : {}), ...(form.entitlementType ? { entitlementType: form.entitlementType } : {}),
      ...(form.validFrom ? { validFrom: form.validFrom } : {}), ...(form.validTo ? { validTo: form.validTo } : {}),
      ...(form.proposedFee !== "" ? { proposedFee: Number(form.proposedFee) } : {}), ...(form.proposedDeposit !== "" ? { proposedDeposit: Number(form.proposedDeposit) } : {}),
      ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
    } }));
    if (created) { onCreated(created.requestCode); onClose(); setSubject(emptySubject()); }
  };
  return <Modal open={open} onClose={onClose} title="Tạo yêu cầu cấp thẻ" size="lg" description="Yêu cầu ghi lại ai xin thẻ, cho đối tượng nào, tại bãi nào. Thẻ vật lý được chọn khi cấp."
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Hủy</Button>
      <Button type="button" variant="outline" disabled={action.busy} onClick={() => void submit(false)}>Lưu nháp</Button>
      <Button type="button" data-testid="button-submit-request" disabled={action.busy} onClick={() => void submit(true)}>Gửi yêu cầu</Button>
    </>}>
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Bãi xe" required><SiteSelect sites={sites} value={siteId} onChange={setSiteId} testId="select-request-site" /></Field>
      <Field label="Loại yêu cầu" required><SelectInput value={form.requestType} onChange={(requestType) => setForm({ ...form, requestType })} options={[{ value: "NEW", label: "Cấp mới" }, { value: "ADDITIONAL", label: "Cấp bổ sung" }]} /></Field>
      <Field label="Số lượng thẻ" required><TextInput data-testid="input-request-quantity" type="number" min={1} max={500} value={form.quantity} onChange={(event) => setForm({ ...form, quantity: event.target.value })} /></Field>
    </div>
    <SubjectForm draft={subject} onChange={setSubject} lotId={siteId} />
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Loại thẻ cần cấp"><SelectInput value={form.cardTypeId} onChange={(cardTypeId) => setForm({ ...form, cardTypeId })} placeholder="Theo quyết định khi cấp" options={(master?.types ?? []).filter((type) => type.status === "active").map((type) => ({ value: type.id, label: type.name }))} /></Field>
      <Field label="Quyền gửi xe đề nghị"><SelectInput value={form.entitlementType} onChange={(entitlementType) => setForm({ ...form, entitlementType })} placeholder="Chưa xác định" options={labelsToOptions(ENTITLEMENT_TYPE_LABELS)} /></Field>
      <Field label="Ghi chú"><TextInput value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
      <Field label="Hiệu lực từ"><TextInput type="date" value={form.validFrom} onChange={(event) => setForm({ ...form, validFrom: event.target.value })} /></Field>
      <Field label="Hiệu lực đến"><TextInput type="date" value={form.validTo} onChange={(event) => setForm({ ...form, validTo: event.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Phí đề nghị (đ)"><TextInput type="number" min={0} value={form.proposedFee} onChange={(event) => setForm({ ...form, proposedFee: event.target.value })} /></Field>
        <Field label="Cọc đề nghị (đ)"><TextInput type="number" min={0} value={form.proposedDeposit} onChange={(event) => setForm({ ...form, proposedDeposit: event.target.value })} /></Field>
      </div>
    </div>
    <Feedback error={action.error} />
  </Modal>;
}

function RequestsTab({ sites, master, onIssue, pendingOnly = false, onChanged }: {
  sites: CardSite[]; master: Master | null; onIssue: (request: RequestRow) => void; pendingOnly?: boolean; onChanged?: () => void;
}) {
  const { isAdmin } = useCardsRole();
  const [filters, setFilters] = useState({ status: pendingOnly ? "SUBMITTED" : "OPEN", lotId: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const list = useLoad<{ items: RequestRow[]; total: number; statusLabels: Record<string, string> }>(`/cards/requests${qs({ ...query, page, pageSize: 25 })}`);
  const action = useAction(() => { list.reload(); onChanged?.(); });
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  const decide = async (row: RequestRow, kind: "submit" | "approve" | "reject" | "cancel") => {
    if (kind === "submit") { await action.run(() => api(`/cards/requests/${row.id}/submit`, { body: {} }), `Đã gửi ${row.requestCode}, chờ duyệt.`); return; }
    if (kind === "approve") { await action.run(() => api(`/cards/requests/${row.id}/approve`, { body: {} }), `Đã duyệt ${row.requestCode}. Bãi có thể cấp thẻ.`); return; }
    const reason = await askText(kind === "reject" ? `Lý do từ chối ${row.requestCode} (tối thiểu 5 ký tự):` : `Lý do hủy ${row.requestCode} (tối thiểu 5 ký tự):`);
    if (reason) await action.run(() => api(`/cards/requests/${row.id}/${kind}`, { body: { reason } }), kind === "reject" ? "Đã từ chối yêu cầu." : "Đã hủy yêu cầu.");
  };
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
        {!pendingOnly && <div className="w-52"><SelectInput testId="select-request-status" ariaLabel="Trạng thái yêu cầu" value={filters.status} onChange={(status) => apply({ status })}
          options={[{ value: "OPEN", label: "Đang mở (nháp, chờ duyệt, chờ cấp)" }, { value: "ALL", label: "Tất cả" }, ...labelsToOptions(list.data?.statusLabels)]} /></div>}
        {sites.length > 1 && <div className="w-56"><SelectInput ariaLabel="Bãi xe" value={filters.lotId} onChange={(lotId) => apply({ lotId })} placeholder="Mọi bãi" options={sites.map((site) => ({ value: site.siteId, label: site.name }))} /></div>}
        <TextInput className="w-56" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã yêu cầu, tên, biển số" />
        <Button type="submit" variant="outline">Tìm</Button>
      </form>
      {isAdmin && !pendingOnly && <Button type="button" data-testid="button-new-request" onClick={() => setCreating(true)}>Tạo yêu cầu cấp thẻ</Button>}
    </div>
    <Feedback error={action.error || list.error} notice={action.notice} />
    <DataTable testId="table-requests" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1180}
      empty={pendingOnly ? "Không có yêu cầu nào đang chờ duyệt." : "Không có yêu cầu nào. Yêu cầu đến từ nhân viên bãi hoặc từ Cổng khách hàng."} columns={[
        { header: "Mã yêu cầu", cell: (row) => <div><p className="font-mono text-xs font-semibold">{row.requestCode}</p><p className="text-[11px] text-muted-foreground">{fmtDateTime(row.createdAt)}</p></div> },
        { header: "Nguồn", cell: (row) => <div><p>{row.sourceLabel}</p><p className="text-[11px] text-muted-foreground">{REQUEST_TYPE_LABELS[row.requestType] ?? row.requestType}</p></div> },
        { header: "Bãi xe", cell: (row) => row.lotName },
        { header: "Đối tượng", cell: (row) => <div><p className="font-medium">{row.holderDisplay ?? "—"}</p><p className="text-[11px] text-muted-foreground">{[row.targetTypeLabel, row.plateNumber, row.apartmentCode, row.employeeCode].filter(Boolean).join(" · ")}</p></div> },
        { header: "Loại thẻ / quyền", cell: (row) => <div><p>{row.cardTypeName ?? "Chưa chọn"}</p><p className="text-[11px] text-muted-foreground">{row.entitlementType ? ENTITLEMENT_TYPE_LABELS[row.entitlementType] : row.ticketId ? "Theo vé tháng" : "—"}{row.validTo ? ` · đến ${fmtDate(row.validTo)}` : ""}</p></div> },
        { header: "SL", cell: (row) => `${row.fulfilledQuantity}/${row.quantity}`, className: "text-right" },
        { header: "Trạng thái", cell: (row) => <div><StatusBadge status={row.status} label={row.statusLabel} testId={`status-request-${row.id}`} />
          {row.needsHigherApproval && row.status === "SUBMITTED" && <p className="mt-0.5 text-[11px] text-amber-700">Cần Đối tác hoặc Super Admin duyệt</p>}
          {row.decisionNote && <p className="mt-0.5 max-w-[200px] truncate text-[11px] text-muted-foreground" title={row.decisionNote}>{row.decisionNote}</p>}</div> },
        { header: "", className: "text-right", cell: (row) => <span className="flex flex-wrap justify-end gap-1.5">
          {isAdmin && row.status === "DRAFT" && <Button type="button" size="sm" data-testid={`button-submit-request-${row.id}`} disabled={action.busy} onClick={() => void decide(row, "submit")}>Gửi duyệt</Button>}
          {row.canApprove && <Button type="button" size="sm" data-testid={`button-approve-request-${row.id}`} disabled={action.busy} onClick={() => void decide(row, "approve")}>Duyệt</Button>}
          {row.canApprove && <Button type="button" size="sm" variant="outline" disabled={action.busy} onClick={() => void decide(row, "reject")}>Từ chối</Button>}
          {row.canIssue && <Button type="button" size="sm" data-testid={`button-issue-request-${row.id}`} onClick={() => onIssue(row)}>Cấp thẻ</Button>}
          {isAdmin && ["DRAFT", "SUBMITTED", "APPROVED"].includes(row.status) && <Button type="button" size="sm" variant="ghost" disabled={action.busy} onClick={() => void decide(row, "cancel")}>Hủy</Button>}
        </span> },
      ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
    <RequestModal open={creating} onClose={() => setCreating(false)} sites={sites} master={master} onCreated={(code) => { action.setNotice(`Đã tạo yêu cầu ${code}.`); list.reload(); }} />
  </div>;
}

type ApprovalRow = {
  id: number; requestId: number; requestCode: string; requestType: string; quantity: number; lotName: string; targetTypeLabel: string; holderDisplay: string;
  decision: string; decisionLabel: string; note: string | null; approverName: string; approverRoleLabel: string | null; decidedAt: string;
  requestStatus: string; requestStatusLabel: string;
};

/** Issuance Approvals: the queue waiting for a decision, then every decision already taken (card_issuance_approvals). */
function ApprovalsTab({ sites, master, onIssue }: { sites: CardSite[]; master: Master | null; onIssue: (request: RequestRow) => void }) {
  const [refresh, setRefresh] = useState(0);
  const [filters, setFilters] = useState({ decision: "", lotId: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const history = useLoad<{ items: ApprovalRow[]; total: number; decisionLabels: Record<string, string> }>(`/cards/approvals${qs({ ...query, page, pageSize: 20, refresh })}`);
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  return <div className="space-y-6">
    <Panel title="Chờ duyệt" description="Yêu cầu đã gửi và đang chờ quyết định. Khi chính sách bắt buộc, Site Admin không tự duyệt được: Đối tác hoặc Super Admin duyệt." testId="panel-approvals-pending">
      <RequestsTab sites={sites} master={master} onIssue={onIssue} pendingOnly onChanged={() => setRefresh((value) => value + 1)} />
    </Panel>
    <Panel title="Lịch sử duyệt" description="Mỗi lần duyệt, từ chối hoặc hủy một yêu cầu cấp thẻ: ai quyết định, vai trò, thời điểm và ghi chú." testId="panel-approvals-history">
      <div className="space-y-3">
        <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
          <div className="w-44"><SelectInput testId="select-approval-decision" ariaLabel="Quyết định" value={filters.decision} onChange={(decision) => apply({ decision })} placeholder="Mọi quyết định" options={labelsToOptions(history.data?.decisionLabels)} /></div>
          {sites.length > 1 && <div className="w-56"><SelectInput ariaLabel="Bãi xe" value={filters.lotId} onChange={(lotId) => apply({ lotId })} placeholder="Mọi bãi" options={sites.map((site) => ({ value: site.siteId, label: site.name }))} /></div>}
          <TextInput className="w-56" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã yêu cầu, tên, biển số" />
          <Button type="submit" variant="outline">Tìm</Button>
        </form>
        <LoadState loading={false} error={history.error} onRetry={history.reload} />
        <DataTable testId="table-approvals" rows={history.data?.items ?? []} rowKey={(row) => row.id} loading={history.loading} minWidth={1040} empty="Chưa có quyết định duyệt nào." columns={[
          { header: "Thời điểm", cell: (row) => <span className="text-xs">{fmtDateTime(row.decidedAt)}</span> },
          { header: "Yêu cầu", cell: (row) => <div><p className="font-mono text-xs font-semibold">{row.requestCode}</p><p className="text-[11px] text-muted-foreground">{REQUEST_TYPE_LABELS[row.requestType] ?? row.requestType} · {row.quantity} thẻ</p></div> },
          { header: "Bãi xe", cell: (row) => row.lotName },
          { header: "Đối tượng", cell: (row) => <div><p className="font-medium">{row.holderDisplay}</p><p className="text-[11px] text-muted-foreground">{row.targetTypeLabel}</p></div> },
          { header: "Quyết định", cell: (row) => <StatusBadge status={row.decision} label={row.decisionLabel} testId={`status-approval-${row.id}`} /> },
          { header: "Người quyết định", cell: (row) => <div><p>{row.approverName}</p>{row.approverRoleLabel && <p className="text-[11px] text-muted-foreground">{row.approverRoleLabel}</p>}</div> },
          { header: "Ghi chú", cell: (row) => <span className="block max-w-[240px] text-xs text-muted-foreground">{row.note ?? "—"}</span> },
          { header: "Yêu cầu hiện tại", cell: (row) => <StatusBadge status={row.requestStatus} label={row.requestStatusLabel} /> },
        ]} />
        <Pager page={page} pageSize={20} total={history.data?.total ?? 0} onPage={setPage} />
      </div>
    </Panel>
  </div>;
}

function IssuedTab({ sites }: { sites: CardSite[] }) {
  const [filters, setFilters] = useState({ lotId: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const list = useLoad<{ items: Array<{ id: number; issuanceCode: string; cardId: number; cardCode: string; lotName: string; issueType: string; holderName: string | null; targetTypeLabel: string; feeAmount: string; depositAmount: string; status: string; issuedAt: string }>; total: number }>(
    `/cards/issuances${qs({ ...query, page, pageSize: 25 })}`);
  return <div className="space-y-4">
    <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
      {sites.length > 1 && <div className="w-56"><SelectInput ariaLabel="Bãi xe" value={filters.lotId} onChange={(lotId) => { const next = { ...filters, lotId }; setFilters(next); setQuery(next); setPage(1); }} placeholder="Mọi bãi" options={sites.map((site) => ({ value: site.siteId, label: site.name }))} /></div>}
      <TextInput className="w-64" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã phiếu, mã thẻ, tên người nhận" />
      <Button type="submit" variant="outline">Tìm</Button>
    </form>
    <LoadState loading={false} error={list.error} onRetry={list.reload} />
    <DataTable testId="table-issuances" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={980} empty="Chưa có phiếu cấp thẻ nào." columns={[
      { header: "Mã phiếu", cell: (row) => <span className="font-mono text-xs font-semibold">{row.issuanceCode}</span> },
      { header: "Thời điểm cấp", cell: (row) => <span className="text-xs">{fmtDateTime(row.issuedAt)}</span> },
      { header: "Thẻ", cell: (row) => <CardLink id={row.cardId} code={row.cardCode} /> },
      { header: "Bãi xe", cell: (row) => row.lotName },
      { header: "Cấp cho", cell: (row) => <div><p className="font-medium">{row.holderName ?? "—"}</p><p className="text-[11px] text-muted-foreground">{row.targetTypeLabel}</p></div> },
      { header: "Loại", cell: (row) => ({ NEW: "Cấp mới", ADDITIONAL: "Cấp bổ sung", REPLACEMENT: "Cấp thay thế", REASSIGN: "Đổi người dùng" } as Record<string, string>)[row.issueType] ?? row.issueType },
      { header: "Phí", cell: (row) => fmtMoney(row.feeAmount), className: "text-right" },
      { header: "Cọc", cell: (row) => fmtMoney(row.depositAmount), className: "text-right" },
    ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

export default function CardIssuancePage() {
  const { isAdmin, isSuper, isPartner } = useCardsRole();
  const { sites } = useSites();
  const master = useLoad<Master>("/cards/master");
  // Super Admin opens on the request queue, a partner on what its sites issued, a Site Admin on the issuance form.
  const [tab, setTab] = useQueryParam("tab", isSuper ? "requests" : isPartner ? "issued" : "issue");
  const [request, setRequest] = useState<RequestRow | null>(null);
  const open = useLoad<{ total: number }>("/cards/requests?status=OPEN&pageSize=1");
  const pending = useLoad<{ total: number }>(isAdmin ? "/cards/requests?status=SUBMITTED&pageSize=1" : null);
  return <Page testId="page-cards-issuance" title="Cấp thẻ"
    description="Ghi nhận ai cấp thẻ, cấp cho ai, ở bãi nào, theo yêu cầu nào. Cấp thẻ gồm chọn thẻ trong kho của bãi, gán cho đối tượng và, nếu có, cấp quyền gửi xe.">
    <Tabs tabs={[
      { key: "issue", label: "Cấp thẻ mới" }, { key: "requests", label: "Yêu cầu cấp thẻ", count: open.data?.total },
      { key: "issued", label: "Thẻ đã cấp" }, ...(isAdmin ? [{ key: "approvals", label: "Duyệt cấp thẻ", count: pending.data?.total }] : []),
    ]} value={tab}
      onChange={(next) => { if (next !== "issue") setRequest(null); setTab(next); }} />
    {tab === "issue" && (isAdmin
      ? <IssueForm key={request?.id ?? "direct"} request={request} sites={sites} onDone={() => { setRequest(null); setTab("requests"); open.reload(); }} />
      : <Hint>Cấp thẻ do Site Admin, Đối tác hoặc Super Admin thực hiện.</Hint>)}
    {tab === "requests" && <RequestsTab sites={sites} master={master.data} onIssue={(row) => { setRequest(row); setTab("issue"); }} />}
    {tab === "issued" && <IssuedTab sites={sites} />}
    {tab === "approvals" && isAdmin && <ApprovalsTab sites={sites} master={master.data} onIssue={(row) => { setRequest(row); setTab("issue"); }} />}
  </Page>;
}
