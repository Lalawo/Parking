import { Router } from "express";
import { db, zonesTable, parkingLotsTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const router = Router();

/** Site Admins may only manage zones of their assigned lot. */
function zoneLotAllowed(req: any, lotId: number) {
  if (req.auth?.role === "super_admin") return true;
  if (req.auth?.role === "lot_admin") return lotId === req.auth.parkingLotId && req.auth.allowedLotIds.includes(lotId);
  return false;
}

router.get("/", async (req, res) => {
  try {
    const { lotId } = req.query;
    let zones = await db.select().from(zonesTable).orderBy(zonesTable.name);
    if (req.auth?.role === "lot_admin" || req.auth?.role === "staff") {
      const assignedLotId = req.auth.parkingLotId;
      if (!assignedLotId || !req.auth.allowedLotIds.includes(assignedLotId) ||
        lotId !== undefined && Number(lotId) !== assignedLotId) {
        res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi được cấp." });
        return;
      }
      zones = zones.filter((zone) => zone.lotId === assignedLotId);
    }
    if (lotId) zones = zones.filter(z => z.lotId === parseInt(lotId as string));

    const lots = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable);
    const lotMap = Object.fromEntries(lots.map(l => [l.id, l.name]));

    const result = zones.map(z => ({ ...z, lotName: lotMap[z.lotId] || "N/A" }));
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch zones" });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const zone = await db.select().from(zonesTable).where(eq(zonesTable.id, parseInt(req.params.id)));
    if (!zone.length) {
      res.status(404).json({ error: "Zone not found" });
      return;
    }
    if ((req.auth?.role === "lot_admin" || req.auth?.role === "staff") &&
      (!req.auth.parkingLotId || zone[0]!.lotId !== req.auth.parkingLotId || !req.auth.allowedLotIds.includes(zone[0]!.lotId))) {
      res.status(404).json({ error: "Zone not found" });
      return;
    }
    res.json(zone[0]);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch zone" });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const { name, floor, zoneType, capacity, motorbikeCapacity, carCapacity, description } = req.body;
    const lotId = req.auth?.role === "lot_admin" ? req.auth.parkingLotId : req.body?.lotId;
    if (!lotId || !name) {
      res.status(400).json({ error: "lotId and name are required" });
      return;
    }
    if (!zoneLotAllowed(req, Number(lotId))) { res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi được cấp." }); return; }
    const [zone] = await db.insert(zonesTable).values({
      lotId: parseInt(lotId), name, floor: floor || "1", zoneType: zoneType || "indoor",
      capacity: capacity || 0, motorbikeCapacity: motorbikeCapacity || 0,
      carCapacity: carCapacity || 0, description
    }).returning();
    res.status(201).json(zone);
  } catch (err) {
    res.status(500).json({ error: "Failed to create zone" });
  }
});

router.patch("/:id", async (req, res): Promise<void> => {
  try {
    const { name, floor, zoneType, capacity, motorbikeCapacity, carCapacity, description } = req.body;
    const [current] = await db.select({ lotId: zonesTable.lotId }).from(zonesTable).where(eq(zonesTable.id, parseInt(req.params.id))).limit(1);
    if (!current || !zoneLotAllowed(req, current.lotId)) { res.status(404).json({ error: "Zone not found" }); return; }
    const [zone] = await db.update(zonesTable).set({ name, floor, zoneType, capacity, motorbikeCapacity, carCapacity, description })
      .where(eq(zonesTable.id, parseInt(req.params.id))).returning();
    if (!zone) {
      res.status(404).json({ error: "Zone not found" });
      return;
    }
    res.json(zone);
  } catch (err) {
    res.status(500).json({ error: "Failed to update zone" });
  }
});

router.delete("/:id", async (req, res) => {
  try {
    const [current] = await db.select({ lotId: zonesTable.lotId }).from(zonesTable).where(eq(zonesTable.id, parseInt(req.params.id))).limit(1);
    if (!current || !zoneLotAllowed(req, current.lotId)) { res.status(404).json({ error: "Zone not found" }); return; }
    await db.delete(zonesTable).where(eq(zonesTable.id, parseInt(req.params.id)));
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete zone" });
  }
});

export default router;
