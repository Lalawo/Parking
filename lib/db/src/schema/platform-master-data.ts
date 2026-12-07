import { index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

/**
 * Super Admin master data and configuration records (Site, Parking Model, lane / fee / rule / device masters …).
 * One table for every module: `module_key` names the module, `attributes` holds the module's own fields, which the
 * Super Admin portal defines. Each change bumps `version` and keeps a snapshot in the history table.
 */
export const platformMasterRecordsTable = pgTable("platform_master_records", {
  id: serial("id").primaryKey(),
  moduleKey: text("module_key").notNull(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  status: text("status").notNull().default("active"),
  attributes: jsonb("attributes").$type<Record<string, unknown>>().notNull().default({}),
  version: integer("version").notNull().default(1),
  createdBy: integer("created_by"),
  updatedBy: integer("updated_by"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("platform_master_records_module_code_idx").on(table.moduleKey, table.code),
  index("platform_master_records_module_idx").on(table.moduleKey),
]);

export const platformMasterRecordHistoryTable = pgTable("platform_master_record_history", {
  id: serial("id").primaryKey(),
  recordId: integer("record_id").notNull().references(() => platformMasterRecordsTable.id, { onDelete: "cascade" }),
  moduleKey: text("module_key").notNull(),
  version: integer("version").notNull(),
  action: text("action").notNull(),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  actorUserId: integer("actor_user_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("platform_master_record_history_record_idx").on(table.recordId, table.version),
  index("platform_master_record_history_module_idx").on(table.moduleKey, table.createdAt),
]);
