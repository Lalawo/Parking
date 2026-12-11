import test from "node:test";
import assert from "node:assert/strict";
import { hasPermission, requiredRoleScope, roleCanAccessPath, partnerScopeMatches, lotScopeMatches, provinceScopeMatches, laneScopeMatches, roleCanMutate } from "./role-policy.ts";

test("partner admins are restricted to their own organization", () => {
  assert.equal(requiredRoleScope("partner_admin"), "partner");
  assert.equal(hasPermission("partner_admin", "parking-lots", "read"), true);
  assert.equal(hasPermission("partner_admin", "devices", "read"), true);
  assert.equal(hasPermission("partner_admin", "devices", "update"), false);
  assert.equal(roleCanAccessPath("partner_admin", "/partners"), true);
  assert.equal(partnerScopeMatches("partner_admin", 12, 12), true);
  assert.equal(partnerScopeMatches("partner_admin", 12, 13), false);
  assert.equal(roleCanAccessPath("partner_admin", "/system-logs"), false);
  assert.equal(roleCanAccessPath("partner_admin", "/support-tickets"), true);
  assert.equal(roleCanMutate("partner_admin", "POST", "/support-tickets"), true);
  assert.equal(roleCanMutate("partner_admin", "PATCH", "/support-tickets/1"), false);
});

test("all authenticated portal roles can read effective feature access but cannot mutate it", () => {
  const path = "/platform-admin/runtime/features";
  for (const role of ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin", "support_noc", "individual_customer", "business_customer_admin"]) {
    assert.equal(roleCanAccessPath(role, path), true, `${role} can read its own effective feature access`);
    assert.equal(roleCanMutate(role, "GET", path), true);
    assert.equal(roleCanMutate(role, "POST", path), false, `${role} cannot mutate runtime policy through the read endpoint`);
  }
  assert.equal(roleCanAccessPath("unknown_role", path), false);
  assert.equal(roleCanMutate("unknown_role", "GET", path), false);
});

test("cash confirmation audit reads are restricted to scoped managers and super admins", () => {
  const path = "/audit-logs/cash-payment-confirmations";
  assert.equal(roleCanAccessPath("super_admin", path), true);
  assert.equal(roleCanAccessPath("partner_admin", path), true);
  assert.equal(roleCanMutate("partner_admin", "GET", path), true);
  assert.equal(roleCanAccessPath("lot_admin", path), true);
  assert.equal(roleCanMutate("lot_admin", "GET", path), true);
  assert.equal(roleCanAccessPath("staff", path), false);
  assert.equal(roleCanMutate("staff", "GET", path), false);
  assert.equal(roleCanAccessPath("cashier", path), false, "cashiers cannot access audit identities");
  assert.equal(roleCanMutate("cashier", "GET", path), false);
  assert.equal(roleCanMutate("lot_admin", "POST", path), false);
});

test("site roles cannot cross site scope or enter super-admin APIs", () => {
  assert.equal(requiredRoleScope("lot_admin"), "site");
  assert.equal(hasPermission("lot_admin", "tickets", "create"), true);
  assert.equal(hasPermission("staff", "transactions", "read"), true);
  for (const action of ["create", "update", "delete"]) {
    assert.equal(hasPermission("staff", "transactions", action), false, `staff cannot ${action} transactions`);
  }
  assert.equal(roleCanAccessPath("staff", "/transactions/search"), true);
  assert.equal(roleCanMutate("staff", "GET", "/transactions/search"), true);
  assert.equal(roleCanMutate("staff", "POST", "/transactions"), false);
  assert.equal(roleCanMutate("staff", "PATCH", "/transactions/1"), false);
  assert.equal(hasPermission("staff", "transactions", "delete"), false);
  assert.equal(roleCanAccessPath("staff", "/cashier-shifts/current"), true);
  assert.equal(roleCanMutate("staff", "POST", "/cashier-shifts/open"), true);
  assert.equal(roleCanMutate("staff", "POST", "/cashier-shifts/17/close"), true);
  assert.equal(roleCanAccessPath("lot_admin", "/cashier-shifts/summary"), true);
  assert.equal(roleCanMutate("lot_admin", "GET", "/cashier-shifts/summary"), true);
  assert.equal(roleCanAccessPath("lot_admin", "/cashier-shifts/summary/export"), true);
  assert.equal(roleCanMutate("lot_admin", "GET", "/cashier-shifts/summary/export"), true);
  assert.equal(roleCanAccessPath("staff", "/cashier-shifts/summary/export"), true, "site scope is still enforced by the export handler");
  assert.equal(roleCanAccessPath("lot_admin", "/cashier-shifts/cashiers"), true);
  assert.equal(roleCanMutate("lot_admin", "GET", "/cashier-shifts/cashiers"), true);
  assert.equal(roleCanAccessPath("staff", "/cashier-shifts/cashiers"), false, "staff cannot access manager-only cashier options");
  assert.equal(roleCanMutate("staff", "GET", "/cashier-shifts/cashiers"), false, "staff cannot read manager-only cashier options");
  assert.equal(roleCanAccessPath("lot_admin", "/zones"), true, "site admins can read zones filtered by their assigned lot");
  assert.equal(roleCanMutate("lot_admin", "GET", "/zones"), true);
  assert.equal(roleCanMutate("lot_admin", "POST", "/zones"), false, "zone configuration remains centrally managed");
  assert.equal(roleCanAccessPath("staff", "/zones"), false);
  for (const role of ["partner_admin", "technical_admin", "support_noc"]) {
    assert.equal(roleCanAccessPath(role, "/cashier-shifts/cashiers"), false,
      `${role} cannot access manager-only cashier options`);
    assert.equal(roleCanMutate(role, "GET", "/cashier-shifts/cashiers"), false,
      `${role} cannot read manager-only cashier options`);
  }
  assert.equal(roleCanAccessPath("lot_admin", "/cashier-shifts/history"), false);
  assert.equal(roleCanAccessPath("lot_admin", "/cashier-shifts/current"), false);
  assert.equal(roleCanMutate("lot_admin", "POST", "/cashier-shifts/open"), false);
  assert.equal(roleCanMutate("lot_admin", "POST", "/cashier-shifts/17/close"), false);
  assert.equal(requiredRoleScope("technical_admin"), "installation");
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/status"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/installations/diagnostics"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/installations/17/diagnostics/history"), true);
  assert.equal(roleCanAccessPath("partner_admin", "/local-core/installations/17/diagnostics/history"), false);
  assert.equal(roleCanAccessPath("support_noc", "/local-core/installations/17/diagnostics/history"), false);
  assert.equal(roleCanMutate("technical_admin", "GET", "/local-core/installations/diagnostics"), true);
  assert.equal(roleCanAccessPath("partner_admin", "/local-core/installations/diagnostics"), false);
  assert.equal(roleCanAccessPath("lot_admin", "/local-core/installations/diagnostics"), false);
  assert.equal(roleCanAccessPath("support_noc", "/local-core/installations/diagnostics"), false);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/sync/diagnostics"), false);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/sessions"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/events/123e4567-e89b-12d3-a456-426614174000"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/installations"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/installations/1"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/installations/1/sync-credential"), true);
  assert.equal(roleCanMutate("technical_admin", "GET", "/local-core/installations/1/sync-credential"), true);
  assert.equal(roleCanMutate("technical_admin", "POST", "/local-core/installations/1/sync-credential"), false);
  assert.equal(roleCanAccessPath("support_noc", "/local-core/installations/1/sync-credential"), false);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/installations/1/events"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/installations/1/events/eyJjdXJzb3IifQ"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/installation-projects"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/installation-projects/1"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/installation-project-assignees"), true);
  assert.equal(roleCanMutate("technical_admin", "POST", "/local-core/installation-projects"), true);
  assert.equal(roleCanMutate("technical_admin", "PATCH", "/local-core/installation-projects/1"), true);
  assert.equal(roleCanMutate("technical_admin", "DELETE", "/local-core/installation-projects/1"), false);
  for (const role of ["partner_admin", "lot_admin", "staff", "support_noc"]) {
    assert.equal(roleCanAccessPath(role, "/local-core/installation-projects"), false, `${role} cannot read installation project records`);
    assert.equal(roleCanAccessPath(role, "/local-core/installation-project-assignees"), false, `${role} cannot read project owners`);
    assert.equal(roleCanMutate(role, "POST", "/local-core/installation-projects"), false, `${role} cannot create installation projects`);
  }
  assert.equal(roleCanAccessPath("super_admin", "/local-core/installation-projects"), true);
  assert.equal(roleCanMutate("super_admin", "PATCH", "/local-core/installation-projects/1"), true);
  assert.equal(roleCanAccessPath("partner_admin", "/local-core/installations"), true);
  assert.equal(roleCanAccessPath("partner_admin", "/local-core/installations/1"), true);
  assert.equal(roleCanAccessPath("lot_admin", "/local-core/installations"), true);
  assert.equal(roleCanAccessPath("lot_admin", "/local-core/installations/1"), true);
  assert.equal(roleCanAccessPath("staff", "/local-core/installations"), false);
  assert.equal(roleCanAccessPath("staff", "/local-core/events/123e4567-e89b-12d3-a456-426614174000"), true);
  assert.equal(roleCanAccessPath("staff", "/local-core/events/not-an-event"), false);
  assert.equal(roleCanAccessPath("staff", "/local-core/installations/1/events/eyJjdXJzb3IifQ"), false);
  assert.equal(roleCanAccessPath("support_noc", "/local-core/installations/1/events/eyJjdXJzb3IifQ"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/version-policy"), false);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/events/entry"), false);
  assert.equal(roleCanAccessPath("technical_admin", "/local-core/sync/heartbeat"), false);
  assert.equal(roleCanMutate("technical_admin", "POST", "/local-core/events/entry"), false);
  assert.equal(roleCanMutate("technical_admin", "POST", "/local-core/sync/heartbeat"), false);
  assert.equal(lotScopeMatches("lot_admin", 4, 4), true);
  assert.equal(lotScopeMatches("staff", 4, 5), false);
  assert.equal(roleCanAccessPath("staff", "/partners"), false);
  assert.equal(roleCanAccessPath("lot_admin", "/system-logs"), false);
  assert.equal(roleCanAccessPath("lot_admin", "/devices"), true);
  assert.equal(roleCanMutate("lot_admin", "GET", "/devices"), true);
  assert.equal(roleCanAccessPath("lot_admin", "/devices/monitoring"), true);
  assert.equal(roleCanMutate("lot_admin", "GET", "/devices/monitoring"), true);
  assert.equal(roleCanAccessPath("lot_admin", "/dashboard/parking-lot/17"), true);
  assert.equal(roleCanAccessPath("lot_admin", "/dashboard/super-admin"), false);
  assert.equal(roleCanAccessPath("staff", "/dashboard/parking-lot/17"), false);
  assert.equal(roleCanMutate("lot_admin", "POST", "/devices"), false);
  assert.equal(roleCanMutate("lot_admin", "POST", "/devices/monitoring"), false);
  assert.equal(roleCanMutate("lot_admin", "PUT", "/devices/7"), false);
  assert.equal(hasPermission("technical_admin", "iot-gateways", "read"), true);
  assert.equal(hasPermission("technical_admin", "iot-gateways", "create"), false);
  assert.equal(hasPermission("technical_admin", "iot-gateways", "update"), false);
  assert.equal(roleCanMutate("technical_admin", "POST", "/iot-gateways"), false);
  assert.equal(roleCanMutate("technical_admin", "PATCH", "/iot-gateways/7"), false);
  assert.equal(roleCanMutate("super_admin", "POST", "/iot-gateways"), true);
});

test("ANPR event reads are available only to operational roles with scoped assignments", () => {
  const path = "/cameras/anpr-events";
  assert.equal(roleCanAccessPath("super_admin", path), true);
  assert.equal(roleCanMutate("super_admin", "GET", path), true);
  for (const role of ["partner_admin", "lot_admin", "staff", "technical_admin"]) {
    assert.equal(roleCanAccessPath(role, path), true, `${role} should access scoped ANPR reads`);
    assert.equal(roleCanMutate(role, "GET", path), true, `${role} should read scoped ANPR events`);
    assert.equal(roleCanMutate(role, "POST", path), false, `${role} must not write ANPR events`);
  }
  assert.equal(roleCanAccessPath("partner_admin", "/cameras"), false);
  assert.equal(roleCanAccessPath("staff", path), true);
  assert.equal(roleCanAccessPath("unknown_role", path), false);
});

test("sensitive partner status and delete operations require super admin", () => {
  assert.equal(roleCanMutate("partner_admin", "PATCH", "/partners/12/status"), false);
  assert.equal(roleCanMutate("partner_admin", "DELETE", "/partners/12"), false);
  assert.equal(roleCanMutate("partner_admin", "POST", "/partners/12/cleanup"), false);
  assert.equal(roleCanMutate("lot_admin", "POST", "/parking-lots/4/cleanup"), false);
  assert.equal(roleCanAccessPath("super_admin", "/partners/12/cleanup-preview"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/parking-lots/4/cleanup-preview"), false);
  assert.equal(roleCanMutate("super_admin", "DELETE", "/partners/12"), true);
  assert.equal(roleCanMutate("super_admin", "POST", "/parking-lots/4/cleanup"), true);
});

test("Support/NOC is scoped, read-only by default, and never controls money or barriers", () => {
  assert.equal(requiredRoleScope("support_noc"), "site");
  assert.equal(hasPermission("support_noc", "devices", "read"), true);
  assert.equal(hasPermission("support_noc", "devices", "update"), false);
  assert.equal(roleCanAccessPath("support_noc", "/support-access"), true);
  assert.equal(roleCanAccessPath("support_noc", "/support-access/sla"), true);
  assert.equal(roleCanMutate("support_noc", "PUT", "/support-access/sla"), false);
  assert.equal(roleCanAccessPath("support_noc", "/local-core/operations"), true);
  assert.equal(roleCanMutate("support_noc", "GET", "/local-core/operations"), true);
  assert.equal(roleCanMutate("support_noc", "POST", "/local-core/operations"), false);
  assert.equal(roleCanMutate("support_noc", "GET", "/transactions"), true); // authorizeApi additionally requires an active, site-scoped grant.
  assert.equal(roleCanMutate("support_noc", "POST", "/transactions/12/refund"), false);
  assert.equal(roleCanMutate("support_noc", "POST", "/parking-gates/12/open"), false);
  assert.equal(roleCanMutate("support_noc", "PATCH", "/devices/12"), false);
});

test("province and lane assignments require exact configured matches", () => {
  assert.equal(provinceScopeMatches(["Hà Nội", "Đà Nẵng"], "Hà Nội"), true);
  assert.equal(provinceScopeMatches(["Hà Nội"], "Hồ Chí Minh"), false);
  assert.equal(laneScopeMatches(["14:entry:1", "14:exit:2"], "14:entry:1"), true);
  assert.equal(laneScopeMatches(["14:entry:1"], "14:entry:2"), false);
  assert.equal(laneScopeMatches(["14:entry:1"], "15:entry:1"), false);
});

test("customer roles can only reach their customer portal and mutate their own kind of records", () => {
  const portal = "/customer-portal";
  for (const role of ["individual_customer", "business_customer_admin"]) {
    assert.equal(roleCanAccessPath(role, `${portal}/me`), true);
    assert.equal(roleCanAccessPath(role, `${portal}/vehicles`), true);
    assert.equal(roleCanAccessPath(role, "/users"), false);
    assert.equal(roleCanAccessPath(role, "/transactions"), false);
    assert.equal(roleCanAccessPath(role, `${portal}/admin/links`), false);
    assert.equal(roleCanMutate(role, "GET", `${portal}/payments`), true);
  }
  assert.equal(roleCanMutate("individual_customer", "POST", `${portal}/vehicles`), true);
  assert.equal(roleCanMutate("individual_customer", "PATCH", `${portal}/vehicles/4`), true);
  assert.equal(roleCanMutate("individual_customer", "POST", `${portal}/business/vehicles`), false);
  assert.equal(roleCanMutate("individual_customer", "DELETE", `${portal}/payments/4`), false);
  assert.equal(roleCanMutate("business_customer_admin", "POST", `${portal}/business/vehicles`), true);
  assert.equal(roleCanMutate("business_customer_admin", "PATCH", `${portal}/business/vehicles/4`), true);
  assert.equal(roleCanMutate("business_customer_admin", "POST", `${portal}/vehicles`), false);
  assert.equal(roleCanMutate("business_customer_admin", "PATCH", `${portal}/vehicles/4`), false);
  assert.equal(roleCanMutate("super_admin", "POST", `${portal}/admin/links`), true);
  assert.equal(roleCanMutate("staff", "POST", `${portal}/admin/links`), false);
  assert.equal(roleCanAccessPath("super_admin", `${portal}/me`), false);
});

test("card & access management: admins manage, lane staff only verify and report, customers stay in their portal", () => {
  const event = "/cards/access/events/0b2f6f0e-7a55-4a7d-9d55-0c1b7f7e9a10/resolve";
  for (const role of ["super_admin", "partner_admin", "lot_admin"]) {
    assert.equal(roleCanAccessPath(role, "/cards"), true, `${role} reads the card list`);
    assert.equal(roleCanMutate(role, "POST", "/cards/issuances"), true, `${role} issues cards`);
    assert.equal(roleCanMutate(role, "POST", "/cards/12/lock"), true, `${role} locks cards`);
    assert.equal(roleCanMutate(role, "DELETE", "/cards/entitlements/3/cards/12"), true);
  }
  // Lane operators: look up, verify at the gate, resolve a review, report a lost card. Nothing else.
  assert.equal(roleCanAccessPath("staff", "/cards/12"), true);
  assert.equal(roleCanMutate("staff", "POST", "/cards/access/verify"), true);
  assert.equal(roleCanMutate("staff", "POST", event), true);
  assert.equal(roleCanMutate("staff", "POST", "/cards/12/report-lost"), true);
  for (const path of ["/cards/issuances", "/cards/batches", "/cards/distribution", "/cards/12/lock", "/cards/12/replace", "/cards/12/return", "/cards/12/destroy", "/cards/policies", "/cards/requests", "/cards/readers", "/cards/migration/run", "/cards/sync/1/generate"]) {
    assert.equal(roleCanMutate("staff", "POST", path), false, `staff cannot POST ${path}`);
  }
  assert.equal(roleCanMutate("staff", "PATCH", "/cards/12"), false);
  assert.equal(roleCanMutate("staff", "DELETE", "/cards/entitlements/3/cards/12"), false);
  // Technical admins: readers and sync status only.
  assert.equal(roleCanAccessPath("technical_admin", "/cards/readers"), true);
  assert.equal(roleCanMutate("technical_admin", "POST", "/cards/readers"), true);
  assert.equal(roleCanMutate("technical_admin", "PATCH", "/cards/readers/4"), true);
  assert.equal(roleCanMutate("technical_admin", "GET", "/cards/sync/status"), true);
  assert.equal(roleCanAccessPath("technical_admin", "/cards"), false);
  assert.equal(roleCanAccessPath("technical_admin", "/cards/12"), false);
  assert.equal(roleCanMutate("technical_admin", "POST", "/cards/issuances"), false);
  assert.equal(roleCanMutate("technical_admin", "POST", "/cards/sync/1/generate"), false);
  // Support/NOC and customers never reach the admin card API.
  for (const role of ["support_noc", "individual_customer", "business_customer_admin", "cashier", "unknown_role"]) {
    assert.equal(roleCanAccessPath(role, "/cards"), false, `${role} cannot read /cards`);
    assert.equal(roleCanMutate(role, "POST", "/cards/access/verify"), false, `${role} cannot verify at the gate`);
  }
  // Customers: own cards, requests and loss reports through the customer portal only.
  for (const role of ["individual_customer", "business_customer_admin"]) {
    assert.equal(roleCanAccessPath(role, "/customer-portal/cards"), true);
    assert.equal(roleCanMutate(role, "POST", "/customer-portal/cards/requests"), true);
    assert.equal(roleCanMutate(role, "POST", "/customer-portal/cards/requests/7/cancel"), true);
    assert.equal(roleCanMutate(role, "POST", "/customer-portal/cards/12/report-lost"), true);
    assert.equal(roleCanMutate(role, "POST", "/customer-portal/cards/12/replace"), false);
    assert.equal(roleCanMutate(role, "POST", "/customer-portal/cards/12/unlock"), false);
  }
});
