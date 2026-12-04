import { boolean, index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const platformAdminConfigsTable = pgTable("platform_admin_configs", {
  id: serial("id").primaryKey(),
  category: text("category").notNull(),
  configKey: text("config_key").notNull(),
  label: text("label").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  status: text("status").notNull().default("draft"),
  configuration: jsonb("configuration").$type<Record<string, unknown>>().notNull().default({}),
  version: integer("version").notNull().default(1),
  updatedBy: integer("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("platform_admin_configs_category_key_idx").on(table.category, table.configKey),
  index("platform_admin_configs_category_idx").on(table.category),
]);

export const platformAdminConfigHistoryTable = pgTable("platform_admin_config_history", {
  id: serial("id").primaryKey(),
  configId: integer("config_id").notNull().references(() => platformAdminConfigsTable.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  action: text("action").notNull(),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  actorUserId: integer("actor_user_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("platform_admin_config_history_config_version_idx").on(table.configId, table.version),
]);

export const webhookDeliveriesTable = pgTable("webhook_deliveries", {
  id: serial("id").primaryKey(),
  eventKey: text("event_key").notNull(),
  eventType: text("event_type").notNull(),
  configId: integer("config_id").notNull().references(() => platformAdminConfigsTable.id, { onDelete: "cascade" }),
  endpointUrl: text("endpoint_url").notNull(),
  signingSecretReference: text("signing_secret_reference").notNull(),
  retryPolicy: text("retry_policy").notNull().default("standard"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  httpStatus: integer("http_status"),
  responseSummary: text("response_summary"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("webhook_deliveries_event_config_idx").on(table.eventKey, table.configId),
  index("webhook_deliveries_due_idx").on(table.status, table.nextAttemptAt),
  index("webhook_deliveries_created_idx").on(table.createdAt),
]);

export const apiClientCredentialsTable = pgTable("api_client_credentials", {
  id: serial("id").primaryKey(),
  configId: integer("config_id").notNull().references(() => platformAdminConfigsTable.id, { onDelete: "cascade" }),
  keyHash: text("key_hash").notNull().unique(),
  keyPrefix: text("key_prefix").notNull(),
  status: text("status").notNull().default("active"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  createdBy: integer("created_by"),
  revokedBy: integer("revoked_by"),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("api_client_credentials_config_idx").on(table.configId, table.status),
  index("api_client_credentials_expiry_idx").on(table.status, table.expiresAt),
]);
