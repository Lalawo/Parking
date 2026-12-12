import { boolean, integer, jsonb, numeric, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const cardPassPoliciesTable = pgTable("card_pass_policies", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  vehicleType: text("vehicle_type").notNull(),
  monthlyFee: numeric("monthly_fee", { precision: 12, scale: 2 }).notNull(),
  termMonths: integer("term_months").notNull().default(1),
  maxVehicles: integer("max_vehicles").notNull().default(1),
  maxVehiclesPerEmployee: integer("max_vehicles_per_employee").notNull().default(1),
  maxVehiclesPerApartment: integer("max_vehicles_per_apartment").notNull().default(1),
  allowedLotIds: jsonb("allowed_lot_ids").$type<number[]>().notNull().default([]),
  allowedZones: jsonb("allowed_zones").$type<string[]>().notNull().default([]),
  renewalWindowDays: integer("renewal_window_days").notNull().default(30),
  enabled: boolean("enabled").notNull().default(true),
  updatedBy: integer("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertCardPassPolicySchema = createInsertSchema(cardPassPoliciesTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertCardPassPolicy = z.infer<typeof insertCardPassPolicySchema>;
export type CardPassPolicy = typeof cardPassPoliciesTable.$inferSelect;
