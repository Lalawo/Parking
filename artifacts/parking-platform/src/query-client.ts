import { QueryClient } from "@tanstack/react-query";

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 300_000 } },
});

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
