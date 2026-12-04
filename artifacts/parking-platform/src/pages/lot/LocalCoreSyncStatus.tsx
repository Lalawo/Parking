import { useEffect, useState } from "react";
import { autoRefreshAllowed } from "@/lib/auto-refresh";
import { Cloud, CloudOff, Database, RefreshCw } from "lucide-react";

type CoreStatus = {
  localCore: "ready" | "unavailable";
  cloud: "online" | "offline" | "not_configured";
  pendingCount: number;
  failedCount: number;
  acknowledgedCount: number;
};

const coreUrl = import.meta.env.VITE_API_BASE_URL ?? "";

export function LocalCoreSyncStatus({ eventState, eventId }: { eventState?: string; eventId?: string }) {
  const [status, setStatus] = useState<CoreStatus | null>(null);
  const [resolvedEventState, setResolvedEventState] = useState(eventState);
  useEffect(() => {
    let alive = true;
    setResolvedEventState(eventState);
    const refresh = async () => {
      try {
        const response = await fetch(`${coreUrl}/api/local-core/status`, { cache: "no-store" });
        if (!response.ok) throw new Error("Local Core unavailable");
        const body = await response.json() as CoreStatus;
        if (alive) setStatus(body);
      } catch {
        if (alive) setStatus({ localCore: "unavailable", cloud: "offline", pendingCount: 0, failedCount: 0, acknowledgedCount: 0 });
      }
      if (eventId) {
        try {
          const eventResponse = await fetch(`${coreUrl}/api/local-core/events/${eventId}`, { cache: "no-store" });
          if (eventResponse.ok && alive) {
            const event = await eventResponse.json() as { syncState?: string };
            setResolvedEventState(event.syncState);
          }
        } catch { /* status panel already distinguishes local service reachability */ }
      }
    };
    void refresh();
    const timer = window.setInterval(() => { if (autoRefreshAllowed()) void refresh(); }, 300_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [eventId, eventState]);

  const offline = status?.cloud !== "online";
  const Icon = status?.localCore === "ready" ? offline ? CloudOff : Cloud : Database;
  const eventText = resolvedEventState === "cloud_confirmed" ? "Sự kiện đã được Cloud xác nhận" :
    resolvedEventState === "sync_error" ? "Lỗi đồng bộ — sự kiện vẫn được lưu tại bãi" :
    resolvedEventState === "pending_sync" || resolvedEventState === "local_saved" ? "Đã lưu tại bãi · đang chờ đồng bộ" : null;
  return (
    <div data-testid="local-core-sync-status" role="status" className={`mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3 text-xs ${status?.localCore === "ready" ? "border-border bg-card" : "border-amber-500/40 bg-amber-500/10"}`}>
      <span className="inline-flex items-center gap-2 font-semibold"><Icon className="h-4 w-4" />Local Core: {status?.localCore === "ready" ? "đang hoạt động trong mạng bãi" : status ? "không kết nối được" : "đang kiểm tra…"}</span>
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">{offline ? <CloudOff className="h-3.5 w-3.5" /> : <Cloud className="h-3.5 w-3.5" />}Cloud: {status?.cloud === "online" ? "đã kết nối" : status?.cloud === "not_configured" ? "chưa cấu hình" : "ngoại tuyến"}</span>
      {status && <span className="inline-flex items-center gap-1.5 text-muted-foreground"><RefreshCw className="h-3.5 w-3.5" />Chờ đồng bộ: {status.pendingCount} · Lỗi/xung đột: {status.failedCount} · Đã xác nhận: {status.acknowledgedCount}</span>}
      {eventText && <strong data-testid="local-event-sync-state" className="text-foreground">{eventText}</strong>}
    </div>
  );
}
