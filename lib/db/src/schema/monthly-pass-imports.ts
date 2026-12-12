import { index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { parkingLotsTable } from "./parking_lots";

export const monthlyPassImportBatchesTable = pgTable("monthly_pass_import_batches", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  totalRows: integer("total_rows").notNull(),
  importedCount: integer("imported_count").notNull(),
  rejectedCount: integer("rejected_count").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("monthly_pass_import_batches_lot_created_idx").on(table.lotId, table.createdAt),
]);

export const monthlyPassImportRowsTable = pgTable("monthly_pass_import_rows", {
  id: serial("id").primaryKey(),
  batchId: integer("batch_id").notNull().references(() => monthlyPassImportBatchesTable.id, { onDelete: "cascade" }),
  rowNumber: integer("row_number").notNull(),
  plateNumber: text("plate_number").notNull(),
  status: text("status").notNull(),
  rejectionReason: text("rejection_reason"),
}, (table) => [
  index("monthly_pass_import_rows_batch_idx").on(table.batchId),
]);

export const insertMonthlyPassImportBatchSchema = createInsertSchema(monthlyPassImportBatchesTable)
  .omit({ id: true, createdAt: true });
export const insertMonthlyPassImportRowSchema = createInsertSchema(monthlyPassImportRowsTable)
  .omit({ id: true });
export type InsertMonthlyPassImportBatch = z.infer<typeof insertMonthlyPassImportBatchSchema>;
export type InsertMonthlyPassImportRow = z.infer<typeof insertMonthlyPassImportRowSchema>;
export type MonthlyPassImportBatch = typeof monthlyPassImportBatchesTable.$inferSelect;
export type MonthlyPassImportRow = typeof monthlyPassImportRowsTable.$inferSelect;
