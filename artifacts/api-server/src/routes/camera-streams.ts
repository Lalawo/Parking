import { createHmac, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { Router } from "express";
import { and, asc, eq, or } from "drizzle-orm";
import { camerasTable, db, parkingGatesTable } from "@workspace/db";
import { requireAuth } from "../lib/auth-middleware";

const router = Router();
const ticketLifetimeMs = 60_000;
const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";

function signTicket(cameraId: number, userId: number) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required for camera playback tickets.");
  const payload = Buffer.from(JSON.stringify({ cameraId, userId, exp: Date.now() + ticketLifetimeMs })).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function readTicket(ticket: unknown, cameraId: number): boolean {
  if (typeof ticket !== "string") return false;
  const secret = process.env.SESSION_SECRET;
  if (!secret) return false;
  const [payload, signature] = ticket.split(".");
  if (!payload || !signature) return false;
  const expected = createHmac("sha256", secret).update(payload).digest();
  let received: Buffer;
  try { received = Buffer.from(signature, "base64url"); } catch { return false; }
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return claims.cameraId === cameraId && Number.isSafeInteger(claims.userId) && claims.exp > Date.now();
  } catch { return false; }
}

router.get("/lane", requireAuth, async (req, res): Promise<void> => {
  const auth = req.auth!;
  const lotId = Number(req.query.lotId);
  const direction = req.query.direction;
  const laneKey = typeof req.query.laneKey === "string" ? req.query.laneKey : null;
  if (!["super_admin", "lot_admin", "staff", "technical_admin"].includes(auth.role)) {
    res.status(403).json({ error: "Vai trò không được xem luồng camera." });
    return;
  }
  if (!Number.isSafeInteger(lotId) || lotId < 1 || (direction !== "entry" && direction !== "exit")) {
    res.status(400).json({ error: "Bãi xe hoặc hướng làn không hợp lệ." });
    return;
  }
  if (auth.role !== "super_admin" && !auth.allowedLotIds.includes(lotId)) {
    res.status(403).json({ error: "Bãi xe ngoài phạm vi được cấp." });
    return;
  }
  if (auth.role === "staff" && (!laneKey || !auth.assignedLanes.some((assigned) => assigned === laneKey))) {
    res.status(403).json({ error: "Làn xe ngoài phạm vi được cấp." });
    return;
  }
  if (laneKey && Number(laneKey.split(":")[0]) !== lotId) {
    res.status(400).json({ error: "Làn xe không thuộc bãi đã chọn." });
    return;
  }

  const gates = await db.select().from(parkingGatesTable)
    .where(and(eq(parkingGatesTable.lotId, lotId), or(eq(parkingGatesTable.gateType, direction), eq(parkingGatesTable.gateType, "both"))))
    .orderBy(asc(parkingGatesTable.id));
  const selectedGate = laneKey
    ? gates.find((gate) => gate.laneKey === laneKey)
    : gates.find((gate) => gate.gateType === direction) ?? gates[0];
  if (!selectedGate) {
    res.json({ cameras: [] });
    return;
  }
  const lotCameras = await db.select().from(camerasTable).where(eq(camerasTable.lotId, lotId)).orderBy(asc(camerasTable.id));
  const anpr = lotCameras.find((camera) => camera.position === direction && camera.lprEnabled &&
    (camera.gateId === selectedGate.id || (selectedGate.cameraId === camera.id)));
  const overview = lotCameras.find((camera) => (camera.position === "monitoring" || camera.position === "overview") &&
    (camera.gateId === selectedGate.id || (anpr?.zoneId != null && camera.zoneId === anpr.zoneId)));
  const cameras = [
    { kind: "ANPR", camera: anpr },
    { kind: "OVERVIEW", camera: overview },
  ].map(({ kind, camera }) => {
    let streamUrl: string | null = null;
    if (camera && (camera.rtspUrl || camera.streamUrl)) {
      try {
        const ticket = signTicket(camera.id, auth.userId);
        streamUrl = `/api/camera-streams/${camera.id}/stream?ticket=${encodeURIComponent(ticket)}`;
      } catch {
        res.status(503).json({ error: "Dịch vụ phát video chưa được cấu hình an toàn." });
        return null;
      }
    }
    return { kind, id: camera?.id ?? null, name: camera?.name ?? null, streamUrl };
  }).filter((camera) => camera !== null);
  if (res.headersSent) return;
  res.setHeader("Cache-Control", "no-store");
  res.json({ cameras });
});

router.get("/:id/stream", async (req, res): Promise<void> => {
  const cameraId = Number(req.params.id);
  if (!Number.isSafeInteger(cameraId) || cameraId < 1 || !readTicket(req.query.ticket, cameraId)) {
    res.status(401).end();
    return;
  }
  const [camera] = await db.select({
    rtspUrl: camerasTable.rtspUrl,
    streamUrl: camerasTable.streamUrl,
    fps: camerasTable.fps,
  }).from(camerasTable).where(eq(camerasTable.id, cameraId)).limit(1);
  const source = camera?.rtspUrl || camera?.streamUrl;
  if (!source) {
    res.status(404).end();
    return;
  }
  let parsed: URL;
  try { parsed = new URL(source); } catch { res.status(422).end(); return; }
  if (!["rtsp:", "rtsps:", "http:", "https:"].includes(parsed.protocol)) {
    res.status(422).end();
    return;
  }

  const args = [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-rw_timeout", "5000000",
    ...(parsed.protocol.startsWith("rtsp") ? ["-rtsp_transport", "tcp"] : []),
    "-i", source, "-an", "-vf", "fps=8,scale=w='min(960,iw)':h=-2",
    "-q:v", "6", "-f", "mpjpeg", "-boundary_tag", "ffmpeg", "pipe:1",
  ];
  const process = spawn(ffmpeg, args, { stdio: ["ignore", "pipe", "ignore"] });
  const stopProcess = () => {
    if (process.exitCode === null && process.signalCode === null) {
      try { process.kill("SIGTERM"); } catch { /* process already exited */ }
    }
  };
  let started = false;
  const connectTimeout = setTimeout(() => {
    if (!started) {
      stopProcess();
      if (!res.headersSent) res.status(504).end();
    }
  }, 12_000);
  process.stdout.on("data", (chunk: Buffer) => {
    if (!started) {
      started = true;
      clearTimeout(connectTimeout);
      res.status(200).setHeader("Content-Type", "multipart/x-mixed-replace; boundary=ffmpeg");
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.setHeader("X-Content-Type-Options", "nosniff");
    }
    if (!res.write(chunk)) {
      process.stdout.pause();
      res.once("drain", () => process.stdout.resume());
    }
  });
  process.on("error", () => {
    clearTimeout(connectTimeout);
    if (!res.headersSent) res.status(503).end();
  });
  process.on("close", () => {
    clearTimeout(connectTimeout);
    if (!res.writableEnded) res.end();
  });
  res.on("close", () => {
    clearTimeout(connectTimeout);
    stopProcess();
  });
});

export default router;
