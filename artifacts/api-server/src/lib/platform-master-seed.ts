import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, platformMasterRecordHistoryTable, platformMasterRecordsTable } from "@workspace/db";
import { logger } from "./logger";
import { ensureParkingModelSeed } from "./parking-models";
import { standardMasterRecords, type SeedRecord, type SeedValue } from "./platform-master-catalog";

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
      vehicleTypeIds: ["VT003", "VT005", "VT007", "VT008", "VT009", "VT010"].map((vt) => ({ ref: `vehicle-type:${vt}` })),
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
    const builtIns = existing.filter((row) => row.moduleKey === "parking-model" && BUILT_IN_MODEL_SETTINGS[row.code] && !row.archivedAt);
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

let seeded: Promise<void> | null = null;

/**
 * Inserts the standard catalogs (14 parking lot types, 24 vehicle types, 7 lane modes, device types, access methods,
 * device profiles) and the sample model "Smart Parking ANPR" once. Records already there, edited or archived, are left
 * alone. Never throws: a failed seed is logged and retried on the next call.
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
