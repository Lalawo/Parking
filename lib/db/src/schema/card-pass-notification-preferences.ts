import { date, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const cardPassNotificationPreferencesTable = pgTable("card_pass_notification_preferences", {
  userId: integer("user_id").primaryKey().references(() => usersTable.id, { onDelete: "cascade" }),
  readFilter: text("read_filter").$type<"all" | "unread" | "read">().notNull().default("all"),
  fromDate: date("from_date", { mode: "string" }),
  toDate: date("to_date", { mode: "string" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
