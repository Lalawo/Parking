import { index, integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { partnersTable } from "./partners";
import { parkingLotsTable } from "./parking_lots";
import { ticketsTable } from "./tickets";

/**
 * Physical card stock (Kho thẻ). A card is registered once, allocated to a parking lot,
 * then assigned to a monthly pass (vehicle + owner). The pass keeps a copy of the card
 * number / RFID so gate checks work without a join.
 *
 * status: in_stock (chưa phân bổ) · allocated (đã phân bổ về bãi) · assigned (đang gán cho vé)
 *         · locked (tạm khóa) · lost (báo mất) · damaged (hỏng) · retired (thu hồi/hủy)
 */
export const cardPassCardsTable = pgTable("card_pass_cards", {
  id: serial("id").primaryKey(),
  cardNumber: text("card_number").notNull(),
  rfid: text("rfid"),
  cardType: text("card_type").notNull().default("RFID"),
  status: text("status").notNull().default("in_stock"),
  partnerId: integer("partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  ticketId: integer("ticket_id").references(() => ticketsTable.id, { onDelete: "set null" }),
  batchCode: text("batch_code"),
  notes: text("notes"),
  statusBeforeLock: text("status_before_lock"),
  createdBy: integer("created_by"),
  updatedBy: integer("updated_by"),
  assignedAt: timestamp("assigned_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("card_pass_cards_card_number_unique").on(table.cardNumber),
  index("card_pass_cards_lot_status_idx").on(table.lotId, table.status),
  index("card_pass_cards_ticket_idx").on(table.ticketId),
]);

export type CardPassCard = typeof cardPassCardsTable.$inferSelect;
