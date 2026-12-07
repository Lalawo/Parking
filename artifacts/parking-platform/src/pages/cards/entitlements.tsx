import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { askText } from "@/components/prompt-dialog";
import {
  api, Button, CardLink, Check, DataTable, ENTITLEMENT_TYPE_LABELS, Feedback, Field, Hint, LoadState, Modal, Page, Pager, Panel, SelectInput, SiteSelect, StatusBadge, Tabs, TextArea, TextInput,
  VEHICLE_TYPE_LABELS, fmtDate, fmtDateTime, fmtNumber, labelsToOptions, qs, useAction, useCardsRole, useLoad, useQueryParam, useSiteChoice, useSites, type CardSite,
} from "./shared";
import {
  EntitlementForm, SubjectForm, defaultEntitlementType, emptyEntitlement, emptySubject, entitlementData, entitlementProblem, subjectPayload, subjectProblem,
  type EntitlementDraft, type SubjectDraft,
} from "./subject-form";
import { FindCard, type AuditRow } from "./card-actions";
import { AuditTable } from "./audit-table";
import { ProfilesTab } from "./catalog";
import type { CardRow } from "./inventory";

/**
 * Access Entitlements: the parking right itself (resident, employee, corporate, VIP, visitor, contract, or a
 * monthly pass that already exists). A card only identifies; whether the barrier opens is decided by the right.
 */
type EntitlementRow = {
  id: number; entitlementCode: string; entitlementType: string; typeLabel: string; targetType: string; holderDisplay: string | null; siteId: number; lotName: string;
  ticketId: number | null; ticketNumber: string | null; validFrom: string; validTo: string | null; status: string; statusLabel: string; statusReason: string | null;
  coversParkingFee: boolean; requirePlateMatch: boolean; maxVehicles: number | null; maxConcurrent: number | null; maxUses: number | null; usedCount: number; zone: string | null;
  plates: string[]; cardCodes: string[]; extraSiteNames: string[]; viewable: boolean; manageable: boolean;
};
type EntitlementList = { items: EntitlementRow[]; total: number; page: number; pageSize: number; typeLabels: Record<string, string>; statusLabels: Record<string, string>; byType: Record<string, number> };
type EntitlementDetail = Omit<EntitlementRow, "siteId" | "plates" | "cardCodes" | "extraSiteNames" | "viewable" | "manageable" | "ticketNumber"> & {
  lotId: number; targetTypeLabel: string; notes: string | null; accessProfileId: number | null;
  sites: Array<{ lotId: number; lotName: string }>;
  vehicles: Array<{ id: number; plateNumber: string; vehicleType: string | null; status: string; addedAt: string; removedAt: string | null }>;
  cards: Array<{ id: number; cardId: number; cardCode: string; status: string; cardStatus: string; cardStatusLabel: string; linkedAt: string; unlinkedAt: string | null }>;
  schedules: Array<{ id: number; daysOfWeek: string; startTime: string; endTime: string }>;
  history: Array<{ id: number; action: string; fromStatus: string | null; toStatus: string | null; details: unknown; reason: string | null; createdAt: string }>;
  usage: Array<{ id: number; direction: string; plateNumber: string | null; cardId: number | null; usedAt: string }>;
  accessProfile: { id: number; name: string } | null;
  pass: { id: number; ticketNumber: string; plateNumber: string | null; startsAt: string | null; expiresAt: string | null; membershipStatus: string | null; paymentStatus: string | null } | null;
};
const HISTORY_LABELS: Record<string, string> = {
  CREATED: "Tạo quyền", UPDATED: "Cập nhật", STATUS_ACTIVE: "Kích hoạt lại", STATUS_SUSPENDED: "Tạm ngưng", STATUS_REVOKED: "Thu hồi", VEHICLE_ADDED: "Thêm xe", VEHICLE_REMOVED: "Gỡ xe",
  CARD_LINKED: "Gắn thẻ", CARD_UNLINKED: "Gỡ thẻ", CARD_REPLACED: "Chuyển sang thẻ thay thế", SYNC_FROM_PASS: "Đồng bộ từ vé tháng", MANUAL_OVERRIDE: "Cho qua thủ công",
};
const DAY_LABELS: Record<string, string> = { 1: "T2", 2: "T3", 3: "T4", 4: "T5", 5: "T6", 6: "T7", 7: "CN" };
const daysText = (daysOfWeek: string) => daysOfWeek.split(",").map((day) => DAY_LABELS[day] ?? day).join(", ");
const limitsText = (row: { maxVehicles: number | null; maxConcurrent: number | null; maxUses: number | null; usedCount: number }) => [
  row.maxVehicles ? `${row.maxVehicles} xe` : null, row.maxConcurrent ? `${row.maxConcurrent} xe cùng lúc` : null,
  row.maxUses ? `${fmtNumber(row.usedCount)}/${fmtNumber(row.maxUses)} lượt` : row.usedCount ? `${fmtNumber(row.usedCount)} lượt đã dùng` : null,
].filter(Boolean).join(" · ") || "Không giới hạn";

// ───────────── Create ─────────────

function CreateModal({ open, onClose, onCreated, sites }: { open: boolean; onClose: () => void; onCreated: (code: string) => void; sites: CardSite[] }) {
  const [siteId, setSiteId] = useSiteChoice(sites, { required: sites.length === 1 });
  const [subject, setSubject] = useState<SubjectDraft>(emptySubject("RESIDENT"));
  const [draft, setDraft] = useState<EntitlementDraft>(emptyEntitlement("NEW"));
  const [cards, setCards] = useState<CardRow[]>([]);
  const action = useAction();
  const changeSubject = (next: SubjectDraft) => {
    if (next.targetType !== subject.targetType) setDraft((previous) => ({ ...previous, entitlementType: defaultEntitlementType(next.targetType) }));
    setSubject(next);
  };
  const addCard = (card: CardRow) => {
    if (card.status !== "ACTIVE") { action.setError(`Thẻ ${card.cardCode} đang "${card.statusLabel}". Chỉ gắn quyền với thẻ đang sử dụng.`); return; }
    action.setError("");
    setCards((previous) => previous.some((item) => item.id === card.id) ? previous : [...previous, card]);
  };
  const submit = async () => {
    if (!siteId) { action.setError("Chọn bãi xe."); return; }
    const problem = subjectProblem(subject) ?? entitlementProblem(draft);
    if (problem) { action.setError(problem); return; }
    const created = await action.run(() => api<{ entitlementCode: string }>("/cards/entitlements", { body: { lotId: siteId, subject: subjectPayload(subject), data: entitlementData(draft), cardIds: cards.map((card) => card.id) } }));
    if (created) { onCreated(created.entitlementCode); onClose(); setSubject(emptySubject("RESIDENT")); setDraft(emptyEntitlement("NEW")); setCards([]); }
  };
  return <Modal open={open} onClose={onClose} size="lg" title="Cấp quyền gửi xe"
    description="Quyền gửi xe gắn với người, xe hoặc doanh nghiệp. Có thể cấp quyền trước rồi gắn thẻ sau, hoặc dùng biển số (ANPR) làm phương tiện nhận diện."
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Hủy</Button>
      <Button type="button" data-testid="button-create-entitlement" disabled={action.busy} onClick={() => void submit()}>{action.busy ? "Đang lưu…" : "Cấp quyền"}</Button>
    </>}>
    <div className="space-y-3">
      <Field label="Bãi cấp quyền" required><SiteSelect sites={sites} value={siteId} onChange={setSiteId} testId="select-entitlement-site" /></Field>
      <SubjectForm draft={subject} onChange={changeSubject} lotId={siteId} />
      <EntitlementForm draft={draft} onChange={setDraft} lotId={siteId} sites={sites} modes={["NEW"]} />
      <Field label="Thẻ dùng quyền này" hint="Không bắt buộc. Thẻ của chính người hoặc xe này tự được hưởng quyền; chỉ cần gắn khi thẻ thuộc người khác dùng chung quyền.">
        <FindCard onFound={addCard} testId="input-entitlement-card" buttonLabel="Thêm thẻ" />
      </Field>
      {cards.length > 0 && <div className="flex flex-wrap gap-1.5">
        {cards.map((card) => <span key={card.id} className="inline-flex items-center gap-1 rounded-md border bg-emerald-50 px-2 py-1 font-mono text-xs">
          {card.cardCode}<button type="button" aria-label={`Bỏ thẻ ${card.cardCode}`} onClick={() => setCards(cards.filter((item) => item.id !== card.id))}><X className="h-3 w-3" /></button>
        </span>)}
      </div>}
      <Feedback error={action.error} />
    </div>
  </Modal>;
}

// ───────────── Detail ─────────────

function EditForm({ detail, sites, onSaved, onCancel }: { detail: EntitlementDetail; sites: CardSite[]; onSaved: () => void; onCancel: () => void }) {
  const schedule = detail.schedules[0] ?? null;
  const [form, setForm] = useState({
    validTo: detail.validTo ? new Date(detail.validTo).toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }) : "",
    maxVehicles: String(detail.maxVehicles ?? ""), maxConcurrent: String(detail.maxConcurrent ?? ""), maxUses: String(detail.maxUses ?? ""),
    coversParkingFee: detail.coversParkingFee, requirePlateMatch: detail.requirePlateMatch, zone: detail.zone ?? "", notes: detail.notes ?? "",
    accessProfileId: String(detail.accessProfileId ?? ""), extraLotIds: detail.sites.map((site) => site.lotId),
    scheduleEnabled: Boolean(schedule), daysOfWeek: (schedule?.daysOfWeek ?? "1,2,3,4,5").split(","), startTime: schedule?.startTime ?? "06:00", endTime: schedule?.endTime ?? "22:00",
  });
  const profiles = useLoad<{ items: Array<{ id: number; name: string; status: string }> }>(`/cards/access-profiles?lotId=${detail.lotId}`);
  const action = useAction();
  const home = sites.find((site) => site.siteId === detail.lotId);
  const sameOwner = sites.filter((site) => site.siteId !== detail.lotId && (!home || site.partnerId === home.partnerId));
  const save = async () => {
    if (form.scheduleEnabled && !form.daysOfWeek.length) { action.setError("Chọn ít nhất một ngày trong tuần cho khung giờ."); return; }
    const body: Record<string, unknown> = {
      coversParkingFee: form.coversParkingFee, requirePlateMatch: form.requirePlateMatch, zone: form.zone.trim() || null, notes: form.notes.trim() || null,
      accessProfileId: form.accessProfileId ? Number(form.accessProfileId) : null, extraLotIds: form.extraLotIds, maxUses: form.maxUses ? Number(form.maxUses) : null,
      schedule: form.scheduleEnabled ? { daysOfWeek: [...form.daysOfWeek].sort().join(","), startTime: form.startTime, endTime: form.endTime } : null,
    };
    if (form.maxVehicles) body.maxVehicles = Number(form.maxVehicles);
    if (form.maxConcurrent) body.maxConcurrent = Number(form.maxConcurrent);
    if (!detail.ticketId) body.validTo = form.validTo || null;
    const saved = await action.run(() => api<unknown>(`/cards/entitlements/${detail.id}`, { method: "PATCH", body }));
    if (saved !== undefined) onSaved();
  };
  return <div className="space-y-3 rounded-xl border bg-muted/20 p-4" data-testid="form-edit-entitlement">
    <div className="grid gap-3 sm:grid-cols-4">
      <Field label="Hiệu lực đến" hint={detail.ticketId ? "Vé tháng: gia hạn ở màn hình Vé tháng." : "Bỏ trống: không thời hạn."}>
        <TextInput data-testid="input-edit-valid-to" type="date" disabled={Boolean(detail.ticketId)} value={form.validTo} onChange={(event) => setForm({ ...form, validTo: event.target.value })} />
      </Field>
      <Field label="Số xe tối đa"><TextInput type="number" min={1} max={50} value={form.maxVehicles} onChange={(event) => setForm({ ...form, maxVehicles: event.target.value })} /></Field>
      <Field label="Số xe gửi cùng lúc"><TextInput type="number" min={1} max={500} value={form.maxConcurrent} onChange={(event) => setForm({ ...form, maxConcurrent: event.target.value })} /></Field>
      <Field label="Số lượt tối đa" hint="Bỏ trống: không giới hạn."><TextInput type="number" min={1} value={form.maxUses} onChange={(event) => setForm({ ...form, maxUses: event.target.value })} /></Field>
    </div>
    <div className="grid gap-2 sm:grid-cols-2">
      <Check label="Đã bao gồm phí gửi xe (không thu phí lượt khi ra)" checked={form.coversParkingFee} onChange={(coversParkingFee) => setForm({ ...form, coversParkingFee })} />
      <Check label="Bắt buộc biển số ANPR khớp với xe đăng ký" checked={form.requirePlateMatch} onChange={(requirePlateMatch) => setForm({ ...form, requirePlateMatch })} />
    </div>
    <Check label="Giới hạn theo khung giờ" checked={form.scheduleEnabled} onChange={(scheduleEnabled) => setForm({ ...form, scheduleEnabled })} />
    {form.scheduleEnabled && <div className="grid gap-3 sm:grid-cols-3">
      <div className="flex flex-wrap gap-1.5 sm:col-span-3">
        {Object.entries(DAY_LABELS).map(([value, label]) => <button key={value} type="button" aria-pressed={form.daysOfWeek.includes(value)}
          onClick={() => setForm({ ...form, daysOfWeek: form.daysOfWeek.includes(value) ? form.daysOfWeek.filter((day) => day !== value) : [...form.daysOfWeek, value] })}
          className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${form.daysOfWeek.includes(value) ? "border-emerald-600 bg-emerald-600 text-white" : "bg-background"}`}>{label}</button>)}
      </div>
      <Field label="Từ giờ"><TextInput type="time" value={form.startTime} onChange={(event) => setForm({ ...form, startTime: event.target.value })} /></Field>
      <Field label="Đến giờ"><TextInput type="time" value={form.endTime} onChange={(event) => setForm({ ...form, endTime: event.target.value })} /></Field>
    </div>}
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Hồ sơ quyền ra vào"><SelectInput value={form.accessProfileId} onChange={(accessProfileId) => setForm({ ...form, accessProfileId })} placeholder="Không giới hạn làn"
        options={(profiles.data?.items ?? []).filter((profile) => profile.status === "active" || String(profile.id) === form.accessProfileId).map((profile) => ({ value: profile.id, label: profile.name }))} /></Field>
      <Field label="Khu vực / tầng"><TextInput value={form.zone} onChange={(event) => setForm({ ...form, zone: event.target.value })} /></Field>
    </div>
    {sameOwner.length > 0 && <Field label="Áp dụng thêm tại các bãi">
      <div className="flex flex-wrap gap-1.5">
        {sameOwner.map((site) => <button key={site.siteId} type="button" aria-pressed={form.extraLotIds.includes(site.siteId)}
          onClick={() => setForm({ ...form, extraLotIds: form.extraLotIds.includes(site.siteId) ? form.extraLotIds.filter((id) => id !== site.siteId) : [...form.extraLotIds, site.siteId] })}
          className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${form.extraLotIds.includes(site.siteId) ? "border-emerald-600 bg-emerald-600 text-white" : "bg-background"}`}>{site.name}</button>)}
      </div>
    </Field>}
    <Field label="Ghi chú"><TextArea rows={2} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
    <Feedback error={action.error} />
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" onClick={onCancel}>Bỏ qua</Button>
      <Button type="button" data-testid="button-save-entitlement" disabled={action.busy} onClick={() => void save()}>Lưu thay đổi</Button>
    </div>
  </div>;
}

export function EntitlementDetailModal({ id, onClose, onChanged, sites }: { id: number | null; onClose: () => void; onChanged: () => void; sites: CardSite[] }) {
  const { isAdmin } = useCardsRole();
  const detail = useLoad<EntitlementDetail>(id ? `/cards/entitlements/${id}` : null);
  const [editing, setEditing] = useState(false);
  const [plate, setPlate] = useState("");
  const action = useAction(() => { detail.reload(); onChanged(); });
  useEffect(() => { setEditing(false); setPlate(""); }, [id]);
  const data = detail.data;
  const open = data && !["REVOKED", "EXPIRED"].includes(data.status);
  const setStatus = async (status: "ACTIVE" | "SUSPENDED" | "REVOKED") => {
    const label = status === "ACTIVE" ? "kích hoạt lại" : status === "SUSPENDED" ? "tạm ngưng" : "thu hồi";
    const reason = await askText(`Lý do ${label} quyền ${data?.entitlementCode} (tối thiểu 3 ký tự):`);
    if (reason) await action.run(() => api(`/cards/entitlements/${id}/status`, { body: { status, reason } }), `Đã ${label} quyền.`);
  };
  const addPlate = async () => {
    if (plate.trim().length < 5) { action.setError("Nhập biển số đầy đủ."); return; }
    const added = await action.run(() => api<unknown>(`/cards/entitlements/${id}/vehicles`, { body: { plateNumber: plate.trim().toUpperCase() } }), "Đã thêm xe vào quyền.");
    if (added !== undefined) setPlate("");
  };
  return <Modal open={id !== null} onClose={onClose} size="xl" title={data ? `Quyền gửi xe ${data.entitlementCode}` : "Quyền gửi xe"} description={data ? `${data.typeLabel} · ${data.holderDisplay ?? data.targetTypeLabel}` : undefined}>
    <LoadState loading={detail.loading && !data} error={detail.error} onRetry={detail.reload} />
    {data && <div className="space-y-4" data-testid="entitlement-detail">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <dl className="grid flex-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">Trạng thái</dt><dd><StatusBadge status={data.status} label={data.statusLabel} testId="status-entitlement-detail" />{data.statusReason && <span className="ml-2 text-xs text-muted-foreground">{data.statusReason}</span>}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Đối tượng</dt><dd className="font-medium">{data.holderDisplay ?? "—"} <span className="text-xs font-normal text-muted-foreground">({data.targetTypeLabel})</span></dd></div>
          <div><dt className="text-xs text-muted-foreground">Hiệu lực</dt><dd>{fmtDate(data.validFrom)} đến {data.validTo ? fmtDate(data.validTo) : "không thời hạn"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Bãi áp dụng</dt><dd>{[data.lotName, ...data.sites.map((site) => site.lotName)].join(", ")}{data.zone ? ` · khu ${data.zone}` : ""}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Giới hạn</dt><dd>{limitsText(data)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Điều kiện</dt><dd>{[data.coversParkingFee ? "Đã gồm phí gửi xe" : "Vẫn tính phí lượt", data.requirePlateMatch ? "Bắt buộc khớp biển số" : null, data.accessProfile ? `Hồ sơ: ${data.accessProfile.name}` : null].filter(Boolean).join(" · ")}</dd></div>
        </dl>
        {isAdmin && open && <div className="flex flex-wrap gap-1.5">
          {!editing && <Button type="button" size="sm" variant="outline" data-testid="button-edit-entitlement" onClick={() => setEditing(true)}>Sửa</Button>}
          {data.status === "ACTIVE" && <Button type="button" size="sm" variant="outline" data-testid="button-suspend-entitlement" disabled={action.busy} onClick={() => void setStatus("SUSPENDED")}>Tạm ngưng</Button>}
          {data.status === "SUSPENDED" && <Button type="button" size="sm" data-testid="button-resume-entitlement" disabled={action.busy} onClick={() => void setStatus("ACTIVE")}>Kích hoạt lại</Button>}
          <Button type="button" size="sm" variant="destructive" data-testid="button-revoke-entitlement" disabled={action.busy} onClick={() => void setStatus("REVOKED")}>Thu hồi quyền</Button>
        </div>}
      </div>
      {data.pass && <Hint>Quyền này chính là vé tháng <strong className="font-mono">{data.pass.ticketNumber}</strong>{data.pass.plateNumber ? ` (${data.pass.plateNumber})` : ""}. Thời hạn, gia hạn và thanh toán do phân hệ Vé tháng quản lý; ở đây chỉ quản lý thẻ và xe được dùng quyền.</Hint>}
      {data.notes && <p className="text-sm text-muted-foreground">Ghi chú: {data.notes}</p>}
      <Feedback error={action.error} notice={action.notice} />
      {editing && <EditForm detail={data} sites={sites} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); action.setNotice("Đã lưu thay đổi của quyền."); detail.reload(); onChanged(); }} />}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Xe được phép" description="Biển số được dùng quyền này. Tại làn có ANPR, biển số đọc được phải nằm trong danh sách khi quyền yêu cầu khớp biển số.">
          <ul className="space-y-1.5 text-sm" data-testid="list-entitlement-vehicles">
            {data.vehicles.map((vehicle) => <li key={vehicle.id} className="flex items-center justify-between gap-2">
              <span><strong className="font-mono">{vehicle.plateNumber}</strong>{vehicle.vehicleType && <span className="ml-2 text-xs text-muted-foreground">{VEHICLE_TYPE_LABELS[vehicle.vehicleType] ?? vehicle.vehicleType}</span>}
                {vehicle.status !== "ACTIVE" && <span className="ml-2 text-xs text-muted-foreground">đã gỡ {fmtDate(vehicle.removedAt)}</span>}</span>
              {isAdmin && open && vehicle.status === "ACTIVE" && <Button type="button" size="sm" variant="ghost" disabled={action.busy}
                onClick={() => void action.run(() => api(`/cards/entitlements/${id}/vehicles/${vehicle.id}`, { method: "DELETE" }), `Đã gỡ xe ${vehicle.plateNumber}.`)}>Gỡ</Button>}
            </li>)}
            {!data.vehicles.length && <li className="text-muted-foreground">Chưa khai báo xe nào.</li>}
          </ul>
          {isAdmin && open && <form className="mt-3 flex gap-2" onSubmit={(event) => { event.preventDefault(); void addPlate(); }}>
            <TextInput data-testid="input-add-plate" value={plate} onChange={(event) => setPlate(event.target.value.toUpperCase())} placeholder="Biển số, VD: 30A-123.45" />
            <Button type="submit" variant="outline" disabled={action.busy}>Thêm xe</Button>
          </form>}
        </Panel>
        <Panel title="Thẻ liên kết" description="Thẻ gắn trực tiếp với quyền. Thẻ của chính người hoặc xe này vẫn được hưởng quyền dù không gắn ở đây.">
          <ul className="space-y-1.5 text-sm" data-testid="list-entitlement-cards">
            {data.cards.map((card) => <li key={card.id} className="flex items-center justify-between gap-2">
              <span className="flex flex-wrap items-center gap-2"><CardLink id={card.cardId} code={card.cardCode} /><StatusBadge status={card.cardStatus} label={card.cardStatusLabel} />
                {card.status !== "ACTIVE" && <span className="text-xs text-muted-foreground">đã gỡ {fmtDate(card.unlinkedAt)}</span>}</span>
              {isAdmin && open && card.status === "ACTIVE" && <Button type="button" size="sm" variant="ghost" disabled={action.busy}
                onClick={() => void action.run(() => api(`/cards/entitlements/${id}/cards/${card.cardId}`, { method: "DELETE" }), `Đã gỡ thẻ ${card.cardCode} khỏi quyền.`)}>Gỡ</Button>}
            </li>)}
            {!data.cards.length && <li className="text-muted-foreground">Chưa gắn thẻ nào.</li>}
          </ul>
          {isAdmin && open && <div className="mt-3"><FindCard testId="input-link-card" buttonLabel="Gắn thẻ"
            onFound={(card) => void action.run(() => api(`/cards/entitlements/${id}/cards`, { body: { cardId: card.id } }), `Đã gắn thẻ ${card.cardCode} vào quyền.`)} /></div>}
        </Panel>
      </div>

      {data.schedules.length > 0 && <Panel title="Khung giờ được phép">
        <ul className="text-sm">{data.schedules.map((schedule) => <li key={schedule.id}>{daysText(schedule.daysOfWeek)}: {schedule.startTime} đến {schedule.endTime}</li>)}</ul>
      </Panel>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Lịch sử thay đổi">
          <ul className="max-h-64 space-y-2 overflow-y-auto text-sm">
            {data.history.map((entry) => <li key={entry.id} className="border-b pb-1.5 last:border-0">
              <p><strong>{HISTORY_LABELS[entry.action] ?? entry.action}</strong> <span className="text-xs text-muted-foreground">{fmtDateTime(entry.createdAt)}</span></p>
              {entry.reason && <p className="text-xs text-muted-foreground">Lý do: {entry.reason}</p>}
            </li>)}
            {!data.history.length && <li className="text-muted-foreground">Chưa có thay đổi nào.</li>}
          </ul>
        </Panel>
        <Panel title="Lượt sử dụng gần đây">
          <ul className="max-h-64 space-y-1.5 overflow-y-auto text-sm">
            {data.usage.map((use) => <li key={use.id} className="flex justify-between gap-2">
              <span>{use.direction === "ENTRY" ? "Vào" : use.direction === "EXIT" ? "Ra" : use.direction}{use.plateNumber ? ` · ${use.plateNumber}` : ""}</span>
              <span className="text-xs text-muted-foreground">{fmtDateTime(use.usedAt)}</span>
            </li>)}
            {!data.usage.length && <li className="text-muted-foreground">Chưa có lượt nào dùng quyền này.</li>}
          </ul>
        </Panel>
      </div>
    </div>}
  </Modal>;
}

// ───────────── List ─────────────

function ListTab({ sites, bySite }: { sites: CardSite[]; bySite: boolean }) {
  const { isAdmin } = useCardsRole();
  const [siteId, setSiteId] = useSiteChoice(sites, { required: bySite });
  const [filters, setFilters] = useState({ status: "ACTIVE", type: "", expiringDays: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const ready = !bySite || siteId !== null;
  const list = useLoad<EntitlementList>(ready ? `/cards/entitlements${qs({ ...query, lotId: siteId, page, pageSize: 25 })}` : null);
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  const site = sites.find((item) => item.siteId === siteId) ?? null;
  return <div className="space-y-4">
    {bySite && <Hint>Các quyền gửi xe có hiệu lực tại một bãi: gồm quyền do chính bãi cấp và quyền do bãi khác của cùng đối tác cấp nhưng được mở rộng sang bãi này (chỉ xem).</Hint>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
        {(bySite || sites.length > 1) && <div className="w-60"><SiteSelect sites={sites} value={siteId} onChange={(next) => { setSiteId(next); setPage(1); }} allowAll={!bySite} testId="select-entitlement-filter-site" /></div>}
        <div className="w-44"><SelectInput testId="select-entitlement-status" ariaLabel="Trạng thái quyền" value={filters.status} onChange={(status) => apply({ status })} options={[{ value: "ALL", label: "Mọi trạng thái" }, ...labelsToOptions(list.data?.statusLabels)]} /></div>
        <div className="w-44"><SelectInput ariaLabel="Loại quyền" value={filters.type} onChange={(type) => apply({ type })} placeholder="Mọi loại quyền" options={labelsToOptions(list.data?.typeLabels ?? ENTITLEMENT_TYPE_LABELS)} /></div>
        <div className="w-44"><SelectInput ariaLabel="Sắp hết hạn" value={filters.expiringDays} onChange={(expiringDays) => apply({ expiringDays })} placeholder="Mọi thời hạn"
          options={[{ value: "7", label: "Hết hạn trong 7 ngày" }, { value: "30", label: "Hết hạn trong 30 ngày" }]} /></div>
        <TextInput className="w-60" data-testid="input-entitlement-filter" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã quyền, tên, SĐT, biển số" />
        <Button type="submit" variant="outline">Tìm</Button>
      </form>
      {isAdmin && !bySite && <Button type="button" data-testid="button-new-entitlement" onClick={() => setCreating(true)}>Cấp quyền gửi xe</Button>}
    </div>
    {!bySite && list.data && <div className="flex flex-wrap gap-2 text-xs" data-testid="entitlement-plan-chips" aria-label="Gói quyền gửi xe">
      <button type="button" onClick={() => apply({ type: "" })} className={`rounded-full border px-2.5 py-1 ${!filters.type ? "border-emerald-600 bg-emerald-50 font-semibold" : "bg-card"}`}>
        Mọi gói: <strong>{fmtNumber(Object.values(list.data.byType ?? {}).reduce((sum, value) => sum + value, 0))}</strong>
      </button>
      {Object.entries(list.data.typeLabels).map(([key, label]) => <button key={key} type="button" data-testid={`chip-plan-${key}`} onClick={() => apply({ type: filters.type === key ? "" : key })}
        className={`rounded-full border px-2.5 py-1 ${filters.type === key ? "border-emerald-600 bg-emerald-50 font-semibold" : "bg-card"} ${list.data?.byType?.[key] ? "" : "text-muted-foreground"}`}>
        {label}: <strong>{fmtNumber(list.data?.byType?.[key] ?? 0)}</strong>
      </button>)}
    </div>}
    <Feedback error={list.error} notice={notice} />
    {ready
      ? <DataTable testId="table-entitlements" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1240} empty="Không có quyền gửi xe nào trong bộ lọc này." columns={[
        { header: "Mã quyền", cell: (row) => <div><p className="font-mono text-xs font-semibold">{row.entitlementCode}</p><p className="text-[11px] text-muted-foreground">{row.typeLabel}{row.ticketNumber ? ` · ${row.ticketNumber}` : ""}</p></div> },
        { header: "Người, xe hoặc đơn vị", cell: (row) => <span className="font-medium">{row.holderDisplay ?? "—"}</span> },
        { header: bySite ? "Bãi cấp" : "Bãi áp dụng", cell: (row) => <div><p>{row.lotName}{bySite && site && row.siteId !== site.siteId ? " (bãi khác cấp)" : ""}</p>
          {row.extraSiteNames.length > 0 && <p className="text-[11px] text-muted-foreground">Áp dụng thêm: {row.extraSiteNames.join(", ")}</p>}{row.zone && <p className="text-[11px] text-muted-foreground">Khu {row.zone}</p>}</div> },
        { header: "Hiệu lực", cell: (row) => <span className="text-xs">{fmtDate(row.validFrom)} đến {row.validTo ? fmtDate(row.validTo) : "không thời hạn"}</span> },
        { header: "Giới hạn", cell: (row) => <div className="text-xs"><p>{limitsText(row)}</p><p className="text-muted-foreground">{[row.coversParkingFee ? "Gồm phí gửi xe" : "Tính phí lượt", row.requirePlateMatch ? "Khớp biển số" : null].filter(Boolean).join(" · ")}</p></div> },
        { header: "Xe / thẻ", cell: (row) => <div className="max-w-[220px] text-xs"><p className="break-words font-mono">{row.plates.join(", ") || "—"}</p><p className="break-words font-mono text-muted-foreground">{row.cardCodes.join(", ")}</p></div> },
        { header: "Trạng thái", cell: (row) => <StatusBadge status={row.status} label={row.statusLabel} testId={`status-entitlement-${row.id}`} /> },
        { header: "", className: "text-right", cell: (row) => row.viewable ? <Button type="button" size="sm" variant="outline" data-testid={`button-open-entitlement-${row.id}`} onClick={() => setDetailId(row.id)}>Chi tiết</Button> : <span className="text-[11px] text-muted-foreground">Chỉ xem</span> },
      ]} />
      : <Hint>Chọn bãi xe để xem các quyền gửi xe có hiệu lực tại bãi đó.</Hint>}
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
    <CreateModal open={creating} onClose={() => setCreating(false)} sites={sites} onCreated={(code) => { setNotice(`Đã cấp quyền gửi xe ${code}.`); list.reload(); }} />
    <EntitlementDetailModal id={detailId} onClose={() => setDetailId(null)} onChanged={list.reload} sites={sites} />
  </div>;
}

function HistoryTab() {
  const [page, setPage] = useState(1);
  const list = useLoad<{ items: AuditRow[]; total: number }>(`/cards/audit${qs({ entityType: "parking_entitlement", page, pageSize: 30 })}`);
  return <div className="space-y-3">
    <Hint>Mọi thay đổi của quyền gửi xe: cấp, sửa, tạm ngưng, thu hồi, gắn và gỡ thẻ. Lịch sử của từng quyền nằm trong phần chi tiết của quyền đó.</Hint>
    <LoadState loading={false} error={list.error} onRetry={list.reload} />
    <AuditTable rows={list.data?.items ?? []} loading={list.loading} testId="table-entitlement-history" empty="Chưa có thay đổi nào của quyền gửi xe." />
    <Pager page={page} pageSize={30} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

export default function CardEntitlementsPage() {
  const { isAdmin } = useCardsRole();
  const { sites } = useSites();
  const [tab, setTab] = useQueryParam("tab", "list");
  // Same order as the Access Entitlements folder of the menu: plans, rules, site access, history.
  const tabs = [{ key: "list", label: "Gói quyền gửi xe" }, { key: "rules", label: "Quy tắc ra vào" }, { key: "sites", label: "Quyền theo bãi" }, ...(isAdmin ? [{ key: "history", label: "Lịch sử thay đổi" }] : [])];
  return <Page testId="page-cards-entitlements" title="Quyền gửi xe và ra vào"
    description={'Quyền quyết định barrier có mở hay không: loại quyền, thời hạn, bãi và làn được dùng, khung giờ, số xe và biển số được phép. "Thẻ tháng" là một vé tháng được liên kết với thẻ, không phải một loại thẻ.'}>
    <Tabs tabs={tabs} value={tab} onChange={setTab} />
    {tab === "list" && <ListTab key="list" sites={sites} bySite={false} />}
    {tab === "sites" && <ListTab key="sites" sites={sites} bySite />}
    {tab === "rules" && <ProfilesTab sites={sites} />}
    {tab === "history" && isAdmin && <HistoryTab />}
  </Page>;
}
