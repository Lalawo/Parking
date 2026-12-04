import { useSyncExternalStore } from "react";

/**
 * Automatic background refresh (polling, refresh on tab focus) only runs in the
 * Local Operator portal (/staff/...), where screens must follow vehicles live.
 * Every other portal refreshes on the header "Làm mới" button, or right after
 * the user's own create/update/delete actions.
 */
export function autoRefreshAllowed() {
  if (typeof window === "undefined") return true;
  const base = (import.meta.env.BASE_URL ?? "/").replace(/\/$/, "");
  const path = window.location.pathname.slice(base.length) || "/";
  return path.startsWith("/staff/");
}

// Manual refresh: a counter the page container uses as its key, so pages that
// load data in their own effects reload too.
let refreshToken = 0;
let lastRefreshedAt = Date.now();
const listeners = new Set<() => void>();

export function bumpManualRefresh() {
  refreshToken += 1;
  lastRefreshedAt = Date.now();
  listeners.forEach((listener) => listener());
}

export function markRefreshed() {
  lastRefreshedAt = Date.now();
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useManualRefreshToken = () => useSyncExternalStore(subscribe, () => refreshToken);
export const useLastRefreshedAt = () => useSyncExternalStore(subscribe, () => lastRefreshedAt);
