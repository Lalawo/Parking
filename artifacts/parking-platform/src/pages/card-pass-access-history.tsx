import { useEffect, useMemo, useState } from "react";
import { Download, RefreshCw, Search } from "lucide-react";
import { serializeCsv } from "@/lib/safe-csv";
import { useAuthStore } from "@/store/auth-store";
import { StaffWorkflowNav } from "@/components/staff/StaffWorkflowNav";

const API = import.meta.env.VITE_API_BASE_URL ?? "";
type EventRow = {
  eventId: string; lotId: number; lotName: string; laneKey: string; credentialHint: string;
  passId: number | null; plateNumber: string | null; ticketNumber: string | null;
  decision: "allow" | "deny"; reason: string; occurredAt: string;
};
type Lot = { id: number; name: string };
const laneLabel = (key: string) => {
  const match = key.match(/^(\d+):(entry|exit):(\d+)$/);
  return match ? `${match[2] === "entry" ? "Làn vào" : "Làn ra"} ${match[3]}` : key;
};

export default function CardPassAccessHistoryPage() {
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const [rows, setRows] = useState<EventRow[]>([]);
  const [lots, setLots] = useState<Lot[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [lotId, setLotId] = useState("");
  const [laneKey, setLaneKey] = useState("");
  const [decision, setDecision] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const headers = { Authorization: `Bearer ${token ?? ""}` };
  const lanes = user?.role === "staff"
    ? (user.assignedLanes ?? []).filter((key) => !user.parkingLotId || key.startsWith(`${user.parkingLotId}:`))
    : [];

  useEffect(() => {
    if (!token || !["super_admin", "partner_admin", "lot_admin"].includes(user?.role ?? "")) return;
    void fetch(`${API}/api/parking-lots`, { headers, cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (response.ok && Array.isArray(body)) setLots(body.map((lot) => ({ id: lot.id, name: lot.name })));
      }).catch(() => {});
  }, [token, user?.role]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (lotId) params.set("lotId", lotId);
    if (laneKey) params.set("laneKey", laneKey);
    if (decision) params.set("decision", decision);
    if (query.trim()) params.set("q", query.trim());
    setLoading(true); setError("");
    void fetch(`${API}/api/tickets/access-history?${params}`, { headers, cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được lịch sử xác thực.");
        if (active) setRows(body);
      }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Không tải được dữ liệu."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, user?.role, from, to, lotId, laneKey, decision, query, refresh]);

  const downloadCsv = () => {
    const csv = serializeCsv([
      ["Thời điểm", "Bãi", "Làn", "Biển số", "Mã vé", "Credential", "Kết quả", "Lý do"],
      ...rows.map((row) => [new Date(row.occurredAt).toLocaleString("vi-VN"), row.lotName, laneLabel(row.laneKey),
        row.plateNumber ?? "", row.ticketNumber ?? "", row.credentialHint,
        row.decision === "allow" ? "Cho phép" : "Từ chối", row.reason]),
    ]);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = "card-pass-access-history.csv"; anchor.click();
    URL.revokeObjectURL(url);
  };

  const canSelectLot = user?.role === "super_admin" || user?.role === "partner_admin";
  const title = useMemo(() => user?.role === "staff" ? "Lịch sử xác thực tại làn được giao" : "Lịch sử xác thực thẻ và biển số", [user?.role]);
  const allowedCount = rows.filter((row) => row.decision === "allow").length;
  const deniedCount = rows.length - allowedCount;
  return <main className="space-y-5 p-5 sm:p-8">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">CARD & PASS · AUDIT ACCESS</p><h1 className="mt-1 text-2xl font-black">{title}</h1><p className="mt-1 text-sm text-muted-foreground">Chỉ lưu mã credential đã băm; không xuất số thẻ hoặc dữ liệu chủ xe.</p></div>
      <div className="flex gap-2"><button onClick={() => setRefresh((value) => value + 1)} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"><RefreshCw className="h-4 w-4" />Làm mới</button><button onClick={downloadCsv} disabled={!rows.length} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Download className="h-4 w-4" />Xuất CSV</button></div>
    </header>
    <StaffWorkflowNav current="/staff/card-pass/access-history" />
    <section aria-label="Tóm tắt kết quả lọc" className="grid gap-3 sm:grid-cols-3" data-testid="staff-access-history-summary">
      <article className="rounded-xl border bg-card p-4"><p className="text-xs font-semibold text-muted-foreground">Sự kiện trong kết quả</p><p className="mt-2 text-2xl font-extrabold tabular-nums">{loading ? "—" : rows.length}</p><p className="mt-1 text-xs text-muted-foreground">Theo bộ lọc hiện tại</p></article>
      <article className="rounded-xl border border-emerald-700/20 bg-emerald-700/[0.04] p-4"><p className="text-xs font-semibold text-emerald-800">Được phép</p><p className="mt-2 text-2xl font-extrabold tabular-nums text-emerald-800">{loading ? "—" : allowedCount}</p><p className="mt-1 text-xs text-muted-foreground">Xác thực credential thành công</p></article>
      <article className="rounded-xl border border-destructive/20 bg-destructive/[0.04] p-4"><p className="text-xs font-semibold text-destructive">Bị từ chối</p><p className="mt-2 text-2xl font-extrabold tabular-nums text-destructive">{loading ? "—" : deniedCount}</p><p className="mt-1 text-xs text-muted-foreground">Cần xem lý do và xử lý tại làn</p></article>
    </section>
    <section className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6">
      <label className="text-xs text-muted-foreground">Từ ngày<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <label className="text-xs text-muted-foreground">Đến ngày<input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      {canSelectLot && <label className="text-xs text-muted-foreground">Bãi xe<select value={lotId} onChange={(event) => setLotId(event.target.value)} className="mt-1 w-full rounded-md border bg-background p-2 text-sm"><option value="">Tất cả bãi trong phạm vi</option>{lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}</select></label>}
      {user?.role === "staff" ? <label className="text-xs text-muted-foreground">Làn<select value={laneKey} onChange={(event) => setLaneKey(event.target.value)} className="mt-1 w-full rounded-md border bg-background p-2 text-sm"><option value="">Tất cả làn được giao</option>{lanes.map((lane) => <option key={lane} value={lane}>{laneLabel(lane)}</option>)}</select></label>
        : <label className="text-xs text-muted-foreground">Mã làn<input value={laneKey} onChange={(event) => setLaneKey(event.target.value)} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" placeholder="vd. 12:entry:1" /></label>}
      <label className="text-xs text-muted-foreground">Kết quả<select value={decision} onChange={(event) => setDecision(event.target.value)} className="mt-1 w-full rounded-md border bg-background p-2 text-sm"><option value="">Tất cả</option><option value="allow">Cho phép</option><option value="deny">Từ chối</option></select></label>
      <label className="text-xs text-muted-foreground">Tra cứu<input value={query} onChange={(event) => setQuery(event.target.value)} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" placeholder="Biển số, mã vé, sự kiện" /></label>
    </section>
    {error && <p role="alert" className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
    <section className="overflow-x-auto rounded-xl border bg-card">
      <div className="flex items-center justify-between border-b p-4"><h2 className="font-bold">Sự kiện xác thực</h2><span className="text-xs text-muted-foreground">{loading ? "Đang tải…" : `${rows.length} sự kiện`}</span></div>
      <table className="w-full min-w-[980px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="p-3">Thời điểm</th><th>Bãi / làn</th><th>Biển số / vé</th><th>Credential</th><th>Kết quả</th><th>Lý do</th></tr></thead><tbody>
        {rows.map((row) => <tr key={row.eventId} className="border-b last:border-0"><td className="p-3">{new Date(row.occurredAt).toLocaleString("vi-VN")}</td><td>{row.lotName}<small className="block text-muted-foreground">{laneLabel(row.laneKey)}</small></td><td>{row.plateNumber ?? "Không đối chiếu được"}<small className="block text-muted-foreground">{row.ticketNumber ?? `Sự kiện ${row.eventId.slice(0, 8)}`}</small></td><td>{row.credentialHint}</td><td><span className={row.decision === "allow" ? "font-bold text-emerald-700" : "font-bold text-destructive"}>{row.decision === "allow" ? "Cho phép" : "Từ chối"}</span></td><td>{row.reason}</td></tr>)}
        {!loading && rows.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">Chưa có sự kiện xác thực trong phạm vi được phân quyền.</td></tr>}
      </tbody></table>
    </section>
  </main>;
}
