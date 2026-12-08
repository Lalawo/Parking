import { Router, type Request, type Response } from "express";
import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import {
  db, parkingLotDeviceRequirementsTable, parkingLotModelsTable, parkingLotsTable, partnersTable, platformMasterRecordHistoryTable, platformMasterRecordsTable,
  systemLogsTable, usersTable,
} from "@workspace/db";
import {
  applyParkingModel, assignRequirement, DeploymentError, generateModelDraft, linkLotToSite, loadDeployment, modelPreview, publishedModelCatalog, regenerateRequirements,
} from "../lib/parking-lot-deployment";
import { laneAssignmentImpact } from "./parking-lots";
import { deleteStock, listStock, registerStock, StockError, updateStock } from "../lib/device-stock";

/**
 * Site and Parking Lot deployment (Super Admin, 04 · Site & Parking Lot Management), mounted at
 * /api/platform-admin/site-deployment. Step 1 Site → 2 lot and Parking Model → 3 lanes → 4 device list →
 * 5 device assignment → 6 device configuration → 7 commissioning.
 */
const router = Router();

function superAdminOnly(req: Request, res: Response) {
  if (req.auth?.role === "super_admin") return true;
  res.status(403).json({ error: "Chỉ Super Admin được triển khai Site và bãi xe." });
  return false;
}

function positiveId(value: unknown) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function fail(req: Request, res: Response, error: unknown, what: string) {
  if (error instanceof DeploymentError) return void res.status(error.status).json({ error: error.message, details: error.details });
  if (error instanceof StockError) return void res.status(error.status).json({ error: error.message });
  req.log.error({ err: error }, what);
  res.status(500).json({ error: "Lỗi máy chủ, thử lại sau." });
}

const actorOf = (req: Request) => req.auth?.userId ?? null;

/** Published Parking Models with their lot type, lane mode, access methods and device requirements resolved. */
router.get("/models", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  try {
    res.json(await publishedModelCatalog());
  } catch (error) { fail(req, res, error, "deployment models failed"); }
});

/**
 * 5.1 Parking Model generator: { parkingLotTypeId, laneModeId, operationModelId } → proposed code, name, attributes and
 * preview of a new model. Saves nothing.
 */
router.post("/model-draft", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  try {
    res.json(await generateModelDraft((req.body ?? {}) as Record<string, unknown>));
  } catch (error) { fail(req, res, error, "parking model draft failed"); }
});

/** Preview of gates, lanes and device slots of a model ({ modelRecordId } or { attributes }), for { entryLanes, exitLanes } when flexible. */
router.post("/model-preview", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  try {
    res.json(await modelPreview((req.body ?? {}) as Record<string, unknown>));
  } catch (error) { fail(req, res, error, "parking model preview failed"); }
});

/** Lots with their Site, model and how far the device list is filled, for choosing which lot to work on. */
router.get("/lots", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  try {
    const lots = await db.select({
      id: parkingLotsTable.id, name: parkingLotsTable.name, status: parkingLotsTable.status, partnerId: parkingLotsTable.partnerId, partnerName: partnersTable.companyName,
      parkingMode: parkingLotsTable.parkingMode, entryLaneCount: parkingLotsTable.entryLaneCount, exitLaneCount: parkingLotsTable.exitLaneCount,
      modelCode: parkingLotModelsTable.modelCode, modelName: parkingLotModelsTable.modelName, modelVersion: parkingLotModelsTable.modelVersion,
    }).from(parkingLotsTable).innerJoin(partnersTable, eq(partnersTable.id, parkingLotsTable.partnerId))
      .leftJoin(parkingLotModelsTable, eq(parkingLotModelsTable.lotId, parkingLotsTable.id)).orderBy(asc(parkingLotsTable.name));
    const totals = await db.select({
      lotId: parkingLotDeviceRequirementsTable.lotId, lines: count(),
      required: sql<number>`count(*) filter (where ${parkingLotDeviceRequirementsTable.required})`,
      assigned: sql<number>`count(*) filter (where ${parkingLotDeviceRequirementsTable.required} and (${parkingLotDeviceRequirementsTable.assignedDeviceId} is not null or ${parkingLotDeviceRequirementsTable.assignedGatewayId} is not null))`,
    }).from(parkingLotDeviceRequirementsTable).groupBy(parkingLotDeviceRequirementsTable.lotId);
    const byLot = new Map(totals.map((row) => [row.lotId, { lines: Number(row.lines), required: Number(row.required), assigned: Number(row.assigned) }]));
    const sites = await db.select({ attributes: platformMasterRecordsTable.attributes }).from(platformMasterRecordsTable)
      .where(and(eq(platformMasterRecordsTable.moduleKey, "site-lot-assignment"), isNull(platformMasterRecordsTable.archivedAt)));
    const siteRecords = await db.select({ id: platformMasterRecordsTable.id, name: platformMasterRecordsTable.name }).from(platformMasterRecordsTable)
      .where(and(eq(platformMasterRecordsTable.moduleKey, "site"), isNull(platformMasterRecordsTable.archivedAt)));
    const siteName = new Map(siteRecords.map((row) => [row.id, row.name]));
    const siteOfLot = new Map(sites.map((row) => {
      const attributes = (row.attributes ?? {}) as Record<string, unknown>;
      const siteId = Number(attributes.siteId);
      return [Number(attributes.lotId), { siteId: siteName.has(siteId) ? siteId : null, siteName: siteName.get(siteId) ?? null }] as const;
    }));
    res.json(lots.map((lot) => ({ ...lot, ...(siteOfLot.get(lot.id) ?? { siteId: null, siteName: null }), requirements: byLot.get(lot.id) ?? { lines: 0, required: 0, assigned: 0 } })));
  } catch (error) { fail(req, res, error, "deployment lots failed"); }
});

router.get("/lots/:lotId", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const lotId = positiveId(req.params.lotId);
  if (!lotId) return void res.status(400).json({ error: "Mã bãi không hợp lệ." });
  try {
    const deployment = await loadDeployment(lotId);
    if (!deployment) return void res.status(404).json({ error: "Không tìm thấy bãi xe." });
    res.setHeader("Cache-Control", "no-store");
    res.json(deployment);
  } catch (error) { fail(req, res, error, "deployment load failed"); }
});

/** Step 1: the Site a lot belongs to. */
router.post("/lots/:lotId/site", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const lotId = positiveId(req.params.lotId);
  const siteId = positiveId(req.body?.siteId);
  if (!lotId || !siteId) return void res.status(400).json({ error: "Chọn Site và bãi xe." });
  try {
    res.json(await linkLotToSite(lotId, siteId, actorOf(req)));
  } catch (error) { fail(req, res, error, "deployment site link failed"); }
});

/** Steps 2–4: apply a published Parking Model: Parking Mode, lanes and the device list. */
router.post("/lots/:lotId/model", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const lotId = positiveId(req.params.lotId);
  const modelRecordId = positiveId(req.body?.modelRecordId);
  if (!lotId || !modelRecordId) return void res.status(400).json({ error: "Chọn Parking Model." });
  try {
    res.json(await applyParkingModel({
      lotId, modelRecordId, entryLanes: req.body?.entryLanes, exitLanes: req.body?.exitLanes, actorUserId: actorOf(req),
      laneImpact: (id, entry, exit, tx) => laneAssignmentImpact(id, entry, exit, tx),
    }));
  } catch (error) { fail(req, res, error, "deployment model apply failed"); }
});

/** Step 4 again: rebuild the device list from the applied model, keeping assigned devices. */
router.post("/lots/:lotId/regenerate", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const lotId = positiveId(req.params.lotId);
  if (!lotId) return void res.status(400).json({ error: "Mã bãi không hợp lệ." });
  try {
    res.json(await regenerateRequirements(lotId, actorOf(req)));
  } catch (error) { fail(req, res, error, "deployment regenerate failed"); }
});

/** Device stock (Kho thiết bị): devices declared when bought, before any lot. `?status=in_stock|installed`. */
router.get("/stock", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  try {
    res.json(await listStock({ status: String(req.query.status ?? ""), deviceTypeCode: typeof req.query.deviceTypeCode === "string" ? req.query.deviceTypeCode : undefined }));
  } catch (error) { fail(req, res, error, "device stock list failed"); }
});

router.post("/stock", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  try {
    res.status(201).json(await registerStock(req.body ?? {}, actorOf(req)));
  } catch (error) { fail(req, res, error, "device stock register failed"); }
});

router.patch("/stock/:id", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const id = positiveId(req.params.id);
  if (!id) return void res.status(400).json({ error: "Mã không hợp lệ." });
  try {
    res.json(await updateStock(id, req.body ?? {}));
  } catch (error) { fail(req, res, error, "device stock update failed"); }
});

router.delete("/stock/:id", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const id = positiveId(req.params.id);
  if (!id) return void res.status(400).json({ error: "Mã không hợp lệ." });
  try {
    res.json(await deleteStock(id));
  } catch (error) { fail(req, res, error, "device stock delete failed"); }
});

/** Step 5: assign a device ({ deviceId }), Device Gateway ({ gatewayId }) or stock item ({ stockId }) to a line; all empty unassigns. */
router.put("/lots/:lotId/requirements/:id", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const lotId = positiveId(req.params.lotId);
  const id = positiveId(req.params.id);
  if (!lotId || !id) return void res.status(400).json({ error: "Mã không hợp lệ." });
  try {
    res.json(await assignRequirement(lotId, id, { deviceId: req.body?.deviceId, gatewayId: req.body?.gatewayId, stockId: req.body?.stockId }, actorOf(req)));
  } catch (error) { fail(req, res, error, "deployment assignment failed"); }
});

/**
 * Step 7: opens the commissioning case (master module "site-commissioning") for the lot, filled from the deployment,
 * or returns the one already open.
 */
router.post("/lots/:lotId/commissioning", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const lotId = positiveId(req.params.lotId);
  if (!lotId) return void res.status(400).json({ error: "Mã bãi không hợp lệ." });
  try {
    const deployment = await loadDeployment(lotId);
    if (!deployment) return void res.status(404).json({ error: "Không tìm thấy bãi xe." });
    if (!deployment.site) return void res.status(409).json({ error: "Gắn bãi vào một Site (bước 1) trước khi lập hồ sơ nghiệm thu." });
    const existing = await db.select().from(platformMasterRecordsTable).where(and(
      eq(platformMasterRecordsTable.moduleKey, "site-commissioning"), isNull(platformMasterRecordsTable.archivedAt),
      sql`(${platformMasterRecordsTable.attributes}->>'lotId')::text = ${String(lotId)}`,
    ));
    const open = existing.find((row) => row.status !== "closed" && row.status !== "rejected");
    if (open) return void res.json({ id: open.id, code: open.code, created: false });
    const [actor] = req.auth?.userId ? await db.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, req.auth.userId)).limit(1) : [];
    const { totals } = deployment;
    const attributes = {
      siteId: deployment.site.id, lotId, plannedDate: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), ownerName: actor?.name ?? "Super Admin",
      devicesInstalled: totals.required > 0 && totals.assignedRequired === totals.required,
      lanesTested: false, anprTested: false, paymentTested: false, syncTested: false, staffTrained: false, acceptanceSigned: false,
      note: `Parking Model ${deployment.model?.code ?? "—"} v${deployment.model?.version ?? "—"} · thiết bị bắt buộc đã gán ${totals.assignedRequired}/${totals.required}, đã cấu hình ${totals.configuredRequired}/${totals.required}, đang online ${totals.onlineRequired}/${totals.required}.`,
    };
    const code = `NT-${String(lotId).padStart(6, "0")}-${existing.length + 1}`;
    const record = await db.transaction(async (tx) => {
      const [created] = await tx.insert(platformMasterRecordsTable).values({
        moduleKey: "site-commissioning", code, name: `Nghiệm thu ${deployment.lot.name}`.slice(0, 200), status: "open", attributes,
      }).returning();
      await tx.insert(platformMasterRecordHistoryTable).values({
        recordId: created.id, moduleKey: created.moduleKey, version: created.version, action: "create",
        snapshot: { code: created.code, name: created.name, status: created.status, attributes: created.attributes, archived: false }, actorUserId: req.auth?.userId ?? null,
      });
      await tx.insert(systemLogsTable).values({
        userId: req.auth?.userId ?? null, action: "site_deployment.commissioning_opened", module: "platform_admin", entityType: "parking_lot", entityId: lotId,
        details: JSON.stringify({ code }), level: "info",
      });
      return created;
    });
    res.status(201).json({ id: record.id, code: record.code, created: true });
  } catch (error) { fail(req, res, error, "deployment commissioning failed"); }
});

export default router;
