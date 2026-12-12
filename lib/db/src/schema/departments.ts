import { createInsertSchema } from "drizzle-zod";
import { pgEnum, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const departmentStatusEnum = pgEnum("department_status", ["active", "inactive"]);

export const departmentsTable = pgTable("departments", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  status: departmentStatusEnum("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [
  uniqueIndex("departments_code_unique").on(table.code),
]);

export const insertDepartmentSchema = createInsertSchema(departmentsTable).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type InsertDepartment = z.infer<typeof insertDepartmentSchema>;
export type Department = typeof departmentsTable.$inferSelect;
