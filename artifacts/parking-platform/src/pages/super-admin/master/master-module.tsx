import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Archive, CheckCircle2, History, MapPin, Pencil, Plus, RotateCcw, Search, Send, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  api, Check, DataTable, downloadCsv, Feedback, Field, Hint, LoadState, Modal, Panel, SelectInput, Stat, Tabs, TextArea, TextInput,
  useAction, useLoad, useQueryParam, useSites, type Column,
} from "@/pages/cards/shared";
import { PROVINCES } from "@/lib/provinces";
import { coordinatesFromGoogleMapsUrl, googleMapsUrlFor, isGoogleMapsUrl } from "@/lib/google-maps";
import { MapLinkInput } from "../lot-create";
import { DEPLOYMENT_API, ModelStructurePreview, useModelPreview, type ModelPreviewData } from "../model-structure";
import { PARKING_MODEL_CODES } from "@/lib/parking-models";
import { SUPER_ADMIN_MODULE_PATH } from "@/store/portal-routes";
import { NationalRegionPanel } from "@/components/super-admin/NationalRegionPanel";
import { MODULE_VIEWS, specOf, type FieldSpec, type ModuleSpec, type ModuleView } from "./specs";

/**
 * Working screens for the Super Admin master data modules: list with search and CSV, create / edit form (tabbed for
 * the Parking Model), archive and restore, version history, review and publishing, dashboards and 360 pages.
 */

export type MasterRecord = {
  id: number; moduleKey: string; code: string; name: string; status: string; attributes: Record<string, any>;
  version: number; archivedAt: string | null; createdAt: string; updatedAt: string; updatedBy: number | null;
};
type HistoryRow = { id: number; recordId: number; version: number; action: string; snapshot: Record<string, any>; actorUserId: number | null; createdAt: string };

const BASE = "/platform-admin/master-data";
export const STATUS_LABELS: Record<string, string> = {
  active: "Đang dùng", inactive: "Ngừng dùng", draft: "Nháp", in_review: "Chờ duyệt", approved: "Đã duyệt", published: "Đã phát hành", retired: "Ngừng phát hành",
  open: "Mới mở", in_progress: "Đang xử lý", resolved: "Đã xử lý", rejected: "Từ chối", closed: "Đã đóng",
};
const STATUS_TONE: Record<string, string> = {
  active: "bg-emerald-100 text-emerald-800", published: "bg-emerald-100 text-emerald-800", approved: "bg-sky-100 text-sky-800",
  in_review: "bg-amber-100 text-amber-800", draft: "bg-slate-100 text-slate-700", inactive: "bg-slate-100 text-slate-600", retired: "bg-slate-100 text-slate-600",
  open: "bg-amber-100 text-amber-800", in_progress: "bg-sky-100 text-sky-800", resolved: "bg-emerald-100 text-emerald-800",
  rejected: "bg-rose-100 text-rose-800", closed: "bg-slate-100 text-slate-600",
};
const ACTION_LABELS: Record<string, string> = {
  created: "Tạo mới", updated: "Sửa", archived: "Lưu trữ", restored: "Khôi phục", "status.in_review": "Gửi duyệt", "status.approved": "Duyệt",
  "status.published": "Phát hành", "status.draft": "Trả về nháp", "status.retired": "Ngừng phát hành", "status.active": "Bật dùng", "status.inactive": "Ngừng dùng",
  "status.open": "Mở lại", "status.in_progress": "Nhận xử lý", "status.resolved": "Đã xử lý", "status.rejected": "Từ chối", "status.closed": "Đóng",
};
const OPTION_LABELS: Record<string, string> = {
  HOURLY: "Theo giờ", DAILY: "Theo ngày", MONTHLY: "Theo tháng", FLAT: "Cố định / theo lượt", SPECIAL: "Giá đặc biệt",
  ENTRY: "Vào", EXIT: "Ra", ACCESS_RESTRICTION: "Hạn chế ra vào", GRACE_PERIOD: "Thời gian miễn phí", OVERSTAY: "Quá giờ", LOST_TICKET_CARD: "Mất vé / thẻ",
  VALIDATION: "Kiểm tra quyền", BARRIER: "Barie", RULE: "Quy tắc", ALLOCATION: "Phân bổ", THRESHOLD: "Ngưỡng lấp đầy", MONITORING: "Giám sát",
  HOLIDAY: "Ngày lễ", SUBSCRIPTION: "Đăng ký", RENEWAL: "Gia hạn", EXPIRATION: "Hết hạn", DIRECTION: "Chiều làn", CAPACITY: "Công suất làn",
  ANPR: "ANPR", RFID: "Thẻ RFID", BARCODE: "Mã vạch / vé", QR: "Mã QR", MANUAL: "Thủ công",
  CAMERA: "Camera", CONTROLLER: "Bộ điều khiển", GATEWAY: "Gateway", EDGE: "Edge",
  INDIVIDUAL: "Cá nhân", BUSINESS: "Doanh nghiệp",
};
const optionLabel = (value: string) => OPTION_LABELS[value] ?? value;
const fmtDate = (value: string | null | undefined) => value ? new Date(value).toLocaleString("vi-VN") : "—";
const fmtMoney = (value: unknown) => typeof value === "number" ? `${value.toLocaleString("vi-VN")} ₫` : "—";

export function StatusPill({ status }: { status: string }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_TONE[status] ?? "bg-slate-100"}`}>{STATUS_LABELS[status] ?? status}</span>;
}

// ───────────── Lookups (references, partners, lots) ─────────────

type Lookups = {
  records: Record<string, MasterRecord[]>;
  partners: Array<{ id: number; name: string }>;
  lots: Array<{ id: number; name: string; partnerId: number | null }>;
};

function referencedModules(spec: ModuleSpec) {
  const modules = new Set<string>();
  const visit = (fields: FieldSpec[]) => fields.forEach((field) => {
    if ((field.type === "ref" || field.type === "refs") && field.module) modules.add(field.module);
    if (field.columns) visit(field.columns);
  });
  visit(spec.fields);
  (spec.backrefs ?? []).forEach((backref) => modules.add(backref.module));
  return [...modules];
}
const needs = (spec: ModuleSpec, type: FieldSpec["type"]) => spec.fields.some((field) => field.type === type || field.columns?.some((column) => column.type === type));

/** Records of the modules a spec points to, partners and parking lots, loaded once per page. */
export function useLookups(specs: ModuleSpec[]) {
  const modules = useMemo(() => [...new Set(specs.flatMap(referencedModules))].sort().join(","), [specs]);
  const wantPartners = specs.some((spec) => needs(spec, "partner"));
  const [records, setRecords] = useState<Record<string, MasterRecord[]>>({});
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let active = true;
    const keys = modules ? modules.split(",") : [];
    Promise.all(keys.map((key) => api<MasterRecord[]>(`${BASE}/modules/${key}`).then((rows) => [key, rows] as const).catch(() => [key, []] as const)))
      .then((entries) => { if (active) setRecords(Object.fromEntries(entries)); });
    return () => { active = false; };
  }, [modules, tick]);
  const partnersLoad = useLoad<Array<{ id: number; companyName: string; partnerCode?: string }>>(wantPartners ? "/partners" : null);
  const { sites } = useSites();
  const lookups: Lookups = useMemo(() => ({
    records,
    partners: (partnersLoad.data ?? []).map((partner) => ({ id: partner.id, name: partner.companyName })),
    lots: sites.map((site) => ({ id: site.siteId, name: site.name, partnerId: site.partnerId })),
  }), [records, partnersLoad.data, sites]);
  return { lookups, reloadLookups: useCallback(() => setTick((value) => value + 1), []) };
}

function refName(lookups: Lookups, module: string | undefined, id: unknown) {
  const record = module ? lookups.records[module]?.find((row) => row.id === Number(id)) : undefined;
  return record ? `${record.code} · ${record.name}` : id ? `#${id}` : "—";
}

export function displayValue(field: FieldSpec, value: unknown, lookups: Lookups): ReactNode {
  if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) return <span className="text-muted-foreground">—</span>;
  switch (field.type) {
    case "boolean": return value ? "Có" : "Không";
    case "money": return fmtMoney(value);
    case "percent": return `${value}%`;
    case "select": return optionLabel(String(value));
    case "multiselect": return (value as string[]).map(optionLabel).join(", ");
    case "ref": return refName(lookups, field.module, value);
    case "refs": {
      const names = (value as number[]).map((id) => refName(lookups, field.module, id)).join(", ");
      if (!field.compact) return names;
      const total = (lookups.records[field.module ?? ""] ?? []).filter((row) => !row.archivedAt && row.status !== "inactive").length;
      return <span title={names} className="whitespace-nowrap">{(value as number[]).length}{total ? `/${total}` : ""} {field.compact}</span>;
    }
    case "partner": return lookups.partners.find((partner) => partner.id === Number(value))?.name ?? `#${value}`;
    case "lot": return lookups.lots.find((lot) => lot.id === Number(value))?.name ?? `#${value}`;
    case "rows": return `${(value as unknown[]).length} dòng`;
    case "map": return isGoogleMapsUrl(String(value))
      ? <a href={String(value)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline" data-testid={`link-map-${field.key}`}>
        <MapPin className="h-3.5 w-3.5" />Mở Google Maps</a>
      : String(value);
    default: return String(value);
  }
}
const plainValue = (field: FieldSpec, value: unknown, lookups: Lookups) => {
  const shown = displayValue(field.compact ? { ...field, compact: undefined } : field, value, lookups);
  return typeof shown === "string" ? shown : "";
};

// ───────────── Form ─────────────

/** The partner a lot field is limited to: the partner of the Site chosen in `field.partnerFrom`. */
function partnerScope(field: FieldSpec, attributes: Record<string, any> | undefined, lookups: Lookups) {
  if (!field.partnerFrom || !attributes) return null;
  const site = (lookups.records.site ?? []).find((row) => row.id === Number(attributes[field.partnerFrom!]));
  return site ? Number(site.attributes.partnerId) || null : null;
}

function FieldInput({ field, value, onChange, lookups, attributes }: { field: FieldSpec; value: any; onChange: (value: any) => void; lookups: Lookups; attributes?: Record<string, any> }) {
  const testId = `input-master-${field.key}`;
  switch (field.type) {
    case "textarea": return <TextArea value={value ?? ""} onChange={(event) => onChange(event.target.value)} data-testid={testId} />;
    case "number": case "money": case "percent":
      return <TextInput type="number" inputMode="decimal" min={0} value={value ?? ""} data-testid={testId}
        onChange={(event) => onChange(event.target.value === "" ? undefined : Number(event.target.value))} />;
    case "boolean": return <Check label={field.label} checked={Boolean(value)} onChange={onChange} />;
    case "date": return <TextInput type="date" value={value ?? ""} onChange={(event) => onChange(event.target.value || undefined)} data-testid={testId} />;
    case "time": return <TextInput type="time" value={value ?? ""} onChange={(event) => onChange(event.target.value || undefined)} data-testid={testId} />;
    case "email": return <TextInput type="email" value={value ?? ""} onChange={(event) => onChange(event.target.value)} data-testid={testId} />;
    case "phone": return <TextInput type="tel" value={value ?? ""} onChange={(event) => onChange(event.target.value)} data-testid={testId} />;
    case "map": return <MapLinkInput testId={testId} value={value ?? ""} onChange={onChange} search={[attributes?.address, attributes?.province].filter(Boolean).join(", ")} />;
    case "select":
      return <SelectInput testId={testId} value={value ?? ""} onChange={(next) => onChange(next || undefined)} placeholder="— Chọn —"
        options={(field.options ?? []).map((option) => ({ value: option, label: optionLabel(option) }))} />;
    case "province":
      return <SelectInput testId={testId} value={value ?? ""} onChange={(next) => onChange(next || undefined)} placeholder="— Chọn tỉnh/thành —"
        options={PROVINCES.map((province) => ({ value: province, label: province }))} />;
    case "partner":
      return <SelectInput testId={testId} value={value ?? ""} onChange={(next) => onChange(next ? Number(next) : undefined)} placeholder="— Chọn đối tác —"
        options={lookups.partners.map((partner) => ({ value: partner.id, label: partner.name }))} />;
    case "lot": {
      const partnerId = partnerScope(field, attributes, lookups);
      const lots = partnerId ? lookups.lots.filter((lot) => lot.partnerId === partnerId || lot.id === Number(value)) : lookups.lots;
      return <SelectInput testId={testId} value={value ?? ""} onChange={(next) => onChange(next ? Number(next) : undefined)}
        placeholder={field.partnerFrom && !partnerId ? "— Chọn Site trước —" : "— Chọn bãi xe —"} disabled={Boolean(field.partnerFrom && !partnerId && !value)}
        options={lots.map((lot) => ({ value: lot.id, label: lot.name }))} />;
    }
    case "ref": {
      const rows = (lookups.records[field.module ?? ""] ?? []).filter((row) => !row.archivedAt);
      return <SelectInput testId={testId} value={value ?? ""} onChange={(next) => onChange(next ? Number(next) : undefined)}
        placeholder={rows.length ? "— Chọn —" : `Chưa có ${specOf(field.module ?? "")?.noun ?? "dữ liệu"}`}
        options={rows.map((row) => ({ value: row.id, label: `${row.code} · ${row.name}` }))} />;
    }
    case "refs": case "multiselect": {
      const choices = field.type === "refs"
        ? [...(lookups.records[field.module ?? ""] ?? [])]
          // Inactive records only while still picked; matrix Lane Types in their order (1 IN + 1 OUT … Custom).
          .filter((row) => !row.archivedAt && (row.status !== "inactive" || (Array.isArray(value) && value.includes(row.id))))
          .sort((a, b) => (Number(a.attributes.matrixNo) || 999) - (Number(b.attributes.matrixNo) || 999))
          .map((row) => ({ value: row.id as string | number, label: `${row.code} · ${row.name}` }))
        : (field.options ?? []).map((option) => ({ value: option as string | number, label: optionLabel(option) }));
      const selected: Array<string | number> = Array.isArray(value) ? value : [];
      if (!choices.length) return <p className="text-xs text-muted-foreground">Chưa có {specOf(field.module ?? "")?.noun ?? "lựa chọn"} nào. Tạo ở danh mục tương ứng trước.</p>;
      return <div className="flex flex-wrap gap-1.5" data-testid={testId}>
        {choices.map((choice) => {
          const on = selected.includes(choice.value);
          return <button key={choice.value} type="button" aria-pressed={on}
            onClick={() => onChange(on ? selected.filter((item) => item !== choice.value) : [...selected, choice.value])}
            className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-emerald-600 bg-emerald-50 font-semibold text-emerald-800" : "hover:bg-muted"}`}>{choice.label}</button>;
        })}
      </div>;
    }
    case "rows": {
      const rows: Array<Record<string, any>> = Array.isArray(value) ? value : [];
      const columns = field.columns ?? [];
      const setRow = (index: number, key: string, next: any) => onChange(rows.map((row, at) => at === index ? { ...row, [key]: next } : row));
      return <div className="space-y-2" data-testid={testId}>
        {rows.map((row, index) => <div key={index} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_auto_100px_1fr_auto] sm:items-end">
          {columns.map((column) => column.type === "boolean"
            ? <div key={column.key} className="pb-2"><FieldInput field={column} value={row[column.key]} onChange={(next) => setRow(index, column.key, next)} lookups={lookups} /></div>
            : <Field key={column.key} label={column.label} required={column.required}>
              <FieldInput field={column} value={row[column.key]} onChange={(next) => setRow(index, column.key, next)} lookups={lookups} />
            </Field>)}
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange(rows.filter((_, at) => at !== index))}>Xóa</Button>
        </div>)}
        <Button type="button" size="sm" variant="outline" onClick={() => onChange([...rows, { mandatory: true, quantity: 1 }])}><Plus className="mr-1 h-3.5 w-3.5" />Thêm dòng</Button>
      </div>;
    }
    default: return <TextInput value={value ?? ""} onChange={(event) => onChange(event.target.value)} data-testid={testId} />;
  }
}

function missingRequired(spec: ModuleSpec, attributes: Record<string, any>) {
  const empty = (value: unknown) => value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);
  const missing = spec.fields.filter((field) => field.required && empty(attributes[field.key])).map((field) => field.label);
  for (const field of spec.fields.filter((item) => item.type === "rows")) {
    (attributes[field.key] ?? []).forEach((row: Record<string, unknown>, index: number) => {
      (field.columns ?? []).filter((column) => column.required && empty(row[column.key]))
        .forEach((column) => missing.push(`${field.label} dòng ${index + 1}: ${column.label}`));
    });
  }
  return missing;
}

/** Older records kept typed coordinates: show them as a Google Maps link so the form has one location field. */
function withMapLinks(spec: ModuleSpec, attributes: Record<string, any>) {
  const next = { ...attributes };
  const latitude = Number(next.latitude), longitude = Number(next.longitude);
  for (const field of spec.fields.filter((item) => item.type === "map")) {
    if (!next[field.key] && next.latitude != null && next.longitude != null && Number.isFinite(latitude) && Number.isFinite(longitude)) {
      next[field.key] = googleMapsUrlFor(latitude, longitude);
    }
  }
  return next;
}

/** The location link is the source of truth; latitude / longitude follow it (kept only when the link carries them). */
function withCoordinates(spec: ModuleSpec, attributes: Record<string, any>) {
  const field = spec.fields.find((item) => item.type === "map");
  if (!field) return attributes;
  const link = String(attributes[field.key] ?? "").trim();
  const { latitude: _latitude, longitude: _longitude, ...rest } = attributes;
  const coordinates = coordinatesFromGoogleMapsUrl(link);
  return { ...rest, [field.key]: link || undefined, ...(coordinates ?? {}) };
}

/** Records with a sortOrder attribute first, in that order (Parking Lot Types 1–20), the others after them as listed. */
function bySortOrder(a: MasterRecord, b: MasterRecord) {
  const order = (row: MasterRecord) => Number.isFinite(Number(row.attributes.sortOrder)) && row.attributes.sortOrder !== null && row.attributes.sortOrder !== "" ? Number(row.attributes.sortOrder) : Infinity;
  const diff = order(a) - order(b);
  return Number.isNaN(diff) ? 0 : diff;
}

export function RecordForm({ spec, record, preset, lookups, open, onClose, onSaved }: {
  spec: ModuleSpec; record: MasterRecord | null; preset?: { key: string; value: string }; lookups: Lookups;
  open: boolean; onClose: () => void; onSaved: (record: MasterRecord) => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [attributes, setAttributes] = useState<Record<string, any>>({});
  const [tab, setTab] = useState(spec.tabs?.[0]?.key ?? "");
  const action = useAction();
  const generating = Boolean(spec.generator && !record);
  useEffect(() => {
    if (!open) return;
    setCode(record?.code ?? ""); setName(record?.name ?? "");
    setAttributes(record ? withMapLinks(spec, record.attributes) : preset ? { [preset.key]: preset.value } : {});
    setTab(spec.tabs?.[0]?.key ?? "");
    action.setError(""); action.setNotice("");
  }, [open, record, preset?.key, preset?.value, spec]);
  const visible = spec.fields.filter((field) => (!spec.tabs || field.tab === tab) && field.key !== preset?.key);
  const setField = (key: string, next: any) => setAttributes((current) => {
    const updated = { ...current, [key]: next };
    return spec.derive ? { ...updated, ...spec.derive(updated, key) } : updated;
  });
  const autofill = AUTOFILL[spec.module];
  const [filling, setFilling] = useState(false);
  const runAutofill = async () => {
    if (!autofill) return;
    setFilling(true); action.setError(""); action.setNotice("");
    try {
      const { values, notice } = await autofill.run(attributes, lookups);
      setAttributes((current) => {
        let updated = { ...current, ...values };
        for (const key of Object.keys(values)) if (spec.derive) updated = { ...updated, ...spec.derive(updated, key) };
        return updated;
      });
      action.setNotice(notice);
    } catch (error) {
      action.setError(error instanceof Error ? error.message : "Không lấy được số liệu giao dịch.");
    } finally { setFilling(false); }
  };
  const autofillMissing = autofill?.needs.filter((key) => attributes[key] === undefined || attributes[key] === null || attributes[key] === "")
    .map((key) => spec.fields.find((field) => field.key === key)?.label ?? key) ?? [];
  const save = async () => {
    const missing = missingRequired(spec, attributes);
    if (!code.trim() || !name.trim()) missing.unshift(!code.trim() ? (spec.codeLabel ?? "Mã") : (spec.nameLabel ?? "Tên"));
    if (missing.length) { action.setError(`Còn thiếu: ${missing.join(", ")}.`); return; }
    const badLink = spec.fields.find((field) => field.type === "map" && !isGoogleMapsUrl(String(attributes[field.key] ?? "").trim()));
    if (badLink) { action.setError(`${badLink.label}: hãy dán link https của Google Maps (ví dụ https://maps.app.goo.gl/…).`); return; }
    const saved = await action.run(() => record
      ? api<MasterRecord>(`${BASE}/modules/${spec.module}/${record.id}`, { method: "PATCH", body: { name, attributes: withCoordinates(spec, attributes), expectedVersion: record.version } })
      : api<MasterRecord>(`${BASE}/modules/${spec.module}`, { method: "POST", body: { code, name, attributes: withCoordinates(spec, attributes) } }));
    if (saved) onSaved(saved);
  };
  const tabIndex = spec.tabs?.findIndex((item) => item.key === tab) ?? -1;
  return <Modal open={open} onClose={onClose} size={spec.tabs ? "xl" : "lg"}
    title={record ? `Sửa ${spec.noun} ${record.code}` : `Tạo ${spec.noun}`}
    description={record && spec.workflow && record.status !== "draft" ? "Lưu thay đổi sẽ tạo version nháp mới; cần duyệt và phát hành lại." : undefined}
    footer={<div className="flex w-full flex-wrap items-center justify-between gap-2">
      {spec.tabs ? <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" disabled={tabIndex <= 0} onClick={() => setTab(spec.tabs![tabIndex - 1].key)}>Tab trước</Button>
        <Button type="button" variant="outline" size="sm" disabled={tabIndex >= spec.tabs.length - 1} onClick={() => setTab(spec.tabs![tabIndex + 1].key)}>Tab sau</Button>
      </div> : <span />}
      <div className="flex gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>Đóng</Button>
        <Button type="button" onClick={() => void save()} disabled={action.busy} data-testid="button-master-save">{action.busy ? "Đang lưu…" : "Lưu"}</Button>
      </div>
    </div>}>
    <div className="space-y-4">
      {spec.tabs && <Tabs tabs={spec.tabs.map((item, index) => ({ key: item.key, label: `${String(index + 1).padStart(2, "0")}. ${item.label}` }))} value={tab} onChange={setTab} />}
      {spec.tabs && <p className="text-xs text-muted-foreground">{spec.tabs.find((item) => item.key === tab)?.description}</p>}
      {generating && (!spec.tabs || tab === spec.tabs[0].key) && open && <ModelGenerator lookups={lookups}
        onGenerated={(draft) => { setCode(draft.code); setName(draft.name); setAttributes(draft.attributes); }} />}
      {(!spec.tabs || tab === spec.tabs[0].key) && <div className="grid gap-3 sm:grid-cols-2">
        <Field label={spec.codeLabel ?? "Mã"} required hint={record ? "Mã không đổi được sau khi tạo." : "Chữ, số, dấu chấm, gạch ngang; tự viết hoa."}>
          <TextInput value={code} disabled={Boolean(record)} onChange={(event) => setCode(event.target.value)} data-testid="input-master-code" />
        </Field>
        <Field label={spec.nameLabel ?? "Tên"} required><TextInput value={name} onChange={(event) => setName(event.target.value)} data-testid="input-master-name" /></Field>
        {record && <Field label="Trạng thái / version"><p className="flex h-9 items-center gap-2 text-sm"><StatusPill status={record.status} /> v{record.version}</p></Field>}
      </div>}
      {spec.tabs && tab === "review" && <ReviewSummary spec={spec} attributes={attributes} />}
      {spec.generator && tab === "review" && open && <AttributesPreview attributes={attributes} />}
      {autofill && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-emerald-300 bg-emerald-50/60 p-3 text-sm">
        <Button type="button" variant="outline" size="sm" onClick={() => void runAutofill()} disabled={filling || autofillMissing.length > 0} data-testid="button-master-autofill">
          {filling ? "Đang tính…" : autofill.label}
        </Button>
        <span className="text-xs text-muted-foreground">{autofillMissing.length ? `Chọn ${autofillMissing.join(", ")} trước.` : autofill.hint}</span>
      </div>}
      <div className="grid gap-3 sm:grid-cols-2">
        {visible.map((field) => field.type === "boolean"
          ? <div key={field.key} className="sm:pt-5"><FieldInput field={field} value={attributes[field.key]} onChange={(next) => setField(field.key, next)} lookups={lookups} attributes={attributes} /></div>
          : <Field key={field.key} label={field.label} required={field.required} hint={field.hint}
            className={field.type === "textarea" || field.type === "rows" || field.type === "refs" || field.type === "multiselect" || field.type === "map" ? "sm:col-span-2" : ""}>
            {field.computed
              ? <TextInput readOnly value={typeof attributes[field.key] === "number" ? fmtMoney(attributes[field.key]) : "—"} data-testid={`input-master-${field.key}`} className="bg-muted/40" />
              : <FieldInput field={field} value={attributes[field.key]} onChange={(next) => setField(field.key, next)} lookups={lookups} attributes={attributes} />}
          </Field>)}
      </div>
      <Feedback error={action.error} notice={action.notice} />
    </div>
  </Modal>;
}

/** Vietnam-time day bounds of a period for the transaction summary. */
const periodQuery = (from: string, to: string) => `from=${encodeURIComponent(`${from}T00:00:00+07:00`)}&to=${encodeURIComponent(`${to}T23:59:59.999+07:00`)}`;
type TxTotals = { totals: { count: number; succeededCount: number; succeededAmount: number; pendingCount: number; refundedAmount: number } };
const METHOD_CODES: Record<string, string> = { "Tiền mặt": "cash", "QR": "qr", "Thẻ ngân hàng": "card", "Ví điện tử": "wallet" };
const checkPeriod = (attributes: Record<string, any>) => {
  if (String(attributes.periodFrom) > String(attributes.periodTo)) throw new Error("Từ ngày phải trước hoặc bằng Đến ngày.");
};
const pendingNote = (totals: TxTotals["totals"]) => totals.pendingCount ? ` Còn ${totals.pendingCount} giao dịch đang chờ xác nhận chưa được cộng.` : "";
/** Case modules whose amounts can be read from the platform's own transactions. */
const AUTOFILL: Record<string, { label: string; hint: string; needs: string[]; run: (attributes: Record<string, any>, lookups: Lookups) => Promise<{ values: Record<string, any>; notice: string }> }> = {
  reconciliation: {
    label: "Lấy số liệu từ giao dịch", hint: "Cộng giao dịch thành công của bãi, kênh và kỳ đã chọn vào \"Số tiền theo hệ thống\".",
    needs: ["lotId", "method", "periodFrom", "periodTo"],
    run: async (attributes) => {
      checkPeriod(attributes);
      if (attributes.method === "Chuyển khoản") return { values: { systemAmount: 0, transactionCount: 0 }, notice: "Hệ thống không ghi nhận giao dịch phí gửi xe qua chuyển khoản; số theo hệ thống là 0." };
      const method = METHOD_CODES[attributes.method];
      const summary = await api<TxTotals>(`/transactions/summary?lotId=${attributes.lotId}${method ? `&paymentMethod=${method}` : ""}&${periodQuery(attributes.periodFrom, attributes.periodTo)}`);
      const { totals } = summary;
      return { values: { systemAmount: totals.succeededAmount, transactionCount: totals.succeededCount },
        notice: `Đã cộng ${totals.succeededCount} giao dịch thành công: ${fmtMoney(totals.succeededAmount)}.${pendingNote(totals)}` };
    },
  },
  "partner-settlement": {
    label: "Lấy số liệu từ giao dịch", hint: "Cộng giao dịch thành công của mọi bãi thuộc đối tác trong kỳ vào \"Doanh thu gộp\".",
    needs: ["partnerId", "periodFrom", "periodTo"],
    run: async (attributes) => {
      checkPeriod(attributes);
      const { totals } = await api<TxTotals>(`/transactions/summary?partnerId=${attributes.partnerId}&${periodQuery(attributes.periodFrom, attributes.periodTo)}`);
      return { values: { grossRevenue: totals.succeededAmount },
        notice: `Doanh thu gộp từ ${totals.succeededCount} giao dịch thành công: ${fmtMoney(totals.succeededAmount)} (đã trừ giao dịch hoàn phí).${pendingNote(totals)}` };
    },
  },
};

type ModelDraft = { code: string; name: string; attributes: Record<string, any>; preview: ModelPreviewData };

/**
 * Parking Model generator: pick Parking Lot Type and Lane Type (code RES-01 …, name "Residential – 1 IN + 1 OUT"),
 * optionally a Parking Operation Model for a variant (RES-01-ANPR); the code, name and every tab are filled from them
 * (lanes, device slots, workflow, access, wheel groups). Only the code and name need setting.
 */
function ModelGenerator({ lookups, onGenerated }: { lookups: Lookups; onGenerated: (draft: ModelDraft) => void }) {
  const [pick, setPick] = useState({ parkingLotTypeId: "", laneModeId: "", operationModelId: "" });
  const [draft, setDraft] = useState<ModelDraft | null>(null);
  const action = useAction();
  const options = (module: string) => (lookups.records[module] ?? []).filter((row) => !row.archivedAt && row.status !== "inactive")
    .map((row) => ({ value: row.id, label: `${row.code} · ${row.name}` }));
  const ready = Boolean(pick.parkingLotTypeId && pick.laneModeId);
  useEffect(() => {
    if (!ready) return;
    void action.run(async () => {
      const result = await api<ModelDraft>(`${DEPLOYMENT_API}/model-draft`, { body: {
        parkingLotTypeId: Number(pick.parkingLotTypeId), laneModeId: Number(pick.laneModeId),
        ...(pick.operationModelId ? { operationModelId: Number(pick.operationModelId) } : {}),
      } });
      setDraft(result);
      onGenerated(result);
    });
  }, [pick.parkingLotTypeId, pick.laneModeId, pick.operationModelId]);
  const set = (key: keyof typeof pick) => (value: string) => setPick((current) => ({ ...current, [key]: value }));
  return <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3" data-testid="model-generator">
    <div>
      <p className="text-sm font-semibold">Sinh Parking Model</p>
      <p className="text-xs text-muted-foreground">Chọn loại bãi và Lane Type: hệ thống điền sẵn mã (ví dụ RES-01), tên, làn, slot thiết bị, Local Core, Device Gateway và nhóm xe. Chọn thêm phương thức vận hành nếu muốn model có sẵn quy trình và thiết bị ANPR, RFID, QR, Ticket…</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Parking Lot Type" required><SelectInput testId="select-generator-lot-type" value={pick.parkingLotTypeId} onChange={set("parkingLotTypeId")} placeholder="— Chọn loại bãi —" options={options("parking-lot-type")} /></Field>
      <Field label="Lane Type" required><SelectInput testId="select-generator-lane-type" value={pick.laneModeId} onChange={set("laneModeId")} placeholder="— 1 IN + 1 OUT, 2 IN + 2 OUT… —" options={options("lane-mode")} /></Field>
      <Field label="Phương thức vận hành (tùy chọn)"><SelectInput testId="select-generator-operation" value={pick.operationModelId} onChange={set("operationModelId")} placeholder="— Chưa cấu hình —" options={options("operation-model")} /></Field>
    </div>
    <Feedback error={action.error} />
    {action.busy && <p className="text-xs text-muted-foreground">Đang sinh cấu hình…</p>}
    {draft && !action.busy && <>
      <p className="text-xs text-emerald-800" data-testid="generator-result">Đã điền sẵn từ mẫu: mã đề xuất <b className="font-mono">{draft.code}</b>, tên <b>{draft.name}</b>. Sửa code và tên bên dưới rồi Lưu (bản nháp, cần duyệt và phát hành).</p>
      <ModelStructurePreview preview={draft.preview} />
    </>}
  </div>;
}

/** Review tab: the preview of the model as edited. */
function AttributesPreview({ attributes }: { attributes: Record<string, any> }) {
  const { data, error, loading } = useModelPreview({ attributes });
  if (error) return <p className="text-xs text-destructive">{error}</p>;
  if (!data) return <p className="text-xs text-muted-foreground">{loading ? "Đang dựng bản xem trước…" : ""}</p>;
  return <ModelStructurePreview preview={data} title="Xem trước: bãi tạo từ model này sẽ có" />;
}

/** "Review & Publish" tab: what is still empty in the other tabs. */
function ReviewSummary({ spec, attributes }: { spec: ModuleSpec; attributes: Record<string, any> }) {
  const empty = (value: unknown) => value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);
  return <div className="rounded-lg border p-3 text-sm">
    <p className="font-semibold">Kiểm tra trước khi gửi duyệt</p>
    <ul className="mt-2 grid gap-1 sm:grid-cols-2">
      {(spec.tabs ?? []).filter((item) => item.key !== "review" && item.key !== "basic").map((item) => {
        const fields = spec.fields.filter((field) => field.tab === item.key);
        const filled = fields.filter((field) => !empty(attributes[field.key])).length;
        return <li key={item.key} className="flex items-center gap-2">
          {filled === fields.length ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4 text-amber-500" />}
          {item.label}: {filled}/{fields.length} mục
        </li>;
      })}
    </ul>
    <p className="mt-2 text-xs text-muted-foreground">Sau khi lưu: Gửi duyệt → Duyệt → Phát hành (ở danh sách hoặc mục Approval & Publishing).</p>
  </div>;
}

// ───────────── Workflow buttons ─────────────

const NEXT_STEPS: Record<string, Array<{ to: string; label: string; icon: typeof Send }>> = {
  draft: [{ to: "in_review", label: "Gửi duyệt", icon: Send }],
  in_review: [{ to: "approved", label: "Duyệt", icon: CheckCircle2 }, { to: "draft", label: "Trả về", icon: RotateCcw }],
  approved: [{ to: "published", label: "Phát hành", icon: Send }, { to: "draft", label: "Trả về", icon: RotateCcw }],
  published: [{ to: "retired", label: "Ngừng phát hành", icon: XCircle }],
  retired: [{ to: "draft", label: "Mở lại nháp", icon: RotateCcw }],
};
const CASE_STEPS: Record<string, Array<{ to: string; label: string; icon: typeof Send }>> = {
  open: [{ to: "in_progress", label: "Nhận xử lý", icon: Send }, { to: "rejected", label: "Từ chối", icon: XCircle }],
  in_progress: [{ to: "resolved", label: "Đã xử lý", icon: CheckCircle2 }, { to: "rejected", label: "Từ chối", icon: XCircle }],
  resolved: [{ to: "closed", label: "Đóng", icon: CheckCircle2 }, { to: "in_progress", label: "Xử lý lại", icon: RotateCcw }],
  rejected: [{ to: "open", label: "Mở lại", icon: RotateCcw }],
  closed: [{ to: "open", label: "Mở lại", icon: RotateCcw }],
};
export const CASE_STATUSES = ["open", "in_progress", "resolved", "rejected", "closed"];

function StatusActions({ spec, record, onChanged }: { spec: ModuleSpec; record: MasterRecord; onChanged: () => void }) {
  const action = useAction(onChanged);
  const move = (to: string) => action.run(() => api(`${BASE}/modules/${spec.module}/${record.id}`, { method: "PATCH", body: { status: to, expectedVersion: record.version } }));
  const steps = spec.workflow ? NEXT_STEPS[record.status] ?? [] : spec.case ? CASE_STEPS[record.status] ?? []
    : [{ to: record.status === "active" ? "inactive" : "active", label: record.status === "active" ? "Ngừng dùng" : "Dùng lại", icon: RotateCcw }];
  return <span className="inline-flex flex-wrap gap-1">
    {steps.map((step) => <Button key={step.to} type="button" size="sm" variant="outline" disabled={action.busy} onClick={() => void move(step.to)}
      data-testid={`button-master-status-${record.id}-${step.to}`}><step.icon className="mr-1 h-3.5 w-3.5" />{step.label}</Button>)}
    {action.error && <span className="text-xs text-destructive">{action.error}</span>}
  </span>;
}

// ───────────── Views ─────────────

function ListView({ view }: { view: Extract<ModuleView, { kind: "list" }> }) {
  const { spec, preset } = view;
  const [q, setQ] = useState("");
  const [archived, setArchived] = useState(false);
  const [statusFilter, setStatusFilter] = useState("");
  const { data, loading, error, reload } = useLoad<MasterRecord[]>(`${BASE}/modules/${spec.module}${archived ? "?archived=1" : ""}`);
  const { lookups, reloadLookups } = useLookups([spec]);
  const [editing, setEditing] = useState<MasterRecord | null>(null);
  const [formOpen, setFormOpen] = useState(Boolean(view.create));
  const [historyOf, setHistoryOf] = useState<MasterRecord | null>(null);
  const action = useAction(reload);
  // ?id= opens that record's form once the list is loaded (links from other screens, e.g. the deployment workflow).
  const [openId, setOpenId] = useQueryParam("id");
  useEffect(() => {
    const record = openId ? data?.find((row) => row.id === Number(openId)) : undefined;
    if (!record) return;
    setEditing(record);
    setFormOpen(true);
    setOpenId("");
  }, [openId, data]);
  const groupField = spec.groupBy ? spec.fields.find((field) => field.key === spec.groupBy) : undefined;
  const filterFields = (spec.filters ?? []).map((key) => spec.fields.find((field) => field.key === key)).filter((field): field is FieldSpec => Boolean(field?.module));
  const [group, setGroup] = useState("");
  const [refFilters, setRefFilters] = useState<Record<string, string>>({});
  const rows = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase("vi");
    return (data ?? []).filter((row) => (!preset || row.attributes[preset.key] === preset.value)
      && (!statusFilter || row.status === statusFilter)
      && filterFields.every((field) => !refFilters[field.key] || String(row.attributes[field.key] ?? "") === refFilters[field.key])
      && (!needle || `${row.code} ${row.name} ${spec.fields.map((field) => plainValue(field, row.attributes[field.key], lookups)).join(" ")}`.toLocaleLowerCase("vi").includes(needle)))
      .sort(spec.fields.some((field) => field.key === "sortOrder") ? bySortOrder : () => 0);
  }, [data, preset, statusFilter, q, spec, lookups, refFilters]);
  // Grouped lists (Parking Models by Parking Lot Type): one chip per group with its count, one table per group.
  const groups = useMemo(() => {
    if (!groupField?.module) return [];
    const byKey = new Map<string, MasterRecord[]>();
    for (const row of rows) {
      const key = String(row.attributes[groupField.key] ?? "");
      byKey.set(key, [...(byKey.get(key) ?? []), row]);
    }
    const known = [...(lookups.records[groupField.module] ?? [])].filter((record) => byKey.has(String(record.id))).sort(bySortOrder)
      .map((record) => ({ key: String(record.id), label: `${record.code} · ${record.name}`, rows: byKey.get(String(record.id))! }));
    const others = [...byKey].filter(([key]) => !known.some((item) => item.key === key)).flatMap(([, items]) => items);
    return others.length ? [...known, { key: "none", label: `Chưa chọn ${groupField.label}`, rows: others }] : known;
  }, [rows, groupField, lookups]);
  const shownGroups = group ? groups.filter((item) => item.key === group) : groups;
  const listFields = spec.fields.filter((field) => field.list && field.key !== preset?.key && field.key !== groupField?.key).slice(0, 5);
  const columns: Array<Column<MasterRecord>> = [
    { header: spec.codeLabel ?? "Mã", cell: (row) => <span className="font-mono text-xs font-semibold">{row.code}</span> },
    { header: spec.nameLabel ?? "Tên", cell: (row) => <span className="font-semibold">{row.name}</span> },
    ...listFields.map((field) => ({ header: field.label, cell: (row: MasterRecord) => displayValue(field, row.attributes[field.key], lookups) })),
    { header: "Trạng thái", cell: (row) => <span className="whitespace-nowrap"><StatusPill status={row.status} /> <span className="text-[11px] text-muted-foreground">v{row.version}</span></span> },
    { header: "", className: "text-right", cell: (row) => <span className="inline-flex flex-wrap justify-end gap-1">
      {!archived && <StatusActions spec={spec} record={row} onChanged={reload} />}
      {!archived && <Button type="button" size="sm" variant="outline" onClick={() => { setEditing(row); setFormOpen(true); }} data-testid={`button-master-edit-${row.id}`}><Pencil className="h-3.5 w-3.5" /></Button>}
      <Button type="button" size="sm" variant="outline" title="Lịch sử" onClick={() => setHistoryOf(row)}><History className="h-3.5 w-3.5" /></Button>
      <Button type="button" size="sm" variant="outline" title={archived ? "Khôi phục" : "Lưu trữ"} disabled={action.busy}
        onClick={() => void action.run(() => api(`${BASE}/modules/${spec.module}/${row.id}/${archived ? "restore" : "archive"}`, { method: "POST" }), archived ? `Đã khôi phục ${row.code}.` : `Đã lưu trữ ${row.code}.`)}>
        {archived ? <RotateCcw className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
      </Button>
    </span> },
  ];
  const exportCsv = () => downloadCsv(`${spec.module}${preset ? `-${preset.value.toLowerCase()}` : ""}.csv`,
    [spec.codeLabel ?? "Mã", spec.nameLabel ?? "Tên", ...spec.fields.map((field) => field.label), "Trạng thái", "Version", "Cập nhật"],
    rows.map((row) => [row.code, row.name, ...spec.fields.map((field) => plainValue(field, row.attributes[field.key], lookups)), STATUS_LABELS[row.status] ?? row.status, row.version, fmtDate(row.updatedAt)]));
  return <div className="space-y-4" data-testid={`master-list-${spec.module}`}>
    {view.intro && <Hint>{view.intro}</Hint>}
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[220px] flex-1">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
        <TextInput className="pl-9" placeholder="Tìm theo mã, tên, nội dung…" value={q} onChange={(event) => setQ(event.target.value)} data-testid="input-master-search" />
      </div>
      <SelectInput className="w-44" value={statusFilter} onChange={setStatusFilter} placeholder="Mọi trạng thái" ariaLabel="Trạng thái"
        options={(spec.workflow ? ["draft", "in_review", "approved", "published", "retired"] : spec.case ? CASE_STATUSES : ["active", "inactive"]).map((status) => ({ value: status, label: STATUS_LABELS[status] }))} />
      {filterFields.map((field) => <SelectInput key={field.key} className="w-48" value={refFilters[field.key] ?? ""} placeholder={`Mọi ${field.label}`} ariaLabel={field.label}
        testId={`select-master-filter-${field.key}`} onChange={(value) => setRefFilters((current) => ({ ...current, [field.key]: value }))}
        options={(lookups.records[field.module!] ?? []).map((record) => ({ value: record.id, label: `${record.code} · ${record.name}` }))} />)}
      <Check label="Đã lưu trữ" checked={archived} onChange={setArchived} />
      <Button type="button" variant="outline" onClick={exportCsv} disabled={!rows.length}>Xuất CSV</Button>
      <Button type="button" onClick={() => { setEditing(null); setFormOpen(true); }} data-testid="button-master-create"><Plus className="mr-1 h-4 w-4" />Tạo {spec.noun}</Button>
    </div>
    <Feedback error={action.error} notice={action.notice} />
    <LoadState loading={loading} error={error} onRetry={reload} />
    {groupField && groups.length > 0 && <div className="flex flex-wrap gap-1.5" data-testid="master-group-chips">
      {[{ key: "", label: "Tất cả", count: rows.length }, ...groups.map((item) => ({ key: item.key, label: item.label.split(" · ").slice(1).join(" · ") || item.label, count: item.rows.length }))]
        .map((chip) => <button key={chip.key || "all"} type="button" onClick={() => setGroup(chip.key)} data-testid={`chip-group-${chip.key || "all"}`}
          className={`rounded-full border px-2.5 py-1 text-xs ${group === chip.key ? "border-emerald-600 bg-emerald-600 text-white" : "bg-background hover:bg-muted"}`}>
          {chip.label} <span className="opacity-70">({chip.count})</span>
        </button>)}
    </div>}
    {groupField && groups.length > 0
      ? shownGroups.map((item) => <section key={item.key} className="space-y-1.5" data-testid={`master-group-${item.key}`}>
        <h3 className="text-sm font-semibold">{item.label} <span className="font-normal text-muted-foreground">· {item.rows.length} {spec.noun}</span></h3>
        <DataTable columns={columns} rows={item.rows} rowKey={(row) => row.id} loading={loading} minWidth={760} testId="table-master-records" />
      </section>)
      : <DataTable columns={columns} rows={rows} rowKey={(row) => row.id} loading={loading} minWidth={760} testId="table-master-records"
        empty={archived ? "Không có bản ghi lưu trữ." : `Chưa có ${spec.noun} nào. Bấm "Tạo ${spec.noun}" để thêm.`} />}
    <p className="text-xs text-muted-foreground">{rows.length} bản ghi</p>
    <RecordForm spec={spec} record={editing} preset={preset} lookups={lookups} open={formOpen} onClose={() => setFormOpen(false)}
      onSaved={(saved) => { setFormOpen(false); action.setNotice(`Đã lưu ${saved.code} (v${saved.version}).`); reload(); reloadLookups(); }} />
    <HistoryModal spec={spec} record={historyOf} onClose={() => setHistoryOf(null)} lookups={lookups} />
  </div>;
}

function HistoryModal({ spec, record, onClose, lookups }: { spec: ModuleSpec; record: MasterRecord | null; onClose: () => void; lookups: Lookups }) {
  const { data, loading, error } = useLoad<{ record: MasterRecord; history: HistoryRow[] }>(record ? `${BASE}/modules/${spec.module}/${record.id}` : null);
  return <Modal open={Boolean(record)} onClose={onClose} size="lg" title={`Lịch sử ${record?.code ?? ""}`}>
    <LoadState loading={loading} error={error} />
    <ol className="space-y-2">
      {(data?.history ?? []).map((row) => <li key={row.id} className="rounded-lg border p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">v{row.version} · {ACTION_LABELS[row.action] ?? row.action}</span>
          <span className="text-xs text-muted-foreground">{fmtDate(row.createdAt)}{row.actorUserId ? ` · người dùng #${row.actorUserId}` : ""}</span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{row.snapshot.name} · {STATUS_LABELS[row.snapshot.status] ?? row.snapshot.status}</p>
        <details className="mt-1 text-xs"><summary className="cursor-pointer text-muted-foreground">Nội dung version này</summary>
          <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
            {spec.fields.map((field) => <div key={field.key} className="flex gap-2"><dt className="text-muted-foreground">{field.label}:</dt><dd>{displayValue(field, row.snapshot.attributes?.[field.key], lookups)}</dd></div>)}
          </dl>
        </details>
      </li>)}
    </ol>
  </Modal>;
}

function HistoryView({ spec }: { spec: ModuleSpec }) {
  const { data, loading, error, reload } = useLoad<HistoryRow[]>(`${BASE}/modules/${spec.module}/history?limit=300`);
  return <Panel title={`Lịch sử version · ${spec.noun}`} description="Mỗi lần tạo, sửa, đổi trạng thái hay lưu trữ đều tạo một version.">
    <LoadState loading={loading} error={error} onRetry={reload} />
    <DataTable rows={data ?? []} rowKey={(row) => row.id} loading={loading} minWidth={720} empty="Chưa có thay đổi nào."
      columns={[
        { header: "Thời điểm", cell: (row) => fmtDate(row.createdAt) },
        { header: spec.codeLabel ?? "Mã", cell: (row) => <span className="font-mono text-xs">{row.snapshot.code}</span> },
        { header: spec.nameLabel ?? "Tên", cell: (row) => row.snapshot.name },
        { header: "Version", cell: (row) => `v${row.version}` },
        { header: "Thao tác", cell: (row) => ACTION_LABELS[row.action] ?? row.action },
        { header: "Trạng thái", cell: (row) => <StatusPill status={String(row.snapshot.status)} /> },
        { header: "Người thực hiện", cell: (row) => row.actorUserId ? `#${row.actorUserId}` : "—" },
      ]} />
    <p className="mt-2 text-xs text-muted-foreground">{data?.length ?? 0} thay đổi gần nhất</p>
  </Panel>;
}

function ApprovalView({ spec }: { spec: ModuleSpec }) {
  const { data, loading, error, reload } = useLoad<MasterRecord[]>(`${BASE}/modules/${spec.module}`);
  const [tab, setTab] = useState("in_review");
  const rows = (data ?? []).filter((row) => row.status === tab);
  const count = (status: string) => (data ?? []).filter((row) => row.status === status).length;
  return <div className="space-y-4">
    <Hint>Quy trình: Nháp → Gửi duyệt → Duyệt → Phát hành. Sửa một model đã phát hành sẽ tạo version nháp mới.</Hint>
    <Tabs tabs={["in_review", "approved", "published", "draft", "retired"].map((status) => ({ key: status, label: STATUS_LABELS[status], count: status === "in_review" || status === "approved" ? count(status) : null }))} value={tab} onChange={setTab} />
    <LoadState loading={loading} error={error} onRetry={reload} />
    <DataTable rows={rows} rowKey={(row) => row.id} loading={loading} minWidth={720} empty="Không có model nào ở trạng thái này."
      columns={[
        { header: spec.codeLabel ?? "Mã", cell: (row) => <span className="font-mono text-xs font-semibold">{row.code}</span> },
        { header: spec.nameLabel ?? "Tên", cell: (row) => row.name },
        { header: "Version", cell: (row) => `v${row.version}` },
        { header: "Cập nhật", cell: (row) => fmtDate(row.updatedAt) },
        { header: "", className: "text-right", cell: (row) => <StatusActions spec={spec} record={row} onChanged={reload} /> },
      ]} />
  </div>;
}

function DetailView({ spec }: { spec: ModuleSpec }) {
  const [id, setId] = useQueryParam("id");
  const { data: rows } = useLoad<MasterRecord[]>(`${BASE}/modules/${spec.module}`);
  const { lookups } = useLookups([spec]);
  const record = rows?.find((row) => row.id === Number(id)) ?? null;
  useEffect(() => { if (!id && rows?.length) setId(String(rows[0].id)); }, [id, rows, setId]);
  const groups = spec.tabs ? spec.tabs.map((tab) => ({ title: tab.label, fields: spec.fields.filter((field) => field.tab === tab.key) })) : [{ title: "Thông tin", fields: spec.fields }];
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      <SelectInput className="max-w-md" value={id} onChange={setId} placeholder={rows?.length ? `— Chọn ${spec.noun} —` : `Chưa có ${spec.noun} nào`} ariaLabel={spec.noun}
        options={(rows ?? []).map((row) => ({ value: row.id, label: `${row.code} · ${row.name}` }))} testId="select-master-detail" />
    </div>
    {record && <>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
        <div className="min-w-0 flex-1"><p className="font-mono text-xs text-muted-foreground">{record.code}</p><p className="text-lg font-black">{record.name}</p></div>
        <StatusPill status={record.status} /><span className="text-xs text-muted-foreground">v{record.version} · cập nhật {fmtDate(record.updatedAt)}</span>
        {spec.module === "parking-model" && (PARKING_MODEL_CODES as readonly string[]).includes(record.code) && <Link href={`/super-admin/parking-lots?create=1&model=${record.code}`}
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground hover:opacity-90" data-testid="link-create-lot-from-model">
          <Plus className="h-3.5 w-3.5" />Tạo bãi theo mô hình này</Link>}
      </div>
      {spec.module === "parking-model" && (PARKING_MODEL_CODES as readonly string[]).includes(record.code) && <p className="text-xs text-muted-foreground" data-testid="text-parking-model-usage">
        Mô hình chuẩn của hệ thống. Bản đã phát hành là bản dùng khi tạo bãi và trong Cấu hình bãi (tên, mô tả, mô hình triển khai). Số làn của MODE_1 đến MODE_4 cố định theo mã.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {groups.filter((group) => group.fields.length).map((group) => <Panel key={group.title} title={group.title}>
          <dl className="space-y-1.5 text-sm">
            {group.fields.map((field) => <div key={field.key} className="grid grid-cols-[110px_1fr] gap-2 sm:grid-cols-[150px_1fr]">
              <dt className="text-muted-foreground">{field.label}</dt>
              <dd className="whitespace-pre-wrap">{field.type === "rows"
                ? <RowsTable field={field} rows={record.attributes[field.key]} lookups={lookups} />
                : displayValue(field, record.attributes[field.key], lookups)}</dd>
            </div>)}
          </dl>
        </Panel>)}
        {(spec.backrefs ?? []).map((backref) => {
          const target = specOf(backref.module);
          const linked = (lookups.records[backref.module] ?? []).filter((row) => Number(row.attributes[backref.field]) === record.id && !row.archivedAt);
          const lotField = target?.fields.find((field) => field.type === "lot");
          return <Panel key={backref.module} title={`${backref.title} (${linked.length})`}>
            {linked.length ? <ul className="space-y-1 text-sm">{linked.map((row) => <li key={row.id} className="flex justify-between gap-2">
              <span><span className="font-mono text-xs">{row.code}</span> · {row.name}</span>
              {lotField && <span className="text-muted-foreground">{displayValue(lotField, row.attributes[lotField.key], lookups)}</span>}
            </li>)}</ul> : <p className="text-sm text-muted-foreground">Chưa có.</p>}
          </Panel>;
        })}
      </div>
    </>}
  </div>;
}

function RowsTable({ field, rows, lookups }: { field: FieldSpec; rows: unknown; lookups: Lookups }) {
  const list = Array.isArray(rows) ? rows as Array<Record<string, unknown>> : [];
  if (!list.length) return <span className="text-muted-foreground">—</span>;
  return <table className="w-full text-xs"><tbody>{list.map((row, index) => <tr key={index} className="border-b last:border-0">
    {(field.columns ?? []).map((column) => <td key={column.key} className="py-1 pr-2">{column.type === "boolean" ? (row[column.key] ? "Bắt buộc" : "Tùy chọn") : displayValue(column, row[column.key], lookups)}</td>)}
  </tr>)}</tbody></table>;
}

function DashboardView({ view }: { view: Extract<ModuleView, { kind: "dashboard" }> }) {
  const { data, loading, error, reload } = useLoad<Array<{ moduleKey: string; status: string; total: number }>>(`${BASE}/summary`);
  const main = useLoad<MasterRecord[]>(`${BASE}/modules/${view.spec.module}`);
  const { lookups } = useLookups([view.spec]);
  const total = (module: string, status?: string) => (data ?? []).filter((row) => row.moduleKey === module && (!status || row.status === status)).reduce((sum, row) => sum + row.total, 0);
  const listSlug = Object.entries(MODULE_VIEWS).find(([, item]) => item.kind === "list" && item.spec.module === view.spec.module && !item.preset && !item.create)?.[0];
  const breakdownField = view.spec.fields.find((field) => field.type === "province") ?? view.spec.fields.find((field) => field.type === "ref" && field.list);
  const breakdown = useMemo(() => {
    if (!breakdownField) return [];
    const counts = new globalThis.Map<string, number>();
    for (const row of main.data ?? []) {
      const key = plainValue(breakdownField, row.attributes[breakdownField.key], lookups) || "—";
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [main.data, breakdownField, lookups]);
  return <div className="space-y-4">
    {view.national && <NationalRegionPanel />}
    <LoadState loading={loading} error={error} onRetry={reload} />
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {view.spec.case
        ? ["open", "in_progress", "resolved", "closed"].map((status) => <Stat key={status} label={`${view.spec.noun} · ${STATUS_LABELS[status]}`} value={total(view.spec.module, status)}
          tone={status === "open" ? "warn" : status === "resolved" ? "good" : undefined} />)
        : view.spec.workflow
        ? ["draft", "in_review", "approved", "published"].map((status) => <Stat key={status} label={`${view.spec.noun} · ${STATUS_LABELS[status]}`} value={total(view.spec.module, status)}
          tone={status === "published" ? "good" : status === "in_review" ? "warn" : undefined} />)
        : view.modules.map((spec) => <Stat key={spec.module} label={`Số ${spec.noun}`} value={total(spec.module)} hint={`${total(spec.module, "active")} đang dùng`} />)}
    </div>
    {view.spec.workflow && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      {view.modules.filter((spec) => spec.module !== view.spec.module).map((spec) => <Stat key={spec.module} label={`Số ${spec.noun}`} value={total(spec.module)} />)}
    </div>}
    {breakdownField && <Panel title={`${view.spec.noun} theo ${breakdownField.label.toLowerCase()}`}>
      {breakdown.length ? <ul className="grid gap-1.5 sm:grid-cols-2">{breakdown.map(([label, count]) => <li key={label} className="flex items-center gap-2 text-sm">
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="h-2 rounded-full bg-emerald-500" style={{ width: `${Math.max(8, (count / Math.max(...breakdown.map((item) => item[1]))) * 120)}px` }} />
        <span className="w-8 text-right font-semibold tabular-nums">{count}</span>
      </li>)}</ul> : <p className="text-sm text-muted-foreground">Chưa có dữ liệu.</p>}
    </Panel>}
    {listSlug && <Link href={`${SUPER_ADMIN_MODULE_PATH}?page=${listSlug}`} className="inline-block text-sm font-semibold text-emerald-700 hover:underline">Mở danh sách {view.spec.noun} →</Link>}
  </div>;
}

export function MasterModuleView({ view }: { view: ModuleView }) {
  switch (view.kind) {
    case "list": return <ListView key={`${view.spec.module}-${view.preset?.value ?? ""}-${view.create ? 1 : 0}`} view={view} />;
    case "history": return <HistoryView spec={view.spec} />;
    case "approval": return <ApprovalView spec={view.spec} />;
    case "detail": return <DetailView spec={view.spec} />;
    case "dashboard": return <DashboardView view={view} />;
  }
}
