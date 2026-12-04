import { pgTable, serial, text, integer, pgEnum } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { parkingLotsTable } from "./parking_lots";

export const slotVehicleTypeEnum = pgEnum("slot_vehicle_type", ["motorbike", "car", "any"]);
export const slotStatusEnum = pgEnum("slot_status", ["empty", "occupied", "reserved", "maintenance"]);

export const parkingSlotsTable = pgTable("parking_slots", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  slotNumber: text("slot_number").notNull(),
  zone: text("zone").notNull().default("A"),
  vehicleType: slotVehicleTypeEnum("vehicle_type").notNull().default("any"),
  status: slotStatusEnum("status").notNull().default("empty"),
  currentPlate: text("current_plate"),
});

export const insertParkingSlotSchema = createInsertSchema(parkingSlotsTable).omit({ id: true });
export type InsertParkingSlot = z.infer<typeof insertParkingSlotSchema>;
export type ParkingSlot = typeof parkingSlotsTable.$inferSelect;
