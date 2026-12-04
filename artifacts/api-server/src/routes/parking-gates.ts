import { Router } from "express";
import { db, parkingGatesTable, parkingLotsTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const router = Router();

router.get("/", async (req, res) => {
  try {
    const { lotId } = req.query;
    let gates = await db.select().from(parkingGatesTable).orderBy(parkingGatesTable.name);
    if (req.auth?.role === "technical_admin") gates = gates.filter(g => req.auth?.allowedLotIds.includes(g.lotId));
    if (req.auth?.role === "lot_admin" || req.auth?.role === "staff") {
      const assignedLotId = req.auth.parkingLotId;
      if (!assignedLotId || !req.auth.allowedLotIds.includes(assignedLotId) ||
        lotId !== undefined && Number(lotId) !== assignedLotId) {
        res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi được cấp." });
        return;
      }
      gates = gates.filter((gate) => gate.lotId === assignedLotId);
    }
    if (lotId) gates = gates.filter(g => g.lotId === parseInt(lotId as string));
    const lots = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable);
    const lotMap = Object.fromEntries(lots.map(l => [l.id, l.name]));
    res.json(gates.map(g => ({ ...g, lotName: lotMap[g.lotId] || "N/A" })));
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch gates" });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const { lotId, name, gateType, deviceId, cameraId, laneKey, ipAddress, notes } = req.body;
    if (!lotId || !name) {
      res.status(400).json({ error: "lotId and name are required" });
      return;
    }
    const [gate] = await db.insert(parkingGatesTable).values({
      lotId: parseInt(lotId), name, gateType: gateType || "both",
      deviceId: deviceId ? parseInt(deviceId) : null,
      cameraId: cameraId ? parseInt(cameraId) : null,
      laneKey: typeof laneKey === "string" ? laneKey.trim() : null,
      ipAddress, notes, status: "closed"
    }).returning();
    res.status(201).json(gate);
  } catch (err) {
    res.status(500).json({ error: "Failed to create gate" });
  }
});

router.patch("/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  const { laneKey, deviceId } = req.body ?? {};
  if (!Number.isSafeInteger(id) || id < 1 || typeof laneKey !== "string" || !laneKey.trim()) {
    res.status(400).json({ error: "Cần cung cấp laneKey hợp lệ." });
    return;
  }
  const [gate] = await db.update(parkingGatesTable).set({
    laneKey: laneKey.trim(),
    deviceId: deviceId == null ? null : Number(deviceId),
  }).where(eq(parkingGatesTable.id, id)).returning();
  if (!gate) { res.status(404).json({ error: "Gate not found" }); return; }
  res.json(gate);
});

router.patch("/:id/status", async (req, res): Promise<void> => {
  try {
    const { status } = req.body;
    const [gate] = await db.update(parkingGatesTable).set({ status }).where(eq(parkingGatesTable.id, parseInt(req.params.id))).returning();
    if (!gate) {
      res.status(404).json({ error: "Gate not found" });
      return;
    }
    res.json(gate);
  } catch (err) {
    res.status(500).json({ error: "Failed to update gate status" });
  }
});

router.delete("/:id", async (req, res) => {
  try {
    await db.delete(parkingGatesTable).where(eq(parkingGatesTable.id, parseInt(req.params.id)));
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete gate" });
  }
});

export default router;
