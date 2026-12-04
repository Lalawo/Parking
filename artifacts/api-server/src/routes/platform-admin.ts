import { Router, type Request, type Response } from "express";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  apiClientCredentialsTable, backupVerificationRunsTable, dataGovernanceRequestsTable, dataLegalHoldsTable,
  dataRetentionPoliciesTable, db, platformAdminConfigHistoryTable, platformAdminConfigsTable,
  systemLogsTable, webhookDeliveriesTable, alertsTable, deviceLogsTable, usersTable,
} from "@workspace/db";
import { findUnregisteredApiPrefixes, getDisabledMenuPaths, invalidatePlatformRuntimePolicy, isMenuPathEnabled } from "../lib/platform-runtime-policy";
import { validateWebhookEndpoint } from "../lib/webhook-helpers";
import { parkingLotsTable } from "@workspace/db";

const router = Router();
const retentionTypes = ["system_logs", "alerts", "device_logs"] as const;
type RetentionType = typeof retentionTypes[number];
const retentionTypeSchema = z.enum(retentionTypes);
const retentionTables: Record<RetentionType, string> = {
  system_logs: "system_logs",
  alerts: "alerts",
  device_logs: "device_logs",
};
const retentionModels = {
  system_logs: systemLogsTable,
  alerts: alertsTable,
  device_logs: deviceLogsTable,
};
const defaultRetentionDays: Record<RetentionType, number> = { system_logs: 730, alerts: 730, device_logs: 180 };
const categories = [
  "connector", "api_client", "webhook", "rate_limit", "secret_reference",
  "feature_flag", "offline_sync", "notification", "release",
] as const;
const portalRoles = ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin", "support_noc"] as const;
type PortalRole = typeof portalRoles[number];
type Category = typeof categories[number];
const categorySchema = z.enum(categories);
const allowedConfigurationKeys: Record<Category, ReadonlySet<string>> = {
  connector: new Set(["provider", "baseUrl", "authType", "secretReference", "scopes", "timeoutSeconds"]),
  api_client: new Set(["clientId", "description", "scopes", "rateLimitPerMinute", "expiresAt", "parkingLotIds"]),
  webhook: new Set(["endpointUrl", "eventTypes", "signingSecretReference", "retryPolicy"]),
  rate_limit: new Set(["scope", "requestsPerMinute", "burst", "windowSeconds"]),
  secret_reference: new Set(["secretReference", "purpose", "owner"]),
  feature_flag: new Set(["description", "rolloutPercent", "environments", "targetRoles", "menuPath", "menuPaths", "apiPrefixes", "protectedApiPrefixes", "moduleKey", "portalRole", "portalAccess"]),
  offline_sync: new Set(["syncIntervalSeconds", "maxQueueSize", "conflictResolution", "enabledEntityTypes"]),
  notification: new Set(["channel", "eventTypes", "templateKey", "recipient"]),
  release: new Set(["releaseVersion", "releaseNotes", "rolloutStrategy", "targetEnvironment"]),
};
const configurationSchema = z.record(z.string(), z.unknown()).refine(
  (value) => JSON.stringify(value).length <= 16_000,
  "Cấu hình vượt quá giới hạn 16 KB.",
);
const recordInput = z.object({
  category: categorySchema,
  configKey: z.string().trim().min(2).max(80).regex(/^[a-z0-9][a-z0-9._-]*$/),
  label: z.string().trim().min(2).max(120),
  enabled: z.boolean().default(false),
  configuration: configurationSchema.default({}),
});
const recordUpdate = z.object({
  label: z.string().trim().min(2).max(120).optional(),
  enabled: z.boolean().optional(),
  configuration: configurationSchema.optional(),
  expectedVersion: z.number().int().positive(),
});
const actionInput = z.object({ action: z.enum(["test", "publish", "disable", "rollback"]) });
const MODULE_POLICY_BYPASS_PREFIXES = [
  "/platform-admin", "/auth", "/health", "/healthz", "/camera-streams", "/payment-orders/public",
];

function isModulePolicyBypassPrefix(prefix: string) {
  return MODULE_POLICY_BYPASS_PREFIXES.some((blocked) => prefix === blocked || prefix.startsWith(`${blocked}/`));
}

function superAdminOnly(req: Request, res: Response): boolean {
  if (req.auth?.role === "super_admin") return true;
  res.status(403).json({ error: "Chỉ Super Admin được quản lý cấu hình nền tảng." });
  return false;
}

function includesSecretValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(includesSecretValue);
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, child]) =>
    (/(password|secret|token|private.?key|access.?key)/i.test(key) && !["secretReference", "signingSecretReference"].includes(key)) ||
    includesSecretValue(child),
  );
}

function validConfiguration(category: Category, value: Record<string, unknown>) {
  const keysValid = Object.keys(value).every((key) => allowedConfigurationKeys[category].has(key)) &&
    [value.secretReference, value.signingSecretReference].every((reference) =>
      reference === undefined || (typeof reference === "string" && /^[A-Z][A-Z0-9_]{2,80}$/.test(reference)),
    );
  if (!keysValid) return false;
  if (category === "rate_limit") {
    return typeof value.scope === "string" && /^\/[a-z0-9/-]*$/i.test(value.scope) &&
      Number.isInteger(Number(value.requestsPerMinute)) && Number(value.requestsPerMinute) > 0 &&
      (value.burst === undefined || (Number.isInteger(Number(value.burst)) && Number(value.burst) >= 0)) &&
      (value.windowSeconds === undefined || (Number.isInteger(Number(value.windowSeconds)) && Number(value.windowSeconds) > 0));
  }
  if (category === "feature_flag") {
    if (typeof value.moduleKey === "string") {
      const validRoles = ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin", "support_noc"];
      const paths = value.menuPaths;
      const access = value.portalAccess;
      const pathsValid = Array.isArray(paths) && paths.length > 0 &&
        paths.every((path) => typeof path === "string" && /^\/(super-admin|partner|lot|staff|tech|support)(\/[a-z0-9-]+)*$/i.test(path));
      const accessValid = typeof value.portalRole === "string" && validRoles.includes(value.portalRole) &&
        access !== null && typeof access === "object" && !Array.isArray(access) &&
        Object.entries(access).every(([role, enabled]) => validRoles.includes(role) && typeof enabled === "boolean");
      const apiPrefixes = value.apiPrefixes;
      const apiPrefixesValid = Array.isArray(apiPrefixes) &&
        apiPrefixes.every((prefix) => typeof prefix === "string" && /^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/i.test(prefix) &&
          !isModulePolicyBypassPrefix(prefix));
      const protectedPrefixes = value.protectedApiPrefixes;
      const protectedPrefixesValid = protectedPrefixes === undefined ||
        (Array.isArray(protectedPrefixes) && protectedPrefixes.every((prefix) => prefix === "/platform-admin"));
      return pathsValid && accessValid && apiPrefixesValid && protectedPrefixesValid;
    }
    const menuPathValid = typeof value.menuPath === "string" && /^\/(super-admin|partner|lot|staff|tech|support)(\/[a-z0-9-]+)*$/i.test(value.menuPath);
    const apiPrefixes = value.apiPrefixes;
    const apiPrefixesValid = Array.isArray(apiPrefixes) && apiPrefixes.length > 0 &&
      apiPrefixes.every((prefix) => typeof prefix === "string" && /^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/i.test(prefix) &&
        !isModulePolicyBypassPrefix(prefix));
    const rolesValid = value.targetRoles === undefined || (Array.isArray(value.targetRoles) &&
      value.targetRoles.every((role) => ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin", "support_noc"].includes(String(role))));
    return value.protectedApiPrefixes === undefined && menuPathValid && apiPrefixesValid && rolesValid &&
      Number(value.rolloutPercent ?? 0) >= 0 && Number(value.rolloutPercent ?? 0) <= 100;
  }
  if (category === "webhook") {
    return typeof value.endpointUrl === "string" && Array.isArray(value.eventTypes) &&
      value.eventTypes.length > 0 && value.eventTypes.every((eventType) => typeof eventType === "string" && /^[a-z0-9][a-z0-9._-]{1,80}$/i.test(eventType)) &&
      typeof value.signingSecretReference === "string" && /^[A-Z][A-Z0-9_]{2,80}$/.test(value.signingSecretReference) &&
      (value.retryPolicy === undefined || ["none", "standard", "extended"].includes(String(value.retryPolicy)));
  }
  if (category === "api_client") {
    const scopes = value.scopes;
    const lots = value.parkingLotIds;
    return typeof value.clientId === "string" && value.clientId.trim().length > 1 &&
      Array.isArray(scopes) && scopes.length > 0 && scopes.every((scope) =>
        typeof scope === "string" && /^(GET):\/(parking-lots|parking-sessions|transactions|tickets)(\/[1-9]\d*)?$/.test(scope)) &&
      Array.isArray(lots) && lots.length > 0 && lots.every((lotId) => Number.isSafeInteger(lotId) && Number(lotId) > 0) &&
      Number.isInteger(Number(value.rateLimitPerMinute)) && Number(value.rateLimitPerMinute) > 0;
  }
  return true;
}

async function audit(actorUserId: number, action: string, configId: number, details: string) {
  await db.insert(systemLogsTable).values({
    userId: actorUserId,
    action,
    module: "platform_admin",
    entityType: "platform_admin_config",
    entityId: configId,
    details,
    level: "info",
  });
}

function portalAccessChanges(
  beforeConfiguration: Record<string, unknown> | null,
  afterConfiguration: Record<string, unknown>,
) {
  const moduleKey = afterConfiguration.moduleKey;
  if (typeof moduleKey !== "string") return null;
  const accessMap = (configuration: Record<string, unknown> | null) => {
    const access = configuration?.portalAccess;
    return access && typeof access === "object" && !Array.isArray(access)
      ? access as Record<string, unknown>
      : {};
  };
  const before = accessMap(beforeConfiguration);
  const after = accessMap(afterConfiguration);
  const changes = portalRoles.flatMap((role) => {
    const beforeEnabled = before[role] !== false;
    const afterEnabled = after[role] !== false;
    return beforeEnabled === afterEnabled ? [] : [{ role, beforeEnabled, afterEnabled }];
  });
  return changes.length ? { moduleKey, changes } : null;
}

function insertPortalAccessAudit(
  executor: Pick<typeof db, "insert">,
  actorUserId: number,
  configId: number,
  configKey: string,
  permissionChange: ReturnType<typeof portalAccessChanges>,
) {
  if (!permissionChange) return Promise.resolve();
  return executor.insert(systemLogsTable).values({
    userId: actorUserId,
    action: "portal_module.permission_changed",
    module: "platform_admin",
    entityType: "portal_module",
    entityId: configId,
    details: JSON.stringify({ configKey, ...permissionChange }),
    level: "info",
  });
}

const retentionTable = (dataType: RetentionType) => retentionTables[dataType];
type RetentionExecutor = Pick<typeof db, "execute">;
async function getRetentionRows(executor: RetentionExecutor, dataType: RetentionType, cutoffAt?: Date, lockRows = false) {
  const table = retentionTable(dataType);
  const governanceLogExclusion = dataType === "system_logs" ? sql`module IS DISTINCT FROM 'data_governance' AND` : sql``;
  const lockClause = lockRows ? sql`FOR UPDATE` : sql``;
  const query = cutoffAt
    ? sql`SELECT id, created_at AS "createdAt" FROM ${sql.raw(table)} WHERE ${governanceLogExclusion} created_at < ${cutoffAt} ORDER BY id ${lockClause}`
    : sql`SELECT id, created_at AS "createdAt" FROM ${sql.raw(table)} ${dataType === "system_logs" ? sql`WHERE module IS DISTINCT FROM 'data_governance'` : sql``} ORDER BY id ${lockClause}`;
  const result = await executor.execute(query) as unknown as { rows: Array<{ id: number; createdAt: Date | string }> };
  return result.rows ?? [];
}
function retentionDigest(rows: Array<{ id: number; createdAt: Date | string }>) {
  return createHash("sha256").update(rows.map((row) => `${row.id}:${new Date(row.createdAt).toISOString()}`).join("\n")).digest("hex");
}
async function auditDataGovernance(actorUserId: number, action: string, details: Record<string, unknown>) {
  await db.insert(systemLogsTable).values({
    userId: actorUserId, action, module: "data_governance", entityType: "data_governance",
    details: JSON.stringify(details), level: "warning",
  });
}

router.get("/data-governance", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const [policies, holds, requests, verificationRuns] = await Promise.all([
    db.select().from(dataRetentionPoliciesTable),
    db.select().from(dataLegalHoldsTable).orderBy(desc(dataLegalHoldsTable.createdAt)).limit(100),
    db.select().from(dataGovernanceRequestsTable).orderBy(desc(dataGovernanceRequestsTable.createdAt)).limit(50),
    db.select().from(backupVerificationRunsTable).orderBy(desc(backupVerificationRunsTable.createdAt)).limit(20),
  ]);
  const byType = new Map(policies.map((policy) => [policy.dataType, policy]));
  res.setHeader("Cache-Control", "no-store");
  res.json({
    policies: retentionTypes.map((dataType) => ({
      dataType, retentionDays: byType.get(dataType)?.retentionDays ?? defaultRetentionDays[dataType],
      enabled: byType.get(dataType)?.enabled === 1, updatedAt: byType.get(dataType)?.updatedAt ?? null,
    })),
    holds, requests, verificationRuns,
    backupCapability: {
      providerBackupStatus: "manual_verification_required",
      note: "Replit PITR/scheduled backups are managed in Database > Production > View all backups and are not exposed to this application API.",
      restoreSafety: "Ứng dụng chỉ chạy bài kiểm tra phục hồi tạm thời trong Development; không có endpoint ghi đè Production.",
    },
  });
});

router.put("/data-governance/retention/:dataType", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const type = retentionTypeSchema.safeParse(req.params.dataType);
  const body = z.object({ retentionDays: z.number().int().min(7).max(3650), enabled: z.boolean() }).safeParse(req.body);
  if (!type.success || !body.success) { res.status(400).json({ error: "Loại dữ liệu hoặc thời hạn lưu không hợp lệ (7–3650 ngày)." }); return; }
  const [policy] = await db.insert(dataRetentionPoliciesTable).values({
    dataType: type.data, retentionDays: body.data.retentionDays, enabled: body.data.enabled ? 1 : 0,
    updatedBy: req.auth!.userId, updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: dataRetentionPoliciesTable.dataType,
    set: { retentionDays: body.data.retentionDays, enabled: body.data.enabled ? 1 : 0, updatedBy: req.auth!.userId, updatedAt: new Date() },
  }).returning();
  await auditDataGovernance(req.auth!.userId, "data_retention.policy_changed", { dataType: type.data, ...body.data });
  res.json(policy);
});

router.post("/data-governance/legal-holds", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const body = z.object({ dataType: retentionTypeSchema, reason: z.string().trim().min(8).max(500) }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "Chọn loại dữ liệu và ghi rõ lý do bảo toàn (tối thiểu 8 ký tự)." }); return; }
  const [hold] = await db.insert(dataLegalHoldsTable).values({
    dataType: body.data.dataType, reason: body.data.reason, createdBy: req.auth!.userId,
  }).returning();
  await auditDataGovernance(req.auth!.userId, "data_legal_hold.created", { holdId: hold.id, dataType: hold.dataType, reason: hold.reason });
  res.status(201).json(hold);
});

router.post("/data-governance/legal-holds/:id/release", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const id = Number(req.params.id);
  const body = z.object({ reason: z.string().trim().min(8).max(500) }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !body.success) { res.status(400).json({ error: "Mã hold hoặc lý do kết thúc không hợp lệ." }); return; }
  const [hold] = await db.update(dataLegalHoldsTable).set({
    status: "released", releasedBy: req.auth!.userId, releasedAt: new Date(),
  }).where(and(eq(dataLegalHoldsTable.id, id), eq(dataLegalHoldsTable.status, "active"))).returning();
  if (!hold) { res.status(404).json({ error: "Legal hold không tồn tại hoặc đã được giải phóng." }); return; }
  await auditDataGovernance(req.auth!.userId, "data_legal_hold.released", { holdId: id, dataType: hold.dataType, reason: body.data.reason });
  res.json(hold);
});

router.post("/data-governance/requests/preview", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const body = z.object({
    action: z.enum(["delete", "restore_test"]),
    dataType: retentionTypeSchema,
    cutoffAt: z.string().datetime().optional(),
    reason: z.string().trim().min(8).max(500),
  }).safeParse(req.body);
  if (!body.success || (body.data?.action === "delete" && !body.data.cutoffAt)
    || (body.data?.action === "restore_test" && body.data.dataType !== "system_logs")) {
    res.status(400).json({ error: "Yêu cầu xem trước không hợp lệ; restore test hiện chỉ áp dụng cho system_logs." }); return;
  }
  const cutoffAt = body.data.action === "delete" ? new Date(body.data.cutoffAt!) : undefined;
  if (cutoffAt && cutoffAt >= new Date()) { res.status(400).json({ error: "Mốc dữ liệu cần xử lý phải nằm trong quá khứ." }); return; }
  if (body.data.action === "delete") {
    const [policy] = await db.select().from(dataRetentionPoliciesTable).where(eq(dataRetentionPoliciesTable.dataType, body.data.dataType)).limit(1);
    const retentionDays = policy?.retentionDays ?? defaultRetentionDays[body.data.dataType];
    if (policy?.enabled !== 1 || cutoffAt!.getTime() > Date.now() - retentionDays * 86_400_000) {
      res.status(409).json({ error: `Chính sách xóa chưa bật hoặc mốc phải vượt thời hạn lưu ${retentionDays} ngày.` }); return;
    }
    const [hold] = await db.select({ id: dataLegalHoldsTable.id }).from(dataLegalHoldsTable)
      .where(and(eq(dataLegalHoldsTable.dataType, body.data.dataType), eq(dataLegalHoldsTable.status, "active"))).limit(1);
    if (hold) { res.status(409).json({ error: "Legal hold đang hoạt động; thao tác xóa bị chặn." }); return; }
  }
  const rows = await getRetentionRows(db, body.data.dataType, cutoffAt);
  if (rows.length > 20_000) { res.status(413).json({ error: "Preview vượt 20.000 dòng; thu hẹp khoảng thời gian trước khi tiếp tục.", count: rows.length }); return; }
  const digest = retentionDigest(rows);
  const [request] = await db.insert(dataGovernanceRequestsTable).values({
    action: body.data.action, dataType: body.data.dataType, cutoffAt: cutoffAt ?? null,
    previewCount: rows.length, previewDigest: digest, reason: body.data.reason, requestedBy: req.auth!.userId,
  }).returning({ id: dataGovernanceRequestsTable.id });
  await auditDataGovernance(req.auth!.userId, "data_governance.preview_created", {
    requestId: request.id, action: body.data.action, dataType: body.data.dataType, count: rows.length, digest,
  });
  res.setHeader("Cache-Control", "no-store");
  res.status(201).json({
    requestId: request.id, action: body.data.action, dataType: body.data.dataType,
    cutoffAt: cutoffAt?.toISOString() ?? null, count: rows.length, digest,
    confirmationPhrase: `${body.data.action === "delete" ? "DELETE" : "RESTORE_TEST"} ${body.data.dataType} ${rows.length} ${digest.slice(0, 8)}`,
    previewColumns: ["id", "createdAt"], notice: "Chưa có dữ liệu nào bị xóa hoặc khôi phục.",
  });
});

router.post("/data-governance/requests/:id/confirm", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const id = Number(req.params.id);
  const body = z.object({ confirmationPhrase: z.string().trim().min(8).max(200) }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !body.success) { res.status(400).json({ error: "Thông tin xác nhận không hợp lệ." }); return; }
  const [request] = await db.select().from(dataGovernanceRequestsTable).where(eq(dataGovernanceRequestsTable.id, id)).limit(1);
  if (!request || request.status !== "previewed" || request.requestedBy !== req.auth!.userId) { res.status(409).json({ error: "Chỉ người tạo preview còn hiệu lực được xác nhận yêu cầu." }); return; }
  const exactPhrase = `${request.action === "delete" ? "DELETE" : "RESTORE_TEST"} ${request.dataType} ${request.previewCount} ${request.previewDigest.slice(0, 8)}`;
  if (body.data.confirmationPhrase !== exactPhrase) { res.status(400).json({ error: "Cụm xác nhận không khớp với preview." }); return; }
  const [updated] = await db.update(dataGovernanceRequestsTable).set({ status: "pending_review" })
    .where(and(eq(dataGovernanceRequestsTable.id, id), eq(dataGovernanceRequestsTable.status, "previewed"))).returning();
  await auditDataGovernance(req.auth!.userId, "data_governance.confirmed", { requestId: id, phraseMatched: true });
  res.json(updated);
});

router.post("/data-governance/requests/:id/review", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const id = Number(req.params.id);
  const body = z.object({ decision: z.enum(["approve", "reject"]), reason: z.string().trim().min(8).max(500) }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !body.success) { res.status(400).json({ error: "Quyết định hoặc lý do duyệt không hợp lệ." }); return; }
  const outcome = await db.transaction(async (tx) => {
    const [request] = await tx.select().from(dataGovernanceRequestsTable).where(eq(dataGovernanceRequestsTable.id, id)).for("update");
    if (!request || request.status !== "pending_review" || request.requestedBy === req.auth!.userId) return { conflict: true as const };
    if (body.data.decision === "reject") {
      const [updated] = await tx.update(dataGovernanceRequestsTable).set({
        status: "rejected", reviewedBy: req.auth!.userId, reviewReason: body.data.reason, reviewedAt: new Date(),
      }).where(eq(dataGovernanceRequestsTable.id, id)).returning();
      await tx.insert(systemLogsTable).values({ userId: req.auth!.userId, action: "data_governance.rejected", module: "data_governance", entityType: request.dataType, entityId: id, details: JSON.stringify({ reason: body.data.reason }), level: "warning" });
      return { updated };
    }
    if (request.action === "delete") {
      const [hold] = await tx.select({ id: dataLegalHoldsTable.id }).from(dataLegalHoldsTable)
        .where(and(eq(dataLegalHoldsTable.dataType, request.dataType), eq(dataLegalHoldsTable.status, "active"))).limit(1).for("update");
      if (hold) return { blocked: "Legal hold đang hoạt động; thao tác xóa bị chặn." as const };
      const [policy] = await tx.select().from(dataRetentionPoliciesTable)
        .where(eq(dataRetentionPoliciesTable.dataType, request.dataType)).limit(1).for("update");
      const retentionDays = policy?.retentionDays ?? defaultRetentionDays[request.dataType as RetentionType];
      if (policy?.enabled !== 1 || !request.cutoffAt
        || request.cutoffAt.getTime() > Date.now() - retentionDays * 86_400_000) {
        return { blocked: "Chính sách lưu trữ đã đổi hoặc không còn cho phép xóa; tạo preview mới." as const };
      }
    }
    const table = retentionTable(request.dataType as RetentionType);
    const rows = await getRetentionRows(
      tx, request.dataType as RetentionType,
      request.action === "delete" ? request.cutoffAt ?? undefined : undefined, true,
    );
    if (rows.length !== request.previewCount || retentionDigest(rows) !== request.previewDigest) {
      return { stale: true as const };
    }
    let summary = "";
    if (request.action === "delete") {
      if (!request.cutoffAt) return { stale: true as const };
      const ids = rows.map((row) => row.id);
      if (ids.length) {
        const model = retentionModels[request.dataType as RetentionType];
        await tx.delete(model).where(inArray(model.id, ids));
      }
      summary = `Deleted ${ids.length} rows after approval.`;
    } else {
      if (process.env.NODE_ENV !== "development" || process.env.REPLIT_DEPLOYMENT === "1") {
        return { blocked: "Restore test chỉ được chạy trong môi trường Development." as const };
      }
      const source = `parkos_restore_source_${id}`, target = `parkos_restore_target_${id}`;
      await tx.execute(sql`CREATE TEMP TABLE ${sql.raw(source)} ON COMMIT DROP AS SELECT * FROM ${sql.raw(table)} ${request.dataType === "system_logs" ? sql`WHERE module IS DISTINCT FROM 'data_governance'` : sql``}`);
      await tx.execute(sql`CREATE TEMP TABLE ${sql.raw(target)} ON COMMIT DROP AS SELECT * FROM ${sql.raw(source)} WITH NO DATA`);
      await tx.execute(sql`INSERT INTO ${sql.raw(target)} SELECT * FROM ${sql.raw(source)}`);
      const sourceCount = await tx.execute(sql`SELECT count(*)::int AS count FROM ${sql.raw(source)}`) as unknown as { rows: Array<{ count: number }> };
      const targetCount = await tx.execute(sql`SELECT count(*)::int AS count FROM ${sql.raw(target)}`) as unknown as { rows: Array<{ count: number }> };
      if (sourceCount.rows[0]?.count !== targetCount.rows[0]?.count || targetCount.rows[0]?.count !== request.previewCount) return { stale: true as const };
      summary = `Development temporary-table restore passed for ${targetCount.rows[0].count} system log rows; source data was not changed.`;
      await tx.insert(backupVerificationRunsTable).values({
        environment: "development", verificationType: "logical_restore_test", status: "passed",
        summary, performedBy: req.auth!.userId,
      });
    }
    const [updated] = await tx.update(dataGovernanceRequestsTable).set({
      status: "executed", reviewedBy: req.auth!.userId, reviewReason: body.data.reason,
      reviewedAt: new Date(), executedAt: new Date(), resultSummary: summary,
    }).where(eq(dataGovernanceRequestsTable.id, id)).returning();
    await tx.insert(systemLogsTable).values({ userId: req.auth!.userId, action: `data_governance.${request.action}_executed`, module: "data_governance", entityType: request.dataType, entityId: id, details: JSON.stringify({ requesterId: request.requestedBy, reviewerId: req.auth!.userId, reason: body.data.reason, count: request.previewCount, summary }), level: "warning" });
    return { updated };
  });
  if ("conflict" in outcome) { res.status(409).json({ error: "Yêu cầu không còn chờ duyệt hoặc người gửi không được tự duyệt." }); return; }
  if ("blocked" in outcome) { res.status(409).json({ error: outcome.blocked }); return; }
  if ("stale" in outcome) { res.status(409).json({ error: "Dữ liệu đã thay đổi sau preview; tạo preview mới." }); return; }
  res.json(outcome.updated);
});

router.get("/data-governance/backup-verifications", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const rows = await db.select().from(backupVerificationRunsTable).orderBy(desc(backupVerificationRunsTable.createdAt)).limit(50);
  res.setHeader("Cache-Control", "no-store");
  res.json(rows);
});

router.post("/data-governance/backup-verifications/provider", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const body = z.object({
    environment: z.enum(["development", "production"]),
    status: z.enum(["available", "unavailable"]),
    backupTimestamp: z.string().datetime().optional(),
    reference: z.string().trim().max(200).optional(),
    summary: z.string().trim().min(8).max(500),
  }).safeParse(req.body);
  if (!body.success || (body.data?.status === "available" && !body.data.backupTimestamp)) {
    res.status(400).json({ error: "Kết quả và thời điểm backup hợp lệ là bắt buộc khi đánh dấu khả dụng." }); return;
  }
  const [run] = await db.insert(backupVerificationRunsTable).values({
    environment: body.data.environment, verificationType: "provider_backup",
    status: body.data.status, backupTimestamp: body.data.backupTimestamp ? new Date(body.data.backupTimestamp) : null,
    reference: body.data.reference ?? null, summary: body.data.summary, performedBy: req.auth!.userId,
  }).returning();
  await auditDataGovernance(req.auth!.userId, "backup.provider_availability_checked", {
    runId: run.id, environment: run.environment, status: run.status, backupTimestamp: run.backupTimestamp, reference: run.reference, summary: run.summary,
  });
  res.status(201).json(run);
});

router.get("/configurations", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const parsed = req.query.category === undefined ? undefined : categorySchema.safeParse(req.query.category);
  if (parsed && !parsed.success) {
    res.status(400).json({ error: "Nhóm cấu hình không hợp lệ." });
    return;
  }
  const rows = await db.select().from(platformAdminConfigsTable)
    .where(parsed ? eq(platformAdminConfigsTable.category, parsed.data) : undefined)
    .orderBy(platformAdminConfigsTable.category, platformAdminConfigsTable.label);
  res.setHeader("Cache-Control", "no-store");
  res.json(rows);
});

router.get("/runtime/features", async (req, res): Promise<void> => {
  if (!req.auth) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }
  try {
    const path = typeof req.query.path === "string" ? req.query.path : "";
    res.setHeader("Cache-Control", "no-store");
    res.json({
      disabledMenuPaths: await getDisabledMenuPaths(req.auth),
      ...(path ? { enabled: await isMenuPathEnabled(req.auth, path) } : {}),
    });
  } catch (error) {
    req.log.error({ error }, "runtime feature configuration load failed");
    res.status(503).json({ error: "Không thể xác minh trạng thái tính năng." });
  }
});

router.get("/configurations/:id/history", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ error: "Mã cấu hình không hợp lệ." });
    return;
  }
  const rows = await db.select().from(platformAdminConfigHistoryTable)
    .where(eq(platformAdminConfigHistoryTable.configId, id))
    .orderBy(desc(platformAdminConfigHistoryTable.version), desc(platformAdminConfigHistoryTable.createdAt));
  res.setHeader("Cache-Control", "no-store");
  res.json(rows);
});

router.get("/webhooks/deliveries", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const requested = Number(req.query.limit ?? 50);
  if (!Number.isInteger(requested) || requested < 1 || requested > 100) {
    res.status(400).json({ error: "Số dòng lịch sử phải từ 1 đến 100." });
    return;
  }
  const rows = await db.select({
    id: webhookDeliveriesTable.id,
    eventKey: webhookDeliveriesTable.eventKey,
    eventType: webhookDeliveriesTable.eventType,
    configId: webhookDeliveriesTable.configId,
    status: webhookDeliveriesTable.status,
    attempts: webhookDeliveriesTable.attempts,
    nextAttemptAt: webhookDeliveriesTable.nextAttemptAt,
    lastAttemptAt: webhookDeliveriesTable.lastAttemptAt,
    deliveredAt: webhookDeliveriesTable.deliveredAt,
    httpStatus: webhookDeliveriesTable.httpStatus,
    responseSummary: webhookDeliveriesTable.responseSummary,
    lastError: webhookDeliveriesTable.lastError,
    endpointHost: sql<string>`substring(${webhookDeliveriesTable.endpointUrl} from 'https?://([^/:?]+)')`,
    createdAt: webhookDeliveriesTable.createdAt,
  }).from(webhookDeliveriesTable).orderBy(desc(webhookDeliveriesTable.createdAt)).limit(requested);
  res.setHeader("Cache-Control", "no-store");
  res.json(rows);
});

router.get("/configurations/:id/credentials", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const configId = Number(req.params.id);
  if (!Number.isSafeInteger(configId) || configId < 1) { res.status(400).json({ error: "Mã ứng dụng không hợp lệ." }); return; }
  const rows = await db.select({
    id: apiClientCredentialsTable.id, keyPrefix: apiClientCredentialsTable.keyPrefix,
    status: apiClientCredentialsTable.status, expiresAt: apiClientCredentialsTable.expiresAt,
    createdBy: apiClientCredentialsTable.createdBy, revokedBy: apiClientCredentialsTable.revokedBy,
    revokedAt: apiClientCredentialsTable.revokedAt, lastUsedAt: apiClientCredentialsTable.lastUsedAt,
    createdAt: apiClientCredentialsTable.createdAt,
  }).from(apiClientCredentialsTable).where(eq(apiClientCredentialsTable.configId, configId))
    .orderBy(desc(apiClientCredentialsTable.createdAt));
  res.setHeader("Cache-Control", "no-store");
  res.json(rows.map((row) => ({
    ...row,
    status: row.status === "active" && row.expiresAt && row.expiresAt <= new Date() ? "expired" : row.status,
  })));
});

router.post("/configurations/:id/credentials", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const configId = Number(req.params.id);
  const [config] = await db.select().from(platformAdminConfigsTable).where(eq(platformAdminConfigsTable.id, configId)).limit(1);
  if (!config || config.category !== "api_client" || config.status !== "published" || !config.enabled ||
    !validConfiguration("api_client", config.configuration)) {
    res.status(409).json({ error: "Ứng dụng API phải được cấu hình và phát hành trước khi cấp khóa." }); return;
  }
  const lotIds = config.configuration.parkingLotIds as number[];
  const lots = await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable);
  if (lotIds.some((id) => !lots.some((lot) => lot.id === id))) {
    res.status(400).json({ error: "Một hoặc nhiều bãi được cấp quyền không còn tồn tại." }); return;
  }
  const expiresAt = typeof config.configuration.expiresAt === "string" ? new Date(config.configuration.expiresAt) : null;
  if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date())) {
    res.status(400).json({ error: "Ngày hết hạn phải nằm trong tương lai." }); return;
  }
  const secret = `parkos_api_${randomBytes(32).toString("base64url")}`;
  const keyHash = createHash("sha256").update(secret).digest("hex");
  const [credential] = await db.transaction(async (tx) => {
    await tx.update(apiClientCredentialsTable).set({
      status: "revoked", revokedAt: new Date(), revokedBy: req.auth!.userId,
    }).where(and(eq(apiClientCredentialsTable.configId, configId), eq(apiClientCredentialsTable.status, "active")));
    return tx.insert(apiClientCredentialsTable).values({
      configId, keyHash, keyPrefix: secret.slice(0, 16), status: "active",
      expiresAt, createdBy: req.auth!.userId,
    }).returning({ id: apiClientCredentialsTable.id, keyPrefix: apiClientCredentialsTable.keyPrefix, expiresAt: apiClientCredentialsTable.expiresAt });
  });
  await audit(req.auth!.userId, "api_client.credential_issued", configId, `Issued or rotated API credential ${credential.keyPrefix}.`);
  res.setHeader("Cache-Control", "no-store");
  res.status(201).json({ ...credential, secret, note: "Copy this key now. It cannot be displayed again." });
});

router.post("/configurations/:id/credentials/:credentialId/revoke", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const configId = Number(req.params.id), credentialId = Number(req.params.credentialId);
  const [revoked] = await db.update(apiClientCredentialsTable).set({
    status: "revoked", revokedAt: new Date(), revokedBy: req.auth!.userId,
  }).where(and(
    eq(apiClientCredentialsTable.id, credentialId),
    eq(apiClientCredentialsTable.configId, configId),
    eq(apiClientCredentialsTable.status, "active"),
  )).returning({ id: apiClientCredentialsTable.id, keyPrefix: apiClientCredentialsTable.keyPrefix });
  if (!revoked) { res.status(404).json({ error: "Không tìm thấy khóa đang hoạt động." }); return; }
  await audit(req.auth!.userId, "api_client.credential_revoked", configId, `Revoked API credential ${revoked.keyPrefix}.`);
  res.json({ revoked: true, id: revoked.id });
});

type PortalAccessHistoryCursor = { createdAt: string; id: number; changeIndex: number; filterKey?: string };

function decodePortalAccessHistoryCursor(value: unknown): PortalAccessHistoryCursor | null | undefined {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.length > 512) return undefined;
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    const createdAt = decoded.createdAt;
    const id = Number(decoded.id);
    const changeIndex = Number(decoded.changeIndex ?? 0);
    const filterKey = decoded.filterKey;
    if (typeof createdAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/.test(createdAt) ||
      !Number.isFinite(Date.parse(createdAt)) || !Number.isSafeInteger(id) || id < 1 ||
      !Number.isSafeInteger(changeIndex) || changeIndex < 0 ||
      (filterKey !== undefined && (typeof filterKey !== "string" || filterKey.length > 512))) return undefined;
    return { createdAt, id, changeIndex, ...(typeof filterKey === "string" ? { filterKey } : {}) };
  } catch {
    return undefined;
  }
}

function encodePortalAccessHistoryCursor(row: {
  occurredAtCursor: string; auditId: number; changeIndex: number; filterKey: string;
}) {
  return Buffer.from(JSON.stringify({
    createdAt: row.occurredAtCursor,
    id: row.auditId,
    changeIndex: row.changeIndex,
    ...(row.filterKey ? { filterKey: row.filterKey } : {}),
  })).toString("base64url");
}

router.get("/configurations/portal-access-history", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const limit = req.query.limit === undefined ? 500 : Number(req.query.limit);
  const cursor = decodePortalAccessHistoryCursor(req.query.cursor);
  const snapshot = decodePortalAccessHistoryCursor(req.query.snapshot);
  const portal = typeof req.query.portal === "string" ? req.query.portal : "";
  const moduleKey = typeof req.query.moduleKey === "string" ? req.query.moduleKey.trim() : "";
  const actor = typeof req.query.actor === "string" ? req.query.actor.trim() : "";
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || cursor === undefined || snapshot === undefined ||
    (req.query.portal !== undefined && typeof req.query.portal !== "string") ||
    (req.query.moduleKey !== undefined && typeof req.query.moduleKey !== "string") ||
    (req.query.actor !== undefined && typeof req.query.actor !== "string") ||
    (portal && !portalRoles.includes(portal as PortalRole)) || moduleKey.length > 256 || actor.length > 256 ||
    (actor.startsWith("user:") && !/^user:\d+$/.test(actor))) {
    res.status(400).json({ error: "Số dòng hoặc con trỏ lịch sử không hợp lệ." });
    return;
  }
  const filterKey = portal || moduleKey || actor
    ? JSON.stringify({ portal, moduleKey, actor })
    : "";
  if (cursor && (cursor.filterKey ?? "") !== filterKey) {
    res.status(400).json({ error: "Con trỏ lịch sử không khớp với bộ lọc hiện tại." });
    return;
  }
  if (snapshot && (snapshot.filterKey ?? "") !== filterKey) {
    res.status(400).json({ error: "Mốc snapshot lịch sử không khớp với bộ lọc hiện tại." });
    return;
  }
  const actorUserIdMatch = actor.match(/^user:(\d+)$/);
  const actorUserIdOutOfRange = actorUserIdMatch !== null &&
    (!Number.isSafeInteger(Number(actorUserIdMatch[1])) || Number(actorUserIdMatch[1]) > 2147483647);
  const actorUserId = actorUserIdMatch && !actorUserIdOutOfRange ? Number(actorUserIdMatch[1]) : null;
  const historyQuery = await db.execute(sql`
    WITH filtered_events AS MATERIALIZED (
      SELECT
        logs.id AS audit_id,
        logs.entity_id AS config_id,
        logs.user_id AS actor_user_id,
        COALESCE(users.name, 'Tài khoản #' || COALESCE(logs.user_id::text, 'không xác định')) AS actor_name,
        details.value ->> 'configKey' AS config_key,
        details.value ->> 'moduleKey' AS module_key,
        change.value ->> 'role' AS role,
        (change.value ->> 'beforeEnabled')::boolean AS before_enabled,
        (change.value ->> 'afterEnabled')::boolean AS after_enabled,
        logs.created_at AS occurred_at,
        to_char(logs.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS occurred_at_cursor,
        (change.ordinality - 1)::integer AS change_index
      FROM system_logs AS logs
      LEFT JOIN users ON users.id = logs.user_id
      CROSS JOIN LATERAL (
        SELECT CASE
          WHEN pg_input_is_valid(logs.details, 'jsonb') THEN logs.details::jsonb
          ELSE NULL
        END AS value
      ) AS details
      JOIN LATERAL jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(details.value -> 'changes') = 'array' THEN details.value -> 'changes'
          ELSE '[]'::jsonb
        END
      ) WITH ORDINALITY AS change(value, ordinality) ON true
      WHERE logs.action = 'portal_module.permission_changed'
        AND logs.module = 'platform_admin'
        AND logs.entity_type = 'portal_module'
        AND NOT ${actorUserIdOutOfRange}
        AND (${actorUserId}::integer IS NULL OR logs.user_id = ${actorUserId}::integer)
        AND jsonb_typeof(details.value) = 'object'
        AND jsonb_typeof(details.value -> 'configKey') = 'string'
        AND jsonb_typeof(details.value -> 'moduleKey') = 'string'
        AND change.value ->> 'role' IN ('super_admin', 'partner_admin', 'lot_admin', 'staff', 'technical_admin', 'support_noc')
        AND jsonb_typeof(change.value -> 'beforeEnabled') = 'boolean'
        AND jsonb_typeof(change.value -> 'afterEnabled') = 'boolean'
        AND (${portal} = '' OR change.value ->> 'role' = ${portal})
        AND (${moduleKey} = '' OR strpos(lower(details.value ->> 'moduleKey'), lower(${moduleKey})) > 0)
        AND (
          ${actorUserId}::integer IS NOT NULL OR ${actor} = '' OR
          strpos(lower(COALESCE(users.name, 'Tài khoản #' || COALESCE(logs.user_id::text, 'không xác định'))), lower(${actor})) > 0
        )
    ),
    latest_event AS (
      SELECT occurred_at, audit_id, change_index
      FROM filtered_events
      ORDER BY audit_id DESC, change_index ASC
      LIMIT 1
    ),
    snapshot_boundary AS (
      SELECT
        CASE WHEN ${snapshot !== null} THEN ${snapshot?.createdAt ?? null}::timestamp ELSE latest_event.occurred_at END AS snapshot_created_at,
        CASE WHEN ${snapshot !== null} THEN ${snapshot?.id ?? null}::integer ELSE latest_event.audit_id END AS snapshot_audit_id,
        CASE WHEN ${snapshot !== null} THEN ${snapshot?.changeIndex ?? null}::integer ELSE latest_event.change_index END AS snapshot_change_index
      FROM (SELECT 1) AS singleton
      LEFT JOIN latest_event ON true
    ),
    snapshot_events AS (
      SELECT event.*
      FROM filtered_events AS event
      CROSS JOIN snapshot_boundary
      WHERE snapshot_boundary.snapshot_created_at IS NOT NULL
        AND (
          event.audit_id < snapshot_boundary.snapshot_audit_id
          OR (
            event.audit_id = snapshot_boundary.snapshot_audit_id
            AND event.change_index >= snapshot_boundary.snapshot_change_index
          )
        )
    ),
    matching_total AS (
      SELECT count(*) AS total FROM snapshot_events
    )
    SELECT
      matching_total.total::text AS total,
      to_char(snapshot_boundary.snapshot_created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "snapshotCreatedAt",
      snapshot_boundary.snapshot_audit_id AS "snapshotId",
      snapshot_boundary.snapshot_change_index AS "snapshotChangeIndex",
      page.audit_id AS "auditId",
      page.config_id AS "configId",
      page.actor_user_id AS "actorUserId",
      page.actor_name AS "actorName",
      page.config_key AS "configKey",
      page.module_key AS "moduleKey",
      page.role,
      page.before_enabled AS "beforeEnabled",
      page.after_enabled AS "afterEnabled",
      page.occurred_at AS "occurredAt",
      page.occurred_at_cursor AS "occurredAtCursor",
      page.change_index AS "changeIndex"
    FROM matching_total
    CROSS JOIN snapshot_boundary
    LEFT JOIN LATERAL (
      SELECT *
      FROM snapshot_events
      WHERE (
        ${cursor === null}
        OR (
          ${cursor !== null}
          AND (
            occurred_at < ${cursor?.createdAt ?? null}::timestamp
            OR (
              occurred_at = ${cursor?.createdAt ?? null}::timestamp
              AND (
                audit_id < ${cursor?.id ?? null}::integer
                OR (audit_id = ${cursor?.id ?? null}::integer AND change_index > ${cursor?.changeIndex ?? null}::integer)
              )
            )
          )
        )
      )
      ORDER BY occurred_at DESC, audit_id DESC, change_index ASC
      LIMIT ${limit + 1}
    ) AS page ON true
    ORDER BY page.occurred_at DESC NULLS LAST, page.audit_id DESC NULLS LAST, page.change_index ASC NULLS LAST
  `) as unknown as { rows: Array<{
    total: string;
    snapshotCreatedAt: string | null;
    snapshotId: number | null;
    snapshotChangeIndex: number | null;
    auditId: number | null;
    configId: number | null;
    actorUserId: number | null;
    actorName: string | null;
    configKey: string | null;
    moduleKey: string | null;
    role: PortalRole | null;
    beforeEnabled: boolean | null;
    afterEnabled: boolean | null;
    occurredAt: Date | null;
    occurredAtCursor: string | null;
    changeIndex: number | null;
  }> };
  const resultRows = historyQuery.rows;
  const total = Number(resultRows[0]?.total ?? 0);
  const pageEvents = resultRows
    .filter((row) => row.auditId !== null && row.changeIndex !== null)
    .slice(0, limit + 1);
  const hasMore = pageEvents.length > limit;
  const visibleEvents = pageEvents.slice(0, limit);
  const items = visibleEvents.map((event) => ({
    auditId: event.auditId!,
    configId: event.configId,
    configKey: event.configKey!,
    moduleKey: event.moduleKey!,
    role: event.role!,
    beforeEnabled: event.beforeEnabled!,
    afterEnabled: event.afterEnabled!,
    actorUserId: event.actorUserId,
    actorName: event.actorName!,
    occurredAt: event.occurredAt!,
  }));
  const nextCursor = hasMore && pageEvents.length
    ? encodePortalAccessHistoryCursor({
      occurredAtCursor: pageEvents[limit - 1]!.occurredAtCursor!,
      auditId: pageEvents[limit - 1]!.auditId!,
      changeIndex: pageEvents[limit - 1]!.changeIndex!,
      filterKey,
    })
    : null;
  const snapshotRow = resultRows[0];
  const snapshotToken = snapshotRow?.snapshotCreatedAt && snapshotRow.snapshotId !== null &&
    snapshotRow.snapshotChangeIndex !== null
    ? encodePortalAccessHistoryCursor({
      occurredAtCursor: snapshotRow.snapshotCreatedAt,
      auditId: snapshotRow.snapshotId,
      changeIndex: snapshotRow.snapshotChangeIndex,
      filterKey,
    })
    : null;
  res.setHeader("Cache-Control", "no-store");
  res.json({ items, nextCursor, snapshot: snapshotToken, total });
});

router.post("/configurations", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const parsed = recordInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dữ liệu cấu hình không hợp lệ.", details: parsed.error.issues });
    return;
  }
  if (includesSecretValue(parsed.data.configuration)) {
    res.status(400).json({ error: "Chỉ lưu tên tham chiếu secret; không gửi giá trị bí mật vào cấu hình." });
    return;
  }
  if (!validConfiguration(parsed.data.category, parsed.data.configuration)) {
    res.status(400).json({ error: "Các trường cấu hình không khớp với nhóm đã chọn." });
    return;
  }
  try {
    const record = await db.transaction(async (tx) => {
      const [created] = await tx.insert(platformAdminConfigsTable).values({
        ...parsed.data,
        enabled: false,
        status: "draft",
        updatedBy: req.auth!.userId,
      }).returning();
      await tx.insert(platformAdminConfigHistoryTable).values({
        configId: created.id,
        version: created.version,
        action: "created",
        snapshot: { label: created.label, enabled: created.enabled, configuration: created.configuration },
        actorUserId: req.auth!.userId,
      });
      await insertPortalAccessAudit(
        tx, req.auth!.userId, created.id, created.configKey,
        portalAccessChanges(null, created.configuration),
      );
      return created;
    });
    await audit(req.auth!.userId, "platform_config.created", record.id, `Tạo cấu hình ${record.category}/${record.configKey}.`);
    res.status(201).json(record);
  } catch (error) {
    req.log.error({ error }, "platform config create failed");
    res.status(409).json({ error: "Mã cấu hình đã tồn tại hoặc không thể lưu." });
  }
});

router.patch("/configurations/:id", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const id = Number(req.params.id);
  const parsed = recordUpdate.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) {
    res.status(400).json({ error: "Thông tin cập nhật cấu hình không hợp lệ." });
    return;
  }
  if (parsed.data.configuration && includesSecretValue(parsed.data.configuration)) {
    res.status(400).json({ error: "Chỉ lưu tên tham chiếu secret; không gửi giá trị bí mật vào cấu hình." });
    return;
  }
  const current = await db.select().from(platformAdminConfigsTable).where(eq(platformAdminConfigsTable.id, id)).limit(1);
  if (!current[0]) {
    res.status(404).json({ error: "Không tìm thấy cấu hình." });
    return;
  }
  if (parsed.data.configuration && !validConfiguration(current[0].category as Category, parsed.data.configuration)) {
    res.status(400).json({ error: "Các trường cấu hình không khớp với nhóm đã chọn." });
    return;
  }
  if (current[0].version !== parsed.data.expectedVersion) {
    res.status(409).json({ error: "Cấu hình đã được thay đổi ở phiên khác. Tải lại trước khi lưu." });
    return;
  }
  const { expectedVersion: _expectedVersion, ...changes } = parsed.data;
  const nextVersion = current[0].version + 1;
  const updated = await db.transaction(async (tx) => {
    await tx.insert(platformAdminConfigHistoryTable).values({
      configId: id,
      version: current[0].version,
      action: "updated",
      snapshot: { label: current[0].label, enabled: current[0].enabled, status: current[0].status, configuration: current[0].configuration },
      actorUserId: req.auth!.userId,
    });
    const [row] = await tx.update(platformAdminConfigsTable).set({
      ...changes,
      version: nextVersion,
      updatedBy: req.auth!.userId,
      updatedAt: new Date(),
    }).where(and(eq(platformAdminConfigsTable.id, id), eq(platformAdminConfigsTable.version, parsed.data.expectedVersion))).returning();
    if (row) {
      await insertPortalAccessAudit(
        tx, req.auth!.userId, row.id, row.configKey,
        portalAccessChanges(current[0].configuration, row.configuration),
      );
    }
    return row;
  });
  if (!updated) {
    res.status(409).json({ error: "Cấu hình vừa được thay đổi. Tải lại trước khi lưu." });
    return;
  }
  if (updated.category === "feature_flag" || updated.category === "rate_limit") invalidatePlatformRuntimePolicy();
  await audit(req.auth!.userId, "platform_config.updated", id, `Cập nhật cấu hình ${updated.category}/${updated.configKey} lên phiên bản ${updated.version}.`);
  res.json(updated);
});

router.post("/configurations/:id/actions", async (req, res): Promise<void> => {
  if (!superAdminOnly(req, res)) return;
  const id = Number(req.params.id);
  const parsed = actionInput.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) {
    res.status(400).json({ error: "Thao tác cấu hình không hợp lệ." });
    return;
  }
  const [record] = await db.select().from(platformAdminConfigsTable).where(eq(platformAdminConfigsTable.id, id)).limit(1);
  if (!record) {
    res.status(404).json({ error: "Không tìm thấy cấu hình." });
    return;
  }
  if (parsed.data.action === "test") {
    const secretReferences = [record.configuration.secretReference, record.configuration.signingSecretReference]
      .filter((reference): reference is string => typeof reference === "string");
    const secretReferencesAvailable = secretReferences.every((name) => /^[A-Z][A-Z0-9_]{2,80}$/.test(name) && Boolean(process.env[name]));
    const endpointValue = record.configuration.endpointUrl ?? record.configuration.baseUrl;
    const endpoint = typeof endpointValue === "string" ? endpointValue : "";
    let endpointValid = ["api_client", "rate_limit", "feature_flag", "offline_sync", "notification", "release"].includes(record.category);
    if (endpoint || ["connector", "webhook"].includes(record.category)) {
      try {
        const url = new URL(endpoint);
        endpointValid = url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1";
      } catch {
        endpointValid = false;
      }
    }
    const config = record.configuration;
    const categoryReady = (() => {
      switch (record.category) {
        case "connector": return typeof config.provider === "string" && Boolean(config.provider) && typeof config.authType === "string";
        case "api_client": return validConfiguration("api_client", config);
        case "webhook": return Array.isArray(config.eventTypes) && config.eventTypes.length > 0;
        case "secret_reference": return typeof config.secretReference === "string" && secretReferencesAvailable;
        case "rate_limit": return validConfiguration("rate_limit", config);
        case "feature_flag": return validConfiguration("feature_flag", config);
        case "offline_sync": return Number(config.syncIntervalSeconds) > 0 && Number(config.maxQueueSize) > 0;
        case "notification": return typeof config.channel === "string" && Array.isArray(config.eventTypes) && config.eventTypes.length > 0;
        case "release": return typeof config.releaseVersion === "string" && Boolean(config.releaseVersion);
        default: return false;
      }
    })();
    if (record.category === "webhook") {
      endpointValid = (await validateWebhookEndpoint(endpoint)).valid;
    }
    const readinessChecks = [
      { name: "configuration", status: categoryReady ? "pass" : "fail" },
      { name: "endpoint_format", status: endpointValid ? "pass" : "fail" },
      { name: "secret_references", status: secretReferences.length === 0 ? "not_required" : secretReferencesAvailable ? "configured" : "missing" },
    ];
    res.json({
      status: categoryReady && endpointValid && secretReferencesAvailable ? "ready" : "needs_attention",
      checks: readinessChecks,
      note: "Đây là kiểm tra cấu hình và sự hiện diện của secret; không gửi yêu cầu ra dịch vụ bên ngoài.",
    });
    return;
  }
  if (parsed.data.action === "publish" &&
    (record.category === "feature_flag" || record.category === "rate_limit" || record.category === "api_client") &&
    !validConfiguration(record.category, record.configuration)) {
    res.status(400).json({ error: "Cấu hình cần có đường dẫn menu/API và giới hạn hợp lệ trước khi phát hành." });
    return;
  }
  if (parsed.data.action === "publish" && record.category === "feature_flag") {
    const invalidApiPrefixes = findUnregisteredApiPrefixes(record.configuration.apiPrefixes);
    if (invalidApiPrefixes.length > 0) {
      res.status(400).json({
        error: "Không thể phát hành vì API prefix không khớp route đã đăng ký.",
        invalidApiPrefixes,
      });
      return;
    }
  }
  if (parsed.data.action === "publish" && record.category === "webhook") {
    const secretReference = record.configuration.signingSecretReference;
    const endpointCheck = await validateWebhookEndpoint(record.configuration.endpointUrl);
    if (!validConfiguration("webhook", record.configuration) || !endpointCheck.valid ||
      typeof secretReference !== "string" || !process.env[secretReference]) {
      res.status(400).json({ error: "Webhook cần HTTPS công khai hợp lệ, danh sách sự kiện và secret ký đã cấu hình.", detail: endpointCheck.message });
      return;
    }
  }
  if (parsed.data.action === "rollback") {
    const [previous] = await db.select().from(platformAdminConfigHistoryTable)
      .where(eq(platformAdminConfigHistoryTable.configId, id))
      .orderBy(desc(platformAdminConfigHistoryTable.version), desc(platformAdminConfigHistoryTable.createdAt))
      .limit(1);
    if (!previous) {
      res.status(409).json({ error: "Chưa có phiên bản trước để khôi phục." });
      return;
    }
    const snapshot = previous.snapshot as { label?: string; enabled?: boolean; status?: string; configuration?: Record<string, unknown> };
    const result = await db.transaction(async (tx) => {
      await tx.insert(platformAdminConfigHistoryTable).values({
        configId: id,
        version: record.version,
        action: "before_rollback",
        snapshot: { label: record.label, enabled: record.enabled, status: record.status, configuration: record.configuration },
        actorUserId: req.auth!.userId,
      });
      const [row] = await tx.update(platformAdminConfigsTable).set({
        label: snapshot.label ?? record.label,
        enabled: snapshot.enabled ?? false,
        status: snapshot.status ?? "draft",
        configuration: snapshot.configuration ?? {},
        version: record.version + 1,
        updatedBy: req.auth!.userId,
        updatedAt: new Date(),
      }).where(and(eq(platformAdminConfigsTable.id, id), eq(platformAdminConfigsTable.version, record.version))).returning();
      if (row) {
        await insertPortalAccessAudit(
          tx, req.auth!.userId, row.id, row.configKey,
          portalAccessChanges(record.configuration, row.configuration),
        );
      }
      return row;
    });
    if (!result) {
      res.status(409).json({ error: "Cấu hình vừa được thay đổi. Tải lại trước khi khôi phục." });
      return;
    }
    if (record.category === "feature_flag" || record.category === "rate_limit") invalidatePlatformRuntimePolicy();
    await audit(req.auth!.userId, "platform_config.rolled_back", id, `Khôi phục cấu hình ${record.category}/${record.configKey}.`);
    res.json(result);
    return;
  }
  const status = parsed.data.action === "publish" ? "published" : "disabled";
  const enabled = parsed.data.action === "publish";
  const [updated] = await db.update(platformAdminConfigsTable).set({
    status,
    enabled,
    version: record.version + 1,
    updatedBy: req.auth!.userId,
    updatedAt: new Date(),
  }).where(and(eq(platformAdminConfigsTable.id, id), eq(platformAdminConfigsTable.version, record.version))).returning();
  if (!updated) {
    res.status(409).json({ error: "Cấu hình vừa được thay đổi. Tải lại trước khi cập nhật trạng thái." });
    return;
  }
  if (record.category === "feature_flag" || record.category === "rate_limit") invalidatePlatformRuntimePolicy();
  await db.insert(platformAdminConfigHistoryTable).values({
    configId: id,
    version: record.version,
    action: status,
    snapshot: { label: record.label, enabled: record.enabled, status: record.status, configuration: record.configuration },
    actorUserId: req.auth!.userId,
  });
  await audit(req.auth!.userId, `platform_config.${status}`, id, `Cập nhật trạng thái cấu hình ${record.category}/${record.configKey}: ${status}.`);
  res.json(updated);
});

export default router;
