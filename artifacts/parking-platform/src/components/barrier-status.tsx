import { useEffect, useState } from "react";
import { DoorOpen, Loader2 } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

/** What the server answers when it is asked to open a lane barrier. */
export type BarrierOpenResult = {
  status: "queued" | "disabled" | "manual" | "no_barrier" | "unsupported" | "no_lane";
  commandId?: number;
  agentOnline?: boolean;
  message: string;
};

type CommandState = { status: string; message: string };
const FINAL = new Set(["opened", "failed", "expired", "unknown"]);
const apiBase = import.meta.env.VITE_API_BASE_URL ?? "";

/**
 * Shows what happened to a barrier open request: sent, opened, or why the operator must open it at the gate.
 * Follows the command for up to 20 seconds.
 */
export function BarrierStatus({ result, className = "" }: { result: BarrierOpenResult | null | undefined; className?: string }) {
  const token = useAuthStore((state) => state.token);
  const [state, setState] = useState<CommandState | null>(null);
  const commandId = result?.status === "queued" ? result.commandId : undefined;

  useEffect(() => {
    setState(null);
    if (!commandId) return;
    let stopped = false;
    const started = Date.now();
    const poll = async () => {
      while (!stopped && Date.now() - started < 20_000) {
        try {
          const response = await fetch(`${apiBase}/api/lane-equipment/barrier-commands/${commandId}`, {
            cache: "no-store", headers: token ? { Authorization: `Bearer ${token}` } : {},
          });
          if (response.ok) {
            const body = await response.json() as CommandState;
            if (!stopped) setState(body);
            if (FINAL.has(body.status)) return;
          }
        } catch { /* keep trying */ }
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
      if (!stopped) setState((current) => current && FINAL.has(current.status) ? current : { status: "unknown", message: "Chưa nhận kết quả mở barie. Kiểm tra barie tại chốt." });
    };
    void poll();
    return () => { stopped = true; };
  }, [commandId, token]);

  if (!result) return null;
  const status = state?.status ?? (result.status === "queued" ? "pending" : result.status);
  const message = state?.message ?? result.message;
  const tone = status === "opened" ? "border-emerald-300 bg-emerald-50 text-emerald-900"
    : status === "pending" || status === "sent" ? "border-sky-300 bg-sky-50 text-sky-900"
      : status === "no_barrier" || status === "manual" || status === "disabled" ? "border-border bg-muted/40 text-muted-foreground"
        : "border-amber-300 bg-amber-50 text-amber-900";
  return (
    <p role="status" data-testid="barrier-status" data-status={status} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${tone} ${className}`}>
      {status === "pending" || status === "sent" ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <DoorOpen className="h-4 w-4 shrink-0" />}
      <span>{message}</span>
    </p>
  );
}
