import { Router } from "express";
import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { cardAccessDecisionsTable, cardAccessEventsTable, cardsTable, cashierShiftsTable, db, parkingEntitlementsTable, parkingLotsTable, partnersTable, usersTable } from "@workspace/db";
import {
  CREDENTIAL_TYPES, describeStored, evaluateAccess, recordAccess, resolveAccessEvent, storedEvaluation, type AccessEvaluation,
} from "../../lib/cards/access-engine";
import { writeAudit } from "../../lib/cards/audit";
import {
  DECISION_LABELS, REASON_LABELS, TARGET_TYPE_LABELS, compactPlate, fail, handle, isIsoDate, maskUid, normalizePlate, pageParams, positiveInt,
  requireReason, text, vnDate, vnDayEnd, vnDayStart, when,
} from "../../lib/cards/common";
import { actorOf, assertLotVisible, isAdmin, type CardActor } from "../../lib/cards/scope";

/**
 * Parking Access Engine endpoints (TQ-60..66). Never gated by the Card & Pass portal switch (TQ-101):
 * a lane must keep working when the management screens are switched off.
 */
const router = Router();
const GATE_ROLES = ["super_admin", "partner_admin", "lot_admin", "staff"];
const DIRECTION_LABELS: Record<string, string> = { ENTRY: "Vào", EXIT: "Ra", LOOKUP: "Tra cứu" };
const SOURCE_LABELS: Record<string, string> = { CLOUD_PORTAL: "Cổng web", LOCAL_CORE: "Local Core", READER: "Đầu đọc", CUSTOMER_APP: "Ứng dụng khách" };
const CREDENTIAL_LABELS: Record<string, string> = { RFID: "Thẻ RFID", NFC: "Thẻ NFC", QR: "Mã QR", UHF: "Thẻ UHF", PLATE: "Biển số (ANPR)" };

function gateActor(req: Parameters<typeof actorOf>[0]) {
  const actor = actorOf(req);
  if (!GATE_ROLES.includes(actor.role)) fail(403, "Không có quyền xác thực thẻ tại cổng.", "ROLE_DENIED");
  return actor;
}

/** Lane operators only work on their assigned lanes (TQ-100); admins see every lane of their lots. */
function laneScope(actor: CardActor): SQL {
  if (actor.role !== "staff") return sql`true`;
  if (!actor.lanes.length) return sql`${cardAccessEventsTable.laneKey} is null`;
  return or(sql`${cardAccessEventsTable.laneKey} is null`, inArray(cardAccessEventsTable.laneKey, actor.lanes))!;
}
const lotScope = (actor: CardActor): SQL => actor.isSuper ? sql`true`
  : actor.lotIds.length ? inArray(cardAccessEventsTable.lotId, actor.lotIds) : sql`false`;

/**
 * Response shape for screens. `lotId`/`laneKey` keys are avoided on nested objects: the API response filter drops
 * objects that carry a lot outside the caller's scope, and a multi-site entitlement may be homed at another lot.
 */
function evaluationView(evaluation: AccessEvaluation, actor: CardActor) {
  const { assignment, holder, credentialFingerprint: _fingerprint, ...rest } = evaluation;
  return {
    ...rest,
    assignment: assignment ? {
      id: assignment.id, targetType: assignment.targetType, targetTypeLabel: TARGET_TYPE_LABELS[assignment.targetType] ?? assignment.targetType,
      siteId: assignment.lotId, validFrom: assignment.validFrom, validTo: assignment.validTo, apartmentCode: assignment.apartmentCode, employeeCode: assignment.employeeCode,
    } : null,
    holder: holder ? { name: holder.name, phone: isAdmin(actor) ? holder.phone : maskUid(holder.phone) } : null,
  };
}

/** Sites and lanes inside the caller's scope: the pickers of every card screen (site, lane, direction). */
router.get("/sites", handle(async (req) => {
  const actor = actorOf(req);
  if (![...GATE_ROLES, "technical_admin"].includes(actor.role)) fail(403, "Không có quyền xem danh sách bãi của module thẻ.", "ROLE_DENIED");
  const rows = await db.select({
    id: parkingLotsTable.id, name: parkingLotsTable.name, city: parkingLotsTable.city, status: parkingLotsTable.status,
    partnerId: parkingLotsTable.partnerId, partnerName: partnersTable.companyName, siteType: parkingLotsTable.siteType,
    entryLaneCount: parkingLotsTable.entryLaneCount, exitLaneCount: parkingLotsTable.exitLaneCount,
  }).from(parkingLotsTable).leftJoin(partnersTable, eq(partnersTable.id, parkingLotsTable.partnerId))
    .where(actor.isSuper ? sql`true` : actor.lotIds.length ? inArray(parkingLotsTable.id, actor.lotIds) : sql`false`)
    .orderBy(parkingLotsTable.name).limit(2000);
  return {
    sites: rows.map((row) => {
      const lanes = [
        ...Array.from({ length: row.entryLaneCount }, (_, index) => ({ key: `${row.id}:entry:${index + 1}`, direction: "ENTRY", label: `Làn vào ${index + 1}` })),
        ...Array.from({ length: row.exitLaneCount }, (_, index) => ({ key: `${row.id}:exit:${index + 1}`, direction: "EXIT", label: `Làn ra ${index + 1}` })),
      ].filter((lane) => actor.isSuper || actor.lanes.includes(lane.key));
      return { siteId: row.id, name: row.name, city: row.city, status: row.status, siteType: row.siteType, partnerId: row.partnerId, partnerName: row.partnerName, lanes };
    }),
  };
}));

const verifyBody = z.object({
  lotId: z.number().int().positive(),
  laneKey: z.string().trim().min(1).max(60).optional(),
  direction: z.enum(["ENTRY", "EXIT", "LOOKUP"]).default("LOOKUP"),
  credentialType: z.enum(CREDENTIAL_TYPES).default("RFID"),
  credential: z.string().trim().min(1).max(128).optional(),
  plateNumber: z.string().trim().max(24).optional(),
  vehicleType: z.string().trim().max(24).optional(),
  anprConfidence: z.number().int().min(0).max(100).optional(),
  imageReference: z.string().trim().max(500).optional(),
  readerId: z.number().int().positive().optional(),
  eventId: z.string().uuid("eventId phải là UUID").optional(),
  record: z.boolean().optional(),
});

router.post("/access/verify", handle(async (req) => {
  const actor = gateActor(req);
  const parsed = verifyBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0] ? `${parsed.error.issues[0].path.join(".")}: ${parsed.error.issues[0].message}` : "Dữ liệu không hợp lệ.", "VALIDATION");
  const input = parsed.data;
  assertLotVisible(actor, input.lotId);
  if (actor.role === "staff" && input.laneKey && !actor.lanes.includes(input.laneKey)) fail(403, "Làn nằm ngoài phạm vi được gán.", "LANE_DENIED");
  const credential = input.credentialType === "PLATE" ? normalizePlate(input.credential ?? input.plateNumber) : (input.credential ?? "").trim();
  if (!credential) fail(400, input.credentialType === "PLATE" ? "Nhập biển số cần kiểm tra." : "Quét hoặc nhập mã thẻ.", "CREDENTIAL_REQUIRED");
  if (input.credentialType === "PLATE" && compactPlate(credential).length < 4) fail(400, "Biển số quá ngắn.", "PLATE_INVALID");
  const engineInput = {
    lotId: input.lotId, laneKey: input.laneKey ?? null, direction: input.direction, credentialType: input.credentialType, credential,
    plateNumber: input.plateNumber ? normalizePlate(input.plateNumber) : null, vehicleType: input.vehicleType ?? null,
  };
  // Card reads at a lane are always logged; look-ups and bare plate checks only when the caller asks for it.
  const record = input.record ?? (input.credentialType !== "PLATE" && input.direction !== "LOOKUP");
  if (!record) {
    const evaluation = await evaluateAccess(db, engineInput);
    return { eventId: null, recorded: false, duplicate: false, ...evaluationView(evaluation, actor) };
  }
  const result = await db.transaction((tx) => recordAccess(tx, {
    ...engineInput, eventId: input.eventId ?? null, source: "CLOUD_PORTAL", operatorUserId: actor.userId, readerId: input.readerId ?? null,
    anprConfidence: input.anprConfidence ?? null, imageReference: input.imageReference ?? null,
  }));
  if (result.duplicate) {
    if (!result.stored) fail(409, "Lượt đọc thẻ đang được xử lý, thử lại.", "EVENT_BUSY");
    if (result.stored.event.lotId !== input.lotId) fail(409, "eventId đã được dùng cho bãi khác.", "EVENT_ID_CONFLICT");
    return { recorded: true, duplicate: true, ...describeStored(result.stored) };
  }
  return { eventId: result.eventId, recorded: true, duplicate: false, ...evaluationView(result.evaluation, actor) };
}));

/** Read-only plate check for the entry/exit forms (no event is written). */
router.get("/access/plate-check", handle(async (req) => {
  const actor = gateActor(req);
  const lotId = positiveInt(req.query.lotId);
  if (!lotId) fail(400, "Thiếu bãi xe.");
  assertLotVisible(actor, lotId);
  const plate = normalizePlate(req.query.plate ?? req.query.plateNumber);
  if (compactPlate(plate).length < 4) fail(400, "Biển số quá ngắn.", "PLATE_INVALID");
  const direction = req.query.direction === "EXIT" ? "EXIT" : req.query.direction === "ENTRY" ? "ENTRY" : "LOOKUP";
  const evaluation = await evaluateAccess(db, { lotId, direction, credentialType: "PLATE", credential: plate, vehicleType: text(req.query.vehicleType, 24) });
  return { recorded: false, ...evaluationView(evaluation, actor) };
}));

function eventFilters(actor: CardActor, query: Record<string, unknown>, options: { skipDecision?: boolean; shiftSince?: Date | null } = {}) {
  const conditions: SQL[] = [lotScope(actor), laneScope(actor)];
  // Shift history of a lane operator: the reads this account handled since its shift was opened.
  if (options.shiftSince) conditions.push(eq(cardAccessEventsTable.operatorUserId, actor.userId), sql`${cardAccessEventsTable.occurredAt} >= ${options.shiftSince}`);
  const lotId = positiveInt(query.lotId);
  if (lotId) conditions.push(eq(cardAccessEventsTable.lotId, lotId));
  const decision = typeof query.decision === "string" ? query.decision : "";
  if (!options.skipDecision) {
    if (decision === "REVIEW") conditions.push(inArray(cardAccessEventsTable.finalDecision, ["PENDING_REVIEW", "DENIED"]));
    else if (DECISION_LABELS[decision]) conditions.push(eq(cardAccessEventsTable.finalDecision, decision));
  }
  if (typeof query.reasonCode === "string" && REASON_LABELS[query.reasonCode]) conditions.push(eq(cardAccessEventsTable.finalReasonCode, query.reasonCode));
  if (typeof query.direction === "string" && DIRECTION_LABELS[query.direction]) conditions.push(eq(cardAccessEventsTable.direction, query.direction));
  if (typeof query.source === "string" && SOURCE_LABELS[query.source]) conditions.push(eq(cardAccessEventsTable.source, query.source));
  if (typeof query.laneKey === "string" && query.laneKey) conditions.push(eq(cardAccessEventsTable.laneKey, query.laneKey));
  const cardId = positiveInt(query.cardId);
  if (cardId) conditions.push(eq(cardAccessEventsTable.cardId, cardId));
  const from = isIsoDate(query.from) ? query.from : null;
  const to = isIsoDate(query.to) ? query.to : null;
  if (from) conditions.push(sql`${cardAccessEventsTable.occurredAt} >= ${vnDayStart(from)}`);
  if (to) conditions.push(sql`${cardAccessEventsTable.occurredAt} <= ${vnDayEnd(to)}`);
  const q = text(query.q, 80);
  if (q) {
    const like = `%${q}%`;
    const compact = compactPlate(q);
    conditions.push(or(
      sql`${cardAccessEventsTable.cardId} in (select id from cards where card_code ilike ${like} or card_serial ilike ${like})`,
      compact.length >= 3 ? sql`regexp_replace(upper(coalesce(${cardAccessEventsTable.plateNumber}, '')), '[^0-9A-Z]', '', 'g') like ${`%${compact}%`}` : sql`false`,
      sql`${cardAccessEventsTable.eventId} = ${q}`,
    )!);
  }
  return and(...conditions)!;
}

router.get("/access/events", handle(async (req) => {
  const actor = gateActor(req);
  const query = req.query as Record<string, unknown>;
  const { page, pageSize, offset } = pageParams(query);
  // scope=MY_SHIFT: since the caller's open cashier shift; without an open shift, since the start of today.
  let shift: { openedAt: Date; open: boolean } | null = null;
  if (query.scope === "MY_SHIFT") {
    const [open] = await db.select({ openedAt: cashierShiftsTable.openedAt }).from(cashierShiftsTable)
      .where(and(eq(cashierShiftsTable.operatorUserId, actor.userId), eq(cashierShiftsTable.status, "open"))).limit(1);
    shift = open ? { openedAt: open.openedAt, open: true } : { openedAt: vnDayStart(vnDate()), open: false };
  }
  const where = eventFilters(actor, query, { shiftSince: shift?.openedAt });
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardAccessEventsTable).where(where);
  const counts = await db.select({ decision: cardAccessEventsTable.finalDecision, total: sql<number>`count(*)::int` }).from(cardAccessEventsTable)
    .where(eventFilters(actor, query, { skipDecision: true, shiftSince: shift?.openedAt })).groupBy(cardAccessEventsTable.finalDecision);
  const rows = await db.select({ event: cardAccessEventsTable, cardCode: cardsTable.cardCode, lotName: parkingLotsTable.name, operatorName: usersTable.name })
    .from(cardAccessEventsTable).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardAccessEventsTable.lotId))
    .leftJoin(cardsTable, eq(cardsTable.id, cardAccessEventsTable.cardId))
    .leftJoin(usersTable, eq(usersTable.id, cardAccessEventsTable.operatorUserId))
    .where(where).orderBy(desc(cardAccessEventsTable.occurredAt), desc(cardAccessEventsTable.id)).limit(pageSize).offset(offset);
  return {
    items: rows.map(({ event, cardCode, lotName, operatorName }) => ({
      id: event.id, eventId: event.eventId, occurredAt: event.occurredAt, lotId: event.lotId, lotName, lane: event.laneKey,
      direction: event.direction, directionLabel: DIRECTION_LABELS[event.direction] ?? event.direction,
      credentialType: event.credentialType, credentialLabel: CREDENTIAL_LABELS[event.credentialType] ?? event.credentialType, credentialHint: event.credentialHint,
      cardId: event.cardId, cardCode, plateNumber: event.plateNumber, anprConfidence: event.anprConfidence,
      source: event.source, sourceLabel: SOURCE_LABELS[event.source] ?? event.source,
      decision: event.finalDecision, decisionLabel: DECISION_LABELS[event.finalDecision] ?? event.finalDecision,
      reasonCode: event.finalReasonCode, reasonLabel: REASON_LABELS[event.finalReasonCode] ?? event.finalReasonCode,
      operatorName, reviewable: ["DENIED", "PENDING_REVIEW"].includes(event.finalDecision),
    })),
    total: Number(total), page, pageSize, shift,
    byDecision: Object.fromEntries(counts.map((row) => [row.decision, Number(row.total)])),
    labels: { decisions: DECISION_LABELS, reasons: REASON_LABELS, directions: DIRECTION_LABELS, sources: SOURCE_LABELS },
  };
}));

async function loadEventInScope(actor: CardActor, eventId: string) {
  const [event] = await db.select().from(cardAccessEventsTable).where(and(eq(cardAccessEventsTable.eventId, eventId), lotScope(actor), laneScope(actor))).limit(1);
  if (!event) fail(404, "Không tìm thấy lượt xác thực trong phạm vi được cấp.", "EVENT_NOT_FOUND");
  return event;
}

router.get("/access/events/:eventId", handle(async (req) => {
  const actor = gateActor(req);
  const event = await loadEventInScope(actor, String(req.params.eventId));
  const stored = await storedEvaluation(db, event.eventId);
  if (!stored) fail(404, "Không tìm thấy lượt xác thực.", "EVENT_NOT_FOUND");
  const userIds = [...new Set([event.operatorUserId, ...stored.decisions.map((row) => row.decidedByUserId)].filter((id): id is number => id !== null))];
  const entitlementIds = [...new Set(stored.decisions.map((row) => row.entitlementId).filter((id): id is number => id !== null))];
  const [users, cards, [lot], entitlements] = await Promise.all([
    when(userIds.length > 0, () => db.select({ id: usersTable.id, name: usersTable.name }).from(usersTable).where(inArray(usersTable.id, userIds))),
    when(event.cardId !== null, () => db.select({ id: cardsTable.id, cardCode: cardsTable.cardCode, status: cardsTable.status }).from(cardsTable).where(eq(cardsTable.id, event.cardId!)).limit(1)),
    db.select({ name: parkingLotsTable.name }).from(parkingLotsTable).where(eq(parkingLotsTable.id, event.lotId)).limit(1),
    when(entitlementIds.length > 0, () => db.select({ id: parkingEntitlementsTable.id, entitlementCode: parkingEntitlementsTable.entitlementCode, entitlementType: parkingEntitlementsTable.entitlementType })
      .from(parkingEntitlementsTable).where(inArray(parkingEntitlementsTable.id, entitlementIds))),
  ]);
  const card = cards[0] ?? null;
  const userName = (id: number | null) => (id ? users.find((user) => user.id === id)?.name ?? `#${id}` : null);
  const described = describeStored(stored);
  return {
    ...described,
    decisions: stored.decisions.map((row) => ({
      id: row.id, decision: row.decision, decisionLabel: DECISION_LABELS[row.decision] ?? row.decision, reasonCode: row.reasonCode,
      reasonLabel: REASON_LABELS[row.reasonCode] ?? row.reasonCode, reasonText: row.reasonText, policyVersion: row.policyVersion,
      entitlementCode: entitlements.find((ent) => ent.id === row.entitlementId)?.entitlementCode ?? null,
      decidedBy: userName(row.decidedByUserId), overrideReason: row.overrideReason, createdAt: row.createdAt, manual: row.decidedByUserId !== null,
    })),
    occurredAt: event.occurredAt, receivedAt: event.receivedAt, lotId: event.lotId, lotName: lot?.name ?? null, lane: event.laneKey,
    direction: event.direction, directionLabel: DIRECTION_LABELS[event.direction] ?? event.direction,
    credentialType: event.credentialType, credentialLabel: CREDENTIAL_LABELS[event.credentialType] ?? event.credentialType, credentialHint: event.credentialHint,
    card: card ? { id: card.id, cardCode: card.cardCode, status: card.status } : null,
    plateNumber: event.plateNumber, anprConfidence: event.anprConfidence, imageReference: event.imageReference,
    source: event.source, sourceLabel: SOURCE_LABELS[event.source] ?? event.source, operatorName: userName(event.operatorUserId),
    reviewable: ["DENIED", "PENDING_REVIEW"].includes(event.finalDecision),
  };
}));

/** Operator decision on a refused / pending read: let through with a reason (MANUAL_OVERRIDE) or confirm the refusal (TQ-64). */
router.post("/access/events/:eventId/resolve", handle(async (req) => {
  const actor = gateActor(req);
  const decision = req.body?.decision === "MANUAL_OVERRIDE" ? "MANUAL_OVERRIDE" : req.body?.decision === "DENIED" ? "DENIED" : null;
  if (!decision) fail(400, "Chọn cho qua thủ công hoặc xác nhận từ chối.", "VALIDATION");
  const reason = requireReason(req.body?.reason, decision === "MANUAL_OVERRIDE" ? "Lý do cho qua" : "Lý do từ chối");
  const event = await loadEventInScope(actor, String(req.params.eventId));
  const updated = await db.transaction(async (tx) => {
    const row = await resolveAccessEvent(tx, { eventId: event.eventId, decision, reason, userId: actor.userId });
    await writeAudit(tx, actor, {
      entityType: "card_access_event", entityId: event.eventId, cardId: event.cardId, lotId: event.lotId,
      action: decision === "MANUAL_OVERRIDE" ? "ACCESS_MANUAL_OVERRIDE" : "ACCESS_DENY_CONFIRMED", reason,
      before: { decision: event.finalDecision, reasonCode: event.finalReasonCode }, after: { decision }, requestRef: event.eventId,
    });
    return row;
  });
  return {
    eventId: updated.eventId, decision: updated.finalDecision, decisionLabel: DECISION_LABELS[updated.finalDecision] ?? updated.finalDecision,
    reasonCode: updated.finalReasonCode, reasonLabel: REASON_LABELS[updated.finalReasonCode] ?? updated.finalReasonCode,
  };
}));

/** Counters for the lane monitor: today's reads by decision and what still waits for an operator. */
router.get("/access/summary", handle(async (req) => {
  const actor = gateActor(req);
  const lotId = positiveInt(req.query.lotId);
  if (lotId) assertLotVisible(actor, lotId);
  const today = vnDate();
  const scope = and(lotScope(actor), laneScope(actor), lotId ? eq(cardAccessEventsTable.lotId, lotId) : sql`true`)!;
  const [todayRows, [pending], reasons, recentDecisions] = await Promise.all([
    db.select({ decision: cardAccessEventsTable.finalDecision, total: sql<number>`count(*)::int` }).from(cardAccessEventsTable)
      .where(and(scope, sql`${cardAccessEventsTable.occurredAt} >= ${vnDayStart(today)}`)).groupBy(cardAccessEventsTable.finalDecision),
    db.select({ total: sql<number>`count(*)::int` }).from(cardAccessEventsTable)
      .where(and(scope, eq(cardAccessEventsTable.finalDecision, "PENDING_REVIEW"), sql`${cardAccessEventsTable.occurredAt} >= now() - interval '24 hours'`)),
    db.select({ reasonCode: cardAccessEventsTable.finalReasonCode, total: sql<number>`count(*)::int` }).from(cardAccessEventsTable)
      .where(and(scope, sql`${cardAccessEventsTable.occurredAt} >= ${vnDayStart(today)}`, inArray(cardAccessEventsTable.finalDecision, ["DENIED", "PENDING_REVIEW"])))
      .groupBy(cardAccessEventsTable.finalReasonCode).orderBy(desc(sql`count(*)`)).limit(8),
    db.select({ total: sql<number>`count(*)::int` }).from(cardAccessDecisionsTable)
      .innerJoin(cardAccessEventsTable, eq(cardAccessEventsTable.eventId, cardAccessDecisionsTable.eventId))
      .where(and(scope, eq(cardAccessDecisionsTable.decision, "MANUAL_OVERRIDE"), sql`${cardAccessDecisionsTable.createdAt} >= ${vnDayStart(today)}`)),
  ]);
  return {
    date: today,
    today: Object.fromEntries(todayRows.map((row) => [row.decision, Number(row.total)])),
    pendingReview: Number(pending?.total ?? 0),
    manualOverridesToday: Number(recentDecisions[0]?.total ?? 0),
    topRefusalReasons: reasons.map((row) => ({ reasonCode: row.reasonCode, reasonLabel: REASON_LABELS[row.reasonCode] ?? row.reasonCode, total: Number(row.total) })),
    labels: { decisions: DECISION_LABELS },
  };
}));

export default router;
