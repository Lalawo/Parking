import { blacklistBlockReason, entryBlockReason, samePlate } from "../lib/entry-guards";
import { requestBarrierOpen, type BarrierOpenResult } from "../lib/barrier-control";
import { Router, type Request, type Response } from "express";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, like, lt, lte, notLike, or, sql } from "drizzle-orm";
import {
  alertsTable,
  camerasTable,
  cameraAdapterCertificationsTable,
  db,
  devicesTable,
  parkingGatesTable,
  deviceModelCatalogTable,
  deviceCompatibilityHistoryTable,
  localInstallationsTable,
  localInstallationSyncCredentialsTable,
  installationProjectsTable,
  installationProjectMilestonesTable,
  installationProjectHistoryTable,
  localCoreHeartbeatHistoryTable,
  localCoreDiagnosticsTable,
  localCoreDiagnosticRejectionsTable,
  localCoreDiagnosticHistoryTable,
  localCoreHeartbeatRetentionStatusTable,
  localCoreHeartbeatRetentionRunsTable,
  localCoreHeartbeatRetentionThresholdHistoryTable,
  localCoreVersionHistoryTable,
  localCoreVersionPolicyTable,
  localCoreVersionPolicyHistoryTable,
  localSyncReceiptsTable,
  localAccessEventsTable,
  parkingLotsTable,
  parkingSessionsTable,
  partnersTable,
  usersTable,
  userLocalInstallationsTable,
  ticketsTable,
  cardAccessDecisionsTable,
  cardAccessEventsTable,
  cardSyncJobsTable,
  cardsTable,
  entitlementCardsTable,
  parkingEntitlementsTable,
} from "@workspace/db";
import {
  CreateLocalInstallationProjectBody,
  ListLocalInstallationProjectAssigneesQueryParams,
  ListLocalInstallationProjectAssigneesResponse,
  ListLocalInstallationProjectsResponse,
  UpdateLocalInstallationProjectBody,
  UpdateLocalInstallationProjectParams,
  UpdateLocalInstallationProjectResponse,
  GetLocalInstallationParams,
  GetLocalInstallationResponse,
  ListLocalInstallationsQueryParams,
  ListLocalInstallationsResponse,
  ListLatestLocalInstallationEventsResponse,
  ReportLocalCoreHeartbeatBody,
  ReportLocalCoreHeartbeatResponse,
  ReportLocalCoreDiagnosticsBody,
  ReportLocalCoreDiagnosticsResponse,
  ListAssignedLocalInstallationDiagnosticsResponse,
  ListLocalInstallationDiagnosticHistoryParams,
  ListLocalInstallationDiagnosticHistoryResponse,
  UpdateLocalCoreVersionPolicyBody,
  GetLocalCoreVersionPolicyResponse,
  GetLocalCoreVersionPolicyHistoryQueryParams,
  GetLocalCoreVersionPolicyHistoryResponse,
  ListLocalCoreOperationsQueryParams,
  ListLocalCoreOperationsResponse,
  GetLocalCoreHeartbeatRetentionStatusResponse,
  UpdateLocalCoreHeartbeatRetentionFailureThresholdBody,
  UpdateLocalCoreHeartbeatRetentionFailureThresholdResponse,
  ListLocalCoreHeartbeatRetentionRunsQueryParams,
  ListLocalCoreHeartbeatRetentionRunsResponse,
  ListLocalCoreHeartbeatRetentionThresholdChangesQueryParams,
  ListLocalCoreHeartbeatRetentionThresholdChangesResponse,
  ListLocalCameraAdapterCertificationsResponse,
  GetSiteLocalCoreOperationsResponse,
  TestLocalCameraAdapterParams,
  TestLocalCameraAdapterResponse,
  ReceiveLocalCameraPlateEventBody,
  ReceiveLocalCameraPlateEventResponse,
} from "@workspace/api-zod";
import { localCoreStore, type LocalEvent } from "../local-core/store";
import { describeStored, recordAccess } from "../lib/cards/access-engine";
import { REASON_LABELS } from "../lib/cards/common";
import { blockedPassCards } from "../lib/cards/pass-link";
import { generateSyncJob } from "../lib/cards/sync";
import {
  buildLocalCoreHeartbeatRetentionStatus,
  LOCAL_CORE_HEARTBEAT_RUN_HISTORY_MAX_ROWS,
  projectLocalCoreHeartbeatRetentionRunHistory,
} from "../lib/local-core-heartbeat-retention";
import { compareLocalCoreVersions, requiresLocalCoreUpgrade } from "../local-core/version";
import { collectLocalCoreDiagnostics } from "../local-core/diagnostics";
import localCoreDeploymentsRouter from "./local-core-deployments";
import { runLocalCoreDeploymentAgentOnce } from "../local-core/deployment-agent";
import { logger } from "../lib/logger";
import {
  cameraProfileFingerprint,
  isValidPlateEventId,
  normalizePlateNumber,
  probeCameraMetadata,
  validateCameraProfile,
} from "../local-core/camera-adapter";
import { getCompatibility } from "./device-compatibility.js";
import { getBarrierCommissioningBlockReasons, runSimulatedBarrierTest } from "../local-core/barrier-commissioning.mjs";

const router = Router();
router.use(localCoreDeploymentsRouter);
const cloudBase = process.env.PARKOS_CLOUD_BASE_URL?.replace(/\/+$/, "");
const syncToken = process.env.LOCAL_CORE_SYNC_TOKEN ?? process.env.SESSION_SECRET;
let cloudOnline = false;
let syncing = false;
const localCoreVersion = process.env.LOCAL_CORE_VERSION ?? undefined;
const localCoreServiceStartedAt = new Date();
const DIAGNOSTICS_DISCONNECTED_AFTER_MS = 2 * 60 * 1000;
const DIAGNOSTICS_REPORT_INTERVAL_MS = 60 * 1000;
const CAMERA_CHALLENGE_TTL_MS = 4 * 60 * 60 * 1000;
let reportingDiagnostics = false;

async function authorizeLocalInstallationSync(
  req: Request,
  res: Response,
  lotId?: number,
): Promise<number | null | undefined> {
  if (syncToken && req.headers.authorization === `Bearer ${syncToken}`) return null;

  const rawToken = req.get("x-local-core-installation-token");
  if (!rawToken || !/^parkos_local_[A-Za-z0-9_-]{40,}$/.test(rawToken)) {
    res.status(syncToken ? 401 : 503).json({ error: "Local Core installation credential is missing or invalid." });
    return undefined;
  }
  const installationId = Number(req.get("x-local-core-installation-id"));
  if (!Number.isSafeInteger(installationId) || installationId < 1) {
    res.status(400).json({ error: "Local Installation ID is required with an installation credential." });
    return undefined;
  }

  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const [credential] = await db.select({
    credentialId: localInstallationSyncCredentialsTable.id,
    installationId: localInstallationsTable.id,
    lotId: localInstallationsTable.lotId,
  }).from(localInstallationSyncCredentialsTable)
    .innerJoin(localInstallationsTable, eq(localInstallationSyncCredentialsTable.installationId, localInstallationsTable.id))
    .where(and(
      eq(localInstallationSyncCredentialsTable.tokenHash, tokenHash),
      eq(localInstallationsTable.id, installationId),
      isNull(localInstallationSyncCredentialsTable.revokedAt),
    ))
    .limit(1);
  if (!credential) {
    res.status(401).json({ error: "Credential không hợp lệ, đã thu hồi hoặc thuộc Local Installation khác." });
    return undefined;
  }
  if (lotId !== undefined && credential.lotId !== lotId) {
    res.status(403).json({ error: "Credential không được phép báo cáo cho bãi xe này." });
    return undefined;
  }
  await db.update(localInstallationSyncCredentialsTable)
    .set({ lastUsedAt: new Date() })
    .where(eq(localInstallationSyncCredentialsTable.id, credential.credentialId));
  return credential.installationId;
}

const CLOCK_UNAVAILABLE_REASON_CODES = new Set(["cloud_health_failed", "cloud_time_unavailable"]);

function cameraInventoryProfile(device: typeof devicesTable.$inferSelect) {
  return {
    deviceId: device.deviceId,
    lotId: device.lotId,
    vendor: device.vendor,
    model: device.model,
    serialNumber: device.serialNumber,
    ipAddress: device.ipAddress,
    port: device.port,
    protocol: device.protocol,
    laneCode: device.laneCode,
    laneDirection: device.laneDirection,
  };
}

router.get("/cameras/adapter-certifications", async (_req, res): Promise<void> => {
  const devices = await db.select().from(devicesTable).where(eq(devicesTable.type, "lpr_camera"));
  const certifications = devices.length
    ? await db.select().from(cameraAdapterCertificationsTable)
      .where(inArray(cameraAdapterCertificationsTable.deviceId, devices.map(({ id }) => id)))
    : [];
  const certificationByDevice = new Map(certifications.map((certification) => [certification.deviceId, certification]));
  const now = Date.now();
  res.setHeader("Cache-Control", "no-store");
  res.json(ListLocalCameraAdapterCertificationsResponse.parse(devices.map((device) => {
    const profile = cameraInventoryProfile(device);
    const stored = certificationByDevice.get(device.id);
    const currentProfileHash = cameraProfileFingerprint(profile);
    const profileUnchanged = stored?.deviceProfileHash === currentProfileHash;
    let status = profileUnchanged ? stored?.status ?? "not_tested" : "not_tested";
    if (status === "awaiting_plate_event" && stored?.challengeExpiresAt && stored.challengeExpiresAt.getTime() <= now) {
      status = "challenge_expired";
    }
    const laneAssigned = Boolean(device.laneCode?.trim() && ["entry", "exit"].includes(device.laneDirection ?? ""));
    const laneReady = status === "certified" && laneAssigned;
    return {
      deviceId: device.id,
      lotId: device.lotId,
      deviceName: device.name,
      laneCode: device.laneCode,
      laneDirection: device.laneDirection,
      vendor: device.vendor,
      model: device.model,
      serialNumber: device.serialNumber,
      protocol: device.protocol,
      status,
      adapterName: profileUnchanged ? stored?.adapterName ?? null : null,
      metadata: profileUnchanged ? stored?.metadata ?? null : null,
      metadataVerifiedAt: profileUnchanged ? stored?.metadataVerifiedAt ?? null : null,
      plateEventReceivedAt: profileUnchanged ? stored?.plateEventReceivedAt ?? null : null,
      laneReady,
    };
  })));
});

router.post("/cameras/:deviceId/adapter-certification", async (req, res): Promise<void> => {
  const params = TestLocalCameraAdapterParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const deviceId = params.data.deviceId;
  const [device] = await db.select().from(devicesTable)
    .where(and(eq(devicesTable.id, deviceId), eq(devicesTable.type, "lpr_camera")))
    .limit(1);
  if (!device) {
    res.status(404).json({ error: "Không tìm thấy camera ANPR trong kho thiết bị." });
    return;
  }
  const profile = cameraInventoryProfile(device);
  const profileHash = cameraProfileFingerprint(profile);
  const laneAssigned = Boolean(device.laneCode?.trim() && ["entry", "exit"].includes(device.laneDirection ?? ""));
  if (!laneAssigned) {
    res.status(400).json({ error: "Hãy gán camera vào một làn và chọn hướng vào/ra trước khi chứng nhận." });
    return;
  }
  const profileError = validateCameraProfile(profile);
  const testedAt = new Date();
  let metadata: Record<string, unknown> | null = null;
  let adapterName: string | null = null;
  let message = profileError;
  let challengeToken: string | null = null;
  let challengeExpiresAt: Date | null = null;
  let status = "metadata_failed";

  if (!profileError) {
    try {
      const probe = await probeCameraMetadata(profile);
      metadata = probe.metadata;
      adapterName = probe.adapterName;
      challengeToken = randomBytes(32).toString("base64url");
      challengeExpiresAt = new Date(testedAt.getTime() + CAMERA_CHALLENGE_TTL_MS);
      message = "Metadata khớp camera thật. Gửi một plate event trực tiếp từ camera để hoàn tất chứng nhận lane.";
      status = "awaiting_plate_event";
    } catch (error) {
      message = error instanceof Error ? error.message : "Không thể xác minh metadata camera.";
    }
  }

  await db.insert(cameraAdapterCertificationsTable).values({
    deviceId: device.id,
    lotId: device.lotId,
    status,
    deviceProfileHash: profileHash,
    adapterName,
    metadata,
    metadataVerifiedAt: status === "awaiting_plate_event" ? testedAt : null,
    challengeTokenHash: challengeToken ? createHash("sha256").update(challengeToken).digest("hex") : null,
    challengeExpiresAt,
    plateEventId: null,
    plateFingerprint: null,
    plateEventReceivedAt: null,
    updatedAt: testedAt,
  }).onConflictDoUpdate({
    target: cameraAdapterCertificationsTable.deviceId,
    set: {
      lotId: device.lotId,
      status,
      deviceProfileHash: profileHash,
      adapterName,
      metadata,
      metadataVerifiedAt: status === "awaiting_plate_event" ? testedAt : null,
      challengeTokenHash: challengeToken ? createHash("sha256").update(challengeToken).digest("hex") : null,
      challengeExpiresAt,
      plateEventId: null,
      plateFingerprint: null,
      plateEventReceivedAt: null,
      updatedAt: testedAt,
    },
  });

  res.setHeader("Cache-Control", "no-store");
  res.json(TestLocalCameraAdapterResponse.parse({
    deviceId: device.id,
    status,
    laneReady: false,
    message: message ?? "Không thể xác minh metadata camera.",
    adapterName,
    metadata,
    metadataVerifiedAt: status === "awaiting_plate_event" ? testedAt : null,
    callbackPath: challengeToken ? "/api/local-core/cameras/plate-events" : null,
    challengeToken,
    challengeExpiresAt,
  }));
});

router.post("/cameras/plate-events", async (req, res): Promise<void> => {
  const body = ReceiveLocalCameraPlateEventBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const { deviceId, eventId, occurredAt } = body.data;
  const plateNumber = normalizePlateNumber(body.data.plateNumber);
  const token = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{40,})$/)?.[1];
  if (!Number.isSafeInteger(deviceId) || deviceId < 1 || !isValidPlateEventId(eventId) || !plateNumber || !token) {
    res.status(400).json({ error: "Sự kiện ANPR từ camera không hợp lệ." });
    return;
  }
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const [certification] = await db.select().from(cameraAdapterCertificationsTable)
    .where(and(
      eq(cameraAdapterCertificationsTable.deviceId, deviceId),
      eq(cameraAdapterCertificationsTable.challengeTokenHash, tokenHash),
    )).limit(1);
  if (!certification) {
    res.status(401).json({ error: "Token chứng nhận camera không hợp lệ." });
    return;
  }
  if (certification.status === "certified" && certification.plateEventId === eventId &&
      certification.plateFingerprint === createHash("sha256").update(plateNumber).digest("hex")) {
    res.json(ReceiveLocalCameraPlateEventResponse.parse({
      accepted: true, deviceId, laneReady: true, receivedAt: certification.plateEventReceivedAt,
    }));
    return;
  }
  if (certification.status === "certified") {
    res.status(409).json({ error: "Camera đã hoàn tất thử thách bằng một plate event khác." });
    return;
  }
  const now = new Date();
  if (certification.status !== "awaiting_plate_event" ||
      !certification.challengeExpiresAt || certification.challengeExpiresAt < now ||
      !certification.metadataVerifiedAt || occurredAt < certification.metadataVerifiedAt ||
      occurredAt.getTime() > now.getTime() + 5 * 60 * 1000 ||
      occurredAt.getTime() < now.getTime() - 30 * 60 * 1000) {
    res.status(409).json({ error: "Sự kiện không thuộc lần chứng nhận camera đang hoạt động hoặc đã hết hạn." });
    return;
  }
  const [device] = await db.select().from(devicesTable)
    .where(and(eq(devicesTable.id, deviceId), eq(devicesTable.type, "lpr_camera")))
    .limit(1);
  if (!device || device.lotId !== certification.lotId ||
      cameraProfileFingerprint(cameraInventoryProfile(device)) !== certification.deviceProfileHash ||
      !device.laneCode?.trim() || !["entry", "exit"].includes(device.laneDirection ?? "")) {
    res.status(409).json({ error: "Hồ sơ camera hoặc gán làn đã đổi sau khi kiểm tra metadata. Hãy chạy lại chứng nhận." });
    return;
  }
  const receivedAt = new Date();
  const updated = await db.update(cameraAdapterCertificationsTable).set({
    status: "certified",
    plateEventId: eventId,
    plateFingerprint: createHash("sha256").update(plateNumber).digest("hex"),
    plateEventReceivedAt: receivedAt,
    updatedAt: receivedAt,
  }).where(and(
    eq(cameraAdapterCertificationsTable.deviceId, deviceId),
    eq(cameraAdapterCertificationsTable.status, "awaiting_plate_event"),
    eq(cameraAdapterCertificationsTable.challengeTokenHash, tokenHash),
  )).returning({ deviceId: cameraAdapterCertificationsTable.deviceId });
  if (!updated.length) {
    res.status(409).json({ error: "Lần chứng nhận đã được dùng hoặc đã thay thế." });
    return;
  }
  res.json(ReceiveLocalCameraPlateEventResponse.parse({ accepted: true, deviceId, laneReady: true, receivedAt }));
});

function sanitizeDiagnosticHistoryClockReason(checks: unknown) {
  if (!checks || typeof checks !== "object" || Array.isArray(checks)) return checks;
  const checksRecord = checks as Record<string, unknown>;
  const clock = checksRecord.clock;
  if (!clock || typeof clock !== "object" || Array.isArray(clock)) return checks;

  const { unavailableReason, ...safeClock } = clock as Record<string, unknown>;
  return {
    ...checksRecord,
    clock: {
      ...safeClock,
      ...(typeof unavailableReason === "string" && CLOCK_UNAVAILABLE_REASON_CODES.has(unavailableReason)
        ? { unavailableReason }
        : {}),
    },
  };
}

router.get("/heartbeat-retention", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được xem trạng thái lưu heartbeat." });
    return;
  }
  await db.insert(localCoreHeartbeatRetentionStatusTable).values({ id: 1 }).onConflictDoNothing();
  const [row] = await db.select().from(localCoreHeartbeatRetentionStatusTable)
    .where(eq(localCoreHeartbeatRetentionStatusTable.id, 1));
  const recentRuns = await db.select({
    status: localCoreHeartbeatRetentionRunsTable.status,
    startedAt: localCoreHeartbeatRetentionRunsTable.startedAt,
    completedAt: localCoreHeartbeatRetentionRunsTable.completedAt,
    recoveredAbandonedRuns: localCoreHeartbeatRetentionRunsTable.recoveredAbandonedRuns,
  }).from(localCoreHeartbeatRetentionRunsTable)
    .orderBy(desc(localCoreHeartbeatRetentionRunsTable.startedAt), desc(localCoreHeartbeatRetentionRunsTable.id))
    .limit(LOCAL_CORE_HEARTBEAT_RUN_HISTORY_MAX_ROWS);
  res.json(GetLocalCoreHeartbeatRetentionStatusResponse.parse(buildLocalCoreHeartbeatRetentionStatus(row, recentRuns)));
});

router.put("/heartbeat-retention/failure-threshold", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được thay đổi ngưỡng cảnh báo." });
    return;
  }
  const body = UpdateLocalCoreHeartbeatRetentionFailureThresholdBody.safeParse(req.body);
  if (!body.success || !Number.isInteger(body.data.failureAlertThreshold)) {
    res.status(400).json({ error: "Ngưỡng cảnh báo phải là số nguyên từ 1 đến 10." });
    return;
  }
  try {
    const actor = await db.select({ name: usersTable.name })
      .from(usersTable)
      .where(eq(usersTable.id, req.auth.userId))
      .limit(1);
    const updated = await db.transaction(async (tx) => {
      await tx.insert(localCoreHeartbeatRetentionStatusTable).values({ id: 1 }).onConflictDoNothing();
      const [current] = await tx.select({
        failureAlertThreshold: localCoreHeartbeatRetentionStatusTable.failureAlertThreshold,
      }).from(localCoreHeartbeatRetentionStatusTable)
        .where(eq(localCoreHeartbeatRetentionStatusTable.id, 1))
        .for("update")
        .limit(1);
      if (!current) throw new Error("Heartbeat retention setting row was not created");

      const changedAt = new Date();
      const [saved] = await tx.update(localCoreHeartbeatRetentionStatusTable)
        .set({ failureAlertThreshold: body.data.failureAlertThreshold, updatedAt: changedAt })
        .where(eq(localCoreHeartbeatRetentionStatusTable.id, 1))
        .returning({
          failureAlertThreshold: localCoreHeartbeatRetentionStatusTable.failureAlertThreshold,
          updatedAt: localCoreHeartbeatRetentionStatusTable.updatedAt,
        });
      if (current.failureAlertThreshold !== body.data.failureAlertThreshold) {
        await tx.insert(localCoreHeartbeatRetentionThresholdHistoryTable).values({
          previousThreshold: current.failureAlertThreshold,
          newThreshold: body.data.failureAlertThreshold,
          changedAt,
          changedByUserId: req.auth!.userId,
          changedByName: actor[0]?.name ?? `Super Admin #${req.auth!.userId}`,
        });
      }
      return saved;
    });
    res.json(UpdateLocalCoreHeartbeatRetentionFailureThresholdResponse.parse({
      failureAlertThreshold: updated.failureAlertThreshold,
      updatedAt: updated.updatedAt,
    }));
  } catch (err) {
    logger.error({ err }, "Failed to update Local Core heartbeat warning threshold");
    res.status(500).json({ error: "Không thể cập nhật ngưỡng cảnh báo heartbeat." });
  }
});

router.get("/heartbeat-retention/threshold-history", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được xem lịch sử thay đổi ngưỡng cảnh báo." });
    return;
  }
  const query = ListLocalCoreHeartbeatRetentionThresholdChangesQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const { page, pageSize } = query.data;
  const [totalRow] = await db.select({ total: count() }).from(localCoreHeartbeatRetentionThresholdHistoryTable);
  const items = await db.select({
    id: localCoreHeartbeatRetentionThresholdHistoryTable.id,
    previousThreshold: localCoreHeartbeatRetentionThresholdHistoryTable.previousThreshold,
    newThreshold: localCoreHeartbeatRetentionThresholdHistoryTable.newThreshold,
    changedAt: localCoreHeartbeatRetentionThresholdHistoryTable.changedAt,
    changedByUserId: localCoreHeartbeatRetentionThresholdHistoryTable.changedByUserId,
    changedByName: localCoreHeartbeatRetentionThresholdHistoryTable.changedByName,
  }).from(localCoreHeartbeatRetentionThresholdHistoryTable)
    .orderBy(desc(localCoreHeartbeatRetentionThresholdHistoryTable.changedAt), desc(localCoreHeartbeatRetentionThresholdHistoryTable.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  res.json(ListLocalCoreHeartbeatRetentionThresholdChangesResponse.parse({
    items,
    page,
    pageSize,
    total: Number(totalRow?.total ?? 0),
  }));
});

router.get("/heartbeat-retention/history", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được xem lịch sử dọn heartbeat." });
    return;
  }
  const query = ListLocalCoreHeartbeatRetentionRunsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const { page, pageSize } = query.data;
  // OpenAPI declares these as integers but the generated schema only coerces to number: 19.5 must not reach SQL.
  if (![page, pageSize, query.data.runId ?? 1].every(Number.isSafeInteger)) {
    res.status(400).json({ error: "Số trang, cỡ trang và mã lượt dọn phải là số nguyên." });
    return;
  }
  const runFilter = query.data.runId === undefined
    ? undefined
    : eq(localCoreHeartbeatRetentionRunsTable.id, query.data.runId);
  const [totalRow] = await db.select({ total: count() }).from(localCoreHeartbeatRetentionRunsTable).where(runFilter);
  const items = await db.select().from(localCoreHeartbeatRetentionRunsTable)
    .where(runFilter)
    .orderBy(desc(localCoreHeartbeatRetentionRunsTable.startedAt), desc(localCoreHeartbeatRetentionRunsTable.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  res.json(ListLocalCoreHeartbeatRetentionRunsResponse.parse({
    items: projectLocalCoreHeartbeatRetentionRunHistory(items).map(({ id, startedAt, completedAt, status, deletedRows, recoveredAbandonedRuns, error }) => ({
      id, startedAt, completedAt, status, deletedRows, recoveredAbandonedRuns, error,
    })),
    page,
    pageSize,
    total: Number(totalRow?.total ?? 0),
  }));
});


/** Ingest one Local Core event into the Cloud database (idempotent by eventId). */
async function ingestLocalEvent(event: LocalEvent): Promise<{ eventId: string; status: string; cloudSessionId?: number; reason?: string }> {
  const payloadHash = createHash("sha256").update(JSON.stringify(event)).digest("hex");
  return db.transaction(async (tx) => {
    const [known] = await tx.select().from(localSyncReceiptsTable).where(eq(localSyncReceiptsTable.eventId, event.eventId)).limit(1);
    if (known) {
      const samePayload = known.payloadHash === payloadHash;
      return { eventId: event.eventId, status: samePayload ? known.status === "accepted" ? "duplicate" : known.status : "conflict", cloudSessionId: samePayload ? known.cloudSessionId ?? undefined : undefined, reason: samePayload ? known.reason ?? undefined : "Idempotency key was reused with a different payload." };
    }
    let cloudSessionId: number | null = null;
    let reason: string | null = null;
    if (event.eventType === "vehicle_entry") {
      const plateNumber = event.plateNumber!;
      const [active] = await tx.select().from(parkingSessionsTable).where(and(eq(parkingSessionsTable.lotId, event.lotId), samePlate(parkingSessionsTable.plateNumber, plateNumber), eq(parkingSessionsTable.status, "active"))).limit(1);
      if (active) reason = "Xe đã có phiên gửi đang mở trên Cloud.";
      else if (!event.vehicleType) reason = "Thiếu loại xe.";
      else {
        const [session] = await tx.insert(parkingSessionsTable).values({ lotId: event.lotId, plateNumber, vehicleType: event.vehicleType, zone: event.zone, operatorId: event.operatorId, entryTime: new Date(event.occurredAt), status: "active" }).returning();
        cloudSessionId = session.id;
      }
    } else if (event.eventType === "vehicle_exit") {
      // Local exit records are not proof of payment. Only the verified provider webhook
      // may complete a Cloud session or create a settled transaction.
      reason = "Phiên xe chỉ được hoàn tất sau khi webhook thanh toán đã xác minh.";
    } else if (event.eventType === "credential_access" && event.laneKey && event.credentialFingerprint && event.decision && event.decisionReason) {
      if (event.passId != null) {
        const [matchingPass] = await tx.select({ id: ticketsTable.id })
          .from(ticketsTable)
          .where(and(eq(ticketsTable.id, event.passId), eq(ticketsTable.lotId, event.lotId)))
          .for("update")
          .limit(1);
        if (!matchingPass) reason = "Thẻ/vé không thuộc bãi xe của sự kiện.";
      }
      if (!reason) {
        await tx.insert(localAccessEventsTable).values({
          eventId: event.eventId, lotId: event.lotId, laneKey: event.laneKey,
          credentialFingerprint: event.credentialFingerprint, passId: event.passId ?? null,
          decision: event.decision, reason: event.decisionReason.slice(0, 240),
          occurredAt: new Date(event.occurredAt),
        });
        // Card & Access Management keeps one access log for every source (TQ-92): a decision the site made
        // from its cached snapshot is mirrored as OFFLINE_DECISION. Events the cloud engine already
        // decided (same eventId) are left untouched.
        const fingerprint = event.credentialFingerprint.toLowerCase();
        const [knownCard] = await tx.select({ id: cardsTable.id }).from(cardsTable).where(eq(cardsTable.uidFingerprint, fingerprint)).limit(1);
        const finalDecision = event.decision === "allow" ? "GRANTED" : "DENIED";
        const mirrored = await tx.insert(cardAccessEventsTable).values({
          eventId: event.eventId, source: "LOCAL_CORE", credentialType: "RFID",
          credentialFingerprint: fingerprint, credentialHint: null, cardId: knownCard?.id ?? null,
          lotId: event.lotId, laneKey: event.laneKey, direction: /:exit:/i.test(event.laneKey) ? "EXIT" : "ENTRY",
          operatorUserId: Number.isSafeInteger(event.operatorId) ? event.operatorId : null,
          finalDecision, finalReasonCode: "OFFLINE_DECISION", occurredAt: new Date(event.occurredAt),
        }).onConflictDoNothing().returning({ id: cardAccessEventsTable.id });
        if (mirrored.length) {
          await tx.insert(cardAccessDecisionsTable).values({
            eventId: event.eventId, decision: finalDecision, reasonCode: "OFFLINE_DECISION",
            reasonText: event.decisionReason.slice(0, 500), policyVersion: "local-core", checks: [],
          });
        }
      }
    } else reason = "Loại sự kiện không được hỗ trợ.";
    const status = reason ? "conflict" : "accepted";
    await tx.insert(localSyncReceiptsTable).values({ eventId: event.eventId, eventType: event.eventType, localSessionId: event.localSessionId, payloadHash, lotId: event.lotId, status, cloudSessionId, reason });
    return { eventId: event.eventId, status, cloudSessionId: cloudSessionId ?? undefined, reason: reason ?? undefined };
  });
}

/** Embedded mode (no PARKOS_CLOUD_BASE_URL): write one outbox event straight into the Cloud DB. */
async function ingestEmbedded(eventId: string, payload?: string | null) {
  const raw = payload ?? localCoreStore.outboxPayload(eventId);
  if (!raw) return null;
  try {
    const ack = await ingestLocalEvent(JSON.parse(raw) as LocalEvent);
    // Exit events are informational only (payment settles the Cloud session), so they are acknowledged.
    if (ack.status === "accepted" || ack.status === "duplicate" || JSON.parse(raw).eventType === "vehicle_exit") localCoreStore.acknowledge(eventId);
    else localCoreStore.markConflict(eventId, ack.reason ?? "Cloud conflict");
    return ack;
  } catch (error) {
    // In-process DB errors are not transient network failures (e.g. the lot no longer exists): park them as conflicts.
    localCoreStore.markConflict(eventId, error instanceof Error ? error.message.slice(0, 300) : "Embedded sync failed");
    return null;
  }
}

async function syncPending() {
  if (syncing) return;
  if (!cloudBase) {
    // Embedded mode: this API server is also the Cloud, so ingest pending events in-process.
    const pendingRows = localCoreStore.pending(100);
    if (!pendingRows.length) return;
    syncing = true;
    localCoreStore.markSyncing(pendingRows.map((row) => row.event_id));
    try {
      for (const row of pendingRows) await ingestEmbedded(row.event_id, row.payload);
    } finally {
      syncing = false;
    }
    return;
  }
  const rows = localCoreStore.pending(40);
  if (!rows.length) {
    try {
      const response = await fetch(`${cloudBase}/api/healthz`, { signal: AbortSignal.timeout(5000) });
      cloudOnline = response.ok;
    } catch { cloudOnline = false; }
    return;
  }
  syncing = true;
  localCoreStore.markSyncing(rows.map((row) => row.event_id));
  try {
    const response = await fetch(`${cloudBase}/api/local-core/sync/batch`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(syncToken ? { authorization: `Bearer ${syncToken}` } : {}) },
      body: JSON.stringify({ events: rows.map((row) => JSON.parse(row.payload)), softwareVersion: localCoreVersion }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Cloud returned HTTP ${response.status}`);
    const body = await response.json() as { acknowledgements: Array<{ eventId: string; status: string; reason?: string }> };
    cloudOnline = true;
    for (const ack of body.acknowledgements ?? []) {
      if (ack.status === "accepted" || ack.status === "duplicate") localCoreStore.acknowledge(ack.eventId);
      else if (ack.status === "conflict") localCoreStore.markConflict(ack.eventId, ack.reason ?? "Cloud conflict");
    }
  } catch (error) {
    cloudOnline = false;
    const message = error instanceof Error ? error.message : "Cloud sync failed";
    for (const row of rows) localCoreStore.fail(row.event_id, message);
  } finally {
    syncing = false;
  }
}

async function reportHeartbeat(lotId: number) {
  if (!cloudBase || !syncToken) return;
  try {
    const response = await fetch(`${cloudBase}/api/local-core/sync/heartbeat`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${syncToken}` },
      body: JSON.stringify({
        lotId,
        softwareVersion: localCoreVersion,
        serviceStartedAt: localCoreServiceStartedAt.toISOString(),
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) cloudOnline = true;
  } catch {
    cloudOnline = false;
  }
}

async function reportWorkstationDiagnostics(lotId: number) {
  if (!cloudBase || !syncToken || reportingDiagnostics) return;
  reportingDiagnostics = true;
  try {
    const diagnostics = await collectLocalCoreDiagnostics({ cloudBase });
    const response = await fetch(`${cloudBase}/api/local-core/sync/diagnostics`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${syncToken}` },
      body: JSON.stringify({ lotId, ...diagnostics }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      const firstDetail = payload && typeof payload === "object" &&
        Array.isArray((payload as Record<string, unknown>).details)
        ? ((payload as Record<string, unknown>).details as unknown[])[0] : undefined;
      const detail = firstDetail && typeof firstDetail === "object"
        ? firstDetail as Record<string, unknown> : undefined;
      const field = typeof detail?.field === "string" &&
        /^(report|checks\.(dns|clock|resources|adapters)(\.(status|checkedAt|durationMs|offsetMs|cpuPercent|memoryPercent|diskUsedPercent|items(\[\d+\])?(\.(name|state))?|unavailableReason))?)$/.test(detail.field)
        ? detail.field : undefined;
      const reason = typeof detail?.reason === "string" && detail.reason.length <= 100
        ? detail.reason : undefined;
      cloudOnline = false;
      logger.warn({ status: response.status, ...(field ? { field } : {}), ...(reason ? { reason } : {}) },
        "Local Core workstation diagnostics report rejected");
      return;
    }
    cloudOnline = true;
  } catch {
    cloudOnline = false;
    logger.warn({}, "Local Core workstation diagnostics report failed");
  } finally {
    reportingDiagnostics = false;
  }
}

if (!cloudBase) {
  // Embedded mode: drain any backlog recorded while the DB was unavailable.
  setInterval(() => { void syncPending(); }, 15_000).unref();
}
if (cloudBase) {
  setInterval(() => { void syncPending(); }, 4000).unref();
  setInterval(() => {
  const configuredLotId = Number(process.env.LOCAL_CORE_LOT_ID);
    if (Number.isSafeInteger(configuredLotId) && configuredLotId > 0) void reportHeartbeat(configuredLotId);
  }, 30000).unref();
  let runningDeploymentAgent = false;
  const runDeploymentAgent = async () => {
    const configuredLotId = Number(process.env.LOCAL_CORE_LOT_ID);
    if (!Number.isSafeInteger(configuredLotId) || configuredLotId < 1 || !syncToken || runningDeploymentAgent) return;
    runningDeploymentAgent = true;
    try {
      await runLocalCoreDeploymentAgentOnce({
        cloudBase,
        syncToken,
        lotId: configuredLotId,
        softwareVersion: localCoreVersion ?? null,
        installerCommand: process.env.LOCAL_CORE_INSTALL_COMMAND,
        localHealthUrl: `http://127.0.0.1:${process.env.PORT ?? "5000"}/api/healthz`,
        verifyLocalHealth: async () => {
          const healthResponse = await fetch(`http://127.0.0.1:${process.env.PORT ?? "5000"}/api/healthz`, {
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
          });
          await reportHeartbeat(configuredLotId);
          await syncPending();
          return { heartbeatOk: healthResponse.ok && cloudOnline, syncOk: cloudOnline };
        },
      });
    } catch (error) {
      logger.warn({ err: error, lotId: configuredLotId }, "Local Core deployment agent poll failed");
    } finally {
      runningDeploymentAgent = false;
    }
  };
  void runDeploymentAgent();
  setInterval(() => { void runDeploymentAgent(); }, 60_000).unref();
  const configuredLotId = Number(process.env.LOCAL_CORE_LOT_ID);
  if (Number.isSafeInteger(configuredLotId) && configuredLotId > 0) {
    void reportWorkstationDiagnostics(configuredLotId);
    setInterval(() => { void reportWorkstationDiagnostics(configuredLotId); }, DIAGNOSTICS_REPORT_INTERVAL_MS).unref();
  }
}

const HEARTBEAT_ONLINE_MS = 2 * 60 * 1000;
const HEARTBEAT_DELAYED_MS = 15 * 60 * 1000;
const HEARTBEAT_ALERT_TYPE = "local_core_heartbeat_missed";
const DEV_DEMO_PREFIX = "[DEV DEMO]";

const UNSUPPORTED_VERSION_ALERT_TYPE = "local_core_version_unsupported";
const HEARTBEAT_ALERT_INTERVAL_MS = 60 * 1000;

const PROJECT_STATUSES = ["planned", "in_progress", "blocked", "completed", "cancelled"] as const;

const TIMELINE_PAGE_DEFAULT = 50;
type TimelineCursor = { installationId: number; occurredAt: string; key: string };

function timelineKey(id: string) {
  const match = /^(heartbeat|alert|version)-(\d+)$/.exec(id);
  return match ? `${match[1]}-${match[2].padStart(20, "0")}` : id;
}

function encodeTimelineCursor(installationId: number, event: { id: string; occurredAt: Date }) {
  return Buffer.from(JSON.stringify({
    installationId,
    occurredAt: event.occurredAt.toISOString(),
    key: timelineKey(event.id),
  })).toString("base64url");
}

function parseTimelineCursor(value: unknown, installationId: number): TimelineCursor | null | false {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 512) return false;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<TimelineCursor>;
    if (parsed.installationId !== installationId || typeof parsed.occurredAt !== "string" ||
      !Number.isFinite(Date.parse(parsed.occurredAt)) || typeof parsed.key !== "string" ||
      !/^(heartbeat|alert|version)-\d{20}$|^sync-.+$/.test(parsed.key)) return false;
    return { installationId, occurredAt: new Date(parsed.occurredAt).toISOString(), key: parsed.key };
  } catch {
    return false;
  }
}

type LocalCoreTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function syncUnsupportedVersionAlert(
  tx: LocalCoreTransaction,
  installation: {
    id: number;
    lotId: number;
    name: string;
    partnerId: number;
    partnerName: string;
    lotName: string;
  },
  softwareVersion: string | null,
  minimumSupportedVersion: string | null,
  observedAt: Date,
) {
  if (!softwareVersion || !minimumSupportedVersion) return;
  const comparison = compareLocalCoreVersions(softwareVersion, minimumSupportedVersion);
  if (comparison === null) return;
  const activeStatuses = ["open", "acknowledged"] as const;

  if (comparison < 0) {
    const [existing] = await tx.select({ id: alertsTable.id }).from(alertsTable)
      .where(and(
        eq(alertsTable.localInstallationId, installation.id),
        eq(alertsTable.alertType, UNSUPPORTED_VERSION_ALERT_TYPE),
        inArray(alertsTable.status, [...activeStatuses]),
      ))
      .limit(1);
    if (existing) return;

    await tx.insert(alertsTable).values({
      localInstallationId: installation.id,
      partnerId: installation.partnerId,
      lotId: installation.lotId,
      alertType: UNSUPPORTED_VERSION_ALERT_TYPE,
      severity: "high",
      message: `Local Core ${installation.name} đang chạy phiên bản không còn được hỗ trợ: ${softwareVersion} (tối thiểu ${minimumSupportedVersion}).`,
      details: JSON.stringify({
        localInstallationId: installation.id,
        installationName: installation.name,
        partnerName: installation.partnerName,
        lotName: installation.lotName,
        softwareVersion,
        minimumSupportedVersion,
      }),
    });
    return;
  }

  await tx.update(alertsTable)
    .set({ status: "resolved", resolvedAt: observedAt })
    .where(and(
      eq(alertsTable.localInstallationId, installation.id),
      eq(alertsTable.alertType, UNSUPPORTED_VERSION_ALERT_TYPE),
      inArray(alertsTable.status, [...activeStatuses]),
    ));
}

function installationStatus(lastHeartbeatAt: Date | null) {
  if (!lastHeartbeatAt) return "never_seen" as const;
  const elapsed = Date.now() - lastHeartbeatAt.getTime();
  if (elapsed <= HEARTBEAT_ONLINE_MS) return "online" as const;
  if (elapsed <= HEARTBEAT_DELAYED_MS) return "delayed" as const;
  return "offline" as const;
}

async function detectStaleHeartbeatAlerts() {
  const cutoff = new Date(Date.now() - HEARTBEAT_DELAYED_MS);
  const staleInstallations = await db.select({
    id: localInstallationsTable.id,
    lotId: localInstallationsTable.lotId,
    name: localInstallationsTable.name,
    partnerId: parkingLotsTable.partnerId,
    partnerName: partnersTable.companyName,
    lotName: parkingLotsTable.name,
    lastHeartbeatAt: localInstallationsTable.lastHeartbeatAt,
  }).from(localInstallationsTable)
    .innerJoin(parkingLotsTable, eq(localInstallationsTable.lotId, parkingLotsTable.id))
    .innerJoin(partnersTable, eq(parkingLotsTable.partnerId, partnersTable.id))
    .where(and(
      isNotNull(localInstallationsTable.lastHeartbeatAt),
      lt(localInstallationsTable.lastHeartbeatAt, cutoff),
      notLike(localInstallationsTable.name, `${DEV_DEMO_PREFIX}%`),
    ));

  for (const stale of staleInstallations) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${stale.id})`);
      const [current] = await tx.select({
        lastHeartbeatAt: localInstallationsTable.lastHeartbeatAt,
      }).from(localInstallationsTable)
        .where(eq(localInstallationsTable.id, stale.id))
        .limit(1);
      if (!current?.lastHeartbeatAt || current.lastHeartbeatAt.getTime() > Date.now() - HEARTBEAT_DELAYED_MS) return;

      const [existing] = await tx.select({ id: alertsTable.id }).from(alertsTable)
        .where(and(
          eq(alertsTable.localInstallationId, stale.id),
          eq(alertsTable.alertType, HEARTBEAT_ALERT_TYPE),
          inArray(alertsTable.status, ["open", "acknowledged"]),
        ))
        .limit(1);
      if (existing) return;

      await tx.insert(alertsTable).values({
        localInstallationId: stale.id,
        partnerId: stale.partnerId,
        lotId: stale.lotId,
        alertType: HEARTBEAT_ALERT_TYPE,
        severity: "high",
        message: `Local Core ngừng gửi heartbeat: ${stale.name}`,
        details: JSON.stringify({
          localInstallationId: stale.id,
          installationName: stale.name,
          partnerName: stale.partnerName,
          lotName: stale.lotName,
          lastHeartbeatAt: current.lastHeartbeatAt.toISOString(),
          thresholdMinutes: HEARTBEAT_DELAYED_MS / 60_000,
        }),
      });
    });
  }
}

setInterval(() => {
  void detectStaleHeartbeatAlerts().catch((error) => {
    logger.error({ error }, "Failed to evaluate stale Local Core heartbeats");
  });
}, HEARTBEAT_ALERT_INTERVAL_MS).unref();
void detectStaleHeartbeatAlerts().catch((error) => {
  logger.error({ error }, "Failed to evaluate stale Local Core heartbeats at startup");
});

async function loadInstallations(filters: {
  id?: number;
  partnerId?: number;
  lotId?: number;
  softwareVersion?: string;
  versionReported?: "reported" | "not_reported";
}) {
  const [versionPolicy] = await db.select({
    minimumSupportedVersion: localCoreVersionPolicyTable.minimumSupportedVersion,
  }).from(localCoreVersionPolicyTable)
    .where(eq(localCoreVersionPolicyTable.id, 1))
    .limit(1);
  const predicates = [];
  if (filters.id) predicates.push(eq(localInstallationsTable.id, filters.id));
  if (filters.partnerId) predicates.push(eq(parkingLotsTable.partnerId, filters.partnerId));
  if (filters.lotId) predicates.push(eq(localInstallationsTable.lotId, filters.lotId));
  if (filters.softwareVersion !== undefined) predicates.push(and(
    eq(localInstallationsTable.softwareVersion, filters.softwareVersion),
    notLike(localInstallationsTable.name, `${DEV_DEMO_PREFIX}%`),
  ));
  if (filters.versionReported === "not_reported") predicates.push(or(
    isNull(localInstallationsTable.softwareVersion),
    like(localInstallationsTable.name, `${DEV_DEMO_PREFIX}%`),
  ));
  if (filters.versionReported === "reported") predicates.push(and(
    isNotNull(localInstallationsTable.softwareVersion),
    notLike(localInstallationsTable.name, `${DEV_DEMO_PREFIX}%`),
  ));

  const rows = await db.select({
    id: localInstallationsTable.id,
    lotId: localInstallationsTable.lotId,
    name: localInstallationsTable.name,
    partnerId: parkingLotsTable.partnerId,
    partnerName: partnersTable.companyName,
    lotName: parkingLotsTable.name,
    city: parkingLotsTable.city,
    softwareVersion: localInstallationsTable.softwareVersion,
    lastHeartbeatAt: localInstallationsTable.lastHeartbeatAt,
    lastSyncAt: localInstallationsTable.lastSyncAt,
    offlineAccessMode: localInstallationsTable.offlineAccessMode,
  }).from(localInstallationsTable)
    .innerJoin(parkingLotsTable, eq(localInstallationsTable.lotId, parkingLotsTable.id))
    .innerJoin(partnersTable, eq(parkingLotsTable.partnerId, partnersTable.id))
    .where(and(...predicates))
    .orderBy(partnersTable.companyName, parkingLotsTable.name);

  const receiptCounts = rows.length
    ? await db.select({
      lotId: localSyncReceiptsTable.lotId,
      status: localSyncReceiptsTable.status,
      total: count(),
    }).from(localSyncReceiptsTable)
      .where(and(
        inArray(localSyncReceiptsTable.lotId, rows.map(({ lotId }) => lotId)),
        or(isNull(localSyncReceiptsTable.reason), notLike(localSyncReceiptsTable.reason, `${DEV_DEMO_PREFIX}%`)),
      ))
      .groupBy(localSyncReceiptsTable.lotId, localSyncReceiptsTable.status)
    : [];
  const latestReceiptByLot = rows.length
    ? await db.select({
      lotId: localSyncReceiptsTable.lotId,
      latestReceivedAt: sql<string>`to_char(MAX(${localSyncReceiptsTable.receivedAt}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
    }).from(localSyncReceiptsTable)
      .where(and(
        inArray(localSyncReceiptsTable.lotId, rows.map(({ lotId }) => lotId)),
        or(isNull(localSyncReceiptsTable.reason), notLike(localSyncReceiptsTable.reason, `${DEV_DEMO_PREFIX}%`)),
      ))
      .groupBy(localSyncReceiptsTable.lotId)
    : [];
  const heartbeatAlerts = rows.length
    ? await db.select({
      installationId: alertsTable.localInstallationId,
      status: alertsTable.status,
    }).from(alertsTable)
      .where(and(
        inArray(alertsTable.localInstallationId, rows.map(({ id }) => id)),
        eq(alertsTable.alertType, HEARTBEAT_ALERT_TYPE),
      ))
      .orderBy(desc(alertsTable.createdAt))
    : [];
  const versionAlerts = rows.length
    ? await db.select({
      installationId: alertsTable.localInstallationId,
      status: alertsTable.status,
    }).from(alertsTable)
      .where(and(
        inArray(alertsTable.localInstallationId, rows.map(({ id }) => id)),
        eq(alertsTable.alertType, UNSUPPORTED_VERSION_ALERT_TYPE),
      ))
      .orderBy(desc(alertsTable.createdAt), desc(alertsTable.id))
    : [];
  const latestSyncByLot = new Map(latestReceiptByLot.map(({ lotId, latestReceivedAt }) => [lotId, new Date(latestReceivedAt)]));
  const heartbeatAlertStatusByInstallation = new Map<number, "open" | "acknowledged" | "resolved">();
  for (const alert of heartbeatAlerts) {
    if (alert.installationId !== null && !heartbeatAlertStatusByInstallation.has(alert.installationId)) {
      heartbeatAlertStatusByInstallation.set(alert.installationId, alert.status);
    }
  }
  const versionAlertStatusByInstallation = new Map<number, "open" | "acknowledged" | "resolved">();
  for (const alert of versionAlerts) {
    if (alert.installationId !== null && !versionAlertStatusByInstallation.has(alert.installationId)) {
      versionAlertStatusByInstallation.set(alert.installationId, alert.status);
    }
  }
  const errorsByLot = new Map<number, number>();
  for (const receipt of receiptCounts) {
    if (receipt.status === "conflict" || receipt.status === "failed") {
      errorsByLot.set(receipt.lotId, (errorsByLot.get(receipt.lotId) ?? 0) + Number(receipt.total));
    }
  }

  return rows.map((row) => {
    const receiptSyncAt = latestSyncByLot.get(row.lotId) ?? null;
    const lastSyncAt = row.lastSyncAt && (!receiptSyncAt || row.lastSyncAt > receiptSyncAt) ? row.lastSyncAt : receiptSyncAt;
    const demo = row.name.startsWith(DEV_DEMO_PREFIX);
    return {
      ...row,
      upgradeRequired: demo ? false : requiresLocalCoreUpgrade(row.softwareVersion, versionPolicy?.minimumSupportedVersion ?? null),
      softwareVersion: demo ? null : row.softwareVersion,
      lastHeartbeatAt: demo ? null : row.lastHeartbeatAt,
      lastSyncAt: demo ? null : lastSyncAt,
      status: demo ? "never_seen" as const : installationStatus(row.lastHeartbeatAt),
      heartbeatAlertStatus: demo ? null : heartbeatAlertStatusByInstallation.get(row.id) ?? null,
      versionAlertStatus: demo ? null : versionAlertStatusByInstallation.get(row.id) ?? null,
      errorCount: demo ? 0 : errorsByLot.get(row.lotId) ?? 0,
    };
  });
}

router.get("/version-policy", async (_req, res): Promise<void> => {
  const [policy] = await db.select({
    minimumSupportedVersion: localCoreVersionPolicyTable.minimumSupportedVersion,
    updatedAt: localCoreVersionPolicyTable.updatedAt,
  }).from(localCoreVersionPolicyTable)
    .where(eq(localCoreVersionPolicyTable.id, 1))
    .limit(1);
  res.json(GetLocalCoreVersionPolicyResponse.parse({
    minimumSupportedVersion: policy?.minimumSupportedVersion ?? null,
    updatedAt: policy?.updatedAt ?? null,
  }));
});

router.get("/version-policy/history", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được xem lịch sử chính sách phiên bản." });
    return;
  }
  const query = GetLocalCoreVersionPolicyHistoryQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const { page, pageSize } = query.data;
  const [totalRow] = await db.select({ total: count() }).from(localCoreVersionPolicyHistoryTable);
  const items = await db.select({
    id: localCoreVersionPolicyHistoryTable.id,
    previousMinimumVersion: localCoreVersionPolicyHistoryTable.previousMinimumVersion,
    newMinimumVersion: localCoreVersionPolicyHistoryTable.newMinimumVersion,
    changedAt: localCoreVersionPolicyHistoryTable.changedAt,
    changedByUserId: localCoreVersionPolicyHistoryTable.changedByUserId,
    changedByName: localCoreVersionPolicyHistoryTable.changedByName,
  }).from(localCoreVersionPolicyHistoryTable)
    .orderBy(desc(localCoreVersionPolicyHistoryTable.changedAt), desc(localCoreVersionPolicyHistoryTable.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  res.json(GetLocalCoreVersionPolicyHistoryResponse.parse({
    items,
    total: Number(totalRow?.total ?? 0),
    page,
    pageSize,
    pageCount: Math.ceil(Number(totalRow?.total ?? 0) / pageSize),
  }));
});

router.get("/barriers/commissioning", async (req, res): Promise<void> => {
  const role = req.auth?.role;
  if (!role || !["super_admin", "technical_admin", "lot_admin", "staff"].includes(role)) {
    res.status(403).json({ error: "Không có quyền xem quy trình nghiệm thu barrier." });
    return;
  }
  const devices = await db.select().from(devicesTable).where(eq(devicesTable.type, "barrier"));
  const scopedDevices = devices.filter((device) => role === "super_admin" || req.auth?.allowedLotIds?.includes(device.lotId));
  const ids = scopedDevices.map(({ id }) => id);
  const [gates, profiles, history] = await Promise.all([
    ids.length ? db.select().from(parkingGatesTable).where(inArray(parkingGatesTable.deviceId, ids)) : [],
    db.select().from(deviceModelCatalogTable).where(eq(deviceModelCatalogTable.deviceType, "barrier")),
    ids.length ? db.select().from(deviceCompatibilityHistoryTable).where(inArray(deviceCompatibilityHistoryTable.deviceId, ids))
      .orderBy(desc(deviceCompatibilityHistoryTable.createdAt)).limit(100) : [],
  ]);
  res.setHeader("Cache-Control", "no-store");
  res.json(scopedDevices.map((device) => {
    const deviceGates = gates.filter((gate) => gate.deviceId === device.id);
    const matchingGate = deviceGates.length === 1 ? deviceGates[0] : undefined;
    const compatibility = getCompatibility(device, profiles);
    const lastSeenAgeMs = device.lastOnline ? Date.now() - device.lastOnline.getTime() : Number.POSITIVE_INFINITY;
    const connectionFresh = lastSeenAgeMs >= -30_000 && lastSeenAgeMs <= 120_000;
    const readinessReasons: string[] = [];
    if (deviceGates.length !== 1) readinessReasons.push("Cần đúng một cổng được gán cho controller.");
    if (matchingGate?.lotId !== device.lotId) readinessReasons.push("Cổng và controller phải thuộc cùng bãi.");
    if (!matchingGate?.laneKey?.trim()) readinessReasons.push("Cổng chưa có laneKey rõ ràng.");
    if (!device.serialNumber?.trim()) readinessReasons.push("Thiếu serial thiết bị.");
    if (!device.protocol?.trim() || !device.connectionType?.trim()) readinessReasons.push("Thiếu giao thức hoặc phương thức kết nối.");
    if (device.status !== "online" || !connectionFresh) readinessReasons.push("Chưa có heartbeat online trong 2 phút gần nhất.");
    if (compatibility.status !== "compatible") readinessReasons.push(...(compatibility.issues.length ? compatibility.issues : [`Model controller chưa tương thích (${compatibility.status}).`]));
    const commissioningReady = readinessReasons.length === 0;
    return {
      deviceId: device.id, deviceCode: device.deviceId, name: device.name, lotId: device.lotId,
      vendor: device.vendor, model: device.model, serialNumber: device.serialNumber,
      protocol: device.protocol, status: device.status, gateId: matchingGate?.id ?? null,
      gateName: matchingGate?.name ?? null, laneKey: matchingGate?.laneKey ?? null,
      compatibility, commissioningReady, readinessReasons, connectionFresh, lastSeenAt: device.lastOnline,
      adapterKey: commissioningReady ? `${device.vendor}/${device.model}/${device.protocol}` : null,
      history: history.filter((entry) => entry.deviceId === device.id && entry.eventType.startsWith("barrier_")),
    };
  }));
});

router.post("/barriers/:deviceId/commission", async (req, res): Promise<void> => {
  const role = req.auth?.role;
  const deviceId = Number(req.params.deviceId);
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as { gateId?: unknown; laneKey?: unknown; mode?: unknown; timeoutMs?: unknown; simulateAck?: unknown; note?: unknown };
  if (!role || !["super_admin", "technical_admin", "lot_admin", "staff"].includes(role)) {
    res.status(403).json({ error: "Không có quyền nghiệm thu barrier." });
    return;
  }
  if (!Number.isSafeInteger(deviceId) || deviceId < 1) {
    res.status(400).json({ error: "Mã thiết bị không hợp lệ." });
    return;
  }
  const [device] = await db.select().from(devicesTable).where(and(eq(devicesTable.id, deviceId), eq(devicesTable.type, "barrier"))).limit(1);
  if (!device) { res.status(404).json({ error: "Không tìm thấy thiết bị barrier đã đăng ký." }); return; }
  if (role !== "super_admin" && !req.auth?.allowedLotIds?.includes(device.lotId)) {
    res.status(403).json({ error: "Thiết bị nằm ngoài phạm vi bãi được cấp." });
    return;
  }
  const profiles = await db.select().from(deviceModelCatalogTable).where(eq(deviceModelCatalogTable.deviceType, "barrier"));
  const compatibility = getCompatibility(device, profiles);
  const gateId = Number(body.gateId);
  const linkedGates = await db.select().from(parkingGatesTable).where(eq(parkingGatesTable.deviceId, device.id));
  const gate = linkedGates.length === 1 && linkedGates[0].id === gateId ? linkedGates[0] : undefined;
  const laneKey = typeof body.laneKey === "string" ? body.laneKey.trim() : "";
  const timeoutMs = Number(body.timeoutMs);
  const testMode = body.mode === "test";
  const lastSeenAgeMs = device.lastOnline ? Date.now() - device.lastOnline.getTime() : Number.POSITIVE_INFINITY;
  const connectionFresh = lastSeenAgeMs >= -30_000 && lastSeenAgeMs <= 120_000;
  const reasons: string[] = getBarrierCommissioningBlockReasons({
    mode: body.mode, gate, lotId: device.lotId, laneKey, serialNumber: device.serialNumber,
    vendor: device.vendor, model: device.model, protocol: device.protocol, connectionType: device.connectionType,
    compatibilityStatus: compatibility.status === "compatible" ? "compatible" : `${compatibility.status}: ${compatibility.issues.join(" ")}`,
    simulateAck: body.simulateAck, timeoutMs,
    deviceStatus: device.status === "online" && connectionFresh ? "online" : "offline",
  });

  const commandId = randomUUID();
  const requestedAt = new Date();
  const passedPreflight = reasons.length === 0;
  let result: "simulated_ack" | "timeout" | "rejected" = passedPreflight
    ? await runSimulatedBarrierTest({ simulateAck: body.simulateAck === true, timeoutMs })
    : "rejected";
  const outcomeNote = reasons.join(" ") || (result === "simulated_ack"
    ? "Test adapter mô phỏng nhận ACK. Không gửi lệnh vật lý và barrier không được mở."
    : "Test adapter không nhận ACK trong thời hạn. Không gửi lệnh vật lý và barrier không được mở.");
  const note = `Commissioning ${commandId} · cổng ${gate?.id ?? "chưa gán"} · lane ${laneKey || "chưa gán"} · timeout ${timeoutMs} ms. ${outcomeNote}`;
  const [audit] = await db.insert(deviceCompatibilityHistoryTable).values({
    deviceId: device.id, catalogId: compatibility.catalogId, eventType: "barrier_commissioning_test",
    result, note,
    beforeSnapshot: { gateId: gate?.id ?? null, laneKey: gate?.laneKey ?? null, adapterKey: `${device.vendor ?? "unknown"}/${device.model ?? "unknown"}/${device.protocol ?? "unknown"}` },
    afterSnapshot: { commandId, mode: testMode ? "test" : "blocked_physical", timeoutMs, simulatedAck: body.simulateAck === true, requestedAt: requestedAt.toISOString(), acknowledgedAt: result === "simulated_ack" ? new Date().toISOString() : null, physicalCommandSent: false },
    actorUserId: req.auth!.userId,
  }).returning();
  res.setHeader("Cache-Control", "no-store");
  if (result === "rejected") {
    res.status(409).json({ error: note, commandId, result, physicalCommandSent: false, auditId: audit.id });
    return;
  }
  res.json({ commandId, result, acknowledged: result === "simulated_ack", physicalCommandSent: false, barrierOpened: false, timeoutMs, auditId: audit.id, note });
});

router.get("/operations", async (req, res): Promise<void> => {
  if (req.auth?.role !== "support_noc") {
    res.status(403).json({ error: "Chỉ Support/NOC được xem lịch sử vận hành." });
    return;
  }
  const parsed = ListLocalCoreOperationsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { lotId, severity, range } = parsed.data;
  const allowedLotIds = req.auth.allowedLotIds;
  if (lotId !== undefined && !allowedLotIds.includes(lotId)) {
    res.status(403).json({ error: "Bãi được chọn nằm ngoài phạm vi tỉnh/thành được giao." });
    return;
  }
  if (!allowedLotIds.length) {
    res.status(403).json({ error: "Tài khoản chưa được giao tỉnh/thành để xem lịch sử vận hành." });
    return;
  }

  await detectStaleHeartbeatAlerts();
  const lotIds = lotId === undefined ? allowedLotIds : [lotId];
  const since = range === "all" ? null : new Date(Date.now() - ({
    "24h": 24,
    "7d": 24 * 7,
    "30d": 24 * 30,
  }[range] * 60 * 60 * 1000));
  const alertConditions = [
    inArray(alertsTable.lotId, lotIds),
    ...(severity ? [eq(alertsTable.severity, severity)] : []),
    ...(since ? [gte(alertsTable.createdAt, since)] : []),
  ];
  const receiptConditions = [
    inArray(localSyncReceiptsTable.lotId, lotIds),
    inArray(localSyncReceiptsTable.status, ["failed", "conflict"]),
    ...(since ? [gte(localSyncReceiptsTable.receivedAt, since)] : []),
  ];

  const [alerts, receipts] = await Promise.all([
    db.select({
      id: alertsTable.id,
      lotId: alertsTable.lotId,
      lotName: parkingLotsTable.name,
      city: parkingLotsTable.city,
      installationName: localInstallationsTable.name,
      deviceName: devicesTable.name,
      cameraName: camerasTable.name,
      eventType: alertsTable.alertType,
      severity: alertsTable.severity,
      message: alertsTable.message,
      status: alertsTable.status,
      firstSeenAt: alertsTable.createdAt,
      acknowledgedAt: alertsTable.acknowledgedAt,
      resolvedAt: alertsTable.resolvedAt,
    }).from(alertsTable)
      .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, alertsTable.lotId))
      .leftJoin(localInstallationsTable, eq(localInstallationsTable.id, alertsTable.localInstallationId))
      .leftJoin(devicesTable, eq(devicesTable.id, alertsTable.deviceId))
      .leftJoin(camerasTable, eq(camerasTable.id, alertsTable.cameraId))
      .where(and(...alertConditions))
      .orderBy(desc(alertsTable.createdAt), desc(alertsTable.id))
      .limit(500),
    db.select({
      eventId: localSyncReceiptsTable.eventId,
      lotId: localSyncReceiptsTable.lotId,
      lotName: parkingLotsTable.name,
      city: parkingLotsTable.city,
      installationName: localInstallationsTable.name,
      eventType: localSyncReceiptsTable.eventType,
      status: localSyncReceiptsTable.status,
      reason: localSyncReceiptsTable.reason,
      firstSeenAt: localSyncReceiptsTable.receivedAt,
    }).from(localSyncReceiptsTable)
      .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, localSyncReceiptsTable.lotId))
      .leftJoin(localInstallationsTable, eq(localInstallationsTable.lotId, localSyncReceiptsTable.lotId))
      .where(and(...receiptConditions))
      .orderBy(desc(localSyncReceiptsTable.receivedAt), desc(localSyncReceiptsTable.eventId))
      .limit(500),
  ]);

  const events = [
    ...alerts.map((event) => ({
      id: `alert-${event.id}`, lotId: event.lotId, lotName: event.lotName, city: event.city,
      nodeName: event.installationName ?? event.deviceName ?? event.cameraName ?? "Local Core",
      eventType: event.eventType, severity: event.severity, message: event.message, status: event.status,
      firstSeenAt: event.firstSeenAt, lastSeenAt: event.resolvedAt ?? event.acknowledgedAt ?? event.firstSeenAt,
    })),
    ...receipts.map((event) => ({
      id: `sync-${event.eventId}`, lotId: event.lotId, lotName: event.lotName, city: event.city,
      nodeName: event.installationName ?? "Local Core", eventType: event.eventType,
      severity: event.status === "failed" ? "high" as const : "medium" as const,
      message: event.reason ?? `Đồng bộ ${event.status}.`, status: event.status,
      firstSeenAt: event.firstSeenAt, lastSeenAt: event.firstSeenAt,
    })),
  ].sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime()).slice(0, 500);
  res.json(ListLocalCoreOperationsResponse.parse(events));
});

router.get("/version-policy/preview", async (req, res): Promise<void> => {
  const minimumSupportedVersion = typeof req.query.minimumSupportedVersion === "string"
    ? req.query.minimumSupportedVersion.trim()
    : "";
  if (!minimumSupportedVersion || compareLocalCoreVersions(minimumSupportedVersion, minimumSupportedVersion) === null) {
    res.status(400).json({ error: "Phiên bản cần theo định dạng số, ví dụ 1.2.3." });
    return;
  }
  const installations = (await loadInstallations({}))
    .filter((installation) => req.auth!.assignedInstallationIds.includes(installation.id));
  const flagged = installations.flatMap((installation) => {
    if (!installation.softwareVersion || !requiresLocalCoreUpgrade(installation.softwareVersion, minimumSupportedVersion)) return [];
    return [{
      id: installation.id,
      name: installation.name,
      partnerName: installation.partnerName,
      lotName: installation.lotName,
      softwareVersion: installation.softwareVersion,
    }];
  });
  res.json({
    minimumSupportedVersion,
    flaggedCount: flagged.length,
    installations: flagged,
  });
});

router.put("/version-policy", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được cấu hình phiên bản Local Core tối thiểu." });
    return;
  }
  const body = UpdateLocalCoreVersionPolicyBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const minimumSupportedVersion = body.data.minimumSupportedVersion.trim();
  if (!minimumSupportedVersion || compareLocalCoreVersions(minimumSupportedVersion, minimumSupportedVersion) === null) {
    res.status(400).json({ error: "Phiên bản cần theo định dạng số, ví dụ 1.2.3." });
    return;
  }
  try {
    const actor = await db.select({ name: usersTable.name })
      .from(usersTable)
      .where(eq(usersTable.id, req.auth.userId))
      .limit(1);
    const policy = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(804170220)`);
      const [current] = await tx.select({
        minimumSupportedVersion: localCoreVersionPolicyTable.minimumSupportedVersion,
      }).from(localCoreVersionPolicyTable)
        .where(eq(localCoreVersionPolicyTable.id, 1))
        .for("update")
        .limit(1);
      if (current?.minimumSupportedVersion === minimumSupportedVersion) {
        const [unchanged] = await tx.select({
          minimumSupportedVersion: localCoreVersionPolicyTable.minimumSupportedVersion,
          updatedAt: localCoreVersionPolicyTable.updatedAt,
        }).from(localCoreVersionPolicyTable)
          .where(eq(localCoreVersionPolicyTable.id, 1))
          .limit(1);
        return unchanged;
      }
      const changedAt = new Date();
      const [updated] = await tx.insert(localCoreVersionPolicyTable).values({
        id: 1,
        minimumSupportedVersion,
        updatedAt: changedAt,
      }).onConflictDoUpdate({
        target: localCoreVersionPolicyTable.id,
        set: { minimumSupportedVersion, updatedAt: changedAt },
      }).returning({
        minimumSupportedVersion: localCoreVersionPolicyTable.minimumSupportedVersion,
        updatedAt: localCoreVersionPolicyTable.updatedAt,
      });
      await tx.insert(localCoreVersionPolicyHistoryTable).values({
        previousMinimumVersion: current?.minimumSupportedVersion ?? null,
        newMinimumVersion: minimumSupportedVersion,
        changedAt,
        changedByUserId: req.auth!.userId,
        changedByName: actor[0]?.name ?? `Super Admin #${req.auth!.userId}`,
      });
      return updated;
    });
    res.json(GetLocalCoreVersionPolicyResponse.parse(policy));
  } catch (err) {
    logger.error({ err }, "Failed to update Local Core minimum-version policy");
    res.status(500).json({ error: "Không thể cập nhật chính sách phiên bản Local Core." });
  }
});

router.get("/installations", async (req, res): Promise<void> => {
  const query = ListLocalInstallationsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  await detectStaleHeartbeatAlerts();
  // Scope by role below; only Technical Admin is limited to the installations assigned to the account.
  const installations = await loadInstallations({});
  const scopedInstallations = installations.filter((installation) => {
    if (req.auth?.role === "super_admin") return true;
    if (req.auth?.role === "partner_admin") return installation.partnerId === req.auth.partnerId;
    if (req.auth?.role === "lot_admin" || req.auth?.role === "staff") {
      return installation.lotId === req.auth.parkingLotId && req.auth.allowedLotIds.includes(installation.lotId);
    }
    if (req.auth?.role === "technical_admin") {
      return req.auth.assignedInstallationIds.includes(installation.id);
    }
    if (req.auth?.role === "support_noc") {
      return req.auth.allowedLotIds.includes(installation.lotId);
    }
    return false;
  });
  const filtered = query.data.status
    ? scopedInstallations.filter((installation) => installation.status === query.data.status)
    : scopedInstallations;
  res.json(ListLocalInstallationsResponse.parse(filtered));
});

router.get("/site-admin/operations", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin") {
    res.status(403).json({ error: "Chỉ Site Admin được xem trạng thái Local Core của bãi." });
    return;
  }
  const lotId = req.auth.parkingLotId;
  if (!lotId || !req.auth.allowedLotIds.includes(lotId)) {
    res.status(403).json({ error: "Bãi chưa được phân quyền cho tài khoản này." });
    return;
  }

  const [installation] = await loadInstallations({ lotId });
  const demoInstallation = installation?.name.startsWith(DEV_DEMO_PREFIX) ?? false;
  const today = new Date().toISOString().slice(0, 10);
  const [offlinePolicyCounts] = installation?.offlineAccessMode === "cached_valid_passes"
    ? await db.select({ eligiblePassCount: count() }).from(ticketsTable).where(and(
      eq(ticketsTable.lotId, lotId),
      eq(ticketsTable.ticketType, "monthly"),
      eq(ticketsTable.membershipStatus, "active"),
      lte(ticketsTable.startsAt, today),
      gte(ticketsTable.expiresAt, today),
    ))
    : [{ eligiblePassCount: 0 }];
  const syncErrors = demoInstallation ? [] : await db.select({
    eventId: localSyncReceiptsTable.eventId,
    eventType: localSyncReceiptsTable.eventType,
    localSessionId: localSyncReceiptsTable.localSessionId,
    status: localSyncReceiptsTable.status,
    reason: localSyncReceiptsTable.reason,
    receivedAt: localSyncReceiptsTable.receivedAt,
  }).from(localSyncReceiptsTable)
    .where(and(
      eq(localSyncReceiptsTable.lotId, lotId),
      inArray(localSyncReceiptsTable.status, ["failed", "conflict"]),
      or(isNull(localSyncReceiptsTable.reason), notLike(localSyncReceiptsTable.reason, `${DEV_DEMO_PREFIX}%`)),
    ))
    .orderBy(desc(localSyncReceiptsTable.receivedAt), desc(localSyncReceiptsTable.eventId))
    .limit(50);

  const heartbeatAlerts = installation && !demoInstallation ? await db.select({
    id: alertsTable.id,
    status: alertsTable.status,
    message: alertsTable.message,
    createdAt: alertsTable.createdAt,
    resolvedAt: alertsTable.resolvedAt,
  }).from(alertsTable)
    .where(and(
      eq(alertsTable.lotId, lotId),
      eq(alertsTable.localInstallationId, installation.id),
      eq(alertsTable.alertType, HEARTBEAT_ALERT_TYPE),
    ))
    .orderBy(desc(alertsTable.createdAt), desc(alertsTable.id))
    .limit(30) : [];
  const transitionEvents = heartbeatAlerts.flatMap((alert) => [
    {
      id: `alert-${alert.id}-offline`,
      eventType: "offline" as const,
      occurredAt: alert.createdAt.toISOString(),
      status: alert.status,
      message: alert.message,
      relatedId: alert.id,
      relatedPath: `/lot/local/nodes?q=${installation?.id ?? ""}`,
    },
    ...(alert.status === "resolved" && alert.resolvedAt ? [{
      id: `alert-${alert.id}-recovered`,
      eventType: "recovered" as const,
      occurredAt: alert.resolvedAt.toISOString(),
      status: "resolved",
      message: `Local Core đã phục hồi: ${alert.message}`,
      relatedId: alert.id,
      relatedPath: `/lot/local/nodes?q=${installation?.id ?? ""}`,
    }] : []),
  ]).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

  res.setHeader("Cache-Control", "no-store");
  res.json(GetSiteLocalCoreOperationsResponse.parse({
    lotId,
    installation: installation ? {
      id: installation.id,
      name: installation.name,
      status: installation.status,
      softwareVersion: installation.softwareVersion,
      lastHeartbeatAt: installation.lastHeartbeatAt?.toISOString() ?? null,
      lastSyncAt: installation.lastSyncAt?.toISOString() ?? null,
      offlineAccessMode: installation.offlineAccessMode,
      errorCount: installation.errorCount,
      eligiblePassCount: Number(offlinePolicyCounts?.eligiblePassCount ?? 0),
    } : null,
    syncErrors: syncErrors.map((receipt) => ({
      ...receipt,
      receivedAt: receipt.receivedAt.toISOString(),
      relatedPath: `/lot/synchronization?q=${encodeURIComponent(receipt.eventId)}`,
    })),
    transitionEvents,
  }));
});

router.get("/installations/:id/sync-credential", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin" && req.auth?.role !== "technical_admin") {
    res.status(403).json({ error: "Không có quyền xem trạng thái credential đồng bộ." });
    return;
  }
  const installationId = Number(req.params.id);
  if (!Number.isSafeInteger(installationId) || installationId < 1) {
    res.status(400).json({ error: "Local Installation không hợp lệ." });
    return;
  }
  const [installation] = await db.select({ id: localInstallationsTable.id })
    .from(localInstallationsTable).where(eq(localInstallationsTable.id, installationId)).limit(1);
  if (!installation) {
    res.status(404).json({ error: "Không tìm thấy Local Installation." });
    return;
  }
  if (req.auth?.role === "technical_admin" && !req.auth.assignedInstallationIds.includes(installationId)) {
    res.status(404).json({ error: "Không tìm thấy Local Installation." });
    return;
  }
  const [credential] = await db.select({
    createdAt: localInstallationSyncCredentialsTable.createdAt,
    lastUsedAt: localInstallationSyncCredentialsTable.lastUsedAt,
  }).from(localInstallationSyncCredentialsTable)
    .where(and(
      eq(localInstallationSyncCredentialsTable.installationId, installationId),
      isNull(localInstallationSyncCredentialsTable.revokedAt),
    )).limit(1);
  res.setHeader("Cache-Control", "no-store");
  res.json({ active: Boolean(credential), createdAt: credential?.createdAt ?? null, lastUsedAt: credential?.lastUsedAt ?? null });
});

router.post("/installations/:id/sync-credential", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được cấp credential đồng bộ." });
    return;
  }
  const installationId = Number(req.params.id);
  if (!Number.isSafeInteger(installationId) || installationId < 1) {
    res.status(400).json({ error: "Local Installation không hợp lệ." });
    return;
  }
  const [installation] = await db.select({ id: localInstallationsTable.id })
    .from(localInstallationsTable).where(eq(localInstallationsTable.id, installationId)).limit(1);
  if (!installation) {
    res.status(404).json({ error: "Không tìm thấy Local Installation." });
    return;
  }
  const token = `parkos_local_${randomBytes(32).toString("base64url")}`;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await db.transaction(async (tx) => {
    await tx.select({ id: localInstallationsTable.id })
      .from(localInstallationsTable)
      .where(eq(localInstallationsTable.id, installationId))
      .for("update");
    const now = new Date();
    await tx.update(localInstallationSyncCredentialsTable).set({
      revokedAt: now,
      revokedByUserId: req.auth!.userId,
    }).where(and(
      eq(localInstallationSyncCredentialsTable.installationId, installationId),
      isNull(localInstallationSyncCredentialsTable.revokedAt),
    ));
    await tx.insert(localInstallationSyncCredentialsTable).values({
      installationId,
      tokenHash,
      createdByUserId: req.auth!.userId,
    });
  });
  res.setHeader("Cache-Control", "no-store");
  res.status(201).json({
    token,
    credentialStore: "Windows DPAPI CurrentUser",
    installerScript: "scripts/set-sync-credential.ps1",
    restartRequired: true,
    message: "Token chỉ hiển thị một lần. Credential cũ đã bị thu hồi.",
  });
});

router.post("/installations/:id/sync-credential/revoke", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được thu hồi credential đồng bộ." });
    return;
  }
  const installationId = Number(req.params.id);
  if (!Number.isSafeInteger(installationId) || installationId < 1) {
    res.status(400).json({ error: "Local Installation không hợp lệ." });
    return;
  }
  const now = new Date();
  const revoked = await db.update(localInstallationSyncCredentialsTable).set({
    revokedAt: now,
    revokedByUserId: req.auth.userId,
  }).where(and(
    eq(localInstallationSyncCredentialsTable.installationId, installationId),
    isNull(localInstallationSyncCredentialsTable.revokedAt),
  )).returning({ id: localInstallationSyncCredentialsTable.id });
  res.json({ revoked: revoked.length > 0 });
});

router.get("/installations/diagnostics", async (req, res): Promise<void> => {
  if (req.auth?.role !== "technical_admin") {
    res.status(403).json({ error: "Chỉ tài khoản kỹ thuật được xem chẩn đoán PC tại trạm." });
    return;
  }
  const installations = (await loadInstallations({}))
    .filter((installation) => req.auth!.assignedInstallationIds.includes(installation.id));
  const reports = installations.length
    ? await db.select({
      installationId: localCoreDiagnosticsTable.installationId,
      agentReportedAt: localCoreDiagnosticsTable.agentReportedAt,
      receivedAt: localCoreDiagnosticsTable.receivedAt,
      checks: localCoreDiagnosticsTable.checks,
    }).from(localCoreDiagnosticsTable)
      .where(inArray(localCoreDiagnosticsTable.installationId, installations.map(({ id }) => id)))
    : [];
  const rejections = installations.length
    ? await db.select({
      installationId: localCoreDiagnosticRejectionsTable.installationId,
      field: localCoreDiagnosticRejectionsTable.field,
      reason: localCoreDiagnosticRejectionsTable.reason,
      rejectedAt: localCoreDiagnosticRejectionsTable.rejectedAt,
    }).from(localCoreDiagnosticRejectionsTable)
      .where(inArray(localCoreDiagnosticRejectionsTable.installationId, installations.map(({ id }) => id)))
    : [];
  const reportByInstallation = new Map(reports.map((report) => [report.installationId, report]));
  const rejectionByInstallation = new Map(rejections.map((rejection) => [rejection.installationId, rejection]));
  const now = Date.now();
  res.setHeader("Cache-Control", "no-store");
  res.json(ListAssignedLocalInstallationDiagnosticsResponse.parse(installations.map((installation) => {
    const report = reportByInstallation.get(installation.id);
    const rejection = rejectionByInstallation.get(installation.id);
    const ageMs = report ? now - report.receivedAt.getTime() : Number.POSITIVE_INFINITY;
    return {
      installationId: installation.id,
      name: installation.name,
      lotName: installation.lotName,
      connectionStatus: !report ? "not_seen" : ageMs <= DIAGNOSTICS_DISCONNECTED_AFTER_MS ? "connected" : "disconnected",
      agentReportedAt: report?.agentReportedAt ?? null,
      receivedAt: report?.receivedAt ?? null,
      checks: report?.checks ?? null,
      diagnosticRejection: rejection
        ? { field: rejection.field, reason: rejection.reason, rejectedAt: rejection.rejectedAt }
        : null,
    };
  })));
});

router.get("/installations/:id", async (req, res): Promise<void> => {
  const params = GetLocalInstallationParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [detail] = await loadInstallations({ id: params.data.id });
  if (!detail || (
    req.auth?.role !== "super_admin" &&
    (req.auth?.role === "partner_admin" ? detail.partnerId !== req.auth.partnerId :
      req.auth?.role === "lot_admin" || req.auth?.role === "staff" ?
        detail.lotId !== req.auth.parkingLotId || !req.auth.allowedLotIds.includes(detail.lotId) :
        req.auth?.role === "technical_admin" ? !req.auth.assignedInstallationIds.includes(detail.id) :
          req.auth?.role === "support_noc" ? !req.auth.allowedLotIds.includes(detail.lotId) : true)
  )) {
    res.status(404).json({ error: "Không tìm thấy Local Installation." });
    return;
  }
  const [events, heartbeatEvents, alertEvents, versionHistory] = await Promise.all([
    db.select({
      eventId: localSyncReceiptsTable.eventId,
      eventType: localSyncReceiptsTable.eventType,
      localSessionId: localSyncReceiptsTable.localSessionId,
      status: localSyncReceiptsTable.status,
      reason: localSyncReceiptsTable.reason,
      receivedAt: localSyncReceiptsTable.receivedAt,
    }).from(localSyncReceiptsTable)
      .where(eq(localSyncReceiptsTable.lotId, detail.lotId))
      .orderBy(desc(localSyncReceiptsTable.receivedAt))
      .limit(100),
    db.select({
      id: localCoreHeartbeatHistoryTable.id,
      eventType: localCoreHeartbeatHistoryTable.eventType,
      severity: localCoreHeartbeatHistoryTable.severity,
      message: localCoreHeartbeatHistoryTable.message,
      status: localCoreHeartbeatHistoryTable.status,
      occurredAt: localCoreHeartbeatHistoryTable.occurredAt,
    }).from(localCoreHeartbeatHistoryTable)
      .where(eq(localCoreHeartbeatHistoryTable.installationId, detail.id))
      .orderBy(desc(localCoreHeartbeatHistoryTable.occurredAt), desc(localCoreHeartbeatHistoryTable.id))
      .limit(100),
    db.select({
      id: alertsTable.id,
      alertType: alertsTable.alertType,
      severity: alertsTable.severity,
      message: alertsTable.message,
      status: alertsTable.status,
      createdAt: alertsTable.createdAt,
    }).from(alertsTable)
      .where(eq(alertsTable.localInstallationId, detail.id))
      .orderBy(desc(alertsTable.createdAt), desc(alertsTable.id))
      .limit(100),
    db.select({
    id: localCoreVersionHistoryTable.id,
    oldVersion: localCoreVersionHistoryTable.oldVersion,
    newVersion: localCoreVersionHistoryTable.newVersion,
    reportedAt: localCoreVersionHistoryTable.reportedAt,
    }).from(localCoreVersionHistoryTable)
      .where(eq(localCoreVersionHistoryTable.installationId, detail.id))
      .orderBy(desc(localCoreVersionHistoryTable.reportedAt), desc(localCoreVersionHistoryTable.id))
      .limit(100),
  ]);
  const timelineEvents = [
    ...heartbeatEvents.map((event) => ({
      id: `heartbeat-${event.id}`,
      eventType: event.eventType,
      severity: event.severity,
      message: event.message,
      status: event.status,
      occurredAt: event.occurredAt,
    })),
    ...alertEvents.map((event) => ({
      id: `alert-${event.id}`,
      eventType: event.alertType,
      severity: event.severity,
      message: event.message,
      status: event.status,
      occurredAt: event.createdAt,
    })),
    ...events.map((event) => ({
      id: `sync-${event.eventId}`,
      eventType: `sync_${event.eventType}`,
      severity: event.status === "failed" ? "high" as const : event.status === "conflict" ? "medium" as const : "low" as const,
      message: event.reason ?? `Đồng bộ ${event.status}.`,
      status: event.status,
      occurredAt: event.receivedAt,
    })),
    ...versionHistory.map((event) => ({
      id: `version-${event.id}`,
      eventType: "software_version_changed",
      severity: "low" as const,
      message: `Phiên bản Local Core thay đổi từ ${event.oldVersion ?? "chưa xác định"} sang ${event.newVersion}.`,
      status: "reported",
      occurredAt: event.reportedAt,
    })),
  ].sort((left, right) =>
    right.occurredAt.getTime() - left.occurredAt.getTime() ||
    (timelineKey(left.id) < timelineKey(right.id) ? 1 : timelineKey(left.id) > timelineKey(right.id) ? -1 : 0),
  ).slice(0, 100);

async function canAccessProjectInstallation(req: Express.Request, installationId: number) {
  if (req.auth?.role === "super_admin") return true;
  return req.auth?.role === "technical_admin" && req.auth.assignedInstallationIds.includes(installationId);
}
  res.json(GetLocalInstallationResponse.parse({
    ...detail,
    recentEvents: events,
    versionHistory,
    timelineEvents,
    timelineNextCursor: timelineEvents.length
      ? encodeTimelineCursor(detail.id, timelineEvents[timelineEvents.length - 1])
      : null,
  }));
});

router.get("/installations/:installationId/diagnostics/history", async (req, res): Promise<void> => {
  if (req.auth?.role !== "technical_admin") {
    res.status(403).json({ error: "Chỉ tài khoản kỹ thuật được xem lịch sử chẩn đoán." });
    return;
  }
  const params = ListLocalInstallationDiagnosticHistoryParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Tham số tra cứu lịch sử chẩn đoán không hợp lệ." });
    return;
  }
  const installationId = params.data.installationId;
  if (!req.auth.assignedInstallationIds.includes(installationId)) {
    res.status(404).json({ error: "Không tìm thấy Local Installation được giao." });
    return;
  }

  const history = await db.select({
    id: localCoreDiagnosticHistoryTable.id,
    agentReportedAt: localCoreDiagnosticHistoryTable.agentReportedAt,
    receivedAt: localCoreDiagnosticHistoryTable.receivedAt,
    checks: localCoreDiagnosticHistoryTable.checks,
  }).from(localCoreDiagnosticHistoryTable)
    .where(eq(localCoreDiagnosticHistoryTable.installationId, installationId))
    .orderBy(desc(localCoreDiagnosticHistoryTable.receivedAt), desc(localCoreDiagnosticHistoryTable.id))
    .limit(20);

  res.setHeader("Cache-Control", "no-store");
  res.json(ListLocalInstallationDiagnosticHistoryResponse.parse(history.map((record) => ({
    ...record,
    checks: sanitizeDiagnosticHistoryClockReason(record.checks),
  }))));
});

async function listInstallationTimelinePage(req: Request, res: Response, cursorValue: unknown): Promise<void> {
  const params = GetLocalInstallationParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Tham số trang sự kiện không hợp lệ." });
    return;
  }
  const [installation] = await loadInstallations({ id: params.data.id });
  if (!installation || (
    req.auth?.role !== "super_admin" &&
    (req.auth?.role === "partner_admin" ? installation.partnerId !== req.auth.partnerId :
      req.auth?.role === "lot_admin" || req.auth?.role === "staff" ?
        installation.lotId !== req.auth.parkingLotId || !req.auth.allowedLotIds.includes(installation.lotId) :
        req.auth?.role === "technical_admin" ? !req.auth.assignedInstallationIds.includes(installation.id) :
          req.auth?.role === "support_noc" ? !req.auth.allowedLotIds.includes(installation.lotId) : true)
  )) {
    res.status(404).json({ error: "Không tìm thấy Local Installation." });
    return;
  }
  const cursor = parseTimelineCursor(cursorValue, installation.id);
  if (cursor === false) {
    res.status(400).json({ error: "Con trỏ lịch sử không hợp lệ hoặc thuộc cài đặt khác." });
    return;
  }
  const limit = TIMELINE_PAGE_DEFAULT;
  const cursorAt = cursor ? new Date(cursor.occurredAt) : null;
  const before = (timestamp: any, key: ReturnType<typeof sql>) =>
    cursorAt ? or(lt(timestamp, cursorAt), and(eq(timestamp, cursorAt), sql`${key} < ${cursor!.key}`)) : undefined;
  const heartbeatKey = sql`'heartbeat-' || lpad(${localCoreHeartbeatHistoryTable.id}::text, 20, '0')`;
  const alertKey = sql`'alert-' || lpad(${alertsTable.id}::text, 20, '0')`;
  const versionKey = sql`'version-' || lpad(${localCoreVersionHistoryTable.id}::text, 20, '0')`;
  const syncKey = sql`'sync-' || ${localSyncReceiptsTable.eventId}`;
  const [heartbeats, alerts, versions, syncReceipts] = await Promise.all([
    db.select({ id: localCoreHeartbeatHistoryTable.id, eventType: localCoreHeartbeatHistoryTable.eventType, severity: localCoreHeartbeatHistoryTable.severity, message: localCoreHeartbeatHistoryTable.message, status: localCoreHeartbeatHistoryTable.status, occurredAt: localCoreHeartbeatHistoryTable.occurredAt })
      .from(localCoreHeartbeatHistoryTable).where(and(eq(localCoreHeartbeatHistoryTable.installationId, installation.id), before(localCoreHeartbeatHistoryTable.occurredAt, heartbeatKey))).orderBy(desc(localCoreHeartbeatHistoryTable.occurredAt), desc(localCoreHeartbeatHistoryTable.id)).limit(limit + 1),
    db.select({ id: alertsTable.id, eventType: alertsTable.alertType, severity: alertsTable.severity, message: alertsTable.message, status: alertsTable.status, occurredAt: alertsTable.createdAt })
      .from(alertsTable).where(and(eq(alertsTable.localInstallationId, installation.id), before(alertsTable.createdAt, alertKey))).orderBy(desc(alertsTable.createdAt), desc(alertsTable.id)).limit(limit + 1),
    db.select({ id: localCoreVersionHistoryTable.id, oldVersion: localCoreVersionHistoryTable.oldVersion, newVersion: localCoreVersionHistoryTable.newVersion, occurredAt: localCoreVersionHistoryTable.reportedAt })
      .from(localCoreVersionHistoryTable).where(and(eq(localCoreVersionHistoryTable.installationId, installation.id), before(localCoreVersionHistoryTable.reportedAt, versionKey))).orderBy(desc(localCoreVersionHistoryTable.reportedAt), desc(localCoreVersionHistoryTable.id)).limit(limit + 1),
    db.select({ id: localSyncReceiptsTable.eventId, eventType: localSyncReceiptsTable.eventType, status: localSyncReceiptsTable.status, reason: localSyncReceiptsTable.reason, occurredAt: localSyncReceiptsTable.receivedAt })
      .from(localSyncReceiptsTable).where(and(eq(localSyncReceiptsTable.lotId, installation.lotId), before(localSyncReceiptsTable.receivedAt, syncKey))).orderBy(desc(localSyncReceiptsTable.receivedAt), desc(localSyncReceiptsTable.eventId)).limit(limit + 1),
  ]);
  const events = [
    ...heartbeats.map((event) => ({ id: `heartbeat-${event.id}`, eventType: event.eventType, severity: event.severity, message: event.message, status: event.status, occurredAt: event.occurredAt, key: timelineKey(`heartbeat-${event.id}`) })),
    ...alerts.map((event) => ({ id: `alert-${event.id}`, eventType: event.eventType, severity: event.severity, message: event.message, status: event.status, occurredAt: event.occurredAt, key: timelineKey(`alert-${event.id}`) })),
    ...versions.map((event) => ({ id: `version-${event.id}`, eventType: "software_version_changed", severity: "low" as const, message: `Phiên bản Local Core thay đổi từ ${event.oldVersion ?? "chưa xác định"} sang ${event.newVersion}.`, status: "reported", occurredAt: event.occurredAt, key: timelineKey(`version-${event.id}`) })),
    ...syncReceipts.map((event) => ({ id: `sync-${event.id}`, eventType: `sync_${event.eventType}`, severity: event.status === "failed" ? "high" as const : event.status === "conflict" ? "medium" as const : "low" as const, message: event.reason ?? `Đồng bộ ${event.status}.`, status: event.status, occurredAt: event.occurredAt, key: `sync-${event.id}` })),
  ].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime() || (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
  const hasMore = events.length > limit;
  const page = events.slice(0, limit);
  const last = page[page.length - 1];
  res.json(ListLatestLocalInstallationEventsResponse.parse({
    items: page.map(({ key: _key, ...event }) => event),
    hasMore,
    nextCursor: hasMore && last ? encodeTimelineCursor(installation.id, last) : null,
  }));
}

router.get("/installations/:id/events", (req, res): void => {
  void listInstallationTimelinePage(req, res, undefined);
});
router.get("/installations/:id/events/:cursor", (req, res): void => {
  void listInstallationTimelinePage(req, res, req.params.cursor);
});

router.put("/installations/:id/offline-access-policy", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  const mode = req.body?.offlineAccessMode;
  if (!Number.isSafeInteger(id) || id < 1 || !["deny_all", "cached_valid_passes"].includes(mode)) {
    res.status(400).json({ error: "Chính sách offline không hợp lệ." });
    return;
  }
  const [installation] = await db.select({
    id: localInstallationsTable.id,
    lotId: localInstallationsTable.lotId,
    offlineAccessMode: localInstallationsTable.offlineAccessMode,
  }).from(localInstallationsTable).where(eq(localInstallationsTable.id, id)).limit(1);
  if (!installation || (req.auth?.role !== "super_admin" &&
      (req.auth?.role === "technical_admin" ? !req.auth.assignedInstallationIds.includes(id) :
        !req.auth?.allowedLotIds.includes(installation.lotId)))) {
    res.status(403).json({ error: "Local Installation nằm ngoài phạm vi được phân công." });
    return;
  }
  const [updated] = await db.update(localInstallationsTable).set({ offlineAccessMode: mode, lastSyncAt: new Date() })
    .where(eq(localInstallationsTable.id, id)).returning({ id: localInstallationsTable.id, offlineAccessMode: localInstallationsTable.offlineAccessMode });
  res.json(updated);
});

router.get("/installations/:id/access-rules", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  const [installation] = await db.select({
    id: localInstallationsTable.id,
    lotId: localInstallationsTable.lotId,
    offlineAccessMode: localInstallationsTable.offlineAccessMode,
  }).from(localInstallationsTable).where(eq(localInstallationsTable.id, id)).limit(1);
  if (!installation || (req.auth?.role !== "super_admin" && !req.auth?.assignedInstallationIds.includes(id))) {
    res.status(403).json({ error: "Local Installation nằm ngoài phạm vi được phân công." });
    return;
  }
  const passes = await db.select({
    id: ticketsTable.id, cardNumber: ticketsTable.cardNumber, rfid: ticketsTable.rfid,
    startsAt: ticketsTable.startsAt, expiresAt: ticketsTable.expiresAt,
  }).from(ticketsTable).where(and(
    eq(ticketsTable.lotId, installation.lotId),
    eq(ticketsTable.ticketType, "monthly"),
    eq(ticketsTable.membershipStatus, "active"),
  ));
  const today = new Date().toISOString().slice(0, 10);
  const current = passes.filter((pass) => pass.startsAt && pass.expiresAt && pass.startsAt <= today && pass.expiresAt >= today);
  // Card & Access Management: a registered card that is locked, lost, damaged, returned, replaced or destroyed
  // never reaches the site cache, and cards issued for the pass in the card module are added (TQ-65, TQ-91).
  const blockingCard = await blockedPassCards(db, current);
  const issued = current.length ? await db.select({ ticketId: parkingEntitlementsTable.ticketId, fingerprint: cardsTable.uidFingerprint })
    .from(entitlementCardsTable)
    .innerJoin(parkingEntitlementsTable, eq(parkingEntitlementsTable.id, entitlementCardsTable.entitlementId))
    .innerJoin(cardsTable, eq(cardsTable.id, entitlementCardsTable.cardId))
    .where(and(
      eq(entitlementCardsTable.status, "ACTIVE"), eq(cardsTable.status, "ACTIVE"),
      inArray(parkingEntitlementsTable.status, ["ACTIVE", "PENDING"]),
      inArray(parkingEntitlementsTable.ticketId, current.map((pass) => pass.id)),
    )) : [];
  const rules = current.map((pass) => ({
    passId: pass.id,
    credentialFingerprints: [...new Set([
      ...(blockingCard(pass) ? [] : [pass.cardNumber, pass.rfid].filter((value): value is string => Boolean(value))
        .map((value) => createHash("sha256").update(value.trim().toUpperCase()).digest("hex"))),
      ...issued.filter((row) => row.ticketId === pass.id).map((row) => row.fingerprint),
    ])],
    startsAt: pass.startsAt!, expiresAt: pass.expiresAt!,
  }));
  localCoreStore.cacheAccessRules({ lotId: installation.lotId, rules });
  res.setHeader("Cache-Control", "no-store");
  res.json({ offlineAccessMode: installation.offlineAccessMode, rules });
});

/**
 * Card & Access Management, edge synchronisation (TQ-90..92).
 * A site's Local Core pulls its own versioned credential snapshot. Only fingerprints leave the cloud,
 * the answer is scoped to the lot of the installation credential, and every delivery restarts the
 * bounded offline window (valid_until). Revoked credentials travel in the same package.
 */
router.get("/sync/card-snapshot", async (req, res): Promise<void> => {
  const lotId = Number(req.query.lotId);
  if (!Number.isSafeInteger(lotId) || lotId < 1) {
    res.status(400).json({ error: "Thiếu mã bãi xe (lotId)." });
    return;
  }
  const installationId = await authorizeLocalInstallationSync(req, res, lotId);
  if (installationId === undefined) return;
  const knownVersion = Number(req.query.knownVersion);
  const knownHash = typeof req.query.knownHash === "string" ? req.query.knownHash.toLowerCase() : null;
  const result = await generateSyncJob(lotId, { installationId });
  if (!result) {
    res.status(404).json({ error: "Không tìm thấy bãi xe." });
    return;
  }
  const now = new Date();
  const validUntil = new Date(now.getTime() + Math.max(1, result.snapshot.policy.offlineGraceHours) * 3_600_000);
  const [job] = await db.update(cardSyncJobsTable).set({
    status: result.job.status === "ACKNOWLEDGED" ? "ACKNOWLEDGED" : "DELIVERED",
    deliveredAt: now, validUntil, installationId: installationId ?? result.job.installationId,
  }).where(eq(cardSyncJobsTable.id, result.job.id)).returning();
  if (installationId !== null) {
    await db.update(localInstallationsTable).set({ lastSyncAt: now }).where(eq(localInstallationsTable.id, installationId));
  }
  res.setHeader("Cache-Control", "no-store");
  const head = {
    siteId: lotId, version: job.version, hash: job.snapshotHash, generatedAt: job.generatedAt, validUntil: job.validUntil,
    serverTime: now, acknowledged: job.status === "ACKNOWLEDGED", policy: result.snapshot.policy,
    credentialCount: result.snapshot.credentials.length, revokedCount: result.snapshot.revoked.length,
  };
  // The site already holds this exact package: only the offline window is extended.
  if (knownVersion === job.version && knownHash === job.snapshotHash) {
    res.json({ ...head, unchanged: true });
    return;
  }
  res.json({ ...head, unchanged: false, credentials: result.snapshot.credentials, revoked: result.snapshot.revoked });
});

router.post("/sync/card-snapshot/ack", async (req, res): Promise<void> => {
  const { lotId, version, hash, applied, detail } = (req.body ?? {}) as Record<string, unknown>;
  if (typeof lotId !== "number" || !Number.isSafeInteger(lotId) || lotId < 1 ||
      typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 ||
      typeof hash !== "string" || !/^[a-f0-9]{64}$/i.test(hash) ||
      (applied !== undefined && typeof applied !== "boolean") ||
      (detail !== undefined && (typeof detail !== "string" || detail.length > 500))) {
    res.status(400).json({ error: "Xác nhận gói đồng bộ thẻ không hợp lệ." });
    return;
  }
  const installationId = await authorizeLocalInstallationSync(req, res, lotId);
  if (installationId === undefined) return;
  const [job] = await db.select().from(cardSyncJobsTable)
    .where(and(eq(cardSyncJobsTable.lotId, lotId), eq(cardSyncJobsTable.version, version))).limit(1);
  if (!job) {
    res.status(404).json({ error: "Không tìm thấy phiên bản gói đồng bộ này." });
    return;
  }
  const [latest] = await db.select({ version: cardSyncJobsTable.version }).from(cardSyncJobsTable)
    .where(eq(cardSyncJobsTable.lotId, lotId)).orderBy(desc(cardSyncJobsTable.version)).limit(1);
  const now = new Date();
  const note = typeof detail === "string" && detail.trim() ? detail.trim().slice(0, 300) : null;
  if (job.snapshotHash !== hash.toLowerCase() || applied === false) {
    // The site could not apply the package: the next pull builds a fresh version.
    if (job.status !== "SUPERSEDED") {
      await db.update(cardSyncJobsTable).set({
        status: "FAILED", ackDetail: note ?? (applied === false ? "Local Core báo không áp dụng được gói." : "Mã băm không khớp gói đã phát."),
      }).where(eq(cardSyncJobsTable.id, job.id));
    }
    res.status(applied === false ? 200 : 409).json({
      acknowledged: false, siteId: lotId, version, latestVersion: latest?.version ?? version,
      ...(applied === false ? {} : { error: "Mã băm không khớp gói đồng bộ đã phát." }),
    });
    return;
  }
  if (job.status === "SUPERSEDED") {
    // An older package was applied after a newer one was generated: keep the trace, ask the site to pull again.
    await db.update(cardSyncJobsTable).set({ acknowledgedAt: now, ackDetail: note ?? "Đã áp dụng sau khi có phiên bản mới hơn." })
      .where(eq(cardSyncJobsTable.id, job.id));
    res.json({ acknowledged: false, superseded: true, siteId: lotId, version, latestVersion: latest?.version ?? version });
    return;
  }
  await db.update(cardSyncJobsTable).set({
    status: "ACKNOWLEDGED", acknowledgedAt: now, ackDetail: note, installationId: installationId ?? job.installationId,
  }).where(eq(cardSyncJobsTable.id, job.id));
  if (installationId !== null) {
    await db.update(localInstallationsTable).set({ lastSyncAt: now }).where(eq(localInstallationsTable.id, installationId));
  }
  res.json({ acknowledged: true, siteId: lotId, version, latestVersion: latest?.version ?? version, acknowledgedAt: now });
});

router.post("/sync/heartbeat", async (req, res): Promise<void> => {
  const body = ReportLocalCoreHeartbeatBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const authenticatedInstallationId = await authorizeLocalInstallationSync(req, res, body.data.lotId);
  if (authenticatedInstallationId === undefined) return;
  const input = body.data;
  const observedAt = new Date();
  const reportedVersion = input.softwareVersion?.trim().slice(0, 100) || undefined;
  const serviceStartedAtValue = input.serviceStartedAt ?? null;
  const serviceStartedAt = serviceStartedAtValue && Number.isFinite(serviceStartedAtValue.getTime())
    ? serviceStartedAtValue
    : null;
  const installation = await db.transaction(async (tx) => {
    const [candidate] = await tx.select({
      id: localInstallationsTable.id,
      lotId: localInstallationsTable.lotId,
      name: localInstallationsTable.name,
      partnerId: parkingLotsTable.partnerId,
      partnerName: partnersTable.companyName,
      lotName: parkingLotsTable.name,
    })
      .from(localInstallationsTable)
      .innerJoin(parkingLotsTable, eq(localInstallationsTable.lotId, parkingLotsTable.id))
      .innerJoin(partnersTable, eq(parkingLotsTable.partnerId, partnersTable.id))
      .where(authenticatedInstallationId === null
        ? eq(localInstallationsTable.lotId, input.lotId)
        : and(eq(localInstallationsTable.id, authenticatedInstallationId), eq(localInstallationsTable.lotId, input.lotId)))
      .limit(1);
    if (!candidate) return null;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${candidate.id})`);
    const [current] = await tx.select({
      softwareVersion: localInstallationsTable.softwareVersion,
    }).from(localInstallationsTable)
      .where(eq(localInstallationsTable.id, candidate.id))
      .for("update");
    if (!current) return null;
    const [previousService] = serviceStartedAt
      ? await tx.select({
        serviceStartedAt: localCoreHeartbeatHistoryTable.serviceStartedAt,
      }).from(localCoreHeartbeatHistoryTable)
        .where(and(
          eq(localCoreHeartbeatHistoryTable.installationId, candidate.id),
          isNotNull(localCoreHeartbeatHistoryTable.serviceStartedAt),
        ))
        .orderBy(
          desc(localCoreHeartbeatHistoryTable.serviceStartedAt),
          desc(localCoreHeartbeatHistoryTable.occurredAt),
          desc(localCoreHeartbeatHistoryTable.id),
        )
        .limit(1)
      : [];
    const isNewerServiceStart = serviceStartedAt && (
      !previousService?.serviceStartedAt ||
      serviceStartedAt.getTime() > previousService.serviceStartedAt.getTime()
    );
    if (isNewerServiceStart) {
      const restarted = previousService?.serviceStartedAt !== null && previousService?.serviceStartedAt !== undefined;
      await tx.insert(localCoreHeartbeatHistoryTable).values({
        installationId: candidate.id,
        eventType: restarted ? "service_restart" : "service_started",
        severity: restarted ? "medium" : "low",
        status: "observed",
        message: restarted ? "Phát hiện Local Core khởi động lại." : "Đã ghi nhận tiến trình Local Core bắt đầu hoạt động.",
        serviceStartedAt,
        occurredAt: observedAt,
      });
    }
    await tx.insert(localCoreHeartbeatHistoryTable).values({
      installationId: candidate.id,
      eventType: "heartbeat",
      severity: "low",
      status: "received",
      message: "Đã nhận heartbeat từ Local Core.",
      serviceStartedAt,
      occurredAt: observedAt,
    });
    if (reportedVersion && current.softwareVersion !== reportedVersion) {
      await tx.insert(localCoreVersionHistoryTable).values({
        installationId: candidate.id,
        oldVersion: current.softwareVersion,
        newVersion: reportedVersion,
        reportedAt: observedAt,
      });
    }
    const [found] = await tx.update(localInstallationsTable)
      .set({
        lastHeartbeatAt: observedAt,
        ...(candidate.name.startsWith(DEV_DEMO_PREFIX) ? { name: candidate.name.replace(/^\[DEV DEMO\]\s*(?:\([^)]*\)\s*)?/, "") } : {}),
        ...(reportedVersion ? { softwareVersion: reportedVersion } : {}),
      })
      .where(eq(localInstallationsTable.id, candidate.id))
      .returning({ id: localInstallationsTable.id, lotId: localInstallationsTable.lotId });
    if (!found) return null;
    await tx.update(alertsTable)
      .set({ status: "resolved", resolvedAt: observedAt })
      .where(and(
        eq(alertsTable.localInstallationId, found.id),
        eq(alertsTable.alertType, HEARTBEAT_ALERT_TYPE),
        inArray(alertsTable.status, ["open", "acknowledged"]),
      ));
    const [versionPolicy] = await tx.select({
      minimumSupportedVersion: localCoreVersionPolicyTable.minimumSupportedVersion,
    }).from(localCoreVersionPolicyTable)
      .where(eq(localCoreVersionPolicyTable.id, 1))
      .limit(1);
    await syncUnsupportedVersionAlert(
      tx,
      candidate,
      reportedVersion ?? current.softwareVersion,
      versionPolicy?.minimumSupportedVersion ?? null,
      observedAt,
    );
    return found;
  });
  if (!installation) {
    res.status(404).json({ error: "Không tìm thấy Local Installation cho bãi xe này." });
    return;
  }
  res.json(ReportLocalCoreHeartbeatResponse.parse({ lotId: installation.lotId, observedAt }));
});

router.post("/sync/diagnostics", async (req, res): Promise<void> => {
  let authenticatedInstallationId: number | null = null;
  const safeDiagnosticSegments = new Set([
    "lotId", "agentReportedAt", "checks", "dns", "clock", "resources", "adapters",
    "status", "checkedAt", "durationMs", "offsetMs", "cpuPercent", "memoryPercent",
    "diskUsedPercent", "items", "name", "state", "unavailableReason",
  ]);
  const safeFieldPath = (path: unknown[]) => {
    const safe: string[] = [];
    for (const part of path) {
      if (typeof part === "number" && Number.isInteger(part) && part >= 0 && safe.at(-1) === "items") {
        safe.push(`[${part}]`);
      } else if (typeof part === "string" && safeDiagnosticSegments.has(part)) {
        safe.push(part);
      } else {
        break;
      }
    }
    return safe.length ? safe.join(".").replace(".[", "[") : "report";
  };
  const issueReason = (code: string) => ({
    invalid_type: "has the wrong data type",
    invalid_value: "must use a supported value",
    invalid_format: "has an invalid format",
    too_small: "is below the allowed minimum",
    too_big: "exceeds the allowed maximum",
    unrecognized_keys: "contains unsupported fields",
    invalid_union: "does not match an allowed format",
  }[code] ?? "is invalid");
  const reject = async (field: string, reason: string): Promise<void> => {
    const payload = req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? req.body as Record<string, unknown>
      : undefined;
    const lotId = payload?.lotId;
    if (typeof lotId === "number" && Number.isSafeInteger(lotId) && lotId > 0) {
      const [installation] = await db.select({ id: localInstallationsTable.id })
        .from(localInstallationsTable)
        .where(authenticatedInstallationId === null
          ? eq(localInstallationsTable.lotId, lotId)
          : and(eq(localInstallationsTable.id, authenticatedInstallationId), eq(localInstallationsTable.lotId, lotId)))
        .limit(1);
      if (installation) {
        const rejectedAt = new Date();
        await db.insert(localCoreDiagnosticRejectionsTable).values({
          installationId: installation.id,
          field,
          reason,
          rejectedAt,
        }).onConflictDoUpdate({
          target: localCoreDiagnosticRejectionsTable.installationId,
          set: { field, reason, rejectedAt },
        });
      }
    }
    res.status(400).json({ error: "Invalid diagnostic payload.", details: [{ field, reason }] });
  };
  const flattenIssues = (issues: unknown[], inheritedPath: unknown[] = []): Array<{ path: unknown[]; code: string }> => {
    const flattened: Array<{ path: unknown[]; code: string }> = [];
    for (const entry of issues) {
      if (!entry || typeof entry !== "object") continue;
      const issue = entry as { path?: unknown[]; code?: string; errors?: unknown[][] };
      const issuePath = Array.isArray(issue.path) ? issue.path : [];
      if (issue.code === "invalid_union" && Array.isArray(issue.errors)) {
        const hasInheritedPath = inheritedPath.every((part, index) => issuePath[index] === part);
        const unionPath = hasInheritedPath ? issuePath : [...inheritedPath, ...issuePath];
        flattened.push(...flattenIssues(issue.errors.flat(), unionPath));
      } else {
        const hasInheritedPath = inheritedPath.every((part, index) => issuePath[index] === part);
        flattened.push({ path: hasInheritedPath ? issuePath : [...inheritedPath, ...issuePath], code: issue.code ?? "invalid" });
      }
    }
    return flattened;
  };
  const rawLotId = req.body && typeof req.body === "object" && !Array.isArray(req.body)
    ? (req.body as Record<string, unknown>).lotId
    : undefined;
  const authResult = await authorizeLocalInstallationSync(
    req,
    res,
    typeof rawLotId === "number" && Number.isSafeInteger(rawLotId) && rawLotId > 0 ? rawLotId : undefined,
  );
  if (res.headersSent) return;
  authenticatedInstallationId = authResult ?? null;
  const rawClock = req.body && typeof req.body === "object" && !Array.isArray(req.body) &&
    (req.body as Record<string, unknown>).checks && typeof (req.body as Record<string, unknown>).checks === "object"
    ? ((req.body as Record<string, unknown>).checks as Record<string, unknown>).clock
    : undefined;
  if (rawClock && typeof rawClock === "object" && !Array.isArray(rawClock)) {
    const checkedAt = (rawClock as Record<string, unknown>).checkedAt;
    if (typeof checkedAt === "string" && Number.isNaN(Date.parse(checkedAt))) {
      await reject("checks.clock.checkedAt", "has an invalid format");
      return;
    }
  }
  const body = ReportLocalCoreDiagnosticsBody.safeParse(req.body);
  if (!body.success) {
    const issues = flattenIssues(body.error.issues);
    const deepestPathLength = Math.max(0, ...issues.map((candidate) => candidate.path.length));
    const issue = [...issues].reverse().find((candidate) => candidate.path.length === deepestPathLength);
    await reject(issue ? safeFieldPath(issue.path) : "report", issue ? issueReason(issue.code) : "is invalid");
    return;
  }
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  const hasOnlyKeys = (value: unknown, allowed: readonly string[]) =>
    !isRecord(value) || Object.keys(value).every((key) => allowed.includes(key));
  const rawPayload: unknown = req.body;
  const rawChecks = isRecord(rawPayload) ? rawPayload.checks : undefined;
  const checkNames = ["dns", "clock", "resources", "adapters"] as const;
  const checkFields = [
    "status", "checkedAt", "durationMs", "offsetMs", "cpuPercent",
    "memoryPercent", "diskUsedPercent", "items",
  ] as const;
  const checkFieldsWithReason = [...checkFields, "unavailableReason"] as const;
  let unsupportedField: string | undefined;
  if (!hasOnlyKeys(rawPayload, ["lotId", "agentReportedAt", "checks"])) unsupportedField = "report";
  else if (!hasOnlyKeys(rawChecks, checkNames)) unsupportedField = "checks";
  else if (isRecord(rawChecks)) {
    for (const checkName of checkNames) {
      const check = rawChecks[checkName];
      const fields = checkName === "clock" ? checkFieldsWithReason : checkFields;
      if (!hasOnlyKeys(check, fields)) {
        unsupportedField = `checks.${checkName}`;
        break;
      }
      if (isRecord(check) && Array.isArray(check.items)) {
        const invalidItemIndex = check.items.findIndex((item) => !hasOnlyKeys(item, ["name", "state"]));
        if (invalidItemIndex !== -1) {
          unsupportedField = `checks.${checkName}.items[${invalidItemIndex}]`;
          break;
        }
      }
    }
  }
  if (unsupportedField) {
    await reject(unsupportedField, "contains unsupported fields");
    return;
  }
  const hasUnavailableReason = (check: unknown) =>
    check !== null &&
    typeof check === "object" &&
    Object.prototype.hasOwnProperty.call(check, "unavailableReason");
  if (
    rawChecks !== null &&
    typeof rawChecks === "object" &&
    !Array.isArray(rawChecks) &&
    ["dns", "resources", "adapters"].some((checkName) =>
      hasUnavailableReason((rawChecks as Record<string, unknown>)[checkName]))
  ) {
    const checkName = ["dns", "resources", "adapters"].find((name) =>
      hasUnavailableReason((rawChecks as Record<string, unknown>)[name]))!;
    await reject(`checks.${checkName}.unavailableReason`, "is only supported for the clock check");
    return;
  }
  const rawClockCheck = rawChecks && typeof rawChecks === "object" && !Array.isArray(rawChecks)
    ? (rawChecks as Record<string, unknown>).clock
    : undefined;
  if (
    hasUnavailableReason(rawClockCheck) &&
    (rawClockCheck as Record<string, unknown>).status !== "unavailable"
  ) {
    await reject("checks.clock.status", "must be unavailable when unavailableReason is provided");
    return;
  }
  const [installation] = await db.select({ id: localInstallationsTable.id, lotId: localInstallationsTable.lotId })
    .from(localInstallationsTable)
    .where(authenticatedInstallationId === null
      ? eq(localInstallationsTable.lotId, body.data.lotId)
      : and(eq(localInstallationsTable.id, authenticatedInstallationId), eq(localInstallationsTable.lotId, body.data.lotId)))
    .limit(1);
  if (!installation) {
    res.status(404).json({ error: "Không tìm thấy Local Installation cho bãi xe này." });
    return;
  }
  const receivedAt = new Date();
  await db.transaction(async (tx) => {
    await tx.insert(localCoreDiagnosticHistoryTable).values({
      installationId: installation.id,
      agentReportedAt: body.data.agentReportedAt,
      receivedAt,
      checks: body.data.checks,
    });
    await tx.insert(localCoreDiagnosticsTable).values({
      installationId: installation.id,
      agentReportedAt: body.data.agentReportedAt,
      receivedAt,
      checks: body.data.checks,
    }).onConflictDoUpdate({
      target: localCoreDiagnosticsTable.installationId,
      set: {
        agentReportedAt: body.data.agentReportedAt,
        receivedAt,
        checks: body.data.checks,
      },
    });
    await tx.delete(localCoreDiagnosticRejectionsTable)
      .where(eq(localCoreDiagnosticRejectionsTable.installationId, installation.id));
  });
  res.json(ReportLocalCoreDiagnosticsResponse.parse({ lotId: installation.lotId, receivedAt }));
});

router.get("/status", (req, res): void => {
  if (req.auth?.role === "technical_admin" && req.auth.allowedLotIds.length > 1 && !req.query.lotId) {
    res.status(400).json({ error: "Select one assigned Local Installation." });
    return;
  }
  res.json(localCoreStore.status(cloudBase ? cloudOnline ? "online" : "offline" : "online"));
});

router.get("/sessions", async (req, res): Promise<void> => {
  const lotId = Number(req.query.lotId) || (req.auth?.role === "technical_admin" && req.auth.allowedLotIds.length === 1
    ? req.auth.allowedLotIds[0] : 0);
  const laneKey = typeof req.query.laneKey === "string" ? req.query.laneKey : undefined;
  if (!Number.isInteger(lotId) || lotId < 1) {
    res.status(400).json({ error: "Select one assigned Local Installation." });
    return;
  }
  if (req.auth?.role === "technical_admin" && !req.auth.allowedLotIds.includes(lotId)) {
    res.status(403).json({ error: "Installation scope violation." });
    return;
  }
  if (req.auth?.role !== "super_admin" && req.auth?.role !== "technical_admin" && (!laneKey || !req.auth?.assignedLanes.includes(laneKey) || Number(laneKey.split(":")[0]) !== lotId)) {
    res.status(403).json({ error: "Lane assignment violation." });
    return;
  }
  if (req.auth?.role === "technical_admin" && laneKey && Number(laneKey.split(":")[0]) !== lotId) {
    res.status(403).json({ error: "Lane assignment violation." });
    return;
  }
  const entryLaneFilter = laneKey && !/:exit:\d+$/.test(laneKey) ? laneKey : undefined;
  if (!cloudBase) {
    // Embedded mode: PostgreSQL is the source of truth for vehicles inside the lot. The local SQLite
    // file lives in the container and is wiped on every redeploy, so it must not decide the exit queue.
    const active = await db.select({
      id: parkingSessionsTable.id, lotId: parkingSessionsTable.lotId, plateNumber: parkingSessionsTable.plateNumber,
      vehicleType: parkingSessionsTable.vehicleType, zone: parkingSessionsTable.zone, entryTime: parkingSessionsTable.entryTime,
    }).from(parkingSessionsTable)
      .where(and(eq(parkingSessionsTable.lotId, lotId), eq(parkingSessionsTable.status, "active")))
      .orderBy(asc(parkingSessionsTable.entryTime)).limit(1000);
    const receipts = active.length ? await db.select({
      localSessionId: localSyncReceiptsTable.localSessionId,
      cloudSessionId: localSyncReceiptsTable.cloudSessionId,
    }).from(localSyncReceiptsTable).where(and(
      eq(localSyncReceiptsTable.lotId, lotId),
      eq(localSyncReceiptsTable.eventType, "vehicle_entry"),
      eq(localSyncReceiptsTable.status, "accepted"),
      inArray(localSyncReceiptsTable.cloudSessionId, active.map((session) => session.id)),
    )) : [];
    const localIdByCloud = new Map(receipts.map((receipt) => [receipt.cloudSessionId, receipt.localSessionId]));
    const onEntryLane = entryLaneFilter
      ? new Set((localCoreStore.activeSessions(lotId, entryLaneFilter) as Array<{ localSessionId: string }>).map((session) => session.localSessionId))
      : null;
    res.json(active
      .map((session) => ({
        localSessionId: localIdByCloud.get(session.id) ?? `cloud-${session.id}`,
        lotId: session.lotId,
        plateNumber: session.plateNumber,
        vehicleType: session.vehicleType,
        zone: session.zone,
        entryTime: session.entryTime.toISOString(),
        cloudSessionId: session.id,
      }))
      .filter((session) => !onEntryLane || onEntryLane.has(session.localSessionId)));
    return;
  }
  // Exit lanes serve every vehicle in the lot, whichever entry lane it used.
  const sessions = localCoreStore.activeSessions(lotId, entryLaneFilter) as Array<{
    localSessionId: string;
    lotId: number;
    plateNumber: string;
    vehicleType: string;
    zone?: string | null;
    entryTime: string;
  }>;
  if (!sessions.length) {
    res.json([]);
    return;
  }
  const mappings = await db.select({
    localSessionId: localSyncReceiptsTable.localSessionId,
    cloudSessionId: localSyncReceiptsTable.cloudSessionId,
  }).from(localSyncReceiptsTable).where(and(
    eq(localSyncReceiptsTable.lotId, lotId),
    eq(localSyncReceiptsTable.eventType, "vehicle_entry"),
    eq(localSyncReceiptsTable.status, "accepted"),
    inArray(localSyncReceiptsTable.localSessionId, sessions.map((session) => session.localSessionId)),
  ));
  const cloudIds = new Map(mappings.map((mapping) => [mapping.localSessionId, mapping.cloudSessionId]));
  const cloudSessionIds = mappings.map((mapping) => mapping.cloudSessionId).filter((id): id is number => typeof id === "number");
  const closedCloudIds = new Set(cloudSessionIds.length
    ? (await db.select({ id: parkingSessionsTable.id }).from(parkingSessionsTable)
      .where(and(inArray(parkingSessionsTable.id, cloudSessionIds), sql`${parkingSessionsTable.status} <> 'active'`))).map((row) => row.id)
    : []);
  // A vehicle whose Cloud session is already settled/closed has left the lot: close it locally
  // (so the plate can enter again) and hide it from the exit queue.
  const left = sessions.filter((session) => { const id = cloudIds.get(session.localSessionId); return typeof id === "number" && closedCloudIds.has(id); });
  localCoreStore.closeSessions(left.map((session) => session.localSessionId));
  const leftIds = new Set(left.map((session) => session.localSessionId));
  res.json(sessions
    .filter((session) => !leftIds.has(session.localSessionId))
    .map((session) => ({
      ...session,
      cloudSessionId: cloudIds.get(session.localSessionId) ?? null,
    })));
});

router.get("/events/:eventId", (req, res): void => {
  const event = localCoreStore.getEvent(req.params.eventId);
  if (!event) {
    res.status(404).json({ error: "Không tìm thấy sự kiện tại Local Core." });
    return;
  }
  if (req.auth?.role === "technical_admin" && !req.auth.allowedLotIds.includes(event.lotId)) {
    res.status(403).json({ error: "Installation scope violation." });
    return;
  }
  if (req.auth?.role === "staff" && (!req.auth.allowedLotIds.includes(event.lotId) || !event.laneKey || !req.auth.assignedLanes.includes(event.laneKey))) {
    res.status(403).json({ error: "Sự kiện thuộc làn ngoài phạm vi được giao." });
    return;
  }
  res.json(event);
});

router.post("/events/entry", async (req, res): Promise<void> => {
  const { eventId, lotId, laneKey, plateNumber, vehicleType, zone, operatorId, occurredAt } = req.body ?? {};
  if (req.auth?.role !== "super_admin" && (typeof laneKey !== "string" || !req.auth?.assignedLanes.includes(laneKey) || Number(laneKey.split(":")[0]) !== lotId)) {
    res.status(403).json({ error: "Lane assignment violation." });
    return;
  }
  if (typeof eventId !== "string" || !/^[0-9a-f-]{36}$/i.test(eventId) || !Number.isInteger(lotId) || typeof plateNumber !== "string" || !["car", "motorbike", "truck"].includes(vehicleType)) {
    res.status(400).json({ error: "Thông tin xe vào không hợp lệ." });
    return;
  }
  try {
    const plate = plateNumber.trim().toUpperCase();
    const retry = Boolean(localCoreStore.getEvent(eventId));
    if (!retry) {
      // Embedded mode: PostgreSQL decides whether the vehicle is already inside (spec XV-04).
      const blocked = cloudBase
        ? await blacklistBlockReason(lotId, plateNumber).catch(() => null)
        : await entryBlockReason(lotId, plate);
      if (blocked) { res.status(blocked.status).json({ error: blocked.error, code: blocked.code }); return; }
      // The vehicle is not inside on the Cloud: any local session still open for this plate is stale
      // (the vehicle already left), so close it and let the vehicle enter again.
      if (!cloudBase) localCoreStore.closeSessions(localCoreStore.activeSessionIdsForPlate(lotId, plate));
    }
    const result = localCoreStore.recordEntry({ eventId, lotId, laneKey, plateNumber: plate, vehicleType, zone, operatorId, occurredAt });
    // The entry is recorded: open the lane barrier (once per entry event, never again on a retry).
    const openBarrier = (): Promise<BarrierOpenResult | null> => retry ? Promise.resolve(null)
      : requestBarrierOpen({ lotId, laneKey, reason: "entry_recorded", referenceId: eventId, requestedBy: req.auth?.userId ?? null }).catch((err) => {
        req.log.warn({ err }, "barrier open request failed");
        return null;
      });
    if (cloudBase) {
      res.status(201).json({ ...result, barrier: await openBarrier() });
      void syncPending();
      return;
    }
    const ack = await ingestEmbedded(eventId); // embedded mode: create the Cloud session before answering
    const synced = localCoreStore.getEvent(eventId);
    if (!ack || ack.status === "conflict") {
      // Spec XV-05: a vehicle the Cloud did not accept must not linger in the exit queue.
      localCoreStore.closeSessions([result.localSessionId], "rejected");
      res.status(409).json({ error: ack?.reason ?? synced?.error ?? "Không tạo được lượt gửi xe trên hệ thống. Vui lòng thử lại.", eventId });
      return;
    }
    res.status(201).json({ ...result, syncState: synced?.syncState ?? result.syncState, error: synced?.error ?? null, barrier: await openBarrier() });
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "Không thể ghi xe vào." });
  }
});

router.post("/events/access", async (req, res): Promise<void> => {
  const { eventId, lotId, laneKey, credentialFingerprint, passId, occurredAt } = req.body ?? {};
  if (typeof eventId !== "string" || !/^[0-9a-f-]{36}$/i.test(eventId) ||
      !Number.isSafeInteger(lotId) || lotId < 1 ||
      typeof laneKey !== "string" || !laneKey.trim() ||
      typeof credentialFingerprint !== "string" || !/^[a-f0-9]{64}$/i.test(credentialFingerprint) ||
      (passId !== undefined && (!Number.isSafeInteger(passId) || passId < 1))) {
    res.status(400).json({ error: "Quyết định xác thực thẻ không hợp lệ." });
    return;
  }
  if (!req.auth?.allowedLotIds.includes(lotId) || !req.auth.assignedLanes.includes(laneKey)) {
    res.status(403).json({ error: "Không có quyền ghi sự kiện cho bãi hoặc làn này." });
    return;
  }
  try {
    await recordVerifiedAccessDecision(req, res);
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "Không thể ghi sự kiện xác thực." });
  }
});

/**
 * A credential scanned at a lane. The decision is never taken from the client: the card access engine
 * decides (card, status, assignment, entitlement, site, schedule, blacklist) at server time, the same
 * way /cards/access/verify does, and the result is queued for the site's sync log.
 */
async function recordVerifiedAccessDecision(req: Request, res: Response) {
  const { eventId, lotId, occurredAt } = req.body as { eventId: string; lotId: number; occurredAt?: string };
  const laneKey = String(req.body.laneKey).trim();
  const fingerprint = String(req.body.credentialFingerprint).toLowerCase();
  const sameScan = (lot: number, lane: string | null | undefined, value: string | null | undefined) =>
    lot === lotId && lane === laneKey && value?.toLowerCase() === fingerprint;

  // Replay of an event that is already queued: return it unchanged, never evaluate twice.
  const queued = localCoreStore.outboxPayload(eventId);
  if (queued) {
    const stored = JSON.parse(queued) as LocalEvent;
    if (stored.eventType !== "credential_access" || !sameScan(stored.lotId, stored.laneKey, stored.credentialFingerprint)) {
      res.status(409).json({ error: "Idempotency key đã được dùng cho dữ liệu khác." });
      return;
    }
    res.status(201).json({ ...localCoreStore.getEvent(eventId), decision: stored.decision, decisionReason: stored.decisionReason });
    return;
  }

  const outcome = await db.transaction((tx) => recordAccess(tx, {
    lotId, laneKey, direction: /:exit:/i.test(laneKey) ? "EXIT" : "ENTRY", credentialType: "RFID",
    credentialFingerprint: fingerprint, eventId, source: "LOCAL_CORE", operatorUserId: req.auth?.userId ?? null,
  }));
  let accessDecision: string;
  let reasonCode: string;
  let decisionReason: string;
  let ticketId: number | null = null;
  if (outcome.duplicate) {
    // The engine already decided this event (for example the process stopped before the queue write).
    if (!outcome.stored || !sameScan(outcome.stored.event.lotId, outcome.stored.event.laneKey, outcome.stored.event.credentialFingerprint)) {
      res.status(409).json({ error: "Idempotency key đã được dùng cho dữ liệu khác." });
      return;
    }
    const engine = outcome.stored.decisions[0];
    const described = describeStored(outcome.stored);
    accessDecision = engine?.decision ?? outcome.stored.event.finalDecision;
    reasonCode = engine?.reasonCode ?? outcome.stored.event.finalReasonCode;
    decisionReason = described.message || REASON_LABELS[reasonCode] || reasonCode;
    if (engine?.entitlementId) {
      const [entitlement] = await db.select({ ticketId: parkingEntitlementsTable.ticketId }).from(parkingEntitlementsTable)
        .where(eq(parkingEntitlementsTable.id, engine.entitlementId)).limit(1);
      ticketId = entitlement?.ticketId ?? null;
    }
  } else {
    accessDecision = outcome.evaluation.decision;
    reasonCode = outcome.evaluation.reasonCode;
    decisionReason = outcome.evaluation.message;
    ticketId = outcome.evaluation.entitlement?.ticketId ?? outcome.evaluation.legacyPass?.id ?? null;
  }
  const allowed = accessDecision === "GRANTED";
  // The sync log links a pass only when it belongs to this site (a multi-site entitlement may come from another lot).
  const [sitePass] = allowed && ticketId ? await db.select({ id: ticketsTable.id }).from(ticketsTable)
    .where(and(eq(ticketsTable.id, ticketId), eq(ticketsTable.lotId, lotId))).limit(1) : [];
  const result = localCoreStore.recordAccessDecision({
    eventId, lotId, laneKey, credentialFingerprint: fingerprint, ...(sitePass ? { passId: sitePass.id } : {}),
    decision: allowed ? "allow" : "deny", decisionReason: decisionReason.slice(0, 240),
    ...(typeof occurredAt === "string" && !Number.isNaN(Date.parse(occurredAt)) ? { occurredAt: new Date(occurredAt).toISOString() } : {}),
  });
  res.status(201).json({
    ...result, decision: allowed ? "allow" : "deny", decisionReason, accessDecision, reasonCode,
    reasonLabel: REASON_LABELS[reasonCode] ?? reasonCode,
  });
  void syncPending();
}

router.post("/events/exit", async (req, res): Promise<void> => {
  const { eventId, lotId, plateNumber, paymentMethod, operatorId, occurredAt } = req.body ?? {};
  if (typeof eventId !== "string" || !/^[0-9a-f-]{36}$/i.test(eventId) || !Number.isInteger(lotId) || typeof plateNumber !== "string" || !["cash", "qr", "card", "wallet"].includes(paymentMethod)) {
    res.status(400).json({ error: "Thông tin xe ra không hợp lệ." });
    return;
  }
  if (req.auth?.role !== "super_admin" && !req.auth?.allowedLotIds.includes(lotId)) {
    res.status(403).json({ error: "Không có quyền ghi xe ra cho bãi này." });
    return;
  }
  try {
    const result = localCoreStore.recordExit({ eventId, lotId, plateNumber: plateNumber.trim().toUpperCase(), paymentMethod, operatorId, occurredAt });
    if (!cloudBase) await ingestEmbedded(eventId);
    res.status(201).json(result);
    if (cloudBase) void syncPending();
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "Không thể ghi xe ra." });
  }
});

router.post("/sync/batch", async (req, res): Promise<void> => {
  const legacyAuthorized = Boolean(syncToken && req.headers.authorization === `Bearer ${syncToken}`);
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  const allowedBatchFields = new Set(["events", "softwareVersion"]);
  const allowedEventFields = new Set([
    "eventId", "eventType", "localSessionId", "lotId", "plateNumber", "vehicleType",
    "zone", "paymentMethod", "operatorId", "occurredAt", "laneKey",
    "credentialFingerprint", "passId", "decision", "decisionReason",
  ]);

  const isUuid = (value: unknown): value is string =>
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const rawBatch: unknown = req.body;
  const events = isRecord(rawBatch) && Array.isArray(rawBatch.events) ? rawBatch.events : undefined;
  if (!events || events.length > 100 ||
      (isRecord(rawBatch) && rawBatch.softwareVersion !== undefined && typeof rawBatch.softwareVersion !== "string")) {
    res.status(400).json({ error: "Batch phải có tối đa 100 sự kiện." });
    return;
  }
  const hasUnknownBatchField = !isRecord(rawBatch) || Object.keys(rawBatch).some((key) => !allowedBatchFields.has(key));
  const invalidEvent = hasUnknownBatchField || events.find((value) => {
    if (!isRecord(value) || Object.keys(value).some((key) => !allowedEventFields.has(key))) return true;
    const event = value as unknown as LocalEvent;
    if (
      !isUuid(event.eventId) ||
      typeof event.eventType !== "string" || !event.eventType.trim() ||
      !isUuid(event.localSessionId) ||
      !Number.isSafeInteger(event.lotId) || event.lotId < 1 ||
      typeof event.occurredAt !== "string" || !Number.isFinite(Date.parse(event.occurredAt)) ||
      (event.vehicleType !== undefined && !["motorbike", "car", "truck"].includes(event.vehicleType)) ||
      (event.paymentMethod !== undefined && !["cash", "qr", "card", "wallet"].includes(event.paymentMethod)) ||
      (event.zone !== undefined && typeof event.zone !== "string") ||
      (event.operatorId !== undefined && !Number.isSafeInteger(event.operatorId)) ||
      (event.passId !== undefined && (!Number.isSafeInteger(event.passId) || event.passId < 1)) ||
      (event.laneKey !== undefined && typeof event.laneKey !== "string") ||
      (event.credentialFingerprint !== undefined &&
        (typeof event.credentialFingerprint !== "string" || !/^[a-f0-9]{64}$/i.test(event.credentialFingerprint))) ||
      (event.decision !== undefined && !["allow", "deny"].includes(event.decision)) ||
      (event.decisionReason !== undefined && typeof event.decisionReason !== "string") ||
      (event.plateNumber !== undefined && typeof event.plateNumber !== "string")
    ) return true;
    if (event.eventType === "credential_access") {
      return typeof event.laneKey !== "string" || !event.laneKey.trim() ||
        typeof event.credentialFingerprint !== "string" || !/^[a-f0-9]{64}$/i.test(event.credentialFingerprint) ||
        !["allow", "deny"].includes(event.decision ?? "") ||
        typeof event.decisionReason !== "string" || !event.decisionReason.trim();
    }
    return typeof event.plateNumber !== "string" || !event.plateNumber.trim();
  });
  if (invalidEvent) {
    res.status(400).json({ error: "Batch chứa dữ liệu sự kiện không hợp lệ.", code: "INVALID_SYNC_BATCH" });
    return;
  }
  const typedEvents = events as LocalEvent[];
  const requestedLotIds = [...new Set(typedEvents.map((event) => event.lotId))];
  if (!legacyAuthorized) {
    const installationId = await authorizeLocalInstallationSync(
      req,
      res,
      requestedLotIds.length === 1 ? requestedLotIds[0] : undefined,
    );
    if (installationId === undefined) return;
    if (requestedLotIds.length !== 1) {
      res.status(403).json({ error: "Credential này chỉ được đồng bộ một Local Installation." });
      return;
    }
  }
  const configuredInstallations = requestedLotIds.length
    ? await db.select({ lotId: localInstallationsTable.lotId }).from(localInstallationsTable)
      .where(inArray(localInstallationsTable.lotId, requestedLotIds))
    : [];
  const configuredLots = new Set(configuredInstallations.map(({ lotId }) => lotId));
  if (requestedLotIds.some((lotId) => !configuredLots.has(lotId))) {
    res.status(403).json({ error: "Batch có sự kiện từ bãi chưa được gán Local Installation." });
    return;
  }
  const acknowledgements: Array<{ eventId: string; status: string; cloudSessionId?: number; reason?: string }> = [];
  const syncedLotIds = new Set<number>();
  for (const event of typedEvents) {
    if (!event?.eventId || !event.localSessionId || !event.lotId ||
        (event.eventType !== "credential_access" && !event.plateNumber)) continue;
    syncedLotIds.add(event.lotId);
    const ack = await ingestLocalEvent(event);
    acknowledgements.push(ack);
  }
  const observedAt = new Date();
  const reportedVersion = typeof req.body?.softwareVersion === "string"
    ? req.body.softwareVersion.trim().slice(0, 100) || undefined
    : undefined;
  for (const lotId of syncedLotIds) {
    const [candidate] = await db.select({
      id: localInstallationsTable.id,
      lotId: localInstallationsTable.lotId,
      name: localInstallationsTable.name,
      partnerId: parkingLotsTable.partnerId,
      partnerName: partnersTable.companyName,
      lotName: parkingLotsTable.name,
    })
      .from(localInstallationsTable)
      .innerJoin(parkingLotsTable, eq(localInstallationsTable.lotId, parkingLotsTable.id))
      .innerJoin(partnersTable, eq(parkingLotsTable.partnerId, partnersTable.id))
      .where(eq(localInstallationsTable.lotId, lotId))
      .limit(1);
    if (!candidate) continue;
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${candidate.id})`);
      const [current] = await tx.select({
        softwareVersion: localInstallationsTable.softwareVersion,
      }).from(localInstallationsTable)
        .where(eq(localInstallationsTable.id, candidate.id))
        .for("update");

      if (!current) return;
      if (reportedVersion && current.softwareVersion !== reportedVersion) {
        await tx.insert(localCoreVersionHistoryTable).values({
          installationId: candidate.id,
          oldVersion: current.softwareVersion,
          newVersion: reportedVersion,
          reportedAt: observedAt,
        });
      }
      await tx.update(localInstallationsTable)
        .set({
          lastSyncAt: observedAt,
          ...(candidate.name.startsWith(DEV_DEMO_PREFIX) ? { name: candidate.name.replace(/^\[DEV DEMO\]\s*(?:\([^)]*\)\s*)?/, "") } : {}),
          ...(reportedVersion ? { softwareVersion: reportedVersion } : {}),
        })
        .where(eq(localInstallationsTable.id, candidate.id));

      const [versionPolicy] = await tx.select({
        minimumSupportedVersion: localCoreVersionPolicyTable.minimumSupportedVersion,
      }).from(localCoreVersionPolicyTable)
        .where(eq(localCoreVersionPolicyTable.id, 1))
        .limit(1);
      await syncUnsupportedVersionAlert(
        tx,
        candidate,
        reportedVersion ?? current.softwareVersion,
        versionPolicy?.minimumSupportedVersion ?? null,
        observedAt,
      );
    });
  }
  res.json({ acknowledgements });
});

export default router;

// Installation-project routes live in ./installation-projects.ts.
