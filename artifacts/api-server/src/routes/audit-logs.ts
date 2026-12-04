import { Router } from "express";
import { apiAuditLogsTable, db, parkingLotsTable, parkingSessionsTable, transactionsTable, usersTable } from "@workspace/db";
import { and, asc, desc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { CASH_CONFIRMATION_DENIAL_REASONS } from "../lib/cash-confirmation-denial-reasons";

const router = Router();
const deniedCashConfirmation = "parking.cash_payment.confirmation_denied";
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

router.get("/cash-payment-confirmations/reasons", (req, res): void => {
  if (!req.auth || !["super_admin", "partner_admin", "lot_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Không đủ quyền tra cứu danh mục lý do từ chối." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.json(CASH_CONFIRMATION_DENIAL_REASONS);
});

type AuditCursor = { createdAt: Date; id: number };

function decodeCursor(value: unknown): AuditCursor | null | undefined {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.length > 512) return undefined;
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    const createdAt = new Date(decoded.createdAt);
    const id = Number(decoded.id);
    if (!Number.isFinite(createdAt.getTime()) || !Number.isSafeInteger(id) || id < 1) return undefined;
    return { createdAt, id };
  } catch {
    return undefined;
  }
}

function encodeCursor(row: { occurredAt: Date; auditId: number }) {
  return Buffer.from(JSON.stringify({
    createdAt: row.occurredAt.toISOString(),
    id: row.auditId,
  })).toString("base64url");
}

router.get("/cash-payment-confirmations/actors", async (req, res): Promise<void> => {
  const auth = req.auth;
  if (!auth || !["super_admin", "partner_admin", "lot_admin"].includes(auth.role)) {
    res.status(403).json({ error: "Không đủ quyền tra cứu nhân viên trong nhật ký." });
    return;
  }

  const lotId = req.query.lotId === undefined ? Number.NaN : Number(req.query.lotId);
  if (!Number.isSafeInteger(lotId) || lotId < 1) {
    res.status(400).json({ error: "Bãi xe cần có mã hợp lệ." });
    return;
  }

  try {
    const [lot] = await db.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId })
      .from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId));
    if (!lot) { res.status(404).json({ error: "Không tìm thấy bãi xe." }); return; }
    if (auth.role === "lot_admin" && !auth.allowedLotIds.includes(lot.id)) {
      res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi được cấp." });
      return;
    }
    if (auth.role === "partner_admin" && (lot.partnerId !== auth.partnerId || !auth.allowedLotIds.includes(lot.id))) {
      res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi đối tác được cấp." });
      return;
    }

    const filters = [
      eq(apiAuditLogsTable.action, deniedCashConfirmation),
      eq(apiAuditLogsTable.resource, "parking_session"),
      eq(parkingSessionsTable.lotId, lot.id),
      eq(transactionsTable.lotId, parkingSessionsTable.lotId),
      eq(transactionsTable.sessionId, parkingSessionsTable.id),
      eq(apiAuditLogsTable.resourceId, sql`${parkingSessionsTable.id}::text`),
      eq(sql`(${apiAuditLogsTable.outcome}::jsonb ->> 'transactionId')`, sql`${transactionsTable.id}::text`),
      isNotNull(apiAuditLogsTable.actorUserId),
    ];
    const actors = await db.selectDistinct({
      id: apiAuditLogsTable.actorUserId,
      name: usersTable.name,
    }).from(apiAuditLogsTable)
      .innerJoin(parkingSessionsTable, and(
        eq(apiAuditLogsTable.resourceId, sql`${parkingSessionsTable.id}::text`),
        eq(apiAuditLogsTable.resource, "parking_session"),
      ))
      .innerJoin(transactionsTable, and(
        eq(sql`(${apiAuditLogsTable.outcome}::jsonb ->> 'transactionId')`, sql`${transactionsTable.id}::text`),
        eq(transactionsTable.sessionId, parkingSessionsTable.id),
        eq(transactionsTable.lotId, parkingSessionsTable.lotId),
      ))
      .leftJoin(usersTable, eq(usersTable.id, apiAuditLogsTable.actorUserId))
      .where(and(...filters))
      .orderBy(asc(usersTable.name), asc(apiAuditLogsTable.actorUserId));

    res.setHeader("Cache-Control", "no-store");
    res.json(actors.map((actor) => ({
      id: actor.id,
      name: actor.name ?? `Tài khoản #${actor.id}`,
    })));
  } catch (error) {
    req.log.error({ err: error }, "cash payment confirmation audit actor lookup failed");
    res.status(500).json({ error: "Không thể tải danh sách nhân viên trong nhật ký." });
  }
});

router.get("/cash-payment-confirmations", async (req, res): Promise<void> => {
  const auth = req.auth;
  if (!auth || !["super_admin", "partner_admin", "lot_admin"].includes(auth.role)) {
    res.status(403).json({ error: "Không đủ quyền tra cứu nhật ký xác nhận tiền mặt." });
    return;
  }

  const lotIdRaw = req.query.lotId;
  const transactionIdRaw = req.query.transactionId;
  const lotId = lotIdRaw === undefined ? null : Number(lotIdRaw);
  const transactionId = transactionIdRaw === undefined ? null : Number(transactionIdRaw);
  const actorUserIdRaw = req.query.actorUserId;
  const actorUserId = actorUserIdRaw === undefined ? null : Number(actorUserIdRaw);
  const reasonCodeRaw = req.query.reasonCode;
  const reasonCode = typeof reasonCodeRaw === "string" ? reasonCodeRaw : null;
  const limit = req.query.limit === undefined ? DEFAULT_PAGE_SIZE : Number(req.query.limit);
  const cursor = decodeCursor(req.query.cursor);
  if ((lotId !== null && (!Number.isSafeInteger(lotId) || lotId < 1))
    || (transactionId !== null && (!Number.isSafeInteger(transactionId) || transactionId < 1))
    || (actorUserId !== null && (!Number.isSafeInteger(actorUserId) || actorUserId < 1))
    || (reasonCodeRaw !== undefined && (reasonCode === null || !/^[a-z][a-z0-9_]{0,63}$/.test(reasonCode)))
    || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE
    || cursor === undefined) {
    res.status(400).json({ error: "Bộ lọc bãi, giao dịch, nhân viên, lý do, số dòng hoặc con trỏ không hợp lệ." });
    return;
  }

  try {
    if (lotId !== null) {
      const [lot] = await db.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId })
        .from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId));
      if (!lot) { res.status(404).json({ error: "Không tìm thấy bãi xe." }); return; }
      if (auth.role === "lot_admin" && !auth.allowedLotIds.includes(lot.id)) {
        res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi được cấp." });
        return;
      }
      if (auth.role === "partner_admin" && (lot.partnerId !== auth.partnerId || !auth.allowedLotIds.includes(lot.id))) {
        res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi đối tác được cấp." });
        return;
      }
    }

    const filters = [
      eq(apiAuditLogsTable.action, deniedCashConfirmation),
      eq(apiAuditLogsTable.resource, "parking_session"),
      eq(apiAuditLogsTable.resourceId, sql`${parkingSessionsTable.id}::text`),
      eq(sql`(${apiAuditLogsTable.outcome}::jsonb ->> 'transactionId')`, sql`${transactionsTable.id}::text`),
      eq(transactionsTable.sessionId, parkingSessionsTable.id),
      eq(transactionsTable.lotId, parkingSessionsTable.lotId),
    ];
    if (lotId !== null) filters.push(eq(parkingSessionsTable.lotId, lotId));
    if (auth.role !== "super_admin") {
      filters.push(inArray(parkingSessionsTable.lotId, auth.allowedLotIds.length ? auth.allowedLotIds : [-1]));
      if (auth.role === "partner_admin") filters.push(eq(parkingLotsTable.partnerId, auth.partnerId!));
    }
    if (transactionId !== null) {
      filters.push(eq(sql`(${apiAuditLogsTable.outcome}::jsonb ->> 'transactionId')`, String(transactionId)));
    }
    if (actorUserId !== null) filters.push(eq(apiAuditLogsTable.actorUserId, actorUserId));
    if (reasonCode !== null) {
      filters.push(eq(sql`(${apiAuditLogsTable.outcome}::jsonb ->> 'reasonCode')`, reasonCode));
    }
    if (cursor) {
      filters.push(or(
        lt(apiAuditLogsTable.createdAt, cursor.createdAt),
        and(
          eq(apiAuditLogsTable.createdAt, cursor.createdAt),
          lt(apiAuditLogsTable.id, cursor.id),
        ),
      )!);
    }

    const rows = await db.select({
      auditId: apiAuditLogsTable.id,
      sessionId: parkingSessionsTable.id,
      lotId: parkingLotsTable.id,
      lotName: parkingLotsTable.name,
      actorUserId: apiAuditLogsTable.actorUserId,
      actorName: usersTable.name,
      outcome: apiAuditLogsTable.outcome,
      occurredAt: apiAuditLogsTable.createdAt,
    }).from(apiAuditLogsTable)
      .innerJoin(parkingSessionsTable, and(
        eq(apiAuditLogsTable.resourceId, sql`${parkingSessionsTable.id}::text`),
        eq(apiAuditLogsTable.resource, "parking_session"),
      ))
      .innerJoin(transactionsTable, and(
        eq(sql`(${apiAuditLogsTable.outcome}::jsonb ->> 'transactionId')`, sql`${transactionsTable.id}::text`),
        eq(transactionsTable.sessionId, parkingSessionsTable.id),
        eq(transactionsTable.lotId, parkingSessionsTable.lotId),
      ))
      .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, parkingSessionsTable.lotId))
      .leftJoin(usersTable, eq(usersTable.id, apiAuditLogsTable.actorUserId))
      .where(and(...filters))
      .orderBy(desc(apiAuditLogsTable.createdAt), desc(apiAuditLogsTable.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const items = pageRows.map((row) => {
      const outcome = JSON.parse(row.outcome) as { transactionId: number; reasonCode: string };
      return {
        sessionId: row.sessionId,
        lotId: row.lotId,
        lotName: row.lotName,
        transactionId: outcome.transactionId,
        reasonCode: outcome.reasonCode,
        actorUserId: row.actorUserId,
        actorName: row.actorName ?? `Tài khoản #${row.actorUserId ?? "không xác định"}`,
        occurredAt: row.occurredAt,
      };
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({
      items,
      nextCursor: hasMore && pageRows.length ? encodeCursor(pageRows[pageRows.length - 1]) : null,
      limit,
    });
  } catch (error) {
    req.log.error({ err: error }, "cash payment confirmation audit query failed");
    res.status(500).json({ error: "Không thể tải nhật ký xác nhận tiền mặt." });
  }
});

router.get("/cash-payment-confirmations/export", async (req, res): Promise<void> => {
  const auth = req.auth;
  if (!auth || !["super_admin", "partner_admin", "lot_admin"].includes(auth.role)) {
    res.status(403).json({ error: "Không đủ quyền xuất nhật ký xác nhận tiền mặt." });
    return;
  }

  const lotIdRaw = req.query.lotId;
  const transactionIdRaw = req.query.transactionId;
  const actorUserIdRaw = req.query.actorUserId;
  const reasonCodeRaw = req.query.reasonCode;
  if ((lotIdRaw !== undefined && (typeof lotIdRaw !== "string" || !/^\d+$/.test(lotIdRaw)))
    || (transactionIdRaw !== undefined && (typeof transactionIdRaw !== "string" || !/^\d+$/.test(transactionIdRaw)))
    || (actorUserIdRaw !== undefined && (typeof actorUserIdRaw !== "string" || !/^\d+$/.test(actorUserIdRaw)))
    || (reasonCodeRaw !== undefined && (typeof reasonCodeRaw !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(reasonCodeRaw)))) {
    res.status(400).json({ error: "Bộ lọc bãi, giao dịch, nhân viên hoặc lý do không hợp lệ." });
    return;
  }
  const lotId = lotIdRaw === undefined ? null : Number(lotIdRaw);
  const transactionId = transactionIdRaw === undefined ? null : Number(transactionIdRaw);
  const actorUserId = actorUserIdRaw === undefined ? null : Number(actorUserIdRaw);
  const reasonCode = typeof reasonCodeRaw === "string" ? reasonCodeRaw : null;
  if ((lotId !== null && (!Number.isSafeInteger(lotId) || lotId < 1))
    || (transactionId !== null && (!Number.isSafeInteger(transactionId) || transactionId < 1))
    || (actorUserId !== null && (!Number.isSafeInteger(actorUserId) || actorUserId < 1))) {
    res.status(400).json({ error: "Bộ lọc bãi, giao dịch, nhân viên hoặc lý do không hợp lệ." });
    return;
  }

  try {
    if (lotId !== null) {
      const [lot] = await db.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId })
        .from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId));
      if (!lot) { res.status(404).json({ error: "Không tìm thấy bãi xe." }); return; }
      if (auth.role === "lot_admin" && !auth.allowedLotIds.includes(lot.id)) {
        res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi được cấp." });
        return;
      }
      if (auth.role === "partner_admin" && (lot.partnerId !== auth.partnerId || !auth.allowedLotIds.includes(lot.id))) {
        res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi đối tác được cấp." });
        return;
      }
    }

    const filters = [
      eq(apiAuditLogsTable.action, deniedCashConfirmation),
      eq(apiAuditLogsTable.resource, "parking_session"),
      eq(apiAuditLogsTable.resourceId, sql`${parkingSessionsTable.id}::text`),
      eq(sql`(${apiAuditLogsTable.outcome}::jsonb ->> 'transactionId')`, sql`${transactionsTable.id}::text`),
      eq(transactionsTable.sessionId, parkingSessionsTable.id),
      eq(transactionsTable.lotId, parkingSessionsTable.lotId),
    ];
    if (lotId !== null) filters.push(eq(parkingSessionsTable.lotId, lotId));
    if (auth.role !== "super_admin") {
      filters.push(inArray(parkingSessionsTable.lotId, auth.allowedLotIds.length ? auth.allowedLotIds : [-1]));
      if (auth.role === "partner_admin") filters.push(eq(parkingLotsTable.partnerId, auth.partnerId!));
    }
    if (transactionId !== null) {
      filters.push(eq(sql`(${apiAuditLogsTable.outcome}::jsonb ->> 'transactionId')`, String(transactionId)));
    }
    if (actorUserId !== null) filters.push(eq(apiAuditLogsTable.actorUserId, actorUserId));
    if (reasonCode !== null) {
      filters.push(eq(sql`(${apiAuditLogsTable.outcome}::jsonb ->> 'reasonCode')`, reasonCode));
    }

    const rows = await db.select({
      sessionId: parkingSessionsTable.id,
      actorUserId: apiAuditLogsTable.actorUserId,
      actorName: usersTable.name,
      outcome: apiAuditLogsTable.outcome,
      occurredAt: apiAuditLogsTable.createdAt,
    }).from(apiAuditLogsTable)
      .innerJoin(parkingSessionsTable, and(
        eq(apiAuditLogsTable.resourceId, sql`${parkingSessionsTable.id}::text`),
        eq(apiAuditLogsTable.resource, "parking_session"),
      ))
      .innerJoin(transactionsTable, and(
        eq(sql`(${apiAuditLogsTable.outcome}::jsonb ->> 'transactionId')`, sql`${transactionsTable.id}::text`),
        eq(transactionsTable.sessionId, parkingSessionsTable.id),
        eq(transactionsTable.lotId, parkingSessionsTable.lotId),
      ))
      .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, parkingSessionsTable.lotId))
      .leftJoin(usersTable, eq(usersTable.id, apiAuditLogsTable.actorUserId))
      .where(and(...filters))
      .orderBy(desc(apiAuditLogsTable.createdAt), desc(apiAuditLogsTable.id));

    const escapeCell = (value: string | number | null) => {
      const text = value === null ? "" : String(value);
      const safeText = /^[\s\u00a0]*[=+\-@]/.test(text) ? `'${text}` : text;
      return `"${safeText.replaceAll('"', '""')}"`;
    };
    const csvRows = [
      ["Thời điểm", "Phiên", "Giao dịch", "Mã lý do", "Actor"],
      ...rows.map((row) => {
        const outcome = JSON.parse(row.outcome) as { transactionId: number; reasonCode: string };
        return [
          row.occurredAt.toISOString(),
          row.sessionId,
          outcome.transactionId,
          outcome.reasonCode,
          row.actorName ?? `Tài khoản #${row.actorUserId ?? "không xác định"}`,
        ];
      }),
    ];
    const csv = `\uFEFF${csvRows.map((row) => row.map(escapeCell).join(",")).join("\r\n")}`;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="cash-confirmation-audit.csv"');
    res.send(csv);
  } catch (error) {
    req.log.error({ err: error }, "cash payment confirmation audit CSV export failed");
    res.status(500).json({ error: "Không thể xuất nhật ký xác nhận tiền mặt." });
  }
});

export default router;
