import { index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { localInstallationsTable } from "./local-installations";
import { usersTable } from "./users";

export const localCoreReleasesTable = pgTable("local_core_releases", {
  id: serial("id").primaryKey(),
  version: text("version").notNull().unique(),
  downloadUrl: text("download_url").notNull(),
  sha256: text("sha256").notNull(),
  signature: text("signature").notNull(),
  registeredByUserId: integer("registered_by_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
});

export const localCoreDeploymentsTable = pgTable("local_core_deployments", {
  id: serial("id").primaryKey(),
  kind: text("kind").notNull().default("update"),
  targetVersion: text("target_version").notNull(),
  releaseId: integer("release_id").notNull().references(() => localCoreReleasesTable.id, { onDelete: "restrict" }),
  batchSize: integer("batch_size").notNull(),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("requested"),
  requestedByUserId: integer("requested_by_user_id").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  approvedByUserId: integer("approved_by_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const localCoreDeploymentInstallationsTable = pgTable("local_core_deployment_installations", {
  id: serial("id").primaryKey(),
  deploymentId: integer("deployment_id").notNull().references(() => localCoreDeploymentsTable.id, { onDelete: "cascade" }),
  installationId: integer("installation_id").notNull().references(() => localInstallationsTable.id, { onDelete: "cascade" }),
  previousVersion: text("previous_version"),
  wave: integer("wave").notNull(),
  status: text("status").notNull().default("pending"),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("local_core_deployment_installation_unique").on(table.deploymentId, table.installationId),
  index("local_core_deployment_installation_queue_idx").on(table.status, table.wave, table.updatedAt),
  index("local_core_deployment_installation_installation_idx").on(table.installationId, table.updatedAt),
]);

export const localCoreDeploymentEventsTable = pgTable("local_core_deployment_events", {
  id: serial("id").primaryKey(),
  deploymentId: integer("deployment_id").notNull().references(() => localCoreDeploymentsTable.id, { onDelete: "cascade" }),
  installationId: integer("installation_id").references(() => localInstallationsTable.id, { onDelete: "set null" }),
  actorUserId: integer("actor_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  actorType: text("actor_type").notNull(),
  eventType: text("event_type").notNull(),
  details: jsonb("details").notNull().default({}),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("local_core_deployment_events_deployment_idx").on(table.deploymentId, table.occurredAt, table.id),
]);

export type LocalCoreRelease = typeof localCoreReleasesTable.$inferSelect;
export type LocalCoreDeployment = typeof localCoreDeploymentsTable.$inferSelect;
export type LocalCoreDeploymentInstallation = typeof localCoreDeploymentInstallationsTable.$inferSelect;
