import { Router, type RequestHandler } from "express";
import { and, asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  cardAccessEventsTable, cardAssignmentsTable, cardAuditLogsTable, cardBatchesTable, cardDepositsTable, cardFeeTransactionsTable,
  cardFormatsTable, cardIncidentReportsTable, cardIssuancesTable, cardProductsTable, cardProvidersTable, cardReplacementsTable,
  cardReturnsTable, cardStatusHistoriesTable, cardStockTransactionsTable, cardTechnologiesTable, cardTypesTable, cardWarehousesTable,
  cardsTable, db, entitlementCardsTable, parkingEntitlementsTable, parkingLotsTable, usersTable, type Card, type CardAssignment,
} from "@workspace/db";
import { entitlementsForCard } from "../../lib/cards/access-engine";
import { changeCardStatus, writeAudit, writeStockMoves } from "../../lib/cards/audit";
import {
  CARD_STATUS_LABELS, DECISION_LABELS, ENTITLEMENT_TYPE_LABELS, REASON_LABELS, STOCK_TYPE_LABELS, TARGET_TYPE_LABELS, documentCode, fail, handle, maskUid,
  money, moneyText, pageParams, positiveInt, requireReason, reserveIds, text, type Tx,
} from "../../lib/cards/common";
import {
  createEntitlement, entitlementInputSchema, entitlementLotIds, linkCardToEntitlement, moveCardLinks, unlinkCardFromEntitlements, writeEntitlementHistory,
} from "../../lib/cards/entitlements";
import { issueCard, recordCardMoney, type PaymentMethod } from "../../lib/cards/issuance";
import { repointPassCredentials } from "../../lib/cards/pass-link";
import { FEE_TYPE_LABELS, effectiveFee, effectiveRules, type FeeType } from "../../lib/cards/policy";
import {
  actorOf, assertLotManageable, canManageWarehouse, isAdmin, loadCardInScope, loadLot, requireAdmin, requireSuper, type CardActor,
} from "../../lib/cards/scope";
import { holderNames, resolveSubject, subjectInputSchema, type ResolvedSubject } from "../../lib/cards/subjects";
import { scheduleSiteSync } from "../../lib/cards/sync";
import { WAREHOUSE_TYPE_LABELS, ensureSiteWarehouse } from "../../lib/cards/warehouses";
import { assignmentWindow, lockCardForIssue } from "./issuance";
import { uidVisible } from "./inventory";

/**
 * Card-level routes (Card 360 + lifecycle). Mounted last in the /cards router: Express 5 has no inline
 * regex for params, so `numericId` hands every non-numeric first segment to the remaining routers.
 */
const router = Router();
const numericId: RequestHandler = (req, _res, next) => (/^\d{1,9}$/.test(String(req.params.id)) ? next() : next("route"));

const INCIDENT_TYPE_LABELS: Record<string, string> = { LOST: "Báo mất", DAMAGED: "Báo hỏng", STOLEN: "Báo bị trộm" };
const INCIDENT_STATUS_LABELS: Record<string, string> = { OPEN: "Chờ xác nhận", CONFIRMED: "Đã xác nhận", REJECTED: "Không xác nhận", RESOLVED: "Đã xử lý" };
const REPLACEMENT_REASON_LABELS: Record<string, string> = { LOST: "Mất thẻ", DAMAGED: "Hỏng thẻ", STOLEN: "Bị trộm", UPGRADE: "Nâng cấp/đổi loại", OTHER: "Lý do khác" };
const RETURN_REASON_LABELS: Record<string, string> = {
  END_OF_SERVICE: "Hết thời hạn sử dụng", CUSTOMER_REQUEST: "Khách hàng yêu cầu", EMPLOYEE_LEFT: "Nhân viên nghỉ việc",
  POLICY_VIOLATION: "Vi phạm quy định", OTHER: "Lý do khác",
};
const CONDITION_LABELS: Record<string, string> = { GOOD: "Còn tốt", DAMAGED: "Hỏng", LOST: "Không thu lại được" };
const DEPOSIT_STATUS_LABELS: Record<string, string> = { HELD: "Đang giữ", REFUNDED: "Đã hoàn", FORFEITED: "Giữ lại", TRANSFERRED: "Chuyển sang thẻ mới" };
const ASSIGNMENT_STATUS_LABELS: Record<string, string> = { PENDING: "Chờ hiệu lực", ACTIVE: "Đang hiệu lực", EXPIRED: "Hết hạn", REVOKED: "Đã thu hồi" };
const ASSIGNMENT_TYPE_LABELS: Record<string, string> = { PRIMARY: "Chính", SECONDARY: "Phụ", TEMPORARY: "Tạm thời" };
const ENTITLEMENT_STATUS_LABELS: Record<string, string> = { PENDING: "Chờ hiệu lực", ACTIVE: "Đang hiệu lực", SUSPENDED: "Tạm ngưng", EXPIRED: "Hết hạn", REVOKED: "Đã thu hồi" };
export const FEE_LABELS: Record<string, string> = {
  ...FEE_TYPE_LABELS, DEPOSIT_COLLECT: "Thu tiền cọc", DEPOSIT_REFUND: "Hoàn tiền cọc", DEPOSIT_FORFEIT: "Giữ lại tiền cọc", FEE_REFUND: "Hoàn phí",
};

const lotScopeSql = (actor: CardActor, column: unknown): SQL => actor.isSuper ? sql`true`
  : actor.lotIds.length ? sql`${column} in (${sql.join(actor.lotIds.map((id) => sql`${id}`), sql`, `)})` : sql`false`;

// ───────────── Shared helpers ─────────────

type Ctx = { card: Card; assignment: CardAssignment | null; warehouse: typeof cardWarehousesTable.$inferSelect; lotId: number | null };

/** Locks the card and resolves who manages it: the lot of its active assignment, else the lot of its site warehouse. */
async function lockCard(tx: Tx, actor: CardActor, cardId: number): Promise<Ctx> {
  const card = await loadCardInScope(tx, actor, cardId, true);
  const [assignment] = await tx.select().from(cardAssignmentsTable).where(and(
    eq(cardAssignmentsTable.cardId, card.id), eq(cardAssignmentsTable.assignmentType, "PRIMARY"), inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"]),
  )).limit(1);
  const [warehouse] = await tx.select().from(cardWarehousesTable).where(eq(cardWarehousesTable.id, card.currentWarehouseId)).limit(1);
  if (!warehouse) fail(409, "Thẻ chưa thuộc kho nào.", "WAREHOUSE_MISSING");
  return { card, assignment: assignment ?? null, warehouse, lotId: assignment?.lotId ?? warehouse.lotId ?? null };
}

function canManage(actor: CardActor, ctx: Pick<Ctx, "warehouse" | "lotId">) {
  if (!isAdmin(actor)) return false;
  if (actor.isSuper) return true;
  if (ctx.lotId) return actor.lotIds.includes(ctx.lotId);
  return canManageWarehouse(actor, ctx.warehouse);
}
function assertManage(actor: CardActor, ctx: Ctx) {
  requireAdmin(actor);
  if (!canManage(actor, ctx)) fail(403, "Thẻ thuộc kho/bãi bạn không quản lý.", "SCOPE_DENIED");
}

async function closeAssignments(tx: Tx, actor: CardActor, cardId: number, reason: string) {
  return tx.update(cardAssignmentsTable).set({ status: "REVOKED", revokedBy: actor.userId, revokedAt: new Date(), revokedReason: reason, updatedAt: new Date() })
    .where(and(eq(cardAssignmentsTable.cardId, cardId), inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"]))).returning();
}

async function subjectOfAssignment(tx: Tx, assignment: CardAssignment): Promise<ResolvedSubject> {
  const holder = (await holderNames(tx, [assignment]))(assignment);
  return {
    targetType: assignment.targetType, customerId: assignment.customerId, vehicleId: assignment.vehicleId, organizationId: assignment.organizationId,
    staffId: assignment.staffId, holderName: holder.name, holderPhone: holder.phone, plateNumber: holder.plateNumber, vehicleType: null,
    apartmentCode: assignment.apartmentCode, employeeCode: assignment.employeeCode, employerOrganizationId: assignment.employerOrganizationId, created: [],
  };
}

/** Lots whose offline snapshot must change when this card changes (TQ-90). */
async function lotsTouched(cardId: number, extra: Array<number | null | undefined> = []) {
  const [assignments, links] = await Promise.all([
    db.selectDistinct({ lotId: cardAssignmentsTable.lotId }).from(cardAssignmentsTable).where(eq(cardAssignmentsTable.cardId, cardId)),
    db.select({ entitlementId: entitlementCardsTable.entitlementId }).from(entitlementCardsTable).where(eq(entitlementCardsTable.cardId, cardId)),
  ]);
  return [...assignments.map((row) => row.lotId), ...await entitlementLotIds(db, [...new Set(links.map((row) => row.entitlementId))]), ...extra];
}

function cardView(card: Card, showUid: boolean) {
  return {
    id: card.id, cardCode: card.cardCode, cardUid: showUid ? card.cardUid : null, uidMasked: maskUid(card.cardUid), cardSerial: card.cardSerial,
    status: card.status, statusLabel: CARD_STATUS_LABELS[card.status] ?? card.status, statusReason: card.statusReason,
    statusBeforeSuspend: card.statusBeforeSuspend, notes: card.notes, issuedAt: card.issuedAt, activatedAt: card.activatedAt,
    lastUsedAt: card.lastUsedAt, createdAt: card.createdAt, updatedAt: card.updatedAt,
  };
}

// ───────────── Lifecycle lists (declared before "/:id") ─────────────

router.get("/incidents", handle(async (req) => {
  const actor = actorOf(req);
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  // Incidents of cards still in a partner warehouse carry no lot: the partner that owns the warehouse sees them.
  const scope: SQL = actor.isSuper ? sql`true` : or(
    lotScopeSql(actor, cardIncidentReportsTable.lotId),
    actor.role === "partner_admin" && actor.partnerId
      ? sql`${cardIncidentReportsTable.lotId} is null and ${cardIncidentReportsTable.cardId} in (select c.id from cards c join card_warehouses w on w.id = c.current_warehouse_id where w.location_type = 'PARTNER' and w.partner_id = ${actor.partnerId})`
      : sql`false`,
  )!;
  const conditions: SQL[] = [scope];
  const status = typeof req.query.status === "string" ? req.query.status : "";
  if (INCIDENT_STATUS_LABELS[status]) conditions.push(eq(cardIncidentReportsTable.status, status));
  const lotId = positiveInt(req.query.lotId);
  if (lotId) conditions.push(eq(cardIncidentReportsTable.lotId, lotId));
  // Lost Cards and Damaged Cards are separate menu entries; a stolen card is handled as a lost one.
  if (req.query.reportType === "LOST") conditions.push(inArray(cardIncidentReportsTable.reportType, ["LOST", "STOLEN"]));
  else if (req.query.reportType === "DAMAGED") conditions.push(eq(cardIncidentReportsTable.reportType, "DAMAGED"));
  const q = text(req.query.q, 80);
  if (q) conditions.push(or(sql`${cardIncidentReportsTable.reportCode} ilike ${`%${q}%`}`, sql`${cardIncidentReportsTable.cardId} in (select id from cards where card_code ilike ${`%${q}%`} or card_serial ilike ${`%${q}%`})`)!);
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardIncidentReportsTable).where(where);
  const rows = await db.select({ incident: cardIncidentReportsTable, cardCode: cardsTable.cardCode, cardStatus: cardsTable.status, lotName: parkingLotsTable.name, reporterName: usersTable.name })
    .from(cardIncidentReportsTable).innerJoin(cardsTable, eq(cardsTable.id, cardIncidentReportsTable.cardId))
    .leftJoin(parkingLotsTable, eq(parkingLotsTable.id, cardIncidentReportsTable.lotId))
    .leftJoin(usersTable, eq(usersTable.id, cardIncidentReportsTable.reportedByUserId))
    .where(where).orderBy(sql`case when ${cardIncidentReportsTable.status} = 'OPEN' then 0 else 1 end`, desc(cardIncidentReportsTable.id)).limit(pageSize).offset(offset);
  const [{ open, openLost, openDamaged }] = await db.select({
    open: sql<number>`count(*)::int`,
    openLost: sql<number>`count(*) filter (where ${cardIncidentReportsTable.reportType} in ('LOST', 'STOLEN'))::int`,
    openDamaged: sql<number>`count(*) filter (where ${cardIncidentReportsTable.reportType} = 'DAMAGED')::int`,
  }).from(cardIncidentReportsTable).where(and(scope, eq(cardIncidentReportsTable.status, "OPEN")));
  return {
    items: rows.map((row) => ({
      ...row.incident, cardCode: row.cardCode, cardStatus: row.cardStatus, cardStatusLabel: CARD_STATUS_LABELS[row.cardStatus], lotName: row.lotName,
      reporterName: row.reporterName, typeLabel: INCIDENT_TYPE_LABELS[row.incident.reportType], statusLabel: INCIDENT_STATUS_LABELS[row.incident.status],
    })),
    total: Number(total), open: Number(open), openByType: { LOST: Number(openLost), DAMAGED: Number(openDamaged) }, page, pageSize, statusLabels: INCIDENT_STATUS_LABELS,
  };
}));

async function decideIncident(actor: CardActor, incidentId: number, decision: "CONFIRMED" | "REJECTED", note: string) {
  const result = await db.transaction(async (tx) => {
    const [incident] = await tx.select().from(cardIncidentReportsTable).where(eq(cardIncidentReportsTable.id, incidentId)).for("update");
    if (!incident) fail(404, "Không tìm thấy báo cáo sự cố.", "INCIDENT_NOT_FOUND");
    if (incident.status !== "OPEN") fail(409, "Báo cáo đã được xử lý.", "INCIDENT_STATE");
    const ctx = await lockCard(tx, actor, incident.cardId);
    assertManage(actor, ctx);
    let card = ctx.card;
    if (decision === "CONFIRMED") {
      const toStatus = incident.reportType === "DAMAGED" ? "DAMAGED" : "LOST";
      if (!["ACTIVE", "ISSUED", "SUSPENDED"].includes(card.status)) fail(409, `Thẻ đang "${CARD_STATUS_LABELS[card.status]}", không xác nhận được.`, "CARD_STATE");
      card = await changeCardStatus(tx, actor, card, toStatus, { reason: `Xác nhận ${incident.reportCode}: ${note}`, referenceType: "INCIDENT", referenceCode: incident.reportCode, set: { statusBeforeSuspend: null } });
    } else if (card.status === "SUSPENDED") {
      // The card was found: the precautionary lock placed by the report is lifted, unless other reports are still open.
      const [other] = await tx.select({ id: cardIncidentReportsTable.id }).from(cardIncidentReportsTable)
        .where(and(eq(cardIncidentReportsTable.cardId, card.id), eq(cardIncidentReportsTable.status, "OPEN"), sql`${cardIncidentReportsTable.id} <> ${incident.id}`)).limit(1);
      if (!other) {
        card = await changeCardStatus(tx, actor, card, card.statusBeforeSuspend ?? (ctx.assignment ? "ACTIVE" : "IN_STOCK"), {
          reason: `Không xác nhận ${incident.reportCode}: ${note}`, referenceType: "INCIDENT", referenceCode: incident.reportCode, set: { statusBeforeSuspend: null },
        });
      }
    }
    const [updated] = await tx.update(cardIncidentReportsTable).set({ status: decision, resolvedBy: actor.userId, resolvedAt: new Date(), resolutionNote: note })
      .where(eq(cardIncidentReportsTable.id, incident.id)).returning();
    await writeAudit(tx, actor, {
      entityType: "card_incident", entityId: incident.id, cardId: card.id, lotId: incident.lotId, action: decision === "CONFIRMED" ? "CONFIRM_INCIDENT" : "REJECT_INCIDENT",
      reason: note, before: { status: incident.status, cardStatus: ctx.card.status }, after: { status: decision, cardStatus: card.status }, requestRef: incident.reportCode,
    });
    return { incident: updated, card };
  });
  scheduleSiteSync(await lotsTouched(result.card.id, [result.incident.lotId]));
  return { incident: result.incident, card: cardView(result.card, uidVisible(actor)) };
}

router.post("/incidents/:incidentId/confirm", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.incidentId);
  if (!id) fail(400, "Mã báo cáo không hợp lệ.");
  return decideIncident(actor, id, "CONFIRMED", requireReason(req.body?.note ?? req.body?.reason, "Ghi chú xác nhận"));
}));
router.post("/incidents/:incidentId/reject", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.incidentId);
  if (!id) fail(400, "Mã báo cáo không hợp lệ.");
  return decideIncident(actor, id, "REJECTED", requireReason(req.body?.note ?? req.body?.reason, "Lý do không xác nhận"));
}));

router.get("/replacements", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  const conditions: SQL[] = [lotScopeSql(actor, cardReplacementsTable.lotId)];
  const lotId = positiveInt(req.query.lotId);
  if (lotId) conditions.push(eq(cardReplacementsTable.lotId, lotId));
  const q = text(req.query.q, 80);
  if (q) conditions.push(or(sql`${cardReplacementsTable.replacementCode} ilike ${`%${q}%`}`, sql`${cardReplacementsTable.oldCardId} in (select id from cards where card_code ilike ${`%${q}%`})`, sql`${cardReplacementsTable.newCardId} in (select id from cards where card_code ilike ${`%${q}%`})`)!);
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardReplacementsTable).where(where);
  const rows = await db.select({
    replacement: cardReplacementsTable, lotName: parkingLotsTable.name, performerName: usersTable.name,
    oldCardCode: sql<string>`(select card_code from cards where id = ${cardReplacementsTable.oldCardId})`,
    newCardCode: sql<string>`(select card_code from cards where id = ${cardReplacementsTable.newCardId})`,
  }).from(cardReplacementsTable).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardReplacementsTable.lotId))
    .leftJoin(usersTable, eq(usersTable.id, cardReplacementsTable.performedBy))
    .where(where).orderBy(desc(cardReplacementsTable.id)).limit(pageSize).offset(offset);
  return {
    items: rows.map((row) => ({ ...row.replacement, lotName: row.lotName, performerName: row.performerName, oldCardCode: row.oldCardCode, newCardCode: row.newCardCode, reasonLabel: REPLACEMENT_REASON_LABELS[row.replacement.reasonType] })),
    total: Number(total), page, pageSize, reasonLabels: REPLACEMENT_REASON_LABELS,
  };
}));

router.get("/returns", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  const conditions: SQL[] = [lotScopeSql(actor, cardReturnsTable.lotId)];
  const lotId = positiveInt(req.query.lotId);
  if (lotId) conditions.push(eq(cardReturnsTable.lotId, lotId));
  const q = text(req.query.q, 80);
  if (q) conditions.push(or(sql`${cardReturnsTable.returnCode} ilike ${`%${q}%`}`, sql`${cardReturnsTable.cardId} in (select id from cards where card_code ilike ${`%${q}%`})`)!);
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardReturnsTable).where(where);
  const rows = await db.select({ ret: cardReturnsTable, cardCode: cardsTable.cardCode, lotName: parkingLotsTable.name, receiverName: usersTable.name })
    .from(cardReturnsTable).innerJoin(cardsTable, eq(cardsTable.id, cardReturnsTable.cardId)).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardReturnsTable.lotId))
    .leftJoin(usersTable, eq(usersTable.id, cardReturnsTable.receivedBy))
    .where(where).orderBy(desc(cardReturnsTable.id)).limit(pageSize).offset(offset);
  return {
    items: rows.map((row) => ({
      ...row.ret, cardCode: row.cardCode, lotName: row.lotName, receiverName: row.receiverName, reasonLabel: RETURN_REASON_LABELS[row.ret.returnReason],
      conditionLabel: CONDITION_LABELS[row.ret.cardCondition],
    })),
    total: Number(total), page, pageSize, reasonLabels: RETURN_REASON_LABELS, conditionLabels: CONDITION_LABELS,
  };
}));

// ───────────── Card 360 ─────────────

router.get("/:id", numericId, handle(async (req) => {
  const actor = actorOf(req);
  if (actor.role === "technical_admin") fail(403, "Không có quyền xem thẻ.", "ROLE_DENIED");
  const id = Number(req.params.id);
  const card = await loadCardInScope(db, actor, id);
  const showUid = uidVisible(actor);
  const [meta] = await db.select({
    productId: cardProductsTable.id, productName: cardProductsTable.name, productCode: cardProductsTable.productCode,
    cardTypeId: cardTypesTable.id, cardTypeCode: cardTypesTable.code, cardTypeName: cardTypesTable.name,
    technologyName: cardTechnologiesTable.name, credentialKind: cardTechnologiesTable.credentialKind,
    formatName: cardFormatsTable.name, providerName: cardProvidersTable.name,
    warehouseId: cardWarehousesTable.id, warehouseName: cardWarehousesTable.name, warehouseType: cardWarehousesTable.locationType,
    warehouseLotId: cardWarehousesTable.lotId, warehousePartnerId: cardWarehousesTable.partnerId,
    batchId: cardBatchesTable.id, batchCode: cardBatchesTable.batchCode,
  }).from(cardsTable)
    .innerJoin(cardProductsTable, eq(cardProductsTable.id, cardsTable.productId))
    .innerJoin(cardTypesTable, eq(cardTypesTable.id, cardProductsTable.cardTypeId))
    .innerJoin(cardTechnologiesTable, eq(cardTechnologiesTable.id, cardProductsTable.technologyId))
    .leftJoin(cardFormatsTable, eq(cardFormatsTable.id, cardProductsTable.formatId))
    .leftJoin(cardProvidersTable, eq(cardProvidersTable.id, cardProductsTable.providerId))
    .innerJoin(cardWarehousesTable, eq(cardWarehousesTable.id, cardsTable.currentWarehouseId))
    .leftJoin(cardBatchesTable, eq(cardBatchesTable.id, cardsTable.batchId))
    .where(eq(cardsTable.id, id)).limit(1);

  const now = new Date();
  const assignmentRows = await db.select({ assignment: cardAssignmentsTable, lotName: parkingLotsTable.name, issuanceCode: cardIssuancesTable.issuanceCode })
    .from(cardAssignmentsTable).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardAssignmentsTable.lotId))
    .leftJoin(cardIssuancesTable, eq(cardIssuancesTable.id, cardAssignmentsTable.issuanceId))
    .where(eq(cardAssignmentsTable.cardId, id)).orderBy(desc(cardAssignmentsTable.id)).limit(200);
  const names = await holderNames(db, assignmentRows.map((row) => row.assignment));
  const assignments = assignmentRows.map((row) => {
    const holder = names(row.assignment);
    const overdue = row.assignment.status === "ACTIVE" && row.assignment.validTo !== null && row.assignment.validTo <= now;
    const status = overdue ? "EXPIRED" : row.assignment.status;
    return {
      ...row.assignment, status, statusLabel: ASSIGNMENT_STATUS_LABELS[status], typeLabel: ASSIGNMENT_TYPE_LABELS[row.assignment.assignmentType],
      targetTypeLabel: TARGET_TYPE_LABELS[row.assignment.targetType], lotName: row.lotName, issuanceCode: row.issuanceCode,
      holderName: holder.name, holderPhone: showUid ? holder.phone : maskUid(holder.phone), holderPlate: holder.plateNumber,
    };
  });
  const currentRow = assignmentRows.find((row) => row.assignment.assignmentType === "PRIMARY" && ["ACTIVE", "PENDING"].includes(row.assignment.status)) ?? null;
  const current = currentRow ? assignments.find((row) => row.id === currentRow.assignment.id) ?? null : null;

  const applicable = await entitlementsForCard(db, card, currentRow?.assignment ?? null);
  const pastLinks = await db.select({ entitlement: parkingEntitlementsTable, unlinkedAt: entitlementCardsTable.unlinkedAt }).from(entitlementCardsTable)
    .innerJoin(parkingEntitlementsTable, eq(parkingEntitlementsTable.id, entitlementCardsTable.entitlementId))
    .where(and(eq(entitlementCardsTable.cardId, id), eq(entitlementCardsTable.status, "REMOVED"))).orderBy(desc(entitlementCardsTable.id)).limit(50);
  const entLotIds = [...new Set([...applicable.entitlements, ...pastLinks.map((row) => row.entitlement)].map((ent) => ent.lotId))];
  const entLots = entLotIds.length ? await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable).where(inArray(parkingLotsTable.id, entLotIds)) : [];
  const entitlementView = (ent: typeof parkingEntitlementsTable.$inferSelect, link: "CARD" | "HOLDER" | "REMOVED", unlinkedAt: Date | null = null) => {
    const expired = ent.status === "ACTIVE" && ent.validTo !== null && ent.validTo <= now;
    const status = expired ? "EXPIRED" : ent.status;
    return {
      id: ent.id, entitlementCode: ent.entitlementCode, entitlementType: ent.entitlementType, typeLabel: ENTITLEMENT_TYPE_LABELS[ent.entitlementType] ?? ent.entitlementType,
      status, statusLabel: ENTITLEMENT_STATUS_LABELS[status], validFrom: ent.validFrom, validTo: ent.validTo, siteId: ent.lotId,
      lotName: entLots.find((lot) => lot.id === ent.lotId)?.name ?? null, ticketId: ent.ticketId, coversParkingFee: ent.coversParkingFee,
      maxConcurrent: ent.maxConcurrent, maxUses: ent.maxUses, usedCount: ent.usedCount, holderName: ent.holderName,
      link, linkLabel: link === "CARD" ? "Gắn trực tiếp với thẻ" : link === "HOLDER" ? "Theo người/xe đang giữ thẻ" : "Đã gỡ khỏi thẻ", unlinkedAt,
    };
  };
  const entitlements = [
    ...applicable.entitlements.map((ent) => entitlementView(ent, applicable.explicitIds.has(ent.id) ? "CARD" : "HOLDER")),
    ...pastLinks.filter((row) => !applicable.entitlements.some((ent) => ent.id === row.entitlement.id)).map((row) => entitlementView(row.entitlement, "REMOVED", row.unlinkedAt)),
  ];

  const [accessEvents, feeTransactions, deposits, replacements, returns, incidents, statusHistory, stockMoves, auditLogs] = await Promise.all([
    db.select().from(cardAccessEventsTable).where(eq(cardAccessEventsTable.cardId, id)).orderBy(desc(cardAccessEventsTable.occurredAt)).limit(50),
    db.select({ txn: cardFeeTransactionsTable, collectorName: usersTable.name }).from(cardFeeTransactionsTable)
      .leftJoin(usersTable, eq(usersTable.id, cardFeeTransactionsTable.collectedBy))
      .where(eq(cardFeeTransactionsTable.cardId, id)).orderBy(desc(cardFeeTransactionsTable.id)).limit(100),
    db.select().from(cardDepositsTable).where(eq(cardDepositsTable.cardId, id)).orderBy(desc(cardDepositsTable.id)).limit(50),
    db.select({
      replacement: cardReplacementsTable, performerName: usersTable.name,
      oldCardCode: sql<string>`(select card_code from cards where id = ${cardReplacementsTable.oldCardId})`,
      newCardCode: sql<string>`(select card_code from cards where id = ${cardReplacementsTable.newCardId})`,
    }).from(cardReplacementsTable).leftJoin(usersTable, eq(usersTable.id, cardReplacementsTable.performedBy))
      .where(or(eq(cardReplacementsTable.oldCardId, id), eq(cardReplacementsTable.newCardId, id))).orderBy(desc(cardReplacementsTable.id)).limit(50),
    db.select({ ret: cardReturnsTable, receiverName: usersTable.name }).from(cardReturnsTable).leftJoin(usersTable, eq(usersTable.id, cardReturnsTable.receivedBy))
      .where(eq(cardReturnsTable.cardId, id)).orderBy(desc(cardReturnsTable.id)).limit(50),
    db.select({ incident: cardIncidentReportsTable, reporterName: usersTable.name }).from(cardIncidentReportsTable)
      .leftJoin(usersTable, eq(usersTable.id, cardIncidentReportsTable.reportedByUserId))
      .where(eq(cardIncidentReportsTable.cardId, id)).orderBy(desc(cardIncidentReportsTable.id)).limit(50),
    db.select({ history: cardStatusHistoriesTable, actorName: usersTable.name }).from(cardStatusHistoriesTable)
      .leftJoin(usersTable, eq(usersTable.id, cardStatusHistoriesTable.actorUserId))
      .where(eq(cardStatusHistoriesTable.cardId, id)).orderBy(desc(cardStatusHistoriesTable.id)).limit(100),
    db.select({
      move: cardStockTransactionsTable, actorName: usersTable.name,
      fromName: sql<string | null>`(select name from card_warehouses where id = ${cardStockTransactionsTable.fromWarehouseId})`,
      toName: sql<string | null>`(select name from card_warehouses where id = ${cardStockTransactionsTable.toWarehouseId})`,
    }).from(cardStockTransactionsTable).leftJoin(usersTable, eq(usersTable.id, cardStockTransactionsTable.createdBy))
      .where(eq(cardStockTransactionsTable.cardId, id)).orderBy(desc(cardStockTransactionsTable.id)).limit(100),
    isAdmin(actor) ? db.select({ log: cardAuditLogsTable, actorName: usersTable.name }).from(cardAuditLogsTable)
      .leftJoin(usersTable, eq(usersTable.id, cardAuditLogsTable.actorUserId))
      .where(eq(cardAuditLogsTable.cardId, id)).orderBy(desc(cardAuditLogsTable.id)).limit(100) : Promise.resolve([]),
  ]);

  const manage = canManage(actor, { warehouse: { locationType: meta.warehouseType, partnerId: meta.warehousePartnerId, lotId: meta.warehouseLotId } as Ctx["warehouse"], lotId: currentRow?.assignment.lotId ?? meta.warehouseLotId ?? null });
  const heldDeposit = deposits.find((deposit) => deposit.status === "HELD") ?? null;
  const status = card.status;
  return {
    card: cardView(card, showUid),
    product: { id: meta.productId, name: meta.productName, code: meta.productCode, cardTypeId: meta.cardTypeId, cardTypeCode: meta.cardTypeCode, cardTypeName: meta.cardTypeName, technologyName: meta.technologyName, credentialKind: meta.credentialKind, formatName: meta.formatName, providerName: meta.providerName },
    warehouse: { id: meta.warehouseId, name: meta.warehouseName, type: meta.warehouseType, typeLabel: WAREHOUSE_TYPE_LABELS[meta.warehouseType], siteId: meta.warehouseLotId },
    batch: meta.batchId ? { id: meta.batchId, code: meta.batchCode } : null,
    currentAssignment: current,
    heldDeposit: heldDeposit ? { id: heldDeposit.id, amount: Number(heldDeposit.amount), heldAt: heldDeposit.heldAt } : null,
    assignments,
    entitlements,
    accessEvents: accessEvents.map((event) => ({
      id: event.id, eventId: event.eventId, occurredAt: event.occurredAt, lotId: event.lotId, lane: event.laneKey, direction: event.direction,
      plateNumber: event.plateNumber, source: event.source, decision: event.finalDecision, decisionLabel: DECISION_LABELS[event.finalDecision] ?? event.finalDecision,
      reasonCode: event.finalReasonCode, reasonLabel: REASON_LABELS[event.finalReasonCode] ?? event.finalReasonCode,
    })),
    feeTransactions: feeTransactions.map((row) => ({ ...row.txn, amount: Number(row.txn.amount), collectorName: row.collectorName, feeTypeLabel: FEE_LABELS[row.txn.feeType] ?? row.txn.feeType })),
    deposits: deposits.map((deposit) => ({ ...deposit, amount: Number(deposit.amount), statusLabel: DEPOSIT_STATUS_LABELS[deposit.status] })),
    replacements: replacements.map((row) => ({ ...row.replacement, feeAmount: Number(row.replacement.feeAmount), performerName: row.performerName, oldCardCode: row.oldCardCode, newCardCode: row.newCardCode, reasonLabel: REPLACEMENT_REASON_LABELS[row.replacement.reasonType], role: row.replacement.oldCardId === id ? "OLD" : "NEW" })),
    returns: returns.map((row) => ({ ...row.ret, depositAmount: Number(row.ret.depositAmount), receiverName: row.receiverName, reasonLabel: RETURN_REASON_LABELS[row.ret.returnReason], conditionLabel: CONDITION_LABELS[row.ret.cardCondition] })),
    incidents: incidents.map((row) => ({ ...row.incident, reporterName: row.reporterName, typeLabel: INCIDENT_TYPE_LABELS[row.incident.reportType], statusLabel: INCIDENT_STATUS_LABELS[row.incident.status] })),
    statusHistory: statusHistory.map((row) => ({ ...row.history, actorName: row.actorName, fromLabel: row.history.fromStatus ? CARD_STATUS_LABELS[row.history.fromStatus] : null, toLabel: CARD_STATUS_LABELS[row.history.toStatus] })),
    stockTransactions: stockMoves.map((row) => ({ ...row.move, actorName: row.actorName, fromName: row.fromName, toName: row.toName, typeLabel: STOCK_TYPE_LABELS[row.move.transactionType] ?? row.move.transactionType })),
    auditLogs: auditLogs.map((row) => ({ ...row.log, actorName: row.actorName })),
    permissions: {
      manage,
      issue: manage && status === "IN_STOCK" && meta.warehouseType === "SITE",
      lock: manage && ["ACTIVE", "ISSUED"].includes(status),
      unlock: manage && status === "SUSPENDED",
      reportLost: ["ACTIVE", "ISSUED", "SUSPENDED"].includes(status) || (manage && status === "IN_STOCK"),
      reportDamaged: manage && ["ACTIVE", "ISSUED", "SUSPENDED", "IN_STOCK", "RETURNED"].includes(status),
      replace: manage && Boolean(current) && ["ACTIVE", "ISSUED", "SUSPENDED", "LOST", "DAMAGED"].includes(status),
      return: manage && Boolean(current),
      reassign: manage && Boolean(current) && status === "ACTIVE",
      extraAssignment: manage && Boolean(current) && status === "ACTIVE",
      restock: manage && status === "RETURNED",
      destroy: manage && !current && ["IN_STOCK", "RETURNED", "DAMAGED", "LOST", "REPLACED"].includes(status),
      reopen: actor.isSuper && ["LOST", "DAMAGED"].includes(status),
      edit: manage && status !== "DESTROYED",
    },
    labels: { cardStatus: CARD_STATUS_LABELS, replacementReasons: REPLACEMENT_REASON_LABELS, returnReasons: RETURN_REASON_LABELS, conditions: CONDITION_LABELS },
  };
}));

router.patch("/:id", numericId, handle(async (req) => {
  const actor = actorOf(req);
  const parsed = z.object({ cardSerial: z.string().trim().max(64).nullable().optional(), notes: z.string().trim().max(1000).nullable().optional() }).safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  const updated = await db.transaction(async (tx) => {
    const ctx = await lockCard(tx, actor, Number(req.params.id));
    assertManage(actor, ctx);
    if (ctx.card.status === "DESTROYED") fail(409, "Thẻ đã hủy, không sửa được.", "CARD_STATE");
    const set: Partial<typeof cardsTable.$inferInsert> = { updatedBy: actor.userId, updatedAt: new Date() };
    if (parsed.data.cardSerial !== undefined) set.cardSerial = parsed.data.cardSerial ? parsed.data.cardSerial.toUpperCase() : null;
    if (parsed.data.notes !== undefined) set.notes = parsed.data.notes || null;
    const [row] = await tx.update(cardsTable).set(set).where(eq(cardsTable.id, ctx.card.id)).returning();
    await writeAudit(tx, actor, {
      entityType: "card", entityId: row.id, cardId: row.id, lotId: ctx.lotId, action: "UPDATE",
      before: { cardSerial: ctx.card.cardSerial, notes: ctx.card.notes }, after: { cardSerial: row.cardSerial, notes: row.notes }, requestRef: row.cardCode,
    });
    return row;
  });
  return cardView(updated, uidVisible(actor));
}));

// ───────────── Lock / unlock (TQ-70) ─────────────

router.post("/:id/lock", numericId, handle(async (req) => {
  const actor = actorOf(req);
  const reason = requireReason(req.body?.reason, "Lý do khóa");
  const card = await db.transaction(async (tx) => {
    const ctx = await lockCard(tx, actor, Number(req.params.id));
    assertManage(actor, ctx);
    if (!["ACTIVE", "ISSUED"].includes(ctx.card.status)) fail(409, `Chỉ khóa được thẻ đang sử dụng. Thẻ đang "${CARD_STATUS_LABELS[ctx.card.status]}".`, "CARD_STATE");
    const updated = await changeCardStatus(tx, actor, ctx.card, "SUSPENDED", { reason, referenceType: "LOCK", set: { statusBeforeSuspend: ctx.card.status } });
    await writeAudit(tx, actor, { entityType: "card", entityId: updated.id, cardId: updated.id, lotId: ctx.lotId, action: "LOCK", reason, before: { status: ctx.card.status }, after: { status: "SUSPENDED" }, requestRef: updated.cardCode });
    return updated;
  });
  scheduleSiteSync(await lotsTouched(card.id));
  return cardView(card, uidVisible(actor));
}));

router.post("/:id/unlock", numericId, handle(async (req) => {
  const actor = actorOf(req);
  const reason = requireReason(req.body?.reason, "Lý do mở khóa");
  const card = await db.transaction(async (tx) => {
    const ctx = await lockCard(tx, actor, Number(req.params.id));
    assertManage(actor, ctx);
    if (ctx.card.status !== "SUSPENDED") fail(409, "Chỉ mở khóa được thẻ đang tạm khóa.", "CARD_STATE");
    const toStatus = ctx.card.statusBeforeSuspend && ["ACTIVE", "ISSUED"].includes(ctx.card.statusBeforeSuspend) ? ctx.card.statusBeforeSuspend : ctx.assignment ? "ACTIVE" : "IN_STOCK";
    const updated = await changeCardStatus(tx, actor, ctx.card, toStatus, { reason, referenceType: "UNLOCK", set: { statusBeforeSuspend: null } });
    // Open loss reports are closed as "not confirmed": unlocking states that the card is in the holder's hands.
    const closed = await tx.update(cardIncidentReportsTable).set({ status: "REJECTED", resolvedBy: actor.userId, resolvedAt: new Date(), resolutionNote: `Mở khóa thẻ: ${reason}` })
      .where(and(eq(cardIncidentReportsTable.cardId, updated.id), eq(cardIncidentReportsTable.status, "OPEN"))).returning({ id: cardIncidentReportsTable.id });
    await writeAudit(tx, actor, { entityType: "card", entityId: updated.id, cardId: updated.id, lotId: ctx.lotId, action: "UNLOCK", reason, before: { status: "SUSPENDED" }, after: { status: toStatus, incidentsClosed: closed.length }, requestRef: updated.cardCode });
    return updated;
  });
  scheduleSiteSync(await lotsTouched(card.id));
  return cardView(card, uidVisible(actor));
}));

// ───────────── Lost / damaged (TQ-71) ─────────────

/**
 * Reports a card lost. A Site/Partner/Super Admin marks it LOST at once. A lane operator's report locks the card
 * immediately (SUSPENDED) and waits for an admin to confirm, so a wrong report can be undone without losing the card.
 */
export async function reportCardIncident(actor: CardActor, cardId: number, input: { reportType: "LOST" | "DAMAGED" | "STOLEN"; description: string; reportedByType: "STAFF" | "OPERATOR" | "CUSTOMER" | "BUSINESS"; confirm: boolean; skipScope?: boolean }) {
  const result = await db.transaction(async (tx) => {
    let ctx: Ctx;
    if (input.skipScope) {
      // Customer portal: ownership was verified by the caller.
      const [card] = await tx.select().from(cardsTable).where(eq(cardsTable.id, cardId)).for("update");
      if (!card) fail(404, "Không tìm thấy thẻ.", "CARD_NOT_FOUND");
      const [assignment] = await tx.select().from(cardAssignmentsTable).where(and(eq(cardAssignmentsTable.cardId, card.id), eq(cardAssignmentsTable.assignmentType, "PRIMARY"), inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"]))).limit(1);
      const [warehouse] = await tx.select().from(cardWarehousesTable).where(eq(cardWarehousesTable.id, card.currentWarehouseId)).limit(1);
      if (!warehouse) fail(409, "Thẻ chưa thuộc kho nào.", "WAREHOUSE_MISSING");
      ctx = { card, assignment: assignment ?? null, warehouse, lotId: assignment?.lotId ?? warehouse.lotId ?? null };
    } else {
      ctx = await lockCard(tx, actor, cardId);
    }
    const { card } = ctx;
    if (input.confirm) assertManage(actor, ctx);
    const inUse = ["ACTIVE", "ISSUED", "SUSPENDED"].includes(card.status);
    const inStock = ["IN_STOCK", "RETURNED"].includes(card.status);
    if (!inUse && !(input.confirm && inStock)) {
      fail(409, `Thẻ đang "${CARD_STATUS_LABELS[card.status] ?? card.status}", không báo ${input.reportType === "DAMAGED" ? "hỏng" : "mất"} được.`, "CARD_STATE");
    }
    const [incidentId] = await reserveIds(tx, "card_incident_reports");
    const reportCode = documentCode("incident", incidentId);
    const toStatus = input.reportType === "DAMAGED" ? "DAMAGED" : "LOST";
    let updated = card;
    if (input.confirm) {
      updated = await changeCardStatus(tx, actor, card, toStatus, { reason: input.description, referenceType: "INCIDENT", referenceCode: reportCode, set: { statusBeforeSuspend: null } });
      if (inStock) {
        await writeStockMoves(tx, actor, [{ cardId: card.id, transactionType: "WRITE_OFF", fromWarehouseId: card.currentWarehouseId, referenceType: "INCIDENT", referenceId: incidentId, referenceCode: reportCode, note: input.description }]);
      }
    } else if (card.status !== "SUSPENDED") {
      updated = await changeCardStatus(tx, actor, card, "SUSPENDED", { reason: `Tạm khóa chờ xác nhận ${reportCode}`, referenceType: "INCIDENT", referenceCode: reportCode, set: { statusBeforeSuspend: card.status } });
    }
    const [incident] = await tx.insert(cardIncidentReportsTable).values({
      id: incidentId, reportCode, cardId: card.id, lotId: ctx.lotId, reportType: input.reportType, reportedByType: input.reportedByType, reportedByUserId: actor.userId,
      description: input.description, status: input.confirm ? "CONFIRMED" : "OPEN",
      resolvedBy: input.confirm ? actor.userId : null, resolvedAt: input.confirm ? new Date() : null,
    }).returning();
    await writeAudit(tx, actor, {
      entityType: "card_incident", entityId: incident.id, cardId: card.id, lotId: ctx.lotId, action: `REPORT_${input.reportType}`, reason: input.description,
      before: { status: card.status }, after: { status: updated.status, incidentStatus: incident.status }, requestRef: reportCode,
      source: input.reportedByType === "CUSTOMER" ? "CUSTOMER_PORTAL" : input.reportedByType === "BUSINESS" ? "BUSINESS_PORTAL" : "PORTAL",
    });
    return { incident, card: updated };
  });
  scheduleSiteSync(await lotsTouched(result.card.id, [result.incident.lotId]));
  return result;
}

router.post("/:id/report-lost", numericId, handle(async (req, res) => {
  const actor = actorOf(req);
  if (!isAdmin(actor) && actor.role !== "staff") fail(403, "Không có quyền báo mất thẻ.", "ROLE_DENIED");
  const description = requireReason(req.body?.description ?? req.body?.reason, "Mô tả");
  const stolen = req.body?.stolen === true;
  const result = await reportCardIncident(actor, Number(req.params.id), {
    reportType: stolen ? "STOLEN" : "LOST", description, reportedByType: isAdmin(actor) ? "STAFF" : "OPERATOR", confirm: isAdmin(actor),
  });
  res.status(201);
  return { incident: result.incident, card: cardView(result.card, uidVisible(actor)) };
}));

router.post("/:id/report-damaged", numericId, handle(async (req, res) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const description = requireReason(req.body?.description ?? req.body?.reason, "Mô tả");
  const result = await reportCardIncident(actor, Number(req.params.id), { reportType: "DAMAGED", description, reportedByType: "STAFF", confirm: true });
  res.status(201);
  return { incident: result.incident, card: cardView(result.card, uidVisible(actor)) };
}));

// ───────────── Replacement (TQ-72) ─────────────

const replaceBody = z.object({
  newCardId: z.number().int().positive().optional(),
  newCardUid: z.string().trim().max(64).optional(),
  reasonType: z.enum(["LOST", "DAMAGED", "STOLEN", "UPGRADE", "OTHER"]),
  reason: z.string().trim().min(3, "Lý do tối thiểu 3 ký tự").max(500),
  feeAmount: z.number().min(0).max(100_000_000).optional(),
  paymentMethod: z.enum(["cash", "transfer", "card", "qr", "waived"]).default("cash"),
  payerName: z.string().trim().max(160).optional(),
  notes: z.string().trim().max(500).optional(),
});
const REPLACEMENT_FEE_TYPE: Record<string, FeeType> = { LOST: "LOST_CARD_FEE", STOLEN: "LOST_CARD_FEE", DAMAGED: "DAMAGED_CARD_FEE", UPGRADE: "REPLACEMENT_FEE", OTHER: "REPLACEMENT_FEE" };

router.get("/:id/replacement-quote", numericId, handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const card = await loadCardInScope(db, actor, Number(req.params.id));
  const [assignment] = await db.select().from(cardAssignmentsTable).where(and(eq(cardAssignmentsTable.cardId, card.id), eq(cardAssignmentsTable.assignmentType, "PRIMARY"), inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"]))).limit(1);
  if (!assignment) return { fees: {}, deposit: null };
  const lot = await loadLot(db, assignment.lotId);
  const [product] = await db.select({ cardTypeId: cardProductsTable.cardTypeId }).from(cardProductsTable).where(eq(cardProductsTable.id, card.productId)).limit(1);
  const fees: Record<string, number> = {};
  for (const reasonType of Object.keys(REPLACEMENT_FEE_TYPE)) {
    const fee = await effectiveFee(db, { lotId: lot.id, partnerId: lot.partnerId, cardTypeId: product?.cardTypeId, feeType: REPLACEMENT_FEE_TYPE[reasonType] });
    fees[reasonType] = Number(fee?.amount ?? 0);
  }
  const [deposit] = await db.select().from(cardDepositsTable).where(and(eq(cardDepositsTable.cardId, card.id), eq(cardDepositsTable.status, "HELD"))).limit(1);
  return { fees, deposit: deposit ? { id: deposit.id, amount: Number(deposit.amount) } : null, siteId: lot.id, siteName: lot.name };
}));

router.post("/:id/replace", numericId, handle(async (req, res) => {
  const actor = actorOf(req);
  requireAdmin(actor, "Chỉ Site Admin, Đối tác hoặc Super Admin được đổi thẻ.");
  const parsed = replaceBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  const input = parsed.data;
  const result = await db.transaction(async (tx) => {
    const ctx = await lockCard(tx, actor, Number(req.params.id));
    assertManage(actor, ctx);
    const { card: oldCard, assignment } = ctx;
    if (!assignment) fail(409, "Thẻ không có người/xe đang sử dụng nên không đổi được. Hãy cấp thẻ mới.", "NO_ACTIVE_ASSIGNMENT");
    if (!["ACTIVE", "ISSUED", "SUSPENDED", "LOST", "DAMAGED"].includes(oldCard.status)) fail(409, `Thẻ đang "${CARD_STATUS_LABELS[oldCard.status]}", không đổi được.`, "CARD_STATE");
    const now = new Date();
    if (assignment.validTo && assignment.validTo <= now) fail(409, "Lần gán của thẻ đã hết hạn. Hãy thu hồi thẻ rồi cấp mới.", "ASSIGNMENT_EXPIRED");
    const lot = await loadLot(tx, assignment.lotId);
    assertLotManageable(actor, lot.id);
    const newCard = await lockCardForIssue(tx, actor, { cardId: input.newCardId, cardUid: input.newCardUid });
    if (newCard.id === oldCard.id) fail(400, "Thẻ mới phải khác thẻ cũ.", "SAME_CARD");

    const [replacementId] = await reserveIds(tx, "card_replacements");
    const replacementCode = documentCode("replacement", replacementId);
    const oldStatus = input.reasonType === "DAMAGED" ? "DAMAGED" : ["LOST", "STOLEN"].includes(input.reasonType) ? "LOST" : "REPLACED";
    const subject = await subjectOfAssignment(tx, assignment);
    const closed = await closeAssignments(tx, actor, oldCard.id, `Đổi thẻ ${replacementCode}: ${input.reason}`);
    const retired = await changeCardStatus(tx, actor, oldCard, oldStatus, { reason: `${REPLACEMENT_REASON_LABELS[input.reasonType]}: ${input.reason}`, referenceType: "REPLACEMENT", referenceCode: replacementCode, set: { statusBeforeSuspend: null } });
    const issued = await issueCard(tx, actor, {
      lot, card: newCard, subject, issueType: "REPLACEMENT",
      assignment: { assignmentType: "PRIMARY", validFrom: now, validTo: assignment.validTo, zone: assignment.zone, notes: `Thay cho thẻ ${oldCard.cardCode}` },
      entitlement: { mode: "NONE" },
      payment: { feeAmount: input.feeAmount, paymentMethod: input.paymentMethod as PaymentMethod, payerName: input.payerName ?? null, feeType: REPLACEMENT_FEE_TYPE[input.reasonType] },
      notes: input.notes ?? null, skipDeposit: true, skipHolderLimit: true, referenceCode: replacementCode,
    });
    const moved = await moveCardLinks(tx, actor, oldCard.id, newCard.id);
    await repointPassCredentials(tx, moved, oldCard, newCard);
    // The deposit follows the holder to the new card (TQ-82).
    const heldDeposits = await tx.update(cardDepositsTable).set({ status: "TRANSFERRED", settledAt: now, settledBy: actor.userId, notes: `Chuyển sang thẻ ${newCard.cardCode} (${replacementCode})` })
      .where(and(eq(cardDepositsTable.cardId, oldCard.id), eq(cardDepositsTable.status, "HELD"))).returning();
    for (const deposit of heldDeposits) {
      await tx.insert(cardDepositsTable).values({
        cardId: newCard.id, issuanceId: issued.issuance.id, lotId: deposit.lotId, amount: deposit.amount, collectTransactionId: deposit.collectTransactionId,
        notes: `Chuyển từ thẻ ${oldCard.cardCode} (${replacementCode})`,
      });
    }
    const feeTotal = issued.feeTransactions.reduce((sum, txn) => sum + Number(txn.amount), 0);
    const [replacement] = await tx.insert(cardReplacementsTable).values({
      id: replacementId, replacementCode, oldCardId: oldCard.id, newCardId: newCard.id, reasonType: input.reasonType,
      oldAssignmentId: assignment.id, newAssignmentId: issued.assignment.id, lotId: lot.id, feeAmount: moneyText(feeTotal),
      entitlementsMoved: moved.length, performedBy: actor.userId, notes: input.reason,
    }).returning();
    if (issued.feeTransactions.length) {
      await tx.update(cardFeeTransactionsTable).set({ replacementId }).where(inArray(cardFeeTransactionsTable.id, issued.feeTransactions.map((txn) => txn.id)));
    }
    await tx.update(cardIncidentReportsTable).set({ status: "RESOLVED", resolvedBy: actor.userId, resolvedAt: now, resolutionNote: `Đã đổi thẻ ${replacementCode}`, replacementId })
      .where(and(eq(cardIncidentReportsTable.cardId, oldCard.id), inArray(cardIncidentReportsTable.status, ["OPEN", "CONFIRMED"])));
    await writeAudit(tx, actor, {
      entityType: "card_replacement", entityId: replacement.id, cardId: oldCard.id, lotId: lot.id, action: "REPLACE", reason: input.reason,
      before: { oldCard: oldCard.cardCode, status: oldCard.status, assignmentsClosed: closed.length },
      after: { oldStatus, newCard: newCard.cardCode, newAssignmentId: issued.assignment.id, entitlementsMoved: moved.length, feeAmount: feeTotal, depositMoved: heldDeposits.length > 0 },
      requestRef: replacementCode,
    });
    return { replacement, oldCard: retired, newCard: issued.card, assignment: issued.assignment, feeTransactions: issued.feeTransactions, entitlementsMoved: moved, lotId: lot.id };
  });
  scheduleSiteSync([result.lotId, ...await entitlementLotIds(db, result.entitlementsMoved)]);
  res.status(201);
  const showUid = uidVisible(actor);
  return {
    replacement: result.replacement, oldCard: cardView(result.oldCard, showUid), newCard: cardView(result.newCard, showUid),
    assignment: result.assignment, feeTransactions: result.feeTransactions, entitlementsMoved: result.entitlementsMoved.length,
  };
}));

// ───────────── Return (TQ-73) ─────────────

const returnBody = z.object({
  reason: z.enum(["END_OF_SERVICE", "CUSTOMER_REQUEST", "EMPLOYEE_LEFT", "POLICY_VIOLATION", "OTHER"]).default("END_OF_SERVICE"),
  condition: z.enum(["GOOD", "DAMAGED", "LOST"]).default("GOOD"),
  depositAction: z.enum(["REFUND", "FORFEIT", "NONE"]).default("REFUND"),
  refundMethod: z.enum(["cash", "transfer"]).default("cash"),
  restock: z.boolean().default(true),
  notes: z.string().trim().min(3, "Ghi chú tối thiểu 3 ký tự").max(500),
});

router.post("/:id/return", numericId, handle(async (req, res) => {
  const actor = actorOf(req);
  requireAdmin(actor, "Chỉ Site Admin, Đối tác hoặc Super Admin được thu hồi thẻ.");
  const parsed = returnBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  const input = parsed.data;
  const result = await db.transaction(async (tx) => {
    const ctx = await lockCard(tx, actor, Number(req.params.id));
    assertManage(actor, ctx);
    const { card, assignment } = ctx;
    if (!assignment) fail(409, "Thẻ không có lần gán đang hiệu lực để thu hồi.", "NO_ACTIVE_ASSIGNMENT");
    if (!["ACTIVE", "ISSUED", "SUSPENDED", "LOST", "DAMAGED"].includes(card.status)) fail(409, `Thẻ đang "${CARD_STATUS_LABELS[card.status]}", không thu hồi được.`, "CARD_STATE");
    // A card that was reported lost is never put back in circulation by a return (TQ-73/74).
    const condition = card.status === "LOST" ? "LOST" : card.status === "DAMAGED" && input.condition === "GOOD" ? "DAMAGED" : input.condition;
    const lot = await loadLot(tx, assignment.lotId);
    const now = new Date();
    const [returnId] = await reserveIds(tx, "card_returns");
    const returnCode = documentCode("return", returnId);
    const closed = await closeAssignments(tx, actor, card.id, `Thu hồi thẻ ${returnCode}: ${input.notes}`);
    const unlinked = await unlinkCardFromEntitlements(tx, card.id);
    for (const entitlementId of unlinked) await writeEntitlementHistory(tx, actor, entitlementId, "CARD_UNLINKED", { details: { cardId: card.id, returnCode }, reason: "Thu hồi thẻ" });
    await repointPassCredentials(tx, unlinked, card, null);

    const restocked = condition === "GOOD" && input.restock;
    const toStatus = condition === "LOST" ? "LOST" : condition === "DAMAGED" ? "DAMAGED" : restocked ? "IN_STOCK" : "RETURNED";
    const siteWarehouse = await ensureSiteWarehouse(tx, lot.id);
    const updated = await changeCardStatus(tx, actor, card, toStatus, {
      reason: `Thu hồi ${returnCode} (${RETURN_REASON_LABELS[input.reason]}, ${CONDITION_LABELS[condition].toLowerCase()})`, referenceType: "RETURN", referenceCode: returnCode,
      set: { statusBeforeSuspend: null, ...(condition === "LOST" ? {} : { currentWarehouseId: siteWarehouse.id }) },
    });
    if (condition !== "LOST") {
      await writeStockMoves(tx, actor, [{ cardId: card.id, transactionType: "RETURN", toWarehouseId: siteWarehouse.id, referenceType: "RETURN", referenceId: returnId, referenceCode: returnCode, note: CONDITION_LABELS[condition] }]);
    }

    const [deposit] = await tx.select().from(cardDepositsTable).where(and(eq(cardDepositsTable.cardId, card.id), eq(cardDepositsTable.status, "HELD"))).for("update");
    const depositAmount = deposit ? money(deposit.amount) : 0;
    const depositAction = deposit && depositAmount > 0 ? (input.depositAction === "NONE" ? "FORFEIT" : input.depositAction) : "NONE";
    const [returnRow] = await tx.insert(cardReturnsTable).values({
      id: returnId, returnCode, cardId: card.id, assignmentId: assignment.id, lotId: lot.id, returnReason: input.reason, cardCondition: condition,
      depositAction, depositAmount: moneyText(depositAction === "NONE" ? 0 : depositAmount), restocked, receivedBy: actor.userId, notes: input.notes,
    }).returning();
    const feeTransactions = [];
    if (deposit && depositAction !== "NONE") {
      const settle = await recordCardMoney(tx, actor, {
        lotId: lot.id, partnerId: lot.partnerId, cardId: card.id, returnId, feeType: depositAction === "REFUND" ? "DEPOSIT_REFUND" : "DEPOSIT_FORFEIT",
        amount: depositAction === "REFUND" ? -depositAmount : depositAmount, paymentMethod: depositAction === "REFUND" ? input.refundMethod : "deposit",
        notes: depositAction === "REFUND" ? `Hoàn cọc thẻ ${card.cardCode} (${returnCode})` : `Giữ lại cọc thẻ ${card.cardCode} (${returnCode})`,
      });
      feeTransactions.push(settle);
      await tx.update(cardDepositsTable).set({ status: depositAction === "REFUND" ? "REFUNDED" : "FORFEITED", settleTransactionId: settle.id, settledAt: now, settledBy: actor.userId, notes: returnCode })
        .where(eq(cardDepositsTable.id, deposit.id));
    }
    await writeAudit(tx, actor, {
      entityType: "card_return", entityId: returnRow.id, cardId: card.id, lotId: lot.id, action: "RETURN", reason: input.notes,
      before: { status: card.status, assignmentId: assignment.id }, after: { status: toStatus, condition, restocked, depositAction, depositAmount, assignmentsClosed: closed.length, entitlementsUnlinked: unlinked.length },
      requestRef: returnCode,
    });
    return { returnRow, card: updated, feeTransactions, unlinked, lotId: lot.id };
  });
  scheduleSiteSync([result.lotId, ...await entitlementLotIds(db, result.unlinked)]);
  res.status(201);
  return { return: result.returnRow, card: cardView(result.card, uidVisible(actor)), feeTransactions: result.feeTransactions };
}));

router.post("/:id/restock", numericId, handle(async (req) => {
  const actor = actorOf(req);
  const card = await db.transaction(async (tx) => {
    const ctx = await lockCard(tx, actor, Number(req.params.id));
    assertManage(actor, ctx);
    if (ctx.card.status !== "RETURNED") fail(409, "Chỉ nhập lại kho thẻ đã thu hồi còn tốt.", "CARD_STATE");
    const updated = await changeCardStatus(tx, actor, ctx.card, "IN_STOCK", { reason: text(req.body?.note) ?? "Nhập lại kho sau thu hồi", referenceType: "RESTOCK" });
    await writeStockMoves(tx, actor, [{ cardId: updated.id, transactionType: "ADJUST", toWarehouseId: updated.currentWarehouseId, referenceType: "RESTOCK", note: "Nhập lại kho sau thu hồi" }]);
    await writeAudit(tx, actor, { entityType: "card", entityId: updated.id, cardId: updated.id, lotId: ctx.lotId, action: "RESTOCK", before: { status: "RETURNED" }, after: { status: "IN_STOCK" }, requestRef: updated.cardCode });
    return updated;
  });
  return cardView(card, uidVisible(actor));
}));

// ───────────── Destroy / reopen (TQ-74) ─────────────

router.post("/:id/destroy", numericId, handle(async (req) => {
  const actor = actorOf(req);
  const reason = requireReason(req.body?.reason, "Lý do hủy");
  const card = await db.transaction(async (tx) => {
    const ctx = await lockCard(tx, actor, Number(req.params.id));
    assertManage(actor, ctx);
    if (ctx.assignment) fail(409, "Thẻ còn lần gán đang hiệu lực. Thu hồi hoặc đổi thẻ trước khi hủy.", "ASSIGNMENT_ACTIVE");
    if (!["IN_STOCK", "RETURNED", "DAMAGED", "LOST", "REPLACED"].includes(ctx.card.status)) fail(409, `Thẻ đang "${CARD_STATUS_LABELS[ctx.card.status]}", không hủy được.`, "CARD_STATE");
    await closeAssignments(tx, actor, ctx.card.id, `Hủy thẻ: ${reason}`);
    const unlinked = await unlinkCardFromEntitlements(tx, ctx.card.id);
    await repointPassCredentials(tx, unlinked, ctx.card, null);
    const updated = await changeCardStatus(tx, actor, ctx.card, "DESTROYED", { reason, referenceType: "DESTROY", set: { statusBeforeSuspend: null } });
    await writeStockMoves(tx, actor, [{ cardId: updated.id, transactionType: "DESTROY", fromWarehouseId: updated.currentWarehouseId, referenceType: "DESTROY", note: reason }]);
    await writeAudit(tx, actor, { entityType: "card", entityId: updated.id, cardId: updated.id, lotId: ctx.lotId, action: "DESTROY", reason, before: { status: ctx.card.status }, after: { status: "DESTROYED" }, requestRef: updated.cardCode });
    return updated;
  });
  scheduleSiteSync(await lotsTouched(card.id));
  return cardView(card, uidVisible(actor));
}));

router.post("/:id/reopen", numericId, handle(async (req) => {
  const actor = actorOf(req);
  requireSuper(actor, "Chỉ Super Admin được mở lại thẻ đã báo mất/hỏng.");
  const reason = requireReason(req.body?.reason, "Lý do mở lại");
  const card = await db.transaction(async (tx) => {
    const ctx = await lockCard(tx, actor, Number(req.params.id));
    if (!["LOST", "DAMAGED"].includes(ctx.card.status)) fail(409, "Chỉ mở lại được thẻ đang báo mất hoặc hỏng.", "CARD_STATE");
    const [replaced] = await tx.select({ id: cardReplacementsTable.id, code: cardReplacementsTable.replacementCode }).from(cardReplacementsTable).where(eq(cardReplacementsTable.oldCardId, ctx.card.id)).limit(1);
    const toStatus = ctx.assignment ? "ACTIVE" : "IN_STOCK";
    if (toStatus === "IN_STOCK" && ctx.warehouse.status !== "active") fail(409, "Kho quản lý thẻ đã ngừng hoạt động.", "WAREHOUSE_INACTIVE");
    const updated = await changeCardStatus(tx, actor, ctx.card, toStatus, { reason, referenceType: "REOPEN", set: { statusBeforeSuspend: null } });
    if (toStatus === "IN_STOCK") {
      await writeStockMoves(tx, actor, [{ cardId: updated.id, transactionType: "ADJUST", toWarehouseId: updated.currentWarehouseId, referenceType: "REOPEN", note: reason }]);
    }
    await tx.update(cardIncidentReportsTable).set({ status: "RESOLVED", resolvedBy: actor.userId, resolvedAt: new Date(), resolutionNote: `Mở lại thẻ: ${reason}` })
      .where(and(eq(cardIncidentReportsTable.cardId, updated.id), inArray(cardIncidentReportsTable.status, ["OPEN", "CONFIRMED"])));
    await writeAudit(tx, actor, { entityType: "card", entityId: updated.id, cardId: updated.id, lotId: ctx.lotId, action: "REOPEN", reason, before: { status: ctx.card.status }, after: { status: toStatus, previouslyReplacedBy: replaced?.code ?? null }, requestRef: updated.cardCode });
    return updated;
  });
  scheduleSiteSync(await lotsTouched(card.id));
  return cardView(card, uidVisible(actor));
}));

// ───────────── Re-assignment and extra assignments (TQ-41/42) ─────────────

const reassignBody = z.object({
  subject: subjectInputSchema,
  assignment: z.object({
    validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    zone: z.string().trim().max(60).optional(), notes: z.string().trim().max(500).optional(),
  }).default({}),
  entitlement: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("NONE") }),
    z.object({ mode: z.literal("NEW"), data: entitlementInputSchema }),
    z.object({ mode: z.literal("EXISTING"), entitlementId: z.number().int().positive() }),
    z.object({ mode: z.literal("PASS"), ticketId: z.number().int().positive() }),
  ]).default({ mode: "NONE" }),
  reason: z.string().trim().min(3, "Lý do tối thiểu 3 ký tự").max(500),
});

/** Change of holder without the card going back to stock: the old assignment is closed, a new one is created (TQ-42). */
router.post("/:id/reassign", numericId, handle(async (req, res) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const parsed = reassignBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0] ? `${parsed.error.issues[0].path.join(".")}: ${parsed.error.issues[0].message}` : "Dữ liệu không hợp lệ.", "VALIDATION");
  const input = parsed.data;
  const result = await db.transaction(async (tx) => {
    const ctx = await lockCard(tx, actor, Number(req.params.id));
    assertManage(actor, ctx);
    const { card, assignment: oldAssignment } = ctx;
    if (!oldAssignment) fail(409, "Thẻ chưa được gán. Hãy cấp thẻ từ kho.", "NO_ACTIVE_ASSIGNMENT");
    if (card.status !== "ACTIVE") fail(409, `Chỉ đổi người sử dụng khi thẻ đang sử dụng. Thẻ đang "${CARD_STATUS_LABELS[card.status]}".`, "CARD_STATE");
    const lot = await loadLot(tx, oldAssignment.lotId);
    const subject = await resolveSubject(tx, input.subject, lot);
    const sameSubject = subject.customerId === oldAssignment.customerId && subject.vehicleId === oldAssignment.vehicleId
      && subject.organizationId === oldAssignment.organizationId && subject.staffId === oldAssignment.staffId;
    if (sameSubject) fail(409, "Thẻ đang được gán cho chính đối tượng này.", "SAME_SUBJECT");
    const [product] = await tx.select({ cardTypeId: cardProductsTable.cardTypeId }).from(cardProductsTable).where(eq(cardProductsTable.id, card.productId)).limit(1);
    const rules = await effectiveRules(tx, { lotId: lot.id, partnerId: lot.partnerId, cardTypeId: product?.cardTypeId ?? null });
    if (rules.ALLOWED_TARGET_TYPES && !rules.ALLOWED_TARGET_TYPES.includes(subject.targetType)) fail(409, `Chính sách không cho gán loại thẻ này cho "${TARGET_TYPE_LABELS[subject.targetType]}".`, "TARGET_NOT_ALLOWED");
    const subjectFilter = subject.customerId ? eq(cardAssignmentsTable.customerId, subject.customerId)
      : subject.vehicleId ? eq(cardAssignmentsTable.vehicleId, subject.vehicleId)
        : subject.organizationId ? eq(cardAssignmentsTable.organizationId, subject.organizationId) : eq(cardAssignmentsTable.staffId, subject.staffId!);
    const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(cardAssignmentsTable)
      .where(and(subjectFilter, eq(cardAssignmentsTable.assignmentType, "PRIMARY"), inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"])));
    if (Number(total) >= rules.MAX_CARDS_PER_HOLDER) fail(409, `Chủ thể đã có ${total} thẻ đang dùng, tối đa ${rules.MAX_CARDS_PER_HOLDER} theo chính sách.`, "MAX_CARDS_PER_HOLDER");

    const closed = await closeAssignments(tx, actor, card.id, `Đổi người sử dụng: ${input.reason}`);
    const unlinked = await unlinkCardFromEntitlements(tx, card.id);
    for (const entitlementId of unlinked) await writeEntitlementHistory(tx, actor, entitlementId, "CARD_UNLINKED", { details: { cardId: card.id }, reason: "Đổi người sử dụng thẻ" });
    await repointPassCredentials(tx, unlinked, card, null);
    const window = assignmentWindow(input.assignment);
    if (window.validTo && window.validTo <= window.validFrom) fail(400, "Ngày kết thúc lần gán phải sau ngày bắt đầu.", "DATES_INVALID");
    const now = new Date();
    const [assignment] = await tx.insert(cardAssignmentsTable).values({
      cardId: card.id, issuanceId: oldAssignment.issuanceId, targetType: subject.targetType, customerId: subject.customerId, vehicleId: subject.vehicleId,
      organizationId: subject.organizationId, staffId: subject.staffId, employerOrganizationId: subject.employerOrganizationId, apartmentCode: subject.apartmentCode,
      employeeCode: subject.employeeCode, lotId: lot.id, zone: input.assignment.zone ?? oldAssignment.zone, assignmentType: "PRIMARY",
      validFrom: window.validFrom, validTo: window.validTo, status: window.validFrom > now ? "PENDING" : "ACTIVE", assignedBy: actor.userId,
      notes: input.assignment.notes ?? `Đổi người sử dụng: ${input.reason}`,
    }).returning();
    let entitlementId: number | null = null;
    if (input.entitlement.mode === "EXISTING") {
      const [existing] = await tx.select().from(parkingEntitlementsTable).where(eq(parkingEntitlementsTable.id, input.entitlement.entitlementId)).limit(1);
      if (!existing) fail(404, "Không tìm thấy quyền gửi xe.", "ENTITLEMENT_NOT_FOUND");
      if (!actor.isSuper && !actor.lotIds.includes(existing.lotId)) fail(403, "Quyền gửi xe thuộc bãi ngoài phạm vi.", "SCOPE_DENIED");
      if (["REVOKED", "EXPIRED"].includes(existing.status)) fail(409, "Quyền gửi xe đã hết hiệu lực.", "ENTITLEMENT_INACTIVE");
      await linkCardToEntitlement(tx, actor, existing.id, card.id);
      await writeEntitlementHistory(tx, actor, existing.id, "CARD_LINKED", { details: { cardId: card.id, source: "reassign" } });
      entitlementId = existing.id;
    } else if (input.entitlement.mode !== "NONE") {
      const created = await createEntitlement(tx, actor, {
        lot, subject, cardIds: [card.id],
        data: input.entitlement.mode === "PASS" ? { entitlementType: "MONTHLY_PASS", ticketId: input.entitlement.ticketId } : input.entitlement.data,
      });
      entitlementId = created.entitlement.id;
    }
    await writeAudit(tx, actor, {
      entityType: "card_assignment", entityId: assignment.id, cardId: card.id, lotId: lot.id, action: "REASSIGN", reason: input.reason,
      before: { assignmentId: oldAssignment.id, targetType: oldAssignment.targetType, assignmentsClosed: closed.length, entitlementsUnlinked: unlinked.length },
      after: { assignmentId: assignment.id, targetType: subject.targetType, holder: subject.holderName, entitlementId, createdMasterData: subject.created },
      requestRef: card.cardCode,
    });
    return { assignment, unlinked, entitlementId, lotId: lot.id };
  });
  scheduleSiteSync([result.lotId, ...await entitlementLotIds(db, [...result.unlinked, ...(result.entitlementId ? [result.entitlementId] : [])])]);
  res.status(201);
  return { assignment: result.assignment, entitlementId: result.entitlementId };
}));

const extraAssignmentBody = z.object({
  subject: subjectInputSchema,
  assignmentType: z.enum(["SECONDARY", "TEMPORARY"]),
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().trim().max(500).optional(),
});

/** Secondary / temporary assignment of a card that already has its primary holder (TQ-41). */
router.post("/:id/assignments", numericId, handle(async (req, res) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const parsed = extraAssignmentBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0] ? `${parsed.error.issues[0].path.join(".")}: ${parsed.error.issues[0].message}` : "Dữ liệu không hợp lệ.", "VALIDATION");
  const input = parsed.data;
  if (input.assignmentType === "TEMPORARY" && !input.validTo) fail(400, "Lần gán tạm thời phải có ngày kết thúc.", "VALID_TO_REQUIRED");
  const assignment = await db.transaction(async (tx) => {
    const ctx = await lockCard(tx, actor, Number(req.params.id));
    assertManage(actor, ctx);
    if (!ctx.assignment || ctx.card.status !== "ACTIVE") fail(409, "Chỉ gán thêm cho thẻ đang sử dụng và đã có lần gán chính.", "CARD_STATE");
    const lot = await loadLot(tx, ctx.assignment.lotId);
    const [product] = await tx.select({ cardTypeId: cardProductsTable.cardTypeId }).from(cardProductsTable).where(eq(cardProductsTable.id, ctx.card.productId)).limit(1);
    const rules = await effectiveRules(tx, { lotId: lot.id, partnerId: lot.partnerId, cardTypeId: product?.cardTypeId ?? null });
    if (!rules.ALLOW_SHARED_CARD) fail(409, "Chính sách không cho phép một thẻ có nhiều lần gán.", "SHARED_CARD_NOT_ALLOWED");
    const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(cardAssignmentsTable)
      .where(and(eq(cardAssignmentsTable.cardId, ctx.card.id), inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"])));
    if (Number(total) >= rules.MAX_ACTIVE_ASSIGNMENTS) fail(409, `Thẻ đã có ${total} lần gán hiệu lực, tối đa ${rules.MAX_ACTIVE_ASSIGNMENTS} theo chính sách.`, "MAX_ACTIVE_ASSIGNMENTS");
    const subject = await resolveSubject(tx, input.subject, lot);
    if (rules.ALLOWED_TARGET_TYPES && !rules.ALLOWED_TARGET_TYPES.includes(subject.targetType)) fail(409, `Chính sách không cho gán loại thẻ này cho "${TARGET_TYPE_LABELS[subject.targetType]}".`, "TARGET_NOT_ALLOWED");
    const window = assignmentWindow(input);
    if (window.validTo && window.validTo <= window.validFrom) fail(400, "Ngày kết thúc lần gán phải sau ngày bắt đầu.", "DATES_INVALID");
    const [row] = await tx.insert(cardAssignmentsTable).values({
      cardId: ctx.card.id, issuanceId: ctx.assignment.issuanceId, targetType: subject.targetType, customerId: subject.customerId, vehicleId: subject.vehicleId,
      organizationId: subject.organizationId, staffId: subject.staffId, employerOrganizationId: subject.employerOrganizationId, apartmentCode: subject.apartmentCode,
      employeeCode: subject.employeeCode, lotId: lot.id, zone: ctx.assignment.zone, assignmentType: input.assignmentType, validFrom: window.validFrom, validTo: window.validTo,
      status: window.validFrom > new Date() ? "PENDING" : "ACTIVE", assignedBy: actor.userId, notes: input.notes ?? null,
    }).returning();
    await writeAudit(tx, actor, {
      entityType: "card_assignment", entityId: row.id, cardId: ctx.card.id, lotId: lot.id, action: "ADD_ASSIGNMENT",
      after: { assignmentType: input.assignmentType, targetType: subject.targetType, holder: subject.holderName, validTo: window.validTo }, requestRef: ctx.card.cardCode,
    });
    return row;
  });
  scheduleSiteSync([assignment.lotId]);
  res.status(201);
  return assignment;
}));

export default router;
