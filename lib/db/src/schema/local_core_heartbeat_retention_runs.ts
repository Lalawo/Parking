import { index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

export const localCoreHeartbeatRetentionRunsTable = pgTable("local_core_heartbeat_retention_runs", {
  id: serial("id").primaryKey(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  status: text("status").notNull(),
  deletedRows: integer("deleted_rows").notNull().default(0),
  recoveredAbandonedRuns: integer("recovered_abandoned_runs").notNull().default(0),
  error: text("error"),
}, (table) => [
  index("local_core_heartbeat_retention_runs_started_idx").on(table.startedAt),
]);
