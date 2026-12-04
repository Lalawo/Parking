import { createInsertSchema } from "drizzle-zod";
import { index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { localInstallationsTable } from "./local-installations";

export const localCoreHeartbeatHistoryTable = pgTable("local_core_heartbeat_history", {
  id: serial("id").primaryKey(),
  installationId: integer("installation_id").notNull().references(() => localInstallationsTable.id, { onDelete: "cascade" }),
  eventType: text("event_type").notNull(),
  severity: text("severity").notNull(),
  status: text("status").notNull(),
  message: text("message").notNull(),
  serviceStartedAt: timestamp("service_started_at", { withTimezone: true }),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("local_core_heartbeat_history_installation_occurred_idx").on(table.installationId, table.occurredAt),
  index("local_core_heartbeat_history_occurred_idx").on(table.occurredAt),
]);

export const insertLocalCoreHeartbeatHistorySchema = createInsertSchema(localCoreHeartbeatHistoryTable)
  .omit({ id: true, occurredAt: true });
export type InsertLocalCoreHeartbeatHistory = z.infer<typeof insertLocalCoreHeartbeatHistorySchema>;
export type LocalCoreHeartbeatHistory = typeof localCoreHeartbeatHistoryTable.$inferSelect;
