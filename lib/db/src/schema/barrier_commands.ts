import { pgTable, serial, text, integer, timestamp, index } from "drizzle-orm/pg-core";
import { parkingLotsTable } from "./parking_lots";
import { parkingGatesTable } from "./parking_gates";

/**
 * Open commands for lane barriers. The cloud cannot reach devices inside a car park's network, so an
 * on-site barrier agent asks for pending commands over HTTPS and opens the barrier locally.
 * A command is delivered at most once and only before it expires, so a late delivery never opens a barrier.
 */
export const barrierCommandsTable = pgTable("barrier_commands", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "cascade" }),
  gateId: integer("gate_id").notNull().references(() => parkingGatesTable.id, { onDelete: "cascade" }),
  laneKey: text("lane_key").notNull(),
  barrierDeviceId: integer("barrier_device_id"),
  openMethod: text("open_method").notNull(),
  /** entry_recorded | exit_approved | test */
  reason: text("reason").notNull(),
  referenceId: text("reference_id"),
  requestedBy: integer("requested_by"),
  /** pending → sent → opened | failed; pending past expiresAt → expired */
  status: text("status").notNull().default("pending"),
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  expiresAt: timestamp("expires_at").notNull(),
  sentAt: timestamp("sent_at"),
  completedAt: timestamp("completed_at"),
}, (table) => [
  index("barrier_commands_lot_status_idx").on(table.lotId, table.status, table.createdAt),
]);

export type BarrierCommand = typeof barrierCommandsTable.$inferSelect;
