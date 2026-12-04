import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useListParkingLots } from "@workspace/api-client-react";
import { Building2, Car, Check, ChevronDown, CircleDollarSign, Clock3, CreditCard, Layers, RotateCcw, Save } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";
import { LotReadiness } from "@/components/lot-readiness";

/**
 * Cấu hình bãi: mọi mục cấu hình đều là một danh sách xổ xuống.
 * Quy trình: chọn bãi → mở từng danh mục → chọn giá trị trong danh sách → Lưu cấu hình.
 * Danh sách lựa chọn do máy chủ cung cấp (GET /api/parking-lots/:id/configuration) và được kiểm tra lại khi lưu.
 */
type Option<T extends string | number = string | number> = { value: T; label: string; description?: string };
type VehiclePricing = { hourly: number | null; dailyCap: number | null; monthly: number | null };
type Values = {
  siteType: string; parkingMode: string; entryLaneCount: number; exitLaneCount: number; deploymentMode: string; paymentMode: string;
  carCapacity: number; motorbikeCapacity: number; openingHour: string; closingHour: string;
  pricing: { motorbike: VehiclePricing; car: VehiclePricing };
};
type Configuration = {
  lot: { id: number; name: string; siteCode: string | null; status: string; address: string; city: string };
  values: Values;
  summary: { capacity: number; entryGates: number; exitGates: number };
  catalog: {
    siteTypes: Option<string>[];
    parkingModels: Array<Option<string> & { entryLaneCount: number | null; exitLaneCount: number | null }>;
    laneCounts: Option<number>[]; deploymentModes: Option<string>[]; paymentModes: Option<string>[]; capacities: Option<number>[];
    hourPresets: Option<string>[]; times: Option<string>[];
    pricing: Record<"motorbike" | "car", { hourly: Option<number>[]; dailyCap: Option<number>[]; monthly: Option<number>[] }>;
  };
};
type CategoryKey = "site" | "model" | "capacity" | "hours" | "payment" | "pricing";

const CATEGORIES: Array<{ key: CategoryKey; label: string; hint: string; icon: typeof Building2 }> = [
  { key: "site", label: "Loại hình bãi", hint: "Bãi thuộc nhóm nào", icon: Building2 },
  { key: "model", label: "Mô hình gửi xe", hint: "Parking model, số làn, triển khai", icon: Layers },
  { key: "capacity", label: "Sức chứa", hint: "Số chỗ ô tô và xe máy", icon: Car },
  { key: "hours", label: "Giờ hoạt động", hint: "Giờ mở và đóng cửa", icon: Clock3 },
  { key: "payment", label: "Thanh toán", hint: "Hình thức thu phí tại bãi", icon: CreditCard },
  { key: "pricing", label: "Biểu giá", hint: "Giá theo giờ, tối đa ngày, vé tháng", icon: CircleDollarSign },
];
const VEHICLES = [{ key: "motorbike" as const, label: "Xe máy" }, { key: "car" as const, label: "Ô tô" }];
const vnd = (value: number) => `${value.toLocaleString("vi-VN")} đ`;

/** Flat list of changed items between the saved and the edited configuration. */
function diff(saved: Values, draft: Values) {
  const changed: Array<{ category: CategoryKey; path: string }> = [];
  const check = (category: CategoryKey, path: string, a: unknown, b: unknown) => { if (a !== b) changed.push({ category, path }); };
  check("site", "siteType", saved.siteType, draft.siteType);
  check("model", "parkingMode", saved.parkingMode, draft.parkingMode);
  check("model", "entryLaneCount", saved.entryLaneCount, draft.entryLaneCount);
  check("model", "exitLaneCount", saved.exitLaneCount, draft.exitLaneCount);
  check("model", "deploymentMode", saved.deploymentMode, draft.deploymentMode);
  check("capacity", "carCapacity", saved.carCapacity, draft.carCapacity);
  check("capacity", "motorbikeCapacity", saved.motorbikeCapacity, draft.motorbikeCapacity);
  check("hours", "openingHour", saved.openingHour, draft.openingHour);
  check("hours", "closingHour", saved.closingHour, draft.closingHour);
  check("payment", "paymentMode", saved.paymentMode, draft.paymentMode);
  for (const { key } of VEHICLES) for (const item of ["hourly", "dailyCap", "monthly"] as const) {
    check("pricing", `pricing.${key}.${item}`, saved.pricing[key][item], draft.pricing[key][item]);
  }
  return changed;
}

function Dropdown<T extends string | number>({ id, label, value, options, onChange, error, hint, emptyLabel, currentLabel, disabled }: {
  id: string; label: string; value: T | null; options: Option<T>[]; onChange: (value: T | null) => void;
  error?: string; hint?: string; emptyLabel?: string; currentLabel?: (value: T) => string; disabled?: boolean;
}) {
  const numeric = options.length ? typeof options[0].value === "number" : typeof value === "number";
  const known = value === null || options.some((option) => option.value === value);
  const description = options.find((option) => option.value === value)?.description;
  return (
    <label htmlFor={id} className="block text-sm">
      <span className="mb-1 block font-medium text-foreground">{label}</span>
      <span className="relative block">
        <select id={id} data-testid={id} disabled={disabled} value={value === null ? "" : String(value)} aria-invalid={Boolean(error)}
          onChange={(event) => onChange(event.target.value === "" ? null : (numeric ? Number(event.target.value) : event.target.value) as T)}
          className={`w-full appearance-none rounded-lg border bg-background px-3 py-2.5 pr-9 text-sm font-medium disabled:opacity-60 ${error ? "border-destructive" : "border-border"}`}>
          {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
          {!known && value !== null && <option value={String(value)}>{currentLabel ? currentLabel(value) : String(value)} (đang dùng)</option>}
          {options.map((option) => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      </span>
      {error ? <span role="alert" className="mt-1 block text-xs text-destructive">{error}</span>
        : (description ?? hint) ? <span className="mt-1 block text-xs text-muted-foreground">{description ?? hint}</span> : null}
    </label>
  );
}

export default function SiteConfigurationPage() {
  const user = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();
  const ownLotId = user?.role === "lot_admin" ? user.parkingLotId ?? null : null;
  const lotsQuery = useListParkingLots({ query: { enabled: !ownLotId } } as never) as { data?: Array<{ id: number; name: string; city: string; status: string }>; isLoading: boolean };
  const lots = lotsQuery.data ?? [];
  const [pickedLotId, setPickedLotId] = useState<number | null>(() => {
    const fromUrl = Number(new URLSearchParams(window.location.search).get("lotId"));
    return Number.isSafeInteger(fromUrl) && fromUrl > 0 ? fromUrl : null;
  });
  const lotId = ownLotId ?? pickedLotId ?? lots[0]?.id ?? null;

  const config = useQuery<Configuration>({
    queryKey: ["/api/parking-lots", lotId, "configuration"],
    queryFn: async () => {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-lots/${lotId}/configuration`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Không tải được cấu hình bãi.");
      return body;
    },
    enabled: Boolean(lotId),
  });
  const saved = config.data?.values;
  const catalog = config.data?.catalog;
  const [draft, setDraft] = useState<Values | null>(null);
  const [open, setOpen] = useState<CategoryKey>("site");
  const [customHours, setCustomHours] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!config.data) return;
    setDraft(structuredClone(config.data.values));
    setErrors({});
    const preset = `${config.data.values.openingHour}-${config.data.values.closingHour}`;
    setCustomHours(!config.data.catalog.hourPresets.some((item) => item.value === preset));
  }, [config.data]);

  const changes = useMemo(() => (saved && draft ? diff(saved, draft) : []), [saved, draft]);
  const changedIn = (category: CategoryKey) => changes.filter((change) => change.category === category).length;
  const update = (patch: Partial<Values>) => { setDraft((current) => (current ? { ...current, ...patch } : current)); setNotice(null); setErrors({}); };
  const updatePrice = (vehicle: "motorbike" | "car", item: keyof VehiclePricing, value: number | null) => {
    setDraft((current) => {
      if (!current) return current;
      const next = { ...current.pricing[vehicle], [item]: value };
      if (item === "hourly" && value === null) next.dailyCap = null; // a daily cap needs an hourly price
      return { ...current, pricing: { ...current.pricing, [vehicle]: next } };
    });
    setNotice(null); setErrors({});
  };

  const save = async () => {
    if (!draft || !saved || !lotId || !changes.length) return;
    const body: Record<string, unknown> = {};
    const pricing: Record<string, Record<string, number | null>> = {};
    for (const { path } of changes) {
      if (path.startsWith("pricing.")) {
        const [, vehicle, item] = path.split(".") as [string, "motorbike" | "car", keyof VehiclePricing];
        (pricing[vehicle] ??= {})[item] = draft.pricing[vehicle][item];
      } else body[path] = draft[path as keyof Values];
    }
    if (Object.keys(pricing).length) body.pricing = pricing;
    if ("entryLaneCount" in body || "exitLaneCount" in body || "parkingMode" in body) {
      body.parkingMode = draft.parkingMode; body.entryLaneCount = draft.entryLaneCount; body.exitLaneCount = draft.exitLaneCount;
    }
    if ("openingHour" in body || "closingHour" in body) { body.openingHour = draft.openingHour; body.closingHour = draft.closingHour; }
    setBusy(true); setNotice(null);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-lots/${lotId}/configuration`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const fieldErrors = (result.fieldErrors ?? {}) as Record<string, string>;
        setErrors(fieldErrors);
        const first = Object.keys(fieldErrors)[0];
        const category = first?.startsWith("pricing") ? "pricing" : ["parkingMode", "entryLaneCount", "exitLaneCount", "deploymentMode"].includes(first) ? "model"
          : ["carCapacity", "motorbikeCapacity"].includes(first) ? "capacity" : ["openingHour", "closingHour"].includes(first) ? "hours" : null;
        if (category) setOpen(category);
        const accounts = Array.isArray(result.affectedAccounts) ? ` (${result.affectedAccounts.map((account: { name: string }) => account.name).join(", ")})` : "";
        setNotice({ kind: "error", text: `${typeof result.error === "string" ? result.error : "Không lưu được cấu hình bãi."}${accounts}` });
        return;
      }
      queryClient.setQueryData(["/api/parking-lots", lotId, "configuration"], result);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/parking-lots"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/pricing"] }),
      ]);
      setNotice({ kind: "ok", text: `Đã lưu ${changes.length} thay đổi cấu hình cho ${config.data?.lot.name ?? "bãi"}.` });
    } catch {
      setNotice({ kind: "error", text: "Mất kết nối máy chủ. Vui lòng thử lại." });
    } finally { setBusy(false); }
  };

  const model = catalog?.parkingModels.find((item) => item.value === draft?.parkingMode);
  const hourPreset = draft ? `${draft.openingHour}-${draft.closingHour}` : "";
  const summaryOf = (category: CategoryKey): string => {
    if (!draft || !catalog) return "";
    const label = <T extends string | number>(options: Option<T>[], value: T) => options.find((option) => option.value === value)?.label ?? String(value);
    if (category === "site") return label(catalog.siteTypes, draft.siteType);
    if (category === "model") return `${label(catalog.parkingModels, draft.parkingMode)} · ${draft.entryLaneCount} vào / ${draft.exitLaneCount} ra`;
    if (category === "capacity") return `${draft.carCapacity.toLocaleString("vi-VN")} ô tô · ${draft.motorbikeCapacity.toLocaleString("vi-VN")} xe máy`;
    if (category === "hours") return hourPreset === "00:00-23:59" ? "24/7" : `${draft.openingHour} – ${draft.closingHour}`;
    if (category === "payment") return label(catalog.paymentModes, draft.paymentMode);
    const configured = VEHICLES.filter(({ key }) => draft.pricing[key].hourly !== null);
    return configured.length ? configured.map(({ key, label: name }) => `${name} ${vnd(draft.pricing[key].hourly!)}/giờ`).join(" · ") : "Chưa chọn giá theo giờ";
  };
  const next = (category: CategoryKey) => { const index = CATEGORIES.findIndex((item) => item.key === category); setOpen(CATEGORIES[Math.min(index + 1, CATEGORIES.length - 1)].key); };

  return (
    <main className="space-y-5" data-testid="page-site-configuration">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Cấu hình</p>
          <h1 className="mt-1 text-2xl font-bold text-foreground">Cấu hình bãi</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Chọn bãi, mở từng danh mục cấu hình và chọn giá trị trong danh sách xổ xuống. Bấm “Lưu cấu hình” khi chọn xong.</p>
        </div>
        {!ownLotId && <div className="w-full sm:w-80">
          <Dropdown id="config-lot" label="Bãi cần cấu hình" value={lotId} disabled={lotsQuery.isLoading || changes.length > 0}
            options={lots.map((lot) => ({ value: lot.id, label: `${lot.name} · ${lot.city}` }))}
            onChange={(value) => { if (value) setPickedLotId(Number(value)); }}
            hint={changes.length ? "Lưu hoặc hoàn tác thay đổi trước khi đổi bãi." : undefined} />
        </div>}
      </header>

      {!lotId && !lotsQuery.isLoading && <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Chưa có bãi nào trong phạm vi của bạn để cấu hình.</p>}
      {config.isError && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">{(config.error as Error).message}</p>}
      {lotId && config.isLoading && <p role="status" className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Đang tải cấu hình bãi…</p>}

      {config.data && draft && catalog && <>
        <section className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <span className="font-semibold text-foreground">{config.data.lot.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{config.data.lot.siteCode ?? "Chưa cấp mã bãi"}</span>
          <span className="text-muted-foreground">{config.data.lot.address}, {config.data.lot.city}</span>
          <span className="text-muted-foreground">Cổng đang có: {config.data.summary.entryGates} vào · {config.data.summary.exitGates} ra</span>
        </section>

        {/* Quy trình: danh mục cấu hình */}
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" aria-label="Danh mục cấu hình">
          {CATEGORIES.map((category, index) => {
            const Icon = category.icon; const changed = changedIn(category.key);
            return <li key={category.key}>
              <button type="button" data-testid={`config-step-${category.key}`} onClick={() => setOpen(category.key)} aria-current={open === category.key}
                className={`flex h-full w-full items-start gap-2 rounded-xl border p-3 text-left transition-colors ${open === category.key ? "border-primary bg-primary/10" : "border-border bg-card hover:bg-muted/50"}`}>
                <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${changed ? "bg-amber-500 text-white" : "bg-secondary text-foreground"}`}>{index + 1}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold leading-tight text-foreground">{category.label}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">{changed ? `${changed} thay đổi chưa lưu` : summaryOf(category.key)}</span>
                </span>
              </button>
            </li>;
          })}
        </ol>

        {notice && <p role={notice.kind === "error" ? "alert" : "status"} data-testid="config-notice" className={`rounded-lg border px-3 py-2 text-sm ${notice.kind === "error" ? "border-destructive/30 bg-destructive/10 text-destructive" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700"}`}>{notice.text}</p>}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-2">
            {CATEGORIES.map((category, index) => {
              const Icon = category.icon; const isOpen = open === category.key;
              return <section key={category.key} className="overflow-hidden rounded-xl border border-border bg-card">
                <button type="button" onClick={() => setOpen(category.key)} aria-expanded={isOpen} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                  <Icon className="h-4 w-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground">{index + 1}. {category.label}</span><span className="block truncate text-xs text-muted-foreground">{isOpen ? category.hint : summaryOf(category.key)}</span></span>
                  {changedIn(category.key) > 0 && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-600">Đã đổi</span>}
                  <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`} />
                </button>
                {isOpen && <div className="border-t border-border p-4">
                  <div className="grid gap-4 md:grid-cols-2">
                    {category.key === "site" && <Dropdown id="config-siteType" label="Loại hình bãi" value={draft.siteType} options={catalog.siteTypes} onChange={(value) => value && update({ siteType: String(value) })} error={errors.siteType} hint="Dùng cho báo cáo và danh mục thẻ/vé phù hợp." />}

                    {category.key === "model" && <>
                      <Dropdown id="config-parkingMode" label="Mô hình gửi xe (Parking model)" value={draft.parkingMode} options={catalog.parkingModels} error={errors.parkingMode}
                        onChange={(value) => {
                          const picked = catalog.parkingModels.find((item) => item.value === value); if (!picked) return;
                          update({ parkingMode: picked.value, ...(picked.entryLaneCount !== null ? { entryLaneCount: picked.entryLaneCount, exitLaneCount: picked.exitLaneCount! } : {}) });
                        }} />
                      <Dropdown id="config-deploymentMode" label="Mô hình triển khai tại bãi" value={draft.deploymentMode} options={catalog.deploymentModes} onChange={(value) => value && update({ deploymentMode: String(value) })} error={errors.deploymentMode} />
                      <Dropdown id="config-entryLaneCount" label="Số làn vào" value={draft.entryLaneCount} options={catalog.laneCounts} disabled={model?.entryLaneCount !== null}
                        onChange={(value) => value && update({ entryLaneCount: Number(value) })} error={errors.entryLaneCount} hint={model?.entryLaneCount !== null ? "Theo mô hình đã chọn. Chọn “Tùy chỉnh” để tự đặt số làn." : undefined} />
                      <Dropdown id="config-exitLaneCount" label="Số làn ra" value={draft.exitLaneCount} options={catalog.laneCounts} disabled={model?.exitLaneCount !== null}
                        onChange={(value) => value && update({ exitLaneCount: Number(value) })} error={errors.exitLaneCount} hint="Hệ thống tự tạo cổng cho từng làn sau khi lưu." />
                    </>}

                    {category.key === "capacity" && <>
                      <Dropdown id="config-carCapacity" label="Sức chứa ô tô" value={draft.carCapacity} options={catalog.capacities} onChange={(value) => value !== null && update({ carCapacity: Number(value) })} error={errors.carCapacity} currentLabel={(value) => `${Number(value).toLocaleString("vi-VN")} chỗ`} />
                      <Dropdown id="config-motorbikeCapacity" label="Sức chứa xe máy" value={draft.motorbikeCapacity} options={catalog.capacities} onChange={(value) => value !== null && update({ motorbikeCapacity: Number(value) })} error={errors.motorbikeCapacity} currentLabel={(value) => `${Number(value).toLocaleString("vi-VN")} chỗ`} />
                      <p className="text-sm text-muted-foreground md:col-span-2">Tổng sức chứa: <b className="text-foreground">{(draft.carCapacity + draft.motorbikeCapacity).toLocaleString("vi-VN")} chỗ</b></p>
                    </>}

                    {category.key === "hours" && <>
                      <Dropdown id="config-hourPreset" label="Khung giờ hoạt động" value={customHours ? "custom" : hourPreset} options={catalog.hourPresets}
                        onChange={(value) => { if (value === "custom") { setCustomHours(true); return; } const [openingHour, closingHour] = String(value).split("-"); setCustomHours(false); update({ openingHour, closingHour }); }}
                        hint="Áp dụng cho cả 7 ngày; ngày ngoại lệ chỉnh ở màn hình Giờ hoạt động." />
                      <div />
                      {customHours && <>
                        <Dropdown id="config-openingHour" label="Giờ mở cửa" value={draft.openingHour} options={catalog.times} onChange={(value) => value && update({ openingHour: String(value) })} error={errors.openingHour} />
                        <Dropdown id="config-closingHour" label="Giờ đóng cửa" value={draft.closingHour} options={catalog.times} onChange={(value) => value && update({ closingHour: String(value) })} error={errors.closingHour} />
                      </>}
                    </>}

                    {category.key === "payment" && <Dropdown id="config-paymentMode" label="Hình thức thu phí" value={draft.paymentMode} options={catalog.paymentModes} onChange={(value) => value && update({ paymentMode: String(value) })} error={errors.paymentMode} hint="QR chỉ dùng được khi nhà cung cấp thanh toán đã sẵn sàng." />}

                    {category.key === "pricing" && VEHICLES.map(({ key, label }) => <fieldset key={key} className="space-y-3 rounded-lg border border-border p-3">
                      <legend className="px-1 text-sm font-semibold text-foreground">{label}</legend>
                      <Dropdown id={`config-${key}-hourly`} label="Giá theo giờ" value={draft.pricing[key].hourly} options={catalog.pricing[key].hourly} emptyLabel="Chưa áp dụng (dùng giá mặc định hệ thống)" onChange={(value) => updatePrice(key, "hourly", value === null ? null : Number(value))} error={errors[`pricing.${key}.hourly`]} currentLabel={(value) => `${vnd(Number(value))} / giờ`} />
                      <Dropdown id={`config-${key}-dailyCap`} label="Mức thu tối đa trong ngày" value={draft.pricing[key].dailyCap} options={catalog.pricing[key].dailyCap} emptyLabel="Không giới hạn" disabled={draft.pricing[key].hourly === null} onChange={(value) => updatePrice(key, "dailyCap", value === null ? null : Number(value))} error={errors[`pricing.${key}.dailyCap`]} currentLabel={(value) => `Tối đa ${vnd(Number(value))} / ngày`} />
                      <Dropdown id={`config-${key}-monthly`} label="Giá vé tháng" value={draft.pricing[key].monthly} options={catalog.pricing[key].monthly} emptyLabel="Không bán vé tháng" onChange={(value) => updatePrice(key, "monthly", value === null ? null : Number(value))} error={errors[`pricing.${key}.monthly`]} currentLabel={(value) => `${vnd(Number(value))} / tháng`} />
                    </fieldset>)}
                  </div>
                  {index < CATEGORIES.length - 1 && <div className="mt-4 flex justify-end">
                    <button type="button" onClick={() => next(category.key)} className="rounded-lg border border-border px-4 py-2 text-sm font-semibold">Danh mục tiếp theo</button>
                  </div>}
                </div>}
              </section>;
            })}
          </div>
          <aside className="space-y-3">
            <LotReadiness lotId={config.data.lot.id} key={`${config.data.lot.id}-${config.dataUpdatedAt}`} />
            <div className="rounded-xl border border-border bg-card p-3 text-xs text-muted-foreground">
              <p className="mb-1 text-[10px] font-black uppercase tracking-wider">Cấu hình chi tiết khác</p>
              Khu vực, thiết bị, phân quyền làn và ngày nghỉ ngoại lệ được chỉnh ở các mục riêng trong nhóm “Cấu hình bãi & thiết bị”.
            </div>
          </aside>
        </div>

        <div className="sticky bottom-0 z-20 -mx-2 rounded-t-xl border border-border bg-background/95 px-4 py-3 shadow-lg backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground" data-testid="config-change-count">{changes.length ? <><b className="text-foreground">{changes.length}</b> thay đổi chưa lưu</> : <span className="inline-flex items-center gap-1.5"><Check className="h-4 w-4 text-emerald-500" />Cấu hình đang khớp với hệ thống</span>}</span>
            <div className="flex gap-2">
              <button type="button" disabled={!changes.length || busy} onClick={() => { setDraft(structuredClone(saved!)); setErrors({}); setNotice(null); }} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-4 py-2 text-sm disabled:opacity-50"><RotateCcw className="h-4 w-4" />Hoàn tác</button>
              <button type="button" data-testid="config-save" disabled={!changes.length || busy} onClick={() => void save()} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Save className="h-4 w-4" />{busy ? "Đang lưu…" : "Lưu cấu hình"}</button>
            </div>
          </div>
        </div>
      </>}
    </main>
  );
}
