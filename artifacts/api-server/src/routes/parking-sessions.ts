import { Router } from "express";
import { entryBlockReason, normalizePlate } from "../lib/entry-guards";
import { randomUUID } from "node:crypto";
import { db, parkingSessionsTable, parkingLotsTable, transactionsTable, paymentOrdersTable, paymentQrCodesTable, parkingGatesTable, devicesTable, exitAuthorizationsTable, exitAuthorizationEventsTable, apiAuditLogsTable, cashierShiftsTable, ticketsTable, pricingPromotionsTable, pricingPromotionRedemptionsTable, pricingRulesTable } from "@workspace/db";
import { and, count, desc, eq, gt, ilike, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod/v4";
import {
  CreateParkingSessionBody,
  ListParkingSessionsQueryParams,
  LookupParkingSessionsForStaffQueryParams,
  LookupParkingSessionsForStaffResponse,
  VehicleExitBody,
  VehicleExitParams,
} from "@workspace/api-zod";
import type { ParkingExitResult } from "@workspace/api-zod";
import { createMomoQr, getMomoCredentials, publicAppUrl, publicMomoCallbackUrl } from "../lib/momo";
import { createDriverPaymentToken, hashDriverPaymentToken } from "../lib/driver-payment-token";
import type { CashConfirmationDenialReasonCode } from "../lib/cash-confirmation-denial-reasons";
import { calculateDiscount, calculateParkingFee, selectTransientRule, createPricingSnapshot, hasPromotionCapacity, isPromotionApplicable } from "../lib/pricing-calculator";
import { checkMonthlyPass } from "../lib/monthly-pass-access";
import { requestBarrierOpen } from "../lib/barrier-control";
import { entitlementFeeCoverage, entitlementFeeCoverageByEntry } from "../lib/cards/access-engine";

const router = Router();

/** Base fee from the lot's configured pricing rules (Site Admin / Super Admin pricing screens). */
async function lotParkingFee(executor: Pick<typeof db, "select">, lotId: number, vehicleType: string, durationMinutes: number) {
  const rules = await executor.select().from(pricingRulesTable)
    .where(or(eq(pricingRulesTable.lotId, lotId), isNull(pricingRulesTable.lotId)));
  return calculateParkingFee(selectTransientRule(rules, lotId, vehicleType), vehicleType, durationMinutes);
}

/**
 * Gate check: does this plate or card/RFID hold a valid monthly pass at the lot?
 * Used by the entry and exit screens before admitting a vehicle or charging a fee.
 */
router.get("/pass-check", async (req, res): Promise<void> => {
  if (!req.auth || !["staff", "lot_admin", "super_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Không đủ quyền kiểm tra vé tháng." }); return;
  }
  const lotId = Number(req.query.lotId);
  const plate = typeof req.query.plate === "string" ? req.query.plate.slice(0, 24) : "";
  const credential = typeof req.query.credential === "string" ? req.query.credential.slice(0, 120) : "";
  if (!Number.isSafeInteger(lotId) || lotId < 1 || (plate.trim().length < 2 && credential.trim().length < 2)) {
    res.status(400).json({ error: "Nhập biển số hoặc mã thẻ (ít nhất 2 ký tự)." }); return;
  }
  if (req.auth.role !== "super_admin" && !req.auth.allowedLotIds.includes(lotId)) {
    res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi được cấp." }); return;
  }
  try {
    const result = await checkMonthlyPass(db, lotId, { plate, credential });
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  } catch (error) {
    req.log.error({ err: error, lotId }, "monthly pass gate check failed");
    res.status(500).json({ error: "Không kiểm tra được vé tháng." });
  }
});

router.get("/lookup", async (req, res): Promise<void> => {
  const auth = req.auth;
  if (auth?.role !== "staff" || !auth.parkingLotId || !auth.allowedLotIds.includes(auth.parkingLotId)) {
    res.status(403).json({ error: "Only an assigned Local Operator can search parking sessions at this site." });
    return;
  }
  const parsedQuery = LookupParkingSessionsForStaffQueryParams.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({ error: "Nhập ít nhất 2 ký tự để tra cứu xe, mã phiên hoặc mã vé." });
    return;
  }

  const query = parsedQuery.data.q.trim();
  if (query.length < 2) {
    res.status(400).json({ error: "Nhập ít nhất 2 ký tự để tra cứu xe, mã phiên hoặc mã vé." });
    return;
  }
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  const parsedId = /^\d+$/.test(query) ? Number(query) : null;
  const numericId = parsedId !== null && Number.isSafeInteger(parsedId) ? parsedId : null;
  try {
    const [sessions, ticketHits] = await Promise.all([
      db.select({
        id: parkingSessionsTable.id,
        plateNumber: parkingSessionsTable.plateNumber,
        vehicleType: parkingSessionsTable.vehicleType,
        status: parkingSessionsTable.status,
        entryTime: parkingSessionsTable.entryTime,
        exitTime: parkingSessionsTable.exitTime,
        zone: parkingSessionsTable.zone,
      }).from(parkingSessionsTable).where(and(
        eq(parkingSessionsTable.lotId, auth.parkingLotId),
        or(ilike(parkingSessionsTable.plateNumber, pattern), ...(numericId ? [eq(parkingSessionsTable.id, numericId)] : [])),
      )).orderBy(desc(parkingSessionsTable.entryTime)).limit(25),
      db.select({
        id: ticketsTable.id,
        sessionId: ticketsTable.sessionId,
        ticketNumber: ticketsTable.ticketNumber,
        plateNumber: ticketsTable.plateNumber,
        vehicleType: ticketsTable.vehicleType,
        entryTime: ticketsTable.entryTime,
        exitTime: ticketsTable.exitTime,
        zone: ticketsTable.zone,
      }).from(ticketsTable).where(and(
        eq(ticketsTable.lotId, auth.parkingLotId),
        or(ilike(ticketsTable.ticketNumber, pattern), ilike(ticketsTable.plateNumber, pattern)),
      )).orderBy(desc(ticketsTable.entryTime)).limit(25),
    ]);

    const sessionIds = [...new Set([
      ...sessions.map((session) => session.id),
      ...ticketHits.map((ticket) => ticket.sessionId).filter((id): id is number => id !== null),
    ])];
    const relatedTickets = sessionIds.length
      ? await db.select({
        id: ticketsTable.id,
        sessionId: ticketsTable.sessionId,
        ticketNumber: ticketsTable.ticketNumber,
      }).from(ticketsTable).where(and(
        eq(ticketsTable.lotId, auth.parkingLotId),
        inArray(ticketsTable.sessionId, sessionIds),
      )).orderBy(desc(ticketsTable.createdAt)).limit(100)
      : [];
    const sessionById = new Map(sessions.map((session) => [session.id, session]));
    const ticketsBySession = new Map<number, (typeof relatedTickets)[number]>();
    for (const ticket of [...relatedTickets, ...ticketHits]) {
      if (ticket.sessionId !== null && !ticketsBySession.has(ticket.sessionId)) {
        ticketsBySession.set(ticket.sessionId, ticket);
      }
    }

    const results = new Map<number, {
      sessionId: number | null;
      ticketId: number | null;
      ticketNumber: string | null;
      plateNumber: string;
      vehicleType: "motorbike" | "car" | "truck";
      sessionStatus: "active" | "completed" | null;
      entryTime: Date;
      exitTime: Date | null;
      zone: string | null;
    }>();
    for (const session of sessions) {
      const ticket = ticketsBySession.get(session.id);
      results.set(session.id, {
        sessionId: session.id,
        ticketId: ticket?.id ?? null,
        ticketNumber: ticket?.ticketNumber ?? null,
        plateNumber: session.plateNumber,
        vehicleType: session.vehicleType,
        sessionStatus: session.status,
        entryTime: session.entryTime,
        exitTime: session.exitTime,
        zone: session.zone,
      });
    }
    for (const ticket of ticketHits) {
      const session = ticket.sessionId === null ? undefined : sessionById.get(ticket.sessionId);
      if (session) {
        results.set(session.id, {
          sessionId: session.id,
          ticketId: ticket.id,
          ticketNumber: ticket.ticketNumber,
          plateNumber: session.plateNumber,
          vehicleType: session.vehicleType,
          sessionStatus: session.status,
          entryTime: session.entryTime,
          exitTime: session.exitTime,
          zone: session.zone,
        });
      } else {
        results.set(-ticket.id, {
          sessionId: null,
          ticketId: ticket.id,
          ticketNumber: ticket.ticketNumber,
          plateNumber: ticket.plateNumber,
          vehicleType: ticket.vehicleType === "motorbike" || ticket.vehicleType === "truck" ? ticket.vehicleType : "car",
          sessionStatus: null,
          entryTime: ticket.entryTime,
          exitTime: ticket.exitTime,
          zone: ticket.zone,
        });
      }
    }
    const response = [...results.values()]
      .sort((left, right) => right.entryTime.getTime() - left.entryTime.getTime())
      .slice(0, 25);
    res.setHeader("Cache-Control", "no-store");
    res.json(LookupParkingSessionsForStaffResponse.parse(response));
  } catch (error) {
    req.log.error({ error, lotId: auth.parkingLotId }, "Local Operator parking lookup failed");
    res.status(500).json({ error: "Không thể tra cứu xe và lượt gửi lúc này." });
  }
});

async function activePromotionUses(queryable: any, promotionId: number, now: Date): Promise<number> {
  const [result] = await queryable.select({ total: count() })
    .from(pricingPromotionRedemptionsTable)
    .innerJoin(paymentOrdersTable, eq(paymentOrdersTable.id, pricingPromotionRedemptionsTable.paymentOrderId))
    .where(and(
      eq(pricingPromotionRedemptionsTable.promotionId, promotionId),
      or(
        eq(paymentOrdersTable.status, "succeeded"),
        and(eq(paymentOrdersTable.status, "pending"), gt(paymentOrdersTable.expiresAt, now)),
      ),
    ));
  return Number(result?.total ?? 0);
}

router.get("/", async (req, res): Promise<void> => {
  try {
    const query = ListParkingSessionsQueryParams.safeParse(req.query);
    // Scope and filters go into the query before the row limit, so a lot or partner never loses its own sessions
    // behind newer sessions of other lots, and an old active vehicle is still found by status=active.
    const requestedLimit = Number(req.query["limit"]);
    const limit = Number.isInteger(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, 1000) : 100;
    const lots = await db.select().from(parkingLotsTable);
    const lotMap = Object.fromEntries(lots.map(l => [l.id, l.name]));
    const conditions = [];
    if (req.auth?.role === "partner_admin") {
      const partnerLotIds = lots.filter((lot) => lot.partnerId === req.auth?.partnerId).map((lot) => lot.id);
      if (partnerLotIds.length === 0) { res.json([]); return; }
      conditions.push(inArray(parkingSessionsTable.lotId, partnerLotIds));
    }
    if (req.auth?.role === "lot_admin" || req.auth?.role === "staff") {
      if (!req.auth.parkingLotId) { res.json([]); return; }
      conditions.push(eq(parkingSessionsTable.lotId, req.auth.parkingLotId));
    }
    if (query.data?.lotId) conditions.push(eq(parkingSessionsTable.lotId, query.data.lotId));
    if (query.data?.status) conditions.push(eq(parkingSessionsTable.status, query.data.status));
    if (query.data?.plate) conditions.push(ilike(parkingSessionsTable.plateNumber, `%${query.data.plate.replace(/[\\%_]/g, "\\$&")}%`));
    const sessions = await db.select().from(parkingSessionsTable).where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(parkingSessionsTable.entryTime)).limit(limit);

    res.json(sessions.map(s => ({
      ...s,
      businessType: "transient" as const,
      lotName: lotMap[s.lotId] ?? "Unknown",
      fee: s.fee ? parseFloat(s.fee) : null,
    })));
  } catch (err) {
    req.log.error({ err }, "listSessions error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const parsed = CreateParkingSessionBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const blocked = await entryBlockReason(parsed.data.lotId, parsed.data.plateNumber);
    if (blocked) { res.status(blocked.status).json({ error: blocked.error, code: blocked.code }); return; }
    const [session] = await db.insert(parkingSessionsTable).values({
      plateNumber: normalizePlate(parsed.data.plateNumber),
      vehicleType: parsed.data.vehicleType,
      lotId: parsed.data.lotId,
      zone: parsed.data.zone,
      operatorId: parsed.data.operatorId,
      status: "active",
    }).returning();
    const [lot] = await db.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, session.lotId));
    res.status(201).json({ ...session, businessType: "transient", lotName: lot?.name ?? "", fee: null });
  } catch (err) {
    req.log.error({ err }, "createSession error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:id/payment-status", async (req, res): Promise<void> => {
  const auth = req.auth;
  if (!auth || !["staff", "lot_admin", "super_admin"].includes(auth.role)) {
    res.status(403).json({ error: "Không đủ quyền xem trạng thái thanh toán của phiên xe." });
    return;
  }
  const sessionId = Number(req.params.id);
  if (!Number.isSafeInteger(sessionId) || sessionId < 1) {
    res.status(400).json({ error: "Mã phiên xe không hợp lệ." });
    return;
  }
  try {
    const [session] = await db.select({
      id: parkingSessionsTable.id,
      lotId: parkingSessionsTable.lotId,
    }).from(parkingSessionsTable).where(eq(parkingSessionsTable.id, sessionId)).limit(1);
    if (!session) {
      res.status(404).json({ error: "Không tìm thấy phiên xe." });
      return;
    }
    if (auth.role !== "super_admin" && !auth.allowedLotIds.includes(session.lotId)) {
      res.status(403).json({ error: "Phiên xe nằm ngoài phạm vi bãi được cấp." });
      return;
    }
    const [transaction] = await db.select({
      id: transactionsTable.id,
      paymentOrderId: transactionsTable.paymentOrderId,
      paymentMethod: transactionsTable.paymentMethod,
      status: transactionsTable.status,
      amount: transactionsTable.amount,
      updatedAt: transactionsTable.updatedAt,
    }).from(transactionsTable).where(and(
      eq(transactionsTable.sessionId, session.id),
      eq(transactionsTable.lotId, session.lotId),
    )).orderBy(desc(transactionsTable.createdAt), desc(transactionsTable.id)).limit(1);
    let paymentStatus: string | null = transaction?.status ?? null;
    if (transaction?.paymentOrderId) {
      const [order] = await db.select({ status: paymentOrdersTable.status }).from(paymentOrdersTable).where(and(
        eq(paymentOrdersTable.id, transaction.paymentOrderId),
        eq(paymentOrdersTable.sessionId, session.id),
        eq(paymentOrdersTable.lotId, session.lotId),
      )).limit(1);
      paymentStatus = order?.status ?? transaction.status;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      sessionId: session.id,
      transactionId: transaction?.id ?? null,
      paymentOrderId: transaction?.paymentOrderId ?? null,
      paymentMethod: transaction?.paymentMethod ?? null,
      transactionStatus: transaction?.status ?? null,
      paymentStatus: paymentStatus ?? "not_started",
      amount: transaction ? Number(transaction.amount) : null,
      updatedAt: transaction?.updatedAt.toISOString() ?? null,
    });
  } catch (error) {
    req.log.error({ err: error, sessionId }, "parking session payment status lookup failed");
    res.status(500).json({ error: "Không tải được trạng thái thanh toán." });
  }
});

/** A card read at the entry lane a little before the session was saved still belongs to that visit. */
function cardEntryWindowStart(entryTime: Date) {
  return new Date(entryTime.getTime() - 10 * 60_000);
}

router.post("/:id/quote", async (req, res): Promise<void> => {
  const sessionId = Number(req.params.id);
  const body = z.object({ promotionCode: z.string().trim().max(32).optional() }).safeParse(req.body);
  if (!req.auth || !["staff", "lot_admin", "super_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Không đủ quyền báo giá phiên xe." }); return;
  }
  if (!Number.isSafeInteger(sessionId) || sessionId < 1 || !body.success) {
    res.status(400).json({ error: "Mã phiên hoặc mã ưu đãi không hợp lệ." }); return;
  }
  const [session] = await db.select().from(parkingSessionsTable).where(eq(parkingSessionsTable.id, sessionId)).limit(1);
  if (!session || session.status !== "active") { res.status(404).json({ error: "Không tìm thấy phiên xe đang hoạt động." }); return; }
  if (req.auth.role !== "super_admin" && !req.auth.allowedLotIds.includes(session.lotId)) {
    res.status(403).json({ error: "Phiên xe nằm ngoài phạm vi bãi được cấp." }); return;
  }
  const now = new Date();
  const duration = session.duration ?? Math.max(0, Math.floor((now.getTime() - session.entryTime.getTime()) / 60000));
  const monthlyPass = await checkMonthlyPass(db, session.lotId, { plate: session.plateNumber });
  // A valid parking entitlement that covers the fee (resident, employee, VIP, contract…) parks free like a monthly pass (TQ-65).
  const entitlement = monthlyPass.allowed ? null : await entitlementFeeCoverage(db, session.lotId, session.plateNumber)
    ?? await entitlementFeeCoverageByEntry(db, session.lotId, session.plateNumber, cardEntryWindowStart(session.entryTime));
  if ((monthlyPass.allowed || entitlement) && session.fee === null) {
    res.setHeader("Cache-Control", "no-store");
    res.json({ sessionId, ...createPricingSnapshot({ baseAmount: 0, discountAmount: 0 }), currency: "VND", monthlyPass: monthlyPass.found ? monthlyPass : null, entitlement });
    return;
  }
  const baseAmount = await lotParkingFee(db, session.lotId, session.vehicleType, duration);
  let promotion: typeof pricingPromotionsTable.$inferSelect | null = null;
  const code = body.data.promotionCode?.toUpperCase();
  if (code) {
    [promotion] = await db.select().from(pricingPromotionsTable).where(eq(pricingPromotionsTable.code, code)).limit(1);
    if (!promotion || !isPromotionApplicable(promotion, session.lotId, session.vehicleType, now)) {
      res.status(400).json({ error: "Mã ưu đãi không tồn tại, chưa được duyệt, hết hạn hoặc không áp dụng cho bãi/loại xe này." }); return;
    }
    const used = await activePromotionUses(db, promotion.id, now);
    if (!hasPromotionCapacity(used, promotion.maxUses)) {
      res.status(409).json({ error: "Mã ưu đãi đã hết lượt sử dụng." }); return;
    }
  }
  const discountAmount = calculateDiscount(baseAmount, promotion
    ? { discountType: promotion.discountType, discountValue: Number(promotion.discountValue) }
    : null);
  const pricing = createPricingSnapshot({
    baseAmount, discountAmount,
    promotion: promotion ? { id: promotion.id, code: promotion.code, version: promotion.version, name: promotion.name, approvedBy: promotion.approvedBy } : null,
  });
  res.setHeader("Cache-Control", "no-store");
  res.json({ sessionId, ...pricing, currency: "VND", monthlyPass: monthlyPass.found ? monthlyPass : null, entitlement: null });
});

router.post("/:id/exit", async (req, res): Promise<void> => {
  const params = VehicleExitParams.safeParse(req.params);
  const id = params.success ? params.data.id : NaN;
  const idempotencyKey = req.header("Idempotency-Key")?.trim();
  const parsed = VehicleExitBody.safeParse(req.body);

  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid session id" });
    return;
  }
  if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    res.status(400).json({ error: "Idempotency-Key header must contain 8 to 128 characters" });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const momoCredentials = parsed.data.paymentMethod === "qr" ? getMomoCredentials() : null;
  const momoCallbackUrl = parsed.data.paymentMethod === "qr" ? publicMomoCallbackUrl() : null;
  const momoReturnUrl = parsed.data.paymentMethod === "qr" ? publicAppUrl() : null;
  try {
    const attempt = await db.transaction(async (tx) => {
      const [existingByKey] = await tx.select().from(transactionsTable)
        .where(eq(transactionsTable.idempotencyKey, idempotencyKey))
        .for("update");
      if (existingByKey) {
        if (existingByKey.sessionId !== id || existingByKey.paymentMethod !== parsed.data.paymentMethod) {
          return { conflict: "Idempotency-Key is already used for a different payment" } as const;
        }
        const [session] = await tx.select().from(parkingSessionsTable)
          .where(eq(parkingSessionsTable.id, id));
        const [order] = existingByKey.paymentOrderId
          ? await tx.select().from(paymentOrdersTable).where(eq(paymentOrdersTable.id, existingByKey.paymentOrderId))
          : [];
        return { transaction: existingByKey, order, session, created: false } as const;
      }

      const [session] = await tx.select().from(parkingSessionsTable)
        .where(eq(parkingSessionsTable.id, id))
        .for("update");
      if (!session) return { notFound: true } as const;

      // A retry may have checked the key before waiting on the session lock.
      // Recheck after acquiring the lock so concurrent retries return the same attempt.
      const [concurrentRetry] = await tx.select().from(transactionsTable)
        .where(eq(transactionsTable.idempotencyKey, idempotencyKey));
      if (concurrentRetry) {
        if (concurrentRetry.sessionId !== id || concurrentRetry.paymentMethod !== parsed.data.paymentMethod) {
          return { conflict: "Idempotency-Key is already used for a different payment" } as const;
        }
        const [order] = concurrentRetry.paymentOrderId
          ? await tx.select().from(paymentOrdersTable).where(eq(paymentOrdersTable.id, concurrentRetry.paymentOrderId))
          : [];
        return { transaction: concurrentRetry, order, session, created: false } as const;
      }
      if (session.status === "completed") return { conflict: "Session is already completed" } as const;

      const [openAttempt] = await tx.select().from(transactionsTable)
        .where(and(
          eq(transactionsTable.sessionId, id),
          inArray(transactionsTable.status, ["pending", "succeeded", "refunded"]),
        ))
        .for("update");
      if (openAttempt) return { conflict: "A payment attempt is already awaiting confirmation" } as const;

      const [lot] = await tx.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, session.lotId));
      if (!lot) return { notFound: true } as const;
      const paymentAllowed = lot.paymentMode === "cash_qr"
        ? parsed.data.paymentMethod === "cash" || parsed.data.paymentMethod === "qr"
        : lot.paymentMode === "cash"
          ? parsed.data.paymentMethod === "cash"
          : lot.paymentMode === "qr"
            ? parsed.data.paymentMethod === "qr"
            : false;
      if (!paymentAllowed) return { paymentModeMismatch: true } as const;
      const exitTime = session.exitTime ?? new Date();
      const durationMinutes = session.duration
        ?? Math.max(0, Math.floor((exitTime.getTime() - session.entryTime.getTime()) / 60000));
      let pricingSnapshot: ReturnType<typeof createPricingSnapshot> & { monthlyPassId?: number; monthlyPassNumber?: string; entitlementId?: number; entitlementCode?: string; entitlementType?: string };
      let fee: number;
      const monthlyPass = session.fee === null ? await checkMonthlyPass(tx, session.lotId, { plate: session.plateNumber }) : null;
      const entitlement = session.fee === null && !monthlyPass?.allowed
        ? await entitlementFeeCoverage(tx, session.lotId, session.plateNumber)
          ?? await entitlementFeeCoverageByEntry(tx, session.lotId, session.plateNumber, cardEntryWindowStart(session.entryTime))
        : null;
      if (monthlyPass?.allowed && monthlyPass.pass) {
        pricingSnapshot = {
          ...createPricingSnapshot({ baseAmount: 0, discountAmount: 0 }),
          monthlyPassId: monthlyPass.pass.id,
          monthlyPassNumber: monthlyPass.pass.ticketNumber,
        };
        fee = 0;
      } else if (entitlement) {
        // TQ-65: the vehicle leaves on a parking entitlement that covers the fee; the snapshot keeps which one.
        pricingSnapshot = {
          ...createPricingSnapshot({ baseAmount: 0, discountAmount: 0 }),
          entitlementId: entitlement.entitlementId,
          entitlementCode: entitlement.entitlementCode,
          entitlementType: entitlement.entitlementType,
        };
        fee = 0;
      } else if (session.fee === null) {
        const baseAmount = await lotParkingFee(tx, session.lotId, session.vehicleType, durationMinutes);
        let promotion: typeof pricingPromotionsTable.$inferSelect | null = null;
        const code = parsed.data.promotionCode?.toUpperCase();
        if (code) {
          [promotion] = await tx.select().from(pricingPromotionsTable)
            .where(eq(pricingPromotionsTable.code, code)).for("update");
          const now = new Date();
          if (!promotion || !isPromotionApplicable(promotion, session.lotId, session.vehicleType, now)) {
            return { invalidPromotion: "Mã ưu đãi không hợp lệ hoặc không áp dụng cho bãi/loại xe này." } as const;
          }
          const used = await activePromotionUses(tx, promotion.id, now);
          if (!hasPromotionCapacity(used, promotion.maxUses)) {
            return { invalidPromotion: "Mã ưu đãi đã hết lượt sử dụng." } as const;
          }
        }
        const discountAmount = calculateDiscount(baseAmount, promotion
          ? { discountType: promotion.discountType, discountValue: Number(promotion.discountValue) }
          : null);
        pricingSnapshot = createPricingSnapshot({
          baseAmount, discountAmount,
          promotion: promotion ? { id: promotion.id, code: promotion.code, version: promotion.version, name: promotion.name, approvedBy: promotion.approvedBy } : null,
        });
        fee = pricingSnapshot.totalAmount;
      } else {
        const [priorOrder] = await tx.select().from(paymentOrdersTable)
          .where(eq(paymentOrdersTable.sessionId, id)).orderBy(desc(paymentOrdersTable.createdAt)).limit(1);
        pricingSnapshot = (priorOrder?.pricingSnapshot as ReturnType<typeof createPricingSnapshot> | null)
          ?? createPricingSnapshot({ baseAmount: Number(session.fee), discountAmount: 0 });
        if (parsed.data.promotionCode && parsed.data.promotionCode.toUpperCase() !== pricingSnapshot.promotionCode) {
          return { conflict: "Phiên đã khóa mức phí; không thể đổi mã ưu đãi sau lần tính đầu tiên." } as const;
        }
        fee = Number(session.fee);
      }
      if (fee > 0 && parsed.data.paymentMethod === "qr" && (!momoCredentials || !momoCallbackUrl || !momoReturnUrl)) {
        return { qrUnavailable: true } as const;
      }
      // MoMo captureWallet accepts whole VND amounts from 1,000 to 50,000,000.
      if (fee > 0 && parsed.data.paymentMethod === "qr" && (!Number.isSafeInteger(fee) || fee < 1000 || fee > 50_000_000)) {
        return { invalidQrAmount: true } as const;
      }
      const feeAmount = fee.toFixed(2);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
      const orderReference = `PARKOS-${session.lotId}-${randomUUID()}`;
      const [order] = await tx.insert(paymentOrdersTable).values({
        orderReference,
        sessionId: id,
        lotId: session.lotId,
        partnerId: lot.partnerId,
        paymentMethod: parsed.data.paymentMethod,
        amount: feeAmount,
        pricingSnapshot,
        currency: "VND",
        status: fee === 0 ? "succeeded" : "pending",
        providerId: parsed.data.paymentMethod === "qr" && fee > 0 ? "momo" : null,
        expiresAt,
      }).returning();
      const publicToken = createDriverPaymentToken(order.id, order.orderReference);
      await tx.update(paymentOrdersTable).set({
        publicTokenHash: hashDriverPaymentToken(publicToken),
        publicTokenExpiresAt: new Date(expiresAt.getTime() + 30 * 24 * 60 * 60 * 1000),
      }).where(eq(paymentOrdersTable.id, order.id));

      const [updatedSession] = await tx.update(parkingSessionsTable).set({
        exitTime,
        duration: durationMinutes,
        fee: feeAmount,
        paymentMethod: parsed.data.paymentMethod,
        status: "active",
      }).where(eq(parkingSessionsTable.id, id)).returning();

      const [payment] = await tx.insert(transactionsTable).values({
        sessionId: id,
        paymentOrderId: order.id,
        lotId: session.lotId,
        partnerId: lot.partnerId,
        amount: feeAmount,
        paymentMethod: parsed.data.paymentMethod,
        status: fee === 0 ? "succeeded" : "pending",
        providerStatus: fee === 0 ? pricingSnapshot.monthlyPassId ? "monthly_pass" : pricingSnapshot.entitlementId ? "parking_entitlement" : pricingSnapshot.promotionId !== null ? "promotion_free" : "zero_balance" : null,
        providerPayload: fee === 0 ? { source: pricingSnapshot.monthlyPassId ? "monthly_pass" : pricingSnapshot.entitlementId ? "parking_entitlement" : pricingSnapshot.promotionId !== null ? "approved_promotion" : "zero_balance_pricing", pricingSnapshot } : null,
        idempotencyKey,
      }).returning();
      if (pricingSnapshot.promotionId !== null) {
        await tx.insert(pricingPromotionRedemptionsTable).values({
          promotionId: pricingSnapshot.promotionId,
          promotionVersion: pricingSnapshot.promotionVersion!,
          sessionId: id,
          paymentOrderId: order.id,
          snapshot: pricingSnapshot,
        });
        await tx.insert(apiAuditLogsTable).values({
          actorUserId: req.auth?.userId ?? null,
          action: "pricing.promotion.reserved",
          resource: "pricing_promotion",
          resourceId: String(pricingSnapshot.promotionId),
          outcome: JSON.stringify({ sessionId: id, paymentOrderId: order.id, pricingSnapshot }),
        });
      }

      return { transaction: payment, order, session: updatedSession, created: true } as const;
    });

    if ("notFound" in attempt) {
      res.status(404).json({ error: "Session or parking lot not found" });
      return;
    }
    if ("conflict" in attempt) {
      res.status(409).json({ error: attempt.conflict });
      return;
    }
    if ("paymentModeMismatch" in attempt) {
      res.status(409).json({ error: "Phương thức thanh toán này không được bật cho bãi xe." });
      return;
    }
    if ("qrUnavailable" in attempt) {
      res.status(503).json({ error: "QR chưa được tích hợp đầy đủ: MoMo credentials hoặc domain callback chưa được cấu hình." });
      return;
    }
    if ("invalidQrAmount" in attempt) {
      res.status(400).json({ error: "Số tiền QR phải từ 1.000 đến 50.000.000 VND theo giới hạn MoMo." });
      return;
    }
    if ("invalidPromotion" in attempt) {
      res.status(409).json({ error: attempt.invalidPromotion });
      return;
    }
    if (!attempt.session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }

    if (parsed.data.paymentMethod === "qr" && attempt.created && attempt.order && Number(attempt.order.amount) > 0 && momoCredentials && momoCallbackUrl && momoReturnUrl) {
      const amount = Number(attempt.order.amount);
      const requestId = attempt.order.orderReference.replace(/^PARKOS-/, "");
      try {
        const providerResponse = await createMomoQr({
          orderId: attempt.order.orderReference,
          amount,
          requestId,
          callbackUrl: momoCallbackUrl,
          redirectUrl: momoReturnUrl,
        }, momoCredentials);
        await db.transaction(async (tx) => {
          await tx.insert(paymentQrCodesTable).values({
            paymentOrderId: attempt.order!.id,
            providerId: "momo",
            providerReference: attempt.order!.orderReference,
            qrPayload: providerResponse.qrCodeUrl ?? null,
            qrImageUrl: null,
            expiresAt: attempt.order!.expiresAt,
          }).onConflictDoNothing();
          await tx.update(transactionsTable).set({
            providerPayload: {
              provider: "momo",
              requestId,
              payUrl: providerResponse.payUrl ?? null,
              responseTime: (providerResponse as typeof providerResponse & { responseTime?: number }).responseTime ?? null,
            },
            providerStatus: "qr_issued",
            updatedAt: new Date(),
          }).where(eq(transactionsTable.id, attempt.transaction.id));
        });
      } catch (providerError) {
        req.log.error({ err: providerError, paymentOrderId: attempt.order.id }, "MoMo QR issuance failed or is awaiting status verification");
        res.status(502).json({
          error: "Chưa nhận được QR xác thực từ MoMo. Yêu cầu vẫn đang chờ; hãy tra cứu trạng thái trước khi thử thanh toán lại.",
          paymentOrderId: attempt.order.id,
        });
        return;
      }
    }

    const [lot] = await db.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, attempt.session.lotId));
    const transaction = attempt.transaction;
    const response: ParkingExitResult = {
      ...attempt.session,
      businessType: "transient",
      lotName: lot?.name ?? "",
      fee: Number(transaction.amount),
      paymentMethod: transaction.paymentMethod,
      payment: {
        transactionId: transaction.id,
        paymentOrderId: attempt.order?.id ?? transaction.paymentOrderId,
        orderReference: attempt.order?.orderReference ?? null,
        expiresAt: attempt.order?.expiresAt ?? null,
        status: transaction.status,
        idempotencyKey: transaction.idempotencyKey,
        amount: Number(transaction.amount),
        currency: "VND",
        paymentMethod: transaction.paymentMethod,
        providerPaymentId: transaction.providerPaymentId,
      },
    };
    res.status(202).json(response);
  } catch (err) {
    req.log.error({ err }, "vehicleExit payment initialization error");
    if (typeof err === "object" && err !== null && "code" in err && err.code === "23505") {
      res.status(409).json({ error: "Idempotency-Key has already been used" });
      return;
    }
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/:id/cash-payment/confirm", async (req, res): Promise<void> => {
  if (!req.auth || !["staff", "lot_admin", "super_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Không đủ quyền ghi nhận thanh toán tiền mặt." });
    return;
  }
  const sessionId = Number(req.params.id);
  const parsed = z.object({
    transactionId: z.number().int().positive(),
    reason: z.string().trim().min(8).max(300),
    receiptReference: z.string().trim().max(100).optional(),
  }).safeParse(req.body);
  if (!Number.isSafeInteger(sessionId) || sessionId < 1 || !parsed.success) {
    res.status(400).json({ error: "Cần phiên, giao dịch và lý do/biên nhận hợp lệ." });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const recordDenial = async (reasonCode: CashConfirmationDenialReasonCode, message: string) => {
        await tx.insert(apiAuditLogsTable).values({
          actorUserId: req.auth!.userId,
          action: "parking.cash_payment.confirmation_denied",
          resource: "parking_session",
          resourceId: String(sessionId),
          outcome: JSON.stringify({ transactionId: parsed.data.transactionId, reasonCode }),
        });
        return { conflict: message, reasonCode } as const;
      };
      const [session] = await tx.select().from(parkingSessionsTable).where(eq(parkingSessionsTable.id, sessionId)).for("update");
      if (!session || session.status !== "active") return recordDenial("session_inactive", "Phiên xe không còn hoạt động.");
      if (req.auth!.role !== "super_admin" && !req.auth!.allowedLotIds.includes(session.lotId)) return recordDenial("lot_scope_denied", "Phiên xe nằm ngoài phạm vi bãi được cấp.");
      const [lot] = await tx.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, session.lotId));
      if (!lot || !["cash", "cash_qr"].includes(lot.paymentMode)) return recordDenial("cash_disabled", "Bãi xe không cho phép thanh toán tiền mặt.");
      const [payment] = await tx.select().from(transactionsTable).where(and(
        eq(transactionsTable.id, parsed.data.transactionId), eq(transactionsTable.sessionId, sessionId),
        eq(transactionsTable.lotId, session.lotId), eq(transactionsTable.paymentMethod, "cash"),
      )).for("update");
      if (!payment || payment.status !== "pending" || !payment.paymentOrderId) return recordDenial("transaction_not_pending", "Không tìm thấy giao dịch tiền mặt đang chờ xác nhận.");
      const [order] = await tx.select().from(paymentOrdersTable).where(and(
        eq(paymentOrdersTable.id, payment.paymentOrderId), eq(paymentOrdersTable.sessionId, sessionId),
        eq(paymentOrdersTable.lotId, session.lotId), eq(paymentOrdersTable.paymentMethod, "cash"),
        eq(paymentOrdersTable.status, "pending"),
      )).for("update");
      if (!order || Number(order.amount) !== Number(payment.amount) || Number(payment.amount) !== Number(session.fee ?? -1)) {
        return recordDenial("amount_mismatch", "Số tiền giao dịch không khớp phí phiên xe.");
      }
      let operatorShiftId: number | null = null;
      if (req.auth!.role === "staff") {
        const [shift] = await tx.select({ id: cashierShiftsTable.id }).from(cashierShiftsTable).where(and(
          eq(cashierShiftsTable.operatorUserId, req.auth!.userId),
          eq(cashierShiftsTable.lotId, session.lotId),
          eq(cashierShiftsTable.status, "open"),
        )).for("update");
        if (!shift) return recordDenial("cashier_shift_required", "Mở ca của bạn trước khi xác nhận tiền mặt.");
        operatorShiftId = shift.id;
      }
      const now = new Date();
      const [updated] = await tx.update(transactionsTable).set({
        status: "succeeded", providerStatus: "manual_cash_confirmed",
        operatorShiftId,
        providerPayload: {
          source: "operator_cash_confirmation",
          actorUserId: req.auth!.userId,
          confirmedAt: now.toISOString(),
          reason: parsed.data.reason,
          receiptReference: parsed.data.receiptReference ?? null,
        },
        updatedAt: now,
      }).where(eq(transactionsTable.id, payment.id)).returning();
      await tx.update(paymentOrdersTable).set({ status: "succeeded", updatedAt: now }).where(eq(paymentOrdersTable.id, order.id));
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId, action: "parking.cash_payment.confirmed", resource: "parking_session",
        resourceId: String(sessionId), outcome: JSON.stringify({ result: "success", reason: parsed.data.reason, receiptReference: parsed.data.receiptReference ?? null, operatorShiftId }),
      });
      return { payment: updated, orderId: order.id };
    });
    if ("conflict" in result) {
      res.status(409).json({ error: result.conflict, reasonCode: result.reasonCode, audited: true });
      return;
    }
    res.json({ transactionId: result.payment.id, paymentOrderId: result.orderId, status: result.payment.status, amount: Number(result.payment.amount) });
  } catch (error) {
    req.log.error({ err: error }, "manual cash payment confirmation failed");
    res.status(500).json({ error: "Không thể ghi nhận thanh toán tiền mặt." });
  }
});

const exitAuthorizationBody = z.object({
  laneKey: z.string().min(1).max(100),
  gateId: z.number().int().positive(),
});
const reasonBody = z.object({ reason: z.string().trim().min(8).max(500) });

router.post("/:id/exit-authorization", async (req, res): Promise<void> => {
  const sessionId = Number(req.params.id);
  const idempotencyKey = req.header("Idempotency-Key")?.trim();
  const parsed = exitAuthorizationBody.safeParse(req.body);
  if (!Number.isSafeInteger(sessionId) || sessionId < 1 || !idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128 || !parsed.success) {
    res.status(400).json({ error: "Phiên, làn, cổng hoặc Idempotency-Key không hợp lệ." });
    return;
  }
  if (!req.auth) { res.status(401).json({ error: "Cần đăng nhập." }); return; }
  try {
    const result = await db.transaction(async (tx) => {
      const [prior] = await tx.select().from(exitAuthorizationsTable).where(eq(exitAuthorizationsTable.idempotencyKey, idempotencyKey)).for("update");
      if (prior) return prior.sessionId === sessionId && prior.gateId === parsed.data.gateId && prior.laneKey === parsed.data.laneKey
        ? { authorization: prior, duplicate: true as const } : { conflict: true as const };
      const [session] = await tx.select().from(parkingSessionsTable).where(eq(parkingSessionsTable.id, sessionId)).for("update");
      if (!session || session.status !== "active") return { missing: true as const };
      const [gate] = await tx.select().from(parkingGatesTable).where(and(
        eq(parkingGatesTable.id, parsed.data.gateId), eq(parkingGatesTable.lotId, session.lotId),
        eq(parkingGatesTable.laneKey, parsed.data.laneKey),
      ));
      if (!gate || (gate.gateType !== "exit" && gate.gateType !== "both") || !gate.deviceId) return { gateMismatch: true as const };
      const [controller] = await tx.select().from(devicesTable).where(and(
        eq(devicesTable.id, gate.deviceId), eq(devicesTable.lotId, session.lotId), eq(devicesTable.type, "barrier"),
      ));
      if (!controller) return { gateMismatch: true as const };
      const [order] = await tx.select().from(paymentOrdersTable).where(and(
        eq(paymentOrdersTable.sessionId, sessionId), eq(paymentOrdersTable.lotId, session.lotId),
      )).orderBy(desc(paymentOrdersTable.createdAt)).limit(1);
      const [payment] = order ? await tx.select().from(transactionsTable).where(and(
        eq(transactionsTable.paymentOrderId, order.id), eq(transactionsTable.sessionId, sessionId),
      )).limit(1) : [];
      // A fully paid, system-verified session does not need a second person: it is approved automatically.
      // Unpaid / exception exits still wait for a Site Admin (set EXIT_AUTO_APPROVE_PAID=false to always require one).
      const paymentVerified = process.env.EXIT_AUTO_APPROVE_PAID !== "false" && Boolean(
        order && payment && order.status === "succeeded" && payment.status === "succeeded"
        && Number(payment.amount) === Number(order.amount) && Number(payment.amount) === Number(session.fee ?? 0));
      const [authorization] = await tx.insert(exitAuthorizationsTable).values({
        sessionId, lotId: session.lotId, laneKey: parsed.data.laneKey, gateId: gate.id,
        controllerDeviceId: controller.id, paymentOrderId: order?.id ?? null, transactionId: payment?.id ?? null,
        idempotencyKey, requestedBy: req.auth!.userId,
        gatewayState: "not_configured",
        ...(paymentVerified ? { status: "manual_approved" as const, approvalReason: "Tự động duyệt: thanh toán đã được hệ thống xác minh đủ số tiền." } : {}),
      }).returning();
      if (paymentVerified) {
        await tx.insert(exitAuthorizationEventsTable).values({
          authorizationId: authorization.id, eventKey: `${authorization.id}:approved`,
          eventType: "auto_approved_payment_verified", actorUserId: req.auth!.userId,
          reason: "Thanh toán đã xác minh đủ số tiền.",
          details: { paymentVerified: true, paymentOverride: false, paymentOrderId: order!.id, transactionId: payment!.id },
        }).onConflictDoNothing();
      }
      await tx.insert(exitAuthorizationEventsTable).values({
        authorizationId: authorization.id, eventKey: `${idempotencyKey}:requested`,
        eventType: "authorization_requested", actorUserId: req.auth!.userId,
        details: { laneKey: parsed.data.laneKey, gateId: gate.id, controllerDeviceId: controller.id, gatewayCommandSent: false },
      });
      return { authorization, duplicate: false as const };
    });
    if ("missing" in result) { res.status(409).json({ error: "Phiên xe không còn hoạt động." }); return; }
    if ("gateMismatch" in result) { res.status(409).json({ error: "Cổng không khớp bãi/làn hoặc chưa gắn đúng controller barrier." }); return; }
    if ("conflict" in result) { res.status(409).json({ error: "Idempotency-Key đã được dùng cho yêu cầu khác." }); return; }
    res.status(result.duplicate ? 200 : 201).json(result.authorization);
  } catch (error) {
    req.log.error({ err: error }, "exit authorization request failed");
    res.status(409).json({ error: "Đã có yêu cầu ra đang mở cho phiên hoặc cổng này." });
  }
});

router.get("/:id/exit-authorization", async (req, res): Promise<void> => {
  const sessionId = Number(req.params.id);
  const [authorization] = await db.select().from(exitAuthorizationsTable)
    .where(eq(exitAuthorizationsTable.sessionId, sessionId)).orderBy(desc(exitAuthorizationsTable.createdAt)).limit(1);
  if (!authorization) { res.status(404).json({ error: "Chưa có yêu cầu quyền ra." }); return; }
  const events = await db.select().from(exitAuthorizationEventsTable)
    .where(eq(exitAuthorizationEventsTable.authorizationId, authorization.id)).orderBy(exitAuthorizationEventsTable.occurredAt);
  res.json({ ...authorization, events, manualOnly: true });
});

router.get("/:id/exit-authorization/gates", async (req, res): Promise<void> => {
  const sessionId = Number(req.params.id);
  const [session] = await db.select({ lotId: parkingSessionsTable.lotId, status: parkingSessionsTable.status })
    .from(parkingSessionsTable).where(eq(parkingSessionsTable.id, sessionId));
  if (!session || session.status !== "active") { res.status(404).json({ error: "Phiên xe không hoạt động." }); return; }
  const gates = await db.select({
    id: parkingGatesTable.id, name: parkingGatesTable.name, laneKey: parkingGatesTable.laneKey,
    gateType: parkingGatesTable.gateType, deviceId: parkingGatesTable.deviceId,
  }).from(parkingGatesTable).innerJoin(devicesTable, eq(parkingGatesTable.deviceId, devicesTable.id))
    .where(and(eq(parkingGatesTable.lotId, session.lotId), eq(devicesTable.type, "barrier")));
  res.json(gates.filter((gate) => (gate.gateType === "exit" || gate.gateType === "both") && gate.laneKey));
});

router.post("/:id/exit-authorization/:authorizationId/approve", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "lot_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Chỉ Super Admin hoặc Site Admin được duyệt quyền ra thủ công." }); return;
  }
  const parsed = reasonBody.safeParse(req.body);
  const sessionId = Number(req.params.id);
  const authorizationId = Number(req.params.authorizationId);
  if (!parsed.success || !Number.isSafeInteger(sessionId) || !Number.isSafeInteger(authorizationId)) {
    res.status(400).json({ error: "Cần ghi rõ lý do duyệt." }); return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [authorization] = await tx.select().from(exitAuthorizationsTable).where(and(
        eq(exitAuthorizationsTable.id, authorizationId), eq(exitAuthorizationsTable.sessionId, sessionId),
      )).for("update");
      if (!authorization || authorization.status !== "pending_manual_review" || authorization.requestedBy === req.auth!.userId) return null;
      const [payment] = authorization.transactionId && authorization.paymentOrderId ? await tx.select().from(transactionsTable).where(and(
        eq(transactionsTable.id, authorization.transactionId), eq(transactionsTable.paymentOrderId, authorization.paymentOrderId),
        eq(transactionsTable.sessionId, sessionId), eq(transactionsTable.lotId, authorization.lotId), eq(transactionsTable.status, "succeeded"),
      )).limit(1) : [];
      const [order] = authorization.paymentOrderId ? await tx.select().from(paymentOrdersTable).where(and(
        eq(paymentOrdersTable.id, authorization.paymentOrderId), eq(paymentOrdersTable.sessionId, sessionId),
        eq(paymentOrdersTable.lotId, authorization.lotId), eq(paymentOrdersTable.status, "succeeded"),
      )).limit(1) : [];
      const [session] = await tx.select().from(parkingSessionsTable).where(eq(parkingSessionsTable.id, sessionId));
      const paid = Boolean(payment && order && Number(payment.amount) === Number(session?.fee ?? 0)
        && Number(order.amount) === Number(payment.amount));
      if (!paid && Number(session?.fee ?? -1) !== 0 && parsed.data.reason.trim().length < 16) return "payment_override_reason";
      const [updated] = await tx.update(exitAuthorizationsTable).set({
        status: "manual_approved", approvedBy: req.auth!.userId, approvalReason: parsed.data.reason,
        transactionId: payment?.id ?? null, updatedAt: new Date(),
      }).where(eq(exitAuthorizationsTable.id, authorization.id)).returning();
      await tx.insert(exitAuthorizationEventsTable).values({
        authorizationId: authorization.id, eventKey: `${authorization.id}:approved`,
        eventType: "manual_approved", actorUserId: req.auth!.userId, reason: parsed.data.reason,
        details: { paymentVerified: paid, paymentOverride: !paid, gatewayState: "not_configured" },
      }).onConflictDoNothing();
      return updated;
    });
    if (!result) { res.status(409).json({ error: "Yêu cầu không còn chờ duyệt hoặc người yêu cầu không thể tự duyệt." }); return; }
    if (result === "payment_override_reason") { res.status(400).json({ error: "Thanh toán chưa xác minh; cần ghi rõ lý do ngoại lệ (tối thiểu 16 ký tự)." }); return; }
    res.json(result);
  } catch (error) {
    req.log.error({ err: error }, "exit authorization approval failed");
    res.status(500).json({ error: "Không thể lưu phê duyệt." });
  }
});

router.post("/:id/exit-authorization/:authorizationId/barrier-open", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "lot_admin", "staff"].includes(req.auth.role)) { res.status(403).json({ error: "Không đủ quyền xác nhận." }); return; }
  const parsed = reasonBody.safeParse(req.body);
  const sessionId = Number(req.params.id), authorizationId = Number(req.params.authorizationId);
  if (!parsed.success) { res.status(400).json({ error: "Cần ghi rõ cách xác minh barie đã mở." }); return; }
  const result = await db.transaction(async (tx) => {
    const [auth] = await tx.select().from(exitAuthorizationsTable).where(and(eq(exitAuthorizationsTable.id, authorizationId), eq(exitAuthorizationsTable.sessionId, sessionId))).for("update");
    if (!auth || auth.status !== "manual_approved") return null;
    const [updated] = await tx.update(exitAuthorizationsTable).set({ status: "barrier_open_confirmed", barrierOpenedBy: req.auth!.userId, updatedAt: new Date() }).where(eq(exitAuthorizationsTable.id, auth.id)).returning();
    await tx.insert(exitAuthorizationEventsTable).values({ authorizationId: auth.id, eventKey: `${auth.id}:barrier-open`, eventType: "manual_barrier_open_confirmed", actorUserId: req.auth!.userId, reason: parsed.data.reason, details: { gatewayCommandSent: false, gatewayAck: false } }).onConflictDoNothing();
    return updated;
  });
  if (!result) { res.status(409).json({ error: "Cần duyệt quyền ra trước khi xác nhận barie mở." }); return; }
  // Exit approved and confirmed by the operator: send the open command to the lane barrier.
  const barrier = await requestBarrierOpen({ lotId: result.lotId, gateId: result.gateId, reason: "exit_approved", referenceId: String(result.id), requestedBy: req.auth.userId })
    .catch((err) => { req.log.warn({ err }, "barrier open request failed"); return null; });
  if (barrier?.status === "queued") {
    await db.update(exitAuthorizationEventsTable).set({ details: { gatewayCommandSent: true, gatewayAck: false, barrierCommandId: barrier.commandId } })
      .where(eq(exitAuthorizationEventsTable.eventKey, `${result.id}:barrier-open`)).catch(() => undefined);
  }
  res.json({ ...result, barrier });
});

router.post("/:id/exit-authorization/:authorizationId/simulate-open", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "lot_admin", "staff"].includes(req.auth.role)) {
    res.status(403).json({ error: "Không đủ quyền chạy mô phỏng gateway." });
    return;
  }
  const sessionId = Number(req.params.id), authorizationId = Number(req.params.authorizationId);
  const parsed = reasonBody.safeParse(req.body);
  if (!Number.isSafeInteger(sessionId) || !Number.isSafeInteger(authorizationId) || !parsed.success) {
    res.status(400).json({ error: "Cần phiên, yêu cầu quyền ra và lý do mô phỏng hợp lệ." });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [auth] = await tx.select().from(exitAuthorizationsTable).where(and(
      eq(exitAuthorizationsTable.id, authorizationId), eq(exitAuthorizationsTable.sessionId, sessionId),
    )).for("update");
    if (!auth || !["pending_manual_review", "manual_approved"].includes(auth.status)) return null;
    if (req.auth!.role !== "super_admin" && !req.auth!.allowedLotIds.includes(auth.lotId)) return null;
    const [session] = await tx.select().from(parkingSessionsTable).where(and(
      eq(parkingSessionsTable.id, sessionId), eq(parkingSessionsTable.status, "active"),
    )).for("update");
    const [payment] = auth.transactionId ? await tx.select().from(transactionsTable).where(and(
      eq(transactionsTable.id, auth.transactionId), eq(transactionsTable.sessionId, sessionId),
      eq(transactionsTable.lotId, auth.lotId), eq(transactionsTable.status, "succeeded"),
    )).limit(1) : [];
    const [order] = auth.paymentOrderId ? await tx.select().from(paymentOrdersTable).where(and(
      eq(paymentOrdersTable.id, auth.paymentOrderId), eq(paymentOrdersTable.sessionId, sessionId),
      eq(paymentOrdersTable.lotId, auth.lotId), eq(paymentOrdersTable.status, "succeeded"),
    )).limit(1) : [];
    const paid = Boolean(session && payment && order
      && Number(payment.amount) === Number(session.fee ?? -1)
      && Number(order.amount) === Number(payment.amount));
    if (!auth || !session || !paid) return null;
    const now = new Date();
    const [updated] = await tx.update(exitAuthorizationsTable).set({
      status: "barrier_open_confirmed", gatewayState: "simulated_acknowledged",
      approvedBy: req.auth!.userId, approvalReason: `SIMULATION: ${parsed.data.reason}`,
      barrierOpenedBy: req.auth!.userId, updatedAt: now,
    }).where(eq(exitAuthorizationsTable.id, auth.id)).returning();
    await tx.insert(exitAuthorizationEventsTable).values({
      authorizationId: auth.id, eventKey: `${auth.id}:simulated-gateway-open`,
      eventType: "simulated_gateway_open_acknowledged", actorUserId: req.auth!.userId,
      reason: parsed.data.reason,
      details: { simulation: true, hardwareCommandSent: false, simulatedCommand: "open_barrier", simulatedAck: true, paymentVerified: true },
    }).onConflictDoNothing();
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: req.auth!.userId, action: "parking.exit.simulated_gateway_open",
      resource: "exit_authorization", resourceId: String(auth.id), outcome: "success",
    });
    return updated;
  });
  if (!result) { res.status(409).json({ error: "Cần phiên còn hoạt động, thanh toán đúng số tiền và quyền ra đang chờ." }); return; }
  res.json({ ...result, simulation: true, hardwareCommandSent: false, simulatedAck: true });
});

router.post("/:id/exit-authorization/:authorizationId/vehicle-passed", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "lot_admin", "staff"].includes(req.auth.role)) { res.status(403).json({ error: "Không đủ quyền xác nhận." }); return; }
  const parsed = reasonBody.safeParse(req.body);
  const sessionId = Number(req.params.id), authorizationId = Number(req.params.authorizationId);
  if (!parsed.success) { res.status(400).json({ error: "Cần xác nhận xe đã qua cảm biến hoặc nêu rõ xác minh thủ công." }); return; }
  const result = await db.transaction(async (tx) => {
    const [auth] = await tx.select().from(exitAuthorizationsTable).where(and(eq(exitAuthorizationsTable.id, authorizationId), eq(exitAuthorizationsTable.sessionId, sessionId))).for("update");
    if (!auth || auth.status !== "barrier_open_confirmed") return null;
    const [session] = await tx.select().from(parkingSessionsTable).where(eq(parkingSessionsTable.id, sessionId)).for("update");
    if (!session || session.status !== "active") return null;
    const passedAt = new Date();
    const [updated] = await tx.update(exitAuthorizationsTable).set({ status: "completed", vehiclePassedBy: req.auth!.userId, updatedAt: passedAt }).where(eq(exitAuthorizationsTable.id, auth.id)).returning();
    await tx.update(parkingSessionsTable).set({
      status: "completed", exitTime: passedAt,
      duration: session.duration ?? Math.max(0, Math.floor((passedAt.getTime() - session.entryTime.getTime()) / 60000)),
    }).where(eq(parkingSessionsTable.id, sessionId));
    await tx.insert(exitAuthorizationEventsTable).values({ authorizationId: auth.id, eventKey: `${auth.id}:vehicle-passed`, eventType: "manual_vehicle_passed_confirmed", actorUserId: req.auth!.userId, reason: parsed.data.reason, details: { sensorConfirmed: false, source: "manual_attestation" } }).onConflictDoNothing();
    return updated;
  });
  if (!result) { res.status(409).json({ error: "Chỉ có thể hoàn tất sau xác nhận barie mở và phiên xe còn hoạt động." }); return; }
  res.json(result);
});

router.post("/:id/exit-authorization/:authorizationId/device-error", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "lot_admin", "staff"].includes(req.auth.role)) { res.status(403).json({ error: "Không đủ quyền ghi nhận sự cố." }); return; }
  const parsed = reasonBody.safeParse(req.body);
  const sessionId = Number(req.params.id), authorizationId = Number(req.params.authorizationId);
  if (!parsed.success) { res.status(400).json({ error: "Cần ghi rõ lỗi barie/controller." }); return; }
  const result = await db.transaction(async (tx) => {
    const [auth] = await tx.select().from(exitAuthorizationsTable).where(and(eq(exitAuthorizationsTable.id, authorizationId), eq(exitAuthorizationsTable.sessionId, sessionId))).for("update");
    if (!auth || !["pending_manual_review", "manual_approved"].includes(auth.status)) return null;
    const [updated] = await tx.update(exitAuthorizationsTable).set({ status: "device_error", updatedAt: new Date() }).where(eq(exitAuthorizationsTable.id, auth.id)).returning();
    await tx.insert(exitAuthorizationEventsTable).values({ authorizationId: auth.id, eventKey: `${auth.id}:device-error`, eventType: "device_error", actorUserId: req.auth!.userId, reason: parsed.data.reason, details: { gatewayCommandSent: false, retryAllowed: false } }).onConflictDoNothing();
    return updated;
  });
  if (!result) { res.status(409).json({ error: "Yêu cầu không ở trạng thái có thể ghi nhận lỗi." }); return; }
  res.json(result);
});

router.post("/:id/exit-authorization/:authorizationId/review-device", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "lot_admin"].includes(req.auth.role)) { res.status(403).json({ error: "Chỉ quản lý bãi được duyệt lại sau khi kiểm tra thiết bị." }); return; }
  const parsed = reasonBody.safeParse(req.body);
  const sessionId = Number(req.params.id), authorizationId = Number(req.params.authorizationId);
  if (!parsed.success) { res.status(400).json({ error: "Cần ghi rõ kết quả kiểm tra thiết bị." }); return; }
  const result = await db.transaction(async (tx) => {
    const [auth] = await tx.select().from(exitAuthorizationsTable).where(and(
      eq(exitAuthorizationsTable.id, authorizationId), eq(exitAuthorizationsTable.sessionId, sessionId),
    )).for("update");
    if (!auth || auth.status !== "device_error") return null;
    const [updated] = await tx.update(exitAuthorizationsTable).set({
      status: "pending_manual_review", approvalReason: null, approvedBy: null, updatedAt: new Date(),
    }).where(eq(exitAuthorizationsTable.id, auth.id)).returning();
    await tx.insert(exitAuthorizationEventsTable).values({
      authorizationId: auth.id, eventKey: `${auth.id}:device-review:${randomUUID()}`,
      eventType: "manual_device_reviewed", actorUserId: req.auth!.userId,
      reason: parsed.data.reason, details: { automaticRetry: false, gatewayCommandSent: false },
    });
    return updated;
  });
  if (!result) { res.status(409).json({ error: "Yêu cầu không ở trạng thái lỗi thiết bị cần kiểm tra." }); return; }
  res.json(result);
});

export default router;
