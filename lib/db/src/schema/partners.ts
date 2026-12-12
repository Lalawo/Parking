import { pgTable, serial, text, numeric, integer, timestamp, pgEnum, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { sql } from "drizzle-orm";
import { organizationsTable } from "./organizations";

export const partnerStatusEnum = pgEnum("partner_status", ["active", "suspended", "pending", "rejected"]);

export const partnersTable = pgTable("partners", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id").references(() => organizationsTable.id, { onDelete: "restrict" }),
  partnerCode: text("partner_code"),
  partnerType: text("partner_type").notNull().default("operator"),
  companyName: text("company_name").notNull(),
  taxCode: text("tax_code").notNull(),
  address: text("address").notNull(),
  city: text("city").notNull(),
  contactPerson: text("contact_person").notNull(),
  phone: text("phone").notNull(),
  email: text("email").notNull(),
  commissionRate: numeric("commission_rate", { precision: 5, scale: 2 }).notNull().default("10"),
  status: partnerStatusEnum("status").notNull().default("pending"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("partners_partner_code_unique").on(table.partnerCode),
  uniqueIndex("partners_organization_id_unique").on(table.organizationId).where(sql`${table.organizationId} is not null`),
]);

export const insertPartnerSchema = createInsertSchema(partnersTable).omit({ id: true, createdAt: true });
export type InsertPartner = z.infer<typeof insertPartnerSchema>;
export type Partner = typeof partnersTable.$inferSelect;
