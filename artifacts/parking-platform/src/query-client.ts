import { QueryClient } from "@tanstack/react-query";

export const queryClient = new QueryClient({
  // Short stale time so screens show changes made elsewhere without a browser reload.
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
});

/**
 * After any successful write to the API, mark cached API data stale. Queries on the
 * current screen refetch in the background right away; other screens refetch when
 * opened. This keeps lists (partners, parking sites, approvals, dashboards) current
 * after create/approve/update without reloading the page.
 */
export function installWriteInvalidation(eventName: string) {
  if (typeof window === "undefined") return;
  let timer: number | undefined;
  window.addEventListener(eventName, () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      void queryClient.invalidateQueries({
        predicate: (query) => {
          const head = query.queryKey[0];
          return typeof head === "string" && head.startsWith("/api/") && !head.startsWith("/api/auth/");
        },
      });
    }, 100);
  });
}

type AuthCacheUser = {
  id: number;
  role: string;
  partnerId?: number | null;
  parkingLotId?: number | null;
  assignedProvinces?: string[];
  assignedLanes?: string[];
  assignedInstallationIds?: number[];
  status?: string;
} | null;

function authScope(user: AuthCacheUser) {
  if (!user) return null;
  return JSON.stringify([
    user.id, user.role, user.partnerId ?? null, user.parkingLotId ?? null, user.status ?? null,
    [...(user.assignedProvinces ?? [])].sort(),
    [...(user.assignedLanes ?? [])].sort(),
    [...(user.assignedInstallationIds ?? [])].sort((a, b) => a - b),
  ]);
}

export function clearQueriesWhenAuthScopeChanges(
  previousUser: AuthCacheUser,
  previousToken: string | null,
  nextUser: AuthCacheUser,
  nextToken: string | null,
) {
  if (previousToken !== nextToken || authScope(previousUser) !== authScope(nextUser)) {
    const cancellation = queryClient.cancelQueries();
    queryClient.clear();
    void cancellation;
  }
}
