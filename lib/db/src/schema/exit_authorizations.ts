import { pgTable, serial, text, integer, timestamp, jsonb, uniqueIndex, index, pgEnum } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { parkingSessionsTable } from "./parking_sessions";
import { parkingLotsTable } from "./parking_lots";
import { parkingGatesTable } from "./parking_gates";
import { paymentOrdersTable } from "./payment_orders";
import { transactionsTable } from "./transactions";
import { usersTable } from "./users";
import { devicesTable } from "./devices";

export const exitAuthorizationStatusEnum = pgEnum("exit_authorization_status", [
  "pending_manual_review", "manual_approved", "barrier_open_confirmed", "vehicle_passed", "completed", "denied", "device_error",
]);

export const exitAuthorizationsTable = pgTable("exit_authorizations", {
  id: serial("id").primaryKey(),
  sessionId: integer("session_id").notNull().references(() => parkingSessionsTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  laneKey: text("lane_key").notNull(),
  gateId: integer("gate_id").notNull().references(() => parkingGatesTable.id, { onDelete: "restrict" }),
  controllerDeviceId: integer("controller_device_id").notNull().references(() => devicesTable.id, { onDelete: "restrict" }),
  paymentOrderId: integer("payment_order_id").references(() => paymentOrdersTable.id, { onDelete: "restrict" }),
  transactionId: integer("transaction_id").references(() => transactionsTable.id, { onDelete: "restrict" }),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  status: exitAuthorizationStatusEnum("status").notNull().default("pending_manual_review"),
  gatewayState: text("gateway_state").notNull().default("not_configured"),
  requestedBy: integer("requested_by").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  approvedBy: integer("approved_by").references(() => usersTable.id, { onDelete: "restrict" }),
  approvalReason: text("approval_reason"),
  barrierOpenedBy: integer("barrier_opened_by").references(() => usersTable.id, { onDelete: "restrict" }),
  vehiclePassedBy: integer("vehicle_passed_by").references(() => usersTable.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("exit_authorizations_one_open_per_session").on(table.sessionId)
    .where(sql`${table.status} in ('pending_manual_review','manual_approved','barrier_open_confirmed','vehicle_passed','device_error')`),
  uniqueIndex("exit_authorizations_one_open_per_gate").on(table.gateId)
    .where(sql`${table.status} in ('pending_manual_review','manual_approved','barrier_open_confirmed','vehicle_passed','device_error')`),
  index("exit_authorizations_lot_status_idx").on(table.lotId, table.status, table.createdAt),
]);

export const exitAuthorizationEventsTable = pgTable("exit_authorization_events", {
  id: serial("id").primaryKey(),
  authorizationId: integer("authorization_id").notNull().references(() => exitAuthorizationsTable.id, { onDelete: "restrict" }),
  eventKey: text("event_key").notNull().unique(),
  eventType: text("event_type").notNull(),
  actorUserId: integer("actor_user_id").references(() => usersTable.id, { onDelete: "restrict" }),
  reason: text("reason"),
  details: jsonb("details").$type<Record<string, unknown>>(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("exit_authorization_events_auth_time_idx").on(table.authorizationId, table.occurredAt),
]);
