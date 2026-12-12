import { pgTable, serial, text, integer, numeric, timestamp, pgEnum } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { parkingLotsTable } from "./parking_lots";

export const sessionVehicleTypeEnum = pgEnum("session_vehicle_type", ["motorbike", "car", "truck"]);
export const sessionStatusEnum = pgEnum("session_status", ["active", "completed"]);
export const paymentMethodEnum = pgEnum("payment_method", ["cash", "qr", "card", "wallet"]);

export const parkingSessionsTable = pgTable("parking_sessions", {
  id: serial("id").primaryKey(),
  plateNumber: text("plate_number").notNull(),
  vehicleType: sessionVehicleTypeEnum("vehicle_type").notNull(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  slotId: integer("slot_id"),
  zone: text("zone"),
  entryTime: timestamp("entry_time").notNull().defaultNow(),
  exitTime: timestamp("exit_time"),
  duration: integer("duration"),
  fee: numeric("fee", { precision: 12, scale: 2 }),
  paymentMethod: paymentMethodEnum("payment_method"),
  status: sessionStatusEnum("status").notNull().default("active"),
  operatorId: integer("operator_id"),
});

export const insertParkingSessionSchema = createInsertSchema(parkingSessionsTable).omit({ id: true, entryTime: true });
export type InsertParkingSession = z.infer<typeof insertParkingSessionSchema>;
export type ParkingSession = typeof parkingSessionsTable.$inferSelect;
