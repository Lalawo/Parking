import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { parkingLotsTable } from "./parking_lots";
import { devicesTable } from "./devices";
import { iotGatewaysTable } from "./iot_gateways";
import { platformMasterRecordsTable } from "./platform-master-data";

/**
 * Site and Parking Lot deployment by Parking Model (steps 2–5 of the deployment workflow).
 * `parking_lot_models` records which published Parking Model version a lot was built from, with a snapshot of it;
 * `parking_lot_device_requirements` is the device list generated from that model, one row per device to install,
 * and which physical device (or Device Gateway) from the lot's inventory was assigned to it.
 */
export const parkingLotModelsTable = pgTable("parking_lot_models", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "cascade" }),
  modelRecordId: integer("model_record_id").references(() => platformMasterRecordsTable.id, { onDelete: "set null" }),
  modelCode: text("model_code").notNull(),
  modelName: text("model_name").notNull(),
  modelVersion: integer("model_version").notNull(),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  appliedBy: integer("applied_by"),
  appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("parking_lot_models_lot_idx").on(table.lotId),
]);

export const parkingLotDeviceRequirementsTable = pgTable("parking_lot_device_requirements", {
  id: serial("id").primaryKey(),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "cascade" }),
  lineNo: integer("line_no").notNull(),
  deviceTypeRecordId: integer("device_type_record_id"),
  deviceTypeCode: text("device_type_code"),
  deviceTypeName: text("device_type_name").notNull(),
  deviceCategory: text("device_category"),
  required: boolean("required").notNull().default(true),
  /** site | lot | lane */
  scope: text("scope").notNull(),
  laneKey: text("lane_key"),
  laneDirection: text("lane_direction"),
  profileRecordId: integer("profile_record_id"),
  profileName: text("profile_name"),
  compatibility: text("compatibility"),
  assignedDeviceId: integer("assigned_device_id").references(() => devicesTable.id, { onDelete: "set null" }),
  /** Edge computers and controllers are Device Gateways (iot_gateways), not rows of `devices`. */
  assignedGatewayId: integer("assigned_gateway_id").references(() => iotGatewaysTable.id, { onDelete: "set null" }),
  assignedBy: integer("assigned_by"),
  assignedAt: timestamp("assigned_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("parking_lot_device_requirements_line_idx").on(table.lotId, table.lineNo),
  index("parking_lot_device_requirements_device_idx").on(table.assignedDeviceId),
]);

/**
 * Device stock (Kho thiết bị): devices bought and declared before any lot. A stock item has a Device Type from the
 * catalog (the same type a Parking Model's part C asks for), so step 5 of the deployment offers it on matching lines.
 * Assigning it installs it: a `devices` row (or Device Gateway for Edge computers) is created in the lot and wired to
 * the lane; the stock item keeps the link and turns `installed`.
 */
export const deviceStockTable = pgTable("device_stock", {
  id: serial("id").primaryKey(),
  deviceTypeRecordId: integer("device_type_record_id").references(() => platformMasterRecordsTable.id, { onDelete: "set null" }),
  deviceTypeCode: text("device_type_code").notNull(),
  deviceTypeName: text("device_type_name").notNull(),
  deviceCategory: text("device_category"),
  name: text("name").notNull(),
  vendor: text("vendor"),
  model: text("model"),
  serialNumber: text("serial_number"),
  macAddress: text("mac_address"),
  ipAddress: text("ip_address"),
  port: integer("port"),
  protocol: text("protocol"),
  firmwareVersion: text("firmware_version"),
  note: text("note"),
  /** in_stock | installed */
  status: text("status").notNull().default("in_stock"),
  installedDeviceId: integer("installed_device_id").references(() => devicesTable.id, { onDelete: "set null" }),
  installedGatewayId: integer("installed_gateway_id").references(() => iotGatewaysTable.id, { onDelete: "set null" }),
  installedLotId: integer("installed_lot_id").references(() => parkingLotsTable.id, { onDelete: "set null" }),
  installedAt: timestamp("installed_at", { withTimezone: true }),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("device_stock_serial_unique").on(table.serialNumber).where(sql`${table.serialNumber} is not null and ${table.serialNumber} <> ''`),
  index("device_stock_status_idx").on(table.status, table.deviceTypeCode),
]);
