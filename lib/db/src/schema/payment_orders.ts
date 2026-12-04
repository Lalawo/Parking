import { pgTable, serial, integer, numeric, text, timestamp, uniqueIndex, index, pgEnum, jsonb } from "drizzle-orm/pg-core";
import { parkingLotsTable } from "./parking_lots";
import { partnersTable } from "./partners";
import { parkingSessionsTable, paymentMethodEnum } from "./parking_sessions";

export const paymentOrderStatusEnum = pgEnum("payment_order_status", [
  "pending", "succeeded", "failed", "expired", "cancelled", "refunded",
]);

export const paymentOrdersTable = pgTable("payment_orders", {
  id: serial("id").primaryKey(),
  orderReference: text("order_reference").notNull(),
  sessionId: integer("session_id").notNull().references(() => parkingSessionsTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  paymentMethod: paymentMethodEnum("payment_method").notNull(),
  providerId: text("provider_id"),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  pricingSnapshot: jsonb("pricing_snapshot").$type<Record<string, unknown> | null>(),
  currency: text("currency").notNull().default("VND"),
  status: paymentOrderStatusEnum("status").notNull().default("pending"),
  expiresAt: timestamp("expires_at").notNull(),
  publicTokenHash: text("public_token_hash"),
  publicTokenExpiresAt: timestamp("public_token_expires_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("payment_orders_order_reference_unique").on(table.orderReference),
  uniqueIndex("payment_orders_public_token_hash_unique").on(table.publicTokenHash),
  index("payment_orders_session_created_idx").on(table.sessionId, table.createdAt),
  index("payment_orders_lot_created_idx").on(table.lotId, table.createdAt),
]);

export const paymentQrCodesTable = pgTable("payment_qr_codes", {
  id: serial("id").primaryKey(),
  paymentOrderId: integer("payment_order_id").notNull().references(() => paymentOrdersTable.id, { onDelete: "restrict" }),
  providerId: text("provider_id").notNull(),
  providerReference: text("provider_reference").notNull(),
  qrPayload: text("qr_payload"),
  qrImageUrl: text("qr_image_url"),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("payment_qr_codes_provider_reference_unique").on(table.providerId, table.providerReference),
  index("payment_qr_codes_order_idx").on(table.paymentOrderId),
]);
