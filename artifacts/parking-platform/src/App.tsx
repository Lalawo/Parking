import { Suspense, lazy, useEffect, useState, type ComponentType } from "react";
import { autoRefreshAllowed, useManualRefreshToken } from "@/lib/auto-refresh";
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
const PublicPortalDemo = lazyPage(() => import("@/pages/public-portal-demo"));
import PublicWebsite from "@/pages/public-website";
const DriverPaymentPage = lazyPage(() => import("@/pages/driver-payment"));
import NotFound from "@/pages/not-found";
import { motion } from "framer-motion";
import { ShieldX, ArrowLeft, LogOut } from "lucide-react";

// Pages load on demand so the first download stays small. If a chunk from an older
// deployment is gone, reload once to pick up the new file names.
function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => load().catch((error) => {
    const key = "parkos_chunk_reload";
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, "1");
      window.location.reload();
      return new Promise<{ default: T }>(() => {});
    }
    throw error;
  }).then((module) => { sessionStorage.removeItem("parkos_chunk_reload"); return module; }));
}

function PageFallback() {
  return <div className="flex min-h-[40vh] items-center justify-center text-sm text-muted-foreground">Đang tải…</div>;
}

const SuperAdminDashboard = lazyPage(() => import("@/pages/super-admin/dashboard-live"));
const SuperAdminPartners = lazyPage(() => import("@/pages/super-admin/partners-directory"));
const SuperAdminParkingLots = lazyPage(() => import("@/pages/super-admin/parking-lots"));
const SuperAdminOperatingHours = lazyPage(() => import("@/pages/super-admin/operating-hours"));
const SuperAdminPortfolioMap = lazyPage(() => import("@/pages/super-admin/portfolio-map"));
const SuperAdminStaff = lazyPage(() => import("@/pages/super-admin/staff-live"));
const SuperAdminDevices = lazyPage(() => import("@/pages/super-admin/devices"));
const SuperAdminDeviceCatalog = lazyPage(() => import("@/pages/super-admin/device-catalog"));
const SuperAdminPricing = lazyPage(() => import("@/pages/super-admin/pricing-management"));
const SuperAdminTransactions = lazyPage(() => import("@/pages/super-admin/transactions"));
const TransactionAdjustments = lazyPage(() => import("@/pages/super-admin/transaction-adjustments"));
const Parking360Export = lazyPage(() => import("@/pages/super-admin/parking-360-export"));
const SuperAdminAccounts = lazyPage(() => import("@/pages/super-admin/accounts"));
const SuperAdminOrganizationSiteRoles = lazyPage(() => import("@/pages/super-admin/organization-site-roles"));
const SuperAdminApprovals = lazyPage(() => import("@/pages/super-admin/approvals"));
const SuperAdminCameraConfig = lazyPage(() => import("@/pages/super-admin/camera-config-live"));
const SuperAdminDepartments = lazyPage(() => import("@/pages/super-admin/departments-live"));
const SuperAdminRoles = lazyPage(() => import("@/pages/super-admin/roles-access"));
const SuperAdminMonitoring = lazyPage(() => import("@/pages/super-admin/monitoring"));
const SuperAdminSupportTickets = lazyPage(() => import("@/pages/super-admin/support-tickets"));
const SuperAdminIotGateways = lazyPage(() => import("@/pages/super-admin/iot-gateways"));
const SuperAdminZones = lazyPage(() => import("@/pages/super-admin/zones"));
const SuperAdminCamerasLive = lazyPage(() => import("@/pages/super-admin/cameras-live"));
const SuperAdminTickets = lazyPage(() => import("@/pages/super-admin/tickets"));
const SuperAdminTransientTickets = lazyPage(() => import("@/pages/super-admin/transient-tickets"));
const SuperAdminCardPassCatalog = lazyPage(() => import("@/pages/super-admin/card-pass-catalog"));
const SuperAdminCardPassPolicies = lazyPage(() => import("@/pages/super-admin/card-pass-policies"));
const SuperAdminCardPassOverview = lazyPage(() => import("@/pages/super-admin/card-pass-overview"));
const CardPassRequestsPage = lazyPage(() => import("@/pages/card-pass-requests"));
const SuperAdminSubscriptions = lazyPage(() => import("@/pages/super-admin/subscriptions"));
const SuperAdminSystemLogs = lazyPage(() => import("@/pages/super-admin/system-logs"));
const SuperAdminVehicles = lazyPage(() => import("@/pages/super-admin/vehicles"));
const SuperAdminLocalInstallations = lazyPage(() => import("@/pages/super-admin/local-installations"));
const SuperAdminPaymentProviders = lazyPage(() => import("@/pages/super-admin/payment-providers"));
const SuperAdminConfigurationHub = lazyPage(() => import("@/pages/super-admin/configuration-hub"));
const PortalModuleAccess = lazyPage(() => import("@/pages/super-admin/portal-module-access"));
const SupportRequestsPage = lazyPage(() => import("@/pages/support-requests"));
const SupportNocWorkspace = lazyPage(() => import("@/pages/support-noc"));

const PartnerDashboard = lazyPage(() => import("@/pages/partner/dashboard-live"));
const PartnerParkingLots = lazyPage(() => import("@/pages/partner/parking-lots-live"));
const PartnerStaff = lazyPage(() => import("@/pages/partner/staff-live"));
const PartnerVehicleList = lazyPage(() => import("@/pages/partner/vehicle-list"));
import VehicleCardsPortal, { VehicleCardsLotGate } from "@/pages/vehicle-cards";
const PartnerCardPassOverview = lazyPage(() => import("@/pages/partner/card-pass-overview"));
const PartnerContracts = lazyPage(() => import("@/pages/partner/contracts-live"));
const PartnerOrganization = lazyPage(() => import("@/pages/partner/organization-live"));
const CardPassAccessHistoryPage = lazyPage(() => import("@/pages/card-pass-access-history"));

const LotDashboard = lazyPage(() => import("@/pages/lot/dashboard"));
const LotLiveParking = lazyPage(() => import("@/pages/lot/live-parking-live"));
const LotParkingMap = lazyPage(() => import("@/pages/lot/parking-map"));
const LotStaff = lazyPage(() => import("@/pages/lot/staff-live"));
const LotEntry = lazyPage(() => import("@/pages/lot/entry"));
const LotExit = lazyPage(() => import("@/pages/lot/exit"));
const LotMonthlyTickets = lazyPage(() => import("@/pages/lot/monthly-tickets"));
const LotTransactions = lazyPage(() => import("@/pages/lot/transactions"));
const CashConfirmationAuditPage = lazyPage(() => import("@/pages/lot/cash-confirmation-audit"));
const OperationsCenter = lazyPage(() => import("@/pages/operations-center"));

const StaffDashboard = lazyPage(() => import("@/pages/staff/dashboard"));
const StaffEntry = lazyPage(() => import("@/pages/staff/entry"));
const StaffExit = lazyPage(() => import("@/pages/staff/exit"));
const StaffCashierShifts = lazyPage(() => import("@/pages/staff/cashier-shifts"));
const StaffVehicleLookup = lazyPage(() => import("@/pages/staff/vehicle-lookup"));

const TechDashboard = lazyPage(() => import("@/pages/tech/dashboard-live"));
const TechInstallations = lazyPage(() => import("@/pages/tech/installations-live"));
const TechDevices = lazyPage(() => import("@/pages/tech/devices-live"));
const TechCredentialSync = lazyPage(() => import("@/pages/tech/credential-sync-live"));
const TechNetworkChecks = lazyPage(() => import("@/pages/tech/network-checks"));
const TechDiagnostics = lazyPage(() => import("@/pages/tech/diagnostics"));
const TechMonitoring = lazyPage(() => import("@/pages/tech/monitoring"));
const TechPartners = lazyPage(() => import("@/pages/tech/partners-live"));
const TechUpgrades = lazyPage(() => import("@/pages/tech/upgrades"));
const TechMaintenance = lazyPage(() => import("@/pages/tech/maintenance"));
const TechLogs = lazyPage(() => import("@/pages/tech/logs"));
const Reports = lazyPage(() => import("@/pages/reports"));
const SiteAdminWorkspace = lazyPage(() => import("@/pages/lot/site-admin-workspace"));
const SiteAdminOperatingHours = lazyPage(() => import("@/pages/lot/operating-hours"));
const CashierShiftSummary = lazyPage(() => import("@/pages/lot/cashier-shift-summary"));
const CustomerVehicleLedger = lazyPage(() => import("@/pages/lot/customer-vehicle-ledger"));
const SiteAdminDiscounts = lazyPage(() => import("@/pages/lot/site-admin-discounts"));
const SiteAdminManualOperations = lazyPage(() => import("@/pages/lot/manual-operations"));
const SiteAdminPricing = lazyPage(() => import("@/pages/lot/site-pricing"));
const SiteAdminBlacklist = lazyPage(() => import("@/pages/lot/site-blacklist"));
const TechnicalWorkspace = lazyPage(() => import("@/pages/tech/technical-workspace"));
const TechnicalOfflinePolicies = lazyPage(() => import("@/pages/tech/offline-policies-live"));
const TechnicalSyncStatus = lazyPage(() => import("@/pages/tech/sync-status-live"));
const CustomerPortal = lazyPage(() => import("@/pages/customer/customer-portal"));
const CustomerCardsPage = lazyPage(() => import("@/pages/customer/customer-cards"));

// Card & Access Management: one page per screen, shared by every portal; the API scopes the data.
const CardDashboardPage = lazyPage(() => import("@/pages/cards/dashboard"));
const CardCatalogPage = lazyPage(() => import("@/pages/cards/catalog"));
const CardInventoryPage = lazyPage(() => import("@/pages/cards/inventory"));
const CardDistributionPage = lazyPage(() => import("@/pages/cards/distribution"));
const CardIssuancePage = lazyPage(() => import("@/pages/cards/issuance"));
const CardAssignmentsPage = lazyPage(() => import("@/pages/cards/assignments"));
const CardEntitlementsPage = lazyPage(() => import("@/pages/cards/entitlements"));
const CardLifecyclePage = lazyPage(() => import("@/pages/cards/lifecycle"));
const CardAccessPage = lazyPage(() => import("@/pages/cards/access"));
const CardFinancePage = lazyPage(() => import("@/pages/cards/finance"));
const CardAuditPage = lazyPage(() => import("@/pages/cards/audit"));
const CardReadersPage = lazyPage(() => import("@/pages/cards/readers"));
const Card360Page = lazyPage(() => import("@/pages/cards/card-360"));
const CardVerifyPage = lazyPage(() => import("@/pages/cards/verify"));
const StaffCardEventsPage = lazyPage(() => import("@/pages/cards/staff-events"));
const CardSyncPage = lazyPage(() => import("@/pages/cards/sync"));
const CARD_ADMIN_PAGES = {
  dashboard: CardDashboardPage, catalog: CardCatalogPage, inventory: CardInventoryPage, distribution: CardDistributionPage,
  issuance: CardIssuancePage, assignments: CardAssignmentsPage, entitlements: CardEntitlementsPage, lifecycle: CardLifecyclePage,
  access: CardAccessPage, finance: CardFinancePage, audit: CardAuditPage, detail: Card360Page,
} as const;
const cardPages = <P extends string>(prefix: P) => Object.fromEntries(
  Object.entries(CARD_ADMIN_PAGES).map(([page, component]) => [`${prefix}/${page}`, component]),
) as unknown as { [K in keyof typeof CARD_ADMIN_PAGES as `${P}/${K}`]: ComponentType };
const SiteConfigurationPage = lazyPage(() => import("@/pages/site-configuration"));
const SuperAdminModulePlaceholder = lazyPage(() => import("@/pages/super-admin/module-placeholder"));
const LaneEquipmentPage = lazyPage(() => import("@/pages/lane-equipment"));
const SiteDeploymentPage = lazyPage(() => import("@/pages/super-admin/site-deployment"));
const DeviceStockPage = lazyPage(() => import("@/pages/super-admin/device-stock"));

const TESTABLE_PORTAL_ROLES = new Set(["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin"]);
const SITE_ADMIN_WORKSPACE_PAGES = Object.fromEntries(
  SITE_ADMIN_WORKSPACE_PATHS.map((path) => [path, SiteAdminWorkspace]),
) as unknown as Record<(typeof SITE_ADMIN_WORKSPACE_PATHS)[number], ComponentType>;
SITE_ADMIN_WORKSPACE_PAGES["/lot/customers"] = CustomerVehicleLedger;
SITE_ADMIN_WORKSPACE_PAGES["/lot/local/lane-mapping"] = LaneEquipmentPage;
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
  // Parking models are master data now (5.1 Parking Model Management); the old MODE template page is gone.
  "/super-admin/lot-templates": () => <Redirect to="/super-admin/module?page=parking-model-list" />,
  "/super-admin/site-configuration": SiteConfigurationPage,
  "/super-admin/module": SuperAdminModulePlaceholder,
  "/super-admin/site-deployment": SiteDeploymentPage,
  "/super-admin/device-stock": DeviceStockPage,
  "/super-admin/lane-equipment": LaneEquipmentPage,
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
  "/super-admin/tickets/transient": SuperAdminTransientTickets,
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
  // The old site stock page is replaced by the card module's inventory; keep the address for bookmarks.
  "/lot/card-pass/cards": () => <Redirect to="/lot/cards/inventory" />,
  ...cardPages("/super-admin/cards"),
  "/super-admin/cards/readers": CardReadersPage,
  ...cardPages("/partner/cards"),
  ...cardPages("/lot/cards"),
  "/lot/cards/readers": CardReadersPage,
  "/staff/cards/verify": CardVerifyPage,
  "/staff/cards/events": StaffCardEventsPage,
  "/staff/cards/detail": Card360Page,
  "/tech/cards/readers": CardReadersPage,
  "/tech/cards/sync": CardSyncPage,
  "/customer/cards": CustomerCardsPage,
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
  // The old "Quản lý bãi xe" hub only repeated menu entries.
  "/lot/management": () => <Redirect to={useAuthStore.getState().user?.role === "partner_admin" ? "/partner/parking-lots" : "/lot/site-information"} />,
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
  "/tech/lane-equipment": LaneEquipmentPage,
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
  // The signed-in profile is re-read every 15 s on lane pages and arrives as a new object each time. Access is
  // re-checked only when the account itself changes, so a periodic profile refresh never unmounts the page
  // (which used to wipe a vehicle half-way through payment at the exit lane).
  const accountKey = user ? `${user.id}:${user.role}` : "";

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
    const onVisible = () => { if (document.visibilityState === "visible" && autoRefreshAllowed()) void refresh(); };
    const poll = window.setInterval(() => { if (!autoRefreshAllowed()) return; void refresh(); }, 15_000);
    const unsubscribeAccessChanges = subscribePortalAccessChanges(user.role, path, refresh);
    const autoFocusrefresh = () => { if (autoRefreshAllowed()) refresh(); }; window.addEventListener("focus", autoFocusrefresh);
    document.addEventListener("visibilitychange", onVisible);
    void refresh();
    return () => {
      active = false;
      window.clearInterval(poll);
      unsubscribeAccessChanges();
      window.removeEventListener("focus", autoFocusrefresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [path, token, accountKey]);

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
  }, [allowedRoles, path, requiresCardPassModule, token, accountKey]);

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
  const [location, navigate] = useLocation();
  const manualRefreshToken = useManualRefreshToken();

  // Plain <a href="/..."> links inside the app would reload the whole browser page
  // (and lose anything typed in forms). Route them through the client router instead.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target && anchor.target !== "_self" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/assets/")) return;
      const base = import.meta.env.BASE_URL.replace(/\/$/, "");
      if (base && !url.pathname.startsWith(base)) return;
      const target = url.pathname.slice(base.length) + url.search + url.hash;
      if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) return;
      event.preventDefault();
      navigate(target);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [navigate]);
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
      if (document.visibilityState === "visible" && autoRefreshAllowed()) refreshIfCurrentUser();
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
    const interval = window.setInterval(() => { if (autoRefreshAllowed()) void refreshWhenVisible(); }, 15_000);
    const autoFocusrefreshWhenVisible = () => { if (autoRefreshAllowed()) refreshWhenVisible(); }; window.addEventListener("focus", autoFocusrefreshWhenVisible);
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
      window.removeEventListener("focus", autoFocusrefreshWhenVisible);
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
      <Suspense fallback={<PageFallback />}>
      <Switch key={manualRefreshToken}>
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
      </Suspense>
    </DashboardLayout>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <Suspense fallback={<PageFallback />}><AppRoutes /></Suspense>
        </WouterRouter>
        <Toaster />
        <PromptDialogHost />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
