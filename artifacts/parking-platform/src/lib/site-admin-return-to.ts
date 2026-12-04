import type { UserRole } from "@workspace/api-client-react";
import { PORTAL_ROUTE_ACCESS } from "@/store/portal-routes";

export const SITE_ADMIN_RETURN_TO_KEY = "parkos_site_admin_return_to";

function safeSiteAdminDestination(value: string | null): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f]/.test(value)) {
    return null;
  }

  try {
    const destination = new URL(value, window.location.origin);
    if (destination.origin !== window.location.origin) return null;
    const allowedRoles = PORTAL_ROUTE_ACCESS[destination.pathname as keyof typeof PORTAL_ROUTE_ACCESS] as readonly string[] | undefined;
    if (!allowedRoles?.includes("lot_admin")) return null;
    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return null;
  }
}

export function rememberSiteAdminReturnTo(value: string): void {
  const destination = safeSiteAdminDestination(value);
  if (destination) sessionStorage.setItem(SITE_ADMIN_RETURN_TO_KEY, destination);
  else sessionStorage.removeItem(SITE_ADMIN_RETURN_TO_KEY);
}

export function clearSiteAdminReturnTo(): void {
  sessionStorage.removeItem(SITE_ADMIN_RETURN_TO_KEY);
}

export function consumeSiteAdminReturnTo(role: UserRole): string | null {
  const candidate = sessionStorage.getItem(SITE_ADMIN_RETURN_TO_KEY);
  sessionStorage.removeItem(SITE_ADMIN_RETURN_TO_KEY);
  if (role !== "lot_admin") return null;
  return safeSiteAdminDestination(candidate);
}
