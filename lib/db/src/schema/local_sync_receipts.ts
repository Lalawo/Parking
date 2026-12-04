import { pgTable, text, integer, timestamp } from "drizzle-orm/pg-core";
import { parkingLotsTable } from "./parking_lots";

export const localSyncReceiptsTable = pgTable("local_sync_receipts", {
  eventId: text("event_id").primaryKey(),
  eventType: text("event_type").notNull(),
  localSessionId: text("local_session_id").notNull(),
  payloadHash: text("payload_hash").notNull(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  status: text("status").notNull(),
  cloudSessionId: integer("cloud_session_id"),
  reason: text("reason"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});
