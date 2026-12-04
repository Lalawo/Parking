import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { parkingLotsTable } from "./parking_lots";

export const localAccessEventsTable = pgTable("local_access_events", {
  eventId: text("event_id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  laneKey: text("lane_key").notNull(),
  credentialFingerprint: text("credential_fingerprint").notNull(),
  passId: integer("pass_id"),
  decision: text("decision").notNull(),
  reason: text("reason").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("local_access_events_lot_occurred_idx").on(table.lotId, table.occurredAt),
]);
