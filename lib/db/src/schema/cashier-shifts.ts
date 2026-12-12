import { sql } from "drizzle-orm";
import { pgTable, serial, integer, numeric, text, timestamp, pgEnum, uniqueIndex, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { parkingLotsTable } from "./parking_lots";
import { usersTable } from "./users";

export const cashierShiftStatusEnum = pgEnum("cashier_shift_status", ["open", "closed"]);

export const cashierShiftsTable = pgTable("cashier_shifts", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  operatorUserId: integer("operator_user_id").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  status: cashierShiftStatusEnum("status").notNull().default("open"),
  openingCash: numeric("opening_cash", { precision: 12, scale: 2 }).notNull(),
  openingNote: text("opening_note"),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  expectedCash: numeric("expected_cash", { precision: 12, scale: 2 }),
  countedCash: numeric("counted_cash", { precision: 12, scale: 2 }),
  cashDifference: numeric("cash_difference", { precision: 12, scale: 2 }),
  closingNote: text("closing_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("cashier_shifts_one_open_per_operator_unique").on(table.operatorUserId)
    .where(sql`${table.status} = 'open'`),
  index("cashier_shifts_lot_status_idx").on(table.lotId, table.status),
  index("cashier_shifts_operator_opened_idx").on(table.operatorUserId, table.openedAt),
]);

export const insertCashierShiftSchema = createInsertSchema(cashierShiftsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertCashierShift = z.infer<typeof insertCashierShiftSchema>;
export type CashierShift = typeof cashierShiftsTable.$inferSelect;
