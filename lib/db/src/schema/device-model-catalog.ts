import { boolean, index, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { deviceTypeEnum, devicesTable } from "./devices";
import { usersTable } from "./users";

export const deviceModelCatalogTable = pgTable("device_model_catalog", {
  id: serial("id").primaryKey(),
  manufacturer: text("manufacturer").notNull(),
  model: text("model").notNull(),
  deviceType: deviceTypeEnum("device_type").notNull(),
  connectionTypes: jsonb("connection_types").$type<string[]>().notNull(),
  protocols: jsonb("protocols").$type<string[]>().notNull(),
  firmwareMin: text("firmware_min"),
  firmwareMax: text("firmware_max"),
  documentationName: text("documentation_name"),
  documentationUrl: text("documentation_url"),
  documentationReference: text("documentation_reference"),
  documentationCheckStatus: text("documentation_check_status").notNull().default("unchecked"),
  documentationCheckedAt: timestamp("documentation_checked_at", { withTimezone: true }),
  documentationCheckMessage: text("documentation_check_message"),
  active: boolean("active").notNull().default(true),
  updatedBy: integer("updated_by").references(() => usersTable.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const deviceModelDocumentationTable = pgTable("device_model_documentation", {
  id: serial("id").primaryKey(),
  catalogId: integer("catalog_id").notNull().references(() => deviceModelCatalogTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  url: text("url").notNull(),
  checkStatus: text("check_status").notNull().default("unchecked"),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  checkMessage: text("check_message"),
  reference: text("reference"),
  firmwareMin: text("firmware_min"),
  firmwareMax: text("firmware_max"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("device_model_documentation_catalog_idx").on(table.catalogId, table.sortOrder),
]);

export const deviceCompatibilityHistoryTable = pgTable("device_compatibility_history", {
  id: serial("id").primaryKey(),
  deviceId: integer("device_id").references(() => devicesTable.id, { onDelete: "set null" }),
  catalogId: integer("catalog_id").references(() => deviceModelCatalogTable.id, { onDelete: "set null" }),
  eventType: text("event_type").notNull(),
  result: text("result").notNull(),
  note: text("note").notNull(),
  beforeSnapshot: jsonb("before_snapshot").$type<Record<string, unknown> | null>(),
  afterSnapshot: jsonb("after_snapshot").$type<Record<string, unknown> | null>(),
  actorUserId: integer("actor_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("device_compatibility_history_device_created_idx").on(table.deviceId, table.createdAt),
  index("device_compatibility_history_catalog_created_idx").on(table.catalogId, table.createdAt),
]);
