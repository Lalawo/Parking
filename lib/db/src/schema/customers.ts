import { pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const customerKindEnum = ["identified", "anonymous"] as const;
export const customersTable = pgTable("customers", {
  id: serial("id").primaryKey(),
  customerKind: text("customer_kind").notNull().default("anonymous"),
  name: text("name"),
  phone: text("phone"),
  email: text("email"),
  sourceKey: text("source_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("customers_source_key_unique").on(table.sourceKey)]);
