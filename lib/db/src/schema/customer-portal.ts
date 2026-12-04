import { pgTable, serial, integer, text, timestamp, uniqueIndex, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";
import { customersTable } from "./customers";
import { organizationsTable } from "./organizations";
import { vehiclesTable } from "./vehicles";

/** Explicit, administrator-managed identity link. A customer account maps to exactly one owner scope. */
export const customerAccountLinksTable = pgTable("customer_account_links", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }).unique(),
  customerId: integer("customer_id").references(() => customersTable.id, { onDelete: "cascade" }).unique(),
  organizationId: integer("organization_id").references(() => organizationsTable.id, { onDelete: "cascade" }),
  createdBy: integer("created_by").references(() => usersTable.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("customer_account_link_exactly_one_scope", sql`num_nonnulls(${table.customerId}, ${table.organizationId}) = 1`),
]);

/** A business may only manage vehicles explicitly attached to its organization. */
export const customerBusinessVehiclesTable = pgTable("customer_business_vehicles", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id").notNull().references(() => organizationsTable.id, { onDelete: "cascade" }),
  vehicleId: integer("vehicle_id").notNull().references(() => vehiclesTable.id, { onDelete: "cascade" }),
  employeeName: text("employee_name").notNull(),
  employeeCode: text("employee_code"),
  employeeEmail: text("employee_email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("customer_business_vehicle_unique").on(table.vehicleId),
  index("customer_business_vehicles_org_idx").on(table.organizationId),
]);
