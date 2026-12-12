import { pgTable, integer, varchar, timestamp } from "drizzle-orm/pg-core";
import { localInstallationsTable } from "./local-installations";

export const localCoreDiagnosticRejectionsTable = pgTable("local_core_diagnostic_rejections", {
  installationId: integer("installation_id")
    .primaryKey()
    .references(() => localInstallationsTable.id, { onDelete: "cascade" }),
  field: varchar("field", { length: 160 }).notNull(),
  reason: varchar("reason", { length: 120 }).notNull(),
  rejectedAt: timestamp("rejected_at", { withTimezone: true }).notNull().defaultNow(),
});
