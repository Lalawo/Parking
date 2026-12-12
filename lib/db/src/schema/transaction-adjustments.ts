import { boolean, index, integer, jsonb, numeric, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { transactionsTable } from "./transactions";
import { usersTable } from "./users";

export type AdjustmentRole = "super_admin" | "partner_admin" | "lot_admin" | "staff";

export const transactionAdjustmentPoliciesTable = pgTable("transaction_adjustment_policies", {
  id: serial("id").primaryKey(),
  scopeType: text("scope_type").notNull(),
  scopeId: integer("scope_id"),
  enabled: boolean("enabled").notNull().default(true),
  requesterRoles: jsonb("requester_roles").$type<AdjustmentRole[]>().notNull().default(sql`'["lot_admin"]'::jsonb`),
  approverRoles: jsonb("approver_roles").$type<AdjustmentRole[]>().notNull().default(sql`'["super_admin"]'::jsonb`),
  updatedBy: integer("updated_by").references(() => usersTable.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("transaction_adjustment_policy_scope_unique").on(table.scopeType, sql`coalesce(${table.scopeId}, 0)`),
]);

export const transactionAdjustmentRequestsTable = pgTable("transaction_adjustment_requests", {
  id: serial("id").primaryKey(),
  transactionId: integer("transaction_id").notNull().references(() => transactionsTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull(),
  partnerId: integer("partner_id").notNull(),
  requestType: text("request_type").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  reason: text("reason").notNull(),
  evidenceReference: text("evidence_reference").notNull(),
  status: text("status").notNull().default("pending"),
  requestedBy: integer("requested_by").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  decidedBy: integer("decided_by").references(() => usersTable.id, { onDelete: "set null" }),
  decisionReason: text("decision_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("transaction_adjustment_requests_transaction_idx").on(table.transactionId, table.createdAt),
  index("transaction_adjustment_requests_scope_status_idx").on(table.partnerId, table.lotId, table.status, table.createdAt),
]);
