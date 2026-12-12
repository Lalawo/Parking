import { index, integer, jsonb, pgTable, serial, timestamp } from "drizzle-orm/pg-core";
import { localInstallationsTable } from "./local-installations";

export const localCoreDiagnosticsTable = pgTable("local_core_diagnostics", {
  installationId: integer("installation_id")
    .primaryKey()
    .references(() => localInstallationsTable.id, { onDelete: "cascade" }),
  agentReportedAt: timestamp("agent_reported_at", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  checks: jsonb("checks").notNull(),
});

export const localCoreDiagnosticHistoryTable = pgTable("local_core_diagnostic_history", {
  id: serial("id").primaryKey(),
  installationId: integer("installation_id")
    .notNull()
    .references(() => localInstallationsTable.id, { onDelete: "cascade" }),
  agentReportedAt: timestamp("agent_reported_at", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  checks: jsonb("checks").notNull(),
}, (table) => [
  index("local_core_diagnostic_history_installation_received_idx").on(table.installationId, table.receivedAt),
  index("local_core_diagnostic_history_received_idx").on(table.receivedAt),
]);
