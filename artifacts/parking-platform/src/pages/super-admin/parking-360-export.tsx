import { useEffect, useState } from "react";
import { autoRefreshAllowed } from "@/lib/auto-refresh";
import { useAuthStore } from "@/store/auth-store";
import { Button } from "@/components/ui/button";
import { ArrowDownToLine, Database, ShieldCheck } from "lucide-react";

type PortalAccess = { role: string; canView: boolean; canDownload: boolean };
type ExportSummary = { partners: number; parkingLots: number; sessions: number; activeSessions: number; payments: number; paidAmount: number };
type LotOption = { id: number; name: string; partnerId: number; partnerName?: string };
const labels: Record<string, string> = {
  super_admin: "Super Admin", partner_admin: "Partner Admin", lot_admin: "Site Admin",
  staff: "Local Operator", technical_admin: "Local Admin & Setup",
};
const api = `${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-360-export`;

export default function Parking360Export() {
  const token = useAuthStore((state) => state.token);
  const role = useAuthStore((state) => state.user?.role);
  const [access, setAccess] = useState<PortalAccess[]>([]);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [myAccess, setMyAccess] = useState({ canView: role === "super_admin", canDownload: role === "super_admin" });
  const [summary, setSummary] = useState<ExportSummary | null>(null);
  const [lots, setLots] = useState<LotOption[]>([]);
  const [partnerId, setPartnerId] = useState("");
  const [lotId, setLotId] = useState("");

  const loadAccess = async () => {
    if (!token || role !== "super_admin") { setLoading(false); return; }
    setLoading(true);
    try {
      const response = await fetch(`${api}/access`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      if (!response.ok) throw new Error("Không tải được cấu hình quyền xuất dữ liệu.");
      setAccess(await response.json() as PortalAccess[]);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Lỗi tải quyền."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void loadAccess(); }, [token, role]);
  useEffect(() => {
    if (!token) return;
    void fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-lots`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
      .then(async (r) => r.ok ? r.json() : [])
      .then((rows) => setLots(Array.isArray(rows) ? rows : []))
      .catch(() => setLots([]));
  }, [token]);
  useEffect(() => {
    if (!token || role === "super_admin") return;
    let active = true;
    let latestRequest = 0;
    const refresh = async () => {
      const requestId = ++latestRequest;
      try {
        const response = await fetch(`${api}/me-access`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (active && requestId === latestRequest) setMyAccess({
          canView: result?.canView === true,
          canDownload: result?.canView === true && result?.canDownload === true,
        });
      } catch {
        if (active && requestId === latestRequest) {
          setMyAccess({ canView: false, canDownload: false });
          setSummary(null);
        }
      }
    };
    const onChanged = () => { void refresh(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "parkos:portal-access-updated") onChanged();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && autoRefreshAllowed()) onChanged();
    };
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("parkos-portal-access") : null;
    channel?.addEventListener("message", onChanged);
    window.addEventListener("parkos:portal-access-changed", onChanged);
    window.addEventListener("storage", onStorage);
    const autoFocusonChanged = () => { if (autoRefreshAllowed()) onChanged(); }; window.addEventListener("focus", autoFocusonChanged);
    document.addEventListener("visibilitychange", onVisible);
    const poll = window.setInterval(() => { if (autoRefreshAllowed()) void onChanged(); }, 15_000);
    void refresh();
    return () => {
      active = false;
      window.clearInterval(poll);
      channel?.close();
      window.removeEventListener("parkos:portal-access-changed", onChanged);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", autoFocusonChanged);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [token, role]);
  useEffect(() => {
    if (!token || role === "super_admin" || !myAccess.canView) return;
    void fetch(`${api}/summary`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
      .then(async (r) => { if (!r.ok) throw new Error(); setSummary(await r.json()); })
      .catch(() => setSummary(null));
  }, [token, role, myAccess.canView]);

  const saveAccess = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(`${api}/access`, {
        method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ access }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không lưu được quyền.");
      setMessage("Đã lưu quyền truy cập cho từng portal.");
      await loadAccess();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Lỗi lưu quyền."); }
    finally { setBusy(false); }
  };
  const download = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      const params = new URLSearchParams();
      if (start) params.set("start", new Date(`${start}T00:00:00+07:00`).toISOString());
      if (end) params.set("end", new Date(`${end}T23:59:59+07:00`).toISOString());
      if (partnerId) params.set("partnerId", partnerId);
      if (lotId) params.set("lotId", lotId);
      const response = await fetch(`${api}/download?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.error ?? "Không tải được tệp Excel.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a"); link.href = url; link.download = "ParkOS-Parking-360.xlsx"; link.click();
      URL.revokeObjectURL(url);
      setMessage("Đã tạo tệp Excel Parking 360; lịch sử xuất đã được lưu.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Lỗi xuất Excel."); }
    finally { setBusy(false); }
  };
  const update = (roleName: string, key: "canView" | "canDownload", value: boolean) =>
    setAccess((current) => current.map((item) => item.role === roleName
      ? { ...item, [key]: value, ...(key === "canView" && !value ? { canDownload: false } : {}) } : item));

  return <main className="mx-auto max-w-6xl space-y-6 p-5 sm:p-8" data-testid="parking-360-export">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="text-xs font-semibold uppercase tracking-[.16em] text-emerald-700">Tài chính & báo cáo</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">Parking 360 Data Export</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Xuất dữ liệu phân tích nhiều sheet, có khóa ID liên kết, bộ lọc thời gian, Data Dictionary và nhật ký người xuất.</p></div>
      <div className="rounded-xl border bg-card px-4 py-3 text-sm"><div className="font-semibold">16 sheet Excel</div><div className="mt-1 text-muted-foreground">Dữ liệu chỉ lấy từ bản ghi thật</div></div>
    </header>
    {role !== "super_admin" && (myAccess.canView ? <section className="space-y-4 rounded-2xl border bg-card p-5">
      <div><h2 className="font-bold">Tổng quan trong phạm vi portal</h2><p className="mt-1 text-sm text-muted-foreground">Dữ liệu được giới hạn theo đối tác hoặc bãi xe được cấp.</p></div>
      {summary && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[["Đối tác", summary.partners], ["Bãi xe", summary.parkingLots], ["Lượt gửi", summary.sessions], ["Đang gửi", summary.activeSessions], ["Thanh toán", summary.payments], ["Đã thu (VND)", summary.paidAmount.toLocaleString("vi-VN")]].map(([label, value]) => <div key={String(label)} className="rounded-lg border p-3"><div className="text-xs text-muted-foreground">{label}</div><div className="mt-1 font-semibold">{value}</div></div>)}
      </div>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">Bãi xe<select value={lotId} onChange={(e) => setLotId(e.target.value)} className="mt-1 block h-9 rounded-md border bg-background px-2"><option value="">Tất cả bãi được phép</option>{lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}</select></label>
        <label className="text-sm">Từ ngày<input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="mt-1 block h-9 rounded-md border bg-background px-2"/></label>
        <label className="text-sm">Đến ngày<input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="mt-1 block h-9 rounded-md border bg-background px-2"/></label>
        {myAccess.canDownload ? <Button onClick={() => void download()} disabled={busy} className="gap-2"><ArrowDownToLine className="h-4 w-4"/>Tải Excel</Button> : <span className="text-sm text-muted-foreground">Portal này chỉ được xem, chưa được phép tải.</span>}
      </div>
    </section> : <section className="rounded-xl border p-5 text-sm">Parking 360 chưa được bật quyền xem cho portal này. Liên hệ Super Admin nếu cần truy cập.</section>)}
    {role === "super_admin" && <>
      <section className="rounded-2xl border bg-card p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-2"><Database className="h-5 w-5 text-emerald-700"/><h2 className="text-lg font-bold">Tạo tệp phân tích 360°</h2></div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
          <label className="text-sm font-medium">Đối tác<select value={partnerId} onChange={(e) => { setPartnerId(e.target.value); setLotId(""); }} className="mt-1.5 block h-10 w-full rounded-md border bg-background px-3"><option value="">Toàn bộ phạm vi được phép</option>{[...new Map(lots.map((lot) => [lot.partnerId, lot.partnerName ?? `Đối tác ${lot.partnerId}`])).entries()].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label className="text-sm font-medium">Bãi xe<select value={lotId} onChange={(e) => setLotId(e.target.value)} className="mt-1.5 block h-10 w-full rounded-md border bg-background px-3"><option value="">Tất cả bãi được phép</option>{lots.filter((lot) => !partnerId || String(lot.partnerId) === partnerId).map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}</select></label>
          <label className="text-sm font-medium">Từ ngày<input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="mt-1.5 block h-10 w-full rounded-md border bg-background px-3"/></label>
          <label className="text-sm font-medium">Đến ngày<input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="mt-1.5 block h-10 w-full rounded-md border bg-background px-3"/></label>
          <Button onClick={() => void download()} disabled={busy || loading} className="gap-2"><ArrowDownToLine className="h-4 w-4"/>Tải Excel</Button>
        </div>
         <p className="mt-3 text-xs text-muted-foreground">Workbook dùng khách hàng liên kết bằng ID, đối soát nội bộ từ giao dịch–lượt gửi, và snapshot công suất được lưu tại thời điểm xuất. Đối soát ngân hàng/cổng thanh toán chưa được xác nhận nếu chưa có sao kê đối chiếu.</p>
      </section>
      <section className="overflow-hidden rounded-2xl border bg-card">
        <div className="flex items-center gap-2 border-b p-5"><ShieldCheck className="h-5 w-5 text-emerald-700"/><div><h2 className="font-bold">Quyền theo portal</h2><p className="mt-1 text-xs text-muted-foreground">Super Admin luôn có quyền. Tải xuống yêu cầu bật quyền xem.</p></div></div>
        {loading ? <p className="p-5 text-sm text-muted-foreground">Đang tải cấu hình…</p> : <div className="divide-y">
          {access.map((item) => <div key={item.role} className="grid grid-cols-[1fr_auto_auto] items-center gap-4 px-5 py-3 text-sm">
            <span className="font-medium">{labels[item.role] ?? item.role}</span>
            <label className="flex items-center gap-2"><input type="checkbox" checked={item.canView} disabled={item.role === "super_admin"} onChange={(e) => update(item.role, "canView", e.target.checked)}/>Xem</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={item.canDownload} disabled={item.role === "super_admin" || !item.canView} onChange={(e) => update(item.role, "canDownload", e.target.checked)}/>Tải xuống</label>
          </div>)}
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t p-5">
          <div className="text-sm" role={error ? "alert" : "status"}>{error && <span className="text-destructive">{error}</span>}{!error && message && <span className="text-emerald-700">{message}</span>}</div>
          <Button variant="outline" onClick={() => void saveAccess()} disabled={busy || loading}>Lưu quyền portal</Button>
        </div>
      </section>
    </>}
  </main>;
}
