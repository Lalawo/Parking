import { pgTable, serial, integer, numeric, timestamp, pgEnum, text, uniqueIndex, index, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { paymentMethodEnum } from "./parking_sessions";
import { partnersTable } from "./partners";
import { parkingLotsTable } from "./parking_lots";
import { paymentOrdersTable } from "./payment_orders";
import { cashierShiftsTable } from "./cashier-shifts";

export const paymentStatusEnum = pgEnum("payment_status", ["pending", "succeeded", "failed", "refunded"]);

export const transactionsTable = pgTable("transactions", {
  id: serial("id").primaryKey(),
  sessionId: integer("session_id").notNull(),
  paymentOrderId: integer("payment_order_id").references(() => paymentOrdersTable.id, { onDelete: "restrict" }),
  operatorShiftId: integer("operator_shift_id").references(() => cashierShiftsTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  paymentMethod: paymentMethodEnum("payment_method").notNull(),
  status: paymentStatusEnum("status").notNull().default("pending"),
  idempotencyKey: text("idempotency_key"),
  providerPaymentId: text("provider_payment_id"),
  providerEventId: text("provider_event_id"),
  providerStatus: text("provider_status"),
  providerPayload: jsonb("provider_payload").$type<Record<string, unknown>>(),
  failureReason: text("failure_reason"),
  refundedAt: timestamp("refunded_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("transactions_idempotency_key_unique").on(table.idempotencyKey),
  uniqueIndex("transactions_provider_payment_id_unique").on(table.providerPaymentId),
  index("transactions_status_created_at_idx").on(table.status, table.createdAt),
  index("transactions_operator_shift_status_idx").on(table.operatorShiftId, table.status),
]);

export const insertTransactionSchema = createInsertSchema(transactionsTable).omit({ id: true, createdAt: true });
export type InsertTransaction = z.infer<typeof insertTransactionSchema>;
export type Transaction = typeof transactionsTable.$inferSelect;
