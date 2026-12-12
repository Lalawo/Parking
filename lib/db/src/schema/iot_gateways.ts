import { pgTable, serial, text, integer, timestamp, pgEnum } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { parkingLotsTable } from "./parking_lots";

export const gatewayStatusEnum = pgEnum("gateway_status", ["online", "offline", "error", "maintenance"]);

export const iotGatewaysTable = pgTable("iot_gateways", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  serialNumber: text("serial_number").notNull().unique(),
  ipAddress: text("ip_address"),
  macAddress: text("mac_address"),
  firmwareVersion: text("firmware_version").notNull().default("1.0.0"),
  model: text("model"),
  manufacturer: text("manufacturer").notNull().default("ParkOS"),
  mqttTopic: text("mqtt_topic"),
  status: gatewayStatusEnum("status").notNull().default("online"),
  connectedDevices: integer("connected_devices").notNull().default(0),
  cpuUsage: integer("cpu_usage").notNull().default(0),
  memoryUsage: integer("memory_usage").notNull().default(0),
  temperature: integer("temperature").notNull().default(40),
  uptime: integer("uptime").notNull().default(0),
  lastHeartbeat: timestamp("last_heartbeat"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertIotGatewaySchema = createInsertSchema(iotGatewaysTable).omit({ id: true, createdAt: true });
export type InsertIotGateway = z.infer<typeof insertIotGatewaySchema>;
export type IotGateway = typeof iotGatewaysTable.$inferSelect;
