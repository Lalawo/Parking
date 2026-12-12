import { pgTable, serial, text, integer, timestamp, pgEnum } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { partnersTable } from "./partners";
import { parkingLotsTable } from "./parking_lots";

export const staffRoleEnum = pgEnum("staff_role", ["parking_manager", "supervisor", "operator", "security", "cashier", "technician"]);
export const shiftEnum = pgEnum("shift", ["morning", "afternoon", "night"]);
export const staffStatusEnum = pgEnum("staff_status", ["active", "inactive", "suspended", "on_leave"]);

export const staffTable = pgTable("staff", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  employeeId: text("employee_id").notNull().unique(),
  phone: text("phone").notNull(),
  email: text("email").notNull(),
  role: staffRoleEnum("role").notNull(),
  lotId: integer("lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  partnerId: integer("partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  shift: shiftEnum("shift").notNull().default("morning"),
  status: staffStatusEnum("status").notNull().default("active"),
  passwordHash: text("password_hash"),
  lastLogin: timestamp("last_login"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertStaffSchema = createInsertSchema(staffTable).omit({ id: true, createdAt: true });
export type InsertStaff = z.infer<typeof insertStaffSchema>;
export type Staff = typeof staffTable.$inferSelect;
