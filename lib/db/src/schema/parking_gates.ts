import { pgTable, serial, text, integer, timestamp, pgEnum, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { parkingLotsTable } from "./parking_lots";

export const gateTypeEnum = pgEnum("gate_type", ["entry", "exit", "both"]);
export const gateStatusEnum = pgEnum("gate_status", ["open", "closed", "error", "maintenance"]);

export const parkingGatesTable = pgTable("parking_gates", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  gateType: gateTypeEnum("gate_type").notNull().default("both"),
  status: gateStatusEnum("status").notNull().default("closed"),
  deviceId: integer("device_id"),
  cameraId: integer("camera_id"),
  laneKey: text("lane_key"),
  ipAddress: text("ip_address"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertParkingGateSchema = createInsertSchema(parkingGatesTable).omit({ id: true, createdAt: true });
export type InsertParkingGate = z.infer<typeof insertParkingGateSchema>;
export type ParkingGate = typeof parkingGatesTable.$inferSelect;
