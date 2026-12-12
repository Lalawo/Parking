import { index, integer, numeric, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const paymentWebhookEventsTable = pgTable("payment_webhook_events", {
  id: serial("id").primaryKey(),
  providerEventId: text("provider_event_id").notNull(),
  transactionId: integer("transaction_id").notNull(),
  eventType: text("event_type").notNull(),
  providerPaymentId: text("provider_payment_id").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  receivedAt: timestamp("received_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("payment_webhook_events_provider_event_id_unique").on(table.providerEventId),
  index("payment_webhook_events_transaction_id_idx").on(table.transactionId, table.receivedAt),
]);
