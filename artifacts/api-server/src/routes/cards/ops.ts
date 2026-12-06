import { Router } from "express";
import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import {
  cardAccessEventsTable, cardAssignmentsTable, cardAuditLogsTable, cardDepositsTable, cardDistributionOrdersTable, cardFeeTransactionsTable,
  cardIncidentReportsTable, cardIssuanceRequestsTable, cardSyncJobsTable, cardWarehousesTable, cardsTable, db, localInstallationsTable,
  parkingEntitlementsTable, parkingLotsTable, usersTable,
} from "@workspace/db";
import { writeAudit } from "../../lib/cards/audit";
import {
  CARD_STATUS_LABELS, DECISION_LABELS, ENTITLEMENT_TYPE_LABELS, fail, handle, isIsoDate, pageParams, positiveInt, text, vnDate, vnDayEnd, vnDayStart,
} from "../../lib/cards/common";
import { migrationPreview, runMigration } from "../../lib/cards/migration";
import { effectiveRules } from "../../lib/cards/policy";
import { actorOf, assertLotVisible, cardScope, isAdmin, requireAdmin, requireSuper, warehouseScope, type CardActor } from "../../lib/cards/scope";
import { buildSiteSnapshot, generateSyncJob, scheduleSiteSync } from "../../lib/cards/sync";
import { WAREHOUSE_TYPE_LABELS } from "../../lib/cards/warehouses";
import { FEE_LABELS } from "./cards";

/** Finance, audit, dashboard, edge synchronisation and data migration of the card module. */
const router = Router();
const lotScopeSql = (actor: CardActor, column: unknown): SQL => actor.isSuper ? sql`true`
  : actor.lotIds.length ? sql`${column} in (${sql.join(actor.lotIds.map((id) => sql`${id}`), sql`, `)})` : sql`false`;
const PAYMENT_LABELS: Record<string, string> = { cash: "Tiền mặt", transfer: "Chuyển khoản", card: "Thẻ ngân hàng", qr: "QR", waived: "Miễn phí", deposit: "Trừ vào tiền cọc" };
const DEPOSIT_STATUS_LABELS: Record<string, string> = { HELD: "Đang giữ", REFUNDED: "Đã hoàn", FORFEITED: "Giữ lại", TRANSFERRED: "Chuyển sang thẻ mới" };
const SYNC_STATUS_LABELS: Record<string, string> = {
  GENERATED: "Đã tạo, chờ Local Core tải", DELIVERED: "Đã tải, chờ xác nhận", ACKNOWLEDGED: "Local Core đã áp dụng", FAILED: "Lỗi", SUPERSEDED: "Đã có bản mới hơn",
};

// ───────────── Fees & deposits (TQ-80..82) ─────────────

function feeFilters(actor: CardActor, query: Record<string, unknown>) {
  const conditions: SQL[] = [lotScopeSql(actor, cardFeeTransactionsTable.lotId)];
  const lotId = positiveInt(query.lotId);
  if (lotId) conditions.push(eq(cardFeeTransactionsTable.lotId, lotId));
  if (typeof query.feeType === "string" && FEE_LABELS[query.feeType]) conditions.push(eq(cardFeeTransactionsTable.feeType, query.feeType));
  if (typeof query.paymentMethod === "string" && PAYMENT_LABELS[query.paymentMethod]) conditions.push(eq(cardFeeTransactionsTable.paymentMethod, query.paymentMethod));
  if (isIsoDate(query.from)) conditions.push(sql`${cardFeeTransactionsTable.collectedAt} >= ${vnDayStart(query.from)}`);
  if (isIsoDate(query.to)) conditions.push(sql`${cardFeeTransactionsTable.collectedAt} <= ${vnDayEnd(query.to)}`);
  const q = text(query.q, 80);
  if (q) {
    const like = `%${q}%`;
    conditions.push(or(
      sql`${cardFeeTransactionsTable.transactionCode} ilike ${like}`, sql`${cardFeeTransactionsTable.payerName} ilike ${like}`,
      sql`${cardFeeTransactionsTable.cardId} in (select id from cards where card_code ilike ${like} or card_serial ilike ${like})`,
    )!);
  }
  return and(...conditions)!;
}

router.get("/finance/transactions", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const query = req.query as Record<string, unknown>;
  const { page, pageSize, offset } = pageParams(query);
  const where = feeFilters(actor, query);
  const [{ total, amount }] = await db.select({ total: sql<number>`count(*)::int`, amount: sql<string>`coalesce(sum(${cardFeeTransactionsTable.amount}), 0)` }).from(cardFeeTransactionsTable).where(where);
  const byType = await db.select({ feeType: cardFeeTransactionsTable.feeType, total: sql<number>`count(*)::int`, amount: sql<string>`coalesce(sum(${cardFeeTransactionsTable.amount}), 0)` })
    .from(cardFeeTransactionsTable).where(where).groupBy(cardFeeTransactionsTable.feeType);
  const rows = await db.select({ txn: cardFeeTransactionsTable, cardCode: cardsTable.cardCode, lotName: parkingLotsTable.name, collectorName: usersTable.name })
    .from(cardFeeTransactionsTable).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardFeeTransactionsTable.lotId))
    .leftJoin(cardsTable, eq(cardsTable.id, cardFeeTransactionsTable.cardId)).leftJoin(usersTable, eq(usersTable.id, cardFeeTransactionsTable.collectedBy))
    .where(where).orderBy(desc(cardFeeTransactionsTable.id)).limit(pageSize).offset(offset);
  return {
    items: rows.map((row) => ({
      ...row.txn, amount: Number(row.txn.amount), cardCode: row.cardCode, lotName: row.lotName, collectorName: row.collectorName,
      feeTypeLabel: FEE_LABELS[row.txn.feeType] ?? row.txn.feeType, paymentMethodLabel: PAYMENT_LABELS[row.txn.paymentMethod] ?? row.txn.paymentMethod,
    })),
    total: Number(total), totalAmount: Number(amount), page, pageSize,
    byType: byType.map((row) => ({ feeType: row.feeType, label: FEE_LABELS[row.feeType] ?? row.feeType, count: Number(row.total), amount: Number(row.amount) })),
    labels: { feeTypes: FEE_LABELS, paymentMethods: PAYMENT_LABELS },
  };
}));

router.get("/finance/deposits", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const query = req.query as Record<string, unknown>;
  const { page, pageSize, offset } = pageParams(query);
  const conditions: SQL[] = [lotScopeSql(actor, cardDepositsTable.lotId)];
  const lotId = positiveInt(query.lotId);
  if (lotId) conditions.push(eq(cardDepositsTable.lotId, lotId));
  const status = typeof query.status === "string" ? query.status : "";
  if (DEPOSIT_STATUS_LABELS[status]) conditions.push(eq(cardDepositsTable.status, status));
  const q = text(query.q, 80);
  if (q) conditions.push(sql`${cardDepositsTable.cardId} in (select id from cards where card_code ilike ${`%${q}%`} or card_serial ilike ${`%${q}%`})`);
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardDepositsTable).where(where);
  const byStatus = await db.select({ status: cardDepositsTable.status, total: sql<number>`count(*)::int`, amount: sql<string>`coalesce(sum(${cardDepositsTable.amount}), 0)` })
    .from(cardDepositsTable).where(and(conditions[0], lotId ? eq(cardDepositsTable.lotId, lotId) : sql`true`)).groupBy(cardDepositsTable.status);
  const rows = await db.select({ deposit: cardDepositsTable, cardCode: cardsTable.cardCode, cardStatus: cardsTable.status, lotName: parkingLotsTable.name })
    .from(cardDepositsTable).innerJoin(cardsTable, eq(cardsTable.id, cardDepositsTable.cardId)).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardDepositsTable.lotId))
    .where(where).orderBy(desc(cardDepositsTable.id)).limit(pageSize).offset(offset);
  return {
    items: rows.map((row) => ({
      ...row.deposit, amount: Number(row.deposit.amount), cardCode: row.cardCode, cardStatus: row.cardStatus, cardStatusLabel: CARD_STATUS_LABELS[row.cardStatus],
      lotName: row.lotName, statusLabel: DEPOSIT_STATUS_LABELS[row.deposit.status],
    })),
    total: Number(total), page, pageSize,
    byStatus: byStatus.map((row) => ({ status: row.status, label: DEPOSIT_STATUS_LABELS[row.status], count: Number(row.total), amount: Number(row.amount) })),
    statusLabels: DEPOSIT_STATUS_LABELS,
  };
}));

// ───────────── Audit log (TQ-04) ─────────────

router.get("/audit", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const query = req.query as Record<string, unknown>;
  const { page, pageSize, offset } = pageParams(query, 50);
  const scope: SQL = actor.isSuper ? sql`true` : or(
    lotScopeSql(actor, cardAuditLogsTable.lotId),
    // Rows without a lot (partner warehouse, partner policies) belong to whoever acted in that partner scope.
    actor.role === "partner_admin" && actor.partnerId ? sql`${cardAuditLogsTable.lotId} is null and ${cardAuditLogsTable.actorScope} = ${`partner:${actor.partnerId}`}` : sql`false`,
  )!;
  const conditions: SQL[] = [scope];
  const lotId = positiveInt(query.lotId);
  if (lotId) conditions.push(eq(cardAuditLogsTable.lotId, lotId));
  const cardId = positiveInt(query.cardId);
  if (cardId) conditions.push(eq(cardAuditLogsTable.cardId, cardId));
  const entityType = text(query.entityType, 60);
  if (entityType) conditions.push(eq(cardAuditLogsTable.entityType, entityType));
  const action = text(query.action, 60);
  if (action) conditions.push(eq(cardAuditLogsTable.action, action));
  if (isIsoDate(query.from)) conditions.push(sql`${cardAuditLogsTable.createdAt} >= ${vnDayStart(query.from)}`);
  if (isIsoDate(query.to)) conditions.push(sql`${cardAuditLogsTable.createdAt} <= ${vnDayEnd(query.to)}`);
  const q = text(query.q, 80);
  if (q) {
    const like = `%${q}%`;
    conditions.push(or(
      sql`${cardAuditLogsTable.requestRef} ilike ${like}`, sql`${cardAuditLogsTable.reason} ilike ${like}`,
      sql`${cardAuditLogsTable.cardId} in (select id from cards where card_code ilike ${like})`,
      sql`${cardAuditLogsTable.actorUserId} in (select id from users where name ilike ${like})`,
    )!);
  }
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardAuditLogsTable).where(where);
  const rows = await db.select({ log: cardAuditLogsTable, actorName: usersTable.name, cardCode: cardsTable.cardCode, lotName: parkingLotsTable.name })
    .from(cardAuditLogsTable).leftJoin(usersTable, eq(usersTable.id, cardAuditLogsTable.actorUserId))
    .leftJoin(cardsTable, eq(cardsTable.id, cardAuditLogsTable.cardId)).leftJoin(parkingLotsTable, eq(parkingLotsTable.id, cardAuditLogsTable.lotId))
    .where(where).orderBy(desc(cardAuditLogsTable.id)).limit(pageSize).offset(offset);
  const facets = await db.select({ entityType: cardAuditLogsTable.entityType, action: cardAuditLogsTable.action }).from(cardAuditLogsTable).where(scope)
    .groupBy(cardAuditLogsTable.entityType, cardAuditLogsTable.action).limit(300);
  return {
    items: rows.map((row) => ({ ...row.log, actorName: row.actorName, cardCode: row.cardCode, lotName: row.lotName })),
    total: Number(total), page, pageSize,
    entityTypes: [...new Set(facets.map((row) => row.entityType))].sort(), actions: [...new Set(facets.map((row) => row.action))].sort(),
  };
}));

// ───────────── Dashboard ─────────────

router.get("/dashboard", handle(async (req) => {
  const actor = actorOf(req);
  if (actor.role === "technical_admin") fail(403, "Không có quyền xem tổng quan thẻ.", "ROLE_DENIED");
  const requestedLot = positiveInt(req.query.lotId);
  if (requestedLot) assertLotVisible(actor, requestedLot);
  const lotFilter = (column: unknown): SQL => requestedLot ? sql`${column} = ${requestedLot}` : lotScopeSql(actor, column);
  const cardWhere = requestedLot
    ? and(cardScope(actor), or(
      sql`${cardsTable.currentWarehouseId} in (select id from card_warehouses where location_type = 'SITE' and lot_id = ${requestedLot})`,
      sql`exists (select 1 from card_assignments a where a.card_id = ${cardsTable.id} and a.status in ('ACTIVE', 'PENDING') and a.lot_id = ${requestedLot})`,
    ))!
    : cardScope(actor);
  const today = vnDate();
  const monthStart = vnDayStart(`${today.slice(0, 7)}-01`);
  const soon = new Date(Date.now() + 7 * 86_400_000);
  const now = new Date();
  const admin = isAdmin(actor);
  const [cardsByStatus, stockByType, [assignments], entitlementsByType, [expiringEntitlements], [expiringAssignments], [openRequests], [openIncidents],
    todayDecisions, monthFees, [depositsHeld], inFlight] = await Promise.all([
    db.select({ status: cardsTable.status, total: sql<number>`count(*)::int` }).from(cardsTable).where(cardWhere).groupBy(cardsTable.status),
    db.select({ locationType: cardWarehousesTable.locationType, status: cardsTable.status, total: sql<number>`count(*)::int` }).from(cardsTable)
      .innerJoin(cardWarehousesTable, eq(cardWarehousesTable.id, cardsTable.currentWarehouseId))
      .where(and(cardWhere, inArray(cardsTable.status, ["IN_STOCK", "RESERVED"]))).groupBy(cardWarehousesTable.locationType, cardsTable.status),
    db.select({ total: sql<number>`count(*)::int` }).from(cardAssignmentsTable).where(and(lotFilter(cardAssignmentsTable.lotId), eq(cardAssignmentsTable.status, "ACTIVE"))),
    db.select({ entitlementType: parkingEntitlementsTable.entitlementType, total: sql<number>`count(*)::int` }).from(parkingEntitlementsTable)
      .where(and(lotFilter(parkingEntitlementsTable.lotId), eq(parkingEntitlementsTable.status, "ACTIVE"))).groupBy(parkingEntitlementsTable.entitlementType),
    db.select({ total: sql<number>`count(*)::int` }).from(parkingEntitlementsTable).where(and(
      lotFilter(parkingEntitlementsTable.lotId), eq(parkingEntitlementsTable.status, "ACTIVE"),
      sql`${parkingEntitlementsTable.validTo} is not null and ${parkingEntitlementsTable.validTo} > ${now} and ${parkingEntitlementsTable.validTo} <= ${soon}`)),
    db.select({ total: sql<number>`count(*)::int` }).from(cardAssignmentsTable).where(and(
      lotFilter(cardAssignmentsTable.lotId), eq(cardAssignmentsTable.status, "ACTIVE"),
      sql`${cardAssignmentsTable.validTo} is not null and ${cardAssignmentsTable.validTo} > ${now} and ${cardAssignmentsTable.validTo} <= ${soon}`)),
    db.select({ total: sql<number>`count(*)::int` }).from(cardIssuanceRequestsTable).where(and(lotFilter(cardIssuanceRequestsTable.lotId), inArray(cardIssuanceRequestsTable.status, ["SUBMITTED", "APPROVED"]))),
    db.select({ total: sql<number>`count(*)::int` }).from(cardIncidentReportsTable).where(and(lotFilter(cardIncidentReportsTable.lotId), eq(cardIncidentReportsTable.status, "OPEN"))),
    db.select({ decision: cardAccessEventsTable.finalDecision, total: sql<number>`count(*)::int` }).from(cardAccessEventsTable)
      .where(and(lotFilter(cardAccessEventsTable.lotId), sql`${cardAccessEventsTable.occurredAt} >= ${vnDayStart(today)}`)).groupBy(cardAccessEventsTable.finalDecision),
    admin ? db.select({ feeType: cardFeeTransactionsTable.feeType, amount: sql<string>`coalesce(sum(${cardFeeTransactionsTable.amount}), 0)` }).from(cardFeeTransactionsTable)
      .where(and(lotFilter(cardFeeTransactionsTable.lotId), sql`${cardFeeTransactionsTable.collectedAt} >= ${monthStart}`)).groupBy(cardFeeTransactionsTable.feeType) : Promise.resolve([]),
    admin ? db.select({ total: sql<number>`count(*)::int`, amount: sql<string>`coalesce(sum(${cardDepositsTable.amount}), 0)` }).from(cardDepositsTable)
      .where(and(lotFilter(cardDepositsTable.lotId), eq(cardDepositsTable.status, "HELD"))) : Promise.resolve([{ total: 0, amount: "0" }]),
    admin ? db.select({ status: cardDistributionOrdersTable.status, total: sql<number>`count(*)::int` }).from(cardDistributionOrdersTable).where(and(
      inArray(cardDistributionOrdersTable.status, ["SUBMITTED", "APPROVED", "IN_TRANSIT", "RECEIVED"]),
      or(
        sql`${cardDistributionOrdersTable.fromWarehouseId} in (select ${cardWarehousesTable.id} from ${cardWarehousesTable} where ${warehouseScope(actor)})`,
        sql`${cardDistributionOrdersTable.toWarehouseId} in (select ${cardWarehousesTable.id} from ${cardWarehousesTable} where ${warehouseScope(actor)})`,
      ),
    )).groupBy(cardDistributionOrdersTable.status) : Promise.resolve([]),
  ]);

  const status = Object.fromEntries(cardsByStatus.map((row) => [row.status, Number(row.total)])) as Record<string, number>;
  const totalCards = Object.values(status).reduce((sum, value) => sum + value, 0);
  // Per-lot table for network views (Super Admin / Partner).
  let byLot: Array<Record<string, unknown>> = [];
  if (!requestedLot && (actor.isSuper || actor.role === "partner_admin")) {
    const result = await db.execute(sql`
      select l.id as "siteId", l.name,
        (select count(*)::int from cards c join card_warehouses w on w.id = c.current_warehouse_id where w.location_type = 'SITE' and w.lot_id = l.id and c.status = 'IN_STOCK') as "inStock",
        (select count(*)::int from card_assignments a join cards c on c.id = a.card_id where a.lot_id = l.id and a.status = 'ACTIVE' and a.assignment_type = 'PRIMARY' and c.status = 'ACTIVE') as "activeCards",
        (select count(*)::int from card_assignments a join cards c on c.id = a.card_id where a.lot_id = l.id and a.status in ('ACTIVE', 'PENDING') and c.status in ('SUSPENDED', 'LOST', 'DAMAGED')) as "blockedCards",
        (select count(*)::int from card_issuance_requests r where r.lot_id = l.id and r.status in ('SUBMITTED', 'APPROVED')) as "openRequests",
        (select count(*)::int from card_incident_reports i where i.lot_id = l.id and i.status = 'OPEN') as "openIncidents",
        (select max(j.version) from card_sync_jobs j where j.lot_id = l.id) as "syncVersion",
        (select j.status from card_sync_jobs j where j.lot_id = l.id order by j.version desc limit 1) as "syncStatus"
      from parking_lots l
      where ${actor.isSuper ? sql`true` : actor.lotIds.length ? sql`l.id in (${sql.join(actor.lotIds.map((id) => sql`${id}`), sql`, `)})` : sql`false`}
      order by l.name limit 500`);
    byLot = (result.rows as Array<Record<string, unknown>>).map((row) => ({ ...row, syncStatusLabel: row.syncStatus ? SYNC_STATUS_LABELS[String(row.syncStatus)] : "Chưa tạo gói" }));
  }
  return {
    scope: requestedLot ? "SITE" : actor.isSuper ? "GLOBAL" : actor.role === "partner_admin" ? "PARTNER" : "SITE",
    cards: { total: totalCards, byStatus: status, labels: CARD_STATUS_LABELS },
    stock: stockByType.map((row) => ({ locationType: row.locationType, label: WAREHOUSE_TYPE_LABELS[row.locationType], status: row.status, total: Number(row.total) })),
    activeAssignments: Number(assignments?.total ?? 0),
    entitlements: entitlementsByType.map((row) => ({ entitlementType: row.entitlementType, label: ENTITLEMENT_TYPE_LABELS[row.entitlementType] ?? row.entitlementType, total: Number(row.total) })),
    expiringIn7Days: { entitlements: Number(expiringEntitlements?.total ?? 0), assignments: Number(expiringAssignments?.total ?? 0) },
    openRequests: Number(openRequests?.total ?? 0),
    openIncidents: Number(openIncidents?.total ?? 0),
    distributionInFlight: Object.fromEntries(inFlight.map((row) => [row.status, Number(row.total)])),
    accessToday: { byDecision: Object.fromEntries(todayDecisions.map((row) => [row.decision, Number(row.total)])), labels: DECISION_LABELS },
    feesThisMonth: monthFees.map((row) => ({ feeType: row.feeType, label: FEE_LABELS[row.feeType] ?? row.feeType, amount: Number(row.amount) })),
    depositsHeld: { count: Number(depositsHeld?.total ?? 0), amount: Number(depositsHeld?.amount ?? 0) },
    byLot,
  };
}));

// ───────────── Edge synchronisation (TQ-90..92) ─────────────

function assertSyncRead(actor: CardActor) {
  if (!isAdmin(actor) && actor.role !== "technical_admin") fail(403, "Không có quyền xem đồng bộ thẻ.", "ROLE_DENIED");
}

router.get("/sync/status", handle(async (req) => {
  const actor = actorOf(req);
  assertSyncRead(actor);
  const lotId = positiveInt(req.query.lotId);
  if (lotId) assertLotVisible(actor, lotId);
  const lots = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name, partnerId: parkingLotsTable.partnerId, operationMode: parkingLotsTable.status })
    .from(parkingLotsTable).where(and(lotId ? eq(parkingLotsTable.id, lotId) : sql`true`, lotScopeSql(actor, parkingLotsTable.id))).orderBy(parkingLotsTable.name).limit(500);
  if (!lots.length) return { items: [], statusLabels: SYNC_STATUS_LABELS };
  const lotIds = lots.map((lot) => lot.id);
  const [jobs, installations] = await Promise.all([
    db.select().from(cardSyncJobsTable).where(and(inArray(cardSyncJobsTable.lotId, lotIds), sql`${cardSyncJobsTable.status} <> 'SUPERSEDED' or ${cardSyncJobsTable.id} in (select max(id) from card_sync_jobs group by lot_id)`))
      .orderBy(desc(cardSyncJobsTable.version)),
    db.select().from(localInstallationsTable).where(inArray(localInstallationsTable.lotId, lotIds)),
  ]);
  const now = Date.now();
  const items = [];
  for (const lot of lots) {
    const lotJobs = jobs.filter((job) => job.lotId === lot.id);
    const latest = lotJobs[0] ?? null;
    const acknowledged = lotJobs.find((job) => job.status === "ACKNOWLEDGED") ?? null;
    const installation = installations.find((row) => row.lotId === lot.id) ?? null;
    const rules = await effectiveRules(db, { lotId: lot.id, partnerId: lot.partnerId });
    const heartbeatAgeMinutes = installation?.lastHeartbeatAt ? Math.round((now - installation.lastHeartbeatAt.getTime()) / 60_000) : null;
    items.push({
      siteId: lot.id, siteName: lot.name,
      latest: latest ? {
        version: latest.version, status: latest.status, statusLabel: SYNC_STATUS_LABELS[latest.status] ?? latest.status, generatedAt: latest.generatedAt,
        validUntil: latest.validUntil, deliveredAt: latest.deliveredAt, acknowledgedAt: latest.acknowledgedAt, credentialCount: latest.credentialCount,
        revokedCount: latest.revokedCount, expired: latest.validUntil.getTime() < now, ackDetail: latest.ackDetail,
      } : null,
      lastAcknowledged: acknowledged ? { version: acknowledged.version, acknowledgedAt: acknowledged.acknowledgedAt, credentialCount: acknowledged.credentialCount } : null,
      // A lock/revocation only counts as delivered to an offline site once its version is acknowledged (TQ-92).
      pendingDelivery: Boolean(latest && installation && latest.status !== "ACKNOWLEDGED"),
      offlineGraceHours: rules.OFFLINE_GRACE_HOURS,
      localCore: installation ? {
        name: installation.name, softwareVersion: installation.softwareVersion, lastHeartbeatAt: installation.lastHeartbeatAt, lastSyncAt: installation.lastSyncAt,
        offlineAccessMode: installation.offlineAccessMode, online: heartbeatAgeMinutes !== null && heartbeatAgeMinutes <= 10, heartbeatAgeMinutes,
      } : null,
    });
  }
  return { items, statusLabels: SYNC_STATUS_LABELS };
}));

router.get("/sync/jobs", handle(async (req) => {
  const actor = actorOf(req);
  assertSyncRead(actor);
  const lotId = positiveInt(req.query.lotId);
  if (!lotId) fail(400, "Thiếu bãi xe.");
  assertLotVisible(actor, lotId);
  const rows = await db.select({ job: cardSyncJobsTable, generatedByName: usersTable.name }).from(cardSyncJobsTable)
    .leftJoin(usersTable, eq(usersTable.id, cardSyncJobsTable.generatedBy))
    .where(eq(cardSyncJobsTable.lotId, lotId)).orderBy(desc(cardSyncJobsTable.version)).limit(50);
  return {
    items: rows.map((row) => ({
      id: row.job.id, siteId: row.job.lotId, version: row.job.version, status: row.job.status, statusLabel: SYNC_STATUS_LABELS[row.job.status] ?? row.job.status,
      snapshotHash: row.job.snapshotHash.slice(0, 12), credentialCount: row.job.credentialCount, revokedCount: row.job.revokedCount, generatedAt: row.job.generatedAt,
      generatedByName: row.generatedByName ?? "Hệ thống", validUntil: row.job.validUntil, deliveredAt: row.job.deliveredAt, acknowledgedAt: row.job.acknowledgedAt, ackDetail: row.job.ackDetail,
    })),
  };
}));

router.post("/sync/:lotId/generate", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const lotId = positiveInt(req.params.lotId);
  if (!lotId) fail(400, "Mã bãi không hợp lệ.");
  assertLotVisible(actor, lotId);
  const result = await generateSyncJob(lotId, { actorUserId: actor.userId, force: true });
  if (!result) fail(404, "Không tìm thấy bãi xe.", "LOT_NOT_FOUND");
  await writeAudit(db, actor, { entityType: "card_sync_job", entityId: result.job.id, lotId, action: "GENERATE_SNAPSHOT", after: { version: result.job.version, credentials: result.job.credentialCount, revoked: result.job.revokedCount } });
  return {
    siteId: lotId, version: result.job.version, status: result.job.status, statusLabel: SYNC_STATUS_LABELS[result.job.status], credentialCount: result.job.credentialCount,
    revokedCount: result.job.revokedCount, validUntil: result.job.validUntil, generatedAt: result.job.generatedAt,
  };
}));

/** What the site would receive right now (fingerprints only, never raw UIDs). */
router.get("/sync/:lotId/snapshot", handle(async (req) => {
  const actor = actorOf(req);
  assertSyncRead(actor);
  const lotId = positiveInt(req.params.lotId);
  if (!lotId) fail(400, "Mã bãi không hợp lệ.");
  assertLotVisible(actor, lotId);
  const snapshot = await buildSiteSnapshot(db, lotId);
  if (!snapshot) fail(404, "Không tìm thấy bãi xe.", "LOT_NOT_FOUND");
  return {
    siteId: lotId, hash: snapshot.hash, policy: snapshot.policy, credentialCount: snapshot.credentials.length, revokedCount: snapshot.revoked.length,
    credentials: snapshot.credentials.slice(0, 200).map((item) => ({ ...item, fingerprint: `${item.fingerprint.slice(0, 12)}…` })),
    revoked: snapshot.revoked.slice(0, 200).map((item) => ({ ...item, fingerprint: `${item.fingerprint.slice(0, 12)}…` })),
    truncated: snapshot.credentials.length > 200 || snapshot.revoked.length > 200,
  };
}));

// ───────────── Legacy data migration (spec 08-chuyen-du-lieu.md) ─────────────

router.get("/migration/preview", handle(async (req) => {
  requireSuper(actorOf(req), "Chỉ Super Admin chạy chuyển dữ liệu thẻ.");
  return migrationPreview();
}));

let migrationRunning = false;
router.post("/migration/run", handle(async (req) => {
  const actor = actorOf(req);
  requireSuper(actor, "Chỉ Super Admin chạy chuyển dữ liệu thẻ.");
  if (migrationRunning) fail(409, "Một lượt chuyển dữ liệu đang chạy.", "MIGRATION_RUNNING");
  migrationRunning = true;
  try {
    const report = await runMigration(actor);
    scheduleSiteSync(report.lotIds);
    return { ...report, lotIds: undefined, sitesTouched: report.lotIds.length, remaining: await migrationPreview() };
  } finally {
    migrationRunning = false;
  }
}));

export default router;
