import { useMemo, useState } from "react";
import { Building2, CheckCircle2, ChevronLeft, ChevronRight, FileText, KeyRound, UserRound, X } from "lucide-react";

/**
 * Guided partner onboarding (Super Admin):
 *   1. Hồ sơ pháp lý → 2. Liên hệ chính → 3. Tài khoản quản trị → 4. Hợp đồng → 5. Xác nhận.
 * Everything is saved in one request (POST /api/partners/onboard), so a half-created partner never remains.
 */
type Draft = {
  companyName: string; partnerCode: string; partnerType: string; taxCode: string; address: string; city: string; commissionRate: string;
  contactPerson: string; contactTitle: string; phone: string; email: string;
  createAdmin: boolean; adminName: string; adminEmail: string; adminPassword: string;
  createContract: boolean; contractCode: string; servicePackage: string; startDate: string; endDate: string; platformFee: string; feePaymentStatus: string;
  activate: boolean;
};
type Errors = Record<string, string>;

const EMPTY: Draft = {
  companyName: "", partnerCode: "", partnerType: "operator", taxCode: "", address: "", city: "", commissionRate: "10",
  contactPerson: "", contactTitle: "", phone: "", email: "",
  createAdmin: true, adminName: "", adminEmail: "", adminPassword: "",
  createContract: false, contractCode: "", servicePackage: "", startDate: "", endDate: "", platformFee: "0", feePaymentStatus: "unpaid",
  activate: false,
};

const STEPS = [
  { key: "profile", label: "Hồ sơ pháp lý", icon: Building2 },
  { key: "contact", label: "Liên hệ chính", icon: UserRound },
  { key: "account", label: "Tài khoản quản trị", icon: KeyRound },
  { key: "contract", label: "Hợp đồng", icon: FileText },
  { key: "review", label: "Xác nhận", icon: CheckCircle2 },
] as const;

const PARTNER_TYPES: Record<string, string> = { owner: "Chủ đầu tư", operator: "Đơn vị vận hành", franchise: "Nhượng quyền", service: "Đối tác dịch vụ" };
const FEE_STATUS: Record<string, string> = { unpaid: "Chưa thanh toán", paid: "Đã thanh toán", overdue: "Quá hạn", waived: "Miễn phí" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateStep(step: number, d: Draft): Errors {
  const e: Errors = {};
  if (step === 0) {
    if (d.companyName.trim().length < 3) e.companyName = "Tên pháp lý tối thiểu 3 ký tự.";
    if (d.partnerCode.trim() && !/^[A-Za-z0-9-]{3,20}$/.test(d.partnerCode.trim())) e.partnerCode = "3-20 chữ, số hoặc dấu gạch; để trống để hệ thống tự cấp.";
    if (!/^\d{10}(-?\d{3})?$/.test(d.taxCode.trim())) e.taxCode = "Mã số thuế gồm 10 hoặc 13 chữ số.";
    if (d.address.trim().length < 5) e.address = "Địa chỉ tối thiểu 5 ký tự.";
    if (d.city.trim().length < 2) e.city = "Nhập tỉnh/thành phố.";
    const rate = Number(d.commissionRate);
    if (d.commissionRate.trim() === "" || !Number.isFinite(rate) || rate < 0 || rate > 100) e.commissionRate = "Tỷ lệ hoa hồng từ 0 đến 100 (%).";
  }
  if (step === 1) {
    if (d.contactPerson.trim().length < 2) e.contactPerson = "Nhập tên người đại diện.";
    if (!/^(\+84|0)\d{9,10}$/.test(d.phone.trim())) e.phone = "Số điện thoại không hợp lệ (VD: 0901234567).";
    if (!EMAIL.test(d.email.trim())) e.email = "Email không hợp lệ.";
  }
  if (step === 2 && d.createAdmin) {
    if (d.adminName.trim().length < 2) e.adminName = "Nhập họ tên quản trị viên.";
    if (!EMAIL.test(d.adminEmail.trim())) e["adminAccount.email"] = "Email đăng nhập không hợp lệ.";
    if (d.adminPassword.length < 8) e.adminPassword = "Mật khẩu tối thiểu 8 ký tự.";
  }
  if (step === 3 && d.createContract) {
    if (d.contractCode.trim().length < 3) e["contract.contractCode"] = "Mã hợp đồng tối thiểu 3 ký tự.";
    if (d.servicePackage.trim().length < 2) e.servicePackage = "Nhập gói dịch vụ.";
    if (!d.startDate) e.startDate = "Chọn ngày bắt đầu.";
    if (!d.endDate) e["contract.endDate"] = "Chọn ngày kết thúc.";
    else if (d.startDate && new Date(d.endDate) <= new Date(d.startDate)) e["contract.endDate"] = "Ngày kết thúc phải sau ngày bắt đầu.";
    const fee = Number(d.platformFee);
    if (d.platformFee.trim() === "" || !Number.isFinite(fee) || fee < 0) e.platformFee = "Phí nền tảng không được âm.";
  }
  if (step === 4 && d.activate && !d.createAdmin) e.activate = "Cần tài khoản quản trị đối tác để kích hoạt ngay.";
  return e;
}

/** Which step owns a field error returned by the server. */
function stepOfField(field: string) {
  if (["companyName", "partnerCode", "taxCode", "address", "city", "commissionRate", "partnerType"].includes(field)) return 0;
  if (["contactPerson", "contactTitle", "phone", "email"].includes(field)) return 1;
  if (field.startsWith("adminAccount")) return 2;
  if (field.startsWith("contract")) return 3;
  return 4;
}

function generatePassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint32Array(12));
  return Array.from(bytes, (value) => chars[value % chars.length]).join("") + "@1";
}

export function PartnerOnboardingWizard({ onClose, onCreated }: { onClose: () => void; onCreated: (partner: { id: number; companyName: string; status: string }, summary: string) => void }) {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<null | { id: number; companyName: string; partnerCode: string; status: string }>(null);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => { setDraft((current) => ({ ...current, [key]: value })); setErrors((current) => { const next = { ...current }; delete next[key as string]; return next; }); };

  const next = () => {
    const found = validateStep(step, draft);
    setErrors(found);
    if (!Object.keys(found).length) setStep((current) => Math.min(current + 1, STEPS.length - 1));
  };

  const submit = async () => {
    for (let index = 0; index < STEPS.length; index += 1) {
      const found = validateStep(index, draft);
      if (Object.keys(found).length) { setErrors(found); setStep(index); return; }
    }
    setBusy(true); setServerError("");
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/partners/onboard`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: draft.companyName.trim(), partnerCode: draft.partnerCode.trim(), partnerType: draft.partnerType,
          taxCode: draft.taxCode.trim(), address: draft.address.trim(), city: draft.city.trim(), commissionRate: Number(draft.commissionRate),
          contactPerson: draft.contactPerson.trim(), contactTitle: draft.contactTitle.trim() || undefined, phone: draft.phone.trim(), email: draft.email.trim(),
          adminAccount: draft.createAdmin ? { name: draft.adminName.trim(), email: draft.adminEmail.trim(), password: draft.adminPassword } : undefined,
          contract: draft.createContract ? {
            contractCode: draft.contractCode.trim(), servicePackage: draft.servicePackage.trim(),
            startDate: new Date(draft.startDate).toISOString(), endDate: new Date(draft.endDate).toISOString(),
            platformFee: Number(draft.platformFee), feePaymentStatus: draft.feePaymentStatus,
          } : undefined,
          activate: draft.activate,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const fieldErrors = (body.fieldErrors ?? {}) as Errors;
        setErrors(fieldErrors);
        setServerError(typeof body.error === "string" ? body.error : "Không thể tạo đối tác.");
        const fields = Object.keys(fieldErrors);
        if (fields.length) setStep(Math.min(...fields.map(stepOfField)));
        return;
      }
      setCreated(body);
      onCreated(body, draft.activate ? "Đã tạo và kích hoạt đối tác." : "Đã tạo đối tác; hồ sơ đang chờ kích hoạt.");
    } catch {
      setServerError("Mất kết nối máy chủ. Vui lòng thử lại.");
    } finally { setBusy(false); }
  };

  const field = (key: keyof Draft, label: string, options: { required?: boolean; type?: string; placeholder?: string; hint?: string; errorKey?: string; span?: boolean } = {}) => {
    const error = errors[options.errorKey ?? (key as string)];
    const id = `onboard-${key}`;
    return (
      <label htmlFor={id} className={`block text-sm ${options.span ? "md:col-span-2" : ""}`}>
        <span className="mb-1 block font-medium text-foreground">{label}{options.required && <span className="text-destructive"> *</span>}</span>
        <input id={id} type={options.type ?? "text"} value={draft[key] as string} placeholder={options.placeholder}
          onChange={(event) => set(key, event.target.value as never)} aria-invalid={Boolean(error)}
          className={`w-full rounded-lg border bg-background px-3 py-2 ${error ? "border-destructive" : "border-border"}`} />
        {error ? <span role="alert" className="mt-1 block text-xs text-destructive">{error}</span>
          : options.hint ? <span className="mt-1 block text-xs text-muted-foreground">{options.hint}</span> : null}
      </label>
    );
  };

  const reviewRows = useMemo(() => [
    ["Tên pháp lý", draft.companyName], ["Mã đối tác", draft.partnerCode || "Hệ thống tự cấp"], ["Loại đối tác", PARTNER_TYPES[draft.partnerType]],
    ["Mã số thuế", draft.taxCode], ["Địa chỉ", `${draft.address}, ${draft.city}`], ["Hoa hồng nền tảng", `${draft.commissionRate}%`],
    ["Người đại diện", `${draft.contactPerson}${draft.contactTitle ? ` · ${draft.contactTitle}` : ""}`], ["Liên hệ", `${draft.phone} · ${draft.email}`],
    ["Tài khoản quản trị", draft.createAdmin ? `${draft.adminName} · ${draft.adminEmail}` : "Chưa tạo (bổ sung sau ở Quản lý tài khoản)"],
    ["Hợp đồng", draft.createContract ? `${draft.contractCode} · ${draft.servicePackage} · ${draft.startDate} → ${draft.endDate}` : "Chưa có (bổ sung sau ở tab Hợp đồng)"],
  ], [draft]);

  if (created) {
    return (
      <section className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-5" data-testid="partner-onboarding-done">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-500" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-foreground">Đã tạo đối tác {created.companyName}</h2>
            <p className="mt-1 text-sm text-muted-foreground">Mã đối tác <b className="font-mono text-foreground">{created.partnerCode}</b> · trạng thái {created.status === "active" ? "đang hoạt động" : "chờ kích hoạt"}.</p>
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
              {created.status !== "active" && <li>Kích hoạt đối tác ở hồ sơ đối tác (nút “Kích hoạt”).</li>}
              {draft.createAdmin && <li>Gửi thông tin đăng nhập cho quản trị viên: <b className="text-foreground">{draft.adminEmail}</b> (mật khẩu đã đặt ở bước 3; yêu cầu đổi sau lần đăng nhập đầu).</li>}
              <li>Tạo bãi xe cho đối tác ở mục <b className="text-foreground">Bãi xe</b>; hệ thống tự tạo cổng cho từng làn vào/ra.</li>
              <li>Duyệt bãi ở mục <b className="text-foreground">Phê duyệt bãi</b> để cấp mã bãi và bắt đầu vận hành.</li>
            </ol>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => { setCreated(null); setDraft(EMPTY); setStep(0); }} className="rounded-lg border border-border px-4 py-2 text-sm">Tạo đối tác khác</button>
              <button type="button" onClick={onClose} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Xong</button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-label="Tạo hồ sơ đối tác" data-testid="partner-onboarding">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Tạo hồ sơ đối tác</h2>
          <p className="text-xs text-muted-foreground">Bước {step + 1}/{STEPS.length} · các trường có dấu * là bắt buộc</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Đóng" className="rounded-lg border border-border p-2 text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
      </div>
      <ol className="mb-5 grid grid-cols-5 gap-2">
        {STEPS.map((item, index) => {
          const Icon = item.icon;
          const state = index < step ? "done" : index === step ? "current" : "todo";
          return (
            <li key={item.key}>
              <button type="button" disabled={index > step} onClick={() => setStep(index)}
                className={`flex w-full flex-col items-center gap-1 rounded-lg border px-2 py-2 text-[11px] font-semibold transition-colors ${state === "current" ? "border-primary bg-primary/10 text-primary" : state === "done" ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-500" : "border-border text-muted-foreground"}`}>
                <Icon className="h-4 w-4" /><span className="hidden sm:block">{item.label}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {serverError && <p role="alert" className="mb-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{serverError}</p>}

      <form onSubmit={(event) => { event.preventDefault(); if (step === STEPS.length - 1) void submit(); else next(); }} noValidate>
        {step === 0 && <div className="grid gap-3 md:grid-cols-2">
          {field("companyName", "Tên pháp lý", { required: true, placeholder: "Công ty TNHH ...", span: true })}
          {field("taxCode", "Mã số thuế", { required: true, placeholder: "0312345678", hint: "10 hoặc 13 chữ số" })}
          {field("partnerCode", "Mã đối tác", { placeholder: "Để trống để tự cấp", hint: "VD: ORG-SAIGON" })}
          <label htmlFor="onboard-partnerType" className="block text-sm">
            <span className="mb-1 block font-medium">Loại đối tác <span className="text-destructive">*</span></span>
            <select id="onboard-partnerType" value={draft.partnerType} onChange={(event) => set("partnerType", event.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2">
              {Object.entries(PARTNER_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {field("commissionRate", "Hoa hồng nền tảng (%)", { required: true, type: "number", hint: "Phần trăm doanh thu ParkOS giữ lại" })}
          {field("address", "Địa chỉ trụ sở", { required: true, placeholder: "Số nhà, đường, phường/xã", span: true })}
          {field("city", "Tỉnh/Thành phố", { required: true, placeholder: "TP. Hồ Chí Minh" })}
        </div>}

        {step === 1 && <div className="grid gap-3 md:grid-cols-2">
          {field("contactPerson", "Người đại diện", { required: true, placeholder: "Nguyễn Văn A" })}
          {field("contactTitle", "Chức danh", { placeholder: "Giám đốc" })}
          {field("phone", "Điện thoại", { required: true, type: "tel", placeholder: "0901234567" })}
          {field("email", "Email liên hệ", { required: true, type: "email", placeholder: "lienhe@congty.vn", hint: "Nhận thông báo hợp đồng, đối soát" })}
        </div>}

        {step === 2 && <div className="space-y-3">
          <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
            <input type="checkbox" checked={draft.createAdmin} onChange={(event) => { set("createAdmin", event.target.checked); if (!event.target.checked) set("activate", false); }} className="mt-1" />
            <span><b>Tạo tài khoản Partner Admin ngay</b><span className="block text-xs text-muted-foreground">Đối tác dùng tài khoản này để đăng ký bãi, quản lý nhân sự và xem doanh thu. Có thể bỏ qua và tạo sau ở Quản lý tài khoản.</span></span>
          </label>
          {draft.createAdmin && <div className="grid gap-3 md:grid-cols-2">
            {field("adminName", "Họ tên quản trị viên", { required: true, placeholder: draft.contactPerson || "Nguyễn Văn A" })}
            {field("adminEmail", "Email đăng nhập", { required: true, type: "email", placeholder: draft.email || "admin@congty.vn", errorKey: "adminAccount.email" })}
            <div className="md:col-span-2">
              {field("adminPassword", "Mật khẩu tạm", { required: true, hint: "Tối thiểu 8 ký tự; gửi cho đối tác qua kênh an toàn" })}
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => set("adminPassword", generatePassword())} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold">Tạo mật khẩu ngẫu nhiên</button>
                {!draft.adminName && draft.contactPerson && <button type="button" onClick={() => { set("adminName", draft.contactPerson); set("adminEmail", draft.email); }} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold">Dùng thông tin người đại diện</button>}
              </div>
            </div>
          </div>}
        </div>}

        {step === 3 && <div className="space-y-3">
          <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
            <input type="checkbox" checked={draft.createContract} onChange={(event) => set("createContract", event.target.checked)} className="mt-1" />
            <span><b>Ghi nhận hợp đồng dịch vụ ngay</b><span className="block text-xs text-muted-foreground">Có thể bỏ qua và thêm sau ở tab Hợp đồng của hồ sơ đối tác.</span></span>
          </label>
          {draft.createContract && <div className="grid gap-3 md:grid-cols-2">
            {field("contractCode", "Mã hợp đồng", { required: true, placeholder: "HD-2026-001", errorKey: "contract.contractCode" })}
            {field("servicePackage", "Gói dịch vụ", { required: true, placeholder: "Standard / Enterprise" })}
            {field("startDate", "Ngày bắt đầu", { required: true, type: "date" })}
            {field("endDate", "Ngày kết thúc", { required: true, type: "date", errorKey: "contract.endDate" })}
            {field("platformFee", "Phí nền tảng (VND/tháng)", { required: true, type: "number" })}
            <label htmlFor="onboard-feePaymentStatus" className="block text-sm">
              <span className="mb-1 block font-medium">Trạng thái thanh toán phí</span>
              <select id="onboard-feePaymentStatus" value={draft.feePaymentStatus} onChange={(event) => set("feePaymentStatus", event.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2">
                {Object.entries(FEE_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>}
        </div>}

        {step === 4 && <div className="space-y-3">
          <dl className="grid gap-x-6 gap-y-2 rounded-lg border border-border p-3 text-sm md:grid-cols-2">
            {reviewRows.map(([label, value]) => <div key={label} className="flex justify-between gap-3 border-b border-border/40 py-1 last:border-0">
              <dt className="text-muted-foreground">{label}</dt><dd className="text-right font-medium text-foreground">{value || "—"}</dd>
            </div>)}
          </dl>
          <label className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${draft.createAdmin ? "border-border" : "border-border opacity-60"}`}>
            <input type="checkbox" disabled={!draft.createAdmin} checked={draft.activate} onChange={(event) => set("activate", event.target.checked)} className="mt-1" />
            <span><b>Kích hoạt đối tác ngay sau khi tạo</b><span className="block text-xs text-muted-foreground">{draft.createAdmin ? "Bỏ chọn nếu hồ sơ còn chờ thẩm định; đối tác sẽ ở trạng thái Chờ kích hoạt. Bãi xe chỉ được duyệt khi đối tác đã kích hoạt." : "Cần tạo tài khoản quản trị (bước 3) để kích hoạt ngay."}</span></span>
          </label>
          {errors.activate && <p role="alert" className="text-xs text-destructive">{errors.activate}</p>}
        </div>}

        <div className="mt-5 flex items-center justify-between gap-2">
          <button type="button" onClick={() => (step === 0 ? onClose() : setStep(step - 1))} className="inline-flex items-center gap-1 rounded-lg border border-border px-4 py-2 text-sm">
            <ChevronLeft className="h-4 w-4" />{step === 0 ? "Hủy" : "Quay lại"}
          </button>
          {step < STEPS.length - 1
            ? <button type="submit" className="inline-flex items-center gap-1 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Tiếp tục<ChevronRight className="h-4 w-4" /></button>
            : <button type="submit" disabled={busy} className="inline-flex items-center gap-1 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? "Đang tạo…" : draft.activate ? "Tạo và kích hoạt đối tác" : "Tạo đối tác"}</button>}
        </div>
      </form>
    </section>
  );
}
