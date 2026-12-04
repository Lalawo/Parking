import { boolean, integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const vehicleCardPortalAccessTable = pgTable("vehicle_card_portal_access", {
  id: serial("id").primaryKey(),
  role: text("role").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  updatedBy: integer("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("vehicle_card_portal_access_role_unique").on(table.role)]);

export const vehicleCardSensitiveAccessTable = pgTable("vehicle_card_sensitive_access", {
  userId: integer("user_id").primaryKey().references(() => usersTable.id, { onDelete: "cascade" }),
  ownerDataEnabled: boolean("owner_data_enabled").notNull().default(false),
  paymentDataEnabled: boolean("payment_data_enabled").notNull().default(false),
  updatedBy: integer("updated_by").references(() => usersTable.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
