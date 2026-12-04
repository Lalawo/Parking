import { index, integer, pgEnum, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { parkingLotsTable } from "./parking_lots";
import { parkingSessionsTable } from "./parking_sessions";
import { usersTable } from "./users";

export const lostDamagedTicketTypeEnum = pgEnum("lost_damaged_ticket_type", ["lost", "damaged"]);
export const lostDamagedTicketStatusEnum = pgEnum("lost_damaged_ticket_status", ["pending", "approved", "rejected"]);

export const lostDamagedTicketCasesTable = pgTable("lost_damaged_ticket_cases", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  sessionId: integer("session_id").notNull().references(() => parkingSessionsTable.id, { onDelete: "restrict" }),
  type: lostDamagedTicketTypeEnum("type").notNull(),
  reason: text("reason").notNull(),
  evidence: text("evidence").notNull(),
  status: lostDamagedTicketStatusEnum("status").notNull().default("pending"),
  submittedBy: integer("submitted_by").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  reviewedBy: integer("reviewed_by").references(() => usersTable.id, { onDelete: "restrict" }),
  reviewReason: text("review_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("lost_damaged_ticket_cases_session_unique").on(table.sessionId),
  index("lost_damaged_ticket_cases_lot_created_idx").on(table.lotId, table.createdAt),
]);

export type LostDamagedTicketCase = typeof lostDamagedTicketCasesTable.$inferSelect;
