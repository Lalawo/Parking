import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, ExternalLink, Plus, RefreshCw } from "lucide-react";
import {
  Button, Feedback, Field, Hint, LoadState, Modal, Page, Panel, SelectInput, StatusBadge, TextInput, api, inputClass, useAction, useLoad,
} from "@/pages/cards/shared";
import {
  CreateSiteModal, ModelTreePreview, NewLotForm, deploymentLabel, sitesOfPartner, usePartners, usePublishedModels, useSiteRecords, type ModelSummary,
} from "./lot-create";

/**
 * Site and Parking Lot deployment in 7 steps (Super Admin): 1 Site → 2 Parking Lot with a published Parking Model →
 * 3 Entry / Exit lanes → 4 device list from the model → 5 devices from the lot's inventory → 6 device configuration →
 * 7 commissioning. API: /api/platform-admin/site-deployment.
 */
const BASE = "/platform-admin/site-deployment";
const PAGE = "/super-admin/site-deployment";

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
type StockItem = {
  id: number; deviceTypeRecordId: number | null; deviceTypeCode: string; deviceTypeName: string; name: string; vendor: string | null; model: string | null;
  serialNumber: string | null; ipAddress: string | null;
};
type Wiring = { cameraId: number; plate: boolean; plateLink: string | null; lastSeen: string | null } | { barrier: true; openMethod: string | null } | null;
type Line = {
  id: number; lineNo: number; deviceTypeRecordId: number | null; deviceTypeCode: string | null; deviceTypeName: string; deviceCategory: string | null; required: boolean;
  scope: "site" | "lot" | "lane"; laneKey: string | null; laneName: string | null; laneDirection: string | null; profileName: string | null;
  compatibility: string | null; source: { deviceTypes: string[]; gateways: boolean };
  assignedDeviceId: number | null; assignedGatewayId: number | null;
  assigned: ({ kind: "device" } & Device) | ({ kind: "gateway" } & Gateway) | null; configured: boolean; online: boolean; wiring: Wiring;
};
type Deployment = {
  lot: {
    id: number; name: string; address: string; city: string; status: string; siteCode: string | null; partnerId: number; partnerName: string;
    partnerStatus: string; parkingMode: string; deploymentMode: string; capacity: number; entryLaneCount: number; exitLaneCount: number;
  };
  site: { id: number; code: string; name: string; attributes: Record<string, unknown> } | null;
  model: { recordId: number | null; code: string; name: string; version: number; appliedAt: string; latestVersion: number | null; latestStatus: string | null; summary: ModelSummary | null } | null;
  lanes: Array<{ id: number; name: string; laneKey: string; laneName: string | null; direction: "entry" | "exit"; status: string; deviceId: number | null }>;
  requirements: Line[]; devices: Device[]; gateways: Gateway[]; stock: StockItem[];
  totals: { lines: number; required: number; assignedRequired: number; configuredRequired: number; onlineRequired: number };
  steps: Array<{ key: string; done: boolean }>;
};
type Readiness = { ready: boolean; checks: Array<{ key: string; label: string; ok: boolean; detail: string; blocking: boolean }> };

const STEPS = [
  { key: "site", title: "Tạo Site", detail: "Partner, địa chỉ, người quản lý" },
  { key: "lot", title: "Tạo Parking Lot", detail: "Chọn Parking Model đã phát hành" },
  { key: "structure", title: "Sinh cấu trúc bãi", detail: "Làn Entry / Exit theo model" },
  { key: "requirements", title: "Sinh yêu cầu thiết bị", detail: "Theo phần C của Parking Model" },
  { key: "assignment", title: "Gán thiết bị thực tế", detail: "Từ Kho thiết bị, tự nối vào làn" },
  { key: "configuration", title: "Device Configuration", detail: "IP, giao thức, thông số" },
  { key: "commissioning", title: "Commissioning", detail: "Kiểm tra, nghiệm thu, kích hoạt" },
];

const DEVICE_TYPE_LABELS: Record<string, string> = { lpr_camera: "Camera ANPR / IP", barrier: "Barie", ticket_machine: "Máy phát vé", qr_scanner: "Đầu đọc QR / thẻ", sensor: "Cảm biến / controller" };
const SCOPE_LABELS: Record<string, string> = { site: "Site", lot: "Toàn bãi", lane: "Làn" };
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
  const models = usePublishedModels();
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
      {step === 2 && <LotStep deployment={data} models={models.data ?? []}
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

/** Partner and Site picked for a new lot, kept across steps 1 and 2 in this browser tab. */
function useSiteChoice(): [{ partnerId: number | null; siteId: number | null }, (next: { partnerId: number | null; siteId: number | null }) => void] {
  const read = () => {
    try { return JSON.parse(sessionStorage.getItem("site-deployment.choice") ?? "") as { partnerId: number | null; siteId: number | null }; } catch { return { partnerId: null, siteId: null }; }
  };
  const [value, setValue] = useState(read);
  return [value, (next) => { sessionStorage.setItem("site-deployment.choice", JSON.stringify(next)); setValue(next); }];
}

function SiteStep({ deployment, onLinked, onNext }: { deployment: Deployment | null; onLinked: () => void; onNext: () => void }) {
  const sites = useSiteRecords();
  const partners = usePartners();
  const [choice, setChoice] = useSiteChoice();
  const [creating, setCreating] = useState(false);
  const action = useAction(onLinked);
  const partnerId = deployment ? deployment.lot.partnerId : choice.partnerId;
  const partnerSites = sitesOfPartner(sites.data, partnerId);
  const current = deployment?.site ?? null;
  const siteId = choice.siteId && partnerSites.some((site) => site.id === choice.siteId) ? choice.siteId : current?.id ?? null;
  const chosen = partnerSites.find((site) => site.id === siteId) ?? null;

  return <StepPanel number={1} description="Chọn đối tác, rồi chọn Site (địa điểm) của đối tác đó hoặc tạo Site mới. Một Site có thể có nhiều bãi xe.">
    <div className="space-y-3">
      {current && <Hint>Bãi <b>{deployment!.lot.name}</b> thuộc Site <b>{current.name}</b> ({current.code}).</Hint>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Đối tác (Partner)" required hint={deployment ? "Đối tác sở hữu bãi, không đổi ở đây." : undefined}>
          <SelectInput testId="select-partner" value={partnerId ?? ""} placeholder="— Chọn đối tác —" disabled={Boolean(deployment)}
            onChange={(value) => setChoice({ partnerId: value ? Number(value) : null, siteId: null })}
            options={(partners.data ?? []).map((partner) => ({ value: partner.id, label: partner.companyName }))} />
        </Field>
        <Field label="Site" required hint={partnerId && !partnerSites.length ? "Đối tác này chưa có Site. Bấm Tạo Site mới." : undefined}>
          <div className="flex gap-2">
            <SelectInput testId="select-site" value={siteId ?? ""} disabled={!partnerId} placeholder={partnerId ? "— Chọn Site —" : "Chọn đối tác trước"}
              onChange={(value) => setChoice({ partnerId, siteId: value ? Number(value) : null })}
              options={partnerSites.map((site) => ({ value: site.id, label: `${site.code} · ${site.name}` }))} />
            <Button type="button" size="sm" variant="outline" className="h-9 shrink-0" disabled={!partnerId} onClick={() => setCreating(true)} data-testid="button-create-site"><Plus className="mr-1 h-4 w-4" />Tạo Site mới</Button>
          </div>
        </Field>
      </div>
      {chosen && <Facts rows={[
        ["Tỉnh / thành", String(chosen.attributes.province ?? "—")], ["Địa chỉ", String(chosen.attributes.address ?? "—")],
        ["Người quản lý", String(chosen.attributes.managerName ?? "—")], ["Điện thoại", String(chosen.attributes.managerPhone ?? "—")],
      ]} />}
      <Feedback error={action.error} notice={action.notice} />
      <div className="flex gap-2">
        {deployment && chosen && chosen.id !== current?.id && <Button type="button" disabled={action.busy} data-testid="button-link-site"
          onClick={() => action.run(() => api(`${BASE}/lots/${deployment.lot.id}/site`, { body: { siteId: chosen.id } }), "Đã gắn bãi vào Site.")}>Gắn bãi vào Site này</Button>}
        {!deployment && <Button type="button" disabled={!chosen} onClick={onNext} data-testid="button-site-continue">Dùng Site này, sang bước 2</Button>}
      </div>
    </div>
    <CreateSiteModal open={creating} onClose={() => setCreating(false)} partners={partners.data ?? []} fixedPartnerId={partnerId}
      onCreated={(id) => { setCreating(false); sites.reload(); setChoice({ partnerId, siteId: id }); }} />
  </StepPanel>;
}

// ───────────── Step 2 · Parking Lot + Parking Model ─────────────

function LotStep({ deployment, models, onCreated, onApplied }: {
  deployment: Deployment | null; models: ModelSummary[]; onCreated: (lotId: number) => void; onApplied: () => void;
}) {
  const [choice] = useSiteChoice();
  const [modelId, setModelId] = useState<number | null>(deployment?.model?.recordId ?? null);
  const model = models.find((item) => item.recordId === modelId) ?? null;
  const [lanes, setLanes] = useState({ entry: "", exit: "" });
  useEffect(() => { if (model) setLanes({ entry: String(deployment?.lot.entryLaneCount ?? model.entryLanes), exit: String(deployment?.lot.exitLaneCount ?? model.exitLanes) }); }, [model?.recordId]);
  const action = useAction();

  if (!deployment) {
    return <StepPanel number={2} description="Chọn Parking Model đã phát hành và nhập thông tin bãi. Làn và thiết bị lấy theo model, không cần khai báo thiết bị.">
      {!choice.siteId && <div className="mb-3"><Hint tone="warn">Chưa chọn Site ở bước 1; có thể chọn ngay trong form dưới đây.</Hint></div>}
      <NewLotForm initialPartnerId={choice.partnerId} initialSiteId={choice.siteId} onCreated={(lot) => onCreated(lot.id)} />
    </StepPanel>;
  }

  const entry = model?.flexibleLanes ? Math.min(16, Math.max(1, Number(lanes.entry) || 1)) : model?.entryLanes ?? 1;
  const exit = model?.flexibleLanes ? Math.min(16, Math.max(1, Number(lanes.exit) || 1)) : model?.exitLanes ?? 1;
  const apply = () => action.run(async () => {
    await api(`${BASE}/lots/${deployment.lot.id}/model`, { body: { modelRecordId: modelId, ...(model?.flexibleLanes ? { entryLanes: entry, exitLanes: exit } : {}) } });
    onApplied();
  });
  return <StepPanel number={2} description="Bãi đã có. Đổi hoặc áp dụng lại Parking Model sẽ cập nhật Parking Mode, số làn và danh sách thiết bị; thiết bị đã gán được giữ lại.">
    <div className="grid gap-4 lg:grid-cols-2">
      <Facts rows={[
        ["Bãi xe", deployment.lot.name], ["Đối tác", deployment.lot.partnerName], ["Site", deployment.site?.name ?? "Chưa gắn"],
        ["Trạng thái", <StatusBadge status={deployment.lot.status} />], ["Parking Mode", deployment.lot.parkingMode], ["Triển khai", deploymentLabel(deployment.lot.deploymentMode)],
        ["Parking Model", deployment.model ? `${deployment.model.name} (${deployment.model.code} v${deployment.model.version})` : "Chưa áp dụng"],
      ]} />
      <div className="space-y-3">
        <Field label="Parking Model">
          <SelectInput testId="select-apply-model" value={modelId ?? ""} placeholder="— Chọn Parking Model —" onChange={(value) => setModelId(value ? Number(value) : null)}
            options={models.filter((item) => item.recordId === deployment.model?.recordId || (item.enabled
              && (!deployment.model?.summary?.parkingLotTypeId || item.parkingLotTypeId === deployment.model.summary.parkingLotTypeId)))
              .map((item) => ({ value: item.recordId, label: `${item.code} · ${item.name}${item.operationModel ? ` · ${item.operationModel}` : ""} v${item.version}` }))} />
        </Field>
        {model?.flexibleLanes && <div className="grid grid-cols-2 gap-3">
          <Field label="Số làn vào" hint="Lane Mode linh hoạt: 1–16."><TextInput data-testid="input-entry-lanes" type="number" min={1} max={16} value={lanes.entry} onChange={(event) => setLanes((previous) => ({ ...previous, entry: event.target.value }))} /></Field>
          <Field label="Số làn ra"><TextInput data-testid="input-exit-lanes" type="number" min={1} max={16} value={lanes.exit} onChange={(event) => setLanes((previous) => ({ ...previous, exit: event.target.value }))} /></Field>
        </div>}
        {model && <ModelTreePreview model={model} entry={entry} exit={exit} />}
        <Feedback error={action.error} notice={action.notice} />
        <Button type="button" disabled={!model || action.busy} onClick={apply} data-testid="button-apply-model">{deployment.model ? "Áp dụng Parking Model" : "Áp dụng và sinh làn, thiết bị"}</Button>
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
  const { requirements, devices, gateways, stock, totals, lot } = deployment;
  const stockFits = (item: StockItem, line: Line) => item.deviceTypeRecordId && line.deviceTypeRecordId
    ? item.deviceTypeRecordId === line.deviceTypeRecordId : Boolean(line.deviceTypeCode) && item.deviceTypeCode === line.deviceTypeCode;
  const usedDevices = new Set(requirements.map((line) => line.assignedDeviceId).filter(Boolean));
  const usedGateways = new Set(requirements.map((line) => line.assignedGatewayId).filter(Boolean));
  const options = (line: Line) => [
    ...devices.filter((device) => line.source.deviceTypes.includes(device.type) && (!usedDevices.has(device.id) || device.id === line.assignedDeviceId))
      .map((device) => ({ value: `d:${device.id}`, label: `${device.name} · ${DEVICE_TYPE_LABELS[device.type] ?? device.type}${device.serialNumber ? ` · SN ${device.serialNumber}` : ""}` })),
    ...(line.source.gateways ? gateways.filter((gateway) => !usedGateways.has(gateway.id) || gateway.id === line.assignedGatewayId)
      .map((gateway) => ({ value: `g:${gateway.id}`, label: `${gateway.name} · Gateway / Edge · SN ${gateway.serialNumber}` })) : []),
    ...stock.filter((item) => stockFits(item, line))
      .map((item) => ({ value: `s:${item.id}`, label: `Kho · ${item.name}${item.serialNumber ? ` · SN ${item.serialNumber}` : ""}${item.ipAddress ? ` · ${item.ipAddress}` : ""}` })),
  ];
  const current = (line: Line) => line.assignedDeviceId ? `d:${line.assignedDeviceId}` : line.assignedGatewayId ? `g:${line.assignedGatewayId}` : "";
  const assign = (line: Line, value: string) => action.run(() => api(`${BASE}/lots/${lot.id}/requirements/${line.id}`, {
    method: "PUT", body: value.startsWith("d:") ? { deviceId: Number(value.slice(2)) } : value.startsWith("g:") ? { gatewayId: Number(value.slice(2)) }
      : value.startsWith("s:") ? { stockId: Number(value.slice(2)) } : { deviceId: null },
  }), value.startsWith("s:") ? "Đã lắp thiết bị từ kho vào bãi và nối vào làn." : value ? "Đã gán thiết bị." : "Đã bỏ gán.");
  return <StepPanel number={5} description="Mỗi dòng hiện thiết bị trong Kho đúng loại (và thiết bị đã có ở bãi). Chọn là thiết bị được lắp vào bãi và tự nối vào làn: camera ANPR thành camera biển số của làn, barie thành barie của làn."
    actions={<div className="flex flex-wrap gap-2">
      <Link href="/super-admin/device-stock"><Button type="button" size="sm" variant="outline" data-testid="link-device-stock">Kho thiết bị ({stock.length})</Button></Link>
      <Link href="/super-admin/devices"><Button type="button" size="sm" variant="outline">Device Inventory</Button></Link>
      <Link href="/super-admin/iot-gateways"><Button type="button" size="sm" variant="outline">Gateway / Edge</Button></Link>
    </div>}>
    <div className="space-y-3">
      <p className="text-sm" data-testid="text-assignment-progress">Đã gán <b>{totals.assignedRequired}/{totals.required}</b> thiết bị bắt buộc.</p>
      <Feedback error={action.error} notice={action.notice} />
      <RequirementTable lines={requirements} headers={["Thiết bị thực tế", ""]} render={(line) => <>
        <td className="p-2"><SelectInput testId={`select-assign-${line.lineNo}`} value={current(line)} placeholder="— Chưa gán —" disabled={action.busy}
          onChange={(value) => assign(line, value)} options={options(line)} className="min-w-[260px]" />
          <WiringNote wiring={line.wiring} /></td>
        <td className="p-2"><Button type="button" size="sm" variant="ghost" onClick={() => setAdding(line)} data-testid={`button-add-device-${line.lineNo}`}><Plus className="mr-1 h-3.5 w-3.5" />Thêm mới</Button></td>
      </>} />
    </div>
    <AddDeviceModal line={adding} lot={lot} onClose={() => setAdding(null)} onAdded={() => { setAdding(null); onChanged(); }} />
  </StepPanel>;
}

const OPEN_METHOD_LABELS: Record<string, string> = {
  network_controller: "mở qua bộ điều khiển", camera_relay: "mở bằng relay của camera", local_core: "mở qua máy tại bãi", manual: "mở tay",
};

/** What the assigned device was wired to on its lane. */
function WiringNote({ wiring }: { wiring: Wiring }) {
  if (!wiring) return null;
  if ("barrier" in wiring) return <p className="mt-1 text-[11px] text-emerald-700" data-testid="text-wiring-barrier">Đã nối làm barie của làn{wiring.openMethod && OPEN_METHOD_LABELS[wiring.openMethod] ? `, ${OPEN_METHOD_LABELS[wiring.openMethod]}` : ""}.</p>;
  return <p className="mt-1 text-[11px] text-emerald-700" data-testid="text-wiring-camera">{wiring.plate ? "Đã nối làm camera biển số của làn" : "Đã nối làm camera toàn cảnh của làn"}{wiring.lastSeen ? "; đã nhận tín hiệu." : "."}</p>;
}

function PlateLink({ link }: { link: string }) {
  const url = `${window.location.origin}${link}`;
  const [copied, setCopied] = useState(false);
  return <div className="mt-2 rounded-lg border border-dashed p-2 text-xs" data-testid="plate-link">
    <p className="font-semibold">Link gửi biển số: cài vào camera (HTTP push / event server)</p>
    <div className="mt-1 flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1">{url}</code>
      <Button type="button" size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(url); setCopied(true); }}>{copied ? "Đã chép" : "Chép"}</Button>
    </div>
  </div>;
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
    actions={<div className="flex flex-wrap gap-2">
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
  const barrier = isDevice && item.type === "barrier";
  const manual = isDevice && item.connectionType === "manual" && item.deviceId.startsWith("LOT-");
  const [form, setForm] = useState({
    ipAddress: item.ipAddress ?? "", port: isDevice && item.port ? String(item.port) : "", protocol: isDevice ? item.protocol ?? "" : "",
    connectionType: isDevice && item.connectionType && (barrier ? OPEN_METHOD_LABELS[item.connectionType] : CONNECTION_TYPES.includes(item.connectionType)) ? item.connectionType : barrier ? "manual" : "LAN",
    firmwareVersion: item.firmwareVersion ?? "",
  });
  const action = useAction(onSaved);
  const set = (key: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }));
  const save = () => action.run(async () => {
    if (item.kind === "device") {
      await api(`/devices/${item.id}`, { method: "PUT", body: {
        deviceId: item.deviceId, name: item.name, type: item.type, lotId, vendor: item.vendor, model: item.model, serialNumber: item.serialNumber,
        laneCode: item.laneCode, laneDirection: item.laneDirection === "entry" || item.laneDirection === "exit" ? item.laneDirection : null,
        connectionType: form.connectionType, protocol: barrier ? form.connectionType : form.protocol.trim() || null, ipAddress: form.ipAddress.trim() || null,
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
        {isDevice && !barrier && <Field label="Giao thức"><TextInput value={form.protocol} onChange={(event) => set("protocol")(event.target.value)} placeholder={line.profileName ?? ""} data-testid={`input-protocol-${line.lineNo}`} /></Field>}
        {isDevice && !barrier && <Field label="Kết nối"><select className={inputClass} value={form.connectionType} onChange={(event) => set("connectionType")(event.target.value)}>{CONNECTION_TYPES.map((type) => <option key={type}>{type}</option>)}</select></Field>}
        {barrier && <Field label="Cách mở barie" className="sm:col-span-2"><select className={inputClass} data-testid={`select-open-method-${line.lineNo}`} value={form.connectionType} onChange={(event) => set("connectionType")(event.target.value)}>
          {Object.entries(OPEN_METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label[0].toUpperCase() + label.slice(1)}</option>)}</select></Field>}
        <Field label="Firmware"><TextInput value={form.firmwareVersion} onChange={(event) => set("firmwareVersion")(event.target.value)} /></Field>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">{line.profileName ? `Hồ sơ mặc định: ${line.profileName}. ` : ""}{line.compatibility ? `Tương thích: ${line.compatibility}` : ""}</p>
        <Button type="button" size="sm" disabled={action.busy} onClick={save} data-testid={`button-save-config-${line.lineNo}`}>Lưu cấu hình</Button>
      </div>
      {line.wiring && "plateLink" in line.wiring && line.wiring.plateLink && <PlateLink link={line.wiring.plateLink} />}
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
