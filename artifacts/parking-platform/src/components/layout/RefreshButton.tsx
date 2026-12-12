import { useEffect, useState } from "react";
import { useIsFetching } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { queryClient } from "@/query-client";
import { useAuthStore } from "@/store/auth-store";
import { bumpManualRefresh, markRefreshed, useLastRefreshedAt } from "@/lib/auto-refresh";

const isApiQuery = (key: readonly unknown[]) => typeof key[0] === "string" && key[0].startsWith("/api/");

/** Header button that reloads the current screen's data without reloading the browser. */
export function RefreshButton() {
  const fetching = useIsFetching({ predicate: (query) => isApiQuery(query.queryKey) });
  const lastRefreshedAt = useLastRefreshedAt();
  const [busy, setBusy] = useState(false);
  const refreshCurrentUser = useAuthStore((state) => state.refreshCurrentUser);

  // Remember when data on screen last finished loading.
  useEffect(() => { if (!fetching && !busy) markRefreshed(); }, [fetching, busy]);

  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    try {
      void refreshCurrentUser();
      window.dispatchEvent(new Event("parkos:portal-access-changed"));
      window.dispatchEvent(new Event("parkos:card-pass-access-changed"));
      const pending = queryClient.invalidateQueries({ predicate: (query) => isApiQuery(query.queryKey) });
      bumpManualRefresh();
      await pending;
    } finally {
      setBusy(false);
    }
  };

  const spinning = busy || fetching > 0;
  const time = new Date(lastRefreshedAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return (
    <button
      type="button"
      onClick={() => void refresh()}
      disabled={busy}
      title={`Làm mới dữ liệu màn hình này (cập nhật lúc ${time})`}
      aria-label="Làm mới dữ liệu"
      data-testid="button-header-refresh"
      className="flex h-10 min-w-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-border px-2.5 text-xs sm:h-8 sm:min-w-0 font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-70"
    >
      <RefreshCw className={`h-3.5 w-3.5 ${spinning ? "animate-spin" : ""}`} />
      <span className="hidden sm:inline">Làm mới</span>
      <span className="hidden text-[10px] font-normal xl:inline">{time}</span>
    </button>
  );
}
