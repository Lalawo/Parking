import type { UserRole } from "@workspace/api-client-react";
import {
  Activity, AlertTriangle, ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, BadgeCheck, Ban, BarChart3, Building2, CalendarDays, Camera, Clock3,
  Car, CheckCircle2, CircleDollarSign, ClipboardCheck, ClipboardList, Cpu, CreditCard, Crown, DoorOpen, Factory, FilePlus2, FileText,
  FolderKanban, Hand, History, House, KeyRound, Layers, LayoutDashboard, List, ListChecks, Lock, Map, MapPin, MonitorCheck, Package, PackageCheck,
  PackagePlus, Radio, RefreshCw, Repeat2, RotateCcw, ScanLine, ScrollText, Search, Settings, Shield, ShieldAlert, ShieldCheck, ShieldX, Tags,
  Ticket, Truck, Undo2, UserCheck, UserRound, Users, Wallet, Warehouse, Wrench,
  ArrowRightLeft, Banknote, Barcode, Bell, Boxes, Building, CalendarClock, Database, Fingerprint, Gauge, Globe2, HardDrive, Link2,
  MapPinned, Network, PieChart, Plug, QrCode, Receipt, Rocket, Router, Scale, Server, Sliders, Split, Timer, TrendingUp, UserCog,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * The canonical client-side route and role contract.
 *
 * Keep data scope enforcement in portal-access.ts and the API server; this map
 * only declares which authenticated roles may enter each page.
 */
export const PORTAL_ROUTE_ACCESS = {
  "/super-admin/dashboard": ["super_admin"],
  "/super-admin/operations-center": ["super_admin"],
  "/super-admin/partners": ["super_admin"],
  "/super-admin/organization-site-roles": ["super_admin"],
  "/super-admin/parking-lots": ["super_admin"],
  "/super-admin/operating-hours": ["super_admin"],
  "/super-admin/lot-templates": ["super_admin"],
  "/super-admin/site-configuration": ["super_admin"],
  "/super-admin/module": ["super_admin"],
  "/super-admin/site-deployment": ["super_admin"],
  "/super-admin/device-stock": ["super_admin"],
  "/super-admin/lane-equipment": ["super_admin"],
  "/super-admin/portfolio-map": ["super_admin"],
  "/super-admin/staff": ["super_admin"],
  "/super-admin/devices": ["super_admin"],
  "/super-admin/device-catalog": ["super_admin"],
  "/super-admin/pricing": ["super_admin"],
  "/super-admin/transactions": ["super_admin"],
  "/super-admin/payment-providers": ["super_admin"],
  "/super-admin/integrations/connectors": ["super_admin"],
  "/super-admin/integrations/clients": ["super_admin"],
  "/super-admin/integrations/webhooks": ["super_admin"],
  "/super-admin/integrations/secrets": ["super_admin"],
  "/super-admin/integrations/rate-limits": ["super_admin"],
  "/super-admin/system-config/feature-flags": ["super_admin"],
  "/super-admin/system-config/portal-modules": ["super_admin"],
  "/super-admin/system-config/offline-sync": ["super_admin"],
  "/super-admin/system-config/notifications": ["super_admin"],
  "/super-admin/system-config/releases": ["super_admin"],
  "/parking-360-export": ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin"],
  "/vehicle-cards": ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin"],
  "/super-admin/accounts": ["super_admin"],
  "/super-admin/device-management": ["super_admin"],
  "/super-admin/partner-approval": ["super_admin"],
  "/super-admin/lot-approval": ["super_admin"],
  "/super-admin/approvals": ["super_admin"],
  "/super-admin/camera-config": ["super_admin"],
  "/super-admin/departments": ["super_admin"],
  "/super-admin/roles": ["super_admin"],
  "/super-admin/monitoring": ["super_admin"],
  "/super-admin/support-tickets": ["super_admin"],
  "/super-admin/financial": ["super_admin"],
  "/super-admin/financial/adjustments": ["super_admin"],
  "/super-admin/iot-gateways": ["super_admin"],
  "/super-admin/zones": ["super_admin"],
  "/super-admin/cameras-live": ["super_admin"],
  "/super-admin/tickets": ["super_admin"],
  "/super-admin/card-pass/dashboard": ["super_admin"],
  "/super-admin/tickets/transient": ["super_admin"],
  "/super-admin/card-pass/requests": ["super_admin"],
  "/super-admin/card-pass/access-history": ["super_admin"],
  "/partner/card-pass/requests": ["partner_admin"],
  "/partner/card-pass/overview": ["partner_admin"],
  "/lot/card-pass/requests": ["lot_admin"],
  "/lot/card-pass/access-history": ["lot_admin"],
  "/lot/card-pass/cards": ["lot_admin"],
  "/super-admin/card-pass/partners-sites": ["super_admin"],
  "/super-admin/card-pass/fees": ["super_admin"],
  "/super-admin/card-pass/catalog": ["super_admin"],
  "/super-admin/card-pass/policies": ["super_admin"],
  // Card & Access Management (docs/specs/11-the-va-quyen-ra-vao): one module, one page set per portal.
  "/super-admin/cards/dashboard": ["super_admin"],
  "/super-admin/cards/catalog": ["super_admin"],
  "/super-admin/cards/inventory": ["super_admin"],
  "/super-admin/cards/distribution": ["super_admin"],
  "/super-admin/cards/issuance": ["super_admin"],
  "/super-admin/cards/assignments": ["super_admin"],
  "/super-admin/cards/entitlements": ["super_admin"],
  "/super-admin/cards/lifecycle": ["super_admin"],
  "/super-admin/cards/access": ["super_admin"],
  "/super-admin/cards/finance": ["super_admin"],
  "/super-admin/cards/audit": ["super_admin"],
  "/super-admin/cards/readers": ["super_admin"],
  "/super-admin/cards/detail": ["super_admin"],
  "/partner/cards/dashboard": ["partner_admin"],
  "/partner/cards/catalog": ["partner_admin"],
  "/partner/cards/inventory": ["partner_admin"],
  "/partner/cards/distribution": ["partner_admin"],
  "/partner/cards/issuance": ["partner_admin"],
  "/partner/cards/assignments": ["partner_admin"],
  "/partner/cards/entitlements": ["partner_admin"],
  "/partner/cards/lifecycle": ["partner_admin"],
  "/partner/cards/access": ["partner_admin"],
  "/partner/cards/finance": ["partner_admin"],
  "/partner/cards/audit": ["partner_admin"],
  "/partner/cards/detail": ["partner_admin"],
  "/lot/cards/dashboard": ["lot_admin"],
  "/lot/cards/catalog": ["lot_admin"],
  "/lot/cards/inventory": ["lot_admin"],
  "/lot/cards/distribution": ["lot_admin"],
  "/lot/cards/issuance": ["lot_admin"],
  "/lot/cards/assignments": ["lot_admin"],
  "/lot/cards/entitlements": ["lot_admin"],
  "/lot/cards/lifecycle": ["lot_admin"],
  "/lot/cards/access": ["lot_admin"],
  "/lot/cards/finance": ["lot_admin"],
  "/lot/cards/audit": ["lot_admin"],
  "/lot/cards/readers": ["lot_admin"],
  "/lot/cards/detail": ["lot_admin"],
  "/staff/cards/verify": ["staff"],
  "/staff/cards/events": ["staff"],
  "/staff/cards/detail": ["staff"],
  "/tech/cards/readers": ["technical_admin"],
  "/tech/cards/sync": ["technical_admin"],
  "/customer/cards": ["individual_customer", "business_customer_admin"],
  "/super-admin/subscriptions": ["super_admin"],
  "/super-admin/system-logs": ["super_admin"],
  "/super-admin/vehicles": ["super_admin"],
  "/super-admin/local-installations": ["super_admin"],
  "/partner/dashboard": ["partner_admin"],
  "/partner/operations-center": ["partner_admin"],
  "/partner/parking-lots": ["partner_admin"],
  "/partner/site-configuration": ["partner_admin"],
  "/partner/staff": ["partner_admin"],
  "/partner/vehicle-list": ["partner_admin"],
  "/partner/audit-logs": ["partner_admin"],
  "/partner/transactions": ["partner_admin"],
  "/partner/contracts": ["partner_admin"],
  "/partner/organization": ["partner_admin"],
  "/lot/operations-center": ["lot_admin"],
  "/lot/dashboard": ["lot_admin"],
  "/lot/live-parking": ["lot_admin"],
  "/lot/parking-map": ["lot_admin", "partner_admin"],
  "/lot/staff": ["lot_admin", "partner_admin"],
  "/lot/entry": ["lot_admin"],
  "/lot/exit": ["lot_admin"],
  "/lot/management": ["lot_admin", "partner_admin"],
  "/lot/monthly-tickets": ["lot_admin"],
  "/lot/transactions": ["lot_admin"],
  "/lot/tickets": ["lot_admin"],
  "/lot/tickets/lost-damaged": ["lot_admin"],
  "/lot/operations/manual": ["lot_admin"],
  "/lot/customers": ["lot_admin"],
  "/lot/vehicles": ["lot_admin"],
  "/lot/vehicle-history": ["lot_admin"],
  "/lot/membership": ["lot_admin"],
  "/lot/vehicles/registered": ["lot_admin"],
  "/lot/blacklist": ["lot_admin"],
  "/lot/card-pass/catalog": ["lot_admin"],
  "/lot/cashier-shifts": ["lot_admin"],
  "/lot/refunds": ["lot_admin"],
  "/lot/discounts": ["lot_admin"],
  "/lot/reconciliation": ["lot_admin"],
  "/lot/rate-plans": ["lot_admin"],
  "/lot/vehicle-categories": ["lot_admin"],
  "/lot/pricing/hourly-daily": ["lot_admin"],
  "/lot/pricing/monthly": ["lot_admin"],
  "/lot/pricing/grace-period": ["lot_admin"],
  "/lot/pricing/holidays": ["lot_admin"],
  "/lot/site-configuration": ["lot_admin"],
  "/lot/site-information": ["lot_admin"],
  "/lot/zones": ["lot_admin"],
  "/lot/lane-topology": ["lot_admin"],
  "/lot/operating-hours": ["lot_admin"],
  "/lot/local/nodes": ["lot_admin"],
  "/lot/local/node-assignments": ["lot_admin"],
  "/lot/local/devices": ["lot_admin"],
  "/lot/local/device-connections": ["lot_admin"],
  "/lot/local/lane-mapping": ["lot_admin"],
  "/lot/shifts": ["lot_admin"],
  "/lot/permissions": ["lot_admin"],
  "/lot/audit-logs": ["lot_admin"],
  "/lot/local-mode": ["lot_admin"],
  "/lot/synchronization": ["lot_admin"],
  "/lot/offline-policies": ["lot_admin"],
  "/lot/failover": ["lot_admin"],
  "/lot/system-logs": ["lot_admin"],
  "/staff/dashboard": ["staff"],
  "/staff/operations-center": ["staff"],
  "/staff/card-pass/access-history": ["staff"],
  "/staff/entry": ["staff"],
  "/staff/exit": ["staff"],
  "/staff/shifts": ["staff"],
  "/staff/lookup": ["staff"],
  "/tech/dashboard": ["technical_admin"],
  "/tech/operations-center": ["technical_admin"],
  "/tech/installations": ["technical_admin"],
  "/tech/devices": ["technical_admin"],
  "/tech/lane-equipment": ["technical_admin"],
  "/tech/lot-setup": ["technical_admin"],
  "/tech/monitoring": ["technical_admin"],
  "/tech/partners": ["technical_admin"],
  "/tech/upgrades": ["technical_admin"],
  "/tech/maintenance": ["technical_admin"],
  "/tech/logs": ["technical_admin"],
  "/tech/credential-sync": ["technical_admin"],
  "/tech/offline-policies": ["technical_admin"],
  "/tech/sync-status": ["technical_admin"],
  "/tech/network-checks": ["technical_admin"],
  "/tech/diagnostics": ["technical_admin"],
  "/reports": ["super_admin", "partner_admin", "lot_admin"],
  "/support/requests": ["partner_admin", "lot_admin", "staff", "technical_admin", "support_noc"],
  "/support/operations-center": ["support_noc", "super_admin"],
  "/customer/portal": ["individual_customer", "business_customer_admin"],
} as const satisfies Record<string, readonly UserRole[]>;

export type PortalRoutePath = keyof typeof PORTAL_ROUTE_ACCESS;

/**
 * Pages behind the per-portal Card & Pass switch (Super Admin is never switched off). Lane verification and
 * the operator's own lane events stay outside it: a gate must keep working when the management screens are off.
 */
export const CARD_PASS_MODULE_PATHS = [
  "/vehicle-cards", "/lot/monthly-tickets", "/lot/card-pass/requests", "/lot/card-pass/cards",
  "/lot/card-pass/catalog", "/lot/card-pass/access-history", "/lot/pricing/monthly",
  "/partner/card-pass/requests", "/partner/card-pass/overview", "/staff/card-pass/access-history",
  "/tech/offline-policies", "/tech/sync-status",
  "/partner/cards/dashboard", "/partner/cards/catalog", "/partner/cards/inventory", "/partner/cards/distribution", "/partner/cards/issuance",
  "/partner/cards/assignments", "/partner/cards/entitlements", "/partner/cards/lifecycle", "/partner/cards/access", "/partner/cards/finance",
  "/partner/cards/audit", "/partner/cards/detail", "/lot/cards/dashboard", "/lot/cards/catalog", "/lot/cards/inventory",
  "/lot/cards/distribution", "/lot/cards/issuance", "/lot/cards/assignments", "/lot/cards/entitlements", "/lot/cards/lifecycle",
  "/lot/cards/access", "/lot/cards/finance", "/lot/cards/audit", "/lot/cards/readers", "/lot/cards/detail",
  "/staff/cards/detail", "/tech/cards/readers", "/tech/cards/sync",
] as const satisfies readonly PortalRoutePath[];

export const SITE_ADMIN_WORKSPACE_PATHS = [
  "/lot/tickets", "/lot/tickets/lost-damaged", "/lot/operations/manual",
  "/lot/customers", "/lot/vehicles", "/lot/vehicle-history", "/lot/membership",
  "/lot/vehicles/registered", "/lot/blacklist", "/lot/card-pass/catalog",
  "/lot/cashier-shifts", "/lot/refunds", "/lot/discounts", "/lot/reconciliation",
  "/lot/rate-plans", "/lot/vehicle-categories", "/lot/pricing/hourly-daily",
  "/lot/pricing/monthly", "/lot/pricing/grace-period", "/lot/pricing/holidays",
  "/lot/site-information", "/lot/zones", "/lot/lane-topology", "/lot/operating-hours",
  "/lot/local/nodes", "/lot/local/node-assignments", "/lot/local/devices",
  "/lot/local/device-connections", "/lot/local/lane-mapping", "/lot/shifts",
  "/lot/permissions", "/lot/audit-logs", "/lot/local-mode", "/lot/synchronization",
  "/lot/offline-policies", "/lot/failover", "/lot/system-logs",
] as const satisfies readonly PortalRoutePath[];

export const TECH_ADMIN_WORKSPACE_PATHS = [
  "/tech/credential-sync", "/tech/offline-policies", "/tech/sync-status",
] as const satisfies readonly PortalRoutePath[];

export const PORTAL_HOME = {
  super_admin: "/super-admin/dashboard",
  partner_admin: "/partner/dashboard",
  lot_admin: "/lot/dashboard",
  staff: "/staff/dashboard",
  technical_admin: "/tech/dashboard",
  support_noc: "/support/operations-center",
  individual_customer: "/customer/portal",
  business_customer_admin: "/customer/portal",
} as const satisfies Record<UserRole, PortalRoutePath>;

export const PORTAL_PREFIXES = [
  { prefix: "/super-admin/", role: "super_admin" },
  { prefix: "/partner/", role: "partner_admin" },
  { prefix: "/lot/", role: "lot_admin" },
  { prefix: "/staff/", role: "staff" },
  { prefix: "/tech/", role: "technical_admin" },
  { prefix: "/support/", role: "support_noc" },
  { prefix: "/customer/", role: "individual_customer" },
] as const satisfies readonly { prefix: string; role: UserRole }[];

export type PortalNavItem = {
  name: string;
  path: PortalRoutePath | null;
  query?: string;
  icon: LucideIcon;
  status?: string;
  /** Vietnamese meaning of an English menu name: shown as the tooltip and matched by the menu search. */
  hint?: string;
  /**
   * Second menu level inside a group (the Super Admin card tree). Consecutive entries with the same folder are drawn
   * as one collapsible folder; `items` stays a flat list so access filtering and module switches work per page.
   */
  folder?: string;
  folderIcon?: LucideIcon;
  /** Pages opened from this entry (e.g. Card 360 from Card List) that keep it highlighted. */
  also?: PortalRoutePath[];
  /** Other query strings that still mean this entry, e.g. the damaged-cards tab of "Lost / Damaged Cards". */
  alsoQuery?: string[];
  /** The entry is the page's default tab: it is also active when the URL carries no query. */
  isDefault?: boolean;
  /** Working pages that cover this entry until its own screen is built (shown on the shared module page). */
  related?: PortalRoutePath[];
};

export type PortalNavGroup = { label: string; items: PortalNavItem[] };
const navFolder = (folder: string, folderIcon: LucideIcon, items: PortalNavItem[]): PortalNavItem[] =>
  items.map((item) => ({ ...item, folder, folderIcon }));
/**
 * Super Admin entries whose screen is not built yet all open one page, /super-admin/module?page=<slug>. That page shows
 * what the entry will hold and links the working pages that cover it today, so the menu never has a dead entry.
 */
export const SUPER_ADMIN_MODULE_PATH = "/super-admin/module" satisfies PortalRoutePath;
const slugify = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/g, "d").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** A menu entry that opens a working page. */
const live = (name: string, path: PortalRoutePath, icon: LucideIcon, hint: string, extra: Partial<PortalNavItem> = {}): PortalNavItem => ({
  name, path, icon, hint, ...extra,
});
/** A menu entry served by the shared Super Admin module page (master data, data views, cases). `slug` only when the name repeats. */
const moduleScreen = (name: string, icon: LucideIcon, hint: string, related: PortalRoutePath[] = [], slug?: string): PortalNavItem => ({
  name, path: SUPER_ADMIN_MODULE_PATH, query: `page=${slug ?? slugify(name)}`, icon, hint, related,
});

const SUPER_ADMIN_NAV: PortalNavGroup[] = [
  { label: "01 · Dashboard", items: [
    live("Platform Overview", "/super-admin/dashboard", LayoutDashboard, "Tổng quan nền tảng"),
    moduleScreen("Business Performance", TrendingUp, "Hiệu quả kinh doanh", ["/reports"]),
    moduleScreen("Parking Operations Overview", Activity, "Tổng quan vận hành gửi xe", ["/super-admin/operations-center"]),
    moduleScreen("Revenue Overview", CircleDollarSign, "Tổng quan doanh thu", ["/super-admin/financial", "/super-admin/transactions"]),
    moduleScreen("Partner & Parking Lot Statistics", BarChart3, "Thống kê đối tác và bãi xe", ["/super-admin/partners", "/super-admin/parking-lots"]),
    live("System Health Overview", "/super-admin/monitoring", MonitorCheck, "Sức khỏe hệ thống, sự cố & cảnh báo"),
  ] },
  { label: "02 · Province & Territory Management", items: [
    moduleScreen("Province / City Dashboard", LayoutDashboard, "Tổng quan theo tỉnh/thành", ["/super-admin/portfolio-map"]),
    moduleScreen("Province / City List", List, "Danh sách tỉnh/thành", ["/super-admin/portfolio-map"]),
    moduleScreen("Province / City Detail", MapPin, "Chi tiết tỉnh/thành", ["/super-admin/portfolio-map"]),
    moduleScreen("Territory Management", Globe2, "Quản lý địa bàn, vùng phụ trách", ["/super-admin/portfolio-map"]),
    live("Partner Coverage", "/super-admin/portfolio-map", Map, "Bản đồ tỉnh/thành & vùng phủ đối tác"),
    moduleScreen("Parking Lot Coverage", MapPinned, "Độ phủ bãi xe theo địa bàn", ["/super-admin/portfolio-map", "/super-admin/parking-lots"]),
    moduleScreen("Regional Performance", BarChart3, "Hiệu quả theo vùng", ["/reports"]),
  ] },
  { label: "03 · Partner Management", items: [
    moduleScreen("Partner Dashboard", LayoutDashboard, "Tổng quan đối tác", ["/super-admin/partners"]),
    live("Partner List", "/super-admin/partners", Building2, "Danh sách đối tác, tenant & điều kiện thương mại"),
    live("Create Partner", "/super-admin/partners", FilePlus2, "Tạo đối tác mới", { query: "create=1" }),
    moduleScreen("Partner 360", Building2, "Hồ sơ đối tác 360°", ["/super-admin/partners"]),
    moduleScreen("Partner Business Information", FileText, "Thông tin pháp lý và kinh doanh của đối tác", ["/super-admin/partners"]),
    live("Partner Agreements & Documents", "/super-admin/subscriptions", Crown, "Hợp đồng, gói dịch vụ & thuê bao đối tác"),
    live("Partner Users & Roles", "/super-admin/organization-site-roles", UserCog, "Người dùng đối tác, tổ chức, bãi & phạm vi truy cập"),
    moduleScreen("Partner Permissions", Shield, "Quyền của đối tác", ["/super-admin/organization-site-roles", "/super-admin/roles"]),
    moduleScreen("Partner Parking Lot Portfolio", Map, "Danh mục bãi xe của đối tác", ["/super-admin/parking-lots", "/super-admin/portfolio-map"]),
    moduleScreen("Partner Performance", TrendingUp, "Hiệu quả đối tác", ["/reports"]),
    moduleScreen("Partner Settlement", Scale, "Quyết toán với đối tác", ["/super-admin/financial"]),
  ] },
  { label: "04 · Site & Parking Lot Management", items: [
    moduleScreen("Site Dashboard", LayoutDashboard, "Tổng quan địa điểm (Site)", ["/super-admin/parking-lots"]),
    moduleScreen("Site List", List, "Danh sách địa điểm (Site)", ["/super-admin/parking-lots"]),
    moduleScreen("Site 360", Building, "Hồ sơ địa điểm 360°", ["/super-admin/parking-lots"]),
    moduleScreen("Site Information", FileText, "Thông tin địa điểm", ["/super-admin/parking-lots"]),
    live("Parking Lot Management", "/super-admin/parking-lots", Car, "Danh sách bãi xe"),
    live("Site & Parking Lot Deployment", "/super-admin/site-deployment", Rocket, "Tạo Site, tạo bãi theo Parking Model rồi triển khai làn, thiết bị, cấu hình, nghiệm thu (7 bước)"),
    moduleScreen("Parking Lot Detail / 360", Car, "Hồ sơ bãi xe 360°", ["/super-admin/parking-lots", "/parking-360-export"]),
    moduleScreen("Parking Lot Assignment", Link2, "Gán bãi xe cho đối tác và người quản lý", ["/super-admin/organization-site-roles"]),
    live("Site Configuration Overview", "/super-admin/site-configuration", Settings, "Cấu hình bãi (chọn nhanh)"),
    moduleScreen("Site Deployment & Commissioning", Rocket, "Triển khai, chạy thử và nghiệm thu bãi", ["/super-admin/site-configuration", "/super-admin/devices", "/super-admin/approvals"]),
    live("Site Approval", "/super-admin/approvals", CheckCircle2, "Duyệt đối tác & bãi xe"),
    moduleScreen("Parking Lot Status & History", History, "Trạng thái và lịch sử bãi xe", ["/super-admin/parking-lots"]),
  ] },
  { label: "05 · Parking Configuration", items: [
    ...navFolder("5.1 · Parking Model Management", Boxes, [
      moduleScreen("Parking Model Dashboard", LayoutDashboard, "Tổng quan mô hình gửi xe", ["/super-admin/parking-lots", "/super-admin/site-configuration"]),
      moduleScreen("Parking Model List", List, "Danh sách mô hình gửi xe", ["/super-admin/parking-lots", "/super-admin/site-configuration"]),
      moduleScreen("Create / Edit Parking Model", FilePlus2, "Tạo / sửa mô hình gửi xe", ["/super-admin/parking-lots", "/super-admin/site-configuration"]),
      moduleScreen("Parking Model Detail / 360", Boxes, "Hồ sơ mô hình gửi xe 360°", ["/super-admin/parking-lots", "/super-admin/site-configuration"]),
      moduleScreen("Parking Model Version Management", History, "Quản lý phiên bản mô hình", ["/super-admin/parking-lots", "/super-admin/site-configuration"]),
      moduleScreen("Parking Model Approval & Publishing", BadgeCheck, "Phê duyệt và phát hành mô hình", ["/super-admin/parking-lots", "/super-admin/site-configuration"]),
      moduleScreen("Parking Operation Model", Sliders, "Manual, Ticket, RFID, ANPR, ANPR + RFID, QR, Free-flow, Multi-Mode: quy trình và thiết bị mẫu", [], "operation-model"),
    ]),
    ...navFolder("5.2 · Parking Lot Type Master", Tags, [
      moduleScreen("Parking Lot Type List", List, "Danh mục loại bãi xe"),
      moduleScreen("Create / Edit Parking Lot Type", FilePlus2, "Tạo / sửa loại bãi xe"),
      moduleScreen("Parking Lot Type Configuration", Sliders, "Cấu hình loại bãi xe"),
    ]),
    ...navFolder("5.3 · Parking Area Configuration", Layers, [
      moduleScreen("Parking Area Type Master", Tags, "Danh mục loại khu vực", ["/super-admin/zones"]),
      live("Parking Area Management", "/super-admin/zones", Layers, "Khu vực & sơ đồ bãi"),
      moduleScreen("Area Layout & Capacity", Map, "Sơ đồ và sức chứa khu vực", ["/super-admin/zones"]),
      moduleScreen("Area – Vehicle Type Assignment", Link2, "Gán loại xe cho khu vực", ["/super-admin/zones"]),
    ]),
    ...navFolder("5.4 · Vehicle Type Master", Car, [
      moduleScreen("Vehicle Group · 2W / 4W / 6W / 10W", Tags, "Nhóm xe theo số bánh và cấu hình từng nhóm", [], "vehicle-category"),
      moduleScreen("Vehicle Type List", List, "Danh mục loại xe, mỗi loại thuộc một nhóm 2W, 4W, 6W, 10W"),
      moduleScreen("Vehicle Type Configuration", Sliders, "Cấu hình loại xe"),
    ]),
    ...navFolder("5.5 · Access Control Method Master", KeyRound, [
      moduleScreen("Access Method List", List, "Danh mục phương thức kiểm soát ra vào"),
      moduleScreen("ANPR", ScanLine, "Nhận diện biển số", ["/super-admin/camera-config"]),
      moduleScreen("RFID Card", CreditCard, "Thẻ RFID", ["/super-admin/cards/catalog"]),
      moduleScreen("Barcode / Ticket", Barcode, "Mã vạch / vé giấy", ["/super-admin/tickets"]),
      moduleScreen("QR Code", QrCode, "Mã QR"),
      moduleScreen("Manual Control", Hand, "Điều khiển thủ công"),
      moduleScreen("Access Method Configuration", Sliders, "Cấu hình phương thức ra vào"),
    ]),
    ...navFolder("5.6 · Parking Fee Configuration", CircleDollarSign, [
      live("Fee Type Master", "/super-admin/pricing", CircleDollarSign, "Biểu giá, quy tắc & ưu đãi"),
      moduleScreen("Hourly Pricing", Clock3, "Giá theo giờ", ["/super-admin/pricing"]),
      moduleScreen("Daily Pricing", CalendarDays, "Giá theo ngày", ["/super-admin/pricing"]),
      moduleScreen("Monthly Pricing", CalendarClock, "Giá theo tháng", ["/super-admin/pricing", "/super-admin/card-pass/fees"]),
      moduleScreen("Flat / Fixed Pricing", Receipt, "Giá cố định theo lượt", ["/super-admin/pricing"]),
      moduleScreen("Special Pricing Rules", Sliders, "Quy tắc giá đặc biệt", ["/super-admin/pricing"]),
    ]),
    ...navFolder("5.7 · Parking Rules & Policies", ScrollText, [
      moduleScreen("Entry Rules", ArrowDownToLine, "Quy tắc xe vào"),
      moduleScreen("Exit Rules", ArrowUpFromLine, "Quy tắc xe ra"),
      moduleScreen("Access Restrictions", Ban, "Hạn chế ra vào"),
      moduleScreen("Grace Period", Timer, "Thời gian miễn phí", ["/super-admin/pricing"]),
      moduleScreen("Overstay Rules", Clock3, "Quy tắc gửi quá giờ"),
      moduleScreen("Lost Ticket / Card Rules", AlertTriangle, "Quy tắc mất vé / mất thẻ", ["/super-admin/cards/lifecycle"]),
    ]),
    ...navFolder("5.8 · Lane Configuration", Split, [
      moduleScreen("Lane Type Master", Tags, "Danh mục loại làn"),
      moduleScreen("Lane Mode Configuration", Sliders, "Lane Type: 1IN+1OUT, 2IN+2OUT, 2IN+1OUT, 1IN+2OUT, linh hoạt"),
      moduleScreen("Entry Lane Template", ArrowDownToLine, "Mẫu làn vào", ["/super-admin/site-configuration"]),
      moduleScreen("Exit Lane Template", ArrowUpFromLine, "Mẫu làn ra", ["/super-admin/site-configuration"]),
      moduleScreen("Lane Direction", ArrowLeftRight, "Chiều làn"),
      moduleScreen("Lane Capacity", Gauge, "Công suất làn"),
    ]),
    ...navFolder("5.9 · Entry / Exit Configuration", DoorOpen, [
      moduleScreen("Entry Configuration", ArrowDownToLine, "Cấu hình xe vào", ["/super-admin/site-configuration"]),
      moduleScreen("Exit Configuration", ArrowUpFromLine, "Cấu hình xe ra", ["/super-admin/site-configuration"]),
      moduleScreen("Access Validation Rules", ShieldCheck, "Quy tắc kiểm tra quyền ra vào", ["/super-admin/cards/entitlements"]),
      moduleScreen("Barrier Control Requirements", Lock, "Yêu cầu điều khiển barie"),
    ]),
    ...navFolder("5.10 · Parking Capacity Configuration", Gauge, [
      moduleScreen("Capacity Rules", ListChecks, "Quy tắc sức chứa"),
      moduleScreen("Capacity Allocation", PieChart, "Phân bổ sức chứa", ["/super-admin/zones"]),
      moduleScreen("Occupancy Threshold", Gauge, "Ngưỡng lấp đầy"),
      moduleScreen("Capacity Monitoring Rules", MonitorCheck, "Quy tắc giám sát sức chứa"),
    ]),
    ...navFolder("5.11 · Operating Hours Configuration", Clock3, [
      live("Operating Hours", "/super-admin/operating-hours", Clock3, "Giờ hoạt động bãi xe"),
      moduleScreen("Holiday Calendar", CalendarDays, "Lịch ngày lễ", ["/super-admin/operating-hours"]),
      moduleScreen("Special Operating Schedules", CalendarClock, "Lịch hoạt động đặc biệt", ["/super-admin/operating-hours"]),
    ]),
    ...navFolder("5.12 · Monthly Parking Configuration", Ticket, [
      moduleScreen("Monthly Parking Plans", Ticket, "Gói gửi xe tháng", ["/super-admin/card-pass/catalog"]),
      moduleScreen("Subscription Rules", ListChecks, "Quy tắc thuê bao", ["/super-admin/card-pass/policies"]),
      moduleScreen("Renewal Rules", RefreshCw, "Quy tắc gia hạn", ["/super-admin/card-pass/policies"]),
      moduleScreen("Expiration Rules", Clock3, "Quy tắc hết hạn", ["/super-admin/card-pass/policies"]),
    ]),
  ] },
  // Card & Access Management, exactly as the module design tree (docs/specs/11-the-va-quyen-ra-vao/06-man-hinh.md §2.1).
  { label: "06 · Card & Access Management", items: [
    { name: "Card Dashboard", path: "/super-admin/cards/dashboard", icon: LayoutDashboard, hint: "Tổng quan thẻ" },
    ...navFolder("Card Master Data", Layers, [
      { name: "Card Types", path: "/super-admin/cards/catalog", query: "tab=types", isDefault: true, icon: Tags, hint: "Loại thẻ" },
      { name: "Card Technologies", path: "/super-admin/cards/catalog", query: "tab=technologies", icon: Cpu, hint: "Công nghệ thẻ và định dạng mã" },
      { name: "Card Products", path: "/super-admin/cards/catalog", query: "tab=products", icon: CreditCard, hint: "Sản phẩm thẻ" },
      { name: "Card Providers", path: "/super-admin/cards/catalog", query: "tab=providers", icon: Factory, hint: "Nhà cung cấp thẻ" },
      { name: "Card Policies", path: "/super-admin/cards/catalog", query: "tab=policies", icon: Shield, hint: "Chính sách cấp và sử dụng thẻ" },
    ]),
    ...navFolder("Card Inventory", Package, [
      { name: "Card Batches", path: "/super-admin/cards/inventory", query: "tab=batches", icon: PackagePlus, hint: "Lô thẻ nhập kho" },
      { name: "Card List", path: "/super-admin/cards/inventory", query: "tab=cards", isDefault: true, also: ["/super-admin/cards/detail"], icon: List, hint: "Danh sách thẻ" },
      { name: "Card Warehouses", path: "/super-admin/cards/inventory", query: "tab=warehouses", icon: Warehouse, hint: "Kho thẻ các cấp" },
      { name: "Stock Balances", path: "/super-admin/cards/inventory", query: "tab=balances", icon: BarChart3, hint: "Tồn kho thẻ" },
      { name: "Stock Transactions", path: "/super-admin/cards/inventory", query: "tab=ledger", icon: ArrowLeftRight, hint: "Giao dịch kho thẻ" },
    ]),
    ...navFolder("Card Distribution", Truck, [
      { name: "Distribution Requests", path: "/super-admin/cards/distribution", query: "tab=requests", isDefault: true, icon: ClipboardList, hint: "Yêu cầu cấp phát thẻ" },
      { name: "Distribution Orders", path: "/super-admin/cards/distribution", query: "tab=orders", icon: Truck, hint: "Phiếu phân bổ thẻ" },
      { name: "Distribution History", path: "/super-admin/cards/distribution", query: "tab=history", icon: History, hint: "Lịch sử phân bổ" },
    ]),
    ...navFolder("Card Issuance", FilePlus2, [
      { name: "Issuance Requests", path: "/super-admin/cards/issuance", query: "tab=requests", isDefault: true, icon: ClipboardList, hint: "Yêu cầu cấp thẻ" },
      { name: "Issued Cards", path: "/super-admin/cards/issuance", query: "tab=issued", icon: BadgeCheck, hint: "Thẻ đã cấp" },
      { name: "Issuance Approvals", path: "/super-admin/cards/issuance", query: "tab=approvals", icon: CheckCircle2, hint: "Duyệt cấp thẻ" },
    ]),
    ...navFolder("Card Assignment", UserCheck, [
      { name: "Customer Assignments", path: "/super-admin/cards/assignments", query: "tab=CUSTOMER", icon: UserRound, hint: "Gán thẻ cho khách hàng" },
      { name: "Vehicle Assignments", path: "/super-admin/cards/assignments", query: "tab=VEHICLE", icon: Car, hint: "Gán thẻ cho xe" },
      { name: "Business Assignments", path: "/super-admin/cards/assignments", query: "tab=BUSINESS", icon: Building2, hint: "Gán thẻ cho doanh nghiệp" },
      { name: "Employee Assignments", path: "/super-admin/cards/assignments", query: "tab=EMPLOYEE", icon: Users, hint: "Gán thẻ cho nhân viên" },
    ]),
    ...navFolder("Access Entitlements", BadgeCheck, [
      { name: "Entitlement Plans", path: "/super-admin/cards/entitlements", query: "tab=list", isDefault: true, icon: Ticket, hint: "Gói quyền gửi xe" },
      { name: "Entitlement Rules", path: "/super-admin/cards/entitlements", query: "tab=rules", icon: ListChecks, hint: "Quy tắc ra vào" },
      { name: "Site Access", path: "/super-admin/cards/entitlements", query: "tab=sites", icon: MapPin, hint: "Quyền theo bãi" },
      { name: "Entitlement History", path: "/super-admin/cards/entitlements", query: "tab=history", icon: History, hint: "Lịch sử thay đổi quyền" },
    ]),
    ...navFolder("Card Lifecycle", RotateCcw, [
      { name: "Lost Cards", path: "/super-admin/cards/lifecycle", query: "tab=lost", isDefault: true, icon: AlertTriangle, hint: "Thẻ báo mất" },
      { name: "Damaged Cards", path: "/super-admin/cards/lifecycle", query: "tab=damaged", icon: ShieldAlert, hint: "Thẻ báo hỏng" },
      { name: "Card Replacement", path: "/super-admin/cards/lifecycle", query: "tab=replacements", icon: Repeat2, hint: "Đổi thẻ" },
      { name: "Card Return", path: "/super-admin/cards/lifecycle", query: "tab=returns", icon: Undo2, hint: "Thu hồi thẻ" },
      { name: "Card Cancellation", path: "/super-admin/cards/lifecycle", query: "tab=cancel", icon: Ban, hint: "Hủy thẻ" },
    ]),
    ...navFolder("Card Access Monitoring", Activity, [
      { name: "Access Events", path: "/super-admin/cards/access", query: "tab=events", isDefault: true, icon: Activity, hint: "Lượt ra vào bằng thẻ" },
      { name: "Access Denied", path: "/super-admin/cards/access", query: "tab=denied", icon: ShieldX, hint: "Lượt bị từ chối" },
      { name: "Manual Overrides", path: "/super-admin/cards/access", query: "tab=overrides", icon: Hand, hint: "Cho qua thủ công" },
      { name: "Device Synchronization", path: "/super-admin/cards/access", query: "tab=sync", icon: RefreshCw, hint: "Đồng bộ thẻ xuống thiết bị" },
      { name: "Local Core Access Log", path: "/super-admin/card-pass/access-history", icon: ScrollText, hint: "Nhật ký ra vào từ Local Core (vé tháng, thẻ cũ chưa vào kho)" },
    ]),
    { name: "Card Fees & Deposits", path: "/super-admin/cards/finance", icon: Wallet, hint: "Phí thẻ và tiền đặt cọc" },
    { name: "Card Reports & Audit Logs", path: "/super-admin/cards/audit", icon: ScrollText, hint: "Báo cáo thẻ và nhật ký thao tác" },
  ] },
  { label: "07 · Vé tháng, vé lượt và thuê bao", items: [
    { name: "Tổng quan vé tháng", path: "/super-admin/card-pass/dashboard", icon: Ticket },
    { name: "Loại vé tháng", path: "/super-admin/card-pass/catalog", icon: Layers },
    { name: "Chính sách vé tháng", path: "/super-admin/card-pass/policies", icon: Shield },
    { name: "Yêu cầu đăng ký vé tháng", path: "/super-admin/card-pass/requests", icon: ClipboardCheck },
    { name: "Đối tác và bãi có vé tháng", path: "/super-admin/card-pass/partners-sites", icon: Building2 },
    { name: "Phí vé tháng", path: "/super-admin/card-pass/fees", icon: CircleDollarSign },
    { name: "Sổ vé tháng", path: "/super-admin/tickets", icon: Ticket, hint: "Cấp, gia hạn, thu phí vé tháng" },
    { name: "Vé lượt", path: "/super-admin/tickets/transient", icon: Ticket, hint: "Vé theo giờ / theo ngày của mọi bãi" },
  ] },
  { label: "08 · Customer & Vehicle Management", items: [
    moduleScreen("Customer Dashboard", LayoutDashboard, "Tổng quan khách hàng"),
    moduleScreen("Individual Customer", UserRound, "Khách hàng cá nhân", ["/super-admin/cards/assignments"]),
    moduleScreen("Business Customer", Building2, "Khách hàng doanh nghiệp", ["/super-admin/cards/assignments"]),
    moduleScreen("Customer 360", Users, "Hồ sơ khách hàng 360°"),
    live("Vehicle Master", "/super-admin/vehicles", Car, "Danh mục phương tiện, biển số đen, lịch sử LPR"),
    moduleScreen("Vehicle 360", Car, "Hồ sơ xe 360°", ["/super-admin/vehicles"]),
    moduleScreen("License Plate History", History, "Lịch sử biển số", ["/super-admin/vehicles"]),
    moduleScreen("Customer – Vehicle Relationships", Link2, "Quan hệ khách hàng – xe", ["/super-admin/vehicles", "/super-admin/cards/assignments"]),
    moduleScreen("Registered / Monthly Vehicles", Ticket, "Xe đăng ký / xe vé tháng", ["/super-admin/card-pass/requests", "/super-admin/vehicles"]),
  ] },
  { label: "09 · Parking Operations Management", items: [
    live("Parking Operations Dashboard", "/super-admin/operations-center", Activity, "Giám sát vận hành toàn mạng lưới"),
    moduleScreen("Parking Sessions", ListChecks, "Phiên gửi xe", ["/super-admin/operations-center", "/super-admin/tickets"]),
    moduleScreen("Vehicle Entry Management", ArrowDownToLine, "Quản lý xe vào", ["/super-admin/operations-center"]),
    moduleScreen("Vehicle Exit Management", ArrowUpFromLine, "Quản lý xe ra", ["/super-admin/operations-center"]),
    moduleScreen("Active Parking", Car, "Xe đang gửi", ["/super-admin/operations-center"]),
    moduleScreen("Parking History", History, "Lịch sử gửi xe", ["/super-admin/transactions"]),
    moduleScreen("Lost Card / Lost Ticket Management", AlertTriangle, "Xử lý mất thẻ / mất vé", ["/super-admin/cards/lifecycle"]),
    moduleScreen("Manual Entry / Exit", Hand, "Cho xe vào / ra thủ công", ["/super-admin/cards/access"]),
    moduleScreen("Overstay Management", Clock3, "Xe gửi quá giờ"),
    moduleScreen("Violation Management", ShieldX, "Vi phạm"),
    moduleScreen("Parking Capacity Monitoring", Gauge, "Giám sát sức chứa", ["/super-admin/operations-center"]),
    live("Parking Incident Management", "/super-admin/support-tickets", Ticket, "Sự cố gửi xe & ticket hỗ trợ"),
    moduleScreen("Parking Session Exception Management", ShieldAlert, "Ngoại lệ phiên gửi xe", ["/super-admin/financial/adjustments"]),
  ] },
  { label: "10 · ANPR & Device Management", items: [
    ...navFolder("10.1 · Device Master Data", Tags, [
      moduleScreen("Device Type Master", Tags, "Danh mục loại thiết bị", ["/super-admin/device-catalog"]),
      moduleScreen("Device Brand Master", Factory, "Danh mục hãng thiết bị", ["/super-admin/device-catalog"]),
      live("Device Model Master", "/super-admin/device-catalog", Wrench, "Hồ sơ model, kết nối và protocol"),
    ]),
    ...navFolder("10.2 · Device Inventory", Package, [
      moduleScreen("Device Inventory Dashboard", LayoutDashboard, "Tổng quan kho thiết bị", ["/super-admin/devices"]),
      live("Device Inventory List", "/super-admin/devices", Cpu, "Thiết bị và cấu hình"),
      live("Device Stock · Kho thiết bị", "/super-admin/device-stock", Package, "Thiết bị đã mua, chưa lắp vào bãi"),
      live("Register New Device", "/super-admin/device-stock", PackagePlus, "Khai báo thiết bị mua về vào kho (chưa cần chọn bãi)", { query: "create=1" }),
      moduleScreen("Device Detail / 360", Cpu, "Hồ sơ thiết bị 360°", ["/super-admin/devices"]),
      moduleScreen("Device Ownership & Warranty", ShieldCheck, "Chủ sở hữu và bảo hành thiết bị", ["/super-admin/devices"]),
      moduleScreen("Device Status & History", History, "Trạng thái và lịch sử thiết bị", ["/super-admin/devices"]),
    ]),
    ...navFolder("10.3 · Camera Management", Camera, [
      live("Camera List", "/super-admin/cameras-live", Camera, "Danh sách & giám sát camera"),
      moduleScreen("Camera Detail", Camera, "Chi tiết camera", ["/super-admin/cameras-live"]),
      live("Camera Technical Configuration", "/super-admin/camera-config", Sliders, "Cấu hình camera & ANPR"),
      moduleScreen("Camera Connection Settings", Plug, "Kết nối camera (RTSP, tài khoản)", ["/super-admin/camera-config", "/super-admin/device-catalog"]),
      live("Camera – Lane Assignment", "/super-admin/lane-equipment", Link2, "Gắn camera & barie vào làn"),
    ]),
    ...navFolder("10.4 · ANPR Engine Management", ScanLine, [
      moduleScreen("ANPR Engine List", List, "Danh sách engine nhận diện biển số", ["/super-admin/local-installations"]),
      moduleScreen("ANPR Configuration", Sliders, "Cấu hình ANPR", ["/super-admin/camera-config"]),
      moduleScreen("Recognition Settings", Settings, "Thiết lập nhận diện", ["/super-admin/camera-config"]),
      moduleScreen("Recognition Event Logs", ScrollText, "Nhật ký nhận diện biển số", ["/super-admin/vehicles"]),
    ]),
    ...navFolder("10.5 · Barrier Management", Lock, [
      moduleScreen("Barrier List", List, "Danh sách barie", ["/super-admin/devices"]),
      moduleScreen("Barrier Configuration", Sliders, "Cấu hình barie", ["/super-admin/devices"]),
      moduleScreen("Barrier Status", Activity, "Trạng thái barie"),
      moduleScreen("Barrier Event Logs", ScrollText, "Nhật ký barie"),
    ]),
    ...navFolder("10.6 · Controller Management", HardDrive, [
      moduleScreen("Controller List", List, "Danh sách bộ điều khiển", ["/super-admin/devices"]),
      moduleScreen("Controller Configuration", Sliders, "Cấu hình bộ điều khiển", ["/super-admin/devices"]),
      moduleScreen("Controller Communication", Network, "Kết nối bộ điều khiển"),
    ]),
    ...navFolder("10.7 · Device Gateway Management", Router, [
      live("Gateway List", "/super-admin/iot-gateways", Radio, "Gateway IoT"),
      moduleScreen("Gateway Configuration", Sliders, "Cấu hình gateway", ["/super-admin/iot-gateways"]),
      moduleScreen("Gateway Communication", Network, "Kết nối gateway", ["/super-admin/iot-gateways"]),
    ]),
    ...navFolder("10.8 · Parking Core Management", Server, [
      live("Parking Core Deployment", "/super-admin/local-installations", Server, "Local nodes, đồng bộ & firmware"),
      moduleScreen("Parking Core Configuration", Sliders, "Cấu hình Parking Core", ["/super-admin/local-installations"]),
      moduleScreen("Parking Core Monitoring", MonitorCheck, "Giám sát Parking Core", ["/super-admin/local-installations", "/super-admin/monitoring"]),
      live("Parking Core Version Management", "/super-admin/system-config/releases", ClipboardCheck, "Quản lý phát hành, phiên bản và rollback"),
    ]),
    ...navFolder("10.9 · Edge Computer Management", Cpu, [
      moduleScreen("Edge Computer List", List, "Danh sách máy Edge", ["/super-admin/local-installations"]),
      moduleScreen("Edge Configuration", Sliders, "Cấu hình Edge", ["/super-admin/local-installations"]),
      moduleScreen("Edge Application Deployment", Rocket, "Triển khai ứng dụng Edge", ["/super-admin/system-config/releases"]),
      moduleScreen("Edge Health Monitoring", MonitorCheck, "Giám sát sức khỏe Edge", ["/super-admin/local-installations"]),
    ]),
    ...navFolder("10.10 · Device Assignment Management", Link2, [
      moduleScreen("Device Assignment Overview", LayoutDashboard, "Tổng quan gán thiết bị", ["/super-admin/lane-equipment", "/super-admin/devices"]),
      moduleScreen("Site Assignment", Building, "Gán thiết bị vào địa điểm", ["/super-admin/devices"]),
      moduleScreen("Parking Lot Assignment", Car, "Gán thiết bị vào bãi xe", ["/super-admin/devices"], "device-parking-lot-assignment"),
      live("Lane Assignment", "/super-admin/lane-equipment", Split, "Gắn camera & barie vào làn (gán thiết bị theo làn)"),
      live("Card Reader – Lane Assignment", "/super-admin/cards/readers", ScanLine, "Đầu đọc thẻ tại làn"),
      moduleScreen("Device Transfer / Reassignment", ArrowRightLeft, "Điều chuyển thiết bị", ["/super-admin/devices"]),
      moduleScreen("Device Unassignment", Undo2, "Gỡ gán thiết bị", ["/super-admin/devices"]),
    ]),
    ...navFolder("10.11 · Device Configuration Profiles", Sliders, [
      moduleScreen("Configuration Profile List", List, "Danh sách hồ sơ cấu hình thiết bị", ["/super-admin/device-catalog"]),
      moduleScreen("Camera Profiles", Camera, "Hồ sơ cấu hình camera", ["/super-admin/camera-config"]),
      moduleScreen("ANPR Profiles", ScanLine, "Hồ sơ cấu hình ANPR", ["/super-admin/camera-config"]),
      moduleScreen("Barrier Profiles", Lock, "Hồ sơ cấu hình barie"),
      moduleScreen("Controller Profiles", HardDrive, "Hồ sơ cấu hình bộ điều khiển"),
      moduleScreen("Gateway Profiles", Router, "Hồ sơ cấu hình gateway", ["/super-admin/iot-gateways"]),
      moduleScreen("Edge Profiles", Cpu, "Hồ sơ cấu hình Edge", ["/super-admin/local-installations"]),
      moduleScreen("Configuration Version Management", History, "Quản lý phiên bản cấu hình", ["/super-admin/system-config/releases"]),
    ]),
    ...navFolder("10.12 · Device Monitoring & Logs", MonitorCheck, [
      moduleScreen("Device Online / Offline", Activity, "Thiết bị trực tuyến / mất kết nối", ["/super-admin/cameras-live", "/super-admin/monitoring"]),
      moduleScreen("Device Health Monitoring", MonitorCheck, "Giám sát sức khỏe thiết bị", ["/super-admin/monitoring"]),
      moduleScreen("Connection Monitoring", Network, "Giám sát kết nối", ["/super-admin/monitoring"]),
      moduleScreen("Device Alerts", Bell, "Cảnh báo thiết bị", ["/super-admin/monitoring"]),
      moduleScreen("Device Event Logs", ScrollText, "Nhật ký sự kiện thiết bị", ["/super-admin/system-logs"]),
      moduleScreen("Communication Logs", ScrollText, "Nhật ký giao tiếp", ["/super-admin/system-logs"]),
      moduleScreen("Configuration Logs", ScrollText, "Nhật ký thay đổi cấu hình", ["/super-admin/system-logs"]),
      moduleScreen("Synchronization Logs", ScrollText, "Nhật ký đồng bộ", ["/super-admin/local-installations"]),
    ]),
    ...navFolder("10.13 · Offline / Online Synchronization", RefreshCw, [
      moduleScreen("Synchronization Dashboard", LayoutDashboard, "Tổng quan đồng bộ", ["/super-admin/local-installations"]),
      moduleScreen("Offline Queue Monitoring", ListChecks, "Giám sát hàng đợi ngoại tuyến", ["/super-admin/local-installations"]),
      live("Data Synchronization", "/super-admin/system-config/offline-sync", RefreshCw, "Chính sách đồng bộ ngoại tuyến"),
      moduleScreen("Synchronization Error Management", AlertTriangle, "Xử lý lỗi đồng bộ", ["/super-admin/local-installations"]),
    ]),
  ] },
  { label: "11 · Payment & Finance Management", items: [
    live("Payment Configuration", "/super-admin/payment-providers", ShieldCheck, "Cổng thanh toán"),
    moduleScreen("Payment Method Management", Wallet, "Phương thức thanh toán", ["/super-admin/payment-providers"]),
    live("Parking Fee Transactions", "/super-admin/transactions", CircleDollarSign, "Giao dịch & trạng thái thanh toán"),
    moduleScreen("Payment History", History, "Lịch sử thanh toán", ["/super-admin/transactions"]),
    moduleScreen("Cash Management", Banknote, "Quản lý tiền mặt", ["/super-admin/financial/adjustments"]),
    moduleScreen("QR Payment Management", QrCode, "Thanh toán QR", ["/super-admin/payment-providers", "/super-admin/transactions"]),
    live("Revenue Management", "/super-admin/financial", FileText, "Báo cáo tài chính & doanh thu"),
    moduleScreen("Partner Revenue", Building2, "Doanh thu đối tác", ["/super-admin/financial"]),
    moduleScreen("Site Revenue", Car, "Doanh thu theo bãi", ["/super-admin/financial"]),
    moduleScreen("Reconciliation", Scale, "Đối soát", ["/super-admin/transactions"]),
    moduleScreen("Partner Settlement", Scale, "Quyết toán với đối tác", ["/super-admin/financial"], "finance-partner-settlement"),
    live("Refund Management", "/super-admin/financial/adjustments", Undo2, "Hoàn phí, điều chỉnh & xác nhận tiền mặt"),
  ] },
  { label: "12 · Reports & Analytics", items: [
    live("Platform Reports", "/reports", BarChart3, "Báo cáo & phân tích"),
    moduleScreen("Province / City Reports", Map, "Báo cáo theo tỉnh/thành", ["/reports"]),
    moduleScreen("Partner Reports", Building2, "Báo cáo đối tác", ["/reports"]),
    live("Site / Parking Lot Reports", "/parking-360-export", ArrowDownToLine, "Xuất dữ liệu bãi xe toàn mạng lưới (Parking 360)"),
    moduleScreen("Vehicle Statistics", Car, "Thống kê phương tiện", ["/reports"]),
    moduleScreen("Card Issuance Reports", CreditCard, "Báo cáo cấp thẻ", ["/super-admin/cards/audit"]),
    moduleScreen("Card Usage Reports", ScanLine, "Báo cáo sử dụng thẻ", ["/super-admin/cards/audit"]),
    moduleScreen("Parking Occupancy Reports", Gauge, "Báo cáo tỷ lệ lấp đầy", ["/reports"]),
    moduleScreen("Revenue Reports", CircleDollarSign, "Báo cáo doanh thu", ["/reports", "/super-admin/financial"]),
    moduleScreen("Device Performance Reports", Cpu, "Báo cáo hiệu suất thiết bị", ["/reports"]),
    moduleScreen("Operational Reports", Activity, "Báo cáo vận hành", ["/reports"]),
  ] },
  { label: "13 · System Administration", items: [
    live("User Management", "/super-admin/accounts", Users, "Quản lý tài khoản"),
    live("Staff Profiles", "/super-admin/staff", UserRound, "Hồ sơ nhân sự nội bộ"),
    live("Departments", "/super-admin/departments", Building2, "Bộ phận"),
    live("Role Management", "/super-admin/roles", Shield, "Vai trò & quyền portal"),
    moduleScreen("Permission Management (RBAC)", Fingerprint, "Phân quyền theo vai trò (RBAC)", ["/super-admin/roles", "/super-admin/organization-site-roles"]),
    live("Portal Access Management", "/super-admin/system-config/portal-modules", ShieldCheck, "Quyền module portal"),
    live("Notification Management", "/super-admin/system-config/notifications", Bell, "Mẫu thông báo"),
    live("Audit Logs", "/super-admin/system-logs", ScrollText, "System logs & audit"),
    live("System Configuration", "/super-admin/system-config/feature-flags", Settings, "Cấu hình hệ thống, feature flags"),
    live("API Management", "/super-admin/integrations/clients", KeyRound, "Ứng dụng API, webhook, secret, giới hạn tốc độ", {
      also: ["/super-admin/integrations/webhooks", "/super-admin/integrations/secrets", "/super-admin/integrations/rate-limits"],
    }),
    live("Integration Management", "/super-admin/integrations/connectors", Plug, "Kết nối hệ thống bên ngoài"),
    live("Security & Access Logs", "/support/operations-center", Shield, "Support/NOC & quyền truy cập tạm thời"),
    moduleScreen("Backup & Data Synchronization", Database, "Sao lưu & đồng bộ dữ liệu", ["/super-admin/system-config/offline-sync"]),
  ] },
];
// Keep the established Super Admin module-toggle buckets stable while the sidebar
// uses broader, easier-to-scan navigation groups.
export const SUPER_ADMIN_MODULE_ACCESS_GROUPS: Array<{ label: string; configKey: string; paths: PortalRoutePath[] }> = [
  { label: "01 · Dashboard", configKey: "portal.super_admin.01-dashboard", paths: ["/super-admin/dashboard", "/super-admin/operations-center"] },
  { label: "02 · Organizations & Tenants", configKey: "portal.super_admin.02-organizations-tenants", paths: ["/super-admin/partners", "/super-admin/subscriptions", "/super-admin/organization-site-roles"] },
  { label: "03 · Parking Network", configKey: "portal.super_admin.03-parking-network", paths: ["/super-admin/parking-lots", "/super-admin/operating-hours", "/super-admin/approvals", "/super-admin/zones", "/super-admin/site-configuration", "/super-admin/lane-equipment", "/super-admin/portfolio-map"] },
  { label: "04 · Global Business Catalog", configKey: "portal.super_admin.04-global-business-catalog", paths: ["/super-admin/vehicles", "/super-admin/pricing"] },
  { label: "05 · Card & Pass — Quản trị toàn mạng lưới", configKey: "portal.super_admin.05-card-pass-quan-tri-toan-mang-luoi", paths: ["/super-admin/card-pass/dashboard", "/super-admin/tickets", "/super-admin/tickets/transient", "/super-admin/card-pass/catalog", "/super-admin/card-pass/policies", "/super-admin/card-pass/requests", "/super-admin/card-pass/access-history", "/super-admin/card-pass/partners-sites", "/super-admin/card-pass/fees", "/vehicle-cards", "/super-admin/cards/dashboard", "/super-admin/cards/catalog", "/super-admin/cards/inventory", "/super-admin/cards/distribution", "/super-admin/cards/issuance", "/super-admin/cards/assignments", "/super-admin/cards/entitlements", "/super-admin/cards/lifecycle", "/super-admin/cards/access", "/super-admin/cards/finance", "/super-admin/cards/audit", "/super-admin/cards/readers", "/super-admin/cards/detail"] },
  { label: "06 · Payment & Financial Governance", configKey: "portal.super_admin.06-payment-financial-governance", paths: ["/super-admin/transactions", "/super-admin/payment-providers", "/super-admin/financial", "/super-admin/financial/adjustments"] },
  { label: "07 · Device & Edge Fleet", configKey: "portal.super_admin.07-device-edge-fleet", paths: ["/super-admin/devices", "/super-admin/iot-gateways", "/super-admin/cameras-live", "/super-admin/camera-config", "/super-admin/local-installations", "/super-admin/device-catalog"] },
  { label: "08 · Security & Identity", configKey: "portal.super_admin.08-security-identity", paths: ["/super-admin/accounts", "/super-admin/roles", "/super-admin/staff", "/super-admin/departments"] },
  { label: "09 · Integrations & API", configKey: "portal.super_admin.09-integrations-api", paths: ["/super-admin/integrations/connectors", "/super-admin/integrations/clients", "/super-admin/integrations/webhooks", "/super-admin/integrations/secrets", "/super-admin/integrations/rate-limits"] },
  { label: "10 · System Configuration & Releases", configKey: "portal.super_admin.10-system-configuration-releases", paths: ["/super-admin/system-config/portal-modules", "/super-admin/system-config/feature-flags", "/super-admin/system-config/offline-sync", "/super-admin/system-config/notifications", "/super-admin/system-config/releases"] },
  { label: "11 · Operations & NOC", configKey: "portal.super_admin.11-operations-noc", paths: ["/super-admin/monitoring", "/super-admin/support-tickets", "/support/operations-center"] },
  { label: "12 · Global Reports & BI", configKey: "portal.super_admin.12-global-reports-bi", paths: ["/reports", "/parking-360-export"] },
  { label: "13 · Audit Trail & Logs", configKey: "portal.super_admin.13-audit-trail-logs", paths: ["/super-admin/system-logs"] },
];

export const LOT_ADMIN_MODULE_ACCESS_GROUPS: Array<{ label: string; displayLabel: string; configKey: string; parentSection?: string; paths: PortalRoutePath[] }> = [
  { label: "01 · Site Dashboard", displayLabel: "Tổng quan", configKey: "portal.lot_admin.01-site-dashboard", parentSection: "Tổng quan & báo cáo", paths: ["/lot/dashboard"] },
  { label: "02 · Vận hành xe & xử lý ngoại lệ", displayLabel: "Vận hành xe & vé lượt", configKey: "portal.lot_admin.02-van-hanh-xe-xu-ly-ngoai-le", paths: ["/lot/entry", "/lot/exit", "/lot/live-parking", "/lot/operations-center", "/lot/tickets", "/lot/tickets/lost-damaged", "/lot/operations/manual"] },
  { label: "03 · Customers & Vehicles", displayLabel: "Khách hàng & phương tiện", configKey: "portal.lot_admin.03-customers-vehicles", paths: ["/lot/customers", "/lot/vehicles", "/lot/vehicle-history", "/lot/membership", "/lot/vehicles/registered", "/lot/blacklist"] },
  { label: "04 · Card & Pass Management", displayLabel: "Card & Pass", configKey: "portal.lot_admin.04-card-pass-management", paths: ["/lot/card-pass/requests", "/lot/monthly-tickets", "/lot/card-pass/cards", "/lot/card-pass/catalog", "/lot/card-pass/access-history", "/lot/cards/dashboard", "/lot/cards/catalog", "/lot/cards/inventory", "/lot/cards/distribution", "/lot/cards/issuance", "/lot/cards/assignments", "/lot/cards/entitlements", "/lot/cards/lifecycle", "/lot/cards/access", "/lot/cards/finance", "/lot/cards/audit", "/lot/cards/readers", "/lot/cards/detail"] },
  { label: "05 · Payments & Cashier", displayLabel: "Thanh toán & đối soát", configKey: "portal.lot_admin.05-payments-cashier", paths: ["/lot/transactions", "/lot/cashier-shifts", "/lot/refunds", "/lot/discounts", "/lot/reconciliation"] },
  { label: "06 · Pricing & Rules", displayLabel: "Biểu giá & quy tắc", configKey: "portal.lot_admin.06-pricing-rules", paths: ["/lot/rate-plans", "/lot/vehicle-categories", "/lot/pricing/hourly-daily", "/lot/pricing/monthly", "/lot/pricing/grace-period", "/lot/pricing/holidays"] },
  { label: "07 · Bãi xe, làn & thiết bị", displayLabel: "Cấu hình bãi & thiết bị", configKey: "portal.lot_admin.07-bai-xe-lan-thiet-bi", paths: ["/lot/site-configuration", "/lot/site-information", "/lot/zones", "/lot/lane-topology", "/lot/parking-map", "/lot/operating-hours", "/lot/local/nodes", "/lot/local/node-assignments", "/lot/local/devices", "/lot/local/device-connections", "/lot/local/lane-mapping"] },
  { label: "08 · Reports & Analytics", displayLabel: "Báo cáo & xuất dữ liệu", configKey: "portal.lot_admin.08-reports-analytics", parentSection: "Tổng quan & báo cáo", paths: ["/reports", "/parking-360-export"] },
  { label: "09 · Nhân sự & kiểm soát", displayLabel: "Nhân sự & quyền", configKey: "portal.lot_admin.09-nhan-su-kiem-soat", paths: ["/lot/staff", "/lot/shifts", "/lot/permissions", "/lot/audit-logs"] },
  { label: "10 · Hệ thống, đồng bộ & hỗ trợ", displayLabel: "Đồng bộ & hỗ trợ", configKey: "portal.lot_admin.10-he-thong-dong-bo-ho-tro", paths: ["/lot/local-mode", "/lot/synchronization", "/lot/offline-policies", "/lot/failover", "/lot/system-logs", "/support/requests"] },
];

export const PARTNER_ADMIN_MODULE_ACCESS_GROUPS: Array<{ label: string; configKey: string; paths: PortalRoutePath[] }> = [
  { label: "01 · Portfolio Dashboard", configKey: "portal.partner_admin.01-portfolio-dashboard", paths: ["/partner/dashboard"] },
  { label: "02 · My Sites", configKey: "portal.partner_admin.02-my-sites", paths: ["/partner/parking-lots", "/partner/site-configuration"] },
  { label: "03 · Site Health", configKey: "portal.partner_admin.03-site-health", paths: ["/partner/operations-center", "/lot/parking-map"] },
  { label: "04 · Commercial & Contracts", configKey: "portal.partner_admin.04-commercial-contracts", paths: ["/partner/contracts"] },
  { label: "05 · Revenue & Reports", configKey: "portal.partner_admin.05-revenue-reports", paths: ["/reports", "/parking-360-export", "/partner/audit-logs", "/partner/transactions"] },
  { label: "06 · Organization Users", configKey: "portal.partner_admin.06-organization-users", paths: ["/partner/staff"] },
  { label: "07 · Site Services & Card & Pass", configKey: "portal.partner_admin.07-site-services-card-pass", paths: ["/partner/vehicle-list", "/partner/card-pass/overview", "/vehicle-cards", "/partner/card-pass/requests", "/partner/cards/dashboard", "/partner/cards/catalog", "/partner/cards/inventory", "/partner/cards/distribution", "/partner/cards/issuance", "/partner/cards/assignments", "/partner/cards/entitlements", "/partner/cards/lifecycle", "/partner/cards/access", "/partner/cards/finance", "/partner/cards/audit", "/partner/cards/detail"] },
  { label: "08 · Support & Settings", configKey: "portal.partner_admin.08-support-settings", paths: ["/support/requests", "/partner/organization"] },
];

export const STAFF_MODULE_ACCESS_GROUPS: Array<{ label: string; configKey: string; paths: PortalRoutePath[] }> = [
  { label: "01 · Bắt đầu ca", configKey: "portal.staff.01-bat-dau-ca", paths: ["/staff/dashboard", "/staff/operations-center"] },
  { label: "02 · Xe vào và xe ra", configKey: "portal.staff.02-xe-vao-va-xe-ra", paths: ["/staff/entry", "/staff/exit"] },
  { label: "03 · Tra cứu và xác thực", configKey: "portal.staff.03-tra-cuu-va-xac-thuc", paths: ["/vehicle-cards", "/staff/card-pass/access-history", "/staff/lookup", "/staff/cards/verify", "/staff/cards/events", "/staff/cards/detail"] },
  { label: "04 · Tiền và bàn giao ca", configKey: "portal.staff.04-tien-va-ban-giao-ca", paths: ["/staff/shifts", "/support/requests"] },
];

export const TECHNICAL_ADMIN_MODULE_ACCESS_GROUPS: Array<{ label: string; configKey: string; paths: PortalRoutePath[] }> = [
  { label: "01 · Node Registration & Site Binding", configKey: "portal.technical_admin.01-node-registration-site-binding", paths: ["/tech/dashboard", "/tech/installations"] },
  { label: "02 · Network & Service Health", configKey: "portal.technical_admin.02-network-service-health", paths: ["/tech/operations-center", "/tech/monitoring", "/tech/network-checks"] },
  { label: "03 · Lane & Device Setup", configKey: "portal.technical_admin.03-lane-device-setup", paths: ["/tech/devices", "/tech/lane-equipment", "/tech/lot-setup", "/tech/partners", "/tech/cards/readers"] },
  { label: "04 · Cloud Sync & Offline Recovery", configKey: "portal.technical_admin.04-cloud-sync-offline-recovery", paths: ["/tech/credential-sync", "/tech/sync-status", "/tech/offline-policies", "/tech/cards/sync"] },
  { label: "05 · Software Maintenance", configKey: "portal.technical_admin.05-software-maintenance", paths: ["/tech/upgrades", "/tech/maintenance"] },
  { label: "06 · Diagnostics & Logs", configKey: "portal.technical_admin.06-diagnostics-logs", paths: ["/tech/diagnostics", "/tech/logs", "/support/requests"] },
];

export const PORTAL_NAV_GROUPS: Record<UserRole, PortalNavGroup[]> = {
  super_admin: SUPER_ADMIN_NAV,
  partner_admin: [
    { label: "01 · Portfolio Dashboard", items: [
      { name: "Partner Overview", path: "/partner/dashboard", icon: LayoutDashboard },
    ] },
    { label: "02 · My Sites", items: [
      { name: "Bãi xe & đăng ký bãi mới", path: "/partner/parking-lots", icon: Map },
      { name: "Cấu hình bãi", path: "/partner/site-configuration", icon: Settings },
    ] },
    { label: "03 · Site Health", items: [
      { name: "Operations & Site Health", path: "/partner/operations-center", icon: MonitorCheck },
      { name: "Parking Map & Capacity", path: "/lot/parking-map", icon: Layers },
    ] },
    { label: "04 · Commercial & Contracts", items: [
      { name: "Contracts & Commercial Terms", path: "/partner/contracts", icon: FileText },
    ] },
    { label: "05 · Revenue & Reports", items: [
      { name: "Transactions", path: "/partner/transactions", icon: CircleDollarSign },
      { name: "Cash Audit", path: "/partner/audit-logs", icon: ScrollText },
      { name: "Reports", path: "/reports", icon: BarChart3 },
      { name: "Data Export", path: "/parking-360-export", icon: ArrowDownToLine },
    ] },
    { label: "06 · Organization Users", items: [
      { name: "Partner Staff", path: "/partner/staff", icon: Users },
    ] },
    // Card Management, exactly as the module design (06-man-hinh.md §2.2). Policies, fees and entitlements open from the card dashboard.
    { label: "07 · Card Management", items: [
      { name: "Card Dashboard", path: "/partner/cards/dashboard", icon: LayoutDashboard, hint: "Tổng quan thẻ" },
      { name: "Card Inventory", path: "/partner/cards/inventory", also: ["/partner/cards/detail"], icon: Package, hint: "Kho thẻ của đối tác" },
      { name: "Request Card Allocation", path: "/partner/cards/distribution", query: "tab=requests", isDefault: true, icon: ClipboardCheck, hint: "Yêu cầu cấp phát thẻ" },
      { name: "Receive Card Stock", path: "/partner/cards/distribution", query: "tab=receive", icon: PackageCheck, hint: "Nhận thẻ về kho" },
      { name: "Distribute Cards to Sites", path: "/partner/cards/distribution", query: "tab=orders", icon: Truck, hint: "Phân bổ thẻ cho bãi" },
      { name: "Site Card Inventory", path: "/partner/cards/inventory", query: "tab=balances", icon: Warehouse, hint: "Tồn kho thẻ tại các bãi" },
      { name: "Card Issuance Monitoring", path: "/partner/cards/issuance", query: "tab=issued", isDefault: true, alsoQuery: ["tab=requests", "tab=approvals", "tab=issue"], icon: FilePlus2, hint: "Giám sát cấp thẻ" },
      { name: "Card Assignment Monitoring", path: "/partner/cards/assignments", also: ["/partner/cards/entitlements"], icon: UserCheck, hint: "Giám sát gán thẻ" },
      { name: "Lost / Damaged Cards", path: "/partner/cards/lifecycle", query: "tab=lost", isDefault: true, alsoQuery: ["tab=damaged"], icon: AlertTriangle, hint: "Thẻ mất, thẻ hỏng" },
      { name: "Card Replacement Monitoring", path: "/partner/cards/lifecycle", query: "tab=replacements", icon: Repeat2, hint: "Giám sát đổi thẻ" },
      { name: "Access History", path: "/partner/cards/access", icon: History, hint: "Lịch sử ra vào" },
      { name: "Card Reports", path: "/partner/cards/audit", also: ["/partner/cards/finance", "/partner/cards/catalog"], icon: BarChart3, hint: "Báo cáo thẻ" },
    ] },
    { label: "08 · Site Services & Monthly Pass", items: [
      { name: "Customer & Vehicle List", path: "/partner/vehicle-list", icon: Car },
      { name: "Tổng quan vé tháng", path: "/partner/card-pass/overview", icon: Ticket },
      { name: "Yêu cầu đăng ký vé tháng", path: "/partner/card-pass/requests", icon: ClipboardCheck },
    ] },
    { label: "09 · Support & Settings", items: [
      { name: "Support Requests", path: "/support/requests", icon: AlertTriangle },
      { name: "Organization Profile", path: "/partner/organization", icon: Building2 },
    ] },
  ],
  lot_admin: [
    { label: "01 · Tổng quan bãi", items: [
      { name: "Site Overview", path: "/lot/dashboard", icon: LayoutDashboard },
    ] },
    { label: "02 · Vận hành xe & vé lượt", items: [
      { name: "Live Vehicle List", path: "/lot/live-parking", icon: Car },
      { name: "Vehicle Entry", path: "/lot/entry", icon: ArrowDownToLine },
      { name: "Vehicle Exit", path: "/lot/exit", icon: ArrowUpFromLine },
      { name: "Manual Entry & Exit", path: "/lot/operations/manual", icon: ClipboardCheck },
      { name: "Operations & Exceptions", path: "/lot/operations-center", icon: AlertTriangle },
      { name: "Ticket Registry", path: "/lot/tickets", icon: Ticket },
      { name: "Lost & Damaged Tickets", path: "/lot/tickets/lost-damaged", icon: Ticket },
    ] },
    { label: "03 · Khách hàng & phương tiện", items: [
      { name: "Customers & Vehicle History", path: "/lot/customers", icon: Users },
      { name: "Registered Vehicles", path: "/lot/vehicles/registered", icon: Car },
      { name: "Blacklist & VIP List", path: "/lot/blacklist", icon: ShieldAlert },
    ] },
    // Card Operations, exactly as the module design (06-man-hinh.md §2.3). Receiving stock, entitlements, fees and policies open from these pages.
    { label: "04 · Card Operations", items: [
      { name: "Card Dashboard", path: "/lot/cards/dashboard", icon: LayoutDashboard, hint: "Tổng quan thẻ" },
      { name: "Card Inventory", path: "/lot/cards/inventory", also: ["/lot/cards/detail", "/lot/cards/distribution"], icon: Package, hint: "Kho thẻ của bãi" },
      { name: "Card Issuance", path: "/lot/cards/issuance", icon: FilePlus2, hint: "Cấp thẻ" },
      { name: "Card Assignment", path: "/lot/cards/assignments", query: "tab=all", isDefault: true, alsoQuery: ["tab=STAFF"], also: ["/lot/cards/entitlements"], icon: UserCheck, hint: "Gán thẻ" },
      { name: "Customer Cards", path: "/lot/cards/assignments", query: "tab=CUSTOMER", icon: UserRound, hint: "Thẻ khách hàng" },
      { name: "Vehicle Cards", path: "/lot/cards/assignments", query: "tab=VEHICLE", icon: Car, hint: "Thẻ theo xe" },
      { name: "Business Cards", path: "/lot/cards/assignments", query: "tab=BUSINESS", icon: Building2, hint: "Thẻ doanh nghiệp" },
      { name: "Employee Cards", path: "/lot/cards/assignments", query: "tab=EMPLOYEE", icon: Users, hint: "Thẻ nhân viên" },
      { name: "Resident Cards", path: "/lot/cards/assignments", query: "tab=RESIDENT", icon: House, hint: "Thẻ cư dân" },
      { name: "Visitor Access", path: "/lot/cards/assignments", query: "tab=VISITOR", icon: DoorOpen, hint: "Quyền ra vào khách vãng lai" },
      { name: "Card Replacement", path: "/lot/cards/lifecycle", query: "tab=replacements", icon: Repeat2, hint: "Đổi thẻ" },
      { name: "Card Return & Recovery", path: "/lot/cards/lifecycle", query: "tab=returns", icon: Undo2, hint: "Thu hồi thẻ" },
      { name: "Card Lock / Unlock", path: "/lot/cards/lifecycle", query: "tab=locks", icon: Lock, hint: "Khóa, mở khóa thẻ" },
      { name: "Access History", path: "/lot/cards/access", query: "tab=events", isDefault: true, alsoQuery: ["tab=denied", "tab=overrides"], icon: History, hint: "Lịch sử ra vào" },
      { name: "Access Exceptions", path: "/lot/cards/access", query: "tab=review", icon: ShieldAlert, hint: "Ngoại lệ ra vào" },
      { name: "Local Core Access Log", path: "/lot/card-pass/access-history", icon: ScrollText, hint: "Nhật ký ra vào từ Local Core (vé tháng, thẻ cũ chưa vào kho)" },
      { name: "Card Reports", path: "/lot/cards/audit", also: ["/lot/cards/finance", "/lot/cards/catalog"], icon: BarChart3, hint: "Báo cáo thẻ" },
    ] },
    { label: "05 · Vé tháng và thuê bao", items: [
      { name: "Vòng đời vé tháng", path: "/lot/monthly-tickets", icon: Ticket },
      { name: "Yêu cầu đăng ký vé tháng", path: "/lot/card-pass/requests", icon: ClipboardCheck },
      { name: "Chính sách vé tháng tại bãi", path: "/lot/card-pass/catalog", icon: Layers },
    ] },
    { label: "06 · Thanh toán & đối soát", items: [
      { name: "Payment Transactions", path: "/lot/transactions", icon: CircleDollarSign },
      { name: "Refund Requests", path: "/lot/refunds", icon: CircleDollarSign },
      { name: "Payment Reconciliation", path: "/lot/reconciliation", icon: ClipboardCheck },
      { name: "Cashier Shifts & Reconciliation", path: "/lot/cashier-shifts", icon: Clock3 },
      { name: "Cash Confirmation Audit", path: "/lot/audit-logs", icon: ScrollText },
      { name: "Discounts & Free Parking", path: "/lot/discounts", icon: Ticket },
    ] },
    { label: "07 · Biểu giá & quy tắc", items: [
      { name: "Biểu giá của bãi", path: "/lot/rate-plans", icon: CircleDollarSign },
      { name: "Giá theo giờ & theo ngày", path: "/lot/pricing/hourly-daily", icon: Clock3 },
      { name: "Giá vé tháng", path: "/lot/pricing/monthly", icon: Ticket },
      { name: "Loại phương tiện", path: "/lot/vehicle-categories", icon: Car },
      { name: "Thời gian miễn phí", path: "/lot/pricing/grace-period", icon: Clock3 },
      { name: "Giá ngày lễ", path: "/lot/pricing/holidays", icon: CalendarDays },
    ] },
    { label: "08 · Bãi xe, làn & thiết bị", items: [
      { name: "Cấu hình bãi (chọn nhanh)", path: "/lot/site-configuration", icon: Settings },
      { name: "Hồ sơ bãi", path: "/lot/site-information", icon: Building2 },
      { name: "Giờ hoạt động & ngày nghỉ", path: "/lot/operating-hours", icon: Clock3 },
      { name: "Khu vực & tầng", path: "/lot/zones", icon: Layers },
      { name: "Sơ đồ chỗ & sức chứa", path: "/lot/parking-map", icon: Map },
      { name: "Sơ đồ làn vào/ra", path: "/lot/lane-topology", icon: ArrowDownToLine },
      { name: "Danh mục thiết bị", path: "/lot/local/devices", icon: Radio },
      { name: "Kết nối thiết bị", path: "/lot/local/device-connections", icon: Wrench },
      { name: "Gắn camera & barie vào làn", path: "/lot/local/lane-mapping", icon: Camera },
      { name: "Đầu đọc thẻ tại làn", path: "/lot/cards/readers", icon: ScanLine, hint: "Card readers" },
    ] },
    { label: "09 · Nhân sự & quyền", items: [
      { name: "Staff & Accounts", path: "/lot/staff", icon: Users },
      { name: "Shift Schedule", path: "/lot/shifts", icon: Clock3 },
      { name: "Role Assignment", path: "/lot/permissions", icon: Shield },
    ] },
    { label: "10 · Báo cáo & xuất dữ liệu", items: [
      { name: "Site Reports", path: "/reports", icon: BarChart3 },
      { name: "Data Export", path: "/parking-360-export", icon: ArrowDownToLine },
    ] },
    { label: "11 · Hệ thống, đồng bộ & hỗ trợ", items: [
      { name: "Máy Local Core tại bãi", path: "/lot/local/nodes", icon: Cpu },
      { name: "Phân công máy cho bãi", path: "/lot/local/node-assignments", icon: Layers },
      { name: "Chế độ tại bãi & đồng bộ Cloud", path: "/lot/local-mode", icon: Settings },
      { name: "Trạng thái đồng bộ", path: "/lot/synchronization", icon: Activity },
      { name: "Chính sách khi mất kết nối", path: "/lot/offline-policies", icon: Shield },
      { name: "Dự phòng & khôi phục", path: "/lot/failover", icon: RefreshCw },
      { name: "Nhật ký & cảnh báo hệ thống", path: "/lot/system-logs", icon: ScrollText },
      { name: "Yêu cầu hỗ trợ", path: "/support/requests", icon: Ticket },
    ] },
  ],
  staff: [
    { label: "01 · Shift Dashboard", items: [
      { name: "Shift Overview", path: "/staff/dashboard", icon: LayoutDashboard },
    ] },
    { label: "02 · Vehicle Entry", items: [
      { name: "Vehicle Entry", path: "/staff/entry", icon: ArrowDownToLine },
    ] },
    { label: "03 · Vehicle Exit & Payment", items: [
      { name: "Vehicle Exit & Payment", path: "/staff/exit", icon: ArrowUpFromLine },
    ] },
    { label: "04 · Customer & Parking Lookup", items: [
      { name: "Customer, Vehicle & Session Search", path: "/staff/lookup", icon: Search },
      { name: "Tra cứu vé tháng", path: "/vehicle-cards", icon: Ticket },
    ] },
    // Access Operations, exactly as the module design (06-man-hinh.md §2.4).
    { label: "05 · Access Operations", items: [
      { name: "Card Lookup", path: "/staff/cards/verify", query: "tab=lookup", also: ["/staff/cards/detail"], icon: Search, hint: "Tra cứu thẻ" },
      { name: "Verify Card", path: "/staff/cards/verify", query: "tab=verify", isDefault: true, icon: ScanLine, hint: "Xác minh thẻ tại làn" },
      { name: "Vehicle & Plate Verification", path: "/staff/cards/verify", query: "tab=plate", icon: Car, hint: "Kiểm tra xe và biển số" },
      { name: "Entry / Exit Events", path: "/staff/cards/events", query: "tab=events", isDefault: true, icon: Activity, hint: "Lượt vào, ra" },
      { name: "Access Exception", path: "/staff/cards/events", query: "tab=exceptions", icon: ShieldAlert, hint: "Ngoại lệ ra vào" },
      { name: "Report Lost Card", path: "/staff/cards/verify", query: "tab=lost", icon: AlertTriangle, hint: "Báo mất thẻ" },
      { name: "Shift Access History", path: "/staff/cards/events", query: "tab=shift", icon: History, hint: "Lịch sử ra vào trong ca" },
      { name: "Local Core Access Log", path: "/staff/card-pass/access-history", icon: ScrollText, hint: "Nhật ký ra vào từ Local Core (vé tháng, thẻ cũ chưa vào kho)" },
    ] },
    { label: "06 · Operations & Exceptions", items: [
      { name: "Operations & Exceptions", path: "/staff/operations-center", icon: AlertTriangle },
    ] },
    { label: "07 · Shifts & Cash Reconciliation", items: [
      { name: "Shift Opening, Handover & Closing", path: "/staff/shifts", icon: Clock3 },
    ] },
    { label: "08 · Support & Incident Reporting", items: [
      { name: "Support & Incident Requests", path: "/support/requests", icon: Ticket },
    ] },
  ],
  technical_admin: [
    { label: "01 · Technical Dashboard", items: [
      { name: "System Health & Overview", path: "/tech/dashboard", icon: LayoutDashboard },
    ] },
    { label: "02 · Device Inventory", items: [
      { name: "All Assigned Devices", path: "/tech/devices", icon: Cpu },
    ] },
    { label: "03 · Device Configuration", items: [
      { name: "Site & Device Setup", path: "/tech/lot-setup", icon: Settings },
      { name: "Gắn camera & barie vào làn", path: "/tech/lane-equipment", icon: Camera },
      { name: "Đầu đọc thẻ tại làn", path: "/tech/cards/readers", icon: ScanLine },
    ] },
    { label: "04 · Technical Assignment", items: [
      { name: "Assigned Partners & Sites", path: "/tech/partners", icon: Building2 },
    ] },
    { label: "05 · Local Core & Edge Installations", items: [
      { name: "Local Core Installations", path: "/tech/installations", icon: FolderKanban },
    ] },
    { label: "06 · Synchronization Management", items: [
      { name: "Credential Synchronization", path: "/tech/credential-sync", icon: RefreshCw },
      { name: "Sync Status & Conflicts", path: "/tech/sync-status", icon: Activity },
      { name: "Offline Access Policies", path: "/tech/offline-policies", icon: Shield },
      { name: "Đồng bộ thẻ xuống Local Core", path: "/tech/cards/sync", icon: CreditCard },
    ] },
    { label: "07 · Network Management", items: [
      { name: "Network & Heartbeat Checks", path: "/tech/network-checks", icon: Radio },
    ] },
    { label: "08 · Monitoring & Diagnostics", items: [
      { name: "Technical Operations Center", path: "/tech/operations-center", icon: Activity },
      { name: "Service & Device Monitoring", path: "/tech/monitoring", icon: MonitorCheck },
      { name: "Diagnostics & Filtered Exports", path: "/tech/diagnostics", icon: FileText },
      { name: "Technical Logs", path: "/tech/logs", icon: ScrollText },
    ] },
    { label: "09 · Maintenance Management", items: [
      { name: "Device Maintenance", path: "/tech/maintenance", icon: Wrench },
    ] },
    { label: "10 · Firmware & Software", items: [
      { name: "Upgrade Proposals", path: "/tech/upgrades", icon: Cpu },
    ] },
    { label: "11 · Technical Support", items: [
      { name: "Technical Support Requests", path: "/support/requests", icon: Ticket },
    ] },
  ],
  support_noc: [
    { label: "Support & NOC", items: [
      { name: "Trung tâm hỗ trợ", path: "/support/operations-center", icon: Activity },
      { name: "Yêu cầu hỗ trợ", path: "/support/requests", icon: Ticket },
    ] },
  ],
  individual_customer: [
    { label: "Customer Portal", items: [
      { name: "My Profile, Vehicles & Parking", path: "/customer/portal", icon: LayoutDashboard },
    ] },
    // Customer Portal card menu, exactly as the module design (06-man-hinh.md §2.6).
    { label: "Thẻ gửi xe", items: [
      { name: "View Cards", path: "/customer/cards", query: "tab=cards", isDefault: true, icon: CreditCard, hint: "Thẻ của tôi" },
      { name: "Request Card", path: "/customer/cards", query: "tab=request", alsoQuery: ["tab=requests"], icon: ClipboardCheck, hint: "Yêu cầu cấp thẻ" },
      { name: "Report Lost Card", path: "/customer/cards", query: "tab=lost", icon: AlertTriangle, hint: "Báo mất thẻ" },
      { name: "Request Replacement", path: "/customer/cards", query: "tab=replace", icon: Repeat2, hint: "Yêu cầu đổi thẻ" },
      { name: "View Access History", path: "/customer/cards", query: "tab=history", icon: History, hint: "Lịch sử ra vào" },
    ] },
  ],
  business_customer_admin: [
    { label: "Business Customer Portal", items: [
      { name: "Company Profile, Staff & Fleet", path: "/customer/portal", icon: Building2 },
    ] },
    // Business Portal card menu, exactly as the module design (06-man-hinh.md §2.6).
    { label: "Thẻ của doanh nghiệp", items: [
      { name: "Employee Card Requests", path: "/customer/cards", query: "tab=employees", alsoQuery: ["tab=requests"], icon: ClipboardCheck, hint: "Yêu cầu thẻ nhân viên" },
      { name: "Vehicle Card Assignments", path: "/customer/cards", query: "tab=vehicles", icon: Car, hint: "Thẻ gán cho xe" },
      { name: "Bulk Import/Export", path: "/customer/cards", query: "tab=bulk", icon: ArrowDownToLine, hint: "Nhập, xuất danh sách" },
      { name: "Card Monitoring", path: "/customer/cards", query: "tab=cards", isDefault: true, alsoQuery: ["tab=history"], icon: CreditCard, hint: "Theo dõi thẻ" },
    ] },
  ],
};

