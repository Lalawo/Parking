import { useEffect, useState, type ComponentType } from "react";
import { Switch, Route, Router as WouterRouter, Redirect, useLocation, Link } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { PromptDialogHost } from "@/components/prompt-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  ACCOUNT_SCOPE_CHANGED_EVENT,
  ACCOUNT_SCOPE_STORAGE_KEY,
  EXPLICIT_LOGOUT_KEY,
  useAuthStore,
  ROLE_META,
} from "@/store/auth-store";
import { canAccessPortalPath, hasAssignedPortalScope } from "@/store/portal-access";
import { subscribePortalAccessChanges } from "@/store/portal-access-events";
import { queryClient } from "@/query-client";
import { CARD_PASS_MODULE_PATHS, PORTAL_HOME, PORTAL_PREFIXES, PORTAL_ROUTE_ACCESS, SITE_ADMIN_WORKSPACE_PATHS, TECH_ADMIN_WORKSPACE_PATHS, type PortalRoutePath } from "@/store/portal-routes";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import Login from "@/pages/login";
import PublicPortalDemo from "@/pages/public-portal-demo";
import PublicWebsite from "@/pages/public-website";
import DriverPaymentPage from "@/pages/driver-payment";
import NotFound from "@/pages/not-found";
import { motion } from "framer-motion";
import { ShieldX, ArrowLeft, LogOut } from "lucide-react";

import SuperAdminDashboard from "@/pages/super-admin/dashboard-live";
import SuperAdminPartners from "@/pages/super-admin/partners-directory";
import SuperAdminParkingLots from "@/pages/super-admin/parking-lots";
import SuperAdminOperatingHours from "@/pages/super-admin/operating-hours";
import SuperAdminLotConfigurationTemplates from "@/pages/super-admin/lot-configuration-templates";
import SuperAdminPortfolioMap from "@/pages/super-admin/portfolio-map";
import SuperAdminStaff from "@/pages/super-admin/staff-live";
import SuperAdminDevices from "@/pages/super-admin/devices";
import SuperAdminDeviceCatalog from "@/pages/super-admin/device-catalog";
import SuperAdminPricing from "@/pages/super-admin/pricing-management";
import SuperAdminTransactions from "@/pages/super-admin/transactions";
import TransactionAdjustments from "@/pages/super-admin/transaction-adjustments";
import Parking360Export from "@/pages/super-admin/parking-360-export";
import SuperAdminAccounts from "@/pages/super-admin/accounts";
import SuperAdminOrganizationSiteRoles from "@/pages/super-admin/organization-site-roles";
import SuperAdminApprovals from "@/pages/super-admin/approvals";
import SuperAdminCameraConfig from "@/pages/super-admin/camera-config-live";
import SuperAdminDepartments from "@/pages/super-admin/departments-live";
import SuperAdminRoles from "@/pages/super-admin/roles-access";
import SuperAdminMonitoring from "@/pages/super-admin/monitoring";
import SuperAdminSupportTickets from "@/pages/super-admin/support-tickets";
import SuperAdminIotGateways from "@/pages/super-admin/iot-gateways";
import SuperAdminZones from "@/pages/super-admin/zones";
import SuperAdminCamerasLive from "@/pages/super-admin/cameras-live";
import SuperAdminTickets from "@/pages/super-admin/tickets";
import SuperAdminCardPassCatalog from "@/pages/super-admin/card-pass-catalog";
import SuperAdminCardPassPolicies from "@/pages/super-admin/card-pass-policies";
import SuperAdminCardPassOverview from "@/pages/super-admin/card-pass-overview";
import CardPassRequestsPage from "@/pages/card-pass-requests";
import SuperAdminSubscriptions from "@/pages/super-admin/subscriptions";
import SuperAdminSystemLogs from "@/pages/super-admin/system-logs";
import SuperAdminVehicles from "@/pages/super-admin/vehicles";
import SuperAdminLocalInstallations from "@/pages/super-admin/local-installations";
import SuperAdminPaymentProviders from "@/pages/super-admin/payment-providers";
import SuperAdminConfigurationHub from "@/pages/super-admin/configuration-hub";
import PortalModuleAccess from "@/pages/super-admin/portal-module-access";
import SupportRequestsPage from "@/pages/support-requests";
import SupportNocWorkspace from "@/pages/support-noc";

import PartnerDashboard from "@/pages/partner/dashboard-live";
import PartnerParkingLots from "@/pages/partner/parking-lots-live";
import PartnerStaff from "@/pages/partner/staff-live";
import PartnerVehicleList from "@/pages/partner/vehicle-list";
import VehicleCardsPortal, { VehicleCardsLotGate } from "@/pages/vehicle-cards";
import PartnerCardPassOverview from "@/pages/partner/card-pass-overview";
import PartnerContracts from "@/pages/partner/contracts-live";
import PartnerOrganization from "@/pages/partner/organization-live";
import CardPassAccessHistoryPage from "@/pages/card-pass-access-history";

import LotDashboard from "@/pages/lot/dashboard";
import LotLiveParking from "@/pages/lot/live-parking-live";
import LotParkingMap from "@/pages/lot/parking-map";
import LotStaff from "@/pages/lot/staff-live";
import LotEntry from "@/pages/lot/entry";
import LotExit from "@/pages/lot/exit";
import LotManagement from "@/pages/lot/management";
import LotMonthlyTickets from "@/pages/lot/monthly-tickets";
import LotTransactions from "@/pages/lot/transactions";
import CashConfirmationAuditPage from "@/pages/lot/cash-confirmation-audit";
import OperationsCenter from "@/pages/operations-center";

import StaffDashboard from "@/pages/staff/dashboard";
import StaffEntry from "@/pages/staff/entry";
import StaffExit from "@/pages/staff/exit";
import StaffCashierShifts from "@/pages/staff/cashier-shifts";
import StaffVehicleLookup from "@/pages/staff/vehicle-lookup";

import TechDashboard from "@/pages/tech/dashboard-live";
import TechInstallations from "@/pages/tech/installations-live";
import TechDevices from "@/pages/tech/devices-live";
import TechCredentialSync from "@/pages/tech/credential-sync-live";
import TechNetworkChecks from "@/pages/tech/network-checks";
import TechDiagnostics from "@/pages/tech/diagnostics";
import TechMonitoring from "@/pages/tech/monitoring";
import TechPartners from "@/pages/tech/partners-live";
import TechUpgrades from "@/pages/tech/upgrades";
import TechMaintenance from "@/pages/tech/maintenance";
import TechLogs from "@/pages/tech/logs";
import Reports from "@/pages/reports";
import SiteAdminWorkspace from "@/pages/lot/site-admin-workspace";
import SiteAdminOperatingHours from "@/pages/lot/operating-hours";
import CashierShiftSummary from "@/pages/lot/cashier-shift-summary";
import CustomerVehicleLedger from "@/pages/lot/customer-vehicle-ledger";
import SiteAdminDiscounts from "@/pages/lot/site-admin-discounts";
import SiteAdminManualOperations from "@/pages/lot/manual-operations";
import SiteAdminPricing from "@/pages/lot/site-pricing";
import SiteAdminBlacklist from "@/pages/lot/site-blacklist";
import TechnicalWorkspace from "@/pages/tech/technical-workspace";
import TechnicalOfflinePolicies from "@/pages/tech/offline-policies-live";
import TechnicalSyncStatus from "@/pages/tech/sync-status-live";
import CustomerPortal from "@/pages/customer/customer-portal";
import SiteConfigurationPage from "@/pages/site-configuration";

const TESTABLE_PORTAL_ROLES = new Set(["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin"]);
const SITE_ADMIN_WORKSPACE_PAGES = Object.fromEntries(
  SITE_ADMIN_WORKSPACE_PATHS.map((path) => [path, SiteAdminWorkspace]),
) as unknown as Record<(typeof SITE_ADMIN_WORKSPACE_PATHS)[number], ComponentType>;
SITE_ADMIN_WORKSPACE_PAGES["/lot/customers"] = CustomerVehicleLedger;
SITE_ADMIN_WORKSPACE_PAGES["/lot/vehicles"] = CustomerVehicleLedger;
SITE_ADMIN_WORKSPACE_PAGES["/lot/vehicle-history"] = CustomerVehicleLedger;
SITE_ADMIN_WORKSPACE_PAGES["/lot/cashier-shifts"] = CashierShiftSummary;
SITE_ADMIN_WORKSPACE_PAGES["/lot/operating-hours"] = SiteAdminOperatingHours;
SITE_ADMIN_WORKSPACE_PAGES["/lot/discounts"] = SiteAdminDiscounts;
SITE_ADMIN_WORKSPACE_PAGES["/lot/operations/manual"] = SiteAdminManualOperations;
for (const pricingPath of ["/lot/rate-plans", "/lot/pricing/hourly-daily", "/lot/pricing/monthly", "/lot/vehicle-categories"] as const) {
  SITE_ADMIN_WORKSPACE_PAGES[pricingPath] = SiteAdminPricing;
}
SITE_ADMIN_WORKSPACE_PAGES["/lot/blacklist"] = SiteAdminBlacklist;
const TECH_ADMIN_WORKSPACE_PAGES = {
  ...Object.fromEntries(
    TECH_ADMIN_WORKSPACE_PATHS.map((path) => [path, TechnicalWorkspace]),
  ) as unknown as Record<(typeof TECH_ADMIN_WORKSPACE_PATHS)[number], ComponentType>,
  "/tech/offline-policies": TechnicalOfflinePolicies,
  "/tech/sync-status": TechnicalSyncStatus,
};

const PORTAL_PAGES = {
  "/customer/portal": CustomerPortal,
  "/super-admin/dashboard": SuperAdminDashboard,
  "/super-admin/operations-center": OperationsCenter,
  "/super-admin/partners": SuperAdminPartners,
  "/super-admin/parking-lots": SuperAdminParkingLots,
  "/super-admin/operating-hours": SuperAdminOperatingHours,
  "/super-admin/lot-templates": SuperAdminLotConfigurationTemplates,
  "/super-admin/site-configuration": SiteConfigurationPage,
  "/partner/site-configuration": SiteConfigurationPage,
  "/lot/site-configuration": SiteConfigurationPage,
  "/super-admin/portfolio-map": SuperAdminPortfolioMap,
  "/super-admin/staff": SuperAdminStaff,
  "/super-admin/devices": SuperAdminDevices,
  "/super-admin/device-catalog": SuperAdminDeviceCatalog,
  "/super-admin/pricing": SuperAdminPricing,
  "/super-admin/transactions": SuperAdminTransactions,
  "/super-admin/payment-providers": SuperAdminPaymentProviders,
  "/super-admin/integrations/connectors": SuperAdminConfigurationHub,
  "/super-admin/integrations/clients": SuperAdminConfigurationHub,
  "/super-admin/integrations/webhooks": SuperAdminConfigurationHub,
  "/super-admin/integrations/secrets": SuperAdminConfigurationHub,
  "/super-admin/integrations/rate-limits": SuperAdminConfigurationHub,
  "/super-admin/system-config/feature-flags": SuperAdminConfigurationHub,
  "/super-admin/system-config/portal-modules": PortalModuleAccess,
  "/super-admin/system-config/offline-sync": SuperAdminConfigurationHub,
  "/super-admin/system-config/notifications": SuperAdminConfigurationHub,
  "/super-admin/system-config/releases": SuperAdminConfigurationHub,
  "/super-admin/financial/adjustments": TransactionAdjustments,
  "/parking-360-export": Parking360Export,
  "/vehicle-cards": VehicleCardsPortal,
  "/super-admin/accounts": SuperAdminAccounts,
  "/super-admin/organization-site-roles": SuperAdminOrganizationSiteRoles,
  "/super-admin/device-management": () => <Redirect to="/super-admin/devices" />,
  "/super-admin/approvals": SuperAdminApprovals,
  "/super-admin/partner-approval": SuperAdminApprovals,
  "/super-admin/lot-approval": SuperAdminApprovals,
  "/super-admin/camera-config": SuperAdminCameraConfig,
  "/super-admin/departments": SuperAdminDepartments,
  "/super-admin/roles": SuperAdminRoles,
  "/super-admin/monitoring": SuperAdminMonitoring,
  "/super-admin/support-tickets": SuperAdminSupportTickets,
  "/super-admin/financial": Reports,
  "/super-admin/iot-gateways": SuperAdminIotGateways,
  "/super-admin/zones": SuperAdminZones,
  "/super-admin/cameras-live": SuperAdminCamerasLive,
  "/super-admin/tickets": SuperAdminTickets,
  "/super-admin/card-pass/catalog": SuperAdminCardPassCatalog,
  "/super-admin/card-pass/policies": SuperAdminCardPassPolicies,
  "/super-admin/card-pass/dashboard": SuperAdminCardPassOverview,
  "/super-admin/card-pass/partners-sites": SuperAdminCardPassOverview,
  "/super-admin/card-pass/fees": SuperAdminCardPassOverview,
  "/super-admin/card-pass/requests": CardPassRequestsPage,
  "/super-admin/card-pass/access-history": CardPassAccessHistoryPage,
  "/partner/card-pass/requests": CardPassRequestsPage,
  "/partner/card-pass/overview": PartnerCardPassOverview,
  "/lot/card-pass/requests": CardPassRequestsPage,
  "/lot/card-pass/access-history": CardPassAccessHistoryPage,
  "/super-admin/subscriptions": SuperAdminSubscriptions,
  "/super-admin/system-logs": SuperAdminSystemLogs,
  "/super-admin/vehicles": SuperAdminVehicles,
  "/super-admin/local-installations": SuperAdminLocalInstallations,
  "/partner/dashboard": PartnerDashboard,
  "/partner/operations-center": OperationsCenter,
  "/partner/parking-lots": PartnerParkingLots,
  "/partner/staff": PartnerStaff,
  "/partner/vehicle-list": PartnerVehicleList,
  "/partner/transactions": LotTransactions,
  "/partner/contracts": PartnerContracts,
  "/partner/organization": PartnerOrganization,
  "/lot/operations-center": OperationsCenter,
  "/lot/dashboard": LotDashboard,
  "/lot/live-parking": LotLiveParking,
  "/lot/parking-map": LotParkingMap,
  "/lot/staff": LotStaff,
  "/lot/entry": LotEntry,
  "/lot/exit": LotExit,
  "/lot/management": LotManagement,
  "/lot/monthly-tickets": VehicleCardsLotGate,
  "/lot/transactions": LotTransactions,
  "/partner/audit-logs": CashConfirmationAuditPage,
  "/staff/dashboard": StaffDashboard,
  "/staff/operations-center": OperationsCenter,
  "/staff/card-pass/access-history": CardPassAccessHistoryPage,
  "/staff/entry": StaffEntry,
  "/staff/exit": StaffExit,
  "/staff/shifts": StaffCashierShifts,
  "/staff/lookup": StaffVehicleLookup,
  "/tech/dashboard": TechDashboard,
  "/tech/operations-center": OperationsCenter,
  "/tech/installations": TechInstallations,
  "/tech/devices": TechDevices,
  "/tech/lot-setup": TechInstallations,
  "/tech/network-checks": TechNetworkChecks,
  "/tech/diagnostics": TechDiagnostics,
  "/tech/monitoring": TechMonitoring,
  "/tech/partners": TechPartners,
  "/tech/upgrades": TechUpgrades,
  "/tech/maintenance": TechMaintenance,
  "/tech/logs": TechLogs,
  ...TECH_ADMIN_WORKSPACE_PAGES,
  "/tech/credential-sync": TechCredentialSync,
  "/reports": Reports,
  "/support/requests": SupportRequestsPage,
  "/support/operations-center": SupportNocWorkspace,
  ...SITE_ADMIN_WORKSPACE_PAGES,
  "/lot/audit-logs": CashConfirmationAuditPage,
} satisfies Record<PortalRoutePath, ComponentType>;

function UnauthenticatedRedirect() {
  const [location, setLocation] = useLocation();
  const loginAsTestRole = useAuthStore((state) => state.loginAsTestRole);
  const portal = PORTAL_PREFIXES.find(({ prefix }) => location.startsWith(prefix));

  useEffect(() => {
    if (!portal) {
      setLocation("/");
      return () => {};
    }

    if (sessionStorage.getItem(EXPLICIT_LOGOUT_KEY) === "1") {
      sessionStorage.removeItem(EXPLICIT_LOGOUT_KEY);
      setLocation("/login");
      return () => {};
    }

    if (import.meta.env.DEV && TESTABLE_PORTAL_ROLES.has(portal.role)) {
      let active = true;
      void loginAsTestRole(portal.role as "lot_admin" | "staff" | "technical_admin").then((result) => {
        if (!active) return;
        setLocation(result.success ? PORTAL_HOME[portal.role] : `/login?portal=${portal.role}`);
      });
      return () => { active = false; };
    }

    setLocation(`/login?portal=${portal.role}`);
    return () => {};
  }, [location, loginAsTestRole, portal?.role, setLocation]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-muted-foreground" role="status">
      Đang mở cổng làm việc…
    </div>
  );
}

// ─── Unauthorized Page ─────────────────────────────────────────────────────────
function UnauthorizedPage({ requiredRole }: { requiredRole: string }) {
  const { user, logout } = useAuthStore();
  const [, setLocation] = useLocation();
  const meta = ROLE_META[user?.role || "staff"];
  const requiredMeta = ROLE_META[requiredRole];
  const handleLogout = () => {
    logout();
    setLocation("/login");
  };

  return (
    <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}
      className="min-h-full flex items-center justify-center p-8">
      <div className="max-w-md w-full text-center">
        <div className="w-20 h-20 rounded-3xl bg-red-500/10 border border-red-500/20 flex items-center justify-center mx-auto mb-6">
          <ShieldX className="w-10 h-10 text-red-400" />
        </div>
        <h2 className="text-2xl font-display font-black text-foreground mb-2">Không Có Quyền Truy Cập</h2>
        <p className="text-muted-foreground mb-2">
          Trang này yêu cầu quyền <span className={`font-bold ${requiredMeta?.color}`}>{requiredMeta?.label}</span>.
        </p>
        <p className="text-sm text-muted-foreground mb-8">
          Tài khoản của bạn là <span className={`font-bold ${meta?.color}`}>{meta?.label}</span> và không có quyền xem nội dung này.
        </p>
        <div className="flex gap-3 justify-center">
          <button onClick={() => setLocation((PORTAL_HOME as Record<string, string>)[user?.role || ""] || "/")}
            className="flex items-center gap-2 px-5 py-2.5 bg-primary hover:bg-primary/90 text-white rounded-xl text-sm font-bold transition-colors">
            <ArrowLeft className="w-4 h-4" />Về Trang Chủ
          </button>
          <button onClick={handleLogout}
            className="flex items-center gap-2 px-5 py-2.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 rounded-xl text-sm font-bold transition-colors">
            <LogOut className="w-4 h-4" />Đăng Xuất
          </button>
        </div>
      </div>
    </motion.div>
  );
}

// ─── Route Guard ──────────────────────────────────────────────────────────────
function Guard({ path, children }: { path: PortalRoutePath; children: React.ReactNode }) {
  const { user, token } = useAuthStore();
  const [cardPassModuleStatus, setCardPassModuleStatus] = useState<"checking" | "enabled" | "disabled" | "unavailable">("checking");
  const [featureFlagStatus, setFeatureFlagStatus] = useState<"checking" | "enabled" | "disabled" | "unavailable">("checking");
  const requiresCardPassModule = CARD_PASS_MODULE_PATHS.some((modulePath) => modulePath === path);
  const allowedRoles: readonly string[] = PORTAL_ROUTE_ACCESS[path];

  useEffect(() => {
    let active = true;
    if (!user || !token) { setFeatureFlagStatus("enabled"); return () => { active = false; }; }
    setFeatureFlagStatus("checking");
    let latestRequest = 0;
    const refresh = async () => {
      const requestId = ++latestRequest;
      try {
        const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/platform-admin/runtime/features?path=${encodeURIComponent(path)}`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        if (!response.ok) throw new Error("Runtime feature policy unavailable.");
        const result = await response.json() as { enabled?: boolean };
        if (active && requestId === latestRequest) setFeatureFlagStatus(result.enabled === false ? "disabled" : "enabled");
      } catch {
        // Do not leave previously fetched protected content visible if current access cannot be verified.
        if (active && requestId === latestRequest) setFeatureFlagStatus("unavailable");
      }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    const poll = window.setInterval(() => { void refresh(); }, 15_000);
    const unsubscribeAccessChanges = subscribePortalAccessChanges(user.role, path, refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    void refresh();
    return () => {
      active = false;
      window.clearInterval(poll);
      unsubscribeAccessChanges();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [path, token, user]);

  useEffect(() => {
    if (!requiresCardPassModule || !user || user.role === "super_admin" || !allowedRoles.includes(user.role)) return;
    let active = true;
    setCardPassModuleStatus("checking");
    if (!token) {
      setCardPassModuleStatus("unavailable");
      return () => { active = false; };
    }
    void fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/tickets/portal-access/me`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    }).then(async (response) => {
      if (!response.ok) throw new Error("Card & Pass module access could not be checked.");
      const access = await response.json() as { enabled?: boolean };
      if (active) setCardPassModuleStatus(access.enabled === true ? "enabled" : "disabled");
    }).catch(() => {
      if (active) setCardPassModuleStatus("unavailable");
    });
    return () => { active = false; };
  }, [allowedRoles, path, requiresCardPassModule, token, user]);

  if (!user) return <Redirect to="/" />;
  if (!allowedRoles.includes(user.role)) return <UnauthorizedPage requiredRole={allowedRoles[0]} />;
  if (!hasAssignedPortalScope(user)) return <UnauthorizedPage requiredRole={user.role} />;
  if (!canAccessPortalPath(user, path)) return <UnauthorizedPage requiredRole={user.role} />;
  if (featureFlagStatus === "checking") return <div className="flex min-h-72 items-center justify-center p-8 text-sm text-muted-foreground" role="status">Đang xác minh cấu hình tính năng…</div>;
  if (featureFlagStatus === "disabled") {
    return <section className="mx-auto my-12 max-w-xl rounded-2xl border bg-card p-8 text-center" data-testid="feature-flag-blocked">
      <ShieldX className="mx-auto mb-4 h-10 w-10 text-amber-600" aria-hidden="true" />
      <h1 className="text-xl font-bold">Tính năng chưa được phát hành</h1>
      <p className="mt-2 text-sm text-muted-foreground">Quản trị viên đã giới hạn tính năng này cho vai trò, môi trường hoặc nhóm triển khai khác.</p>
      <Link href={PORTAL_HOME[user.role]} className="mt-5 inline-flex rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Về trang chủ</Link>
    </section>;
  }
  if (featureFlagStatus === "unavailable") {
    return <section className="mx-auto my-12 max-w-xl rounded-2xl border bg-card p-8 text-center" data-testid="feature-flag-unavailable">
      <ShieldX className="mx-auto mb-4 h-10 w-10 text-amber-600" aria-hidden="true" />
      <h1 className="text-xl font-bold">Không thể xác minh quyền truy cập</h1>
      <p className="mt-2 text-sm text-muted-foreground">Nội dung được giữ kín cho đến khi xác minh lại quyền truy cập thành công.</p>
      <Link href={PORTAL_HOME[user.role]} className="mt-5 inline-flex rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Về trang chủ</Link>
    </section>;
  }
  if (requiresCardPassModule && user.role !== "super_admin") {
    if (cardPassModuleStatus === "checking") {
      return <div className="flex min-h-72 items-center justify-center p-8 text-sm text-muted-foreground" role="status">Đang xác minh quyền truy cập Card &amp; Pass…</div>;
    }
    if (cardPassModuleStatus !== "enabled") {
      return (
        <section className="mx-auto my-12 max-w-xl rounded-2xl border bg-card p-8 text-center" data-testid="card-pass-module-blocked">
          <ShieldX className="mx-auto mb-4 h-10 w-10 text-amber-600" aria-hidden="true" />
          <h1 className="text-xl font-bold">Không thể mở Card &amp; Pass</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {cardPassModuleStatus === "disabled"
              ? "Module Card & Pass hiện chưa được bật cho portal của bạn."
              : "Không thể xác minh quyền Card & Pass. Nội dung được giữ kín cho đến khi kiểm tra thành công."}
          </p>
          <Link href={PORTAL_HOME[user.role]} className="mt-5 inline-flex rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
            Về trang chủ
          </Link>
        </section>
      );
    }
  }
  return <>{children}</>;
}

const PORTAL_ROUTE_COMPONENTS = Object.fromEntries(
  Object.entries(PORTAL_PAGES).map(([path, Page]) => {
    const routePath = path as PortalRoutePath;
    const GuardedPage: ComponentType = () => (
      <Guard key={routePath} path={routePath}>
        <Page key={routePath} />
      </Guard>
    );
    return [routePath, GuardedPage];
  }),
) as Record<PortalRoutePath, ComponentType>;

// ─── Routes ───────────────────────────────────────────────────────────────────
function AppRoutes() {
  const { user, loginAsTestRole } = useAuthStore();
  const refreshCurrentUser = useAuthStore((state) => state.refreshCurrentUser);
  const [location] = useLocation();
  const isPublicDemoPath = location === "/demo" || location.startsWith("/demo/");
  const publicSitePaths = ["/", "/find-parking", "/services", "/partners", "/smart-parking", "/news", "/support"];
  const isPublicSitePath = publicSitePaths.includes(location);

  useEffect(() => {
    if (!import.meta.env.DEV || !user?.email.startsWith("portal-test-")) return;
    const portal = PORTAL_PREFIXES.find(({ prefix }) => location.startsWith(prefix));
    if (!portal || !TESTABLE_PORTAL_ROLES.has(portal.role) || portal.role === user.role) return;
    void loginAsTestRole(portal.role as "lot_admin" | "staff" | "technical_admin");
  }, [location, loginAsTestRole, user?.email, user?.role]);

  useEffect(() => {
    if (!user || isPublicDemoPath || isPublicSitePath) return;
    const refreshIfCurrentUser = (userId?: number) => {
      if (userId === undefined || useAuthStore.getState().user?.id === userId) {
        void refreshCurrentUser();
      }
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refreshIfCurrentUser();
    };
    const onScopeChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ userId?: number }>).detail;
      refreshIfCurrentUser(detail?.userId);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== ACCOUNT_SCOPE_STORAGE_KEY || !event.newValue) return;
      try {
        refreshIfCurrentUser(JSON.parse(event.newValue).userId);
      } catch {}
    };

    void refreshCurrentUser();
    const interval = window.setInterval(refreshWhenVisible, 15_000);
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener(ACCOUNT_SCOPE_CHANGED_EVENT, onScopeChanged);
    window.addEventListener("storage", onStorage);

    const channel = typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("parkos-account-scope")
      : null;
    channel?.addEventListener("message", (event: MessageEvent<{ userId?: number }>) => {
      refreshIfCurrentUser(event.data?.userId);
    });

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener(ACCOUNT_SCOPE_CHANGED_EVENT, onScopeChanged);
      window.removeEventListener("storage", onStorage);
      channel?.close();
    };
  }, [isPublicDemoPath, isPublicSitePath, user?.id, refreshCurrentUser]);

  if (location.startsWith("/pay/")) return <DriverPaymentPage />;
  if (location === "/demo" || location.startsWith("/demo/")) {
    return (
      <Switch>
        <Route path="/demo" component={PublicPortalDemo} />
        <Route path="/demo/:portalSlug" component={PublicPortalDemo} />
        <Route component={NotFound} />
      </Switch>
    );
  }

  if (isPublicSitePath && (!user || location !== "/")) return <PublicWebsite />;

  if (!user) {
    return (
      <Switch>
        <Route path="/" component={PublicWebsite} />
        <Route path="/login" component={Login} />
        <Route component={UnauthenticatedRedirect} />
      </Switch>
    );
  }

  return (
    <DashboardLayout>
      <Switch>
        <Route path="/login" component={() => <Redirect to={PORTAL_HOME[user.role]} />} />
        <Route path="/" component={() => <Redirect to={PORTAL_HOME[user.role]} />} />

        {Object.keys(PORTAL_PAGES).map((path) => {
          const routePath = path as PortalRoutePath;
          return (
            <Route
              key={routePath}
              path={routePath}
              component={PORTAL_ROUTE_COMPONENTS[routePath]}
            />
          );
        })}

        <Route component={NotFound} />
      </Switch>
    </DashboardLayout>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <AppRoutes />
        </WouterRouter>
        <Toaster />
        <PromptDialogHost />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
