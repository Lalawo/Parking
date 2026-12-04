import { Router } from "express";
import { and, asc, desc, eq, gt, inArray, lt, or } from "drizzle-orm";
import {
  db,
  localCoreDeploymentEventsTable,
  localCoreDeploymentInstallationsTable,
  localCoreDeploymentsTable,
  localCoreReleasesTable,
  localInstallationsTable,
  localSyncReceiptsTable,
  parkingLotsTable,
} from "@workspace/db";
import {
  ApproveLocalCoreDeploymentParams,
  ApproveLocalCoreDeploymentResponse,
  CreateLocalCoreDeploymentBody,
  ListLocalCoreDeploymentsResponse,
  ListLocalCoreReleasesResponse,
  PollLocalCoreDeploymentCommandBody,
  PollLocalCoreDeploymentCommandResponse,
  RegisterLocalCoreReleaseBody,
  ReportLocalCoreDeploymentResultBody,
  ReportLocalCoreDeploymentResultResponse,
} from "@workspace/api-zod";
import { verifyLocalCoreReleaseSignature } from "../local-core/deployment-agent";
import { compareLocalCoreVersions } from "../local-core/version";
import type { AuthContext } from "../lib/auth-middleware";

const router = Router();
const syncToken = process.env.LOCAL_CORE_SYNC_TOKEN ?? process.env.SESSION_SECRET;
const DEMO_PREFIX = "[DEV DEMO]";
const DEPLOYMENT_HEALTH_TIMEOUT_MS = 20 * 60 * 1000;
const ACTIVE_DEPLOYMENT_STATUSES = ["requested", "running", "rolling_back"] as const;
const ACTIVE_STEP_STATUSES = ["pending", "queued", "installing", "health_check", "rollback_queued", "rolling_back", "rollback_health_check"] as const;

function agentAuthorized(req: import("express").Request) {
  return Boolean(syncToken && req.headers.authorization === `Bearer ${syncToken}`);
}

function canAccessInstallation(auth: AuthContext | undefined, installationId: number, lotId: number) {
  if (auth?.role === "super_admin") return true;
  if (auth?.role === "technical_admin") return auth.assignedInstallationIds.includes(installationId);
  return Boolean(auth?.allowedLotIds.includes(lotId));
}

async function addAuditEvent(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: { deploymentId: number; installationId?: number | null; actorUserId?: number | null; actorType: string; eventType: string; details?: Record<string, unknown> },
) {
  await tx.insert(localCoreDeploymentEventsTable).values({
    deploymentId: input.deploymentId,
    installationId: input.installationId ?? null,
    actorUserId: input.actorUserId ?? null,
    actorType: input.actorType,
    eventType: input.eventType,
    details: input.details ?? {},
  });
}

async function stopStaleDeploymentSteps() {
  const cutoff = new Date(Date.now() - DEPLOYMENT_HEALTH_TIMEOUT_MS);
  const staleSteps = await db.select({
    id: localCoreDeploymentInstallationsTable.id,
    deploymentId: localCoreDeploymentInstallationsTable.deploymentId,
    installationId: localCoreDeploymentInstallationsTable.installationId,
  }).from(localCoreDeploymentInstallationsTable)
    .where(and(
      inArray(localCoreDeploymentInstallationsTable.status, ["installing", "health_check", "rolling_back", "rollback_health_check"]),
      lt(localCoreDeploymentInstallationsTable.claimedAt, cutoff),
    ))
    .orderBy(asc(localCoreDeploymentInstallationsTable.claimedAt))
    .limit(100);

  for (const stale of staleSteps) {
    await db.transaction(async (tx) => {
      const [step] = await tx.select().from(localCoreDeploymentInstallationsTable)
        .where(eq(localCoreDeploymentInstallationsTable.id, stale.id)).for("update").limit(1);
      if (!step || !step.claimedAt || step.claimedAt >= cutoff ||
        !["installing", "health_check", "rolling_back", "rollback_health_check"].includes(step.status)) return;
      const [deployment] = await tx.select().from(localCoreDeploymentsTable)
        .where(eq(localCoreDeploymentsTable.id, step.deploymentId)).for("update").limit(1);
      if (!deployment || !["running", "rolling_back"].includes(deployment.status)) return;

      const canAutoRollback = deployment.kind === "update" &&
        ["installing", "health_check"].includes(step.status) &&
        Boolean(step.previousVersion);
      const [rollbackRelease] = canAutoRollback
        ? await tx.select().from(localCoreReleasesTable)
          .where(eq(localCoreReleasesTable.version, step.previousVersion!)).limit(1)
        : [];
      const now = new Date();
      if (rollbackRelease && verifyLocalCoreReleaseSignature(rollbackRelease)) {
        await tx.update(localCoreDeploymentInstallationsTable).set({
          status: "rollback_queued",
          lastError: "Agent health confirmation timed out; automatic rollback is queued.",
          updatedAt: now,
        }).where(eq(localCoreDeploymentInstallationsTable.id, step.id));
        await tx.update(localCoreDeploymentsTable).set({ status: "rolling_back", updatedAt: now })
          .where(eq(localCoreDeploymentsTable.id, deployment.id));
        await tx.update(localCoreDeploymentInstallationsTable).set({ status: "cancelled", updatedAt: now })
          .where(and(
            eq(localCoreDeploymentInstallationsTable.deploymentId, deployment.id),
            inArray(localCoreDeploymentInstallationsTable.status, ["pending", "queued"]),
          ));
        await addAuditEvent(tx, {
          deploymentId: deployment.id,
          installationId: step.installationId,
          actorType: "system",
          eventType: "health_check_timed_out_rollback_queued",
          details: { timeoutMs: DEPLOYMENT_HEALTH_TIMEOUT_MS, rollbackVersion: step.previousVersion },
        });
        return;
      }

      await tx.update(localCoreDeploymentInstallationsTable).set({
        status: "failed",
        lastError: "Agent health confirmation timed out; no verified automatic rollback could be completed.",
        completedAt: now,
        updatedAt: now,
      }).where(eq(localCoreDeploymentInstallationsTable.id, step.id));
      await tx.update(localCoreDeploymentsTable).set({ status: "stopped", updatedAt: now })
        .where(eq(localCoreDeploymentsTable.id, deployment.id));
      await tx.update(localCoreDeploymentInstallationsTable).set({ status: "cancelled", updatedAt: now })
        .where(and(
          eq(localCoreDeploymentInstallationsTable.deploymentId, deployment.id),
          inArray(localCoreDeploymentInstallationsTable.status, ["pending", "queued"]),
        ));
      await addAuditEvent(tx, {
        deploymentId: deployment.id,
        installationId: step.installationId,
        actorType: "system",
        eventType: "deployment_stopped_after_health_timeout",
        details: { timeoutMs: DEPLOYMENT_HEALTH_TIMEOUT_MS, rollbackReleaseVerified: false },
      });
    });
  }
}

async function readDeployment(deploymentId: number) {
  const [deployment] = await db.select().from(localCoreDeploymentsTable)
    .where(eq(localCoreDeploymentsTable.id, deploymentId)).limit(1);
  if (!deployment) return null;
  const [release] = await db.select({ version: localCoreReleasesTable.version })
    .from(localCoreReleasesTable).where(eq(localCoreReleasesTable.id, deployment.releaseId)).limit(1);
  const installationRows = await db.select({
    id: localCoreDeploymentInstallationsTable.id,
    installationId: localCoreDeploymentInstallationsTable.installationId,
    installationName: localInstallationsTable.name,
    lotName: parkingLotsTable.name,
    currentVersion: localInstallationsTable.softwareVersion,
    previousVersion: localCoreDeploymentInstallationsTable.previousVersion,
    wave: localCoreDeploymentInstallationsTable.wave,
    status: localCoreDeploymentInstallationsTable.status,
    claimedAt: localCoreDeploymentInstallationsTable.claimedAt,
    completedAt: localCoreDeploymentInstallationsTable.completedAt,
    lastError: localCoreDeploymentInstallationsTable.lastError,
    lotId: localInstallationsTable.lotId,
  }).from(localCoreDeploymentInstallationsTable)
    .innerJoin(localInstallationsTable, eq(localCoreDeploymentInstallationsTable.installationId, localInstallationsTable.id))
    .innerJoin(parkingLotsTable, eq(localInstallationsTable.lotId, parkingLotsTable.id))
    .where(eq(localCoreDeploymentInstallationsTable.deploymentId, deploymentId))
    .orderBy(asc(localCoreDeploymentInstallationsTable.wave), asc(localCoreDeploymentInstallationsTable.id));
  const events = await db.select({
    id: localCoreDeploymentEventsTable.id,
    installationId: localCoreDeploymentEventsTable.installationId,
    actorUserId: localCoreDeploymentEventsTable.actorUserId,
    actorType: localCoreDeploymentEventsTable.actorType,
    eventType: localCoreDeploymentEventsTable.eventType,
    details: localCoreDeploymentEventsTable.details,
    occurredAt: localCoreDeploymentEventsTable.occurredAt,
  }).from(localCoreDeploymentEventsTable)
    .where(eq(localCoreDeploymentEventsTable.deploymentId, deploymentId))
    .orderBy(desc(localCoreDeploymentEventsTable.occurredAt), desc(localCoreDeploymentEventsTable.id))
    .limit(100);
  return {
    ...deployment,
    targetVersion: release?.version ?? deployment.targetVersion,
    installations: installationRows.map(({ lotId: _lotId, ...row }) => row),
    events,
    _installationScope: installationRows.map(({ installationId, lotId }) => ({ installationId, lotId })),
  };
}

router.get("/releases", async (_req, res): Promise<void> => {
  const releases = await db.select({
    id: localCoreReleasesTable.id,
    version: localCoreReleasesTable.version,
    downloadUrl: localCoreReleasesTable.downloadUrl,
    sha256: localCoreReleasesTable.sha256,
    signature: localCoreReleasesTable.signature,
    registeredAt: localCoreReleasesTable.registeredAt,
  }).from(localCoreReleasesTable).orderBy(desc(localCoreReleasesTable.registeredAt));
  res.setHeader("Cache-Control", "no-store");
  res.json(ListLocalCoreReleasesResponse.parse(releases
    .filter((release) => verifyLocalCoreReleaseSignature(release))
    .map(({ id, version, sha256, registeredAt }) => ({ id, version, sha256, registeredAt }))));
});

router.post("/releases", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được đăng ký gói Local Core." });
    return;
  }
  const body = RegisterLocalCoreReleaseBody.safeParse(req.body);
  if (!body.success || !verifyLocalCoreReleaseSignature(body.success ? body.data : {} as never)) {
    res.status(400).json({ error: "Manifest hoặc chữ ký gói không hợp lệ. Cần cấu hình khóa công khai tin cậy." });
    return;
  }
  const url = new URL(body.data.downloadUrl);
  if (url.protocol !== "https:" || url.username || url.password) {
    res.status(400).json({ error: "URL gói phải dùng HTTPS và không chứa thông tin đăng nhập." });
    return;
  }
  try {
    const [release] = await db.insert(localCoreReleasesTable).values({
      ...body.data,
      sha256: body.data.sha256.toLowerCase(),
      registeredByUserId: req.auth.userId,
    }).returning({
      id: localCoreReleasesTable.id,
      version: localCoreReleasesTable.version,
      downloadUrl: localCoreReleasesTable.downloadUrl,
      sha256: localCoreReleasesTable.sha256,
      signature: localCoreReleasesTable.signature,
      registeredAt: localCoreReleasesTable.registeredAt,
    });
    res.status(201).json(ListLocalCoreReleasesResponse.element.parse({
      id: release.id,
      version: release.version,
      sha256: release.sha256,
      registeredAt: release.registeredAt,
    }));
  } catch (error) {
    req.log.error({ err: error }, "Failed to register signed Local Core release");
    res.status(409).json({ error: "Phiên bản này đã được đăng ký hoặc không thể lưu." });
  }
});

router.get("/deployments", async (req, res): Promise<void> => {
  await stopStaleDeploymentSteps();
  const all = await db.select({ id: localCoreDeploymentsTable.id })
    .from(localCoreDeploymentsTable)
    .orderBy(desc(localCoreDeploymentsTable.createdAt), desc(localCoreDeploymentsTable.id))
    .limit(100);
  const deployments = (await Promise.all(all.map(({ id }) => readDeployment(id))))
    .filter((deployment): deployment is NonNullable<typeof deployment> => Boolean(deployment))
    .filter((deployment) => deployment._installationScope.some(({ installationId, lotId }) =>
      canAccessInstallation(req.auth, installationId, lotId),
    ))
    .map(({ _installationScope: _scope, ...deployment }) => {
      const visibleInstallations = deployment.installations.filter(({ installationId }) => {
        const scope = _scope.find((item) => item.installationId === installationId);
        return Boolean(scope && canAccessInstallation(req.auth, installationId, scope.lotId));
      });
      const visibleIds = new Set(visibleInstallations.map(({ installationId }) => installationId));
      const events = deployment.events
        .filter((event) => event.installationId === null || visibleIds.has(event.installationId))
        .map((event) => {
          const details = Object.assign({}, event.details as object) as Record<string, unknown>;
          if (Array.isArray(details.installationIds) && req.auth?.role !== "super_admin") {
            details.installationIds = details.installationIds.filter((id) => visibleIds.has(Number(id)));
          }
          return { ...event, details };
        });
      return { ...deployment, installations: visibleInstallations, events };
    });
  res.setHeader("Cache-Control", "no-store");
  res.json(ListLocalCoreDeploymentsResponse.parse(deployments));
});

router.post("/deployments", async (req, res): Promise<void> => {
  if (!["super_admin", "technical_admin"].includes(req.auth?.role ?? "")) {
    res.status(403).json({ error: "Chỉ kỹ thuật viên được phân công hoặc Super Admin được đề nghị triển khai." });
    return;
  }
  const body = CreateLocalCoreDeploymentBody.safeParse(req.body);
  if (!body.success || new Set(body.data?.installationIds ?? []).size !== body.data?.installationIds.length) {
    res.status(400).json({ error: body.success ? "Không được lặp Local Installation trong phạm vi triển khai." : body.error.message });
    return;
  }
  const releaseRows = await db.select().from(localCoreReleasesTable)
    .where(eq(localCoreReleasesTable.version, body.data.targetVersion)).limit(1);
  const release = releaseRows[0];
  if (!release || !verifyLocalCoreReleaseSignature(release)) {
    res.status(409).json({ error: "Không tìm thấy gói đích có chữ ký hợp lệ." });
    return;
  }
  const targets = await db.select({
    id: localInstallationsTable.id,
    lotId: localInstallationsTable.lotId,
    name: localInstallationsTable.name,
    softwareVersion: localInstallationsTable.softwareVersion,
    lastHeartbeatAt: localInstallationsTable.lastHeartbeatAt,
  }).from(localInstallationsTable)
    .where(inArray(localInstallationsTable.id, body.data.installationIds));
  if (targets.length !== body.data.installationIds.length ||
    targets.some((target) => target.name.startsWith(DEMO_PREFIX) ||
      !canAccessInstallation(req.auth, target.id, target.lotId) ||
      !target.lastHeartbeatAt || Date.now() - target.lastHeartbeatAt.getTime() > 2 * 60 * 1000)) {
    res.status(400).json({ error: "Phạm vi có Local Core không được phân công, demo, hoặc thiếu heartbeat thật gần đây." });
    return;
  }
  const invalidVersionDirection = targets.some((target) => {
    const comparison = target.softwareVersion
      ? compareLocalCoreVersions(body.data.targetVersion, target.softwareVersion)
      : null;
    return comparison === null || (body.data.kind === "update" ? comparison <= 0 : comparison >= 0);
  });
  if (invalidVersionDirection) {
    res.status(400).json({ error: "Phiên bản cập nhật phải mới hơn, còn phiên bản rollback phải cũ hơn phiên bản đang chạy." });
    return;
  }
  const rollbackVersions = [...new Set(targets.map(({ softwareVersion }) => softwareVersion).filter((value): value is string => Boolean(value)))];
  if (rollbackVersions.length !== targets.length) {
    res.status(409).json({ error: "Tất cả cài đặt phải báo phiên bản hiện tại trước khi có thể bảo đảm rollback." });
    return;
  }
  const safeRollbackReleases = rollbackVersions.length
    ? await db.select().from(localCoreReleasesTable).where(inArray(localCoreReleasesTable.version, rollbackVersions))
    : [];
  if (safeRollbackReleases.length !== rollbackVersions.length || safeRollbackReleases.some((row) => !verifyLocalCoreReleaseSignature(row))) {
    res.status(409).json({ error: "Thiếu gói rollback đã xác thực cho ít nhất một phiên bản hiện tại." });
    return;
  }
  const busy = await db.select({ installationId: localCoreDeploymentInstallationsTable.installationId })
    .from(localCoreDeploymentInstallationsTable)
    .innerJoin(localCoreDeploymentsTable, eq(localCoreDeploymentInstallationsTable.deploymentId, localCoreDeploymentsTable.id))
    .where(and(
      inArray(localCoreDeploymentInstallationsTable.installationId, body.data.installationIds),
      inArray(localCoreDeploymentsTable.status, [...ACTIVE_DEPLOYMENT_STATUSES]),
      inArray(localCoreDeploymentInstallationsTable.status, [...ACTIVE_STEP_STATUSES]),
    ));
  if (busy.length) {
    res.status(409).json({ error: "Một hoặc nhiều cài đặt đã thuộc một đợt triển khai đang hoạt động." });
    return;
  }
  const now = new Date();
  try {
    const deploymentId = await db.transaction(async (tx) => {
      const [created] = await tx.insert(localCoreDeploymentsTable).values({
        kind: body.data.kind,
        targetVersion: body.data.targetVersion,
        releaseId: release.id,
        batchSize: body.data.batchSize,
        reason: body.data.reason.trim(),
        requestedByUserId: req.auth!.userId,
        status: "requested",
        createdAt: now,
        updatedAt: now,
      }).returning({ id: localCoreDeploymentsTable.id });
      await tx.insert(localCoreDeploymentInstallationsTable).values(targets.map((target, index) => ({
        deploymentId: created.id,
        installationId: target.id,
        previousVersion: target.softwareVersion,
        wave: Math.floor(index / body.data.batchSize) + 1,
        status: "pending",
        updatedAt: now,
      })));
      await addAuditEvent(tx, {
        deploymentId: created.id,
        actorUserId: req.auth!.userId,
        actorType: "user",
        eventType: "deployment_requested",
        details: {
          kind: body.data.kind,
          targetVersion: body.data.targetVersion,
          installationIds: targets.map(({ id }) => id),
          batchSize: body.data.batchSize,
          reason: body.data.reason.trim(),
        },
      });
      return created.id;
    });
    const created = await readDeployment(deploymentId);
    if (!created) throw new Error("Created Local Core deployment could not be loaded.");
    const { _installationScope: _scope, ...response } = created;
    res.status(201).json(ListLocalCoreDeploymentsResponse.element.parse(response));
  } catch (error) {
    req.log.error({ err: error }, "Failed to create Local Core deployment request");
    res.status(500).json({ error: "Không thể lưu đề nghị triển khai Local Core." });
  }
});

router.post("/deployments/:id/approve", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được phê duyệt đợt triển khai." });
    return;
  }
  const params = ApproveLocalCoreDeploymentParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [deployment] = await tx.select().from(localCoreDeploymentsTable)
      .where(eq(localCoreDeploymentsTable.id, params.data.id)).for("update").limit(1);
    if (!deployment) return { status: 404 as const };
    if (deployment.status !== "requested") return { status: 409 as const };
    if (deployment.requestedByUserId === req.auth!.userId) return { status: 403 as const };
    const [firstStep] = await tx.select({ id: localCoreDeploymentInstallationsTable.id })
      .from(localCoreDeploymentInstallationsTable)
      .where(and(
        eq(localCoreDeploymentInstallationsTable.deploymentId, deployment.id),
        eq(localCoreDeploymentInstallationsTable.wave, 1),
      )).orderBy(asc(localCoreDeploymentInstallationsTable.id)).limit(1);
    if (!firstStep) return { status: 409 as const };
    const now = new Date();
    await tx.update(localCoreDeploymentsTable).set({
      status: "running",
      approvedByUserId: req.auth!.userId,
      approvedAt: now,
      updatedAt: now,
    }).where(eq(localCoreDeploymentsTable.id, deployment.id));
    await tx.update(localCoreDeploymentInstallationsTable).set({ status: "queued", updatedAt: now })
      .where(eq(localCoreDeploymentInstallationsTable.id, firstStep.id));
    await addAuditEvent(tx, {
      deploymentId: deployment.id,
      actorUserId: req.auth!.userId,
      actorType: "user",
      eventType: "deployment_approved",
      details: { queuedWave: 1, approvedAt: now.toISOString() },
    });
    return { status: 200 as const };
  });
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.status === 404 ? "Không tìm thấy đợt triển khai." : result.status === 403
      ? "Người đề nghị không được tự phê duyệt."
      : "Đợt triển khai không còn chờ phê duyệt." });
    return;
  }
  const deployment = await readDeployment(params.data.id);
  if (!deployment) {
    res.status(404).json({ error: "Không tìm thấy đợt triển khai." });
    return;
  }
  const { _installationScope: _scope, ...response } = deployment;
  res.json(ApproveLocalCoreDeploymentResponse.parse(response));
});

router.post("/agent/poll", async (req, res): Promise<void> => {
  if (!agentAuthorized(req)) {
    res.status(syncToken ? 401 : 503).json({ error: "Local Core agent credential is invalid or not configured." });
    return;
  }
  await stopStaleDeploymentSteps();
  const body = PollLocalCoreDeploymentCommandBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const [installation] = await db.select({
    id: localInstallationsTable.id,
    name: localInstallationsTable.name,
    lotId: localInstallationsTable.lotId,
  }).from(localInstallationsTable).where(eq(localInstallationsTable.lotId, body.data.lotId)).limit(1);
  if (!installation || installation.name.startsWith(DEMO_PREFIX)) {
    res.status(404).json({ error: "No real Local Core installation is configured for this lot." });
    return;
  }
  const command = await db.transaction(async (tx) => {
    const candidate = {
      id: localCoreDeploymentInstallationsTable.id,
      deploymentId: localCoreDeploymentInstallationsTable.deploymentId,
      previousVersion: localCoreDeploymentInstallationsTable.previousVersion,
      status: localCoreDeploymentInstallationsTable.status,
      claimedAt: localCoreDeploymentInstallationsTable.claimedAt,
      kind: localCoreDeploymentsTable.kind,
      targetVersion: localCoreDeploymentsTable.targetVersion,
      releaseId: localCoreDeploymentsTable.releaseId,
    };
    const [queuedItem] = await tx.select(candidate).from(localCoreDeploymentInstallationsTable)
      .innerJoin(localCoreDeploymentsTable, eq(localCoreDeploymentInstallationsTable.deploymentId, localCoreDeploymentsTable.id))
      .where(and(
        eq(localCoreDeploymentInstallationsTable.installationId, installation.id),
        inArray(localCoreDeploymentInstallationsTable.status, ["queued", "rollback_queued"]),
      ))
      .orderBy(asc(localCoreDeploymentInstallationsTable.wave), asc(localCoreDeploymentInstallationsTable.id))
      .for("update", { skipLocked: true })
      .limit(1);
    let item = queuedItem;
    let resumedHealthCheck = false;
    if (!item && body.data.softwareVersion) {
      const [restartedItem] = await tx.select(candidate).from(localCoreDeploymentInstallationsTable)
        .innerJoin(localCoreDeploymentsTable, eq(localCoreDeploymentInstallationsTable.deploymentId, localCoreDeploymentsTable.id))
        .where(and(
          eq(localCoreDeploymentInstallationsTable.installationId, installation.id),
          or(
            and(
              inArray(localCoreDeploymentInstallationsTable.status, ["installing", "health_check"]),
              eq(localCoreDeploymentsTable.targetVersion, body.data.softwareVersion),
            ),
            and(inArray(localCoreDeploymentInstallationsTable.status, ["rolling_back", "rollback_health_check"]), or(
              and(
                eq(localCoreDeploymentsTable.kind, "update"),
                eq(localCoreDeploymentInstallationsTable.previousVersion, body.data.softwareVersion),
              ),
              and(
                eq(localCoreDeploymentsTable.kind, "rollback"),
                eq(localCoreDeploymentsTable.targetVersion, body.data.softwareVersion),
              ),
            )),
          ),
        ))
        .for("update", { skipLocked: true })
        .limit(1);
      item = restartedItem;
      resumedHealthCheck = Boolean(item);
    }
    if (!item) return null;
    const autoRollback = (item.status === "rollback_queued" || item.status === "rolling_back") && item.kind === "update";
    const rollback = autoRollback || item.kind === "rollback";
    const targetVersion = autoRollback ? item.previousVersion : item.targetVersion;
    if (!targetVersion) return null;
    const [signedRelease] = autoRollback
      ? await tx.select().from(localCoreReleasesTable).where(eq(localCoreReleasesTable.version, targetVersion)).limit(1)
      : await tx.select().from(localCoreReleasesTable).where(eq(localCoreReleasesTable.id, item.releaseId)).limit(1);
    if (!signedRelease || !verifyLocalCoreReleaseSignature(signedRelease)) {
      const now = new Date();
      await tx.update(localCoreDeploymentInstallationsTable).set({
        status: "failed",
        lastError: "Gói cài đặt hoặc rollback không còn xác thực được.",
        completedAt: now,
        updatedAt: now,
      }).where(eq(localCoreDeploymentInstallationsTable.id, item.id));
      await tx.update(localCoreDeploymentsTable).set({ status: "stopped", updatedAt: now })
        .where(eq(localCoreDeploymentsTable.id, item.deploymentId));
      await tx.update(localCoreDeploymentInstallationsTable).set({ status: "cancelled", updatedAt: now })
        .where(and(
          eq(localCoreDeploymentInstallationsTable.deploymentId, item.deploymentId),
          inArray(localCoreDeploymentInstallationsTable.status, ["pending", "queued"]),
        ));
      await addAuditEvent(tx, {
        deploymentId: item.deploymentId, installationId: installation.id, actorType: "agent",
        eventType: "signature_validation_failed", details: { targetVersion },
      });
      return null;
    }
    const now = resumedHealthCheck ? item.claimedAt ?? new Date() : new Date();
    if (!resumedHealthCheck) {
      await tx.update(localCoreDeploymentInstallationsTable).set({
        status: rollback ? "rolling_back" : "installing",
        claimedAt: now,
        updatedAt: now,
        lastError: null,
      }).where(eq(localCoreDeploymentInstallationsTable.id, item.id));
    }
    await addAuditEvent(tx, {
      deploymentId: item.deploymentId, installationId: installation.id, actorType: "agent",
      eventType: resumedHealthCheck ? "post_restart_health_check_started" : rollback ? "rollback_started" : "installation_started",
      details: { targetVersion, claimedAt: now.toISOString() },
    });
    return {
      deploymentInstallationId: item.id,
      lotId: installation.lotId,
      kind: resumedHealthCheck ? "health_check" as const : rollback ? "rollback" as const : item.kind as "update" | "rollback",
      version: targetVersion,
      downloadUrl: signedRelease.downloadUrl,
      sha256: signedRelease.sha256,
      signature: signedRelease.signature,
      claimedAt: now,
    };
  });
  res.setHeader("Cache-Control", "no-store");
  res.json(PollLocalCoreDeploymentCommandResponse.parse({ command }));
});

router.post("/agent/report", async (req, res): Promise<void> => {
  if (!agentAuthorized(req)) {
    res.status(syncToken ? 401 : 503).json({ error: "Local Core agent credential is invalid or not configured." });
    return;
  }
  const body = ReportLocalCoreDeploymentResultBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.select({
      id: localCoreDeploymentInstallationsTable.id,
      deploymentId: localCoreDeploymentInstallationsTable.deploymentId,
      installationId: localCoreDeploymentInstallationsTable.installationId,
      previousVersion: localCoreDeploymentInstallationsTable.previousVersion,
      status: localCoreDeploymentInstallationsTable.status,
      claimedAt: localCoreDeploymentInstallationsTable.claimedAt,
      deploymentKind: localCoreDeploymentsTable.kind,
      targetVersion: localCoreDeploymentsTable.targetVersion,
      deploymentStatus: localCoreDeploymentsTable.status,
      batchSize: localCoreDeploymentsTable.batchSize,
    }).from(localCoreDeploymentInstallationsTable)
      .innerJoin(localCoreDeploymentsTable, eq(localCoreDeploymentInstallationsTable.deploymentId, localCoreDeploymentsTable.id))
      .where(and(
        eq(localCoreDeploymentInstallationsTable.id, body.data.deploymentInstallationId),
        eq(localInstallationsTable.lotId, body.data.lotId),
      ))
      .innerJoin(localInstallationsTable, eq(localCoreDeploymentInstallationsTable.installationId, localInstallationsTable.id))
      .for("update").limit(1);
    const activeStepStates = ["installing", "health_check", "rolling_back", "rollback_health_check"];
    if (!row || !row.claimedAt || !activeStepStates.includes(row.status)) return { status: 409 as const };
    const autoRollback = ["rolling_back", "rollback_health_check"].includes(row.status) && row.deploymentKind === "update";
    const rollback = ["rolling_back", "rollback_health_check"].includes(row.status) || row.deploymentKind === "rollback";
    const automaticRollback = autoRollback;
    const expectedVersion = autoRollback ? row.previousVersion : row.targetVersion;
    const now = new Date();
    if (body.data.outcome === "health_check_started") {
      const checkStatus = rollback ? "rollback_health_check" : "health_check";
      await tx.update(localCoreDeploymentInstallationsTable).set({ status: checkStatus, updatedAt: now })
        .where(eq(localCoreDeploymentInstallationsTable.id, row.id));
      await addAuditEvent(tx, {
        deploymentId: row.deploymentId,
        installationId: row.installationId,
        actorType: "agent",
        eventType: rollback ? "rollback_health_check_started" : "health_check_started",
        details: { expectedVersion },
      });
      return { status: 200 as const, state: checkStatus, deploymentId: row.deploymentId, nextWaveQueued: false };
    }
    if (body.data.outcome === "failed") {
      if (!rollback && row.previousVersion) {
        const [previousRelease] = await tx.select().from(localCoreReleasesTable)
          .where(eq(localCoreReleasesTable.version, row.previousVersion)).limit(1);
        if (previousRelease && verifyLocalCoreReleaseSignature(previousRelease)) {
          await tx.update(localCoreDeploymentInstallationsTable).set({
            status: "rollback_queued",
            lastError: body.data.errorMessage ?? "Cài đặt hoặc kiểm tra sức khỏe thất bại.",
            updatedAt: now,
          }).where(eq(localCoreDeploymentInstallationsTable.id, row.id));
          await tx.update(localCoreDeploymentsTable).set({ status: "rolling_back", updatedAt: now })
            .where(eq(localCoreDeploymentsTable.id, row.deploymentId));
          await tx.update(localCoreDeploymentInstallationsTable).set({ status: "cancelled", updatedAt: now })
            .where(and(
              eq(localCoreDeploymentInstallationsTable.deploymentId, row.deploymentId),
              inArray(localCoreDeploymentInstallationsTable.status, ["pending", "queued"]),
            ));
          await addAuditEvent(tx, {
            deploymentId: row.deploymentId, installationId: row.installationId, actorType: "agent",
            eventType: rollback ? "rollback_failed" : "health_check_failed_rollback_queued",
            details: { error: body.data.errorMessage ?? "Health check failed.", automaticRollbackVersion: row.previousVersion },
          });
          return { status: 200 as const, state: "rollback_queued", deploymentId: row.deploymentId, nextWaveQueued: false };
        }
      }
      await tx.update(localCoreDeploymentInstallationsTable).set({
        status: "failed", lastError: body.data.errorMessage ?? "Cài đặt thất bại; không có gói rollback đã xác thực.",
        completedAt: now, updatedAt: now,
      }).where(eq(localCoreDeploymentInstallationsTable.id, row.id));
      await tx.update(localCoreDeploymentsTable).set({ status: "stopped", updatedAt: now })
        .where(eq(localCoreDeploymentsTable.id, row.deploymentId));
      await tx.update(localCoreDeploymentInstallationsTable).set({ status: "cancelled", updatedAt: now })
        .where(and(
          eq(localCoreDeploymentInstallationsTable.deploymentId, row.deploymentId),
          inArray(localCoreDeploymentInstallationsTable.status, ["pending", "queued"]),
        ));
      await addAuditEvent(tx, {
        deploymentId: row.deploymentId, installationId: row.installationId, actorType: "agent",
        eventType: rollback ? "rollback_failed_and_deployment_stopped" : "deployment_stopped_without_safe_rollback",
        details: { error: body.data.errorMessage ?? "Agent reported failure.", rollbackVersionAvailable: false },
      });
      return { status: 200 as const, state: "failed", deploymentId: row.deploymentId, nextWaveQueued: false };
    }
    if (body.data.outcome !== "health_check" || body.data.heartbeatOk !== true || body.data.syncOk !== true ||
      !expectedVersion || body.data.softwareVersion !== expectedVersion) {
      return { status: 409 as const, error: "Cài đặt chưa được xác nhận bằng heartbeat, sync và phiên bản đích thực tế." };
    }
    const [installation] = await tx.select({
      softwareVersion: localInstallationsTable.softwareVersion,
      lastHeartbeatAt: localInstallationsTable.lastHeartbeatAt,
    }).from(localInstallationsTable).where(eq(localInstallationsTable.id, row.installationId)).limit(1);
    if (!installation || installation.softwareVersion !== expectedVersion ||
      !installation.lastHeartbeatAt || installation.lastHeartbeatAt <= row.claimedAt) {
      return { status: 409 as const, error: "Đám mây chưa nhận heartbeat xác nhận phiên bản sau khi bắt đầu cập nhật." };
    }
    await tx.update(localCoreDeploymentInstallationsTable).set({
      status: rollback ? "rolled_back" : "healthy",
      completedAt: now,
      lastError: null,
      updatedAt: now,
    }).where(eq(localCoreDeploymentInstallationsTable.id, row.id));
    await addAuditEvent(tx, {
      deploymentId: row.deploymentId, installationId: row.installationId, actorType: "agent",
      eventType: rollback ? "rollback_confirmed_healthy" : "installation_confirmed_healthy",
      details: {
        version: expectedVersion,
        heartbeatAt: installation.lastHeartbeatAt.toISOString(),
        syncChannelConfirmedAt: now.toISOString(),
        syncChannelConfirmedByAgent: body.data.syncOk,
      },
    });
    const [currentStep] = await tx.select({ wave: localCoreDeploymentInstallationsTable.wave })
      .from(localCoreDeploymentInstallationsTable)
      .where(eq(localCoreDeploymentInstallationsTable.id, row.id)).limit(1);
    if (!currentStep) return { status: 409 as const, error: "Không xác định được đợt cài đặt hiện tại." };
    const [unfinishedCurrentWave] = await tx.select({ id: localCoreDeploymentInstallationsTable.id })
      .from(localCoreDeploymentInstallationsTable)
      .where(and(
        eq(localCoreDeploymentInstallationsTable.deploymentId, row.deploymentId),
        eq(localCoreDeploymentInstallationsTable.wave, currentStep.wave),
        inArray(localCoreDeploymentInstallationsTable.status, ["queued", "installing", "health_check", "rollback_queued", "rolling_back", "rollback_health_check"]),
      )).limit(1);
    if (unfinishedCurrentWave) return { status: 200 as const, state: rollback ? "rolled_back" : "healthy", deploymentId: row.deploymentId, nextWaveQueued: false };

    const [nextWave] = await tx.select({ wave: localCoreDeploymentInstallationsTable.wave })
      .from(localCoreDeploymentInstallationsTable)
      .where(and(
        eq(localCoreDeploymentInstallationsTable.deploymentId, row.deploymentId),
        eq(localCoreDeploymentInstallationsTable.status, "pending"),
      )).orderBy(asc(localCoreDeploymentInstallationsTable.wave)).limit(1);
    const [nextCurrentStep] = !automaticRollback
      ? await tx.select({
        id: localCoreDeploymentInstallationsTable.id,
        installationId: localCoreDeploymentInstallationsTable.installationId,
      }).from(localCoreDeploymentInstallationsTable)
        .where(and(
          eq(localCoreDeploymentInstallationsTable.deploymentId, row.deploymentId),
          eq(localCoreDeploymentInstallationsTable.wave, currentStep.wave),
          eq(localCoreDeploymentInstallationsTable.status, "pending"),
        )).orderBy(asc(localCoreDeploymentInstallationsTable.id)).limit(1)
      : [];
    const [nextWaveStep] = !automaticRollback && !nextCurrentStep && nextWave
      ? await tx.select({
        id: localCoreDeploymentInstallationsTable.id,
        installationId: localCoreDeploymentInstallationsTable.installationId,
      }).from(localCoreDeploymentInstallationsTable)
        .where(and(
          eq(localCoreDeploymentInstallationsTable.deploymentId, row.deploymentId),
          eq(localCoreDeploymentInstallationsTable.wave, nextWave.wave),
          eq(localCoreDeploymentInstallationsTable.status, "pending"),
        )).orderBy(asc(localCoreDeploymentInstallationsTable.id)).limit(1)
      : [];
    const nextStep = nextCurrentStep ?? nextWaveStep;
    if (nextStep && !automaticRollback) {
      await tx.update(localCoreDeploymentInstallationsTable).set({ status: "queued", updatedAt: now })
        .where(eq(localCoreDeploymentInstallationsTable.id, nextStep.id));
      await tx.update(localCoreDeploymentsTable).set({ status: "running", updatedAt: now })
        .where(eq(localCoreDeploymentsTable.id, row.deploymentId));
      await addAuditEvent(tx, {
        deploymentId: row.deploymentId,
        installationId: nextStep.installationId,
        actorType: "system",
        eventType: nextCurrentStep ? "deployment_installation_queued" : "deployment_wave_queued",
        details: { wave: nextCurrentStep ? currentStep.wave : nextWave!.wave, nextInstallationStepId: nextStep.id },
      });
      return { status: 200 as const, state: rollback ? "rolled_back" : "healthy", deploymentId: row.deploymentId, nextWaveQueued: true };
    }
    await tx.update(localCoreDeploymentsTable).set({
      status: automaticRollback ? "failed" : "completed",
      updatedAt: now,
    }).where(eq(localCoreDeploymentsTable.id, row.deploymentId));
    await addAuditEvent(tx, {
      deploymentId: row.deploymentId, actorType: "system",
      eventType: automaticRollback ? "deployment_failed_automatic_rollback_succeeded" : "deployment_completed",
      details: { version: expectedVersion },
    });
    return {
      status: 200 as const,
      state: rollback ? "rolled_back" : "healthy",
      deploymentId: row.deploymentId,
      nextWaveQueued: false,
    };
  });
  if (result.status !== 200) {
    res.status(result.status).json({ error: "error" in result ? result.error : "Lệnh triển khai không còn hoạt động." });
    return;
  }
  const [deployment] = await db.select({ status: localCoreDeploymentsTable.status })
    .from(localCoreDeploymentsTable).where(eq(localCoreDeploymentsTable.id, result.deploymentId)).limit(1);
  res.json(ReportLocalCoreDeploymentResultResponse.parse({
    status: result.state,
    deploymentStatus: deployment?.status ?? "unknown",
    nextWaveQueued: result.nextWaveQueued,
  }));
});

export default router;
