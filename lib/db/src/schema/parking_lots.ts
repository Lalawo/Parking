import { pgTable, serial, text, integer, numeric, timestamp, pgEnum, uniqueIndex, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { sql } from "drizzle-orm";
import { partnersTable } from "./partners";

export const lotStatusEnum = pgEnum("lot_status", ["active", "inactive", "maintenance", "pending", "rejected"]);

export const parkingLotsTable = pgTable("parking_lots", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  city: text("city").notNull(),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  capacity: integer("capacity").notNull(),
  motorbikeCapacity: integer("motorbike_capacity").notNull().default(0),
  carCapacity: integer("car_capacity").notNull().default(0),
  siteType: text("site_type").notNull().default("other"),
  parkingMode: text("parking_mode").notNull().default("MODE_1"),
  deploymentMode: text("deployment_mode").notNull().default("SINGLE_LOCAL"),
  paymentMode: text("payment_mode").notNull().default("cash_qr"),
  entryLaneCount: integer("entry_lane_count").notNull().default(1),
  exitLaneCount: integer("exit_lane_count").notNull().default(1),
  openingHour: text("opening_hour").notNull().default("06:00"),
  closingHour: text("closing_hour").notNull().default("22:00"),
  status: lotStatusEnum("status").notNull().default("active"),
  notes: text("notes"),
  simulationCode: text("simulation_code"),
  /** Official site code, assigned when Super Admin approves the lot (LOT-000123). */
  siteCode: text("site_code"),
  latitude: numeric("latitude", { precision: 10, scale: 7 }),
  longitude: numeric("longitude", { precision: 10, scale: 7 }),
  googleMapsUrl: text("google_maps_url"),
  /** Lane settings: plates read below this confidence (%) are not filled in automatically. */
  anprMinConfidence: integer("anpr_min_confidence").notNull().default(80),
  /** How long (seconds) the last plate a lane camera sent stays on the entry/exit screen. */
  lanePlateHoldSeconds: integer("lane_plate_hold_seconds").notNull().default(90),
  /** A lane camera silent for longer than this (minutes) is shown as offline. */
  cameraOfflineMinutes: integer("camera_offline_minutes").notNull().default(10),
  /** Send an open command to the lane barrier when an entry is recorded or an exit is approved. */
  barrierAutoOpen: boolean("barrier_auto_open").notNull().default(true),
  /** Last time the on-site barrier agent of this lot asked for commands. */
  barrierAgentLastSeenAt: timestamp("barrier_agent_last_seen_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("parking_lots_simulation_code_unique").on(table.simulationCode)
    .where(sql`${table.simulationCode} is not null`),
  uniqueIndex("parking_lots_site_code_unique").on(table.siteCode)
    .where(sql`${table.siteCode} is not null`),
]);

export const insertParkingLotSchema = createInsertSchema(parkingLotsTable).omit({ id: true, createdAt: true });
export type InsertParkingLot = z.infer<typeof insertParkingLotSchema>;
export type ParkingLot = typeof parkingLotsTable.$inferSelect;
