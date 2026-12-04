import { boolean, pgTable, text, timestamp, integer, serial, jsonb } from "drizzle-orm/pg-core";

export const parking360PortalAccessTable = pgTable("parking360_portal_access", {
  role: text("role").primaryKey(),
  canView: boolean("can_view").notNull().default(false),
  canDownload: boolean("can_download").notNull().default(false),
  updatedBy: integer("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const parking360ExportLogsTable = pgTable("parking360_export_logs", {
  id: serial("id").primaryKey(),
  actorUserId: integer("actor_user_id").notNull(),
  actorRole: text("actor_role").notNull(),
  filters: jsonb("filters").$type<Record<string, unknown>>().notNull(),
  sheetCounts: jsonb("sheet_counts").$type<Record<string, number>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
