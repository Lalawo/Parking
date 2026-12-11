type Resource = "partners" | "parking-lots" | "staff" | "transactions" | "parking-sessions" | "cashier-shifts" | "subscriptions" | "tickets" | "support-tickets" | "support-access" | "pricing" | "devices" | "cameras" | "anpr-events" | "iot-gateways" | "parking-gates" | "zones" | "local-core" | "dashboard" | "users" | "parking-360-export" | "audit-logs" | "cards";
type Action = "read" | "create" | "update" | "delete";
type Scope = "global" | "partner" | "site" | "installation";
type PermissionRule = { role: string; resource: Resource | "*"; actions: Action[]; scope: Scope };

// Keep API capabilities explicit: route access is a resource/action grant, while
// the scope is always checked against the authenticated account separately.
const PERMISSIONS: PermissionRule[] = [
  { role: "super_admin", resource: "*", actions: ["read", "create", "update", "delete"], scope: "global" },
  ...(["devices", "cameras", "anpr-events", "local-core", "dashboard"] as Resource[])
    .map((resource) => ({ role: "support_noc", resource, actions: ["read"] as Action[], scope: "site" as Scope })),
  { role: "support_noc", resource: "support-tickets", actions: ["read", "create", "update"], scope: "site" },
  { role: "support_noc", resource: "support-access", actions: ["read", "create"], scope: "global" },
  { role: "support_noc", resource: "transactions", actions: ["read"], scope: "site" },
  { role: "partner_admin", resource: "audit-logs", actions: ["read"], scope: "partner" },
  { role: "partner_admin", resource: "devices", actions: ["read"], scope: "partner" },
  { role: "lot_admin", resource: "audit-logs", actions: ["read"], scope: "site" },
  { role: "lot_admin", resource: "zones", actions: ["read"], scope: "site" },
  { role: "lot_admin", resource: "cashier-shifts", actions: ["read"], scope: "site" },
  ...(["partner_admin", "lot_admin", "staff", "technical_admin"] as const).map((role) => ({ role, resource: "parking-360-export" as Resource, actions: ["read"] as Action[], scope: role === "partner_admin" ? "partner" as Scope : role === "technical_admin" ? "installation" as Scope : "site" as Scope })),
  { role: "partner_admin", resource: "anpr-events", actions: ["read"], scope: "partner" },
  { role: "partner_admin", resource: "local-core", actions: ["read"], scope: "partner" },
  { role: "lot_admin", resource: "anpr-events", actions: ["read"], scope: "site" },
  { role: "lot_admin", resource: "local-core", actions: ["read"], scope: "site" },
  { role: "lot_admin", resource: "local-core", actions: ["update"], scope: "site" },
  { role: "staff", resource: "anpr-events", actions: ["read"], scope: "site" },
  { role: "staff", resource: "local-core", actions: ["read", "create"], scope: "site" },
  { role: "technical_admin", resource: "anpr-events", actions: ["read"], scope: "installation" },
  ...(["partner_admin", "lot_admin", "staff", "technical_admin"] as const).map((role) => ({
    role, resource: "support-tickets" as Resource, actions: ["read", "create"] as Action[], scope: "global" as Scope,
  })),
  ...(["partners", "parking-lots", "staff", "transactions", "parking-sessions", "subscriptions", "tickets", "pricing"] as Resource[])
    .map((resource) => ({ role: "partner_admin", resource, actions: ["read", "create", "update"] as Action[], scope: "partner" as Scope })),
  ...(["parking-lots", "parking-sessions", "staff", "transactions", "tickets", "pricing", "devices"] as Resource[])
    .map((resource) => ({ role: "lot_admin", resource, actions: ["read", "create", "update"] as Action[], scope: "site" as Scope })),
  { role: "lot_admin", resource: "dashboard", actions: ["read"], scope: "site" },
  ...(["parking-sessions", "tickets", "parking-lots"] as Resource[])
    .map((resource) => ({ role: "staff", resource, actions: ["read", "create", "update"] as Action[], scope: "site" as Scope })),
  { role: "staff", resource: "cashier-shifts", actions: ["read", "create"], scope: "site" },
  { role: "staff", resource: "transactions", actions: ["read"], scope: "site" },
  ...(["devices", "cameras", "parking-gates", "local-core"] as Resource[])
    .map((resource) => ({ role: "technical_admin", resource, actions: ["read", "create", "update"] as Action[], scope: "installation" as Scope })),
  { role: "technical_admin", resource: "iot-gateways", actions: ["read"], scope: "installation" },
  // Read-only lane/gate topology for the assigned site (entry/exit screens, lane mapping).
  { role: "partner_admin", resource: "dashboard", actions: ["read"], scope: "partner" },
  { role: "lot_admin", resource: "parking-gates", actions: ["read"], scope: "site" },
  { role: "staff", resource: "parking-gates", actions: ["read"], scope: "site" },
  // Technical admins need the names of the sites bound to their installations.
  { role: "technical_admin", resource: "parking-lots", actions: ["read"], scope: "installation" },
  // Card & Access Management (docs/specs/11). The exact paths per role are in cardsAccess() below.
  { role: "partner_admin", resource: "cards", actions: ["read", "create", "update", "delete"], scope: "partner" },
  { role: "lot_admin", resource: "cards", actions: ["read", "create", "update", "delete"], scope: "site" },
  { role: "staff", resource: "cards", actions: ["read", "create"], scope: "site" },
  { role: "technical_admin", resource: "cards", actions: ["read", "create", "update"], scope: "installation" },
];

const ROUTES: Array<{ prefix: string; resource: Resource }> = [
  { prefix: "/cameras/anpr-events", resource: "anpr-events" },
  { prefix: "/payment-orders", resource: "transactions" },
  ...(["partners", "parking-lots", "staff", "transactions", "parking-sessions", "cashier-shifts", "subscriptions", "tickets", "pricing", "devices", "cameras", "iot-gateways", "parking-gates", "zones", "local-core"] as Resource[])
    .map((resource) => ({ prefix: `/${resource}`, resource })),
  { prefix: "/support-tickets", resource: "support-tickets" },
  { prefix: "/support-access", resource: "support-access" },
  { prefix: "/dashboard", resource: "dashboard" },
  { prefix: "/parking-360-export", resource: "parking-360-export" },
  { prefix: "/audit-logs", resource: "audit-logs" },
  { prefix: "/cards", resource: "cards" },
];

/**
 * Card & Access Management (docs/specs/11, TQ-100). Which lot/warehouse a caller may touch is checked in each route;
 * this decides which role may call which path at all.
 *  - Partner / Site Admin: the whole module.
 *  - Lane operator: read (look-up, Card 360, history), verify a card, resolve a refused read, report a card lost.
 *  - Technical admin: reader configuration and edge synchronisation status only.
 */
function cardsAccess(role: string, method: string, path: string): boolean {
  if (role === "super_admin") return true;
  if (role === "partner_admin" || role === "lot_admin") return ["GET", "POST", "PATCH", "DELETE"].includes(method);
  if (role === "staff") {
    if (method === "GET") return true;
    return method === "POST" && (
      path === "/cards/access/verify" ||
      /^\/cards\/access\/events\/[0-9a-f-]{36}\/resolve$/i.test(path) ||
      /^\/cards\/\d+\/report-lost$/.test(path)
    );
  }
  if (role === "technical_admin") {
    if (path === "/cards/readers" || path.startsWith("/cards/readers/")) return ["GET", "POST", "PATCH"].includes(method);
    return method === "GET" && (path === "/cards/sites" || path === "/cards/sync" || path.startsWith("/cards/sync/"));
  }
  return false;
}
const isCardsPath = (path: string) => path === "/cards" || path.startsWith("/cards/");

function resourceForPath(path: string): Resource | undefined {
  return ROUTES.find(({ prefix }) => path === prefix || path.startsWith(`${prefix}/`))?.resource;
}
function actionForMethod(method: string): Action {
  if (method === "POST") return "create";
  if (method === "PUT" || method === "PATCH") return "update";
  if (method === "DELETE") return "delete";
  return "read";
}
export function hasPermission(role: string, resource: string, action: Action) {
  return PERMISSIONS.some((rule) => rule.role === role && (rule.resource === "*" || rule.resource === resource) && rule.actions.includes(action));
}
export function effectiveSitePermissions(role: string) {
  return PERMISSIONS.filter((rule) => rule.role === role && rule.scope === "site")
    .flatMap((rule) => rule.actions.map((action) => `${action}:${rule.resource}`));
}
export function requiredRoleScope(role: string): Scope | null {
  if (role === "partner_admin") return "partner";
  if (role === "lot_admin" || role === "staff") return "site";
  if (role === "technical_admin") return "installation";
  if (role === "support_noc") return "site";
  return role === "super_admin" ? "global" : null;
}

const RUNTIME_FEATURE_READERS = [
  "super_admin", "partner_admin", "lot_admin", "staff", "technical_admin", "support_noc", "individual_customer", "business_customer_admin",
];

export function roleCanAccessPath(role: string, path: string) {
  if (role === "api_client") return /^\/(parking-lots|parking-sessions|transactions|tickets)(\/\d+)?$/.test(path);
  if (path.startsWith("/customer-portal/admin/")) return role === "super_admin";
  if (path.startsWith("/customer-portal/")) return ["individual_customer", "business_customer_admin"].includes(role);
  if (isCardsPath(path)) {
    return role === "technical_admin" ? cardsAccess(role, "GET", path) : ["super_admin", "partner_admin", "lot_admin", "staff"].includes(role);
  }
  if (path === "/platform-admin/runtime/features") {
    // Every portal, the customer and business portals included, reads which of its pages are switched on.
    return RUNTIME_FEATURE_READERS.includes(role);
  }
  if (path === "/vehicles/customer-ledger") return role === "lot_admin";
  if (path === "/vehicles/blacklist" || /^\/vehicles\/blacklist\/\d+$/.test(path)) return ["super_admin", "lot_admin", "staff"].includes(role);
  if (path === "/staff/me") return role === "staff";
  // Staff may also read the sync state of a lane event (the route limits it to their own lanes).
  if (role === "staff" && path.startsWith("/local-core") && !["/local-core/events/access", "/local-core/events/entry", "/local-core/events/exit", "/local-core/status", "/local-core/sessions"].includes(path) && !/^\/local-core\/events\/[0-9a-f-]{36}$/i.test(path)) return false;
  if (path === "/tickets/portal-access/me") {
    return ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin"].includes(role);
  }
  if (path.startsWith("/dashboard/")) {
    return role === "super_admin" ||
      (role === "partner_admin" && path === "/dashboard/partner") ||
      (role === "lot_admin" && /^\/dashboard\/parking-lot\/\d+$/.test(path));
  }
  if (path.startsWith("/cashier-shifts")) {
    if (role === "super_admin") return true;
    if (role === "lot_admin") return path === "/cashier-shifts/summary" || path === "/cashier-shifts/summary/export" || path === "/cashier-shifts/cashiers";
    return role === "staff" && path !== "/cashier-shifts/cashiers" && hasPermission(role, "cashier-shifts", "read");
  }
  if (path.startsWith("/support-access")) return ["support_noc", "super_admin"].includes(role);
  if (role === "technical_admin" && (path === "/parking-lots" || path.startsWith("/parking-lots/"))) {
    return path === "/parking-lots" || /^\/parking-lots\/\d+(?:\/readiness)?$/.test(path);
  }
  if (role === "super_admin") return true;
  const resource = resourceForPath(path);
  if (!resource || !hasPermission(role, resource, "read")) return false;
  if (resource !== "local-core") return true;
    return path === "/local-core/status" ||
    (path === "/local-core/site-admin/operations" && role === "lot_admin") ||
    (/^(technical_admin|support_noc)$/.test(role) && ["/local-core/releases", "/local-core/deployments"].includes(path)) ||
    (path === "/local-core/installations/diagnostics" && role === "technical_admin") ||
    (/^\/local-core\/installations\/\d+\/diagnostics\/history$/.test(path) && role === "technical_admin") ||
    (/^\/local-core\/installations\/\d+\/sync-credential$/.test(path) && role === "technical_admin") ||
    (/^\/local-core\/installation-projects(?:\/\d+)?$/.test(path) && role === "technical_admin") ||
    (path === "/local-core/installation-project-assignees" && role === "technical_admin") ||
    (["/local-core/events/access", "/local-core/events/entry", "/local-core/events/exit"].includes(path) && ["staff", "lot_admin"].includes(role)) ||
    (/^\/local-core\/installations\/\d+\/access-rules$/.test(path) && ["technical_admin", "super_admin"].includes(role)) ||
    (/^\/local-core\/installations\/\d+\/offline-access-policy$/.test(path) && ["lot_admin", "technical_admin"].includes(role)) ||
    path === "/local-core/sessions" ||
    (/^(partner_admin|lot_admin|technical_admin)$/.test(role) && /^\/local-core\/installations(?:\/\d+(?:\/events(?:\/[^/]+)?)?)?$/.test(path)) ||
     /^\/local-core\/events\/[0-9a-f-]{36}$/i.test(path) ||
      (role === "support_noc" && /^\/local-core\/(?:installations(?:\/\d+(?:\/events(?:\/[^/]+)?)?)?|sync\/status|operations)$/.test(path));
}

export function partnerScopeMatches(role: string, ownPartnerId: number | null, requestedPartnerId: number) {
  return role === "super_admin" || (role === "partner_admin" && ownPartnerId === requestedPartnerId);
}

export function lotScopeMatches(role: string, ownLotId: number | null, requestedLotId: number) {
  return role === "super_admin" || ((role === "lot_admin" || role === "staff") && ownLotId === requestedLotId);
}

export function provinceScopeMatches(assignedProvinces: string[], province: string) {
  return assignedProvinces.includes(province);
}

export function laneScopeMatches(assignedLanes: string[], requestedLane: string) {
  return assignedLanes.includes(requestedLane);
}

export function roleCanMutate(role: string, method: string, path: string) {
  if (role === "api_client") return method === "GET" && /^\/(parking-lots|parking-sessions|transactions|tickets)(\/\d+)?$/.test(path);
  if (path.startsWith("/customer-portal/admin/")) return role === "super_admin" && ["GET", "POST", "DELETE"].includes(method);
  if (path.startsWith("/customer-portal/")) {
    if (method === "GET") return ["individual_customer", "business_customer_admin"].includes(role);
    // Card requests and loss reports of the customer / business portal (spec 11, TQ-32, TQ-71).
    if (method === "POST" && ["individual_customer", "business_customer_admin"].includes(role) && (
      path === "/customer-portal/cards/requests" ||
      /^\/customer-portal\/cards\/requests\/\d+\/cancel$/.test(path) ||
      /^\/customer-portal\/cards\/\d+\/report-lost$/.test(path)
    )) return true;
    if (role === "individual_customer") {
      return method === "POST" ? path === "/customer-portal/vehicles"
        : ["PATCH", "DELETE"].includes(method) && /^\/customer-portal\/vehicles\/\d+$/.test(path);
    }
    return role === "business_customer_admin" && (
      method === "POST" && path === "/customer-portal/business/vehicles" ||
      ["PATCH", "DELETE"].includes(method) && /^\/customer-portal\/business\/vehicles\/\d+$/.test(path)
    );
  }
  if (isCardsPath(path)) return cardsAccess(role, method, path);
  if (path === "/platform-admin/runtime/features") {
    return method === "GET" && RUNTIME_FEATURE_READERS.includes(role);
  }
  if (path === "/vehicles/customer-ledger") return role === "lot_admin" && method === "GET";
  if (path === "/vehicles/blacklist" || /^\/vehicles\/blacklist\/\d+$/.test(path)) {
    if (role === "super_admin") return true;
    if (role === "staff") return method === "GET";
    return role === "lot_admin" && (method === "GET" || (method === "POST" && path === "/vehicles/blacklist") || (method === "DELETE" && path !== "/vehicles/blacklist"));
  }
  if (path === "/tickets/portal-access/me") {
    return method === "GET" && ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin"].includes(role);
  }
  // Site Admins may retire their own site pricing rules; scope is checked per rule.
  if (role === "lot_admin" && method === "DELETE" && /^\/pricing\/\d+$/.test(path)) return true;
  // A Site Admin may work a lane like any operator (entry/exit/credential events of the own lot).
  if (role === "lot_admin" && method === "POST" && ["/local-core/events/access", "/local-core/events/entry", "/local-core/events/exit"].includes(path)) return true;
  if (role === "super_admin") return hasPermission(role, "*", actionForMethod(method));
  if (path.startsWith("/cashier-shifts")) {
    if (role === "lot_admin") {
      return method === "GET" && (path === "/cashier-shifts/summary" || path === "/cashier-shifts/summary/export" || path === "/cashier-shifts/cashiers");
    }
    if (role === "staff") {
      if (path === "/cashier-shifts/cashiers") return false;
      return method === "GET" ||
        (method === "POST" && (path === "/cashier-shifts/open" || /^\/cashier-shifts\/\d+\/close$/.test(path)));
    }
    return false;
  }
  if (role === "support_noc" && path.startsWith("/transactions")) return method === "GET";
  if (path === "/staff/me") return role === "staff" && method === "GET";
  if (path === "/support-tickets" && method === "POST") return hasPermission(role, "support-tickets", "create");
  if (path.startsWith("/support-tickets")) return (method === "GET" || method === "PATCH") &&
    hasPermission(role, "support-tickets", method === "GET" ? "read" : "update");
  if (path === "/support-access" && method === "POST") return hasPermission(role, "support-access", "create");
  if (path.startsWith("/support-access")) return method === "GET" && hasPermission(role, "support-access", "read");
  const resource = resourceForPath(path);
  if (!resource || !hasPermission(role, resource, actionForMethod(method))) return false;
  if (role === "support_noc") return method === "GET";
  if (path.endsWith("/cleanup")) return false;
  if (role === "partner_admin") {
    if ((path === "/partners" && method !== "GET") || (path.startsWith("/partners/") && method === "DELETE") || (path.endsWith("/status") && method !== "GET")) return false;
    if (path.startsWith("/subscriptions/plans") && method !== "GET") return false;
    return ["GET", "POST", "PUT", "PATCH"].includes(method);
  }
  if (role === "lot_admin") {
    if (path === "/devices" || path.startsWith("/devices/")) return method === "GET";
    if (path === "/parking-lots" && method !== "GET") return false;
    return ["GET", "POST", "PUT", "PATCH"].includes(method);
  }
  if (role === "staff") return method === "GET" || (method === "POST" && (path === "/local-core/events/access" || path === "/local-core/events/entry" || path === "/local-core/events/exit" || path === "/parking-sessions" || path === "/tickets/entry" || path === "/cashier-shifts/open" || /^\/cashier-shifts\/\d+\/close$/.test(path))) || (method === "POST" && (/^\/parking-sessions\/\d+\/quote$/.test(path) || /\/exit$/.test(path) || /\/exit-authorization(?:\/|$)/.test(path) || /\/cash-payment\/confirm$/.test(path)));
  if (role === "technical_admin") {
    if (path === "/parking-lots" || path.startsWith("/parking-lots/")) return method === "GET";
    if (path === "/local-core/deployments") return method === "GET" || method === "POST";
    if (/^\/local-core\/installations\/\d+\/offline-access-policy$/.test(path)) return method === "PUT";
    if (path === "/local-core/installation-projects") return method === "GET" || method === "POST";
    if (/^\/local-core\/installation-projects\/\d+$/.test(path)) return method === "GET" || method === "PATCH";
    if (path === "/local-core/installation-project-assignees") return method === "GET";
    if (path.startsWith("/local-core")) return method === "GET";
    return ["GET", "POST", "PUT", "PATCH"].includes(method);
  }
  if (role === "lot_admin" && path === "/local-core/events/access") return method === "POST";
  return false;
}
