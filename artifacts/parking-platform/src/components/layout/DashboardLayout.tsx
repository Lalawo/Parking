import { useEffect, useMemo, useRef, useState } from "react";
import { autoRefreshAllowed } from "@/lib/auto-refresh";
import { Link, useLocation, useSearch } from "wouter";
import { AnimatePresence, motion } from "framer-motion";
import { Car, ChevronDown, ChevronRight, LogOut, Menu, Search, Shield } from "lucide-react";
import { getListParkingLotsQueryKey, useListParkingLots } from "@workspace/api-client-react";
import type { ParkingLotDeploymentMode, UserRole } from "@workspace/api-client-react";
import { useAuthStore, ROLE_META } from "@/store/auth-store";
import { canAccessPortalRoute, hasAssignedPortalScope } from "@/store/portal-access";
import { subscribePortalAccessChanges } from "@/store/portal-access-events";
import { CARD_PASS_MODULE_PATHS, PORTAL_HOME, PORTAL_NAV_GROUPS, type PortalNavItem } from "@/store/portal-routes";
import { Button } from "@/components/ui/button";
import { RefreshButton } from "@/components/layout/RefreshButton";

const DEV_TEST_PORTALS = [
  { role: "super_admin", label: "Super Admin" },
  { role: "partner_admin", label: "Partner" },
  { role: "lot_admin", label: "Site Admin" },
  { role: "staff", label: "Operator" },
  { role: "technical_admin", label: "Kỹ thuật" },
] as const;

const PORTALS: Record<UserRole, { title: string; mapping: string }> = {
  super_admin: { title: "Cổng Quản trị nền tảng", mapping: "Vai trò hiện tại · super_admin" },
  partner_admin: { title: "Cổng Đối tác", mapping: "Vai trò hiện tại · partner_admin" },
  lot_admin: { title: "Site Admin · Quản trị bãi", mapping: "Phạm vi: một bãi xe · lot_admin" },
  staff: { title: "Local Operator · Tác nghiệp", mapping: "Phạm vi: công việc được cấp · staff" },
  technical_admin: { title: "Quản trị kỹ thuật & thiết lập", mapping: "Vai trò hiện tại · technical_admin" },
  support_noc: { title: "Support & NOC", mapping: "Chỉ đọc theo phạm vi tỉnh/thành được giao" },
  individual_customer: { title: "Cổng khách hàng", mapping: "Hồ sơ cá nhân · xe, vé và thanh toán" },
  business_customer_admin: { title: "Cổng doanh nghiệp", mapping: "Phạm vi dữ liệu của doanh nghiệp được liên kết" },
};

const DEPLOYMENT_MODE_LABELS: Record<ParkingLotDeploymentMode, string> = {
  SINGLE_LOCAL: "MODE 01 — Single Local",
  SITE_CORE_EDGE: "MODE 02 — Site Core + Multi-Edge",
  HIGH_AVAILABILITY: "MODE 03 — High Availability",
  MULTI_SITE: "MODE 04 — Multi-Site / Distributed",
};

const CARD_PASS_MODULE_ROUTES = new Set<string>(CARD_PASS_MODULE_PATHS);
const CUSTOMER_ROLES = new Set<string>(["individual_customer", "business_customer_admin"]);
const menuItemKey = (item: Pick<PortalNavItem, "path" | "query">) => `${item.path ?? ""}?${item.query ?? ""}`;

function normalizeMenuSearchText(value: string) {
  return value.toLocaleLowerCase("vi-VN")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/đ/g, "d");
}

export function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const search = useSearch();
  const pathMatchesMenu = (path: string | null | undefined) => Boolean(path && (
    location === path || (path === "/lot/customers" && ["/lot/vehicles", "/lot/vehicle-history"].includes(location))
  ));
  const { user, logout, token, loginAsTestRole } = useAuthStore();
  const [, setLocation] = useLocation();
  const role = (user?.role || "") as UserRole;
  const isLotAdmin = role === "lot_admin";
  const [openingTestPortal, setOpeningTestPortal] = useState<string | null>(null);
  const [testPortalError, setTestPortalError] = useState("");
  const [parking360Enabled, setParking360Enabled] = useState(role === "super_admin");
  const [vehicleCardsEnabled, setVehicleCardsEnabled] = useState(role === "super_admin");
  const [disabledFeatureMenuPaths, setDisabledFeatureMenuPaths] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    if (!token) { setDisabledFeatureMenuPaths([]); return () => { active = false; }; }
    const refresh = async () => {
      try {
        const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/platform-admin/runtime/features`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        if (!response.ok) throw new Error("Feature access could not be checked.");
        const result = await response.json();
        if (active) setDisabledFeatureMenuPaths(Array.isArray(result.disabledMenuPaths) ? result.disabledMenuPaths : []);
      } catch {
        if (active) setDisabledFeatureMenuPaths([]);
      }
    };
    const onVisible = () => { if (document.visibilityState === "visible" && autoRefreshAllowed()) void refresh(); };
    const poll = window.setInterval(() => { if (!autoRefreshAllowed()) return; void refresh(); }, 15_000);
    const unsubscribeAccessChanges = subscribePortalAccessChanges(role, undefined, refresh);
    document.addEventListener("visibilitychange", onVisible);
    void refresh();
    return () => {
      active = false;
      window.clearInterval(poll);
      unsubscribeAccessChanges();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [token]);
  useEffect(() => {
    let active = true;
    if (role === "super_admin") { setParking360Enabled(true); return; }
    setParking360Enabled(false);
    if (!token || CUSTOMER_ROLES.has(role)) return () => { active = false; };
    let latestRequest = 0;
    const refreshAccess = async () => {
      const requestId = ++latestRequest;
      try {
        const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-360-export/me-access`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        if (!response.ok) throw new Error("Could not verify Parking 360 access.");
        const access = await response.json();
        if (active && requestId === latestRequest) setParking360Enabled(access?.canView === true);
      } catch {
        if (active && requestId === latestRequest) setParking360Enabled(false);
      }
    };
    const onAccessChanged = () => { void refreshAccess(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "parkos:portal-access-updated") onAccessChanged();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && autoRefreshAllowed()) onAccessChanged();
    };
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("parkos-portal-access") : null;
    channel?.addEventListener("message", onAccessChanged);
    window.addEventListener("parkos:portal-access-changed", onAccessChanged);
    window.addEventListener("storage", onStorage);
    const autoFocusonAccessChanged = () => { if (autoRefreshAllowed()) onAccessChanged(); }; window.addEventListener("focus", autoFocusonAccessChanged);
    document.addEventListener("visibilitychange", onVisible);
    const poll = window.setInterval(() => { if (autoRefreshAllowed()) void onAccessChanged(); }, 15_000);
    void refreshAccess();
    return () => {
      active = false;
      window.clearInterval(poll);
      channel?.close();
      window.removeEventListener("parkos:portal-access-changed", onAccessChanged);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", autoFocusonAccessChanged);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [role, token]);
  useEffect(() => {
    let active = true;
    if (role === "super_admin") { setVehicleCardsEnabled(true); return; }
    setVehicleCardsEnabled(false);
    // Customer and support portals have no Card & Pass switch: their card pages are always theirs to see.
    if (!token || CUSTOMER_ROLES.has(role) || role === "support_noc") return () => { active = false; };
    let latestRequest = 0;
    const refreshAccess = async () => {
      const requestId = ++latestRequest;
      try {
        const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/tickets/portal-access/me`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        if (!response.ok) throw new Error("Could not verify Card & Pass access.");
        const access = await response.json();
        if (active && requestId === latestRequest) setVehicleCardsEnabled(access?.enabled === true);
      } catch {
        if (active && requestId === latestRequest) setVehicleCardsEnabled(false);
      }
    };
    const onAccessChanged = () => { void refreshAccess(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "parkos:card-pass-access-updated") onAccessChanged();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && autoRefreshAllowed()) onAccessChanged();
    };
    const accessChannel = typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("parkos-card-pass-access")
      : null;
    accessChannel?.addEventListener("message", onAccessChanged);
    window.addEventListener("parkos:card-pass-access-changed", onAccessChanged);
    window.addEventListener("storage", onStorage);
    const autoFocusonAccessChanged = () => { if (autoRefreshAllowed()) onAccessChanged(); }; window.addEventListener("focus", autoFocusonAccessChanged);
    document.addEventListener("visibilitychange", onVisible);
    const poll = window.setInterval(() => { if (autoRefreshAllowed()) void onAccessChanged(); }, 15_000);
    void refreshAccess();
    return () => {
      active = false;
      window.clearInterval(poll);
      accessChannel?.close();
      window.removeEventListener("parkos:card-pass-access-changed", onAccessChanged);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", autoFocusonAccessChanged);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [role, token]);
  const assignedLotId = user?.role === "lot_admin" ? user.parkingLotId ?? 0 : 0;
  const assignedLots = useListParkingLots(undefined, {
    query: {
      queryKey: getListParkingLotsQueryKey(),
      enabled: assignedLotId > 0,
    },
  });
  const assignedLot = assignedLots.data?.find((lot) => lot.id === assignedLotId);
  const currentMapping = role === "lot_admin"
    ? `Mô hình gửi xe: ${assignedLots.isLoading ? "Đang tải…" : assignedLots.isError ? "Không tải được" : assignedLot?.deploymentMode ? DEPLOYMENT_MODE_LABELS[assignedLot.deploymentMode] : "Chưa có bãi được gán"}`
    : PORTALS[role]?.mapping;
  const groups = useMemo(() => user && hasAssignedPortalScope(user)
    ? (PORTAL_NAV_GROUPS[role] || [])
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => (!item.path || canAccessPortalRoute(user, item.path))
          && (item.path !== "/parking-360-export" || parking360Enabled)
          && (!item.path || !CARD_PASS_MODULE_ROUTES.has(item.path) || vehicleCardsEnabled)
          && (!item.path || !disabledFeatureMenuPaths.includes(item.path))),
      }))
      .filter((group) => group.items.length > 0)
    : [], [user, role, parking360Enabled, vehicleCardsEnabled, disabledFeatureMenuPaths]);
  // Several menu entries may open the same page on different tabs (?tab=…). The entry whose query matches the
  // current URL most specifically is the active one; an entry without a query stands for the page's default tab.
  const activeMenuKey = useMemo(() => {
    const current = new URLSearchParams(search);
    let best: { key: string; score: number } | null = null;
    for (const item of groups.flatMap((group) => group.items)) {
      if (!pathMatchesMenu(item.path)) continue;
      let score = item.path === location ? 1 : 0;
      let matches = true;
      for (const [key, value] of new URLSearchParams(item.query ?? "")) {
        if (current.get(key) !== value) { matches = false; break; }
        score += 2;
      }
      if (matches && (!best || score > best.score)) best = { key: menuItemKey(item), score };
    }
    return best?.key ?? null;
  }, [groups, location, search]);
  const routeMatchesMenu = (item: PortalNavItem) => Boolean(item.path) && menuItemKey(item) === activeMenuKey;
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [menuSearch, setMenuSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    const activeGroup = groups.find((group) => group.items.some((item) => item.path === location));
    return new Set(groups.filter((group) => group.label !== activeGroup?.label).map((group) => group.label));
  });
  const previousRole = useRef(role);

  useEffect(() => {
    const activeGroup = groups.find((group) => group.items.some((item) => item.path === location));
    if (previousRole.current !== role) {
      previousRole.current = role;
      setCollapsed(new Set(groups.filter((group) => group.label !== activeGroup?.label).map((group) => group.label)));
      setSidebarOpen(false);
      setMenuSearch("");
      return;
    }
    if (!activeGroup) return;
    setCollapsed((previous) => {
      if (!previous.has(activeGroup.label)) return previous;
      const next = new Set(previous);
      next.delete(activeGroup.label);
      return next;
    });
  }, [role, location, groups]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Esc") setSidebarOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape, true);
    return () => document.removeEventListener("keydown", closeOnEscape, true);
  }, [sidebarOpen]);

  if (!user) return null;
  const meta = ROLE_META[role];
  const portal = PORTALS[role];
  const extUser = user as typeof user & { avatar?: string; lotName?: string; partnerName?: string };
  const canSearchMenu = true;
  const menuSearchRoleId = role.replaceAll("_", "-");
  const menuSearchInputId = role === "lot_admin"
    ? "site-admin-menu-search"
    : role === "super_admin"
      ? "super-admin-menu-search"
      : `${menuSearchRoleId}-menu-search`;
  const menuSearchTestId = role === "lot_admin"
    ? "input-site-admin-menu-search"
    : role === "super_admin"
      ? "input-super-admin-menu-search"
      : `input-${menuSearchRoleId}-menu-search`;
  const pageName = groups.flatMap(group => group.items).find(item => routeMatchesMenu(item))?.name
    || ({ "/super-admin/lot-approval": "Phê duyệt bãi xe", "/super-admin/partner-approval": "Phê duyệt đối tác", "/super-admin/approvals": "Duyệt hồ sơ" } as Record<string, string>)[location]
    || "Trang chức năng";
  const activeNavGroup = groups.find((group) => group.items.some((item) => routeMatchesMenu(item)))
    ?? groups.find((group) => group.items.some((item) => item.path === location));
  const openTestPortal = async (targetRole: (typeof DEV_TEST_PORTALS)[number]["role"]) => {
    setOpeningTestPortal(targetRole);
    setTestPortalError("");
    const result = await loginAsTestRole(targetRole);
    setOpeningTestPortal(null);
    if (result.success) setLocation(PORTAL_HOME[targetRole]);
    else setTestPortalError(result.error ?? "Không thể mở portal thử.");
  };
  const toggleGroup = (label: string) => setCollapsed(current => {
    const next = new Set(current);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    return next;
  });
  const normalizedMenuSearch = normalizeMenuSearchText(menuSearch.trim());
  const menuSearchResults = normalizedMenuSearch
    ? groups.flatMap((group) => group.items
      .filter((item) => item.path && normalizeMenuSearchText(item.name).includes(normalizedMenuSearch))
      .map((item) => ({ ...item, groupLabel: group.label })))
    : [];

  return (
    <div className="flex h-[100dvh] min-h-0 w-full overflow-hidden bg-background font-sans text-foreground">
      <AnimatePresence>
        {sidebarOpen && <motion.button type="button" aria-label="Đóng menu" data-testid="button-close-sidebar"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 z-40 bg-background/75 backdrop-blur-sm lg:hidden"
          onClick={() => setSidebarOpen(false)} />}
      </AnimatePresence>

      <aside className={`fixed inset-y-0 left-0 z-50 flex min-h-0 w-[min(88vw,304px)] flex-col overflow-hidden border-r border-[#26414a] bg-[#101e25] text-[#e4eff0] shadow-[18px_0_44px_rgba(4,15,20,0.22)] transition-transform duration-300 ease-out lg:relative lg:w-[288px] lg:shrink-0 lg:translate-x-0 lg:shadow-none ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex h-[60px] shrink-0 items-center border-b border-[#26414a] px-4">
          <div className="mr-2.5 flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#b6e4d7] text-[#123b38] shadow-[0_2px_8px_rgba(182,228,215,0.16)]">
            <Car className="h-4 w-4" strokeWidth={2.4} />
          </div>
          <span className="font-display text-[18px] font-black tracking-[-0.045em] text-[#f0f6f4]">ParkOS</span>
          <span className="ml-2 rounded-md border border-[#36545b] bg-[#1a3037] px-1.5 py-0.5 text-[9px] font-bold tracking-[0.12em] text-[#9ab8b6]">OPS</span>
          <span className="ml-auto hidden text-[9px] font-semibold tracking-[0.16em] text-[#769391] sm:inline">VIETNAM</span>
        </div>

        <div className="mx-3 mt-3 rounded-xl border border-[#2c4a4d] bg-[#172a30] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]" data-testid="card-current-portal">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[#45665f] bg-[#24413e] text-xs font-black text-[#b9e5d6]" data-testid="text-user-avatar">
              {extUser.avatar || user.name.charAt(0)}
            </div>
            <div className="min-w-0">
              <div className="truncate text-[12px] font-bold text-[#edf4f1]" data-testid="text-current-user">{user.name}</div>
              <div className="mt-0.5 truncate text-[10px] font-semibold text-[#a6d4c5]" data-testid="text-current-portal-title">{portal?.title}</div>
            </div>
          </div>
          <div className="mt-2 border-t border-[#2c4549] pt-2 text-[9px] font-medium tracking-[0.015em] text-[#91aaa9]" data-testid="text-current-role-mapping">{currentMapping}</div>
          {(extUser.lotName || extUser.partnerName) && <div className="mt-1 truncate text-[10px] text-[#a9bfbc]" data-testid="text-current-organization">
            {extUser.lotName || extUser.partnerName}
          </div>}
          {import.meta.env.DEV && <div className="mt-3 border-t border-[#2c4549] pt-2.5" data-testid="dev-test-portal-switcher">
            <p className="mb-2 text-[9px] font-bold uppercase tracking-[0.1em] text-[#91aaa9]">Mở portal thử trực tiếp</p>
            <div className="grid grid-cols-2 gap-1.5">
              {DEV_TEST_PORTALS.map((item) => (
                <button
                  key={item.role}
                  type="button"
                  onClick={() => void openTestPortal(item.role)}
                  disabled={openingTestPortal !== null}
                  data-testid={`button-switch-test-portal-${item.role}`}
                  className="min-h-8 rounded-md border border-[#36545b] bg-[#14262c] px-2 py-1 text-left text-[10px] font-semibold text-[#c4d8d2] transition-colors hover:border-[#8bc9b5] hover:bg-[#213b39] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8bc9b5] disabled:cursor-wait disabled:opacity-60"
                >
                  {openingTestPortal === item.role ? "Đang mở…" : item.label}
                </button>
              ))}
            </div>
            {testPortalError && <p className="mt-2 text-[10px] text-red-300" role="alert">{testPortalError}</p>}
          </div>}
        </div>

        <nav className="portal-menu-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 py-3" aria-label="Điều hướng ParkOS" data-testid="portal-menu-scroll" tabIndex={0}>
          {canSearchMenu && <div className="mb-3 px-1">
            <label htmlFor={menuSearchInputId} className="sr-only">
              Tìm trang trong menu {portal?.title ?? "portal hiện tại"}
            </label>
            <div className="flex h-10 items-center gap-2 rounded-lg border border-[#36545b] bg-[#14262c] px-3 text-[#91aaa9] focus-within:border-[#8bc9b5] focus-within:ring-2 focus-within:ring-[#8bc9b5]/30">
              <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
              <input
                id={menuSearchInputId}
                type="search"
                value={menuSearch}
                onChange={(event) => setMenuSearch(event.target.value)}
                placeholder="Tìm trang trong menu…"
                autoComplete="off"
                data-testid={menuSearchTestId}
                className="min-w-0 flex-1 bg-transparent text-xs text-[#e4eff0] outline-none placeholder:text-[#78918f]"
              />
            </div>
          </div>}
          {(role === "super_admin" || role === "lot_admin" || role === "partner_admin") && !normalizedMenuSearch && <div className="mb-3 px-1">
            <div className="flex items-center justify-between px-1">
              <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#78918f]">
                {role === "super_admin" ? "Khu vực quản trị" : "Nhóm chức năng"}
              </span>
              <span className="rounded border border-[#36545b] bg-[#14262c] px-1.5 py-0.5 text-[9px] font-semibold tabular-nums text-[#91aaa9]" data-testid={`text-${role === "lot_admin" ? "site-admin" : role === "partner_admin" ? "partner-admin" : "super-admin"}-nav-group-count`}>
                {groups.length} khu vực
              </span>
            </div>
          </div>}
          {canSearchMenu && normalizedMenuSearch ? (
            menuSearchResults.length ? <div className="space-y-1" role="list" aria-label="Kết quả tìm trang">
              {menuSearchResults.map((item) => {
                const Icon = item.icon;
                const active = routeMatchesMenu(item);
                const href = `${item.path!}${item.query ? `?${item.query}` : ""}`;
                return <Link
                  key={`${item.name}-${item.path}-${item.query ?? ""}`}
                  href={href}
                  onClick={() => { setSidebarOpen(false); setMenuSearch(""); }}
                  data-testid={`link-menu-search-${item.path!.replaceAll("/", "-").replace(/^-/, "")}-${item.query ?? ""}`}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[44px] items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8bc9b5] ${active ? "border-[#3a625a] bg-[#213b39] text-[#d3f0e5]" : "border-transparent text-[#a4b7b4] hover:border-[#2a4546] hover:bg-[#1b3035] hover:text-[#e5efec]"}`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-[#8bc9b5]" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold">{item.name}</span>
                    <span className="mt-0.5 block truncate text-[10px] text-[#78918f]">{item.groupLabel}</span>
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#78918f]" aria-hidden="true" />
                </Link>;
              })}
            </div> : <p className="rounded-lg border border-dashed border-[#36545b] px-3 py-4 text-center text-xs text-[#91aaa9]" role="status" data-testid="text-menu-search-empty">
              Không tìm thấy trang phù hợp.
            </p>
          ) : groups.map(group => {
            const isCollapsed = collapsed.has(group.label);
            const isActive = group.items.some(item => routeMatchesMenu(item));
            const groupId = `nav-items-${role}-${groups.indexOf(group)}`;
            return <section key={group.label} className="mb-1.5" data-testid={`nav-group-${role}-${group.label}`}>
              <button type="button" onClick={() => toggleGroup(group.label)} aria-expanded={!isCollapsed} aria-controls={groupId}
                data-testid={`button-toggle-group-${group.label}`}
                className={`group-heading mb-0.5 flex min-h-[31px] w-full items-center gap-2 rounded-md px-2.5 text-left text-[#86a09f] transition-colors duration-150 hover:bg-[#1b3137] hover:text-[#d4e5df] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8bc9b5] focus-visible:ring-offset-1 focus-visible:ring-offset-[#101e25] ${isActive ? "text-[#b6e4d7]" : ""}`}>
                <span className={`h-1 w-1 shrink-0 rounded-full transition-colors ${isActive ? "bg-[#b6e4d7]" : "bg-[#58716f] group-hover:bg-[#9ac8b8]"}`} />
                <span className="flex-1 text-[10px] font-extrabold uppercase leading-tight tracking-[0.105em]">{group.label}</span>
                <ChevronDown className={`h-3 w-3 shrink-0 transition-transform duration-200 ${isCollapsed ? "-rotate-90" : ""}`} />
              </button>
              <AnimatePresence initial={false}>
                {!isCollapsed && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.17, ease: "easeOut" }} className="overflow-hidden">
                  <div id={groupId} className="space-y-0.5 pb-1">
                    {group.items.map(item => {
                      const active = routeMatchesMenu(item);
                      const Icon = item.icon;
                      if (!item.path) return <div key={item.name}
                        aria-disabled="true"
                        title={item.status}
                        className="flex min-h-[38px] cursor-not-allowed items-center gap-2.5 rounded-lg border border-transparent px-2.5 py-1.5 text-[12px] leading-[1.3] text-[#77908f]/75">
                        <Icon className="h-[15px] w-[15px] shrink-0 text-[#6d8684]" />
                         <span title={item.name} className="min-w-0 flex-1 whitespace-normal break-words lg:truncate">{item.name}</span>
                        <span className="max-w-[74px] shrink-0 rounded border border-[#3b4846] bg-[#1b2929] px-1 py-0.5 text-right text-[8px] leading-tight text-[#a0a9a1]">{item.status}</span>
                      </div>;
                      const href = `${item.path}${item.query ? `?${item.query}` : ""}`;
                      return <Link key={`${item.name}-${item.path}-${item.query ?? ""}`} href={href} onClick={() => { setSidebarOpen(false); setMenuSearch(""); }}
                        data-testid={`link-nav-${item.path.replaceAll("/", "-").replace(/^-/, "")}-${item.query ?? ""}`}
                        aria-current={active ? "page" : undefined}
                        className={`group relative flex min-h-[38px] items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-[12px] leading-[1.3] transition-[background-color,border-color,color,transform] duration-150 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8bc9b5] focus-visible:ring-offset-1 focus-visible:ring-offset-[#101e25] active:translate-y-px ${active ? "border-[#3a625a] bg-[#213b39] font-bold text-[#d3f0e5] shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]" : "border-transparent font-medium text-[#a4b7b4] hover:border-[#2a4546] hover:bg-[#1b3035] hover:text-[#e5efec]"}`}>
                        {active && <span className="absolute bottom-1.5 left-0 top-1.5 w-[2px] rounded-r-full bg-[#a6ddc8]" />}
                        <Icon className={`h-[15px] w-[15px] shrink-0 transition-colors ${active ? "text-[#a6ddc8]" : "text-[#7f9c99] group-hover:text-[#c1ddd2]"}`} strokeWidth={active ? 2.2 : 1.8} />
                         <span title={item.name} className="min-w-0 flex-1 whitespace-normal break-words lg:truncate">{item.name}</span>
                        {active && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#a6ddc8]" />}
                      </Link>;
                    })}
                  </div>
                </motion.div>}
              </AnimatePresence>
            </section>;
          })}
        </nav>

        <div className="shrink-0 border-t border-[#26414a] p-3">
          <Link href="/login" onClick={logout} data-testid="link-sidebar-logout"
            className="flex min-h-9 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[12px] font-semibold text-[#9cb1ae] transition-colors hover:bg-[#392729] hover:text-[#f0aaa3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d77f79]">
            <LogOut className="h-4 w-4" /> Đăng xuất
          </Link>
        </div>
      </aside>

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {import.meta.env.DEV && <div role="status" data-testid="demo-development-banner" className="flex h-7 shrink-0 items-center justify-center border-b border-amber-500/30 bg-amber-500/10 px-3 text-[10px] font-bold tracking-[0.12em] text-amber-800 dark:text-amber-200">
          DEMO DATA · DEVELOPMENT ONLY
        </div>}
        <header className="z-30 flex h-14 shrink-0 items-center justify-between border-b border-border bg-card/90 px-3 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0 rounded-lg lg:hidden" onClick={() => setSidebarOpen(true)} data-testid="button-open-sidebar" aria-label="Mở menu">
              <Menu className="h-4 w-4" />
            </Button>
            <div className="hidden min-w-0 items-center gap-2 text-xs sm:flex">
              <Shield className="h-3.5 w-3.5 shrink-0 text-primary" />
              <span className={`max-w-[180px] truncate font-bold ${meta?.color}`} data-testid="text-breadcrumb-portal">{portal?.title}</span>
              {(role === "super_admin" || role === "lot_admin" || role === "partner_admin") && activeNavGroup && <>
                <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                <span className="max-w-[150px] truncate font-medium text-muted-foreground" data-testid="text-breadcrumb-section">{activeNavGroup.label}</span>
              </>}
              {!isLotAdmin && <>
                <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                <span className="truncate font-semibold text-foreground" data-testid="text-breadcrumb-page">{pageName}</span>
              </>}
            </div>
            <div className="truncate text-xs font-bold sm:hidden" data-testid="text-mobile-page-title">{isLotAdmin ? portal?.title : pageName}</div>
          </div>
          <div className="flex items-center gap-2">
            {!location.startsWith("/staff/") && <RefreshButton />}
            <div className={`hidden items-center gap-2 rounded-lg border px-2.5 py-1.5 sm:flex ${meta?.bg} ${meta?.border}`} data-testid="badge-header-role">
              <span className={`h-1.5 w-1.5 rounded-full ${meta?.color.replace("text-", "bg-")}`} />
              <span className={`max-w-[290px] truncate text-[10px] font-bold ${meta?.color}`}>{currentMapping}</span>
            </div>
            <Link href="/login" onClick={logout} aria-label="Đăng xuất"
              data-testid="link-header-logout" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive">
              <LogOut className="h-4 w-4" />
            </Link>
          </div>
        </header>
        <main className={`portal-main-scroll min-h-0 flex-1 overscroll-contain p-4 sm:p-6 lg:p-8 ${sidebarOpen ? "overflow-y-hidden lg:overflow-y-auto" : "overflow-y-auto"}`} aria-label="Nội dung trang" data-testid="portal-main-scroll" tabIndex={0}>
          <motion.div key={location} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.12, ease: "easeOut" }} className="mx-auto max-w-7xl">
            {children}
          </motion.div>
        </main>
      </div>
    </div>
  );
}
