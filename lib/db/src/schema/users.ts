import { pgTable, serial, text, integer, timestamp, pgEnum, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { partnersTable } from "./partners";
import { parkingLotsTable } from "./parking_lots";

export const userRoleEnum = pgEnum("user_role", ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin", "support_noc", "individual_customer", "business_customer_admin"]);
export const userStatusEnum = pgEnum("user_status", ["active", "inactive", "suspended"]);
export const supportAccessStatusEnum = pgEnum("support_access_status", ["requested", "approved", "rejected", "revoked", "expired"]);

export const usersTable = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: userRoleEnum("role").notNull().default("staff"),
  preferredPortalRole: userRoleEnum("preferred_portal_role"),
  partnerId: integer("partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  parkingLotId: integer("parking_lot_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  assignedProvinces: text("assigned_provinces").array().notNull().default([]),
  assignedLanes: text("assigned_lanes").array().notNull().default([]),
  status: userStatusEnum("status").notNull().default("active"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const supportAccessGrantsTable = pgTable("support_access_grants", {
  id: serial("id").primaryKey(),
  requesterId: integer("requester_id").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  reason: text("reason").notNull(),
  status: supportAccessStatusEnum("status").notNull().default("requested"),
  approvedBy: integer("approved_by").references(() => usersTable.id, { onDelete: "restrict" }),
  rejectedBy: integer("rejected_by").references(() => usersTable.id, { onDelete: "restrict" }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  rejectedAt: timestamp("rejected_at", { withTimezone: true }),
  rejectionReason: text("rejection_reason"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("support_access_one_pending_per_requester_lot_unique")
    .on(table.requesterId, table.lotId)
    .where(sql`${table.status} = 'requested'`),
  index("support_access_grants_active_idx").on(table.requesterId, table.lotId, table.expiresAt)
    .where(sql`${table.status} = 'approved'`),
]);

export const supportAccessSlaSettingsTable = pgTable("support_access_sla_settings", {
  id: integer("id").primaryKey().default(1),
  overdueAfterMinutes: integer("overdue_after_minutes").notNull().default(30),
  updatedBy: integer("updated_by").references(() => usersTable.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("support_access_sla_settings_singleton_check", sql`${table.id} = 1`),
  check("support_access_sla_settings_minutes_check", sql`${table.overdueAfterMinutes} BETWEEN 1 AND 1440`),
]);

export const insertUserSchema = createInsertSchema(usersTable).omit({ id: true, createdAt: true });
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;
