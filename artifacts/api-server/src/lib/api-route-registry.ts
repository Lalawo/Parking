/** Shared mount constants keep validation aligned with the actual API router. */
export const API_ROUTE_MOUNTS = {
  auth: "/auth",
  cameraStreams: "/camera-streams",
  laneEquipment: "/lane-equipment",
  publicPaymentOrders: "/payment-orders/public",
  users: "/users",
  departments: "/departments",
  partners: "/partners",
  organizationSiteRoles: "/organization-site-roles",
  parkingLots: "/parking-lots",
  parkingSessions: "/parking-sessions",
  paymentOrders: "/payment-orders",
  staff: "/staff",
  cashierShifts: "/cashier-shifts",
  auditLogs: "/audit-logs",
  transactions: "/transactions",
  pricing: "/pricing",
  devices: "/devices",
  dashboard: "/dashboard",
  zones: "/zones",
  cameras: "/cameras",
  vehicles: "/vehicles",
  tickets: "/tickets",
  cards: "/cards",
  iotGateways: "/iot-gateways",
  subscriptions: "/subscriptions",
  systemLogs: "/system-logs",
  platformAdmin: "/platform-admin",
  supportTickets: "/support-tickets",
  supportAccess: "/support-access",
  parkingGates: "/parking-gates",
  parking360Export: "/parking-360-export",
  localCore: "/local-core",
  customerPortal: "/customer-portal",
} as const;

/**
 * Concrete nested route groups that can be used as narrower module prefixes.
 * Parents are included from API_ROUTE_MOUNTS; do not add arbitrary descendants.
 */
const NESTED_API_ROUTE_PREFIXES = [
  "/healthz",
  "/transactions/providers",
  "/transactions/adjustment-policies",
  "/transactions/adjustment-requests",
  "/transactions/search",
  "/transactions/webhooks",
  "/cashier-shifts/current",
  "/cashier-shifts/history",
  "/cashier-shifts/summary",
  "/cashier-shifts/summary/export",
  "/cashier-shifts/cashiers",
  "/cashier-shifts/open",
  "/parking-sessions/lookup",
];

export const REGISTERED_API_ROUTE_PREFIXES = new Set([
  ...Object.values(API_ROUTE_MOUNTS),
  ...NESTED_API_ROUTE_PREFIXES,
]);

export function findUnregisteredApiPrefixes(prefixes: unknown): string[] {
  if (!Array.isArray(prefixes)) return [];
  return prefixes.filter((prefix): prefix is string =>
    typeof prefix === "string" &&
    ![...REGISTERED_API_ROUTE_PREFIXES].some((registered) =>
      registered === prefix || registered.startsWith(`${prefix.replace(/\/+$/, "")}/`),
    ),
  );
}
