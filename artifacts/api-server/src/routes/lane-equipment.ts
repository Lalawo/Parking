import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { Router, type Request, type Response } from "express";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { camerasTable, db, devicesTable, lprLogsTable, parkingGatesTable, parkingLotsTable } from "@workspace/db";
import { requireAuth } from "../lib/auth-middleware";
import {
  BARRIER_KINDS, BARRIER_OPEN_METHODS, LANE_SETTING_LIMITS, cameraPushKey, cameraPushKeyMatches, cameraSignal, extractPlateEvent,
  laneSettingsOf, maskCameraUrl, parseCameraAddress, parseLaneSettingsUpdate, type CameraKind, type LaneSettings,
} from "../lib/lane-equipment";
import {
  BARRIER_AGENT_MAX_WAIT_SECONDS, agentCommandView, barrierAgentKeyMatches, barrierAgentOnline, barrierAgentPath, barrierCommandStatus,
  claimBarrierCommands, completeBarrierCommand, markBarrierAgentSeen, parseControllerAddress, requestBarrierOpen,
} from "../lib/barrier-control";
import { barrierCommandsTable } from "@workspace/db";

/**
 * Lane equipment, kept deliberately simple:
 *  - attach a camera to a lane by pasting its address (or just its IP); the stream path is found automatically;
 *  - the camera sends recognised plates to a per-camera link, which fills the plate on the entry/exit screen;
 *  - pick a barrier type and how it opens from two lists.
 */
const router = Router();
const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const MANAGE_ROLES = ["super_admin", "partner_admin", "lot_admin", "technical_admin"];

async function lotLaneSettings(lotId: number): Promise<LaneSettings> {
  const [lot] = await db.select({
    anprMinConfidence: parkingLotsTable.anprMinConfidence,
    lanePlateHoldSeconds: parkingLotsTable.lanePlateHoldSeconds,
    cameraOfflineMinutes: parkingLotsTable.cameraOfflineMinutes,
  }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  return laneSettingsOf(lot);
}

async function lotBarrierAutoOpen(lotId: number): Promise<boolean> {
  const [lot] = await db.select({ value: parkingLotsTable.barrierAutoOpen }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  return lot?.value ?? false;
}

/** Stores "offline" on cameras that went silent, so device lists elsewhere agree with the lane screens. */
async function markSilentCameras(cameras: Camera[], settings: LaneSettings) {
  const silent = cameras.filter((camera) => camera.gateId && camera.status === "online" && !cameraSignal(camera, settings.cameraOfflineMinutes).online);
  if (silent.length) await db.update(camerasTable).set({ status: "offline" }).where(inArray(camerasTable.id, silent.map((camera) => camera.id)));
}

type Gate = typeof parkingGatesTable.$inferSelect;
type Camera = typeof camerasTable.$inferSelect;

function laneDirection(gate: Gate): "entry" | "exit" {
  return gate.gateType === "exit" ? "exit" : "entry";
}

function pushPath(cameraId: number) {
  const key = cameraPushKey(cameraId);
  return key ? `/api/lane-equipment/plate/${cameraId}/${key}` : null;
}

function laneCameras(gate: Gate, cameras: Camera[]) {
  const direction = laneDirection(gate);
  const anpr = cameras.find((camera) => camera.lprEnabled && camera.position === direction &&
    (camera.gateId === gate.id || gate.cameraId === camera.id));
  const overview = cameras.find((camera) => camera.gateId === gate.id &&
    (camera.position === "overview" || camera.position === "monitoring"));
  return { anpr, overview };
}

async function loadManagedGate(req: Request, res: Response): Promise<Gate | null> {
  const auth = req.auth!;
  if (!MANAGE_ROLES.includes(auth.role)) {
    res.status(403).json({ error: "Vai trò này không được gắn thiết bị vào làn." });
    return null;
  }
  const gateId = Number(req.params.gateId);
  if (!Number.isSafeInteger(gateId) || gateId < 1) {
    res.status(400).json({ error: "Làn không hợp lệ." });
    return null;
  }
  const [gate] = await db.select().from(parkingGatesTable).where(eq(parkingGatesTable.id, gateId)).limit(1);
  if (!gate) {
    res.status(404).json({ error: "Không tìm thấy làn." });
    return null;
  }
  if (auth.role !== "super_admin" && !auth.allowedLotIds.includes(gate.lotId)) {
    res.status(403).json({ error: "Làn này thuộc bãi ngoài phạm vi được cấp." });
    return null;
  }
  return gate;
}

/** Try to read one frame. Resolves true when the camera answers with video. */
function probeStream(url: string, timeoutMs = 8_000): Promise<boolean> {
  return new Promise((resolve) => {
    const args = [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-rw_timeout", "5000000",
      ...(url.startsWith("rtsp") ? ["-rtsp_transport", "tcp"] : []),
      "-i", url, "-frames:v", "1", "-f", "null", "-",
    ];
    let done = false;
    const finish = (ok: boolean) => { if (!done) { done = true; clearTimeout(timer); resolve(ok); } };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(ffmpeg, args, { stdio: "ignore" });
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* exited */ } finish(false); }, timeoutMs);
    child.on("error", () => finish(false));
    child.on("close", (code) => finish(code === 0));
  });
}

function cameraView(camera: Camera | undefined, lastPlate?: { plateNumber: string; processedAt: Date } | null, offlineMinutes?: number) {
  if (!camera) return null;
  const signal = offlineMinutes ? cameraSignal(camera, offlineMinutes) : null;
  return {
    id: camera.id,
    name: camera.name,
    address: maskCameraUrl(camera.rtspUrl || camera.streamUrl),
    status: signal?.status ?? camera.status,
    lastSeenAt: camera.lastOnline,
    silentMinutes: signal?.silentMinutes ?? null,
    pushPath: camera.lprEnabled ? pushPath(camera.id) : null,
    lastPlate: lastPlate?.plateNumber ?? null,
    lastPlateAt: lastPlate?.processedAt ?? null,
  };
}

// ── Camera → plate (no login: the camera proves itself with the secret part of the link) ──
router.post("/plate/:cameraId/:key", express.raw({ type: () => true, limit: "8mb" }), async (req, res): Promise<void> => {
  const cameraId = Number(req.params.cameraId);
  if (!Number.isSafeInteger(cameraId) || cameraId < 1 || !cameraPushKeyMatches(cameraId, req.params.key)) {
    res.status(401).json({ error: "Đường dẫn gửi biển số không đúng." });
    return;
  }
  const [camera] = await db.select().from(camerasTable).where(eq(camerasTable.id, cameraId)).limit(1);
  if (!camera || !camera.lprEnabled || !camera.gateId) {
    res.status(404).json({ error: "Camera chưa được gắn vào làn." });
    return;
  }
  const now = new Date();
  await db.update(camerasTable).set({ status: "online", lastOnline: now }).where(eq(camerasTable.id, camera.id));
  const event = extractPlateEvent(req.body);
  if (!event) {
    // Heartbeats and events without a plate are accepted so the camera does not retry forever.
    res.json({ ok: true, plate: null });
    return;
  }
  const [recent] = await db.select({ id: lprLogsTable.id }).from(lprLogsTable).where(and(
    eq(lprLogsTable.cameraId, camera.id), eq(lprLogsTable.plateNumber, event.plateNumber),
    gte(lprLogsTable.processedAt, new Date(now.getTime() - 15_000)),
  )).limit(1);
  if (recent) {
    res.json({ ok: true, plate: event.plateNumber, duplicate: true });
    return;
  }
  await db.insert(lprLogsTable).values({
    cameraId: camera.id, lotId: camera.lotId, plateNumber: event.plateNumber, confidence: event.confidence,
    eventType: camera.position === "exit" ? "exit" : "entry",
  });
  res.json({ ok: true, plate: event.plateNumber });
});

// ── On-site barrier agent (no login: the agent proves itself with the secret part of its link) ──
function agentLotId(req: Request, res: Response): number | null {
  const lotId = Number(req.params.lotId);
  if (!Number.isSafeInteger(lotId) || lotId < 1 || !barrierAgentKeyMatches(lotId, req.params.key)) {
    res.status(401).json({ error: "Đường dẫn chương trình mở barie không đúng." });
    return null;
  }
  res.setHeader("Cache-Control", "no-store");
  return lotId;
}

// The agent program itself (not secret: it only works with a lot's agent link). Copied next to the bundle by build.mjs.
const AGENT_FILE = [
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "barrier-agent/agent.mjs"),
  path.resolve(process.cwd(), "barrier-agent/agent.mjs"),
].find((file) => existsSync(file));
router.get("/barrier-agent-files/agent.mjs", (_req, res): void => {
  if (!AGENT_FILE) { res.status(404).json({ error: "Không có chương trình mở barie trong bản cài này." }); return; }
  res.setHeader("Cache-Control", "no-cache");
  res.type("text/javascript; charset=utf-8").sendFile(AGENT_FILE);
});

// Connection check when the agent starts.
router.get("/barrier-agent/:lotId/:key", async (req, res): Promise<void> => {
  const lotId = agentLotId(req, res);
  if (lotId === null) return;
  const [lot] = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  if (!lot) { res.status(404).json({ error: "Không tìm thấy bãi xe." }); return; }
  await markBarrierAgentSeen(lotId);
  res.json({ ok: true, lotId: lot.id, lotName: lot.name });
});

// Long poll: answers as soon as there is an open command, or after `wait` seconds with none.
router.get("/barrier-agent/:lotId/:key/commands", async (req, res): Promise<void> => {
  const lotId = agentLotId(req, res);
  if (lotId === null) return;
  const waitSeconds = Math.min(BARRIER_AGENT_MAX_WAIT_SECONDS, Math.max(0, Math.floor(Number(req.query.wait) || 0)));
  const deadline = Date.now() + waitSeconds * 1000;
  let closed = false;
  res.on("close", () => { closed = true; });
  await markBarrierAgentSeen(lotId);
  for (;;) {
    if (closed) return;
    const commands = await claimBarrierCommands(lotId);
    if (commands.length || Date.now() >= deadline) {
      res.json({ commands: await Promise.all(commands.map(agentCommandView)) });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
});

router.post("/barrier-agent/:lotId/:key/commands/:commandId/result", express.json({ limit: "16kb" }), async (req, res): Promise<void> => {
  const lotId = agentLotId(req, res);
  if (lotId === null) return;
  const commandId = Number(req.params.commandId);
  if (!Number.isSafeInteger(commandId) || commandId < 1 || typeof req.body?.ok !== "boolean") {
    res.status(400).json({ error: "Kết quả mở barie không hợp lệ." });
    return;
  }
  const command = await completeBarrierCommand(lotId, commandId, req.body.ok, typeof req.body.error === "string" ? req.body.error : null);
  if (!command) { res.status(409).json({ error: "Lệnh không còn chờ kết quả." }); return; }
  await markBarrierAgentSeen(lotId);
  res.json({ ok: true, status: command.status });
});

// Everything below needs a signed-in account.
router.use(requireAuth);

// Status of one barrier open command, for the lane screens.
router.get("/barrier-commands/:commandId", async (req, res): Promise<void> => {
  const auth = req.auth!;
  const commandId = Number(req.params.commandId);
  if (!Number.isSafeInteger(commandId) || commandId < 1) { res.status(400).json({ error: "Lệnh không hợp lệ." }); return; }
  const [command] = await db.select().from(barrierCommandsTable).where(eq(barrierCommandsTable.id, commandId)).limit(1);
  if (!command || (auth.role !== "super_admin" && !auth.allowedLotIds.includes(command.lotId)) ||
    (auth.role === "staff" && !auth.assignedLanes.includes(command.laneKey))) {
    res.status(404).json({ error: "Không tìm thấy lệnh mở barie." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.json(barrierCommandStatus(command));
});

// Latest plate seen by the lane's camera, for the entry/exit screens.
router.get("/lane-plate", async (req, res): Promise<void> => {
  const auth = req.auth!;
  const lotId = Number(req.query.lotId);
  const laneKey = typeof req.query.laneKey === "string" ? req.query.laneKey : "";
  if (!["super_admin", "lot_admin", "staff", "technical_admin"].includes(auth.role)) {
    res.status(403).json({ error: "Vai trò không được xem biển số tại làn." });
    return;
  }
  if (!Number.isSafeInteger(lotId) || lotId < 1 || !laneKey || Number(laneKey.split(":")[0]) !== lotId) {
    res.status(400).json({ error: "Bãi xe hoặc làn không hợp lệ." });
    return;
  }
  if (auth.role !== "super_admin" && !auth.allowedLotIds.includes(lotId)) {
    res.status(403).json({ error: "Bãi xe ngoài phạm vi được cấp." });
    return;
  }
  if (auth.role === "staff" && !auth.assignedLanes.includes(laneKey)) {
    res.status(403).json({ error: "Làn xe ngoài phạm vi được cấp." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  const [gate] = await db.select().from(parkingGatesTable)
    .where(and(eq(parkingGatesTable.lotId, lotId), eq(parkingGatesTable.laneKey, laneKey))).limit(1);
  if (!gate) { res.json({ plate: null }); return; }
  const cameras = await db.select().from(camerasTable).where(eq(camerasTable.lotId, lotId));
  const { anpr } = laneCameras(gate, cameras);
  if (!anpr) { res.json({ plate: null, cameraAttached: false }); return; }
  const settings = await lotLaneSettings(lotId);
  const signal = cameraSignal(anpr, settings.cameraOfflineMinutes);
  if (anpr.status === "online" && !signal.online) await markSilentCameras([anpr], settings);
  const [latest] = await db.select().from(lprLogsTable).where(and(
    eq(lprLogsTable.cameraId, anpr.id), gte(lprLogsTable.processedAt, new Date(Date.now() - settings.lanePlateHoldSeconds * 1000)),
  )).orderBy(desc(lprLogsTable.processedAt)).limit(1);
  res.json({
    cameraAttached: true,
    camera: { online: signal.online, status: signal.status, lastSeenAt: signal.lastSeenAt, silentMinutes: signal.silentMinutes, offlineAfterMinutes: settings.cameraOfflineMinutes },
    minConfidence: settings.anprMinConfidence,
    barrierAutoOpen: await lotBarrierAutoOpen(lotId),
    plate: latest ? {
      id: latest.id, plateNumber: latest.plateNumber, confidence: latest.confidence, processedAt: latest.processedAt,
      lowConfidence: latest.confidence < settings.anprMinConfidence,
    } : null,
  });
});

// All lanes of a lot with what is attached to them.
router.get("/", async (req, res): Promise<void> => {
  const auth = req.auth!;
  if (!MANAGE_ROLES.includes(auth.role)) {
    res.status(403).json({ error: "Vai trò này không được gắn thiết bị vào làn." });
    return;
  }
  const lotId = Number(req.query.lotId ?? auth.parkingLotId);
  if (!Number.isSafeInteger(lotId) || lotId < 1) {
    res.status(400).json({ error: "Hãy chọn bãi xe." });
    return;
  }
  if (auth.role !== "super_admin" && !auth.allowedLotIds.includes(lotId)) {
    res.status(403).json({ error: "Bãi xe ngoài phạm vi được cấp." });
    return;
  }
  const gates = (await db.select().from(parkingGatesTable).where(eq(parkingGatesTable.lotId, lotId)).orderBy(asc(parkingGatesTable.id)))
    .filter((gate) => gate.status !== "maintenance" || !gate.notes?.includes("Làn đã bỏ"));
  const cameras = await db.select().from(camerasTable).where(eq(camerasTable.lotId, lotId));
  const settings = await lotLaneSettings(lotId);
  await markSilentCameras(cameras, settings);
  const deviceIds = gates.map((gate) => gate.deviceId).filter((id): id is number => id !== null);
  const barriers = deviceIds.length
    ? await db.select().from(devicesTable).where(and(inArray(devicesTable.id, deviceIds), eq(devicesTable.type, "barrier")))
    : [];
  const anprIds = gates.map((gate) => laneCameras(gate, cameras).anpr?.id).filter((id): id is number => id !== undefined);
  const lastPlates = new Map<number, { plateNumber: string; processedAt: Date }>();
  if (anprIds.length) {
    const rows = await db.select({ cameraId: lprLogsTable.cameraId, plateNumber: lprLogsTable.plateNumber, processedAt: lprLogsTable.processedAt })
      .from(lprLogsTable).where(and(inArray(lprLogsTable.cameraId, anprIds), gte(lprLogsTable.processedAt, new Date(Date.now() - 7 * 86_400_000))))
      .orderBy(desc(lprLogsTable.processedAt)).limit(500);
    for (const row of rows) if (!lastPlates.has(row.cameraId)) lastPlates.set(row.cameraId, row);
  }
  const [lotRow] = await db.select({ barrierAutoOpen: parkingLotsTable.barrierAutoOpen, agentSeen: parkingLotsTable.barrierAgentLastSeenAt })
    .from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  res.setHeader("Cache-Control", "no-store");
  res.json({
    lotId,
    settings,
    barrierAutoOpen: lotRow?.barrierAutoOpen ?? false,
    barrierAgent: {
      path: barrierAgentPath(lotId),
      lastSeenAt: lotRow?.agentSeen ?? null,
      online: barrierAgentOnline(lotRow?.agentSeen),
    },
    settingLimits: LANE_SETTING_LIMITS,
    barrierKinds: BARRIER_KINDS,
    barrierOpenMethods: BARRIER_OPEN_METHODS,
    lanes: gates.map((gate) => {
      const { anpr, overview } = laneCameras(gate, cameras);
      const barrier = barriers.find((device) => device.id === gate.deviceId);
      return {
        gateId: gate.id,
        name: gate.name,
        laneKey: gate.laneKey,
        direction: laneDirection(gate),
        camera: cameraView(anpr, anpr ? lastPlates.get(anpr.id) : null, settings.cameraOfflineMinutes),
        overviewCamera: cameraView(overview),
        barrier: barrier ? {
          id: barrier.id,
          kind: BARRIER_KINDS.some((kind) => kind.value === barrier.model) ? barrier.model : null,
          openMethod: BARRIER_OPEN_METHODS.some((method) => method.value === barrier.connectionType) ? barrier.connectionType : null,
          address: barrier.ipAddress,
        } : null,
      };
    }),
  });
});

// Lane settings of a lot: ANPR confidence threshold, plate hold time, camera offline limit.
router.put("/settings", async (req, res): Promise<void> => {
  const auth = req.auth!;
  if (!MANAGE_ROLES.includes(auth.role)) {
    res.status(403).json({ error: "Vai trò này không được đổi cài đặt làn." });
    return;
  }
  const lotId = Number(req.query.lotId ?? auth.parkingLotId);
  if (!Number.isSafeInteger(lotId) || lotId < 1) {
    res.status(400).json({ error: "Hãy chọn bãi xe." });
    return;
  }
  if (auth.role !== "super_admin" && !auth.allowedLotIds.includes(lotId)) {
    res.status(403).json({ error: "Bãi xe ngoài phạm vi được cấp." });
    return;
  }
  const { barrierAutoOpen, ...numbers } = (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {}) as Record<string, unknown>;
  if (barrierAutoOpen !== undefined && typeof barrierAutoOpen !== "boolean") {
    res.status(400).json({ error: "Tự mở barie phải là bật hoặc tắt." });
    return;
  }
  const parsed = Object.keys(numbers).length || barrierAutoOpen === undefined ? parseLaneSettingsUpdate(numbers) : { values: {} };
  if ("error" in parsed) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const [lot] = await db.update(parkingLotsTable)
    .set({ ...parsed.values, ...(barrierAutoOpen === undefined ? {} : { barrierAutoOpen }) })
    .where(eq(parkingLotsTable.id, lotId)).returning({
      anprMinConfidence: parkingLotsTable.anprMinConfidence,
      lanePlateHoldSeconds: parkingLotsTable.lanePlateHoldSeconds,
      cameraOfflineMinutes: parkingLotsTable.cameraOfflineMinutes,
      barrierAutoOpen: parkingLotsTable.barrierAutoOpen,
    });
  if (!lot) {
    res.status(404).json({ error: "Không tìm thấy bãi xe." });
    return;
  }
  res.json({ settings: laneSettingsOf(lot), barrierAutoOpen: lot.barrierAutoOpen });
});

// Attach (or replace) a camera: only its address is needed.
router.put("/:gateId/camera", async (req, res): Promise<void> => {
  const gate = await loadManagedGate(req, res);
  if (!gate) return;
  const kind: CameraKind = req.body?.kind === "overview" ? "overview" : "anpr";
  const parsed = parseCameraAddress(req.body?.address);
  if (!parsed) {
    res.status(400).json({ error: "Hãy dán link camera (rtsp://…) hoặc nhập địa chỉ IP, ví dụ admin:matkhau@192.168.1.64." });
    return;
  }
  const results = await Promise.all(parsed.candidates.map((url) => probeStream(url)));
  const workingIndex = results.findIndex(Boolean);
  const url = parsed.candidates[workingIndex >= 0 ? workingIndex : 0];
  const reachable = workingIndex >= 0;
  const direction = laneDirection(gate);
  const cameras = await db.select().from(camerasTable).where(eq(camerasTable.lotId, gate.lotId));
  const existing = laneCameras(gate, cameras)[kind];
  const isRtsp = url.startsWith("rtsp");
  const values = {
    rtspUrl: isRtsp ? url : null,
    streamUrl: isRtsp ? null : url,
    ipAddress: parsed.host,
    status: reachable ? "online" as const : "offline" as const,
    lastOnline: reachable ? new Date() : existing?.lastOnline ?? null,
  };
  const camera = existing
    ? (await db.update(camerasTable).set(values).where(eq(camerasTable.id, existing.id)).returning())[0]
    : (await db.insert(camerasTable).values({
      ...values,
      lotId: gate.lotId,
      gateId: gate.id,
      name: `${gate.name} · ${kind === "anpr" ? "Camera biển số" : "Camera toàn cảnh"}`,
      position: kind === "anpr" ? direction : "overview",
      lprEnabled: kind === "anpr",
      aiEnabled: kind === "anpr",
    }).returning())[0];
  if (kind === "anpr" && gate.cameraId !== camera.id) {
    await db.update(parkingGatesTable).set({ cameraId: camera.id }).where(eq(parkingGatesTable.id, gate.id));
  }
  res.json({
    camera: cameraView(camera),
    reachable,
    autoDetected: !parsed.explicit,
    message: reachable
      ? "Đã gắn camera và thấy hình."
      : "Đã gắn camera nhưng máy chủ chưa xem được hình. Kiểm tra lại địa chỉ, mật khẩu, hoặc mở cổng camera ra Internet.",
  });
});

// Detach a camera from the lane (its history is kept).
router.delete("/:gateId/camera", async (req, res): Promise<void> => {
  const gate = await loadManagedGate(req, res);
  if (!gate) return;
  const kind: CameraKind = req.query.kind === "overview" ? "overview" : "anpr";
  const cameras = await db.select().from(camerasTable).where(eq(camerasTable.lotId, gate.lotId));
  const camera = laneCameras(gate, cameras)[kind];
  if (camera) {
    await db.update(camerasTable).set({ gateId: null, rtspUrl: null, streamUrl: null, lprEnabled: false, status: "maintenance" })
      .where(eq(camerasTable.id, camera.id));
    if (gate.cameraId === camera.id) await db.update(parkingGatesTable).set({ cameraId: null }).where(eq(parkingGatesTable.id, gate.id));
  }
  res.json({ ok: true });
});

// Attach a barrier: pick the type and how it opens; an address only when it opens over the network.
router.put("/:gateId/barrier", async (req, res): Promise<void> => {
  const gate = await loadManagedGate(req, res);
  if (!gate) return;
  const kind = BARRIER_KINDS.find((item) => item.value === req.body?.kind);
  const method = BARRIER_OPEN_METHODS.find((item) => item.value === req.body?.openMethod);
  if (!kind || !method) {
    res.status(400).json({ error: "Hãy chọn loại barie và cách mở barie." });
    return;
  }
  const address = method.needsAddress ? parseControllerAddress(req.body?.address) : null;
  if (method.needsAddress && !address) {
    res.status(400).json({ error: "Bộ điều khiển qua mạng cần địa chỉ IP hoặc link mở, ví dụ 192.168.1.50 hoặc http://192.168.1.50/relay/1/on." });
    return;
  }
  const direction = laneDirection(gate);
  const values = {
    name: `Barie ${gate.name}`,
    model: kind.value,
    connectionType: method.value,
    protocol: method.value,
    ipAddress: method.needsAddress ? address : null,
    laneCode: gate.laneKey,
    laneDirection: direction,
  };
  const [current] = gate.deviceId
    ? await db.select().from(devicesTable).where(and(eq(devicesTable.id, gate.deviceId), eq(devicesTable.type, "barrier"))).limit(1)
    : [];
  const barrier = current
    ? (await db.update(devicesTable).set(values).where(eq(devicesTable.id, current.id)).returning())[0]
    : (await db.insert(devicesTable).values({
      ...values, deviceId: `LANE-${gate.id}-BARRIER-${Date.now().toString(36)}`, type: "barrier", lotId: gate.lotId, status: "offline",
    }).returning())[0];
  if (gate.deviceId !== barrier.id) {
    await db.update(parkingGatesTable).set({ deviceId: barrier.id }).where(eq(parkingGatesTable.id, gate.id));
  }
  res.json({ barrier: { id: barrier.id, kind: kind.value, openMethod: method.value, address: barrier.ipAddress } });
});

// Open the lane barrier once, to check the wiring and the on-site agent.
router.post("/:gateId/barrier/test-open", async (req, res): Promise<void> => {
  const gate = await loadManagedGate(req, res);
  if (!gate) return;
  const result = await requestBarrierOpen({ lotId: gate.lotId, gateId: gate.id, reason: "test", requestedBy: req.auth!.userId });
  res.status(result.status === "queued" ? 202 : 409).json(result);
});

export default router;
