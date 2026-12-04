import { pgTable, serial, text, integer, timestamp, pgEnum } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { parkingLotsTable } from "./parking_lots";

export const zoneTypeEnum = pgEnum("zone_type", ["indoor", "outdoor", "underground", "rooftop"]);

export const zonesTable = pgTable("zones", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  floor: text("floor").notNull().default("1"),
  zoneType: zoneTypeEnum("zone_type").notNull().default("indoor"),
  capacity: integer("capacity").notNull().default(0),
  motorbikeCapacity: integer("motorbike_capacity").notNull().default(0),
  carCapacity: integer("car_capacity").notNull().default(0),
  description: text("description"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertZoneSchema = createInsertSchema(zonesTable).omit({ id: true, createdAt: true });
export type InsertZone = z.infer<typeof insertZoneSchema>;
export type Zone = typeof zonesTable.$inferSelect;
