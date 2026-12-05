import type { UserRole } from "@workspace/api-client-react";
import {
  Activity, AlertTriangle, ArrowDownToLine, ArrowUpFromLine, BarChart3, Building2, CalendarDays, Camera, Clock3,
  Car, CheckCircle2, CircleDollarSign, ClipboardCheck, Cpu, Crown, FileText,
  FolderKanban, KeyRound, Layers, LayoutDashboard, Map, MonitorCheck,
  Radio, RefreshCw, ScrollText, Search, Settings, Shield, ShieldAlert, ShieldCheck, Ticket, UserCheck, Users, Wrench,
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

export const CARD_PASS_MODULE_PATHS = [
  "/vehicle-cards", "/lot/monthly-tickets", "/lot/card-pass/requests", "/lot/card-pass/cards",
  "/lot/card-pass/catalog", "/lot/card-pass/access-history", "/lot/pricing/monthly",
  "/partner/card-pass/requests", "/partner/card-pass/overview", "/staff/card-pass/access-history",
  "/tech/offline-policies", "/tech/sync-status",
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
};

export type PortalNavGroup = { label: string; items: PortalNavItem[] };
const planned = (name: string, icon: LucideIcon): PortalNavItem => ({
  name, path: null, icon, status: "Chưa có trang",
});

const SUPER_ADMIN_PROMPT_NAV: PortalNavGroup[] = [
  { label: "01 · Dashboard", items: [
    { name: "National Overview", path: "/super-admin/dashboard", icon: LayoutDashboard },
    ...["Business Performance", "Revenue Overview", "Parking Statistics", "Occupancy Overview", "Transaction Overview", "Device Health", "Alerts & Incidents"].map((name) => planned(name, BarChart3)),
  ] },
  { label: "02 · Province & Territory Management", items: [
    ...["Province Dashboard", "Province List", "Province Detail", "Region Management", "Territory Management"].map((name) => planned(name, Map)),
    { name: "Partner & Site Coverage", path: "/super-admin/portfolio-map", icon: Map },
  ] },
  { label: "03 · Partner Management", items: [
    { name: "Partner Directory & 360", path: "/super-admin/partners", icon: Building2 },
    ...["Create Partner", "Partner Users", "Partner Contracts", "Partner Sites", "Partner Performance", "Partner Settlement"].map((name) => planned(name, Building2)),
  ] },
  { label: "04 · Parking Site Management", items: [
    { name: "Site Registry & Details", path: "/super-admin/parking-lots", icon: Map },
    { name: "Site Approval", path: "/super-admin/approvals", icon: CheckCircle2 },
    { name: "Operating Hours", path: "/super-admin/operating-hours", icon: Clock3 },
    ...["Create Parking Site", "Site 360", "Site Location & Maps", "Site Classification", "Site Ownership", "Site Operator", "Site Status"].map((name) => planned(name, Map)),
  ] },
  { label: "05 · Facility & Layout Management", items: [
    { name: "Site Configuration", path: "/super-admin/site-configuration", icon: Settings },
    { name: "Facility Templates", path: "/super-admin/lot-templates", icon: Layers },
    { name: "Zone Management", path: "/super-admin/zones", icon: Layers },
    ...["Facility Types", "Facility Management", "Floor Management", "Parking Space Management", "Capacity Management", "Parking Layout"].map((name) => planned(name, Layers)),
  ] },
  { label: "06 · Lane & Access Management", items: [
    ...["Lane List", "Lane Configuration", "Entry Lane", "Exit Lane", "Lane Mode", "Lane Access Rules", "Lane Status", "Lane Monitoring"].map((name) => planned(name, ArrowUpFromLine)),
  ] },
  { label: "07 · Device & ANPR Management", items: [
    { name: "Device Inventory", path: "/super-admin/devices", icon: Cpu },
    { name: "Camera & ANPR Configuration", path: "/super-admin/camera-config", icon: Camera },
    { name: "Device Monitoring", path: "/super-admin/cameras-live", icon: MonitorCheck },
    { name: "Device Gateway", path: "/super-admin/iot-gateways", icon: Radio },
    { name: "Device Model Catalog", path: "/super-admin/device-catalog", icon: Wrench },
    { name: "Local Core & Edge Installations", path: "/super-admin/local-installations", icon: Cpu },
    ...["Barrier Management", "RFID Reader", "QR Scanner", "Device Assignment", "Device Maintenance"].map((name) => planned(name, Cpu)),
  ] },
  { label: "08 · Parking Operation Management", items: [
    { name: "Live Parking & Operations Center", path: "/super-admin/operations-center", icon: Activity },
    ...["Vehicle Entry", "Vehicle Exit", "Active Parking Sessions", "Parking History", "Manual Transactions", "Exception Management", "Lost Ticket", "Shift Monitoring"].map((name) => planned(name, Car)),
  ] },
  { label: "09 · Customer & Vehicle Management", items: [
    { name: "Vehicle Registry & 360", path: "/super-admin/vehicles", icon: Car },
    ...["Customer List", "Customer 360", "Business Customer", "Business Customer 360", "License Plate Management", "Customer-Vehicle Relationships", "Registered Vehicles"].map((name) => planned(name, Users)),
  ] },
  { label: "10 · Card & Pass Management", items: [
    { name: "Card & Pass Overview", path: "/super-admin/card-pass/dashboard", icon: Ticket },
    { name: "Card Inventory & Allocation", path: "/vehicle-cards", icon: KeyRound },
    { name: "Card & Pass Catalog", path: "/super-admin/card-pass/catalog", icon: Layers },
    { name: "Card Requests & Replacement", path: "/super-admin/card-pass/requests", icon: ClipboardCheck },
    { name: "Card Access History", path: "/super-admin/card-pass/access-history", icon: ScrollText },
    { name: "Issuance Policies", path: "/super-admin/card-pass/policies", icon: Shield },
    { name: "Partner & Site Eligibility", path: "/super-admin/card-pass/partners-sites", icon: Building2 },
    { name: "Card & Pass Fees", path: "/super-admin/card-pass/fees", icon: CircleDollarSign },
    ...["RFID Cards", "QR Passes", "Card Activation", "Card Blocking"].map((name) => planned(name, Ticket)),
  ] },
  { label: "11 · Ticket & Subscription Management", items: [
    { name: "Ticket & Credential Registry", path: "/super-admin/tickets", icon: Ticket },
    ...["Ticket Types", "Ticket Inventory", "Hourly Ticket", "Daily Ticket", "Monthly Pass", "Quarterly Pass", "Annual Pass", "Subscription Plans", "Subscription Management", "Renewal Management"].map((name) => planned(name, Ticket)),
  ] },
  { label: "12 · Pricing & Fee Management", items: [
    { name: "Pricing Profiles & Rules", path: "/super-admin/pricing", icon: CircleDollarSign },
    ...["Vehicle Pricing", "Hourly Rates", "Daily Rates", "Monthly Rates", "Time Bands", "Holiday Pricing", "Grace Period", "Lost Ticket Fee", "Special Pricing"].map((name) => planned(name, CircleDollarSign)),
  ] },
  { label: "13 · Payment Management", items: [
    { name: "Payment Transactions", path: "/super-admin/transactions", icon: CircleDollarSign },
    { name: "Payment Providers", path: "/super-admin/payment-providers", icon: ShieldCheck },
    ...["Payment Methods", "Cash", "QR Payment", "Bank Transfer", "E-wallet", "POS", "Refund Management", "Payment Reconciliation"].map((name) => planned(name, CircleDollarSign)),
  ] },
  { label: "14 · Revenue & Financial Management", items: [
    { name: "Financial Overview & Adjustments", path: "/super-admin/financial", icon: FileText },
    { name: "Adjustment Approval Policies", path: "/super-admin/financial/adjustments", icon: Shield },
    ...["Site Revenue", "Partner Revenue", "Platform Fees", "Commission Management", "Invoices", "Receivables", "Payables", "Financial Reports"].map((name) => planned(name, FileText)),
  ] },
  { label: "15 · Partner & Site Settlement", items: [
    ...["Settlement Rules", "Commission Rules", "Settlement Cycles", "Partner Statements", "Site Statements", "Settlement Requests", "Settlement Approval", "Settlement History"].map((name) => planned(name, CircleDollarSign)),
  ] },
  { label: "16 · Promotion & Discount Management", items: [
    ...["Promotion Campaigns", "Discount Rules", "Coupon Management", "Free Parking", "Parking Validation", "Corporate Benefits"].map((name) => planned(name, Ticket)),
  ] },
  { label: "17 · Staff & Workforce Management", items: [
    { name: "Staff Directory", path: "/super-admin/staff", icon: Users },
    { name: "Departments", path: "/super-admin/departments", icon: Building2 },
    ...["Platform Users", "Partner Users", "Site Users", "Role Assignment", "Shift Management", "Attendance", "Staff Performance"].map((name) => planned(name, Users)),
  ] },
  { label: "18 · Reports & Analytics", items: [
    { name: "Export Center", path: "/parking-360-export", icon: ArrowDownToLine },
    ...["National Reports", "Province Reports", "Partner Reports", "Site Reports", "Revenue Reports", "Vehicle Reports", "Occupancy Reports", "Subscription Reports", "Payment Reports", "Device Reports"].map((name) => planned(name, BarChart3)),
  ] },
  { label: "19 · Alerts & Incident Management", items: [
    { name: "System & Device Monitoring", path: "/super-admin/monitoring", icon: AlertTriangle },
    { name: "Support Incidents & SLA", path: "/super-admin/support-tickets", icon: Ticket },
    ...["Device Offline", "Camera Failure", "Barrier Failure", "Network Failure", "Incident Assignment", "Incident Resolution", "Escalation Rules"].map((name) => planned(name, AlertTriangle)),
  ] },
  { label: "20 · System Configuration", items: [
    { name: "Feature Flags", path: "/super-admin/system-config/feature-flags", icon: Settings },
    { name: "Offline Synchronization", path: "/super-admin/system-config/offline-sync", icon: RefreshCw },
    { name: "Notification Templates", path: "/super-admin/system-config/notifications", icon: Activity },
    { name: "Release Management", path: "/super-admin/system-config/releases", icon: ClipboardCheck },
    ...["Parking Categories", "Vehicle Types", "Facility Types", "Lane Types", "Device Types", "Ticket Types", "Payment Types", "Status Master", "Geographic Master", "Numbering Rules"].map((name) => planned(name, Settings)),
  ] },
  { label: "21 · User & Access Management", items: [
    { name: "User Management", path: "/super-admin/accounts", icon: KeyRound },
    { name: "Role Management", path: "/super-admin/roles", icon: Shield },
    { name: "Organization & Site Access", path: "/super-admin/organization-site-roles", icon: Building2 },
    { name: "Portal Module Permissions", path: "/super-admin/system-config/portal-modules", icon: ShieldCheck },
    ...["Permission Management", "Data Scope", "Partner Access", "Site Access", "Login History", "Audit Logs", "Security Policies"].map((name) => planned(name, Shield)),
  ] },
  { label: "22 · Integration & API Management", items: [
    { name: "API Clients", path: "/super-admin/integrations/clients", icon: KeyRound },
    { name: "Webhooks", path: "/super-admin/integrations/webhooks", icon: Activity },
    { name: "External Connectors", path: "/super-admin/integrations/connectors", icon: Radio },
    { name: "Secret References", path: "/super-admin/integrations/secrets", icon: KeyRound },
    { name: "Rate Limits", path: "/super-admin/integrations/rate-limits", icon: Activity },
    ...["API Keys", "ANPR Integration", "Payment Integration", "ERP Integration", "Sync Monitoring", "Integration Logs"].map((name) => planned(name, Radio)),
  ] },
  { label: "23 · Platform Administration", items: [
    { name: "System Health & Logs", path: "/super-admin/system-logs", icon: ShieldAlert },
    ...["General Settings", "Branding", "Language", "Email/SMS", "File Management", "Background Jobs", "Backup & Recovery"].map((name) => planned(name, Settings)),
  ] },
  { label: "24 · Platform Subscription & Billing", items: [
    { name: "Partner Plans & Billing", path: "/super-admin/subscriptions", icon: Crown },
    ...["Site Plans", "Subscription Packages", "License Management", "Platform Billing", "Invoices", "Usage Monitoring", "Billing History"].map((name) => planned(name, CircleDollarSign)),
  ] },
];

type ActivePortalNavItem = PortalNavItem & { path: PortalRoutePath };
const SUPER_ADMIN_ROUTE_ITEMS = new globalThis.Map<PortalRoutePath, ActivePortalNavItem>(
  SUPER_ADMIN_PROMPT_NAV.flatMap((group) => group.items)
    .filter((item): item is ActivePortalNavItem => item.path !== null)
    .map((item) => [item.path, item]),
);
const superAdminLink = (
  name: string,
  path: PortalRoutePath,
  fallbackIcon: LucideIcon = LayoutDashboard,
): PortalNavItem => ({
  name,
  path,
  icon: SUPER_ADMIN_ROUTE_ITEMS.get(path)?.icon ?? fallbackIcon,
});

const SUPER_ADMIN_NAV: PortalNavGroup[] = [
  { label: "01 · Tổng quan & phân tích", items: [
    superAdminLink("Tổng quan nền tảng", "/super-admin/dashboard"),
    superAdminLink("Báo cáo & phân tích", "/reports"),
    superAdminLink("Xuất dữ liệu toàn mạng lưới", "/parking-360-export"),
  ] },
  { label: "02 · Đối tác, tenant & điều kiện thương mại", items: [
    superAdminLink("Đối tác, tenant & điều kiện thương mại", "/super-admin/partners", Building2),
    superAdminLink("Gói dịch vụ & thuê bao đối tác", "/super-admin/subscriptions", CircleDollarSign),
  ] },
  { label: "03 · Bãi xe, địa bàn & quy hoạch", items: [
    superAdminLink("Danh sách bãi xe", "/super-admin/parking-lots", Map),
    superAdminLink("Bản đồ tỉnh/thành & vùng phủ", "/super-admin/portfolio-map", Map),
    superAdminLink("Duyệt đối tác & bãi xe", "/super-admin/approvals", CheckCircle2),
    superAdminLink("Giờ hoạt động bãi xe", "/super-admin/operating-hours", Clock3),
    superAdminLink("Khu vực & sơ đồ bãi", "/super-admin/zones", Layers),
    superAdminLink("Cấu hình bãi (chọn nhanh)", "/super-admin/site-configuration", Settings),
    superAdminLink("Mẫu cấu hình theo Parking Mode", "/super-admin/lot-templates", Layers),
  ] },
  { label: "04 · Danh mục & biểu giá", items: [
    superAdminLink("Danh mục phương tiện", "/super-admin/vehicles", Car),
    superAdminLink("Biểu giá, quy tắc & ưu đãi", "/super-admin/pricing", CircleDollarSign),
  ] },
  { label: "05 · Card & Pass, vé và thuê bao", items: [
    superAdminLink("Tổng quan Card & Pass", "/super-admin/card-pass/dashboard", Ticket),
    superAdminLink("Danh mục Card & Pass", "/super-admin/card-pass/catalog", Ticket),
    superAdminLink("Chính sách phát hành", "/super-admin/card-pass/policies", Shield),
    superAdminLink("Yêu cầu cấp và thay thế", "/super-admin/card-pass/requests", ClipboardCheck),
    superAdminLink("Lịch sử truy cập thẻ", "/super-admin/card-pass/access-history", ScrollText),
    superAdminLink("Điều kiện theo partner và bãi", "/super-admin/card-pass/partners-sites", Building2),
    superAdminLink("Phí Card & Pass", "/super-admin/card-pass/fees", CircleDollarSign),
    superAdminLink("Kho thẻ & phân bổ", "/vehicle-cards", KeyRound),
    superAdminLink("Vé và chứng từ gửi xe", "/super-admin/tickets", Ticket),
  ] },
  { label: "06 · Giao dịch & trạng thái thanh toán", items: [
    superAdminLink("Giao dịch & trạng thái thanh toán", "/super-admin/transactions", CircleDollarSign),
    superAdminLink("Cổng thanh toán", "/super-admin/payment-providers", ShieldCheck),
    superAdminLink("Báo cáo tài chính", "/super-admin/financial", FileText),
    superAdminLink("Điều chỉnh giao dịch", "/super-admin/financial/adjustments", FileText),
  ] },
  { label: "07 · Thiết bị, ANPR & phần cứng", items: [
    superAdminLink("Thiết bị và cấu hình", "/super-admin/devices", Cpu),
    superAdminLink("Cấu hình camera & ANPR", "/super-admin/camera-config", Camera),
    superAdminLink("Hồ sơ model, kết nối và protocol", "/super-admin/device-catalog", Wrench),
    superAdminLink("Giám sát camera & thiết bị", "/super-admin/cameras-live", MonitorCheck),
    superAdminLink("Gateway IoT", "/super-admin/iot-gateways", Radio),
  ] },
  { label: "08 · Local nodes, đồng bộ & firmware", items: [
    superAdminLink("Local nodes, đồng bộ & firmware", "/super-admin/local-installations", Cpu),
    superAdminLink("Chính sách đồng bộ ngoại tuyến", "/super-admin/system-config/offline-sync", RefreshCw),
    superAdminLink("Quản lý phát hành", "/super-admin/system-config/releases", ClipboardCheck),
  ] },
  { label: "09 · Giám sát toàn mạng lưới", items: [
    superAdminLink("Giám sát toàn mạng lưới", "/super-admin/operations-center", MonitorCheck),
  ] },
  { label: "10 · Sự cố & cảnh báo hệ thống", items: [
    superAdminLink("Sự cố & cảnh báo hệ thống", "/super-admin/monitoring", AlertTriangle),
    superAdminLink("Ticket hỗ trợ", "/super-admin/support-tickets", Ticket),
    superAdminLink("Support/NOC & quyền truy cập tạm thời", "/support/operations-center", Shield),
  ] },
  { label: "11 · Người dùng, vai trò & phân quyền", items: [
    superAdminLink("Quản lý tài khoản", "/super-admin/accounts", Users),
    superAdminLink("Hồ sơ nhân sự", "/super-admin/staff", Users),
    superAdminLink("Bộ phận", "/super-admin/departments", Building2),
    superAdminLink("Vai trò & quyền portal", "/super-admin/roles", Shield),
    superAdminLink("Tổ chức, bãi & phạm vi truy cập", "/super-admin/organization-site-roles", Building2),
  ] },
  { label: "12 · Cấu hình, tích hợp & nhật ký", items: [
    superAdminLink("Feature flags", "/super-admin/system-config/feature-flags", Settings),
    superAdminLink("Quyền module portal", "/super-admin/system-config/portal-modules", ShieldCheck),
    superAdminLink("Mẫu thông báo", "/super-admin/system-config/notifications", Activity),
    superAdminLink("Kết nối hệ thống", "/super-admin/integrations/connectors", Radio),
    superAdminLink("Ứng dụng API", "/super-admin/integrations/clients", KeyRound),
    superAdminLink("Webhook", "/super-admin/integrations/webhooks", Activity),
    superAdminLink("Tham chiếu Secrets", "/super-admin/integrations/secrets", KeyRound),
    superAdminLink("Giới hạn tốc độ API", "/super-admin/integrations/rate-limits", Activity),
    superAdminLink("System logs & audit", "/super-admin/system-logs", ScrollText),
  ] },
];

// Keep the established Super Admin module-toggle buckets stable while the sidebar
// uses broader, easier-to-scan navigation groups.
export const SUPER_ADMIN_MODULE_ACCESS_GROUPS: Array<{ label: string; configKey: string; paths: PortalRoutePath[] }> = [
  { label: "01 · Dashboard", configKey: "portal.super_admin.01-dashboard", paths: ["/super-admin/dashboard", "/super-admin/operations-center"] },
  { label: "02 · Organizations & Tenants", configKey: "portal.super_admin.02-organizations-tenants", paths: ["/super-admin/partners", "/super-admin/subscriptions", "/super-admin/organization-site-roles"] },
  { label: "03 · Parking Network", configKey: "portal.super_admin.03-parking-network", paths: ["/super-admin/parking-lots", "/super-admin/operating-hours", "/super-admin/approvals", "/super-admin/zones", "/super-admin/lot-templates", "/super-admin/site-configuration", "/super-admin/portfolio-map"] },
  { label: "04 · Global Business Catalog", configKey: "portal.super_admin.04-global-business-catalog", paths: ["/super-admin/vehicles", "/super-admin/pricing"] },
  { label: "05 · Card & Pass — Quản trị toàn mạng lưới", configKey: "portal.super_admin.05-card-pass-quan-tri-toan-mang-luoi", paths: ["/super-admin/card-pass/dashboard", "/super-admin/tickets", "/super-admin/card-pass/catalog", "/super-admin/card-pass/policies", "/super-admin/card-pass/requests", "/super-admin/card-pass/access-history", "/super-admin/card-pass/partners-sites", "/super-admin/card-pass/fees", "/vehicle-cards"] },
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
  { label: "04 · Card & Pass Management", displayLabel: "Card & Pass", configKey: "portal.lot_admin.04-card-pass-management", paths: ["/lot/card-pass/requests", "/lot/monthly-tickets", "/lot/card-pass/cards", "/lot/card-pass/catalog", "/lot/card-pass/access-history"] },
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
  { label: "07 · Site Services & Card & Pass", configKey: "portal.partner_admin.07-site-services-card-pass", paths: ["/partner/vehicle-list", "/partner/card-pass/overview", "/vehicle-cards", "/partner/card-pass/requests"] },
  { label: "08 · Support & Settings", configKey: "portal.partner_admin.08-support-settings", paths: ["/support/requests", "/partner/organization"] },
];

export const STAFF_MODULE_ACCESS_GROUPS: Array<{ label: string; configKey: string; paths: PortalRoutePath[] }> = [
  { label: "01 · Bắt đầu ca", configKey: "portal.staff.01-bat-dau-ca", paths: ["/staff/dashboard", "/staff/operations-center"] },
  { label: "02 · Xe vào và xe ra", configKey: "portal.staff.02-xe-vao-va-xe-ra", paths: ["/staff/entry", "/staff/exit"] },
  { label: "03 · Tra cứu và xác thực", configKey: "portal.staff.03-tra-cuu-va-xac-thuc", paths: ["/vehicle-cards", "/staff/card-pass/access-history", "/staff/lookup"] },
  { label: "04 · Tiền và bàn giao ca", configKey: "portal.staff.04-tien-va-ban-giao-ca", paths: ["/staff/shifts", "/support/requests"] },
];

export const TECHNICAL_ADMIN_MODULE_ACCESS_GROUPS: Array<{ label: string; configKey: string; paths: PortalRoutePath[] }> = [
  { label: "01 · Node Registration & Site Binding", configKey: "portal.technical_admin.01-node-registration-site-binding", paths: ["/tech/dashboard", "/tech/installations"] },
  { label: "02 · Network & Service Health", configKey: "portal.technical_admin.02-network-service-health", paths: ["/tech/operations-center", "/tech/monitoring", "/tech/network-checks"] },
  { label: "03 · Lane & Device Setup", configKey: "portal.technical_admin.03-lane-device-setup", paths: ["/tech/devices", "/tech/lot-setup", "/tech/partners"] },
  { label: "04 · Cloud Sync & Offline Recovery", configKey: "portal.technical_admin.04-cloud-sync-offline-recovery", paths: ["/tech/credential-sync", "/tech/sync-status", "/tech/offline-policies"] },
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
    { label: "07 · Site Services & Card & Pass", items: [
      { name: "Customer & Vehicle List", path: "/partner/vehicle-list", icon: Car },
      { name: "Card & Pass Overview", path: "/partner/card-pass/overview", icon: Ticket },
      { name: "Card Inventory", path: "/vehicle-cards", icon: KeyRound },
      { name: "Card Requests", path: "/partner/card-pass/requests", icon: ClipboardCheck },
    ] },
    { label: "08 · Support & Settings", items: [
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
    { label: "04 · Card & Pass", items: [
      { name: "Card Requests & Registration", path: "/lot/card-pass/requests", icon: ClipboardCheck },
      { name: "Card & Pass Catalog", path: "/lot/card-pass/catalog", icon: Layers },
      { name: "Card Access History", path: "/lot/card-pass/access-history", icon: ScrollText },
      { name: "Monthly Pass Lifecycle", path: "/lot/monthly-tickets", icon: Ticket },
      { name: "Kho thẻ của bãi", path: "/lot/card-pass/cards", icon: KeyRound },
    ] },
    { label: "05 · Thanh toán & đối soát", items: [
      { name: "Payment Transactions", path: "/lot/transactions", icon: CircleDollarSign },
      { name: "Refund Requests", path: "/lot/refunds", icon: CircleDollarSign },
      { name: "Payment Reconciliation", path: "/lot/reconciliation", icon: ClipboardCheck },
      { name: "Cashier Shifts & Reconciliation", path: "/lot/cashier-shifts", icon: Clock3 },
      { name: "Cash Confirmation Audit", path: "/lot/audit-logs", icon: ScrollText },
      { name: "Discounts & Free Parking", path: "/lot/discounts", icon: Ticket },
    ] },
    { label: "06 · Biểu giá & quy tắc", items: [
      { name: "Biểu giá của bãi", path: "/lot/rate-plans", icon: CircleDollarSign },
      { name: "Giá theo giờ & theo ngày", path: "/lot/pricing/hourly-daily", icon: Clock3 },
      { name: "Giá vé tháng", path: "/lot/pricing/monthly", icon: Ticket },
      { name: "Loại phương tiện", path: "/lot/vehicle-categories", icon: Car },
      { name: "Thời gian miễn phí", path: "/lot/pricing/grace-period", icon: Clock3 },
      { name: "Giá ngày lễ", path: "/lot/pricing/holidays", icon: CalendarDays },
    ] },
    { label: "07 · Bãi xe, làn & thiết bị", items: [
      { name: "Cấu hình bãi (chọn nhanh)", path: "/lot/site-configuration", icon: Settings },
      { name: "Hồ sơ bãi", path: "/lot/site-information", icon: Building2 },
      { name: "Giờ hoạt động & ngày nghỉ", path: "/lot/operating-hours", icon: Clock3 },
      { name: "Khu vực & tầng", path: "/lot/zones", icon: Layers },
      { name: "Sơ đồ chỗ & sức chứa", path: "/lot/parking-map", icon: Map },
      { name: "Sơ đồ làn vào/ra", path: "/lot/lane-topology", icon: ArrowDownToLine },
      { name: "Danh mục thiết bị", path: "/lot/local/devices", icon: Radio },
      { name: "Kết nối thiết bị", path: "/lot/local/device-connections", icon: Wrench },
      { name: "Gán thiết bị vào làn", path: "/lot/local/lane-mapping", icon: Map },
    ] },
    { label: "08 · Nhân sự & quyền", items: [
      { name: "Staff & Accounts", path: "/lot/staff", icon: Users },
      { name: "Shift Schedule", path: "/lot/shifts", icon: Clock3 },
      { name: "Role Assignment", path: "/lot/permissions", icon: Shield },
    ] },
    { label: "09 · Báo cáo & xuất dữ liệu", items: [
      { name: "Site Reports", path: "/reports", icon: BarChart3 },
      { name: "Data Export", path: "/parking-360-export", icon: ArrowDownToLine },
    ] },
    { label: "10 · Hệ thống, đồng bộ & hỗ trợ", items: [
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
    ] },
    { label: "05 · Card & Pass", items: [
      { name: "Card & Pass Lookup", path: "/vehicle-cards", icon: Ticket },
      { name: "Card Access History", path: "/staff/card-pass/access-history", icon: ScrollText },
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
  ],
  business_customer_admin: [
    { label: "Business Customer Portal", items: [
      { name: "Company Profile, Staff & Fleet", path: "/customer/portal", icon: Building2 },
    ] },
  ],
};

