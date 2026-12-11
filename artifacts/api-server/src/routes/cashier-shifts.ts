import { Router, type Request } from "express";
import { and, asc, count, desc, eq, gte, ilike, inArray, lt, sql } from "drizzle-orm";
import { db, cashierShiftsTable, transactionsTable, apiAuditLogsTable, usersTable } from "@workspace/db";
import { ExportCashierShiftSummaryQueryParams, GetCashierShiftCashierOptionsResponse } from "@workspace/api-zod";

const router = Router();
const moneyInput = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 9_999_999_999;

function serializeShift(shift: typeof cashierShiftsTable.$inferSelect) {
  return {
    ...shift,
    openingCash: Number(shift.openingCash),
    expectedCash: shift.expectedCash === null ? null : Number(shift.expectedCash),
    countedCash: shift.countedCash === null ? null : Number(shift.countedCash),
    cashDifference: shift.cashDifference === null ? null : Number(shift.cashDifference),
    openedAt: shift.openedAt.toISOString(),
    closedAt: shift.closedAt?.toISOString() ?? null,
    createdAt: shift.createdAt.toISOString(),
    updatedAt: shift.updatedAt.toISOString(),
  };
}

function staffLot(req: Request): number | null {
  const auth = req.auth;
  if (!auth || auth.role !== "staff" || !auth.parkingLotId || !auth.allowedLotIds.includes(auth.parkingLotId)) return null;
  return auth.parkingLotId;
}

function lotAdminLot(req: Request): number | null {
  const auth = req.auth;
  if (!auth || auth.role !== "lot_admin" || !auth.parkingLotId || !auth.allowedLotIds.includes(auth.parkingLotId)) return null;
  return auth.parkingLotId;
}

async function listLotCashiers(lotId: number) {
  return db.selectDistinct({ id: usersTable.id, name: usersTable.name })
    .from(cashierShiftsTable)
    .innerJoin(usersTable, eq(usersTable.id, cashierShiftsTable.operatorUserId))
    .where(eq(cashierShiftsTable.lotId, lotId))
    .orderBy(asc(usersTable.name));
}

function parseVietnamDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (calendarDate.toISOString().slice(0, 10) !== value) return null;
  return new Date(`${value}T00:00:00+07:00`);
}

function nextVietnamDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  const nextDate = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  return new Date(`${nextDate}T00:00:00+07:00`);
}

function csvCell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  if (typeof value === "string" && /^\s*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

async function summarizeLotQr(shift: typeof cashierShiftsTable.$inferSelect) {
  const conditions = [
    eq(transactionsTable.lotId, shift.lotId),
    eq(transactionsTable.paymentMethod, "qr"),
    eq(transactionsTable.status, "succeeded"),
    gte(transactionsTable.createdAt, shift.openedAt),
  ];
  if (shift.closedAt) conditions.push(lt(transactionsTable.createdAt, shift.closedAt));
  const [totals] = await db.select({
    transactionCount: count(),
    amount: sql<number>`coalesce(sum(${transactionsTable.amount}), 0)::float8`,
  }).from(transactionsTable).where(and(...conditions));
  return { transactionCount: totals?.transactionCount ?? 0, amount: totals?.amount ?? 0 };
}

router.get("/current", async (req, res): Promise<void> => {
  const lotId = staffLot(req);
  if (!lotId) { res.status(403).json({ error: "Chỉ nhân viên được gán bãi mới xem được ca của mình." }); return; }
  const [shift] = await db.select().from(cashierShiftsTable).where(and(
    eq(cashierShiftsTable.operatorUserId, req.auth!.userId),
    eq(cashierShiftsTable.lotId, lotId),
    eq(cashierShiftsTable.status, "open"),
  )).limit(1);
  if (!shift) { res.json({ shift: null, cash: { transactionCount: 0, amount: 0 }, qrLotWide: { transactionCount: 0, amount: 0 } }); return; }
  const [totals] = await db.select({
    transactionCount: count(),
    amount: sql<number>`coalesce(sum(${transactionsTable.amount}), 0)::float8`,
  }).from(transactionsTable).where(and(
    eq(transactionsTable.operatorShiftId, shift.id),
    eq(transactionsTable.paymentMethod, "cash"),
    eq(transactionsTable.status, "succeeded"),
  ));
  res.json({
    shift: serializeShift(shift),
    cash: { transactionCount: totals?.transactionCount ?? 0, amount: totals?.amount ?? 0 },
    qrLotWide: await summarizeLotQr(shift),
  });
});

router.get("/history", async (req, res): Promise<void> => {
  const lotId = staffLot(req);
  if (!lotId) { res.status(403).json({ error: "Chỉ nhân viên được gán bãi mới xem được lịch sử ca của mình." }); return; }
  const items = await db.transaction(async (tx) => {
    await tx.execute(sql`set transaction isolation level repeatable read`);
    const rows = await tx.select().from(cashierShiftsTable).where(and(
      eq(cashierShiftsTable.operatorUserId, req.auth!.userId),
      eq(cashierShiftsTable.lotId, lotId),
      eq(cashierShiftsTable.status, "closed"),
    )).orderBy(desc(cashierShiftsTable.openedAt), desc(cashierShiftsTable.id)).limit(20);

    if (process.env.API_INTEGRATION_TEST_HOOKS === "1"
      && req.get("x-test-history-pause-after-shift-read") === "1") {
      res.setHeader("X-Test-History-Shifts-Read", "1");
      res.flushHeaders();
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    const transactions = rows.length
      ? await tx.select({
          id: transactionsTable.id,
          operatorShiftId: transactionsTable.operatorShiftId,
          amount: transactionsTable.amount,
          updatedAt: transactionsTable.updatedAt,
          providerPayload: transactionsTable.providerPayload,
        }).from(transactionsTable).where(and(
          inArray(transactionsTable.operatorShiftId, rows.map((shift) => shift.id)),
          eq(transactionsTable.paymentMethod, "cash"),
          eq(transactionsTable.status, "succeeded"),
        )).orderBy(asc(transactionsTable.updatedAt), asc(transactionsTable.id))
      : [];
    const shiftById = new Map(rows.map((shift) => [shift.id, shift]));
    const transactionDetails = transactions.map((transaction) => {
      const payload = transaction.providerPayload ?? {};
      const rawActorId = payload.actorUserId;
      const parsedActorId = typeof rawActorId === "number"
        ? rawActorId
        : typeof rawActorId === "string" && /^\d+$/.test(rawActorId) ? Number(rawActorId) : null;
      const shift = transaction.operatorShiftId === null ? undefined : shiftById.get(transaction.operatorShiftId);
      const confirmedByUserId = parsedActorId !== null && Number.isSafeInteger(parsedActorId) && parsedActorId > 0
        ? parsedActorId
        : shift?.operatorUserId ?? null;
      const rawConfirmedAt = payload.confirmedAt;
      const confirmedAt = typeof rawConfirmedAt === "string" && !Number.isNaN(Date.parse(rawConfirmedAt))
        ? new Date(rawConfirmedAt).toISOString()
        : transaction.updatedAt.toISOString();
      return {
        id: transaction.id,
        operatorShiftId: transaction.operatorShiftId,
        amount: Number(transaction.amount),
        confirmedAt,
        confirmedByUserId,
        receiptReference: typeof payload.receiptReference === "string" ? payload.receiptReference : null,
        reason: typeof payload.reason === "string" ? payload.reason : null,
      };
    });
    const confirmerIds = [...new Set(transactionDetails.flatMap((transaction) =>
      transaction.confirmedByUserId === null ? [] : [transaction.confirmedByUserId]))];
    const confirmers = confirmerIds.length
      ? await tx.select({ id: usersTable.id, name: usersTable.name }).from(usersTable).where(inArray(usersTable.id, confirmerIds))
      : [];
    const confirmerNameById = new Map(confirmers.map((user) => [user.id, user.name]));
    const transactionsByShift = new Map<number, typeof transactionDetails>();
    for (const transaction of transactionDetails) {
      if (transaction.operatorShiftId === null) continue;
      const list = transactionsByShift.get(transaction.operatorShiftId) ?? [];
      list.push(transaction);
      transactionsByShift.set(transaction.operatorShiftId, list);
    }
    const qrTotals = rows.length
      ? await tx.select({
          shiftId: cashierShiftsTable.id,
          transactionCount: count(transactionsTable.id),
          amount: sql<number>`coalesce(sum(${transactionsTable.amount}), 0)::float8`,
        }).from(cashierShiftsTable).leftJoin(transactionsTable, and(
          eq(transactionsTable.lotId, cashierShiftsTable.lotId),
          eq(transactionsTable.paymentMethod, "qr"),
          eq(transactionsTable.status, "succeeded"),
          gte(transactionsTable.createdAt, cashierShiftsTable.openedAt),
          sql`(${cashierShiftsTable.closedAt} IS NULL OR ${transactionsTable.createdAt} < ${cashierShiftsTable.closedAt})`,
        )).where(inArray(cashierShiftsTable.id, rows.map((shift) => shift.id)))
          .groupBy(cashierShiftsTable.id)
      : [];
    const qrByShift = new Map(qrTotals.map((total) => [total.shiftId, {
      transactionCount: total.transactionCount,
      amount: total.amount,
    }]));

    return rows.map((shift) => ({
      shift: serializeShift(shift),
      cashTransactions: (transactionsByShift.get(shift.id) ?? []).map((transaction) => ({
        id: transaction.id,
        amount: transaction.amount,
        confirmedAt: transaction.confirmedAt,
        confirmedByUserId: transaction.confirmedByUserId,
        confirmedByName: transaction.confirmedByUserId === null ? null : confirmerNameById.get(transaction.confirmedByUserId) ?? null,
        receiptReference: transaction.receiptReference,
        reason: transaction.reason,
      })),
      qrLotWide: qrByShift.get(shift.id) ?? { transactionCount: 0, amount: 0 },
    }));
  });
  res.json(items);
});

// Site Admin receives a lot-scoped reconciliation view, not operator controls,
// notes, or individual cash receipt details.
router.get("/summary", async (req, res): Promise<void> => {
  const lotId = lotAdminLot(req);
  if (!lotId) {
    res.status(403).json({ error: "Chỉ quản trị viên bãi được gán mới xem được tổng hợp ca." });
    return;
  }
  const requestedLimit = Number(req.query.limit ?? 50);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
    res.status(400).json({ error: "limit phải là số nguyên từ 1 đến 100." });
    return;
  }
  const fromValue = req.query.from;
  const toValue = req.query.to;
  const fromDate = fromValue === undefined ? null : parseVietnamDate(fromValue);
  const toDate = toValue === undefined ? null : parseVietnamDate(toValue);
  if ((fromValue !== undefined && !fromDate) || (toValue !== undefined && !toDate)) {
    res.status(400).json({ error: "from và to phải là ngày hợp lệ theo định dạng YYYY-MM-DD." });
    return;
  }
  if (fromValue !== undefined && toValue !== undefined && String(fromValue) > String(toValue)) {
    res.status(400).json({ error: "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc." });
    return;
  }
  const cashierValue = req.query.cashier;
  if (cashierValue !== undefined && (typeof cashierValue !== "string" || cashierValue.trim().length > 100)) {
    res.status(400).json({ error: "Tên thu ngân phải có tối đa 100 ký tự." });
    return;
  }
  const cashierIdValue = req.query.cashierId;
  const cashierId = cashierIdValue === undefined
    ? null
    : typeof cashierIdValue === "string"
      && /^\d+$/.test(cashierIdValue)
      && Number.isSafeInteger(Number(cashierIdValue))
      && Number(cashierIdValue) > 0
      ? Number(cashierIdValue)
      : null;
  if (cashierIdValue !== undefined && cashierId === null) {
    res.status(400).json({ error: "cashierId phải là số nguyên dương." });
    return;
  }
  if (cashierId !== null && cashierValue !== undefined) {
    res.status(400).json({ error: "Chỉ được chọn cashierId hoặc cashier, không dùng đồng thời." });
    return;
  }
  const cashier = typeof cashierValue === "string" ? cashierValue.trim() : "";
  const beforeAtValue = req.query.beforeAt;
  const beforeIdValue = req.query.beforeId;
  const beforeAt = typeof beforeAtValue === "string" ? beforeAtValue : "";
  const beforeId = typeof beforeIdValue === "string" && /^\d+$/.test(beforeIdValue)
    && Number.isSafeInteger(Number(beforeIdValue)) && Number(beforeIdValue) > 0
    ? Number(beforeIdValue) : null;
  const snapshotAtValue = req.query.snapshotAt;
  const snapshotAtText = typeof snapshotAtValue === "string" ? snapshotAtValue : "";
  const snapshotAt = snapshotAtValue === undefined ? new Date() : new Date(snapshotAtText);
  if (snapshotAtValue !== undefined
    && (typeof snapshotAtValue !== "string"
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(snapshotAtText)
      || Number.isNaN(snapshotAt.getTime())
      || snapshotAt.toISOString() !== snapshotAtText)) {
    res.status(400).json({ error: "snapshotAt must be a valid UTC timestamp." });
    return;
  }
  if (beforeAtValue !== undefined && snapshotAtValue === undefined) {
    res.status(400).json({ error: "snapshotAt is required when continuing a report page." });
    return;
  }
  const cursorPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
  if ((beforeAtValue === undefined) !== (beforeIdValue === undefined)
    || (beforeAtValue !== undefined && (!cursorPattern.test(beforeAt) || Number.isNaN(Date.parse(beforeAt)) || beforeId === null))) {
    res.status(400).json({ error: "beforeAt and beforeId must form a valid shift cursor." });
    return;
  }
  const cursorCondition = beforeAtValue === undefined ? null : sql`
    (${cashierShiftsTable.openedAt} < ${beforeAt}::timestamptz
      OR (${cashierShiftsTable.openedAt} = ${beforeAt}::timestamptz AND ${cashierShiftsTable.id} < ${beforeId}))
  `;
  const report = await db.transaction(async (tx) => {
    await tx.execute(sql`set transaction isolation level repeatable read`);
    const cashiers = await tx.selectDistinct({ id: usersTable.id, name: usersTable.name })
      .from(cashierShiftsTable)
      .innerJoin(usersTable, eq(usersTable.id, cashierShiftsTable.operatorUserId))
      .where(and(
        eq(cashierShiftsTable.lotId, lotId),
        sql`${cashierShiftsTable.createdAt} <= ${snapshotAt}`,
      ))
      .orderBy(asc(usersTable.name));
    const asOfClosed = sql`${cashierShiftsTable.status} = 'closed'
      AND (${cashierShiftsTable.closedAt} IS NULL OR ${cashierShiftsTable.closedAt} <= ${snapshotAt})`;
    const conditions = [
      eq(cashierShiftsTable.lotId, lotId),
      sql`${cashierShiftsTable.createdAt} <= ${snapshotAt}`,
    ];
    if (fromDate) conditions.push(gte(cashierShiftsTable.openedAt, fromDate));
    if (toValue !== undefined) conditions.push(lt(cashierShiftsTable.openedAt, nextVietnamDate(String(toValue))));
    if (cashierId !== null) {
      conditions.push(eq(cashierShiftsTable.operatorUserId, cashierId));
    } else if (cashier) {
      const escapedCashier = cashier.replace(/[\\%_]/g, "\\$&");
      conditions.push(ilike(usersTable.name, `%${escapedCashier}%`));
    }
    const [shiftTotals] = await tx.select({
      returnedShifts: sql<number>`count(*)::int`,
      openShifts: sql<number>`count(*) filter (where NOT (${asOfClosed}))::int`,
      closedShifts: sql<number>`count(*) filter (where ${asOfClosed})::int`,
      cashDifference: sql<number>`coalesce(sum(CASE WHEN ${asOfClosed} THEN ${cashierShiftsTable.cashDifference} ELSE 0 END), 0)::float8`,
      discrepancyShifts: sql<number>`count(*) filter (where ${asOfClosed} AND ${cashierShiftsTable.cashDifference} is not null AND ${cashierShiftsTable.cashDifference} <> 0)::int`,
    }).from(cashierShiftsTable)
      .innerJoin(usersTable, eq(usersTable.id, cashierShiftsTable.operatorUserId))
      .where(and(...conditions));
    const [cashTotals] = await tx.select({
      cashTransactionCount: count(),
      cashAmount: sql<number>`coalesce(sum(${transactionsTable.amount}), 0)::float8`,
    }).from(cashierShiftsTable)
      .innerJoin(usersTable, eq(usersTable.id, cashierShiftsTable.operatorUserId))
      .innerJoin(transactionsTable, eq(transactionsTable.operatorShiftId, cashierShiftsTable.id))
      .where(and(
        ...conditions,
        eq(transactionsTable.paymentMethod, "cash"),
        eq(transactionsTable.status, "succeeded"),
        sql`${transactionsTable.createdAt} <= ${snapshotAt}`,
      ));
    const shifts = await tx.select({
      id: cashierShiftsTable.id,
      status: sql<"open" | "closed">`CASE WHEN ${asOfClosed} THEN 'closed' ELSE 'open' END`,
      openedAt: cashierShiftsTable.openedAt,
      closedAt: sql<Date | null>`CASE WHEN ${asOfClosed} THEN ${cashierShiftsTable.closedAt} ELSE NULL::timestamptz END`,
      openingCash: cashierShiftsTable.openingCash,
      expectedCash: sql<string | null>`CASE WHEN ${asOfClosed} THEN ${cashierShiftsTable.expectedCash} ELSE NULL::numeric END`,
      countedCash: sql<string | null>`CASE WHEN ${asOfClosed} THEN ${cashierShiftsTable.countedCash} ELSE NULL::numeric END`,
      cashDifference: sql<string | null>`CASE WHEN ${asOfClosed} THEN ${cashierShiftsTable.cashDifference} ELSE NULL::numeric END`,
      operatorName: usersTable.name,
      cursorOpenedAt: sql<string>`to_char(${cashierShiftsTable.openedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    }).from(cashierShiftsTable)
      .innerJoin(usersTable, eq(usersTable.id, cashierShiftsTable.operatorUserId))
      .where(and(...conditions, ...(cursorCondition ? [cursorCondition] : [])))
      .orderBy(desc(cashierShiftsTable.openedAt), desc(cashierShiftsTable.id))
      .limit(requestedLimit + 1);
    const hasMore = shifts.length > requestedLimit;
    const pageShifts = shifts.slice(0, requestedLimit);
    const cashRows = pageShifts.length
      ? await tx.select({
          operatorShiftId: transactionsTable.operatorShiftId,
          transactionCount: count(),
          amount: sql<number>`coalesce(sum(${transactionsTable.amount}), 0)::float8`,
        }).from(transactionsTable).where(and(
          inArray(transactionsTable.operatorShiftId, pageShifts.map((shift) => shift.id)),
          eq(transactionsTable.paymentMethod, "cash"),
          eq(transactionsTable.status, "succeeded"),
          sql`${transactionsTable.createdAt} <= ${snapshotAt}`,
        )).groupBy(transactionsTable.operatorShiftId)
      : [];
    const cashByShift = new Map(cashRows.map((row) => [row.operatorShiftId, row]));
    const items = pageShifts.map((shift) => {
      const cash = cashByShift.get(shift.id);
      return {
        id: shift.id,
        operatorName: shift.operatorName,
        status: shift.status,
        openedAt: shift.openedAt.toISOString(),
        // A raw SQL column comes back from the driver as text, not a Date: convert before formatting.
        closedAt: shift.closedAt ? new Date(shift.closedAt).toISOString() : null,
        openingCash: Number(shift.openingCash),
        expectedCash: shift.expectedCash === null ? null : Number(shift.expectedCash),
        countedCash: shift.countedCash === null ? null : Number(shift.countedCash),
        cashDifference: shift.cashDifference === null ? null : Number(shift.cashDifference),
        cashTransactionCount: cash?.transactionCount ?? 0,
        cashAmount: cash?.amount ?? 0,
      };
    });
    const pageSummary = {
      returnedShifts: items.length,
      openShifts: items.filter((shift) => shift.status === "open").length,
      closedShifts: items.filter((shift) => shift.status === "closed").length,
      cashTransactionCount: items.reduce((total, shift) => total + shift.cashTransactionCount, 0),
      cashAmount: items.reduce((total, shift) => total + shift.cashAmount, 0),
      cashDifference: items.reduce((total, shift) => total + (shift.cashDifference ?? 0), 0),
      discrepancyShifts: items.filter((shift) => shift.cashDifference !== null && shift.cashDifference !== 0).length,
    };
    const lastPageShift = pageShifts.at(-1);
    return {
      lotId,
      cashiers,
      summary: {
        returnedShifts: items.length,
        matchedShifts: shiftTotals?.returnedShifts ?? 0,
        openShifts: shiftTotals?.openShifts ?? 0,
        closedShifts: shiftTotals?.closedShifts ?? 0,
        cashTransactionCount: cashTotals?.cashTransactionCount ?? 0,
        cashAmount: cashTotals?.cashAmount ?? 0,
        cashDifference: shiftTotals?.cashDifference ?? 0,
        discrepancyShifts: shiftTotals?.discrepancyShifts ?? 0,
      },
      pageSummary,
      items,
      hasMore,
      snapshotAt: snapshotAt.toISOString(),
      nextCursor: hasMore && lastPageShift
        ? { openedAt: lastPageShift.cursorOpenedAt, id: lastPageShift.id, snapshotAt: snapshotAt.toISOString() }
        : null,
    };
  });
  res.json(report);
});

router.get("/summary/export", async (req, res): Promise<void> => {
  const lotId = lotAdminLot(req);
  if (!lotId) {
    res.status(403).json({ error: "Chỉ quản trị viên bãi được gán mới xuất được tổng hợp ca." });
    return;
  }
  const parsedQuery = ExportCashierShiftSummaryQueryParams.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({ error: parsedQuery.error.message });
    return;
  }
  const fromValue = req.query.from;
  const toValue = req.query.to;
  const fromDate = fromValue === undefined ? null : parseVietnamDate(fromValue);
  const toDate = toValue === undefined ? null : parseVietnamDate(toValue);
  if ((fromValue !== undefined && !fromDate) || (toValue !== undefined && !toDate)) {
    res.status(400).json({ error: "from và to phải là ngày hợp lệ theo định dạng YYYY-MM-DD." });
    return;
  }
  if (fromValue !== undefined && toValue !== undefined && String(fromValue) > String(toValue)) {
    res.status(400).json({ error: "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc." });
    return;
  }
  const cashierValue = req.query.cashier;
  if (cashierValue !== undefined && (typeof cashierValue !== "string" || cashierValue.trim().length > 100)) {
    res.status(400).json({ error: "Tên thu ngân phải có tối đa 100 ký tự." });
    return;
  }
  const cashierIdValue = req.query.cashierId;
  const cashierId = cashierIdValue === undefined
    ? null
    : typeof cashierIdValue === "string"
      && /^\d+$/.test(cashierIdValue)
      && Number.isSafeInteger(Number(cashierIdValue))
      && Number(cashierIdValue) > 0
      ? Number(cashierIdValue)
      : null;
  if (cashierIdValue !== undefined && cashierId === null) {
    res.status(400).json({ error: "cashierId phải là số nguyên dương." });
    return;
  }
  if (cashierId !== null && cashierValue !== undefined) {
    res.status(400).json({ error: "Chỉ được chọn cashierId hoặc cashier, không dùng đồng thời." });
    return;
  }
  const conditions = [eq(cashierShiftsTable.lotId, lotId)];
  if (fromDate) conditions.push(gte(cashierShiftsTable.openedAt, fromDate));
  if (toValue !== undefined) conditions.push(lt(cashierShiftsTable.openedAt, nextVietnamDate(String(toValue))));
  if (cashierId !== null) {
    conditions.push(eq(cashierShiftsTable.operatorUserId, cashierId));
  } else if (typeof cashierValue === "string" && cashierValue.trim()) {
    const escapedCashier = cashierValue.trim().replace(/[\\%_]/g, "\\$&");
    conditions.push(ilike(usersTable.name, `%${escapedCashier}%`));
  }
  const shifts = await db.select({
    id: cashierShiftsTable.id,
    status: cashierShiftsTable.status,
    openedAt: cashierShiftsTable.openedAt,
    closedAt: cashierShiftsTable.closedAt,
    openingCash: cashierShiftsTable.openingCash,
    expectedCash: cashierShiftsTable.expectedCash,
    countedCash: cashierShiftsTable.countedCash,
    cashDifference: cashierShiftsTable.cashDifference,
    operatorName: usersTable.name,
    cashTransactionCount: count(transactionsTable.id),
    cashAmount: sql<number>`coalesce(sum(${transactionsTable.amount}), 0)::float8`,
  }).from(cashierShiftsTable)
    .innerJoin(usersTable, eq(usersTable.id, cashierShiftsTable.operatorUserId))
    .leftJoin(transactionsTable, and(
      eq(transactionsTable.operatorShiftId, cashierShiftsTable.id),
      eq(transactionsTable.paymentMethod, "cash"),
      eq(transactionsTable.status, "succeeded"),
    ))
    .where(and(...conditions))
    .groupBy(
      cashierShiftsTable.id,
      cashierShiftsTable.status,
      cashierShiftsTable.openedAt,
      cashierShiftsTable.closedAt,
      cashierShiftsTable.openingCash,
      cashierShiftsTable.expectedCash,
      cashierShiftsTable.countedCash,
      cashierShiftsTable.cashDifference,
      usersTable.name,
    )
    .orderBy(desc(cashierShiftsTable.openedAt), desc(cashierShiftsTable.id));
  const rows = shifts.map((shift) => {
    return {
      id: shift.id,
      operatorName: shift.operatorName,
      status: shift.status === "open" ? "Đang mở" : "Đã chốt",
      openedAt: shift.openedAt.toISOString(),
      closedAt: shift.closedAt?.toISOString() ?? null,
      openingCash: Number(shift.openingCash),
      cashAmount: shift.cashAmount,
      cashTransactionCount: shift.cashTransactionCount,
      expectedCash: shift.expectedCash === null ? null : Number(shift.expectedCash),
      countedCash: shift.countedCash === null ? null : Number(shift.countedCash),
      cashDifference: shift.cashDifference === null ? null : Number(shift.cashDifference),
      rawStatus: shift.status,
    };
  });
  const openShifts = rows.filter((row) => row.rawStatus === "open").length;
  const closedShifts = rows.length - openShifts;
  const cashTransactionCount = rows.reduce((total, row) => total + row.cashTransactionCount, 0);
  const cashAmount = rows.reduce((total, row) => total + row.cashAmount, 0);
  const cashDifference = rows.reduce((total, row) => total + (row.cashDifference ?? 0), 0);
  const discrepancyShifts = rows.filter((row) => row.cashDifference !== null && row.cashDifference !== 0).length;
  const csvRows: Array<Array<string | number | null>> = [
    ["Mã ca", "Nhân viên", "Trạng thái", "Mở ca", "Đóng ca", "Tiền đầu ca (VND)", "Tiền mặt thu (VND)", "Số giao dịch tiền mặt", "Kỳ vọng trong két (VND)", "Đã kiểm đếm (VND)", "Chênh lệch (VND)"],
    ...rows.map((row) => [
      row.id, row.operatorName, row.status, row.openedAt, row.closedAt, row.openingCash,
      row.cashAmount, row.cashTransactionCount, row.expectedCash, row.countedCash, row.cashDifference,
    ]),
    [],
    ["TỔNG CỘNG", "Số ca phù hợp", rows.length],
    ["TỔNG CỘNG", "Ca đang mở", openShifts],
    ["TỔNG CỘNG", "Ca đã chốt", closedShifts],
    ["TỔNG CỘNG", "Giao dịch tiền mặt", cashTransactionCount],
    ["TỔNG CỘNG", "Tiền mặt thu (VND)", cashAmount],
    ["TỔNG CỘNG", "Chênh lệch ròng (VND)", cashDifference],
    ["TỔNG CỘNG", "Ca lệch quỹ", discrepancyShifts],
  ];
  const csv = `\uFEFF${csvRows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="cashier-shifts.csv"');
  res.send(csv);
});

router.get("/cashiers", async (req, res): Promise<void> => {
  const lotId = lotAdminLot(req);
  if (!lotId) {
    res.status(403).json({ error: "Chỉ quản trị viên bãi được gán mới xem được danh sách thu ngân." });
    return;
  }
  res.json(GetCashierShiftCashierOptionsResponse.parse({
    lotId,
    cashiers: await listLotCashiers(lotId),
  }));
});

router.post("/open", async (req, res): Promise<void> => {
  const lotId = staffLot(req);
  if (!lotId) { res.status(403).json({ error: "Chỉ nhân viên được gán bãi mới được mở ca." }); return; }
  const openingCash = req.body?.openingCash;
  const openingNote = typeof req.body?.openingNote === "string" ? req.body.openingNote.trim() : "";
  if (!moneyInput(openingCash) || openingNote.length > 300) {
    res.status(400).json({ error: "Số tiền đầu ca phải là số VND nguyên không âm; ghi chú tối đa 300 ký tự." }); return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [operator] = await tx.select({ id: usersTable.id }).from(usersTable)
        .where(eq(usersTable.id, req.auth!.userId)).for("update");
      if (!operator) return { conflict: true as const };
      const [existing] = await tx.select({ id: cashierShiftsTable.id }).from(cashierShiftsTable).where(and(
        eq(cashierShiftsTable.operatorUserId, req.auth!.userId),
        eq(cashierShiftsTable.status, "open"),
      )).for("update");
      if (existing) return { conflict: true as const };
      const [shift] = await tx.insert(cashierShiftsTable).values({
        lotId, operatorUserId: req.auth!.userId, openingCash: openingCash.toFixed(2),
        openingNote: openingNote || null,
      }).returning();
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId, action: "cashier_shift.opened", resource: "cashier_shift",
        resourceId: String(shift.id), outcome: JSON.stringify({ result: "success", openingCash }),
      });
      return { shift };
    });
    if ("conflict" in result) { res.status(409).json({ error: "Bạn đang có một ca chưa chốt." }); return; }
    res.status(201).json({
      shift: serializeShift(result.shift), cash: { transactionCount: 0, amount: 0 },
      qrLotWide: { transactionCount: 0, amount: 0 },
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      res.status(409).json({ error: "Bạn đang có một ca chưa chốt." }); return;
    }
    req.log.error({ err: error }, "Failed to open cashier shift");
    res.status(500).json({ error: "Không thể mở ca. Vui lòng thử lại." });
  }
});

router.post("/:id/close", async (req, res): Promise<void> => {
  const lotId = staffLot(req);
  if (!lotId) { res.status(403).json({ error: "Chỉ nhân viên được gán bãi mới được chốt ca." }); return; }
  const id = Number(req.params.id);
  const countedCash = req.body?.countedCash;
  const closingNote = typeof req.body?.closingNote === "string" ? req.body.closingNote.trim() : "";
  if (!Number.isSafeInteger(id) || id < 1 || !moneyInput(countedCash) || closingNote.length > 500) {
    res.status(400).json({ error: "Thông tin chốt ca không hợp lệ." }); return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [shift] = await tx.select().from(cashierShiftsTable).where(and(
        eq(cashierShiftsTable.id, id),
        eq(cashierShiftsTable.operatorUserId, req.auth!.userId),
        eq(cashierShiftsTable.lotId, lotId),
      )).for("update");
      if (!shift) return { missing: true as const };
      if (shift.status !== "open") return { conflict: true as const };
      const [cash] = await tx.select({
        transactionCount: count(),
        amount: sql<number>`coalesce(sum(${transactionsTable.amount}), 0)::float8`,
      }).from(transactionsTable).where(and(
        eq(transactionsTable.operatorShiftId, shift.id),
        eq(transactionsTable.paymentMethod, "cash"),
        eq(transactionsTable.status, "succeeded"),
      ));
      const expectedCash = Number(shift.openingCash) + Number(cash?.amount ?? 0);
      const cashDifference = countedCash - expectedCash;
      if (cashDifference !== 0 && closingNote.length < 8) return { noteRequired: true as const };
      const now = new Date();
      const [closed] = await tx.update(cashierShiftsTable).set({
        status: "closed", closedAt: now, expectedCash: expectedCash.toFixed(2),
        countedCash: countedCash.toFixed(2), cashDifference: cashDifference.toFixed(2),
        closingNote: closingNote || null, updatedAt: now,
      }).where(and(eq(cashierShiftsTable.id, shift.id), eq(cashierShiftsTable.status, "open"))).returning();
      if (!closed) return { conflict: true as const };
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId, action: "cashier_shift.closed", resource: "cashier_shift",
        resourceId: String(shift.id),
        outcome: JSON.stringify({ result: "success", expectedCash, countedCash, difference: cashDifference, note: closingNote || null }),
      });
      return { shift: closed, cashTransactionCount: cash?.transactionCount ?? 0 };
    });
    if ("missing" in result) { res.status(404).json({ error: "Không tìm thấy ca thuộc tài khoản và bãi này." }); return; }
    if ("noteRequired" in result) { res.status(400).json({ error: "Chênh lệch tiền mặt cần ghi chú giải trình tối thiểu 8 ký tự." }); return; }
    if ("conflict" in result) { res.status(409).json({ error: "Ca đã được chốt hoặc đang được xử lý." }); return; }
    res.json({
      ...result,
      shift: serializeShift(result.shift),
      qrLotWide: await summarizeLotQr(result.shift),
    });
  } catch (error) {
    req.log.error({ err: error, shiftId: id }, "Failed to close cashier shift");
    res.status(500).json({ error: "Không thể chốt ca. Vui lòng thử lại." });
  }
});

export default router;
