import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import {
  api, Check, ENTITLEMENT_TYPE_LABELS, Field, Hint, SelectInput, TARGET_TYPE_LABELS, TextArea, TextInput, VEHICLE_TYPE_LABELS,
  addDays, todayVn, useLoad, type CardSite,
} from "./shared";

/**
 * The "who receives the card" and "which parking right" parts of the issue, assign and entitlement forms.
 * Fields change with the target type. Existing customers, vehicles, organisations, staff and monthly passes
 * are searched and reused by id; a customer or vehicle record is only created when none exists yet.
 */
export type Picked = { id: number; label: string; detail?: string | null };
export type SubjectDraft = {
  targetType: string;
  picked: Picked | null;
  holderName: string; holderPhone: string; holderEmail: string;
  apartmentCode: string; employeeCode: string;
  employer: Picked | null;
  plateNumber: string; vehicleType: string;
};
export const emptySubject = (targetType = "CUSTOMER"): SubjectDraft => ({
  targetType, picked: null, holderName: "", holderPhone: "", holderEmail: "", apartmentCode: "", employeeCode: "", employer: null, plateNumber: "", vehicleType: "motorbike",
});
const PERSON = ["CUSTOMER", "RESIDENT", "EMPLOYEE", "VISITOR"];
export const isPersonTarget = (targetType: string) => PERSON.includes(targetType);

export function subjectPayload(draft: SubjectDraft) {
  const payload: Record<string, unknown> = { targetType: draft.targetType };
  const plate = draft.plateNumber.trim();
  if (isPersonTarget(draft.targetType)) {
    if (draft.picked) payload.customerId = draft.picked.id;
    else {
      payload.holderName = draft.holderName.trim();
      if (draft.holderPhone.trim()) payload.holderPhone = draft.holderPhone.trim();
      if (draft.holderEmail.trim()) payload.holderEmail = draft.holderEmail.trim();
    }
    if (draft.targetType === "RESIDENT") payload.apartmentCode = draft.apartmentCode.trim();
    if (draft.targetType === "EMPLOYEE") {
      if (draft.employeeCode.trim()) payload.employeeCode = draft.employeeCode.trim();
      if (draft.employer) payload.employerOrganizationId = draft.employer.id;
    }
    if (plate) { payload.plateNumber = plate; payload.vehicleType = draft.vehicleType; }
  } else if (draft.targetType === "VEHICLE") {
    if (draft.picked) payload.vehicleId = draft.picked.id;
    else {
      payload.plateNumber = plate; payload.vehicleType = draft.vehicleType;
      if (draft.holderName.trim()) payload.holderName = draft.holderName.trim();
      if (draft.holderPhone.trim()) payload.holderPhone = draft.holderPhone.trim();
    }
  } else if (draft.targetType === "BUSINESS") {
    if (draft.picked) payload.organizationId = draft.picked.id;
    if (plate) { payload.plateNumber = plate; payload.vehicleType = draft.vehicleType; }
  } else if (draft.picked) {
    payload.staffId = draft.picked.id;
  }
  return payload;
}

/** A message when the subject is not complete yet, otherwise null. */
export function subjectProblem(draft: SubjectDraft): string | null {
  if (isPersonTarget(draft.targetType)) {
    if (!draft.picked && draft.holderName.trim().length < 2) return "Chọn khách hàng có sẵn hoặc nhập họ tên người sử dụng thẻ.";
    if (!draft.picked && draft.targetType !== "VISITOR" && draft.holderPhone.trim().length < 8) return "Nhập số điện thoại của người sử dụng thẻ.";
    if (draft.targetType === "RESIDENT" && !draft.apartmentCode.trim()) return "Thẻ cư dân cần mã căn hộ.";
    if (draft.targetType === "EMPLOYEE" && !draft.employeeCode.trim() && !draft.employer) return "Thẻ nhân viên cần mã nhân viên hoặc doanh nghiệp chủ quản.";
    return null;
  }
  if (draft.targetType === "VEHICLE") return draft.picked || draft.plateNumber.trim().length >= 5 ? null : "Chọn xe có sẵn hoặc nhập biển số.";
  if (draft.targetType === "BUSINESS") return draft.picked ? null : "Chọn doanh nghiệp.";
  return draft.picked ? null : "Chọn nhân sự bãi.";
}

function SubjectSearch({ type, lotId, placeholder, onPick, testId, minLength = 2 }: {
  type: string; lotId: number | null; placeholder: string; onPick: (item: Picked & Record<string, unknown>) => void; testId?: string; minLength?: number;
}) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Array<Picked & Record<string, unknown>>>([]);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  useEffect(() => {
    const term = q.trim();
    if (term.length < minLength) { setItems([]); setState("idle"); return; }
    let active = true;
    setState("loading");
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ type, q: term });
      if (lotId) params.set("lotId", String(lotId));
      api<{ items: Array<Picked & Record<string, unknown>> }>(`/cards/subjects/search?${params}`)
        .then((body) => { if (active) { setItems(body.items); setState("done"); } })
        .catch(() => { if (active) { setItems([]); setState("error"); } });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [q, type, lotId, minLength]);
  return <div className="space-y-1">
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
      <TextInput data-testid={testId} value={q} onChange={(event) => setQ(event.target.value)} placeholder={placeholder} className="pl-8" />
    </div>
    {state === "loading" && <p className="text-xs text-muted-foreground">Đang tìm…</p>}
    {state === "error" && <p className="text-xs text-destructive">Không tìm được, thử lại.</p>}
    {state === "done" && !items.length && <p className="text-xs text-muted-foreground">Không có kết quả phù hợp.</p>}
    {items.length > 0 && <ul className="max-h-44 overflow-y-auto rounded-md border bg-background text-sm">
      {items.map((item) => <li key={item.id}>
        <button type="button" disabled={Boolean(item.blocked)} onClick={() => { onPick(item); setQ(""); setItems([]); setState("idle"); }}
          className="flex w-full items-baseline justify-between gap-3 px-3 py-1.5 text-left hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">
          <span className="font-medium">{item.label}</span>
          <span className="truncate text-xs text-muted-foreground">{item.detail}</span>
        </button>
      </li>)}
    </ul>}
  </div>;
}

function PickedChip({ picked, onClear, testId }: { picked: Picked; onClear: () => void; testId?: string }) {
  return <div data-testid={testId} className="flex items-center justify-between gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm">
    <span><span className="font-semibold">{picked.label}</span>{picked.detail && <span className="ml-2 text-xs text-muted-foreground">{picked.detail}</span>}</span>
    <button type="button" aria-label="Bỏ chọn" onClick={onClear} className="rounded p-1 hover:bg-emerald-100"><X className="h-3.5 w-3.5" /></button>
  </div>;
}

const TARGET_HINT: Record<string, string> = {
  CUSTOMER: "Thẻ theo người: người này có thể đi nhiều xe, xe được phép khai ở phần quyền gửi xe.",
  RESIDENT: "Cư dân: cần mã căn hộ. Số xe được phép do quyền cư dân giới hạn.",
  EMPLOYEE: "Nhân viên của doanh nghiệp thuê chỗ: cần mã nhân viên hoặc doanh nghiệp chủ quản. Khi nghỉ việc, thu hồi thẻ để đóng quyền.",
  VISITOR: "Khách vãng lai: nên cấp thẻ có thời hạn ngắn và thu hồi khi khách về.",
  VEHICLE: "Thẻ theo xe: thẻ đi cùng một biển số. Xe trong danh sách cấm không được cấp thẻ.",
  BUSINESS: "Thẻ doanh nghiệp: gán cho doanh nghiệp không có nghĩa mọi nhân viên được dùng; mỗi nhân viên nên có thẻ riêng.",
  STAFF: "Thẻ quản lý cho nhân sự của bãi (hồ sơ nhân sự có sẵn).",
};

export function SubjectForm({ draft, onChange, lotId, allowedTypes }: {
  draft: SubjectDraft; onChange: (draft: SubjectDraft) => void; lotId: number | null; allowedTypes?: string[];
}) {
  const types = (allowedTypes?.length ? allowedTypes : Object.keys(TARGET_TYPE_LABELS)).filter((type) => TARGET_TYPE_LABELS[type]);
  const set = (patch: Partial<SubjectDraft>) => onChange({ ...draft, ...patch });
  const person = isPersonTarget(draft.targetType);
  const vehicleFields = <div className="grid gap-3 sm:grid-cols-2">
    <Field label={draft.targetType === "VEHICLE" ? "Biển số" : "Biển số xe liên quan"} required={draft.targetType === "VEHICLE"}
      hint={draft.targetType === "VEHICLE" ? undefined : "Bỏ trống nếu chưa có xe. Xe chưa có hồ sơ sẽ được tạo trong danh mục xe dùng chung."}>
      <TextInput data-testid="input-subject-plate" value={draft.plateNumber} onChange={(event) => set({ plateNumber: event.target.value.toUpperCase() })} placeholder="VD: 30A-123.45" />
    </Field>
    <Field label="Loại xe">
      <SelectInput value={draft.vehicleType} onChange={(vehicleType) => set({ vehicleType })} options={Object.entries(VEHICLE_TYPE_LABELS).map(([value, label]) => ({ value, label }))} />
    </Field>
  </div>;

  return <div className="space-y-3">
    <Field label="Đối tượng được cấp" required>
      <SelectInput testId="select-target-type" value={draft.targetType} onChange={(targetType) => onChange({ ...emptySubject(targetType), vehicleType: draft.vehicleType })}
        options={types.map((type) => ({ value: type, label: TARGET_TYPE_LABELS[type] }))} />
    </Field>
    <Hint>{TARGET_HINT[draft.targetType]}</Hint>

    {person && <>
      {draft.picked
        ? <PickedChip testId="chip-subject" picked={draft.picked} onClear={() => set({ picked: null })} />
        : <>
          <Field label="Tìm khách hàng có sẵn" hint="Theo tên, số điện thoại hoặc email. Không thấy thì nhập thông tin bên dưới để tạo hồ sơ mới.">
            <SubjectSearch testId="input-subject-search" type={draft.targetType} lotId={lotId} placeholder="Nhập ít nhất 2 ký tự" onPick={(item) => set({ picked: { id: item.id, label: item.label, detail: item.detail } })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Họ tên" required><TextInput data-testid="input-holder-name" value={draft.holderName} onChange={(event) => set({ holderName: event.target.value })} /></Field>
            <Field label="Số điện thoại" required={draft.targetType !== "VISITOR"}><TextInput data-testid="input-holder-phone" value={draft.holderPhone} onChange={(event) => set({ holderPhone: event.target.value })} inputMode="tel" /></Field>
            <Field label="Email"><TextInput value={draft.holderEmail} onChange={(event) => set({ holderEmail: event.target.value })} type="email" /></Field>
          </div>
        </>}
      {draft.targetType === "RESIDENT" && <Field label="Mã căn hộ" required><TextInput data-testid="input-apartment" value={draft.apartmentCode} onChange={(event) => set({ apartmentCode: event.target.value })} placeholder="VD: A-1205" /></Field>}
      {draft.targetType === "EMPLOYEE" && <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Mã nhân viên"><TextInput data-testid="input-employee-code" value={draft.employeeCode} onChange={(event) => set({ employeeCode: event.target.value })} /></Field>
        <Field label="Doanh nghiệp chủ quản">
          {draft.employer
            ? <PickedChip picked={draft.employer} onClear={() => set({ employer: null })} />
            : <SubjectSearch type="BUSINESS" lotId={lotId} placeholder="Tên, mã hoặc mã số thuế" onPick={(item) => set({ employer: { id: item.id, label: item.label, detail: item.detail } })} />}
        </Field>
      </div>}
      {vehicleFields}
    </>}

    {draft.targetType === "VEHICLE" && <>
      {draft.picked
        ? <PickedChip testId="chip-subject" picked={draft.picked} onClear={() => set({ picked: null })} />
        : <>
          <Field label="Tìm xe có sẵn" hint="Theo biển số. Không thấy thì nhập biển số bên dưới để đăng ký xe mới.">
            <SubjectSearch testId="input-subject-search" type="VEHICLE" lotId={lotId} placeholder="Nhập ít nhất 2 ký tự của biển số" onPick={(item) => set({ picked: { id: item.id, label: item.label, detail: item.detail } })} />
          </Field>
          {vehicleFields}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tên chủ xe"><TextInput value={draft.holderName} onChange={(event) => set({ holderName: event.target.value })} /></Field>
            <Field label="Số điện thoại chủ xe"><TextInput value={draft.holderPhone} onChange={(event) => set({ holderPhone: event.target.value })} inputMode="tel" /></Field>
          </div>
        </>}
    </>}

    {draft.targetType === "BUSINESS" && <>
      {draft.picked
        ? <PickedChip testId="chip-subject" picked={draft.picked} onClear={() => set({ picked: null })} />
        : <Field label="Doanh nghiệp" required hint="Doanh nghiệp phải có hồ sơ đang hoạt động trong phân hệ Tổ chức.">
          <SubjectSearch testId="input-subject-search" type="BUSINESS" lotId={lotId} placeholder="Tên, mã hoặc mã số thuế" onPick={(item) => set({ picked: { id: item.id, label: item.label, detail: item.detail } })} />
        </Field>}
      {vehicleFields}
    </>}

    {draft.targetType === "STAFF" && (draft.picked
      ? <PickedChip testId="chip-subject" picked={draft.picked} onClear={() => set({ picked: null })} />
      : <Field label="Nhân sự bãi" required hint={lotId ? "Danh sách nhân sự đang hoạt động của bãi đã chọn." : "Chọn bãi trước để lọc nhân sự."}>
        <SubjectSearch testId="input-subject-search" type="STAFF" lotId={lotId} minLength={0} placeholder="Tên hoặc mã nhân sự (để trống để xem tất cả)" onPick={(item) => set({ picked: { id: item.id, label: item.label, detail: item.detail } })} />
      </Field>)}
  </div>;
}

// ───────────── Parking entitlement ─────────────

export type EntitlementDraft = {
  mode: "NONE" | "NEW" | "PASS" | "EXISTING";
  entitlementType: string; validFrom: string; validTo: string;
  coversParkingFee: boolean; requirePlateMatch: boolean;
  plates: string; maxVehicles: string; maxConcurrent: string; maxUses: string;
  scheduleEnabled: boolean; daysOfWeek: string[]; startTime: string; endTime: string;
  accessProfileId: string; extraLotIds: number[]; zone: string; notes: string;
  pass: Picked | null; existing: Picked | null;
};
export const emptyEntitlement = (mode: EntitlementDraft["mode"] = "NONE"): EntitlementDraft => ({
  mode, entitlementType: "RESIDENT", validFrom: todayVn(), validTo: addDays(todayVn(), 365), coversParkingFee: true, requirePlateMatch: false,
  plates: "", maxVehicles: "1", maxConcurrent: "1", maxUses: "", scheduleEnabled: false, daysOfWeek: ["1", "2", "3", "4", "5"], startTime: "06:00", endTime: "22:00",
  accessProfileId: "", extraLotIds: [], zone: "", notes: "", pass: null, existing: null,
});
const DEFAULT_ENTITLEMENT_BY_TARGET: Record<string, string> = {
  CUSTOMER: "CONTRACT", RESIDENT: "RESIDENT", EMPLOYEE: "EMPLOYEE", VISITOR: "VISITOR", VEHICLE: "CONTRACT", BUSINESS: "CORPORATE", STAFF: "FREE",
};
export const defaultEntitlementType = (targetType: string) => DEFAULT_ENTITLEMENT_BY_TARGET[targetType] ?? "CONTRACT";
const NEW_TYPES = ["RESIDENT", "EMPLOYEE", "CORPORATE", "VIP", "VISITOR", "FREE", "CONTRACT", "SINGLE_USE"];
const DAYS = [["1", "T2"], ["2", "T3"], ["3", "T4"], ["4", "T5"], ["5", "T6"], ["6", "T7"], ["7", "CN"]];

export function entitlementData(draft: EntitlementDraft) {
  const data: Record<string, unknown> = { entitlementType: draft.entitlementType, coversParkingFee: draft.coversParkingFee, requirePlateMatch: draft.requirePlateMatch };
  if (draft.validFrom) data.validFrom = draft.validFrom;
  if (draft.validTo) data.validTo = draft.validTo;
  const plates = draft.plates.split(/[,;\n]/).map((plate) => plate.trim().toUpperCase()).filter(Boolean);
  if (plates.length) data.plates = plates;
  for (const key of ["maxVehicles", "maxConcurrent", "maxUses"] as const) if (draft[key].trim()) data[key] = Number(draft[key]);
  if (draft.scheduleEnabled && draft.daysOfWeek.length) data.schedule = { daysOfWeek: [...draft.daysOfWeek].sort().join(","), startTime: draft.startTime, endTime: draft.endTime };
  if (draft.accessProfileId) data.accessProfileId = Number(draft.accessProfileId);
  if (draft.extraLotIds.length) data.extraLotIds = draft.extraLotIds;
  if (draft.zone.trim()) data.zone = draft.zone.trim();
  if (draft.notes.trim()) data.notes = draft.notes.trim();
  return data;
}
export function entitlementPayload(draft: EntitlementDraft) {
  if (draft.mode === "NEW") return { mode: "NEW", data: entitlementData(draft) };
  if (draft.mode === "PASS" && draft.pass) return { mode: "PASS", ticketId: draft.pass.id };
  if (draft.mode === "EXISTING" && draft.existing) return { mode: "EXISTING", entitlementId: draft.existing.id };
  return { mode: "NONE" };
}
export function entitlementProblem(draft: EntitlementDraft): string | null {
  if (draft.mode === "PASS" && !draft.pass) return "Chọn vé tháng cần liên kết.";
  if (draft.mode === "EXISTING" && !draft.existing) return "Chọn quyền gửi xe có sẵn.";
  if (draft.mode === "NEW") {
    if (draft.validFrom && draft.validTo && draft.validTo < draft.validFrom) return "Ngày kết thúc quyền phải sau ngày bắt đầu.";
    if (draft.scheduleEnabled && !draft.daysOfWeek.length) return "Chọn ít nhất một ngày trong tuần cho khung giờ.";
  }
  return null;
}

function ExistingEntitlementSearch({ lotId, onPick }: { lotId: number | null; onPick: (item: Picked) => void }) {
  const [q, setQ] = useState("");
  const term = q.trim();
  const { data, loading } = useLoad<{ items: Array<{ id: number; entitlementCode: string; typeLabel: string; holderDisplay: string | null; statusLabel: string }> }>(
    term.length >= 2 ? `/cards/entitlements?status=ACTIVE&q=${encodeURIComponent(term)}${lotId ? `&lotId=${lotId}` : ""}` : null);
  return <div className="space-y-1">
    <TextInput data-testid="input-entitlement-search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Mã quyền, tên người dùng hoặc biển số" />
    {loading && <p className="text-xs text-muted-foreground">Đang tìm…</p>}
    {term.length >= 2 && !loading && !data?.items.length && <p className="text-xs text-muted-foreground">Không có quyền đang hiệu lực phù hợp.</p>}
    {Boolean(data?.items.length) && <ul className="max-h-44 overflow-y-auto rounded-md border bg-background text-sm">
      {data!.items.map((item) => <li key={item.id}><button type="button" className="flex w-full justify-between gap-3 px-3 py-1.5 text-left hover:bg-muted"
        onClick={() => { onPick({ id: item.id, label: `${item.entitlementCode} · ${item.typeLabel}`, detail: item.holderDisplay }); setQ(""); }}>
        <span className="font-medium">{item.entitlementCode} · {item.typeLabel}</span><span className="text-xs text-muted-foreground">{item.holderDisplay}</span>
      </button></li>)}
    </ul>}
  </div>;
}

export function EntitlementForm({ draft, onChange, lotId, sites, modes = ["NONE", "NEW", "PASS", "EXISTING"] }: {
  draft: EntitlementDraft; onChange: (draft: EntitlementDraft) => void; lotId: number | null; sites: CardSite[]; modes?: Array<EntitlementDraft["mode"]>;
}) {
  const set = (patch: Partial<EntitlementDraft>) => onChange({ ...draft, ...patch });
  const profiles = useLoad<{ items: Array<{ id: number; name: string; status: string }> }>(draft.mode === "NEW" && lotId ? `/cards/access-profiles?lotId=${lotId}` : null);
  const site = sites.find((item) => item.siteId === lotId);
  const sameOwner = sites.filter((item) => item.siteId !== lotId && (!site || item.partnerId === site.partnerId));
  const modeLabels: Record<string, string> = {
    NONE: "Chưa cấp quyền (thẻ được nhận diện nhưng chưa mở barrier)", NEW: "Tạo quyền mới (cư dân, nhân viên, doanh nghiệp, VIP, khách…)",
    PASS: "Liên kết vé tháng/quý/năm có sẵn", EXISTING: "Dùng chung một quyền gửi xe đang có",
  };
  return <div className="space-y-3">
    <Field label="Quyền gửi xe" required>
      <SelectInput testId="select-entitlement-mode" value={draft.mode} onChange={(mode) => set({ mode: mode as EntitlementDraft["mode"] })} options={modes.map((mode) => ({ value: mode, label: modeLabels[mode] }))} />
    </Field>
    {draft.mode === "NONE" && <Hint tone="warn">Thẻ vật lý không tự có quyền gửi xe. Thẻ chưa có quyền sẽ bị từ chối tại cổng với lý do "Không có quyền gửi xe" cho tới khi được gán quyền.</Hint>}

    {draft.mode === "PASS" && (draft.pass
      ? <PickedChip testId="chip-pass" picked={draft.pass} onClear={() => set({ pass: null })} />
      : <Field label="Vé tháng" required hint="Thời hạn và phí do phân hệ Vé tháng quản lý. Thẻ chỉ là phương tiện nhận diện của vé.">
        <SubjectSearch testId="input-pass-search" type="PASS" lotId={lotId} placeholder="Mã vé, tên chủ xe hoặc biển số" onPick={(item) => set({ pass: { id: item.id, label: item.label, detail: item.detail } })} />
      </Field>)}

    {draft.mode === "EXISTING" && (draft.existing
      ? <PickedChip picked={draft.existing} onClear={() => set({ existing: null })} />
      : <Field label="Quyền gửi xe đang có" required hint="Ví dụ thẻ thứ hai của cùng một cư dân dùng chung quyền với thẻ đầu."><ExistingEntitlementSearch lotId={lotId} onPick={(existing) => set({ existing })} /></Field>)}

    {draft.mode === "NEW" && <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Loại quyền" required hint="Vé tháng, quý, năm: chọn 'Liên kết vé tháng có sẵn'.">
          <SelectInput testId="select-entitlement-type" value={draft.entitlementType} onChange={(entitlementType) => set({ entitlementType })} options={NEW_TYPES.map((type) => ({ value: type, label: ENTITLEMENT_TYPE_LABELS[type] }))} />
        </Field>
        <Field label="Hiệu lực từ"><TextInput data-testid="input-valid-from" type="date" value={draft.validFrom} onChange={(event) => set({ validFrom: event.target.value })} /></Field>
        <Field label="Hiệu lực đến" hint="Bỏ trống: không thời hạn."><TextInput data-testid="input-valid-to" type="date" value={draft.validTo} onChange={(event) => set({ validTo: event.target.value })} /></Field>
      </div>
      <Field label="Biển số được phép" hint="Cách nhau bằng dấu phẩy. Biển số của chủ thể (nếu có) được thêm tự động.">
        <TextInput data-testid="input-entitlement-plates" value={draft.plates} onChange={(event) => set({ plates: event.target.value })} placeholder="VD: 30A-123.45, 29X1-678.90" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Số xe tối đa"><TextInput type="number" min={1} max={50} value={draft.maxVehicles} onChange={(event) => set({ maxVehicles: event.target.value })} /></Field>
        <Field label="Số xe gửi cùng lúc"><TextInput type="number" min={1} max={500} value={draft.maxConcurrent} onChange={(event) => set({ maxConcurrent: event.target.value })} /></Field>
        <Field label="Số lượt tối đa" hint="Bỏ trống: không giới hạn."><TextInput type="number" min={1} value={draft.maxUses} onChange={(event) => set({ maxUses: event.target.value })} /></Field>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Check label="Quyền này đã bao gồm phí gửi xe (không thu phí lượt khi ra)" checked={draft.coversParkingFee} onChange={(coversParkingFee) => set({ coversParkingFee })} />
        <Check label="Bắt buộc biển số ANPR khớp với xe đăng ký" checked={draft.requirePlateMatch} onChange={(requirePlateMatch) => set({ requirePlateMatch })} />
      </div>
      <Check label="Giới hạn theo khung giờ" checked={draft.scheduleEnabled} onChange={(scheduleEnabled) => set({ scheduleEnabled })} />
      {draft.scheduleEnabled && <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-3">
        <div className="sm:col-span-3 flex flex-wrap gap-1.5">
          {DAYS.map(([value, label]) => <button key={value} type="button" aria-pressed={draft.daysOfWeek.includes(value)}
            onClick={() => set({ daysOfWeek: draft.daysOfWeek.includes(value) ? draft.daysOfWeek.filter((day) => day !== value) : [...draft.daysOfWeek, value] })}
            className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${draft.daysOfWeek.includes(value) ? "border-emerald-600 bg-emerald-600 text-white" : "bg-background"}`}>{label}</button>)}
        </div>
        <Field label="Từ giờ"><TextInput type="time" value={draft.startTime} onChange={(event) => set({ startTime: event.target.value })} /></Field>
        <Field label="Đến giờ" hint="Nhỏ hơn giờ bắt đầu: khung giờ qua đêm."><TextInput type="time" value={draft.endTime} onChange={(event) => set({ endTime: event.target.value })} /></Field>
      </div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Hồ sơ quyền ra vào" hint="Giới hạn làn, chiều, loại xe, khu vực. Bỏ trống: mọi làn của bãi.">
          <SelectInput value={draft.accessProfileId} onChange={(accessProfileId) => set({ accessProfileId })} placeholder="Không giới hạn"
            options={(profiles.data?.items ?? []).filter((profile) => profile.status === "active").map((profile) => ({ value: profile.id, label: profile.name }))} />
        </Field>
        <Field label="Khu vực / tầng"><TextInput value={draft.zone} onChange={(event) => set({ zone: event.target.value })} placeholder="VD: B1, Khu cư dân" /></Field>
      </div>
      {sameOwner.length > 0 && <Field label="Áp dụng thêm tại các bãi" hint="Mặc định quyền chỉ có hiệu lực tại bãi cấp. Chọn thêm bãi cùng đối tác nếu quyền dùng được ở nhiều bãi.">
        <div className="flex flex-wrap gap-1.5">
          {sameOwner.map((item) => <button key={item.siteId} type="button" aria-pressed={draft.extraLotIds.includes(item.siteId)}
            onClick={() => set({ extraLotIds: draft.extraLotIds.includes(item.siteId) ? draft.extraLotIds.filter((id) => id !== item.siteId) : [...draft.extraLotIds, item.siteId] })}
            className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${draft.extraLotIds.includes(item.siteId) ? "border-emerald-600 bg-emerald-600 text-white" : "bg-background"}`}>{item.name}</button>)}
        </div>
      </Field>}
      <Field label="Ghi chú quyền"><TextArea rows={2} value={draft.notes} onChange={(event) => set({ notes: event.target.value })} /></Field>
    </>}
  </div>;
}
