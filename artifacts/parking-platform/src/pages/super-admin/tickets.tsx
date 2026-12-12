import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Ticket, Car, Search, RefreshCw, X, History, UserRound, MapPin, CalendarDays } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";
import { IssueMonthlyPassForm, MonthlyPassActions } from "@/components/card-pass/PassManagement";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
function useToken() { const { token } = useAuthStore(); return token; }
function notifyCardPassPortalAccessChanged() {
  window.dispatchEvent(new Event("parkos:card-pass-access-changed"));
  try {
    window.localStorage.setItem("parkos:card-pass-access-updated", String(Date.now()));
  } catch {}
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("parkos-card-pass-access");
    channel.postMessage({ type: "portal-access-changed" });
    channel.close();
  }
}

const PORTALS = [
  { role: "super_admin", label: "Super Admin" },
  { role: "partner_admin", label: "Partner Admin" },
  { role: "lot_admin", label: "Site Admin" },
  { role: "staff", label: "Local Operator" },
  { role: "technical_admin", label: "Local Admin & Setup" },
];
type VehicleCardPortalAccess = { role: string; enabled: boolean; updatedAt: string | null };

function VehicleCardPortalSettings({ token }: { token: string | null }) {
  const [access, setAccess] = useState<VehicleCardPortalAccess[]>(
    PORTALS.map(({ role }) => ({ role, enabled: role === "super_admin", updatedAt: null })),
  );
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const saveInProgress = useRef(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    if (!token) { setLoading(false); setLoadError("Phiên đăng nhập đã hết hạn."); return () => { active = false; }; }
    void fetch(`${API}/api/tickets/portal-access`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Không tải được quyền hiển thị module.");
        if (!Array.isArray(body)) throw new Error("Dữ liệu quyền portal không hợp lệ.");
        const byRole = new Map(body.map((row: VehicleCardPortalAccess) => [row.role, row]));
        if (active) setAccess(PORTALS.map(({ role }) => ({
          role,
          enabled: role === "super_admin" || byRole.get(role)?.enabled === true,
          updatedAt: byRole.get(role)?.updatedAt ?? null,
        })));
      })
      .catch((error) => { if (active) setLoadError(error instanceof Error ? error.message : "Không tải được quyền portal."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, reloadKey]);
  const save = async () => {
    if (!token || loading || loadError || saveInProgress.current) return;
    saveInProgress.current = true;
    setBusy(true); setMessage(""); setLoadError("");
    const desired = access;
    let saveStatus = 0;
    try {
      const response = await fetch(`${API}/api/tickets/portal-access`, {
        method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ access }),
      });
      saveStatus = response.status;
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không lưu được cấu hình.");
      if (!Array.isArray(body.access)) throw new Error("Máy chủ chưa trả về phiên bản mới của cấu hình.");
      setAccess(body.access);
      notifyCardPassPortalAccessChanged();
      setMessage("Đã lưu quyền hiển thị module theo portal.");
    } catch (error) {
      const saveError = error instanceof Error ? error.message : "Không lưu được cấu hình.";
      try {
        const response = await fetch(`${API}/api/tickets/portal-access`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        const body = await response.json();
        if (!response.ok || !Array.isArray(body)) throw new Error("Không tải được trạng thái đã lưu.");
        const byRole = new Map(body.map((row: VehicleCardPortalAccess) => [row.role, row]));
        const persisted = PORTALS.map(({ role }) => ({
          role,
          enabled: role === "super_admin" || byRole.get(role)?.enabled === true,
          updatedAt: byRole.get(role)?.updatedAt ?? null,
        }));
        setAccess(persisted);
        if (saveStatus === 409) {
          setMessage(`${saveError} Đã tải lại cấu hình mới nhất; hãy kiểm tra trước khi gửi lại.`);
        } else if (persisted.length === desired.length && desired.every((item) =>
          persisted.some((saved) => saved.role === item.role && saved.enabled === item.enabled))) {
          notifyCardPassPortalAccessChanged();
          setMessage("Phản hồi lưu bị gián đoạn; đã đối chiếu và xác nhận cấu hình đã được lưu.");
        } else setMessage(`${saveError} Đã tải lại cấu hình thực tế từ máy chủ; thay đổi chưa được xác nhận.`);
      } catch {
        setLoadError("Không xác định được kết quả lưu. Hãy đối chiếu lại cấu hình từ máy chủ trước khi thử lưu tiếp.");
        setMessage(saveError);
      }
    }
    finally { saveInProgress.current = false; setBusy(false); }
  };
  return <section className="rounded-2xl border border-border bg-card p-5">
    <h2 className="font-bold">Bật/tắt module theo portal</h2>
    <p className="mt-1 text-xs text-muted-foreground">Super Admin luôn bật mặc định. Tắt portal sẽ ẩn menu và chặn trang Quản lý thẻ xe cho portal đó.</p>
    {loading && <p className="mt-3 text-sm text-muted-foreground" role="status">Đang tải cấu hình quyền portal…</p>}
    {loadError && <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
      <span>{loadError}</span>
      <button type="button" onClick={() => { setLoadError(""); setLoading(true); setReloadKey((value) => value + 1); }} className="font-semibold underline">Thử lại</button>
    </div>}
    <div className="mt-3 divide-y">
      {access.map((item) => <label key={item.role} className="flex items-center justify-between py-2 text-sm">
        <span>{PORTALS.find((portal) => portal.role === item.role)?.label ?? item.role}</span>
        <input type="checkbox" checked={item.enabled} disabled={loading || Boolean(loadError) || busy || item.role === "super_admin"} onChange={(event) => setAccess((rows) => rows.map((row) => row.role === item.role ? { ...row, enabled: event.target.checked } : row))} />
      </label>)}
    </div>
    <div className="mt-3 flex items-center justify-between gap-3">
      <span className="text-xs text-muted-foreground" role="status">{message}</span>
      <div className="flex gap-2">
        <button type="button" onClick={() => { setMessage(""); setLoadError(""); setLoading(true); setReloadKey((value) => value + 1); }} disabled={busy || loading} className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50">Đối chiếu trạng thái</button>
        <button type="button" onClick={() => void save()} disabled={busy || loading || Boolean(loadError)} className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-white disabled:opacity-50">{busy ? "Đang lưu…" : "Lưu cấu hình"}</button>
      </div>
    </div>
  </section>;
}

function passStatus(ticket: any): string {
  if (ticket.effectiveStatus) return ticket.effectiveStatus;
  const status = ticket.membershipStatus ?? ticket.status;
  if (status !== "active") return status;
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const today = `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
  if (ticket.startsAt && String(ticket.startsAt).slice(0, 10) > today) return "scheduled";
  if (ticket.expiresAt && String(ticket.expiresAt).slice(0, 10) < today) return "expired";
  return "active";
}

const MAX_POLICY_VEHICLES = 100000;
const DEFAULT_POLICY_VEHICLES = 1000;
const POLICY_VEHICLE_NAMES: Record<string, string> = { car: "Ô tô", motorbike: "Xe máy", truck: "Xe tải" };
const policyInputClass = "w-full rounded-lg border bg-background px-3 py-2 text-sm font-normal text-foreground";
function PolicyField({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className="block space-y-1 text-xs font-semibold text-muted-foreground">
    <span>{label}</span>
    {children}
    {hint && <span className="block font-normal">{hint}</span>}
  </label>;
}

export function VehicleCardPolicySettings({ token, lots }: { token: string; lots: Array<{ id: number; name: string; city: string }> }) {
  const [policies, setPolicies] = useState<any[]>([]);
  const [form, setForm] = useState({ code: "", name: "", vehicleType: "car", monthlyFee: "0", termMonths: "1", maxVehicles: String(DEFAULT_POLICY_VEHICLES), maxVehiclesPerEmployee: "1", maxVehiclesPerApartment: "1", allowedLotIds: "", allowedZones: "", renewalWindowDays: "30" });
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyPolicyId, setBusyPolicyId] = useState<number | null>(null);
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  const load = async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API}/api/tickets/card-pass/policies`, { headers, cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được chính sách thẻ.");
      setPolicies(body);
    } finally { setLoading(false); }
  };
  useEffect(() => { void load().catch((e) => setError(e.message)); }, [token]);
  const reset = () => { setEditingId(null); setForm({ code: "", name: "", vehicleType: "car", monthlyFee: "0", termMonths: "1", maxVehicles: String(DEFAULT_POLICY_VEHICLES), maxVehiclesPerEmployee: "1", maxVehiclesPerApartment: "1", allowedLotIds: "", allowedZones: "", renewalWindowDays: "30" }); };
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError("");
    const payload = {
      ...form, monthlyFee: Number(form.monthlyFee), termMonths: Number(form.termMonths), maxVehicles: Number(form.maxVehicles),
      maxVehiclesPerEmployee: Number(form.maxVehiclesPerEmployee), maxVehiclesPerApartment: Number(form.maxVehiclesPerApartment),
      renewalWindowDays: Number(form.renewalWindowDays),
      allowedLotIds: form.allowedLotIds.trim() ? form.allowedLotIds.split(",").map((v) => Number(v.trim())) : [],
      allowedZones: form.allowedZones.split(",").map((v) => v.trim()).filter(Boolean), enabled: true,
    };
    try {
      const response = await fetch(`${API}/api/tickets/card-pass/policies${editingId ? `/${editingId}` : ""}`, {
        method: editingId ? "PATCH" : "POST", headers, body: JSON.stringify(payload),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không lưu được chính sách.");
      await load(); reset();
    } catch (e) { setError(e instanceof Error ? e.message : "Không lưu được chính sách."); }
    finally { setSaving(false); }
  };
  const edit = (policy: any) => {
    setEditingId(policy.id);
    setForm({ code: policy.code, name: policy.name, vehicleType: policy.vehicleType, monthlyFee: String(policy.monthlyFee), termMonths: String(policy.termMonths), maxVehicles: String(policy.maxVehicles), maxVehiclesPerEmployee: String(policy.maxVehiclesPerEmployee), maxVehiclesPerApartment: String(policy.maxVehiclesPerApartment), allowedLotIds: policy.allowedLotIds.join(","), allowedZones: policy.allowedZones.join(","), renewalWindowDays: String(policy.renewalWindowDays) });
  };
  const toggle = async (policy: any) => {
    setError(""); setBusyPolicyId(policy.id);
    try {
      const response = await fetch(`${API}/api/tickets/card-pass/policies/${policy.id}`, { method: "PATCH", headers, body: JSON.stringify({ enabled: !policy.enabled }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không đổi được trạng thái.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Không đổi được trạng thái."); }
    finally { setBusyPolicyId(null); }
  };
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  return <section className="rounded-2xl border bg-card p-5 space-y-4">
    <div><h2 className="font-bold">Loại thẻ, chính sách và quyền vào bãi</h2><p className="mt-1 text-xs text-muted-foreground">Quy tắc áp dụng phí, kỳ hạn, hạn mức xe, bãi và khu vực. Để trống danh sách bãi/khu vực nghĩa là áp dụng mọi bãi/khu vực.</p></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <form onSubmit={save} className="grid items-start gap-3 md:grid-cols-3">
      <PolicyField label="Mã chính sách"><input required aria-label="Mã chính sách" placeholder="Ví dụ VT-OTO" value={form.code} onChange={(e) => set("code", e.target.value)} className={policyInputClass} /></PolicyField>
      <PolicyField label="Tên loại thẻ / vé"><input required aria-label="Tên chính sách" placeholder="Ví dụ Vé tháng ô tô" value={form.name} onChange={(e) => set("name", e.target.value)} className={policyInputClass} /></PolicyField>
      <PolicyField label="Loại xe"><select aria-label="Loại xe" value={form.vehicleType} onChange={(e) => set("vehicleType", e.target.value)} className={policyInputClass}><option value="car">Ô tô</option><option value="motorbike">Xe máy</option><option value="truck">Xe tải</option></select></PolicyField>
      <PolicyField label="Phí tháng (VND)"><input required type="number" min="0" aria-label="Phí tháng" value={form.monthlyFee} onChange={(e) => set("monthlyFee", e.target.value)} className={policyInputClass} /></PolicyField>
      <PolicyField label="Số tháng mỗi kỳ"><input required type="number" min="1" max="24" aria-label="Số tháng mỗi kỳ" value={form.termMonths} onChange={(e) => set("termMonths", e.target.value)} className={policyInputClass} /></PolicyField>
      <PolicyField label="Số vé tối đa đang hiệu lực" hint="Tổng suất của chính sách trên mọi bãi được phép"><input required type="number" min="1" max={MAX_POLICY_VEHICLES} aria-label="Hạn mức xe" value={form.maxVehicles} onChange={(e) => set("maxVehicles", e.target.value)} className={policyInputClass} /></PolicyField>
      <PolicyField label="Xe tối đa mỗi nhân viên"><input required type="number" min="1" max="100" aria-label="Hạn mức xe mỗi nhân viên" value={form.maxVehiclesPerEmployee} onChange={(e) => set("maxVehiclesPerEmployee", e.target.value)} className={policyInputClass} /></PolicyField>
      <PolicyField label="Xe tối đa mỗi căn hộ"><input required type="number" min="1" max="100" aria-label="Hạn mức xe mỗi căn hộ" value={form.maxVehiclesPerApartment} onChange={(e) => set("maxVehiclesPerApartment", e.target.value)} className={policyInputClass} /></PolicyField>
      <PolicyField label="Bãi được phép" hint="Giữ Ctrl/Cmd để chọn nhiều bãi · để trống nghĩa là mọi bãi">
        <select multiple aria-label="Bãi được phép" value={form.allowedLotIds ? form.allowedLotIds.split(",").filter(Boolean) : []}
          onChange={(e) => set("allowedLotIds", Array.from(e.target.selectedOptions, (option) => option.value).join(","))}
          className={`${policyInputClass} min-h-24`}>
          {lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}{lot.city ? ` · ${lot.city}` : ""} · ID {lot.id}</option>)}
        </select>
      </PolicyField>
      <PolicyField label="Khu vực được phép" hint="Cách nhau bằng dấu phẩy · để trống nghĩa là mọi khu"><input aria-label="Khu vực được phép" placeholder="Ví dụ A,B" value={form.allowedZones} onChange={(e) => set("allowedZones", e.target.value)} className={policyInputClass} /></PolicyField>
      <PolicyField label="Cho gia hạn sớm trước (ngày)"><input required type="number" min="0" max="365" aria-label="Số ngày được gia hạn sớm" value={form.renewalWindowDays} onChange={(e) => set("renewalWindowDays", e.target.value)} className={policyInputClass} /></PolicyField>
      <div className="md:col-span-3 flex gap-2"><button disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">{saving ? "Đang lưu…" : editingId ? "Lưu chỉnh sửa" : "Tạo chính sách"}</button>{editingId && <button type="button" onClick={reset} className="rounded-lg border px-4 py-2 text-sm">Hủy sửa</button>}</div>
    </form>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-2">Mã / Loại thẻ</th><th>Phương tiện</th><th>Phí / kỳ hạn</th><th>Hạn mức / phạm vi</th><th>Trạng thái</th><th></th></tr></thead><tbody>
      {policies.map((policy) => <tr key={policy.id} className="border-b last:border-0"><td className="py-3 font-medium">{policy.code} · {policy.name}</td><td>{POLICY_VEHICLE_NAMES[policy.vehicleType] ?? policy.vehicleType}</td><td>{Number(policy.monthlyFee).toLocaleString("vi-VN")}₫ · {policy.termMonths} tháng</td><td>{policy.maxVehicles.toLocaleString("vi-VN")} vé tối đa · {policy.maxVehiclesPerEmployee} / nhân viên · {policy.maxVehiclesPerApartment} / căn hộ · {policy.allowedLotIds.length ? `${policy.allowedLotIds.length} bãi` : "mọi bãi"} · {policy.allowedZones.length ? policy.allowedZones.join(", ") : "mọi khu"}</td><td>{policy.enabled ? "Đang bật" : "Đã tắt"}</td><td className="space-x-2 whitespace-nowrap"><button onClick={() => edit(policy)} disabled={loading || saving || busyPolicyId !== null} className="text-primary disabled:opacity-50">Sửa</button><button onClick={() => void toggle(policy)} disabled={loading || saving || busyPolicyId !== null} className="text-primary disabled:opacity-50">{busyPolicyId === policy.id ? "Đang lưu…" : policy.enabled ? "Tắt" : "Bật"}</button></td></tr>)}
      {loading && <tr><td colSpan={6} className="py-5 text-center text-muted-foreground">Đang tải chính sách…</td></tr>}
      {!loading && policies.length === 0 && <tr><td colSpan={6} className="py-5 text-center text-muted-foreground">Chưa có chính sách. Tạo chính sách đầu tiên để bãi có thể cấp thẻ theo quy tắc chuẩn.</td></tr>}
    </tbody></table></div>
  </section>;
}

type SensitiveAccessAccount = {
  id: number;
  name: string;
  email: string;
  status: string;
  ownerData: boolean;
  paymentData: boolean;
  updatedAt: string | null;
};

type SensitiveAccessAudit = {
  id: number;
  actor: { id: number; name: string; email: string } | null;
  affectedAccount: { id: number; name: string; email: string } | null;
  changes: Array<{ field: "ownerData" | "paymentData"; before: boolean; after: boolean }>;
  createdAt: string;
};
function SensitiveDataAccessSettings({ token, onSaved }: {
  token: string | null;
  onSaved: (permissions: Pick<SensitiveAccessAccount, "ownerData" | "paymentData">) => void;
}) {
  const [accounts, setAccounts] = useState<SensitiveAccessAccount[]>([]);
  const [history, setHistory] = useState<SensitiveAccessAudit[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [historyReloadKey, setHistoryReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    if (!token) {
      setLoading(false);
      setLoadError("Phiên đăng nhập đã hết hạn.");
      return () => { active = false; };
    }
    void fetch(`${API}/api/tickets/sensitive-access`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không tải được danh sách quyền dữ liệu nhạy cảm.");
      if (!Array.isArray(body)) throw new Error("Danh sách tài khoản không hợp lệ.");
      if (active) setAccounts(body);
    }).catch((error) => {
      if (active) setLoadError(error instanceof Error ? error.message : "Không tải được danh sách quyền.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, reloadKey]);

  useEffect(() => {
    let active = true;
    setHistoryLoading(true);
    setHistoryError("");
    if (!token) {
      setHistoryLoading(false);
      setHistoryError("Phiên đăng nhập đã hết hạn.");
      return () => { active = false; };
    }
    void fetch(`${API}/api/tickets/sensitive-access/history`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không tải được lịch sử quyền dữ liệu nhạy cảm.");
      if (!Array.isArray(body)) throw new Error("Lịch sử quyền dữ liệu nhạy cảm không hợp lệ.");
      if (active) setHistory(body);
    }).catch((error) => {
      if (active) setHistoryError(error instanceof Error ? error.message : "Không tải được lịch sử quyền.");
    }).finally(() => { if (active) setHistoryLoading(false); });
    return () => { active = false; };
  }, [token, historyReloadKey]);

  const updateAccount = (id: number, field: "ownerData" | "paymentData", enabled: boolean) => {
    setAccounts((current) => current.map((account) => account.id === id ? { ...account, [field]: enabled } : account));
  };

  const save = async (account: SensitiveAccessAccount) => {
    if (!token || loading || loadError) return;
    setBusyUserId(account.id);
    setMessage("");
    let saveStatus = 0;
    try {
      const response = await fetch(`${API}/api/tickets/sensitive-access/${account.id}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerData: account.ownerData,
          paymentData: account.paymentData,
          expectedUpdatedAt: account.updatedAt,
        }),
      });
      saveStatus = response.status;
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không lưu được quyền truy cập.");
      setMessage(`Đã lưu quyền cho ${account.name}.`);
      setHistoryReloadKey((value) => value + 1);
      onSaved({ ownerData: account.ownerData, paymentData: account.paymentData });
    } catch (error) {
      const saveError = error instanceof Error ? error.message : "Không lưu được quyền truy cập.";
      const isConflict = saveStatus === 409;
      try {
        const response = await fetch(`${API}/api/tickets/sensitive-access`, {
          headers: { Authorization: `Bearer ${token}`, "Cache-Control": "no-cache" }, cache: "no-store",
        });
        const body = await response.json();
        if (!response.ok || !Array.isArray(body)) {
          throw new Error("Không tải được trạng thái quyền từ máy chủ.");
        }
        const persisted = body as SensitiveAccessAccount[];
        const actual = persisted.find((item) => item.id === account.id);
        if (!actual || typeof actual.ownerData !== "boolean" || typeof actual.paymentData !== "boolean") {
          throw new Error("Máy chủ không trả về đầy đủ quyền của tài khoản.");
        }
        setAccounts(persisted);
        if (isConflict) {
          setMessage(`${saveError} Đã tải lại quyền mới nhất; hãy kiểm tra và gửi lại nếu cần.`);
        } else if (actual.ownerData === account.ownerData && actual.paymentData === account.paymentData) {
          setMessage(`Phản hồi lưu bị gián đoạn; đã đối chiếu và xác nhận quyền của ${account.name} đã được lưu.`);
          setHistoryReloadKey((value) => value + 1);
          onSaved({ ownerData: actual.ownerData, paymentData: actual.paymentData });
        } else {
          setMessage(`${saveError} Đã tải lại quyền đang lưu trên máy chủ; hãy kiểm tra trước khi gửi thay đổi mới.`);
        }
      } catch {
        setLoadError("Không xác định được kết quả lưu và không thể đối chiếu quyền từ máy chủ. Các điều khiển đã khóa; hãy tải lại trước khi tiếp tục.");
        setMessage("");
      }
    } finally {
      setBusyUserId(null);
    }
  };

  return <section className="rounded-2xl border border-border bg-card p-5">
    <h2 className="font-bold">Quyền xem dữ liệu nhạy cảm</h2>
    <p className="mt-1 text-xs text-muted-foreground">Cấp riêng theo từng tài khoản Super Admin. Quyền này chỉ mở xem, không cấp quyền sửa thẻ.</p>
    {loading && <p className="mt-3 text-sm text-muted-foreground" role="status">Đang tải tài khoản…</p>}
    {loadError && <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
      <span>{loadError}</span>
      <button type="button" onClick={() => { setLoadError(""); setLoading(true); setReloadKey((value) => value + 1); }} className="font-semibold underline">Thử lại</button>
    </div>}
    {!loading && !loadError && accounts.length === 0 && <p className="mt-3 text-sm text-muted-foreground">Không có tài khoản Super Admin.</p>}
    <div className="mt-3 divide-y">
      {accounts.map((account) => <div key={account.id} className="grid gap-3 py-3 md:grid-cols-[minmax(180px,1fr)_auto_auto_auto] md:items-center">
        <div>
          <p className="text-sm font-semibold" data-testid={`text-sensitive-account-${account.id}`}>{account.name}</p>
          <p className="text-xs text-muted-foreground">{account.email} · {account.status === "active" ? "Đang hoạt động" : account.status}</p>
        </div>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" data-testid={`owner-data-access-${account.id}`} checked={account.ownerData} disabled={loading || Boolean(loadError) || busyUserId !== null} onChange={(event) => updateAccount(account.id, "ownerData", event.target.checked)} />
          Tên và điện thoại chủ xe
        </label>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" data-testid={`payment-data-access-${account.id}`} checked={account.paymentData} disabled={loading || Boolean(loadError) || busyUserId !== null} onChange={(event) => updateAccount(account.id, "paymentData", event.target.checked)} />
          Phí và trạng thái thanh toán
        </label>
        <button type="button" data-testid={`save-sensitive-access-${account.id}`} onClick={() => void save(account)} disabled={loading || Boolean(loadError) || busyUserId !== null} className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50">
          {busyUserId === account.id ? "Đang lưu…" : "Lưu quyền"}
        </button>
      </div>)}
    </div>
    {message && <p className="mt-2 text-xs text-muted-foreground" role="status">{message}</p>}
    <div className="border-t pt-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold">Lịch sử thay đổi quyền</h3>
          <p className="mt-1 text-xs text-muted-foreground">Các thay đổi đã được lưu thành công, mới nhất trước.</p>
        </div>
        {historyError && <button type="button" onClick={() => setHistoryReloadKey((value) => value + 1)} className="text-xs font-semibold text-primary underline">Thử tải lại</button>}
      </div>
      {historyLoading && <p className="mt-3 text-sm text-muted-foreground" role="status">Đang tải lịch sử…</p>}
      {historyError && <p className="mt-3 text-sm text-destructive" role="alert">{historyError}</p>}
      {!historyLoading && !historyError && history.length === 0 && <p className="mt-3 text-sm text-muted-foreground">Chưa có thay đổi quyền nào được ghi nhận.</p>}
      {!historyLoading && !historyError && history.length > 0 && <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[680px] text-left text-xs">
          <thead><tr className="border-b text-muted-foreground">
            <th className="py-2 pr-4 font-medium">Thời gian</th>
            <th className="py-2 pr-4 font-medium">Người thực hiện</th>
            <th className="py-2 pr-4 font-medium">Tài khoản được đổi</th>
            <th className="py-2 font-medium">Quyền đã thay đổi</th>
          </tr></thead>
          <tbody>{history.map((entry) => <tr key={entry.id} className="border-b last:border-0 align-top">
            <td className="py-3 pr-4 whitespace-nowrap">{new Date(entry.createdAt).toLocaleString("vi-VN")}</td>
            <td className="py-3 pr-4">{entry.actor ? <><span className="font-semibold">{entry.actor.name}</span><span className="block text-muted-foreground">{entry.actor.email}</span></> : "Tài khoản không còn tồn tại"}</td>
            <td className="py-3 pr-4">{entry.affectedAccount ? <><span className="font-semibold">{entry.affectedAccount.name}</span><span className="block text-muted-foreground">{entry.affectedAccount.email}</span></> : "Tài khoản không còn tồn tại"}</td>
            <td className="py-3">{entry.changes.map((change) => {
              const permission = change.field === "ownerData" ? "Tên và điện thoại chủ xe" : "Phí và trạng thái thanh toán";
              return <span key={change.field} className="block">{change.after ? "Cấp quyền" : "Thu hồi quyền"}: {permission}</span>;
            })}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </div>
  </section>;
}

export default function TicketsPage() {
  const token = useToken();
  const role = useAuthStore((state) => state.user?.role);
  const [tickets, setTickets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterLot, setFilterLot] = useState("all");
  const [filterPartner, setFilterPartner] = useState("all");
  const [filterVehicleType, setFilterVehicleType] = useState("all");
  const [filterPaymentStatus, setFilterPaymentStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [networkRegistry, setNetworkRegistry] = useState<any>(null);
  const [sensitiveAccess, setSensitiveAccess] = useState({ ownerData: false, paymentData: false });
  const [accessRefreshKey, setAccessRefreshKey] = useState(0);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [selectedTicket, setSelectedTicket] = useState<any>(null);
  const [historyRows, setHistoryRows] = useState<Array<{ id: number; action: string; actorUserId: number | null; createdAt: string; details: Record<string, unknown> }>>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [notice, setNotice] = useState("");

  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

  useEffect(() => {
    if (!selectedTicket || !token) {
      setHistoryRows([]);
      setHistoryError("");
      setHistoryLoading(false);
      return;
    }
    let active = true;
    setHistoryLoading(true);
    setHistoryRows([]);
    setHistoryError("");
    void fetch(`${API}/api/tickets/${selectedTicket.id}/monthly-history`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không tải được lịch sử thẻ.");
      if (!Array.isArray(body)) throw new Error("Dữ liệu lịch sử thẻ không hợp lệ.");
      if (active) setHistoryRows(body);
    }).catch((error) => {
      if (active) setHistoryError(error instanceof Error ? error.message : "Không tải được lịch sử thẻ.");
    }).finally(() => { if (active) setHistoryLoading(false); });
    return () => { active = false; };
  }, [selectedTicket?.id, token]);

  const load = async (silent = false) => {
    if (!silent) setLoading(true); else setRefreshing(true);
    setSelectedTicket(null);
    setLoadError("");
    try {
      if (role === "super_admin") {
        const params = new URLSearchParams({
          page: String(page),
          pageSize: "25",
          q: debouncedSearch,
          status: filterStatus,
          lotId: filterLot,
          partnerId: filterPartner,
          vehicleType: filterVehicleType,
          paymentStatus: filterPaymentStatus,
        });
        const response = await fetch(`${API}/api/tickets/monthly/network?${params}`, { headers, cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Không tải được sổ thẻ toàn mạng lưới.");
        if (!Array.isArray(body.items) || !body.summary || !Array.isArray(body.lots) || !Array.isArray(body.partners)) {
          throw new Error("Dữ liệu sổ thẻ toàn mạng lưới không hợp lệ.");
        }
        if (!body.sensitiveAccess || typeof body.sensitiveAccess.ownerData !== "boolean" || typeof body.sensitiveAccess.paymentData !== "boolean") {
          throw new Error("Dữ liệu quyền xem thông tin nhạy cảm không hợp lệ.");
        }
        setNetworkRegistry(body);
        setSensitiveAccess(body.sensitiveAccess);
        setTickets(body.items);
        setSelectedTicket(null);
        setHasLoaded(true);
        return;
      }
      const response = await fetch(`${API}/api/tickets?limit=500`, { headers, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không tải được danh sách vé.");
      if (!Array.isArray(body)) throw new Error("Dữ liệu danh sách vé không đúng định dạng.");
      setTickets(body);
      setNetworkRegistry(null);
      setSensitiveAccess({ ownerData: true, paymentData: true });
      setSelectedTicket(null);
      setHasLoaded(true);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Không tải được danh sách vé.");
      if (role === "super_admin") {
        if (filterPaymentStatus !== "all") setFilterPaymentStatus("all");
        setTickets([]);
        setNetworkRegistry(null);
        setSensitiveAccess({ ownerData: false, paymentData: false });
        setSelectedTicket(null);
      }
    } finally { setLoading(false); setRefreshing(false); }
  };

  useEffect(() => { void load(hasLoaded); }, [role, token, page, debouncedSearch, filterStatus, filterLot, filterPartner, filterVehicleType, filterPaymentStatus, accessRefreshKey]);
  useEffect(() => {
    const timer = window.setTimeout(() => { setPage(1); setDebouncedSearch(search.trim()); }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const monthlyPasses = tickets.filter((ticket) => ticket.ticketType === "monthly" && ticket.membershipStatus !== null);
  const filtered = role === "super_admin" ? monthlyPasses : monthlyPasses
    .filter(t => filterStatus === "all" || passStatus(t) === filterStatus)
    .filter(t => filterLot === "all" || String(t.lotId) === filterLot)
    .filter(t => !search || [t.plateNumber, t.ticketNumber, t.cardNumber, t.rfid].some((value) => String(value ?? "").toUpperCase().includes(search.toUpperCase())));
  const lotOptions: Array<[string, string | null]> = role === "super_admin" && networkRegistry
    ? networkRegistry.lots.map((lot: { id: number; name: string; city: string }) => [String(lot.id), `${lot.name} · ${lot.city}`] as [string, string])
    : [...new Map<string, string | null>(monthlyPasses.map((ticket) => [String(ticket.lotId), ticket.lotName] as [string, string | null])).entries()];
  const partnerOptions = role === "super_admin" && networkRegistry ? networkRegistry.partners as Array<{ id: number; name: string }> : [];
  const metrics = role === "super_admin" ? networkRegistry?.summary : {
    total: monthlyPasses.length,
    active: monthlyPasses.filter((pass) => passStatus(pass) === "active").length,
    scheduled: monthlyPasses.filter((pass) => passStatus(pass) === "scheduled").length,
    suspended: monthlyPasses.filter((pass) => passStatus(pass) === "suspended").length,
    expired: monthlyPasses.filter((pass) => passStatus(pass) === "expired").length,
    paymentPending: monthlyPasses.filter((pass) => pass.paymentStatus === "pending").length,
    expiringSoon: 0,
  };
  const pageIntro = role === "super_admin"
    ? { eyebrow: "CARD & PASS · QUẢN TRỊ TOÀN MẠNG LƯỚI", title: "Vé tháng & thuê bao", detail: "Cấp mới, gia hạn, tạm khóa, hủy vé tháng, ghi nhận thanh toán và đổi thẻ cho xe tại mọi bãi. Bấm vào một vé để mở hồ sơ và thao tác." }
    : { eyebrow: "CARD & PASS · PHẠM VI ĐỐI TÁC", title: "Vé tháng tại các bãi được giao", detail: "Chỉ xem hồ sơ vé tháng thuộc đối tác và các bãi đã được phân quyền." };

  if (loading) return <div className="flex items-center justify-center h-64"><div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" /></div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.15em] text-emerald-700">{pageIntro.eyebrow}</p>
          <h1 className="mt-1 text-2xl font-black text-foreground flex items-center gap-2"><Ticket className="w-6 h-6 text-primary" />{pageIntro.title}</h1>
          <p className="text-sm text-muted-foreground mt-1">{pageIntro.detail}</p>
        </div>
        <button onClick={() => load(true)} disabled={refreshing} className="flex items-center gap-2 px-3 py-2 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground text-sm transition-all">
          <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />Làm Mới
        </button>
      </div>

      {role === "super_admin" && token && <IssueMonthlyPassForm token={token} onIssued={(message) => { setNotice(message); void load(true); }} />}
      {notice && <div role="status" className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900"><span>{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="Ẩn thông báo"><X className="h-4 w-4" /></button></div>}
      {loadError && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{loadError}</div>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" data-testid="card-pass-network-summary">
        {[
          ["Tổng vé tháng", metrics?.total ?? monthlyPasses.length],
          ["Đang hiệu lực", metrics?.active ?? 0],
          ["Sắp hết hạn · 7 ngày", metrics?.expiringSoon ?? 0],
          ...((role !== "super_admin" || sensitiveAccess.paymentData) ? [["Chờ thanh toán", metrics?.paymentPending ?? 0] as [string, number]] : []),
          ["Hết hạn / tạm khóa", (metrics?.expired ?? 0) + (metrics?.suspended ?? 0)],
        ].map(([label, value]) => <div key={label} className="rounded-xl border bg-card p-4">
          <p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p>
        </div>)}
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Biển số, mã vé, mã thẻ hoặc RFID…" className="w-full bg-secondary border border-border rounded-xl pl-9 pr-4 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50" />
        </div>
        {role === "super_admin" && <select value={filterPartner} onChange={(event) => { setFilterPartner(event.target.value); setFilterLot("all"); setPage(1); }} aria-label="Lọc theo đối tác" className="rounded-xl border border-border bg-secondary px-3 py-2 text-sm">
          <option value="all">Tất cả đối tác</option>
          {partnerOptions.map((partner) => <option key={partner.id} value={partner.id}>{partner.name}</option>)}
        </select>}
        <select value={filterLot} onChange={(event) => { setFilterLot(event.target.value); setPage(1); }} aria-label="Lọc theo bãi xe" className="rounded-xl border border-border bg-secondary px-3 py-2 text-sm">
          <option value="all">Tất cả bãi được cấp</option>
          {lotOptions.map(([id, name]) => <option key={id} value={id}>{name || `Bãi ${id}`}</option>)}
        </select>
        {role === "super_admin" && <select value={filterVehicleType} onChange={(event) => { setFilterVehicleType(event.target.value); setPage(1); }} aria-label="Lọc theo loại xe" className="rounded-xl border border-border bg-secondary px-3 py-2 text-sm">
          <option value="all">Mọi loại xe</option><option value="motorbike">Xe máy</option><option value="car">Ô tô</option><option value="truck">Xe tải</option>
        </select>}
        {role === "super_admin" && sensitiveAccess.paymentData && <select value={filterPaymentStatus} onChange={(event) => { setFilterPaymentStatus(event.target.value); setPage(1); }} aria-label="Lọc theo thanh toán" className="rounded-xl border border-border bg-secondary px-3 py-2 text-sm">
          <option value="all">Mọi trạng thái phí</option><option value="pending">Chờ thanh toán</option><option value="paid">Đã thanh toán</option><option value="failed">Thanh toán lỗi</option><option value="refunded">Đã hoàn tiền</option>
        </select>}
        <select value={filterStatus} onChange={(event) => { setFilterStatus(event.target.value); setPage(1); }} aria-label="Lọc theo trạng thái thẻ" className="rounded-xl border border-border bg-secondary px-3 py-2 text-sm">
          <option value="all">Mọi trạng thái thẻ</option><option value="active">Còn hiệu lực</option><option value="scheduled">Chờ hiệu lực</option><option value="suspended">Tạm khóa</option><option value="expired">Hết hạn</option><option value="revoked">Thu hồi</option><option value="cancelled">Đã hủy</option>
        </select>
      </div>

      {/* Parking pass registry */}
      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        <div className="hidden sm:grid grid-cols-6 gap-4 px-5 py-3 border-b border-border bg-secondary/30 text-xs font-bold text-muted-foreground uppercase tracking-wider">
          <div>Mã vé tháng</div>
          <div>Phương tiện</div>
          <div>Phạm vi bãi</div>
          <div>Thời hạn</div>
          <div>Credential đang liên kết</div>
          <div>Trạng thái</div>
        </div>
        <div className="divide-y divide-border max-h-[50vh] overflow-y-auto">
          <AnimatePresence>
            {filtered.map((t, idx) => {
              const currentStatus = t.ticketType === "monthly" ? passStatus(t) : t.status;
              const statusText: Record<string, string> = {
                active: "Còn hiệu lực", scheduled: "Chờ hiệu lực", suspended: "Tạm khóa",
                expired: "Hết hạn", cancelled: "Đã hủy", revoked: "Đã thu hồi",
              };
              return (
                <motion.div key={t.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: idx * 0.02 }}
                  onClick={() => setSelectedTicket(selectedTicket?.id === t.id ? null : t)}
                  onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedTicket(selectedTicket?.id === t.id ? null : t); } }}
                  role="button" tabIndex={0} aria-expanded={selectedTicket?.id === t.id}
                  className={`grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3.5 sm:grid-cols-6 sm:gap-4 sm:px-5 hover:bg-secondary/20 transition-all cursor-pointer ${selectedTicket?.id === t.id ? "bg-primary/5" : ""}`}>
                  <div>
                    <div className="font-mono text-xs text-primary font-bold">{t.ticketNumber}</div>
                    <div className="mt-1 text-[10px] font-bold text-purple-700">VÉ THÁNG</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className={`w-6 h-6 rounded-lg flex items-center justify-center ${t.vehicleType === "motorbike" ? "bg-amber-500/20" : "bg-primary/10"}`}>
                      <Car className={`w-3 h-3 ${t.vehicleType === "motorbike" ? "text-amber-400" : "text-primary"}`} />
                    </div>
                    <span className="font-bold text-foreground text-xs">{t.plateNumber}</span>
                  </div>
                  <div>
                    <div className="text-xs text-foreground truncate">{t.lotName}</div>
                    <div className="text-[10px] text-muted-foreground">{t.partnerName}</div>
                  </div>
                  <div>
                    <div className="text-xs text-foreground">{t.startsAt || "—"}</div>
                    <div className="text-[10px] text-muted-foreground">đến {t.expiresAt || "—"}</div>
                  </div>
                  <div className="text-xs">
                    <div>Thẻ: {t.cardNumber || "—"}</div>
                    <div className="mt-1 text-[10px] text-muted-foreground">RFID: {t.rfid || "—"}</div>
                  </div>
                  <div>
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${currentStatus === "active" ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/20" : "bg-secondary text-muted-foreground border-border"}`}>
                      {statusText[currentStatus] ?? currentStatus}
                    </span>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
          {filtered.length === 0 && (
            <div className="text-center py-12 text-muted-foreground text-sm">
              <Ticket className="w-10 h-10 mx-auto mb-2 opacity-20" />Không tìm thấy vé tháng phù hợp với bộ lọc.
            </div>
          )}
        </div>
        {role === "super_admin" && networkRegistry && <footer className="flex flex-wrap items-center justify-between gap-3 border-t p-3 text-xs text-muted-foreground">
          <span>{refreshing ? "Đang cập nhật…" : `${networkRegistry.total} hồ sơ · Trang ${networkRegistry.page}/${Math.max(1, networkRegistry.pageCount)}`}</span>
          <div className="flex gap-2">
            <button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1 || refreshing} className="rounded-lg border px-3 py-1.5 disabled:opacity-40">Trang trước</button>
            <button type="button" onClick={() => setPage((current) => current + 1)} disabled={page >= networkRegistry.pageCount || refreshing} className="rounded-lg border px-3 py-1.5 disabled:opacity-40">Trang sau</button>
          </div>
        </footer>}
      </div>
      {selectedTicket && <section className="overflow-hidden rounded-2xl border border-primary/20 bg-card shadow-sm" aria-label={`Hồ sơ vé tháng ${selectedTicket.ticketNumber}`}>
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-primary/5 px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">{role === "super_admin" ? "Hồ sơ Card & Pass · Quản trị toàn mạng lưới" : "Hồ sơ Card & Pass · Phạm vi đối tác"}</p>
            <h2 className="mt-1 text-lg font-bold">{selectedTicket.ticketNumber} · {selectedTicket.plateNumber}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{role === "super_admin" ? "Super Admin có thể gia hạn, khóa, hủy vé, ghi nhận thanh toán và đổi thẻ; mọi thao tác được ghi vào lịch sử." : "Chỉ hiển thị hồ sơ và lịch sử thuộc các bãi xe trong phạm vi đối tác được cấp quyền."}</p>
          </div>
          <button type="button" onClick={() => setSelectedTicket(null)} aria-label="Đóng hồ sơ" className="rounded-lg border p-2 text-muted-foreground hover:bg-background"><X className="h-4 w-4" /></button>
        </header>
        <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.9fr)]">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-4 sm:col-span-2">
              <div className="flex items-center gap-2 text-sm font-semibold"><UserRound className="h-4 w-4 text-primary" />Chủ xe và phương tiện</div>
              <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="text-xs text-muted-foreground">Chủ xe</dt><dd className="mt-1 font-medium">{role === "super_admin" && !sensitiveAccess.ownerData ? "Không được cấp quyền xem" : selectedTicket.ownerName || "Chưa có thông tin"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Điện thoại</dt><dd className="mt-1 font-medium">{role === "super_admin" && !sensitiveAccess.ownerData ? "Không được cấp quyền xem" : selectedTicket.ownerPhone || "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Loại xe</dt><dd className="mt-1 font-medium">{({ car: "Ô tô", motorbike: "Xe máy", truck: "Xe tải" } as Record<string, string>)[selectedTicket.vehicleType] ?? selectedTicket.vehicleType ?? "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Khu vực</dt><dd className="mt-1 font-medium">{selectedTicket.zone || "—"}</dd></div>
              </dl>
            </div>
            <div className="rounded-xl border p-4">
              <div className="flex items-center gap-2 text-sm font-semibold"><MapPin className="h-4 w-4 text-primary" />Phạm vi</div>
              <p className="mt-3 text-sm font-medium">{selectedTicket.lotName || `Bãi #${selectedTicket.lotId}`}</p>
              <p className="mt-1 text-xs text-muted-foreground">{selectedTicket.partnerName || `Đối tác #${selectedTicket.partnerId}`}</p>
            </div>
            <div className="rounded-xl border p-4">
              <div className="flex items-center gap-2 text-sm font-semibold"><CalendarDays className="h-4 w-4 text-primary" />Thời hạn và phí</div>
              <p className="mt-3 text-sm">{selectedTicket.startsAt || "—"} – {selectedTicket.expiresAt || "—"}</p>
              <p className="mt-1 text-xs text-muted-foreground">Phí tháng: {role === "super_admin" && !sensitiveAccess.paymentData ? "Không được cấp quyền xem" : selectedTicket.monthlyFee == null ? "—" : `${new Intl.NumberFormat("vi-VN").format(Number(selectedTicket.monthlyFee))} ₫`}</p>
            </div>
            <div className="rounded-xl border p-4 sm:col-span-2">
              <p className="text-sm font-semibold">Credential và trạng thái</p>
              <dl className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
                <div><dt className="text-muted-foreground">Mã thẻ</dt><dd className="mt-1 font-mono">{selectedTicket.cardNumber || "—"}</dd></div>
                <div><dt className="text-muted-foreground">RFID</dt><dd className="mt-1 font-mono">{selectedTicket.rfid || "—"}</dd></div>
                <div><dt className="text-muted-foreground">Trạng thái vé</dt><dd className="mt-1 font-semibold">{({ active: "Đang hoạt động", suspended: "Tạm khóa", cancelled: "Đã hủy" } as Record<string, string>)[selectedTicket.membershipStatus] ?? selectedTicket.membershipStatus ?? "—"}</dd></div>
                <div><dt className="text-muted-foreground">Thanh toán</dt><dd className="mt-1 font-semibold">{role === "super_admin" && !sensitiveAccess.paymentData ? "Không được cấp quyền xem" : ({ paid: "Đã thanh toán", pending: "Chờ thanh toán", failed: "Thanh toán lỗi", refunded: "Đã hoàn tiền" } as Record<string, string>)[selectedTicket.paymentStatus] ?? selectedTicket.paymentStatus ?? "—"}</dd></div>
              </dl>
            </div>
            {role === "super_admin" && token && <div className="rounded-xl border p-4 sm:col-span-2">
              <p className="mb-3 text-sm font-semibold">Thao tác vé tháng</p>
              <MonthlyPassActions token={token} pass={selectedTicket} canSeePayment={sensitiveAccess.paymentData} cardStockPath="/vehicle-cards"
                onChanged={(message) => { setNotice(message); void load(true); }} />
            </div>}
          </div>
          <div className="rounded-xl border p-4">
            <div className="flex items-center gap-2 text-sm font-semibold"><History className="h-4 w-4 text-primary" />Lịch sử thay đổi</div>
            {historyLoading ? <p className="mt-4 text-sm text-muted-foreground" role="status">Đang tải lịch sử…</p>
              : historyError ? <p className="mt-4 text-sm text-destructive" role="alert">{historyError}</p>
                : historyRows.length === 0 ? <p className="mt-4 text-sm text-muted-foreground">Chưa có sự kiện thay đổi được ghi nhận.</p>
                  : <ol className="mt-4 max-h-80 space-y-3 overflow-y-auto">
                    {[...historyRows].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).map((entry) => (
                      <li key={entry.id} className="border-l-2 border-primary/30 pl-3">
                        <p className="text-sm font-semibold">{({
                          issued: "Cấp vé",
                          details_changed: "Sửa thông tin",
                          renewed: "Gia hạn",
                          status_changed: "Đổi trạng thái",
                          card_assigned: "Gán thẻ",
                          card_unassigned: "Gỡ thẻ",
                          payment_recorded: "Ghi nhận thanh toán",
                          owner_data_viewed: "Xem dữ liệu chủ xe",
                          payment_data_viewed: "Xem thông tin thanh toán",
                        } as Record<string, string>)[entry.action] ?? entry.action}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{new Date(entry.createdAt).toLocaleString("vi-VN")} · Người dùng #{entry.actorUserId ?? "—"}</p>
                        {Boolean(entry.details.previousStatus) && <p className="mt-1 text-xs">Trạng thái: {String(entry.details.previousStatus)} → {String(entry.details.status ?? "—")}</p>}
                        {Array.isArray(entry.details.changedFields) && <p className="mt-1 text-xs text-muted-foreground">Trường thay đổi: {entry.details.changedFields.join(", ") || "—"}</p>}
                      </li>
                    ))}
                  </ol>}
          </div>
        </div>
      </section>}
      {role === "super_admin" && <details className="rounded-2xl border bg-card p-5" data-testid="card-pass-settings">
        <summary className="cursor-pointer font-bold">Cài đặt module Card & Pass và quyền xem dữ liệu nhạy cảm</summary>
        <p className="mt-1 text-xs text-muted-foreground">Bật/tắt module cho từng portal và cấp quyền xem tên, điện thoại chủ xe, phí và thanh toán cho từng tài khoản Super Admin.</p>
        <div className="mt-4 space-y-4">
          <VehicleCardPortalSettings token={token} />
          <SensitiveDataAccessSettings token={token} onSaved={(permissions) => {
            setSensitiveAccess(permissions);
            if (!permissions.paymentData) setFilterPaymentStatus("all");
          }} />
        </div>
      </details>}
    </div>
  );
}
