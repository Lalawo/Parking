import { useMemo, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Plus, Trash2 } from "lucide-react";
import {
  api, Button, DataTable, Feedback, Field, Hint, LoadState, Modal, Page, Panel, SelectInput, StatusBadge, Tabs, TextArea, TextInput,
  TARGET_TYPE_LABELS, VEHICLE_TYPE_LABELS, fmtDate, fmtMoney, laneLabel, useAction, useCardsRole, useLoad, useQueryParam, useSites, type CardSite, type Column,
} from "./shared";

/**
 * Card Master Data: card types, technologies, UID formats, providers, card products, issuance policies,
 * fee policies and access profiles. Only Super Admin edits the catalogue; a partner configures policies inside
 * its own scope; a Site Admin maintains the access profiles of its site.
 */
export type Master = {
  types: Array<Record<string, any>>; technologies: Array<Record<string, any>>; formats: Array<Record<string, any>>;
  providers: Array<Record<string, any>>; products: Array<Record<string, any>>;
  ruleLabels: Record<string, string>; feeTypeLabels: Record<string, string>;
};
type FieldDef = {
  key: string; label: string; kind?: "text" | "number" | "textarea" | "select"; required?: boolean; hint?: string; createOnly?: boolean;
  options?: (master: Master) => Array<{ value: string | number; label: string }>;
};
type CatalogDef = { key: string; label: string; singular: string; note: string; columns: (master: Master) => Array<Column<Record<string, any>>>; fields: FieldDef[] };

const KIND_LABELS: Record<string, string> = { RFID: "RFID", NFC: "NFC", QR: "Mã QR", UHF: "UHF tầm xa" };
const CATALOGS: CatalogDef[] = [
  {
    key: "types", label: "Loại thẻ", singular: "loại thẻ",
    note: "Loại thẻ nói thẻ dùng cho đối tượng nào. Vé tháng, quý, năm không phải loại thẻ mà là quyền gửi xe gắn vào thẻ.",
    columns: () => [
      { header: "Mã", cell: (row) => <span className="font-mono text-xs">{row.code}</span> },
      { header: "Tên loại thẻ", cell: (row) => <span className="font-medium">{row.name}</span> },
      { header: "Đối tượng mặc định", cell: (row) => TARGET_TYPE_LABELS[row.defaultTargetType] ?? row.defaultTargetType },
      { header: "Mô tả", cell: (row) => <span className="text-xs text-muted-foreground">{row.description ?? "—"}</span> },
    ],
    fields: [
      { key: "code", label: "Mã", required: true, hint: "Chữ, số, dấu chấm, gạch. VD: CONTRACTOR" },
      { key: "name", label: "Tên loại thẻ", required: true },
      { key: "defaultTargetType", label: "Đối tượng mặc định", kind: "select", options: () => Object.entries(TARGET_TYPE_LABELS).map(([value, label]) => ({ value, label })) },
      { key: "sortOrder", label: "Thứ tự hiển thị", kind: "number" },
      { key: "description", label: "Mô tả", kind: "textarea" },
    ],
  },
  {
    key: "technologies", label: "Công nghệ", singular: "công nghệ thẻ",
    note: "Công nghệ quyết định loại đầu đọc đọc được thẻ. Biển số (ANPR) là phương thức đối chiếu thêm, không phải thẻ.",
    columns: () => [
      { header: "Mã", cell: (row) => <span className="font-mono text-xs">{row.code}</span> },
      { header: "Tên công nghệ", cell: (row) => <span className="font-medium">{row.name}</span> },
      { header: "Kiểu nhận diện", cell: (row) => KIND_LABELS[row.credentialKind] ?? row.credentialKind },
      { header: "Mô tả", cell: (row) => <span className="text-xs text-muted-foreground">{row.description ?? "—"}</span> },
    ],
    fields: [
      { key: "code", label: "Mã", required: true },
      { key: "name", label: "Tên công nghệ", required: true },
      { key: "credentialKind", label: "Kiểu nhận diện", kind: "select", required: true, options: () => Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label })) },
      { key: "description", label: "Mô tả", kind: "textarea" },
    ],
  },
  {
    key: "formats", label: "Định dạng mã", singular: "định dạng mã thẻ",
    note: "Quy tắc kiểm tra UID khi nhập thẻ vào kho. UID không đúng định dạng của sản phẩm sẽ bị từ chối nhập.",
    columns: (master) => [
      { header: "Mã", cell: (row) => <span className="font-mono text-xs">{row.code}</span> },
      { header: "Tên định dạng", cell: (row) => <span className="font-medium">{row.name}</span> },
      { header: "Công nghệ", cell: (row) => master.technologies.find((tech) => tech.id === row.technologyId)?.name ?? "Mọi công nghệ" },
      { header: "Quy tắc UID", cell: (row) => <span className="font-mono text-xs">{row.uidPattern}</span> },
      { header: "Ví dụ", cell: (row) => <span className="font-mono text-xs">{row.example ?? "—"}</span> },
    ],
    fields: [
      { key: "code", label: "Mã", required: true },
      { key: "name", label: "Tên định dạng", required: true },
      { key: "technologyId", label: "Công nghệ", kind: "select", options: (master) => master.technologies.map((tech) => ({ value: tech.id, label: tech.name })) },
      { key: "uidPattern", label: "Quy tắc UID (biểu thức chính quy)", required: true, hint: "VD: ^[0-9A-F]{8,20}$" },
      { key: "serialPattern", label: "Quy tắc số serial" },
      { key: "example", label: "Ví dụ UID hợp lệ" },
    ],
  },
  {
    key: "providers", label: "Nhà cung cấp", singular: "nhà cung cấp thẻ",
    note: "Đơn vị bán hoặc in thẻ. Mỗi lô thẻ nhập kho ghi nhận nhà cung cấp để truy vết khi thẻ lỗi.",
    columns: () => [
      { header: "Mã", cell: (row) => <span className="font-mono text-xs">{row.code}</span> },
      { header: "Tên nhà cung cấp", cell: (row) => <span className="font-medium">{row.name}</span> },
      { header: "Liên hệ", cell: (row) => [row.contactName, row.contactPhone, row.contactEmail].filter(Boolean).join(" · ") || "—" },
      { header: "Mã số thuế", cell: (row) => row.taxCode ?? "—" },
    ],
    fields: [
      { key: "code", label: "Mã", required: true },
      { key: "name", label: "Tên nhà cung cấp", required: true },
      { key: "contactName", label: "Người liên hệ" },
      { key: "contactPhone", label: "Điện thoại" },
      { key: "contactEmail", label: "Email" },
      { key: "taxCode", label: "Mã số thuế" },
      { key: "address", label: "Địa chỉ" },
      { key: "notes", label: "Ghi chú", kind: "textarea" },
    ],
  },
  {
    key: "products", label: "Sản phẩm thẻ", singular: "sản phẩm thẻ",
    note: "Sản phẩm thẻ = loại thẻ + công nghệ + định dạng mã + nhà cung cấp. Kho, phân bổ và cấp thẻ đều làm việc theo sản phẩm.",
    columns: () => [
      { header: "Mã sản phẩm", cell: (row) => <span className="font-mono text-xs">{row.productCode}</span> },
      { header: "Tên sản phẩm", cell: (row) => <span className="font-medium">{row.name}</span> },
      { header: "Loại thẻ", cell: (row) => row.cardTypeName ?? "—" },
      { header: "Công nghệ", cell: (row) => row.technologyName ?? "—" },
      { header: "Định dạng", cell: (row) => row.formatName ?? "—" },
      { header: "Nhà cung cấp", cell: (row) => row.providerName ?? "—" },
      { header: "Giá nhập", cell: (row) => row.unitCost === null ? "—" : fmtMoney(row.unitCost), className: "text-right" },
    ],
    fields: [
      { key: "productCode", label: "Mã sản phẩm", required: true },
      { key: "name", label: "Tên sản phẩm", required: true },
      { key: "cardTypeId", label: "Loại thẻ", kind: "select", required: true, options: (master) => master.types.filter((type) => type.status === "active").map((type) => ({ value: type.id, label: type.name })) },
      { key: "technologyId", label: "Công nghệ", kind: "select", required: true, options: (master) => master.technologies.filter((tech) => tech.status === "active").map((tech) => ({ value: tech.id, label: tech.name })) },
      { key: "formatId", label: "Định dạng mã", kind: "select", options: (master) => master.formats.map((format) => ({ value: format.id, label: format.name })) },
      { key: "providerId", label: "Nhà cung cấp", kind: "select", options: (master) => master.providers.map((provider) => ({ value: provider.id, label: provider.name })) },
      { key: "unitCost", label: "Giá nhập mỗi thẻ (đ)", kind: "number" },
      { key: "description", label: "Mô tả", kind: "textarea" },
    ],
  },
];
const NUMERIC_KEYS = new Set(["technologyId", "cardTypeId", "formatId", "providerId", "unitCost", "sortOrder"]);

function CatalogTab({ def, master, canEdit, onChanged }: { def: CatalogDef; master: Master; canEdit: boolean; onChanged: () => void }) {
  const rows = (master as unknown as Record<string, Array<Record<string, any>>>)[def.key];
  const [editing, setEditing] = useState<Record<string, any> | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const action = useAction(onChanged);
  const open = (row: Record<string, any> | null) => {
    setForm(Object.fromEntries(def.fields.map((field) => [field.key, row?.[field.key] === null || row?.[field.key] === undefined ? "" : String(row[field.key])])));
    setEditing(row ?? {});
    action.setError("");
  };
  const save = async () => {
    const body: Record<string, unknown> = {};
    for (const field of def.fields) {
      const value = (form[field.key] ?? "").trim();
      if (!value) { if (field.required) { action.setError(`Nhập ${field.label.toLowerCase()}.`); return; } continue; }
      body[field.key] = NUMERIC_KEYS.has(field.key) ? Number(value) : value;
    }
    const saved = await action.run(() => api(`/cards/${def.key}${editing?.id ? `/${editing.id}` : ""}`, { method: editing?.id ? "PATCH" : "POST", body }),
      editing?.id ? `Đã cập nhật ${def.singular}.` : `Đã thêm ${def.singular}.`);
    if (saved) setEditing(null);
  };
  const toggle = (row: Record<string, any>) => action.run(() => api(`/cards/${def.key}/${row.id}`, { method: "PATCH", body: { status: row.status === "active" ? "inactive" : "active" } }),
    row.status === "active" ? "Đã ngừng sử dụng. Dữ liệu cũ vẫn được giữ." : "Đã bật lại.");
  const columns: Array<Column<Record<string, any>>> = [
    ...def.columns(master),
    { header: "Trạng thái", cell: (row) => <StatusBadge status={row.status} label={row.status === "active" ? "Đang dùng" : "Ngừng dùng"} /> },
    ...(canEdit ? [{ header: "", className: "text-right", cell: (row: Record<string, any>) => <span className="flex justify-end gap-1.5">
      <Button type="button" size="sm" variant="outline" onClick={() => open(row)}>Sửa</Button>
      <Button type="button" size="sm" variant="ghost" disabled={action.busy} onClick={() => void toggle(row)}>{row.status === "active" ? "Ngừng" : "Bật"}</Button>
    </span> }] : []),
  ];
  return <Panel title={def.label} description={def.note} testId={`panel-catalog-${def.key}`}
    actions={canEdit && <Button type="button" data-testid={`button-add-${def.key}`} onClick={() => open(null)}><Plus className="mr-1.5 h-4 w-4" />Thêm {def.singular}</Button>}>
    <div className="space-y-3">
      {!editing && <Feedback error={action.error} notice={action.notice} />}
      {!canEdit && <Hint>Danh mục thẻ do Super Admin quản lý cho toàn hệ thống. Bạn xem để chọn đúng sản phẩm khi nhập, phân bổ và cấp thẻ.</Hint>}
      <DataTable rows={rows} rowKey={(row) => row.id} columns={columns} minWidth={860} />
    </div>
    <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing?.id ? `Sửa ${def.singular}` : `Thêm ${def.singular}`} size="lg"
      footer={<><Button type="button" variant="outline" onClick={() => setEditing(null)}>Hủy</Button><Button type="button" data-testid="button-save-catalog" disabled={action.busy} onClick={() => void save()}>{action.busy ? "Đang lưu…" : "Lưu"}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {def.fields.map((field) => <Field key={field.key} label={field.label} required={field.required} hint={field.hint} className={field.kind === "textarea" ? "sm:col-span-2" : ""}>
          {field.kind === "select"
            ? <SelectInput value={form[field.key] ?? ""} onChange={(value) => setForm({ ...form, [field.key]: value })} placeholder={field.required ? "Chọn" : "Không chọn"} options={field.options?.(master) ?? []} />
            : field.kind === "textarea"
              ? <TextArea value={form[field.key] ?? ""} onChange={(event) => setForm({ ...form, [field.key]: event.target.value })} />
              : <TextInput data-testid={`input-catalog-${field.key}`} type={field.kind === "number" ? "number" : "text"} min={0} value={form[field.key] ?? ""} onChange={(event) => setForm({ ...form, [field.key]: event.target.value })} />}
        </Field>)}
      </div>
      <Feedback error={action.error} />
    </Modal>
  </Panel>;
}

// ───────────── Scope picker shared by policies, fees and access profiles ─────────────

type ScopeDraft = { scopeType: string; partnerId: string; lotId: string };
function useScopeOptions(sites: CardSite[]) {
  const { isSuper, isPartner, isSite, user } = useCardsRole();
  const partners = useMemo(() => [...new Map(sites.filter((site) => site.partnerId).map((site) => [site.partnerId!, site.partnerName ?? `Đối tác #${site.partnerId}`])).entries()]
    .map(([value, label]) => ({ value, label })), [sites]);
  const scopeTypes = [
    ...(isSuper ? [{ value: "GLOBAL", label: "Toàn quốc" }] : []),
    ...(isSuper || isPartner ? [{ value: "PARTNER", label: "Một đối tác" }] : []),
    { value: "SITE", label: "Một bãi xe" },
  ];
  const initial: ScopeDraft = {
    scopeType: isSuper ? "GLOBAL" : isPartner ? "PARTNER" : "SITE",
    partnerId: isPartner && user?.partnerId ? String(user.partnerId) : "",
    lotId: isSite && sites[0] ? String(sites[0].siteId) : "",
  };
  return { partners, scopeTypes, initial, isSuper, isPartner };
}
function ScopeFields({ scope, onChange, sites, options }: { scope: ScopeDraft; onChange: (scope: ScopeDraft) => void; sites: CardSite[]; options: ReturnType<typeof useScopeOptions> }) {
  return <>
    <Field label="Phạm vi áp dụng" required hint="Chính sách hẹp hơn thắng chính sách rộng hơn: bãi, rồi đối tác, rồi toàn quốc.">
      <SelectInput testId="select-scope-type" value={scope.scopeType} onChange={(scopeType) => onChange({ ...scope, scopeType })} options={options.scopeTypes} />
    </Field>
    {scope.scopeType === "PARTNER" && <Field label="Đối tác" required>
      <SelectInput value={scope.partnerId} onChange={(partnerId) => onChange({ ...scope, partnerId })} placeholder="Chọn đối tác" disabled={options.isPartner} options={options.partners} />
    </Field>}
    {scope.scopeType === "SITE" && <Field label="Bãi xe" required>
      <SelectInput testId="select-scope-site" value={scope.lotId} onChange={(lotId) => onChange({ ...scope, lotId })} placeholder="Chọn bãi xe" options={sites.map((site) => ({ value: site.siteId, label: site.name }))} />
    </Field>}
  </>;
}
const scopeBody = (scope: ScopeDraft) => ({
  scopeType: scope.scopeType,
  ...(scope.scopeType === "PARTNER" && scope.partnerId ? { partnerId: Number(scope.partnerId) } : {}),
  ...(scope.scopeType === "SITE" && scope.lotId ? { lotId: Number(scope.lotId) } : {}),
});
const scopeText = (row: { scopeType: string; lotName?: string | null; partnerId?: number | null; lotId?: number | null }, sites: CardSite[]) =>
  row.scopeType === "GLOBAL" ? "Toàn quốc"
    : row.scopeType === "PARTNER" ? `Đối tác: ${sites.find((site) => site.partnerId === row.partnerId)?.partnerName ?? `#${row.partnerId}`}`
      : `Bãi: ${row.lotName ?? sites.find((site) => site.siteId === row.lotId)?.name ?? `#${row.lotId}`}`;

// ───────────── Policies ─────────────

type Policy = { id: number; code: string; name: string; scopeType: string; partnerId: number | null; lotId: number | null; cardTypeId: number | null; status: string; version: number; description: string | null; lotName: string | null; rules: Array<{ ruleType: string; ruleValue: string; label: string }>; canEdit: boolean };
type PolicyList = { items: Policy[]; defaults: Record<string, boolean | number | null>; ruleLabels: Record<string, string> };

function PoliciesTab({ master, sites }: { master: Master; sites: CardSite[] }) {
  const list = useLoad<PolicyList>("/cards/policies");
  const options = useScopeOptions(sites);
  const canCreate = options.isSuper || options.isPartner;
  const [editing, setEditing] = useState<Policy | "new" | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [cardTypeId, setCardTypeId] = useState("");
  const [scope, setScope] = useState<ScopeDraft>(options.initial);
  const [rules, setRules] = useState<Record<string, string>>({});
  const action = useAction(list.reload);
  const defaults = list.data?.defaults ?? {};
  const open = (policy: Policy | null) => {
    setEditing(policy ?? "new");
    setName(policy?.name ?? ""); setDescription(policy?.description ?? ""); setCardTypeId(policy?.cardTypeId ? String(policy.cardTypeId) : "");
    setScope(policy ? { scopeType: policy.scopeType, partnerId: policy.partnerId ? String(policy.partnerId) : "", lotId: policy.lotId ? String(policy.lotId) : "" } : options.initial);
    setRules(Object.fromEntries((policy?.rules ?? []).map((rule) => [rule.ruleType, rule.ruleValue])));
    action.setError("");
  };
  const save = async () => {
    if (name.trim().length < 2) { action.setError("Nhập tên chính sách."); return; }
    const ruleBody = Object.fromEntries(Object.entries(rules).filter(([, value]) => value.trim() !== "").map(([key, value]) => [key, typeof defaults[key] === "number" ? Number(value) : value]));
    const isNew = editing === "new";
    const saved = await action.run(() => isNew
      ? api("/cards/policies", { body: { name: name.trim(), ...scopeBody(scope), ...(cardTypeId ? { cardTypeId: Number(cardTypeId) } : {}), ...(description.trim() ? { description: description.trim() } : {}), rules: ruleBody } })
      : api(`/cards/policies/${(editing as Policy).id}`, { method: "PATCH", body: { name: name.trim(), description: description.trim(), rules: ruleBody } }),
    isNew ? "Đã tạo chính sách. Gói đồng bộ của các bãi liên quan sẽ được tạo lại." : "Đã cập nhật chính sách và tăng phiên bản.");
    if (saved) setEditing(null);
  };
  const toggle = (policy: Policy) => action.run(() => api(`/cards/policies/${policy.id}`, { method: "PATCH", body: { status: policy.status === "active" ? "inactive" : "active" } }),
    policy.status === "active" ? "Đã tắt chính sách." : "Đã bật chính sách.");

  return <Panel title="Chính sách cấp và sử dụng thẻ" testId="panel-policies"
    description="Quy tắc về chia sẻ thẻ, số thẻ tối đa của một chủ thể, duyệt trước khi cấp, đối chiếu biển số, thời gian dùng ngoại tuyến."
    actions={canCreate && <Button type="button" data-testid="button-add-policy" onClick={() => open(null)}><Plus className="mr-1.5 h-4 w-4" />Thêm chính sách</Button>}>
    <div className="space-y-3">
      {editing === null && <Feedback error={action.error} notice={action.notice} />}
      <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
      {!canCreate && <Hint>Chính sách do Super Admin và Đối tác cấu hình. Site Admin thiết lập trong giới hạn này ở tab "Hồ sơ quyền ra vào".</Hint>}
      {(list.data?.items ?? []).map((policy) => <article key={policy.id} className="rounded-xl border p-4" data-testid={`policy-${policy.id}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-semibold">{policy.name} <span className="ml-1 font-mono text-[11px] text-muted-foreground">{policy.code} · v{policy.version}</span></p>
            <p className="text-xs text-muted-foreground">{scopeText(policy, sites)} · {policy.cardTypeId ? master.types.find((type) => type.id === policy.cardTypeId)?.name : "Mọi loại thẻ"}{policy.description ? ` · ${policy.description}` : ""}</p>
          </div>
          <div className="flex items-center gap-1.5">
            <StatusBadge status={policy.status} label={policy.status === "active" ? "Đang áp dụng" : "Đã tắt"} />
            {policy.canEdit && <>
              <Button type="button" size="sm" variant="outline" onClick={() => open(policy)}>Sửa</Button>
              <Button type="button" size="sm" variant="ghost" disabled={action.busy} onClick={() => void toggle(policy)}>{policy.status === "active" ? "Tắt" : "Bật"}</Button>
            </>}
          </div>
        </div>
        <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {policy.rules.map((rule) => <li key={rule.ruleType} className="flex justify-between gap-3 border-b border-dashed py-1">
            <span className="text-muted-foreground">{rule.label}</span>
            <span className="font-semibold">{rule.ruleValue === "true" ? "Có" : rule.ruleValue === "false" ? "Không" : rule.ruleValue}</span>
          </li>)}
          {!policy.rules.length && <li className="text-muted-foreground">Chưa đặt quy tắc riêng, dùng giá trị của cấp rộng hơn.</li>}
        </ul>
      </article>)}
    </div>
    <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "Thêm chính sách thẻ" : "Sửa chính sách thẻ"} size="lg"
      description="Để trống một quy tắc nếu muốn dùng giá trị của chính sách cấp rộng hơn."
      footer={<><Button type="button" variant="outline" onClick={() => setEditing(null)}>Hủy</Button><Button type="button" data-testid="button-save-policy" disabled={action.busy} onClick={() => void save()}>{action.busy ? "Đang lưu…" : "Lưu chính sách"}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Tên chính sách" required className="sm:col-span-2"><TextInput data-testid="input-policy-name" value={name} onChange={(event) => setName(event.target.value)} /></Field>
        {editing === "new" && <>
          <ScopeFields scope={scope} onChange={setScope} sites={sites} options={options} />
          <Field label="Loại thẻ"><SelectInput value={cardTypeId} onChange={setCardTypeId} placeholder="Mọi loại thẻ" options={master.types.map((type) => ({ value: type.id, label: type.name }))} /></Field>
        </>}
        <Field label="Mô tả" className="sm:col-span-2"><TextInput value={description} onChange={(event) => setDescription(event.target.value)} /></Field>
      </div>
      <div className="space-y-2 rounded-lg border p-3">
        <p className="text-xs font-semibold text-muted-foreground">Quy tắc</p>
        {Object.entries(list.data?.ruleLabels ?? {}).map(([key, label]) => {
          const fallback = defaults[key];
          const fallbackText = fallback === null || fallback === undefined ? "không giới hạn" : fallback === true ? "Có" : fallback === false ? "Không" : String(fallback);
          return <div key={key} className="grid items-center gap-2 sm:grid-cols-[1fr_180px]">
            <span className="text-sm">{label}<span className="ml-1 text-[11px] text-muted-foreground">(mặc định hệ thống: {fallbackText})</span></span>
            {typeof fallback === "boolean"
              ? <SelectInput testId={`rule-${key}`} value={rules[key] ?? ""} onChange={(value) => setRules({ ...rules, [key]: value })} placeholder="Theo cấp rộng hơn" options={[{ value: "true", label: "Có" }, { value: "false", label: "Không" }]} />
              : <TextInput data-testid={`rule-${key}`} type={typeof fallback === "number" ? "number" : "text"} min={0} value={rules[key] ?? ""} onChange={(event) => setRules({ ...rules, [key]: event.target.value })}
                placeholder={key === "ALLOWED_TARGET_TYPES" ? "VD: CUSTOMER,RESIDENT" : "Theo cấp rộng hơn"} />}
          </div>;
        })}
      </div>
      <Feedback error={action.error} />
    </Modal>
  </Panel>;
}

// ───────────── Fee policies ─────────────

type FeePolicy = { id: number; scopeType: string; partnerId: number | null; lotId: number | null; cardTypeId: number | null; feeType: string; amount: string; status: string; effectiveFrom: string | null; effectiveTo: string | null; feeTypeLabel: string; lotName: string | null; canEdit: boolean };
const FEE_TYPES = ["ISSUE_FEE", "REPLACEMENT_FEE", "LOST_CARD_FEE", "DAMAGED_CARD_FEE", "DEPOSIT"];

export function FeesTab({ master, sites }: { master: Master; sites: CardSite[] }) {
  const list = useLoad<{ items: FeePolicy[] }>("/cards/fee-policies");
  const options = useScopeOptions(sites);
  const canCreate = options.isSuper || options.isPartner;
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<ScopeDraft>(options.initial);
  const [form, setForm] = useState({ feeType: "ISSUE_FEE", amount: "", cardTypeId: "", effectiveFrom: "", effectiveTo: "" });
  const action = useAction(list.reload);
  const save = async () => {
    if (form.amount.trim() === "" || Number(form.amount) < 0) { action.setError("Nhập số tiền (0 nếu miễn phí)."); return; }
    const saved = await action.run(() => api("/cards/fee-policies", { body: {
      ...scopeBody(scope), feeType: form.feeType, amount: Number(form.amount), ...(form.cardTypeId ? { cardTypeId: Number(form.cardTypeId) } : {}),
      ...(form.effectiveFrom ? { effectiveFrom: form.effectiveFrom } : {}), ...(form.effectiveTo ? { effectiveTo: form.effectiveTo } : {}),
    } }), "Đã thêm mức phí.");
    if (saved) setOpen(false);
  };
  const toggle = (fee: FeePolicy) => action.run(() => api(`/cards/fee-policies/${fee.id}`, { method: "PATCH", body: { status: fee.status === "active" ? "inactive" : "active" } }), "Đã cập nhật mức phí.");
  return <Panel title="Biểu phí thẻ và tiền cọc" testId="panel-fees"
    description="Mức phí gợi ý khi cấp, đổi thẻ và tiền cọc. Khoản thu thực tế được ghi thành phiếu thu của thẻ và đi theo sổ thu chung của bãi."
    actions={canCreate && <Button type="button" data-testid="button-add-fee" onClick={() => { setOpen(true); action.setError(""); }}><Plus className="mr-1.5 h-4 w-4" />Thêm mức phí</Button>}>
    <div className="space-y-3">
      {!open && <Feedback error={action.error} notice={action.notice} />}
      <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
      <DataTable rows={list.data?.items ?? []} rowKey={(row) => row.id} minWidth={820} empty="Chưa có mức phí nào. Khi chưa cấu hình, phí gợi ý là 0 đ và người cấp thẻ tự nhập." columns={[
        { header: "Khoản phí", cell: (row) => <span className="font-medium">{row.feeTypeLabel}</span> },
        { header: "Phạm vi", cell: (row) => scopeText(row, sites) },
        { header: "Loại thẻ", cell: (row) => row.cardTypeId ? master.types.find((type) => type.id === row.cardTypeId)?.name ?? "—" : "Mọi loại thẻ" },
        { header: "Số tiền", cell: (row) => fmtMoney(row.amount), className: "text-right" },
        { header: "Hiệu lực", cell: (row) => `${fmtDate(row.effectiveFrom)} – ${fmtDate(row.effectiveTo)}` },
        { header: "Trạng thái", cell: (row) => <StatusBadge status={row.status} label={row.status === "active" ? "Đang áp dụng" : "Đã tắt"} /> },
        { header: "", className: "text-right", cell: (row) => row.canEdit ? <Button type="button" size="sm" variant="ghost" disabled={action.busy} onClick={() => void toggle(row)}>{row.status === "active" ? "Tắt" : "Bật"}</Button> : null },
      ]} />
    </div>
    <Modal open={open} onClose={() => setOpen(false)} title="Thêm mức phí thẻ"
      footer={<><Button type="button" variant="outline" onClick={() => setOpen(false)}>Hủy</Button><Button type="button" data-testid="button-save-fee" disabled={action.busy} onClick={() => void save()}>Lưu</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Khoản phí" required><SelectInput value={form.feeType} onChange={(feeType) => setForm({ ...form, feeType })} options={FEE_TYPES.map((type) => ({ value: type, label: master.feeTypeLabels[type] ?? type }))} /></Field>
        <Field label="Số tiền (đ)" required><TextInput data-testid="input-fee-amount" type="number" min={0} value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} /></Field>
        <ScopeFields scope={scope} onChange={setScope} sites={sites} options={options} />
        <Field label="Loại thẻ"><SelectInput value={form.cardTypeId} onChange={(cardTypeId) => setForm({ ...form, cardTypeId })} placeholder="Mọi loại thẻ" options={master.types.map((type) => ({ value: type.id, label: type.name }))} /></Field>
        <Field label="Áp dụng từ"><TextInput type="date" value={form.effectiveFrom} onChange={(event) => setForm({ ...form, effectiveFrom: event.target.value })} /></Field>
        <Field label="Áp dụng đến"><TextInput type="date" value={form.effectiveTo} onChange={(event) => setForm({ ...form, effectiveTo: event.target.value })} /></Field>
      </div>
      <Feedback error={action.error} />
    </Modal>
  </Panel>;
}

// ───────────── Access profiles ─────────────

type ProfileRule = { ruleType: string; ruleValue: string };
type Profile = { id: number; code: string; name: string; scopeType: string; partnerId: number | null; lotId: number | null; description: string | null; status: string; version: number; rules: ProfileRule[] };
const RULE_TYPE_LABELS: Record<string, string> = {
  LANE: "Chỉ các làn", DENY_LANE: "Cấm làn", DIRECTION: "Chỉ chiều", VEHICLE_TYPE: "Chỉ loại xe", ZONE: "Khu vực", SCHEDULE: "Khung giờ",
};
function ruleText(rule: ProfileRule): ReactNode {
  if (rule.ruleType === "LANE" || rule.ruleType === "DENY_LANE") return laneLabel(rule.ruleValue.toLowerCase());
  if (rule.ruleType === "DIRECTION") return rule.ruleValue === "ENTRY" ? "Vào" : rule.ruleValue === "EXIT" ? "Ra" : rule.ruleValue;
  if (rule.ruleType === "VEHICLE_TYPE") return VEHICLE_TYPE_LABELS[rule.ruleValue.toLowerCase()] ?? rule.ruleValue;
  if (rule.ruleType === "SCHEDULE") {
    const [days, hours] = rule.ruleValue.split("@");
    return `Thứ ${days?.split(",").map((day) => (day === "7" ? "CN" : Number(day) + 1)).join(", ")} · ${hours ?? ""}`;
  }
  return rule.ruleValue;
}

export function ProfilesTab({ sites }: { sites: CardSite[] }) {
  const list = useLoad<{ items: Profile[] }>("/cards/access-profiles");
  const options = useScopeOptions(sites);
  const [editing, setEditing] = useState<Profile | "new" | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [scope, setScope] = useState<ScopeDraft>({ ...options.initial, scopeType: "SITE" });
  const [rules, setRules] = useState<ProfileRule[]>([]);
  const [draft, setDraft] = useState({ ruleType: "LANE", value: "", days: "1,2,3,4,5", from: "06:00", to: "22:00" });
  const action = useAction(list.reload);
  const site = sites.find((item) => String(item.siteId) === scope.lotId);
  const open = (profile: Profile | null) => {
    setEditing(profile ?? "new"); setName(profile?.name ?? ""); setDescription(profile?.description ?? "");
    setScope(profile ? { scopeType: profile.scopeType, partnerId: profile.partnerId ? String(profile.partnerId) : "", lotId: profile.lotId ? String(profile.lotId) : "" }
      : { ...options.initial, scopeType: "SITE", lotId: options.initial.lotId || (sites.length === 1 ? String(sites[0].siteId) : "") });
    setRules(profile?.rules.map((rule) => ({ ruleType: rule.ruleType, ruleValue: rule.ruleValue })) ?? []);
    action.setError("");
  };
  const addRule = () => {
    const value = draft.ruleType === "SCHEDULE" ? `${draft.days}@${draft.from}-${draft.to}` : draft.value.trim();
    if (!value) return;
    if (!rules.some((rule) => rule.ruleType === draft.ruleType && rule.ruleValue.toUpperCase() === value.toUpperCase())) setRules([...rules, { ruleType: draft.ruleType, ruleValue: value }]);
    setDraft({ ...draft, value: "" });
  };
  const save = async () => {
    if (name.trim().length < 2) { action.setError("Nhập tên hồ sơ."); return; }
    const isNew = editing === "new";
    const saved = await action.run(() => isNew
      ? api("/cards/access-profiles", { body: { name: name.trim(), ...scopeBody(scope), ...(description.trim() ? { description: description.trim() } : {}), rules } })
      : api(`/cards/access-profiles/${(editing as Profile).id}`, { method: "PATCH", body: { name: name.trim(), description: description.trim(), rules } }),
    isNew ? "Đã tạo hồ sơ quyền ra vào." : "Đã cập nhật hồ sơ và tăng phiên bản.");
    if (saved) setEditing(null);
  };
  const laneOptions = (site?.lanes ?? []).map((lane) => ({ value: lane.key, label: lane.label }));
  return <Panel title="Hồ sơ quyền ra vào" testId="panel-profiles"
    description="Bộ quy tắc giới hạn làn, chiều, loại xe, khu vực và khung giờ. Gắn hồ sơ vào quyền gửi xe để áp dụng tại cổng."
    actions={<Button type="button" data-testid="button-add-profile" onClick={() => open(null)}><Plus className="mr-1.5 h-4 w-4" />Thêm hồ sơ</Button>}>
    <div className="space-y-3">
      {editing === null && <Feedback error={action.error} notice={action.notice} />}
      <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
      <DataTable rows={list.data?.items ?? []} rowKey={(row) => row.id} minWidth={820} empty="Chưa có hồ sơ nào. Quyền gửi xe không gắn hồ sơ được dùng mọi làn của bãi." columns={[
        { header: "Hồ sơ", cell: (row) => <div><p className="font-medium">{row.name}</p><p className="font-mono text-[11px] text-muted-foreground">{row.code} · v{row.version}</p></div> },
        { header: "Phạm vi", cell: (row) => scopeText(row, sites) },
        { header: "Quy tắc", cell: (row) => row.rules.length
          ? <ul className="space-y-0.5 text-xs">{row.rules.map((rule, index) => <li key={index}><span className="text-muted-foreground">{RULE_TYPE_LABELS[rule.ruleType] ?? rule.ruleType}:</span> {ruleText(rule)}</li>)}</ul>
          : <span className="text-xs text-muted-foreground">Không giới hạn</span> },
        { header: "Trạng thái", cell: (row) => <StatusBadge status={row.status} label={row.status === "active" ? "Đang dùng" : "Ngừng dùng"} /> },
        { header: "", className: "text-right", cell: (row) => <span className="flex justify-end gap-1.5">
          <Button type="button" size="sm" variant="outline" onClick={() => open(row)}>Sửa</Button>
          <Button type="button" size="sm" variant="ghost" disabled={action.busy}
            onClick={() => void action.run(() => api(`/cards/access-profiles/${row.id}`, { method: "PATCH", body: { status: row.status === "active" ? "inactive" : "active" } }), "Đã cập nhật hồ sơ.")}>{row.status === "active" ? "Ngừng" : "Bật"}</Button>
        </span> },
      ]} />
    </div>
    <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "Thêm hồ sơ quyền ra vào" : "Sửa hồ sơ quyền ra vào"} size="lg"
      footer={<><Button type="button" variant="outline" onClick={() => setEditing(null)}>Hủy</Button><Button type="button" data-testid="button-save-profile" disabled={action.busy} onClick={() => void save()}>Lưu hồ sơ</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Tên hồ sơ" required className="sm:col-span-2"><TextInput data-testid="input-profile-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="VD: Cư dân tòa A, chỉ làn ô tô" /></Field>
        {editing === "new" && <ScopeFields scope={scope} onChange={setScope} sites={sites} options={options} />}
        <Field label="Mô tả" className="sm:col-span-2"><TextInput value={description} onChange={(event) => setDescription(event.target.value)} /></Field>
      </div>
      <div className="space-y-3 rounded-lg border p-3">
        <p className="text-xs font-semibold text-muted-foreground">Quy tắc (không có quy tắc nào: không giới hạn)</p>
        <ul className="space-y-1 text-sm">
          {rules.map((rule, index) => <li key={index} className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5">
            <span><span className="text-muted-foreground">{RULE_TYPE_LABELS[rule.ruleType]}:</span> {ruleText(rule)}</span>
            <button type="button" aria-label="Xóa quy tắc" onClick={() => setRules(rules.filter((_, position) => position !== index))} className="rounded p-1 hover:bg-muted"><Trash2 className="h-3.5 w-3.5" /></button>
          </li>)}
        </ul>
        <div className="grid items-end gap-2 sm:grid-cols-[170px_1fr_auto]">
          <Field label="Loại quy tắc"><SelectInput testId="select-rule-type" value={draft.ruleType} onChange={(ruleType) => setDraft({ ...draft, ruleType, value: "" })} options={Object.entries(RULE_TYPE_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
          {draft.ruleType === "SCHEDULE"
            ? <div className="grid gap-2 sm:grid-cols-3">
              <Field label="Ngày (1=T2 … 7=CN)"><TextInput value={draft.days} onChange={(event) => setDraft({ ...draft, days: event.target.value })} placeholder="1,2,3,4,5" /></Field>
              <Field label="Từ giờ"><TextInput type="time" value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></Field>
              <Field label="Đến giờ"><TextInput type="time" value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></Field>
            </div>
            : <Field label="Giá trị">
              {draft.ruleType === "LANE" || draft.ruleType === "DENY_LANE"
                ? <SelectInput testId="select-rule-value" value={draft.value} onChange={(value) => setDraft({ ...draft, value })} placeholder={laneOptions.length ? "Chọn làn" : "Chọn bãi xe trước"} options={laneOptions} />
                : draft.ruleType === "DIRECTION"
                  ? <SelectInput testId="select-rule-value" value={draft.value} onChange={(value) => setDraft({ ...draft, value })} placeholder="Chọn chiều" options={[{ value: "ENTRY", label: "Vào" }, { value: "EXIT", label: "Ra" }]} />
                  : draft.ruleType === "VEHICLE_TYPE"
                    ? <SelectInput testId="select-rule-value" value={draft.value} onChange={(value) => setDraft({ ...draft, value })} placeholder="Chọn loại xe" options={Object.entries(VEHICLE_TYPE_LABELS).map(([value, label]) => ({ value: value.toUpperCase(), label }))} />
                    : <TextInput value={draft.value} onChange={(event) => setDraft({ ...draft, value: event.target.value })} placeholder="VD: B1" />}
            </Field>}
          <Button type="button" variant="outline" data-testid="button-add-rule" onClick={addRule}>Thêm quy tắc</Button>
        </div>
      </div>
      <Feedback error={action.error} />
    </Modal>
  </Panel>;
}

// Card Master Data, in the order of the menu: Card Types, Card Technologies (with the UID formats each technology
// reads), Card Products, Card Providers, Card Policies. Fee schedules live under Card Fees & Deposits and access
// profiles under Access Entitlements › Entitlement Rules; their old tab links here still open them.
const MASTER_TABS = [
  { key: "types", label: "Loại thẻ" }, { key: "technologies", label: "Công nghệ thẻ" }, { key: "products", label: "Sản phẩm thẻ" },
  { key: "providers", label: "Nhà cung cấp" }, { key: "policies", label: "Chính sách thẻ" },
];

export default function CardCatalogPage() {
  const { isSuper, base } = useCardsRole();
  const master = useLoad<Master>("/cards/master");
  const { sites } = useSites();
  // Master data is maintained by Super Admin; Partner and Site Admin come here mostly for the policies.
  const [tab, setTab] = useQueryParam("tab", isSuper ? "types" : "policies");
  const current = tab === "formats" ? "technologies" : tab;
  const catalog = (key: string) => CATALOGS.find((item) => item.key === key)!;
  const show = (key: string) => master.data && <CatalogTab key={key} def={catalog(key)} master={master.data} canEdit={isSuper} onChanged={master.reload} />;
  return <Page testId="page-cards-catalog" title="Danh mục và chính sách thẻ"
    description="Dữ liệu gốc của module thẻ: loại thẻ, công nghệ và định dạng mã, sản phẩm thẻ, nhà cung cấp và chính sách cấp, sử dụng thẻ."
    actions={<span className="flex flex-wrap gap-2">
      <Button asChild variant="outline"><Link href={`${base}/finance?tab=fees`}>Biểu phí thẻ</Link></Button>
      <Button asChild variant="outline"><Link href={`${base}/entitlements?tab=rules`}>Hồ sơ quyền ra vào</Link></Button>
    </span>}>
    <Tabs tabs={MASTER_TABS} value={current} onChange={setTab} />
    <LoadState loading={master.loading && !master.data} error={master.error} onRetry={master.reload} />
    {master.data && <>
      {current === "types" && show("types")}
      {current === "technologies" && <div className="space-y-5">{show("technologies")}{show("formats")}</div>}
      {current === "products" && show("products")}
      {current === "providers" && show("providers")}
      {current === "policies" && <PoliciesTab master={master.data} sites={sites} />}
      {current === "fees" && <FeesTab master={master.data} sites={sites} />}
      {current === "profiles" && <ProfilesTab sites={sites} />}
    </>}
  </Page>;
}
