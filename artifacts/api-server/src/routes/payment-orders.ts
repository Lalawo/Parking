import { Router } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { db, paymentOrdersTable, paymentQrCodesTable, transactionsTable } from "@workspace/db";
import { GetPaymentOrderParams, GetPaymentOrderResponse } from "@workspace/api-zod";
import { getMomoCredentials, queryMomoOrder } from "../lib/momo";
import { createDriverPaymentToken, hashDriverPaymentToken } from "../lib/driver-payment-token";

const router = Router();
export const publicPaymentRouter = Router();

async function getPublicOrder(req: any, res: any, refresh: boolean): Promise<void> {
  const token = typeof req.params.token === "string" ? req.params.token : "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    res.status(404).json({ error: "Không tìm thấy yêu cầu thanh toán." });
    return;
  }
  const tokenHash = hashDriverPaymentToken(token);
  let [order] = await db.select().from(paymentOrdersTable)
    .where(eq(paymentOrdersTable.publicTokenHash, tokenHash)).limit(1);
  if (!order) {
    res.status(404).json({ error: "Không tìm thấy yêu cầu thanh toán." });
    return;
  }
  if (!order.publicTokenExpiresAt || order.publicTokenExpiresAt.getTime() <= Date.now()) {
    res.status(410).json({ error: "Liên kết thanh toán đã hết hạn." });
    return;
  }
  if (refresh && order.providerId === "momo" && order.status === "pending") {
    const credentials = getMomoCredentials();
    if (!credentials) {
      res.status(503).json({ error: "Không thể xác minh trạng thái thanh toán lúc này." });
      return;
    }
    try {
      const provider = await queryMomoOrder({ orderId: order.orderReference }, credentials);
      if (Number(provider.amount) !== Number(order.amount)) {
        res.status(409).json({ error: "Số tiền nhà cung cấp không khớp yêu cầu thanh toán." });
        return;
      }
      if (provider.resultCode === 0) {
        await db.transaction(async (tx) => {
          const [payment] = await tx.select().from(transactionsTable)
            .where(eq(transactionsTable.paymentOrderId, order.id)).for("update");
          if (!payment || payment.sessionId !== order.sessionId || payment.lotId !== order.lotId
            || Number(payment.amount) !== Number(order.amount)) throw new Error("Public payment scope mismatch");
          if (payment.status === "pending") {
            await tx.update(transactionsTable).set({
              status: "succeeded",
              providerPaymentId: String(provider.transId),
              providerStatus: "query_succeeded",
              providerPayload: { provider: "momo", resultCode: provider.resultCode, source: "public_status_query" },
              updatedAt: new Date(),
            }).where(eq(transactionsTable.id, payment.id));
            await tx.update(paymentOrdersTable).set({ status: "succeeded", updatedAt: new Date() })
              .where(eq(paymentOrdersTable.id, order.id));
          }
        });
      } else if (provider.resultCode !== 9000 && Date.now() >= order.expiresAt.getTime()) {
        await db.transaction(async (tx) => {
          await tx.update(transactionsTable).set({
            status: "failed",
            failureReason: `MoMo status ${provider.resultCode}`,
            providerStatus: "query_expired",
            updatedAt: new Date(),
          }).where(and(eq(transactionsTable.paymentOrderId, order.id), eq(transactionsTable.status, "pending")));
          await tx.update(paymentOrdersTable).set({ status: "expired", updatedAt: new Date() })
            .where(eq(paymentOrdersTable.id, order.id));
        });
      }
      [order] = await db.select().from(paymentOrdersTable)
        .where(eq(paymentOrdersTable.publicTokenHash, tokenHash)).limit(1);
    } catch (error) {
      req.log.error({ err: error }, "Public MoMo payment status lookup failed");
      res.status(502).json({ error: "Không thể xác minh trạng thái với nhà cung cấp." });
      return;
    }
  }
  const [[qrCode], [payment]] = await Promise.all([
    db.select().from(paymentQrCodesTable).where(eq(paymentQrCodesTable.paymentOrderId, order.id)).limit(1),
    db.select().from(transactionsTable).where(eq(transactionsTable.paymentOrderId, order.id)).limit(1),
  ]);
  res.setHeader("Cache-Control", "no-store, private");
  res.json({
    orderReference: order.orderReference,
    amount: Number(order.amount),
    currency: order.currency,
    status: order.status,
    expiresAt: order.expiresAt,
    qrCode: order.status === "pending" && qrCode ? {
      imageUrl: qrCode.qrImageUrl,
      payload: qrCode.qrPayload,
      expiresAt: qrCode.expiresAt,
    } : null,
    receipt: order.status === "succeeded" && payment?.status === "succeeded" ? {
      receiptReference: payment.providerPaymentId ?? order.orderReference,
      paidAt: payment.updatedAt,
      amount: Number(payment.amount),
      currency: order.currency,
    } : null,
  });
}

publicPaymentRouter.get("/:token", (req, res) => getPublicOrder(req, res, false));
publicPaymentRouter.get("/:token/refresh", (req, res) => getPublicOrder(req, res, true));

const handlePaymentOrder = async (req: any, res: any, refreshProviderStatus: boolean): Promise<void> => {
  const params = GetPaymentOrderParams.safeParse(req.params);
  if (!params.success || !req.auth) {
    res.status(400).json({ error: params.success ? "Tài khoản chưa được xác thực." : params.error.message });
    return;
  }
  const scope = req.auth.role === "super_admin"
    ? eq(paymentOrdersTable.id, params.data.id)
    : and(
        eq(paymentOrdersTable.id, params.data.id),
        req.auth.allowedLotIds.length
          ? inArray(paymentOrdersTable.lotId, req.auth.allowedLotIds)
          : eq(paymentOrdersTable.lotId, -1),
      );
  let [order] = await db.select().from(paymentOrdersTable).where(scope).limit(1);
  if (!order) {
    res.status(404).json({ error: "Không tìm thấy yêu cầu thanh toán." });
    return;
  }
  if (refreshProviderStatus && order.providerId === "momo" && order.status === "pending") {
    const credentials = getMomoCredentials();
    if (!credentials) {
      res.status(503).json({ error: "MoMo chưa được cấu hình để tra cứu trạng thái." });
      return;
    }
    try {
      const provider = await queryMomoOrder({ orderId: order.orderReference }, credentials);
      if (Number(provider.amount) !== Number(order.amount)) {
        res.status(409).json({ error: "Số tiền MoMo không khớp payment order." });
        return;
      }
      if (provider.resultCode === 0) {
        await db.transaction(async (tx) => {
          const [payment] = await tx.select().from(transactionsTable)
            .where(eq(transactionsTable.paymentOrderId, order.id)).for("update");
          if (!payment || payment.lotId !== order.lotId || payment.sessionId !== order.sessionId
            || Number(payment.amount) !== Number(order.amount)) throw new Error("MoMo payment scope mismatch");
          if (payment.status === "pending") {
            await tx.update(transactionsTable).set({
              status: "succeeded",
              providerPaymentId: String(provider.transId),
              providerStatus: "query_succeeded",
              providerPayload: { provider: "momo", resultCode: provider.resultCode, source: "status_query" },
              updatedAt: new Date(),
            }).where(eq(transactionsTable.id, payment.id));
            await tx.update(paymentOrdersTable).set({ status: "succeeded", updatedAt: new Date() })
              .where(eq(paymentOrdersTable.id, order.id));
          }
        });
      } else if (provider.resultCode !== 9000 && Date.now() >= order.expiresAt.getTime()) {
        await db.transaction(async (tx) => {
          await tx.update(transactionsTable).set({
            status: "failed",
            failureReason: `MoMo status ${provider.resultCode}`,
            providerStatus: "query_expired",
            updatedAt: new Date(),
          }).where(and(eq(transactionsTable.paymentOrderId, order.id), eq(transactionsTable.status, "pending")));
          await tx.update(paymentOrdersTable).set({ status: "expired", updatedAt: new Date() })
            .where(eq(paymentOrdersTable.id, order.id));
        });
      }
      [order] = await db.select().from(paymentOrdersTable).where(scope).limit(1);
    } catch (error) {
      req.log.error({ err: error, paymentOrderId: order.id }, "MoMo payment status lookup failed");
      res.status(502).json({ error: "Không thể xác minh lại trạng thái với MoMo." });
      return;
    }
  }
  const [qrCode] = await db.select().from(paymentQrCodesTable)
    .where(eq(paymentQrCodesTable.paymentOrderId, order.id))
    .limit(1);
  res.json(GetPaymentOrderResponse.parse({
    ...order,
    amount: Number(order.amount),
    driverPaymentToken: order.publicTokenHash
      ? createDriverPaymentToken(order.id, order.orderReference)
      : null,
    qrCode: qrCode ? {
      providerId: qrCode.providerId,
      providerReference: qrCode.providerReference,
      qrPayload: qrCode.qrPayload,
      qrImageUrl: qrCode.qrImageUrl,
      expiresAt: qrCode.expiresAt,
    } : null,
  }));
};

router.get("/:id/refresh", (req, res) => handlePaymentOrder(req, res, true));
router.get("/:id", (req, res) => handlePaymentOrder(req, res, false));

export default router;
