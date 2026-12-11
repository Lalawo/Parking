import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { ArrowRight, Pencil, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  api, Check, DataTable, downloadCsv, Feedback, Field, fmtDate, fmtDateTime, fmtMoney, Hint, LoadState, Modal, Panel, SelectInput, Stat, TextArea, TextInput,
  useAction, useLoad, useQueryParam, VEHICLE_TYPE_LABELS,
} from "@/pages/cards/shared";
import { SUPER_ADMIN_MODULE_PATH } from "@/store/portal-routes";

/**
 * Super Admin · 08 Customer & Vehicle Management, on the platform's real customer data: `customers` (individual),
 * business `organizations`, `vehicles`, card assignments and monthly passes (spec 11 §1). The API is
 * /customer-portal/admin/directory. Process: create the customer → attach vehicles → issue a card or register a
 * monthly pass → follow entries and exits on Vehicle 360.
 */

const BASE = "/customer-portal/admin/directory";
const page = (slug: string, query = "") => `${SUPER_ADMIN_MODULE_PATH}?page=${slug}${query}`;
export const vehicle360Href = (plate: string) => page("vehicle-360", `&plate=${encodeURIComponent(plate)}`);
const customer360Href = (type: OwnerType, id: number) => page("customer-360", `&type=${type}&id=${id}`);

type OwnerType = "individual" | "business";
type Summary = { plates: string[]; activeCards: number; activePasses: number; visits: number; lastVisitAt: string | null; portalLinked: boolean };
type Individual = Summary & { id: number; kind: string; name: string | null; phone: string | null; email: string | null; createdAt: string };
type Business = Summary & { id: number; code: string; name: string; type: string; taxCode: string | null; phone: string | null; email: string | null; address: string; status: string; createdAt: string; employees: number };
type Relation = { ownerType: OwnerType; ownerId: number; vehicleId: number | null; plateNumber: string; vehicleType: string | null; source: "vehicle" | "card" | "pass" | "business_fleet"; reference: string | null; lotId: number | null; validFrom: string | null; validTo: string | null; active: boolean };
type Pass = { id: number; ticketNumber: string; plateNumber: string; vehicleType: string; lotId: number; customerId: number | null; ownerName: string | null; ownerPhone: string | null; parkingUserType: string | null; startsAt: string | null; expiresAt: string | null; monthlyFee: number | null; status: string; membershipStatus: string | null; active: boolean; state: string };
type Directory = { ownerDataVisible: boolean; individuals: Individual[]; businesses: Business[]; relations: Relation[]; passes: Pass[] };
type Lot = { id: number; name: string; city?: string };

const SOURCE_LABELS: Record<Relation["source"], string> = { vehicle: "Hồ sơ xe", card: "Thẻ", pass: "Vé tháng", business_fleet: "Xe doanh nghiệp" };
const PASS_STATE: Record<string, { label: string; tone: string }> = {
  active: { label: "Đang hiệu lực", tone: "bg-emerald-100 text-emerald-800" }, expiring: { label: "Sắp hết hạn", tone: "bg-amber-100 text-amber-800" },
  expired: { label: "Hết hạn", tone: "bg-red-100 text-red-700" }, upcoming: { label: "Chưa bắt đầu", tone: "bg-sky-100 text-sky-800" },
  pending: { label: "Chờ kích hoạt", tone: "bg-amber-50 text-amber-800" }, inactive: { label: "Ngừng / đã kết thúc", tone: "bg-slate-100 text-slate-700" },
};
const pill = (label: string, tone = "bg-slate-100 text-slate-700") => <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{label}</span>;
const todayVn = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
const addDays = (iso: string, days: number) => { const date = new Date(`${iso}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10); };
const passState = (pass: Pass) => pass.active && pass.expiresAt && pass.expiresAt <= addDays(todayVn(), 7) ? "expiring" : pass.state;
const plateLinks = (plates: string[]) => plates.length
  ? <span className="flex flex-wrap gap-1">{plates.map((plate) => <Link key={plate} href={vehicle360Href(plate)} className="rounded border px-1.5 py-0.5 font-mono text-[11px] hover:border-emerald-500">{plate}</Link>)}</span>
  : <span className="text-muted-foreground">—</span>;

function useDirectory() {
  const directory = useLoad<Directory>(BASE);
  const lots = useLoad<Lot[]>("/parking-lots");
  const lotName = (id: number | null) => id === null ? "—" : lots.data?.find((lot) => lot.id === id)?.name ?? `Bãi #${id}`;
  return { ...directory, lotName };
}

function PrivacyNote({ visible }: { visible?: boolean }) {
  if (visible !== false) return null;
  return <Hint tone="warn">Họ tên, điện thoại và email đang được che vì tài khoản của bạn chưa bật quyền xem dữ liệu chủ xe. Bật ở{" "}
    <Link href="/super-admin/tickets" className="font-semibold underline">Vé và chứng từ gửi xe → Quyền dữ liệu nhạy cảm</Link>.</Hint>;
}

function ProcessSteps() {
  const steps: Array<{ title: string; detail: string; href: string }> = [
    { title: "Tạo khách hàng", detail: "Cá nhân theo số điện thoại, doanh nghiệp theo mã số thuế. Không tạo trùng.", href: page("individual-customer") },
    { title: "Gắn xe", detail: "Nhập biển số khi tạo hoặc sửa hồ sơ. Xe chưa có trong Vehicle Master sẽ được tạo.", href: page("customer-vehicle-relationships") },
    { title: "Cấp thẻ / đăng ký vé tháng", detail: "Gán thẻ cho khách hoặc xe, đăng ký vé tháng theo biển số.", href: "/super-admin/cards/assignments?tab=CUSTOMER" },
    { title: "Theo dõi ra vào", detail: "Hồ sơ xe 360°: phiên gửi xe, nhận diện biển số, thẻ, vé tháng, danh sách cấm.", href: page("vehicle-360") },
  ];
  return <Panel title="Quy trình khách hàng và xe" description="4 bước, theo thứ tự. Mỗi bước mở màn hình làm việc đó." testId="panel-customer-process">
    <ol className="grid gap-2 md:grid-cols-4">
      {steps.map((step, index) => <li key={step.title}><Link href={step.href} className="flex h-full items-start gap-3 rounded-xl border p-3 hover:border-emerald-500 hover:bg-muted/40">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-black">{index + 1}</span>
        <span><span className="block text-sm font-bold">{step.title}</span><span className="mt-0.5 block text-xs text-muted-foreground">{step.detail}</span></span>
      </Link></li>)}
    </ol>
  </Panel>;
}

// ───────────── Customer Dashboard ─────────────

export function CustomerDashboard() {
  const { data, loading, error, reload, lotName } = useDirectory();
  const identified = (data?.individuals ?? []).filter((row) => row.kind !== "anonymous");
  const expiring = (data?.passes ?? []).filter((pass) => passState(pass) === "expiring");
  const linkedPlates = new Set((data?.relations ?? []).filter((row) => row.active && row.plateNumber).map((row) => row.plateNumber));
  const recent = [...identified].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
  return <div className="space-y-4">
    <LoadState loading={loading} error={error} onRetry={reload} />
    <PrivacyNote visible={data?.ownerDataVisible} />
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="customer-dashboard-stats">
      <Stat label="Khách hàng cá nhân" value={identified.length} hint={`${(data?.individuals.length ?? 0) - identified.length} khách vãng lai ẩn danh`} href={page("individual-customer")} />
      <Stat label="Khách hàng doanh nghiệp" value={data?.businesses.length ?? 0} hint={`${data?.businesses.filter((row) => row.status === "active").length ?? 0} đang hoạt động`} href={page("business-customer")} />
      <Stat label="Xe gắn với khách hàng" value={linkedPlates.size} href={page("customer-vehicle-relationships")} />
      <Stat label="Tài khoản portal khách hàng" value={[...(data?.individuals ?? []), ...(data?.businesses ?? [])].filter((row) => row.portalLinked).length} href="/super-admin/accounts" />
      <Stat label="Thẻ đang hiệu lực" value={(data?.relations ?? []).filter((row) => row.source === "card" && row.active).length} tone="good" />
      <Stat label="Vé tháng đang hiệu lực" value={(data?.passes ?? []).filter((pass) => pass.active).length} tone="good" href={page("registered-monthly-vehicles")} />
      <Stat label="Vé tháng hết hạn trong 7 ngày" value={expiring.length} tone={expiring.length ? "warn" : undefined} href={page("registered-monthly-vehicles", "&state=expiring")} />
      <Stat label="Vé tháng đã hết hạn" value={(data?.passes ?? []).filter((pass) => pass.state === "expired").length} tone="bad" />
    </div>
    <ProcessSteps />
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Khách hàng mới" actions={<Link href={page("individual-customer")} className="text-xs font-semibold text-emerald-700 hover:underline">Tất cả →</Link>}>
        <DataTable rows={recent} rowKey={(row) => row.id} minWidth={420} empty="Chưa có khách hàng nào."
          columns={[
            { header: "Khách hàng", cell: (row) => <Link href={customer360Href("individual", row.id)} className="font-semibold hover:underline">{row.name ?? `#${row.id}`}</Link> },
            { header: "Xe", cell: (row) => plateLinks(row.plates) },
            { header: "Tạo", cell: (row) => fmtDate(row.createdAt) },
          ]} />
      </Panel>
      <Panel title="Vé tháng sắp hết hạn" description="Hết hạn trong 7 ngày tới: liên hệ khách gia hạn.">
        <DataTable rows={expiring} rowKey={(row) => row.id} minWidth={420} empty="Không có vé nào sắp hết hạn."
          columns={[
            { header: "Biển số", cell: (row) => <Link href={vehicle360Href(row.plateNumber)} className="font-mono font-semibold hover:underline">{row.plateNumber}</Link> },
            { header: "Chủ xe", cell: (row) => row.ownerName ?? "—" },
            { header: "Bãi", cell: (row) => lotName(row.lotId) },
            { header: "Hết hạn", cell: (row) => fmtDate(row.expiresAt) },
          ]} />
      </Panel>
    </div>
  </div>;
}

// ───────────── Individual / Business Customer ─────────────

type FormState = { name: string; phone: string; email: string; taxCode: string; address: string; plates: string; vehicleType: string; status: string; remove: number[] };
const emptyForm = (type: OwnerType): FormState => ({ name: "", phone: "", email: "", taxCode: "", address: "", plates: "", vehicleType: type === "business" ? "car" : "motorbike", status: "active", remove: [] });

function CustomerForm({ type, record, relations, open, onClose, onSaved, ownerDataVisible = true }: {
  type: OwnerType; record: Individual | Business | null; relations: Relation[]; open: boolean; onClose: () => void; onSaved: (message: string) => void; ownerDataVisible?: boolean;
}) {
  const [form, setForm] = useState<FormState>(emptyForm(type));
  const action = useAction();
  useEffect(() => {
    if (!open) return;
    action.setError("");
    if (!record) { setForm(emptyForm(type)); return; }
    setForm({ ...emptyForm(type), name: record.name ?? "", phone: record.phone ?? "", email: record.email ?? "",
      taxCode: (record as Business).taxCode ?? "", address: (record as Business).address ?? "", status: (record as Business).status ?? "active" });
  }, [open, record, type]);
  const set = (key: keyof FormState) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  // Vehicles this screen can detach: the profile link (individual) or the business fleet. Cards and passes end in their own modules.
  const owned = record ? relations.filter((row) => row.ownerType === type && row.ownerId === record.id && row.vehicleId && (row.source === "vehicle" || row.source === "business_fleet")) : [];
  const partnerRecord = type === "business" && record && (record as Business).type !== "business_customer";
  // Masked contact data (owner-data switch off) can be read but not edited: the masked text is not the real value.
  const contactLocked = Boolean(partnerRecord) || Boolean(record && !ownerDataVisible);
  const nameLocked = Boolean(partnerRecord) || Boolean(record && !ownerDataVisible && type === "individual");
  const save = () => void action.run(async () => {
    const plates = form.plates.split(/[\n,;]+/).map((plate) => plate.trim()).filter(Boolean);
    const initial = record ? { name: record.name ?? "", phone: record.phone ?? "", email: record.email ?? "", taxCode: (record as Business).taxCode ?? "", address: (record as Business).address ?? "" } : null;
    // On edit, send only what changed, so untouched fields are never overwritten.
    const changed = (key: "name" | "phone" | "email" | "taxCode" | "address") => !initial || form[key] !== initial[key] ? form[key] : undefined;
    const body = type === "individual"
      ? { name: changed("name"), phone: changed("phone"), email: changed("email"), plates, vehicleType: form.vehicleType, ...(record ? { removeVehicleIds: form.remove } : {}) }
      : { name: changed("name"), taxCode: changed("taxCode"), contactPhone: changed("phone"), contactEmail: changed("email"), address: changed("address"), plates, vehicleType: form.vehicleType,
        ...(record ? { status: form.status, removeVehicleIds: form.remove } : {}) };
    const path = `${BASE}/${type === "individual" ? "customers" : "businesses"}${record ? `/${record.id}` : ""}`;
    const result = await api<{ id: number; warnings: string[] }>(path, { method: "POST", body });
    onSaved([record ? "Đã lưu hồ sơ." : "Đã tạo khách hàng.", ...result.warnings].join(" "));
  });
  return <Modal open={open} onClose={onClose} size="lg" title={record ? `Sửa ${record.name ?? `khách hàng #${record.id}`}` : type === "individual" ? "Tạo khách hàng cá nhân" : "Tạo khách hàng doanh nghiệp"}
    description={type === "individual" ? "Số điện thoại là khóa chống trùng: cùng số với hồ sơ đã có thì mở hồ sơ đó để thêm xe." : "Mã số thuế là khóa chống trùng."}
    footer={<><Button type="button" variant="outline" onClick={onClose}>Hủy</Button><Button type="button" onClick={save} disabled={action.busy} data-testid="button-customer-save">{action.busy ? "Đang lưu…" : "Lưu"}</Button></>}>
    <div className="grid gap-3 sm:grid-cols-2" data-testid="form-customer">
      {partnerRecord && <div className="sm:col-span-2"><Hint>Doanh nghiệp này là đối tác vận hành: thông tin sửa ở Quản lý đối tác. Ở đây chỉ thêm hoặc bỏ xe.</Hint></div>}
      {!partnerRecord && contactLocked && <div className="sm:col-span-2"><Hint>Thông tin liên hệ đang bị che nên không sửa được ở đây. Vẫn thêm hoặc bỏ xe được.</Hint></div>}
      <Field label={type === "individual" ? "Họ tên" : "Tên doanh nghiệp"} required><TextInput value={form.name} onChange={(event) => set("name")(event.target.value)} disabled={nameLocked} data-testid="input-customer-name" /></Field>
      <Field label={type === "individual" ? "Điện thoại" : "Điện thoại liên hệ"} required={type === "individual"}><TextInput value={form.phone} onChange={(event) => set("phone")(event.target.value)} disabled={contactLocked} data-testid="input-customer-phone" /></Field>
      <Field label="Email"><TextInput type="email" value={form.email} onChange={(event) => set("email")(event.target.value)} disabled={contactLocked} data-testid="input-customer-email" /></Field>
      {type === "business" && <Field label="Mã số thuế"><TextInput value={form.taxCode} onChange={(event) => set("taxCode")(event.target.value)} disabled={Boolean(partnerRecord)} data-testid="input-customer-tax" /></Field>}
      {type === "business" && <Field label="Địa chỉ" className="sm:col-span-2"><TextInput value={form.address} onChange={(event) => set("address")(event.target.value)} disabled={Boolean(partnerRecord)} /></Field>}
      {type === "business" && record && !partnerRecord && <Field label="Trạng thái"><SelectInput value={form.status} onChange={set("status")} options={[{ value: "active", label: "Đang hoạt động" }, { value: "inactive", label: "Ngừng" }]} /></Field>}
      <Field label={record ? "Thêm xe (biển số)" : "Xe (biển số)"} hint="Mỗi dòng một biển số." className="sm:col-span-2">
        <TextArea rows={3} value={form.plates} onChange={(event) => set("plates")(event.target.value.toUpperCase())} placeholder={"51A-123.45\n59X1-678.90"} data-testid="input-customer-plates" />
      </Field>
      <Field label="Loại xe của biển số mới"><SelectInput value={form.vehicleType} onChange={set("vehicleType")} options={Object.entries(VEHICLE_TYPE_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
      {owned.length > 0 && <div className="sm:col-span-2">
        <p className="mb-1 text-xs font-semibold text-muted-foreground">Xe đang gắn (bỏ chọn để gỡ khỏi hồ sơ)</p>
        <div className="flex flex-wrap gap-3">{owned.map((row) => <Check key={row.vehicleId} label={<span className="font-mono">{row.plateNumber}</span>} checked={!form.remove.includes(row.vehicleId!)}
          onChange={(checked) => setForm((current) => ({ ...current, remove: checked ? current.remove.filter((id) => id !== row.vehicleId) : [...current.remove, row.vehicleId!] }))} />)}</div>
      </div>}
    </div>
    <Feedback error={action.error} />
  </Modal>;
}

/** Records typed into the former stand-alone customer catalog, before this screen read the real customer data. */
function LegacyCatalog({ type, onImported }: { type: OwnerType; onImported: () => void }) {
  const { data, reload } = useLoad<Array<{ id: number; code: string; name: string; attributes: Record<string, any>; archivedAt: string | null }>>("/platform-admin/master-data/modules/customer");
  const rows = (data ?? []).filter((row) => !row.archivedAt && (row.attributes.customerType === "BUSINESS") === (type === "business"));
  const action = useAction();
  if (!rows.length) return null;
  const importAll = () => void action.run(async () => {
    const failed: string[] = [];
    for (const row of rows) {
      const plates = String(row.attributes.plates ?? "").split(/[\n,;]+/).map((plate) => plate.trim()).filter(Boolean);
      try {
        await api(`${BASE}/${type === "individual" ? "customers" : "businesses"}`, { method: "POST", body: type === "individual"
          ? { name: row.name, phone: row.attributes.phone ?? "", email: row.attributes.email ?? "", plates }
          : { name: row.name, taxCode: row.attributes.idNumber ?? "", contactPhone: row.attributes.phone ?? "", contactEmail: row.attributes.email ?? "", address: row.attributes.address ?? "", plates } });
        await api(`/platform-admin/master-data/modules/customer/${row.id}/archive`, { method: "POST" });
      } catch (cause) {
        failed.push(`${row.code}: ${cause instanceof Error ? cause.message : "lỗi"}`);
      }
    }
    reload(); onImported();
    if (failed.length) throw new Error(`Chưa chuyển được ${failed.length} hồ sơ. ${failed.join(" · ")}`);
  }, "Đã chuyển hồ sơ sang dữ liệu khách hàng dùng chung.");
  return <div className="space-y-2">
    <Hint tone="warn">
      <span className="block">Có {rows.length} hồ sơ nhập ở danh mục khách hàng cũ ({rows.map((row) => row.code).join(", ")}). Các hồ sơ đó không dùng được khi cấp thẻ, vé tháng hay portal.</span>
      <Button type="button" size="sm" className="mt-2" disabled={action.busy} onClick={importAll} data-testid="button-import-legacy-customers">{action.busy ? "Đang chuyển…" : `Chuyển ${rows.length} hồ sơ sang`}</Button>
    </Hint>
    <Feedback error={action.error} notice={action.notice} />
  </div>;
}

export function CustomerList({ type }: { type: OwnerType }) {
  const { data, loading, error, reload } = useDirectory();
  const [q, setQ] = useState("");
  const [withAnonymous, setWithAnonymous] = useState(false);
  const [onlyActive, setOnlyActive] = useState(false);
  const [editing, setEditing] = useState<Individual | Business | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const all: Array<Individual | Business> = type === "individual" ? (data?.individuals ?? []) : (data?.businesses ?? []);
  const rows = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase("vi");
    return all.filter((row) => (type !== "individual" || withAnonymous || (row as Individual).kind !== "anonymous")
      && (!onlyActive || row.activeCards + row.activePasses > 0)
      && (!needle || `${row.id} ${(row as Business).code ?? ""} ${row.name ?? ""} ${row.phone ?? ""} ${row.email ?? ""} ${(row as Business).taxCode ?? ""} ${row.plates.join(" ")}`.toLocaleLowerCase("vi").includes(needle)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [all, q, withAnonymous, onlyActive, type]);
  const code = (row: Individual | Business) => type === "business" ? (row as Business).code : `KH-${String(row.id).padStart(5, "0")}`;
  const exportCsv = () => downloadCsv(type === "individual" ? "khach-hang-ca-nhan.csv" : "khach-hang-doanh-nghiep.csv",
    ["Mã", "Tên", ...(type === "business" ? ["Mã số thuế"] : []), "Điện thoại", "Email", "Biển số", "Thẻ hiệu lực", "Vé tháng hiệu lực", "Lượt gửi", "Gửi gần nhất", "Portal", "Ngày tạo"],
    rows.map((row) => [code(row), row.name ?? "", ...(type === "business" ? [(row as Business).taxCode ?? ""] : []), row.phone ?? "", row.email ?? "", row.plates.join(" "),
      row.activeCards, row.activePasses, row.visits, row.lastVisitAt ?? "", row.portalLinked ? "Có" : "Không", row.createdAt]));
  return <div className="space-y-4" data-testid={`customer-list-${type}`}>
    <PrivacyNote visible={data?.ownerDataVisible} />
    <LegacyCatalog type={type} onImported={reload} />
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[240px] flex-1">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
        <TextInput className="pl-9" placeholder={type === "individual" ? "Tìm tên, điện thoại, email, biển số…" : "Tìm tên, mã số thuế, điện thoại, biển số…"} value={q} onChange={(event) => setQ(event.target.value)} data-testid="input-customer-search" />
      </div>
      {type === "individual" && <Check label="Gồm khách vãng lai ẩn danh" checked={withAnonymous} onChange={setWithAnonymous} />}
      <Check label="Chỉ khách có thẻ / vé tháng hiệu lực" checked={onlyActive} onChange={setOnlyActive} />
      <Button type="button" variant="outline" onClick={exportCsv} disabled={!rows.length}>Xuất CSV</Button>
      <Button type="button" onClick={() => { setEditing(null); setFormOpen(true); }} data-testid="button-customer-create"><Plus className="mr-1 h-4 w-4" />Tạo khách hàng</Button>
    </div>
    <Feedback notice={notice} />
    <LoadState loading={loading} error={error} onRetry={reload} />
    <DataTable rows={rows} rowKey={(row) => row.id} loading={loading} minWidth={980} testId="table-customers"
      empty={all.length ? "Không có khách hàng khớp bộ lọc." : 'Chưa có khách hàng. Bấm "Tạo khách hàng", hoặc khách sẽ tự có khi được cấp thẻ / vé tháng.'}
      columns={[
        { header: "Mã", cell: (row) => <span className="font-mono text-xs font-semibold">{code(row)}</span> },
        { header: type === "individual" ? "Khách hàng" : "Doanh nghiệp", cell: (row) => <span>
          <Link href={customer360Href(type, row.id)} className="font-semibold hover:underline">{row.name ?? "Khách vãng lai"}</Link>
          {type === "individual" && (row as Individual).kind === "anonymous" && <span className="ml-1">{pill("Ẩn danh")}</span>}
          {type === "business" && (row as Business).type !== "business_customer" && <span className="ml-1">{pill("Đối tác")}</span>}
          {type === "business" && (row as Business).taxCode && <span className="block text-[11px] text-muted-foreground">MST {(row as Business).taxCode}</span>}
        </span> },
        { header: "Liên hệ", cell: (row) => <span className="text-xs">{row.phone ?? "—"}{row.email && <span className="block text-muted-foreground">{row.email}</span>}</span> },
        { header: "Xe", cell: (row) => plateLinks(row.plates) },
        { header: "Thẻ / vé tháng", cell: (row) => <span className="whitespace-nowrap text-xs">{row.activeCards} thẻ · {row.activePasses} vé</span> },
        { header: "Lượt gửi", cell: (row) => <span className="text-xs">{row.visits}{row.lastVisitAt && <span className="block text-muted-foreground">{fmtDateTime(row.lastVisitAt)}</span>}</span> },
        { header: "Trạng thái", cell: (row) => <span className="flex flex-wrap gap-1">
          {type === "business" ? pill((row as Business).status === "active" ? "Hoạt động" : "Ngừng", (row as Business).status === "active" ? "bg-emerald-100 text-emerald-800" : undefined)
            : pill(row.activeCards + row.activePasses ? "Đang dùng" : "Chưa có thẻ / vé", row.activeCards + row.activePasses ? "bg-emerald-100 text-emerald-800" : undefined)}
          {row.portalLinked && pill("Portal", "bg-sky-100 text-sky-800")}
        </span> },
        { header: "", className: "text-right", cell: (row) => <span className="inline-flex gap-1">
          <Button type="button" size="sm" variant="outline" title="Sửa" onClick={() => { setEditing(row); setFormOpen(true); }} data-testid={`button-customer-edit-${row.id}`}><Pencil className="h-3.5 w-3.5" /></Button>
          <Link href={customer360Href(type, row.id)} className="inline-flex items-center rounded-md border px-2 text-xs font-semibold hover:bg-muted">360°</Link>
        </span> },
      ]} />
    <p className="text-xs text-muted-foreground">{rows.length} khách hàng</p>
    <CustomerForm type={type} record={editing} relations={data?.relations ?? []} ownerDataVisible={data?.ownerDataVisible} open={formOpen} onClose={() => setFormOpen(false)}
      onSaved={(message) => { setFormOpen(false); setNotice(message); reload(); }} />
  </div>;
}

// ───────────── Customer 360 ─────────────

function KeyValues({ entries }: { entries: Array<[string, ReactNode]> }) {
  return <dl className="space-y-1.5 text-sm">{entries.map(([key, value]) => <div key={key} className="grid grid-cols-[150px_1fr] gap-2">
    <dt className="text-muted-foreground">{key}</dt><dd>{value === null || value === undefined || value === "" ? "—" : value}</dd>
  </div>)}</dl>;
}

export function Customer360() {
  const { data, loading, error, reload, lotName } = useDirectory();
  const [type, setType] = useQueryParam("type", "individual");
  const [id, setId] = useQueryParam("id");
  const [formOpen, setFormOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const ownerType = (type === "business" ? "business" : "individual") as OwnerType;
  const list: Array<Individual | Business> = ownerType === "individual" ? (data?.individuals ?? []).filter((row) => row.kind !== "anonymous" || String(row.id) === id) : (data?.businesses ?? []);
  const record = list.find((row) => String(row.id) === id) ?? null;
  const relations = (data?.relations ?? []).filter((row) => record && row.ownerType === ownerType && row.ownerId === record.id);
  const passes = (data?.passes ?? []).filter((pass) => record && ownerType === "individual" && pass.customerId === record.id);
  return <div className="space-y-4" data-testid="customer-360">
    <PrivacyNote visible={data?.ownerDataVisible} />
    <div className="flex flex-wrap items-center gap-2">
      <SelectInput className="w-48" value={ownerType} onChange={(value) => { setType(value); setId(""); }} ariaLabel="Loại khách hàng"
        options={[{ value: "individual", label: "Khách hàng cá nhân" }, { value: "business", label: "Khách hàng doanh nghiệp" }]} />
      <SelectInput className="max-w-md flex-1" value={id} onChange={setId} placeholder={list.length ? "— Chọn khách hàng —" : "Chưa có khách hàng nào"} ariaLabel="Khách hàng" testId="select-customer-360"
        options={list.map((row) => ({ value: row.id, label: `${row.name ?? `#${row.id}`}${row.phone ? ` · ${row.phone}` : ""}${row.plates.length ? ` · ${row.plates.join(", ")}` : ""}` }))} />
    </div>
    <LoadState loading={loading} error={error} onRetry={reload} />
    <Feedback notice={notice} />
    {!record && !loading && <p className="text-sm text-muted-foreground">Chọn một khách hàng để xem hồ sơ: xe, thẻ, vé tháng và lượt gửi.</p>}
    {record && <>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
        <div className="min-w-0 flex-1"><p className="font-mono text-xs text-muted-foreground">{ownerType === "business" ? (record as Business).code : `KH-${String(record.id).padStart(5, "0")}`}</p><p className="text-lg font-black">{record.name ?? "Khách vãng lai"}</p></div>
        {record.portalLinked && pill("Có tài khoản portal", "bg-sky-100 text-sky-800")}
        <Button type="button" size="sm" variant="outline" onClick={() => setFormOpen(true)} data-testid="button-customer-360-edit"><Pencil className="mr-1 h-3.5 w-3.5" />Sửa / thêm xe</Button>
        <Link href={`/super-admin/cards/assignments?tab=${ownerType === "business" ? "BUSINESS" : "CUSTOMER"}`} className="inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground">Cấp thẻ <ArrowRight className="h-3.5 w-3.5" /></Link>
        {ownerType === "individual" && <Link href="/super-admin/card-pass/requests" className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs font-bold hover:bg-muted">Vé tháng <ArrowRight className="h-3.5 w-3.5" /></Link>}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Xe" value={record.plates.length} /><Stat label="Thẻ hiệu lực" value={record.activeCards} tone="good" />
        <Stat label="Vé tháng hiệu lực" value={record.activePasses} tone="good" /><Stat label="Lượt gửi xe" value={record.visits} hint={record.lastVisitAt ? `gần nhất ${fmtDateTime(record.lastVisitAt)}` : undefined} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Thông tin">
          <KeyValues entries={ownerType === "individual"
            ? [["Họ tên", record.name], ["Điện thoại", record.phone], ["Email", record.email], ["Loại", (record as Individual).kind === "anonymous" ? "Khách vãng lai ẩn danh" : "Đã định danh"], ["Ngày tạo", fmtDate(record.createdAt)]]
            : [["Tên doanh nghiệp", record.name], ["Mã số thuế", (record as Business).taxCode], ["Điện thoại", record.phone], ["Email", record.email], ["Địa chỉ", (record as Business).address],
              ["Nhân viên có thẻ", (record as Business).employees], ["Trạng thái", (record as Business).status === "active" ? "Hoạt động" : "Ngừng"], ["Ngày tạo", fmtDate(record.createdAt)]]} />
        </Panel>
        <Panel title={`Xe (${record.plates.length})`}>
          {record.plates.length ? <ul className="space-y-1.5 text-sm">{record.plates.map((plate) => <li key={plate} className="flex flex-wrap items-center justify-between gap-2">
            <Link href={vehicle360Href(plate)} className="font-mono font-semibold hover:underline">{plate}</Link>
            <span className="flex flex-wrap gap-1">{[...new Set(relations.filter((row) => row.plateNumber === plate).map((row) => row.source))].map((source) => <span key={source}>{pill(SOURCE_LABELS[source])}</span>)}</span>
          </li>)}</ul> : <p className="text-sm text-muted-foreground">Chưa gắn xe. Bấm "Sửa / thêm xe".</p>}
        </Panel>
      </div>
      <Panel title="Thẻ và quyền gửi xe">
        <DataTable rows={relations.filter((row) => row.source === "card" || row.source === "pass")} rowKey={(row) => `${row.source}-${row.reference}-${row.plateNumber}`} minWidth={720} empty="Chưa có thẻ hay vé tháng."
          columns={[
            { header: "Loại", cell: (row) => SOURCE_LABELS[row.source] },
            { header: "Mã", cell: (row) => <span className="font-mono text-xs">{row.reference ?? "—"}</span> },
            { header: "Biển số", cell: (row) => row.plateNumber ? <Link href={vehicle360Href(row.plateNumber)} className="font-mono hover:underline">{row.plateNumber}</Link> : "—" },
            { header: "Bãi", cell: (row) => lotName(row.lotId) },
            { header: "Hiệu lực", cell: (row) => `${fmtDate(row.validFrom)} – ${row.validTo ? fmtDate(row.validTo) : "không thời hạn"}` },
            { header: "Trạng thái", cell: (row) => row.active ? pill("Hiệu lực", "bg-emerald-100 text-emerald-800") : pill("Hết hiệu lực") },
          ]} />
      </Panel>
      {passes.length > 0 && <Panel title="Vé tháng">
        <DataTable rows={passes} rowKey={(row) => row.id} minWidth={640} columns={[
          { header: "Mã vé", cell: (row) => <span className="font-mono text-xs">{row.ticketNumber}</span> },
          { header: "Biển số", cell: (row) => row.plateNumber }, { header: "Bãi", cell: (row) => lotName(row.lotId) },
          { header: "Kỳ", cell: (row) => `${fmtDate(row.startsAt)} – ${fmtDate(row.expiresAt)}` }, { header: "Phí tháng", cell: (row) => row.monthlyFee === null ? "—" : fmtMoney(row.monthlyFee) },
          { header: "Trạng thái", cell: (row) => pill(PASS_STATE[passState(row)].label, PASS_STATE[passState(row)].tone) },
        ]} />
      </Panel>}
      <CustomerForm type={ownerType} record={record} relations={data?.relations ?? []} ownerDataVisible={data?.ownerDataVisible} open={formOpen} onClose={() => setFormOpen(false)}
        onSaved={(message) => { setFormOpen(false); setNotice(message); reload(); }} />
    </>}
  </div>;
}

// ───────────── Customer – Vehicle Relationships ─────────────

export function CustomerVehicleRelationships() {
  const { data, loading, error, reload, lotName } = useDirectory();
  const [source, setSource] = useState("");
  const [activeOnly, setActiveOnly] = useState(true);
  const [q, setQ] = useState("");
  const ownerName = (row: Relation) => (row.ownerType === "individual" ? data?.individuals : data?.businesses)?.find((owner) => owner.id === row.ownerId)?.name ?? `#${row.ownerId}`;
  const rows = (data?.relations ?? []).filter((row) => row.plateNumber && (!source || row.source === source) && (!activeOnly || row.active)
    && (!q.trim() || `${row.plateNumber} ${ownerName(row)} ${row.reference ?? ""}`.toLocaleLowerCase("vi").includes(q.trim().toLocaleLowerCase("vi"))));
  const plates = new Set(rows.map((row) => row.plateNumber));
  const multiOwner = [...plates].filter((plate) => new Set(rows.filter((row) => row.plateNumber === plate).map((row) => `${row.ownerType}:${row.ownerId}`)).size > 1);
  return <div className="space-y-4" data-testid="customer-vehicle-relationships">
    <PrivacyNote visible={data?.ownerDataVisible} />
    <div className="grid gap-3 sm:grid-cols-4">
      <Stat label="Quan hệ" value={rows.length} /><Stat label="Xe" value={plates.size} />
      <Stat label="Chủ (khách hàng)" value={new Set(rows.map((row) => `${row.ownerType}:${row.ownerId}`)).size} />
      <Stat label="Xe có nhiều chủ" value={multiOwner.length} tone={multiOwner.length ? "warn" : undefined} hint="Một biển số gắn với hơn một khách hàng" />
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[220px] flex-1"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
        <TextInput className="pl-9" placeholder="Tìm biển số, khách hàng, mã thẻ / vé…" value={q} onChange={(event) => setQ(event.target.value)} /></div>
      <SelectInput className="w-48" value={source} onChange={setSource} placeholder="Mọi nguồn" ariaLabel="Nguồn" options={Object.entries(SOURCE_LABELS).map(([value, label]) => ({ value, label }))} />
      <Check label="Chỉ quan hệ còn hiệu lực" checked={activeOnly} onChange={setActiveOnly} />
      <Button type="button" variant="outline" disabled={!rows.length} onClick={() => downloadCsv("quan-he-khach-hang-xe.csv", ["Khách hàng", "Loại", "Biển số", "Loại xe", "Nguồn", "Mã", "Bãi", "Từ", "Đến", "Hiệu lực"],
        rows.map((row) => [ownerName(row), row.ownerType === "individual" ? "Cá nhân" : "Doanh nghiệp", row.plateNumber, VEHICLE_TYPE_LABELS[row.vehicleType ?? ""] ?? row.vehicleType ?? "", SOURCE_LABELS[row.source], row.reference ?? "", lotName(row.lotId), row.validFrom ?? "", row.validTo ?? "", row.active ? "Có" : "Không"]))}>Xuất CSV</Button>
    </div>
    <LoadState loading={loading} error={error} onRetry={reload} />
    <DataTable rows={rows} rowKey={(row) => `${row.source}-${row.ownerType}-${row.ownerId}-${row.plateNumber}-${row.reference}`} loading={loading} minWidth={900} testId="table-relationships"
      empty="Chưa có xe nào gắn với khách hàng. Gắn xe khi tạo khách hàng, hoặc khi cấp thẻ / vé tháng."
      columns={[
        { header: "Khách hàng", cell: (row) => <Link href={customer360Href(row.ownerType, row.ownerId)} className="font-semibold hover:underline">{ownerName(row)}</Link> },
        { header: "Loại", cell: (row) => row.ownerType === "individual" ? "Cá nhân" : "Doanh nghiệp" },
        { header: "Biển số", cell: (row) => <Link href={vehicle360Href(row.plateNumber)} className="font-mono font-semibold hover:underline">{row.plateNumber}</Link> },
        { header: "Loại xe", cell: (row) => VEHICLE_TYPE_LABELS[row.vehicleType ?? ""] ?? row.vehicleType ?? "—" },
        { header: "Nguồn", cell: (row) => pill(SOURCE_LABELS[row.source]) },
        { header: "Mã thẻ / vé", cell: (row) => <span className="font-mono text-xs">{row.source === "card" || row.source === "pass" ? row.reference : "—"}</span> },
        { header: "Bãi", cell: (row) => lotName(row.lotId) },
        { header: "Hiệu lực", cell: (row) => <span className="text-xs">{fmtDate(row.validFrom)} – {row.validTo ? fmtDate(row.validTo) : "…"}</span> },
        { header: "", cell: (row) => row.active ? pill("Hiệu lực", "bg-emerald-100 text-emerald-800") : pill("Hết hiệu lực") },
      ]} />
  </div>;
}

// ───────────── Registered / Monthly Vehicles ─────────────

export function RegisteredMonthlyVehicles() {
  const { data, loading, error, reload, lotName } = useDirectory();
  const whitelisted = useLoad<Array<{ id: number; plateNumber: string; vehicleType: string; ownerName?: string; isWhitelisted: boolean; updatedAt: string }>>("/vehicles");
  const [state, setState] = useQueryParam("state");
  const [lot, setLot] = useState("");
  const [q, setQ] = useState("");
  const passes = (data?.passes ?? []).map((pass) => ({ ...pass, shown: passState(pass) }));
  const rows = passes.filter((pass) => (!state || pass.shown === state) && (!lot || String(pass.lotId) === lot)
    && (!q.trim() || `${pass.plateNumber} ${pass.ticketNumber} ${pass.ownerName ?? ""}`.toLocaleLowerCase("vi").includes(q.trim().toLocaleLowerCase("vi"))));
  const count = (key: string) => passes.filter((pass) => pass.shown === key).length;
  const lots = [...new Set(passes.map((pass) => pass.lotId))];
  const white = (whitelisted.data ?? []).filter((row) => row.isWhitelisted);
  return <div className="space-y-4" data-testid="registered-monthly-vehicles">
    <PrivacyNote visible={data?.ownerDataVisible} />
    <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {(["active", "expiring", "expired", "upcoming", "pending", "inactive"] as const).map((key) => <button key={key} type="button" onClick={() => setState(state === key ? "" : key)} className="text-left">
        <Stat label={PASS_STATE[key].label} value={count(key)} tone={key === "active" ? "good" : key === "expiring" ? "warn" : key === "expired" ? "bad" : undefined} hint={state === key ? "đang lọc · bấm để bỏ" : undefined} />
      </button>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[220px] flex-1"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
        <TextInput className="pl-9" placeholder="Tìm biển số, mã vé, chủ xe…" value={q} onChange={(event) => setQ(event.target.value)} /></div>
      <SelectInput className="w-56" value={lot} onChange={setLot} placeholder="Mọi bãi" ariaLabel="Bãi" options={lots.map((id) => ({ value: id, label: lotName(id) }))} />
      <Button type="button" variant="outline" disabled={!rows.length} onClick={() => downloadCsv("xe-ve-thang.csv", ["Mã vé", "Biển số", "Loại xe", "Chủ xe", "Điện thoại", "Bãi", "Từ", "Đến", "Phí tháng", "Trạng thái"],
        rows.map((row) => [row.ticketNumber, row.plateNumber, VEHICLE_TYPE_LABELS[row.vehicleType] ?? row.vehicleType, row.ownerName ?? "", row.ownerPhone ?? "", lotName(row.lotId), row.startsAt ?? "", row.expiresAt ?? "", row.monthlyFee ?? "", PASS_STATE[row.shown].label]))}>Xuất CSV</Button>
      <Link href="/super-admin/card-pass/requests" className="inline-flex h-9 items-center gap-1 rounded-md bg-primary px-3 text-sm font-semibold text-primary-foreground">Đăng ký vé tháng <ArrowRight className="h-4 w-4" /></Link>
    </div>
    <LoadState loading={loading} error={error} onRetry={reload} />
    <DataTable rows={rows} rowKey={(row) => row.id} loading={loading} minWidth={900} testId="table-monthly-vehicles" empty="Chưa có vé tháng nào khớp bộ lọc."
      columns={[
        { header: "Mã vé", cell: (row) => <span className="font-mono text-xs">{row.ticketNumber}</span> },
        { header: "Biển số", cell: (row) => <Link href={vehicle360Href(row.plateNumber)} className="font-mono font-semibold hover:underline">{row.plateNumber}</Link> },
        { header: "Loại xe", cell: (row) => VEHICLE_TYPE_LABELS[row.vehicleType] ?? row.vehicleType },
        { header: "Chủ xe", cell: (row) => row.customerId ? <Link href={customer360Href("individual", row.customerId)} className="hover:underline">{row.ownerName ?? `#${row.customerId}`}</Link> : row.ownerName ?? "—" },
        { header: "Bãi", cell: (row) => lotName(row.lotId) },
        { header: "Kỳ", cell: (row) => <span className="text-xs">{fmtDate(row.startsAt)} – {fmtDate(row.expiresAt)}</span> },
        { header: "Phí tháng", cell: (row) => row.monthlyFee === null ? "—" : fmtMoney(row.monthlyFee) },
        { header: "Trạng thái", cell: (row) => pill(PASS_STATE[row.shown].label, PASS_STATE[row.shown].tone) },
      ]} />
    <p className="text-xs text-muted-foreground">{rows.length} vé tháng</p>
    <Panel title={`Xe danh sách trắng (${white.length})`} description="Xe được ưu tiên cho qua ở mọi bãi, không cần vé tháng.">
      {white.length ? plateLinks(white.map((row) => row.plateNumber)) : <p className="text-sm text-muted-foreground">Không có xe nào trong danh sách trắng.</p>}
    </Panel>
  </div>;
}

// ───────────── Vehicle 360 ─────────────

type Vehicle360Data = {
  ownerDataVisible: boolean; plateNumber: string;
  vehicle: null | { id: number; plateNumber: string; vehicleType: string; ownerName?: string | null; ownerPhone?: string | null; brand: string | null; model: string | null; color: string | null; isBlacklisted: boolean; isWhitelisted: boolean; createdAt: string };
  owners: Array<{ type: OwnerType; id: number; name: string | null; phone: string | null }>;
  sessions: Array<{ id: number; lotId: number; entryTime: string; exitTime: string | null; fee: string | null; paymentMethod: string | null; status: string }>;
  passes: Array<{ id: number; ticketNumber: string; lotId: number; startsAt: string | null; expiresAt: string | null; active: boolean }>;
  cards: Array<{ id: number; cardCode: string; cardStatus: string | null; lotId: number; status: string; validFrom: string | null; validTo: string | null }>;
  blacklist: Array<{ id: number; reason: string; lotId: number | null; createdAt: string; expiresAt: string | null }>;
  lpr: Array<{ id: number; processedAt: string; lotId: number | null; eventType: string; confidence: number | null; cameraId: number | null; sessionId: number | null }>;
};

export function Vehicle360() {
  const [plate, setPlate] = useQueryParam("plate");
  const [typed, setTyped] = useState(plate);
  useEffect(() => setTyped(plate), [plate]);
  const known = useLoad<Array<{ plateNumber: string }>>("/vehicles");
  const lots = useLoad<Lot[]>("/parking-lots");
  const lotName = (id: number | null) => id === null ? "Toàn mạng" : lots.data?.find((lot) => lot.id === id)?.name ?? `Bãi #${id}`;
  const { data, loading, error, reload } = useLoad<Vehicle360Data>(plate ? `${BASE}/vehicle?plate=${encodeURIComponent(plate)}` : null);
  useEffect(() => { if (!plate && known.data?.length) setPlate(known.data[0].plateNumber); }, [plate, known.data, setPlate]);
  const sessions = data?.sessions ?? [];
  return <div className="space-y-4" data-testid="vehicle-360">
    <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); setPlate(typed.trim().toUpperCase()); }}>
      <TextInput className="max-w-xs font-mono" list="vehicle-360-plates" value={typed} onChange={(event) => setTyped(event.target.value.toUpperCase())} placeholder="Nhập hoặc chọn biển số" data-testid="input-vehicle-360-plate" />
      <datalist id="vehicle-360-plates">{(known.data ?? []).map((row) => <option key={row.plateNumber} value={row.plateNumber} />)}</datalist>
      <Button type="submit">Xem</Button>
    </form>
    <LoadState loading={loading} error={error} onRetry={reload} />
    {data && <>
      <PrivacyNote visible={data.ownerDataVisible} />
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
        <p className="flex-1 font-mono text-xl font-black">{data.plateNumber}</p>
        {!data.vehicle && pill("Chưa có trong Vehicle Master", "bg-amber-100 text-amber-800")}
        {(data.vehicle?.isBlacklisted || data.blacklist.length > 0) && pill("Danh sách cấm", "bg-red-100 text-red-700")}
        {data.vehicle?.isWhitelisted && pill("Danh sách trắng", "bg-emerald-100 text-emerald-800")}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Lượt gửi" value={sessions.length} hint={sessions.length >= 200 ? "200 lượt gần nhất" : undefined} />
        <Stat label="Đang trong bãi" value={sessions.filter((row) => row.status === "active").length} />
        <Stat label="Phí đã trả" value={fmtMoney(sessions.reduce((total, row) => total + (Number(row.fee) || 0), 0))} tone="good" />
        <Stat label="Thẻ / vé tháng hiệu lực" value={`${data.cards.filter((row) => row.status === "ACTIVE").length} / ${data.passes.filter((row) => row.active).length}`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Hồ sơ xe" actions={<Link href="/super-admin/vehicles" className="text-xs font-semibold text-emerald-700 hover:underline">Vehicle Master →</Link>}>
          {data.vehicle ? <KeyValues entries={[["Loại xe", VEHICLE_TYPE_LABELS[data.vehicle.vehicleType] ?? data.vehicle.vehicleType], ["Chủ xe (ghi trên xe)", data.vehicle.ownerName], ["Điện thoại", data.vehicle.ownerPhone],
            ["Hãng / màu", [data.vehicle.brand, data.vehicle.model, data.vehicle.color].filter(Boolean).join(" · ")], ["Đăng ký", fmtDate(data.vehicle.createdAt)]]} />
            : <p className="text-sm text-muted-foreground">Biển số chỉ có trong lượt gửi / nhận diện, chưa có hồ sơ xe.</p>}
        </Panel>
        <Panel title={`Khách hàng (${data.owners.length})`}>
          {data.owners.length ? <ul className="space-y-1.5 text-sm">{data.owners.map((owner) => <li key={`${owner.type}-${owner.id}`} className="flex justify-between gap-2">
            <Link href={customer360Href(owner.type, owner.id)} className="font-semibold hover:underline">{owner.name ?? `#${owner.id}`}</Link>
            <span className="text-muted-foreground">{owner.type === "individual" ? "Cá nhân" : "Doanh nghiệp"}{owner.phone ? ` · ${owner.phone}` : ""}</span>
          </li>)}</ul> : <p className="text-sm text-muted-foreground">Xe chưa gắn khách hàng. Gắn ở <Link href={page("individual-customer")} className="underline">Khách hàng cá nhân</Link> hoặc <Link href={page("business-customer")} className="underline">doanh nghiệp</Link>.</p>}
        </Panel>
        <Panel title="Thẻ và vé tháng">
          {data.cards.length + data.passes.length ? <ul className="space-y-1.5 text-sm">
            {data.cards.map((row) => <li key={`c${row.id}`} className="flex justify-between gap-2"><span>Thẻ <span className="font-mono">{row.cardCode}</span> · {lotName(row.lotId)}</span>{row.status === "ACTIVE" ? pill("Hiệu lực", "bg-emerald-100 text-emerald-800") : pill(row.status)}</li>)}
            {data.passes.map((row) => <li key={`p${row.id}`} className="flex justify-between gap-2"><span>Vé tháng <span className="font-mono">{row.ticketNumber}</span> · {lotName(row.lotId)} · đến {fmtDate(row.expiresAt)}</span>{row.active ? pill("Hiệu lực", "bg-emerald-100 text-emerald-800") : pill("Hết hiệu lực")}</li>)}
          </ul> : <p className="text-sm text-muted-foreground">Chưa có thẻ hay vé tháng.</p>}
        </Panel>
        <Panel title={`Danh sách cấm (${data.blacklist.length})`}>
          {data.blacklist.length ? <ul className="space-y-1.5 text-sm">{data.blacklist.map((row) => <li key={row.id}><span className="font-semibold">{lotName(row.lotId)}</span>: {row.reason} <span className="text-xs text-muted-foreground">· {fmtDate(row.createdAt)}{row.expiresAt ? ` → ${fmtDate(row.expiresAt)}` : ""}</span></li>)}</ul>
            : <p className="text-sm text-muted-foreground">Không bị chặn.</p>}
        </Panel>
      </div>
      <Panel title="Lịch sử gửi xe">
        <DataTable rows={sessions} rowKey={(row) => row.id} minWidth={720} empty="Chưa có lượt gửi xe." columns={[
          { header: "Bãi", cell: (row) => lotName(row.lotId) }, { header: "Giờ vào", cell: (row) => fmtDateTime(row.entryTime) }, { header: "Giờ ra", cell: (row) => row.exitTime ? fmtDateTime(row.exitTime) : "—" },
          { header: "Phí", cell: (row) => row.fee === null ? "—" : fmtMoney(row.fee) }, { header: "Thanh toán", cell: (row) => row.paymentMethod ?? "—" },
          { header: "Trạng thái", cell: (row) => row.status === "active" ? pill("Đang trong bãi", "bg-emerald-100 text-emerald-800") : pill(row.status === "completed" ? "Đã ra" : row.status) },
        ]} />
      </Panel>
      <Panel title={`Nhận diện biển số (${data.lpr.length})`}>
        <DataTable rows={data.lpr} rowKey={(row) => row.id} minWidth={640} empty="Chưa có lượt nhận diện." columns={[
          { header: "Thời điểm", cell: (row) => fmtDateTime(row.processedAt) }, { header: "Bãi", cell: (row) => lotName(row.lotId) },
          { header: "Chiều", cell: (row) => row.eventType === "entry" ? "Vào" : row.eventType === "exit" ? "Ra" : row.eventType },
          { header: "Độ tin cậy", cell: (row) => row.confidence === null ? "—" : `${row.confidence}%` }, { header: "Camera", cell: (row) => row.cameraId ?? "—" }, { header: "Phiên", cell: (row) => row.sessionId ?? "—" },
        ]} />
      </Panel>
    </>}
  </div>;
}

/** Menu slug → screen, for the shared Super Admin module page. */
export const CUSTOMER_VEHICLE_VIEWS: Record<string, () => ReactNode> = {
  "customer-dashboard": () => <CustomerDashboard />,
  "individual-customer": () => <CustomerList key="individual" type="individual" />,
  "business-customer": () => <CustomerList key="business" type="business" />,
  "customer-360": () => <Customer360 />,
  "vehicle-360": () => <Vehicle360 />,
  "customer-vehicle-relationships": () => <CustomerVehicleRelationships />,
  "registered-monthly-vehicles": () => <RegisteredMonthlyVehicles />,
};
