import { pgTable, serial, text, boolean, integer, timestamp, pgEnum } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { partnersTable } from "./partners";
import { parkingLotsTable } from "./parking_lots";
import { customersTable } from "./customers";

export const vehicleTypeEnum = pgEnum("vehicle_type_reg", ["motorbike", "car", "truck", "bus", "bicycle"]);

export const vehiclesTable = pgTable("vehicles", {
  id: serial("id").primaryKey(),
  plateNumber: text("plate_number").notNull().unique(),
  vehicleType: vehicleTypeEnum("vehicle_type").notNull().default("car"),
  ownerName: text("owner_name"),
  ownerPhone: text("owner_phone"),
  ownerEmail: text("owner_email"),
  customerId: integer("customer_id").references(() => customersTable.id, { onDelete: "set null" }),
  color: text("color"),
  brand: text("brand"),
  model: text("model"),
  isBlacklisted: boolean("is_blacklisted").notNull().default(false),
  isWhitelisted: boolean("is_whitelisted").notNull().default(false),
  partnerId: integer("partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const vehicleBlacklistTable = pgTable("vehicle_blacklist", {
  id: serial("id").primaryKey(),
  plateNumber: text("plate_number").notNull(),
  reason: text("reason").notNull(),
  lotId: integer("lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  partnerId: integer("partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  addedBy: integer("added_by"),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const lprLogsTable = pgTable("lpr_logs", {
  id: serial("id").primaryKey(),
  cameraId: integer("camera_id").notNull(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  plateNumber: text("plate_number").notNull(),
  confidence: integer("confidence").notNull().default(95),
  eventType: text("event_type").notNull().default("entry"),
  imageUrl: text("image_url"),
  sessionId: integer("session_id"),
  processedAt: timestamp("processed_at").notNull().defaultNow(),
});

export const insertVehicleSchema = createInsertSchema(vehiclesTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertVehicle = z.infer<typeof insertVehicleSchema>;
export type Vehicle = typeof vehiclesTable.$inferSelect;

export const insertLprLogSchema = createInsertSchema(lprLogsTable).omit({ id: true, processedAt: true });
export type InsertLprLog = z.infer<typeof insertLprLogSchema>;
export type LprLog = typeof lprLogsTable.$inferSelect;
