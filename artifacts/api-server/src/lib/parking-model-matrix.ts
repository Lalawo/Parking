import { and, inArray, isNull, ne } from "drizzle-orm";
import { db, platformMasterRecordHistoryTable, platformMasterRecordsTable } from "@workspace/db";
import { BASE_DEVICE_TEMPLATE, type SeedValue } from "./platform-master-catalog";
import { generateParkingModel, matrixPairsToCreate, type CatalogRecord } from "./parking-model-generator";

type MasterRecord = typeof platformMasterRecordsTable.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

const catalogRecord = (row: MasterRecord): CatalogRecord => ({ id: row.id, code: row.code, name: row.name, attributes: (row.attributes ?? {}) as Record<string, unknown> });

/** BASE_DEVICE_TEMPLATE with `{ ref: "module:code" }` replaced by record ids; lines whose device type is missing are dropped. */
function resolveTemplate(rows: MasterRecord[]) {
  const ids = new Map(rows.map((row) => [`${row.moduleKey}:${row.code}`, row.id]));
  const resolve = (value: SeedValue): unknown => {
    if (value && typeof value === "object" && !Array.isArray(value) && "ref" in value && typeof value.ref === "string") return ids.get(value.ref) ?? null;
    if (value && typeof value === "object" && !Array.isArray(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item)]));
    return value;
  };
  return BASE_DEVICE_TEMPLATE.map((row) => resolve(row) as Record<string, unknown>).filter((row) => Number(row.deviceTypeId) > 0);
}

/**
 * Parking Model matrix: every Parking Lot Type × each Lane Type it enables (`laneModeIds`) has one published model,
 * RES-01 "Residential – 1 IN + 1 OUT" … , generated from the lot type and lane type with the lane-structure devices.
 * Creates only what is missing; a matrix model Super Admin edited, retired or archived is left alone, and a Lane Type
 * turned off only hides its model when creating a lot. Returns the codes created.
 */
export async function syncParkingModelMatrix(ex: Executor, options: { lotTypeIds?: number[]; actorUserId?: number | null } = {}) {
  const rows = await ex.select().from(platformMasterRecordsTable)
    .where(inArray(platformMasterRecordsTable.moduleKey, ["parking-lot-type", "lane-mode", "parking-model", "device-type", "device-profile"]));
  const live = (module: string) => rows.filter((row) => row.moduleKey === module && !row.archivedAt);
  const lotTypes = live("parking-lot-type").filter((row) => row.status !== "inactive" && (!options.lotTypeIds || options.lotTypeIds.includes(row.id)));
  const laneModes = live("lane-mode");
  const models = rows.filter((row) => row.moduleKey === "parking-model");
  const pairs = matrixPairsToCreate(lotTypes.map(catalogRecord), laneModes.map(catalogRecord), models.map((row) => ({ attributes: (row.attributes ?? {}) as Record<string, unknown> })));
  if (!pairs.length) return [];
  const baseTemplate = resolveTemplate(rows);
  const deviceCategories = new Map(rows.filter((row) => row.moduleKey === "device-type")
    .map((row) => [row.id, ((row.attributes ?? {}) as Record<string, unknown>).category as string | null ?? null] as const));
  const taken = models.map((row) => row.code);
  const created: string[] = [];
  for (const { lotType, laneMode } of pairs) {
    const draft = generateParkingModel({ lotType, laneMode, operationModel: null, deviceCategories, baseTemplate }, taken);
    const [record] = await ex.insert(platformMasterRecordsTable).values({
      moduleKey: "parking-model", code: draft.code, name: draft.name, status: "published",
      attributes: { ...draft.attributes, matrix: true, releaseNote: "Model của ma trận Parking Lot Type × Lane Type: cấu hình phương thức vận hành và thiết bị trong model nếu cần." },
      createdBy: options.actorUserId ?? null, updatedBy: options.actorUserId ?? null,
    }).onConflictDoNothing().returning();
    if (!record) continue;
    taken.push(record.code);
    created.push(record.code);
    await ex.insert(platformMasterRecordHistoryTable).values({
      recordId: record.id, moduleKey: record.moduleKey, version: record.version, action: "matrix",
      snapshot: { code: record.code, name: record.name, status: record.status, attributes: record.attributes, archived: false }, actorUserId: options.actorUserId ?? null,
    });
  }
  return created;
}

/** Lot types (by id) for modelEnabled: their attributes, archived and inactive ones left out. */
export async function lotTypeSettings(ex: Executor = db) {
  const rows = await ex.select({ id: platformMasterRecordsTable.id, attributes: platformMasterRecordsTable.attributes }).from(platformMasterRecordsTable)
    .where(and(inArray(platformMasterRecordsTable.moduleKey, ["parking-lot-type"]), isNull(platformMasterRecordsTable.archivedAt), ne(platformMasterRecordsTable.status, "inactive")));
  return new Map(rows.map((row) => [row.id, (row.attributes ?? {}) as Record<string, unknown>]));
}

/** BASE_DEVICE_TEMPLATE with record ids, for a model generated without operation model. */
export async function baseDeviceTemplate(ex: Executor = db) {
  const rows = await ex.select().from(platformMasterRecordsTable).where(inArray(platformMasterRecordsTable.moduleKey, ["device-type", "device-profile"]));
  return resolveTemplate(rows);
}
