import { sql } from "drizzle-orm";
import {
  boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, serial, text, timestamp, uniqueIndex,
} from "drizzle-orm/pg-core";
import { partnersTable } from "./partners";
import { parkingLotsTable } from "./parking_lots";
import { customersTable } from "./customers";
import { vehiclesTable } from "./vehicles";
import { organizationsTable } from "./organizations";
import { staffTable } from "./staff";
import { ticketsTable } from "./tickets";
import { cardPassPoliciesTable } from "./card-pass-policies";
import { cashierShiftsTable } from "./cashier-shifts";
import { devicesTable } from "./devices";

/**
 * Card & Access Management (Thẻ & quyền ra vào) — spec: docs/specs/11-the-va-quyen-ra-vao/.
 *
 * Separation of concerns (spec TQ-01):
 *   physical card (cards) ≠ stock location (card_warehouses) ≠ issuance (card_issuances)
 *   ≠ time-bound assignment (card_assignments) ≠ right to park (parking_entitlements)
 *   ≠ access decision (card_access_events / card_access_decisions).
 * A card never grants parking by itself. Every table here is additive so `drizzle-kit push`
 * applies it on start without prompts. User references are plain integers (like the rest of
 * the schema) so deleting an account never blocks on card history.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true });
const created = () => ts("created_at").notNull().defaultNow();
const updated = () => ts("updated_at").notNull().defaultNow();
const money = (name: string) => numeric(name, { precision: 12, scale: 2 });

export const CARD_STATUSES = ["IN_STOCK", "RESERVED", "ISSUED", "ACTIVE", "SUSPENDED", "LOST", "DAMAGED", "RETURNED", "REPLACED", "DESTROYED"] as const;
export const CARD_TARGET_TYPES = ["CUSTOMER", "RESIDENT", "EMPLOYEE", "VISITOR", "VEHICLE", "BUSINESS", "STAFF"] as const;
export const ENTITLEMENT_TYPES = ["SINGLE_USE", "MONTHLY_PASS", "QUARTERLY_PASS", "YEARLY_PASS", "RESIDENT", "EMPLOYEE", "CORPORATE", "VIP", "VISITOR", "FREE", "CONTRACT"] as const;
export const ACCESS_DECISIONS = ["GRANTED", "DENIED", "PENDING_REVIEW", "MANUAL_OVERRIDE"] as const;

const inList = (column: unknown, values: readonly string[]) =>
  sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(", "))})`;

/** Exactly one subject column is set and it matches target_type (spec TQ-21). */
const subjectCheck = (table: { targetType: unknown; customerId: unknown; vehicleId: unknown; organizationId: unknown; staffId: unknown }) => sql`
  num_nonnulls(${table.customerId}, ${table.vehicleId}, ${table.organizationId}, ${table.staffId}) = 1 and (
    (${table.targetType} in ('CUSTOMER', 'RESIDENT', 'EMPLOYEE', 'VISITOR') and ${table.customerId} is not null) or
    (${table.targetType} = 'VEHICLE' and ${table.vehicleId} is not null) or
    (${table.targetType} = 'BUSINESS' and ${table.organizationId} is not null) or
    (${table.targetType} = 'STAFF' and ${table.staffId} is not null)
  )`;

// ───────────────────────────── 1. Card Master ─────────────────────────────

export const cardTypesTable = pgTable("card_types", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  defaultTargetType: text("default_target_type").notNull().default("CUSTOMER"),
  status: text("status").notNull().default("active"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("card_types_code_unique").on(table.code),
  check("card_types_status_check", inList(table.status, ["active", "inactive"])),
  check("card_types_target_check", inList(table.defaultTargetType, CARD_TARGET_TYPES)),
]);

export const cardTechnologiesTable = pgTable("card_technologies", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  credentialKind: text("credential_kind").notNull().default("RFID"),
  description: text("description"),
  status: text("status").notNull().default("active"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("card_technologies_code_unique").on(table.code),
  check("card_technologies_kind_check", inList(table.credentialKind, ["RFID", "NFC", "QR", "UHF"])),
  check("card_technologies_status_check", inList(table.status, ["active", "inactive"])),
]);

export const cardFormatsTable = pgTable("card_formats", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  technologyId: integer("technology_id").references(() => cardTechnologiesTable.id, { onDelete: "restrict" }),
  uidPattern: text("uid_pattern").notNull().default("^[0-9A-Z]{4,32}$"),
  serialPattern: text("serial_pattern"),
  example: text("example"),
  status: text("status").notNull().default("active"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("card_formats_code_unique").on(table.code),
  check("card_formats_status_check", inList(table.status, ["active", "inactive"])),
]);

export const cardProvidersTable = pgTable("card_providers", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  contactName: text("contact_name"),
  contactPhone: text("contact_phone"),
  contactEmail: text("contact_email"),
  taxCode: text("tax_code"),
  address: text("address"),
  status: text("status").notNull().default("active"),
  notes: text("notes"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("card_providers_code_unique").on(table.code),
  check("card_providers_status_check", inList(table.status, ["active", "inactive"])),
]);

export const cardProductsTable = pgTable("card_products", {
  id: serial("id").primaryKey(),
  productCode: text("product_code").notNull(),
  name: text("name").notNull(),
  cardTypeId: integer("card_type_id").notNull().references(() => cardTypesTable.id, { onDelete: "restrict" }),
  technologyId: integer("technology_id").notNull().references(() => cardTechnologiesTable.id, { onDelete: "restrict" }),
  formatId: integer("format_id").references(() => cardFormatsTable.id, { onDelete: "restrict" }),
  providerId: integer("provider_id").references(() => cardProvidersTable.id, { onDelete: "restrict" }),
  unitCost: money("unit_cost"),
  description: text("description"),
  status: text("status").notNull().default("active"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("card_products_code_unique").on(table.productCode),
  check("card_products_status_check", inList(table.status, ["active", "inactive"])),
]);

/** Issuance/usage policy. Effective rule = SITE > PARTNER > GLOBAL; a card-type policy beats a generic one at the same scope. */
export const cardPoliciesTable = pgTable("card_policies", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  scopeType: text("scope_type").notNull().default("GLOBAL"),
  partnerId: integer("partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  cardTypeId: integer("card_type_id").references(() => cardTypesTable.id, { onDelete: "restrict" }),
  status: text("status").notNull().default("active"),
  version: integer("version").notNull().default(1),
  description: text("description"),
  createdBy: integer("created_by"),
  updatedBy: integer("updated_by"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("card_policies_code_unique").on(table.code),
  check("card_policies_scope_check", sql`(
    (${table.scopeType} = 'GLOBAL' and ${table.partnerId} is null and ${table.lotId} is null) or
    (${table.scopeType} = 'PARTNER' and ${table.partnerId} is not null and ${table.lotId} is null) or
    (${table.scopeType} = 'SITE' and ${table.lotId} is not null)
  )`),
  check("card_policies_status_check", inList(table.status, ["active", "inactive"])),
]);

export const CARD_POLICY_RULE_TYPES = [
  "ALLOW_SHARED_CARD", "MAX_ACTIVE_ASSIGNMENTS", "MAX_CARDS_PER_HOLDER", "REQUIRE_ISSUANCE_APPROVAL",
  "REQUIRE_PLATE_MATCH", "DENY_ON_PLATE_MISMATCH", "OFFLINE_GRACE_HOURS", "MAX_CONCURRENT_SESSIONS",
  "ALLOWED_TARGET_TYPES", "REQUIRE_DEPOSIT",
] as const;

export const cardPolicyRulesTable = pgTable("card_policy_rules", {
  id: serial("id").primaryKey(),
  policyId: integer("policy_id").notNull().references(() => cardPoliciesTable.id, { onDelete: "cascade" }),
  ruleType: text("rule_type").notNull(),
  ruleValue: text("rule_value").notNull(),
  notes: text("notes"),
  createdAt: created(),
}, (table) => [
  uniqueIndex("card_policy_rules_unique").on(table.policyId, table.ruleType),
  check("card_policy_rules_type_check", inList(table.ruleType, CARD_POLICY_RULE_TYPES)),
]);

// ───────────────────────────── 2. Card Inventory ─────────────────────────────

/** card_inventory_locations: platform → partner → site warehouses. */
export const cardWarehousesTable = pgTable("card_warehouses", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  locationType: text("location_type").notNull(),
  partnerId: integer("partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  address: text("address"),
  status: text("status").notNull().default("active"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("card_warehouses_code_unique").on(table.code),
  uniqueIndex("card_warehouses_partner_unique").on(table.partnerId).where(sql`${table.locationType} = 'PARTNER'`),
  uniqueIndex("card_warehouses_lot_unique").on(table.lotId).where(sql`${table.locationType} = 'SITE'`),
  check("card_warehouses_type_check", sql`(
    (${table.locationType} = 'PLATFORM' and ${table.partnerId} is null and ${table.lotId} is null) or
    (${table.locationType} = 'PARTNER' and ${table.partnerId} is not null and ${table.lotId} is null) or
    (${table.locationType} = 'SITE' and ${table.lotId} is not null)
  )`),
  check("card_warehouses_status_check", inList(table.status, ["active", "inactive"])),
]);

export const cardBatchesTable = pgTable("card_batches", {
  id: serial("id").primaryKey(),
  batchCode: text("batch_code").notNull(),
  providerId: integer("provider_id").references(() => cardProvidersTable.id, { onDelete: "restrict" }),
  productId: integer("product_id").notNull().references(() => cardProductsTable.id, { onDelete: "restrict" }),
  warehouseId: integer("warehouse_id").notNull().references(() => cardWarehousesTable.id, { onDelete: "restrict" }),
  quantity: integer("quantity").notNull(),
  receivedQuantity: integer("received_quantity").notNull().default(0),
  receivedDate: date("received_date", { mode: "string" }),
  status: text("status").notNull().default("RECEIVED"),
  notes: text("notes"),
  createdBy: integer("created_by"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("card_batches_code_unique").on(table.batchCode),
  check("card_batches_status_check", inList(table.status, ["RECEIVING", "RECEIVED", "CLOSED", "CANCELLED"])),
  check("card_batches_quantity_check", sql`${table.quantity} > 0 and ${table.receivedQuantity} >= 0`),
]);

/** One physical credential. Never deleted (TQ-12); the UID is never re-used for another card (TQ-11). */
export const cardsTable = pgTable("cards", {
  id: serial("id").primaryKey(),
  cardCode: text("card_code").notNull(),
  uidNamespace: text("uid_namespace").notNull().default("GLOBAL"),
  cardUid: text("card_uid").notNull(),
  uidFingerprint: text("uid_fingerprint").notNull(),
  cardSerial: text("card_serial"),
  productId: integer("product_id").notNull().references(() => cardProductsTable.id, { onDelete: "restrict" }),
  batchId: integer("batch_id").references(() => cardBatchesTable.id, { onDelete: "restrict" }),
  issuerPartnerId: integer("issuer_partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  currentWarehouseId: integer("current_warehouse_id").notNull().references(() => cardWarehousesTable.id, { onDelete: "restrict" }),
  status: text("status").notNull().default("IN_STOCK"),
  statusBeforeSuspend: text("status_before_suspend"),
  statusReason: text("status_reason"),
  issuedAt: ts("issued_at"),
  activatedAt: ts("activated_at"),
  lastUsedAt: ts("last_used_at"),
  legacyCardPassCardId: integer("legacy_card_pass_card_id"),
  notes: text("notes"),
  createdBy: integer("created_by"),
  updatedBy: integer("updated_by"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("cards_code_unique").on(table.cardCode),
  uniqueIndex("cards_uid_unique").on(table.uidNamespace, table.cardUid),
  uniqueIndex("cards_serial_unique").on(table.cardSerial).where(sql`${table.cardSerial} is not null`),
  index("cards_fingerprint_idx").on(table.uidFingerprint),
  index("cards_warehouse_status_idx").on(table.currentWarehouseId, table.status),
  index("cards_status_idx").on(table.status),
  index("cards_product_idx").on(table.productId),
  check("cards_status_check", inList(table.status, CARD_STATUSES)),
]);

export const cardStockTransactionsTable = pgTable("card_stock_transactions", {
  id: serial("id").primaryKey(),
  cardId: integer("card_id").notNull().references(() => cardsTable.id, { onDelete: "restrict" }),
  transactionType: text("transaction_type").notNull(),
  fromWarehouseId: integer("from_warehouse_id").references(() => cardWarehousesTable.id, { onDelete: "restrict" }),
  toWarehouseId: integer("to_warehouse_id").references(() => cardWarehousesTable.id, { onDelete: "restrict" }),
  referenceType: text("reference_type"),
  referenceId: integer("reference_id"),
  referenceCode: text("reference_code"),
  note: text("note"),
  createdBy: integer("created_by"),
  createdAt: created(),
}, (table) => [
  index("card_stock_txn_card_idx").on(table.cardId, table.createdAt),
  index("card_stock_txn_to_idx").on(table.toWarehouseId, table.createdAt),
  index("card_stock_txn_from_idx").on(table.fromWarehouseId, table.createdAt),
  check("card_stock_txn_type_check", inList(table.transactionType, [
    "RECEIVE", "TRANSFER_OUT", "TRANSFER_IN", "RESERVE", "RELEASE", "ISSUE", "RETURN", "ADJUST", "WRITE_OFF", "DESTROY", "STOCKTAKE", "MIGRATION",
  ])),
]);

// ───────────────────────────── 3. Card Distribution ─────────────────────────────

/** Covers allocation requests (from the receiving level) and distribution orders (pushed by the supplier). */
export const cardDistributionOrdersTable = pgTable("card_distribution_orders", {
  id: serial("id").primaryKey(),
  orderCode: text("order_code").notNull(),
  orderType: text("order_type").notNull().default("DISTRIBUTION"),
  // Explicit FK name: the generated one is longer than PostgreSQL's 63-character limit.
  fromWarehouseId: integer("from_warehouse_id").notNull(),
  toWarehouseId: integer("to_warehouse_id").notNull().references(() => cardWarehousesTable.id, { onDelete: "restrict" }),
  productId: integer("product_id").references(() => cardProductsTable.id, { onDelete: "restrict" }),
  requestedQuantity: integer("requested_quantity").notNull(),
  shippedQuantity: integer("shipped_quantity").notNull().default(0),
  receivedQuantity: integer("received_quantity").notNull().default(0),
  status: text("status").notNull().default("DRAFT"),
  requestedBy: integer("requested_by"),
  approvedBy: integer("approved_by"),
  approvedAt: ts("approved_at"),
  shippedBy: integer("shipped_by"),
  shippedAt: ts("shipped_at"),
  deliveryDate: date("delivery_date", { mode: "string" }),
  receivedBy: integer("received_by"),
  receivedAt: ts("received_at"),
  completedAt: ts("completed_at"),
  discrepancyNote: text("discrepancy_note"),
  rejectionReason: text("rejection_reason"),
  notes: text("notes"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  foreignKey({ name: "card_distribution_orders_from_wh_fk", columns: [table.fromWarehouseId], foreignColumns: [cardWarehousesTable.id] }).onDelete("restrict"),
  uniqueIndex("card_distribution_orders_code_unique").on(table.orderCode),
  index("card_distribution_orders_to_idx").on(table.toWarehouseId, table.status),
  index("card_distribution_orders_from_idx").on(table.fromWarehouseId, table.status),
  check("card_distribution_orders_type_check", inList(table.orderType, ["ALLOCATION_REQUEST", "DISTRIBUTION"])),
  check("card_distribution_orders_status_check", inList(table.status, ["DRAFT", "SUBMITTED", "APPROVED", "IN_TRANSIT", "RECEIVED", "COMPLETED", "REJECTED", "CANCELLED"])),
  check("card_distribution_orders_qty_check", sql`${table.requestedQuantity} > 0 and ${table.fromWarehouseId} <> ${table.toWarehouseId}`),
]);

export const cardDistributionItemsTable = pgTable("card_distribution_items", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => cardDistributionOrdersTable.id, { onDelete: "cascade" }),
  cardId: integer("card_id").notNull().references(() => cardsTable.id, { onDelete: "restrict" }),
  itemStatus: text("item_status").notNull().default("PICKED"),
  receivedNote: text("received_note"),
  createdAt: created(),
}, (table) => [
  uniqueIndex("card_distribution_items_unique").on(table.orderId, table.cardId),
  index("card_distribution_items_card_idx").on(table.cardId),
  check("card_distribution_items_status_check", inList(table.itemStatus, ["PICKED", "RECEIVED", "MISSING", "DAMAGED"])),
]);

// ───────────────────────────── 4. Card Issuance ─────────────────────────────

export const cardIssuanceRequestsTable = pgTable("card_issuance_requests", {
  id: serial("id").primaryKey(),
  requestCode: text("request_code").notNull(),
  requestType: text("request_type").notNull().default("NEW"),
  requesterType: text("requester_type").notNull().default("SITE"),
  requesterUserId: integer("requester_user_id"),
  source: text("source").notNull().default("PORTAL_STAFF"),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  targetType: text("target_type").notNull(),
  customerId: integer("customer_id").references(() => customersTable.id, { onDelete: "restrict" }),
  vehicleId: integer("vehicle_id").references(() => vehiclesTable.id, { onDelete: "restrict" }),
  organizationId: integer("organization_id").references(() => organizationsTable.id, { onDelete: "restrict" }),
  staffId: integer("staff_id").references(() => staffTable.id, { onDelete: "restrict" }),
  holderName: text("holder_name"),
  holderPhone: text("holder_phone"),
  plateNumber: text("plate_number"),
  vehicleType: text("vehicle_type"),
  apartmentCode: text("apartment_code"),
  employeeCode: text("employee_code"),
  cardTypeId: integer("card_type_id").references(() => cardTypesTable.id, { onDelete: "restrict" }),
  productId: integer("product_id").references(() => cardProductsTable.id, { onDelete: "restrict" }),
  quantity: integer("quantity").notNull().default(1),
  fulfilledQuantity: integer("fulfilled_quantity").notNull().default(0),
  entitlementType: text("entitlement_type"),
  ticketId: integer("ticket_id").references(() => ticketsTable.id, { onDelete: "restrict" }),
  validFrom: date("valid_from", { mode: "string" }),
  validTo: date("valid_to", { mode: "string" }),
  proposedFee: money("proposed_fee"),
  proposedDeposit: money("proposed_deposit"),
  replacesCardId: integer("replaces_card_id").references(() => cardsTable.id, { onDelete: "restrict" }),
  status: text("status").notNull().default("SUBMITTED"),
  decisionNote: text("decision_note"),
  decidedBy: integer("decided_by"),
  decidedAt: ts("decided_at"),
  fulfilledAt: ts("fulfilled_at"),
  notes: text("notes"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("card_issuance_requests_code_unique").on(table.requestCode),
  index("card_issuance_requests_lot_status_idx").on(table.lotId, table.status),
  check("card_issuance_requests_type_check", inList(table.requestType, ["NEW", "ADDITIONAL", "REPLACEMENT"])),
  check("card_issuance_requests_status_check", inList(table.status, ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "FULFILLED", "CANCELLED"])),
  check("card_issuance_requests_target_check", inList(table.targetType, CARD_TARGET_TYPES)),
  check("card_issuance_requests_source_check", inList(table.source, ["PORTAL_STAFF", "CUSTOMER_PORTAL", "BUSINESS_PORTAL", "MIGRATION"])),
  check("card_issuance_requests_qty_check", sql`${table.quantity} between 1 and 500 and ${table.fulfilledQuantity} >= 0`),
]);

export const cardIssuanceApprovalsTable = pgTable("card_issuance_approvals", {
  id: serial("id").primaryKey(),
  requestId: integer("request_id").notNull().references(() => cardIssuanceRequestsTable.id, { onDelete: "cascade" }),
  approverId: integer("approver_id"),
  approverRole: text("approver_role"),
  decision: text("decision").notNull(),
  note: text("note"),
  decidedAt: created(),
}, (table) => [
  index("card_issuance_approvals_request_idx").on(table.requestId),
  check("card_issuance_approvals_decision_check", inList(table.decision, ["APPROVED", "REJECTED", "RETURNED", "CANCELLED"])),
]);

/** One row per physical card handed out (card_issuances + card_issuance_items of the logical design). */
export const cardIssuancesTable = pgTable("card_issuances", {
  id: serial("id").primaryKey(),
  issuanceCode: text("issuance_code").notNull(),
  requestId: integer("request_id").references(() => cardIssuanceRequestsTable.id, { onDelete: "restrict" }),
  cardId: integer("card_id").notNull().references(() => cardsTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  issueType: text("issue_type").notNull().default("NEW"),
  issuerUserId: integer("issuer_user_id"),
  targetType: text("target_type").notNull(),
  customerId: integer("customer_id").references(() => customersTable.id, { onDelete: "restrict" }),
  vehicleId: integer("vehicle_id").references(() => vehiclesTable.id, { onDelete: "restrict" }),
  organizationId: integer("organization_id").references(() => organizationsTable.id, { onDelete: "restrict" }),
  staffId: integer("staff_id").references(() => staffTable.id, { onDelete: "restrict" }),
  feeAmount: money("fee_amount").notNull().default("0"),
  depositAmount: money("deposit_amount").notNull().default("0"),
  assignmentId: integer("assignment_id"),
  entitlementId: integer("entitlement_id"),
  status: text("status").notNull().default("ISSUED"),
  notes: text("notes"),
  issuedAt: created(),
}, (table) => [
  uniqueIndex("card_issuances_code_unique").on(table.issuanceCode),
  index("card_issuances_card_idx").on(table.cardId),
  index("card_issuances_lot_idx").on(table.lotId, table.issuedAt),
  check("card_issuances_subject_check", subjectCheck(table)),
  check("card_issuances_type_check", inList(table.issueType, ["NEW", "ADDITIONAL", "REPLACEMENT"])),
  check("card_issuances_status_check", inList(table.status, ["ISSUED", "VOIDED"])),
]);

// ───────────────────────────── 5. Card Assignment ─────────────────────────────

/** Time-bound card ↔ subject relation. Rows are closed, never overwritten (TQ-22). */
export const cardAssignmentsTable = pgTable("card_assignments", {
  id: serial("id").primaryKey(),
  cardId: integer("card_id").notNull().references(() => cardsTable.id, { onDelete: "restrict" }),
  issuanceId: integer("issuance_id").references(() => cardIssuancesTable.id, { onDelete: "restrict" }),
  targetType: text("target_type").notNull(),
  customerId: integer("customer_id").references(() => customersTable.id, { onDelete: "restrict" }),
  vehicleId: integer("vehicle_id").references(() => vehiclesTable.id, { onDelete: "restrict" }),
  organizationId: integer("organization_id").references(() => organizationsTable.id, { onDelete: "restrict" }),
  staffId: integer("staff_id").references(() => staffTable.id, { onDelete: "restrict" }),
  employerOrganizationId: integer("employer_organization_id").references(() => organizationsTable.id, { onDelete: "restrict" }),
  apartmentCode: text("apartment_code"),
  employeeCode: text("employee_code"),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  zone: text("zone"),
  assignmentType: text("assignment_type").notNull().default("PRIMARY"),
  validFrom: ts("valid_from").notNull().defaultNow(),
  validTo: ts("valid_to"),
  status: text("status").notNull().default("ACTIVE"),
  maxVehicles: integer("max_vehicles"),
  maxConcurrent: integer("max_concurrent"),
  assignedBy: integer("assigned_by"),
  assignedAt: created(),
  revokedBy: integer("revoked_by"),
  revokedAt: ts("revoked_at"),
  revokedReason: text("revoked_reason"),
  notes: text("notes"),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("card_assignments_one_primary_active").on(table.cardId)
    .where(sql`${table.status} in ('ACTIVE', 'PENDING') and ${table.assignmentType} = 'PRIMARY'`),
  index("card_assignments_card_idx").on(table.cardId, table.status),
  index("card_assignments_customer_idx").on(table.customerId),
  index("card_assignments_vehicle_idx").on(table.vehicleId),
  index("card_assignments_org_idx").on(table.organizationId),
  index("card_assignments_lot_idx").on(table.lotId, table.status),
  check("card_assignments_subject_check", subjectCheck(table)),
  check("card_assignments_type_check", inList(table.assignmentType, ["PRIMARY", "SECONDARY", "TEMPORARY"])),
  check("card_assignments_status_check", inList(table.status, ["PENDING", "ACTIVE", "EXPIRED", "REVOKED"])),
  check("card_assignments_dates_check", sql`${table.validTo} is null or ${table.validTo} > ${table.validFrom}`),
]);

// ───────────────────────────── 6. Access & Entitlement ─────────────────────────────

export const accessProfilesTable = pgTable("access_profiles", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  scopeType: text("scope_type").notNull().default("SITE"),
  partnerId: integer("partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  description: text("description"),
  status: text("status").notNull().default("active"),
  version: integer("version").notNull().default(1),
  createdBy: integer("created_by"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("access_profiles_code_unique").on(table.code),
  check("access_profiles_scope_check", sql`(
    (${table.scopeType} = 'GLOBAL' and ${table.partnerId} is null and ${table.lotId} is null) or
    (${table.scopeType} = 'PARTNER' and ${table.partnerId} is not null and ${table.lotId} is null) or
    (${table.scopeType} = 'SITE' and ${table.lotId} is not null)
  )`),
  check("access_profiles_status_check", inList(table.status, ["active", "inactive"])),
]);

/** access_rules of the logical design: allow-lists per lane/zone/direction/vehicle type/schedule. */
export const accessProfileRulesTable = pgTable("access_profile_rules", {
  id: serial("id").primaryKey(),
  profileId: integer("profile_id").notNull().references(() => accessProfilesTable.id, { onDelete: "cascade" }),
  ruleType: text("rule_type").notNull(),
  ruleValue: text("rule_value").notNull(),
  createdAt: created(),
}, (table) => [
  index("access_profile_rules_profile_idx").on(table.profileId),
  check("access_profile_rules_type_check", inList(table.ruleType, ["LANE", "DENY_LANE", "ZONE", "DIRECTION", "VEHICLE_TYPE", "SCHEDULE"])),
]);

export const parkingEntitlementsTable = pgTable("parking_entitlements", {
  id: serial("id").primaryKey(),
  entitlementCode: text("entitlement_code").notNull(),
  entitlementType: text("entitlement_type").notNull(),
  targetType: text("target_type").notNull(),
  customerId: integer("customer_id").references(() => customersTable.id, { onDelete: "restrict" }),
  vehicleId: integer("vehicle_id").references(() => vehiclesTable.id, { onDelete: "restrict" }),
  organizationId: integer("organization_id").references(() => organizationsTable.id, { onDelete: "restrict" }),
  staffId: integer("staff_id").references(() => staffTable.id, { onDelete: "restrict" }),
  holderName: text("holder_name"),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  accessProfileId: integer("access_profile_id").references(() => accessProfilesTable.id, { onDelete: "restrict" }),
  /** Monthly/quarterly/yearly passes reuse the existing pass (tickets) as the source of validity (TQ-31). */
  ticketId: integer("ticket_id").references(() => ticketsTable.id, { onDelete: "restrict" }),
  cardPassPolicyId: integer("card_pass_policy_id"),
  validFrom: ts("valid_from").notNull(),
  validTo: ts("valid_to"),
  status: text("status").notNull().default("ACTIVE"),
  coversParkingFee: boolean("covers_parking_fee").notNull().default(true),
  maxVehicles: integer("max_vehicles").notNull().default(1),
  maxConcurrent: integer("max_concurrent").notNull().default(1),
  maxUses: integer("max_uses"),
  usedCount: integer("used_count").notNull().default(0),
  requirePlateMatch: boolean("require_plate_match").notNull().default(false),
  zone: text("zone"),
  statusReason: text("status_reason"),
  notes: text("notes"),
  createdBy: integer("created_by"),
  updatedBy: integer("updated_by"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  foreignKey({ name: "parking_entitlements_pass_policy_fk", columns: [table.cardPassPolicyId], foreignColumns: [cardPassPoliciesTable.id] }).onDelete("restrict"),
  uniqueIndex("parking_entitlements_code_unique").on(table.entitlementCode),
  uniqueIndex("parking_entitlements_ticket_unique").on(table.ticketId).where(sql`${table.ticketId} is not null`),
  index("parking_entitlements_lot_status_idx").on(table.lotId, table.status),
  index("parking_entitlements_customer_idx").on(table.customerId),
  index("parking_entitlements_vehicle_idx").on(table.vehicleId),
  index("parking_entitlements_org_idx").on(table.organizationId),
  check("parking_entitlements_subject_check", subjectCheck(table)),
  check("parking_entitlements_type_check", inList(table.entitlementType, ENTITLEMENT_TYPES)),
  check("parking_entitlements_status_check", inList(table.status, ["PENDING", "ACTIVE", "SUSPENDED", "EXPIRED", "REVOKED"])),
  check("parking_entitlements_limits_check", sql`${table.maxVehicles} >= 1 and ${table.maxConcurrent} >= 1 and (${table.maxUses} is null or ${table.maxUses} >= 1) and ${table.usedCount} >= 0`),
  check("parking_entitlements_dates_check", sql`${table.validTo} is null or ${table.validTo} > ${table.validFrom}`),
]);

export const entitlementSitesTable = pgTable("entitlement_sites", {
  id: serial("id").primaryKey(),
  entitlementId: integer("entitlement_id").notNull().references(() => parkingEntitlementsTable.id, { onDelete: "cascade" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  createdAt: created(),
}, (table) => [uniqueIndex("entitlement_sites_unique").on(table.entitlementId, table.lotId)]);

export const entitlementVehiclesTable = pgTable("entitlement_vehicles", {
  id: serial("id").primaryKey(),
  entitlementId: integer("entitlement_id").notNull().references(() => parkingEntitlementsTable.id, { onDelete: "cascade" }),
  vehicleId: integer("vehicle_id").references(() => vehiclesTable.id, { onDelete: "restrict" }),
  plateNumber: text("plate_number").notNull(),
  vehicleType: text("vehicle_type"),
  status: text("status").notNull().default("ACTIVE"),
  addedBy: integer("added_by"),
  addedAt: created(),
  removedAt: ts("removed_at"),
}, (table) => [
  uniqueIndex("entitlement_vehicles_active_unique").on(table.entitlementId, table.plateNumber).where(sql`${table.status} = 'ACTIVE'`),
  index("entitlement_vehicles_plate_idx").on(table.plateNumber, table.status),
  check("entitlement_vehicles_status_check", inList(table.status, ["ACTIVE", "REMOVED"])),
]);

export const entitlementCardsTable = pgTable("entitlement_cards", {
  id: serial("id").primaryKey(),
  entitlementId: integer("entitlement_id").notNull().references(() => parkingEntitlementsTable.id, { onDelete: "cascade" }),
  cardId: integer("card_id").notNull().references(() => cardsTable.id, { onDelete: "restrict" }),
  status: text("status").notNull().default("ACTIVE"),
  linkedBy: integer("linked_by"),
  linkedAt: created(),
  unlinkedAt: ts("unlinked_at"),
}, (table) => [
  uniqueIndex("entitlement_cards_active_unique").on(table.entitlementId, table.cardId).where(sql`${table.status} = 'ACTIVE'`),
  index("entitlement_cards_card_idx").on(table.cardId, table.status),
  check("entitlement_cards_status_check", inList(table.status, ["ACTIVE", "REMOVED"])),
]);

export const entitlementSchedulesTable = pgTable("entitlement_schedules", {
  id: serial("id").primaryKey(),
  entitlementId: integer("entitlement_id").notNull().references(() => parkingEntitlementsTable.id, { onDelete: "cascade" }),
  /** ISO weekdays, 1 = Monday … 7 = Sunday, comma separated. */
  daysOfWeek: text("days_of_week").notNull().default("1,2,3,4,5,6,7"),
  startTime: text("start_time").notNull().default("00:00"),
  endTime: text("end_time").notNull().default("23:59"),
  createdAt: created(),
}, (table) => [
  index("entitlement_schedules_ent_idx").on(table.entitlementId),
  check("entitlement_schedules_time_check", sql`${table.startTime} ~ '^[0-2][0-9]:[0-5][0-9]$' and ${table.endTime} ~ '^[0-2][0-9]:[0-5][0-9]$'`),
]);

export const entitlementHistoryTable = pgTable("entitlement_history", {
  id: serial("id").primaryKey(),
  entitlementId: integer("entitlement_id").notNull().references(() => parkingEntitlementsTable.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  fromStatus: text("from_status"),
  toStatus: text("to_status"),
  details: jsonb("details").$type<Record<string, unknown>>(),
  reason: text("reason"),
  actorUserId: integer("actor_user_id"),
  createdAt: created(),
}, (table) => [index("entitlement_history_ent_idx").on(table.entitlementId, table.createdAt)]);

export const entitlementUsageTable = pgTable("entitlement_usage", {
  id: serial("id").primaryKey(),
  entitlementId: integer("entitlement_id").notNull().references(() => parkingEntitlementsTable.id, { onDelete: "cascade" }),
  accessEventId: text("access_event_id"),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  direction: text("direction").notNull(),
  plateNumber: text("plate_number"),
  cardId: integer("card_id").references(() => cardsTable.id, { onDelete: "restrict" }),
  usedAt: created(),
}, (table) => [
  index("entitlement_usage_ent_idx").on(table.entitlementId, table.usedAt),
  uniqueIndex("entitlement_usage_event_unique").on(table.entitlementId, table.accessEventId).where(sql`${table.accessEventId} is not null`),
  check("entitlement_usage_direction_check", inList(table.direction, ["ENTRY", "EXIT"])),
]);

// ───────────────────────────── 7. Card Lifecycle ─────────────────────────────

export const cardStatusHistoriesTable = pgTable("card_status_histories", {
  id: serial("id").primaryKey(),
  cardId: integer("card_id").notNull().references(() => cardsTable.id, { onDelete: "restrict" }),
  fromStatus: text("from_status"),
  toStatus: text("to_status").notNull(),
  reason: text("reason"),
  referenceType: text("reference_type"),
  referenceCode: text("reference_code"),
  actorUserId: integer("actor_user_id"),
  createdAt: created(),
}, (table) => [index("card_status_histories_card_idx").on(table.cardId, table.createdAt)]);

/** card_loss_reports + card_damage_reports of the logical design. */
export const cardIncidentReportsTable = pgTable("card_incident_reports", {
  id: serial("id").primaryKey(),
  reportCode: text("report_code").notNull(),
  cardId: integer("card_id").notNull().references(() => cardsTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  reportType: text("report_type").notNull(),
  reportedByType: text("reported_by_type").notNull().default("STAFF"),
  reportedByUserId: integer("reported_by_user_id"),
  description: text("description").notNull(),
  status: text("status").notNull().default("OPEN"),
  resolvedBy: integer("resolved_by"),
  resolvedAt: ts("resolved_at"),
  resolutionNote: text("resolution_note"),
  replacementId: integer("replacement_id"),
  createdAt: created(),
}, (table) => [
  uniqueIndex("card_incident_reports_code_unique").on(table.reportCode),
  index("card_incident_reports_card_idx").on(table.cardId),
  index("card_incident_reports_status_idx").on(table.status, table.createdAt),
  check("card_incident_reports_type_check", inList(table.reportType, ["LOST", "DAMAGED", "STOLEN"])),
  check("card_incident_reports_by_check", inList(table.reportedByType, ["STAFF", "OPERATOR", "CUSTOMER", "BUSINESS", "SYSTEM"])),
  check("card_incident_reports_status_check", inList(table.status, ["OPEN", "CONFIRMED", "REJECTED", "RESOLVED"])),
]);

export const cardReplacementsTable = pgTable("card_replacements", {
  id: serial("id").primaryKey(),
  replacementCode: text("replacement_code").notNull(),
  oldCardId: integer("old_card_id").notNull().references(() => cardsTable.id, { onDelete: "restrict" }),
  newCardId: integer("new_card_id").notNull().references(() => cardsTable.id, { onDelete: "restrict" }),
  reasonType: text("reason_type").notNull(),
  requestId: integer("request_id").references(() => cardIssuanceRequestsTable.id, { onDelete: "restrict" }),
  oldAssignmentId: integer("old_assignment_id").references(() => cardAssignmentsTable.id, { onDelete: "restrict" }),
  newAssignmentId: integer("new_assignment_id").references(() => cardAssignmentsTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  feeAmount: money("fee_amount").notNull().default("0"),
  entitlementsMoved: integer("entitlements_moved").notNull().default(0),
  performedBy: integer("performed_by"),
  performedAt: created(),
  notes: text("notes"),
}, (table) => [
  uniqueIndex("card_replacements_code_unique").on(table.replacementCode),
  index("card_replacements_old_idx").on(table.oldCardId),
  index("card_replacements_new_idx").on(table.newCardId),
  check("card_replacements_reason_check", inList(table.reasonType, ["LOST", "DAMAGED", "STOLEN", "UPGRADE", "OTHER"])),
  check("card_replacements_cards_check", sql`${table.oldCardId} <> ${table.newCardId}`),
]);

export const cardReturnsTable = pgTable("card_returns", {
  id: serial("id").primaryKey(),
  returnCode: text("return_code").notNull(),
  cardId: integer("card_id").notNull().references(() => cardsTable.id, { onDelete: "restrict" }),
  assignmentId: integer("assignment_id").references(() => cardAssignmentsTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  returnReason: text("return_reason").notNull(),
  cardCondition: text("card_condition").notNull().default("GOOD"),
  depositAction: text("deposit_action").notNull().default("NONE"),
  depositAmount: money("deposit_amount").notNull().default("0"),
  restocked: boolean("restocked").notNull().default(false),
  receivedBy: integer("received_by"),
  receivedAt: created(),
  notes: text("notes"),
}, (table) => [
  uniqueIndex("card_returns_code_unique").on(table.returnCode),
  index("card_returns_card_idx").on(table.cardId),
  check("card_returns_reason_check", inList(table.returnReason, ["END_OF_SERVICE", "CUSTOMER_REQUEST", "EMPLOYEE_LEFT", "POLICY_VIOLATION", "OTHER"])),
  check("card_returns_condition_check", inList(table.cardCondition, ["GOOD", "DAMAGED", "LOST"])),
  check("card_returns_deposit_check", inList(table.depositAction, ["REFUND", "FORFEIT", "NONE"])),
]);

// ───────────────────────────── 8. Card Access ─────────────────────────────

/** Every card/QR/plate read at a lane (card_access_events + card_access_evidence). Idempotent on event_id (TQ-41). */
export const cardAccessEventsTable = pgTable("card_access_events", {
  id: serial("id").primaryKey(),
  eventId: text("event_id").notNull(),
  source: text("source").notNull().default("CLOUD_PORTAL"),
  credentialType: text("credential_type").notNull(),
  credentialFingerprint: text("credential_fingerprint").notNull(),
  credentialHint: text("credential_hint"),
  cardId: integer("card_id").references(() => cardsTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  laneKey: text("lane_key"),
  readerId: integer("reader_id"),
  direction: text("direction").notNull(),
  plateNumber: text("plate_number"),
  anprConfidence: integer("anpr_confidence"),
  imageReference: text("image_reference"),
  operatorUserId: integer("operator_user_id"),
  parkingSessionId: integer("parking_session_id"),
  finalDecision: text("final_decision").notNull(),
  finalReasonCode: text("final_reason_code").notNull(),
  occurredAt: ts("occurred_at").notNull(),
  receivedAt: created(),
}, (table) => [
  uniqueIndex("card_access_events_event_unique").on(table.eventId),
  index("card_access_events_lot_idx").on(table.lotId, table.occurredAt),
  index("card_access_events_card_idx").on(table.cardId, table.occurredAt),
  index("card_access_events_decision_idx").on(table.finalDecision, table.occurredAt),
  check("card_access_events_type_check", inList(table.credentialType, ["RFID", "NFC", "QR", "UHF", "PLATE"])),
  check("card_access_events_direction_check", inList(table.direction, ["ENTRY", "EXIT", "LOOKUP"])),
  check("card_access_events_source_check", inList(table.source, ["CLOUD_PORTAL", "LOCAL_CORE", "READER", "CUSTOMER_APP"])),
  check("card_access_events_decision_check", inList(table.finalDecision, ACCESS_DECISIONS)),
]);

/** Engine decision and later manual overrides (card_access_decisions + card_access_overrides). */
export const cardAccessDecisionsTable = pgTable("card_access_decisions", {
  id: serial("id").primaryKey(),
  eventId: text("event_id").notNull(),
  decision: text("decision").notNull(),
  reasonCode: text("reason_code").notNull(),
  reasonText: text("reason_text"),
  policyVersion: text("policy_version"),
  assignmentId: integer("assignment_id"),
  entitlementId: integer("entitlement_id"),
  checks: jsonb("checks").$type<Array<{ key: string; ok: boolean; detail: string }>>(),
  decidedByUserId: integer("decided_by_user_id"),
  overrideReason: text("override_reason"),
  createdAt: created(),
}, (table) => [
  index("card_access_decisions_event_idx").on(table.eventId),
  check("card_access_decisions_decision_check", inList(table.decision, ACCESS_DECISIONS)),
]);

// ───────────────────────────── 9. Fees & Deposits ─────────────────────────────

export const cardFeePoliciesTable = pgTable("card_fee_policies", {
  id: serial("id").primaryKey(),
  scopeType: text("scope_type").notNull().default("GLOBAL"),
  partnerId: integer("partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  cardTypeId: integer("card_type_id").references(() => cardTypesTable.id, { onDelete: "restrict" }),
  feeType: text("fee_type").notNull(),
  amount: money("amount").notNull(),
  status: text("status").notNull().default("active"),
  effectiveFrom: date("effective_from", { mode: "string" }),
  effectiveTo: date("effective_to", { mode: "string" }),
  createdBy: integer("created_by"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  index("card_fee_policies_scope_idx").on(table.scopeType, table.partnerId, table.lotId),
  check("card_fee_policies_fee_check", inList(table.feeType, ["ISSUE_FEE", "REPLACEMENT_FEE", "LOST_CARD_FEE", "DAMAGED_CARD_FEE", "DEPOSIT"])),
  check("card_fee_policies_scope_check", sql`(
    (${table.scopeType} = 'GLOBAL' and ${table.partnerId} is null and ${table.lotId} is null) or
    (${table.scopeType} = 'PARTNER' and ${table.partnerId} is not null and ${table.lotId} is null) or
    (${table.scopeType} = 'SITE' and ${table.lotId} is not null)
  )`),
  check("card_fee_policies_amount_check", sql`${table.amount} >= 0`),
  check("card_fee_policies_status_check", inList(table.status, ["active", "inactive"])),
]);

/** Card money movements (fees, deposits, refunds). Links to the shared cashier shift / finance ledger when present. */
export const cardFeeTransactionsTable = pgTable("card_fee_transactions", {
  id: serial("id").primaryKey(),
  transactionCode: text("transaction_code").notNull(),
  cardId: integer("card_id").references(() => cardsTable.id, { onDelete: "restrict" }),
  issuanceId: integer("issuance_id").references(() => cardIssuancesTable.id, { onDelete: "restrict" }),
  replacementId: integer("replacement_id").references(() => cardReplacementsTable.id, { onDelete: "restrict" }),
  returnId: integer("return_id").references(() => cardReturnsTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  feeType: text("fee_type").notNull(),
  amount: money("amount").notNull(),
  paymentMethod: text("payment_method").notNull().default("cash"),
  status: text("status").notNull().default("PAID"),
  cashierShiftId: integer("cashier_shift_id").references(() => cashierShiftsTable.id, { onDelete: "restrict" }),
  financeTransactionId: integer("finance_transaction_id"),
  payerName: text("payer_name"),
  collectedBy: integer("collected_by"),
  collectedAt: created(),
  notes: text("notes"),
}, (table) => [
  uniqueIndex("card_fee_transactions_code_unique").on(table.transactionCode),
  index("card_fee_transactions_lot_idx").on(table.lotId, table.collectedAt),
  index("card_fee_transactions_card_idx").on(table.cardId),
  check("card_fee_transactions_type_check", inList(table.feeType, [
    "ISSUE_FEE", "REPLACEMENT_FEE", "LOST_CARD_FEE", "DAMAGED_CARD_FEE", "DEPOSIT_COLLECT", "DEPOSIT_REFUND", "DEPOSIT_FORFEIT", "FEE_REFUND",
  ])),
  check("card_fee_transactions_method_check", inList(table.paymentMethod, ["cash", "transfer", "card", "qr", "waived", "deposit"])),
  check("card_fee_transactions_status_check", inList(table.status, ["PENDING", "PAID", "REFUNDED", "VOIDED"])),
]);

export const cardDepositsTable = pgTable("card_deposits", {
  id: serial("id").primaryKey(),
  cardId: integer("card_id").notNull().references(() => cardsTable.id, { onDelete: "restrict" }),
  issuanceId: integer("issuance_id").references(() => cardIssuancesTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  amount: money("amount").notNull(),
  status: text("status").notNull().default("HELD"),
  collectTransactionId: integer("collect_transaction_id"),
  settleTransactionId: integer("settle_transaction_id"),
  heldAt: created(),
  settledAt: ts("settled_at"),
  settledBy: integer("settled_by"),
  notes: text("notes"),
}, (table) => [
  index("card_deposits_card_idx").on(table.cardId, table.status),
  check("card_deposits_status_check", inList(table.status, ["HELD", "REFUNDED", "FORFEITED", "TRANSFERRED"])),
  check("card_deposits_amount_check", sql`${table.amount} >= 0`),
]);

// ───────────────────────────── 10. Device integration & sync ─────────────────────────────

/** reader_devices + reader_site/lane_assignments + reader_configurations. */
export const cardReadersTable = pgTable("card_readers", {
  id: serial("id").primaryKey(),
  readerCode: text("reader_code").notNull(),
  name: text("name").notNull(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  laneKey: text("lane_key"),
  deviceId: integer("device_id").references(() => devicesTable.id, { onDelete: "restrict" }),
  readerType: text("reader_type").notNull().default("RFID"),
  vendor: text("vendor"),
  model: text("model"),
  protocol: text("protocol").notNull().default("USB_HID"),
  configuration: jsonb("configuration").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").notNull().default("active"),
  lastSeenAt: ts("last_seen_at"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [
  uniqueIndex("card_readers_code_unique").on(table.readerCode),
  index("card_readers_lot_idx").on(table.lotId, table.laneKey),
  check("card_readers_type_check", inList(table.readerType, ["RFID", "NFC", "QR", "UHF"])),
  check("card_readers_protocol_check", inList(table.protocol, ["USB_HID", "WIEGAND", "RS485", "TCP", "HTTP"])),
  check("card_readers_status_check", inList(table.status, ["active", "inactive", "maintenance"])),
]);

/** device_card_sync_jobs + device_sync_logs: versioned per-site credential snapshots for Local Core/Edge. */
export const cardSyncJobsTable = pgTable("card_sync_jobs", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  installationId: integer("installation_id"),
  version: integer("version").notNull(),
  snapshotHash: text("snapshot_hash").notNull(),
  credentialCount: integer("credential_count").notNull().default(0),
  revokedCount: integer("revoked_count").notNull().default(0),
  status: text("status").notNull().default("GENERATED"),
  generatedBy: integer("generated_by"),
  generatedAt: created(),
  validUntil: ts("valid_until").notNull(),
  deliveredAt: ts("delivered_at"),
  acknowledgedAt: ts("acknowledged_at"),
  ackDetail: text("ack_detail"),
}, (table) => [
  uniqueIndex("card_sync_jobs_version_unique").on(table.lotId, table.version),
  index("card_sync_jobs_lot_idx").on(table.lotId, table.generatedAt),
  check("card_sync_jobs_status_check", inList(table.status, ["GENERATED", "DELIVERED", "ACKNOWLEDGED", "FAILED", "SUPERSEDED"])),
]);

// ───────────────────────────── 11. Audit ─────────────────────────────

export const cardAuditLogsTable = pgTable("card_audit_logs", {
  id: serial("id").primaryKey(),
  actorUserId: integer("actor_user_id"),
  actorRole: text("actor_role"),
  actorScope: text("actor_scope"),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id"),
  cardId: integer("card_id"),
  lotId: integer("lot_id"),
  action: text("action").notNull(),
  before: jsonb("before").$type<Record<string, unknown>>(),
  after: jsonb("after").$type<Record<string, unknown>>(),
  reason: text("reason"),
  requestRef: text("request_ref"),
  ipAddress: text("ip_address"),
  source: text("source").notNull().default("PORTAL"),
  createdAt: created(),
}, (table) => [
  index("card_audit_logs_card_idx").on(table.cardId, table.createdAt),
  index("card_audit_logs_entity_idx").on(table.entityType, table.entityId),
  index("card_audit_logs_lot_idx").on(table.lotId, table.createdAt),
  index("card_audit_logs_created_idx").on(table.createdAt),
]);

export type Card = typeof cardsTable.$inferSelect;
export type CardWarehouse = typeof cardWarehousesTable.$inferSelect;
export type CardAssignment = typeof cardAssignmentsTable.$inferSelect;
export type ParkingEntitlement = typeof parkingEntitlementsTable.$inferSelect;
export type CardAccessEvent = typeof cardAccessEventsTable.$inferSelect;
