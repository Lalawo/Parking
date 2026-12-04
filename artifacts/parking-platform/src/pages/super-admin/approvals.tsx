import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Building2, MapPin, RefreshCw } from "lucide-react";
import { useListPartners, useListParkingLots } from "@workspace/api-client-react";
import PartnerApproval from "@/pages/super-admin/partner-approval";
import LotApproval from "@/pages/super-admin/lot-approval";

type ApprovalQueue = "partners" | "lots";

export default function SuperAdminApprovals() {
  const [location] = useLocation();
  const [queue, setQueue] = useState<ApprovalQueue>(
    location.endsWith("/lot-approval") ? "lots" : "partners",
  );
  const queryClient = useQueryClient();
  const { data: partners = [] } = useListPartners() as any;
  const { data: lots = [] } = useListParkingLots() as any;

  const pendingPartners = (partners as Array<{ status: string }>).filter(
    (partner) => !["active", "rejected", "suspended"].includes(partner.status),
  ).length;
  const pendingLots = (lots as Array<{ status: string }>).filter(
    (lot) => !["active", "inactive", "maintenance", "rejected"].includes(lot.status),
  ).length;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["/api/partners"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/parking-lots"] });
  };

  return (
    <main className="space-y-5" data-testid="super-admin-approvals">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-primary">Đối tác & bãi giữ xe</p>
          <h1 className="mt-1 text-2xl font-black text-foreground">Duyệt hồ sơ</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Tiếp nhận và xét duyệt hồ sơ đối tác, bãi xe tại cùng một nơi.
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          className="flex items-center gap-2 rounded-xl border border-border bg-secondary px-4 py-2 text-sm font-bold text-muted-foreground transition-colors hover:bg-secondary/70"
          data-testid="button-refresh-approval-queues"
        >
          <RefreshCw className="h-4 w-4" />
          Làm mới
        </button>
      </header>

      <section className="grid gap-3 sm:grid-cols-2" aria-label="Hồ sơ đang chờ">
        <button
          type="button"
          onClick={() => setQueue("partners")}
          aria-pressed={queue === "partners"}
          className={`flex items-center gap-4 rounded-2xl border p-4 text-left transition-colors ${
            queue === "partners" ? "border-primary/50 bg-primary/5" : "border-border bg-card hover:bg-secondary/30"
          }`}
          data-testid="tab-approval-partners"
        >
          <Building2 className="h-8 w-8 text-sky-500" />
          <span className="flex-1">
            <span className="block text-sm font-semibold">Đối tác</span>
            <span className="text-xs text-muted-foreground">Hồ sơ doanh nghiệp đăng ký</span>
          </span>
          <span className="rounded-full bg-amber-500/10 px-3 py-1 text-sm font-bold text-amber-700 dark:text-amber-300">
            {pendingPartners} chờ duyệt
          </span>
        </button>
        <button
          type="button"
          onClick={() => setQueue("lots")}
          aria-pressed={queue === "lots"}
          className={`flex items-center gap-4 rounded-2xl border p-4 text-left transition-colors ${
            queue === "lots" ? "border-primary/50 bg-primary/5" : "border-border bg-card hover:bg-secondary/30"
          }`}
          data-testid="tab-approval-lots"
        >
          <MapPin className="h-8 w-8 text-emerald-500" />
          <span className="flex-1">
            <span className="block text-sm font-semibold">Bãi xe</span>
            <span className="text-xs text-muted-foreground">Bãi do đối tác đăng ký</span>
          </span>
          <span className="rounded-full bg-amber-500/10 px-3 py-1 text-sm font-bold text-amber-700 dark:text-amber-300">
            {pendingLots} chờ duyệt
          </span>
        </button>
      </section>

      <section aria-label={queue === "partners" ? "Danh sách duyệt đối tác" : "Danh sách duyệt bãi xe"}>
        {queue === "partners" ? <PartnerApproval embedded /> : <LotApproval embedded />}
      </section>
    </main>
  );
}
