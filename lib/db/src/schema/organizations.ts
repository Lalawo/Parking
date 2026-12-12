import { pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

export const organizationsTable = pgTable("organizations", {
  id: serial("id").primaryKey(),
  organizationCode: text("organization_code").notNull().unique(),
  organizationName: text("organization_name").notNull(),
  organizationType: text("organization_type").notNull().default("operator"),
  taxCode: text("tax_code"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  address: text("address").notNull().default(""),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export type Organization = typeof organizationsTable.$inferSelect;
