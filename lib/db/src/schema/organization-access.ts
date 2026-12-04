import { pgTable, serial, text, integer, timestamp, uniqueIndex, primaryKey, index } from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { parkingLotsTable } from "./parking_lots";
import { localInstallationsTable } from "./local-installations";
import { organizationsTable } from "./organizations";

export const organizationRelationshipsTable = pgTable("organization_relationships", {
  id: serial("id").primaryKey(),
  sourceOrganizationId: integer("source_organization_id").notNull().references(() => organizationsTable.id, { onDelete: "restrict" }),
  targetOrganizationId: integer("target_organization_id").notNull().references(() => organizationsTable.id, { onDelete: "restrict" }),
  relationshipType: text("relationship_type").notNull(),
  contractId: integer("contract_id"),
  validFrom: timestamp("valid_from", { withTimezone: true }).notNull().defaultNow(),
  validTo: timestamp("valid_to", { withTimezone: true }),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("organization_relationships_source_idx").on(table.sourceOrganizationId, table.status),
  index("organization_relationships_target_idx").on(table.targetOrganizationId, table.status),
  uniqueIndex("organization_relationships_unique").on(
    table.sourceOrganizationId,
    table.targetOrganizationId,
    table.relationshipType,
    table.validFrom,
  ),
]);

export const rolesTable = pgTable("roles", {
  id: serial("id").primaryKey(),
  roleCode: text("role_code").notNull().unique(),
  roleName: text("role_name").notNull(),
  description: text("description"),
  scopeType: text("scope_type").notNull(),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const permissionsTable = pgTable("permissions", {
  id: serial("id").primaryKey(),
  permissionCode: text("permission_code").notNull().unique(),
  description: text("description").notNull(),
  module: text("module").notNull(),
  status: text("status").notNull().default("active"),
});

export const rolePermissionsTable = pgTable("role_permissions", {
  roleId: integer("role_id").notNull().references(() => rolesTable.id, { onDelete: "restrict" }),
  permissionId: integer("permission_id").notNull().references(() => permissionsTable.id, { onDelete: "restrict" }),
}, (table) => [primaryKey({ columns: [table.roleId, table.permissionId] })]);

export const userRoleAssignmentsTable = pgTable("user_role_assignments", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  roleId: integer("role_id").notNull().references(() => rolesTable.id, { onDelete: "restrict" }),
  organizationId: integer("organization_id").references(() => organizationsTable.id, { onDelete: "restrict" }),
  provinceCode: text("province_code"),
  siteId: integer("site_id").references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  localInstallationId: integer("local_installation_id").references(() => localInstallationsTable.id, { onDelete: "restrict" }),
  validFrom: timestamp("valid_from", { withTimezone: true }).notNull().defaultNow(),
  validTo: timestamp("valid_to", { withTimezone: true }),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("user_role_assignments_user_idx").on(table.userId, table.status),
  index("user_role_assignments_scope_idx").on(table.organizationId, table.siteId, table.localInstallationId),
]);

export type OrganizationRelationship = typeof organizationRelationshipsTable.$inferSelect;
export type Role = typeof rolesTable.$inferSelect;
export type Permission = typeof permissionsTable.$inferSelect;
export type UserRoleAssignment = typeof userRoleAssignmentsTable.$inferSelect;
