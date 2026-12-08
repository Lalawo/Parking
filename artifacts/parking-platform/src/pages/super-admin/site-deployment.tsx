import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, ExternalLink, Plus, RefreshCw } from "lucide-react";
import {
  Button, Feedback, Field, Hint, LoadState, Modal, Page, Panel, SelectInput, StatusBadge, TextInput, api, inputClass, useAction, useLoad,
} from "@/pages/cards/shared";
import { PROVINCES } from "@/lib/provinces";

/**
 * Site and Parking Lot deployment in 7 steps (Super Admin): 1 Site → 2 Parking Lot with a published Parking Model →
 * 3 Entry / Exit lanes → 4 device list from the model → 5 devices from the lot's inventory → 6 device configuration →
 * 7 commissioning. API: /api/platform-admin/site-deployment.
 */
const BASE = "/platform-admin/site-deployment";
const PAGE = "/super-admin/site-deployment";

type ModelSummary = {
  recordId: number; code: string; name: string; version: number; description: string | null; summary: string | null;
  parkingLotType: string | null; parkingLotTypeCode: string | null; laneMode: string | null; laneLayout: string | null;
  vehicleTypes: string[]; accessMethods: string[]; entryLanes: number; exitLanes: number; flexibleLanes: boolean; parkingMode: string;
  deploymentMode: string | null; feeModel: string | null; accessControlMode: string | null; barrierRequirement: string | null;
  deviceRequirements: Array<{ deviceType: string; category: string | null; mandatory: boolean; quantityRule: string | null; quantity: number; scope: string | null; profile: string | null }>;
};
type LotRow = {
  id: number; name: string; status: string; partnerName: string; parkingMode: string; entryLaneCount: number; exitLaneCount: number;
  modelCode: string | null; modelName: string | null; modelVersion: number | null; siteName: string | null;
  requirements: { lines: number; required: number; assigned: number };
};
type Device = {
  id: number; deviceId: string; name: string; type: string; vendor: string | null; model: string | null; serialNumber: string | null;
  ipAddress: string | null; port: number | null; protocol: string | null; connectionType: string | null; laneCode: string | null;
  laneDirection: string | null; firmwareVersion: string | null; status: string; lastOnline: string | null;
};
type Gateway = {
  id: number; name: string; serialNumber: string; ipAddress: string | null; model: string | null; manufacturer: string; firmwareVersion: string;
  status: string; lastHeartbeat: string | null;
};
type Line = {
  id: number; lineNo: number; deviceTypeCode: string | null; deviceTypeName: string; deviceCategory: string | null; required: boolean;
  scope: "site" | "lot" | "lane"; laneKey: string | null; laneName: string | null; laneDirection: string | null; profileName: string | null;
  compatibility: string | null; source: { deviceTypes: string[]; gateways: boolean };
  assignedDeviceId: number | null; assignedGatewayId: number | null;
  assigned: ({ kind: "device" } & Device) | ({ kind: "gateway" } & Gateway) | null; configured: boolean; online: boolean;
};
type Deployment = {
  lot: {
    id: number; name: string; address: string; city: string; status: string; siteCode: string | null; partnerId: number; partnerName: string;
    partnerStatus: string; parkingMode: string; deploymentMode: string; capacity: number; entryLaneCount: number; exitLaneCount: number;
  };
  site: { id: number; code: string; name: string; attributes: Record<string, unknown> } | null;
  model: { recordId: number | null; code: string; name: string; version: number; appliedAt: string; latestVersion: number | null; latestStatus: string | null; summary: ModelSummary | null } | null;
  lanes: Array<{ id: number; name: string; laneKey: string; laneName: string | null; direction: "entry" | "exit"; status: string; deviceId: number | null }>;
  requirements: Line[]; devices: Device[]; gateways: Gateway[];
  totals: { lines: number; required: number; assignedRequired: number; configuredRequired: number; onlineRequired: number };
  steps: Array<{ key: string; done: boolean }>;
};
type SiteRecord = { id: number; code: string; name: string; status: string; archivedAt: string | null; attributes: Record<string, unknown> };
type Readiness = { ready: boolean; checks: Array<{ key: string; label: string; ok: boolean; detail: string; blocking: boolean }> };

const STEPS = [
  { key: "site", title: "Tạo Site", detail: "Partner, địa chỉ, người quản lý" },
  { key: "lot", title: "Tạo Parking Lot", detail: "Chọn Parking Model đã phát hành" },
  { key: "structure", title: "Sinh cấu trúc bãi", detail: "Làn Entry / Exit theo model" },
  { key: "requirements", title: "Sinh yêu cầu thiết bị", detail: "Theo phần C của Parking Model" },
  { key: "assignment", title: "Gán thiết bị thực tế", detail: "Từ Device Inventory" },
  { key: "configuration", title: "Device Configuration", detail: "IP, giao thức, thông số" },
  { key: "commissioning", title: "Commissioning", detail: "Kiểm tra, nghiệm thu, kích hoạt" },
];

const DEVICE_TYPE_LABELS: Record<string, string> = { lpr_camera: "Camera ANPR / IP", barrier: "Barie", ticket_machine: "Máy phát vé", qr_scanner: "Đầu đọc QR / thẻ", sensor: "Cảm biến / controller" };
const SCOPE_LABELS: Record<string, string> = { site: "Site", lot: "Toàn bãi", lane: "Làn" };
const PLT_SITE_TYPES: Record<string, string> = {
  PLT001: "residential", PLT002: "shopping_mall", PLT004: "hospital", PLT005: "university", PLT006: "factory", PLT007: "urban_parking",
  PLT008: "airport", PLT009: "hotel", PLT011: "bus_terminal",
};
const CONNECTION_TYPES = ["LAN", "SERIAL", "USB", "GPIO", "VIRTUAL"];

function useDeploymentParams() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const params = new URLSearchParams(search);
  const lotId = Number(params.get("lotId")) || null;
  const stepParam = Number(params.get("step"));
  const go = (next: { lotId?: number | null; step?: number }) => {
    const query = new URLSearchParams();
    const lot = next.lotId === undefined ? lotId : next.lotId;
    if (lot) query.set("lotId", String(lot));
    query.set("step", String(next.step ?? (stepParam || 1)));
    navigate(`${PAGE}?${query.toString()}`);
  };
  return { lotId, step: stepParam >= 1 && stepParam <= 7 ? stepParam : null, go };
}

export default function SiteDeploymentPage() {
  const { lotId, step: stepParam, go } = useDeploymentParams();
  const lots = useLoad<LotRow[]>(`${BASE}/lots`);
  const deployment = useLoad<Deployment>(lotId ? `${BASE}/lots/${lotId}` : null);
  const models = useLoad<ModelSummary[]>(`${BASE}/models`);
  const data = deployment.data;
  const done = (key: string) => Boolean(data?.steps.find((item) => item.key === key)?.done);
  const firstOpen = data ? Math.max(1, STEPS.findIndex((item) => !done(item.key)) + 1 || 7) : 1;
  const step = stepParam ?? (lotId ? firstOpen : 1);
  const reloadAll = () => { deployment.reload(); lots.reload(); };

  return <Page eyebrow="Super Admin · Site & Parking Lot" title="Triển khai Site & Parking Lot" testId="page-site-deployment"
    description="Bảy bước từ tạo Site đến nghiệm thu. Bãi được dựng theo một Parking Model đã phát hành: số làn lấy từ phần B, danh sách thiết bị từ phần C."
    actions={<div className="flex flex-wrap items-center gap-2">
      <SelectInput testId="select-deployment-lot" ariaLabel="Chọn bãi đang triển khai" className="w-72" value={lotId ?? ""} placeholder="— Triển khai bãi mới —"
        onChange={(value) => go({ lotId: value ? Number(value) : null, step: value ? undefined : 1 })}
        options={(lots.data ?? []).map((lot) => ({ value: lot.id, label: `${lot.name}${lot.modelCode ? ` · ${lot.modelCode}` : ""}` }))} />
      {lotId && <Button type="button" variant="outline" size="sm" onClick={() => go({ lotId: null, step: 1 })} data-testid="button-new-deployment"><Plus className="mr-1 h-4 w-4" />Bãi mới</Button>}
    </div>}>
    <Stepper current={step} done={done} onPick={(index) => go({ step: index })} hasLot={Boolean(lotId)} />
    <LoadState loading={deployment.loading && !data} error={deployment.error} onRetry={deployment.reload} />
    {(!lotId || data) && <>
      {step === 1 && <SiteStep deployment={data} onLinked={reloadAll} onNext={() => go({ step: 2 })} />}
      {step === 2 && <LotStep deployment={data} models={models.data ?? []} modelsLoading={models.loading}
        onCreated={(id) => { lots.reload(); go({ lotId: id, step: 3 }); }} onApplied={() => { reloadAll(); go({ step: 3 }); }} />}
      {lotId && data && step === 3 && <StructureStep deployment={data} />}
      {lotId && data && step === 4 && <RequirementsStep deployment={data} onChanged={reloadAll} />}
      {lotId && data && step === 5 && <AssignmentStep deployment={data} onChanged={reloadAll} />}
      {lotId && data && step === 6 && <ConfigurationStep deployment={data} onChanged={reloadAll} />}
      {lotId && data && step === 7 && <CommissioningStep deployment={data} />}
      {!lotId && step > 2 && <Hint tone="warn">Tạo hoặc chọn bãi xe ở bước 2 trước.</Hint>}
      <div className="flex justify-between">
        <Button type="button" variant="outline" disabled={step <= 1} onClick={() => go({ step: step - 1 })} data-testid="button-step-back"><ArrowLeft className="mr-1 h-4 w-4" />Bước trước</Button>
        <Button type="button" disabled={step >= 7 || (!lotId && step >= 2)} onClick={() => go({ step: step + 1 })} data-testid="button-step-next">Bước tiếp<ArrowRight className="ml-1 h-4 w-4" /></Button>
      </div>
    </>}
  </Page>;
}

function Stepper({ current, done, onPick, hasLot }: { current: number; done: (key: string) => boolean; onPick: (step: number) => void; hasLot: boolean }) {
  return <ol className="grid gap-2 sm:grid-cols-4 xl:grid-cols-7" data-testid="deployment-stepper">
    {STEPS.map((item, index) => {
      const number = index + 1;
      const active = number === current;
      const complete = hasLot && done(item.key);
      return <li key={item.key}>
        <button type="button" onClick={() => onPick(number)} disabled={!hasLot && number > 2} data-testid={`step-${number}`} data-done={complete}
          className={`flex h-full w-full items-start gap-2 rounded-xl border p-2.5 text-left transition-colors disabled:opacity-50 ${active ? "border-primary bg-primary/5" : "hover:bg-muted/40"}`}>
          <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-black ${complete ? "bg-emerald-600 text-white" : active ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
            {complete ? <CheckCircle2 className="h-4 w-4" /> : number}
          </span>
          <span className="min-w-0"><span className="block text-xs font-bold leading-tight">{item.title}</span><span className="block text-[11px] leading-tight text-muted-foreground">{item.detail}</span></span>
        </button>
      </li>;
    })}
  </ol>;
}

function StepPanel({ number, children, actions, description }: { number: number; children: ReactNode; actions?: ReactNode; description?: ReactNode }) {
  const item = STEPS[number - 1];
  return <Panel title={`Bước ${number} · ${item.title}`} description={description ?? item.detail} actions={actions} testId={`panel-step-${number}`}>{children}</Panel>;
}

function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
    {rows.map(([label, value]) => <div key={label} className="flex justify-between gap-3 border-b border-dashed py-1">
      <dt className="text-muted-foreground">{label}</dt><dd className="text-right font-medium">{value ?? "—"}</dd>
    </div>)}
  </dl>;
}

// ───────────── Step 1 · Site ─────────────

function SiteStep({ deployment, onLinked, onNext }: { deployment: Deployment | null; onLinked: () => void; onNext: () => void }) {
  const sites = useLoad<SiteRecord[]>("/platform-admin/master-data/modules/site");
  const partners = useLoad<Array<{ id: number; companyName: string }>>("/partners");
  const [siteId, setSiteId] = useSiteChoice();
  const [creating, setCreating] = useState(false);
  const action = useAction(onLinked);
  const partnerName = (id: unknown) => partners.data?.find((partner) => partner.id === Number(id))?.companyName ?? "—";
  const usable = (sites.data ?? []).filter((site) => !site.archivedAt && (!deployment || Number(site.attributes.partnerId) === deployment.lot.partnerId));
  const current = deployment?.site ?? null;
  const chosen = usable.find((site) => site.id === Number(siteId)) ?? null;

  return <StepPanel number={1} description="Site là địa điểm thực tế (đối tác, địa chỉ, người quản lý). Một Site có thể có nhiều bãi xe."
    actions={<Button type="button" size="sm" variant="outline" onClick={() => setCreating(true)} data-testid="button-create-site"><Plus className="mr-1 h-4 w-4" />Tạo Site mới</Button>}>
    <div className="space-y-3">
      {current && <Hint>Bãi <b>{deployment!.lot.name}</b> thuộc Site <b>{current.name}</b> ({current.code}).</Hint>}
      <Field label="Site" hint={deployment ? "Chỉ hiện Site cùng đối tác với bãi." : "Site được chọn sẽ gắn vào bãi tạo ở bước 2."}>
        <SelectInput testId="select-site" value={siteId || current?.id || ""} placeholder="— Chọn Site —" onChange={setSiteId}
          options={usable.map((site) => ({ value: site.id, label: `${site.code} · ${site.name} · ${partnerName(site.attributes.partnerId)}` }))} />
      </Field>
      {(chosen ?? current) && <Facts rows={[
        ["Đối tác", partnerName((chosen ?? current)!.attributes.partnerId)],
        ["Tỉnh / thành", String((chosen ?? current)!.attributes.province ?? "—")],
        ["Địa chỉ", String((chosen ?? current)!.attributes.address ?? "—")],
        ["Người quản lý", String((chosen ?? current)!.attributes.managerName ?? "—")],
      ]} />}
      <Feedback error={action.error} notice={action.notice} />
      <div className="flex gap-2">
        {deployment && chosen && chosen.id !== current?.id && <Button type="button" disabled={action.busy} data-testid="button-link-site"
          onClick={() => action.run(() => api(`${BASE}/lots/${deployment.lot.id}/site`, { body: { siteId: chosen.id } }), "Đã gắn bãi vào Site.")}>Gắn bãi vào Site này</Button>}
        {!deployment && <Button type="button" disabled={!chosen} onClick={onNext} data-testid="button-site-continue">Dùng Site này, sang bước 2</Button>}
      </div>
    </div>
    <CreateSiteModal open={creating} onClose={() => setCreating(false)} partners={partners.data ?? []} fixedPartnerId={deployment?.lot.partnerId ?? null}
      onCreated={(id) => { setCreating(false); sites.reload(); setSiteId(String(id)); }} />
  </StepPanel>;
}

/** The Site picked for a new lot, kept across steps 1 and 2 of the same browser tab. */
function useSiteChoice(): [string, (value: string) => void] {
  const [value, setValue] = useState(() => sessionStorage.getItem("site-deployment.siteId") ?? "");
  return [value, (next: string) => { sessionStorage.setItem("site-deployment.siteId", next); setValue(next); }];
}

function CreateSiteModal({ open, onClose, partners, fixedPartnerId, onCreated }: {
  open: boolean; onClose: () => void; partners: Array<{ id: number; companyName: string }>; fixedPartnerId: number | null; onCreated: (id: number) => void;
}) {
  const empty = { code: "", name: "", partnerId: fixedPartnerId ? String(fixedPartnerId) : "", province: "", address: "", managerName: "", managerPhone: "" };
  const [form, setForm] = useState(empty);
  useEffect(() => { if (open) setForm(empty); }, [open]);
  const action = useAction();
  const set = (key: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }));
  const valid = form.code.trim() && form.name.trim() && form.partnerId && form.province && form.address.trim() && form.managerName.trim();
  const save = () => action.run(async () => {
    const record = await api<{ id: number }>("/platform-admin/master-data/modules/site", { body: {
      code: form.code, name: form.name, attributes: {
        partnerId: Number(form.partnerId), province: form.province, address: form.address.trim(), managerName: form.managerName.trim(),
        ...(form.managerPhone.trim() ? { managerPhone: form.managerPhone.trim() } : {}),
      },
    } });
    onCreated(record.id);
  });
  return <Modal open={open} onClose={onClose} title="Tạo Site" description="Bước 1: đối tác, địa chỉ, người quản lý." size="lg"
    footer={<><Button type="button" variant="outline" onClick={onClose}>Hủy</Button><Button type="button" disabled={!valid || action.busy} onClick={save} data-testid="button-save-site">Tạo Site</Button></>}>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Mã Site" required><TextInput data-testid="input-site-code" value={form.code} onChange={(event) => set("code")(event.target.value)} placeholder="VD: SITE-HN-001" /></Field>
      <Field label="Tên địa điểm" required><TextInput data-testid="input-site-name" value={form.name} onChange={(event) => set("name")(event.target.value)} /></Field>
      <Field label="Đối tác (Partner)" required>
        <SelectInput testId="select-site-partner" value={form.partnerId} placeholder="— Chọn đối tác —" onChange={set("partnerId")} disabled={Boolean(fixedPartnerId)}
          options={partners.map((partner) => ({ value: partner.id, label: partner.companyName }))} />
      </Field>
      <Field label="Tỉnh / thành" required>
        <SelectInput testId="select-site-province" value={form.province} placeholder="— Chọn —" onChange={set("province")} options={PROVINCES.map((name) => ({ value: name, label: name }))} />
      </Field>
      <Field label="Địa chỉ" required className="sm:col-span-2"><TextInput data-testid="input-site-address" value={form.address} onChange={(event) => set("address")(event.target.value)} /></Field>
      <Field label="Người quản lý" required><TextInput data-testid="input-site-manager" value={form.managerName} onChange={(event) => set("managerName")(event.target.value)} /></Field>
      <Field label="Điện thoại người quản lý"><TextInput value={form.managerPhone} onChange={(event) => set("managerPhone")(event.target.value)} /></Field>
    </div>
    <div className="mt-3"><Feedback error={action.error} /></div>
  </Modal>;
}

// ───────────── Step 2 · Parking Lot + Parking Model ─────────────

function ModelCard({ model, selected, onPick }: { model: ModelSummary; selected: boolean; onPick: () => void }) {
  return <button type="button" onClick={onPick} data-testid={`model-${model.code}`}
    className={`w-full rounded-xl border p-3 text-left transition-colors ${selected ? "border-primary bg-primary/5" : "hover:bg-muted/40"}`}>
    <span className="flex items-center justify-between gap-2"><span className="text-sm font-bold">{model.name}</span><span className="text-[11px] text-muted-foreground">{model.code} · v{model.version}</span></span>
    {model.description && <span className="mt-1 block text-xs text-muted-foreground">{model.description}</span>}
    <span className="mt-2 flex flex-wrap gap-1 text-[11px]">
      {model.parkingLotType && <Tag>{model.parkingLotType}</Tag>}
      {model.laneMode && <Tag>{model.laneMode}</Tag>}
      <Tag>{model.flexibleLanes ? "Số làn linh hoạt" : `${model.entryLanes} vào / ${model.exitLanes} ra`}</Tag>
      {model.accessMethods.slice(0, 3).map((method) => <Tag key={method}>{method}</Tag>)}
      <Tag>{model.deviceRequirements.length} loại thiết bị</Tag>
    </span>
  </button>;
}

const Tag = ({ children }: { children: ReactNode }) => <span className="rounded-md bg-muted px-1.5 py-0.5 font-medium">{children}</span>;

function ModelDetail({ model }: { model: ModelSummary }) {
  return <div className="space-y-3 rounded-xl border bg-muted/20 p-3" data-testid="model-detail">
    <div>
      <p className="text-xs font-bold uppercase text-muted-foreground">A · Parking Operation</p>
      <Facts rows={[["Parking Lot Type", model.parkingLotType], ["Lane Mode", model.laneMode], ["Fee Model", model.feeModel],
        ["Vehicle Types", model.vehicleTypes.length ? model.vehicleTypes.join(", ") : "—"]]} />
    </div>
    <div>
      <p className="text-xs font-bold uppercase text-muted-foreground">B · Lane & Access</p>
      <Facts rows={[["Entry / Exit Lane", model.flexibleLanes ? "Chọn khi tạo bãi" : `${model.entryLanes} / ${model.exitLanes}`], ["Lane Direction", model.laneLayout],
        ["Access Control Mode", model.accessControlMode], ["ANPR / RFID / Ticket", model.accessMethods.join(", ") || "—"], ["Barrier", model.barrierRequirement],
        ["Parking Mode của bãi", model.parkingMode]]} />
    </div>
    <div>
      <p className="text-xs font-bold uppercase text-muted-foreground">C · Device Requirements</p>
      <ul className="mt-1 space-y-1 text-xs">
        {model.deviceRequirements.map((row, index) => <li key={index} className="flex flex-wrap justify-between gap-2 border-b border-dashed pb-1">
          <span><b>{row.deviceType}</b> {row.mandatory ? <span className="text-emerald-700">bắt buộc</span> : <span className="text-muted-foreground">tùy chọn</span>}</span>
          <span className="text-muted-foreground">{row.quantity} · {row.quantityRule ?? "—"}{row.profile ? ` · ${row.profile}` : ""}</span>
        </li>)}
        {!model.deviceRequirements.length && <li className="text-muted-foreground">Model chưa khai báo thiết bị ở phần C.</li>}
      </ul>
    </div>
  </div>;
}

function LotStep({ deployment, models, modelsLoading, onCreated, onApplied }: {
  deployment: Deployment | null; models: ModelSummary[]; modelsLoading: boolean; onCreated: (lotId: number) => void; onApplied: () => void;
}) {
  const [siteId] = useSiteChoice();
  const sites = useLoad<SiteRecord[]>(deployment ? null : "/platform-admin/master-data/modules/site");
  const site = deployment ? null : (sites.data ?? []).find((record) => record.id === Number(siteId)) ?? null;
  const [modelId, setModelId] = useState<number | null>(deployment?.model?.recordId ?? null);
  const model = models.find((item) => item.recordId === modelId) ?? null;
  const [lanes, setLanes] = useState({ entry: "", exit: "" });
  useEffect(() => { if (model) setLanes({ entry: String(deployment?.lot.entryLaneCount ?? model.entryLanes), exit: String(deployment?.lot.exitLaneCount ?? model.exitLanes) }); }, [model?.recordId]);
  const [form, setForm] = useState({ name: "", address: "", capacity: "200", motorbikeCapacity: "120", carCapacity: "80", openingHour: "06:00", closingHour: "22:00" });
  useEffect(() => { if (site) setForm((previous) => ({ ...previous, address: previous.address || String(site.attributes.address ?? "") })); }, [site?.id]);
  const action = useAction();
  const lanePayload = model?.flexibleLanes ? { entryLanes: Number(lanes.entry) || undefined, exitLanes: Number(lanes.exit) || undefined } : {};

  const apply = () => action.run(async () => {
    await api(`${BASE}/lots/${deployment!.lot.id}/model`, { body: { modelRecordId: modelId, ...lanePayload } });
    onApplied();
  });
  const create = () => action.run(async () => {
    if (!site || !model) return;
    const entry = model.flexibleLanes ? Number(lanes.entry) || 1 : model.entryLanes;
    const exit = model.flexibleLanes ? Number(lanes.exit) || 1 : model.exitLanes;
    const lot = await api<{ id: number; deployment?: { error?: string } }>("/parking-lots", { body: {
      name: form.name.trim(), address: form.address.trim(), city: String(site.attributes.province ?? ""), partnerId: Number(site.attributes.partnerId),
      capacity: Number(form.capacity), motorbikeCapacity: Number(form.motorbikeCapacity), carCapacity: Number(form.carCapacity),
      siteType: PLT_SITE_TYPES[model.parkingLotTypeCode ?? ""] ?? "other", parkingMode: model.parkingMode, entryLaneCount: entry, exitLaneCount: exit,
      ...(model.deploymentMode ? { deploymentMode: model.deploymentMode } : {}), openingHour: form.openingHour, closingHour: form.closingHour,
      parkingModelRecordId: model.recordId, siteId: site.id,
    } });
    if (lot.deployment?.error) throw new Error(`Đã tạo bãi #${lot.id} nhưng: ${lot.deployment.error}`);
    onCreated(lot.id);
  });
  const set = (key: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }));
  const canCreate = site && model && form.name.trim() && form.address.trim() && Number(form.capacity) > 0;

  return <StepPanel number={2} description={deployment ? "Đổi hoặc áp dụng lại Parking Model: cập nhật Parking Mode, số làn và danh sách thiết bị; thiết bị đã gán được giữ lại." : "Nhập thông tin bãi và chọn Parking Model đã phát hành, ví dụ Smart Parking ANPR."}>
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-3">
        {deployment ? <Facts rows={[
          ["Bãi xe", deployment.lot.name], ["Đối tác", deployment.lot.partnerName], ["Trạng thái", <StatusBadge status={deployment.lot.status} />],
          ["Parking Mode", deployment.lot.parkingMode], ["Mô hình triển khai", deployment.lot.deploymentMode],
          ["Parking Model đang áp dụng", deployment.model ? `${deployment.model.name} (${deployment.model.code} v${deployment.model.version})` : "Chưa áp dụng"],
        ]} /> : <>
          {!site && <Hint tone="warn">Chọn hoặc tạo Site ở bước 1 trước.</Hint>}
          {site && <Hint>Site: <b>{site.name}</b> · {String(site.attributes.province ?? "")}</Hint>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tên bãi xe" required className="sm:col-span-2"><TextInput data-testid="input-lot-name" value={form.name} onChange={(event) => set("name")(event.target.value)} /></Field>
            <Field label="Địa chỉ bãi" required className="sm:col-span-2"><TextInput data-testid="input-lot-address" value={form.address} onChange={(event) => set("address")(event.target.value)} /></Field>
            <Field label="Sức chứa (chỗ)" required><TextInput type="number" min={1} value={form.capacity} onChange={(event) => set("capacity")(event.target.value)} /></Field>
            <Field label="Chỗ xe máy / ô tô">
              <div className="flex gap-2"><TextInput type="number" min={0} value={form.motorbikeCapacity} onChange={(event) => set("motorbikeCapacity")(event.target.value)} />
                <TextInput type="number" min={0} value={form.carCapacity} onChange={(event) => set("carCapacity")(event.target.value)} /></div>
            </Field>
            <Field label="Giờ mở cửa"><TextInput type="time" value={form.openingHour} onChange={(event) => set("openingHour")(event.target.value)} /></Field>
            <Field label="Giờ đóng cửa"><TextInput type="time" value={form.closingHour} onChange={(event) => set("closingHour")(event.target.value)} /></Field>
          </div>
        </>}
        {model?.flexibleLanes && <div className="grid grid-cols-2 gap-3">
          <Field label="Số làn vào" hint="Lane Mode linh hoạt: chọn 1–16."><TextInput data-testid="input-entry-lanes" type="number" min={1} max={16} value={lanes.entry} onChange={(event) => setLanes((previous) => ({ ...previous, entry: event.target.value }))} /></Field>
          <Field label="Số làn ra"><TextInput data-testid="input-exit-lanes" type="number" min={1} max={16} value={lanes.exit} onChange={(event) => setLanes((previous) => ({ ...previous, exit: event.target.value }))} /></Field>
        </div>}
        <Feedback error={action.error} notice={action.notice} />
        {deployment
          ? <Button type="button" disabled={!model || action.busy} onClick={apply} data-testid="button-apply-model">{deployment.model ? "Áp dụng Parking Model" : "Áp dụng và sinh làn, thiết bị"}</Button>
          : <Button type="button" disabled={!canCreate || action.busy} onClick={create} data-testid="button-create-lot">Tạo bãi theo Parking Model</Button>}
      </div>
      <div className="space-y-2">
        <p className="text-xs font-semibold text-muted-foreground">Parking Model đã phát hành <Link href="/super-admin/module?page=parking-model-list" className="ml-1 text-emerald-700 hover:underline">Quản lý <ExternalLink className="inline h-3 w-3" /></Link></p>
        {modelsLoading && <p className="text-sm text-muted-foreground">Đang tải…</p>}
        <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
          {models.map((item) => <ModelCard key={item.recordId} model={item} selected={item.recordId === modelId} onPick={() => setModelId(item.recordId)} />)}
        </div>
        {model && <ModelDetail model={model} />}
      </div>
    </div>
  </StepPanel>;
}

// ───────────── Step 3 · Structure ─────────────

function StructureStep({ deployment }: { deployment: Deployment }) {
  const { lot, lanes, model, devices } = deployment;
  const deviceName = (id: number | null) => devices.find((device) => device.id === id)?.name ?? "—";
  return <StepPanel number={3} description="Làn Entry / Exit được tạo tự động theo Parking Model (cổng vận hành, mã làn). Mỗi làn ra có sẵn barie vận hành thủ công cho đến khi gán barie thật.">
    <div className="space-y-3">
      <Facts rows={[["Lane Mode", model?.summary?.laneMode], ["Bố trí làn", model?.summary?.laneLayout], ["Số làn vào", lot.entryLaneCount], ["Số làn ra", lot.exitLaneCount]]} />
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[560px] text-sm" data-testid="table-lanes">
          <thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="p-2 text-left">Làn</th><th className="p-2 text-left">Mã làn</th><th className="p-2 text-left">Chiều</th><th className="p-2 text-left">Trạng thái cổng</th><th className="p-2 text-left">Barie gắn cổng</th></tr></thead>
          <tbody>{lanes.map((lane) => <tr key={lane.id} className="border-t">
            <td className="p-2 font-semibold">{lane.laneName ?? lane.name}</td><td className="p-2 font-mono text-xs">{lane.laneKey}</td>
            <td className="p-2">{lane.direction === "entry" ? "Entry · vào" : "Exit · ra"}</td><td className="p-2"><StatusBadge status={lane.status} /></td>
            <td className="p-2">{deviceName(lane.deviceId)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Khu vực đỗ và sức chứa theo loại xe chỉnh ở <Link href={`/super-admin/site-configuration?lotId=${lot.id}`} className="font-semibold text-emerald-700 hover:underline">Site Configuration</Link>; đổi số làn bằng cách áp dụng lại model ở bước 2.</p>
    </div>
  </StepPanel>;
}

// ───────────── Step 4 · Requirements ─────────────

const scopeText = (line: Line) => line.scope === "lane" ? line.laneName ?? "Làn" : SCOPE_LABELS[line.scope];

function RequirementsStep({ deployment, onChanged }: { deployment: Deployment; onChanged: () => void }) {
  const action = useAction(onChanged);
  const { requirements, totals, model } = deployment;
  return <StepPanel number={4} description={model ? `Sinh từ phần C của ${model.name} (v${model.version}) và ${deployment.lot.entryLaneCount + deployment.lot.exitLaneCount} làn.` : "Áp dụng Parking Model ở bước 2 để sinh danh sách."}
    actions={model && <Button type="button" size="sm" variant="outline" disabled={action.busy} data-testid="button-regenerate"
      onClick={() => action.run(() => api(`${BASE}/lots/${deployment.lot.id}/regenerate`, { body: {} }), "Đã sinh lại danh sách, giữ các thiết bị đã gán.")}><RefreshCw className="mr-1 h-4 w-4" />Sinh lại theo model</Button>}>
    <div className="space-y-3">
      {model && model.latestVersion !== null && model.latestVersion !== model.version && <Hint tone="warn">Parking Model đã có version {model.latestVersion}; bãi đang theo version {model.version}. Bấm “Sinh lại theo model” để cập nhật.</Hint>}
      <p className="text-sm"><b>{totals.lines}</b> thiết bị, trong đó <b>{totals.required}</b> bắt buộc.</p>
      <Feedback error={action.error} notice={action.notice} />
      <RequirementTable lines={requirements} render={(line) => <>
        <td className="p-2 text-xs">{line.profileName ?? "—"}</td>
        <td className="p-2 text-xs text-muted-foreground">{line.compatibility ?? "—"}</td>
      </>} headers={["Default Profile", "Compatibility"]} />
    </div>
  </StepPanel>;
}

function RequirementTable({ lines, headers, render }: { lines: Line[]; headers: string[]; render: (line: Line) => ReactNode }) {
  if (!lines.length) return <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Chưa có dòng thiết bị nào.</p>;
  return <div className="overflow-x-auto rounded-xl border">
    <table className="w-full min-w-[880px] text-sm" data-testid="table-requirements">
      <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>
        <th className="p-2 text-left">#</th><th className="p-2 text-left">Loại thiết bị</th><th className="p-2 text-left">Bắt buộc</th><th className="p-2 text-left">Phạm vi</th>
        {headers.map((header) => <th key={header} className="p-2 text-left">{header}</th>)}
      </tr></thead>
      <tbody>{lines.map((line) => <tr key={line.id} className="border-t align-top" data-testid={`requirement-${line.lineNo}`}>
        <td className="p-2 text-xs text-muted-foreground">{line.lineNo}</td>
        <td className="p-2"><span className="font-semibold">{line.deviceTypeName}</span><span className="block text-[11px] text-muted-foreground">{line.deviceTypeCode} · {line.deviceCategory}</span></td>
        <td className="p-2">{line.required ? <span className="text-xs font-semibold text-emerald-700">Bắt buộc</span> : <span className="text-xs text-muted-foreground">Tùy chọn</span>}</td>
        <td className="p-2 text-xs">{scopeText(line)}</td>
        {render(line)}
      </tr>)}</tbody>
    </table>
  </div>;
}

// ───────────── Step 5 · Assignment ─────────────

function AssignmentStep({ deployment, onChanged }: { deployment: Deployment; onChanged: () => void }) {
  const action = useAction(onChanged);
  const [adding, setAdding] = useState<Line | null>(null);
  const { requirements, devices, gateways, totals, lot } = deployment;
  const usedDevices = new Set(requirements.map((line) => line.assignedDeviceId).filter(Boolean));
  const usedGateways = new Set(requirements.map((line) => line.assignedGatewayId).filter(Boolean));
  const options = (line: Line) => [
    ...devices.filter((device) => line.source.deviceTypes.includes(device.type) && (!usedDevices.has(device.id) || device.id === line.assignedDeviceId))
      .map((device) => ({ value: `d:${device.id}`, label: `${device.name} · ${DEVICE_TYPE_LABELS[device.type] ?? device.type}${device.serialNumber ? ` · SN ${device.serialNumber}` : ""}` })),
    ...(line.source.gateways ? gateways.filter((gateway) => !usedGateways.has(gateway.id) || gateway.id === line.assignedGatewayId)
      .map((gateway) => ({ value: `g:${gateway.id}`, label: `${gateway.name} · Gateway / Edge · SN ${gateway.serialNumber}` })) : []),
  ];
  const current = (line: Line) => line.assignedDeviceId ? `d:${line.assignedDeviceId}` : line.assignedGatewayId ? `g:${line.assignedGatewayId}` : "";
  const assign = (line: Line, value: string) => action.run(() => api(`${BASE}/lots/${lot.id}/requirements/${line.id}`, {
    method: "PUT", body: value.startsWith("d:") ? { deviceId: Number(value.slice(2)) } : value.startsWith("g:") ? { gatewayId: Number(value.slice(2)) } : { deviceId: null },
  }), value ? "Đã gán thiết bị." : "Đã bỏ gán.");
  return <StepPanel number={5} description="Chọn thiết bị thực tế từ Device Inventory của bãi cho từng dòng. Thiết bị gán vào làn được cập nhật mã làn và chiều."
    actions={<div className="flex gap-2">
      <Link href="/super-admin/devices"><Button type="button" size="sm" variant="outline">Device Inventory</Button></Link>
      <Link href="/super-admin/iot-gateways"><Button type="button" size="sm" variant="outline">Gateway / Edge</Button></Link>
    </div>}>
    <div className="space-y-3">
      <p className="text-sm" data-testid="text-assignment-progress">Đã gán <b>{totals.assignedRequired}/{totals.required}</b> thiết bị bắt buộc.</p>
      <Feedback error={action.error} notice={action.notice} />
      <RequirementTable lines={requirements} headers={["Thiết bị thực tế", ""]} render={(line) => <>
        <td className="p-2"><SelectInput testId={`select-assign-${line.lineNo}`} value={current(line)} placeholder="— Chưa gán —" disabled={action.busy}
          onChange={(value) => assign(line, value)} options={options(line)} className="min-w-[260px]" /></td>
        <td className="p-2"><Button type="button" size="sm" variant="ghost" onClick={() => setAdding(line)} data-testid={`button-add-device-${line.lineNo}`}><Plus className="mr-1 h-3.5 w-3.5" />Thêm mới</Button></td>
      </>} />
    </div>
    <AddDeviceModal line={adding} lot={lot} onClose={() => setAdding(null)} onAdded={() => { setAdding(null); onChanged(); }} />
  </StepPanel>;
}

/** Registers a device (or Device Gateway) in the lot's inventory and assigns it to the line in one go. */
function AddDeviceModal({ line, lot, onClose, onAdded }: { line: Line | null; lot: Deployment["lot"]; onClose: () => void; onAdded: () => void }) {
  const gatewayOnly = Boolean(line && line.source.gateways && !line.source.deviceTypes.length);
  const [form, setForm] = useState({ kind: "device", type: "", name: "", vendor: "", model: "", serialNumber: "", ipAddress: "", port: "", protocol: "" });
  useEffect(() => {
    if (!line) return;
    setForm({ kind: gatewayOnly ? "gateway" : "device", type: line.source.deviceTypes[0] ?? "", name: `${line.deviceTypeName}${line.laneName ? ` · ${line.laneName}` : ""}`,
      vendor: "", model: "", serialNumber: "", ipAddress: "", port: "", protocol: "" });
  }, [line?.id]);
  const action = useAction();
  const set = (key: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }));
  const save = () => action.run(async () => {
    if (!line) return;
    if (form.kind === "gateway") {
      const gateway = await api<{ id: number }>("/iot-gateways", { body: {
        lotId: lot.id, name: form.name.trim(), serialNumber: form.serialNumber.trim(), ipAddress: form.ipAddress.trim() || null,
        model: form.model.trim() || null, ...(form.vendor.trim() ? { manufacturer: form.vendor.trim() } : {}),
      } });
      await api(`${BASE}/lots/${lot.id}/requirements/${line.id}`, { method: "PUT", body: { gatewayId: gateway.id } });
    } else {
      const code = `LOT-${lot.id}-${(line.deviceTypeCode ?? "DEV").replace(/^DT-/, "")}-${Date.now().toString(36).toUpperCase()}`;
      const device = await api<{ id: number }>("/devices", { body: {
        deviceId: code, name: form.name.trim(), type: form.type, lotId: lot.id, vendor: form.vendor.trim() || null, model: form.model.trim() || null,
        serialNumber: form.serialNumber.trim() || null, ipAddress: form.ipAddress.trim() || null, port: Number(form.port) || null,
        protocol: form.protocol.trim() || null, connectionType: form.ipAddress.trim() ? "LAN" : null, status: "offline",
      } });
      await api(`${BASE}/lots/${lot.id}/requirements/${line.id}`, { method: "PUT", body: { deviceId: device.id } });
    }
    onAdded();
  });
  const valid = form.name.trim() && (form.kind === "gateway" ? form.serialNumber.trim() : form.type);
  return <Modal open={Boolean(line)} onClose={onClose} title="Thêm thiết bị vào Device Inventory" size="lg"
    description={line ? `${line.deviceTypeName} · ${scopeText(line)} · bãi ${lot.name}` : ""}
    footer={<><Button type="button" variant="outline" onClick={onClose}>Hủy</Button><Button type="button" disabled={!valid || action.busy} onClick={save} data-testid="button-save-device">Thêm và gán</Button></>}>
    <div className="grid gap-3 sm:grid-cols-2">
      {line && line.source.gateways && line.source.deviceTypes.length > 0 && <Field label="Loại hồ sơ" className="sm:col-span-2">
        <SelectInput value={form.kind} onChange={set("kind")} options={[{ value: "device", label: "Thiết bị (Device Inventory)" }, { value: "gateway", label: "Device Gateway / Edge" }]} />
      </Field>}
      {form.kind === "device" && <Field label="Loại thiết bị trong kho" required>
        <SelectInput testId="select-new-device-type" value={form.type} onChange={set("type")} options={(line?.source.deviceTypes ?? []).map((type) => ({ value: type, label: DEVICE_TYPE_LABELS[type] ?? type }))} />
      </Field>}
      <Field label="Tên" required><TextInput data-testid="input-new-device-name" value={form.name} onChange={(event) => set("name")(event.target.value)} /></Field>
      <Field label="Hãng"><TextInput value={form.vendor} onChange={(event) => set("vendor")(event.target.value)} /></Field>
      <Field label="Model"><TextInput value={form.model} onChange={(event) => set("model")(event.target.value)} /></Field>
      <Field label="Số serial" required={form.kind === "gateway"}><TextInput data-testid="input-new-device-serial" value={form.serialNumber} onChange={(event) => set("serialNumber")(event.target.value)} /></Field>
      <Field label="Địa chỉ IP"><TextInput value={form.ipAddress} onChange={(event) => set("ipAddress")(event.target.value)} placeholder="192.168.1.10" /></Field>
      {form.kind === "device" && <>
        <Field label="Cổng"><TextInput type="number" value={form.port} onChange={(event) => set("port")(event.target.value)} /></Field>
        <Field label="Giao thức"><TextInput value={form.protocol} onChange={(event) => set("protocol")(event.target.value)} placeholder={line?.profileName ?? "ONVIF, RTSP, TCP…"} /></Field>
      </>}
    </div>
    <div className="mt-3"><Feedback error={action.error} /></div>
  </Modal>;
}

// ───────────── Step 6 · Configuration ─────────────

function ConfigurationStep({ deployment, onChanged }: { deployment: Deployment; onChanged: () => void }) {
  const assigned = deployment.requirements.filter((line) => line.assigned);
  return <StepPanel number={6} description="Thông số kết nối của từng thiết bị đã gán: IP, cổng, giao thức, firmware. Hồ sơ cấu hình mặc định của model gợi ý giao thức."
    actions={<div className="flex gap-2">
      <Link href="/super-admin/camera-config"><Button type="button" size="sm" variant="outline">Cấu hình camera & ANPR</Button></Link>
      <Link href="/super-admin/lane-equipment"><Button type="button" size="sm" variant="outline">Kết nối controller / barie theo làn</Button></Link>
    </div>}>
    <div className="space-y-3">
      <p className="text-sm">Đã cấu hình <b>{deployment.totals.configuredRequired}/{deployment.totals.required}</b> thiết bị bắt buộc.</p>
      {!assigned.length && <Hint tone="warn">Chưa có thiết bị nào được gán ở bước 5.</Hint>}
      {assigned.map((line) => <ConfigRow key={line.id} line={line} lotId={deployment.lot.id} onSaved={onChanged} />)}
    </div>
  </StepPanel>;
}

function ConfigRow({ line, lotId, onSaved }: { line: Line; lotId: number; onSaved: () => void }) {
  const item = line.assigned!;
  const isDevice = item.kind === "device";
  const manual = isDevice && item.connectionType === "manual";
  const [form, setForm] = useState({
    ipAddress: item.ipAddress ?? "", port: isDevice && item.port ? String(item.port) : "", protocol: isDevice ? item.protocol ?? "" : "",
    connectionType: isDevice && item.connectionType && CONNECTION_TYPES.includes(item.connectionType) ? item.connectionType : "LAN", firmwareVersion: item.firmwareVersion ?? "",
  });
  const action = useAction(onSaved);
  const set = (key: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }));
  const save = () => action.run(async () => {
    if (item.kind === "device") {
      await api(`/devices/${item.id}`, { method: "PUT", body: {
        deviceId: item.deviceId, name: item.name, type: item.type, lotId, vendor: item.vendor, model: item.model, serialNumber: item.serialNumber,
        laneCode: item.laneCode, laneDirection: item.laneDirection === "entry" || item.laneDirection === "exit" ? item.laneDirection : null,
        connectionType: form.connectionType, protocol: form.protocol.trim() || null, ipAddress: form.ipAddress.trim() || null,
        port: Number(form.port) || null, firmwareVersion: form.firmwareVersion.trim() || null,
      } });
    } else {
      await api(`/iot-gateways/${item.id}`, { method: "PATCH", body: { ipAddress: form.ipAddress.trim() || null, ...(form.firmwareVersion.trim() ? { firmwareVersion: form.firmwareVersion.trim() } : {}) } });
    }
  }, "Đã lưu cấu hình.");
  return <div className="rounded-xl border p-3" data-testid={`config-${line.lineNo}`}>
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm"><b>{item.name}</b> <span className="text-muted-foreground">· {line.deviceTypeName} · {scopeText(line)}</span></p>
      <span className="flex items-center gap-2 text-xs">
        {line.configured ? <span className="flex items-center gap-1 text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" />Đã cấu hình</span> : <span className="flex items-center gap-1 text-amber-700"><Circle className="h-3.5 w-3.5" />Chưa đủ thông số</span>}
        <StatusBadge status={item.status} />
      </span>
    </div>
    {manual ? <p className="text-xs text-muted-foreground">Barie vận hành thủ công do hệ thống tạo sẵn. Khi lắp barie thật, gán nó ở bước 5 rồi cấu hình tại đây.</p> : <>
      <div className="grid gap-2 sm:grid-cols-5">
        <Field label="Địa chỉ IP"><TextInput value={form.ipAddress} onChange={(event) => set("ipAddress")(event.target.value)} data-testid={`input-ip-${line.lineNo}`} /></Field>
        {isDevice && <Field label="Cổng"><TextInput type="number" value={form.port} onChange={(event) => set("port")(event.target.value)} /></Field>}
        {isDevice && <Field label="Giao thức"><TextInput value={form.protocol} onChange={(event) => set("protocol")(event.target.value)} placeholder={line.profileName ?? ""} data-testid={`input-protocol-${line.lineNo}`} /></Field>}
        {isDevice && <Field label="Kết nối"><select className={inputClass} value={form.connectionType} onChange={(event) => set("connectionType")(event.target.value)}>{CONNECTION_TYPES.map((type) => <option key={type}>{type}</option>)}</select></Field>}
        <Field label="Firmware"><TextInput value={form.firmwareVersion} onChange={(event) => set("firmwareVersion")(event.target.value)} /></Field>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">{line.profileName ? `Hồ sơ mặc định: ${line.profileName}. ` : ""}{line.compatibility ? `Tương thích: ${line.compatibility}` : ""}</p>
        <Button type="button" size="sm" disabled={action.busy} onClick={save} data-testid={`button-save-config-${line.lineNo}`}>Lưu cấu hình</Button>
      </div>
      <Feedback error={action.error} notice={action.notice} />
    </>}
  </div>;
}

// ───────────── Step 7 · Commissioning ─────────────

function CommissioningStep({ deployment }: { deployment: Deployment }) {
  const readiness = useLoad<Readiness>(`/parking-lots/${deployment.lot.id}/readiness`);
  const action = useAction();
  const [, navigate] = useLocation();
  const { totals, lot } = deployment;
  const deviceChecks = [
    { key: "assigned", label: "Đã gán đủ thiết bị bắt buộc", ok: totals.required > 0 && totals.assignedRequired === totals.required, detail: `${totals.assignedRequired}/${totals.required}`, blocking: true },
    { key: "configured", label: "Thiết bị đã có thông số kết nối", ok: totals.required > 0 && totals.configuredRequired === totals.required, detail: `${totals.configuredRequired}/${totals.required}`, blocking: true },
    { key: "online", label: "Thiết bị đã kết nối (online)", ok: totals.required > 0 && totals.onlineRequired === totals.required, detail: `${totals.onlineRequired}/${totals.required} · kiểm tra khi chạy thử`, blocking: false },
    { key: "site", label: "Bãi thuộc một Site", ok: Boolean(deployment.site), detail: deployment.site?.name ?? "Chưa gắn Site", blocking: true },
  ];
  const checks = useMemo(() => [...deviceChecks, ...(readiness.data?.checks ?? [])], [readiness.data, totals, deployment.site]);
  const open = () => action.run(async () => {
    const result = await api<{ id: number; code: string }>(`${BASE}/lots/${lot.id}/commissioning`, { body: {} });
    navigate(`/super-admin/module?page=site-deployment-commissioning&id=${result.id}`);
  });
  return <StepPanel number={7} description="Kiểm tra kết nối, chạy thử từng làn, nghiệm thu rồi kích hoạt bãi.">
    <div className="space-y-3">
      <ul className="divide-y rounded-xl border" data-testid="list-commissioning-checks">
        {checks.map((check) => <li key={check.key} className="flex items-start justify-between gap-3 p-2.5 text-sm">
          <span className="flex items-start gap-2">{check.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600" /> : <Circle className={`mt-0.5 h-4 w-4 ${check.blocking ? "text-amber-600" : "text-muted-foreground"}`} />}
            <span>{check.label}{!check.blocking && <span className="ml-1 text-[11px] text-muted-foreground">(khuyến nghị)</span>}</span></span>
          <span className="text-right text-xs text-muted-foreground">{check.detail}</span>
        </li>)}
      </ul>
      <LoadState loading={readiness.loading} error={readiness.error} onRetry={readiness.reload} />
      <Feedback error={action.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={action.busy} onClick={open} data-testid="button-open-commissioning">Lập hồ sơ nghiệm thu</Button>
        <Link href="/super-admin/approvals"><Button type="button" variant="outline" data-testid="link-activate-lot">{lot.status === "active" ? "Bãi đã kích hoạt" : "Duyệt & kích hoạt bãi"}</Button></Link>
      </div>
      <p className="text-xs text-muted-foreground">Hồ sơ nghiệm thu ghi các hạng mục chạy thử (làn vào/ra, nhận diện biển số, thanh toán, đồng bộ Local Core, đào tạo nhân viên) và biên bản ký.</p>
    </div>
  </StepPanel>;
}
