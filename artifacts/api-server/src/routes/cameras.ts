import { Router } from "express";
import {
  db, camerasTable, lprLogsTable, parkingLotsTable, partnersTable, zonesTable,
} from "@workspace/db";
import {
  and, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, lte, lt, type SQL,
} from "drizzle-orm";
import {
  GetAnprEventParams,
  GetAnprEventResponse,
  ListAnprEventsQueryParams,
  ListAnprEventsResponse,
} from "@workspace/api-zod";
import { LOW_CONFIDENCE_THRESHOLD } from "../lib/anpr-confidence";

const router = Router();

function safeCamera<T extends { rtspUrl?: string | null; streamUrl?: string | null }>(camera: T) {
  const { rtspUrl, streamUrl, ...publicFields } = camera;
  return { ...publicFields, streamConfigured: Boolean(rtspUrl || streamUrl) };
}

function recognitionStatus(confidence: number, sessionId: number | null) {
  if (confidence < LOW_CONFIDENCE_THRESHOLD) return "low_confidence" as const;
  return sessionId === null ? "unmatched" as const : "matched" as const;
}

function eventProjection(row: {
  id: number;
  cameraId: number;
  cameraName: string;
  lotId: number;
  lotName: string;
  partnerId: number;
  partnerName: string;
  plateNumber: string;
  confidence: number;
  eventType: string;
  imageUrl: string | null;
  sessionId: number | null;
  processedAt: Date;
}) {
  return {
    ...row,
    recognitionStatus: recognitionStatus(row.confidence, row.sessionId),
  };
}

function anprEventQuery() {
  return db.select({
    id: lprLogsTable.id,
    cameraId: lprLogsTable.cameraId,
    cameraName: camerasTable.name,
    lotId: lprLogsTable.lotId,
    lotName: parkingLotsTable.name,
    partnerId: parkingLotsTable.partnerId,
    partnerName: partnersTable.companyName,
    plateNumber: lprLogsTable.plateNumber,
    confidence: lprLogsTable.confidence,
    eventType: lprLogsTable.eventType,
    imageUrl: lprLogsTable.imageUrl,
    sessionId: lprLogsTable.sessionId,
    processedAt: lprLogsTable.processedAt,
  }).from(lprLogsTable)
    .innerJoin(camerasTable, eq(lprLogsTable.cameraId, camerasTable.id))
    .innerJoin(parkingLotsTable, eq(lprLogsTable.lotId, parkingLotsTable.id))
    .innerJoin(partnersTable, eq(parkingLotsTable.partnerId, partnersTable.id));
}

router.get("/anpr-events", async (req, res): Promise<void> => {
  const parsed = ListAnprEventsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const query = parsed.data;
  const auth = req.auth!;
  const fromDate = query.from ? new Date(query.from) : undefined;
  const toDate = query.to ? new Date(query.to) : undefined;
  if ((fromDate && Number.isNaN(fromDate.getTime())) || (toDate && Number.isNaN(toDate.getTime()))) {
    res.status(400).json({ error: "Thời gian phải theo định dạng ISO-8601 hợp lệ." });
    return;
  }
  if (fromDate && toDate && fromDate > toDate) {
    res.status(400).json({ error: "Thời điểm bắt đầu phải trước hoặc bằng thời điểm kết thúc." });
    return;
  }

  const allowedLotIds = auth.role === "super_admin" ? null : auth.allowedLotIds;
  if (allowedLotIds && allowedLotIds.length === 0) {
    res.json(ListAnprEventsResponse.parse({
      items: [], total: 0, page: query.page, pageSize: query.pageSize, pageCount: 0, cameras: [],
    }));
    return;
  }
  if (query.lotId && allowedLotIds && !allowedLotIds.includes(query.lotId)) {
    res.status(403).json({ error: "Bãi xe ngoài phạm vi được cấp." });
    return;
  }
  if (query.cameraId) {
    const [camera] = await db.select({ id: camerasTable.id, lotId: camerasTable.lotId })
      .from(camerasTable).where(eq(camerasTable.id, query.cameraId)).limit(1);
    if (!camera) {
      res.status(404).json({ error: "Không tìm thấy camera." });
      return;
    }
    if (allowedLotIds && !allowedLotIds.includes(camera.lotId)) {
      res.status(403).json({ error: "Camera ngoài phạm vi được cấp." });
      return;
    }
    if (query.lotId && camera.lotId !== query.lotId) {
      res.status(400).json({ error: "Camera không thuộc bãi xe đã chọn." });
      return;
    }
  }

  const predicates: SQL[] = [];
  if (allowedLotIds) predicates.push(inArray(lprLogsTable.lotId, allowedLotIds));
  if (query.lotId) predicates.push(eq(lprLogsTable.lotId, query.lotId));
  if (query.cameraId) predicates.push(eq(lprLogsTable.cameraId, query.cameraId));
  if (query.plateNumber) predicates.push(ilike(lprLogsTable.plateNumber, `%${query.plateNumber}%`));
  if (fromDate) predicates.push(gte(lprLogsTable.processedAt, fromDate));
  if (toDate) predicates.push(lte(lprLogsTable.processedAt, toDate));
  if (query.recognitionStatus === "matched") {
    predicates.push(gte(lprLogsTable.confidence, LOW_CONFIDENCE_THRESHOLD), isNotNull(lprLogsTable.sessionId));
  } else if (query.recognitionStatus === "unmatched") {
    predicates.push(gte(lprLogsTable.confidence, LOW_CONFIDENCE_THRESHOLD), isNull(lprLogsTable.sessionId));
  } else if (query.recognitionStatus === "low_confidence") {
    predicates.push(lt(lprLogsTable.confidence, LOW_CONFIDENCE_THRESHOLD));
  }
  const where = predicates.length ? and(...predicates) : undefined;

  const [totalRow] = await db.select({ total: count() })
    .from(lprLogsTable)
    .innerJoin(camerasTable, eq(lprLogsTable.cameraId, camerasTable.id))
    .innerJoin(parkingLotsTable, eq(lprLogsTable.lotId, parkingLotsTable.id))
    .innerJoin(partnersTable, eq(parkingLotsTable.partnerId, partnersTable.id))
    .where(where);
  const rows = await anprEventQuery().where(where)
    .orderBy(desc(lprLogsTable.processedAt), desc(lprLogsTable.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  const cameraPredicates = allowedLotIds ? [inArray(camerasTable.lotId, allowedLotIds)] : [];
  if (query.lotId) cameraPredicates.push(eq(camerasTable.lotId, query.lotId));
  const cameras = cameraPredicates.length
    ? await db.select({ id: camerasTable.id, name: camerasTable.name, lotId: camerasTable.lotId })
      .from(camerasTable).where(and(...cameraPredicates)).orderBy(camerasTable.name)
    : await db.select({ id: camerasTable.id, name: camerasTable.name, lotId: camerasTable.lotId })
      .from(camerasTable).orderBy(camerasTable.name);
  const total = Number(totalRow?.total ?? 0);
  res.json(ListAnprEventsResponse.parse({
    items: rows.map(eventProjection),
    total,
    page: query.page,
    pageSize: query.pageSize,
    pageCount: Math.ceil(total / query.pageSize),
    cameras,
  }));
});

router.get("/anpr-events/:id", async (req, res): Promise<void> => {
  const params = GetAnprEventParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const auth = req.auth!;
  const scopePredicate = auth.role === "super_admin" ? undefined : inArray(lprLogsTable.lotId, auth.allowedLotIds);
  const [event] = await anprEventQuery()
    .where(scopePredicate
      ? and(eq(lprLogsTable.id, params.data.id), scopePredicate)
      : eq(lprLogsTable.id, params.data.id))
    .limit(1);
  if (!event) {
    res.status(404).json({ error: "Không tìm thấy sự kiện ANPR." });
    return;
  }
  res.json(GetAnprEventResponse.parse(eventProjection(event)));
});

router.get("/", async (req, res) => {
  try {
    const { lotId, status } = req.query;
    let cameras = await db.select().from(camerasTable).orderBy(camerasTable.name);
    if (req.auth?.role === "technical_admin") cameras = cameras.filter(c => req.auth?.allowedLotIds.includes(c.lotId));
    if (lotId) cameras = cameras.filter(c => c.lotId === parseInt(lotId as string));
    if (status && status !== "all") cameras = cameras.filter(c => c.status === status);

    const lots = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable);
    const lotMap = Object.fromEntries(lots.map(l => [l.id, l.name]));
    const zones = await db.select({ id: zonesTable.id, name: zonesTable.name }).from(zonesTable);
    const zoneMap = Object.fromEntries(zones.map(z => [z.id, z.name]));

    const result = cameras.map(c => safeCamera({
      ...c,
      lotName: lotMap[c.lotId] || "N/A",
      zoneName: c.zoneId ? (zoneMap[c.zoneId] || "N/A") : null,
    }));
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch cameras" });
  }
});

router.get("/stats", async (req, res) => {
  try {
    let cameras = await db.select().from(camerasTable);
    if (req.auth?.role === "technical_admin") cameras = cameras.filter(c => req.auth?.allowedLotIds.includes(c.lotId));
    res.json({
      total: cameras.length,
      online: cameras.filter(c => c.status === "online").length,
      offline: cameras.filter(c => c.status === "offline").length,
      error: cameras.filter(c => c.status === "error").length,
      aiEnabled: cameras.filter(c => c.aiEnabled).length,
      lprEnabled: cameras.filter(c => c.lprEnabled).length,
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch camera stats" });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const camera = await db.select().from(camerasTable).where(eq(camerasTable.id, parseInt(req.params.id)));
    if (!camera.length) {
      res.status(404).json({ error: "Camera not found" });
      return;
    }
    if (req.auth?.role === "technical_admin" && !req.auth.allowedLotIds.includes(camera[0].lotId)) {
      res.status(403).json({ error: "Installation scope violation." });
      return;
    }
    res.json(safeCamera(camera[0]));
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch camera" });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const { lotId, zoneId, gateId, name, streamUrl, rtspUrl, position, resolution, fps, aiEnabled, lprEnabled, nightVision, ipAddress, model, manufacturer } = req.body;
    if (!lotId || !name) {
      res.status(400).json({ error: "lotId and name are required" });
      return;
    }
    const [camera] = await db.insert(camerasTable).values({
      lotId: parseInt(lotId), zoneId: zoneId ? parseInt(zoneId) : null,
      gateId: gateId ? parseInt(gateId) : null, name, streamUrl, rtspUrl,
      position: position || "monitoring", resolution: resolution || "1080p",
      fps: fps || 25, aiEnabled: aiEnabled !== false, lprEnabled: lprEnabled !== false,
      nightVision: nightVision !== false, ipAddress, model, manufacturer,
      status: "online", lastOnline: new Date(),
    }).returning();
    res.status(201).json(safeCamera(camera));
  } catch (err) {
    res.status(500).json({ error: "Failed to create camera" });
  }
});

router.patch("/:id", async (req, res): Promise<void> => {
  try {
    const updates: Record<string, unknown> = {};
    const fields = ["name", "streamUrl", "rtspUrl", "position", "resolution", "fps", "aiEnabled", "lprEnabled", "nightVision", "status", "ipAddress", "model", "manufacturer"];
    fields.forEach(f => { if (req.body[f] !== undefined) updates[f] = req.body[f]; });
    const [camera] = await db.update(camerasTable).set(updates).where(eq(camerasTable.id, parseInt(req.params.id))).returning();
    if (!camera) {
      res.status(404).json({ error: "Camera not found" });
      return;
    }
    res.json(safeCamera(camera));
  } catch (err) {
    res.status(500).json({ error: "Failed to update camera" });
  }
});

router.delete("/:id", async (req, res) => {
  try {
    await db.delete(camerasTable).where(eq(camerasTable.id, parseInt(req.params.id)));
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete camera" });
  }
});

export default router;
