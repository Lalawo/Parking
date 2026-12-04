import { pgTable, serial, text, integer, numeric, boolean, timestamp, pgEnum, uniqueIndex, index, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { parkingLotsTable } from "./parking_lots";
import { paymentOrdersTable } from "./payment_orders";
import { parkingSessionsTable } from "./parking_sessions";
import { usersTable } from "./users";

export const pricingVehicleTypeEnum = pgEnum("pricing_vehicle_type", ["motorbike", "car", "truck", "all"]);
export const pricingTypeEnum = pgEnum("pricing_type", ["hourly", "daily", "monthly", "overnight"]);
export const pricingPromotionStatusEnum = pgEnum("pricing_promotion_status", ["draft", "pending_approval", "approved", "rejected", "disabled"]);
export const pricingDiscountTypeEnum = pgEnum("pricing_discount_type", ["percent", "fixed", "free"]);

export const pricingRulesTable = pgTable("pricing_rules", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  vehicleType: pricingVehicleTypeEnum("vehicle_type").notNull(),
  pricingType: pricingTypeEnum("pricing_type").notNull(),
  pricePerHour: numeric("price_per_hour", { precision: 12, scale: 2 }),
  pricePerDay: numeric("price_per_day", { precision: 12, scale: 2 }),
  pricePerMonth: numeric("price_per_month", { precision: 12, scale: 2 }),
  maxDailyPrice: numeric("max_daily_price", { precision: 12, scale: 2 }),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const pricingPromotionsTable = pgTable("pricing_promotions", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  lotId: integer("lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  vehicleType: pricingVehicleTypeEnum("vehicle_type").notNull().default("all"),
  discountType: pricingDiscountTypeEnum("discount_type").notNull(),
  discountValue: numeric("discount_value", { precision: 12, scale: 2 }).notNull().default("0"),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  maxUses: integer("max_uses"),
  status: pricingPromotionStatusEnum("status").notNull().default("draft"),
  version: integer("version").notNull().default(1),
  submittedBy: integer("submitted_by").references(() => usersTable.id, { onDelete: "set null" }),
  approvedBy: integer("approved_by").references(() => usersTable.id, { onDelete: "set null" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  reviewReason: text("review_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pricing_promotions_code_unique").on(table.code),
  index("pricing_promotions_scope_status_idx").on(table.lotId, table.status, table.startsAt, table.endsAt),
]);

export const pricingPromotionRedemptionsTable = pgTable("pricing_promotion_redemptions", {
  id: serial("id").primaryKey(),
  promotionId: integer("promotion_id").notNull().references(() => pricingPromotionsTable.id, { onDelete: "restrict" }),
  promotionVersion: integer("promotion_version").notNull(),
  sessionId: integer("session_id").notNull().references(() => parkingSessionsTable.id, { onDelete: "restrict" }),
  paymentOrderId: integer("payment_order_id").notNull().references(() => paymentOrdersTable.id, { onDelete: "restrict" }),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pricing_promotion_redemptions_order_unique").on(table.paymentOrderId),
  index("pricing_promotion_redemptions_promo_idx").on(table.promotionId, table.createdAt),
]);

export const insertPricingRuleSchema = createInsertSchema(pricingRulesTable).omit({ id: true, createdAt: true });
export type InsertPricingRule = z.infer<typeof insertPricingRuleSchema>;
export type PricingRule = typeof pricingRulesTable.$inferSelect;
