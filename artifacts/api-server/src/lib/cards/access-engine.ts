import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import {
  accessProfileRulesTable, cardAccessDecisionsTable, cardAccessEventsTable, cardAssignmentsTable, cardProductsTable, cardTypesTable,
  cardsTable, entitlementCardsTable, entitlementSchedulesTable, entitlementSitesTable, entitlementUsageTable, entitlementVehiclesTable,
  parkingEntitlementsTable, parkingLotsTable, parkingSessionsTable, ticketsTable, vehiclesTable,
  type Card, type CardAssignment, type ParkingEntitlement,
} from "@workspace/db";
import { checkMonthlyPass } from "../monthly-pass-access";
import {
  BLOCKED_CARD_REASON, CARD_STATUS_LABELS, DECISION_LABELS, ENTITLEMENT_TYPE_LABELS, REASON_LABELS, compactPlate, compactPlateSql,
  fail, fingerprintOf, formatVnDate, maskUid, normalizePlate, normalizeUid, vnClock, vnDate, when, type Executor,
} from "./common";
import { effectiveRules, type EffectiveRules } from "./policy";
import { holderNames, plateBlacklisted } from "./subjects";
import { writeEntitlementHistory } from "./entitlements";

/**
 * Parking Access Engine (TQ-60..66). Never opens on a UID alone: card → status → assignment → entitlement
 * → site/lane/direction/schedule → blacklist → plate → concurrency/usage. Read-only except the usage log.
 */

export const CREDENTIAL_TYPES = ["RFID", "NFC", "QR", "UHF", "PLATE"] as const;
export type CredentialType = typeof CREDENTIAL_TYPES[number];
export type Direction = "ENTRY" | "EXIT" | "LOOKUP";
export type AccessInput = {
  lotId: number;
  laneKey?: string | null;
  direction: Direction;
  credentialType: CredentialType;
  credential?: string | null;
  credentialFingerprint?: string | null;
  plateNumber?: string | null;
  vehicleType?: string | null;
  at?: Date;
};
export type AccessCheck = { key: string; ok: boolean; detail: string };
export type AccessEvaluation = {
  decision: "GRANTED" | "DENIED" | "PENDING_REVIEW";
  decisionLabel: string;
  reasonCode: string;
  reasonLabel: string;
  message: string;
  checks: AccessCheck[];
  policyVersion: string;
  coversParkingFee: boolean;
  credentialFingerprint: string;
  credentialHint: string | null;
  card: null | { id: number; cardCode: string; status: string; statusLabel: string; uidMasked: string | null; productName: string | null; cardTypeName: string | null };
  assignment: null | { id: number; targetType: string; lotId: number; validFrom: Date; validTo: Date | null; apartmentCode: string | null; employeeCode: string | null };
  entitlement: null | {
    id: number; entitlementCode: string; entitlementType: string; typeLabel: string; validFrom: Date; validTo: Date | null;
    ticketId: number | null; ticketNumber: string | null; coversParkingFee: boolean; plates: string[]; maxConcurrent: number; usedCount: number; maxUses: number | null;
  };
  legacyPass: null | { id: number; ticketNumber: string; plateNumber: string; ownerName: string | null; expiresAt: string | null };
  holder: null | { name: string; phone: string | null };
  allowedPlates: string[];
  warnings: string[];
};

type TicketRow = typeof ticketsTable.$inferSelect;
type Candidate = {
  ent: ParkingEntitlement;
  ticket: TicketRow | null;
  sites: number[];
  plates: string[];
  rules: Array<{ ruleType: string; ruleValue: string }>;
  schedules: Array<{ daysOfWeek: string; startTime: string; endTime: string }>;
  explicit: boolean;
};

const ENT_FAILURE_RANK: Record<string, number> = {
  ENTITLEMENT_REVOKED: 1, ENTITLEMENT_SUSPENDED: 2, ENTITLEMENT_EXPIRED: 3, ENTITLEMENT_NOT_STARTED: 4,
  SITE_NOT_PERMITTED: 5, DIRECTION_NOT_PERMITTED: 6, LANE_NOT_PERMITTED: 7, VEHICLE_TYPE_NOT_PERMITTED: 8, OUTSIDE_SCHEDULE: 9, USAGE_LIMIT: 10,
};

function inSchedule(daysOfWeek: string, startTime: string, endTime: string, clock: { weekday: number; time: string }) {
  const days = daysOfWeek.split(",").map((day) => Number(day.trim()));
  if (startTime <= endTime) return days.includes(clock.weekday) && clock.time >= startTime && clock.time <= endTime;
  // Overnight window (e.g. 22:00–06:00): the part after midnight belongs to the previous day.
  const previous = clock.weekday === 1 ? 7 : clock.weekday - 1;
  return (days.includes(clock.weekday) && clock.time >= startTime) || (days.includes(previous) && clock.time <= endTime);
}
/** Access-profile SCHEDULE rule value: "1,2,3,4,5@07:00-19:00". */
function scheduleRuleMatches(value: string, clock: { weekday: number; time: string }) {
  const match = value.match(/^([1-7](?:,[1-7])*)@(\d{2}:\d{2})-(\d{2}:\d{2})$/);
  return match ? inSchedule(match[1], match[2], match[3], clock) : true;
}

function ticketProblem(ticket: TicketRow, today: string): { code: string; detail: string } | null {
  if (ticket.membershipStatus === "cancelled" || ticket.status === "cancelled") return { code: "ENTITLEMENT_REVOKED", detail: `Vé tháng ${ticket.ticketNumber} đã hủy.` };
  if (ticket.membershipStatus === "suspended") return { code: "ENTITLEMENT_SUSPENDED", detail: `Vé tháng ${ticket.ticketNumber} đang tạm khóa.` };
  if (ticket.membershipStatus !== "active" || ticket.status !== "active") return { code: "ENTITLEMENT_SUSPENDED", detail: `Vé tháng ${ticket.ticketNumber} không ở trạng thái hoạt động.` };
  if (ticket.relationshipValidUntil && ticket.relationshipValidUntil < today) return { code: "ENTITLEMENT_EXPIRED", detail: "Quan hệ cư dân/nhân viên của vé tháng đã hết hiệu lực." };
  if (ticket.expiresAt && ticket.expiresAt < today) return { code: "ENTITLEMENT_EXPIRED", detail: `Vé tháng hết hạn ngày ${formatVnDate(ticket.expiresAt)}.` };
  if (ticket.startsAt && ticket.startsAt > today) return { code: "ENTITLEMENT_NOT_STARTED", detail: `Vé tháng hiệu lực từ ${formatVnDate(ticket.startsAt)}.` };
  return null;
}

function evaluateCandidate(candidate: Candidate, input: AccessInput, now: Date): { code: string; detail: string } | null {
  const { ent } = candidate;
  if (ent.status === "REVOKED") return { code: "ENTITLEMENT_REVOKED", detail: `Quyền ${ent.entitlementCode} đã bị thu hồi.` };
  if (ent.status === "SUSPENDED") return { code: "ENTITLEMENT_SUSPENDED", detail: `Quyền ${ent.entitlementCode} đang tạm ngưng.` };
  if (candidate.ticket) {
    const problem = ticketProblem(candidate.ticket, vnDate(now));
    if (problem) return problem;
  } else {
    if (ent.status === "EXPIRED" || (ent.validTo && ent.validTo <= now)) return { code: "ENTITLEMENT_EXPIRED", detail: `Quyền ${ent.entitlementCode} hết hạn ${formatVnDate(ent.validTo)}.` };
    if (ent.validFrom > now) return { code: "ENTITLEMENT_NOT_STARTED", detail: `Quyền ${ent.entitlementCode} hiệu lực từ ${formatVnDate(ent.validFrom)}.` };
  }
  if (!candidate.sites.includes(input.lotId)) return { code: "SITE_NOT_PERMITTED", detail: `Quyền ${ent.entitlementCode} không áp dụng cho bãi này.` };
  const byType = (type: string) => candidate.rules.filter((rule) => rule.ruleType === type).map((rule) => rule.ruleValue.trim().toUpperCase());
  const directions = byType("DIRECTION");
  if (input.direction !== "LOOKUP" && directions.length && !directions.includes(input.direction)) {
    return { code: "DIRECTION_NOT_PERMITTED", detail: `Chỉ được phép chiều ${directions.join(", ")}.` };
  }
  const lane = input.laneKey?.toUpperCase();
  const lanes = byType("LANE");
  if (lane && lanes.length && !lanes.includes(lane)) return { code: "LANE_NOT_PERMITTED", detail: "Làn này không có trong hồ sơ truy cập." };
  if (lane && byType("DENY_LANE").includes(lane)) return { code: "LANE_NOT_PERMITTED", detail: "Làn này bị chặn trong hồ sơ truy cập." };
  const vehicleTypes = byType("VEHICLE_TYPE");
  if (input.vehicleType && vehicleTypes.length && !vehicleTypes.includes(input.vehicleType.toUpperCase())) {
    return { code: "VEHICLE_TYPE_NOT_PERMITTED", detail: `Chỉ cho loại xe ${vehicleTypes.join(", ")}.` };
  }
  if (input.direction !== "EXIT") {
    const clock = vnClock(now);
    const scheduleRules = byType("SCHEDULE");
    if (scheduleRules.length && !scheduleRules.some((value) => scheduleRuleMatches(value, clock))) {
      return { code: "OUTSIDE_SCHEDULE", detail: "Ngoài khung giờ của hồ sơ truy cập." };
    }
    if (candidate.schedules.length && !candidate.schedules.some((row) => inSchedule(row.daysOfWeek, row.startTime, row.endTime, clock))) {
      const first = candidate.schedules[0];
      return { code: "OUTSIDE_SCHEDULE", detail: `Chỉ được vào ${first.startTime}–${first.endTime}, thứ ${first.daysOfWeek}.` };
    }
  }
  if (input.direction === "ENTRY" && ent.maxUses !== null && ent.usedCount >= ent.maxUses) {
    return { code: "USAGE_LIMIT", detail: `Đã dùng ${ent.usedCount}/${ent.maxUses} lượt.` };
  }
  return null;
}

async function loadCandidates(ex: Executor, entitlements: ParkingEntitlement[], explicitIds: Set<number>): Promise<Candidate[]> {
  if (!entitlements.length) return [];
  const ids = entitlements.map((ent) => ent.id);
  const ticketIds = entitlements.map((ent) => ent.ticketId).filter((id): id is number => id !== null);
  const profileIds = entitlements.map((ent) => ent.accessProfileId).filter((id): id is number => id !== null);
  const vehicleIds = entitlements.map((ent) => ent.vehicleId).filter((id): id is number => id !== null);
  const [sites, plates, schedules, tickets, rules, vehicles] = await Promise.all([
    ex.select().from(entitlementSitesTable).where(inArray(entitlementSitesTable.entitlementId, ids)),
    ex.select().from(entitlementVehiclesTable).where(and(inArray(entitlementVehiclesTable.entitlementId, ids), eq(entitlementVehiclesTable.status, "ACTIVE"))),
    ex.select().from(entitlementSchedulesTable).where(inArray(entitlementSchedulesTable.entitlementId, ids)),
    when(ticketIds.length > 0, () => ex.select().from(ticketsTable).where(inArray(ticketsTable.id, ticketIds))),
    when(profileIds.length > 0, () => ex.select().from(accessProfileRulesTable).where(inArray(accessProfileRulesTable.profileId, profileIds))),
    when(vehicleIds.length > 0, () => ex.select({ id: vehiclesTable.id, plateNumber: vehiclesTable.plateNumber }).from(vehiclesTable).where(inArray(vehiclesTable.id, vehicleIds))),
  ]);
  return entitlements.map((ent) => {
    const ticket = ent.ticketId ? tickets.find((row) => row.id === ent.ticketId) ?? null : null;
    const plateList = [
      ...plates.filter((row) => row.entitlementId === ent.id).map((row) => row.plateNumber),
      ...(ticket ? [ticket.plateNumber] : []),
      ...vehicles.filter((row) => row.id === ent.vehicleId).map((row) => row.plateNumber),
    ];
    return {
      ent,
      ticket,
      sites: [ent.lotId, ...sites.filter((row) => row.entitlementId === ent.id).map((row) => row.lotId)],
      plates: [...new Map(plateList.map((plate) => [compactPlate(plate), normalizePlate(plate)])).values()],
      rules: ent.accessProfileId ? rules.filter((rule) => rule.profileId === ent.accessProfileId) : [],
      schedules: schedules.filter((row) => row.entitlementId === ent.id),
      explicit: explicitIds.has(ent.id),
    };
  });
}

/** Entitlements that apply to a card: explicitly linked ones, plus the holder's entitlements that are not tied to specific cards. */
export async function entitlementsForCard(ex: Executor, card: Pick<Card, "id">, assignment: CardAssignment | null) {
  const linked = await ex.select({ entitlement: parkingEntitlementsTable }).from(entitlementCardsTable)
    .innerJoin(parkingEntitlementsTable, eq(parkingEntitlementsTable.id, entitlementCardsTable.entitlementId))
    .where(and(eq(entitlementCardsTable.cardId, card.id), eq(entitlementCardsTable.status, "ACTIVE")));
  const explicit = linked.map((row) => row.entitlement);
  let subjectBased: ParkingEntitlement[] = [];
  if (assignment) {
    const subjectConditions = [
      assignment.customerId ? eq(parkingEntitlementsTable.customerId, assignment.customerId) : null,
      assignment.vehicleId ? eq(parkingEntitlementsTable.vehicleId, assignment.vehicleId) : null,
      assignment.organizationId ? eq(parkingEntitlementsTable.organizationId, assignment.organizationId) : null,
      assignment.staffId ? eq(parkingEntitlementsTable.staffId, assignment.staffId) : null,
      // Employees of a business may use the business' pooled entitlement (CORPORATE / CONTRACT) when it is not tied to cards.
      assignment.employerOrganizationId ? and(eq(parkingEntitlementsTable.organizationId, assignment.employerOrganizationId), inArray(parkingEntitlementsTable.entitlementType, ["CORPORATE", "CONTRACT"])) : null,
    ].filter((condition): condition is NonNullable<typeof condition> => condition !== null);
    if (subjectConditions.length) {
      subjectBased = await ex.select().from(parkingEntitlementsTable).where(and(
        or(...subjectConditions),
        sql`not exists (select 1 from ${entitlementCardsTable} ec where ec.entitlement_id = ${parkingEntitlementsTable.id} and ec.status = 'ACTIVE')`,
      ));
    }
  }
  const all = new Map<number, ParkingEntitlement>();
  for (const ent of [...explicit, ...subjectBased]) all.set(ent.id, ent);
  return { entitlements: [...all.values()], explicitIds: new Set(explicit.map((ent) => ent.id)) };
}

/** Entitlements reachable from a plate (ANPR): registered vehicles, VEHICLE subjects, linked passes. */
async function entitlementsForPlate(ex: Executor, plate: string) {
  const compact = compactPlate(plate);
  if (compact.length < 4) return [];
  return ex.select().from(parkingEntitlementsTable).where(or(
    sql`exists (select 1 from ${entitlementVehiclesTable} ev where ev.entitlement_id = ${parkingEntitlementsTable.id} and ev.status = 'ACTIVE'
      and regexp_replace(upper(ev.plate_number), '[^0-9A-Z]', '', 'g') = ${compact})`,
    sql`exists (select 1 from ${vehiclesTable} v where v.id = ${parkingEntitlementsTable.vehicleId} and regexp_replace(upper(v.plate_number), '[^0-9A-Z]', '', 'g') = ${compact})`,
    sql`exists (select 1 from ${ticketsTable} t where t.id = ${parkingEntitlementsTable.ticketId} and regexp_replace(upper(t.plate_number), '[^0-9A-Z]', '', 'g') = ${compact})`,
  )).limit(50);
}

function pickCandidate(candidates: Candidate[], input: AccessInput, now: Date) {
  const sorted = [...candidates].sort((left, right) =>
    Number(right.explicit) - Number(left.explicit)
    || Number(right.sites.includes(input.lotId)) - Number(left.sites.includes(input.lotId))
    || (right.ent.validTo?.getTime() ?? Infinity) - (left.ent.validTo?.getTime() ?? Infinity));
  let best: { candidate: Candidate; problem: { code: string; detail: string } } | null = null;
  for (const candidate of sorted) {
    const problem = evaluateCandidate(candidate, input, now);
    if (!problem) return { candidate, problem: null };
    if (!best || (ENT_FAILURE_RANK[problem.code] ?? 0) > (ENT_FAILURE_RANK[best.problem.code] ?? 0)) best = { candidate, problem };
  }
  return best;
}

async function countConcurrent(ex: Executor, candidate: Candidate, observedPlate: string | null) {
  const plates = candidate.plates.map(compactPlate).filter((plate) => plate && plate !== observedPlate);
  if (!plates.length) return 0;
  const [row] = await ex.select({ total: sql<number>`count(*)::int` }).from(parkingSessionsTable).where(and(
    eq(parkingSessionsTable.status, "active"),
    inArray(parkingSessionsTable.lotId, candidate.sites),
    sql`${compactPlateSql(parkingSessionsTable.plateNumber)} in (${sql.join(plates.map((plate) => sql`${plate}`), sql`, `)})`,
  ));
  return Number(row?.total ?? 0);
}

function entitlementView(candidate: Candidate) {
  const { ent } = candidate;
  return {
    id: ent.id, entitlementCode: ent.entitlementCode, entitlementType: ent.entitlementType,
    typeLabel: ENTITLEMENT_TYPE_LABELS[ent.entitlementType] ?? ent.entitlementType,
    validFrom: candidate.ticket?.startsAt ? new Date(`${candidate.ticket.startsAt}T00:00:00+07:00`) : ent.validFrom,
    validTo: candidate.ticket?.expiresAt ? new Date(`${candidate.ticket.expiresAt}T23:59:59.999+07:00`) : ent.validTo,
    ticketId: ent.ticketId, ticketNumber: candidate.ticket?.ticketNumber ?? null, coversParkingFee: ent.coversParkingFee,
    plates: candidate.plates, maxConcurrent: ent.maxConcurrent, usedCount: ent.usedCount, maxUses: ent.maxUses,
  };
}

export async function evaluateAccess(ex: Executor, input: AccessInput): Promise<AccessEvaluation> {
  const now = input.at ?? new Date();
  const [lot] = await ex.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, input.lotId)).limit(1);
  if (!lot) fail(404, "Không tìm thấy bãi xe.", "LOT_NOT_FOUND");
  const raw = input.credentialType === "PLATE" ? normalizePlate(input.credential ?? input.plateNumber) : normalizeUid(input.credential);
  const fingerprint = input.credentialFingerprint?.toLowerCase() || (raw ? fingerprintOf(raw) : "");
  if (!fingerprint) fail(400, "Thiếu mã thẻ hoặc biển số.", "CREDENTIAL_REQUIRED");
  const observedPlate = input.plateNumber ? compactPlate(input.plateNumber) : input.credentialType === "PLATE" ? compactPlate(raw) : null;
  const checks: AccessCheck[] = [];
  const warnings: string[] = [];
  const result: AccessEvaluation = {
    decision: "DENIED", decisionLabel: "", reasonCode: "NO_ENTITLEMENT", reasonLabel: "", message: "", checks, policyVersion: "default",
    coversParkingFee: false, credentialFingerprint: fingerprint,
    credentialHint: input.credentialType === "PLATE" ? raw || null : maskUid(raw || null),
    card: null, assignment: null, entitlement: null, legacyPass: null, holder: null, allowedPlates: [], warnings,
  };
  const finish = (decision: AccessEvaluation["decision"], reasonCode: string, message?: string) => {
    result.decision = decision;
    result.decisionLabel = DECISION_LABELS[decision];
    result.reasonCode = reasonCode;
    result.reasonLabel = REASON_LABELS[reasonCode] ?? reasonCode;
    result.message = message ?? result.reasonLabel;
    return result;
  };
  const check = (key: string, ok: boolean, detail: string) => { checks.push({ key, ok, detail }); return ok; };

  let card: Card | null = null;
  let assignment: CardAssignment | null = null;
  let rules: EffectiveRules;
  let candidates: Candidate[] = [];

  if (input.credentialType !== "PLATE") {
    const found = await ex.select({ card: cardsTable, productName: cardProductsTable.name, cardTypeId: cardProductsTable.cardTypeId, cardTypeName: cardTypesTable.name })
      .from(cardsTable)
      .innerJoin(cardProductsTable, eq(cardProductsTable.id, cardsTable.productId))
      .innerJoin(cardTypesTable, eq(cardTypesTable.id, cardProductsTable.cardTypeId))
      .where(raw
        // A typed printed serial or card code (CRD-…) finds the card too; readers send the chip UID.
        ? or(eq(cardsTable.uidFingerprint, fingerprint), eq(cardsTable.cardSerial, raw), eq(cardsTable.cardCode, raw))
        : eq(cardsTable.uidFingerprint, fingerprint))
      .orderBy(sql`case when ${cardsTable.uidFingerprint} = ${fingerprint} then 0 else 1 end`, sql`case when ${cardsTable.status} = 'ACTIVE' then 0 else 1 end`, desc(cardsTable.updatedAt)).limit(1);
    const row = found[0];
    rules = await effectiveRules(ex, { lotId: lot.id, partnerId: lot.partnerId, cardTypeId: row?.cardTypeId ?? null });
    result.policyVersion = rules.version;
    if (!row) {
      // TQ-66: a card number typed on an old monthly pass keeps working until the data migration runs.
      const legacy = await legacyPassByFingerprint(ex, input.lotId, fingerprint);
      if (!legacy) {
        check("card", false, "Không tìm thấy thẻ trong kho thẻ và không có vé tháng nào dùng mã này.");
        return finish("DENIED", "CARD_NOT_FOUND");
      }
      check("card", true, "Mã thẻ có trên vé tháng cũ (chưa đăng ký kho thẻ).");
      warnings.push(REASON_LABELS.LEGACY_PASS_CREDENTIAL);
      const pass = await checkMonthlyPass(ex, input.lotId, { credential: legacy.credential });
      result.legacyPass = pass.pass ? { id: pass.pass.id, ticketNumber: pass.pass.ticketNumber, plateNumber: pass.pass.plateNumber, ownerName: pass.pass.ownerName, expiresAt: pass.pass.expiresAt } : null;
      result.holder = pass.pass?.ownerName ? { name: pass.pass.ownerName, phone: null } : null;
      result.allowedPlates = pass.pass ? [normalizePlate(pass.pass.plateNumber)] : [];
      if (!pass.allowed) {
        const code = ({ scheduled: "ENTITLEMENT_NOT_STARTED", expired: "ENTITLEMENT_EXPIRED", relationship_ended: "ENTITLEMENT_EXPIRED", suspended: "ENTITLEMENT_SUSPENDED", cancelled: "ENTITLEMENT_REVOKED", scope_denied: "SITE_NOT_PERMITTED", card_blocked: "CARD_SUSPENDED", not_found: "NO_ENTITLEMENT", valid: "OK" } as Record<string, string>)[pass.code] ?? "NO_ENTITLEMENT";
        check("entitlement", false, pass.message);
        return finish("DENIED", code, pass.message);
      }
      check("entitlement", true, pass.message);
      if (observedPlate && pass.pass && compactPlate(pass.pass.plateNumber) !== observedPlate) {
        check("plate", false, `Biển số đọc được ${input.plateNumber} khác biển số vé ${pass.pass.plateNumber}.`);
        return finish(rules.DENY_ON_PLATE_MISMATCH ? "DENIED" : "PENDING_REVIEW", "PLATE_MISMATCH");
      }
      result.coversParkingFee = true;
      return finish("GRANTED", "LEGACY_PASS_CREDENTIAL", `Vé tháng ${pass.pass?.ticketNumber ?? ""} hợp lệ (thẻ chưa đăng ký kho thẻ).`);
    }
    card = row.card;
    result.card = {
      id: card.id, cardCode: card.cardCode, status: card.status, statusLabel: CARD_STATUS_LABELS[card.status] ?? card.status,
      uidMasked: maskUid(card.cardUid), productName: row.productName, cardTypeName: row.cardTypeName,
    };
    check("card", true, `Thẻ ${card.cardCode} (${row.productName}).`);
    if (card.status !== "ACTIVE") {
      check("cardStatus", false, `Thẻ đang ở trạng thái "${CARD_STATUS_LABELS[card.status] ?? card.status}".`);
      return finish("DENIED", BLOCKED_CARD_REASON[card.status] ?? "CARD_NOT_ACTIVE");
    }
    check("cardStatus", true, "Thẻ đang sử dụng.");
    const assignments = await ex.select().from(cardAssignmentsTable).where(and(eq(cardAssignmentsTable.cardId, card.id), inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"])))
      .orderBy(asc(cardAssignmentsTable.id));
    assignment = assignments.find((row) => row.status === "ACTIVE" && row.validFrom <= now && (!row.validTo || row.validTo > now)) ?? null;
    if (!assignment) {
      const expired = assignments.find((row) => row.validTo && row.validTo <= now);
      check("assignment", false, expired ? `Lần gán đã hết hạn ngày ${formatVnDate(expired.validTo)}.` : "Thẻ chưa được gán cho người/xe nào.");
      return finish("DENIED", "NO_ACTIVE_ASSIGNMENT");
    }
    const names = await holderNames(ex, [assignment]);
    result.holder = { name: names(assignment).name, phone: names(assignment).phone };
    result.assignment = {
      id: assignment.id, targetType: assignment.targetType, lotId: assignment.lotId, validFrom: assignment.validFrom, validTo: assignment.validTo,
      apartmentCode: assignment.apartmentCode, employeeCode: assignment.employeeCode,
    };
    check("assignment", true, `Đang gán cho ${result.holder.name}.`);
    const { entitlements, explicitIds } = await entitlementsForCard(ex, card, assignment);
    candidates = await loadCandidates(ex, entitlements, explicitIds);
  } else {
    rules = await effectiveRules(ex, { lotId: lot.id, partnerId: lot.partnerId });
    result.policyVersion = rules.version;
    check("plate", Boolean(observedPlate), observedPlate ? `Biển số ${raw}.` : "Không đọc được biển số.");
    if (!observedPlate) return finish("DENIED", "PLATE_REQUIRED");
    const plateCandidates = await loadCandidates(ex, await entitlementsForPlate(ex, raw), new Set());
    const here = plateCandidates.filter((candidate) => candidate.sites.includes(input.lotId));
    candidates = here.length ? here : plateCandidates;
    if (!here.length) {
      const pass = await checkMonthlyPass(ex, input.lotId, { plate: raw });
      if (pass.found && pass.pass) {
        result.legacyPass = { id: pass.pass.id, ticketNumber: pass.pass.ticketNumber, plateNumber: pass.pass.plateNumber, ownerName: pass.pass.ownerName, expiresAt: pass.pass.expiresAt };
        result.holder = pass.pass.ownerName ? { name: pass.pass.ownerName, phone: null } : null;
        result.allowedPlates = [normalizePlate(pass.pass.plateNumber)];
        if (!pass.allowed) {
          const code = ({ scheduled: "ENTITLEMENT_NOT_STARTED", expired: "ENTITLEMENT_EXPIRED", relationship_ended: "ENTITLEMENT_EXPIRED", suspended: "ENTITLEMENT_SUSPENDED", cancelled: "ENTITLEMENT_REVOKED", scope_denied: "SITE_NOT_PERMITTED" } as Record<string, string>)[pass.code] ?? "NO_ENTITLEMENT";
          check("entitlement", false, pass.message);
          return finish("DENIED", code, pass.message);
        }
        check("entitlement", true, pass.message);
        if (pass.paymentWarning) warnings.push(pass.paymentWarning);
        result.coversParkingFee = true;
        return finish("GRANTED", "OK", `Vé tháng ${pass.pass.ticketNumber} hợp lệ.`);
      }
    }
  }

  if (!candidates.length) {
    check("entitlement", false, input.credentialType === "PLATE" ? "Xe không có quyền gửi xe đăng ký (tính phí như khách lượt)." : "Thẻ chưa có quyền gửi xe nào.");
    return finish("DENIED", "NO_ENTITLEMENT");
  }
  const picked = pickCandidate(candidates, input, now);
  if (!picked) return finish("DENIED", "NO_ENTITLEMENT");
  result.entitlement = entitlementView(picked.candidate);
  if (!result.holder && picked.candidate.ent.holderName) result.holder = { name: picked.candidate.ent.holderName, phone: null };
  if (picked.problem) {
    check("entitlement", false, picked.problem.detail);
    return finish("DENIED", picked.problem.code, picked.problem.detail);
  }
  const chosen = picked.candidate;
  check("entitlement", true, `${ENTITLEMENT_TYPE_LABELS[chosen.ent.entitlementType] ?? chosen.ent.entitlementType} ${chosen.ent.entitlementCode}${chosen.ticket ? ` (vé ${chosen.ticket.ticketNumber})` : ""} còn hiệu lực.`);
  if (chosen.ticket && chosen.ticket.paymentStatus !== "paid") warnings.push("Phí tháng của vé chưa được ghi nhận thanh toán.");

  // Allowed plates: entitlement vehicles + linked pass + VEHICLE subject + the card's VEHICLE assignment.
  const allowed = new Map(chosen.plates.map((plate) => [compactPlate(plate), plate]));
  if (assignment?.vehicleId) {
    const [vehicle] = await ex.select({ plateNumber: vehiclesTable.plateNumber }).from(vehiclesTable).where(eq(vehiclesTable.id, assignment.vehicleId)).limit(1);
    if (vehicle) allowed.set(compactPlate(vehicle.plateNumber), vehicle.plateNumber);
  }
  result.allowedPlates = [...allowed.values()];
  const plateForBlacklist = observedPlate ? input.plateNumber ?? raw : allowed.size === 1 && assignment?.vehicleId ? [...allowed.values()][0] : null;
  if (plateForBlacklist) {
    const blocked = await plateBlacklisted(ex, plateForBlacklist, lot.id, lot.partnerId);
    if (blocked) {
      check("blacklist", false, blocked);
      return finish("DENIED", "VEHICLE_BLACKLISTED", blocked);
    }
    check("blacklist", true, "Xe không nằm trong danh sách cấm.");
  }
  const requirePlate = chosen.ent.requirePlateMatch || rules.REQUIRE_PLATE_MATCH;
  if (input.credentialType !== "PLATE") {
    if (observedPlate && allowed.size) {
      if (!allowed.has(observedPlate)) {
        check("plate", false, `Biển số đọc được ${normalizePlate(input.plateNumber)} không thuộc xe đăng ký (${result.allowedPlates.join(", ")}).`);
        return finish(rules.DENY_ON_PLATE_MISMATCH ? "DENIED" : "PENDING_REVIEW", "PLATE_MISMATCH");
      }
      check("plate", true, "Biển số khớp xe đăng ký.");
    } else if (requirePlate && input.direction !== "LOOKUP") {
      check("plate", false, observedPlate ? "Quyền gửi xe chưa khai báo biển số để đối chiếu." : "Chưa có biển số từ camera để đối chiếu.");
      return finish("PENDING_REVIEW", observedPlate ? "PLATE_MISMATCH" : "PLATE_REQUIRED");
    } else if (!observedPlate) {
      check("plate", true, "Không có biển số để đối chiếu (không bắt buộc).");
    }
  }
  if (input.direction === "ENTRY") {
    const parked = await countConcurrent(ex, chosen, observedPlate);
    if (parked >= chosen.ent.maxConcurrent) {
      check("concurrency", false, `Đang có ${parked} xe gửi bằng quyền này (tối đa ${chosen.ent.maxConcurrent}).`);
      return finish("DENIED", "CONCURRENCY_LIMIT");
    }
    check("concurrency", true, `Số xe đang gửi: ${parked}/${chosen.ent.maxConcurrent}.`);
  }
  result.coversParkingFee = chosen.ent.coversParkingFee;
  return finish("GRANTED", "OK", `${ENTITLEMENT_TYPE_LABELS[chosen.ent.entitlementType] ?? "Quyền gửi xe"} hợp lệ${result.holder ? ` · ${result.holder.name}` : ""}.`);
}

/** Old passes stored the card number/RFID in plain text; match them by fingerprint at this lot. */
async function legacyPassByFingerprint(ex: Executor, lotId: number, fingerprint: string): Promise<{ ticketId: number; credential: string } | null> {
  const hash = (column: unknown) => sql`encode(sha256(convert_to(upper(regexp_replace(trim(coalesce(${column}, '')), '\\s+', '', 'g')), 'UTF8')), 'hex')`;
  const [row] = await ex.select({ id: ticketsTable.id, cardNumber: ticketsTable.cardNumber, rfid: ticketsTable.rfid }).from(ticketsTable).where(and(
    eq(ticketsTable.lotId, lotId), eq(ticketsTable.ticketType, "monthly"), sql`${ticketsTable.membershipStatus} is not null`,
    or(sql`${hash(ticketsTable.cardNumber)} = ${fingerprint}`, sql`${hash(ticketsTable.rfid)} = ${fingerprint}`),
  )).orderBy(desc(ticketsTable.createdAt)).limit(1);
  if (!row) return null;
  const credential = [row.cardNumber, row.rfid].find((value) => value && fingerprintOf(value) === fingerprint);
  return credential ? { ticketId: row.id, credential } : null;
}

// ───────────── Recording (idempotent on eventId, TQ-63) ─────────────

export type RecordInput = AccessInput & {
  eventId?: string | null;
  source: "CLOUD_PORTAL" | "LOCAL_CORE" | "READER" | "CUSTOMER_APP";
  operatorUserId?: number | null;
  readerId?: number | null;
  anprConfidence?: number | null;
  imageReference?: string | null;
};

export async function storedEvaluation(ex: Executor, eventId: string) {
  const [event] = await ex.select().from(cardAccessEventsTable).where(eq(cardAccessEventsTable.eventId, eventId)).limit(1);
  if (!event) return null;
  const decisions = await ex.select().from(cardAccessDecisionsTable).where(eq(cardAccessDecisionsTable.eventId, eventId)).orderBy(asc(cardAccessDecisionsTable.id));
  return { event, decisions };
}

export async function recordAccess(ex: Executor, input: RecordInput) {
  const eventId = input.eventId ?? randomUUID();
  const previous = await storedEvaluation(ex, eventId);
  if (previous) return { eventId, duplicate: true as const, stored: previous, evaluation: null };
  const evaluation = await evaluateAccess(ex, input);
  const occurredAt = input.at ?? new Date();
  const inserted = await ex.insert(cardAccessEventsTable).values({
    eventId,
    source: input.source,
    credentialType: input.credentialType,
    credentialFingerprint: evaluation.credentialFingerprint,
    credentialHint: evaluation.credentialHint,
    cardId: evaluation.card?.id ?? null,
    lotId: input.lotId,
    laneKey: input.laneKey ?? null,
    readerId: input.readerId ?? null,
    direction: input.direction,
    plateNumber: input.plateNumber ? normalizePlate(input.plateNumber) : input.credentialType === "PLATE" ? normalizePlate(input.credential) : null,
    anprConfidence: input.anprConfidence ?? null,
    imageReference: input.imageReference ?? null,
    operatorUserId: input.operatorUserId ?? null,
    finalDecision: evaluation.decision,
    finalReasonCode: evaluation.reasonCode,
    occurredAt,
  }).onConflictDoNothing().returning({ id: cardAccessEventsTable.id });
  if (!inserted.length) {
    const stored = await storedEvaluation(ex, eventId);
    return { eventId, duplicate: true as const, stored, evaluation: null };
  }
  await ex.insert(cardAccessDecisionsTable).values({
    eventId, decision: evaluation.decision, reasonCode: evaluation.reasonCode, reasonText: evaluation.message,
    policyVersion: evaluation.policyVersion, assignmentId: evaluation.assignment?.id ?? null, entitlementId: evaluation.entitlement?.id ?? null,
    checks: evaluation.checks,
  });
  if (evaluation.card && evaluation.decision === "GRANTED") {
    await ex.update(cardsTable).set({ lastUsedAt: occurredAt }).where(eq(cardsTable.id, evaluation.card.id));
  }
  if (evaluation.decision === "GRANTED" && evaluation.entitlement && input.direction !== "LOOKUP") {
    await recordUsage(ex, evaluation.entitlement.id, eventId, input.lotId, input.direction, input.plateNumber ?? null, evaluation.card?.id ?? null);
  }
  return { eventId, duplicate: false as const, stored: null, evaluation };
}

async function recordUsage(ex: Executor, entitlementId: number, eventId: string, lotId: number, direction: string, plate: string | null, cardId: number | null) {
  const usage = await ex.insert(entitlementUsageTable).values({
    entitlementId, accessEventId: eventId, lotId, direction, plateNumber: plate ? normalizePlate(plate) : null, cardId,
  }).onConflictDoNothing().returning({ id: entitlementUsageTable.id });
  if (usage.length && direction === "ENTRY") {
    await ex.update(parkingEntitlementsTable).set({ usedCount: sql`${parkingEntitlementsTable.usedCount} + 1` })
      .where(eq(parkingEntitlementsTable.id, entitlementId));
  }
}

/**
 * Staff resolution of a DENIED / PENDING_REVIEW read (TQ-64): MANUAL_OVERRIDE lets the vehicle through,
 * DENIED confirms the refusal. The engine's own decision is kept; a new decision row is appended.
 */
export async function resolveAccessEvent(ex: Executor, input: { eventId: string; decision: "MANUAL_OVERRIDE" | "DENIED"; reason: string; userId: number }) {
  const [event] = await ex.select().from(cardAccessEventsTable).where(eq(cardAccessEventsTable.eventId, input.eventId)).for("update");
  if (!event) fail(404, "Không tìm thấy lượt xác thực.", "EVENT_NOT_FOUND");
  if (!["DENIED", "PENDING_REVIEW"].includes(event.finalDecision)) fail(409, "Chỉ xử lý được lượt đang bị từ chối hoặc chờ xác nhận.", "EVENT_NOT_REVIEWABLE");
  if (event.finalDecision === "DENIED" && input.decision === "DENIED") fail(409, "Lượt này đã bị từ chối.", "EVENT_ALREADY_DENIED");
  if (input.decision === "MANUAL_OVERRIDE" && event.cardId) {
    const [card] = await ex.select({ status: cardsTable.status }).from(cardsTable).where(eq(cardsTable.id, event.cardId)).limit(1);
    if (card && ["LOST", "DESTROYED"].includes(card.status)) fail(409, "Thẻ đã báo mất hoặc đã hủy, không được ghi đè cho qua.", "OVERRIDE_FORBIDDEN");
  }
  if (input.decision === "MANUAL_OVERRIDE" && event.finalReasonCode === "VEHICLE_BLACKLISTED") {
    fail(409, "Xe trong danh sách cấm, không được ghi đè cho qua.", "OVERRIDE_FORBIDDEN");
  }
  const [engine] = await ex.select().from(cardAccessDecisionsTable).where(eq(cardAccessDecisionsTable.eventId, event.eventId)).orderBy(asc(cardAccessDecisionsTable.id)).limit(1);
  await ex.insert(cardAccessDecisionsTable).values({
    eventId: event.eventId, decision: input.decision, reasonCode: event.finalReasonCode,
    reasonText: input.decision === "MANUAL_OVERRIDE" ? "Nhân viên cho qua thủ công." : "Nhân viên xác nhận từ chối.",
    policyVersion: engine?.policyVersion ?? null, assignmentId: engine?.assignmentId ?? null, entitlementId: engine?.entitlementId ?? null,
    decidedByUserId: input.userId, overrideReason: input.reason,
  });
  const [updated] = await ex.update(cardAccessEventsTable).set({ finalDecision: input.decision })
    .where(eq(cardAccessEventsTable.id, event.id)).returning();
  if (input.decision === "MANUAL_OVERRIDE" && engine?.entitlementId && event.direction !== "LOOKUP") {
    await recordUsage(ex, engine.entitlementId, event.eventId, event.lotId, event.direction, event.plateNumber, event.cardId);
    await writeEntitlementHistory(ex, null, engine.entitlementId, "MANUAL_OVERRIDE", { details: { eventId: event.eventId, userId: input.userId }, reason: input.reason });
  }
  return updated;
}

/**
 * Exit pricing (TQ-65): a plate with a valid entitlement that covers the fee parks free.
 * Monthly passes without an entitlement are still handled by checkMonthlyPass in the caller.
 */
export async function entitlementFeeCoverage(ex: Executor, lotId: number, plate: string | null | undefined) {
  if (!plate || compactPlate(plate).length < 4) return null;
  const candidates = await loadCandidates(ex, await entitlementsForPlate(ex, plate), new Set());
  if (!candidates.length) return null;
  const picked = pickCandidate(candidates, { lotId, direction: "EXIT", credentialType: "PLATE", credential: plate }, new Date());
  if (!picked || picked.problem || !picked.candidate.ent.coversParkingFee) return null;
  const view = entitlementView(picked.candidate);
  return { entitlementId: view.id, entitlementCode: view.entitlementCode, entitlementType: view.entitlementType, typeLabel: view.typeLabel, ticketId: view.ticketId, holderName: picked.candidate.ent.holderName };
}

/**
 * Exit pricing for a card without a plate (visitor, single use…): the card was read at entry for this plate during
 * the session, so its entitlement still covers the fee when it is valid at exit.
 */
export async function entitlementFeeCoverageByEntry(ex: Executor, lotId: number, plate: string | null | undefined, since: Date) {
  if (!plate || compactPlate(plate).length < 4) return null;
  const compact = compactPlate(plate);
  const usage = await ex.select({ entitlementId: entitlementUsageTable.entitlementId }).from(entitlementUsageTable).where(and(
    eq(entitlementUsageTable.lotId, lotId), eq(entitlementUsageTable.direction, "ENTRY"), gte(entitlementUsageTable.usedAt, since),
    sql`regexp_replace(upper(coalesce(${entitlementUsageTable.plateNumber}, '')), '[^0-9A-Z]', '', 'g') = ${compact}`,
  )).orderBy(desc(entitlementUsageTable.usedAt)).limit(5);
  if (!usage.length) return null;
  const entitlements = await ex.select().from(parkingEntitlementsTable)
    .where(inArray(parkingEntitlementsTable.id, [...new Set(usage.map((row) => row.entitlementId))]));
  const candidates = await loadCandidates(ex, entitlements, new Set(entitlements.map((ent) => ent.id)));
  const picked = pickCandidate(candidates, { lotId, direction: "EXIT", credentialType: "PLATE", credential: plate }, new Date());
  if (!picked || picked.problem || !picked.candidate.ent.coversParkingFee) return null;
  const view = entitlementView(picked.candidate);
  return { entitlementId: view.id, entitlementCode: view.entitlementCode, entitlementType: view.entitlementType, typeLabel: view.typeLabel, ticketId: view.ticketId, holderName: picked.candidate.ent.holderName };
}

/** For screens: a recorded event rebuilt for display (decision history included). */
export function describeStored(stored: NonNullable<Awaited<ReturnType<typeof storedEvaluation>>>) {
  const engine = stored.decisions[0];
  return {
    eventId: stored.event.eventId,
    decision: stored.event.finalDecision,
    decisionLabel: DECISION_LABELS[stored.event.finalDecision] ?? stored.event.finalDecision,
    reasonCode: stored.event.finalReasonCode,
    reasonLabel: REASON_LABELS[stored.event.finalReasonCode] ?? stored.event.finalReasonCode,
    message: engine?.reasonText ?? REASON_LABELS[stored.event.finalReasonCode] ?? "",
    checks: engine?.checks ?? [],
    policyVersion: engine?.policyVersion ?? null,
    decisions: stored.decisions,
  };
}
