import { pgTable, serial, text, integer, numeric, timestamp, boolean, uniqueIndex, check, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { partnersTable } from "./partners";
import { parkingLotsTable } from "./parking_lots";
import { usersTable } from "./users";
import { organizationsTable } from "./organizations";

export const organizationContactsTable = pgTable("organization_contacts", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  title: text("title"),
  email: text("email"),
  phone: text("phone"),
  isPrimary: boolean("is_primary").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const partnerContractsTable = pgTable("partner_contracts", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  contractCode: text("contract_code").notNull().unique(),
  servicePackage: text("service_package").notNull(),
  startDate: timestamp("start_date", { withTimezone: true }).notNull(),
  endDate: timestamp("end_date", { withTimezone: true }).notNull(),
  platformFee: numeric("platform_fee", { precision: 14, scale: 2 }).notNull().default("0"),
  feePaymentStatus: text("fee_payment_status").notNull().default("unpaid"),
  status: text("status").notNull().default("active"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const organizationSiteRolesTable = pgTable("organization_site_roles", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id").references(() => partnersTable.id, { onDelete: "restrict" }),
  organizationId: integer("organization_id").references(() => organizationsTable.id, { onDelete: "restrict" }),
  parkingLotId: integer("parking_lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  relationshipRole: text("relationship_role").notNull(),
  isPrimaryManager: boolean("is_primary_manager").notNull().default(false),
  validFrom: timestamp("valid_from", { withTimezone: true }).notNull().defaultNow(),
  validTo: timestamp("valid_to", { withTimezone: true }),
  status: text("status").notNull().default("active"),
  changedBy: integer("changed_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("organization_site_role_subject_check", sql`${table.partnerId} is not null or ${table.organizationId} is not null`),
  check("organization_site_role_dates_check", sql`${table.validTo} is null or ${table.validTo} > ${table.validFrom}`),
  check("organization_site_role_type_check", sql`${table.relationshipRole} in ('owner', 'investor', 'operator', 'franchise', 'service')`),
  index("organization_site_role_org_idx").on(table.organizationId, table.status),
  index("organization_site_role_lot_idx").on(table.parkingLotId, table.status),
  uniqueIndex("organization_site_role_unique").on(table.organizationId, table.parkingLotId, table.relationshipRole)
    .where(sql`${table.organizationId} is not null and ${table.status} = 'active' and ${table.validTo} is null`),
  uniqueIndex("organization_site_partner_role_unique").on(table.partnerId, table.parkingLotId, table.relationshipRole)
    .where(sql`${table.partnerId} is not null and ${table.status} = 'active' and ${table.validTo} is null`),
  uniqueIndex("organization_site_primary_manager_open_unique").on(table.parkingLotId)
    .where(sql`${table.isPrimaryManager} and ${table.status} = 'active' and ${table.validTo} is null`),
]);

export const organizationUsersTable = pgTable("organization_users", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  role: text("role").notNull(),
  dataScope: text("data_scope").notNull().default("organization"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("organization_user_unique").on(table.partnerId, table.userId)]);

export const partnerDocumentsTable = pgTable("partner_documents", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  contractId: integer("contract_id"),
  fileName: text("file_name").notNull(),
  objectPath: text("object_path").notNull(),
  contentType: text("content_type").notNull(),
  uploadedBy: integer("uploaded_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const partnerStatusHistoryTable = pgTable("partner_status_history", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  fromStatus: text("from_status"),
  toStatus: text("to_status").notNull(),
  changedBy: integer("changed_by"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
