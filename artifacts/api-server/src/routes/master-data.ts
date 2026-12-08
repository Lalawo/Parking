import { Router, type Request, type Response } from "express";
import { and, asc, count, desc, eq, ilike, isNotNull, isNull, or, sql } from "drizzle-orm";
import {
  db, lostDamagedTicketCasesTable, parkingLotsTable, parkingSessionsTable, platformMasterRecordHistoryTable, platformMasterRecordsTable, systemLogsTable,
} from "@workspace/db";
import {
  MODULE_KEY_PATTERN, normalizeName, statusAfterEdit, statusAllowed, transitionAllowed, validateAttributes, validateCreate,
} from "../lib/master-data";
import { syncParkingModelMatrix } from "../lib/parking-model-matrix";
import { ensurePlatformMasterSeed } from "../lib/platform-master-seed";

/**
 * Super Admin master data: /api/platform-admin/master-data/modules/:module[/:id]. Super Admin only.
 * Every write bumps the record version, stores a snapshot and writes a system log line.
 */
const router = Router();
type MasterRecord = typeof platformMasterRecordsTable.$inferSelect;
type Executor = Pick<typeof db, "insert">;

function superAdminOnly(req: Request, res: Response) {
  if (req.auth?.role === "super_admin") return true;
  res.status(403).json({ error: "Chỉ Super Admin được quản lý danh mục này." });
  return false;
}

function moduleKeyOf(req: Request, res: Response) {
  const moduleKey = String(req.params.module ?? "");
  if (MODULE_KEY_PATTERN.test(moduleKey)) return moduleKey;
  res.status(400).json({ error: "Mã module không hợp lệ." });
  return null;
}

function idOf(req: Request, res: Response) {
  const id = Number(req.params.id);
  if (Number.isSafeInteger(id) && id > 0) return id;
  res.status(400).json({ error: "Mã bản ghi không hợp lệ." });
  return null;
}

function isUniqueViolation(error: unknown) {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth += 1) {
    if ((current as { code?: unknown }).code === "23505") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

const snapshotOf = (record: MasterRecord) => ({
  code: record.code, name: record.name, status: record.status, attributes: record.attributes, archived: Boolean(record.archivedAt),
});

async function remember(ex: Executor, record: MasterRecord, action: string, actorUserId: number) {
  await ex.insert(platformMasterRecordHistoryTable).values({
    recordId: record.id, moduleKey: record.moduleKey, version: record.version, action, snapshot: snapshotOf(record), actorUserId,
  });
  await ex.insert(systemLogsTable).values({
    userId: actorUserId, action: `master_data.${action}`, module: "platform_admin", entityType: `master:${record.moduleKey}`,
    entityId: record.id, details: JSON.stringify({ code: record.code, version: record.version, status: record.status }), level: "info",
  });
}

async function loadRecord(moduleKey: string, id: number) {
  const [record] = await db.select().from(platformMasterRecordsTable)
    .where(and(eq(platformMasterRecordsTable.id, id), eq(platformMasterRecordsTable.moduleKey, moduleKey))).limit(1);
  return record ?? null;
}

/**
 * Keeps Site, Parking Lot and Partner consistent: a lot can only be assigned to (or commissioned under) a Site of its own
 * partner, belongs to one Site at a time, and a Site cannot move to another partner while it has lots.
 */
async function linkProblem(moduleKey: string, attributes: Record<string, unknown>, recordId: number | null): Promise<string | null> {
  if (moduleKey === "site" && recordId) {
    const partnerId = Number(attributes.partnerId);
    const assignments = await db.select({ attributes: platformMasterRecordsTable.attributes }).from(platformMasterRecordsTable).where(and(
      eq(platformMasterRecordsTable.moduleKey, "site-lot-assignment"), isNull(platformMasterRecordsTable.archivedAt),
      sql`(${platformMasterRecordsTable.attributes}->>'siteId')::text = ${String(recordId)}`,
    ));
    const lotIds = assignments.map((row) => Number((row.attributes as Record<string, unknown>).lotId)).filter((id) => id > 0);
    if (!lotIds.length || !partnerId) return null;
    const lots = await db.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable);
    return lots.some((lot) => lotIds.includes(lot.id) && lot.partnerId !== partnerId)
      ? "Site đang có bãi xe của đối tác hiện tại. Gỡ các bãi khỏi Site trước khi đổi đối tác." : null;
  }
  if (moduleKey !== "site-lot-assignment" && moduleKey !== "site-commissioning") return null;
  const siteId = Number(attributes.siteId);
  const lotId = Number(attributes.lotId);
  if (!siteId || !lotId) return "Chọn Site và bãi xe.";
  const [site] = await db.select().from(platformMasterRecordsTable).where(and(
    eq(platformMasterRecordsTable.id, siteId), eq(platformMasterRecordsTable.moduleKey, "site"), isNull(platformMasterRecordsTable.archivedAt),
  )).limit(1);
  if (!site) return "Không tìm thấy Site.";
  const [lot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  if (!lot) return "Không tìm thấy bãi xe.";
  const sitePartner = Number((site.attributes as Record<string, unknown>).partnerId);
  if (sitePartner && sitePartner !== lot.partnerId) return "Bãi xe và Site phải thuộc cùng một đối tác.";
  if (moduleKey === "site-lot-assignment") {
    const [other] = await db.select({ code: platformMasterRecordsTable.code }).from(platformMasterRecordsTable).where(and(
      eq(platformMasterRecordsTable.moduleKey, "site-lot-assignment"), isNull(platformMasterRecordsTable.archivedAt),
      sql`(${platformMasterRecordsTable.attributes}->>'lotId')::text = ${String(lotId)}`,
      recordId ? sql`${platformMasterRecordsTable.id} <> ${recordId}` : sql`true`,
    )).limit(1);
    if (other) return `Bãi xe này đã thuộc một Site khác (phân bổ ${other.code}). Sửa phân bổ đó thay vì tạo mới.`;
  }
  return null;
}

/** Record counts per module and status, for the dashboards. */
/**
 * Lost and damaged ticket cases across all parking lots, read only. Site Admins open and review them on their lot;
 * the platform sees every lot so it can follow up on slow or unusual cases.
 */
router.get("/lost-damaged-cases", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const rows = await db.select({
    id: lostDamagedTicketCasesTable.id,
    lotId: lostDamagedTicketCasesTable.lotId,
    lotName: parkingLotsTable.name,
    sessionId: lostDamagedTicketCasesTable.sessionId,
    plateNumber: parkingSessionsTable.plateNumber,
    entryTime: parkingSessionsTable.entryTime,
    type: lostDamagedTicketCasesTable.type,
    reason: lostDamagedTicketCasesTable.reason,
    status: lostDamagedTicketCasesTable.status,
    reviewReason: lostDamagedTicketCasesTable.reviewReason,
    createdAt: lostDamagedTicketCasesTable.createdAt,
    reviewedAt: lostDamagedTicketCasesTable.reviewedAt,
  }).from(lostDamagedTicketCasesTable)
    .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, lostDamagedTicketCasesTable.lotId))
    .innerJoin(parkingSessionsTable, eq(parkingSessionsTable.id, lostDamagedTicketCasesTable.sessionId))
    .orderBy(desc(lostDamagedTicketCasesTable.createdAt))
    .limit(500);
  res.json(rows);
});

router.get("/summary", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  await ensurePlatformMasterSeed();
  const rows = await db.select({
    moduleKey: platformMasterRecordsTable.moduleKey, status: platformMasterRecordsTable.status, total: count(),
  }).from(platformMasterRecordsTable).where(isNull(platformMasterRecordsTable.archivedAt))
    .groupBy(platformMasterRecordsTable.moduleKey, platformMasterRecordsTable.status);
  res.json(rows.map((row) => ({ ...row, total: Number(row.total) })));
});

/** Recent changes in one module (version management views). */
router.get("/modules/:module/history", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const moduleKey = moduleKeyOf(req, res);
  if (!moduleKey) return;
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const rows = await db.select({
    id: platformMasterRecordHistoryTable.id, recordId: platformMasterRecordHistoryTable.recordId,
    version: platformMasterRecordHistoryTable.version, action: platformMasterRecordHistoryTable.action,
    snapshot: platformMasterRecordHistoryTable.snapshot, actorUserId: platformMasterRecordHistoryTable.actorUserId,
    createdAt: platformMasterRecordHistoryTable.createdAt,
  }).from(platformMasterRecordHistoryTable).where(eq(platformMasterRecordHistoryTable.moduleKey, moduleKey))
    .orderBy(desc(platformMasterRecordHistoryTable.createdAt), desc(platformMasterRecordHistoryTable.id)).limit(limit);
  res.json(rows);
});

router.get("/modules/:module", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const moduleKey = moduleKeyOf(req, res);
  if (!moduleKey) return;
  await ensurePlatformMasterSeed();
  const q = String(req.query.q ?? "").trim().slice(0, 100);
  const status = String(req.query.status ?? "").trim();
  const archived = req.query.archived === "1";
  const conditions = [
    eq(platformMasterRecordsTable.moduleKey, moduleKey),
    archived ? isNotNull(platformMasterRecordsTable.archivedAt) : isNull(platformMasterRecordsTable.archivedAt),
  ];
  if (status) conditions.push(eq(platformMasterRecordsTable.status, status));
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    conditions.push(or(ilike(platformMasterRecordsTable.code, pattern), ilike(platformMasterRecordsTable.name, pattern),
      sql`${platformMasterRecordsTable.attributes}::text ilike ${pattern}`)!);
  }
  const rows = await db.select().from(platformMasterRecordsTable).where(and(...conditions))
    .orderBy(asc(platformMasterRecordsTable.code)).limit(1000);
  // Numbers in codes in numeric order: VC-2W, VC-4W, VC-6W, VC-10W.
  res.json(rows.sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true })));
});

router.get("/modules/:module/:id", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const moduleKey = moduleKeyOf(req, res);
  const id = moduleKey && idOf(req, res);
  if (!moduleKey || !id) return;
  const record = await loadRecord(moduleKey, id);
  if (!record) return void res.status(404).json({ error: "Không tìm thấy bản ghi." });
  const history = await db.select().from(platformMasterRecordHistoryTable)
    .where(eq(platformMasterRecordHistoryTable.recordId, id))
    .orderBy(desc(platformMasterRecordHistoryTable.version), desc(platformMasterRecordHistoryTable.id)).limit(200);
  res.json({ record, history });
});

router.post("/modules/:module", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const moduleKey = moduleKeyOf(req, res);
  if (!moduleKey) return;
  const checked = validateCreate(moduleKey, (req.body ?? {}) as Record<string, unknown>);
  if (!checked.ok) return void res.status(400).json({ error: checked.error });
  const linkError = await linkProblem(moduleKey, checked.value.attributes, null);
  if (linkError) return void res.status(409).json({ error: linkError });
  try {
    const record = await db.transaction(async (tx) => {
      const [created] = await tx.insert(platformMasterRecordsTable).values({
        moduleKey, ...checked.value, createdBy: req.auth!.userId, updatedBy: req.auth!.userId,
      }).returning();
      await remember(tx, created, "created", req.auth!.userId);
      if (moduleKey === "parking-lot-type") await syncParkingModelMatrix(tx, { lotTypeIds: [created.id], actorUserId: req.auth!.userId });
      return created;
    });
    res.status(201).json(record);
  } catch (error) {
    if (isUniqueViolation(error)) return void res.status(409).json({ error: "Mã này đã tồn tại trong danh mục." });
    throw error;
  }
});

/** Edit name/attributes and/or change status. `expectedVersion` guards against overwriting someone else's change. */
router.patch("/modules/:module/:id", async (req, res) => {
  if (!superAdminOnly(req, res)) return;
  const moduleKey = moduleKeyOf(req, res);
  const id = moduleKey && idOf(req, res);
  if (!moduleKey || !id) return;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const current = await loadRecord(moduleKey, id);
  if (!current) return void res.status(404).json({ error: "Không tìm thấy bản ghi." });
  if (current.archivedAt) return void res.status(409).json({ error: "Bản ghi đã lưu trữ. Khôi phục trước khi sửa." });
  if (Number(body.expectedVersion) !== current.version) {
    return void res.status(409).json({ error: "Bản ghi vừa được người khác thay đổi. Tải lại rồi sửa tiếp.", current });
  }
  const contentChanged = body.name !== undefined || body.attributes !== undefined;
  let name = current.name;
  if (body.name !== undefined) {
    name = normalizeName(body.name);
    if (!name || name.length > 200) return void res.status(400).json({ error: "Tên bắt buộc, tối đa 200 ký tự." });
  }
  let attributes = current.attributes;
  if (body.attributes !== undefined) {
    const checked = validateAttributes(body.attributes);
    if (!checked.ok) return void res.status(400).json({ error: checked.error });
    attributes = checked.attributes;
    const linkError = await linkProblem(moduleKey, attributes as Record<string, unknown>, id);
    if (linkError) return void res.status(409).json({ error: linkError });
  }
  let status = contentChanged ? statusAfterEdit(moduleKey, current.status) : current.status;
  if (typeof body.status === "string" && body.status !== status) {
    if (!statusAllowed(moduleKey, body.status) || !transitionAllowed(moduleKey, status, body.status)) {
      return void res.status(400).json({ error: `Không chuyển được từ "${status}" sang "${body.status}".` });
    }
    status = body.status;
  }
  const action = !contentChanged && status !== current.status ? `status.${status}` : "updated";
  const record = await db.transaction(async (tx) => {
    const [updated] = await tx.update(platformMasterRecordsTable).set({
      name, attributes, status, version: current.version + 1, updatedBy: req.auth!.userId, updatedAt: new Date(),
    }).where(and(eq(platformMasterRecordsTable.id, id), eq(platformMasterRecordsTable.version, current.version))).returning();
    if (!updated) return null;
    await remember(tx, updated, action, req.auth!.userId);
    if (moduleKey === "parking-lot-type") await syncParkingModelMatrix(tx, { lotTypeIds: [updated.id], actorUserId: req.auth!.userId });
    return updated;
  });
  if (!record) return void res.status(409).json({ error: "Bản ghi vừa được người khác thay đổi. Tải lại rồi sửa tiếp." });
  res.json(record);
});

async function setArchived(req: Request, res: Response, archive: boolean) {
  if (!superAdminOnly(req, res)) return;
  const moduleKey = moduleKeyOf(req, res);
  const id = moduleKey && idOf(req, res);
  if (!moduleKey || !id) return;
  const current = await loadRecord(moduleKey, id);
  if (!current) return void res.status(404).json({ error: "Không tìm thấy bản ghi." });
  if (Boolean(current.archivedAt) === archive) return void res.json(current);
  if (archive && moduleKey === "site") {
    const [linked] = await db.select({ id: platformMasterRecordsTable.id }).from(platformMasterRecordsTable).where(and(
      eq(platformMasterRecordsTable.moduleKey, "site-lot-assignment"), isNull(platformMasterRecordsTable.archivedAt),
      sql`(${platformMasterRecordsTable.attributes}->>'siteId')::text = ${String(id)}`,
    )).limit(1);
    if (linked) return void res.status(409).json({ error: "Site đang có bãi xe. Gỡ các bãi khỏi Site (Parking Lot Assignment) trước khi lưu trữ." });
  }
  if (!archive && moduleKey === "site-lot-assignment") {
    const linkError = await linkProblem(moduleKey, current.attributes as Record<string, unknown>, id);
    if (linkError) return void res.status(409).json({ error: linkError });
  }
  const record = await db.transaction(async (tx) => {
    const [updated] = await tx.update(platformMasterRecordsTable).set({
      archivedAt: archive ? new Date() : null, version: current.version + 1, updatedBy: req.auth!.userId, updatedAt: new Date(),
    }).where(eq(platformMasterRecordsTable.id, id)).returning();
    await remember(tx, updated, archive ? "archived" : "restored", req.auth!.userId);
    return updated;
  });
  res.json(record);
}

router.post("/modules/:module/:id/archive", (req, res) => setArchived(req, res, true));
router.post("/modules/:module/:id/restore", (req, res) => setArchived(req, res, false));

export default router;
