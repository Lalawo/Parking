import { index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const localCoreHeartbeatRetentionThresholdHistoryTable = pgTable("local_core_heartbeat_retention_threshold_history", {
  id: serial("id").primaryKey(),
  previousThreshold: integer("previous_threshold").notNull(),
  newThreshold: integer("new_threshold").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  changedByUserId: integer("changed_by_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  changedByName: text("changed_by_name").notNull(),
}, (table) => [
  index("local_core_heartbeat_retention_threshold_history_changed_idx").on(table.changedAt, table.id),
]);
