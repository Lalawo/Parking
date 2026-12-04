import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const localCoreHeartbeatRetentionStatusTable = pgTable("local_core_heartbeat_retention_status", {
  id: integer("id").primaryKey(),
  lastStartedAt: timestamp("last_started_at", { withTimezone: true }),
  lastCompletedAt: timestamp("last_completed_at", { withTimezone: true }),
  lastDeletedRows: integer("last_deleted_rows").notNull().default(0),
  lastError: text("last_error"),
  failureAlertThreshold: integer("failure_alert_threshold").notNull().default(3),
  leaseOwner: text("lease_owner"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
