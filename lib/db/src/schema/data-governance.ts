import { index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const dataRetentionPoliciesTable = pgTable("data_retention_policies", {
  dataType: text("data_type").primaryKey(),
  retentionDays: integer("retention_days").notNull(),
  enabled: integer("enabled").notNull().default(0),
  updatedBy: integer("updated_by").references(() => usersTable.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const dataLegalHoldsTable = pgTable("data_legal_holds", {
  id: serial("id").primaryKey(),
  dataType: text("data_type").notNull(),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("active"),
  createdBy: integer("created_by").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  releasedBy: integer("released_by").references(() => usersTable.id, { onDelete: "set null" }),
  releasedAt: timestamp("released_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("data_legal_holds_type_status_idx").on(table.dataType, table.status)]);

export const dataGovernanceRequestsTable = pgTable("data_governance_requests", {
  id: serial("id").primaryKey(),
  action: text("action").notNull(),
  dataType: text("data_type").notNull(),
  cutoffAt: timestamp("cutoff_at", { withTimezone: true }),
  previewCount: integer("preview_count").notNull().default(0),
  previewDigest: text("preview_digest").notNull(),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("previewed"),
  requestedBy: integer("requested_by").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  reviewedBy: integer("reviewed_by").references(() => usersTable.id, { onDelete: "set null" }),
  reviewReason: text("review_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  executedAt: timestamp("executed_at", { withTimezone: true }),
  resultSummary: text("result_summary"),
}, (table) => [index("data_governance_requests_status_idx").on(table.status, table.createdAt)]);

export const backupVerificationRunsTable = pgTable("backup_verification_runs", {
  id: serial("id").primaryKey(),
  environment: text("environment").notNull(),
  verificationType: text("verification_type").notNull(),
  status: text("status").notNull(),
  backupTimestamp: timestamp("backup_timestamp", { withTimezone: true }),
  reference: text("reference"),
  summary: text("summary").notNull(),
  performedBy: integer("performed_by").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("backup_verification_runs_created_idx").on(table.createdAt)]);
