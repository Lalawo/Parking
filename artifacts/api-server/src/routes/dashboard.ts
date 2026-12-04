import { Router } from "express";
import {
  db,
  partnersTable,
  parkingLotsTable,
  staffTable,
  parkingSessionsTable,
  transactionsTable,
  devicesTable,
  localSyncReceiptsTable,
  lprLogsTable,
} from "@workspace/db";
import { and, avg, count, desc, eq, gte, inArray, lt, sql, sum, type SQL } from "drizzle-orm";
const router = Router();
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const LOT_STATUSES = ["active", "inactive", "maintenance", "pending", "rejected"] as const;

function vietnamDate(date: Date) {
  return new Date(date.getTime() + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
}

function vietnamDayStart(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const utcDay = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(utcDay.getTime()) || utcDay.toISOString().slice(0, 10) !== value) return null;
  return new Date(utcDay.getTime() - VIETNAM_OFFSET_MS);
}

function dayAfter(date: Date) {
  return new Date(date.getTime() + 24 * 60 * 60 * 1000);
}

async function numericCount(query: any) {
  const [row] = await query;
  return Number(row?.total ?? 0);
}

router.get("/super-admin", async (req, res) => {
  try {
    const observedAt = new Date();
    const province = typeof req.query.province === "string" ? req.query.province.trim() : "";
    const siteType = typeof req.query.siteType === "string" ? req.query.siteType.trim() : "";
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const rawPartnerId = typeof req.query.partnerId === "string" ? req.query.partnerId : "";
    const rawLotId = typeof req.query.lotId === "string" ? req.query.lotId : "";
    const from = typeof req.query.from === "string" ? req.query.from : vietnamDate(observedAt);
    const to = typeof req.query.to === "string" ? req.query.to : vietnamDate(observedAt);

    if ((req.query.from !== undefined && typeof req.query.from !== "string")
      || (req.query.to !== undefined && typeof req.query.to !== "string")) {
      res.status(400).json({ error: "Provide one valid date value for from and to." });
      return;
    }
    if (req.query.province !== undefined && !province) {
      res.status(400).json({ error: "Province cannot be empty." });
      return;
    }
    if (req.query.siteType !== undefined && !siteType) {
      res.status(400).json({ error: "Site type cannot be empty." });
      return;
    }
    if (req.query.status !== undefined && !LOT_STATUSES.includes(status as typeof LOT_STATUSES[number])) {
      res.status(400).json({ error: "Invalid parking lot status." });
      return;
    }
    let partnerId: number | undefined;
    if (req.query.partnerId !== undefined) {
      if (!/^[1-9]\d*$/.test(rawPartnerId) || !Number.isSafeInteger(Number(rawPartnerId))) {
        res.status(400).json({ error: "A valid partner is required." });
        return;
      }
      partnerId = Number(rawPartnerId);
    }
    let lotId: number | undefined;
    if (req.query.lotId !== undefined) {
      if (!/^[1-9]\d*$/.test(rawLotId) || !Number.isSafeInteger(Number(rawLotId))) {
        res.status(400).json({ error: "A valid parking lot is required." });
        return;
      }
      lotId = Number(rawLotId);
    }

    const windowStart = vietnamDayStart(from);
    const requestedEndStart = vietnamDayStart(to);
    if (!windowStart || !requestedEndStart || requestedEndStart < windowStart) {
      res.status(400).json({ error: "Provide a valid date range with from on or before to (YYYY-MM-DD)." });
      return;
    }
    const requestedWindowEnd = dayAfter(requestedEndStart);
    const windowEnd = requestedWindowEnd > observedAt ? observedAt : requestedWindowEnd;
    const thisMonthStart = vietnamDayStart(`${vietnamDate(observedAt).slice(0, 7)}-01`)!;

    const lotFilters: SQL[] = [];
    if (province) lotFilters.push(eq(parkingLotsTable.city, province));
    if (siteType) lotFilters.push(eq(parkingLotsTable.siteType, siteType));
    if (partnerId !== undefined) lotFilters.push(eq(parkingLotsTable.partnerId, partnerId));
    if (lotId !== undefined) lotFilters.push(eq(parkingLotsTable.id, lotId));
    if (status) lotFilters.push(eq(parkingLotsTable.status, status as typeof LOT_STATUSES[number]));

    const dashboard = await db.transaction(async (tx) => {
    const matchedLots = await tx.select().from(parkingLotsTable)
      .where(lotFilters.length ? and(...lotFilters) : undefined);
    const lotIds = matchedLots.map((lot) => lot.id);
    const activeLots = matchedLots.filter((lot) => lot.status === "active");
    const pendingLots = matchedLots.filter((lot) => lot.status === "pending");

    let partnerFilterIds: number[] | undefined;
    if (province || siteType || status || lotId !== undefined) {
      partnerFilterIds = [...new Set(matchedLots.map((lot) => lot.partnerId))];
    } else if (partnerId !== undefined) {
      partnerFilterIds = [partnerId];
    }
    const selectedPartners = partnerFilterIds && partnerFilterIds.length === 0
      ? []
      : await tx.select().from(partnersTable)
        .where(partnerFilterIds ? inArray(partnersTable.id, partnerFilterIds) : undefined);
    const activePartners = selectedPartners.filter((partner) => partner.status === "active");
    const pendingPartners = selectedPartners.filter((partner) => partner.status === "pending");

    let totalStaff = 0;
    let activeSessions = 0;
    let vehiclesInWindow = 0;
    let revenueInWindow = 0;
    let revenueThisMonth = 0;
    let recentSessions: Array<Record<string, unknown>> = [];

    let deviceStatusCounts = new Map<string, number>();
    let syncStatusCounts = new Map<string, number>();
    let latestSyncReceivedAt: string | null = null;
    let anprHealth = { total: 0, averageConfidence: 0 };
    let lotRevenue = new Map<number, number>();
    let lotOccupancy = new Map<number, number>();

    if (lotIds.length) {
      totalStaff = await numericCount(tx.select({ total: count() }).from(staffTable)
        .where(inArray(staffTable.lotId, lotIds)));
      activeSessions = await numericCount(tx.select({ total: count() }).from(parkingSessionsTable)
        .where(and(inArray(parkingSessionsTable.lotId, lotIds), eq(parkingSessionsTable.status, "active"))));
      vehiclesInWindow = await numericCount(tx.select({ total: count() }).from(parkingSessionsTable)
        .where(and(inArray(parkingSessionsTable.lotId, lotIds), gte(parkingSessionsTable.entryTime, windowStart), lt(parkingSessionsTable.entryTime, windowEnd))));
      const [periodRevenue] = await tx.select({ total: sum(transactionsTable.amount) }).from(transactionsTable)
        .where(and(inArray(transactionsTable.lotId, lotIds), eq(transactionsTable.status, "succeeded"),
          gte(transactionsTable.createdAt, windowStart), lt(transactionsTable.createdAt, windowEnd)));
      revenueInWindow = Number(periodRevenue?.total ?? 0);
      const [monthRevenue] = await tx.select({ total: sum(transactionsTable.amount) }).from(transactionsTable)
        .where(and(inArray(transactionsTable.lotId, lotIds), eq(transactionsTable.status, "succeeded"),
          gte(transactionsTable.createdAt, thisMonthStart), lt(transactionsTable.createdAt, observedAt)));
      revenueThisMonth = Number(monthRevenue?.total ?? 0);
      recentSessions = (await tx.select().from(parkingSessionsTable)
        .where(and(inArray(parkingSessionsTable.lotId, lotIds), gte(parkingSessionsTable.entryTime, windowStart), lt(parkingSessionsTable.entryTime, windowEnd)))
        .orderBy(desc(parkingSessionsTable.entryTime)).limit(5))
        .map((session) => ({ ...session, businessType: "transient" as const }));
      const occupancyRows = await tx.select({ lotId: parkingSessionsTable.lotId, total: count() }).from(parkingSessionsTable)
        .where(and(inArray(parkingSessionsTable.lotId, lotIds), eq(parkingSessionsTable.status, "active")))
        .groupBy(parkingSessionsTable.lotId);
      lotOccupancy = new Map(occupancyRows.map((row) => [row.lotId, Number(row.total)]));
      const revenueRows = await tx.select({ lotId: transactionsTable.lotId, total: sum(transactionsTable.amount) }).from(transactionsTable)
        .where(and(inArray(transactionsTable.lotId, lotIds), eq(transactionsTable.status, "succeeded"),
          gte(transactionsTable.createdAt, windowStart), lt(transactionsTable.createdAt, windowEnd)))
        .groupBy(transactionsTable.lotId);

      const deviceStatusRows = await tx.select({
        status: devicesTable.status,
        total: count(),
      }).from(devicesTable)
        .where(inArray(devicesTable.lotId, lotIds))
        .groupBy(devicesTable.status);
      lotRevenue = new Map(revenueRows.map((row) => [row.lotId, Number(row.total ?? 0)]));
      deviceStatusCounts = new Map(deviceStatusRows.map((row) => [row.status, Number(row.total)]));
      const syncStatusRows = await tx.select({
        status: localSyncReceiptsTable.status,
        total: count(),
        latestReceivedAt: sql<string | null>`to_char(
          MAX(${localSyncReceiptsTable.receivedAt}) AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
        )`,
      })
        .from(localSyncReceiptsTable)
        .where(and(inArray(localSyncReceiptsTable.lotId, lotIds),
          gte(localSyncReceiptsTable.receivedAt, windowStart), lt(localSyncReceiptsTable.receivedAt, windowEnd)))
        .groupBy(localSyncReceiptsTable.status);
      syncStatusCounts = new Map(syncStatusRows.map((row) => [row.status, Number(row.total)]));
      latestSyncReceivedAt = syncStatusRows.reduce<string | null>((latest, row) =>
        row.latestReceivedAt && (!latest || row.latestReceivedAt > latest) ? row.latestReceivedAt : latest, null);
      const [anprRow] = await tx.select({
        total: count(),
        averageConfidence: avg(lprLogsTable.confidence),
      }).from(lprLogsTable)
        .where(and(inArray(lprLogsTable.lotId, lotIds),
          gte(lprLogsTable.processedAt, windowStart), lt(lprLogsTable.processedAt, windowEnd)));
      anprHealth = {
        total: Number(anprRow?.total ?? 0),
        averageConfidence: Number(anprRow?.averageConfidence ?? 0),
      };
    }

    const deviceHealth = {
      total: [...deviceStatusCounts.values()].reduce((total, value) => total + value, 0),
      online: deviceStatusCounts.get("online") ?? 0,
      offline: deviceStatusCounts.get("offline") ?? 0,
      error: deviceStatusCounts.get("error") ?? 0,
      maintenance: deviceStatusCounts.get("maintenance") ?? 0,
    };
    const syncHealth = {
      total: [...syncStatusCounts.values()].reduce((total, value) => total + value, 0),
      accepted: syncStatusCounts.get("accepted") ?? 0,
      duplicate: syncStatusCounts.get("duplicate") ?? 0,
      conflict: syncStatusCounts.get("conflict") ?? 0,
      latestReceivedAt: latestSyncReceivedAt,
    };
    const topParkingLots = activeLots
      .map((lot) => {
        const vehiclesInside = lotOccupancy.get(lot.id) ?? 0;
        return {
          ...lot,
          partnerName: selectedPartners.find((partner) => partner.id === lot.partnerId)?.companyName ?? "",
          vehiclesInside,
          occupancyRate: lot.capacity > 0 ? Math.round((vehiclesInside / lot.capacity) * 100) : 0,
          revenueToday: lotRevenue.get(lot.id) ?? 0,
        };
      })
      .sort((a, b) => b.revenueToday - a.revenueToday)
      .slice(0, 5);

    return {
      totalPartners: activePartners.length,
      pendingPartners: pendingPartners.length,
      totalParkingLots: activeLots.length,
      pendingLots: pendingLots.length,
      matchedParkingLots: matchedLots.length,
      totalStaff,
      vehiclesToday: vehiclesInWindow,
      activeSessions,
      revenueToday: revenueInWindow,
      revenueThisMonth,
      windowStart: windowStart.toISOString(),
      windowEnd: windowEnd.toISOString(),
      observedAt: observedAt.toISOString(),
      deviceHealth,
      anprHealth,
      syncHealth,
      recentSessions: recentSessions.map((session) => ({ ...session, fee: session.fee == null ? null : Number(session.fee) })),
      topParkingLots,
    };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
    res.json(dashboard);
  } catch (err) {
    req.log.error({ err }, "superAdminDashboard error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/partner", async (req, res) => {
  if (req.auth?.role !== "partner_admin" || !req.auth.partnerId) {
    res.status(403).json({ error: "Chỉ tài khoản đối tác có phạm vi hợp lệ được xem dashboard." });
    return;
  }
  try {
    const observedAt = new Date();
    const todayStart = vietnamDayStart(vietnamDate(observedAt))!;
    const monthStart = vietnamDayStart(`${vietnamDate(observedAt).slice(0, 7)}-01`)!;
    const lots = await db.select().from(parkingLotsTable)
      .where(eq(parkingLotsTable.partnerId, req.auth.partnerId))
      .orderBy(parkingLotsTable.name);
    const [partner] = await db.select({ companyName: partnersTable.companyName }).from(partnersTable)
      .where(eq(partnersTable.id, req.auth.partnerId)).limit(1);
    const lotIds = lots.map((lot) => lot.id);
    const [staffCount] = await db.select({ count: count() }).from(staffTable)
      .where(eq(staffTable.partnerId, req.auth.partnerId));
    const sessions = lotIds.length
      ? await db.select().from(parkingSessionsTable).where(inArray(parkingSessionsTable.lotId, lotIds))
      : [];
    const todaySessions = sessions.filter((session) => session.entryTime >= todayStart && session.entryTime <= observedAt);
    const activeSessions = sessions.filter((session) => session.status === "active");
    const transactions = await db.select({
      lotId: transactionsTable.lotId,
      amount: transactionsTable.amount,
      createdAt: transactionsTable.createdAt,
    }).from(transactionsTable).where(and(
      eq(transactionsTable.partnerId, req.auth.partnerId),
      eq(transactionsTable.status, "succeeded"),
      gte(transactionsTable.createdAt, monthStart),
      lt(transactionsTable.createdAt, dayAfter(observedAt)),
    ));
    const revenueToday = transactions
      .filter((transaction) => transaction.createdAt >= todayStart && transaction.createdAt <= observedAt)
      .reduce((total, transaction) => total + Number(transaction.amount), 0);
    const revenueThisMonth = transactions.reduce((total, transaction) => total + Number(transaction.amount), 0);
    const activeByLot = new Map<number, number>();
    for (const session of activeSessions) activeByLot.set(session.lotId, (activeByLot.get(session.lotId) ?? 0) + 1);
    const revenueByLot = new Map<number, number>();
    for (const transaction of transactions) {
      if (transaction.createdAt < todayStart || transaction.createdAt > observedAt) continue;
      revenueByLot.set(transaction.lotId, (revenueByLot.get(transaction.lotId) ?? 0) + Number(transaction.amount));
    }
    const lotsWithData = lots.map((lot) => {
      const vehiclesInside = activeByLot.get(lot.id) ?? 0;
      return {
        ...lot,
        partnerName: partner?.companyName ?? "",
        vehiclesInside,
        occupancyRate: lot.capacity > 0 ? Math.round((vehiclesInside / lot.capacity) * 100) : 0,
        revenueToday: revenueByLot.get(lot.id) ?? 0,
        latitude: lot.latitude ? Number(lot.latitude) : null,
        longitude: lot.longitude ? Number(lot.longitude) : null,
      };
    });

    res.json({
      totalParkingLots: lots.length,
      totalStaff: staffCount?.count ?? 0,
      vehiclesToday: todaySessions.length,
      activeSessions: activeSessions.length,
      revenueToday,
      revenueThisMonth,
      occupancyRate: lots.reduce((total, lot) => total + lot.capacity, 0) > 0
        ? Math.round(activeSessions.length / lots.reduce((total, lot) => total + lot.capacity, 0) * 100)
        : 0,
      parkingLots: lotsWithData,
    });
  } catch (err) {
    req.log.error({ err }, "partnerDashboard error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/parking-lot/:lotId", async (req, res) => {
  try {
    const rawLotId = Array.isArray(req.params.lotId) ? req.params.lotId[0] : req.params.lotId;
    const lotId = Number.parseInt(rawLotId, 10);
    if (!Number.isInteger(lotId) || lotId < 1) {
      res.status(400).json({ error: "A valid parking lot is required." });
      return;
    }

    const auth = req.auth;
    if (!auth || (auth.role !== "super_admin" && auth.role !== "lot_admin")) {
      res.status(403).json({ error: "Only site administrators can view this dashboard." });
      return;
    }
    if (auth.role === "lot_admin" && auth.parkingLotId !== lotId) {
      res.status(403).json({ error: "Parking lot scope violation." });
      return;
    }

    const [lot] = await db.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId));
    if (!lot) {
      res.status(404).json({ error: "Parking lot not found." });
      return;
    }

    const observedAt = new Date();
    const windowStart = vietnamDayStart(vietnamDate(observedAt))!;
    const dayWindow = and(gte(parkingSessionsTable.entryTime, windowStart), lt(parkingSessionsTable.entryTime, observedAt));
    const exitDayWindow = and(gte(parkingSessionsTable.exitTime, windowStart), lt(parkingSessionsTable.exitTime, observedAt));
    const transactionDayWindow = and(gte(transactionsTable.createdAt, windowStart), lt(transactionsTable.createdAt, observedAt));

    const activeSessions = await db.select().from(parkingSessionsTable)
      .where(and(eq(parkingSessionsTable.lotId, lotId), eq(parkingSessionsTable.status, "active")));
    const [entryStats] = await db.select({ total: count() }).from(parkingSessionsTable)
      .where(and(eq(parkingSessionsTable.lotId, lotId), dayWindow));
    const [exitStats] = await db.select({ total: count() }).from(parkingSessionsTable)
      .where(and(eq(parkingSessionsTable.lotId, lotId), eq(parkingSessionsTable.status, "completed"), exitDayWindow));
    const [revenueStats] = await db.select({ total: sum(transactionsTable.amount) }).from(transactionsTable)
      .where(and(eq(transactionsTable.lotId, lotId), eq(transactionsTable.status, "succeeded"), transactionDayWindow));
    const recentTx = await db.select({
      transaction: transactionsTable,
      plateNumber: parkingSessionsTable.plateNumber,
    }).from(transactionsTable)
      .leftJoin(parkingSessionsTable, eq(transactionsTable.sessionId, parkingSessionsTable.id))
      .where(eq(transactionsTable.lotId, lotId))
      .orderBy(desc(transactionsTable.createdAt))
      .limit(10);

    const vehiclesInside = activeSessions.length;
    const availableSlots = Math.max(lot.capacity - vehiclesInside, 0);
    const occupancyRate = lot.capacity > 0 ? Math.round((vehiclesInside / lot.capacity) * 100) : 0;
    const sessionsWithLot = activeSessions.map((session) => ({
      ...session, businessType: "transient" as const, lotName: lot.name, fee: session.fee == null ? null : Number(session.fee),
    }));
    const txWithDetails = recentTx.map((transaction) => ({
      ...transaction.transaction,
      amount: Number(transaction.transaction.amount),
      plateNumber: transaction.plateNumber ?? "—",
      lotName: lot.name,
    }));

    res.json({
      totalCapacity: lot.capacity,
      vehiclesInside,
      availableSlots,
      entryToday: entryStats?.total ?? 0,
      exitToday: exitStats?.total ?? 0,
      revenueToday: Number(revenueStats?.total ?? 0),
      occupancyRate,
      windowStart: windowStart.toISOString(),
      observedAt: observedAt.toISOString(),
      activeSessions: sessionsWithLot,
      recentTransactions: txWithDetails,
    });
  } catch (err) {
    req.log.error({ err }, "lotDashboard error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
