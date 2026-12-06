import { useEffect, useState } from "react";
import { Link, Redirect } from "wouter";
import { AlertCircle, ArrowRight, CreditCard, Radio, Search } from "lucide-react";
import { getLookupMonthlyPassAccessQueryKey, useLookupMonthlyPassAccess } from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import LotMonthlyTickets from "@/pages/lot/monthly-tickets";
import { StaffWorkflowNav } from "@/components/staff/StaffWorkflowNav";

function VehicleCardAccessGate({ children }: { children: React.ReactNode }) {
  const token = useAuthStore((state) => state.token);
  const role = useAuthStore((state) => state.user?.role);
  const [state, setState] = useState<"loading" | "enabled" | "disabled">("loading");

  useEffect(() => {
    let active = true;
    if (role === "super_admin") { setState("enabled"); return; }
    if (!token) { setState("disabled"); return; }
    setState("loading");
    void fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/tickets/portal-access/me`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    }).then(async (response) => response.ok ? response.json() : { enabled: false })
      .then((result) => { if (active) setState(result.enabled ? "enabled" : "disabled"); })
      .catch(() => { if (active) setState("disabled"); });
    return () => { active = false; };
  }, [token, role]);

  if (state === "loading") return <div className="p-8 text-sm text-muted-foreground">Đang kiểm tra quyền truy cập module…</div>;
  if (state === "disabled") return <div className="m-6 rounded-xl border p-5 text-sm" role="alert">Module quản lý thẻ xe chưa được bật cho portal này.</div>;
  return <>{children}</>;
}

export default function VehicleCardsPortal() {
  const role = useAuthStore((state) => state.user?.role);
  // Card stock now lives in the Card & Access module; this old address forwards Super Admin and Partner there.
  if (role === "super_admin") return <Redirect to="/super-admin/cards/inventory" />;
  if (role === "partner_admin") return <Redirect to="/partner/cards/inventory" />;
  const page = role === "lot_admin" ? <LotMonthlyTickets />
    : role === "staff" ? <LocalOperatorLookup />
      : <LocalDeviceSetup />;
  return <VehicleCardAccessGate>{page}</VehicleCardAccessGate>;
}

export function VehicleCardsLotGate() {
  return <VehicleCardAccessGate><LotMonthlyTickets /></VehicleCardAccessGate>;
}

function LocalOperatorLookup() {
  const token = useAuthStore((state) => state.token);
  const currentUser = useAuthStore((state) => state.user);
  const lotId = currentUser?.parkingLotId;
  const assignedLanes = (currentUser?.assignedLanes ?? []).filter((key) => !lotId || key.startsWith(`${lotId}:`));
  const [query, setQuery] = useState("");
  const [laneKey, setLaneKey] = useState("");
  const [recorded, setRecorded] = useState<Record<number, string>>({});
  const [recordingId, setRecordingId] = useState<number | null>(null);
  const normalized = query.trim();
  const lookup = useLookupMonthlyPassAccess(
    { q: normalized },
    { query: { enabled: normalized.length >= 2, queryKey: getLookupMonthlyPassAccessQueryKey({ q: normalized }), staleTime: 0 } },
  );
  const rows = lookup.data ?? [];
  const error = lookup.error instanceof Error ? lookup.error.message : "Không thể xác thực vé.";
  const maskCredential = (value: string | null | undefined) => value ? `••••${value.slice(-4)}` : "—";
  const recordDecision = async (row: (typeof rows)[number]) => {
    if (!token || !lotId || !laneKey.trim() || recordingId !== null || recorded[row.id]?.startsWith("Đã lưu")) return;
    setRecordingId(row.id);
    try {
      const credential = row.cardNumber || row.rfid || row.ticketNumber;
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential.trim().toUpperCase()));
      const credentialFingerprint = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/local-core/events/access`, {
        method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          eventId: crypto.randomUUID(), lotId, laneKey: laneKey.trim(), credentialFingerprint,
          passId: row.id, decision: row.allowed ? "allow" : "deny",
          decisionReason: row.decisionReason, occurredAt: new Date().toISOString(),
        }),
      });
      const result = await response.json();
      setRecorded((current) => ({ ...current, [row.id]: response.ok ? "Đã lưu vào hàng đợi đồng bộ" : result.error ?? "Không thể ghi nhận" }));
    } catch {
      setRecorded((current) => ({ ...current, [row.id]: "Không kết nối được Local Core" }));
    } finally {
      setRecordingId(null);
    }
  };

  return <main className="mx-auto max-w-6xl space-y-5 p-5 sm:p-8">
    <StaffWorkflowNav current="/vehicle-cards" />
    <header>
      <p className="text-xs font-semibold uppercase tracking-[.16em] text-emerald-700">Local Operator · Tra cứu tại cổng</p>
      <h1 className="mt-2 text-3xl font-bold">Tra cứu thẻ và vé</h1>
      <p className="mt-2 text-sm text-muted-foreground">Tra theo biển số, mã thẻ, RFID hoặc mã vé. Chỉ hiển thị dữ liệu tối thiểu để xác thực quyền vào/ra.</p>
    </header>
    <section aria-label="Các bước xác thực" className="grid gap-3 sm:grid-cols-3" data-testid="staff-credential-steps">
      <article className="rounded-xl border border-primary/20 bg-primary/[0.035] p-4"><p className="text-xs font-bold uppercase tracking-wide text-primary">01 · Nhận diện</p><p className="mt-1 text-sm font-semibold">Quét hoặc nhập mã</p><p className="mt-1 text-xs text-muted-foreground">Biển số, RFID, QR hoặc số vé</p></article>
      <article className="rounded-xl border bg-card p-4"><p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">02 · Đối chiếu</p><p className="mt-1 text-sm font-semibold">Kiểm tra trạng thái hiệu lực</p><p className="mt-1 text-xs text-muted-foreground">Bãi, thời hạn và quyền truy cập</p></article>
      <article className="rounded-xl border bg-card p-4"><p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">03 · Ghi vết</p><p className="mt-1 text-sm font-semibold">Chọn làn rồi ghi nhận</p><p className="mt-1 text-xs text-muted-foreground">Lưu quyết định vào hàng đợi Local Core</p></article>
    </section>
    <label className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3">
      <Search className="h-5 w-5 text-muted-foreground" />
      <input data-testid="input-card-pass-lookup" value={query} onChange={(event) => setQuery(event.target.value)} className="w-full bg-transparent text-sm outline-none" placeholder="Quét hoặc nhập mã thẻ / RFID / biển số / mã vé" autoFocus />
    </label>
    <label className="flex flex-wrap items-center gap-3 text-sm">
      <span className="text-muted-foreground">Làn đang vận hành</span>
      <select aria-label="Làn được phân công" value={laneKey} onChange={(event) => setLaneKey(event.target.value)} className="min-w-64 rounded-lg border bg-card px-3 py-2">
        <option value="">Chọn làn được phân công</option>
        {assignedLanes.map((key) => {
          const match = key.match(/^(\d+):(entry|exit):(\d+)$/);
          const label = match ? `${match[2] === "entry" ? "Làn vào" : "Làn ra"} ${match[3]}` : key;
          return <option key={key} value={key}>{label}</option>;
        })}
      </select>
    </label>
    {normalized.length < 2 ? <p className="text-sm text-muted-foreground">Nhập ít nhất 2 ký tự để tra cứu trong phạm vi bãi.</p>
      : lookup.isLoading ? <p className="text-sm text-muted-foreground" role="status">Đang tra cứu…</p>
      : lookup.isError ? <p role="alert" className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive">{error}</p>
        : <section className="space-y-3">
          <p className="text-xs text-muted-foreground">{rows.length} kết quả trong phạm vi bãi</p>
          {rows.map((row) => {
            return <article key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
              <div className="flex items-center gap-3">
                <div className={`rounded-lg p-2 ${row.allowed ? "bg-emerald-500/10 text-emerald-700" : "bg-red-500/10 text-red-700"}`}><CreditCard className="h-5 w-5" /></div>
                <div><div className="font-semibold">{row.plateNumber} · {row.ticketNumber}</div>
                   <div className="mt-1 text-xs text-muted-foreground">Thẻ {maskCredential(row.cardNumber)} · RFID {maskCredential(row.rfid)} · {row.lotName}</div>
                  <div className="mt-1 text-xs text-muted-foreground">Hiệu lực: {row.startsAt || "—"} – {row.expiresAt || "—"}</div>
                </div>
              </div>
              <span data-testid={`status-access-${row.id}`} className={`rounded-full px-3 py-1 text-xs font-bold ${row.allowed ? "bg-emerald-500/10 text-emerald-700" : "bg-red-500/10 text-red-700"}`}>
                {row.allowed ? "ĐƯỢC PHÉP" : `TỪ CHỐI · ${({ expired: "Hết hạn", scheduled: "Chưa hiệu lực", suspended: "Tạm khóa", cancelled: "Đã hủy", card_blocked: "Thẻ bị khóa/mất/hỏng", active: "Ngoài phạm vi bãi/khu" } as Record<string, string>)[row.effectiveStatus] ?? row.effectiveStatus}`}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={!laneKey.trim() || recordingId === row.id || recorded[row.id]?.startsWith("Đã lưu")} onClick={() => void recordDecision(row)} className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50">
                  {recordingId === row.id ? "Đang ghi nhận…" : recorded[row.id]?.startsWith("Đã lưu") ? "Đã ghi nhận" : "Ghi nhận xác thực"}
                </button>
                {recorded[row.id] && <span role="status" className="text-xs text-muted-foreground">{recorded[row.id]}</span>}
              </div>
            </article>;
          })}
          {!rows.length && <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground"><AlertCircle className="mx-auto mb-2 h-5 w-5"/>Không tìm thấy thẻ/vé phù hợp.</div>}
        </section>}
  </main>;
}

function LocalDeviceSetup() {
  const token = useAuthStore((state) => state.token);
  const installationId = useAuthStore((state) => state.user?.assignedInstallationIds?.[0]);
  const [installation, setInstallation] = useState<{offlineAccessMode: string; lastSyncAt: string | null; status: string} | null>(null);
  const [sync, setSync] = useState<{pendingCount: number; syncingCount?: number; conflictCount?: number; failedCount: number; acknowledgedCount: number; lastAcknowledgedAt?: string | null} | null>(null);
  const [cachedRuleCount, setCachedRuleCount] = useState<number | null>(null);
  const [policySaving, setPolicySaving] = useState(false);
  useEffect(() => {
    if (!token || !installationId) return;
    let active = true;
    void fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/local-core/installations/${installationId}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("Không tải được trạng thái Local Core.")))
      .then((data) => { if (active) setInstallation(data); }).catch(() => { if (active) setInstallation(null); });
    void fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/local-core/status`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("Không tải được hàng đợi đồng bộ.")))
      .then((data) => { if (active) setSync(data); }).catch(() => { if (active) setSync(null); });
    void fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/local-core/installations/${installationId}/access-rules`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("Không tải được quyền thẻ.")))
      .then((data) => { if (active) setCachedRuleCount(Array.isArray(data.rules) ? data.rules.length : 0); })
      .catch(() => { if (active) setCachedRuleCount(null); });
    return () => { active = false; };
  }, [token, installationId]);
  const updatePolicy = async (offlineAccessMode: string) => {
    if (!token || !installationId) return;
    setPolicySaving(true);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/local-core/installations/${installationId}/offline-access-policy`, {
        method: "PUT", headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ offlineAccessMode }),
      });
      if (!response.ok) throw new Error("Không cập nhật được chính sách.");
      setInstallation((current) => current ? { ...current, offlineAccessMode } : current);
    } finally { setPolicySaving(false); }
  };
  return <main className="mx-auto max-w-5xl space-y-5 p-5 sm:p-8">
    <header>
      <p className="text-xs font-semibold uppercase tracking-[.16em] text-emerald-700">Local Admin & Setup · Thiết bị</p>
      <h1 className="mt-2 text-3xl font-bold">Kết nối thiết bị thẻ</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Portal kỹ thuật chỉ cấu hình đầu đọc RFID/QR, camera ANPR và trạng thái đồng bộ. Màn hình này không hiển thị thông tin cá nhân hoặc thanh toán.</p>
    </header>
    {installationId && <section className="rounded-xl border bg-card p-4">
      <h2 className="font-semibold">Local Core · Đồng bộ và quyền offline</h2>
      <p className="mt-1 text-xs text-muted-foreground">Trạng thái: {installation?.status ?? "Đang tải"} · Đồng bộ gần nhất: {installation?.lastSyncAt ? new Date(installation.lastSyncAt).toLocaleString("vi-VN") : "Chưa có xác nhận"}</p>
      <p className="mt-1 text-xs text-muted-foreground">Hàng đợi: {sync?.pendingCount ?? 0} chờ · {sync?.syncingCount ?? 0} đang gửi · {sync?.acknowledgedCount ?? 0} đã đồng bộ · {sync?.failedCount ?? 0} lỗi · {sync?.conflictCount ?? 0} xung đột</p>
      <p className="mt-1 text-xs text-muted-foreground">Quyền thẻ đủ điều kiện đồng bộ: {cachedRuleCount ?? "Không tải được"} · Dữ liệu chỉ gồm mã băm thẻ, không gồm chủ xe hoặc thanh toán.</p>
      <label className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <span>Quyền vé khi mất mạng</span>
        <select disabled={policySaving || !installation} value={installation?.offlineAccessMode ?? "deny_all"} onChange={(event) => void updatePolicy(event.target.value)} className="rounded-lg border bg-background px-3 py-2">
          <option value="deny_all">Từ chối toàn bộ (an toàn mặc định)</option>
          <option value="cached_valid_passes">Cho phép vé hợp lệ đã đồng bộ gần nhất</option>
        </select>
      </label>
    </section>}
    <section className="grid gap-3 sm:grid-cols-3">
      {[["RFID / NFC", "Đầu đọc thẻ"], ["QR Code", "Máy quét mã"], ["ANPR", "Camera và làn"]].map(([name, description]) =>
        <div key={name} className="rounded-xl border bg-card p-4"><Radio className="mb-3 h-5 w-5 text-primary"/><div className="font-semibold">{name}</div><div className="mt-1 text-xs text-muted-foreground">{description}</div></div>)}
    </section>
    <Link href="/tech/devices" className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Mở cấu hình thiết bị <ArrowRight className="h-4 w-4"/></Link>
  </main>;
}
