import { pgTable, serial, text, integer, timestamp, primaryKey, index } from "drizzle-orm/pg-core";
import { parkingLotsTable } from "./parking_lots";
import { usersTable } from "./users";

export const localInstallationsTable = pgTable("local_installations", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().unique().references(() => parkingLotsTable.id, { onDelete: "cascade" }),
  name: text("name").notNull().default("Local Core"),
  softwareVersion: text("software_version"),
  lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  offlineAccessMode: text("offline_access_mode").notNull().default("deny_all"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const localCoreVersionHistoryTable = pgTable("local_core_version_history", {
  id: serial("id").primaryKey(),
  installationId: integer("installation_id").notNull().references(() => localInstallationsTable.id, { onDelete: "cascade" }),
  oldVersion: text("old_version"),
  newVersion: text("new_version").notNull(),
  reportedAt: timestamp("reported_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("local_core_version_history_installation_reported_idx").on(table.installationId, table.reportedAt),
]);

export const localCoreVersionPolicyTable = pgTable("local_core_version_policy", {
  id: integer("id").primaryKey(),
  minimumSupportedVersion: text("minimum_supported_version").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const localCoreVersionPolicyHistoryTable = pgTable("local_core_version_policy_history", {
  id: serial("id").primaryKey(),
  previousMinimumVersion: text("previous_minimum_version"),
  newMinimumVersion: text("new_minimum_version").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  changedByUserId: integer("changed_by_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  changedByName: text("changed_by_name").notNull(),
}, (table) => [
  index("local_core_version_policy_history_changed_idx").on(table.changedAt, table.id),
]);

export const userLocalInstallationsTable = pgTable("user_local_installations", {
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  installationId: integer("installation_id").notNull().references(() => localInstallationsTable.id, { onDelete: "cascade" }),
}, (table) => [
  primaryKey({ columns: [table.userId, table.installationId] }),
]);
