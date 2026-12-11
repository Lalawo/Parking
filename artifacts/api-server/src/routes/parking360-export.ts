import { Router } from "express";
import ExcelJS from "exceljs";
import { randomUUID } from "node:crypto";
import { camerasTable, cashierShiftsTable, exitAuthorizationsTable, parkingGatesTable, parkingLotModelsTable, platformMasterRecordsTable } from "@workspace/db";
import { db, parking360PortalAccessTable, parking360ExportLogsTable, partnersTable, parkingLotsTable, vehiclesTable, ticketsTable, pricingRulesTable, parkingSessionsTable, transactionsTable, devicesTable, lprLogsTable, systemLogsTable, apiAuditLogsTable, customersTable, paymentReconciliationsTable, capacitySnapshotsTable, vehicleCardSensitiveAccessTable, usersTable } from "@workspace/db";
import { and, desc, eq, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import type { Request } from "express";
import { PARKING_LOT_TYPES } from "../lib/platform-master-catalog";
import { buildParking360, shortLotTypeName, type GateDim, type LotDim, type TransactionIn } from "../lib/parking360-analytics";
import { buildParking360Workbook } from "../lib/parking360-workbook";

const router = Router();
const roles = ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin"] as const;
const MAX_ROWS = 100_000;
const canManage = (role?: string) => role === "super_admin";
const parseAuditDate = (value: unknown): Date | null | undefined => {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) return null;
  return new Date(`${value}T00:00:00.000+07:00`);
};
const decodePortalAuditCursor = (value: unknown): { createdAt: Date; id: number } | null | undefined => {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || value.length > 500) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    const createdAt = new Date(parsed.createdAt);
    if (!Number.isSafeInteger(parsed.id) || parsed.id < 1 || !Number.isFinite(createdAt.getTime())) return null;
    return { createdAt, id: parsed.id };
  } catch {
    return null;
  }
};
const encodePortalAuditCursor = (row: { createdAt: Date; id: number }) =>
  Buffer.from(JSON.stringify({ createdAt: row.createdAt.toISOString(), id: row.id })).toString("base64url");

router.get("/me-access", async (req, res) => {
  if (!req.auth) return res.status(401).json({ error: "Authentication required." });
  if (req.auth.role === "super_admin") return res.json({ canView: true, canDownload: true });
  const [access] = await db.select().from(parking360PortalAccessTable).where(eq(parking360PortalAccessTable.role, req.auth.role));
  return res.json({ canView: access?.canView === true, canDownload: access?.canView === true && access?.canDownload === true });
});

router.get("/summary", async (req, res) => {
  const auth = req.auth;
  if (!auth) return res.status(401).json({ error: "Authentication required." });
  const requestedPartnerId = typeof req.query.partnerId === "string" ? Number(req.query.partnerId) : null;
  const requestedLotId = typeof req.query.lotId === "string" ? Number(req.query.lotId) : null;
  if (requestedPartnerId !== null && (!Number.isSafeInteger(requestedPartnerId) || requestedPartnerId <= 0)
    || requestedLotId !== null && (!Number.isSafeInteger(requestedLotId) || requestedLotId <= 0)) {
    return res.status(400).json({ error: "Invalid partner or parking-lot filter." });
  }
  let canView = auth.role === "super_admin";
  if (!canView) {
    const [access] = await db.select().from(parking360PortalAccessTable).where(eq(parking360PortalAccessTable.role, auth.role));
    canView = access?.canView === true;
  }
  if (!canView) return res.status(403).json({ error: "Parking 360 viewing is not enabled for this portal." });
  const [lots, sessions, payments] = await Promise.all([
    db.select().from(parkingLotsTable).limit(MAX_ROWS),
    db.select().from(parkingSessionsTable).limit(MAX_ROWS),
    db.select().from(transactionsTable).limit(MAX_ROWS),
  ]);
  const visibleLots = lots.filter((lot) => auth.role === "super_admin"
      || auth.role === "partner_admin" && lot.partnerId === auth.partnerId
      || auth.role !== "partner_admin" && auth.role !== "super_admin" && auth.allowedLotIds.includes(lot.id))
    .filter((lot) => (requestedPartnerId === null || lot.partnerId === requestedPartnerId)
      && (requestedLotId === null || lot.id === requestedLotId));
  const ids = new Set(visibleLots.map((lot) => lot.id));
  const scopedSessions = sessions.filter((session) => ids.has(session.lotId));
  const scopedPayments = payments.filter((payment) => ids.has(payment.lotId));
  return res.json({ partners: auth.role === "super_admin" ? (await db.select().from(partnersTable).limit(MAX_ROWS)).length : new Set(visibleLots.map((lot) => lot.partnerId)).size, parkingLots: visibleLots.length, sessions: scopedSessions.length, activeSessions: scopedSessions.filter((session) => session.status === "active").length, payments: scopedPayments.length, paidAmount: scopedPayments.filter((payment) => payment.status === "succeeded").reduce((sum, payment) => sum + Number(payment.amount), 0) });
});

router.get("/access", async (req, res) => {
  if (!req.auth || !canManage(req.auth.role)) return res.status(403).json({ error: "Only Super Admin can manage export access." });
  const saved = await db.select().from(parking360PortalAccessTable);
  const byRole = new Map(saved.map((row) => [row.role, row]));
  return res.json(roles.map((role) => ({
    role,
    canView: role === "super_admin" || byRole.get(role)?.canView === true,
    canDownload: role === "super_admin" || byRole.get(role)?.canDownload === true,
    updatedAt: byRole.get(role)?.updatedAt.toISOString() ?? null,
  })));
});

router.get("/access/history", async (req, res): Promise<void> => {
  if (!req.auth || !canManage(req.auth.role)) {
    res.status(403).json({ error: "Only Super Admin can review portal access history." });
    return;
  }
  const role = typeof req.query.role === "string" ? req.query.role : undefined;
  const fromDate = parseAuditDate(req.query.fromDate);
  const toDate = parseAuditDate(req.query.toDate);
  const cursor = decodePortalAuditCursor(req.query.cursor);
  const pageSize = req.query.limit === undefined ? 100 : Number(req.query.limit);
  if (role && !roles.includes(role as typeof roles[number])) {
    res.status(400).json({ error: "Invalid portal role filter." });
    return;
  }
  if (fromDate === null || toDate === null || cursor === null || (fromDate && toDate && fromDate > toDate)
    || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    res.status(400).json({ error: "Provide valid dates, a valid cursor, and a page size from 1 to 100." });
    return;
  }
  const conditions = [
    eq(apiAuditLogsTable.action, "portal_access.parking360_changed"),
    eq(apiAuditLogsTable.resource, "portal_access"),
  ];
  if (role) conditions.push(sql`EXISTS (
    SELECT 1 FROM jsonb_array_elements(${apiAuditLogsTable.outcome}::jsonb) AS change
    WHERE change->>'role' = ${role}
  )`);
  if (fromDate) conditions.push(gte(apiAuditLogsTable.createdAt, fromDate));
  if (toDate) conditions.push(lt(apiAuditLogsTable.createdAt, new Date(toDate.getTime() + 86_400_000)));
  if (cursor) conditions.push(or(
    lt(apiAuditLogsTable.createdAt, cursor.createdAt),
    and(eq(apiAuditLogsTable.createdAt, cursor.createdAt), lt(apiAuditLogsTable.id, cursor.id)),
  )!);
  const selected = await db.select().from(apiAuditLogsTable).where(and(...conditions))
    .orderBy(desc(apiAuditLogsTable.createdAt), desc(apiAuditLogsTable.id)).limit(pageSize + 1);
  const hasMore = selected.length > pageSize;
  const rows = selected.slice(0, pageSize);
  const actorIds = [...new Set(rows.map((row) => row.actorUserId).filter((id): id is number => id !== null))];
  const actors = actorIds.length ? await db.select({
    id: usersTable.id, name: usersTable.name, email: usersTable.email,
  }).from(usersTable).where(inArray(usersTable.id, actorIds)) : [];
  const actorsById = new Map(actors.map((actor) => [actor.id, actor]));
  res.json({
    items: rows.map((row) => ({
    id: row.id,
    actor: row.actorUserId ? actorsById.get(row.actorUserId) ?? { id: row.actorUserId, name: "Tài khoản đã xóa", email: "" } : null,
    createdAt: row.createdAt.toISOString(),
    changes: JSON.parse(row.outcome) as Array<{
      role: string;
      before: { canView: boolean; canDownload: boolean };
      after: { canView: boolean; canDownload: boolean };
    }>,
    })),
    nextCursor: hasMore && rows.length ? encodePortalAuditCursor(rows[rows.length - 1]) : null,
  });
});

router.put("/access", async (req, res) => {
  if (!req.auth || !canManage(req.auth.role)) return res.status(403).json({ error: "Only Super Admin can manage export access." });
  const entries = req.body?.access;
  if (!Array.isArray(entries) || entries.some((entry) => !roles.includes(entry.role)
    || typeof entry.canView !== "boolean" || typeof entry.canDownload !== "boolean"
    || entry.canDownload && !entry.canView
    || !(entry.updatedAt === null || (typeof entry.updatedAt === "string" && Number.isFinite(Date.parse(entry.updatedAt)))))
    || new Set(entries.map((entry: { role: string }) => entry.role)).size !== entries.length) {
    return res.status(400).json({ error: "Access must include valid portal roles; download requires view access." });
  }
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE parking360_portal_access IN SHARE ROW EXCLUSIVE MODE`);
    const saved = await tx.select().from(parking360PortalAccessTable);
    const byRole = new Map(saved.map((row) => [row.role, row]));
    const conflict = entries.find((entry: { role: string; updatedAt: string | null }) =>
      entry.role !== "super_admin" && (byRole.get(entry.role)?.updatedAt.toISOString() ?? null) !== entry.updatedAt);
    if (conflict) {
      return {
        conflict: roles.map((role) => ({
          role,
          canView: role === "super_admin" || byRole.get(role)?.canView === true,
          canDownload: role === "super_admin" || byRole.get(role)?.canDownload === true,
          updatedAt: byRole.get(role)?.updatedAt.toISOString() ?? null,
        })),
      };
    }
    const changes = entries.flatMap((entry: { role: string; canView: boolean; canDownload: boolean }) => {
      if (entry.role === "super_admin") return [];
      const current = byRole.get(entry.role);
      const before = { canView: current?.canView === true, canDownload: current?.canDownload === true };
      const after = { canView: entry.canView, canDownload: entry.canDownload };
      return before.canView === after.canView && before.canDownload === after.canDownload
        ? [] : [{ role: entry.role, before, after }];
    });
    for (const entry of entries) {
      if (entry.role === "super_admin") continue;
      const current = byRole.get(entry.role);
      if (current && current.canView === entry.canView && current.canDownload === entry.canDownload) continue;
      if (!current && !entry.canView && !entry.canDownload) continue;
      await tx.insert(parking360PortalAccessTable).values({
        role: entry.role, canView: entry.canView, canDownload: entry.canDownload, updatedBy: req.auth!.userId,
      }).onConflictDoUpdate({
        target: parking360PortalAccessTable.role,
        set: {
          canView: entry.canView,
          canDownload: entry.canDownload,
          updatedBy: req.auth!.userId,
          updatedAt: sql`GREATEST(now(), ${parking360PortalAccessTable.updatedAt} + INTERVAL '1 millisecond')`,
        },
      });
    }
    if (changes.length) {
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId,
        action: "portal_access.parking360_changed",
        resource: "portal_access",
        resourceId: "parking_360",
        outcome: JSON.stringify(changes),
        ipAddress: req.ip ?? null,
      });
    }
    const updated = await tx.select().from(parking360PortalAccessTable);
    const updatedByRole = new Map(updated.map((row) => [row.role, row]));
    return {
      access: roles.map((role) => ({
        role,
        canView: role === "super_admin" || updatedByRole.get(role)?.canView === true,
        canDownload: role === "super_admin" || updatedByRole.get(role)?.canDownload === true,
        updatedAt: updatedByRole.get(role)?.updatedAt.toISOString() ?? null,
      })),
    };
  });
  if ("conflict" in result) {
    return res.status(409).json({
      error: "Parking 360 access was changed by another administrator. Latest values are included; reload before saving again.",
      current: result.conflict,
    });
  }
  return res.json({ ok: true, access: result.access });
});

// ---------------------------------------------------------------------------------------------------
// Parking 360 BI: multi-dimensional analysis (site → lot → zone → customer/vehicle → entries/exits,
// monthly passes) shown on screen and exported as an analysis workbook.
// ---------------------------------------------------------------------------------------------------
const VN_DAY = /^\d{4}-\d{2}-\d{2}$/;
const vnToday = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const defaultFromDay = (today: string) => {
  const [year, month] = today.split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1 - 5, 1));
  return start.toISOString().slice(0, 10);
};

type BiScope = { ok: true; fromDay: string; toDay: string; partnerId: number | null; lotId: number | null }
  | { ok: false; status: number; error: string };

async function biAccess(req: Request, needDownload: boolean): Promise<string | null> {
  const auth = req.auth;
  if (!auth) return "Authentication required.";
  if (auth.role === "super_admin") return null;
  const [access] = await db.select().from(parking360PortalAccessTable).where(eq(parking360PortalAccessTable.role, auth.role));
  if (!access?.canView) return "Parking 360 viewing is not enabled for this portal.";
  if (needDownload && !access.canDownload) return "Parking 360 export is not enabled for this portal.";
  return null;
}

function parseBiScope(query: Request["query"]): BiScope {
  const today = vnToday();
  const fromDay = typeof query.from === "string" && query.from ? query.from : defaultFromDay(today);
  const toDay = typeof query.to === "string" && query.to ? query.to : today;
  if (!VN_DAY.test(fromDay) || !VN_DAY.test(toDay) || parseAuditDate(fromDay) === null || parseAuditDate(toDay) === null || fromDay > toDay) {
    return { ok: false, status: 400, error: "Kỳ báo cáo không hợp lệ (định dạng YYYY-MM-DD, từ ngày ≤ đến ngày)." };
  }
  const days = (Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000;
  if (days > 731) return { ok: false, status: 400, error: "Kỳ báo cáo tối đa 24 tháng." };
  const partnerId = typeof query.partnerId === "string" && query.partnerId ? Number(query.partnerId) : null;
  const lotId = typeof query.lotId === "string" && query.lotId ? Number(query.lotId) : null;
  if (partnerId !== null && (!Number.isSafeInteger(partnerId) || partnerId <= 0)
    || lotId !== null && (!Number.isSafeInteger(lotId) || lotId <= 0)) {
    return { ok: false, status: 400, error: "Invalid partner or parking-lot filter." };
  }
  return { ok: true, fromDay, toDay, partnerId, lotId };
}

async function loadParking360(req: Request, scope: Extract<BiScope, { ok: true }>) {
  const auth = req.auth!;
  const [allLots, partners] = await Promise.all([
    db.select().from(parkingLotsTable).limit(MAX_ROWS),
    db.select({ id: partnersTable.id, companyName: partnersTable.companyName, partnerCode: partnersTable.partnerCode }).from(partnersTable).limit(MAX_ROWS),
  ]);
  const partnerName = new Map(partners.map((partner) => [partner.id, partner.companyName]));
  const partnerCode = new Map(partners.map((partner) => [partner.id, partner.partnerCode]));
  const permittedLots = allLots.filter((lot) => auth.role === "super_admin"
    || auth.role === "partner_admin" && lot.partnerId === auth.partnerId
    || auth.role !== "partner_admin" && auth.role !== "super_admin" && auth.allowedLotIds.includes(lot.id));
  const lots: LotDim[] = permittedLots
    .filter((lot) => (scope.partnerId === null || lot.partnerId === scope.partnerId) && (scope.lotId === null || lot.id === scope.lotId))
    .map((lot) => ({
      id: lot.id, name: lot.name, siteCode: lot.siteCode, city: lot.city, siteType: lot.siteType, status: lot.status,
      partnerId: lot.partnerId, partnerName: partnerName.get(lot.partnerId) ?? `Đối tác ${lot.partnerId}`,
      partnerCode: partnerCode.get(lot.partnerId) ?? null, address: lot.address, parkingMode: lot.parkingMode,
      deploymentMode: lot.deploymentMode, paymentMode: lot.paymentMode, entryLaneCount: lot.entryLaneCount, exitLaneCount: lot.exitLaneCount,
      capacity: lot.capacity, carCapacity: lot.carCapacity, motorbikeCapacity: lot.motorbikeCapacity,
    }));
  const lotIds = lots.map((lot) => lot.id);
  const options = {
    partners: [...new Map(permittedLots.map((lot) => [lot.partnerId, partnerName.get(lot.partnerId) ?? `Đối tác ${lot.partnerId}`])).entries()]
      .map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    lots: permittedLots.map((lot) => ({ id: lot.id, name: lot.name, partnerId: lot.partnerId, siteCode: lot.siteCode }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
  const periodStart = new Date(`${scope.fromDay}T00:00:00.000+07:00`);
  const periodEnd = new Date(`${scope.toDay}T23:59:59.999+07:00`);
  if (!lotIds.length) {
    return { model: buildParking360({ lots, sessions: [], payments: [], passes: [], vehicles: [], fromDay: scope.fromDay, toDay: scope.toDay, today: vnToday() }), options, truncated: false };
  }
  const sessionWhere = and(inArray(parkingSessionsTable.lotId, lotIds), gte(parkingSessionsTable.entryTime, periodStart), lte(parkingSessionsTable.entryTime, periodEnd));
  const [sessions, transactionRows, passes, gates, lotModels] = await Promise.all([
    db.select({
      id: parkingSessionsTable.id, plateNumber: parkingSessionsTable.plateNumber, vehicleType: parkingSessionsTable.vehicleType,
      lotId: parkingSessionsTable.lotId, zone: parkingSessionsTable.zone, entryTime: parkingSessionsTable.entryTime,
      exitTime: parkingSessionsTable.exitTime, duration: parkingSessionsTable.duration, fee: parkingSessionsTable.fee,
      paymentMethod: parkingSessionsTable.paymentMethod, status: parkingSessionsTable.status, operatorId: parkingSessionsTable.operatorId,
    }).from(parkingSessionsTable).where(sessionWhere).orderBy(desc(parkingSessionsTable.entryTime)).limit(MAX_ROWS + 1),
    db.select({
      id: transactionsTable.id, sessionId: transactionsTable.sessionId, lotId: transactionsTable.lotId, amount: transactionsTable.amount,
      paymentMethod: transactionsTable.paymentMethod, status: transactionsTable.status, createdAt: transactionsTable.createdAt,
      refundedAt: transactionsTable.refundedAt, failureReason: transactionsTable.failureReason, providerPaymentId: transactionsTable.providerPaymentId,
      paymentOrderId: transactionsTable.paymentOrderId, operatorShiftId: transactionsTable.operatorShiftId, cashierName: usersTable.name,
    }).from(transactionsTable).innerJoin(parkingSessionsTable, eq(parkingSessionsTable.id, transactionsTable.sessionId))
      .leftJoin(cashierShiftsTable, eq(cashierShiftsTable.id, transactionsTable.operatorShiftId))
      .leftJoin(usersTable, eq(usersTable.id, cashierShiftsTable.operatorUserId))
      .where(sessionWhere).orderBy(desc(transactionsTable.createdAt)).limit(MAX_ROWS * 2),
    db.select({
      id: ticketsTable.id, ticketNumber: ticketsTable.ticketNumber, lotId: ticketsTable.lotId, plateNumber: ticketsTable.plateNumber,
      vehicleType: ticketsTable.vehicleType, customerId: ticketsTable.customerId, ownerName: ticketsTable.ownerName, ownerPhone: ticketsTable.ownerPhone,
      parkingUserType: ticketsTable.parkingUserType, apartmentCode: ticketsTable.apartmentCode, department: ticketsTable.department,
      cardNumber: ticketsTable.cardNumber, monthlyFee: ticketsTable.monthlyFee, startsAt: ticketsTable.startsAt, expiresAt: ticketsTable.expiresAt,
      membershipStatus: ticketsTable.membershipStatus, status: ticketsTable.status, paymentStatus: ticketsTable.paymentStatus,
    }).from(ticketsTable).where(and(inArray(ticketsTable.lotId, lotIds), eq(ticketsTable.ticketType, "monthly"))).limit(MAX_ROWS),
    db.select({
      id: parkingGatesTable.id, lotId: parkingGatesTable.lotId, name: parkingGatesTable.name, laneKey: parkingGatesTable.laneKey,
      gateType: parkingGatesTable.gateType, status: parkingGatesTable.status,
    }).from(parkingGatesTable).where(inArray(parkingGatesTable.lotId, lotIds)),
    db.select({ lotId: parkingLotModelsTable.lotId, modelCode: parkingLotModelsTable.modelCode, snapshot: parkingLotModelsTable.snapshot })
      .from(parkingLotModelsTable).where(inArray(parkingLotModelsTable.lotId, lotIds)),
  ]);

  // Lot type and lane type come from the Parking Model each lot was deployed with.
  const refIds = [...new Set(lotModels.flatMap((row) => {
    const attributes = (row.snapshot?.attributes ?? {}) as Record<string, unknown>;
    return [Number(attributes.laneModeId), Number(attributes.parkingLotTypeId)];
  }).filter((id) => Number.isSafeInteger(id) && id > 0))];
  // Parking Lot Types are reported by their Vietnamese name: "Khu dân cư", "Bệnh viện", "Trường học"…
  const lotTypeVi = new Map(PARKING_LOT_TYPES.map(([code, , nameVi]) => [code, shortLotTypeName(nameVi)]));
  const refNames = new Map(refIds.length ? (await db.select({ id: platformMasterRecordsTable.id, code: platformMasterRecordsTable.code, name: platformMasterRecordsTable.name, moduleKey: platformMasterRecordsTable.moduleKey })
    .from(platformMasterRecordsTable).where(inArray(platformMasterRecordsTable.id, refIds)))
    .map((row) => [row.id, row.moduleKey === "parking-lot-type" ? lotTypeVi.get(row.code) ?? row.name : row.name]) : []);
  const modelByLot = new Map(lotModels.map((row) => {
    const attributes = (row.snapshot?.attributes ?? {}) as Record<string, unknown>;
    return [row.lotId, {
      modelCode: row.modelCode,
      laneModeName: refNames.get(Number(attributes.laneModeId)) ?? null,
      lotTypeName: refNames.get(Number(attributes.parkingLotTypeId)) ?? null,
    }];
  }));
  for (const lot of lots) {
    const applied = modelByLot.get(lot.id);
    lot.modelCode = applied?.modelCode ?? null;
    lot.laneModeName = applied?.laneModeName ?? null;
    lot.lotTypeName = applied?.lotTypeName ?? null;
  }

  const truncated = sessions.length > MAX_ROWS;
  const scopedSessions: Array<(typeof sessions)[number] & { entryGateId?: number | null; exitGateId?: number | null }> = truncated ? sessions.slice(0, MAX_ROWS) : sessions;

  // Which lane (gate) each vehicle entered and left through: the ticket's gates, the exit authorization's gate,
  // or the gate of the lane camera that read the plate, in that order.
  const windowEnd = new Date(periodEnd.getTime() + 31 * 86_400_000);
  const [ticketGates, exitGates, cameraGates] = await Promise.all([
    db.select({ sessionId: ticketsTable.sessionId, entryGateId: ticketsTable.entryGateId, exitGateId: ticketsTable.exitGateId })
      .from(ticketsTable).where(and(inArray(ticketsTable.lotId, lotIds), sql`${ticketsTable.sessionId} IS NOT NULL`,
        gte(ticketsTable.entryTime, new Date(periodStart.getTime() - 86_400_000)), lte(ticketsTable.entryTime, new Date(periodEnd.getTime() + 86_400_000))))
      .limit(MAX_ROWS * 2),
    db.select({ sessionId: exitAuthorizationsTable.sessionId, gateId: exitAuthorizationsTable.gateId })
      .from(exitAuthorizationsTable).innerJoin(parkingSessionsTable, eq(parkingSessionsTable.id, exitAuthorizationsTable.sessionId))
      .where(sessionWhere).orderBy(exitAuthorizationsTable.createdAt).limit(MAX_ROWS * 2),
    db.select({ sessionId: lprLogsTable.sessionId, eventType: lprLogsTable.eventType, gateId: camerasTable.gateId, position: camerasTable.position })
      .from(lprLogsTable).innerJoin(camerasTable, eq(camerasTable.id, lprLogsTable.cameraId))
      .where(and(inArray(lprLogsTable.lotId, lotIds), sql`${lprLogsTable.sessionId} IS NOT NULL`, sql`${camerasTable.gateId} IS NOT NULL`,
        gte(lprLogsTable.processedAt, new Date(periodStart.getTime() - 86_400_000)), lte(lprLogsTable.processedAt, windowEnd)))
      .orderBy(lprLogsTable.processedAt).limit(MAX_ROWS * 2),
  ]);
  const entryGate = new Map<number, number>();
  const exitGate = new Map<number, number>();
  for (const row of cameraGates) {
    if (row.sessionId === null || row.gateId === null) continue;
    const isExit = row.eventType === "exit" || (row.eventType !== "entry" && row.position === "exit");
    if (isExit) exitGate.set(row.sessionId, row.gateId); else if (!entryGate.has(row.sessionId)) entryGate.set(row.sessionId, row.gateId);
  }
  for (const row of exitGates) exitGate.set(row.sessionId, row.gateId);
  for (const row of ticketGates) {
    if (row.sessionId === null) continue;
    if (row.entryGateId) entryGate.set(row.sessionId, row.entryGateId);
    if (row.exitGateId) exitGate.set(row.sessionId, row.exitGateId);
  }
  for (const session of scopedSessions) {
    session.entryGateId = entryGate.get(session.id) ?? null;
    session.exitGateId = exitGate.get(session.id) ?? null;
  }
  const operatorIds = [...new Set(scopedSessions.map((session) => session.operatorId).filter((id): id is number => id !== null))];
  const users = new Map<number, string>();
  for (let offset = 0; offset < operatorIds.length; offset += 5_000) {
    for (const user of await db.select({ id: usersTable.id, name: usersTable.name }).from(usersTable)
      .where(inArray(usersTable.id, operatorIds.slice(offset, offset + 5_000)))) users.set(user.id, user.name);
  }
  const payments = transactionRows.map((row) => ({ sessionId: row.sessionId, amount: row.amount, status: row.status }));
  const transactions: TransactionIn[] = transactionRows.map((row) => ({
    ...row, providerPaymentId: auth.role === "super_admin" ? row.providerPaymentId : null,
  }));
  const gateDims: GateDim[] = gates;
  const plates = [...new Set(scopedSessions.map((session) => session.plateNumber))];
  const vehicles: Array<{ plateNumber: string; customerId: number | null; brand: string | null; model: string | null; color: string | null }> = [];
  for (let offset = 0; offset < plates.length; offset += 5_000) {
    vehicles.push(...await db.select({
      plateNumber: vehiclesTable.plateNumber, customerId: vehiclesTable.customerId, brand: vehiclesTable.brand, model: vehiclesTable.model, color: vehiclesTable.color,
    }).from(vehiclesTable).where(inArray(vehiclesTable.plateNumber, plates.slice(offset, offset + 5_000))));
  }
  const model = buildParking360({
    lots, sessions: scopedSessions, payments, passes, vehicles, gates: gateDims, transactions, users, fromDay: scope.fromDay, toDay: scope.toDay, today: vnToday(),
  });
  return { model, options, truncated };
}

router.get("/analytics", async (req, res) => {
  const denied = await biAccess(req, false);
  if (denied) return res.status(req.auth ? 403 : 401).json({ error: denied });
  const scope = parseBiScope(req.query);
  if (!scope.ok) return res.status(scope.status).json({ error: scope.error });
  try {
    const { model, options, truncated } = await loadParking360(req, scope);
    return res.json({
      filters: { from: scope.fromDay, to: scope.toDay, partnerId: scope.partnerId, lotId: scope.lotId },
      options,
      truncated,
      months: model.months,
      totals: model.totals,
      trend: model.trend,
      lots: model.lots,
      cube: model.cube,
      heatmap: model.heatmap,
      vehicles: model.vehicles.slice(0, 200),
      vehicleCount: model.vehicles.length,
      // Owner names and phones never leave the server in the on-screen view.
      passes: model.passes.slice(0, 1_000).map(({ ownerName: _ownerName, ownerPhone: _ownerPhone, ...pass }) => pass),
      passCount: model.passes.length,
    });
  } catch (error) {
    req.log.error({ error }, "Parking 360 analytics failed");
    return res.status(500).json({ error: "Không tải được dữ liệu phân tích Parking 360." });
  }
});

router.get("/bi-download", async (req, res) => {
  const denied = await biAccess(req, true);
  if (denied) return res.status(req.auth ? 403 : 401).json({ error: denied });
  const scope = parseBiScope(req.query);
  if (!scope.ok) return res.status(scope.status).json({ error: scope.error });
  const auth = req.auth!;
  try {
    const [sensitiveGrant] = auth.role === "super_admin"
      ? await db.select({ ownerData: vehicleCardSensitiveAccessTable.ownerDataEnabled })
        .from(vehicleCardSensitiveAccessTable).where(eq(vehicleCardSensitiveAccessTable.userId, auth.userId)).limit(1)
      : [];
    const includeOwner = auth.role === "super_admin" && sensitiveGrant?.ownerData === true;
    const { model, options, truncated } = await loadParking360(req, scope);
    const scopeLabel = scope.lotId
      ? `Bãi: ${options.lots.find((lot) => lot.id === scope.lotId)?.name ?? scope.lotId}`
      : scope.partnerId
        ? `Đối tác: ${options.partners.find((partner) => partner.id === scope.partnerId)?.name ?? scope.partnerId}`
        : "Phạm vi: toàn bộ site được phép";
    const [actor] = await db.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, auth.userId)).limit(1);
    const { buffer, counts } = await buildParking360Workbook(model, {
      scopeLabel: truncated ? `${scopeLabel} (đã giới hạn ${MAX_ROWS.toLocaleString("vi-VN")} lượt gần nhất)` : scopeLabel,
      fromDay: scope.fromDay, toDay: scope.toDay, generatedAt: new Date(), generatedBy: actor?.name ?? auth.role, includeOwner,
    });
    const filterSummary = { kind: "bi", from: scope.fromDay, to: scope.toDay, partnerId: scope.partnerId, lotId: scope.lotId, role: auth.role, truncated };
    if (includeOwner && model.passes.length) {
      await db.insert(apiAuditLogsTable).values({
        actorUserId: auth.userId, action: "card_pass.owner_data_exported", resource: "parking360_export", resourceId: null,
        outcome: JSON.stringify({ filters: filterSummary, ticketCount: model.passes.length }), ipAddress: req.ip ?? null,
      });
    }
    await db.insert(parking360ExportLogsTable).values({ actorUserId: auth.userId, actorRole: auth.role, filters: filterSummary, sheetCounts: counts });
    const fileName = `ParkOS-Bao-cao-360_${scope.fromDay}_${scope.toDay}.xlsx`;
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Cache-Control", "no-store");
    return res.send(buffer);
  } catch (error) {
    req.log.error({ error }, "Parking 360 BI export failed");
    return res.status(500).json({ error: "Không tạo được tệp Excel báo cáo 360." });
  }
});

router.get("/download", async (req, res) => {
  const auth = req.auth;
  if (!auth) return res.status(401).json({ error: "Authentication required." });
  if (auth.role !== "super_admin") {
    const [access] = await db.select().from(parking360PortalAccessTable).where(eq(parking360PortalAccessTable.role, auth.role));
    if (!access?.canView || !access.canDownload) return res.status(403).json({ error: "Parking 360 export is not enabled for this portal." });
  }
  const start = typeof req.query.start === "string" ? new Date(req.query.start) : null;
  const end = typeof req.query.end === "string" ? new Date(req.query.end) : null;
  const requestedPartnerId = typeof req.query.partnerId === "string" ? Number(req.query.partnerId) : null;
  const requestedLotId = typeof req.query.lotId === "string" ? Number(req.query.lotId) : null;
  if (start && !Number.isFinite(start.getTime()) || end && !Number.isFinite(end.getTime()) || start && end && start > end) {
    return res.status(400).json({ error: "Invalid date range." });
  }
  if (requestedPartnerId !== null && (!Number.isSafeInteger(requestedPartnerId) || requestedPartnerId <= 0)
    || requestedLotId !== null && (!Number.isSafeInteger(requestedLotId) || requestedLotId <= 0)) {
    return res.status(400).json({ error: "Invalid partner or parking-lot filter." });
  }
  try {
    const [sensitiveGrant] = auth.role === "super_admin"
      ? await db.select({
        ownerData: vehicleCardSensitiveAccessTable.ownerDataEnabled,
        paymentData: vehicleCardSensitiveAccessTable.paymentDataEnabled,
      }).from(vehicleCardSensitiveAccessTable).where(eq(vehicleCardSensitiveAccessTable.userId, auth.userId)).limit(1)
      : [];
    const sensitiveAccess = auth.role === "super_admin"
      ? { ownerData: sensitiveGrant?.ownerData === true, paymentData: sensitiveGrant?.paymentData === true }
      : { ownerData: false, paymentData: false };
    // Preserve each existing owner record independently; never merge people by name or phone.
    if (auth.role === "super_admin") {
      await db.transaction(async (tx) => {
        await tx.execute(sql`
          INSERT INTO customers (customer_kind, name, phone, email, source_key)
          SELECT CASE WHEN NULLIF(BTRIM(owner_name), '') IS NOT NULL OR NULLIF(BTRIM(owner_phone), '') IS NOT NULL OR NULLIF(BTRIM(owner_email), '') IS NOT NULL
                      THEN 'identified' ELSE 'anonymous' END,
                 NULLIF(BTRIM(owner_name), ''), NULLIF(BTRIM(owner_phone), ''), NULLIF(BTRIM(owner_email), ''),
                 'vehicle:' || id::text
          FROM vehicles WHERE customer_id IS NULL
          ON CONFLICT (source_key) DO NOTHING
        `);
        await tx.execute(sql`
          UPDATE vehicles v SET customer_id = c.id
          FROM customers c WHERE v.customer_id IS NULL AND c.source_key = 'vehicle:' || v.id::text
        `);
        await tx.execute(sql`
          UPDATE tickets t SET customer_id = v.customer_id
          FROM vehicles v WHERE t.customer_id IS NULL AND t.plate_number = v.plate_number AND v.customer_id IS NOT NULL
        `);
        await tx.execute(sql`
          INSERT INTO customers (customer_kind, name, phone, source_key)
          SELECT CASE WHEN NULLIF(BTRIM(owner_name), '') IS NOT NULL OR NULLIF(BTRIM(owner_phone), '') IS NOT NULL
                      THEN 'identified' ELSE 'anonymous' END,
                 NULLIF(BTRIM(owner_name), ''), NULLIF(BTRIM(owner_phone), ''), 'ticket:' || id::text
          FROM tickets WHERE customer_id IS NULL
          ON CONFLICT (source_key) DO NOTHING
        `);
        await tx.execute(sql`
          UPDATE tickets t SET customer_id = c.id
          FROM customers c WHERE t.customer_id IS NULL AND c.source_key = 'ticket:' || t.id::text
        `);
      });
    }
    const [partners, lots, vehicles, tickets, pricing, sessions, payments, devices, anpr, logs, audit] = await Promise.all([
      db.select().from(partnersTable).limit(MAX_ROWS), db.select().from(parkingLotsTable).limit(MAX_ROWS),
      db.select().from(vehiclesTable).limit(MAX_ROWS), db.select().from(ticketsTable).limit(MAX_ROWS),
      db.select().from(pricingRulesTable).limit(MAX_ROWS), db.select().from(parkingSessionsTable).limit(MAX_ROWS),
      db.select().from(transactionsTable).limit(MAX_ROWS), db.select().from(devicesTable).limit(MAX_ROWS),
      db.select().from(lprLogsTable).limit(MAX_ROWS), db.select().from(systemLogsTable).limit(MAX_ROWS),
      db.select().from(apiAuditLogsTable).limit(MAX_ROWS),
    ]);
    const lotMap = new Map(lots.map((lot) => [lot.id, lot]));
    const visibleLots = new Set(lots.filter((lot) => auth.role === "super_admin"
      || auth.role === "partner_admin" && lot.partnerId === auth.partnerId
      || auth.role !== "partner_admin" && auth.role !== "super_admin" && auth.allowedLotIds.includes(lot.id))
      .filter((lot) => (requestedPartnerId === null || lot.partnerId === requestedPartnerId) && (requestedLotId === null || lot.id === requestedLotId))
      .map((lot) => lot.id));
    const partnerIds = new Set(lots.filter((lot) => visibleLots.has(lot.id)).map((lot) => lot.partnerId));
    const scoped = (rows: any[], lotKey = "lotId") => rows.filter((row) => {
      const timestamp = row.createdAt ?? row.entryTime ?? row.processedAt ?? row.lastOnline;
      return (row[lotKey] === undefined || visibleLots.has(row[lotKey]))
        && (!start || !timestamp || new Date(timestamp).getTime() >= start.getTime())
        && (!end || !timestamp || new Date(timestamp).getTime() <= end.getTime());
    });
    const visiblePartners = partners.filter((partner) => auth.role === "super_admin" || partnerIds.has(partner.id));
    const visibleSessions = scoped(sessions);
    const visiblePayments = scoped(payments);
    const visibleTickets = scoped(tickets);
    const sessionPlates = new Set(visibleSessions.map((session) => session.plateNumber));
    const visibleVehicles = auth.role === "super_admin" ? vehicles : vehicles.filter((vehicle) => sessionPlates.has(vehicle.plateNumber));
    const customerIds = [...new Set([
      ...visibleVehicles.map((vehicle) => vehicle.customerId),
      ...visibleTickets.map((ticket) => ticket.customerId),
    ].filter((id): id is number => id !== null))];
    const customers = customerIds.length
      ? await db.select().from(customersTable).where(inArray(customersTable.id, customerIds))
      : [];
    const safeCustomers = customers.map((customer) => ({
      id: customer.id, customerKind: customer.customerKind,
      ...(auth.role === "super_admin" && sensitiveAccess.ownerData
        ? { name: customer.name, phone: customer.phone, email: customer.email }
        : {}),
      createdAt: customer.createdAt,
    }));
    const sessionById = new Map(sessions.map((session) => [session.id, session]));
    const reconciledAt = new Date();
    const reconciliationRows = visiblePayments.map((payment) => {
      const session = sessionById.get(payment.sessionId);
      const lot = lotMap.get(payment.lotId);
      const expectedAmount = session?.fee == null ? null : Number(session.fee);
      const recordedAmount = Number(payment.amount);
      const consistent = !!session && session.lotId === payment.lotId && !!lot
        && lot.partnerId === payment.partnerId && expectedAmount !== null && expectedAmount === recordedAmount;
      return {
        transactionId: payment.id, sessionId: session?.id ?? null, lotId: payment.lotId, partnerId: payment.partnerId,
        expectedAmount: expectedAmount?.toFixed(2) ?? null, recordedAmount: recordedAmount.toFixed(2),
        differenceAmount: expectedAmount === null ? null : (recordedAmount - expectedAmount).toFixed(2),
        internalStatus: consistent ? "matched_internal_records" : "requires_review",
        externalStatus: "not_verified", evaluatedAt: reconciledAt,
      };
    });
    for (let offset = 0; offset < reconciliationRows.length; offset += 500) {
      const batch = reconciliationRows.slice(offset, offset + 500);
      if (batch.length) await db.insert(paymentReconciliationsTable).values(batch).onConflictDoUpdate({
        target: paymentReconciliationsTable.transactionId,
        set: {
          sessionId: sql`excluded.session_id`, lotId: sql`excluded.lot_id`, partnerId: sql`excluded.partner_id`,
          expectedAmount: sql`excluded.expected_amount`, recordedAmount: sql`excluded.recorded_amount`,
          differenceAmount: sql`excluded.difference_amount`, internalStatus: sql`excluded.internal_status`,
          externalStatus: "not_verified", evaluatedAt: reconciledAt,
        },
      });
    }
    const snapshotId = randomUUID();
    const snapshotAt = new Date();
    const activeSessions = sessions.filter((session) => visibleLots.has(session.lotId) && session.status === "active");
    const capacityRows = lots.filter((lot) => visibleLots.has(lot.id)).flatMap((lot) => {
      const counts = {
        car: activeSessions.filter((session) => session.lotId === lot.id && session.vehicleType === "car").length,
        motorbike: activeSessions.filter((session) => session.lotId === lot.id && session.vehicleType === "motorbike").length,
        truck: activeSessions.filter((session) => session.lotId === lot.id && session.vehicleType === "truck").length,
      };
      return ([
        { vehicleType: "car", capacity: lot.carCapacity, occupied: counts.car },
        { vehicleType: "motorbike", capacity: lot.motorbikeCapacity, occupied: counts.motorbike },
        { vehicleType: "truck", capacity: null, occupied: counts.truck },
      ] as const).map(({ vehicleType, capacity, occupied }) => ({
        snapshotId, snapshotAt, lotId: lot.id, partnerId: lot.partnerId, vehicleType, capacity, occupied,
        available: capacity === null ? null : Math.max(0, capacity - occupied),
        utilizationPercent: capacity === null || capacity === 0 ? null : ((occupied / capacity) * 100).toFixed(2),
        unit: "vehicles",
      }));
    });
    if (capacityRows.length) await db.insert(capacitySnapshotsTable).values(capacityRows);
    const snapshotFilters = visibleLots.size ? [inArray(capacitySnapshotsTable.lotId, [...visibleLots])] : [];
    if (start) snapshotFilters.push(gte(capacitySnapshotsTable.snapshotAt, start));
    if (end) snapshotFilters.push(lte(capacitySnapshotsTable.snapshotAt, end));
    const savedSnapshots = snapshotFilters.length
      ? await db.select().from(capacitySnapshotsTable).where(and(...snapshotFilters)).limit(MAX_ROWS)
      : [];
    const safeDevices = scoped(devices).map((device) => auth.role === "super_admin" ? device : ({
      id: device.id, deviceId: device.deviceId, name: device.name, type: device.type, lotId: device.lotId,
      vendor: device.vendor, model: device.model, laneCode: device.laneCode, laneDirection: device.laneDirection,
      status: device.status, lastOnline: device.lastOnline,
    }));
    const safeVehicles = visibleVehicles.map((vehicle) => ({
      id: vehicle.id, customerId: vehicle.customerId, plateNumber: vehicle.plateNumber, vehicleType: vehicle.vehicleType, brand: vehicle.brand,
      model: vehicle.model, color: vehicle.color, createdAt: vehicle.createdAt,
      ...(auth.role === "super_admin" && sensitiveAccess.ownerData
        ? { ownerName: vehicle.ownerName, ownerPhone: vehicle.ownerPhone, ownerEmail: vehicle.ownerEmail }
        : {}),
    }));
    const safeTickets = visibleTickets.map((ticket) => ({
      id: ticket.id, customerId: ticket.customerId, ticketNumber: ticket.ticketNumber, lotId: ticket.lotId, partnerId: ticket.partnerId,
      plateNumber: ticket.plateNumber, vehicleType: ticket.vehicleType, ticketType: ticket.ticketType,
      entryTime: ticket.entryTime, exitTime: ticket.exitTime, durationMinutes: ticket.durationMinutes,
      ...(auth.role !== "super_admin" || sensitiveAccess.paymentData
        ? { feeAmount: ticket.feeAmount, paymentMethod: ticket.paymentMethod, paymentStatus: ticket.paymentStatus }
        : {}),
      status: ticket.status,
      ...(auth.role === "super_admin" && sensitiveAccess.ownerData
        ? { ownerName: ticket.ownerName, ownerPhone: ticket.ownerPhone }
        : {}),
    }));
    const safePayments = visiblePayments.map((payment) => ({
      id: payment.id, sessionId: payment.sessionId, lotId: payment.lotId, partnerId: payment.partnerId,
      amount: payment.amount, paymentMethod: payment.paymentMethod, status: payment.status, createdAt: payment.createdAt,
      ...(auth.role === "super_admin" ? { providerPaymentId: payment.providerPaymentId, refundedAt: payment.refundedAt } : {}),
    }));
    const safeAnpr = scoped(anpr).map((event) => ({
      id: event.id, cameraId: event.cameraId, lotId: event.lotId, plateNumber: event.plateNumber,
      confidence: event.confidence, eventType: event.eventType, sessionId: event.sessionId, processedAt: event.processedAt,
    }));
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "ParkOS";
    workbook.created = new Date();
    const sheetData: Array<[string, string, any[]]> = [
      ["01 Partners", "Partner directory", visiblePartners.map(({ phone, email, taxCode, ...row }) => auth.role === "super_admin" ? ({ ...row, phone, email, taxCode }) : row)],
      ["02 Parking Lots", "Parking lot configuration", lots.filter((lot) => visibleLots.has(lot.id))],
      ["03 Vehicles", "Registered vehicles", safeVehicles],
      ["04 Customers", "Customer IDs link vehicles and tickets; unidentified guests are kept anonymous.", safeCustomers],
      ["05 Tickets", "Parking tickets", safeTickets],
      ["06 Pricing Plans", "Pricing rules", pricing.filter((row: any) => !row.lotId || visibleLots.has(row.lotId))],
      ["07 Parking Sessions", "One row per parking session", visibleSessions],
      ["08 Transaction Events", "Audit events", auth.role === "super_admin" ? audit.map((row) => ({ id: row.id, actorUserId: row.actorUserId, action: row.action, resource: row.resource, outcome: row.outcome, createdAt: row.createdAt })) : []],
      ["09 Payments", "One row per payment transaction", safePayments],
      ["10 Reconciliation", "Internal payment/session/lot/partner consistency only; no bank or provider settlement verification. Amounts are VND.", reconciliationRows],
      ["11 Lanes & Devices", "Device inventory; credentials are excluded", safeDevices],
      ["12 ANPR Events", "License-plate recognition events (image URLs excluded)", safeAnpr],
      ["13 Capacity Snapshots", "One row per lot and vehicle type at export time. Capacity and occupancy are vehicles; truck capacity is unconfigured.", savedSnapshots.map((row) => ({
        id: row.id, snapshotId: row.snapshotId, snapshotAt: row.snapshotAt, lotId: row.lotId,
        partnerId: row.partnerId, vehicleType: row.vehicleType, capacityVehicles: row.capacity,
        occupiedVehicles: row.occupied, availableVehicles: row.available,
        utilizationPercent: row.utilizationPercent, unit: row.unit,
      }))],
      ["14 Exceptions & Audit", "System audit log; free-form details omitted", auth.role === "super_admin" ? logs.map(({ id, userId, action, module, entityType, entityId, level, createdAt }) => ({ id, userId, action, module, entityType, entityId, level, createdAt })) : []],
      ["15 Parking 360 Summary", "Aggregate counts for this export scope", [
        { Metric: "Partners", Value: visiblePartners.length }, { Metric: "Parking lots", Value: visibleLots.size },
        { Metric: "Sessions", Value: visibleSessions.length }, { Metric: "Completed sessions", Value: visibleSessions.filter((s) => s.status === "completed").length },
        { Metric: "Payments", Value: visiblePayments.length }, { Metric: "Succeeded payment amount VND", Value: visiblePayments.filter((p) => p.status === "succeeded").reduce((sum, p) => sum + Number(p.amount || 0), 0) },
        { Metric: "Internal payment reconciliations", Value: reconciliationRows.length },
        { Metric: "Capacity snapshot rows", Value: savedSnapshots.length },
      ]],
      ["16 Data Dictionary", "Field explanations and source availability", [
        { Sheet: "04 Customers", Note: "customers.id is the canonical key; vehicles.customer_id and tickets.customer_id are foreign keys. Legacy owner records are preserved per source row and never merged by matching names or phones. Anonymous means no owner identity was recorded." },
        { Sheet: "10 Reconciliation", Note: "One row per transaction_id. Expected amount is the linked parking session fee; recorded amount is the transaction amount. matched_internal_records means session, lot, partner, and amount agree. externalStatus=not_verified because no bank/provider statement is matched. Currency: VND." },
        { Sheet: "13 Capacity Snapshots", Note: "Persisted when this export is generated. Occupancy counts active parking_sessions at capture time. Car/motorbike capacities use configured lot values; truck capacity is blank because it is not configured. Utilization is blank when capacity is zero/unknown. Unit: vehicles." },
        { Sheet: "07 Parking Sessions", Note: "Duration and exit time are blank for active sessions; these are not final values." },
        { Sheet: "All timestamps", Note: "Source timestamps are exported without inventing or aggregating missing records." },
         { Sheet: "03 Vehicles / 05 Tickets", Note: "customerId references 04 Customers. Owner fields are included only when the Super Admin account has owner-data access." },
        { Sheet: "All detail sheets", Note: `At most ${MAX_ROWS.toLocaleString("en-US")} source rows per sheet are loaded per export.` },
      ]],
    ];
    const counts: Record<string, number> = {};
    for (const [name, note, rows] of sheetData) {
      const sheet = workbook.addWorksheet(name.slice(0, 31));
      const values = rows as Record<string, unknown>[];
      const columns = values.length ? [...new Set(values.flatMap((row) => Object.keys(row)))] : ["Note"];
      sheet.addRow(columns);
      if (!values.length) sheet.addRow([note]);
      for (const row of values) sheet.addRow(columns.map((column) => row[column] ?? null));
      sheet.views = [{ state: "frozen", ySplit: 1 }];
      sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
      sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF174B45" } };
      sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: Math.max(columns.length, 1) } };
      counts[name] = values.length;
    }
    const filterSummary = {
      start: start?.toISOString() ?? null, end: end?.toISOString() ?? null,
      partnerId: requestedPartnerId, lotId: requestedLotId, role: auth.role,
    };
    const buffer = await workbook.xlsx.writeBuffer();
    const viewAuditRows = [
      ...(auth.role === "super_admin" && sensitiveAccess.ownerData && (safeVehicles.length || safeTickets.length || safeCustomers.length)
        ? [{
          actorUserId: auth.userId, action: "card_pass.owner_data_exported", resource: "parking360_export", resourceId: null,
          outcome: JSON.stringify({
            filters: filterSummary, vehicleCount: safeVehicles.length,
            ticketCount: safeTickets.length, customerCount: safeCustomers.length,
          }),
          ipAddress: req.ip ?? null,
        }]
        : []),
      ...(auth.role === "super_admin" && sensitiveAccess.paymentData && safeTickets.length
        ? [{
          actorUserId: auth.userId, action: "card_pass.payment_data_exported", resource: "parking360_export", resourceId: null,
          outcome: JSON.stringify({ filters: filterSummary, ticketCount: safeTickets.length }),
          ipAddress: req.ip ?? null,
        }]
        : []),
    ];
    if (viewAuditRows.length) await db.insert(apiAuditLogsTable).values(viewAuditRows);
    await db.insert(parking360ExportLogsTable).values({ actorUserId: auth.userId, actorRole: auth.role, filters: filterSummary, sheetCounts: counts });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="ParkOS-Parking-360.xlsx"');
    res.setHeader("Cache-Control", "no-store");
    return res.send(Buffer.from(buffer));
  } catch (error) {
    req.log.error({ error }, "Parking 360 export failed");
    return res.status(500).json({ error: "Could not generate the Parking 360 workbook." });
  }
});

export default router;
