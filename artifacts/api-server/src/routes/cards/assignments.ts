import { Router } from "express";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  accessProfilesTable, cardAssignmentsTable, cardsTable, db, entitlementCardsTable, entitlementHistoryTable, entitlementSchedulesTable,
  entitlementSitesTable, entitlementUsageTable, entitlementVehiclesTable, parkingEntitlementsTable, parkingLotsTable, ticketsTable,
  ENTITLEMENT_TYPES,
} from "@workspace/db";
import { writeAudit } from "../../lib/cards/audit";
import {
  CARD_STATUS_LABELS, ENTITLEMENT_TYPE_LABELS, TARGET_TYPE_LABELS, compactPlate, fail, handle, isIsoDate, pageParams, positiveInt,
  requireReason, text, vnDayEnd,
} from "../../lib/cards/common";
import {
  addEntitlementPlates, createEntitlement, entitlementInputSchema, entitlementLotIds, linkCardToEntitlement, writeEntitlementHistory,
} from "../../lib/cards/entitlements";
import { actorOf, assertLotManageable, assertLotVisible, cardScope, isAdmin, loadLot, requireAdmin, type CardActor } from "../../lib/cards/scope";
import { holderNames, resolveSubject, subjectInputSchema } from "../../lib/cards/subjects";
import { repointPassCredentials } from "../../lib/cards/pass-link";
import { scheduleSiteSync } from "../../lib/cards/sync";

const router = Router();
const ASSIGNMENT_STATUS_LABELS: Record<string, string> = { PENDING: "Chờ hiệu lực", ACTIVE: "Đang hiệu lực", EXPIRED: "Hết hạn", REVOKED: "Đã thu hồi" };
const ENTITLEMENT_STATUS_LABELS: Record<string, string> = { PENDING: "Chờ hiệu lực", ACTIVE: "Đang hiệu lực", SUSPENDED: "Tạm ngưng", EXPIRED: "Hết hạn", REVOKED: "Đã thu hồi" };

const lotScopeSql = (actor: CardActor, column: unknown): SQL => actor.isSuper ? sql`true`
  : actor.lotIds.length ? sql`${column} in (${sql.join(actor.lotIds.map((id) => sql`${id}`), sql`, `)})` : sql`false`;

/** Lazy expiry (TQ-43): rows past valid_to are marked EXPIRED when looked at. */
async function expireOverdue() {
  const now = new Date();
  await db.update(cardAssignmentsTable).set({ status: "EXPIRED", updatedAt: now })
    .where(and(eq(cardAssignmentsTable.status, "ACTIVE"), sql`${cardAssignmentsTable.validTo} is not null and ${cardAssignmentsTable.validTo} <= ${now}`));
  await db.update(cardAssignmentsTable).set({ status: "ACTIVE", updatedAt: now })
    .where(and(eq(cardAssignmentsTable.status, "PENDING"), sql`${cardAssignmentsTable.validFrom} <= ${now}`));
  await db.update(parkingEntitlementsTable).set({ status: "EXPIRED", updatedAt: now })
    .where(and(inArray(parkingEntitlementsTable.status, ["ACTIVE", "PENDING"]), sql`${parkingEntitlementsTable.ticketId} is null`, sql`${parkingEntitlementsTable.validTo} is not null and ${parkingEntitlementsTable.validTo} <= ${now}`));
  await db.update(parkingEntitlementsTable).set({ status: "ACTIVE", updatedAt: now })
    .where(and(eq(parkingEntitlementsTable.status, "PENDING"), sql`${parkingEntitlementsTable.ticketId} is null`, sql`${parkingEntitlementsTable.validFrom} <= ${now}`));
}

// ───────────── Assignments (TQ-40..44) ─────────────

router.get("/assignments", handle(async (req) => {
  const actor = actorOf(req);
  await expireOverdue();
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  const conditions: SQL[] = [lotScopeSql(actor, cardAssignmentsTable.lotId)];
  const status = typeof req.query.status === "string" ? req.query.status : "";
  if (status === "CURRENT") conditions.push(inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"]));
  else if (ASSIGNMENT_STATUS_LABELS[status]) conditions.push(eq(cardAssignmentsTable.status, status));
  const lotId = positiveInt(req.query.lotId);
  if (lotId) conditions.push(eq(cardAssignmentsTable.lotId, lotId));
  if (typeof req.query.targetType === "string" && TARGET_TYPE_LABELS[req.query.targetType]) conditions.push(eq(cardAssignmentsTable.targetType, req.query.targetType));
  const q = text(req.query.q, 80);
  if (q) {
    const like = `%${q}%`;
    conditions.push(or(
      sql`${cardAssignmentsTable.cardId} in (select id from cards where card_code ilike ${like} or card_serial ilike ${like})`,
      ilike(cardAssignmentsTable.apartmentCode, like), ilike(cardAssignmentsTable.employeeCode, like),
      sql`${cardAssignmentsTable.customerId} in (select id from customers where name ilike ${like} or phone ilike ${like})`,
      sql`${cardAssignmentsTable.vehicleId} in (select id from vehicles where regexp_replace(upper(plate_number), '[^0-9A-Z]', '', 'g') like ${`%${compactPlate(q)}%`})`,
      sql`${cardAssignmentsTable.organizationId} in (select id from organizations where organization_name ilike ${like})`,
    )!);
  }
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardAssignmentsTable).where(where);
  const rows = await db.select({ assignment: cardAssignmentsTable, cardCode: cardsTable.cardCode, cardStatus: cardsTable.status, lotName: parkingLotsTable.name })
    .from(cardAssignmentsTable).innerJoin(cardsTable, eq(cardsTable.id, cardAssignmentsTable.cardId)).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardAssignmentsTable.lotId))
    .where(where).orderBy(desc(cardAssignmentsTable.id)).limit(pageSize).offset(offset);
  const names = await holderNames(db, rows.map((row) => row.assignment));
  return {
    items: rows.map((row) => ({
      ...row.assignment, cardCode: row.cardCode, cardStatus: row.cardStatus, cardStatusLabel: CARD_STATUS_LABELS[row.cardStatus], lotName: row.lotName,
      holderName: names(row.assignment).name, targetTypeLabel: TARGET_TYPE_LABELS[row.assignment.targetType], statusLabel: ASSIGNMENT_STATUS_LABELS[row.assignment.status],
    })),
    total: Number(total), page, pageSize, statusLabels: ASSIGNMENT_STATUS_LABELS,
  };
}));

/** Only secondary/temporary assignments are revoked on their own; the primary one ends through return, replacement or reassignment. */
router.post("/assignments/:id/revoke", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã lần gán không hợp lệ.");
  const reason = requireReason(req.body?.reason);
  const row = await db.transaction(async (tx) => {
    const [assignment] = await tx.select().from(cardAssignmentsTable).where(eq(cardAssignmentsTable.id, id)).for("update");
    if (!assignment) fail(404, "Không tìm thấy lần gán.");
    assertLotManageable(actor, assignment.lotId);
    if (assignment.assignmentType === "PRIMARY") fail(409, "Lần gán chính kết thúc bằng thu hồi thẻ, đổi thẻ hoặc đổi người sử dụng.", "PRIMARY_ASSIGNMENT");
    if (!["ACTIVE", "PENDING"].includes(assignment.status)) fail(409, "Lần gán đã kết thúc.", "ASSIGNMENT_STATE");
    const [updated] = await tx.update(cardAssignmentsTable).set({ status: "REVOKED", revokedBy: actor.userId, revokedAt: new Date(), revokedReason: reason, updatedAt: new Date() })
      .where(eq(cardAssignmentsTable.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "card_assignment", entityId: id, cardId: assignment.cardId, lotId: assignment.lotId, action: "REVOKE_ASSIGNMENT", reason, before: { status: assignment.status }, after: { status: "REVOKED" } });
    return updated;
  });
  scheduleSiteSync([row.lotId]);
  return row;
}));

// ───────────── Entitlements (TQ-50..54) ─────────────

async function entitlementInScope(actor: CardActor, id: number, manage = false) {
  const [entitlement] = await db.select().from(parkingEntitlementsTable).where(eq(parkingEntitlementsTable.id, id)).limit(1);
  if (!entitlement) fail(404, "Không tìm thấy quyền gửi xe.", "ENTITLEMENT_NOT_FOUND");
  if (manage) assertLotManageable(actor, entitlement.lotId);
  else assertLotVisible(actor, entitlement.lotId, "Quyền gửi xe thuộc bãi ngoài phạm vi.");
  return entitlement;
}

router.get("/entitlements", handle(async (req) => {
  const actor = actorOf(req);
  await expireOverdue();
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  const conditions: SQL[] = [actor.isSuper ? sql`true` : or(lotScopeSql(actor, parkingEntitlementsTable.lotId),
    actor.lotIds.length ? sql`exists (select 1 from entitlement_sites s where s.entitlement_id = ${parkingEntitlementsTable.id} and s.lot_id in (${sql.join(actor.lotIds.map((id) => sql`${id}`), sql`, `)}))` : sql`false`)!];
  const status = typeof req.query.status === "string" ? req.query.status : "";
  if (ENTITLEMENT_STATUS_LABELS[status]) conditions.push(eq(parkingEntitlementsTable.status, status));
  const typeCondition = typeof req.query.type === "string" && (ENTITLEMENT_TYPES as readonly string[]).includes(req.query.type) ? eq(parkingEntitlementsTable.entitlementType, req.query.type) : null;
  if (typeCondition) conditions.push(typeCondition);
  const lotId = positiveInt(req.query.lotId);
  if (lotId) conditions.push(or(eq(parkingEntitlementsTable.lotId, lotId), sql`exists (select 1 from entitlement_sites s where s.entitlement_id = ${parkingEntitlementsTable.id} and s.lot_id = ${lotId})`)!);
  const expiringDays = positiveInt(req.query.expiringDays);
  if (expiringDays) conditions.push(sql`${parkingEntitlementsTable.validTo} is not null and ${parkingEntitlementsTable.validTo} <= now() + make_interval(days => ${expiringDays}) and ${parkingEntitlementsTable.validTo} > now()`);
  const q = text(req.query.q, 80);
  if (q) {
    const like = `%${q}%`;
    conditions.push(or(ilike(parkingEntitlementsTable.entitlementCode, like), ilike(parkingEntitlementsTable.holderName, like),
      sql`exists (select 1 from entitlement_vehicles ev where ev.entitlement_id = ${parkingEntitlementsTable.id} and regexp_replace(upper(ev.plate_number), '[^0-9A-Z]', '', 'g') like ${`%${compactPlate(q)}%`})`,
      sql`${parkingEntitlementsTable.customerId} in (select id from customers where name ilike ${like} or phone ilike ${like})`)!);
  }
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(parkingEntitlementsTable).where(where);
  // Entitlement Plans: how many rights of each plan match the other filters, so the list can be narrowed by plan.
  const typeCounts = await db.select({ type: parkingEntitlementsTable.entitlementType, total: sql<number>`count(*)::int` })
    .from(parkingEntitlementsTable).where(and(...conditions.filter((condition) => condition !== typeCondition))!).groupBy(parkingEntitlementsTable.entitlementType);
  const rows = await db.select({ entitlement: parkingEntitlementsTable, lotName: parkingLotsTable.name, ticketNumber: ticketsTable.ticketNumber })
    .from(parkingEntitlementsTable).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, parkingEntitlementsTable.lotId))
    .leftJoin(ticketsTable, eq(ticketsTable.id, parkingEntitlementsTable.ticketId))
    .where(where).orderBy(desc(parkingEntitlementsTable.id)).limit(pageSize).offset(offset);
  const ids = rows.map((row) => row.entitlement.id);
  const [plates, cards, extraSites] = ids.length ? await Promise.all([
    db.select().from(entitlementVehiclesTable).where(and(inArray(entitlementVehiclesTable.entitlementId, ids), eq(entitlementVehiclesTable.status, "ACTIVE"))),
    db.select({ entitlementId: entitlementCardsTable.entitlementId, cardCode: cardsTable.cardCode }).from(entitlementCardsTable).innerJoin(cardsTable, eq(cardsTable.id, entitlementCardsTable.cardId))
      .where(and(inArray(entitlementCardsTable.entitlementId, ids), eq(entitlementCardsTable.status, "ACTIVE"))),
    db.select({ entitlementId: entitlementSitesTable.entitlementId, siteName: parkingLotsTable.name }).from(entitlementSitesTable)
      .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, entitlementSitesTable.lotId)).where(inArray(entitlementSitesTable.entitlementId, ids)),
  ]) : [[], [], []];
  const names = await holderNames(db, rows.map((row) => row.entitlement));
  return {
    // The granting site is returned as siteId: a right that also applies at the caller's site stays visible (read-only)
    // even when it was granted by another site of the same partner.
    items: rows.map((row) => {
      const { lotId: homeLotId, ...entitlement } = row.entitlement;
      return {
        ...entitlement, siteId: homeLotId, viewable: actor.isSuper || actor.lotIds.includes(homeLotId),
        manageable: isAdmin(actor) && (actor.isSuper || actor.lotIds.includes(homeLotId)),
        lotName: row.lotName, ticketNumber: row.ticketNumber, typeLabel: ENTITLEMENT_TYPE_LABELS[entitlement.entitlementType],
        statusLabel: ENTITLEMENT_STATUS_LABELS[entitlement.status], holderDisplay: entitlement.holderName ?? names(row.entitlement).name,
        plates: plates.filter((plate) => plate.entitlementId === entitlement.id).map((plate) => plate.plateNumber),
        cardCodes: cards.filter((card) => card.entitlementId === entitlement.id).map((card) => card.cardCode),
        extraSiteNames: extraSites.filter((site) => site.entitlementId === entitlement.id).map((site) => site.siteName),
      };
    }),
    total: Number(total), page, pageSize, typeLabels: ENTITLEMENT_TYPE_LABELS, statusLabels: ENTITLEMENT_STATUS_LABELS,
    byType: Object.fromEntries(typeCounts.map((row) => [row.type, Number(row.total)])),
  };
}));

router.get("/entitlements/:id", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã quyền không hợp lệ.");
  const entitlement = await entitlementInScope(actor, id);
  const [sites, vehicles, cards, schedules, history, usage, profile, ticket] = await Promise.all([
    db.select({ lotId: entitlementSitesTable.lotId, lotName: parkingLotsTable.name }).from(entitlementSitesTable).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, entitlementSitesTable.lotId)).where(eq(entitlementSitesTable.entitlementId, id)),
    db.select().from(entitlementVehiclesTable).where(eq(entitlementVehiclesTable.entitlementId, id)).orderBy(desc(entitlementVehiclesTable.id)),
    db.select({ link: entitlementCardsTable, cardCode: cardsTable.cardCode, cardStatus: cardsTable.status }).from(entitlementCardsTable).innerJoin(cardsTable, eq(cardsTable.id, entitlementCardsTable.cardId)).where(eq(entitlementCardsTable.entitlementId, id)).orderBy(desc(entitlementCardsTable.id)),
    db.select().from(entitlementSchedulesTable).where(eq(entitlementSchedulesTable.entitlementId, id)),
    db.select().from(entitlementHistoryTable).where(eq(entitlementHistoryTable.entitlementId, id)).orderBy(desc(entitlementHistoryTable.id)).limit(100),
    db.select().from(entitlementUsageTable).where(eq(entitlementUsageTable.entitlementId, id)).orderBy(desc(entitlementUsageTable.id)).limit(50),
    entitlement.accessProfileId ? db.select().from(accessProfilesTable).where(eq(accessProfilesTable.id, entitlement.accessProfileId)).limit(1) : Promise.resolve([]),
    entitlement.ticketId ? db.select().from(ticketsTable).where(eq(ticketsTable.id, entitlement.ticketId)).limit(1) : Promise.resolve([]),
  ]);
  const names = await holderNames(db, [entitlement]);
  return {
    ...entitlement, typeLabel: ENTITLEMENT_TYPE_LABELS[entitlement.entitlementType], statusLabel: ENTITLEMENT_STATUS_LABELS[entitlement.status],
    targetTypeLabel: TARGET_TYPE_LABELS[entitlement.targetType], holderDisplay: entitlement.holderName ?? names(entitlement).name,
    sites, vehicles, cards: cards.map((row) => ({ ...row.link, cardCode: row.cardCode, cardStatus: row.cardStatus, cardStatusLabel: CARD_STATUS_LABELS[row.cardStatus] })),
    schedules, history, usage, accessProfile: profile[0] ?? null,
    pass: ticket[0] ? { id: ticket[0].id, ticketNumber: ticket[0].ticketNumber, plateNumber: ticket[0].plateNumber, startsAt: ticket[0].startsAt, expiresAt: ticket[0].expiresAt, membershipStatus: ticket[0].membershipStatus, paymentStatus: ticket[0].paymentStatus } : null,
  };
}));

router.post("/entitlements", handle(async (req, res) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const parsed = z.object({ lotId: z.number().int().positive(), subject: subjectInputSchema, data: entitlementInputSchema, cardIds: z.array(z.number().int().positive()).max(20).default([]) }).safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0] ? `${parsed.error.issues[0].path.join(".")}: ${parsed.error.issues[0].message}` : "Dữ liệu không hợp lệ.", "VALIDATION");
  assertLotManageable(actor, parsed.data.lotId);
  const lot = await loadLot(db, parsed.data.lotId);
  const result = await db.transaction(async (tx) => {
    for (const cardId of parsed.data.cardIds) {
      const [card] = await tx.select({ id: cardsTable.id, status: cardsTable.status }).from(cardsTable).where(and(eq(cardsTable.id, cardId), cardScope(actor))).limit(1);
      if (!card) fail(404, `Không tìm thấy thẻ #${cardId} trong phạm vi.`);
      if (card.status !== "ACTIVE") fail(409, "Chỉ liên kết quyền với thẻ đang sử dụng.", "CARD_NOT_ACTIVE");
    }
    const subject = await resolveSubject(tx, parsed.data.subject, lot);
    const created = await createEntitlement(tx, actor, { lot, subject, data: parsed.data.data, cardIds: parsed.data.cardIds });
    await writeAudit(tx, actor, { entityType: "parking_entitlement", entityId: created.entitlement.id, lotId: lot.id, action: created.created ? "CREATE" : "LINK_EXISTING", after: created.entitlement });
    return created;
  });
  scheduleSiteSync(await entitlementLotIds(db, [result.entitlement.id]));
  res.status(201);
  return result.entitlement;
}));

router.patch("/entitlements/:id", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  const parsed = z.object({
    validTo: z.string().refine(isIsoDate).nullable().optional(), maxVehicles: z.number().int().min(1).max(50).optional(), maxConcurrent: z.number().int().min(1).max(500).optional(),
    maxUses: z.number().int().min(1).max(100000).nullable().optional(), coversParkingFee: z.boolean().optional(), requirePlateMatch: z.boolean().optional(),
    zone: z.string().trim().max(60).nullable().optional(), notes: z.string().trim().max(500).nullable().optional(), accessProfileId: z.number().int().positive().nullable().optional(),
    extraLotIds: z.array(z.number().int().positive()).max(50).optional(),
    schedule: z.object({ daysOfWeek: z.string().regex(/^[1-7](,[1-7])*$/), startTime: z.string().regex(/^\d{2}:\d{2}$/), endTime: z.string().regex(/^\d{2}:\d{2}$/) }).nullable().optional(),
  }).safeParse(req.body);
  if (!id || !parsed.success) fail(400, parsed.success ? "Mã quyền không hợp lệ." : parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  const before = await entitlementInScope(actor, id, true);
  if (before.ticketId && parsed.data.validTo !== undefined) fail(409, "Thời hạn của vé tháng được sửa ở màn hình vé tháng (gia hạn).", "PASS_MANAGED");
  const { extraLotIds, schedule, validTo, ...rest } = parsed.data;
  const beforeSites = await db.select({ lotId: entitlementSitesTable.lotId }).from(entitlementSitesTable).where(eq(entitlementSitesTable.entitlementId, id));
  const row = await db.transaction(async (tx) => {
    const nextValidTo = validTo === undefined ? undefined : validTo === null ? null : vnDayEnd(validTo);
    if (nextValidTo && nextValidTo <= before.validFrom) fail(400, "Ngày kết thúc phải sau ngày bắt đầu.", "DATES_INVALID");
    const [updated] = await tx.update(parkingEntitlementsTable).set({
      ...rest, ...(nextValidTo !== undefined ? { validTo: nextValidTo } : {}),
      ...(nextValidTo !== undefined && before.status === "EXPIRED" && (!nextValidTo || nextValidTo > new Date()) ? { status: "ACTIVE" } : {}),
      updatedBy: actor.userId, updatedAt: new Date(),
    }).where(eq(parkingEntitlementsTable.id, id)).returning();
    if (extraLotIds) {
      for (const lotId of extraLotIds) assertLotVisible(actor, lotId);
      await tx.delete(entitlementSitesTable).where(eq(entitlementSitesTable.entitlementId, id));
      const extra = [...new Set(extraLotIds.filter((lotId) => lotId !== before.lotId))];
      if (extra.length) await tx.insert(entitlementSitesTable).values(extra.map((lotId) => ({ entitlementId: id, lotId })));
    }
    if (schedule !== undefined) {
      await tx.delete(entitlementSchedulesTable).where(eq(entitlementSchedulesTable.entitlementId, id));
      if (schedule) await tx.insert(entitlementSchedulesTable).values({ entitlementId: id, ...schedule });
    }
    await writeEntitlementHistory(tx, actor, id, "UPDATED", { fromStatus: before.status, toStatus: updated.status, details: { ...parsed.data } });
    await writeAudit(tx, actor, { entityType: "parking_entitlement", entityId: id, lotId: before.lotId, action: "UPDATE", before, after: updated });
    return updated;
  });
  scheduleSiteSync([...await entitlementLotIds(db, [id]), ...beforeSites.map((site) => site.lotId)]);
  return row;
}));

router.post("/entitlements/:id/status", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  const status = String(req.body?.status ?? "");
  if (!id || !["ACTIVE", "SUSPENDED", "REVOKED"].includes(status)) fail(400, "Trạng thái không hợp lệ.");
  const reason = requireReason(req.body?.reason);
  const before = await entitlementInScope(actor, id, true);
  if (before.status === "REVOKED") fail(409, "Quyền đã thu hồi, tạo quyền mới nếu cần.", "ENTITLEMENT_REVOKED");
  if (before.ticketId && status === "ACTIVE" && before.status !== "SUSPENDED") fail(409, "Trạng thái vé tháng được quản lý ở màn hình vé tháng.", "PASS_MANAGED");
  const row = await db.transaction(async (tx) => {
    const [updated] = await tx.update(parkingEntitlementsTable).set({ status, statusReason: reason, updatedBy: actor.userId, updatedAt: new Date() }).where(eq(parkingEntitlementsTable.id, id)).returning();
    if (status === "REVOKED") await tx.update(entitlementCardsTable).set({ status: "REMOVED", unlinkedAt: new Date() }).where(and(eq(entitlementCardsTable.entitlementId, id), eq(entitlementCardsTable.status, "ACTIVE")));
    await writeEntitlementHistory(tx, actor, id, `STATUS_${status}`, { fromStatus: before.status, toStatus: status, reason });
    await writeAudit(tx, actor, { entityType: "parking_entitlement", entityId: id, lotId: before.lotId, action: `STATUS_${status}`, reason, before: { status: before.status }, after: { status } });
    return updated;
  });
  scheduleSiteSync(await entitlementLotIds(db, [id]));
  return row;
}));

router.post("/entitlements/:id/vehicles", handle(async (req, res) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  const plate = text(req.body?.plateNumber, 24);
  if (!id || !plate || compactPlate(plate).length < 4) fail(400, "Biển số không hợp lệ.");
  const entitlement = await entitlementInScope(actor, id, true);
  await db.transaction(async (tx) => {
    const added = await addEntitlementPlates(tx, actor, entitlement, [plate]);
    if (!added) fail(409, "Biển số đã có trong quyền này.", "PLATE_EXISTS");
    await writeEntitlementHistory(tx, actor, id, "VEHICLE_ADDED", { details: { plateNumber: plate } });
  });
  scheduleSiteSync(await entitlementLotIds(db, [id]));
  res.status(201);
  return { ok: true };
}));

router.delete("/entitlements/:id/vehicles/:rowId", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  const rowId = positiveInt(req.params.rowId);
  if (!id || !rowId) fail(400, "Dữ liệu không hợp lệ.");
  await entitlementInScope(actor, id, true);
  const [removed] = await db.update(entitlementVehiclesTable).set({ status: "REMOVED", removedAt: new Date() })
    .where(and(eq(entitlementVehiclesTable.id, rowId), eq(entitlementVehiclesTable.entitlementId, id), eq(entitlementVehiclesTable.status, "ACTIVE"))).returning();
  if (!removed) fail(404, "Không tìm thấy xe trong quyền này.");
  await writeEntitlementHistory(db, actor, id, "VEHICLE_REMOVED", { details: { plateNumber: removed.plateNumber } });
  scheduleSiteSync(await entitlementLotIds(db, [id]));
  return { ok: true };
}));

router.post("/entitlements/:id/cards", handle(async (req, res) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  const cardId = positiveInt(req.body?.cardId);
  if (!id || !cardId) fail(400, "Dữ liệu không hợp lệ.");
  const entitlement = await entitlementInScope(actor, id, true);
  if (["REVOKED", "EXPIRED"].includes(entitlement.status)) fail(409, "Quyền đã hết hiệu lực.", "ENTITLEMENT_INACTIVE");
  const [card] = await db.select().from(cardsTable).where(and(eq(cardsTable.id, cardId), cardScope(actor))).limit(1);
  if (!card) fail(404, "Không tìm thấy thẻ trong phạm vi.");
  if (card.status !== "ACTIVE") fail(409, "Chỉ liên kết với thẻ đang sử dụng.", "CARD_NOT_ACTIVE");
  await db.transaction(async (tx) => {
    if (!await linkCardToEntitlement(tx, actor, id, cardId)) fail(409, "Thẻ đã liên kết với quyền này.", "ALREADY_LINKED");
    await writeEntitlementHistory(tx, actor, id, "CARD_LINKED", { details: { cardId, cardCode: card.cardCode } });
    await writeAudit(tx, actor, { entityType: "parking_entitlement", entityId: id, cardId, lotId: entitlement.lotId, action: "LINK_CARD" });
  });
  scheduleSiteSync(await entitlementLotIds(db, [id]));
  res.status(201);
  return { ok: true };
}));

router.delete("/entitlements/:id/cards/:cardId", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  const cardId = positiveInt(req.params.cardId);
  if (!id || !cardId) fail(400, "Dữ liệu không hợp lệ.");
  const entitlement = await entitlementInScope(actor, id, true);
  await db.transaction(async (tx) => {
    const [removed] = await tx.update(entitlementCardsTable).set({ status: "REMOVED", unlinkedAt: new Date() })
      .where(and(eq(entitlementCardsTable.entitlementId, id), eq(entitlementCardsTable.cardId, cardId), eq(entitlementCardsTable.status, "ACTIVE"))).returning();
    if (!removed) fail(404, "Thẻ không liên kết với quyền này.");
    // A monthly pass keeps the card number as text: clear it so saving the pass later does not link the card again.
    const [card] = await tx.select().from(cardsTable).where(eq(cardsTable.id, cardId)).limit(1);
    if (card) await repointPassCredentials(tx, [id], card, null);
    await writeEntitlementHistory(tx, actor, id, "CARD_UNLINKED", { details: { cardId } });
    await writeAudit(tx, actor, { entityType: "parking_entitlement", entityId: id, cardId, lotId: entitlement.lotId, action: "UNLINK_CARD" });
  });
  scheduleSiteSync(await entitlementLotIds(db, [id]));
  return { ok: true };
}));

export default router;
