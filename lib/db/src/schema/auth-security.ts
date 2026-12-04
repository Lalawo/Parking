import { pgTable, text, integer, timestamp, index, serial, boolean, pgEnum, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";

export const authSessionsTable = pgTable("auth_sessions", {
  id: serial("id").notNull(),
  tokenHash: text("token_hash").primaryKey(),
  userId: integer("user_id").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export const authMfaPolicyRequestStatusEnum = pgEnum("auth_mfa_policy_request_status", ["pending_review", "approved", "rejected"]);

export const userMfaCredentialsTable = pgTable("user_mfa_credentials", {
  userId: integer("user_id").primaryKey().references(() => usersTable.id, { onDelete: "cascade" }),
  secretCiphertext: text("secret_ciphertext").notNull(),
  secretIv: text("secret_iv").notNull(),
  secretTag: text("secret_tag").notNull(),
  enabledAt: timestamp("enabled_at", { withTimezone: true }),
  lastTotpCounter: integer("last_totp_counter").notNull().default(-1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const userMfaRecoveryCodesTable = pgTable("user_mfa_recovery_codes", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  usedAt: timestamp("used_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("user_mfa_recovery_code_hash_unique").on(table.codeHash),
  index("user_mfa_recovery_user_idx").on(table.userId, table.usedAt),
]);

export const authMfaPolicyTable = pgTable("auth_mfa_policy", {
  id: integer("id").primaryKey().default(1),
  requireMfa: boolean("require_mfa").notNull().default(false),
  requiredRoles: text("required_roles").array().notNull().default(["super_admin"]),
  version: integer("version").notNull().default(1),
  approvedBy: integer("approved_by").references(() => usersTable.id, { onDelete: "set null" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const authMfaPolicyRequestsTable = pgTable("auth_mfa_policy_requests", {
  id: serial("id").primaryKey(),
  requireMfa: boolean("require_mfa").notNull(),
  requiredRoles: text("required_roles").array().notNull(),
  status: authMfaPolicyRequestStatusEnum("status").notNull().default("pending_review"),
  requestedBy: integer("requested_by").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  reviewedBy: integer("reviewed_by").references(() => usersTable.id, { onDelete: "set null" }),
  requestReason: text("request_reason").notNull(),
  reviewReason: text("review_reason"),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("auth_mfa_policy_one_pending_request").on(table.status).where(sql`${table.status} = 'pending_review'`),
  index("auth_mfa_policy_requests_history_idx").on(table.createdAt, table.id),
]);

export const apiAuditLogsTable = pgTable("api_audit_logs", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  actorUserId: integer("actor_user_id"),
  action: text("action").notNull(),
  resource: text("resource").notNull(),
  resourceId: text("resource_id"),
  outcome: text("outcome").notNull(),
  ipAddress: text("ip_address"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("api_audit_logs_portal_access_history_idx")
    .on(table.action, table.createdAt.desc(), table.id.desc())
    .where(sql`${table.resource} = 'portal_access' AND ${table.action} IN ('portal_access.card_pass_changed', 'portal_access.parking360_changed')`),
]);
