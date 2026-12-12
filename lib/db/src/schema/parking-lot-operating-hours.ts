import { index, integer, jsonb, pgTable, serial, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { parkingLotsTable } from "./parking_lots";
import { usersTable } from "./users";

export type OperatingHoursDay = {
  dayOfWeek: number;
  isOpen: boolean;
  openTime: string | null;
  closeTime: string | null;
};

export type OperatingHoursException = {
  date: string;
  label: string;
  isOpen: boolean;
  openTime: string | null;
  closeTime: string | null;
};

export const parkingLotOperatingHoursTable = pgTable("parking_lot_operating_hours", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  weeklySchedule: jsonb("weekly_schedule").$type<OperatingHoursDay[]>().notNull(),
  exceptions: jsonb("exceptions").$type<OperatingHoursException[]>().notNull().default([]),
  version: integer("version").notNull().default(1),
  updatedBy: integer("updated_by").references(() => usersTable.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("parking_lot_operating_hours_lot_unique").on(table.lotId),
]);

export const parkingLotOperatingHoursHistoryTable = pgTable("parking_lot_operating_hours_history", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  version: integer("version").notNull(),
  weeklySchedule: jsonb("weekly_schedule").$type<OperatingHoursDay[]>().notNull(),
  exceptions: jsonb("exceptions").$type<OperatingHoursException[]>().notNull(),
  actorUserId: integer("actor_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("parking_lot_operating_hours_history_lot_created_idx").on(table.lotId, table.createdAt),
]);

export type ParkingLotOperatingHours = typeof parkingLotOperatingHoursTable.$inferSelect;
export type ParkingLotOperatingHoursHistory = typeof parkingLotOperatingHoursHistoryTable.$inferSelect;
