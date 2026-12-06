import { useEffect, useRef, useState } from "react";
import { CheckCircle2, CircleAlert, ScanLine, XCircle } from "lucide-react";
import {
  api, Button, CardLink, Feedback, Field, Hint, Page, Panel, SelectInput, SiteSelect, StatusBadge, Tabs, TextInput,
  VEHICLE_TYPE_LABELS, fmtDate, useAction, useQueryParam, useSiteChoice, useSites, type CardSite,
} from "./shared";
import { CardActionDialog, FindCard, type ActionTarget } from "./card-actions";
import { EventDetailModal } from "./access";

/**
 * Access Operations for the lane operator: verify a card or a plate at a lane, look a card up, report a lost card.
 * The decision always comes from the Parking Access Engine; the operator can only let a refused vehicle through
 * with a written reason, which is recorded as a manual override.
 */
export type Verdict = {
  eventId: string | null; recorded: boolean; duplicate?: boolean; decision: string; decisionLabel: string; reasonCode: string; reasonLabel: string; message: string;
  checks: Array<{ key: string; ok: boolean; detail: string }>; policyVersion: string | null; coversParkingFee: boolean; credentialHint: string | null;
  card: { id: number; cardCode: string; status: string; statusLabel: string; uidMasked: string; productName: string; cardTypeName: string } | null;
  entitlement: { entitlementCode: string; typeLabel: string; validFrom: string; validTo: string | null; ticketNumber: string | null; plates: string[]; maxConcurrent: number | null; usedCount: number; maxUses: number | null } | null;
  assignment: { targetTypeLabel: string; validFrom: string; validTo: string | null; apartmentCode: string | null; employeeCode: string | null } | null;
  holder: { name: string; phone: string | null } | null;
  allowedPlates: string[]; warnings: string[];
};
const TONE: Record<string, { box: string; icon: typeof CheckCircle2; color: string }> = {
  GRANTED: { box: "border-emerald-400 bg-emerald-50", icon: CheckCircle2, color: "text-emerald-700" },
  MANUAL_OVERRIDE: { box: "border-violet-400 bg-violet-50", icon: CheckCircle2, color: "text-violet-700" },
  PENDING_REVIEW: { box: "border-amber-400 bg-amber-50", icon: CircleAlert, color: "text-amber-700" },
  DENIED: { box: "border-red-400 bg-red-50", icon: XCircle, color: "text-red-700" },
};

/** The engine's answer, big enough to read at a lane, with every check it made. */
export function VerdictPanel({ verdict, onReview }: { verdict: Verdict; onReview?: (eventId: string) => void }) {
  const tone = TONE[verdict.decision] ?? TONE.DENIED;
  const Icon = tone.icon;
  return <section className={`space-y-4 rounded-2xl border-2 p-5 ${tone.box}`} data-testid="panel-verdict" data-decision={verdict.decision}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        <Icon className={`h-10 w-10 shrink-0 ${tone.color}`} />
        <div>
          <p className={`text-2xl font-black ${tone.color}`} data-testid="text-verdict">{verdict.decisionLabel}</p>
          <p className="text-sm font-semibold">{verdict.reasonLabel}</p>
          <p className="text-sm text-muted-foreground">{verdict.message}</p>
        </div>
      </div>
      <div className="text-right text-xs text-muted-foreground">
        {verdict.recorded ? <p>Đã ghi lượt{verdict.duplicate ? " (đọc lặp, dùng kết quả đã có)" : ""}</p> : <p>Chỉ tra cứu, không ghi lượt</p>}
        {verdict.policyVersion && <p>Chính sách {verdict.policyVersion}</p>}
        {verdict.decision === "GRANTED" && <p className="font-semibold">{verdict.coversParkingFee ? "Quyền đã gồm phí gửi xe" : "Vẫn tính phí lượt khi ra"}</p>}
      </div>
    </div>
    {verdict.warnings.length > 0 && <ul className="space-y-1 text-sm text-amber-800">{verdict.warnings.map((warning) => <li key={warning}>⚠ {warning}</li>)}</ul>}
    <div className="grid gap-4 md:grid-cols-3">
      <div className="rounded-xl border bg-background/70 p-3 text-sm">
        <p className="text-xs font-semibold text-muted-foreground">Thẻ</p>
        {verdict.card
          ? <><p className="mt-1"><CardLink id={verdict.card.id} code={verdict.card.cardCode} /> <StatusBadge status={verdict.card.status} label={verdict.card.statusLabel} /></p>
            <p className="text-xs text-muted-foreground">{verdict.card.productName} · <span className="font-mono">{verdict.card.uidMasked}</span></p></>
          : <p className="mt-1 text-muted-foreground">{verdict.credentialHint ? `Nhận diện: ${verdict.credentialHint}` : "Không nhận ra thẻ"}</p>}
      </div>
      <div className="rounded-xl border bg-background/70 p-3 text-sm">
        <p className="text-xs font-semibold text-muted-foreground">Người hoặc xe sử dụng</p>
        {verdict.holder ? <><p className="mt-1 font-semibold" data-testid="text-verdict-holder">{verdict.holder.name}</p>
          <p className="text-xs text-muted-foreground">{[verdict.assignment?.targetTypeLabel, verdict.holder.phone, verdict.assignment?.apartmentCode ? `Căn hộ ${verdict.assignment.apartmentCode}` : null, verdict.assignment?.employeeCode ? `Mã NV ${verdict.assignment.employeeCode}` : null].filter(Boolean).join(" · ")}</p></>
          : <p className="mt-1 text-muted-foreground">Chưa gán cho ai</p>}
      </div>
      <div className="rounded-xl border bg-background/70 p-3 text-sm">
        <p className="text-xs font-semibold text-muted-foreground">Quyền gửi xe</p>
        {verdict.entitlement ? <><p className="mt-1 font-semibold">{verdict.entitlement.typeLabel} <span className="font-mono text-xs">{verdict.entitlement.entitlementCode}</span></p>
          <p className="text-xs text-muted-foreground">Đến {verdict.entitlement.validTo ? fmtDate(verdict.entitlement.validTo) : "không thời hạn"}{verdict.entitlement.ticketNumber ? ` · vé ${verdict.entitlement.ticketNumber}` : ""}</p>
          {verdict.allowedPlates.length > 0 && <p className="text-xs">Xe được phép: <span className="font-mono">{verdict.allowedPlates.join(", ")}</span></p>}</>
          : <p className="mt-1 text-muted-foreground">Không có quyền đang hiệu lực</p>}
      </div>
    </div>
    <ul className="grid gap-1 text-sm sm:grid-cols-2" data-testid="list-verdict-checks">
      {verdict.checks.map((check, index) => <li key={`${check.key}-${index}`} className="flex items-start gap-2">
        {check.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />}<span>{check.detail}</span>
      </li>)}
    </ul>
    {verdict.eventId && ["DENIED", "PENDING_REVIEW"].includes(verdict.decision) && onReview && <div className="flex flex-wrap items-center gap-3 border-t pt-3">
      <p className="text-sm">Đã kiểm tra trực tiếp và vẫn cần cho xe qua?</p>
      <Button type="button" variant="outline" data-testid="button-review-verdict" onClick={() => onReview(verdict.eventId!)}>Cho qua thủ công hoặc xác nhận từ chối</Button>
    </div>}
  </section>;
}

function useSiteLane(sites: CardSite[]) {
  const [siteId, setSiteId] = useSiteChoice(sites, { required: true });
  const site = sites.find((item) => item.siteId === siteId) ?? null;
  const [laneKey, setLaneKey] = useState("");
  useEffect(() => {
    if (!site) return;
    if (laneKey && site.lanes.some((lane) => lane.key === laneKey)) return;
    setLaneKey(site.lanes[0]?.key ?? "");
  }, [site, laneKey]);
  const lane = site?.lanes.find((item) => item.key === laneKey) ?? null;
  return { siteId, setSiteId, site, laneKey, setLaneKey, lane };
}

function VerifyTab({ sites }: { sites: CardSite[] }) {
  const { siteId, setSiteId, site, laneKey, setLaneKey, lane } = useSiteLane(sites);
  const [credentialType, setCredentialType] = useState("RFID");
  const [credential, setCredential] = useState("");
  const [plate, setPlate] = useState("");
  const [vehicleType, setVehicleType] = useState("");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const action = useAction();
  const input = useRef<HTMLInputElement>(null);
  const direction = lane?.direction ?? "LOOKUP";
  const submit = async () => {
    if (!siteId) { action.setError("Chọn bãi xe."); return; }
    if (!credential.trim()) { action.setError("Quẹt thẻ hoặc nhập mã thẻ."); return; }
    const result = await action.run(() => api<Verdict>("/cards/access/verify", { body: {
      lotId: siteId, direction, credentialType, credential: credential.trim(), ...(laneKey ? { laneKey } : {}),
      ...(plate.trim() ? { plateNumber: plate.trim().toUpperCase() } : {}), ...(vehicleType ? { vehicleType } : {}),
    } }));
    if (result) { setVerdict(result); setCredential(""); input.current?.focus(); }
  };
  return <div className="space-y-4">
    <Panel>
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Bãi xe" required><SiteSelect sites={sites} value={siteId} onChange={(next) => { setSiteId(next); setVerdict(null); }} testId="select-verify-site" /></Field>
          <Field label="Làn" hint={site && !site.lanes.length ? "Tài khoản chưa được gán làn nào: chỉ tra cứu, không ghi lượt." : "Chiều vào hoặc ra lấy theo làn."}>
            <SelectInput testId="select-verify-lane" value={laneKey} onChange={setLaneKey} placeholder="Không chọn làn (chỉ tra cứu)" options={(site?.lanes ?? []).map((item) => ({ value: item.key, label: item.label }))} />
          </Field>
          <Field label="Phương tiện nhận diện">
            <SelectInput value={credentialType} onChange={setCredentialType} options={[{ value: "RFID", label: "Thẻ RFID" }, { value: "NFC", label: "Thẻ NFC" }, { value: "QR", label: "Mã QR" }, { value: "UHF", label: "Thẻ UHF" }]} />
          </Field>
          <Field label="Loại xe"><SelectInput value={vehicleType} onChange={setVehicleType} placeholder="Không rõ" options={Object.entries(VEHICLE_TYPE_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end">
          <Field label="Mã thẻ" required hint="Đặt con trỏ vào ô rồi quẹt thẻ; đầu đọc USB tự nhập mã và nhấn Enter.">
            <TextInput ref={input} autoFocus data-testid="input-verify-credential" value={credential} onChange={(event) => setCredential(event.target.value)} placeholder="Quẹt thẻ…" autoComplete="off" />
          </Field>
          <Field label="Biển số đọc được (ANPR)" hint="Để đối chiếu với xe đăng ký."><TextInput data-testid="input-verify-plate" value={plate} onChange={(event) => setPlate(event.target.value.toUpperCase())} placeholder="VD: 30A-123.45" /></Field>
          <Button type="submit" data-testid="button-verify" disabled={action.busy}><ScanLine className="mr-1.5 h-4 w-4" />{lane ? `Kiểm tra ${lane.direction === "ENTRY" ? "xe vào" : "xe ra"}` : "Tra cứu"}</Button>
        </div>
      </form>
    </Panel>
    <Feedback error={action.error} />
    {verdict && <VerdictPanel verdict={verdict} onReview={setReviewId} />}
    {!verdict && <Hint>Kết quả hiện ở đây sau khi quẹt thẻ. Hệ thống kiểm tra trạng thái thẻ, người đang dùng, quyền gửi xe, bãi, làn, khung giờ, số xe đang gửi và biển số; không bao giờ cho qua chỉ vì mã thẻ tồn tại.</Hint>}
    <EventDetailModal eventId={reviewId} onClose={() => setReviewId(null)} onResolved={() => undefined} />
  </div>;
}

function PlateTab({ sites }: { sites: CardSite[] }) {
  const { siteId, setSiteId, site, laneKey, setLaneKey, lane } = useSiteLane(sites);
  const [plate, setPlate] = useState("");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const action = useAction();
  const submit = async () => {
    if (!siteId) { action.setError("Chọn bãi xe."); return; }
    if (plate.trim().length < 5) { action.setError("Nhập biển số đầy đủ."); return; }
    const result = await action.run(() => api<Verdict>(`/cards/access/plate-check?lotId=${siteId}&plate=${encodeURIComponent(plate.trim())}&direction=${lane?.direction ?? "LOOKUP"}`));
    if (result) setVerdict({ ...result, eventId: null });
  };
  return <div className="space-y-4">
    <Panel>
      <form className="grid gap-3 sm:grid-cols-[repeat(3,minmax(0,1fr))_auto] sm:items-end" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <Field label="Bãi xe" required><SiteSelect sites={sites} value={siteId} onChange={setSiteId} testId="select-plate-site" /></Field>
        <Field label="Làn"><SelectInput value={laneKey} onChange={setLaneKey} placeholder="Không chọn làn" options={(site?.lanes ?? []).map((item) => ({ value: item.key, label: item.label }))} /></Field>
        <Field label="Biển số" required><TextInput data-testid="input-plate-check" value={plate} onChange={(event) => setPlate(event.target.value.toUpperCase())} placeholder="VD: 30A-123.45" /></Field>
        <Button type="submit" data-testid="button-plate-check" disabled={action.busy}>Kiểm tra biển số</Button>
      </form>
    </Panel>
    <Hint>Kiểm tra xe có quyền gửi xe theo biển số (vé tháng, cư dân, nhân viên…) và xe có trong danh sách cấm không. Chỉ tra cứu, không ghi lượt ra vào.</Hint>
    <Feedback error={action.error} />
    {verdict && <VerdictPanel verdict={verdict} />}
  </div>;
}

function LookupTab({ sites }: { sites: CardSite[] }) {
  const [siteId, setSiteId] = useSiteChoice(sites, { required: true });
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [credential, setCredential] = useState("");
  const action = useAction();
  const submit = async () => {
    if (!siteId || credential.trim().length < 3) { action.setError("Chọn bãi và quẹt thẻ hoặc nhập ít nhất 3 ký tự."); return; }
    const result = await action.run(() => api<Verdict>("/cards/access/verify", { body: { lotId: siteId, direction: "LOOKUP", credentialType: "RFID", credential: credential.trim(), record: false } }));
    if (result) { setVerdict(result); setCredential(""); }
  };
  return <div className="space-y-4">
    <Panel>
      <form className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <Field label="Bãi xe" required><SiteSelect sites={sites} value={siteId} onChange={setSiteId} testId="select-lookup-site" /></Field>
        <Field label="Mã thẻ (UID)" hint="Tra cứu không ghi lượt ra vào."><TextInput autoFocus data-testid="input-lookup-credential" value={credential} onChange={(event) => setCredential(event.target.value)} placeholder="Quẹt thẻ…" autoComplete="off" /></Field>
        <Button type="submit" data-testid="button-lookup" disabled={action.busy}>Tra cứu</Button>
      </form>
    </Panel>
    <Feedback error={action.error} />
    {verdict && <VerdictPanel verdict={verdict} />}
  </div>;
}

function LostTab() {
  const [card, setCard] = useState<ActionTarget | null>(null);
  const [notice, setNotice] = useState("");
  return <div className="space-y-4">
    <Hint>Khách báo mất thẻ tại quầy hoặc làn: quẹt thẻ nếu còn, hoặc nhập số serial, mã CRD. Thẻ bị tạm khóa ngay để không ai dùng được; Site Admin xác nhận sau đó và đổi thẻ mới cho khách.</Hint>
    <Panel><FindCard testId="input-lost-card" buttonLabel="Tìm thẻ" onFound={(found) => { setNotice(""); setCard({ id: found.id, cardCode: found.cardCode, status: found.status }); }} /></Panel>
    <Feedback notice={notice} />
    <CardActionDialog action={card ? "reportLost" : null} card={card} onClose={() => setCard(null)} onDone={setNotice} />
  </div>;
}

export default function CardVerifyPage() {
  const { sites } = useSites();
  const [tab, setTab] = useQueryParam("tab", "verify");
  return <Page testId="page-cards-verify" eyebrow="VẬN HÀNH LÀN" title="Xác minh thẻ và biển số"
    description="Quẹt thẻ để kiểm tra quyền ra vào tại làn, tra cứu thẻ, kiểm tra biển số, báo mất thẻ. Kết quả do Parking Access Engine quyết định, nhân viên chỉ ghi đè khi có lý do.">
    <Tabs tabs={[{ key: "verify", label: "Xác minh tại làn" }, { key: "lookup", label: "Tra cứu thẻ" }, { key: "plate", label: "Kiểm tra biển số" }, { key: "lost", label: "Báo mất thẻ" }]} value={tab} onChange={setTab} />
    {tab === "verify" && <VerifyTab sites={sites} />}
    {tab === "lookup" && <LookupTab sites={sites} />}
    {tab === "plate" && <PlateTab sites={sites} />}
    {tab === "lost" && <LostTab />}
  </Page>;
}
