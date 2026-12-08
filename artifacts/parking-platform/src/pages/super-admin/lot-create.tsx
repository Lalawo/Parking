import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { ExternalLink, MapPin, Plus } from "lucide-react";
import { Button, Feedback, Field, Hint, Modal, SelectInput, TextInput, api, useAction, useLoad } from "@/pages/cards/shared";
import { PROVINCES } from "@/lib/provinces";
import { coordinatesFromGoogleMapsUrl, googleMapsSearchUrl, googleMapsUrlFor, isGoogleMapsUrl } from "@/lib/google-maps";
import { DEPLOYMENT_API, ModelStructurePreview, useModelPreview } from "./model-structure";

/**
 * Creating a parking lot: pick the Partner and one of its Sites (the Site gives the Parking Lot Type), then a Lane
 * Type the lot type enables, which brings its Parking Model(s) of the matrix (RES-01 …) to choose from, then the
 * Parking Lot Code and name. Gates, lanes, deployment mode and device slots come from the model and are previewed as
 * a tree; the server creates everything in one transaction. Shared by Parking Lot Management (button “Thêm bãi”) and
 * step 2 of Site & Parking Lot Deployment.
 */
export { DEPLOYMENT_API };

export type ModelSummary = {
  recordId: number; code: string; name: string; version: number; description: string | null; summary: string | null;
  parkingLotTypeId: number | null; parkingLotType: string | null; parkingLotTypeCode: string | null; parkingLotTypeOrder: number | null;
  laneModeId: number | null; laneModeCode: string | null; laneModeOrder: number | null; matrix: boolean; enabled: boolean;
  operationModelId: number | null; operationModel: string | null; operationModelCode: string | null; laneMode: string | null; laneLayout: string | null;
  vehicleGroups: string[]; accessMethods: string[]; entryLanes: number; exitLanes: number; flexibleLanes: boolean; parkingMode: string;
  deploymentMode: string | null; feeModel: string | null; accessControlMode: string | null; barrierRequirement: string | null;
  capacity: number; carCapacity: number; motorbikeCapacity: number;
  deviceRequirements: Array<{ deviceType: string; category: string | null; mandatory: boolean; quantityRule: string | null; quantity: number; scope: string | null; profile: string | null }>;
};
export type SiteRecord = { id: number; code: string; name: string; status: string; archivedAt: string | null; attributes: Record<string, unknown> };
export type PartnerOption = { id: number; companyName: string; status?: string };

export const PLT_SITE_TYPES: Record<string, string> = {
  PLT001: "residential", PLT015: "residential", PLT002: "shopping_mall", PLT016: "shopping_mall", PLT004: "hospital", PLT005: "university",
  PLT006: "factory", PLT007: "urban_parking", PLT017: "urban_parking", PLT008: "airport", PLT009: "hotel", PLT011: "bus_terminal", PLT018: "bus_terminal",
};
const DEPLOYMENT_LABELS: Record<string, string> = {
  SINGLE_LOCAL: "Một máy tại bãi", SITE_CORE_EDGE: "Máy trung tâm + máy tại làn", HIGH_AVAILABILITY: "Dự phòng (HA)", MULTI_SITE: "Nhiều bãi dùng chung",
};
export const deploymentLabel = (code: string | null | undefined) => code ? `${code} · ${DEPLOYMENT_LABELS[code] ?? ""}` : "—";

/** How many devices a model needs for a number of lanes: the same quantity rules the server applies. */
export function modelDeviceCounts(model: ModelSummary, entry: number, exit: number) {
  const rows = model.deviceRequirements.map((row) => {
    const per = row.quantityRule === "Mỗi làn" ? entry + exit : row.quantityRule === "Mỗi làn vào" ? entry : row.quantityRule === "Mỗi làn ra" ? exit : 1;
    return { ...row, count: per * Math.max(1, row.quantity) };
  });
  return { rows, total: rows.reduce((sum, row) => sum + row.count, 0), required: rows.filter((row) => row.mandatory).reduce((sum, row) => sum + row.count, 0) };
}

export function usePublishedModels() {
  return useLoad<ModelSummary[]>(`${DEPLOYMENT_API}/models`);
}
export function useSiteRecords() {
  return useLoad<SiteRecord[]>("/platform-admin/master-data/modules/site");
}
/** Parking Lot Types in their listed order (sortOrder 1–20), active ones only. */
export function useLotTypes() {
  const result = useLoad<SiteRecord[]>("/platform-admin/master-data/modules/parking-lot-type");
  const data = useMemo(() => (result.data ?? []).filter((row) => !row.archivedAt && row.status !== "inactive")
    .sort((a, b) => (Number(a.attributes.sortOrder) || 999) - (Number(b.attributes.sortOrder) || 999) || a.code.localeCompare(b.code)), [result.data]);
  return { ...result, data };
}
const lotTypeLabel = (row: SiteRecord) => `${String(row.attributes.modelPrefix ?? row.code)} · ${row.name}${row.attributes.nameVi ? ` – ${String(row.attributes.nameVi)}` : ""}`;
export function usePartners() {
  return useLoad<PartnerOption[]>("/partners");
}

export const sitesOfPartner = (sites: SiteRecord[] | null, partnerId: number | null) =>
  (sites ?? []).filter((site) => !site.archivedAt && site.status !== "inactive" && Number(site.attributes.partnerId) === partnerId);

function Section({ number, title, children, hint }: { number: number; title: string; children: ReactNode; hint?: ReactNode }) {
  return <section className="space-y-3 rounded-xl border p-3.5">
    <h3 className="flex items-center gap-2 text-sm font-bold"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[11px] text-primary-foreground">{number}</span>{title}</h3>
    {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    {children}
  </section>;
}

/** The chosen model as a tree of gates, lanes and device slots (server preview), the short summary until it loads. */
export function ModelTreePreview({ model, entry, exit }: { model: ModelSummary; entry: number; exit: number }) {
  const { data, error } = useModelPreview({ modelRecordId: model.recordId, entryLanes: entry, exitLanes: exit });
  if (data) return <ModelStructurePreview preview={data} title={`Bãi sẽ được tạo với: ${model.name}`} />;
  return <>
    <ModelPreview model={model} entry={entry} exit={exit} />
    {error && <p className="text-xs text-destructive">{error}</p>}
  </>;
}

/** What the chosen model sets up: lanes, access, and the devices to install. */
export function ModelPreview({ model, entry, exit }: { model: ModelSummary; entry: number; exit: number }) {
  const devices = modelDeviceCounts(model, entry, exit);
  return <div className="space-y-2 rounded-lg bg-muted/40 p-3 text-xs" data-testid="model-preview">
    <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
      <span><span className="text-muted-foreground">Loại bãi:</span> <b>{model.parkingLotType ?? "—"}</b></span>
      <span><span className="text-muted-foreground">Lane Mode:</span> <b>{model.laneMode ?? "—"}</b></span>
      <span><span className="text-muted-foreground">Làn:</span> <b>{entry} vào · {exit} ra</b> ({model.parkingMode})</span>
      <span><span className="text-muted-foreground">Triển khai:</span> <b>{deploymentLabel(model.deploymentMode)}</b></span>
      <span className="sm:col-span-2"><span className="text-muted-foreground">Nhóm xe:</span> <b>{model.vehicleGroups.join(", ") || "—"}</b>
        {model.capacity > 0 && <> · Sức chứa {model.capacity} (ô tô {model.carCapacity}, xe máy {model.motorbikeCapacity})</>}</span>
      <span className="sm:col-span-2"><span className="text-muted-foreground">Ra vào:</span> <b>{model.accessMethods.join(", ") || "—"}</b>{model.barrierRequirement ? ` · Barie: ${model.barrierRequirement}` : ""}</span>
    </div>
    <div>
      <p className="font-semibold">Thiết bị theo model: {devices.total} thiết bị, {devices.required} bắt buộc</p>
      <ul className="mt-1 flex flex-wrap gap-1">
        {devices.rows.map((row, index) => <li key={index} className={`rounded-md px-1.5 py-0.5 ${row.mandatory ? "bg-emerald-100 text-emerald-900" : "bg-background text-muted-foreground"}`}>
          {row.count} × {row.deviceType}{row.mandatory ? "" : " (tùy chọn)"}
        </li>)}
        {!devices.rows.length && <li className="text-muted-foreground">Model chưa khai báo thiết bị (phần C).</li>}
      </ul>
      <p className="mt-1 text-muted-foreground">Thiết bị đã cấu hình trong Parking Model; sau khi tạo bãi chỉ cần gán thiết bị thật ở Triển khai bước 5.</p>
    </div>
  </div>;
}

export function NewLotForm({ initialPartnerId = null, initialSiteId = null, initialModelCode = null, onCreated, onCancel }: {
  initialPartnerId?: number | null; initialSiteId?: number | null; initialModelCode?: string | null;
  onCreated: (lot: { id: number; name: string }) => void; onCancel?: () => void;
}) {
  const partners = usePartners();
  const sites = useSiteRecords();
  const models = usePublishedModels();
  const lotTypeRecords = useLotTypes();
  const [partnerId, setPartnerId] = useState<number | null>(initialPartnerId);
  const [siteId, setSiteId] = useState<number | null>(initialSiteId);
  const [modelId, setModelId] = useState<number | null>(null);
  const [lotTypeId, setLotTypeId] = useState<number | null>(null);
  const [laneModeId, setLaneModeId] = useState<number | null>(null);
  const [creatingSite, setCreatingSite] = useState(false);
  const [form, setForm] = useState({ code: "", name: "", address: "", openingHour: "06:00", closingHour: "22:00", carCapacity: "", motorbikeCapacity: "", paymentMode: "cash_qr", entry: "1", exit: "1", googleMapsUrl: "" });
  const action = useAction();

  // A Site given without its partner (e.g. from step 1) brings its partner along.
  useEffect(() => {
    if (partnerId || !siteId || !sites.data) return;
    const site = sites.data.find((record) => record.id === siteId);
    if (site) setPartnerId(Number(site.attributes.partnerId) || null);
  }, [sites.data, siteId, partnerId]);
  useEffect(() => {
    if (modelId || !models.data?.length) return;
    const preferred = models.data.find((model) => model.code === initialModelCode) ?? null;
    if (preferred) { setModelId(preferred.recordId); setLotTypeId(preferred.parkingLotTypeId ?? -1); setLaneModeId(preferred.laneModeId ?? -1); }
  }, [models.data, initialModelCode, modelId]);

  const partnerSites = useMemo(() => sitesOfPartner(sites.data, partnerId), [sites.data, partnerId]);
  const site = partnerSites.find((record) => record.id === siteId) ?? null;
  const siteLotTypeId = site ? Number(site.attributes.parkingLotTypeId) || null : null;
  // The Site's Parking Lot Type is the lot's; a Site saved before it had one lets the user pick.
  useEffect(() => {
    if (!siteLotTypeId || siteLotTypeId === lotTypeId) return;
    setLotTypeId(siteLotTypeId); setLaneModeId(null); setModelId(null);
  }, [siteLotTypeId]);
  const offered = useMemo(() => (models.data ?? []).filter((item) => item.enabled), [models.data]);
  const countByType = useMemo(() => {
    const counts = new Map<number, number>();
    for (const item of offered) if (item.parkingLotTypeId) counts.set(item.parkingLotTypeId, (counts.get(item.parkingLotTypeId) ?? 0) + 1);
    return counts;
  }, [offered]);
  const hasUntyped = offered.some((item) => !item.parkingLotTypeId);
  const lotTypeOptions = [
    ...lotTypeRecords.data.filter((row) => countByType.has(row.id) || row.id === lotTypeId)
      .map((row) => ({ value: row.id, label: `${lotTypeLabel(row)} (${countByType.get(row.id) ?? 0} model)` })),
    ...(hasUntyped ? [{ value: -1, label: "Model chưa gắn loại bãi" }] : []),
  ];
  const typeModels = offered.filter((item) => lotTypeId === -1 ? !item.parkingLotTypeId : item.parkingLotTypeId === lotTypeId);
  // Lane Types of the lot type that have a model, in matrix order (1 IN + 1 OUT … Custom).
  const laneOptions = useMemo(() => {
    const seen = new Map<number, { id: number; label: string; order: number; count: number }>();
    for (const item of typeModels) {
      const id = item.laneModeId ?? -1;
      const entry = seen.get(id) ?? { id, label: item.laneMode ?? "Chưa chọn Lane Type", order: item.laneModeOrder ?? 999, count: 0 };
      entry.count += 1;
      seen.set(id, entry);
    }
    return [...seen.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, "vi", { numeric: true }));
  }, [typeModels]);
  const laneModels = typeModels.filter((item) => (item.laneModeId ?? -1) === laneModeId)
    .sort((a, b) => Number(b.matrix) - Number(a.matrix) || a.code.localeCompare(b.code, "vi", { numeric: true }));
  // Picking a Lane Type brings its model: the matrix model (RES-01 …) unless the user picks a variant.
  useEffect(() => {
    if (laneModeId === null || laneModels.some((item) => item.recordId === modelId)) return;
    setModelId(laneModels[0]?.recordId ?? null);
  }, [laneModeId, lotTypeId, models.data]);
  const model = laneModels.find((item) => item.recordId === modelId) ?? null;
  const entry = model?.flexibleLanes ? Math.min(16, Math.max(1, Number(form.entry) || 1)) : model?.entryLanes ?? 1;
  const exit = model?.flexibleLanes ? Math.min(16, Math.max(1, Number(form.exit) || 1)) : model?.exitLanes ?? 1;
  const set = (key: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }));

  // Prefill from the Site and the model; what the user typed stays.
  useEffect(() => {
    if (!site) return;
    setForm((previous) => ({ ...previous, name: previous.name || `Bãi xe ${site.name}`, address: previous.address || String(site.attributes.address ?? ""), googleMapsUrl: previous.googleMapsUrl || siteMapLink(site) }));
  }, [site?.id]);
  useEffect(() => {
    if (!model) return;
    setForm((previous) => ({
      ...previous, carCapacity: String(model.carCapacity || previous.carCapacity || 0), motorbikeCapacity: String(model.motorbikeCapacity || previous.motorbikeCapacity || 0),
      entry: String(model.entryLanes), exit: String(model.exitLanes),
    }));
  }, [model?.recordId]);

  const province = site ? String(site.attributes.province ?? "") : "";
  const capacity = (Number(form.carCapacity) || 0) + (Number(form.motorbikeCapacity) || 0);
  const lotCode = form.code.trim().toUpperCase();
  const lotCodeValid = /^[A-Z0-9][A-Z0-9-]{2,39}$/.test(lotCode);
  const missing = [!partnerId && "Đối tác", !site && "Site", !lotTypeId && "Parking Lot Type", laneModeId === null && "Lane Type", !model && "Parking Model", !lotCodeValid && "Mã bãi hợp lệ", !form.name.trim() && "Tên bãi", !form.address.trim() && "Địa chỉ",
    !(capacity > 0) && "Sức chứa", !isGoogleMapsUrl(form.googleMapsUrl) && "Link Google Maps hợp lệ"].filter(Boolean) as string[];
  const mapLink = form.googleMapsUrl.trim();
  const coordinates = coordinatesFromGoogleMapsUrl(mapLink);
  const create = () => action.run(async () => {
    if (!site || !model || !partnerId) return;
    if (!PROVINCES.includes(province)) throw new Error("Site chưa có tỉnh/thành hợp lệ. Sửa Site rồi thử lại.");
    const lot = await api<{ id: number; name: string; deployment?: { error?: string } }>("/parking-lots", { body: {
      name: form.name.trim(), address: form.address.trim(), city: province, partnerId,
      capacity, carCapacity: Number(form.carCapacity) || 0, motorbikeCapacity: Number(form.motorbikeCapacity) || 0,
      siteType: PLT_SITE_TYPES[model.parkingLotTypeCode ?? ""] ?? "other", parkingMode: model.parkingMode, entryLaneCount: entry, exitLaneCount: exit,
      ...(model.deploymentMode ? { deploymentMode: model.deploymentMode } : {}), paymentMode: form.paymentMode,
      openingHour: form.openingHour, closingHour: form.closingHour, parkingModelRecordId: model.recordId, siteId: site.id, parkingLotCode: lotCode,
      ...(mapLink ? { googleMapsUrl: mapLink } : {}), ...(coordinates ?? {}),
    } });
    if (lot.deployment?.error) throw new Error(`Đã tạo bãi #${lot.id} nhưng: ${lot.deployment.error}`);
    onCreated(lot);
  });
  const siteLotType = siteLotTypeId ? lotTypeRecords.data.find((row) => row.id === siteLotTypeId) ?? null : null;

  return <div className="space-y-3" data-testid="form-new-lot">
    <Section number={1} title="Đối tác và Site" hint="Site là địa điểm của đối tác và đã có loại bãi; bãi xe được gắn vào Site đã chọn.">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Đối tác (Partner)" required>
          <SelectInput testId="select-lot-partner" value={partnerId ?? ""} placeholder="— Chọn đối tác —"
            onChange={(value) => { setPartnerId(value ? Number(value) : null); setSiteId(null); }}
            options={(partners.data ?? []).map((partner) => ({ value: partner.id, label: `${partner.companyName}${partner.status && partner.status !== "active" ? " (chưa kích hoạt)" : ""}` }))} />
        </Field>
        <Field label="Site" required hint={partnerId && !partnerSites.length ? "Đối tác này chưa có Site. Bấm Tạo Site." : undefined}>
          <div className="flex gap-2">
            <SelectInput testId="select-lot-site" value={siteId ?? ""} disabled={!partnerId} placeholder={partnerId ? "— Chọn Site —" : "Chọn đối tác trước"}
              onChange={(value) => setSiteId(value ? Number(value) : null)}
              options={partnerSites.map((record) => ({ value: record.id, label: `${record.code} · ${record.name}` }))} />
            <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" disabled={!partnerId} onClick={() => setCreatingSite(true)} data-testid="button-lot-create-site"><Plus className="h-4 w-4" /></Button>
          </div>
        </Field>
      </div>
      {site && <p className="text-xs text-muted-foreground">{String(site.attributes.address ?? "")}{province ? `, ${province}` : ""} · Quản lý: {String(site.attributes.managerName ?? "—")}
        {" · "}Loại bãi: <b data-testid="text-site-lot-type">{siteLotType ? lotTypeLabel(siteLotType) : "chưa khai báo, chọn ở bước 2"}</b></p>}
    </Section>

    <Section number={2} title="Lane Type và Parking Model" hint={<>Loại bãi lấy theo Site. Chọn Lane Type: Parking Model của loại bãi với Lane Type đó hiện ra để chọn. Cổng, làn, mô hình triển khai và slot thiết bị lấy theo model. <Link href="/super-admin/module?page=parking-model-list" className="font-semibold text-emerald-700 hover:underline">Quản lý Parking Model <ExternalLink className="inline h-3 w-3" /></Link></>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Parking Lot Type" required hint={siteLotTypeId ? "Theo Site." : undefined}>
          <SelectInput testId="select-lot-type" value={lotTypeId ?? ""} disabled={Boolean(siteLotTypeId)} placeholder={models.loading || lotTypeRecords.loading ? "Đang tải…" : "— Chọn loại bãi —"}
            onChange={(value) => { setLotTypeId(value ? Number(value) : null); setLaneModeId(null); setModelId(null); }}
            options={lotTypeOptions} />
        </Field>
        <Field label="Lane Type" required hint={lotTypeId && !laneOptions.length ? "Loại bãi này chưa bật Lane Type nào." : undefined}>
          <SelectInput testId="select-lot-lane-type" value={laneModeId ?? ""} disabled={!lotTypeId} placeholder={lotTypeId ? "— 1 IN + 1 OUT, 2 IN + 2 OUT… —" : "Chọn loại bãi trước"}
            onChange={(value) => { setLaneModeId(value === "" ? null : Number(value)); setModelId(null); }}
            options={laneOptions.map((item) => ({ value: item.id, label: item.count > 1 ? `${item.label} (${item.count} model)` : item.label }))} />
        </Field>
        <Field label="Parking Model" required>
          <SelectInput testId="select-lot-model" value={modelId ?? ""} disabled={laneModeId === null} placeholder={laneModeId === null ? "Chọn Lane Type trước" : "— Chọn Parking Model —"}
            onChange={(value) => setModelId(value ? Number(value) : null)}
            options={laneModels.map((item) => ({ value: item.recordId, label: `${item.code} · ${item.name}${item.operationModel ? ` · ${item.operationModel}` : ""}` }))} />
        </Field>
      </div>
      {model && <p className="text-xs text-muted-foreground" data-testid="text-lot-model">
        <b className="font-mono">{model.code}</b> v{model.version} · {model.operationModel ? `Phương thức vận hành: ${model.operationModel}. ` : ""}{model.description ?? ""}
      </p>}
      {model?.flexibleLanes && <div className="grid grid-cols-2 gap-3">
        <Field label="Số làn vào" hint="Custom Lane Configuration: 1–16."><TextInput data-testid="input-lot-entry" type="number" min={1} max={16} value={form.entry} onChange={(event) => set("entry")(event.target.value)} /></Field>
        <Field label="Số làn ra"><TextInput data-testid="input-lot-exit" type="number" min={1} max={16} value={form.exit} onChange={(event) => set("exit")(event.target.value)} /></Field>
      </div>}
      {model && <ModelTreePreview model={model} entry={entry} exit={exit} />}
    </Section>

    <Section number={3} title="Thông tin bãi" hint="Đặt mã và tên bãi; các mục khác điền sẵn từ Site và Parking Model, sửa nếu cần.">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Mã bãi (Parking Lot Code)" required hint={form.code && !lotCodeValid ? "Chỉ chữ, số và dấu gạch ngang, 3–40 ký tự." : "Không đổi sau khi tạo; dùng làm mã bãi khi duyệt."}>
          <TextInput data-testid="input-new-lot-code" value={form.code} placeholder="VD: COM-HN-001" onChange={(event) => set("code")(event.target.value.toUpperCase())} />
        </Field>
        <Field label="Tên bãi xe" required><TextInput data-testid="input-new-lot-name" value={form.name} onChange={(event) => set("name")(event.target.value)} /></Field>
        <Field label="Địa chỉ" required><TextInput data-testid="input-new-lot-address" value={form.address} onChange={(event) => set("address")(event.target.value)} /></Field>
        <Field label="Sức chứa ô tô"><TextInput type="number" min={0} value={form.carCapacity} onChange={(event) => set("carCapacity")(event.target.value)} data-testid="input-new-lot-car" /></Field>
        <Field label="Sức chứa xe máy"><TextInput type="number" min={0} value={form.motorbikeCapacity} onChange={(event) => set("motorbikeCapacity")(event.target.value)} data-testid="input-new-lot-motorbike" /></Field>
        <Field label="Giờ mở cửa"><TextInput type="time" value={form.openingHour} onChange={(event) => set("openingHour")(event.target.value)} /></Field>
        <Field label="Giờ đóng cửa"><TextInput type="time" value={form.closingHour} onChange={(event) => set("closingHour")(event.target.value)} /></Field>
        <Field label="Vị trí Google Maps" hint="Lấy từ Site; sửa nếu cổng bãi ở chỗ khác." className="sm:col-span-2">
          <MapLinkInput testId="input-new-lot-map" value={form.googleMapsUrl} onChange={set("googleMapsUrl")} search={[form.address, province].filter(Boolean).join(", ")} />
        </Field>
        <Field label="Chế độ thanh toán">
          <SelectInput value={form.paymentMode} onChange={set("paymentMode")} options={[{ value: "cash_qr", label: "Tiền mặt & QR" }, { value: "cash", label: "Tiền mặt" }, { value: "qr", label: "QR" }]} />
        </Field>
      </div>
    </Section>

    <Feedback error={action.error} />
    {missing.length > 0 && <p className="text-xs text-muted-foreground">Còn thiếu: {missing.join(", ")}.</p>}
    <div className="flex justify-end gap-2">
      {onCancel && <Button type="button" variant="outline" onClick={onCancel}>Hủy</Button>}
      <Button type="button" disabled={missing.length > 0 || action.busy} onClick={create} data-testid="button-create-lot">{action.busy ? "Đang tạo…" : "Tạo bãi"}</Button>
    </div>
    <CreateSiteModal open={creatingSite} onClose={() => setCreatingSite(false)} partners={partners.data ?? []} fixedPartnerId={partnerId}
      onCreated={(id) => { setCreatingSite(false); sites.reload(); setSiteId(id); }} />
  </div>;
}

export function CreateLotDialog({ open, onClose, onCreated, initialModelCode }: {
  open: boolean; onClose: () => void; onCreated: (lot: { id: number; name: string }) => void; initialModelCode?: string | null;
}) {
  return <Modal open={open} onClose={onClose} size="lg" title="Tạo bãi xe" description="Chọn đối tác, Site và Parking Model. Thiết bị đã được cấu hình theo Parking Model.">
    {open && <NewLotForm onCreated={onCreated} onCancel={onClose} initialModelCode={initialModelCode} />}
  </Modal>;
}

/** The Google Maps link of a Site (old records kept typed coordinates). */
export function siteMapLink(site: SiteRecord | null) {
  if (!site) return "";
  const link = String(site.attributes.googleMapsUrl ?? "").trim();
  if (link) return link;
  const latitude = Number(site.attributes.latitude), longitude = Number(site.attributes.longitude);
  return site.attributes.latitude != null && site.attributes.longitude != null && Number.isFinite(latitude) && Number.isFinite(longitude)
    ? googleMapsUrlFor(latitude, longitude) : "";
}

/** One location field: a Google Maps link, with a search for the address and the coordinates read from the link. */
export function MapLinkInput({ value, onChange, search, testId }: { value: string; onChange: (value: string) => void; search?: string; testId: string }) {
  const link = value.trim();
  const coordinates = coordinatesFromGoogleMapsUrl(link);
  return <div className="space-y-1">
    <TextInput type="url" value={value} placeholder="https://maps.app.goo.gl/…" onChange={(event) => onChange(event.target.value)} data-testid={testId} />
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {link && !isGoogleMapsUrl(link) && <span className="text-destructive">Link phải là link https của Google Maps.</span>}
      {link && isGoogleMapsUrl(link) && <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline"><ExternalLink className="h-3 w-3" />Mở link</a>}
      {coordinates && <span data-testid={`${testId}-coordinates`}>Tọa độ: {coordinates.latitude}, {coordinates.longitude}</span>}
      {search?.trim() && <a href={googleMapsSearchUrl(search)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline"><MapPin className="h-3 w-3" />Tìm địa chỉ trên Google Maps</a>}
    </p>
  </div>;
}

export function CreateSiteModal({ open, onClose, partners, fixedPartnerId, onCreated }: {
  open: boolean; onClose: () => void; partners: PartnerOption[]; fixedPartnerId: number | null; onCreated: (id: number) => void;
}) {
  const empty = { code: "", name: "", partnerId: fixedPartnerId ? String(fixedPartnerId) : "", parkingLotTypeId: "", province: "", address: "", managerName: "", managerPhone: "", googleMapsUrl: "" };
  const lotTypes = useLotTypes();
  const [form, setForm] = useState(empty);
  useEffect(() => { if (open) setForm(empty); }, [open, fixedPartnerId]);
  const action = useAction();
  const set = (key: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }));
  const valid = form.code.trim() && form.name.trim() && form.partnerId && form.parkingLotTypeId && form.province && form.address.trim() && form.managerName.trim() && isGoogleMapsUrl(form.googleMapsUrl);
  const save = () => action.run(async () => {
    const record = await api<{ id: number }>("/platform-admin/master-data/modules/site", { body: {
      code: form.code, name: form.name, attributes: {
        partnerId: Number(form.partnerId), parkingLotTypeId: Number(form.parkingLotTypeId), province: form.province, address: form.address.trim(), managerName: form.managerName.trim(),
        ...(form.managerPhone.trim() ? { managerPhone: form.managerPhone.trim() } : {}),
        ...(form.googleMapsUrl.trim() ? { googleMapsUrl: form.googleMapsUrl.trim(), ...(coordinatesFromGoogleMapsUrl(form.googleMapsUrl) ?? {}) } : {}),
      },
    } });
    onCreated(record.id);
  });
  return <Modal open={open} onClose={onClose} title="Tạo Site" description="Đối tác, địa chỉ, người quản lý." size="lg"
    footer={<><Button type="button" variant="outline" onClick={onClose}>Hủy</Button><Button type="button" disabled={!valid || action.busy} onClick={save} data-testid="button-save-site">Tạo Site</Button></>}>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Mã Site" required><TextInput data-testid="input-site-code" value={form.code} onChange={(event) => set("code")(event.target.value)} placeholder="VD: SITE-HN-001" /></Field>
      <Field label="Tên địa điểm" required><TextInput data-testid="input-site-name" value={form.name} onChange={(event) => set("name")(event.target.value)} /></Field>
      <Field label="Đối tác (Partner)" required>
        <SelectInput testId="select-site-partner" value={form.partnerId} placeholder="— Chọn đối tác —" onChange={set("partnerId")} disabled={Boolean(fixedPartnerId)}
          options={partners.map((partner) => ({ value: partner.id, label: partner.companyName }))} />
      </Field>
      <Field label="Parking Lot Type · Loại bãi" required className="sm:col-span-2" hint="Khi tạo bãi trong Site này chỉ hiện Parking Model của loại bãi này.">
        <SelectInput testId="select-site-lot-type" value={form.parkingLotTypeId} placeholder="— Chọn loại bãi —" onChange={set("parkingLotTypeId")}
          options={lotTypes.data.map((row) => ({ value: row.id, label: lotTypeLabel(row) }))} />
      </Field>
      <Field label="Tỉnh / thành" required>
        <SelectInput testId="select-site-province" value={form.province} placeholder="— Chọn —" onChange={set("province")} options={PROVINCES.map((name) => ({ value: name, label: name }))} />
      </Field>
      <Field label="Địa chỉ" required className="sm:col-span-2"><TextInput data-testid="input-site-address" value={form.address} onChange={(event) => set("address")(event.target.value)} /></Field>
      <Field label="Người quản lý" required><TextInput data-testid="input-site-manager" value={form.managerName} onChange={(event) => set("managerName")(event.target.value)} /></Field>
      <Field label="Điện thoại người quản lý"><TextInput value={form.managerPhone} onChange={(event) => set("managerPhone")(event.target.value)} /></Field>
      <Field label="Vị trí Google Maps" hint="Mở Google Maps, chọn đúng địa điểm, bấm Chia sẻ rồi dán link vào đây." className="sm:col-span-2">
        <MapLinkInput testId="input-site-map" value={form.googleMapsUrl} onChange={set("googleMapsUrl")} search={[form.address, form.province].filter(Boolean).join(", ")} />
      </Field>
    </div>
    <div className="mt-3"><Feedback error={action.error} /></div>
  </Modal>;
}

