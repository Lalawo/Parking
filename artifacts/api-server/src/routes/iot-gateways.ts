import { Router } from "express";
import { and, count, eq, inArray } from "drizzle-orm";
import { z } from "zod/v4";
import { db, devicesTable, iotGatewaysTable, parkingLotsTable } from "@workspace/db";

const router = Router();
const gatewayStatuses = ["online", "offline", "error", "maintenance"] as const;
const gatewayCreateSchema = z.object({
  lotId: z.number().int().positive(),
  name: z.string().trim().min(1).max(120),
  serialNumber: z.string().trim().min(1).max(120),
  ipAddress: z.string().trim().max(100).nullable().optional(),
  macAddress: z.string().trim().max(100).nullable().optional(),
  firmwareVersion: z.string().trim().max(80).optional(),
  model: z.string().trim().max(120).nullable().optional(),
  manufacturer: z.string().trim().max(120).optional(),
  mqttTopic: z.string().trim().max(255).nullable().optional(),
});
const gatewayUpdateSchema = gatewayCreateSchema.omit({ lotId: true, serialNumber: true }).partial().extend({
  status: z.enum(["offline", "maintenance"]).optional(),
});

function canReadGateways(role: string | undefined): boolean {
  return role === "super_admin" || role === "technical_admin";
}

router.get("/", async (req, res): Promise<void> => {
  if (!canReadGateways(req.auth?.role)) {
    res.status(403).json({ error: "Chỉ Super Admin hoặc kỹ thuật được phân công mới được xem gateway." });
    return;
  }
  const lotId = req.query.lotId === undefined ? undefined : Number(req.query.lotId);
  const status = req.query.status;
  if (lotId !== undefined && (!Number.isSafeInteger(lotId) || lotId < 1)) {
    res.status(400).json({ error: "Mã bãi không hợp lệ." });
    return;
  }
  if (status !== undefined && status !== "all" && (typeof status !== "string" || !gatewayStatuses.includes(status as typeof gatewayStatuses[number]))) {
    res.status(400).json({ error: "Trạng thái gateway không hợp lệ." });
    return;
  }
  if (req.auth?.role === "technical_admin" && lotId !== undefined && !req.auth.allowedLotIds.includes(lotId)) {
    res.status(403).json({ error: "Bãi nằm ngoài phạm vi kỹ thuật được phân công." });
    return;
  }
  try {
    const filters = [];
    if (req.auth?.role === "technical_admin") {
      if (req.auth.allowedLotIds.length === 0) {
        res.json([]);
        return;
      }
      filters.push(inArray(iotGatewaysTable.lotId, req.auth.allowedLotIds));
      if (lotId !== undefined) filters.push(eq(iotGatewaysTable.lotId, lotId));
      if (status && status !== "all") filters.push(eq(iotGatewaysTable.status, status as typeof gatewayStatuses[number]));
      const scopedGateways = await db.select().from(iotGatewaysTable).where(and(...filters)).orderBy(iotGatewaysTable.name);
      const lots = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable);
      const lotMap = new Map(lots.map((lot) => [lot.id, lot.name]));
      const result = await Promise.all(scopedGateways.map(async (gateway) => {
        const [deviceCount] = await db.select({ count: count() }).from(devicesTable).where(eq(devicesTable.lotId, gateway.lotId));
        return { ...gateway, lotName: lotMap.get(gateway.lotId) ?? "Chưa xác định", connectedDevices: gateway.connectedDevices, deviceCount: deviceCount?.count ?? 0 };
      }));
      res.setHeader("Cache-Control", "no-store");
      res.json(result);
      return;
    }
    if (lotId !== undefined) filters.push(eq(iotGatewaysTable.lotId, lotId));
    if (status && status !== "all") filters.push(eq(iotGatewaysTable.status, status as typeof gatewayStatuses[number]));
    const gateways = await db.select().from(iotGatewaysTable)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(iotGatewaysTable.name);
    const lots = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable);
    const lotMap = new Map(lots.map((lot) => [lot.id, lot.name]));
    const result = await Promise.all(gateways.map(async (gateway) => {
      const [deviceCount] = await db.select({ count: count() }).from(devicesTable).where(eq(devicesTable.lotId, gateway.lotId));
      return { ...gateway, lotName: lotMap.get(gateway.lotId) ?? "Chưa xác định", deviceCount: deviceCount?.count ?? 0 };
    }));
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  } catch (error) {
    req.log.error({ err: error }, "list IoT gateways failed");
    res.status(500).json({ error: "Không tải được danh sách gateway." });
  }
});

router.get("/stats", async (req, res): Promise<void> => {
  if (!canReadGateways(req.auth?.role)) {
    res.status(403).json({ error: "Không đủ quyền xem thống kê gateway." });
    return;
  }
  try {
    let gateways = await db.select().from(iotGatewaysTable);
    if (req.auth?.role === "technical_admin") gateways = gateways.filter((gateway) => req.auth!.allowedLotIds.includes(gateway.lotId));
    res.setHeader("Cache-Control", "no-store");
    res.json({
      total: gateways.length,
      online: gateways.filter((gateway) => gateway.status === "online").length,
      offline: gateways.filter((gateway) => gateway.status === "offline").length,
      error: gateways.filter((gateway) => gateway.status === "error").length,
      maintenance: gateways.filter((gateway) => gateway.status === "maintenance").length,
    });
  } catch (error) {
    req.log.error({ err: error }, "get IoT gateway stats failed");
    res.status(500).json({ error: "Không tải được thống kê gateway." });
  }
});

router.post("/", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được đăng ký gateway." });
    return;
  }
  const parsed = gatewayCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Thông tin gateway chưa hợp lệ.", details: parsed.error.flatten() });
    return;
  }
  try {
    const [lot] = await db.select({ id: parkingLotsTable.id, status: parkingLotsTable.status })
      .from(parkingLotsTable).where(eq(parkingLotsTable.id, parsed.data.lotId)).limit(1);
    // A lot being deployed (pending approval) gets its Edge / gateway installed before it is activated.
    if (!lot || !["active", "pending", "maintenance"].includes(lot.status)) {
      res.status(400).json({ error: "Chỉ đăng ký gateway vào bãi đang hoạt động hoặc đang triển khai." });
      return;
    }
    const [gateway] = await db.insert(iotGatewaysTable).values({
      lotId: parsed.data.lotId,
      name: parsed.data.name,
      serialNumber: parsed.data.serialNumber,
      ipAddress: parsed.data.ipAddress || null,
      macAddress: parsed.data.macAddress || null,
      firmwareVersion: parsed.data.firmwareVersion ?? "",
      model: parsed.data.model || null,
      manufacturer: parsed.data.manufacturer ?? "",
      mqttTopic: parsed.data.mqttTopic || null,
      status: "offline",
      connectedDevices: 0,
      cpuUsage: 0,
      memoryUsage: 0,
      temperature: 0,
      uptime: 0,
      lastHeartbeat: null,
    }).returning();
    res.status(201).json(gateway);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      res.status(409).json({ error: "Serial gateway đã được đăng ký." });
      return;
    }
    req.log.error({ err: error }, "register IoT gateway failed");
    res.status(500).json({ error: "Không đăng ký được gateway." });
  }
});

router.patch("/:id", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được sửa hồ sơ gateway." });
    return;
  }
  const id = Number(req.params.id);
  const parsed = gatewayUpdateSchema.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
    res.status(400).json({ error: "Mã hoặc thông tin cập nhật gateway không hợp lệ." });
    return;
  }
  try {
    const [gateway] = await db.update(iotGatewaysTable).set(parsed.data).where(eq(iotGatewaysTable.id, id)).returning();
    if (!gateway) {
      res.status(404).json({ error: "Không tìm thấy gateway." });
      return;
    }
    res.json(gateway);
  } catch (error) {
    req.log.error({ err: error, gatewayId: id }, "update IoT gateway failed");
    res.status(500).json({ error: "Không cập nhật được gateway." });
  }
});

router.delete("/:id", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được gỡ gateway." });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ error: "Mã gateway không hợp lệ." });
    return;
  }
  try {
    const [gateway] = await db.select({ id: iotGatewaysTable.id }).from(iotGatewaysTable).where(eq(iotGatewaysTable.id, id)).limit(1);
    if (!gateway) {
      res.status(404).json({ error: "Không tìm thấy gateway." });
      return;
    }
    await db.delete(iotGatewaysTable).where(eq(iotGatewaysTable.id, id));
    res.json({ success: true });
  } catch (error) {
    req.log.error({ err: error, gatewayId: id }, "delete IoT gateway failed");
    res.status(500).json({ error: "Không gỡ được gateway." });
  }
});

export default router;
