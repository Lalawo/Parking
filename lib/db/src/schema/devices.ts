import { pgTable, serial, text, integer, timestamp, pgEnum, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { sql } from "drizzle-orm";
import { parkingLotsTable } from "./parking_lots";

export const deviceTypeEnum = pgEnum("device_type", ["lpr_camera", "barrier", "ticket_machine", "qr_scanner", "sensor"]);
export const deviceStatusEnum = pgEnum("device_status", ["online", "offline", "error", "maintenance"]);

export const devicesTable = pgTable("devices", {
  id: serial("id").primaryKey(),
  deviceId: text("device_id").notNull().unique(),
  name: text("name").notNull(),
  type: deviceTypeEnum("type").notNull(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  vendor: text("vendor"),
  model: text("model"),
  serialNumber: text("serial_number"),
  ipAddress: text("ip_address"),
  port: integer("port"),
  connectionType: text("connection_type"),
  protocol: text("protocol"),
  laneCode: text("lane_code"),
  laneDirection: text("lane_direction"),
  firmwareVersion: text("firmware_version"),
  status: deviceStatusEnum("status").notNull().default("online"),
  lastOnline: timestamp("last_online"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("devices_serial_number_unique").on(table.serialNumber)
    .where(sql`${table.serialNumber} is not null and ${table.serialNumber} <> ''`),
]);

export const insertDeviceSchema = createInsertSchema(devicesTable).omit({ id: true, createdAt: true });
export type InsertDevice = z.infer<typeof insertDeviceSchema>;
export type Device = typeof devicesTable.$inferSelect;
