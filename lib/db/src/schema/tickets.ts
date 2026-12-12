import { pgTable, serial, text, integer, numeric, timestamp, date, pgEnum, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { partnersTable } from "./partners";
import { parkingLotsTable } from "./parking_lots";
import { customersTable } from "./customers";
import { cardPassPoliciesTable } from "./card-pass-policies";

export const ticketTypeEnum = pgEnum("ticket_type", ["hourly", "daily", "monthly", "free"]);
export const ticketStatusEnum = pgEnum("ticket_status", ["active", "completed", "cancelled", "overstay"]);

export const ticketsTable = pgTable("tickets", {
  id: serial("id").primaryKey(),
  ticketNumber: text("ticket_number").notNull().unique(),
  sessionId: integer("session_id"),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  plateNumber: text("plate_number").notNull(),
  vehicleType: text("vehicle_type").notNull().default("car"),
  ticketType: ticketTypeEnum("ticket_type").notNull().default("hourly"),
  cardPassPolicyId: integer("card_pass_policy_id").references(() => cardPassPoliciesTable.id, { onDelete: "set null" }),
  entryGateId: integer("entry_gate_id"),
  exitGateId: integer("exit_gate_id"),
  entryTime: timestamp("entry_time").notNull().defaultNow(),
  exitTime: timestamp("exit_time"),
  durationMinutes: integer("duration_minutes"),
  feeAmount: numeric("fee_amount", { precision: 12, scale: 2 }),
  paymentMethod: text("payment_method"),
  paymentStatus: text("payment_status").notNull().default("pending"),
  operatorId: integer("operator_id"),
  status: ticketStatusEnum("status").notNull().default("active"),
  ownerName: text("owner_name"),
  ownerPhone: text("owner_phone"),
  parkingUserType: text("parking_user_type"),
  employeeCode: text("employee_code"),
  department: text("department"),
  apartmentCode: text("apartment_code"),
  residencyType: text("residency_type"),
  affiliationCode: text("affiliation_code"),
  affiliationUnit: text("affiliation_unit"),
  relationshipValidUntil: date("relationship_valid_until", { mode: "string" }),
  customerId: integer("customer_id").references(() => customersTable.id, { onDelete: "set null" }),
  cardNumber: text("card_number"),
  rfid: text("rfid"),
  zone: text("zone"),
  monthlyFee: numeric("monthly_fee", { precision: 12, scale: 2 }),
  startsAt: date("starts_at", { mode: "string" }),
  expiresAt: date("expires_at", { mode: "string" }),
  membershipStatus: text("membership_status"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("tickets_monthly_employee_group_idx").on(table.lotId, table.employeeCode, table.ticketType, table.membershipStatus),
  index("tickets_monthly_apartment_group_idx").on(table.lotId, table.apartmentCode, table.ticketType, table.membershipStatus),
]);

export const insertTicketSchema = createInsertSchema(ticketsTable).omit({ id: true, createdAt: true });
export type InsertTicket = z.infer<typeof insertTicketSchema>;
export type Ticket = typeof ticketsTable.$inferSelect;
