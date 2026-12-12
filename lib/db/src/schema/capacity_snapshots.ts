import { index, integer, numeric, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { parkingLotsTable } from "./parking_lots";
import { partnersTable } from "./partners";

export const capacitySnapshotsTable = pgTable("capacity_snapshots", {
  id: serial("id").primaryKey(),
  snapshotId: text("snapshot_id").notNull(),
  snapshotAt: timestamp("snapshot_at", { withTimezone: true }).notNull(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  vehicleType: text("vehicle_type").notNull(),
  capacity: integer("capacity"),
  occupied: integer("occupied").notNull(),
  available: integer("available"),
  utilizationPercent: numeric("utilization_percent", { precision: 6, scale: 2 }),
  unit: text("unit").notNull().default("vehicles"),
}, (table) => [
  uniqueIndex("capacity_snapshots_snapshot_lot_type_unique").on(table.snapshotId, table.lotId, table.vehicleType),
  index("capacity_snapshots_lot_time_idx").on(table.lotId, table.snapshotAt),
]);
