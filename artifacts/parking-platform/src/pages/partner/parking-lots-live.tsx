import { useState } from "react";
import { Building2, ChevronDown, MapPin, Plus, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useListParkingLots } from "@workspace/api-client-react";
import { PortalDataError } from "@/components/portal-data-error";
import { LotReadiness } from "@/components/lot-readiness";
import { PROVINCES } from "@/lib/provinces";
import { useAuthStore } from "@/store/auth-store";
import { parkingModelOptionLabel, useParkingModels } from "@/lib/parking-models";

const STATUS: Record<string, { label: string; className: string }> = {
  active: { label: "Đang hoạt động", className: "bg-emerald-500/10 text-emerald-600" },
  pending: { label: "Chờ ParkOS duyệt", className: "bg-amber-500/10 text-amber-600" },
  rejected: { label: "Bị từ chối", className: "bg-red-500/10 text-red-600" },
  inactive: { label: "Tạm ngừng", className: "bg-secondary text-muted-foreground" },
  maintenance: { label: "Bảo trì", className: "bg-secondary text-muted-foreground" },
};
const SITE_TYPES: Record<string, string> = {
  independent_parking_lot: "Bãi giữ xe độc lập", urban_parking: "Bãi đô thị", residential: "Khu dân cư / chung cư", shopping_mall: "Trung tâm thương mại",
  university: "Trường học", factory: "Nhà máy / KCN", hospital: "Bệnh viện", airport: "Sân bay", bus_terminal: "Bến xe", hotel: "Khách sạn", other: "Khác",
};
const EMPTY = { name: "", address: "", city: "", siteType: "independent_parking_lot", carCapacity: "", motorbikeCapacity: "", model: "MODE_1", paymentMode: "cash_qr", openingHour: "06:00", closingHour: "22:00" };
type Draft = typeof EMPTY;

function validate(d: Draft) {
  const e: Record<string, string> = {};
  if (d.name.trim().length < 3) e.name = "Tên bãi tối thiểu 3 ký tự.";
  if (d.address.trim().length < 5) e.address = "Địa chỉ tối thiểu 5 ký tự.";
  if (!PROVINCES.includes(d.city)) e.city = "Chọn tỉnh/thành phố.";
  if (!/^\d+$/.test(d.carCapacity)) e.carCapacity = "Nhập số nguyên không âm.";
  if (!/^\d+$/.test(d.motorbikeCapacity)) e.motorbikeCapacity = "Nhập số nguyên không âm.";
  if (!e.carCapacity && !e.motorbikeCapacity && Number(d.carCapacity) + Number(d.motorbikeCapacity) < 1) e.carCapacity = "Tổng sức chứa phải lớn hơn 0.";
  if (!/^\d{2}:\d{2}$/.test(d.openingHour) || !/^\d{2}:\d{2}$/.test(d.closingHour)) e.openingHour = "Chọn giờ mở và đóng cửa.";
  return e;
}

export default function PartnerParkingLots() {
  const query = useListParkingLots();
  const queryClient = useQueryClient();
  const partnerId = useAuthStore((state) => state.user?.partnerId ?? null);
  const lots = (query.data ?? []).map((lot) => ({ ...lot, status: lot.status as string }));
  const active = lots.filter((lot) => lot.status === "active").length;
  const pending = lots.filter((lot) => lot.status === "pending").length;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  // Partners register a lot with one of the standard models; a custom lane layout is set later in Cấu hình bãi.
  const models = useParkingModels().models.filter((model) => model.entryLaneCount !== null);
  const chosenModel = models.find((model) => model.value === draft.model) ?? models[0];
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const set = (key: keyof Draft, value: string) => { setDraft((current) => ({ ...current, [key]: value })); setErrors((current) => { const next = { ...current }; delete next[key]; return next; }); };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const found = validate(draft);
    setErrors(found);
    if (Object.keys(found).length || !partnerId) { if (!partnerId) setNotice({ kind: "error", text: "Tài khoản chưa được gán đối tác." }); return; }
    setBusy(true); setNotice(null);
    try {
      const entryLanes = chosenModel.entryLaneCount ?? 1;
      const exitLanes = chosenModel.exitLaneCount ?? entryLanes;
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-lots`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: draft.name.trim(), address: draft.address.trim(), city: draft.city, partnerId, siteType: draft.siteType,
          carCapacity: Number(draft.carCapacity), motorbikeCapacity: Number(draft.motorbikeCapacity), capacity: Number(draft.carCapacity) + Number(draft.motorbikeCapacity),
          parkingMode: chosenModel.value, deploymentMode: chosenModel.deploymentMode, paymentMode: draft.paymentMode,
          entryLaneCount: entryLanes, exitLaneCount: exitLanes, openingHour: draft.openingHour, closingHour: draft.closingHour,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Không gửi được hồ sơ đăng ký bãi.");
      setNotice({ kind: "ok", text: `Đã gửi hồ sơ bãi “${body.name ?? draft.name}”. ParkOS sẽ duyệt và cấp mã bãi; sau đó bạn tạo quản lý bãi và nhân viên để vận hành.` });
      setDraft(EMPTY); setOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["/api/parking-lots"] });
      await query.refetch();
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Không gửi được hồ sơ đăng ký bãi." });
    } finally { setBusy(false); }
  };

  const input = (key: keyof Draft, label: string, options: { type?: string; placeholder?: string; span?: boolean } = {}) => (
    <label htmlFor={`lot-${key}`} className={`block text-sm ${options.span ? "md:col-span-2" : ""}`}>
      <span className="mb-1 block font-medium">{label} <span className="text-destructive">*</span></span>
      <input id={`lot-${key}`} type={options.type ?? "text"} min={options.type === "number" ? 0 : undefined} value={draft[key]} placeholder={options.placeholder}
        onChange={(event) => set(key, event.target.value)} aria-invalid={Boolean(errors[key])}
        className={`w-full rounded-lg border bg-background px-3 py-2 ${errors[key] ? "border-destructive" : "border-border"}`} />
      {errors[key] && <span role="alert" className="mt-1 block text-xs text-destructive">{errors[key]}</span>}
    </label>
  );

  return <main className="space-y-5" data-testid="partner-parking-lots-live">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Partner Admin</p><h1 className="mt-1 text-2xl font-bold text-foreground">Bãi xe của đối tác</h1><p className="mt-1 text-sm text-muted-foreground">Đăng ký bãi mới, theo dõi trạng thái duyệt và điều kiện vận hành của từng bãi.</p></div>
      <button type="button" data-testid="button-register-lot" onClick={() => { setOpen((value) => !value); setNotice(null); }} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
        {open ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}{open ? "Đóng" : "Đăng ký bãi mới"}
      </button>
    </header>

    {notice && <p role={notice.kind === "error" ? "alert" : "status"} data-testid="lot-register-notice" className={`rounded-lg border px-3 py-2 text-sm ${notice.kind === "error" ? "border-destructive/30 bg-destructive/10 text-destructive" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700"}`}>{notice.text}</p>}

    {open && <form onSubmit={submit} noValidate className="rounded-xl border border-border bg-card p-4" data-testid="form-register-lot">
      <h2 className="font-semibold">Hồ sơ đăng ký bãi giữ xe</h2>
      <p className="mb-3 text-xs text-muted-foreground">Bãi mới ở trạng thái chờ duyệt. Khi được duyệt, hệ thống cấp mã bãi và tự tạo cổng cho từng làn vào/ra.</p>
      <div className="grid gap-3 md:grid-cols-2">
        {input("name", "Tên bãi", { placeholder: "Bãi xe Nguyễn Huệ", span: true })}
        {input("address", "Địa chỉ", { placeholder: "Số nhà, đường, phường/xã", span: true })}
        <label htmlFor="lot-city" className="block text-sm">
          <span className="mb-1 block font-medium">Tỉnh/Thành phố <span className="text-destructive">*</span></span>
          <select id="lot-city" value={draft.city} onChange={(event) => set("city", event.target.value)} className={`w-full rounded-lg border bg-background px-3 py-2 ${errors.city ? "border-destructive" : "border-border"}`}>
            <option value="">Chọn tỉnh/thành</option>{PROVINCES.map((province) => <option key={province} value={province}>{province}</option>)}
          </select>
          {errors.city && <span role="alert" className="mt-1 block text-xs text-destructive">{errors.city}</span>}
        </label>
        <label htmlFor="lot-siteType" className="block text-sm">
          <span className="mb-1 block font-medium">Loại hình bãi</span>
          <select id="lot-siteType" value={draft.siteType} onChange={(event) => set("siteType", event.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2">
            {Object.entries(SITE_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {input("carCapacity", "Sức chứa ô tô (chỗ)", { type: "number", placeholder: "0" })}
        {input("motorbikeCapacity", "Sức chứa xe máy (chỗ)", { type: "number", placeholder: "0" })}
        <label htmlFor="lot-model" className="block text-sm">
          <span className="mb-1 block font-medium">Mô hình gửi xe (Parking Model)</span>
          <select id="lot-model" data-testid="select-lot-model" value={draft.model} onChange={(event) => set("model", event.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2">
            {models.map((model) => <option key={model.value} value={model.value}>{parkingModelOptionLabel(model)}</option>)}
          </select>
          {chosenModel?.summary && <span className="mt-1 block text-xs text-muted-foreground">{chosenModel.summary}</span>}
        </label>
        <label htmlFor="lot-paymentMode" className="block text-sm">
          <span className="mb-1 block font-medium">Hình thức thu phí</span>
          <select id="lot-paymentMode" value={draft.paymentMode} onChange={(event) => set("paymentMode", event.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2">
            <option value="cash_qr">Tiền mặt & QR</option><option value="cash">Chỉ tiền mặt</option><option value="qr">Chỉ QR</option>
          </select>
        </label>
        {input("openingHour", "Giờ mở cửa", { type: "time" })}
        {input("closingHour", "Giờ đóng cửa", { type: "time" })}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-border px-4 py-2 text-sm">Hủy</button>
        <button type="submit" disabled={busy} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? "Đang gửi…" : "Gửi hồ sơ duyệt"}</button>
      </div>
    </form>}

    <section className="grid gap-3 sm:grid-cols-3">
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Tổng bãi xe</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : lots.length}</p></article>
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Đang hoạt động</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : active}</p></article>
      <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Chờ duyệt</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : query.isError ? "—" : pending}</p></article>
    </section>
    {query.isError ? <PortalDataError error={query.error} message="Không tải được bãi xe. Không dùng dữ liệu mẫu thay thế." onRetry={() => void query.refetch()} /> :
      query.isLoading ? <p role="status" className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Đang tải danh sách bãi xe…</p> :
      !lots.length ? <section className="rounded-2xl border border-border bg-card p-10 text-center"><Building2 className="mx-auto h-9 w-9 text-muted-foreground/60" /><h2 className="mt-3 font-semibold text-foreground">Chưa có bãi xe trong phạm vi đối tác</h2><p className="mt-1 text-sm text-muted-foreground">Bấm “Đăng ký bãi mới” để gửi hồ sơ bãi đầu tiên cho ParkOS duyệt.</p></section> :
      <section className="space-y-2">
        {lots.map((lot) => {
          const status = STATUS[lot.status] ?? { label: lot.status, className: "bg-secondary text-muted-foreground" };
          const siteCode = (lot as typeof lot & { siteCode?: string | null }).siteCode;
          const notes = (lot as typeof lot & { notes?: string | null }).notes;
          const isOpen = expanded === lot.id;
          return <article key={lot.id} className="overflow-hidden rounded-xl border border-border bg-card">
            <button type="button" onClick={() => setExpanded(isOpen ? null : lot.id)} aria-expanded={isOpen} className="flex w-full flex-wrap items-center gap-x-6 gap-y-2 p-4 text-left text-sm">
              <span className="min-w-[220px] flex-1"><span className="block font-semibold text-foreground">{lot.name}</span><span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground"><MapPin className="h-3.5 w-3.5" />{lot.address}, {lot.city}</span></span>
              <span className="font-mono text-xs text-muted-foreground">{siteCode ?? "Chưa cấp mã"}</span>
              <span className="text-xs text-muted-foreground">{lot.entryLaneCount} vào · {lot.exitLaneCount} ra · {lot.capacity.toLocaleString("vi-VN")} chỗ</span>
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${status.className}`}>{status.label}</span>
              <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`} />
            </button>
            {isOpen && <div className="grid gap-3 border-t border-border p-4 md:grid-cols-2">
              <div className="space-y-2 text-sm text-muted-foreground">
                {lot.status === "pending" && <p>Hồ sơ đang chờ ParkOS thẩm định. Bạn sẽ thấy mã bãi tại đây ngay khi được duyệt.</p>}
                {lot.status === "rejected" && <p className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-red-600"><b>Lý do từ chối:</b> {notes || "Chưa ghi lý do."}</p>}
                {lot.status === "active" && <p>Bãi đã được duyệt. Hoàn tất các mục còn thiếu ở bên phải, sau đó nhân viên có thể nhận xe tại màn hình Xe vào / Xe ra.</p>}
                <p>Giờ hoạt động: {lot.openingHour} – {lot.closingHour}</p>
                <a href={`${import.meta.env.BASE_URL}partner/site-configuration?lotId=${lot.id}`} className="inline-flex rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted/50">Cấu hình bãi (mô hình, sức chứa, giờ, biểu giá)</a>
              </div>
              <LotReadiness lotId={lot.id} />
            </div>}
          </article>;
        })}
      </section>}
  </main>;
}
