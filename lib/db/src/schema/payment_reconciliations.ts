import { index, integer, numeric, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { transactionsTable } from "./transactions";
import { parkingSessionsTable } from "./parking_sessions";
import { parkingLotsTable } from "./parking_lots";
import { partnersTable } from "./partners";

export const paymentReconciliationsTable = pgTable("payment_reconciliations", {
  id: serial("id").primaryKey(),
  transactionId: integer("transaction_id").notNull().references(() => transactionsTable.id, { onDelete: "restrict" }),
  sessionId: integer("session_id").references(() => parkingSessionsTable.id, { onDelete: "set null" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  expectedAmount: numeric("expected_amount", { precision: 12, scale: 2 }),
  recordedAmount: numeric("recorded_amount", { precision: 12, scale: 2 }).notNull(),
  differenceAmount: numeric("difference_amount", { precision: 12, scale: 2 }),
  internalStatus: text("internal_status").notNull(),
  externalStatus: text("external_status").notNull().default("not_verified"),
  evaluatedAt: timestamp("evaluated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("payment_reconciliations_transaction_unique").on(table.transactionId),
  index("payment_reconciliations_lot_evaluated_idx").on(table.lotId, table.evaluatedAt),
]);
