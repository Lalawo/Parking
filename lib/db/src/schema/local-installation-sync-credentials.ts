import { pgTable, serial, integer, text, timestamp, index } from "drizzle-orm/pg-core";
import { localInstallationsTable } from "./local-installations";
import { usersTable } from "./users";

export const localInstallationSyncCredentialsTable = pgTable("local_installation_sync_credentials", {
  id: serial("id").primaryKey(),
  installationId: integer("installation_id").notNull().references(() => localInstallationsTable.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdByUserId: integer("created_by_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedByUserId: integer("revoked_by_user_id").references(() => usersTable.id, { onDelete: "set null" }),
}, (table) => [
  index("local_installation_sync_credentials_installation_idx").on(table.installationId, table.revokedAt, table.createdAt),
]);

export type LocalInstallationSyncCredential = typeof localInstallationSyncCredentialsTable.$inferSelect;
