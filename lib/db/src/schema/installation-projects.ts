import { sql } from "drizzle-orm";
import { check, date, index, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { localInstallationsTable } from "./local-installations";
import { usersTable } from "./users";

export const installationProjectsTable = pgTable("installation_projects", {
  id: serial("id").primaryKey(),
  localInstallationId: integer("local_installation_id").notNull().references(() => localInstallationsTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  ownerUserId: integer("owner_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  status: text("status").notNull().default("planned"),
  progress: integer("progress").notNull().default(0),
  startDate: date("start_date", { mode: "string" }),
  targetHandoverDate: date("target_handover_date", { mode: "string" }),
  createdByUserId: integer("created_by_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("installation_projects_installation_idx").on(table.localInstallationId, table.updatedAt),
  check("installation_projects_status_check", sql`${table.status} in ('planned', 'in_progress', 'blocked', 'completed', 'cancelled')`),
  check("installation_projects_progress_check", sql`${table.progress} between 0 and 100`),
]);

export const installationProjectMilestonesTable = pgTable("installation_project_milestones", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull().references(() => installationProjectsTable.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  dueDate: date("due_date", { mode: "string" }),
  status: text("status").notNull().default("planned"),
  position: integer("position").notNull().default(0),
  completedAt: timestamp("completed_at", { withTimezone: true }),
}, (table) => [
  index("installation_project_milestones_order_idx").on(table.projectId, table.position, table.id),
  check("installation_project_milestones_status_check", sql`${table.status} in ('planned', 'in_progress', 'completed')`),
]);

export const installationProjectHistoryTable = pgTable("installation_project_history", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull().references(() => installationProjectsTable.id, { onDelete: "cascade" }),
  eventType: text("event_type").notNull(),
  previousStatus: text("previous_status"),
  newStatus: text("new_status"),
  previousProgress: integer("previous_progress"),
  newProgress: integer("new_progress"),
  changedByUserId: integer("changed_by_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  changedByName: text("changed_by_name").notNull(),
  details: jsonb("details").$type<Record<string, unknown> | null>(),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("installation_project_history_project_changed_idx").on(table.projectId, table.changedAt, table.id),
]);
