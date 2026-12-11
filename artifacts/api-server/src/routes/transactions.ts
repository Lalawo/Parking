import { Router, type Request } from "express";
import {
  db,
  paymentWebhookEventsTable,
  paymentOrdersTable,
  transactionsTable,
  parkingLotsTable,
  parkingSessionsTable,
  partnersTable,
  apiAuditLogsTable,
  camerasTable,
  lprLogsTable,
  transactionAdjustmentPoliciesTable,
  transactionAdjustmentRequestsTable,
} from "@workspace/db";
import { and, asc, count, desc, eq, gte, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  ListTransactionsQueryParams,
  ListTransactionsResponse,
  SearchTransactionsQueryParams,
  SearchTransactionsResponse,
  GetTransactionEvidenceParams,
  GetTransactionEvidenceResponse,
  CheckPaymentProviderConnectionParams,
  CheckPaymentProviderConnectionResponse,
  GetPaymentProviderConfigurationResponse,
  ReceivePaymentProviderWebhookBody,
  ReceivePaymentProviderWebhookResponse,
} from "@workspace/api-zod";
import { getMomoCredentials, publicMomoCallbackUrl, queryMomoOrder, verifyMomoIpn, type MomoIpn } from "../lib/momo";
import {
  buildPaymentProviderReadiness,
  type PaymentProviderId,
  type PaymentProviderLastCheck,
} from "../lib/payment-provider-configuration";
import { LOW_CONFIDENCE_THRESHOLD } from "../lib/anpr-confidence";

const router = Router();
const PENDING_REVIEW_AGE_MS = 30 * 60 * 1000;

const PAYMENT_PROVIDER_CHECK_ACTION = "payment_provider.connection_check";
const ADJUSTMENT_ROLES = ["super_admin", "partner_admin", "lot_admin", "staff"] as const;

type TransactionClient = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function policyForTransaction(tx: TransactionClient, partnerId: number, lotId: number) {
  const rows = await tx.select().from(transactionAdjustmentPoliciesTable);
  return rows.find((row) => row.scopeType === "lot" && row.scopeId === lotId)
    ?? rows.find((row) => row.scopeType === "partner" && row.scopeId === partnerId)
    ?? rows.find((row) => row.scopeType === "global" && row.scopeId === null)
    ?? null;
}

router.get("/providers/configuration", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được xem cấu hình cổng thanh toán." });
    return;
  }
  const [momoOrder] = await db.select({ id: paymentOrdersTable.id })
    .from(paymentOrdersTable)
    .where(eq(paymentOrdersTable.providerId, "momo"))
    .orderBy(desc(paymentOrdersTable.createdAt), desc(paymentOrdersTable.id))
    .limit(1);
  const lastChecks: Partial<Record<PaymentProviderId, PaymentProviderLastCheck>> = {};
  const providerIds: PaymentProviderId[] = ["momo", "vnpay", "sepay"];
  const latestChecks = await Promise.all(providerIds.map((provider) =>
    db.select({
      outcome: apiAuditLogsTable.outcome,
      checkedAt: apiAuditLogsTable.createdAt,
    }).from(apiAuditLogsTable)
      .where(and(
        eq(apiAuditLogsTable.action, PAYMENT_PROVIDER_CHECK_ACTION),
        eq(apiAuditLogsTable.resource, "payment_provider"),
        eq(apiAuditLogsTable.resourceId, provider),
      ))
      .orderBy(desc(apiAuditLogsTable.createdAt), desc(apiAuditLogsTable.id))
      .limit(1)));
  for (const [index, rows] of latestChecks.entries()) {
    const row = rows[0];
    if (!row) continue;
    try {
      const outcome = JSON.parse(row.outcome) as { result?: unknown; note?: unknown };
      if ((outcome.result === "success" || outcome.result === "failed") && typeof outcome.note === "string") {
        lastChecks[providerIds[index]] = {
          result: outcome.result,
          note: outcome.note,
          checkedAt: row.checkedAt.toISOString(),
        };
      }
    } catch {
      // Ignore malformed historical audit entries and keep looking for the latest valid check.
    }
  }
  res.json(GetPaymentProviderConfigurationResponse.parse({
    providers: buildPaymentProviderReadiness(
      process.env,
      publicMomoCallbackUrl(),
      Boolean(momoOrder),
      lastChecks,
    ),
  }));
});

router.post("/providers/:provider/check-connection", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được kiểm tra cổng thanh toán." });
    return;
  }
  const params = CheckPaymentProviderConnectionParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const provider = params.data.provider as PaymentProviderId;
  const [order] = await db.select({
    orderReference: paymentOrdersTable.orderReference,
    amount: paymentOrdersTable.amount,
  }).from(paymentOrdersTable)
    .where(eq(paymentOrdersTable.providerId, provider))
    .orderBy(desc(paymentOrdersTable.createdAt), desc(paymentOrdersTable.id))
    .limit(1);
  const readiness = buildPaymentProviderReadiness(
    process.env,
    publicMomoCallbackUrl(),
    Boolean(order && provider === "momo"),
    {},
  ).find((entry) => entry.id === provider)!;
  if (!readiness.connectionCheck.available || !readiness.integrationImplemented || !order) {
    res.status(409).json({ error: readiness.connectionCheck.unavailableReason ?? "Chưa thể kiểm tra kết nối." });
    return;
  }

  let result: "success" | "failed" = "failed";
  let note: string;
  const credentials = getMomoCredentials();
  try {
    if (!credentials) throw new Error("MoMo credentials unavailable");
    const providerOrder = await queryMomoOrder({ orderId: order.orderReference }, credentials);
    if (providerOrder.amount !== Number(order.amount)) {
      throw new Error("MoMo order amount mismatch");
    }
    result = "success";
    note = "MoMo trả về trạng thái hợp lệ cho order đã lưu.";
  } catch {
    note = "Không xác minh được phản hồi MoMo. Hãy kiểm tra cấu hình và kết nối máy chủ.";
  }

  const [auditEntry] = await db.insert(apiAuditLogsTable).values({
    actorUserId: req.auth.userId,
    action: PAYMENT_PROVIDER_CHECK_ACTION,
    resource: "payment_provider",
    resourceId: provider,
    outcome: JSON.stringify({ result, note }),
    ipAddress: req.ip ?? null,
  }).returning({ createdAt: apiAuditLogsTable.createdAt });
  res.json(CheckPaymentProviderConnectionResponse.parse({
    provider,
    result,
    checkedAt: auditEntry.createdAt.toISOString(),
    note,
  }));
});

router.get("/adjustment-policies", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được quản lý chính sách điều chỉnh giao dịch." });
    return;
  }
  const rows = await db.select().from(transactionAdjustmentPoliciesTable);
  const lots = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable);
  const partners = await db.select({ id: partnersTable.id, name: partnersTable.companyName }).from(partnersTable);
  res.json(rows.map((row) => ({
    ...row,
    scopeName: row.scopeType === "lot" ? lots.find((lot) => lot.id === row.scopeId)?.name ?? "Bãi không tồn tại"
      : row.scopeType === "partner" ? partners.find((partner) => partner.id === row.scopeId)?.name ?? "Đối tác không tồn tại"
        : "Toàn hệ thống",
  })));
});

router.put("/adjustment-policies", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được quản lý chính sách điều chỉnh giao dịch." });
    return;
  }
  const policies = req.body?.policies;
  if (!Array.isArray(policies) || policies.length > 100 || policies.some((policy: any) =>
    !["global", "partner", "lot"].includes(policy.scopeType)
    || (policy.scopeType === "global" ? policy.scopeId !== null : !Number.isSafeInteger(policy.scopeId) || policy.scopeId < 1)
    || typeof policy.enabled !== "boolean"
    || !Array.isArray(policy.requesterRoles) || !policy.requesterRoles.length
    || !Array.isArray(policy.approverRoles) || !policy.approverRoles.length
    || [...policy.requesterRoles, ...policy.approverRoles].some((role: string) => !ADJUSTMENT_ROLES.includes(role as typeof ADJUSTMENT_ROLES[number]))
  )) {
    res.status(400).json({ error: "Chính sách hoặc vai trò yêu cầu/duyệt không hợp lệ." });
    return;
  }
  const lotIds = new Set((await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable)).map((row) => row.id));
  const partnerIds = new Set((await db.select({ id: partnersTable.id }).from(partnersTable)).map((row) => row.id));
  if (policies.some((policy: any) => policy.scopeType === "lot" && !lotIds.has(policy.scopeId)
    || policy.scopeType === "partner" && !partnerIds.has(policy.scopeId))) {
    res.status(400).json({ error: "Phạm vi đối tác hoặc bãi xe không tồn tại." });
    return;
  }
  try {
    const saved = await db.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE transaction_adjustment_policies IN SHARE ROW EXCLUSIVE MODE`);
      const existing = await tx.select().from(transactionAdjustmentPoliciesTable);
      const incomingKeys = policies.map((policy: any) => `${policy.scopeType}:${policy.scopeId ?? "global"}`);
      if (new Set(incomingKeys).size !== incomingKeys.length) throw new Error("Không thể lưu trùng phạm vi chính sách.");
      const previous = existing.map(({ scopeType, scopeId, enabled, requesterRoles, approverRoles }) => ({
        scopeType, scopeId, enabled, requesterRoles, approverRoles,
      }));
      await tx.delete(transactionAdjustmentPoliciesTable);
      if (policies.length) {
        await tx.insert(transactionAdjustmentPoliciesTable).values(policies.map((policy: any) => ({
          scopeType: policy.scopeType, scopeId: policy.scopeId, enabled: policy.enabled,
          requesterRoles: policy.requesterRoles, approverRoles: policy.approverRoles,
          updatedBy: req.auth!.userId, updatedAt: new Date(),
        })));
      }
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId, action: "transaction.adjustment_policy_updated",
        resource: "transaction_adjustment_policies", resourceId: null,
        outcome: JSON.stringify({ before: previous, after: policies }),
        ipAddress: req.ip ?? null,
      });
      return tx.select().from(transactionAdjustmentPoliciesTable);
    });
    res.json(saved);
  } catch (error) {
    req.log.error({ error }, "Transaction adjustment policy save failed");
    res.status(503).json({ error: error instanceof Error ? error.message : "Không thể lưu chính sách." });
  }
});

router.get("/adjustment-requests", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "partner_admin", "lot_admin", "staff"].includes(req.auth.role)) {
    res.status(403).json({ error: "Vai trò này không được xem yêu cầu điều chỉnh." });
    return;
  }
  const rows = await db.select({
    request: transactionAdjustmentRequestsTable,
    plateNumber: parkingSessionsTable.plateNumber,
    lotName: parkingLotsTable.name,
    partnerName: partnersTable.companyName,
  }).from(transactionAdjustmentRequestsTable)
    .innerJoin(transactionsTable, eq(transactionAdjustmentRequestsTable.transactionId, transactionsTable.id))
    .leftJoin(parkingSessionsTable, eq(transactionsTable.sessionId, parkingSessionsTable.id))
    .innerJoin(parkingLotsTable, eq(transactionAdjustmentRequestsTable.lotId, parkingLotsTable.id))
    .innerJoin(partnersTable, eq(transactionAdjustmentRequestsTable.partnerId, partnersTable.id))
    .where(req.auth.role === "super_admin" ? undefined
      : req.auth.role === "partner_admin" ? eq(transactionAdjustmentRequestsTable.partnerId, req.auth.partnerId ?? -1)
        : inArray(transactionAdjustmentRequestsTable.lotId, req.auth.allowedLotIds.length ? req.auth.allowedLotIds : [-1]))
    .orderBy(desc(transactionAdjustmentRequestsTable.createdAt))
    .limit(200);
  res.json(rows.map(({ request, ...context }) => ({ ...request, ...context })));
});

router.post("/adjustment-requests", async (req, res): Promise<void> => {
  const auth = req.auth;
  if (!auth || !["super_admin", "partner_admin", "lot_admin", "staff"].includes(auth.role)) {
    res.status(403).json({ error: "Vai trò này không được gửi yêu cầu điều chỉnh." });
    return;
  }
  const { transactionId, requestType, reason, evidenceReference } = req.body ?? {};
  if (!Number.isSafeInteger(transactionId) || transactionId < 1
    || !["cash_confirmation", "refund"].includes(requestType)
    || typeof reason !== "string" || reason.trim().length < 8 || reason.length > 500
    || typeof evidenceReference !== "string" || evidenceReference.trim().length < 3 || evidenceReference.length > 300) {
    res.status(400).json({ error: "Cần giao dịch hợp lệ, lý do từ 8 ký tự và mã/chứng từ đối chiếu." });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [transaction] = await tx.select().from(transactionsTable).where(eq(transactionsTable.id, transactionId)).for("update");
    if (!transaction) return { status: 404, error: "Không tìm thấy giao dịch." } as const;
    if (auth.role === "partner_admin" && transaction.partnerId !== auth.partnerId) return { status: 404, error: "Không tìm thấy giao dịch trong phạm vi." } as const;
    if (auth.role === "lot_admin" || auth.role === "staff") {
      if (!auth.allowedLotIds.includes(transaction.lotId)) return { status: 404, error: "Không tìm thấy giao dịch trong phạm vi." } as const;
    }
    const policy = await policyForTransaction(tx, transaction.partnerId, transaction.lotId);
    if (!policy?.enabled || !policy.requesterRoles.includes(auth.role as typeof ADJUSTMENT_ROLES[number])) {
      return { status: 403, error: "Chính sách hiện không cho phép tài khoản này gửi yêu cầu." } as const;
    }
    if (requestType === "cash_confirmation" && (transaction.paymentMethod !== "cash" || transaction.status !== "pending")) {
      return { status: 409, error: "Chỉ giao dịch tiền mặt đang chờ mới được gửi xác nhận; trạng thái chưa thay đổi." } as const;
    }
    if (requestType === "refund" && transaction.status !== "succeeded") {
      return { status: 409, error: "Chỉ giao dịch đã xác nhận mới được gửi yêu cầu hoàn phí." } as const;
    }
    const [duplicate] = await tx.select({ id: transactionAdjustmentRequestsTable.id })
      .from(transactionAdjustmentRequestsTable)
      .where(and(eq(transactionAdjustmentRequestsTable.transactionId, transactionId),
        inArray(transactionAdjustmentRequestsTable.status, ["pending", "approved"]))).limit(1);
    if (duplicate) return { status: 409, error: "Giao dịch đã có yêu cầu đang chờ xử lý." } as const;
    const [request] = await tx.insert(transactionAdjustmentRequestsTable).values({
      transactionId, lotId: transaction.lotId, partnerId: transaction.partnerId,
      requestType, amount: transaction.amount, reason: reason.trim(),
      evidenceReference: evidenceReference.trim(), requestedBy: auth.userId,
    }).returning();
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: auth.userId, action: "transaction.adjustment_requested",
      resource: "transaction_adjustment_requests", resourceId: String(request.id),
      outcome: JSON.stringify({ transactionId, requestType, status: "pending", beforePaymentStatus: transaction.status, amount: transaction.amount }),
      ipAddress: req.ip ?? null,
    });
    return { status: 201, request };
  });
  res.status(result.status).json("request" in result ? result.request : { error: result.error });
});

router.post("/adjustment-requests/:id/decision", async (req, res): Promise<void> => {
  const auth = req.auth;
  const id = Number(req.params.id);
  const decision = req.body?.decision;
  const decisionReason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!auth || !["approve", "reject"].includes(decision)
    || !Number.isSafeInteger(id) || id < 1 || decisionReason.length < 8 || decisionReason.length > 500) {
    res.status(400).json({ error: "Quyết định, mã yêu cầu hoặc lý do xử lý không hợp lệ." });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [request] = await tx.select().from(transactionAdjustmentRequestsTable)
      .where(eq(transactionAdjustmentRequestsTable.id, id)).for("update");
    if (!request) return { status: 404, error: "Không tìm thấy yêu cầu." } as const;
    if (request.requestedBy === auth.userId) return { status: 403, error: "Người gửi không được tự duyệt yêu cầu." } as const;
    const policy = await policyForTransaction(tx, request.partnerId, request.lotId);
    if (!policy?.enabled || !policy.approverRoles.includes(auth.role as typeof ADJUSTMENT_ROLES[number])) {
      return { status: 403, error: "Tài khoản không có quyền duyệt theo chính sách." } as const;
    }
    if (request.status !== "pending") return { status: 409, error: "Yêu cầu đã được xử lý." } as const;
    const [transaction] = await tx.select().from(transactionsTable).where(eq(transactionsTable.id, request.transactionId)).for("update");
    if (!transaction) return { status: 404, error: "Không tìm thấy giao dịch." } as const;
    if (decision === "reject") {
      const [updated] = await tx.update(transactionAdjustmentRequestsTable).set({
        status: "rejected", decidedBy: auth.userId, decisionReason, updatedAt: new Date(),
      }).where(eq(transactionAdjustmentRequestsTable.id, id)).returning();
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: auth.userId, action: "transaction.adjustment_rejected", resource: "transaction_adjustment_requests",
        resourceId: String(id), outcome: JSON.stringify({ decisionReason, transactionId: transaction.id, paymentStatusBefore: transaction.status, paymentStatusAfter: transaction.status }),
        ipAddress: req.ip ?? null,
      });
      return { status: 200, request: updated, paymentStatus: transaction.status } as const;
    }
    if (request.requestType === "cash_confirmation" && (transaction.paymentMethod !== "cash" || transaction.status !== "pending")) {
      return { status: 409, error: "Giao dịch tiền mặt không còn ở trạng thái chờ; không thay đổi trạng thái." } as const;
    }
    if (request.requestType === "refund" && transaction.status !== "succeeded") {
      return { status: 409, error: "Giao dịch không còn ở trạng thái đã xác nhận; không hoàn tiền." } as const;
    }
    const cashRefund = request.requestType === "refund" && transaction.paymentMethod === "cash";
    const statusAfter = request.requestType === "cash_confirmation" || cashRefund ? "completed" : "approved";
    if (request.requestType === "cash_confirmation" || cashRefund) {
      const newPaymentStatus = request.requestType === "cash_confirmation" ? "succeeded" : "refunded";
      await tx.update(transactionsTable).set({
        status: newPaymentStatus,
        ...(newPaymentStatus === "refunded" ? { refundedAt: new Date() } : {}),
        updatedAt: new Date(),
      }).where(eq(transactionsTable.id, transaction.id));
      if (transaction.paymentOrderId) await tx.update(paymentOrdersTable).set({
        status: newPaymentStatus, updatedAt: new Date(),
      }).where(eq(paymentOrdersTable.id, transaction.paymentOrderId));
    }
    const [updated] = await tx.update(transactionAdjustmentRequestsTable).set({
      status: statusAfter, decidedBy: auth.userId, decisionReason, updatedAt: new Date(),
    }).where(eq(transactionAdjustmentRequestsTable.id, id)).returning();
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: auth.userId, action: "transaction.adjustment_approved", resource: "transaction_adjustment_requests",
      resourceId: String(id), outcome: JSON.stringify({
        decisionReason, transactionId: transaction.id, type: request.requestType,
        amount: request.amount, evidenceReference: request.evidenceReference,
        paymentStatusBefore: transaction.status,
        paymentStatusAfter: request.requestType === "cash_confirmation" ? "succeeded" : cashRefund ? "refunded" : "succeeded",
      }), ipAddress: req.ip ?? null,
    });
    return { status: 200, request: updated, paymentStatus: request.requestType === "cash_confirmation" ? "succeeded" : cashRefund ? "refunded" : transaction.status } as const;
  });
  res.status(result.status).json("request" in result ? result : { error: result.error });
});

router.get("/:id/evidence", async (req, res): Promise<void> => {
  const params = GetTransactionEvidenceParams.safeParse(req.params);
  if (!params.success || !req.auth) {
    res.status(400).json({ error: params.success ? "Tài khoản chưa được xác thực." : params.error.message });
    return;
  }
  const predicates: SQL[] = [eq(transactionsTable.id, params.data.id)];
  if (req.auth.role !== "super_admin") {
    if (!req.auth.allowedLotIds.length) {
      res.status(404).json({ error: "Không tìm thấy giao dịch." });
      return;
    }
    predicates.push(inArray(transactionsTable.lotId, req.auth.allowedLotIds));
  }
  const [transaction] = await db.select({
    id: transactionsTable.id,
    sessionId: transactionsTable.sessionId,
    lotId: transactionsTable.lotId,
    amount: transactionsTable.amount,
    paymentMethod: transactionsTable.paymentMethod,
    status: transactionsTable.status,
    createdAt: transactionsTable.createdAt,
  }).from(transactionsTable).where(and(...predicates)).limit(1);
  if (!transaction) {
    res.status(404).json({ error: "Không tìm thấy giao dịch." });
    return;
  }

  const [session] = transaction.sessionId === null ? [] : await db.select({
    id: parkingSessionsTable.id,
    plateNumber: parkingSessionsTable.plateNumber,
    vehicleType: parkingSessionsTable.vehicleType,
    status: parkingSessionsTable.status,
    entryTime: parkingSessionsTable.entryTime,
    exitTime: parkingSessionsTable.exitTime,
  }).from(parkingSessionsTable).where(and(
    eq(parkingSessionsTable.id, transaction.sessionId),
    eq(parkingSessionsTable.lotId, transaction.lotId),
  )).limit(1);

  const events = session ? await db.select({
    id: lprLogsTable.id,
    eventType: lprLogsTable.eventType,
    cameraName: camerasTable.name,
    plateNumber: lprLogsTable.plateNumber,
    confidence: lprLogsTable.confidence,
    imageUrl: lprLogsTable.imageUrl,
    processedAt: lprLogsTable.processedAt,
  }).from(lprLogsTable)
    .innerJoin(camerasTable, eq(lprLogsTable.cameraId, camerasTable.id))
    .where(and(
      eq(lprLogsTable.sessionId, session.id),
      eq(lprLogsTable.lotId, transaction.lotId),
    ))
    .orderBy(asc(lprLogsTable.processedAt), asc(lprLogsTable.id)) : [];
  const eventOrder = (eventType: string) => {
    const normalized = eventType.toLowerCase();
    if (normalized.includes("entry") || normalized === "in" || normalized.includes("vao")) return 0;
    if (normalized.includes("exit") || normalized === "out" || normalized.includes("ra")) return 1;
    return 2;
  };
  events.sort((a, b) => eventOrder(a.eventType) - eventOrder(b.eventType)
    || a.processedAt.getTime() - b.processedAt.getTime() || a.id - b.id);

  res.json(GetTransactionEvidenceResponse.parse({
    transactionId: transaction.id,
    confidenceThreshold: LOW_CONFIDENCE_THRESHOLD,
    transaction: {
      id: transaction.id,
      amount: Number(transaction.amount),
      paymentMethod: transaction.paymentMethod,
      status: transaction.status,
      createdAt: transaction.createdAt.toISOString(),
    },
    session: session ? {
      ...session,
      entryTime: session.entryTime.toISOString(),
      exitTime: session.exitTime?.toISOString() ?? null,
    } : null,
    anprEvents: events.map((event) => ({
      ...event,
      confidence: Number(event.confidence),
      processedAt: event.processedAt.toISOString(),
    })),
  }));
});

router.get("/search", async (req, res): Promise<void> => {
  try {
    const parsed = SearchTransactionsQueryParams.safeParse(req.query);
    if (!parsed.success || !req.auth) {
      res.status(400).json({ error: parsed.success ? "Tài khoản chưa được xác thực." : parsed.error.message });
      return;
    }
    const query = parsed.data;
    const auth = req.auth;
    const isSuperAdmin = auth.role === "super_admin";
    if (!isSuperAdmin && query.partnerId !== undefined) {
      if (auth.role === "partner_admin" && query.partnerId !== auth.partnerId) {
        res.status(403).json({ error: "Đối tác ngoài phạm vi được cấp." });
        return;
      }
      if (auth.role !== "partner_admin") {
        const scopedPartnerLots = auth.allowedLotIds.length
          ? await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable)
            .where(and(inArray(parkingLotsTable.id, auth.allowedLotIds), eq(parkingLotsTable.partnerId, query.partnerId)))
          : [];
        if (!scopedPartnerLots.length) {
          res.status(403).json({ error: "Đối tác ngoài phạm vi được cấp." });
          return;
        }
      }
    }
    if (!isSuperAdmin && query.lotId !== undefined && !auth.allowedLotIds.includes(query.lotId)) {
      res.status(403).json({ error: "Bãi xe ngoài phạm vi được cấp." });
      return;
    }
    const fromDate = query.from ? new Date(query.from) : undefined;
    const toDate = query.to ? new Date(query.to) : undefined;
    if ((fromDate && Number.isNaN(fromDate.getTime())) || (toDate && Number.isNaN(toDate.getTime()))) {
      res.status(400).json({ error: "Thời gian phải theo định dạng ISO-8601 hợp lệ." });
      return;
    }
    if (fromDate && toDate && fromDate > toDate) {
      res.status(400).json({ error: "Thời gian bắt đầu phải trước hoặc bằng thời gian kết thúc." });
      return;
    }

    const basePredicates: SQL[] = [];
    if (!isSuperAdmin) {
      if (auth.allowedLotIds.length === 0) {
        res.json(SearchTransactionsResponse.parse({
          items: [], total: 0, page: query.page, pageSize: query.pageSize,
          pageCount: 0, needsReviewTotal: 0,
        }));
        return;
      }
      basePredicates.push(inArray(transactionsTable.lotId, auth.allowedLotIds));
    }
    if (query.partnerId !== undefined) basePredicates.push(eq(transactionsTable.partnerId, query.partnerId));
    if (query.lotId !== undefined) basePredicates.push(eq(transactionsTable.lotId, query.lotId));
    if (fromDate) basePredicates.push(gte(transactionsTable.createdAt, fromDate));
    if (toDate) basePredicates.push(lt(transactionsTable.createdAt, new Date(toDate.getTime() + 1)));
    const baseWhere = basePredicates.length ? and(...basePredicates) : undefined;
    const stalePendingBefore = new Date(Date.now() - PENDING_REVIEW_AGE_MS);
    const paidNotExitedPredicate = sql`exists (
      select 1 from parking_sessions ps where ps.id = ${transactionsTable.sessionId}
        and ps.lot_id = ${transactionsTable.lotId} and ps.status = 'active'
    ) and ${transactionsTable.status} = 'succeeded'`;
    const needsReviewPredicate = or(
      eq(transactionsTable.status, "failed"),
      and(eq(transactionsTable.status, "pending"), lt(transactionsTable.createdAt, stalePendingBefore)),
      paidNotExitedPredicate,
    )!;
    const predicates = [...basePredicates];
    if (query.transactionId !== undefined) predicates.push(eq(transactionsTable.id, query.transactionId));
    if (query.sessionId !== undefined) predicates.push(eq(transactionsTable.sessionId, query.sessionId));
    if (query.orderReference) predicates.push(sql`exists (
      select 1 from payment_orders po where po.id = ${transactionsTable.paymentOrderId}
        and po.order_reference ilike ${`%${query.orderReference}%`})`);
    if (query.providerReference) predicates.push(sql`(
      coalesce(${transactionsTable.providerPaymentId}, '') ilike ${`%${query.providerReference}%`}
      or exists (select 1 from payment_qr_codes q where q.payment_order_id = ${transactionsTable.paymentOrderId}
        and q.provider_reference ilike ${`%${query.providerReference}%`})`);
    if (query.reference) predicates.push(sql`(
      exists (select 1 from payment_orders po where po.id = ${transactionsTable.paymentOrderId}
        and po.order_reference ilike ${`%${query.reference}%`})
      or coalesce(${transactionsTable.providerPaymentId}, '') ilike ${`%${query.reference}%`}
      or exists (select 1 from payment_qr_codes q where q.payment_order_id = ${transactionsTable.paymentOrderId}
        and q.provider_reference ilike ${`%${query.reference}%`}))`);
    if (query.status) predicates.push(eq(transactionsTable.status, query.status));
    // Not in the generated query schema yet; read and checked here so the list can be narrowed to one method.
    const paymentMethod = typeof req.query.paymentMethod === "string" && req.query.paymentMethod ? req.query.paymentMethod : undefined;
    if (paymentMethod && !["cash", "qr", "card", "wallet"].includes(paymentMethod)) {
      res.status(400).json({ error: "Phương thức thanh toán không hợp lệ." });
      return;
    }
    if (paymentMethod) predicates.push(eq(transactionsTable.paymentMethod, paymentMethod as "cash"));
    if (query.anomaly === "review") predicates.push(needsReviewPredicate);
    const where = predicates.length ? and(...predicates) : undefined;
    const [countRow] = await db.select({ total: count() }).from(transactionsTable).where(where);
    const [reviewCountRow] = await db.select({ total: count() }).from(transactionsTable)
      .where(baseWhere ? and(baseWhere, needsReviewPredicate) : needsReviewPredicate);
    const [totals] = await db.select({
      succeededAmount: sql<string>`coalesce(sum(case when ${transactionsTable.status} = 'succeeded' then ${transactionsTable.amount} else 0 end), 0)`,
      refundedAmount: sql<string>`coalesce(sum(case when ${transactionsTable.status} = 'refunded' then ${transactionsTable.amount} else 0 end), 0)`,
      qrSucceededAmount: sql<string>`coalesce(sum(case when ${transactionsTable.paymentMethod} = 'qr' and ${transactionsTable.status} = 'succeeded' then ${transactionsTable.amount} else 0 end), 0)`,
      qrWithReferenceAmount: sql<string>`coalesce(sum(case when ${transactionsTable.paymentMethod} = 'qr' and ${transactionsTable.status} = 'succeeded'
        and (coalesce(${transactionsTable.providerPaymentId}, '') <> '' or exists (select 1 from payment_qr_codes q where q.payment_order_id = ${transactionsTable.paymentOrderId} and q.provider_reference <> ''))
        then ${transactionsTable.amount} else 0 end), 0)`,
    }).from(transactionsTable).where(where);
    const rows = await db.select({
      id: transactionsTable.id,
      sessionId: transactionsTable.sessionId,
      plateNumber: sql<string>`coalesce(${parkingSessionsTable.plateNumber}, '—')`,
      lotId: transactionsTable.lotId,
      lotName: parkingLotsTable.name,
      partnerId: transactionsTable.partnerId,
      partnerName: partnersTable.companyName,
      amount: transactionsTable.amount,
      paymentMethod: transactionsTable.paymentMethod,
      status: transactionsTable.status,
      idempotencyKey: transactionsTable.idempotencyKey,
      providerPaymentId: transactionsTable.providerPaymentId,
      providerEventId: transactionsTable.providerEventId,
      providerStatus: transactionsTable.providerStatus,
      orderReference: sql<string | null>`(select po.order_reference from payment_orders po where po.id = ${transactionsTable.paymentOrderId})`,
      providerReference: sql<string | null>`coalesce(${transactionsTable.providerPaymentId}, (select q.provider_reference from payment_qr_codes q where q.payment_order_id = ${transactionsTable.paymentOrderId} order by q.id desc limit 1))`,
      paymentOrderStatus: sql<string | null>`(select po.status from payment_orders po where po.id = ${transactionsTable.paymentOrderId})`,
      paymentOrderAmount: sql<string | null>`(select po.amount from payment_orders po where po.id = ${transactionsTable.paymentOrderId})`,
      pricingSnapshot: sql<Record<string, unknown> | null>`(select po.pricing_snapshot from payment_orders po where po.id = ${transactionsTable.paymentOrderId})`,
      sessionFee: parkingSessionsTable.fee,
      sessionStatus: parkingSessionsTable.status,
      exitAuthorizationStatus: sql<string | null>`(select ea.status from exit_authorizations ea
        where ea.session_id = ${transactionsTable.sessionId} order by ea.created_at desc limit 1)`,
      failureReason: transactionsTable.failureReason,
      refundedAt: transactionsTable.refundedAt,
      createdAt: transactionsTable.createdAt,
      updatedAt: transactionsTable.updatedAt,
    }).from(transactionsTable)
      .innerJoin(parkingLotsTable, eq(transactionsTable.lotId, parkingLotsTable.id))
      .innerJoin(partnersTable, eq(transactionsTable.partnerId, partnersTable.id))
      .leftJoin(parkingSessionsTable, eq(transactionsTable.sessionId, parkingSessionsTable.id))
      .where(where)
      .orderBy(desc(transactionsTable.createdAt), desc(transactionsTable.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    const items = rows.map((row) => {
      const isStalePending = row.status === "pending" && row.createdAt.getTime() < stalePendingBefore.getTime();
      const paidNotExited = row.status === "succeeded" && row.sessionStatus === "active";
      const mismatch = (row.paymentOrderAmount !== null && Number(row.paymentOrderAmount) !== Number(row.amount))
        || (row.paymentOrderStatus !== null && row.paymentOrderStatus !== row.status)
        || (row.status === "succeeded" && row.sessionFee !== null && Number(row.sessionFee) !== Number(row.amount))
        || (row.status === "succeeded" && row.paymentMethod === "qr" && !row.providerReference);
      const reconciliationStatus = mismatch ? "mismatch" : paidNotExited ? "paid_not_exited"
        : row.status === "succeeded" ? "matched" : row.status === "refunded" ? "refunded"
        : row.status === "failed" ? "failed" : "pending";
      const needsReview = row.status === "failed" || isStalePending || paidNotExited || mismatch;
      return {
        ...row,
        amount: Number(row.amount),
        pricingSnapshot: row.pricingSnapshot
          ? {
              ...row.pricingSnapshot,
              promotionReason: typeof row.pricingSnapshot.promotionReason === "string" ? row.pricingSnapshot.promotionReason : null,
              approvedById: typeof row.pricingSnapshot.approvedById === "number" ? row.pricingSnapshot.approvedById : null,
            }
          : null,
        needsReview,
        reviewReason: row.status === "failed"
          ? `Thanh toán thất bại${row.failureReason ? `: ${row.failureReason}` : ""}`
          : isStalePending ? "Đang chờ quá 30 phút chưa hoàn tất"
          : paidNotExited ? "Đã thu tiền nhưng phiên vẫn hoạt động; cần xác nhận xe ra"
          : mismatch ? "Transaction không khớp số tiền payment order" : null,
        reconciliationStatus,
        reconciliationReason: mismatch
          ? row.paymentOrderAmount !== null && Number(row.paymentOrderAmount) !== Number(row.amount) ? "Số tiền order và transaction khác nhau"
            : row.paymentOrderStatus !== null && row.paymentOrderStatus !== row.status ? "Trạng thái order và transaction khác nhau"
            : row.status === "succeeded" && row.sessionFee !== null && Number(row.sessionFee) !== Number(row.amount) ? "Số tiền khác phí phiên"
            : "QR thành công nhưng thiếu mã tham chiếu cổng" : null,
      };
    });
    const response = SearchTransactionsResponse.parse({
      items,
      total: Number(countRow?.total ?? 0),
      page: query.page,
      pageSize: query.pageSize,
      pageCount: Math.ceil(Number(countRow?.total ?? 0) / query.pageSize),
      needsReviewTotal: Number(reviewCountRow?.total ?? 0),
      succeededAmount: Number(totals?.succeededAmount ?? 0),
      refundedAmount: Number(totals?.refundedAmount ?? 0),
      qrSucceededAmount: Number(totals?.qrSucceededAmount ?? 0),
      qrWithReferenceAmount: Number(totals?.qrWithReferenceAmount ?? 0),
    });
    await db.insert(apiAuditLogsTable).values({
      actorUserId: auth.userId, action: "transaction.reconciliation_report",
      resource: "transactions", resourceId: null, outcome: JSON.stringify({
        filters: { transactionId: query.transactionId, sessionId: query.sessionId, reference: query.reference, orderReference: query.orderReference,
          providerReference: query.providerReference, lotId: query.lotId, partnerId: query.partnerId,
          status: query.status, paymentMethod, from: query.from, to: query.to, anomaly: query.anomaly },
        resultCount: response.total, page: response.page,
        reconciliationTotals: { succeeded: response.succeededAmount, refunded: response.refundedAmount,
          qrSucceeded: response.qrSucceededAmount, qrWithReference: response.qrWithReferenceAmount },
      }), ipAddress: req.ip ?? null,
    });
    res.json(response);
  } catch (err) {
    req.log.error({ err }, "searchTransactions error");
    res.status(500).json({ error: "Không thể tra cứu giao dịch." });
  }
});

router.post("/:id/reconciliation-review", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "lot_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Chỉ quản lý được ghi nhận đối soát." }); return;
  }
  const id = Number(req.params.id);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!Number.isInteger(id) || id < 1 || reason.length < 8 || reason.length > 500) {
    res.status(400).json({ error: "Cần mã giao dịch hợp lệ và lý do từ 8 đến 500 ký tự." }); return;
  }
  const where = req.auth.role === "super_admin"
    ? eq(transactionsTable.id, id)
    : and(eq(transactionsTable.id, id), inArray(transactionsTable.lotId, req.auth.allowedLotIds));
  const [transaction] = await db.select({
    id: transactionsTable.id, sessionId: transactionsTable.sessionId, lotId: transactionsTable.lotId,
    paymentOrderId: transactionsTable.paymentOrderId, amount: transactionsTable.amount,
  }).from(transactionsTable).where(where).limit(1);
  if (!transaction) { res.status(404).json({ error: "Không tìm thấy giao dịch trong phạm vi được cấp." }); return; }
  const [entry] = await db.insert(apiAuditLogsTable).values({
    actorUserId: req.auth.userId, action: "transaction.reconciliation_reviewed",
    resource: "transactions", resourceId: String(id),
    outcome: JSON.stringify({ reason, lotId: transaction.lotId, sessionId: transaction.sessionId,
      paymentOrderId: transaction.paymentOrderId, amount: String(transaction.amount) }),
    ipAddress: req.ip ?? null,
  }).returning({ id: apiAuditLogsTable.id, createdAt: apiAuditLogsTable.createdAt });
  res.status(201).json({ reviewId: entry.id, reviewedAt: entry.createdAt.toISOString() });
});

function amountInMinorUnits(amount: string): bigint {
  const [whole, fraction = ""] = amount.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

function verifiedSignature(rawBody: Buffer | undefined, signature: string | undefined): boolean {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret || !rawBody || !signature) return false;
  const normalized = signature.replace(/^sha256=/i, "");
  if (!/^[a-f0-9]{64}$/i.test(normalized)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const actual = Buffer.from(normalized, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Scope and optional filters shared by the transaction list and the summary. Super Admin sees every lot; other roles
 * only the lots of their access scope (a Partner Admin also only its own partner). `error` is set when a filter is invalid.
 */
function transactionScope(req: Request): { predicates: SQL[]; error?: string } {
  const auth = req.auth;
  const predicates: SQL[] = [];
  if (!auth) return { predicates, error: "Tài khoản chưa được xác thực." };
  if (auth.role !== "super_admin") {
    predicates.push(inArray(transactionsTable.lotId, auth.allowedLotIds.length ? auth.allowedLotIds : [-1]));
    if (auth.role === "partner_admin") predicates.push(eq(transactionsTable.partnerId, auth.partnerId ?? -1));
  }
  const positive = (value: unknown) => {
    if (value === undefined || value === "") return undefined;
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : NaN;
  };
  const lotId = positive(req.query.lotId);
  const partnerId = positive(req.query.partnerId);
  if (Number.isNaN(lotId) || Number.isNaN(partnerId)) return { predicates, error: "Mã bãi hoặc mã đối tác không hợp lệ." };
  if (lotId) predicates.push(eq(transactionsTable.lotId, lotId));
  if (partnerId) predicates.push(eq(transactionsTable.partnerId, partnerId));
  if (typeof req.query.lotIds === "string" && req.query.lotIds.trim()) {
    const ids = req.query.lotIds.split(",").map(Number);
    if (ids.length > 500 || ids.some((id) => !Number.isSafeInteger(id) || id < 1)) return { predicates, error: "Danh sách bãi không hợp lệ." };
    predicates.push(inArray(transactionsTable.lotId, ids));
  }
  const status = req.query.status;
  if (status !== undefined && status !== "") {
    if (!["pending", "succeeded", "failed", "refunded"].includes(String(status))) return { predicates, error: "Trạng thái giao dịch không hợp lệ." };
    predicates.push(eq(transactionsTable.status, String(status) as "pending"));
  }
  const method = req.query.paymentMethod;
  if (method !== undefined && method !== "") {
    if (!["cash", "qr", "card", "wallet"].includes(String(method))) return { predicates, error: "Phương thức thanh toán không hợp lệ." };
    predicates.push(eq(transactionsTable.paymentMethod, String(method) as "cash"));
  }
  for (const [key, build] of [["from", (date: Date) => gte(transactionsTable.createdAt, date)], ["to", (date: Date) => lt(transactionsTable.createdAt, new Date(date.getTime() + 1))]] as const) {
    const value = req.query[key];
    if (value === undefined || value === "") continue;
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) return { predicates, error: "Thời gian phải theo định dạng ISO-8601 hợp lệ." };
    predicates.push(build(date));
  }
  return { predicates };
}

router.get("/", async (req, res): Promise<void> => {
  try {
    const query = ListTransactionsQueryParams.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: query.error.message });
      return;
    }
    const scope = transactionScope(req);
    if (scope.error) { res.status(400).json({ error: scope.error }); return; }
    // Filters and scope apply before the limit, so a partner or a lot always gets its own latest transactions.
    const requestedLimit = Number(req.query.limit ?? 200);
    const limit = Number.isSafeInteger(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, 5000) : 200;
    const rows = await db.select({
      transaction: transactionsTable,
      plateNumber: parkingSessionsTable.plateNumber,
      lotName: parkingLotsTable.name,
    }).from(transactionsTable)
      .leftJoin(parkingSessionsTable, eq(transactionsTable.sessionId, parkingSessionsTable.id))
      .leftJoin(parkingLotsTable, eq(transactionsTable.lotId, parkingLotsTable.id))
      .where(scope.predicates.length ? and(...scope.predicates) : undefined)
      .orderBy(desc(transactionsTable.createdAt), desc(transactionsTable.id))
      .limit(limit);

    res.json(ListTransactionsResponse.parse(rows.map(({ transaction: t, plateNumber, lotName }) => ({
      ...t,
      amount: parseFloat(t.amount),
      plateNumber: plateNumber ?? "Unknown",
      lotName: lotName ?? "Unknown",
    }))));
  } catch (err) {
    req.log.error({ err }, "listTransactions error");
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * Totals over every transaction in scope (not only the latest page), grouped by lot, partner, payment method,
 * status and day (Vietnam time). Revenue counts succeeded transactions only.
 */
router.get("/summary", async (req, res): Promise<void> => {
  try {
    const scope = transactionScope(req);
    if (scope.error) { res.status(400).json({ error: scope.error }); return; }
    const where = scope.predicates.length ? and(...scope.predicates) : undefined;
    const measures = {
      count: sql<number>`count(*)::int`,
      succeededCount: sql<number>`count(*) filter (where ${transactionsTable.status} = 'succeeded')::int`,
      succeededAmount: sql<string>`coalesce(sum(${transactionsTable.amount}) filter (where ${transactionsTable.status} = 'succeeded'), 0)`,
      pendingCount: sql<number>`count(*) filter (where ${transactionsTable.status} = 'pending')::int`,
      pendingAmount: sql<string>`coalesce(sum(${transactionsTable.amount}) filter (where ${transactionsTable.status} = 'pending'), 0)`,
      failedCount: sql<number>`count(*) filter (where ${transactionsTable.status} = 'failed')::int`,
      refundedCount: sql<number>`count(*) filter (where ${transactionsTable.status} = 'refunded')::int`,
      refundedAmount: sql<string>`coalesce(sum(${transactionsTable.amount}) filter (where ${transactionsTable.status} = 'refunded'), 0)`,
    };
    const shape = (row: Record<string, unknown>) => ({
      count: Number(row.count ?? 0), succeededCount: Number(row.succeededCount ?? 0), succeededAmount: Number(row.succeededAmount ?? 0),
      pendingCount: Number(row.pendingCount ?? 0), pendingAmount: Number(row.pendingAmount ?? 0), failedCount: Number(row.failedCount ?? 0),
      refundedCount: Number(row.refundedCount ?? 0), refundedAmount: Number(row.refundedAmount ?? 0),
    });
    const day = sql<string>`to_char(${transactionsTable.createdAt} AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD')`;
    const [[totals], byLot, byPartner, byMethod, byDay] = await Promise.all([
      db.select(measures).from(transactionsTable).where(where),
      db.select({ lotId: transactionsTable.lotId, lotName: parkingLotsTable.name, ...measures }).from(transactionsTable)
        .leftJoin(parkingLotsTable, eq(transactionsTable.lotId, parkingLotsTable.id)).where(where)
        .groupBy(transactionsTable.lotId, parkingLotsTable.name),
      db.select({ partnerId: transactionsTable.partnerId, partnerName: partnersTable.companyName, ...measures }).from(transactionsTable)
        .leftJoin(partnersTable, eq(transactionsTable.partnerId, partnersTable.id)).where(where)
        .groupBy(transactionsTable.partnerId, partnersTable.companyName),
      db.select({ paymentMethod: transactionsTable.paymentMethod, ...measures }).from(transactionsTable).where(where)
        .groupBy(transactionsTable.paymentMethod),
      db.select({ day, ...measures }).from(transactionsTable).where(where).groupBy(day).orderBy(day),
    ]);
    const byRevenue = (a: { succeededAmount: number }, b: { succeededAmount: number }) => b.succeededAmount - a.succeededAmount;
    res.json({
      totals: shape(totals ?? {}),
      byLot: byLot.map((row) => ({ lotId: row.lotId, lotName: row.lotName ?? `Bãi #${row.lotId}`, ...shape(row) })).sort(byRevenue),
      byPartner: byPartner.map((row) => ({ partnerId: row.partnerId, partnerName: row.partnerName ?? `Đối tác #${row.partnerId}`, ...shape(row) })).sort(byRevenue),
      byMethod: byMethod.map((row) => ({ paymentMethod: row.paymentMethod, ...shape(row) })).sort(byRevenue),
      byDay: byDay.map((row) => ({ day: row.day, ...shape(row) })),
    });
  } catch (err) {
    req.log.error({ err }, "transactionSummary error");
    res.status(500).json({ error: "Không tổng hợp được giao dịch." });
  }
});

router.post("/webhooks/provider", async (req, res): Promise<void> => {
  if (!process.env.PAYMENT_WEBHOOK_SECRET) {
    res.status(503).json({ error: "Payment webhook verification is not configured" });
    return;
  }
  const rawBody = (req as typeof req & { rawBody?: Buffer }).rawBody;
  if (!verifiedSignature(rawBody, req.header("X-Payment-Signature"))) {
    res.status(401).json({ error: "Invalid payment provider signature" });
    return;
  }
  const parsed = ReceivePaymentProviderWebhookBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const event = parsed.data;
  try {
    const result = await db.transaction(async (tx) => {
      const [payment] = await tx.select().from(transactionsTable)
        .where(eq(transactionsTable.idempotencyKey, event.idempotencyKey))
        .for("update");
      if (!payment) return { notFound: true } as const;
      if (amountInMinorUnits(event.amount) !== amountInMinorUnits(payment.amount)) {
        return { conflict: "Provider amount does not match the recorded payment" } as const;
      }
      if (payment.providerPaymentId && payment.providerPaymentId !== event.providerPaymentId) {
        return { conflict: "Provider payment id does not match the recorded payment" } as const;
      }
      const [providerPayment] = await tx.select().from(transactionsTable)
        .where(eq(transactionsTable.providerPaymentId, event.providerPaymentId));
      if (providerPayment && providerPayment.id !== payment.id) {
        return { conflict: "Provider payment id is already linked to another transaction" } as const;
      }

      const [seenEvent] = await tx.select().from(paymentWebhookEventsTable)
        .where(eq(paymentWebhookEventsTable.providerEventId, event.eventId));
      if (seenEvent) {
        if (seenEvent.transactionId !== payment.id) {
          return { conflict: "Provider event id is already linked to another transaction" } as const;
        }
        return { status: payment.status, duplicate: true } as const;
      }

      let nextStatus = payment.status;
      if (event.eventType === "payment.succeeded" && payment.status !== "refunded") nextStatus = "succeeded";
      if (event.eventType === "payment.failed" && payment.status === "pending") nextStatus = "failed";
      if (event.eventType === "payment.refunded") {
        if (payment.status !== "succeeded" && payment.status !== "refunded") {
          return { conflict: "Only a confirmed payment can be refunded" } as const;
        }
        nextStatus = "refunded";
      }

      const [recordedEvent] = await tx.insert(paymentWebhookEventsTable).values({
        providerEventId: event.eventId,
        transactionId: payment.id,
        eventType: event.eventType,
        providerPaymentId: event.providerPaymentId,
        amount: event.amount,
      }).onConflictDoNothing().returning();
      if (!recordedEvent) {
        const [concurrentEvent] = await tx.select().from(paymentWebhookEventsTable)
          .where(eq(paymentWebhookEventsTable.providerEventId, event.eventId));
        if (concurrentEvent?.transactionId === payment.id) {
          return { status: payment.status, duplicate: true } as const;
        }
        return { conflict: "Provider event id has already been processed" } as const;
      }

      const [updatedPayment] = await tx.update(transactionsTable).set({
        status: nextStatus,
        providerPaymentId: event.providerPaymentId,
        providerEventId: event.eventId,
        providerStatus: event.eventType,
        providerPayload: {
          eventId: event.eventId,
          eventType: event.eventType,
          amount: event.amount,
          currency: event.currency,
          ...(event.failureReason ? { failureReason: event.failureReason } : {}),
        },
        failureReason: nextStatus === "failed" ? event.failureReason ?? "Payment failed" : payment.failureReason,
        refundedAt: nextStatus === "refunded" ? payment.refundedAt ?? new Date() : payment.refundedAt,
        updatedAt: new Date(),
      }).where(eq(transactionsTable.id, payment.id)).returning();

      if (payment.paymentOrderId) {
        const orderStatus = nextStatus === "succeeded" ? "succeeded"
          : nextStatus === "failed" ? "failed"
            : nextStatus === "refunded" ? "refunded" : "pending";
        await tx.update(paymentOrdersTable).set({
          status: orderStatus,
          updatedAt: new Date(),
        }).where(eq(paymentOrdersTable.id, payment.paymentOrderId));
      }
      if (nextStatus === "refunded") {
        await tx.update(transactionAdjustmentRequestsTable).set({
          status: "completed", updatedAt: new Date(),
        }).where(and(
          eq(transactionAdjustmentRequestsTable.transactionId, payment.id),
          eq(transactionAdjustmentRequestsTable.requestType, "refund"),
          eq(transactionAdjustmentRequestsTable.status, "approved"),
        ));
      }
      return { status: updatedPayment.status, duplicate: false } as const;
    });

    if ("notFound" in result) {
      res.status(404).json({ error: "Payment transaction not found" });
      return;
    }
    if ("conflict" in result) {
      res.status(409).json({ error: result.conflict });
      return;
    }
    res.status(200).json(ReceivePaymentProviderWebhookResponse.parse(result));
  } catch (err) {
    req.log.error({ err }, "provider payment webhook error");
    res.status(500).json({ error: "Could not apply payment provider event" });
  }
});

router.post("/webhooks/momo", async (req, res): Promise<void> => {
  const credentials = getMomoCredentials();
  if (!credentials) {
    res.status(503).json({ error: "MoMo webhook chưa được cấu hình." });
    return;
  }
  const ipn = req.body as Partial<MomoIpn>;
  if (!ipn || typeof ipn !== "object" || !verifyMomoIpn(ipn as MomoIpn, credentials)) {
    res.status(401).json({ error: "Chữ ký MoMo không hợp lệ." });
    return;
  }
  if (typeof ipn.orderId !== "string" || !Number.isSafeInteger(ipn.amount)
    || !Number.isSafeInteger(ipn.transId) || !Number.isSafeInteger(ipn.resultCode)
    || typeof ipn.requestId !== "string") {
    res.status(400).json({ error: "Thông báo MoMo thiếu thông tin giao dịch." });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [order] = await tx.select().from(paymentOrdersTable)
        .where(eq(paymentOrdersTable.orderReference, ipn.orderId!))
        .for("update");
      if (!order || order.providerId !== "momo") return { missing: true } as const;
      const expectedRequestId = order.orderReference.replace(/^PARKOS-/, "");
      if (ipn.requestId !== expectedRequestId || order.currency !== "VND"
        || Number(order.amount) !== ipn.amount) return { mismatch: true } as const;
      const [payment] = await tx.select().from(transactionsTable)
        .where(eq(transactionsTable.paymentOrderId, order.id))
        .for("update");
      if (!payment || Number(payment.amount) !== ipn.amount || payment.lotId !== order.lotId
        || payment.sessionId !== order.sessionId) return { mismatch: true } as const;
      const eventId = `momo:${ipn.transId}`;
      const [seen] = await tx.select().from(paymentWebhookEventsTable)
        .where(eq(paymentWebhookEventsTable.providerEventId, eventId));
      if (seen) return seen.transactionId === payment.id ? { duplicate: true } as const : { mismatch: true } as const;
      const succeeded = ipn.resultCode === 0;
      const eventType = succeeded ? "payment.succeeded" : "payment.failed";
      await tx.insert(paymentWebhookEventsTable).values({
        providerEventId: eventId,
        transactionId: payment.id,
        eventType,
        providerPaymentId: String(ipn.transId),
        amount: String(ipn.amount),
      }).onConflictDoNothing();
      await tx.update(transactionsTable).set({
        status: succeeded ? "succeeded" : "failed",
        providerPaymentId: String(ipn.transId),
        providerEventId: eventId,
        providerStatus: String(ipn.resultCode),
        providerPayload: { provider: "momo", resultCode: ipn.resultCode, responseTime: ipn.responseTime },
        updatedAt: new Date(),
      }).where(eq(transactionsTable.id, payment.id));
      await tx.update(paymentOrdersTable).set({
        status: succeeded ? "succeeded" : "failed",
        updatedAt: new Date(),
      }).where(eq(paymentOrdersTable.id, order.id));
      return { duplicate: false } as const;
    });

    if ("missing" in result) {
      res.status(404).json({ error: "Không tìm thấy payment order MoMo." });
      return;
    }
    if ("mismatch" in result) {
      res.status(409).json({ error: "Thông tin MoMo không khớp payment order." });
      return;
    }
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "MoMo IPN processing failed");
    res.status(500).json({ error: "Không thể cập nhật trạng thái thanh toán." });
  }
});

export default router;
