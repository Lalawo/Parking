import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, AlertTriangle, CircleDashed } from "lucide-react";

type Check = { key: string; label: string; ok: boolean; detail: string; blocking: boolean };
type Readiness = { lotId: number; siteCode: string | null; status: string; ready: boolean; checks: Check[] };

/** Checklist of what a lot still needs before staff can handle vehicles on site. */
export function LotReadiness({ lotId, title = "Sẵn sàng vận hành" }: { lotId: number; title?: string }) {
  const { data, isLoading, isError } = useQuery<Readiness>({
    queryKey: ["/api/parking-lots", lotId, "readiness"],
    queryFn: async () => {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-lots/${lotId}/readiness`);
      if (!response.ok) throw new Error("Không tải được trạng thái sẵn sàng.");
      return response.json();
    },
    enabled: lotId > 0,
  });
  if (isLoading) return <div className="rounded-xl border border-border p-3 text-xs text-muted-foreground">Đang kiểm tra điều kiện vận hành…</div>;
  if (isError || !data) return <div className="rounded-xl border border-border p-3 text-xs text-muted-foreground">Không tải được điều kiện vận hành của bãi.</div>;
  return (
    <div className="rounded-xl border border-border bg-card p-3" data-testid="lot-readiness">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">{title}</span>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${data.ready ? "bg-emerald-500/10 text-emerald-500" : "bg-amber-500/10 text-amber-500"}`}>
          {data.ready ? "Đủ điều kiện" : "Còn thiếu"}
        </span>
      </div>
      <ul className="space-y-1.5">
        {data.checks.map((check) => (
          <li key={check.key} className="flex items-start gap-2 text-xs">
            {check.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
              : check.blocking ? <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
              : <CircleDashed className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
            <span className="min-w-0">
              <span className={check.ok ? "text-foreground" : "font-semibold text-foreground"}>{check.label}</span>
              <span className="block text-muted-foreground">{check.detail}{!check.ok && !check.blocking ? " · nên bổ sung" : ""}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
