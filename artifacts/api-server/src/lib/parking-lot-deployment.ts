import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import {
  camerasTable, db, deviceStockTable, devicesTable, iotGatewaysTable, parkingGatesTable, parkingLotDeviceRequirementsTable, parkingLotModelsTable, parkingLotsTable, partnersTable,
  platformMasterRecordHistoryTable, platformMasterRecordsTable, systemLogsTable,
} from "@workspace/db";
import { installStock, unwireLaneDevice, wireLaneDevice } from "./device-stock";
import { cameraPushKey } from "./lane-equipment";
import { ensureLotLanes } from "./lot-lanes";
import { logger } from "./logger";
import { ensurePlatformMasterSeed } from "./platform-master-seed";
import {
  carryAssignments, expandDeviceRequirements, inventorySourceFor, laneCountsFor, laneName, lanesOf, parkingModeFor, structurePreview, type CatalogEntry,
} from "./parking-lot-deployment-rules";
import { generateParkingModel, modelEnabled, type CatalogRecord } from "./parking-model-generator";
import { baseDeviceTemplate } from "./parking-model-matrix";
import { lanesFitModel } from "./parking-model-rules";

type MasterRecord = typeof platformMasterRecordsTable.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

export const DEPLOYMENT_MODES = ["SINGLE_LOCAL", "SITE_CORE_EDGE", "HIGH_AVAILABILITY", "MULTI_SITE"] as const;

const attrs = (record: MasterRecord | null | undefined) => ((record?.attributes ?? {}) as Record<string, unknown>);
const idList = (value: unknown) => Array.isArray(value) ? value.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0) : [];
const textOf = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;

/** "SINGLE_LOCAL · Một máy tại bãi" → "SINGLE_LOCAL". */
export function deploymentCodeOf(value: unknown) {
  const code = typeof value === "string" ? value.split("·")[0].trim().toUpperCase() : "";
  return (DEPLOYMENT_MODES as readonly string[]).includes(code) ? code as typeof DEPLOYMENT_MODES[number] : null;
}

async function recordsByIds(ex: Executor, ids: number[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map<number, MasterRecord>();
  const rows = await ex.select().from(platformMasterRecordsTable).where(inArray(platformMasterRecordsTable.id, unique));
  return new Map(rows.map((row) => [row.id, row]));
}

/** Every record a Parking Model refers to, by id: lot type, vehicle types, lane mode, access methods, device types and profiles. */
function modelReferences(ex: Executor, model: MasterRecord) {
  return modelReferencesOfAll(ex, [model]);
}

const capacityRows = (a: Record<string, unknown>) => Array.isArray(a.capacityByVehicle) ? a.capacityByVehicle as Array<Record<string, unknown>> : [];
const TWO_WHEEL_CATEGORIES = new Set(["VC-2W", "VC-3W"]);

/** The wheel group (vehicle-category record) a capacity row or reference points to: directly, or through a vehicle type. */
function groupOf(id: unknown, refs: Map<number, MasterRecord>) {
  const record = refs.get(Number(id));
  if (!record) return null;
  return record.moduleKey === "vehicle-type" ? refs.get(Number(attrs(record).categoryId)) ?? null : record;
}
const countsAsMotorbike = (group: MasterRecord | null) =>
  Boolean(group) && (textOf(attrs(group!).capacityClass) ? attrs(group!).capacityClass === "Xe máy" : TWO_WHEEL_CATEGORIES.has(group!.code));

/** Car and motorbike slots of a model from its capacity rows by wheel group (groups counted as "Xe máy" are motorbike slots), else its total as car slots. */
function capacityOf(a: Record<string, unknown>, refs: Map<number, MasterRecord>) {
  let car = 0;
  let motorbike = 0;
  for (const row of capacityRows(a)) {
    const slots = Number(row.slots);
    const group = groupOf(row.vehicleGroupId ?? row.vehicleTypeId, refs);
    if (!group || !(slots > 0)) continue;
    if (countsAsMotorbike(group)) motorbike += Math.round(slots); else car += Math.round(slots);
  }
  const total = Number(a.capacity) > 0 ? Math.round(Number(a.capacity)) : null;
  if (!car && !motorbike && total) car = total;
  return { capacity: total ?? car + motorbike, carCapacity: car, motorbikeCapacity: motorbike };
}

export type ModelSummary = {
  recordId: number; code: string; name: string; version: number; description: string | null; summary: string | null;
  parkingLotTypeId: number | null; parkingLotType: string | null; parkingLotTypeCode: string | null; parkingLotTypeOrder: number | null;
  laneModeId: number | null; laneModeCode: string | null; laneModeOrder: number | null; matrix: boolean;
  /** Offered when creating a lot: the Lane Type is one the Parking Lot Type enables. */
  enabled: boolean;
  operationModelId: number | null; operationModel: string | null; operationModelCode: string | null; laneMode: string | null; laneLayout: string | null; vehicleGroups: string[]; accessMethods: string[];
  entryLanes: number; exitLanes: number; flexibleLanes: boolean; parkingMode: string; deploymentMode: string | null;
  feeModel: string | null; accessControlMode: string | null; barrierRequirement: string | null;
  capacity: number; carCapacity: number; motorbikeCapacity: number;
  deviceRequirements: Array<{ deviceType: string; category: string | null; mandatory: boolean; quantityRule: string | null; quantity: number; scope: string | null; profile: string | null }>;
};

const orderOf = (value: unknown) => Number.isFinite(Number(value)) && value !== null && value !== "" ? Number(value) : null;

function summarize(model: MasterRecord, refs: Map<number, MasterRecord>): ModelSummary {
  const a = attrs(model);
  const name = (id: unknown) => refs.get(Number(id))?.name ?? null;
  const laneMode = refs.get(Number(a.laneModeId)) ?? null;
  const lotType = refs.get(Number(a.parkingLotTypeId)) ?? null;
  const lotTypes = new Map(lotType ? [[lotType.id, attrs(lotType)]] : []);
  const lanes = laneCountsFor(a, laneMode ? attrs(laneMode) : null, {}, null);
  const rows = Array.isArray(a.deviceRequirements) ? a.deviceRequirements as Array<Record<string, unknown>> : [];
  return {
    recordId: model.id, code: model.code, name: model.name, version: model.version,
    description: textOf(a.description), summary: textOf(a.summary),
    parkingLotTypeId: refs.get(Number(a.parkingLotTypeId))?.id ?? null,
    parkingLotType: name(a.parkingLotTypeId), parkingLotTypeCode: refs.get(Number(a.parkingLotTypeId))?.code ?? null,
    parkingLotTypeOrder: orderOf(attrs(lotType).sortOrder),
    laneModeId: laneMode?.id ?? null, laneModeCode: laneMode?.code ?? null, laneModeOrder: orderOf(attrs(laneMode).matrixNo), matrix: a.matrix === true,
    enabled: !lotType?.archivedAt && lotType?.status !== "inactive" && modelEnabled(a, lotTypes),
    operationModelId: refs.get(Number(a.operationModelId))?.id ?? null,
    operationModel: name(a.operationModelId), operationModelCode: refs.get(Number(a.operationModelId))?.code ?? null,
    laneMode: laneMode?.name ?? null, laneLayout: textOf(a.laneDirection) ?? textOf(attrs(laneMode).layout),
    vehicleGroups: [...new Set([...idList(a.vehicleGroupIds), ...idList(a.vehicleTypeIds)].map((id) => groupOf(id, refs)?.name).filter((value): value is string => Boolean(value)))],
    accessMethods: idList(a.accessMethodIds).map((id) => name(id)).filter((value): value is string => Boolean(value)),
    entryLanes: lanes.entry, exitLanes: lanes.exit, flexibleLanes: lanes.flexible, parkingMode: parkingModeFor(model.code, lanes.entry, lanes.exit),
    deploymentMode: deploymentCodeOf(a.deploymentMode), feeModel: textOf(a.feeModel), accessControlMode: textOf(a.accessControlMode),
    barrierRequirement: textOf(a.barrierRequirement),
    ...capacityOf(a, refs),
    deviceRequirements: rows.filter((row) => refs.has(Number(row.deviceTypeId))).map((row) => ({
      deviceType: name(row.deviceTypeId)!, category: textOf(attrs(refs.get(Number(row.deviceTypeId))).category),
      mandatory: row.mandatory !== false, quantityRule: textOf(row.quantityRule), quantity: Number(row.quantity) > 0 ? Number(row.quantity) : 1,
      scope: textOf(row.scope), profile: name(row.profileId),
    })),
  };
}

/** Published Parking Models a lot can be built from: the built-in MODE_1..CUSTOM, the matrix and every model Super Admin published. */
export async function publishedModelCatalog(): Promise<ModelSummary[]> {
  await ensurePlatformMasterSeed();
  const models = await db.select().from(platformMasterRecordsTable).where(and(
    eq(platformMasterRecordsTable.moduleKey, "parking-model"), eq(platformMasterRecordsTable.status, "published"), isNull(platformMasterRecordsTable.archivedAt),
  )).orderBy(asc(platformMasterRecordsTable.code));
  const refs = await modelReferencesOfAll(db, models);
  return models.map((model) => summarize(model, refs));
}

/** modelReferences of many models in two queries; vehicle types still named directly (records saved before wheel groups) bring their group. */
async function modelReferencesOfAll(ex: Executor, models: MasterRecord[]) {
  const ids = models.flatMap((model) => {
    const a = attrs(model);
    const rows = Array.isArray(a.deviceRequirements) ? a.deviceRequirements as Array<Record<string, unknown>> : [];
    return [
      Number(a.parkingLotTypeId), Number(a.laneModeId), Number(a.operationModelId), ...idList(a.vehicleGroupIds), ...idList(a.vehicleTypeIds), ...idList(a.accessMethodIds),
      ...rows.map((row) => Number(row.deviceTypeId)), ...rows.map((row) => Number(row.profileId)),
      ...capacityRows(a).map((row) => Number(row.vehicleGroupId ?? row.vehicleTypeId)),
    ];
  }).filter((id) => Number.isSafeInteger(id) && id > 0);
  const refs = await recordsByIds(ex, ids);
  const categoryIds = [...refs.values()].filter((row) => row.moduleKey === "vehicle-type").map((row) => Number(attrs(row).categoryId)).filter((id) => id > 0 && !refs.has(id));
  for (const [id, row] of await recordsByIds(ex, categoryIds)) refs.set(id, row);
  return refs;
}

/** A model built on a Site must be of the Site's Parking Lot Type, when the Site has one. */
export async function assertModelFitsSite(modelRecordId: number, siteId: number) {
  const rows = await recordsByIds(db, [modelRecordId, siteId]);
  const model = rows.get(modelRecordId), site = rows.get(siteId);
  if (!model || model.moduleKey !== "parking-model" || !site || site.moduleKey !== "site") return;
  const siteType = Number(attrs(site).parkingLotTypeId);
  const modelType = Number(attrs(model).parkingLotTypeId);
  if (siteType > 0 && modelType > 0 && siteType !== modelType) {
    throw new DeploymentError(409, `Parking Model ${model.code} không thuộc loại bãi của Site ${site.code}. Chọn model của đúng loại bãi.`);
  }
}

type AppliedRow = typeof parkingLotModelsTable.$inferSelect;

/** The model version a lot applied, as a record: the snapshot taken when it was applied, not the model as edited since. */
function appliedRecord(applied: AppliedRow, live: MasterRecord | null): MasterRecord {
  const snapshot = (applied.snapshot ?? {}) as { attributes?: Record<string, unknown> };
  return {
    id: applied.modelRecordId ?? live?.id ?? 0, moduleKey: "parking-model", status: live?.status ?? "published",
    createdBy: live?.createdBy ?? null, updatedBy: live?.updatedBy ?? null, archivedAt: live?.archivedAt ?? null,
    createdAt: live?.createdAt ?? applied.appliedAt, updatedAt: live?.updatedAt ?? applied.appliedAt,
    code: applied.modelCode, name: applied.modelName, version: applied.modelVersion,
    attributes: snapshot.attributes && typeof snapshot.attributes === "object" ? snapshot.attributes : live?.attributes ?? {},
  };
}

const MODULES_OF_GENERATOR = { parkingLotTypeId: "parking-lot-type", laneModeId: "lane-mode", operationModelId: "operation-model" } as const;

/**
 * What a lot built from a model gets: lanes grouped by gate with their device slots, the lot's slots (Local Core,
 * Device Gateway), workflow, wheel groups and access methods. From a saved model ({ modelRecordId }, its live version)
 * or from attributes being edited ({ attributes }); flexible lane modes take { entryLanes, exitLanes }.
 */
export async function modelPreview(input: { modelRecordId?: unknown; attributes?: unknown; entryLanes?: unknown; exitLanes?: unknown }) {
  await ensurePlatformMasterSeed();
  let record: MasterRecord;
  const modelRecordId = Number(input.modelRecordId);
  if (Number.isSafeInteger(modelRecordId) && modelRecordId > 0) {
    const [found] = await db.select().from(platformMasterRecordsTable).where(and(
      eq(platformMasterRecordsTable.id, modelRecordId), eq(platformMasterRecordsTable.moduleKey, "parking-model"),
    )).limit(1);
    if (!found) throw new DeploymentError(404, "Không tìm thấy Parking Model.");
    record = found;
  } else if (input.attributes && typeof input.attributes === "object" && !Array.isArray(input.attributes)) {
    const now = new Date();
    record = {
      id: 0, moduleKey: "parking-model", code: "PREVIEW", name: "Preview", status: "draft", version: 0, createdBy: null, updatedBy: null,
      archivedAt: null, createdAt: now, updatedAt: now, attributes: input.attributes as Record<string, unknown>,
    };
  } else {
    throw new DeploymentError(400, "Chọn Parking Model hoặc gửi cấu hình cần xem trước.");
  }
  return previewOf(db, record, { entry: input.entryLanes, exit: input.exitLanes });
}

async function previewOf(ex: Executor, model: MasterRecord, requested: { entry?: unknown; exit?: unknown }) {
  const refs = await modelReferences(ex, model);
  const a = attrs(model);
  const laneMode = refs.get(Number(a.laneModeId)) ?? null;
  const lanes = laneCountsFor(a, laneMode ? attrs(laneMode) : null, requested, null);
  const catalog = (module: string) => new Map<number, CatalogEntry>([...refs.values()].filter((row) => row.moduleKey === module)
    .map((row) => [row.id, { id: row.id, code: row.code, name: row.name, category: textOf(attrs(row).category) }]));
  const laneRefs = lanesOf(0, lanes.entry, lanes.exit);
  const lines = expandDeviceRequirements(a.deviceRequirements, laneRefs, catalog("device-type"), catalog("device-profile"), null);
  const summary = summarize(model, refs);
  return {
    entryLanes: lanes.entry, exitLanes: lanes.exit, flexibleLanes: lanes.flexible, parkingMode: parkingModeFor(model.code, lanes.entry, lanes.exit),
    parkingLotType: summary.parkingLotType, laneMode: summary.laneMode, operationModel: summary.operationModel,
    vehicleGroups: summary.vehicleGroups, accessMethods: summary.accessMethods, deploymentMode: summary.deploymentMode,
    accessControlMode: summary.accessControlMode, barrierRequirement: summary.barrierRequirement,
    workflow: { entry: textOf(a.entryFlow), exit: textOf(a.exitFlow), exception: textOf(a.exceptionFlow) },
    structure: structurePreview(lines, laneRefs),
  };
}

/**
 * Generator of 5.1 Parking Model: Parking Lot Type + Lane Type (lane mode) + Operation Model → a proposed code, name
 * and every attribute of the model, with its preview. Nothing is saved; Super Admin edits and saves it as a draft.
 */
export async function generateModelDraft(input: Record<string, unknown>) {
  await ensurePlatformMasterSeed();
  const picked: Partial<Record<keyof typeof MODULES_OF_GENERATOR, MasterRecord>> = {};
  for (const [key, module] of Object.entries(MODULES_OF_GENERATOR) as Array<[keyof typeof MODULES_OF_GENERATOR, string]>) {
    const id = Number(input[key]);
    const [record] = Number.isSafeInteger(id) && id > 0 ? await db.select().from(platformMasterRecordsTable).where(and(
      eq(platformMasterRecordsTable.id, id), eq(platformMasterRecordsTable.moduleKey, module), isNull(platformMasterRecordsTable.archivedAt),
    )).limit(1) : [];
    if (!record && key === "operationModelId" && (input[key] === undefined || input[key] === null || input[key] === "")) continue;
    if (!record) throw new DeploymentError(400, key === "parkingLotTypeId" ? "Chọn Parking Lot Type." : key === "laneModeId" ? "Chọn Lane Type." : "Parking Operation Model không hợp lệ.");
    if (record.status === "inactive") throw new DeploymentError(409, `${record.code} đang ngừng dùng.`);
    picked[key] = record;
  }
  return draftFrom(db, picked.parkingLotTypeId!, picked.laneModeId!, picked.operationModelId ?? null);
}

const asCatalog = (record: MasterRecord): CatalogRecord => ({ id: record.id, code: record.code, name: record.name, attributes: attrs(record) });

async function draftFrom(ex: Executor, lotType: MasterRecord, laneMode: MasterRecord, operationModel: MasterRecord | null) {
  const baseTemplate = operationModel ? [] : await baseDeviceTemplate(ex);
  const template = operationModel ? Array.isArray(attrs(operationModel).deviceTemplate) ? attrs(operationModel).deviceTemplate as Array<Record<string, unknown>> : [] : baseTemplate;
  const types = await recordsByIds(ex, template.map((row) => Number(row?.deviceTypeId)).filter((id) => id > 0));
  const deviceCategories = new Map([...types.values()].map((row) => [row.id, textOf(attrs(row).category)] as const));
  const taken = await ex.select({ code: platformMasterRecordsTable.code }).from(platformMasterRecordsTable).where(eq(platformMasterRecordsTable.moduleKey, "parking-model"));
  const draft = generateParkingModel({
    lotType: asCatalog(lotType), laneMode: asCatalog(laneMode), operationModel: operationModel ? asCatalog(operationModel) : null, deviceCategories, baseTemplate,
  }, taken.map((row) => row.code));
  const now = new Date();
  const preview = await previewOf(ex, {
    id: 0, moduleKey: "parking-model", code: draft.code, name: draft.name, status: "draft", version: 0, createdBy: null, updatedBy: null,
    archivedAt: null, createdAt: now, updatedAt: now, attributes: draft.attributes,
  }, {});
  return { ...draft, preview };
}

async function writeLog(ex: Executor, actorUserId: number | null, action: string, lotId: number, details: Record<string, unknown>) {
  await ex.insert(systemLogsTable).values({
    userId: actorUserId, action, module: "platform_admin", entityType: "parking_lot", entityId: lotId, details: JSON.stringify(details), level: "info",
  });
}

const inTransaction = <T>(tx: Tx | undefined, work: (tx: Tx) => Promise<T>) => tx ? work(tx) : db.transaction(work);

export class DeploymentError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}

/** Builds the device lines of a lot from its applied model and current lanes, keeping devices already assigned. */
async function regenerate(tx: Tx, lotId: number, model: MasterRecord, entry: number, exit: number) {
  const refs = await modelReferences(tx, model);
  const a = attrs(model);
  const catalog = (module: string) => new Map<number, CatalogEntry>([...refs.values()].filter((row) => row.moduleKey === module)
    .map((row) => [row.id, { id: row.id, code: row.code, name: row.name, category: textOf(attrs(row).category) }]));
  const protocols = Array.isArray(a.compatibilityProtocols) ? (a.compatibilityProtocols as unknown[]).filter((p) => typeof p === "string").join(", ") : "";
  const compatibility = [protocols, textOf(a.compatibilityNote)].filter(Boolean).join(" · ") || null;
  const lines = expandDeviceRequirements(a.deviceRequirements, lanesOf(lotId, entry, exit), catalog("device-type"), catalog("device-profile"), compatibility);
  const previous = await tx.select().from(parkingLotDeviceRequirementsTable).where(eq(parkingLotDeviceRequirementsTable.lotId, lotId));
  const kept = carryAssignments(lines, previous);
  // The exit barrier every exit lane already has (lib/lot-lanes.ts) fills that lane's barrier line.
  const gates = await tx.select({ laneKey: parkingGatesTable.laneKey, deviceId: parkingGatesTable.deviceId }).from(parkingGatesTable).where(eq(parkingGatesTable.lotId, lotId));
  const used = new Set(kept.map((line) => line.assignedDeviceId).filter((id): id is number => id !== null));
  for (const line of kept) {
    if (line.deviceCategory !== "Barrier" || line.laneDirection !== "exit" || line.assignedDeviceId || line.assignedGatewayId) continue;
    const barrier = gates.find((gate) => gate.laneKey === line.laneKey)?.deviceId ?? null;
    if (barrier && !used.has(barrier)) {
      used.add(barrier);
      Object.assign(line, { assignedDeviceId: barrier, assignedAt: new Date() });
    }
  }
  await tx.delete(parkingLotDeviceRequirementsTable).where(eq(parkingLotDeviceRequirementsTable.lotId, lotId));
  if (kept.length) await tx.insert(parkingLotDeviceRequirementsTable).values(kept.map((line) => ({ ...line, lotId })));
  return { lines: kept.length, kept: kept.filter((line) => line.assignedDeviceId || line.assignedGatewayId).length };
}

export type ApplyInput = {
  lotId: number; modelRecordId: number; entryLanes?: unknown; exitLanes?: unknown; actorUserId: number | null;
  /** Run inside this transaction (lot creation) instead of a new one. */
  tx?: Tx;
  /** Accounts assigned to lanes that would disappear; the change is refused while there are any. */
  laneImpact?: (lotId: number, entry: number, exit: number, tx: Tx) => Promise<unknown[]>;
};

/**
 * Steps 2–4: builds a lot from a published Parking Model. Sets the lot's Parking Mode, lane counts and deployment mode,
 * creates the Entry / Exit lanes (gates) and the device list. Applying again (or another model) keeps assigned devices.
 */
export async function applyParkingModel(input: ApplyInput) {
  await ensurePlatformMasterSeed();
  return inTransaction(input.tx, async (tx) => {
    const [lot] = await tx.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, input.lotId)).limit(1);
    if (!lot) throw new DeploymentError(404, "Không tìm thấy bãi xe.");
    const [model] = await tx.select().from(platformMasterRecordsTable).where(and(
      eq(platformMasterRecordsTable.id, input.modelRecordId), eq(platformMasterRecordsTable.moduleKey, "parking-model"),
    )).limit(1);
    if (!model || model.archivedAt) throw new DeploymentError(404, "Không tìm thấy Parking Model.");
    if (model.status !== "published") throw new DeploymentError(409, "Chỉ dùng được Parking Model đã phát hành.");
    const a = attrs(model);
    const laneModeRecord = (await recordsByIds(tx, [Number(a.laneModeId)].filter((id) => id > 0))).get(Number(a.laneModeId)) ?? null;
    const lanes = laneCountsFor(a, laneModeRecord ? attrs(laneModeRecord) : null, { entry: input.entryLanes, exit: input.exitLanes },
      { entry: lot.entryLaneCount, exit: lot.exitLaneCount });
    const parkingMode = parkingModeFor(model.code, lanes.entry, lanes.exit);
    if (!lanesFitModel(parkingMode, lanes.entry, lanes.exit)) throw new DeploymentError(400, "Số làn vào/ra không hợp lệ (1–16 mỗi chiều).");
    if (input.laneImpact && (lanes.entry < lot.entryLaneCount || lanes.exit < lot.exitLaneCount)) {
      const affected = await input.laneImpact(lot.id, lanes.entry, lanes.exit, tx);
      if (affected.length) throw new DeploymentError(409, "Có tài khoản đang được phân công vào làn sẽ bị bỏ. Đổi phân công trước khi giảm số làn.", { affected });
    }
    const deploymentMode = deploymentCodeOf(a.deploymentMode) ?? lot.deploymentMode;
    await tx.update(parkingLotsTable).set({
      parkingMode: parkingMode as typeof lot.parkingMode, entryLaneCount: lanes.entry, exitLaneCount: lanes.exit, deploymentMode,
    }).where(eq(parkingLotsTable.id, lot.id));
    const lanesResult = await ensureLotLanes(tx, lot.id);
    const snapshot = { code: model.code, name: model.name, version: model.version, attributes: a };
    await tx.insert(parkingLotModelsTable).values({
      lotId: lot.id, modelRecordId: model.id, modelCode: model.code, modelName: model.name, modelVersion: model.version, snapshot, appliedBy: input.actorUserId,
    }).onConflictDoUpdate({
      target: parkingLotModelsTable.lotId,
      set: { modelRecordId: model.id, modelCode: model.code, modelName: model.name, modelVersion: model.version, snapshot, appliedBy: input.actorUserId, appliedAt: new Date() },
    });
    const requirements = await regenerate(tx, lot.id, model, lanes.entry, lanes.exit);
    await writeLog(tx, input.actorUserId, "site_deployment.model_applied", lot.id, {
      model: model.code, version: model.version, parkingMode, entryLanes: lanes.entry, exitLanes: lanes.exit, ...requirements,
    });
    return { lotId: lot.id, parkingMode, entryLanes: lanes.entry, exitLanes: lanes.exit, deploymentMode, createdGates: lanesResult.createdGates, requirements };
  });
}

/** Applies the published master record of a built-in mode (MODE_1..CUSTOM) to a newly created lot. Best effort. */
export async function applyBuiltInModel(lotId: number, parkingMode: string, actorUserId: number | null) {
  await ensurePlatformMasterSeed();
  const [model] = await db.select({ id: platformMasterRecordsTable.id }).from(platformMasterRecordsTable).where(and(
    eq(platformMasterRecordsTable.moduleKey, "parking-model"), eq(platformMasterRecordsTable.code, parkingMode),
    eq(platformMasterRecordsTable.status, "published"), isNull(platformMasterRecordsTable.archivedAt),
  )).limit(1);
  if (!model) return null;
  return applyParkingModel({ lotId, modelRecordId: model.id, actorUserId });
}

/** Step 1 ↔ 2: which Site a lot belongs to (master record "site-lot-assignment"). */
async function siteOfLot(ex: Executor, lotId: number) {
  const [assignment] = await ex.select().from(platformMasterRecordsTable).where(and(
    eq(platformMasterRecordsTable.moduleKey, "site-lot-assignment"), isNull(platformMasterRecordsTable.archivedAt),
    sql`(${platformMasterRecordsTable.attributes}->>'lotId')::text = ${String(lotId)}`,
  )).limit(1);
  const siteId = Number(attrs(assignment).siteId);
  if (!assignment || !siteId) return { assignment: assignment ?? null, site: null };
  const [site] = await ex.select().from(platformMasterRecordsTable).where(and(eq(platformMasterRecordsTable.id, siteId), eq(platformMasterRecordsTable.moduleKey, "site"))).limit(1);
  return { assignment, site: site ?? null };
}

export async function linkLotToSite(lotId: number, siteId: number, actorUserId: number | null, outer?: Tx) {
  return inTransaction(outer, async (tx) => {
    const [lot] = await tx.select({ id: parkingLotsTable.id, name: parkingLotsTable.name, partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
    if (!lot) throw new DeploymentError(404, "Không tìm thấy bãi xe.");
    const [site] = await tx.select().from(platformMasterRecordsTable).where(and(eq(platformMasterRecordsTable.id, siteId), eq(platformMasterRecordsTable.moduleKey, "site"), isNull(platformMasterRecordsTable.archivedAt))).limit(1);
    if (!site) throw new DeploymentError(404, "Không tìm thấy Site.");
    const sitePartner = Number(attrs(site).partnerId);
    if (sitePartner && sitePartner !== lot.partnerId) throw new DeploymentError(409, "Site thuộc đối tác khác với đối tác sở hữu bãi.");
    const { assignment } = await siteOfLot(tx, lotId);
    const attributes = { ...attrs(assignment), siteId, lotId, effectiveFrom: attrs(assignment).effectiveFrom ?? new Date().toISOString().slice(0, 10) };
    let record: MasterRecord | undefined;
    if (assignment) {
      [record] = await tx.update(platformMasterRecordsTable).set({ attributes, version: assignment.version + 1, updatedAt: new Date() })
        .where(eq(platformMasterRecordsTable.id, assignment.id)).returning();
    } else {
      [record] = await tx.insert(platformMasterRecordsTable).values({
        moduleKey: "site-lot-assignment", code: `SLA-${String(lotId).padStart(6, "0")}`, name: `${site.name} · ${lot.name}`.slice(0, 200), status: "active", attributes,
      }).onConflictDoUpdate({ target: [platformMasterRecordsTable.moduleKey, platformMasterRecordsTable.code], set: { attributes, archivedAt: null, updatedAt: new Date() } }).returning();
    }
    if (record) {
      await tx.insert(platformMasterRecordHistoryTable).values({
        recordId: record.id, moduleKey: record.moduleKey, version: record.version, action: assignment ? "update" : "create",
        snapshot: { code: record.code, name: record.name, status: record.status, attributes: record.attributes, archived: false }, actorUserId,
      });
    }
    await writeLog(tx, actorUserId, "site_deployment.site_linked", lotId, { siteId, site: site.code });
    return { siteId, assignmentId: record?.id ?? null };
  });
}

const laneLabel = (laneKey: string | null) => laneName(laneKey);

/** Everything the 7-step deployment page shows for one lot. */
export async function loadDeployment(lotId: number) {
  await ensurePlatformMasterSeed();
  const [lot] = await db.select({
    id: parkingLotsTable.id, name: parkingLotsTable.name, address: parkingLotsTable.address, city: parkingLotsTable.city, status: parkingLotsTable.status,
    siteCode: parkingLotsTable.siteCode, partnerId: parkingLotsTable.partnerId, partnerName: partnersTable.companyName, partnerStatus: partnersTable.status,
    parkingMode: parkingLotsTable.parkingMode, deploymentMode: parkingLotsTable.deploymentMode, capacity: parkingLotsTable.capacity,
    entryLaneCount: parkingLotsTable.entryLaneCount, exitLaneCount: parkingLotsTable.exitLaneCount,
  }).from(parkingLotsTable).innerJoin(partnersTable, eq(partnersTable.id, parkingLotsTable.partnerId)).where(eq(parkingLotsTable.id, lotId)).limit(1);
  if (!lot) return null;
  const { site } = await siteOfLot(db, lotId);
  const [applied] = await db.select().from(parkingLotModelsTable).where(eq(parkingLotModelsTable.lotId, lotId)).limit(1);
  const [liveModel] = applied?.modelRecordId
    ? await db.select().from(platformMasterRecordsTable).where(eq(platformMasterRecordsTable.id, applied.modelRecordId)).limit(1) : [];
  // What the lot runs is the version it applied: later edits of the model reach it only through "Sinh lại theo model".
  const appliedModel = applied ? appliedRecord(applied, liveModel ?? null) : null;
  const modelSummary = appliedModel ? summarize(appliedModel, await modelReferences(db, appliedModel)) : null;
  const gates = await db.select({
    id: parkingGatesTable.id, name: parkingGatesTable.name, laneKey: parkingGatesTable.laneKey, gateType: parkingGatesTable.gateType,
    status: parkingGatesTable.status, deviceId: parkingGatesTable.deviceId,
  }).from(parkingGatesTable).where(eq(parkingGatesTable.lotId, lotId)).orderBy(asc(parkingGatesTable.id));
  const lanes = gates.filter((gate) => gate.laneKey && /^\d+:(entry|exit):\d+$/.test(gate.laneKey) && gate.status !== "maintenance");
  const requirements = await db.select().from(parkingLotDeviceRequirementsTable).where(eq(parkingLotDeviceRequirementsTable.lotId, lotId))
    .orderBy(asc(parkingLotDeviceRequirementsTable.lineNo));
  const devices = await db.select({
    id: devicesTable.id, deviceId: devicesTable.deviceId, name: devicesTable.name, type: devicesTable.type, vendor: devicesTable.vendor, model: devicesTable.model,
    serialNumber: devicesTable.serialNumber, ipAddress: devicesTable.ipAddress, port: devicesTable.port, protocol: devicesTable.protocol,
    connectionType: devicesTable.connectionType, laneCode: devicesTable.laneCode, laneDirection: devicesTable.laneDirection,
    firmwareVersion: devicesTable.firmwareVersion, status: devicesTable.status, lastOnline: devicesTable.lastOnline,
  }).from(devicesTable).where(eq(devicesTable.lotId, lotId)).orderBy(asc(devicesTable.deviceId));
  const gateways = await db.select({
    id: iotGatewaysTable.id, name: iotGatewaysTable.name, serialNumber: iotGatewaysTable.serialNumber, ipAddress: iotGatewaysTable.ipAddress,
    model: iotGatewaysTable.model, manufacturer: iotGatewaysTable.manufacturer, firmwareVersion: iotGatewaysTable.firmwareVersion,
    status: iotGatewaysTable.status, lastHeartbeat: iotGatewaysTable.lastHeartbeat,
  }).from(iotGatewaysTable).where(eq(iotGatewaysTable.lotId, lotId)).orderBy(asc(iotGatewaysTable.name));
  const stock = await db.select({
    id: deviceStockTable.id, deviceTypeRecordId: deviceStockTable.deviceTypeRecordId, deviceTypeCode: deviceStockTable.deviceTypeCode,
    deviceTypeName: deviceStockTable.deviceTypeName, name: deviceStockTable.name, vendor: deviceStockTable.vendor, model: deviceStockTable.model,
    serialNumber: deviceStockTable.serialNumber, ipAddress: deviceStockTable.ipAddress,
  }).from(deviceStockTable).where(eq(deviceStockTable.status, "in_stock")).orderBy(asc(deviceStockTable.name));
  const laneCameras = await db.select({ id: camerasTable.id, deviceId: camerasTable.deviceId, gateId: camerasTable.gateId, lprEnabled: camerasTable.lprEnabled, status: camerasTable.status, lastOnline: camerasTable.lastOnline })
    .from(camerasTable).where(and(eq(camerasTable.lotId, lotId), isNotNull(camerasTable.deviceId), isNotNull(camerasTable.gateId)));
  const cameraOfDevice = new Map(laneCameras.map((camera) => [camera.deviceId!, camera]));
  const plateLink = (cameraId: number) => { const key = cameraPushKey(cameraId); return key ? `/api/lane-equipment/plate/${cameraId}/${key}` : null; };
  const deviceById = new Map(devices.map((device) => [device.id, device]));
  const gatewayById = new Map(gateways.map((gateway) => [gateway.id, gateway]));
  const lines = requirements.map((line) => {
    const device = line.assignedDeviceId ? deviceById.get(line.assignedDeviceId) ?? null : null;
    const gateway = line.assignedGatewayId ? gatewayById.get(line.assignedGatewayId) ?? null : null;
    const configured = device
      ? (device.type === "barrier" && ["manual", "camera_relay", "local_core"].includes(device.connectionType ?? "")) || device.connectionType === "manual"
        || Boolean(device.ipAddress && device.protocol)
      : gateway ? Boolean(gateway.ipAddress) : false;
    const camera = device ? cameraOfDevice.get(device.id) : undefined;
    const online = camera ? camera.status === "online" : device ? device.status === "online" : gateway ? gateway.status === "online" : false;
    const wiring = camera ? { cameraId: camera.id, plate: camera.lprEnabled, plateLink: camera.lprEnabled ? plateLink(camera.id) : null, lastSeen: camera.lastOnline }
      : device && device.type === "barrier" && line.laneKey && lanes.some((gate) => gate.laneKey === line.laneKey && gate.deviceId === device.id)
        ? { barrier: true, openMethod: device.connectionType } : null;
    return {
      id: line.id, lineNo: line.lineNo, deviceTypeRecordId: line.deviceTypeRecordId, deviceTypeCode: line.deviceTypeCode, deviceTypeName: line.deviceTypeName, deviceCategory: line.deviceCategory,
      required: line.required, scope: line.scope, laneKey: line.laneKey, laneName: laneLabel(line.laneKey), laneDirection: line.laneDirection,
      profileName: line.profileName, compatibility: line.compatibility, source: inventorySourceFor(line.deviceCategory),
      assignedDeviceId: line.assignedDeviceId, assignedGatewayId: line.assignedGatewayId, assignedAt: line.assignedAt,
      assigned: device ? { kind: "device" as const, ...device } : gateway ? { kind: "gateway" as const, ...gateway } : null,
      configured, online, wiring,
    };
  });
  const required = lines.filter((line) => line.required);
  const assignedRequired = required.filter((line) => line.assigned).length;
  const configuredRequired = required.filter((line) => line.assigned && line.configured).length;
  const onlineRequired = required.filter((line) => line.assigned && line.online).length;
  const entryLanes = lanes.filter((gate) => gate.laneKey!.includes(":entry:")).length;
  const exitLanes = lanes.filter((gate) => gate.laneKey!.includes(":exit:")).length;
  const steps = [
    { key: "site", done: Boolean(site) },
    { key: "lot", done: Boolean(applied) },
    { key: "structure", done: entryLanes >= lot.entryLaneCount && exitLanes >= lot.exitLaneCount && lot.entryLaneCount > 0 },
    { key: "requirements", done: requirements.length > 0 },
    { key: "assignment", done: required.length > 0 && assignedRequired === required.length },
    { key: "configuration", done: required.length > 0 && configuredRequired === required.length },
    { key: "commissioning", done: lot.status === "active" && Boolean(lot.siteCode) },
  ];
  return {
    lot, site: site ? { id: site.id, code: site.code, name: site.name, attributes: site.attributes } : null,
    model: applied ? {
      recordId: applied.modelRecordId, code: applied.modelCode, name: applied.modelName, version: applied.modelVersion, appliedAt: applied.appliedAt,
      latestVersion: liveModel?.version ?? null, latestStatus: liveModel?.status ?? null, summary: modelSummary,
    } : null,
    lanes: lanes.map((gate) => ({ ...gate, laneName: laneLabel(gate.laneKey), direction: gate.laneKey!.includes(":entry:") ? "entry" : "exit" })),
    requirements: lines, devices, gateways, stock,
    totals: { lines: lines.length, required: required.length, assignedRequired, configuredRequired, onlineRequired },
    steps,
  };
}

/**
 * Step 5: puts a device (or Device Gateway) of the lot's inventory on a requirement line, installs one from the device
 * stock ({ stockId }), or takes the line's device off (all empty). A device on a lane line is wired to the lane.
 */
export async function assignRequirement(lotId: number, requirementId: number, choice: { deviceId?: unknown; gatewayId?: unknown; stockId?: unknown }, actorUserId: number | null) {
  return db.transaction(async (tx) => {
    const [line] = await tx.select().from(parkingLotDeviceRequirementsTable)
      .where(and(eq(parkingLotDeviceRequirementsTable.id, requirementId), eq(parkingLotDeviceRequirementsTable.lotId, lotId))).limit(1);
    if (!line) throw new DeploymentError(404, "Không tìm thấy dòng thiết bị.");
    const empty = (value: unknown) => value === null || value === undefined || value === "";
    let deviceId = empty(choice.deviceId) ? null : Number(choice.deviceId);
    let gatewayId = empty(choice.gatewayId) ? null : Number(choice.gatewayId);
    if (!empty(choice.stockId)) {
      const stockId = Number(choice.stockId);
      if (!(Number.isSafeInteger(stockId) && stockId > 0) || deviceId !== null || gatewayId !== null) throw new DeploymentError(400, "Chọn một thiết bị trong kho.");
      ({ deviceId, gatewayId } = await installStock(tx, stockId, lotId, line));
    }
    if ((deviceId !== null && !(Number.isSafeInteger(deviceId) && deviceId > 0)) || (gatewayId !== null && !(Number.isSafeInteger(gatewayId) && gatewayId > 0))) {
      throw new DeploymentError(400, "Mã thiết bị không hợp lệ.");
    }
    if (deviceId !== null && gatewayId !== null) throw new DeploymentError(400, "Chọn một thiết bị hoặc một gateway.");
    const source = inventorySourceFor(line.deviceCategory);
    if (deviceId !== null) {
      const [device] = await tx.select().from(devicesTable).where(eq(devicesTable.id, deviceId)).limit(1);
      if (!device || device.lotId !== lotId) throw new DeploymentError(400, "Thiết bị không thuộc Device Inventory của bãi này.");
      if (!source.deviceTypes.includes(device.type)) throw new DeploymentError(400, `Thiết bị loại ${device.type} không dùng được cho ${line.deviceTypeName}.`);
      const [taken] = await tx.select({ id: parkingLotDeviceRequirementsTable.id }).from(parkingLotDeviceRequirementsTable)
        .where(and(eq(parkingLotDeviceRequirementsTable.assignedDeviceId, deviceId), sql`${parkingLotDeviceRequirementsTable.id} <> ${line.id}`)).limit(1);
      if (taken) throw new DeploymentError(409, "Thiết bị này đã được gán cho dòng khác.");
    }
    if (gatewayId !== null) {
      if (!source.gateways) throw new DeploymentError(400, `${line.deviceTypeName} không lấy từ danh sách gateway.`);
      const [gateway] = await tx.select().from(iotGatewaysTable).where(eq(iotGatewaysTable.id, gatewayId)).limit(1);
      if (!gateway || gateway.lotId !== lotId) throw new DeploymentError(400, "Gateway không thuộc bãi này.");
      const [taken] = await tx.select({ id: parkingLotDeviceRequirementsTable.id }).from(parkingLotDeviceRequirementsTable)
        .where(and(eq(parkingLotDeviceRequirementsTable.assignedGatewayId, gatewayId), sql`${parkingLotDeviceRequirementsTable.id} <> ${line.id}`)).limit(1);
      if (taken) throw new DeploymentError(409, "Gateway này đã được gán cho dòng khác.");
    }
    const assigned = deviceId !== null || gatewayId !== null;
    if (line.assignedDeviceId && line.assignedDeviceId !== deviceId) await unwireLaneDevice(tx, lotId, line, line.assignedDeviceId);
    let wired: Awaited<ReturnType<typeof wireLaneDevice>> = null;
    if (deviceId !== null) {
      const [device] = await tx.select().from(devicesTable).where(eq(devicesTable.id, deviceId)).limit(1);
      wired = await wireLaneDevice(tx, lotId, line, device);
    }
    await tx.update(parkingLotDeviceRequirementsTable).set({
      assignedDeviceId: deviceId, assignedGatewayId: gatewayId, assignedBy: assigned ? actorUserId : null, assignedAt: assigned ? new Date() : null,
    }).where(eq(parkingLotDeviceRequirementsTable.id, line.id));
    await writeLog(tx, actorUserId, assigned ? "site_deployment.device_assigned" : "site_deployment.device_unassigned", lotId, { line: line.lineNo, deviceId, gatewayId, stockId: choice.stockId ?? null, wired });
    return { id: line.id, assignedDeviceId: deviceId, assignedGatewayId: gatewayId, wired };
  });
}

/** Re-generates the device list from the applied model (e.g. after the lane count changed). */
export async function regenerateRequirements(lotId: number, actorUserId: number | null) {
  const [applied] = await db.select().from(parkingLotModelsTable).where(eq(parkingLotModelsTable.lotId, lotId)).limit(1);
  if (!applied?.modelRecordId) throw new DeploymentError(409, "Bãi chưa áp dụng Parking Model.");
  return applyParkingModel({ lotId, modelRecordId: applied.modelRecordId, actorUserId });
}

/**
 * Keeps the device list in step after a lot's Parking Mode or lane count was changed elsewhere (Parking Lot Management,
 * Site Configuration). A lot on a built-in mode follows its new mode; a lot on another model keeps the model and gets
 * device lines for its new lanes. Assigned devices are kept. Best effort: never throws.
 */
export async function syncLotDeployment(lotId: number, previous: { parkingMode: string; entryLaneCount: number; exitLaneCount: number }, actorUserId: number | null) {
  try {
    const [lot] = await db.select({ parkingMode: parkingLotsTable.parkingMode, entry: parkingLotsTable.entryLaneCount, exit: parkingLotsTable.exitLaneCount })
      .from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
    if (!lot || (lot.parkingMode === previous.parkingMode && lot.entry === previous.entryLaneCount && lot.exit === previous.exitLaneCount)) return;
    const [applied] = await db.select().from(parkingLotModelsTable).where(eq(parkingLotModelsTable.lotId, lotId)).limit(1);
    const builtIn = (code: string) => ["MODE_1", "MODE_2", "MODE_3", "MODE_4", "CUSTOM"].includes(code);
    if (!applied || (builtIn(applied.modelCode) && applied.modelCode !== lot.parkingMode)) {
      await applyBuiltInModel(lotId, lot.parkingMode, actorUserId);
      return;
    }
    const [live] = applied.modelRecordId ? await db.select().from(platformMasterRecordsTable).where(eq(platformMasterRecordsTable.id, applied.modelRecordId)).limit(1) : [];
    // A lane change keeps the model version the lot applied; it does not pick up later edits of the model.
    const model = appliedRecord(applied, live ?? null);
    await db.transaction(async (tx) => {
      const result = await regenerate(tx, lotId, model, lot.entry, lot.exit);
      await writeLog(tx, actorUserId, "site_deployment.requirements_refreshed", lotId, { model: model.code, version: model.version, entryLanes: lot.entry, exitLanes: lot.exit, ...result });
    });
  } catch (error) {
    logger.warn({ error, lotId }, "device requirements could not be refreshed after a lane change");
  }
}

/** After a lot moved to another partner: its Site (of the old partner) no longer applies, so the assignment is archived. */
export async function detachSiteOfOtherPartner(lotId: number, actorUserId: number | null) {
  try {
    const [lot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
    const { assignment, site } = await siteOfLot(db, lotId);
    if (!lot || !assignment || !site || Number(attrs(site).partnerId) === lot.partnerId) return;
    await db.transaction(async (tx) => {
      const [record] = await tx.update(platformMasterRecordsTable).set({ archivedAt: new Date(), version: assignment.version + 1, updatedAt: new Date() })
        .where(eq(platformMasterRecordsTable.id, assignment.id)).returning();
      await tx.insert(platformMasterRecordHistoryTable).values({
        recordId: record.id, moduleKey: record.moduleKey, version: record.version, action: "archived",
        snapshot: { code: record.code, name: record.name, status: record.status, attributes: record.attributes, archived: true }, actorUserId,
      });
      await writeLog(tx, actorUserId, "site_deployment.site_detached", lotId, { site: site.code, reason: "partner_changed" });
    });
  } catch (error) {
    logger.warn({ error, lotId }, "site assignment could not be detached after a partner change");
  }
}
