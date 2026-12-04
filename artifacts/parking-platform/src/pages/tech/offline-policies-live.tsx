import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, RefreshCw, ShieldCheck } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";
import type { LocalInstallationDetail } from "@workspace/api-client-react";

type OfflineMode = "deny_all" | "cached_valid_passes";
const API = import.meta.env.VITE_API_BASE_URL ?? "";
const modeLabels: Record<OfflineMode, string> = {
  deny_all: "Từ chối toàn bộ khi ngoại tuyến",
  cached_valid_passes: "Cho phép vé hợp lệ đã lưu cục bộ",
};
const dateTime = (value?: string | null) => value
  ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short", hour12: false }).format(new Date(value))
  : "Chưa ghi nhận";

export default function TechnicalOfflinePolicies() {
  const { user, token } = useAuthStore();
  const installationIds = user?.assignedInstallationIds ?? [];
  const idsKey = useMemo(() => [...installationIds].sort((a, b) => a - b).join(","), [installationIds]);
  const [rows, setRows] = useState<LocalInstallationDetail[]>([]);
  const [drafts, setDrafts] = useState<Record<number, OfflineMode>>({});
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [successId, setSuccessId] = useState<number | null>(null);

  const load = async () => {
    if (!token || !idsKey) { setRows([]); setDrafts({}); setLoading(false); return; }
    setLoading(true);
    setError("");
    try {
      const ids = idsKey.split(",").map(Number);
      const results = await Promise.all(ids.map(async (id) => {
        const response = await fetch(`${API}/api/local-core/installations/${id}`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? `Không tải được Local Installation #${id}.`);
        return body as LocalInstallationDetail;
      }));
      setRows(results);
      setDrafts(Object.fromEntries(results.map((installation) => [installation.id, installation.offlineAccessMode])));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không tải được chính sách ngoại tuyến.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [token, idsKey]);

  const save = async (installation: LocalInstallationDetail) => {
    const offlineAccessMode = drafts[installation.id];
    if (!token || !offlineAccessMode || offlineAccessMode === installation.offlineAccessMode || savingId !== null) return;
    setSavingId(installation.id);
    setError("");
    setSuccessId(null);
    try {
      const response = await fetch(`${API}/api/local-core/installations/${installation.id}/offline-access-policy`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ offlineAccessMode }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không lưu được chính sách ngoại tuyến.");
      setRows((current) => current.map((row) => row.id === installation.id
        ? { ...row, offlineAccessMode: body.offlineAccessMode }
        : row));
      setDrafts((current) => ({ ...current, [installation.id]: body.offlineAccessMode }));
      setSuccessId(installation.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lưu được chính sách ngoại tuyến.");
    } finally {
      setSavingId(null);
    }
  };

  return <main className="space-y-5" data-testid="technical-offline-policies">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Technical Admin · Local Core</p><h1 className="mt-1 text-2xl font-bold">Chính sách truy cập ngoại tuyến</h1><p className="mt-1 max-w-3xl text-sm text-muted-foreground">Xem và cập nhật cách Local xử lý quyền vào bãi khi mất kết nối, chỉ với các Local Installation đã được phân công.</p></div>
      <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />Tải lại</button>
    </header>
    <section role="note" className="flex gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4 text-sm text-muted-foreground"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" /><p><strong className="text-foreground">Lưu ý an toàn:</strong> “Từ chối toàn bộ” chặn xác thực ngoại tuyến. “Vé hợp lệ đã lưu cục bộ” chỉ cho phép thẻ/vé còn hạn trong bộ nhớ Local; thay đổi chỉ có hiệu lực sau khi API xác nhận.</p></section>
    {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
    {loading ? <p role="status" className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Đang tải chính sách theo phân công…</p>
      : !idsKey ? <p role="status" className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Tài khoản chưa được gán Local Installation nào.</p>
      : error && rows.length === 0 ? <div className="rounded-xl border border-border bg-card p-8 text-center"><p className="font-semibold">Chưa tải được danh sách chính sách</p><button type="button" onClick={() => void load()} className="mt-3 rounded-lg border px-3 py-2 text-sm font-semibold">Thử lại</button></div>
      : rows.length === 0 ? <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Không có Local Installation trong phạm vi được cấp.</p>
      : <section className="space-y-3">{rows.map((installation) => {
        const draft = drafts[installation.id] ?? installation.offlineAccessMode;
        const changed = draft !== installation.offlineAccessMode;
        return <article key={installation.id} className="rounded-2xl border border-border bg-card p-4 sm:p-5">
          <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-mono text-muted-foreground">Local #{installation.id} · Bãi #{installation.lotId}</p><h2 className="mt-1 text-lg font-bold">{installation.name}</h2><p className="text-sm text-muted-foreground">{installation.lotName} · {installation.partnerName} · {installation.city}</p></div><span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-semibold">{installation.status}</span></header>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3"><div><dt className="text-muted-foreground">Heartbeat</dt><dd className="mt-1 font-medium">{dateTime(installation.lastHeartbeatAt)}</dd></div><div><dt className="text-muted-foreground">Đồng bộ gần nhất</dt><dd className="mt-1 font-medium">{dateTime(installation.lastSyncAt)}</dd></div><div><dt className="text-muted-foreground">Lỗi / xung đột đang chờ</dt><dd className="mt-1 font-medium">{installation.errorCount} / {installation.conflictCount ?? 0}</dd></div></dl>
          <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-border pt-4"><label className="min-w-[260px] flex-1 text-sm font-medium">Chế độ xác thực khi ngoại tuyến<select value={draft} onChange={(event) => setDrafts((current) => ({ ...current, [installation.id]: event.target.value as OfflineMode }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3"><option value="deny_all">{modeLabels.deny_all}</option><option value="cached_valid_passes">{modeLabels.cached_valid_passes}</option></select></label><button type="button" onClick={() => void save(installation)} disabled={!changed || savingId !== null} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">{savingId === installation.id ? "Đang lưu…" : successId === installation.id ? <><Check className="h-4 w-4" />Đã lưu</> : "Lưu chính sách"}</button>{changed && <span className="text-xs text-amber-700">Có thay đổi chưa lưu</span>}</div>
          <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" />Chính sách hiện tại: {modeLabels[installation.offlineAccessMode]}</p>
        </article>;
      })}</section>}
  </main>;
}
