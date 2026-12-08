import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, platformMasterRecordHistoryTable, platformMasterRecordsTable } from "@workspace/db";
import { logger } from "./logger";
import { ensureParkingModelSeed } from "./parking-models";
import { syncParkingModelMatrix } from "./parking-model-matrix";
import {
  LANE_MODES, LEGACY_LANE_MODE_NAMES, LEGACY_LOT_TYPE_NAMES, LEGACY_LOT_TYPE_PREFIXES, LOT_TYPE_MODEL_DEFAULTS, LEGACY_VC2W_NAME, LEGACY_VEHICLE_CATEGORIES,
  MATRIX_LANE_MODES, PARKING_LOT_TYPES, RETIRED_LOT_TYPES, VEHICLE_GROUP_MODULES, VEHICLE_GROUPS, VEHICLE_TYPES, standardMasterRecords, toVehicleGroups, type SeedRecord, type SeedValue,
} from "./platform-master-catalog";

type MasterRecord = typeof platformMasterRecordsTable.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Structured settings the built-in models (MODE_1..CUSTOM) get when they were seeded before Parking Model had parts
 * A, B and C. Only keys that are still empty are filled, so Super Admin's edits are never overwritten.
 */
const BUILT_IN_MODEL_SETTINGS: Record<string, Record<string, SeedValue>> = Object.fromEntries(
  ["MODE_1", "MODE_2", "MODE_3", "MODE_4", "CUSTOM"].map((code) => {
    const laneMode = code === "MODE_1" ? "LM001" : code === "MODE_2" ? "LM002" : code === "CUSTOM" ? "LM006" : "LM004";
    const perLane = (type: string, mandatory: boolean, profile: string | null) => ({
      deviceTypeId: { ref: `device-type:${type}` }, mandatory, quantityRule: "Mỗi làn", quantity: 1, scope: "Lane",
      profileId: profile ? { ref: `device-profile:${profile}` } : null,
    });
    return [code, {
      laneModeId: { ref: `lane-mode:${laneMode}` },
      vehicleGroupIds: [{ ref: "vehicle-category:VC-2W" }, { ref: "vehicle-category:VC-4W" }],
      feeModel: "Theo giờ",
      laneDirection: "Làn vào và làn ra riêng",
      accessControlMode: "Bán tự động (nhân viên xác nhận)",
      accessMethodIds: [{ ref: "access-method:AM-ANPR" }, { ref: "access-method:AM-RFID" }],
      barrierRequirement: "Bắt buộc mỗi làn",
      deviceRequirements: [
        perLane("DT-ANPR", true, "DP-ANPR-ONVIF"),
        perLane("DT-BARRIER", true, "DP-BARRIER-IO"),
        perLane("DT-RFID", false, null),
        { deviceTypeId: { ref: "device-type:DT-EDGE" }, mandatory: true, quantityRule: "Mỗi bãi", quantity: 1, scope: "Parking Lot", profileId: { ref: "device-profile:DP-EDGE-REST" } },
      ],
      compatibilityProtocols: ["ONVIF", "RTSP", "TCP", "HTTP/REST"],
    }];
  }),
);

function isRef(value: unknown): value is { ref: string } {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && typeof (value as { ref?: unknown }).ref === "string"
    && Object.keys(value as object).length === 1;
}

/** Replaces every `{ ref: "module:code" }` with the record id; an unknown reference becomes null. */
export function resolveRefs(value: SeedValue, ids: Map<string, number>): unknown {
  if (isRef(value)) return ids.get(value.ref) ?? null;
  if (Array.isArray(value)) return value.filter((item) => !isRef(item) || ids.has(item.ref)).map((item) => resolveRefs(item, ids));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveRefs(item, ids)]));
  return value;
}

const snapshotOf = (record: MasterRecord) => ({
  code: record.code, name: record.name, status: record.status, attributes: record.attributes, archived: Boolean(record.archivedAt),
});

const isEmpty = (value: unknown) => value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);

async function seedOnce() {
  const records = standardMasterRecords();
  const modules = [...new Set([...records.map((record) => record.module), "parking-model"])];
  await db.transaction(async (tx: Tx) => {
    const existing = await tx.select().from(platformMasterRecordsTable).where(inArray(platformMasterRecordsTable.moduleKey, modules));
    const ids = new Map(existing.map((row) => [`${row.moduleKey}:${row.code}`, row.id]));
    for (const seed of records) {
      const key = `${seed.module}:${seed.code}`;
      if (ids.has(key)) continue;
      const [record] = await tx.insert(platformMasterRecordsTable).values({
        moduleKey: seed.module, code: seed.code, name: seed.name, status: seed.status ?? "active",
        attributes: resolveRefs(seed.attributes as SeedValue, ids) as Record<string, unknown>,
      }).onConflictDoNothing().returning();
      if (!record) continue;
      ids.set(key, record.id);
      await tx.insert(platformMasterRecordHistoryTable).values({
        recordId: record.id, moduleKey: record.moduleKey, version: record.version, action: "seed", snapshot: snapshotOf(record), actorUserId: null,
      });
    }
    await upgradeToVehicleGroups(tx, ids);
    await fillGeneratorSettings(tx, ids);
    await retireOldLotTypes(tx);
    await syncParkingModelMatrix(tx);
    const models = await tx.select().from(platformMasterRecordsTable).where(eq(platformMasterRecordsTable.moduleKey, "parking-model"));
    const builtIns = models.filter((row) => row.moduleKey === "parking-model" && BUILT_IN_MODEL_SETTINGS[row.code] && !row.archivedAt);
    for (const row of builtIns) {
      const attributes = { ...((row.attributes ?? {}) as Record<string, unknown>) };
      const settings = resolveRefs(BUILT_IN_MODEL_SETTINGS[row.code] as SeedValue, ids) as Record<string, unknown>;
      const missing = Object.entries(settings).filter(([key]) => isEmpty(attributes[key]));
      if (!missing.length || attributes.structuredSeed === true) continue;
      for (const [key, value] of missing) attributes[key] = value;
      attributes.structuredSeed = true;
      const [record] = await tx.update(platformMasterRecordsTable).set({ attributes, version: row.version + 1, updatedAt: new Date() })
        .where(and(eq(platformMasterRecordsTable.id, row.id), eq(platformMasterRecordsTable.version, row.version))).returning();
      if (record) {
        await tx.insert(platformMasterRecordHistoryTable).values({
          recordId: record.id, moduleKey: record.moduleKey, version: record.version, action: "seed-update", snapshot: snapshotOf(record), actorUserId: null,
        });
      }
    }
  });
}

/**
 * One-time move to wheel groups: standard vehicle types still in a former category join their group, former categories
 * left empty are archived, VC-2W gets its new name and settings if untouched, and models, lane types and parking lot
 * types that picked vehicle types pick the groups of those types.
 */
async function upgradeToVehicleGroups(tx: Tx, ids: Map<string, number>) {
  const save = async (row: MasterRecord, change: Partial<Pick<MasterRecord, "name" | "attributes" | "archivedAt">>) => {
    const [record] = await tx.update(platformMasterRecordsTable).set({ ...change, version: row.version + 1, updatedAt: new Date() })
      .where(and(eq(platformMasterRecordsTable.id, row.id), eq(platformMasterRecordsTable.version, row.version))).returning();
    if (record) {
      await tx.insert(platformMasterRecordHistoryTable).values({
        recordId: record.id, moduleKey: record.moduleKey, version: record.version, action: "seed-update", snapshot: snapshotOf(record), actorUserId: null,
      });
    }
    return record;
  };
  const rows = await tx.select().from(platformMasterRecordsTable)
    .where(inArray(platformMasterRecordsTable.moduleKey, ["vehicle-category", "vehicle-type", ...VEHICLE_GROUP_MODULES]));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const legacyIds = new Map<number, number>();
  for (const [code, target] of Object.entries(LEGACY_VEHICLE_CATEGORIES)) {
    const from = ids.get(`vehicle-category:${code}`), to = ids.get(`vehicle-category:${target}`);
    if (from && to) legacyIds.set(from, to);
  }
  const standardGroup = new Map(VEHICLE_TYPES.map(([code, , , group]) => [code, ids.get(`vehicle-category:${group}`)]));
  for (const row of rows.filter((item) => item.moduleKey === "vehicle-type")) {
    const attributes = (row.attributes ?? {}) as Record<string, unknown>;
    const current = Number(attributes.categoryId);
    if (!legacyIds.has(current)) continue;
    const target = standardGroup.get(row.code) ?? legacyIds.get(current)!;
    const saved = await save(row, { attributes: { ...attributes, categoryId: target } });
    if (saved) byId.set(saved.id, saved);
  }
  const types = [...byId.values()].filter((row) => row.moduleKey === "vehicle-type" && !row.archivedAt);
  for (const legacyId of legacyIds.keys()) {
    const row = byId.get(legacyId);
    if (!row || row.archivedAt || types.some((type) => Number((type.attributes as Record<string, unknown>).categoryId) === legacyId)) continue;
    await save(row, { archivedAt: new Date() });
  }
  const twoWheel = byId.get(ids.get("vehicle-category:VC-2W") ?? 0);
  if (twoWheel && twoWheel.name === LEGACY_VC2W_NAME) {
    const { code: _code, name, ...settings } = VEHICLE_GROUPS[0];
    await save(twoWheel, { name, attributes: { ...settings, ...((twoWheel.attributes ?? {}) as Record<string, unknown>), description: settings.description } });
  }
  const groupOfType = new Map(types.map((type) => [type.id, Number((type.attributes as Record<string, unknown>).categoryId)] as const)
    .filter(([, group]) => group > 0));
  for (const row of [...byId.values()].filter((item) => VEHICLE_GROUP_MODULES.includes(item.moduleKey))) {
    const next = toVehicleGroups((row.attributes ?? {}) as Record<string, unknown>, groupOfType);
    if (next) await save(row, { attributes: next });
  }
}

const CATALOG_SEED_LEVEL = 3;

/**
 * Settings of the Parking Model matrix, once per record (`catalogSeed`), filling only what is empty so Super Admin's
 * edits stay: each standard lot type gets its code prefix (RES, APT…), model label, order and wheel groups, and the
 * name of the 20-type list while it still has its old seeded name; each standard lane mode gets its matrix number
 * and new name ("1 IN + 1 OUT"), and the lane modes outside the matrix become inactive. Standard lot types that never
 * had `laneModeIds` enable all 11 Lane Types of the matrix.
 */
async function fillGeneratorSettings(tx: Tx, ids: Map<string, number>) {
  const rows = await tx.select().from(platformMasterRecordsTable).where(inArray(platformMasterRecordsTable.moduleKey, ["parking-lot-type", "lane-mode"]));
  const matrixLaneIds = MATRIX_LANE_MODES.map((mode) => ids.get(`lane-mode:${mode.code}`)).filter((id): id is number => Boolean(id));
  for (const row of rows) {
    const attributes = { ...((row.attributes ?? {}) as Record<string, unknown>) };
    let name = row.name;
    let status = row.status;
    const lotType = row.moduleKey === "parking-lot-type" ? LOT_TYPE_MODEL_DEFAULTS[row.code] : undefined;
    const fresh = Number(attributes.catalogSeed) < CATALOG_SEED_LEVEL || !("catalogSeed" in attributes);
    let changed = false;
    if (fresh) {
      const defaults: Record<string, unknown> = {};
      if (lotType) {
        const seed = PARKING_LOT_TYPES.find(([code]) => code === row.code)!;
        if (LEGACY_LOT_TYPE_NAMES[row.code] === row.name && seed[1] !== row.name) {
          name = seed[1];
          attributes.nameVi = seed[2];
          attributes.characteristics = seed[3];
        }
        if (LEGACY_LOT_TYPE_PREFIXES[row.code] && attributes.modelPrefix === LEGACY_LOT_TYPE_PREFIXES[row.code]) attributes.modelPrefix = lotType.prefix;
        defaults.modelPrefix = lotType.prefix;
        defaults.modelLabel = lotType.label;
        defaults.sortOrder = lotType.order;
        defaults.vehicleGroupIds = lotType.groups.map((code) => ids.get(`vehicle-category:${code}`)).filter((id): id is number => Boolean(id));
      }
      const laneMode = row.moduleKey === "lane-mode" ? LANE_MODES.find((mode) => mode.code === row.code) : undefined;
      if (laneMode) {
        defaults.codeSuffix = laneMode.codeSuffix;
        if (laneMode.matrixNo !== null) defaults.matrixNo = laneMode.matrixNo;
        if (LEGACY_LANE_MODE_NAMES[row.code] === row.name) {
          name = laneMode.name;
          attributes.description = laneMode.description;
        }
        if (laneMode.inactive && status === "active") status = "inactive";
      }
      for (const [key, value] of Object.entries(defaults)) if (isEmpty(attributes[key])) attributes[key] = value;
      attributes.catalogSeed = CATALOG_SEED_LEVEL;
      changed = true;
    }
    if (lotType && !("laneModeIds" in attributes) && matrixLaneIds.length) {
      attributes.laneModeIds = matrixLaneIds;
      changed = true;
    }
    if (!changed) continue;
    const [record] = await tx.update(platformMasterRecordsTable).set({ name, status, attributes, version: row.version + 1, updatedAt: new Date() })
      .where(and(eq(platformMasterRecordsTable.id, row.id), eq(platformMasterRecordsTable.version, row.version))).returning();
    if (record) {
      await tx.insert(platformMasterRecordHistoryTable).values({
        recordId: record.id, moduleKey: record.moduleKey, version: record.version, action: "seed-update", snapshot: snapshotOf(record), actorUserId: null,
      });
    }
  }
}

/** Standard lot types no longer in the list (PLT014 Other Parking) are archived once, when no model or Site uses them. */
async function retireOldLotTypes(tx: Tx) {
  const rows = await tx.select().from(platformMasterRecordsTable)
    .where(and(inArray(platformMasterRecordsTable.moduleKey, ["parking-lot-type", "parking-model", "site"]), isNull(platformMasterRecordsTable.archivedAt)));
  for (const row of rows.filter((item) => item.moduleKey === "parking-lot-type" && RETIRED_LOT_TYPES.includes(item.code))) {
    const attributes = (row.attributes ?? {}) as Record<string, unknown>;
    if (attributes.retiredSeed === true) continue;
    const used = rows.some((item) => item.moduleKey !== "parking-lot-type" && Number(((item.attributes ?? {}) as Record<string, unknown>).parkingLotTypeId) === row.id);
    const [record] = await tx.update(platformMasterRecordsTable).set({
      attributes: { ...attributes, retiredSeed: true }, ...(used ? {} : { archivedAt: new Date() }), version: row.version + 1, updatedAt: new Date(),
    }).where(and(eq(platformMasterRecordsTable.id, row.id), eq(platformMasterRecordsTable.version, row.version))).returning();
    if (record) {
      await tx.insert(platformMasterRecordHistoryTable).values({
        recordId: record.id, moduleKey: record.moduleKey, version: record.version, action: "seed-update", snapshot: snapshotOf(record), actorUserId: null,
      });
    }
  }
}

let seeded: Promise<void> | null = null;

/**
 * Inserts the standard catalogs (20 parking lot types, 24 vehicle types, 11 Lane Types of the matrix and 4 former
 * lane modes kept inactive, device types, access methods, device profiles, 8 operation models), the sample model
 * "Smart Parking ANPR" and the Parking Model matrix (lot type × enabled Lane Type) once. Records already there,
 * edited or archived, are left alone. Never throws: a failed seed is logged and retried on the next call.
 */
export async function ensurePlatformMasterSeed(): Promise<void> {
  if (!seeded) {
    seeded = ensureParkingModelSeed().then(seedOnce).catch((error) => {
      seeded = null;
      logger.warn({ error }, "platform master seed failed");
    });
  }
  return seeded;
}

/** For lookups by code of the seeded catalogs. */
export async function masterRecordsByModule(moduleKey: string) {
  return db.select().from(platformMasterRecordsTable)
    .where(and(eq(platformMasterRecordsTable.moduleKey, moduleKey), isNull(platformMasterRecordsTable.archivedAt)));
}

export type { SeedRecord };
