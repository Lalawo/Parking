import { and, eq, inArray } from "drizzle-orm";
import { db, platformMasterRecordHistoryTable, platformMasterRecordsTable } from "@workspace/db";
import { logger } from "./logger";
import { ensurePlatformMasterSeed } from "./platform-master-seed";
import { BUILT_IN_PARKING_MODELS, PARKING_MODEL_CODES, type ParkingModelCode } from "./parking-model-rules";

export { lanesFitModel, BUILT_IN_PARKING_MODELS, PARKING_MODEL_CODES } from "./parking-model-rules";

/**
 * The one source of truth for parking models (MODE). A parking lot stores its model code in `parking_lots.parking_mode`;
 * the lane count of MODE_1..MODE_4 is fixed by the code, CUSTOM lets the lanes be chosen (1–16).
 *
 * Super Admin manages the models as master data (module "parking-model", 5.1 Parking Model Management). The built-in
 * models are seeded there once, published, and their name, description and deployment notes are read back from the
 * published record, so what Super Admin edits there is what lot creation and site configuration show.
 */
export const PARKING_MODEL_MODULE = "parking-model";

export type ParkingModelOption = {
  value: ParkingModelCode; label: string; description: string; entryLaneCount: number | null; exitLaneCount: number | null;
  deploymentMode: string; summary: string; connectionSummary: string; softwarePlacement: string; importantNote: string;
  /** The master record behind it, when Super Admin's published version is in use. */
  recordId: number | null; version: number | null;
};

let seeded: Promise<void> | null = null;

/** Idempotent: inserts each missing built-in model as a published record, never overwrites Super Admin's edits. */
export function ensureParkingModelSeed(): Promise<void> {
  if (!seeded) {
    seeded = seed().catch((error) => {
      seeded = null;
      throw error;
    });
  }
  return seeded;
}

async function seed() {
  const existing = await db.select({ code: platformMasterRecordsTable.code }).from(platformMasterRecordsTable)
    .where(and(eq(platformMasterRecordsTable.moduleKey, PARKING_MODEL_MODULE), inArray(platformMasterRecordsTable.code, PARKING_MODEL_CODES)));
  const have = new Set(existing.map((row) => row.code));
  const missing = BUILT_IN_PARKING_MODELS.filter((model) => !have.has(model.value));
  if (!missing.length) return;
  await db.transaction(async (tx) => {
    for (const model of missing) {
      const [record] = await tx.insert(platformMasterRecordsTable).values({
        moduleKey: PARKING_MODEL_MODULE, code: model.value, name: model.label, status: "published",
        attributes: {
          description: model.description, entryLanes: model.entryLaneCount, exitLanes: model.exitLaneCount,
          deploymentMode: DEPLOYMENT_LABELS[model.deploymentMode], summary: model.summary, connectionSummary: model.connectionSummary,
          softwarePlacement: model.softwarePlacement, importantNote: model.importantNote,
          accessValidation: "Theo quyền gửi xe (entitlement)", paymentFlow: "Trả khi ra", offlineMode: "Local Core xếp hàng rồi đồng bộ",
          entryFlow: "Camera đọc biển số hoặc quẹt thẻ, kiểm tra quyền gửi xe và danh sách cấm, mở barie và tạo phiên gửi xe. Biển số độ tin cậy thấp chờ nhân viên xác nhận.",
          exitFlow: "Đọc biển số hoặc thẻ, khớp phiên đang gửi, tính phí theo biểu phí của bãi (miễn phí nếu quyền gửi xe đã bao phí), thu tiền mặt hoặc QR, mở barie.",
          exceptionFlow: "Không đọc được biển: nhân viên nhập tay. Mất vé hoặc thẻ: lập hồ sơ mất vé. Sai làn, xe quá giờ: xử lý theo quy tắc của bãi và ghi nhật ký.",
          releaseNote: "Mô hình chuẩn của hệ thống.",
        },
      }).onConflictDoNothing().returning();
      if (!record) continue;
      await tx.insert(platformMasterRecordHistoryTable).values({
        recordId: record.id, moduleKey: record.moduleKey, version: record.version, action: "seed",
        snapshot: { code: record.code, name: record.name, status: record.status, attributes: record.attributes, archived: false }, actorUserId: null,
      });
    }
  });
}

const text = (value: unknown, fallback: string) => typeof value === "string" && value.trim() ? value.trim() : fallback;

const DEPLOYMENT_MODES = ["SINGLE_LOCAL", "SITE_CORE_EDGE", "HIGH_AVAILABILITY", "MULTI_SITE"];
const DEPLOYMENT_LABELS: Record<string, string> = {
  SINGLE_LOCAL: "SINGLE_LOCAL · Một máy tại bãi", SITE_CORE_EDGE: "SITE_CORE_EDGE · Máy trung tâm + máy tại làn",
  HIGH_AVAILABILITY: "HIGH_AVAILABILITY · Dự phòng (HA)", MULTI_SITE: "MULTI_SITE · Nhiều bãi dùng chung",
};
/** The master form stores "CODE · label"; lot creation needs the code. */
function deploymentCode(value: unknown, fallback: string) {
  const code = typeof value === "string" ? value.split("·")[0].trim().toUpperCase() : "";
  return DEPLOYMENT_MODES.includes(code) ? code : fallback;
}

/**
 * The parking models a lot can use, in code order. Name, description and deployment notes come from the published
 * master record when there is one; the lane counts always come from the code, so editing a model can never make
 * existing lots invalid.
 */
export async function loadParkingModels(): Promise<ParkingModelOption[]> {
  // Also seeds the catalogs the models refer to (lane modes, device types…); never throws.
  await ensurePlatformMasterSeed();
  let records: Array<typeof platformMasterRecordsTable.$inferSelect> = [];
  try {
    records = await db.select().from(platformMasterRecordsTable).where(and(
      eq(platformMasterRecordsTable.moduleKey, PARKING_MODEL_MODULE), eq(platformMasterRecordsTable.status, "published"),
      inArray(platformMasterRecordsTable.code, PARKING_MODEL_CODES),
    ));
  } catch (error) {
    logger.warn({ error }, "parking model records could not be read; using built-in models");
  }
  return BUILT_IN_PARKING_MODELS.map((model) => {
    const record = records.find((row) => row.code === model.value && !row.archivedAt);
    const attributes = (record?.attributes ?? {}) as Record<string, unknown>;
    return {
      value: model.value,
      label: text(record?.name, model.label),
      description: text(attributes.description, model.description),
      entryLaneCount: model.entryLaneCount,
      exitLaneCount: model.exitLaneCount,
      deploymentMode: deploymentCode(attributes.deploymentMode, model.deploymentMode),
      summary: text(attributes.summary, model.summary),
      connectionSummary: text(attributes.connectionSummary, model.connectionSummary),
      softwarePlacement: text(attributes.softwarePlacement, model.softwarePlacement),
      importantNote: text(attributes.importantNote, model.importantNote),
      recordId: record?.id ?? null,
      version: record?.version ?? null,
    };
  });
}

