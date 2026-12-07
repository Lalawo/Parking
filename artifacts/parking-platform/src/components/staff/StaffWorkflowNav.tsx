import { Activity, ArrowDownToLine, ArrowUpFromLine, Car, Clock3, LayoutDashboard, ScanLine, ScrollText, Ticket } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { useAuthStore } from "@/store/auth-store";
import { canAccessPortalPath } from "@/store/portal-access";

const workflow = [
  { href: "/staff/dashboard", label: "Tổng quan", icon: LayoutDashboard },
  { href: "/staff/operations-center", label: "Vận hành", icon: Activity },
  { href: "/staff/entry", label: "Xe vào", icon: ArrowDownToLine },
  { href: "/staff/exit", label: "Xe ra", icon: ArrowUpFromLine },
  { href: "/staff/lookup", label: "Tra cứu xe", icon: Car },
  { href: "/staff/cards/verify", label: "Xác minh thẻ", icon: ScanLine },
  { href: "/vehicle-cards", label: "Thẻ / pass", icon: Ticket },
  { href: "/staff/card-pass/access-history", label: "Lịch sử xác thực", icon: ScrollText },
  { href: "/staff/shifts", label: "Ca & tiền", icon: Clock3 },
] as const;

export function StaffWorkflowNav({ current }: { current: string }) {
  const { user, token } = useAuthStore();
  const cardPassAccess = useQuery({
    queryKey: ["staff-workflow-card-pass-access", user?.id],
    enabled: user?.role === "staff" && !!token,
    staleTime: 0,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/tickets/portal-access/me", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal,
      });
      if (!response.ok) throw new Error("Không xác minh được quyền Card & Pass.");
      return response.json() as Promise<{ enabled: boolean }>;
    },
  });
  if (!user || user.role !== "staff") return null;
  const available = workflow.filter((item) =>
    canAccessPortalPath(user, item.href)
    && (!["/vehicle-cards", "/staff/card-pass/access-history"].includes(item.href) || cardPassAccess.data?.enabled === true)
  );
  return <nav aria-label="Quy trình Local Operator" className="rounded-2xl border border-border bg-card p-2" data-testid="staff-workflow-nav">
    <div className="flex gap-2 overflow-x-auto pb-0.5">
      {available.map(({ href, label, icon: Icon }) => {
        const active = href === current;
        return <Link key={href} href={href} aria-current={active ? "page" : undefined}
          data-testid={`staff-flow-${href.split("/").filter(Boolean).at(-1)}`}
          className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
          <Icon className="h-4 w-4" aria-hidden="true" />{label}
        </Link>;
      })}
    </div>
  </nav>;
}
