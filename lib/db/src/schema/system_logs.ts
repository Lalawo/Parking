import { index, pgTable, serial, text, integer, timestamp, pgEnum, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { sql } from "drizzle-orm";
import { partnersTable } from "./partners";
import { parkingLotsTable } from "./parking_lots";
import { localInstallationsTable } from "./local-installations";
import { usersTable } from "./users";

export const logLevelEnum = pgEnum("log_level", ["info", "warning", "error", "critical"]);
export const alertSeverityEnum = pgEnum("alert_severity", ["low", "medium", "high", "critical"]);
export const alertStatusEnum = pgEnum("alert_status", ["open", "acknowledged", "resolved"]);

export const systemLogsTable = pgTable("system_logs", {
  id: serial("id").primaryKey(),
  userId: integer("user_id"),
  action: text("action").notNull(),
  module: text("module").notNull(),
  entityType: text("entity_type"),
  entityId: integer("entity_id"),
  details: text("details"),
  ipAddress: text("ip_address"),
  level: logLevelEnum("level").notNull().default("info"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("system_logs_portal_permission_history_idx")
    .on(table.createdAt.desc(), table.id.desc())
    .where(sql`${table.action} = 'portal_module.permission_changed' AND ${table.module} = 'platform_admin' AND ${table.entityType} = 'portal_module'`),
  index("system_logs_portal_permission_history_actor_idx")
    .on(table.userId, table.createdAt.desc(), table.id.desc())
    .where(sql`${table.action} = 'portal_module.permission_changed' AND ${table.module} = 'platform_admin' AND ${table.entityType} = 'portal_module'`),
]);

export const alertsTable = pgTable("alerts", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  localInstallationId: integer("local_installation_id").references(() => localInstallationsTable.id, { onDelete: "restrict" }),
  deviceId: integer("device_id"),
  cameraId: integer("camera_id"),
  partnerId: integer("partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  alertType: text("alert_type").notNull(),
  severity: alertSeverityEnum("severity").notNull().default("medium"),
  message: text("message").notNull(),
  details: text("details"),
  status: alertStatusEnum("status").notNull().default("open"),
  acknowledgedBy: integer("acknowledged_by"),
  acknowledgedAt: timestamp("acknowledged_at"),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("alerts_history_created_at_idx").on(
    table.createdAt.desc().nullsFirst(),
    table.id.desc().nullsFirst(),
  ),
  index("alerts_history_status_severity_idx").on(
    table.status,
    table.severity,
    table.createdAt.desc().nullsFirst(),
    table.id.desc().nullsFirst(),
  ),
  index("alerts_history_type_idx").on(
    table.alertType,
    table.createdAt.desc().nullsFirst(),
    table.id.desc().nullsFirst(),
  ),
  index("alerts_acknowledged_at_idx")
    .on(table.acknowledgedAt)
    .where(sql`${table.acknowledgedAt} is not null`),
  index("alerts_acknowledged_by_idx")
    .on(table.acknowledgedBy)
    .where(sql`${table.acknowledgedBy} is not null`),
  index("alerts_local_installation_id_idx").on(table.localInstallationId),
]);

export const notificationsTable = pgTable("notifications", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  type: text("type").notNull().default("info"),
  isRead: integer("is_read").notNull().default(0),
  linkTo: text("link_to"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const deviceLogsTable = pgTable("device_logs", {
  id: serial("id").primaryKey(),
  deviceId: integer("device_id").notNull(),
  gatewayId: integer("gateway_id"),
  eventType: text("event_type").notNull(),
  message: text("message").notNull(),
  metadata: text("metadata"),
  level: logLevelEnum("level").notNull().default("info"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const supportTicketStatusEnum = pgEnum("support_ticket_status", ["open", "in_progress", "waiting", "resolved", "closed"]);
export const insertSystemLogSchema = createInsertSchema(systemLogsTable).omit({ id: true, createdAt: true });
export type InsertSystemLog = z.infer<typeof insertSystemLogSchema>;
export type SystemLog = typeof systemLogsTable.$inferSelect;

export const insertAlertSchema = createInsertSchema(alertsTable).omit({ id: true, createdAt: true });
export type InsertAlert = z.infer<typeof insertAlertSchema>;
export type Alert = typeof alertsTable.$inferSelect;

export const insertNotificationSchema = createInsertSchema(notificationsTable).omit({ id: true, createdAt: true });
export type InsertNotification = z.infer<typeof insertNotificationSchema>;
export type Notification = typeof notificationsTable.$inferSelect;

export const insertDeviceLogSchema = createInsertSchema(deviceLogsTable).omit({ id: true, createdAt: true });
export type InsertDeviceLog = z.infer<typeof insertDeviceLogSchema>;
export type DeviceLog = typeof deviceLogsTable.$inferSelect;

export const supportTicketPriorityEnum = pgEnum("support_ticket_priority", ["low", "normal", "high", "urgent"]);
export const supportTicketSourceTypes = ["device", "local_core", "capacity", "transaction"] as const;

export const supportTicketEventsTable = pgTable("support_ticket_events", {
  id: serial("id").primaryKey(),
  ticketId: integer("ticket_id").notNull().references(() => supportTicketsTable.id, { onDelete: "cascade" }),
  actorId: integer("actor_id").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  action: text("action").notNull(),
  fromValue: text("from_value"),
  toValue: text("to_value"),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const supportTicketsTable = pgTable("support_tickets", {
  id: serial("id").primaryKey(),
  ticketNumber: text("ticket_number").notNull().unique(),
  subject: text("subject").notNull(),
  description: text("description").notNull(),
  category: text("category").notNull(),
  priority: supportTicketPriorityEnum("priority").notNull().default("normal"),
  status: supportTicketStatusEnum("status").notNull().default("open"),
  requesterId: integer("requester_id").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  assignedTo: integer("assigned_to").references(() => usersTable.id, { onDelete: "set null" }),
  sourceType: text("source_type"),
  sourceId: text("source_id"),
  sourceLotId: integer("source_lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  sourceLabel: text("source_label"),
  slaDueAt: timestamp("sla_due_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("support_tickets_source_unique")
    .on(table.sourceType, table.sourceId)
    .where(sql`${table.sourceType} is not null and ${table.sourceId} is not null`),
  index("support_tickets_source_lot_idx").on(table.sourceLotId),
]);
