import { Router } from "express";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { listOpenOverdueSupportAccessAlerts, lockSupportAccessGrant, resolveOverdueSupportAccessAlert } from "../lib/support-access-overdue-alerts";
import { apiAuditLogsTable, db, parkingLotsTable, supportAccessGrantsTable, supportAccessSlaSettingsTable, usersTable } from "@workspace/db";

const router = Router();
const pendingRequestConstraint = "support_access_one_pending_per_requester_lot_unique";
const approvingUsersTable = alias(usersTable, "support_access_approver");
const reviewerUsersTable = alias(usersTable, "support_access_reviewer");
const DEFAULT_SLA_MINUTES = 30;
const MIN_SLA_MINUTES = 1;
const MAX_SLA_MINUTES = 1440;

router.get("/alerts", async (req, res): Promise<void> => {
  if (!req.auth || !["support_noc", "super_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Không có quyền xem cảnh báo quyền truy cập." }); return;
  }
  const alerts = await listOpenOverdueSupportAccessAlerts(req.auth.role === "super_admin" ? null : req.auth.allowedLotIds);
  res.json(alerts);
});

function isPendingRequestConflict(error: unknown): boolean {
  const candidate = error as { code?: unknown; constraint?: unknown; cause?: { code?: unknown; constraint?: unknown } } | null;
  const databaseError = candidate?.code ? candidate : candidate?.cause;
  return databaseError?.code === "23505" && databaseError.constraint === pendingRequestConstraint;
}

router.get("/eligible-lots", async (req, res): Promise<void> => {
  if (req.auth?.role !== "support_noc") { res.status(403).json({ error: "Chỉ Support/NOC được xem phạm vi bãi." }); return; }
  const lots = req.auth.allowedLotIds.length
    ? await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name, city: parkingLotsTable.city })
      .from(parkingLotsTable).where(inArray(parkingLotsTable.id, req.auth.allowedLotIds))
    : [];
  res.json(lots);
});

router.get("/", async (req, res): Promise<void> => {
  if (!req.auth || !["support_noc", "super_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Không có quyền xem yêu cầu truy cập hỗ trợ." }); return;
  }
  const rows = await db.select({
    id: supportAccessGrantsTable.id, requesterId: supportAccessGrantsTable.requesterId,
    requesterName: usersTable.name, lotId: supportAccessGrantsTable.lotId,
    lotName: parkingLotsTable.name, reason: supportAccessGrantsTable.reason,
    status: supportAccessGrantsTable.status,
    approvedBy: sql<number | null>`CASE WHEN ${supportAccessGrantsTable.approvedBy} IS NOT NULL AND ${supportAccessGrantsTable.status} IN ('approved', 'revoked', 'expired') THEN ${supportAccessGrantsTable.approvedBy} ELSE NULL END`,
    approvedByName: sql<string | null>`CASE WHEN ${supportAccessGrantsTable.approvedBy} IS NOT NULL AND ${supportAccessGrantsTable.status} IN ('approved', 'revoked', 'expired') THEN ${approvingUsersTable.name} ELSE NULL END`,
    approvedAt: sql<Date | null>`CASE WHEN ${supportAccessGrantsTable.approvedBy} IS NOT NULL AND ${supportAccessGrantsTable.status} IN ('approved', 'revoked', 'expired') THEN ${supportAccessGrantsTable.reviewedAt} ELSE NULL END`,
    rejectedBy: supportAccessGrantsTable.rejectedBy, rejectedAt: supportAccessGrantsTable.rejectedAt,
    rejectedByName: reviewerUsersTable.name,
    rejectionReason: supportAccessGrantsTable.rejectionReason,
    reviewedAt: supportAccessGrantsTable.reviewedAt, expiresAt: supportAccessGrantsTable.expiresAt,
    revokedAt: supportAccessGrantsTable.revokedAt, createdAt: supportAccessGrantsTable.createdAt,
  }).from(supportAccessGrantsTable)
    .innerJoin(usersTable, eq(usersTable.id, supportAccessGrantsTable.requesterId))
    .leftJoin(approvingUsersTable, eq(approvingUsersTable.id, supportAccessGrantsTable.approvedBy))
    .leftJoin(reviewerUsersTable, eq(reviewerUsersTable.id, supportAccessGrantsTable.rejectedBy))
    .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, supportAccessGrantsTable.lotId))
    .where(req.auth.role === "super_admin" ? undefined : eq(supportAccessGrantsTable.requesterId, req.auth.userId))
    .orderBy(desc(supportAccessGrantsTable.createdAt)).limit(100);
  res.json(rows.map((row) => row.status === "rejected" ? row : {
    ...row,
    rejectedBy: null,
    rejectedAt: null,
    rejectedByName: null,
    rejectionReason: null,
  }));
});

router.post("/", async (req, res): Promise<void> => {
  const auth = req.auth;
  const lotId = Number(req.body?.lotId);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (auth?.role !== "support_noc" || !Number.isSafeInteger(lotId) || !auth.allowedLotIds.includes(lotId)
    || reason.length < 10 || reason.length > 500) {
    res.status(400).json({ error: "Chọn bãi trong phạm vi được giao và nhập lý do từ 10 đến 500 ký tự." }); return;
  }
  const [pending] = await db.select({ id: supportAccessGrantsTable.id }).from(supportAccessGrantsTable)
    .where(and(eq(supportAccessGrantsTable.requesterId, auth.userId), eq(supportAccessGrantsTable.lotId, lotId), eq(supportAccessGrantsTable.status, "requested")));
  if (pending) { res.status(409).json({ error: "Đã có yêu cầu truy cập chờ duyệt cho bãi này." }); return; }
  try {
    const grant = await db.transaction(async (tx) => {
      const [created] = await tx.insert(supportAccessGrantsTable).values({
        requesterId: auth.userId, lotId, reason, status: "requested",
      }).returning();
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: auth.userId, action: "support_access.requested", resource: "support_access_grant",
        resourceId: String(created.id), outcome: JSON.stringify({ lotId, reason }), ipAddress: req.ip ?? null,
      });
      return created;
    });
    res.status(201).json(grant);
  } catch (error) {
    if (isPendingRequestConflict(error)) {
      res.status(409).json({ error: "Đã có yêu cầu truy cập chờ duyệt cho bãi này." });
      return;
    }
    throw error;
  }
});

router.post("/:id/approve", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Chỉ Super Admin được duyệt." }); return; }
  const id = Number(req.params.id);
  const hours = Number(req.body?.hours);
  if (!Number.isSafeInteger(id) || id < 1 || !Number.isInteger(hours) || hours < 1 || hours > 4) {
    res.status(400).json({ error: "Thời hạn truy cập phải từ 1 đến 4 giờ." }); return;
  }
  const grant = await db.transaction(async (tx) => {
    await lockSupportAccessGrant(tx, id);
    const [approved] = await tx.update(supportAccessGrantsTable).set({
      status: "approved", approvedBy: req.auth!.userId, reviewedAt: new Date(),
      expiresAt: new Date(Date.now() + hours * 60 * 60 * 1000),
    }).where(and(eq(supportAccessGrantsTable.id, id), eq(supportAccessGrantsTable.status, "requested"))).returning();
    if (!approved) return null;
    await resolveOverdueSupportAccessAlert(tx, id, approved.lotId);
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: req.auth!.userId, action: "support_access.approved", resource: "support_access_grant",
      resourceId: String(id), outcome: JSON.stringify({ requesterId: approved.requesterId, lotId: approved.lotId, expiresAt: approved.expiresAt }),
      ipAddress: req.ip ?? null,
    });
    return approved;
  });
  if (!grant) { res.status(409).json({ error: "Yêu cầu không còn ở trạng thái chờ duyệt." }); return; }
  res.json(grant);
});

router.post("/:id/revoke", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Chỉ Super Admin được thu hồi." }); return; }
  const id = Number(req.params.id);
  const [grant] = await db.update(supportAccessGrantsTable).set({
    status: "revoked", revokedAt: new Date(), expiresAt: new Date(),
  }).where(and(eq(supportAccessGrantsTable.id, id), eq(supportAccessGrantsTable.status, "approved"), gt(supportAccessGrantsTable.expiresAt, new Date()))).returning();
  if (!grant) { res.status(409).json({ error: "Không có quyền truy cập đang hoạt động để thu hồi." }); return; }
  await db.insert(apiAuditLogsTable).values({
    actorUserId: req.auth.userId, action: "support_access.revoked", resource: "support_access_grant",
    resourceId: String(id), outcome: JSON.stringify({ requesterId: grant.requesterId, lotId: grant.lotId }),
    ipAddress: req.ip ?? null,
  });
  res.json(grant);
});

router.post("/:id/reject", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Chỉ Super Admin được từ chối." }); return; }
  const id = Number(req.params.id);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!Number.isSafeInteger(id) || id < 1 || reason.length < 10 || reason.length > 500) {
    res.status(400).json({ error: "Nhập lý do từ chối từ 10 đến 500 ký tự." }); return;
  }
  const grant = await db.transaction(async (tx) => {
    await lockSupportAccessGrant(tx, id);
    const [rejected] = await tx.update(supportAccessGrantsTable).set({
      status: "rejected", rejectedBy: req.auth!.userId, rejectedAt: new Date(),
      reviewedAt: new Date(), rejectionReason: reason,
    }).where(and(eq(supportAccessGrantsTable.id, id), eq(supportAccessGrantsTable.status, "requested"))).returning();
    if (!rejected) return null;
    await resolveOverdueSupportAccessAlert(tx, id, rejected.lotId);
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: req.auth!.userId, action: "support_access.rejected", resource: "support_access_grant",
      resourceId: String(id),
      outcome: JSON.stringify({ requesterId: rejected.requesterId, lotId: rejected.lotId, reason }),
      ipAddress: req.ip ?? null,
    });
    return rejected;
  });
  if (!grant) { res.status(409).json({ error: "Yêu cầu không còn ở trạng thái chờ duyệt." }); return; }
  res.json(grant);
});

async function readSlaSettings() {
  await db.insert(supportAccessSlaSettingsTable).values({ id: 1 }).onConflictDoNothing();
  const [settings] = await db.select().from(supportAccessSlaSettingsTable);
  return settings;
}

router.get("/sla", async (req, res): Promise<void> => {
  if (!req.auth || !["support_noc", "super_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Không có quyền xem cấu hình SLA." }); return;
  }
  const settings = await readSlaSettings();
  res.json({
    overdueAfterMinutes: settings?.overdueAfterMinutes ?? DEFAULT_SLA_MINUTES,
    defaultOverdueAfterMinutes: DEFAULT_SLA_MINUTES,
    minimumOverdueAfterMinutes: MIN_SLA_MINUTES,
    maximumOverdueAfterMinutes: MAX_SLA_MINUTES,
  });
});

router.put("/sla", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được thay đổi ngưỡng SLA." }); return;
  }
  const overdueAfterMinutes = req.body?.overdueAfterMinutes;
  if (!Number.isSafeInteger(overdueAfterMinutes)
    || overdueAfterMinutes < MIN_SLA_MINUTES || overdueAfterMinutes > MAX_SLA_MINUTES) {
    res.status(400).json({ error: `Ngưỡng SLA phải từ ${MIN_SLA_MINUTES} đến ${MAX_SLA_MINUTES} phút.` }); return;
  }
  const settings = await db.transaction(async (tx) => {
    await tx.insert(supportAccessSlaSettingsTable).values({ id: 1 }).onConflictDoNothing();
    const [previous] = await tx.select().from(supportAccessSlaSettingsTable);
    const [updated] = await tx.update(supportAccessSlaSettingsTable).set({
      overdueAfterMinutes,
      updatedBy: req.auth!.userId,
      updatedAt: new Date(),
    }).where(eq(supportAccessSlaSettingsTable.id, 1)).returning();
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: req.auth!.userId, action: "support_access.sla_updated",
      resource: "support_access_sla", resourceId: "1",
      outcome: JSON.stringify({
        previousOverdueAfterMinutes: previous?.overdueAfterMinutes ?? DEFAULT_SLA_MINUTES,
        overdueAfterMinutes,
      }),
      ipAddress: req.ip ?? null,
    });
    return updated;
  });
  res.json({
    overdueAfterMinutes: settings.overdueAfterMinutes,
    defaultOverdueAfterMinutes: DEFAULT_SLA_MINUTES,
    minimumOverdueAfterMinutes: MIN_SLA_MINUTES,
    maximumOverdueAfterMinutes: MAX_SLA_MINUTES,
  });
});

export default router;
