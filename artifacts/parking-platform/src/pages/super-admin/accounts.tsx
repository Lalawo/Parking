import { useEffect, useMemo, useState, type FormEvent } from "react";
import { notifyAccountScopeChanged, useAuthStore } from "@/store/auth-store";
import {
  AlertTriangle, Building2, Check, CheckCircle, ChevronLeft, ChevronRight, Copy,
  KeyRound, Lock, MapPinned, Monitor, Plus, RefreshCw, Search, Shield, Unlock, UserRound, X,
} from "lucide-react";
import { askText } from "@/components/prompt-dialog";

type EditableRole = "super_admin" | "partner_admin" | "lot_admin" | "staff" | "technical_admin" | "support_noc";
/** Customer accounts sign up themselves; they are listed here for login control but edited in Customer Management. */
type CustomerRole = "individual_customer" | "business_customer_admin";
type AccountRole = EditableRole | CustomerRole;
type AccountStatus = "active" | "inactive" | "suspended";

interface Account {
  id: number;
  name: string;
  email: string;
  role: AccountRole;
  partnerId: number | null;
  parkingLotId: number | null;
  assignedProvinces: string[];
  assignedLanes: string[];
  localInstallationIds: number[];
  localInstallationNames: string[];
  partnerName: string | null;
  parkingLotName: string | null;
  status: AccountStatus;
  createdAt: string;
}

interface PartnerOption {
  id: number;
  companyName: string;
}

interface LotOption {
  id: number;
  name: string;
  partnerId: number;
  city: string;
  entryLaneCount: number;
  exitLaneCount: number;
}

interface LocalInstallationOption {
  id: number;
  lotId: number;
  name: string;
  lotName: string;
  partnerId: number;
}

interface AccountForm {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  role: EditableRole;
  partnerId: string;
  parkingLotId: string;
  assignedProvinces: string[];
  assignedLanes: string[];
  localInstallationIds: number[];
}

const ROLE_META: Record<AccountRole, { label: string; icon: typeof Shield; style: string }> = {
  super_admin: { label: "Super Admin", icon: Shield, style: "bg-red-500/10 text-red-400 border-red-500/20" },
  partner_admin: { label: "Partner Admin", icon: Building2, style: "bg-violet-500/10 text-violet-400 border-violet-500/20" },
  lot_admin: { label: "Quản lý bãi", icon: MapPinned, style: "bg-blue-500/10 text-blue-400 border-blue-500/20" },
  staff: { label: "Nhân viên", icon: UserRound, style: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" },
  technical_admin: { label: "Kỹ thuật", icon: Shield, style: "bg-orange-500/10 text-orange-400 border-orange-500/20" },
  support_noc: { label: "Support & NOC", icon: Shield, style: "bg-cyan-500/10 text-cyan-400 border-cyan-500/20" },
  individual_customer: { label: "Khách hàng cá nhân", icon: UserRound, style: "bg-secondary text-foreground border-border" },
  business_customer_admin: { label: "Doanh nghiệp", icon: Building2, style: "bg-secondary text-foreground border-border" },
};
const FALLBACK_ROLE_META = { label: "Vai trò khác", icon: UserRound, style: "bg-secondary text-muted-foreground border-border" };
const isCustomerRole = (role: string): role is CustomerRole => role === "individual_customer" || role === "business_customer_admin";

const STATUS_META: Record<AccountStatus, { label: string; style: string }> = {
  active: { label: "Hoạt động", style: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" },
  inactive: { label: "Tạm ngừng", style: "bg-secondary text-muted-foreground border-border" },
  suspended: { label: "Đã khóa", style: "bg-red-500/10 text-red-400 border-red-500/20" },
};

const PAGE_SIZE = 10;
const INPUT = "w-full rounded-xl border border-border bg-secondary px-3 py-2.5 text-sm text-foreground outline-none transition focus:border-primary/50";
const PROVINCES = [
  "An Giang", "Bắc Ninh", "Cà Mau", "Cao Bằng", "Đắk Lắk", "Điện Biên",
  "Đồng Nai", "Đồng Tháp", "Gia Lai", "Hà Tĩnh", "Hưng Yên", "Khánh Hòa",
  "Lai Châu", "Lâm Đồng", "Lạng Sơn", "Lào Cai", "Nghệ An", "Ninh Bình",
  "Phú Thọ", "Quảng Ngãi", "Quảng Ninh", "Quảng Trị", "Sơn La", "Tây Ninh",
  "Thái Nguyên", "Thanh Hóa", "Tuyên Quang", "Vĩnh Long", "Hà Nội", "Hải Phòng",
  "Huế", "Đà Nẵng", "Cần Thơ", "Hồ Chí Minh",
];
const LEGACY_PROVINCES: Record<string, string> = {
  "TP. Hồ Chí Minh": "Hồ Chí Minh", "Bình Dương": "Hồ Chí Minh",
  "Thừa Thiên Huế": "Huế", "Quảng Nam": "Đà Nẵng", "Bình Định": "Gia Lai",
  "Bình Thuận": "Lâm Đồng", "Đắk Nông": "Lâm Đồng", "Phú Yên": "Đắk Lắk",
  "Ninh Thuận": "Khánh Hòa", "Quảng Bình": "Quảng Trị", "Kon Tum": "Quảng Ngãi",
  "Bắc Giang": "Bắc Ninh", "Bắc Kạn": "Thái Nguyên", "Thái Bình": "Hưng Yên",
  "Nam Định": "Ninh Bình", "Vĩnh Phúc": "Phú Thọ", "Hà Nam": "Ninh Bình",
  "Hải Dương": "Hải Phòng", "Long An": "Tây Ninh", "Tiền Giang": "Đồng Tháp",
  "Bến Tre": "Vĩnh Long", "Trà Vinh": "Vĩnh Long", "Sóc Trăng": "Cần Thơ",
  "Hậu Giang": "Cần Thơ", "Kiên Giang": "An Giang", "Bạc Liêu": "Cà Mau",
  "Bình Phước": "Đồng Nai",
};
const canonicalProvince = (city: string) => LEGACY_PROVINCES[city] ?? city;
const EMPTY_FORM: AccountForm = {
  name: "", email: "", password: "", confirmPassword: "", role: "staff", partnerId: "", parkingLotId: "",
  assignedProvinces: [], assignedLanes: [], localInstallationIds: [],
};

function authHeaders(json = false): HeadersInit {
  const token = localStorage.getItem("parkos_token");
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, headers: { ...authHeaders(Boolean(init.body)), ...init.headers } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || "Không thể hoàn tất yêu cầu.");
  return payload as T;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium" }).format(date);
}

function MfaSecurityPanel() {
  const actor = useAuthStore((state) => state.user);
  const [status, setStatus] = useState<{ enabled: boolean; policyRequired: boolean; recoveryCodesRemaining: number } | null>(null);
  const [policyInfo, setPolicyInfo] = useState<any>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [requireMfa, setRequireMfa] = useState(true);
  const [roles, setRoles] = useState<string[]>(["super_admin"]);
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    try {
      const [mfa, info] = await Promise.all([
        apiRequest<typeof status>("/api/auth/mfa/status"),
        apiRequest<any>("/api/users/security/mfa-policy"),
      ]);
      setStatus(mfa); setPolicyInfo(info);
      setRequireMfa(Boolean(info.policy.requireMfa));
      setRoles(info.policy.requiredRoles ?? ["super_admin"]);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Không tải được trạng thái bảo mật."); }
  };
  useEffect(() => { void refresh(); }, []);
  const post = async <T,>(path: string, body: unknown) =>
    apiRequest<T>(path, { method: "POST", body: JSON.stringify(body) });
  const start = async () => {
    setBusy(true); setMessage("");
    try { setSetup(await post("/api/auth/mfa/setup/start", { password })); setPassword(""); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Không thể bắt đầu thiết lập."); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    setBusy(true); setMessage("");
    try {
      const result = await post<{ recoveryCodes: string[] }>("/api/auth/mfa/setup/confirm", { code });
      setRecoveryCodes(result.recoveryCodes); setSetup(null); setCode(""); await refresh();
      setMessage("MFA đã bật. Lưu các mã khôi phục một lần dưới đây ở nơi an toàn.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Mã xác minh không hợp lệ."); }
    finally { setBusy(false); }
  };
  const regenerate = async () => {
    setBusy(true); setMessage("");
    try {
      const result = await post<{ recoveryCodes: string[] }>("/api/auth/mfa/recovery-codes/regenerate", { password, code });
      setRecoveryCodes(result.recoveryCodes); setPassword(""); setCode(""); await refresh();
      setMessage("Mã khôi phục cũ đã bị vô hiệu hóa; chỉ lưu bộ mã mới.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Không thể tạo mã mới."); }
    finally { setBusy(false); }
  };
  const requestPolicy = async () => {
    setBusy(true); setMessage("");
    try {
      await post("/api/users/security/mfa-policy/requests", { requireMfa, requiredRoles: roles, reason });
      setReason(""); await refresh(); setMessage("Đã gửi yêu cầu. Chính sách chỉ có hiệu lực sau khi một Super Admin khác duyệt.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Không gửi được yêu cầu."); }
    finally { setBusy(false); }
  };
  const review = async (decision: "approve" | "reject") => {
    const reviewReason = (await askText("Nhập lý do duyệt/từ chối (tối thiểu 8 ký tự):"))?.trim();
    if (!reviewReason || reviewReason.length < 8 || !policyInfo?.pendingRequest) return;
    setBusy(true);
    try {
      await post(`/api/users/security/mfa-policy/requests/${policyInfo.pendingRequest.id}/review`, { decision, reason: reviewReason });
      await refresh(); setMessage(decision === "approve" ? "Đã duyệt và áp dụng chính sách." : "Đã từ chối yêu cầu.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Không thể xử lý yêu cầu."); }
    finally { setBusy(false); }
  };
  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="font-bold text-foreground">Bảo mật đặc quyền · MFA</h2><p className="mt-1 text-xs text-muted-foreground">TOTP, mã khôi phục dùng một lần, và chính sách cần duyệt hai người.</p></div>
        <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${status?.enabled ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : "border-amber-500/30 bg-amber-500/10 text-amber-300"}`}>
          {status?.enabled ? `MFA đã bật · còn ${status.recoveryCodesRemaining} mã` : "MFA chưa bật"}
        </span>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-border bg-secondary/20 p-3">
          <h3 className="text-sm font-bold">Tài khoản của tôi · {actor?.email}</h3>
          {!status?.enabled && !setup && <div className="flex gap-2"><input className={INPUT} type="password" autoComplete="current-password" placeholder="Mật khẩu hiện tại để bắt đầu" value={password} onChange={(e) => setPassword(e.target.value)} /><button disabled={busy || !password} onClick={() => void start()} className="shrink-0 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Thiết lập MFA</button></div>}
          {setup && <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs">
            <p>Thêm khóa này vào ứng dụng xác thực TOTP, sau đó nhập mã 6 số để bật.</p>
            <code className="block break-all rounded bg-background p-2 font-mono">{setup.secret}</code>
            <a className="break-all text-primary underline" href={setup.otpauthUri}>Mở liên kết otpauth trong ứng dụng xác thực</a>
            <div className="flex gap-2"><input className={INPUT} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Mã xác thực 6 số" /><button disabled={busy || code.length < 6} onClick={() => void confirm()} className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Xác nhận</button></div>
          </div>}
          {status?.enabled && <div className="space-y-2"><div className="flex gap-2"><input className={INPUT} type="password" autoComplete="current-password" placeholder="Mật khẩu hiện tại" value={password} onChange={(e) => setPassword(e.target.value)} /><input className={INPUT} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Mã TOTP 6 số" /></div><button disabled={busy || !password || code.length < 6} onClick={() => void regenerate()} className="rounded-xl border border-border bg-secondary px-3 py-2 text-xs font-bold disabled:opacity-50">Tạo lại mã khôi phục</button></div>}
          {!!recoveryCodes.length && <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3"><p className="mb-2 text-xs font-bold text-amber-300">Chỉ hiển thị lần này — lưu ngoại tuyến</p><div className="grid grid-cols-2 gap-1 font-mono text-xs">{recoveryCodes.map((item) => <code key={item}>{item}</code>)}</div><button onClick={() => { void navigator.clipboard?.writeText(recoveryCodes.join("\n")); setMessage("Đã sao chép mã khôi phục."); }} className="mt-2 rounded border border-border px-2 py-1 text-xs">Sao chép</button></div>}
        </div>
        <div className="space-y-3 rounded-xl border border-border bg-secondary/20 p-3">
          <h3 className="text-sm font-bold">Chính sách hiện hành · v{policyInfo?.policy?.version ?? 1}</h3>
          <p className="text-xs text-muted-foreground">{policyInfo?.policy?.requireMfa ? "Bắt buộc MFA" : "MFA tự nguyện"} · {policyInfo?.accountsNeedingMfa ?? 0} tài khoản trong phạm vi chưa đăng ký</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={requireMfa} onChange={(e) => setRequireMfa(e.target.checked)} />Bắt buộc MFA</label>
          <p className="text-xs text-muted-foreground">Super Admin là vai trò đặc quyền: chỉ Super Admin đã đăng nhập mới có thể tạo tài khoản, và không thể đổi vai trò này qua màn chỉnh sửa tiêu chuẩn.</p>
          <textarea className={INPUT} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do thay đổi chính sách (tối thiểu 8 ký tự)" />
          <button disabled={busy || !roles.length || reason.trim().length < 8 || Boolean(policyInfo?.pendingRequest)} onClick={() => void requestPolicy()} className="rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Gửi yêu cầu duyệt</button>
          {policyInfo?.pendingRequest && <div className="rounded-lg border border-amber-500/20 p-2 text-xs"><p>Đang chờ duyệt · người gửi #{policyInfo.pendingRequest.requestedBy} · {policyInfo.pendingRequest.requestReason}</p>{policyInfo.pendingRequest.requestedBy !== actor?.id ? <div className="mt-2 flex gap-2"><button disabled={busy} onClick={() => void review("approve")} className="rounded bg-emerald-600 px-2 py-1 font-bold text-white">Duyệt & áp dụng</button><button disabled={busy} onClick={() => void review("reject")} className="rounded bg-red-600 px-2 py-1 font-bold text-white">Từ chối</button></div> : <p className="mt-1 text-amber-300">Tài khoản gửi không thể tự duyệt.</p>}</div>}
        </div>
      </div>
      {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
    </section>
  );
}

function AccountSessions({ account, onClose }: { account: Account; onClose: () => void }) {
  const [sessions, setSessions] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const load = async () => {
    try { setSessions(await apiRequest<any[]>(`/api/users/${account.id}/sessions`)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Không tải được phiên."); }
  };
  useEffect(() => { void load(); }, [account.id]);
  const revoke = async (sessionId: number) => {
    const reason = (await askText("Lý do thu hồi phiên (tối thiểu 8 ký tự):"))?.trim();
    if (!reason || reason.length < 8 || !window.confirm("Thu hồi phiên này? Thiết bị sẽ phải đăng nhập lại.")) return;
    setBusyId(sessionId); setError("");
    try {
      await apiRequest(`/api/users/${account.id}/sessions/${sessionId}/revoke`, { method: "POST", body: JSON.stringify({ reason }) });
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không thể thu hồi phiên."); }
    finally { setBusyId(null); }
  };
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="max-h-[85vh] w-full max-w-3xl overflow-auto rounded-2xl border border-border bg-card p-5">
      <div className="mb-4 flex items-start justify-between"><div><h2 className="font-bold">Phiên đăng nhập</h2><p className="text-xs text-muted-foreground">{account.name} · {account.email}</p></div><button onClick={onClose} aria-label="Đóng"><X className="h-4 w-4" /></button></div>
      {error && <p role="alert" className="mb-3 text-xs text-red-400">{error}</p>}
      {sessions.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">Không có phiên đăng nhập.</p> : <div className="space-y-2">{sessions.map((session) => <div key={session.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3 text-xs"><div><p className="font-bold">{session.userAgent || "Thiết bị không rõ"} · {session.ipAddress || "IP không rõ"}</p><p className="mt-1 text-muted-foreground">Tạo {formatDate(session.createdAt)} · hoạt động {formatDate(session.lastSeenAt)} · hết hạn {formatDate(session.expiresAt)}</p><p className={session.revokedAt ? "text-red-400" : "text-emerald-400"}>{session.revokedAt ? `Đã thu hồi ${formatDate(session.revokedAt)}` : "Đang hoạt động"}</p></div>{!session.revokedAt && <button disabled={busyId === session.id} onClick={() => void revoke(session.id)} className="rounded-lg bg-red-500/10 px-3 py-2 font-bold text-red-400 disabled:opacity-50">Thu hồi</button>}</div>)}</div>}
    </div>
  </div>;
}

function CustomerAccountLinksPanel() {
  type LinkData = {
    links: Array<{ id: number; user: { id: number; name: string; email: string; role: string } | null; customer: { name: string | null } | null; organization: { organizationName: string } | null }>;
    availableUsers: Array<{ id: number; name: string; email: string }>;
    customers: Array<{ id: number; name: string | null; email: string | null }>;
    organizations: Array<{ id: number; organizationName: string; organizationType: string }>;
  };
  const [data, setData] = useState<LinkData>({ links: [], availableUsers: [], customers: [], organizations: [] });
  const [scope, setScope] = useState<"individual" | "business">("individual");
  const [userId, setUserId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const load = async () => {
    try { setData(await apiRequest<LinkData>("/api/customer-portal/admin/links")); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Không tải được liên kết tài khoản."); }
  };
  useEffect(() => { void load(); }, []);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      await apiRequest("/api/customer-portal/admin/links", {
        method: "POST",
        body: JSON.stringify({ userId: Number(userId), scope: scope === "individual"
          ? { type: "individual", customerId: Number(targetId) }
          : { type: "business", organizationId: Number(targetId) } }),
      });
      setUserId(""); setTargetId(""); setMessage("Tài khoản đã liên kết; quyền cổng khách hàng được cập nhật.");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không thể liên kết tài khoản."); }
    finally { setBusy(false); }
  };
  const unlink = async (id: number, label: string) => {
    if (!window.confirm(`Gỡ liên kết ${label}? Tài khoản sẽ bị tạm ngừng để không còn truy cập dữ liệu khách hàng.`)) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await apiRequest(`/api/customer-portal/admin/links/${id}`, { method: "DELETE" });
      setMessage("Đã gỡ liên kết và tạm ngừng tài khoản.");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không thể gỡ liên kết."); }
    finally { setBusy(false); }
  };
  const targets = scope === "individual" ? data.customers : data.organizations;
  return <section className="space-y-4 rounded-2xl border border-border bg-card p-5">
    <div><h2 className="font-bold">Liên kết tài khoản khách hàng</h2>
      <p className="mt-1 text-xs text-muted-foreground">Chỉ liên kết hồ sơ cá nhân đã định danh hoặc doanh nghiệp được chọn rõ ràng. Gỡ liên kết sẽ tạm ngừng tài khoản.</p>
    </div>
    {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    {message && <p role="status" className="text-sm text-emerald-500">{message}</p>}
    <form onSubmit={submit} className="grid gap-3 md:grid-cols-4">
      <select required value={userId} onChange={(event) => setUserId(event.target.value)} className={INPUT} aria-label="Tài khoản">
        <option value="">Chọn tài khoản</option>{data.availableUsers.map((user) => <option key={user.id} value={user.id}>{user.name} · {user.email}</option>)}
      </select>
      <select value={scope} onChange={(event) => { setScope(event.target.value as typeof scope); setTargetId(""); }} className={INPUT} aria-label="Loại hồ sơ">
        <option value="individual">Khách hàng cá nhân</option><option value="business">Doanh nghiệp</option>
      </select>
      <select required value={targetId} onChange={(event) => setTargetId(event.target.value)} className={INPUT} aria-label="Hồ sơ liên kết">
        <option value="">Chọn hồ sơ</option>
        {targets.map((target) => <option key={target.id} value={target.id}>{scope === "individual"
          ? `${(target as LinkData["customers"][number]).name ?? "Chưa có tên"} · ${(target as LinkData["customers"][number]).email ?? "không có email"}`
          : `${(target as LinkData["organizations"][number]).organizationName} · ${(target as LinkData["organizations"][number]).organizationType}`}</option>)}
      </select>
      <button disabled={busy || !userId || !targetId} className="rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-50">Liên kết</button>
    </form>
    <div className="divide-y rounded-xl border border-border">
      {data.links.map((link) => <div key={link.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
        <div><p className="font-semibold">{link.user?.name ?? "Tài khoản không tồn tại"}</p>
          <p className="text-xs text-muted-foreground">{link.user?.email ?? "—"} · {link.customer?.name ?? link.organization?.organizationName ?? "Hồ sơ đã gỡ"}</p></div>
        {link.user && <button disabled={busy} onClick={() => void unlink(link.user!.id, link.user!.email)} className="rounded-lg border border-destructive/30 px-3 py-2 text-xs text-destructive disabled:opacity-50">Gỡ liên kết</button>}
      </div>)}
      {!data.links.length && <p className="p-4 text-sm text-muted-foreground">Chưa có tài khoản khách hàng được liên kết.</p>}
    </div>
  </section>;
}

export default function SuperAdminAccounts() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [partners, setPartners] = useState<PartnerOption[]>([]);
  const [lots, setLots] = useState<LotOption[]>([]);
  const [installations, setInstallations] = useState<LocalInstallationOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | AccountRole>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | AccountStatus>("all");
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [resetTarget, setResetTarget] = useState<Account | null>(null);
  const [sessionsTarget, setSessionsTarget] = useState<Account | null>(null);
  const [credentialReceipt, setCredentialReceipt] = useState<{ email: string; password: string } | null>(null);
  const [receiptCopyMessage, setReceiptCopyMessage] = useState("");
  const [form, setForm] = useState<AccountForm>(EMPTY_FORM);

  const loadAccounts = async () => {
    setLoading(true);
    setError("");
    try {
      const [userRows, partnerRows, lotRows, installationRows] = await Promise.all([
        apiRequest<Account[]>("/api/users"),
        apiRequest<PartnerOption[]>("/api/partners"),
        apiRequest<LotOption[]>("/api/parking-lots"),
        apiRequest<LocalInstallationOption[]>("/api/users/local-installations"),
      ]);
      setAccounts(userRows);
      setPartners(partnerRows.map(({ id, companyName }) => ({ id, companyName })));
      setLots(lotRows.map(({ id, name, partnerId, city, entryLaneCount, exitLaneCount }) => ({
        id, name, partnerId, city, entryLaneCount, exitLaneCount,
      })));
      setInstallations(installationRows);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể tải danh sách tài khoản.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadAccounts(); }, []);

  const filtered = useMemo(() => accounts.filter((account) => {
    const matchesRole = roleFilter === "all" || account.role === roleFilter;
    const matchesStatus = statusFilter === "all" || account.status === statusFilter;
    const term = search.trim().toLocaleLowerCase();
    const matchesSearch = !term || [
      account.name, account.email, account.partnerName ?? "", account.parkingLotName ?? "",
    ].some((value) => value.toLocaleLowerCase().includes(term));
    return matchesRole && matchesStatus && matchesSearch;
  }), [accounts, roleFilter, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const availableLots = lots.filter((lot) => !form.partnerId || lot.partnerId === Number(form.partnerId));
  const availableInstallations = installations.filter((installation) =>
    !form.partnerId || installation.partnerId === Number(form.partnerId),
  );
  const provinceOptions = PROVINCES.filter((province) => availableLots.some((lot) =>
    canonicalProvince(lot.city) === province &&
    (form.role === "partner_admin" || !form.parkingLotId || lot.id === Number(form.parkingLotId)),
  ));
  const laneOptions = availableLots
    .filter((lot) => form.assignedProvinces.includes(canonicalProvince(lot.city)))
    .filter((lot) => form.role === "partner_admin" || !form.parkingLotId || lot.id === Number(form.parkingLotId))
    .flatMap((lot) => [
      ...Array.from({ length: lot.entryLaneCount }, (_, index) => ({
        value: `${lot.id}:entry:${index + 1}`, label: `${lot.name} · Làn vào ${index + 1}`,
      })),
      ...Array.from({ length: lot.exitLaneCount }, (_, index) => ({
        value: `${lot.id}:exit:${index + 1}`, label: `${lot.name} · Làn ra ${index + 1}`,
      })),
    ]);
  const availableLaneValues = new Set(laneOptions.map((lane) => lane.value));
  const staleLaneOptions = form.assignedLanes
    .filter((lane) => !availableLaneValues.has(lane))
    .map((value) => {
      const match = value.match(/^(\d+):(entry|exit):([1-9]\d*)$/);
      const lot = match ? lots.find((item) => item.id === Number(match[1])) : undefined;
      const direction = match?.[2] === "entry" ? "vào" : "ra";
      const number = match?.[3] ?? value;
      return {
        value,
        label: `${lot?.name ?? `Bãi #${match?.[1] ?? "?"}`} · Làn ${direction} ${number} (không còn khả dụng)`,
        stale: true,
      };
    });
  const displayLaneOptions = [
    ...laneOptions.map((lane) => ({ ...lane, stale: false })),
    ...staleLaneOptions,
  ];

  function openCreate() {
    setForm(EMPTY_FORM);
    setEditing(null);
    setShowCreate(true);
    setCredentialReceipt(null);
    setReceiptCopyMessage("");
    setError("");
    setNotice("");
  }

  function openEdit(account: Account) {
    setCredentialReceipt(null);
    setReceiptCopyMessage("");
    setForm({
      name: account.name,
      email: account.email,
      password: "",
      confirmPassword: "",
      role: account.role as EditableRole,
      partnerId: account.partnerId ? String(account.partnerId) : "",
      parkingLotId: account.parkingLotId ? String(account.parkingLotId) : "",
      assignedProvinces: account.assignedProvinces ?? [],
      assignedLanes: account.assignedLanes ?? [],
      localInstallationIds: account.localInstallationIds ?? [],
    });
    setEditing(account);
    setShowCreate(true);
    setError("");
    setNotice("");
  }

  function closeForm() {
    setShowCreate(false);
    setEditing(null);
    setForm(EMPTY_FORM);
  }

  function dismissCredentialReceipt() {
    setCredentialReceipt(null);
    setReceiptCopyMessage("");
  }

  async function copyCredentialReceipt() {
    if (!credentialReceipt) return;
    try {
      await navigator.clipboard.writeText(`Email: ${credentialReceipt.email}\nMật khẩu: ${credentialReceipt.password}`);
      setReceiptCopyMessage("Đã sao chép thông tin đăng nhập.");
    } catch {
      setReceiptCopyMessage("Không thể sao chép tự động. Hãy chọn và sao chép thông tin bên dưới.");
    }
  }

  function updateForm<K extends keyof AccountForm>(key: K, value: AccountForm[K]) {
    setForm((current) => ({
      ...current,
      [key]: value,
      ...(key === "partnerId" ? { parkingLotId: "", assignedProvinces: [], assignedLanes: [], localInstallationIds: [] } : {}),
      ...(key === "parkingLotId" ? { assignedProvinces: [], assignedLanes: [] } : {}),
      ...(key === "role" ? { assignedProvinces: [], assignedLanes: [], localInstallationIds: [] } : {}),
      ...(key === "role" && value === "support_noc" ? { partnerId: "", parkingLotId: "" } : {}),
    }));
  }

  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!form.name.trim() || !form.email.trim()) {
      setError("Vui lòng nhập họ tên và email.");
      return;
    }
    if (!editing && form.password.length < 12) {
      setError("Mật khẩu mới cần có ít nhất 12 ký tự.");
      return;
    }
    if (!editing && form.password !== form.confirmPassword) {
      setError("Hai mật khẩu không khớp.");
      return;
    }
    if (form.role === "partner_admin" && !form.partnerId) {
      setError("Vui lòng chọn đối tác cho tài khoản Partner Admin.");
      return;
    }
    if (form.role !== "super_admin" && form.role !== "partner_admin" && form.role !== "technical_admin" && (!form.partnerId || !form.parkingLotId)) {
      setError("Vui lòng chọn đối tác và bãi xe cho tài khoản tại bãi.");
      return;
    }
    if (form.role === "technical_admin" && !form.localInstallationIds.length) {
      setError("Vui lòng gán ít nhất một Local Installation cho tài khoản kỹ thuật.");
      return;
    }
    if (form.role !== "technical_admin" && form.role !== "super_admin" && staleLaneOptions.length) {
      setError("Tài khoản còn làn đã bị xóa khỏi cấu hình bãi. Hãy bỏ chọn làn không còn khả dụng hoặc thay bằng làn khác.");
      return;
    }
    if (form.role !== "technical_admin" && form.role !== "super_admin" && (!form.assignedProvinces.length || !form.assignedLanes.length)) {
      setError("Vui lòng chọn ít nhất một tỉnh/thành và một làn được phép.");
      return;
    }

    const input = {
      name: form.name.trim(),
      email: form.email.trim(),
      role: form.role,
      partnerId: form.role === "super_admin" || form.role === "support_noc" ? null : form.partnerId ? Number(form.partnerId) : null,
      parkingLotId: form.role === "super_admin" || form.role === "partner_admin" || form.role === "technical_admin" || form.role === "support_noc" ? null : Number(form.parkingLotId),
      assignedProvinces: form.role === "technical_admin" || form.role === "super_admin" ? [] : form.assignedProvinces,
      assignedLanes: form.role === "technical_admin" || form.role === "super_admin" ? [] : form.assignedLanes,
      localInstallationIds: form.role === "technical_admin" ? form.localInstallationIds : [],
    };
    setSaving(true);
    try {
      const createdCredentials = !editing
        ? { email: input.email, password: form.password }
        : null;
      if (editing) {
        await apiRequest<Account>(`/api/users/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify(input),
        });
        notifyAccountScopeChanged(editing.id);
      } else {
        await apiRequest<Account>("/api/users", {
          method: "POST",
          body: JSON.stringify({ ...input, password: form.password }),
        });
      }
      setNotice(editing ? "Thông tin tài khoản đã được cập nhật." : "Tài khoản đã được tạo.");
      closeForm();
      if (createdCredentials) {
        setCredentialReceipt(createdCredentials);
        setReceiptCopyMessage("");
      }
      await loadAccounts();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể lưu tài khoản.");
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(account: Account, status: AccountStatus) {
    setError("");
    setNotice("");
    setBusyId(account.id);
    try {
      await apiRequest<Account>(`/api/users/${account.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      notifyAccountScopeChanged(account.id);
      setAccounts((current) => current.map((item) => item.id === account.id ? { ...item, status } : item));
      setNotice(`Trạng thái tài khoản ${account.email} đã được cập nhật.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể cập nhật trạng thái.");
    } finally {
      setBusyId(null);
    }
  }

  async function submitPasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const password = String(formData.get("newPassword") ?? "");
    const confirmation = String(formData.get("confirmPassword") ?? "");
    if (password.length < 12) {
      setError("Mật khẩu mới cần có ít nhất 12 ký tự.");
      return;
    }
    if (password !== confirmation) {
      setError("Hai mật khẩu không khớp.");
      return;
    }
    if (!resetTarget) return;
    setError("");
    setSaving(true);
    try {
      await apiRequest<{ success: boolean }>(`/api/users/${resetTarget.id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      notifyAccountScopeChanged(resetTarget.id);
      setNotice(`Đã đặt lại mật khẩu cho ${resetTarget.email}. Các phiên đăng nhập cũ đã bị thu hồi.`);
      setResetTarget(null);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể đặt lại mật khẩu.");
    } finally {
      setSaving(false);
    }
  }

  const roleTabs: Array<{ key: "all" | AccountRole; label: string }> = [
    { key: "all", label: `Tất cả (${accounts.length})` },
    ...(["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin", "support_noc", "individual_customer", "business_customer_admin"] as const)
      .filter((role) => !isCustomerRole(role) || accounts.some((account) => account.role === role)).map((role) => ({
      key: role,
      label: `${ROLE_META[role].label} (${accounts.filter((account) => account.role === role).length})`,
    })),
  ];
  const activeCount = accounts.filter((account) => account.status === "active").length;
  const lockedCount = accounts.filter((account) => account.status === "suspended").length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-black text-foreground">Quản Lý Tài Khoản</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Tài khoản thật trong hệ thống · <span className="font-bold text-emerald-400">{activeCount} đang hoạt động</span>
            {lockedCount > 0 && <> · <span className="font-bold text-red-400">{lockedCount} đã khóa</span></>}
          </p>
        </div>
        <button onClick={openCreate} data-testid="button-create-account" className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-primary/20 hover:bg-primary/90">
          <Plus className="h-4 w-4" /> Tạo tài khoản
        </button>
      </div>

      <MfaSecurityPanel />
      <CustomerAccountLinksPanel />

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/5 px-4 py-3 text-sm text-red-400">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{error}</span>
          {!showCreate && <button onClick={() => void loadAccounts()} className="underline">Tải lại</button>}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-400">
          {notice}
        </div>
      )}

      {credentialReceipt && (
        <section aria-labelledby="credential-receipt-title" className="space-y-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5" data-testid="account-credential-receipt">
          <div>
            <h2 id="credential-receipt-title" className="font-black text-foreground">Thông tin đăng nhập · chỉ hiển thị lần này</h2>
            <p className="mt-1 text-sm text-amber-200">Hãy gửi thông tin này an toàn cho người dùng. Sau khi đóng phần này, mật khẩu sẽ không thể xem lại; cần đặt lại nếu bị mất.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs font-bold text-muted-foreground">
              Email đăng nhập
              <input readOnly value={credentialReceipt.email} className={`${INPUT} font-mono`} data-testid="created-account-email" />
            </label>
            <label className="space-y-1.5 text-xs font-bold text-muted-foreground">
              Mật khẩu ban đầu
              <input readOnly value={credentialReceipt.password} className={`${INPUT} font-mono`} data-testid="created-account-password" />
            </label>
          </div>
          {receiptCopyMessage && <p role="status" className="text-xs text-muted-foreground">{receiptCopyMessage}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => void copyCredentialReceipt()} data-testid="button-copy-created-credentials" className="inline-flex items-center gap-2 rounded-xl border border-border bg-secondary px-4 py-2 text-sm font-bold text-foreground">
              <Copy className="h-4 w-4" /> Sao chép thông tin
            </button>
            <button type="button" onClick={dismissCredentialReceipt} data-testid="button-dismiss-created-credentials" className="rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white">
              Đã lưu an toàn · Ẩn
            </button>
          </div>
        </section>
      )}

      {showCreate && (
        <form onSubmit={submitAccount} className="space-y-4 rounded-2xl border border-primary/30 bg-primary/5 p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-black text-foreground">{editing ? "Chỉnh sửa tài khoản" : "Tạo tài khoản mới"}</h2>
            <button type="button" onClick={closeForm} aria-label="Đóng" className="rounded-lg p-1.5 text-muted-foreground hover:bg-secondary"><X className="h-4 w-4" /></button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="space-y-1.5 text-xs font-bold text-muted-foreground">
              Họ tên
              <input required minLength={2} maxLength={120} className={INPUT} value={form.name} onChange={(event) => updateForm("name", event.target.value)} />
            </label>
            <label className="space-y-1.5 text-xs font-bold text-muted-foreground">
              Email đăng nhập
              <input required type="email" maxLength={254} className={`${INPUT} font-mono`} value={form.email} onChange={(event) => updateForm("email", event.target.value)} />
            </label>
            <label className="space-y-1.5 text-xs font-bold text-muted-foreground">
              Vai trò
              <select className={INPUT} value={form.role} onChange={(event) => updateForm("role", event.target.value as EditableRole)} data-testid="select-account-role">
                <option value="super_admin">Super Admin · toàn quyền nền tảng</option>
                <option value="partner_admin">Partner Admin</option>
                <option value="lot_admin">Quản lý bãi</option>
                <option value="staff">Nhân viên</option>
                <option value="technical_admin">Kỹ thuật · Local Installation</option>
                <option value="support_noc">Support &amp; NOC · chẩn đoán theo tỉnh/thành</option>
              </select>
            </label>
            {form.role !== "support_noc" && form.role !== "super_admin" && <label className="space-y-1.5 text-xs font-bold text-muted-foreground">
              Đối tác
              <select required className={INPUT} value={form.partnerId} onChange={(event) => updateForm("partnerId", event.target.value)}>
                <option value="">Chọn đối tác</option>
                {partners.map((partner) => <option key={partner.id} value={partner.id}>{partner.companyName}</option>)}
              </select>
            </label>}
            {form.role !== "partner_admin" && form.role !== "technical_admin" && form.role !== "support_noc" && form.role !== "super_admin" && (
              <label className="space-y-1.5 text-xs font-bold text-muted-foreground">
                Bãi xe
                <select required className={INPUT} value={form.parkingLotId} onChange={(event) => updateForm("parkingLotId", event.target.value)}>
                  <option value="">Chọn bãi xe</option>
                  {availableLots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
                </select>
              </label>
            )}
            {form.role === "technical_admin" && (
              <fieldset className="space-y-2 rounded-xl border border-border bg-background/70 p-3 sm:col-span-2 lg:col-span-3">
                <legend className="px-1 text-xs font-bold text-muted-foreground">Local Installation được phép</legend>
                {availableInstallations.length === 0 ? (
                  <p className="text-xs text-amber-400">Không có Local Installation cho đối tác này.</p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {availableInstallations.map((installation) => (
                      <label key={installation.id} className="flex items-center gap-2 text-xs text-foreground">
                        <input
                          type="checkbox"
                          checked={form.localInstallationIds.includes(installation.id)}
                          onChange={(event) => updateForm(
                            "localInstallationIds",
                            event.target.checked
                              ? [...form.localInstallationIds, installation.id]
                              : form.localInstallationIds.filter((id) => id !== installation.id),
                          )}
                          className="accent-primary"
                        />
                        {installation.lotName} · {installation.name}
                      </label>
                    ))}
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground">Tài khoản kỹ thuật chỉ truy cập thiết bị và Local Core của các cài đặt đã chọn.</p>
              </fieldset>
            )}
            {form.role !== "technical_admin" && form.role !== "super_admin" && <fieldset className="space-y-2 rounded-xl border border-border bg-background/70 p-3 sm:col-span-2 lg:col-span-3">
              <legend className="px-1 text-xs font-bold text-muted-foreground">{form.role === "support_noc" ? "Tỉnh/thành được phép hỗ trợ" : "Tỉnh/thành được phép"}</legend>
              {provinceOptions.length === 0 ? (
                <p className="text-xs text-amber-400">Chọn đối tác và bãi xe trước để xem phạm vi tỉnh/thành.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {provinceOptions.map((province) => (
                    <label key={province} className="flex items-center gap-2 text-xs text-foreground">
                      <input
                        type="checkbox"
                        checked={form.assignedProvinces.includes(province)}
                        disabled={form.role !== "partner_admin" && form.role !== "support_noc"}
                        onChange={(event) => {
                          const next = event.target.checked
                            ? [...form.assignedProvinces, province]
                            : form.assignedProvinces.filter((item) => item !== province);
                          setForm((current) => ({
                            ...current,
                            assignedProvinces: next,
                            assignedLanes: current.assignedLanes.filter((lane) =>
                              laneOptions.some((option) => option.value === lane) &&
                              next.includes(canonicalProvince(lots.find((lot) => lane.startsWith(`${lot.id}:`))?.city ?? "")),
                            ),
                          }));
                        }}
                        className="accent-primary"
                      />
                      {province}
                    </label>
                  ))}
                </div>
              )}
              {form.role !== "partner_admin" && <p className="text-[11px] text-muted-foreground">Tài khoản tại bãi bị giới hạn trong tỉnh/thành của bãi được gán.</p>}
            </fieldset>}
            {form.role !== "technical_admin" && form.role !== "support_noc" && form.role !== "super_admin" && <fieldset className="space-y-2 rounded-xl border border-border bg-background/70 p-3 sm:col-span-2 lg:col-span-3">
              <legend className="px-1 text-xs font-bold text-muted-foreground">Làn được phép</legend>
              {staleLaneOptions.length > 0 && (
                <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-amber-300">
                  Tài khoản này đang lưu làn không còn trong cấu hình bãi. Bỏ chọn các làn được đánh dấu hoặc gán làn còn hoạt động trước khi lưu.
                </div>
              )}
              {!form.assignedProvinces.length ? (
                <p className="text-xs text-muted-foreground">Chọn tỉnh/thành trước để xem các làn khả dụng.</p>
              ) : displayLaneOptions.length === 0 ? (
                <p className="text-xs text-amber-400">Không tìm thấy làn cho phạm vi bãi xe đã chọn.</p>
              ) : (
                <div className="grid max-h-40 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                  {displayLaneOptions.map((lane) => (
                    <label key={lane.value} className={`flex items-center gap-2 text-xs ${lane.stale ? "text-amber-300" : "text-foreground"}`}>
                      <input
                        type="checkbox"
                        checked={form.assignedLanes.includes(lane.value)}
                        onChange={(event) => updateForm(
                          "assignedLanes",
                          event.target.checked
                            ? [...form.assignedLanes, lane.value]
                            : form.assignedLanes.filter((item) => item !== lane.value),
                        )}
                        className="accent-primary"
                      />
                      {lane.label}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>}
            {!editing && (
              <>
                <label className="space-y-1.5 text-xs font-bold text-muted-foreground">
                  Mật khẩu ban đầu (tối thiểu 12 ký tự)
                  <input required minLength={12} maxLength={256} type="password" autoComplete="new-password" className={INPUT} value={form.password} onChange={(event) => updateForm("password", event.target.value)} />
                </label>
                <label className="space-y-1.5 text-xs font-bold text-muted-foreground">
                  Nhập lại mật khẩu
                  <input required minLength={12} maxLength={256} type="password" autoComplete="new-password" className={INPUT} value={form.confirmPassword} onChange={(event) => updateForm("confirmPassword", event.target.value)} />
                </label>
              </>
            )}
          </div>
          <p className="text-xs text-muted-foreground">Máy chủ chỉ lưu bản băm. Mật khẩu ban đầu chỉ hiện một lần sau khi tạo thành công.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={closeForm} className="rounded-xl border border-border bg-secondary px-4 py-2 text-sm font-bold text-muted-foreground">Hủy</button>
            <button disabled={saving} className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
              {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {editing ? "Lưu thay đổi" : "Tạo tài khoản"}
            </button>
          </div>
        </form>
      )}

      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="mb-3 flex flex-wrap gap-1.5">
          {roleTabs.map((tab) => (
            <button key={tab.key} onClick={() => { setRoleFilter(tab.key); setPage(1); }}
              className={`rounded-xl px-3 py-2 text-xs font-bold transition ${roleFilter === tab.key ? "bg-primary text-white" : "border border-border bg-secondary text-muted-foreground hover:border-primary/40"}`}>
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-3 md:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }}
              placeholder="Tìm tên, email, đối tác hoặc bãi..." className={`${INPUT} pl-10`} />
          </div>
          <select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value as "all" | AccountStatus); setPage(1); }} className={`${INPUT} md:w-48`}>
            <option value="all">Mọi trạng thái</option>
            <option value="active">Hoạt động</option>
            <option value="inactive">Tạm ngừng</option>
            <option value="suspended">Đã khóa</option>
          </select>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-secondary/60 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              <tr>
                {["Tài khoản", "Vai trò", "Đối tác / Bãi / Phạm vi", "Trạng thái", "Ngày tạo", "Thao tác"].map((label) => <th key={label} className="whitespace-nowrap px-4 py-3.5">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} className="px-4 py-12 text-center text-sm text-muted-foreground"><RefreshCw className="mx-auto mb-2 h-5 w-5 animate-spin" />Đang tải tài khoản...</td></tr>
              ) : visible.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-12 text-center text-sm text-muted-foreground">Không tìm thấy tài khoản nào.</td></tr>
              ) : visible.map((account) => {
                const role = ROLE_META[account.role] ?? FALLBACK_ROLE_META;
                const status = STATUS_META[account.status] ?? STATUS_META.inactive;
                const isCustomer = isCustomerRole(account.role);
                const RoleIcon = role.icon;
                const isProtectedRole = account.role === "super_admin";
                const assignmentOnly = account.role === "technical_admin";
                return (
                  <tr key={account.id} className="border-b border-border last:border-0 hover:bg-secondary/20">
                    <td className="px-4 py-3.5">
                      <div className="font-bold text-foreground">{account.name}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">{account.email}</div>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-bold ${role.style}`}>
                        <RoleIcon className="h-3 w-3" />{role.label}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-muted-foreground">
                      <div>{account.partnerName ?? "—"}</div>
                      {account.role === "technical_admin" ? (
                        <div className="mt-0.5 text-[10px] text-muted-foreground/70">
                          {account.localInstallationNames?.join(", ") || "Chưa gán Local Installation"}
                        </div>
                      ) : account.parkingLotName && <div className="mt-0.5 text-[10px] text-muted-foreground/70">{account.parkingLotName}</div>}
                      {account.role !== "technical_admin" && <div className="mt-1 text-[10px] text-muted-foreground/70">
                        {(account.assignedProvinces ?? []).join(", ") || "Chưa gán tỉnh"} · {(account.assignedLanes ?? []).length} làn
                      </div>}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className={`whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-bold ${status.style}`}>{status.label}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-xs text-muted-foreground">{formatDate(account.createdAt)}</td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-1">
                        <button title="Quản lý phiên đăng nhập" onClick={() => setSessionsTarget(account)} className="rounded-lg p-2 text-sky-400 hover:bg-sky-500/10"><Monitor className="h-4 w-4" /></button>
                        {isProtectedRole ? <span className="px-1 text-xs text-muted-foreground">Chỉ xem</span> : (
                          <>
                          {!isCustomer && <button title="Chỉnh sửa" onClick={() => openEdit(account)} className="rounded-lg p-2 text-muted-foreground hover:bg-secondary hover:text-foreground"><UserRound className="h-4 w-4" /></button>}
                          {!assignmentOnly && <button title="Đặt lại mật khẩu" onClick={() => { setResetTarget(account); setError(""); }} className="rounded-lg p-2 text-amber-400 hover:bg-amber-500/10"><KeyRound className="h-4 w-4" /></button>}
                          {!assignmentOnly && (account.status === "active" ? (
                            <>
                              <button disabled={busyId === account.id} title="Khóa tài khoản" onClick={() => void changeStatus(account, "suspended")} className="rounded-lg p-2 text-red-400 hover:bg-red-500/10 disabled:opacity-50"><Lock className="h-4 w-4" /></button>
                              <button disabled={busyId === account.id} title="Tạm ngừng" onClick={() => void changeStatus(account, "inactive")} className="rounded-lg p-2 text-muted-foreground hover:bg-secondary disabled:opacity-50"><X className="h-4 w-4" /></button>
                            </>
                          ) : (
                            <button disabled={busyId === account.id} title="Kích hoạt tài khoản" onClick={() => void changeStatus(account, "active")} className="rounded-lg p-2 text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-50">
                              {account.status === "suspended" ? <Unlock className="h-4 w-4" /> : <CheckCircle className="h-4 w-4" />}
                            </button>
                          ))}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-border bg-secondary/20 px-4 py-3 text-xs text-muted-foreground">
          <span>{filtered.length ? `Hiển thị ${Math.min((page - 1) * PAGE_SIZE + 1, filtered.length)}–${Math.min(page * PAGE_SIZE, filtered.length)} / ${filtered.length}` : "0 tài khoản"}</span>
          <div className="flex items-center gap-2">
            <button disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))} aria-label="Trang trước" className="rounded-lg border border-border bg-secondary p-1.5 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
            <span>Trang {page} / {totalPages}</span>
            <button disabled={page >= totalPages} onClick={() => setPage((current) => Math.min(totalPages, current + 1))} aria-label="Trang sau" className="rounded-lg border border-border bg-secondary p-1.5 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>
      </div>

      {sessionsTarget && <AccountSessions account={sessionsTarget} onClose={() => setSessionsTarget(null)} />}

      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setResetTarget(null); }}>
          <form onSubmit={submitPasswordReset} className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-card p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-black text-foreground">Đặt lại mật khẩu</h2>
                <p className="mt-1 text-xs text-muted-foreground">{resetTarget.name} · {resetTarget.email}</p>
              </div>
              <button type="button" onClick={() => setResetTarget(null)} aria-label="Đóng" className="rounded-lg p-1 text-muted-foreground hover:bg-secondary"><X className="h-4 w-4" /></button>
            </div>
            <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-300">Nhập mật khẩu mới. Mật khẩu hiện tại không được đọc hoặc hiển thị; các phiên đăng nhập hiện có sẽ bị thu hồi.</p>
            <label className="block space-y-1.5 text-xs font-bold text-muted-foreground">
              Mật khẩu mới
              <input name="newPassword" type="password" minLength={12} maxLength={256} required autoComplete="new-password" className={INPUT} />
            </label>
            <label className="block space-y-1.5 text-xs font-bold text-muted-foreground">
              Nhập lại mật khẩu mới
              <input name="confirmPassword" type="password" minLength={12} maxLength={256} required autoComplete="new-password" className={INPUT} />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setResetTarget(null)} className="rounded-xl border border-border bg-secondary px-4 py-2 text-sm font-bold text-muted-foreground">Hủy</button>
              <button disabled={saving} className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
                {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} Đặt lại mật khẩu
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
