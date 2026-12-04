import { pgTable, serial, text, integer, boolean, timestamp, pgEnum } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { parkingLotsTable } from "./parking_lots";

export const cameraPositionEnum = pgEnum("camera_position", ["entry", "exit", "monitoring", "overview"]);
export const cameraStatusEnum = pgEnum("camera_status", ["online", "offline", "error", "maintenance"]);
export const cameraResolutionEnum = pgEnum("camera_resolution", ["720p", "1080p", "2K", "4K"]);

export const camerasTable = pgTable("cameras", {
  id: serial("id").primaryKey(),
  deviceId: integer("device_id"),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  zoneId: integer("zone_id"),
  gateId: integer("gate_id"),
  name: text("name").notNull(),
  streamUrl: text("stream_url"),
  rtspUrl: text("rtsp_url"),
  position: cameraPositionEnum("position").notNull().default("monitoring"),
  resolution: cameraResolutionEnum("resolution").notNull().default("1080p"),
  fps: integer("fps").notNull().default(25),
  aiEnabled: boolean("ai_enabled").notNull().default(true),
  lprEnabled: boolean("lpr_enabled").notNull().default(true),
  nightVision: boolean("night_vision").notNull().default(true),
  status: cameraStatusEnum("status").notNull().default("online"),
  ipAddress: text("ip_address"),
  model: text("model"),
  manufacturer: text("manufacturer"),
  lastSnapshot: text("last_snapshot"),
  lastOnline: timestamp("last_online"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertCameraSchema = createInsertSchema(camerasTable).omit({ id: true, createdAt: true });
export type InsertCamera = z.infer<typeof insertCameraSchema>;
export type Camera = typeof camerasTable.$inferSelect;
