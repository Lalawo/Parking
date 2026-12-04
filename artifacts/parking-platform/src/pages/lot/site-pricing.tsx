import { useMemo, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CircleDollarSign, Pencil, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

type VehicleType = "motorbike" | "car" | "truck" | "all";
type PricingType = "hourly" | "daily" | "monthly" | "overnight";
type Rule = {
  id: number; lotId: number | null; name: string; vehicleType: VehicleType; pricingType: PricingType;
  pricePerHour: number | null; pricePerDay: number | null; pricePerMonth: number | null; maxDailyPrice: number | null;
  isDefault: boolean; createdAt: string;
};
type Draft = { name: string; vehicleType: VehicleType; pricingType: PricingType; pricePerHour: string; pricePerDay: string; pricePerMonth: string; maxDailyPrice: string; isDefault: boolean };

const VEHICLE_LABEL: Record<VehicleType, string> = { motorbike: "Xe máy", car: "Ô tô", truck: "Xe tải", all: "Mọi loại xe" };
const PRICING_LABEL: Record<PricingType, string> = { hourly: "Theo giờ", daily: "Theo ngày", monthly: "Vé tháng", overnight: "Qua đêm" };

const PAGE_CONFIG: Record<string, { title: string; subtitle: string; types: PricingType[] }> = {
  "/lot/rate-plans": { title: "Biểu giá của bãi", subtitle: "Tạo, sửa và gỡ biểu giá áp dụng riêng cho bãi. Biểu giá toàn mạng lưới do Super Admin quản lý và chỉ hiển thị để tham chiếu.", types: ["hourly", "daily", "monthly", "overnight"] },
  "/lot/pricing/hourly-daily": { title: "Giá theo giờ / ngày", subtitle: "Phí gửi lượt theo giờ, theo ngày, qua đêm và mức trần trong ngày.", types: ["hourly", "daily", "overnight"] },
  "/lot/pricing/monthly": { title: "Giá vé tháng", subtitle: "Phí vé tháng theo loại phương tiện áp dụng tại bãi.", types: ["monthly"] },
  "/lot/vehicle-categories": { title: "Nhóm phương tiện tính phí", subtitle: "Các nhóm xe đang có biểu giá tại bãi và số quy tắc áp dụng cho từng nhóm.", types: ["hourly", "daily", "monthly", "overnight"] },
};

const money = (value: number | null) => value == null ? "—" : new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(value);
const emptyDraft = (pricingType: PricingType): Draft => ({ name: "", vehicleType: "motorbike", pricingType, pricePerHour: "", pricePerDay: "", pricePerMonth: "", maxDailyPrice: "", isDefault: false });
const toDraft = (rule: Rule): Draft => ({
  name: rule.name, vehicleType: rule.vehicleType, pricingType: rule.pricingType,
  pricePerHour: rule.pricePerHour?.toString() ?? "", pricePerDay: rule.pricePerDay?.toString() ?? "",
  pricePerMonth: rule.pricePerMonth?.toString() ?? "", maxDailyPrice: rule.maxDailyPrice?.toString() ?? "", isDefault: rule.isDefault,
});

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store", headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Yêu cầu thất bại (${response.status}).`);
  return body as T;
}

function priceInputs(draft: Draft) {
  const show = {
    // Overnight stays in pricePerHour, matching the Super Admin pricing screen.
    pricePerHour: draft.pricingType === "hourly" || draft.pricingType === "overnight",
    pricePerDay: draft.pricingType === "daily",
    pricePerMonth: draft.pricingType === "monthly",
    maxDailyPrice: draft.pricingType === "hourly",
  };
  return show;
}

export default function SiteAdminPricing() {
  const [path] = useLocation();
  const config = PAGE_CONFIG[path] ?? PAGE_CONFIG["/lot/rate-plans"];
  const user = useAuthStore((state) => state.user);
  const lotId = user?.parkingLotId ?? 0;
  const client = useQueryClient();
  const queryKey = ["site-pricing", lotId];
  const rulesQuery = useQuery({ queryKey, queryFn: () => api<Rule[]>(`/api/pricing?lotId=${lotId}`), enabled: lotId > 0 });
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft(config.types[0]));
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const rules = useMemo(() => (rulesQuery.data ?? []).filter((rule) => config.types.includes(rule.pricingType)), [rulesQuery.data, config.types]);
  const siteRules = rules.filter((rule) => rule.lotId === lotId);
  const networkRules = rules.filter((rule) => rule.lotId === null);

  const save = useMutation({
    mutationFn: async () => {
      const numberOrUndefined = (value: string) => value.trim() === "" ? undefined : Number(value);
      const show = priceInputs(draft);
      const payload = {
        lotId, name: draft.name.trim(), vehicleType: draft.vehicleType, pricingType: draft.pricingType, isDefault: draft.isDefault,
        pricePerHour: show.pricePerHour ? numberOrUndefined(draft.pricePerHour) : undefined,
        pricePerDay: show.pricePerDay ? numberOrUndefined(draft.pricePerDay) : undefined,
        pricePerMonth: show.pricePerMonth ? numberOrUndefined(draft.pricePerMonth) : undefined,
        maxDailyPrice: show.maxDailyPrice ? numberOrUndefined(draft.maxDailyPrice) : undefined,
      };
      return editing === "new"
        ? api<Rule>("/api/pricing", { method: "POST", body: JSON.stringify(payload) })
        : api<Rule>(`/api/pricing/${editing}`, { method: "PUT", body: JSON.stringify(payload) });
    },
    onSuccess: async () => {
      setNotice({ tone: "ok", text: editing === "new" ? "Đã tạo biểu giá mới cho bãi." : "Đã cập nhật biểu giá." });
      setEditing(null);
      await client.invalidateQueries({ queryKey });
    },
    onError: (error: Error) => setNotice({ tone: "error", text: error.message }),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api(`/api/pricing/${id}`, { method: "DELETE", body: JSON.stringify({ lotId }) }),
    onSuccess: async () => { setNotice({ tone: "ok", text: "Đã gỡ biểu giá khỏi bãi." }); await client.invalidateQueries({ queryKey }); },
    onError: (error: Error) => setNotice({ tone: "error", text: error.message }),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(null);
    const show = priceInputs(draft);
    const required = (Object.keys(show) as (keyof typeof show)[]).filter((key) => show[key] && key !== "maxDailyPrice");
    if (!draft.name.trim()) { setNotice({ tone: "error", text: "Nhập tên biểu giá." }); return; }
    if (required.some((key) => !(Number(draft[key]) > 0))) { setNotice({ tone: "error", text: "Nhập đơn giá lớn hơn 0 cho loại biểu giá đã chọn." }); return; }
    save.mutate();
  };
  const startNew = () => { setEditing("new"); setDraft(emptyDraft(config.types[0])); setNotice(null); };
  const startEdit = (rule: Rule) => { setEditing(rule.id); setDraft(toDraft(rule)); setNotice(null); };
  const show = priceInputs(draft);
  const isCategories = path === "/lot/vehicle-categories";
  const categories = (["motorbike", "car", "truck", "all"] as VehicleType[]).map((type) => ({
    type, rules: rules.filter((rule) => rule.vehicleType === type),
  })).filter((group) => group.rules.length > 0);

  const ruleRow = (rule: Rule, editable: boolean) => <tr key={rule.id} className="border-t" data-testid={`pricing-rule-${rule.id}`}>
    <td className="px-4 py-3"><p className="font-medium">{rule.name}</p>{rule.isDefault && <span className="text-xs text-primary">Mặc định</span>}</td>
    <td className="px-4 py-3">{VEHICLE_LABEL[rule.vehicleType]}</td>
    <td className="px-4 py-3">{PRICING_LABEL[rule.pricingType]}</td>
    <td className="px-4 py-3 text-right tabular-nums">{rule.pricingType === "hourly" ? `${money(rule.pricePerHour)}/giờ${rule.maxDailyPrice ? ` · trần ${money(rule.maxDailyPrice)}` : ""}` : rule.pricingType === "monthly" ? `${money(rule.pricePerMonth)}/tháng` : rule.pricingType === "overnight" ? `${money(rule.pricePerHour)}/đêm` : `${money(rule.pricePerDay)}/ngày`}</td>
    <td className="px-4 py-3 text-right">{editable ? <div className="inline-flex gap-1">
      <button type="button" onClick={() => startEdit(rule)} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2 text-xs" aria-label={`Sửa ${rule.name}`}><Pencil className="h-3.5 w-3.5"/>Sửa</button>
      <button type="button" disabled={remove.isPending} onClick={() => { if (window.confirm(`Gỡ biểu giá "${rule.name}"?`)) remove.mutate(rule.id); }} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2 text-xs text-destructive disabled:opacity-50" aria-label={`Gỡ ${rule.name}`}><Trash2 className="h-3.5 w-3.5"/>Gỡ</button>
    </div> : <span className="text-xs text-muted-foreground">Toàn mạng lưới</span>}</td>
  </tr>;

  return <main className="mx-auto w-full max-w-6xl space-y-5" data-testid="site-admin-pricing">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Biểu giá & quy tắc</p><h1 className="mt-1 text-2xl font-bold">{config.title}</h1><p className="mt-1 max-w-3xl text-sm text-muted-foreground">{config.subtitle}</p></div>
      <div className="flex gap-2">
        <button type="button" onClick={() => void rulesQuery.refetch()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold"><RefreshCw className={`h-4 w-4 ${rulesQuery.isFetching ? "animate-spin" : ""}`}/>Làm mới</button>
        {!isCategories && <button type="button" onClick={startNew} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground" data-testid="button-new-pricing-rule"><Plus className="h-4 w-4"/>Thêm biểu giá</button>}
      </div>
    </header>

    {notice && <p role={notice.tone === "error" ? "alert" : "status"} className={`rounded-lg border p-3 text-sm ${notice.tone === "error" ? "border-red-300 bg-red-50 text-red-900" : "border-emerald-300 bg-emerald-50 text-emerald-900"}`}>{notice.text}</p>}

    {editing !== null && <form onSubmit={submit} className="space-y-4 rounded-xl border bg-card p-4" data-testid="form-pricing-rule">
      <div className="flex items-center justify-between"><h2 className="font-semibold">{editing === "new" ? "Biểu giá mới" : "Sửa biểu giá"}</h2><button type="button" onClick={() => setEditing(null)} aria-label="Đóng" className="rounded-md p-1 hover:bg-muted"><X className="h-4 w-4"/></button></div>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="text-xs text-muted-foreground md:col-span-1">Tên biểu giá<input required maxLength={120} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm" placeholder="Ví dụ: Xe máy ban ngày"/></label>
        <label className="text-xs text-muted-foreground">Loại phương tiện<select value={draft.vehicleType} onChange={(e) => setDraft({ ...draft, vehicleType: e.target.value as VehicleType })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm">{(Object.keys(VEHICLE_LABEL) as VehicleType[]).map((type) => <option key={type} value={type}>{VEHICLE_LABEL[type]}</option>)}</select></label>
        <label className="text-xs text-muted-foreground">Cách tính<select value={draft.pricingType} onChange={(e) => setDraft({ ...draft, pricingType: e.target.value as PricingType })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm">{config.types.map((type) => <option key={type} value={type}>{PRICING_LABEL[type]}</option>)}</select></label>
        {show.pricePerHour && <label className="text-xs text-muted-foreground">{draft.pricingType === "overnight" ? "Giá mỗi đêm (VND)" : "Giá mỗi giờ (VND)"}<input type="number" min={0} step="any" required value={draft.pricePerHour} onChange={(e) => setDraft({ ...draft, pricePerHour: e.target.value })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm"/></label>}
        {show.maxDailyPrice && <label className="text-xs text-muted-foreground">Trần mỗi ngày (VND, tùy chọn)<input type="number" min={0} step="any" value={draft.maxDailyPrice} onChange={(e) => setDraft({ ...draft, maxDailyPrice: e.target.value })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm"/></label>}
        {show.pricePerDay && <label className="text-xs text-muted-foreground">Giá mỗi ngày (VND)<input type="number" min={0} step="any" required value={draft.pricePerDay} onChange={(e) => setDraft({ ...draft, pricePerDay: e.target.value })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm"/></label>}
        {show.pricePerMonth && <label className="text-xs text-muted-foreground">Giá vé tháng (VND)<input type="number" min={0} step="any" required value={draft.pricePerMonth} onChange={(e) => setDraft({ ...draft, pricePerMonth: e.target.value })} className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm"/></label>}
        <label className="flex min-h-10 items-center gap-2 self-end text-sm"><input type="checkbox" checked={draft.isDefault} onChange={(e) => setDraft({ ...draft, isDefault: e.target.checked })}/>Đặt làm biểu giá mặc định</label>
      </div>
      <div className="flex justify-end gap-2"><button type="button" onClick={() => setEditing(null)} className="min-h-10 rounded-lg border px-4 text-sm">Hủy</button><button type="submit" disabled={save.isPending} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50" data-testid="button-save-pricing-rule">{save.isPending ? <RefreshCw className="h-4 w-4 animate-spin"/> : <Save className="h-4 w-4"/>}Lưu biểu giá</button></div>
    </form>}

    {!lotId ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">Tài khoản chưa được gán bãi.</p>
      : rulesQuery.isLoading ? <p role="status" className="rounded-xl border p-5 text-sm">Đang tải biểu giá…</p>
      : rulesQuery.isError ? <p role="alert" className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 p-4 text-sm"><AlertCircle className="h-4 w-4"/>{(rulesQuery.error as Error).message}<button className="underline" onClick={() => void rulesQuery.refetch()}>Thử lại</button></p>
      : isCategories ? <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {categories.length === 0 ? <p className="rounded-xl border p-5 text-sm text-muted-foreground md:col-span-4">Chưa có nhóm xe nào có biểu giá. Thêm biểu giá tại mục “Biểu giá của bãi”.</p>
          : categories.map((group) => <article key={group.type} className="rounded-xl border bg-card p-4"><div className="flex items-center gap-2"><CircleDollarSign className="h-4 w-4 text-primary"/><h2 className="font-semibold">{VEHICLE_LABEL[group.type]}</h2></div><p className="mt-2 text-sm text-muted-foreground">{group.rules.length} quy tắc · {group.rules.filter((rule) => rule.lotId === lotId).length} riêng của bãi</p><ul className="mt-3 space-y-1 text-sm">{group.rules.map((rule) => <li key={rule.id}>{PRICING_LABEL[rule.pricingType]}: {rule.name}</li>)}</ul></article>)}
      </section>
      : <>
        <section className="overflow-x-auto rounded-xl border bg-card">
          <div className="border-b px-4 py-3"><h2 className="font-semibold">Biểu giá riêng của bãi ({siteRules.length})</h2></div>
          <table className="w-full min-w-[720px] text-sm"><thead className="bg-muted/40 text-left text-xs uppercase text-muted-foreground"><tr><th className="px-4 py-2">Tên</th><th className="px-4 py-2">Phương tiện</th><th className="px-4 py-2">Cách tính</th><th className="px-4 py-2 text-right">Đơn giá</th><th className="px-4 py-2 text-right">Thao tác</th></tr></thead>
            <tbody>{siteRules.length ? siteRules.map((rule) => ruleRow(rule, true)) : <tr><td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">Chưa có biểu giá riêng. Bãi đang dùng biểu giá toàn mạng lưới bên dưới.</td></tr>}</tbody></table>
        </section>
        {networkRules.length > 0 && <section className="overflow-x-auto rounded-xl border bg-card">
          <div className="border-b px-4 py-3"><h2 className="font-semibold">Biểu giá toàn mạng lưới (tham chiếu)</h2></div>
          <table className="w-full min-w-[720px] text-sm"><tbody>{networkRules.map((rule) => ruleRow(rule, false))}</tbody></table>
        </section>}
      </>}
  </main>;
}
