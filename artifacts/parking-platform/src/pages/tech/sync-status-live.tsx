import { useEffect, useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";
import type { LocalInstallationDetail, LocalInstallationSyncEvent } from "@workspace/api-client-react";

const API = import.meta.env.VITE_API_BASE_URL ?? "";
const dateTime = (value?: string | null) => value
  ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short", hour12: false }).format(new Date(value))
  : "—";

export default function TechnicalSyncStatus() {
  const { user, token } = useAuthStore();
  const ids = user?.assignedInstallationIds ?? [];
  const idsKey = [...ids].sort((a, b) => a - b).join(",");
  const [installations, setInstallations] = useState<LocalInstallationDetail[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    if (!token || !idsKey) { setInstallations([]); setLoading(false); return () => { active = false; }; }
    setLoading(true);
    setError("");
    void Promise.all(idsKey.split(",").map(async (id) => {
      const response = await fetch(`${API}/api/local-core/installations/${id}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? `Không tải được Local Installation #${id}.`);
      return body as LocalInstallationDetail;
    })).then((data) => { if (active) setInstallations(data); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Không tải được trạng thái đồng bộ."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, idsKey, reload]);

  const events = installations.flatMap((installation) => installation.recentEvents.map((event) => ({ installation, event })))
    .sort((a, b) => new Date(b.event.receivedAt).getTime() - new Date(a.event.receivedAt).getTime());
  const conflicts = installations.reduce((sum, installation) => sum + (installation.conflictCount ?? 0), 0);
  const errors = installations.reduce((sum, installation) => sum + installation.errorCount, 0);

  return <main className="space-y-5" data-testid="technical-sync-status">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Technical Admin · Local Core</p><h1 className="mt-1 text-2xl font-bold">Trạng thái đồng bộ &amp; xung đột</h1><p className="mt-1 text-sm text-muted-foreground">Theo dõi biên nhận thật của các Local Installation được gán; trang này không tự gửi lại batch.</p></div><button type="button" onClick={() => setReload((value) => value + 1)} disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />Tải lại</button></header>
    {error && <div role="alert" className="flex items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"><AlertCircle className="h-4 w-4" />{error}</div>}
    {!idsKey ? <p role="status" className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Tài khoản chưa được gán Local Installation nào.</p>
      : loading && !installations.length ? <p role="status" className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Đang tải biên nhận đồng bộ…</p>
      : error && !installations.length ? <div className="rounded-xl border border-border bg-card p-8 text-center"><p className="font-semibold">Chưa tải được trạng thái</p><button type="button" onClick={() => setReload((value) => value + 1)} className="mt-3 rounded-lg border px-3 py-2 text-sm font-semibold">Thử lại</button></div>
      : <><section className="grid gap-3 sm:grid-cols-3"><article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Local Installation được gán</p><p className="mt-2 text-2xl font-bold">{installations.length}</p></article><article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Xung đột đang ghi nhận</p><p className="mt-2 text-2xl font-bold">{conflicts}</p></article><article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Lỗi đồng bộ</p><p className="mt-2 text-2xl font-bold">{errors}</p></article></section>
        <section className="overflow-hidden rounded-2xl border border-border bg-card"><div className="border-b border-border p-4"><h2 className="font-bold">Biên nhận đồng bộ gần đây</h2><p className="mt-1 text-xs text-muted-foreground">Tối đa 40 biên nhận mỗi Local Installation theo API.</p></div>
          {events.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">Chưa có biên nhận đồng bộ trong các Local Installation được gán.</p>
            : <div className="overflow-x-auto"><table className="w-full min-w-[780px] text-left text-sm"><thead className="bg-secondary/40 text-xs text-muted-foreground"><tr><th className="p-3">Event ID</th><th>Local / bãi</th><th>Loại</th><th>Phiên Local</th><th>Kết quả</th><th>Lý do</th><th>Nhận lúc</th></tr></thead><tbody>{events.map(({ installation, event }: { installation: LocalInstallationDetail; event: LocalInstallationSyncEvent }) => <tr key={`${installation.id}-${event.eventId}`} className="border-t border-border"><td className="p-3 font-mono text-xs">{event.eventId}</td><td>{installation.name}<span className="block text-xs text-muted-foreground">{installation.lotName}</span></td><td>{event.eventType}</td><td className="font-mono text-xs">{event.localSessionId}</td><td><span className={`rounded-full px-2 py-1 text-xs ${event.status === "accepted" || event.status === "duplicate" ? "bg-emerald-500/10 text-emerald-700" : event.status === "conflict" || event.status === "failed" ? "bg-rose-500/10 text-rose-700" : "bg-amber-500/10 text-amber-800"}`}>{event.status}</span></td><td className="max-w-[220px] whitespace-normal text-xs">{event.reason ?? "—"}</td><td>{dateTime(event.receivedAt)}</td></tr>)}</tbody></table></div>}
        </section></>}
  </main>;
}
