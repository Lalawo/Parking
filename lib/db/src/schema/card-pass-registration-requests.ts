import { date, index, integer, numeric, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { partnersTable } from "./partners";
import { parkingLotsTable } from "./parking_lots";
import { usersTable } from "./users";
import { ticketsTable } from "./tickets";
import { cardPassPoliciesTable } from "./card-pass-policies";

export const cardPassRegistrationRequestsTable = pgTable("card_pass_registration_requests", {
  id: serial("id").primaryKey(),
  requestCode: text("request_code").notNull().unique(),
  requestType: text("request_type").notNull().default("issuance"),
  credentialType: text("credential_type").notNull(),
  partnerId: integer("partner_id").notNull().references(() => partnersTable.id, { onDelete: "restrict" }),
  lotId: integer("lot_id").notNull().references(() => parkingLotsTable.id, { onDelete: "restrict" }),
  createdBy: integer("created_by").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  parkingUserType: text("parking_user_type").notNull().default("employee"),
  employeeCode: text("employee_code"),
  department: text("department"),
  apartmentCode: text("apartment_code"),
  residencyType: text("residency_type"),
  affiliationCode: text("affiliation_code"),
  affiliationUnit: text("affiliation_unit"),
  relationshipValidUntil: date("relationship_valid_until", { mode: "string" }),
  verificationSource: text("verification_source"),
  verificationIssuer: text("verification_issuer"),
  plateNumber: text("plate_number").notNull(),
  vehicleType: text("vehicle_type").notNull(),
  ownerName: text("owner_name").notNull(),
  ownerPhone: text("owner_phone").notNull(),
  cardNumber: text("card_number"),
  rfid: text("rfid"),
  zone: text("zone"),
  startsAt: date("starts_at", { mode: "string" }).notNull(),
  termMonths: integer("term_months").notNull(),
  monthlyFee: numeric("monthly_fee", { precision: 12, scale: 2 }).notNull(),
  policyId: integer("policy_id").references(() => cardPassPoliciesTable.id, { onDelete: "set null" }),
  proposedPolicyId: integer("proposed_policy_id").references(() => cardPassPoliciesTable.id, { onDelete: "set null" }),
  policyProposalReason: text("policy_proposal_reason"),
  policyProposedBy: integer("policy_proposed_by").references(() => usersTable.id, { onDelete: "set null" }),
  policyProposedAt: timestamp("policy_proposed_at", { withTimezone: true }),
  status: text("status").notNull().default("submitted"),
  reviewedBy: integer("reviewed_by").references(() => usersTable.id, { onDelete: "set null" }),
  reviewNote: text("review_note"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  ticketId: integer("ticket_id").unique().references(() => ticketsTable.id, { onDelete: "restrict" }),
  issuedBy: integer("issued_by").references(() => usersTable.id, { onDelete: "set null" }),
  issuedAt: timestamp("issued_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("card_pass_registration_employee_scope_idx").on(table.lotId, table.employeeCode, table.status),
  index("card_pass_registration_apartment_scope_idx").on(table.lotId, table.apartmentCode, table.status),
]);

export type CardPassRegistrationRequest = typeof cardPassRegistrationRequestsTable.$inferSelect;
