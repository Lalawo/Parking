import { Router } from "express";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  cardAssignmentsTable, cardBatchesTable, cardFormatsTable, cardProductsTable, cardProvidersTable, cardStockTransactionsTable, cardTechnologiesTable, cardTypesTable,
  cardWarehousesTable, cardsTable, customersTable, db, parkingLotsTable, usersTable, vehiclesTable, CARD_STATUSES,
} from "@workspace/db";
import { writeAudit, writeStockMoves } from "../../lib/cards/audit";
import {
  CARD_STATUS_LABELS, STOCK_TYPE_LABELS, TARGET_TYPE_LABELS, compactPlate, documentCode, fail, fingerprintOf, handle, isIsoDate, maskUid, normalizeUid,
  pageParams, positiveInt, reserveIds, text, vnDate,
} from "../../lib/cards/common";
import { actorOf, canManageWarehouse, cardScope, holderAssignmentCondition, holderAssignmentOrder, isAdmin, warehouseScope, type CardActor } from "../../lib/cards/scope";
import { holderNames } from "../../lib/cards/subjects";
import { WAREHOUSE_TYPE_LABELS, ensurePartnerWarehouse, ensurePlatformWarehouse, loadWarehouse } from "../../lib/cards/warehouses";

const router = Router();

export const uidVisible = (actor: CardActor) => isAdmin(actor);

/** Card rows for lists: product, type, warehouse and current holder. */
export async function cardRows(actor: CardActor, where: SQL, options: { limit: number; offset: number; order?: SQL[] }) {
  const rows = await db.select({
    card: cardsTable,
    productName: cardProductsTable.name, productCode: cardProductsTable.productCode, cardTypeId: cardTypesTable.id,
    cardTypeCode: cardTypesTable.code, cardTypeName: cardTypesTable.name, credentialKind: cardTechnologiesTable.credentialKind,
    warehouseName: cardWarehousesTable.name, warehouseType: cardWarehousesTable.locationType, warehouseLotId: cardWarehousesTable.lotId,
    batchCode: cardBatchesTable.batchCode,
  }).from(cardsTable)
    .innerJoin(cardProductsTable, eq(cardProductsTable.id, cardsTable.productId))
    .innerJoin(cardTypesTable, eq(cardTypesTable.id, cardProductsTable.cardTypeId))
    .innerJoin(cardTechnologiesTable, eq(cardTechnologiesTable.id, cardProductsTable.technologyId))
    .innerJoin(cardWarehousesTable, eq(cardWarehousesTable.id, cardsTable.currentWarehouseId))
    .leftJoin(cardBatchesTable, eq(cardBatchesTable.id, cardsTable.batchId))
    .where(where).orderBy(...(options.order ?? [desc(cardsTable.updatedAt), desc(cardsTable.id)])).limit(options.limit).offset(options.offset);
  const ids = rows.map((row) => row.card.id);
  const assignments = ids.length ? await db.select().from(cardAssignmentsTable)
    .where(and(inArray(cardAssignmentsTable.cardId, ids), holderAssignmentCondition())).orderBy(...holderAssignmentOrder) : [];
  const names = await holderNames(db, assignments);
  const showUid = uidVisible(actor);
  return rows.map((row) => {
    const assignment = assignments.find((item) => item.cardId === row.card.id);
    const holder = assignment ? names(assignment) : null;
    return {
      id: row.card.id, cardCode: row.card.cardCode, cardUid: showUid ? row.card.cardUid : null, uidMasked: maskUid(row.card.cardUid),
      cardSerial: row.card.cardSerial, status: row.card.status, statusLabel: CARD_STATUS_LABELS[row.card.status], statusReason: row.card.statusReason,
      productId: row.card.productId, productName: row.productName, productCode: row.productCode, cardTypeId: row.cardTypeId, cardTypeCode: row.cardTypeCode,
      cardTypeName: row.cardTypeName, credentialKind: row.credentialKind,
      warehouseId: row.card.currentWarehouseId, warehouseName: row.warehouseName, warehouseType: row.warehouseType, warehouseTypeLabel: WAREHOUSE_TYPE_LABELS[row.warehouseType],
      batchCode: row.batchCode, issuedAt: row.card.issuedAt, lastUsedAt: row.card.lastUsedAt, updatedAt: row.card.updatedAt,
      holder: assignment && holder ? {
        assignmentId: assignment.id, targetType: assignment.targetType, targetTypeLabel: TARGET_TYPE_LABELS[assignment.targetType],
        name: holder.name, phone: showUid ? holder.phone : maskUid(holder.phone), lotId: assignment.lotId, validTo: assignment.validTo,
      } : null,
    };
  });
}

function listFilters(actor: CardActor, query: Record<string, unknown>) {
  const conditions: SQL[] = [cardScope(actor)];
  const status = typeof query.status === "string" ? query.status : "";
  if (status === "BLOCKED") conditions.push(inArray(cardsTable.status, ["SUSPENDED", "LOST", "DAMAGED"]));
  else if ((CARD_STATUSES as readonly string[]).includes(status)) conditions.push(eq(cardsTable.status, status));
  const warehouseId = positiveInt(query.warehouseId);
  if (warehouseId) conditions.push(eq(cardsTable.currentWarehouseId, warehouseId));
  const productId = positiveInt(query.productId);
  if (productId) conditions.push(eq(cardsTable.productId, productId));
  const cardTypeId = positiveInt(query.cardTypeId);
  if (cardTypeId) conditions.push(sql`${cardsTable.productId} in (select id from card_products where card_type_id = ${cardTypeId})`);
  const batchId = positiveInt(query.batchId);
  if (batchId) conditions.push(eq(cardsTable.batchId, batchId));
  const lotId = positiveInt(query.lotId);
  if (lotId) {
    conditions.push(or(
      sql`${cardsTable.currentWarehouseId} in (select id from card_warehouses where location_type = 'SITE' and lot_id = ${lotId})`,
      sql`exists (select 1 from card_assignments a where a.card_id = ${cardsTable.id} and a.status in ('ACTIVE', 'PENDING') and a.lot_id = ${lotId})`,
    )!);
  }
  const q = text(query.q, 80);
  if (q) {
    const like = `%${q}%`;
    const compact = compactPlate(q);
    conditions.push(or(
      ilike(cardsTable.cardCode, like), ilike(cardsTable.cardSerial, like),
      uidVisible(actor) ? ilike(cardsTable.cardUid, like) : eq(cardsTable.uidFingerprint, fingerprintOf(q)),
      sql`exists (select 1 from card_assignments a left join customers c on c.id = a.customer_id left join vehicles v on v.id = a.vehicle_id
        left join organizations o on o.id = a.organization_id left join staff s on s.id = a.staff_id
        where a.card_id = ${cardsTable.id} and a.status in ('ACTIVE', 'PENDING') and (
          c.name ilike ${like} or c.phone ilike ${like} or o.organization_name ilike ${like} or s.name ilike ${like}
          or (${compact} <> '' and regexp_replace(upper(coalesce(v.plate_number, '')), '[^0-9A-Z]', '', 'g') like ${`%${compact}%`})
          or a.apartment_code ilike ${like} or a.employee_code ilike ${like}))`,
    )!);
  }
  return and(...conditions)!;
}

router.get("/", handle(async (req) => {
  const actor = actorOf(req);
  if (actor.role === "technical_admin") fail(403, "Không có quyền xem kho thẻ.", "ROLE_DENIED");
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  const where = listFilters(actor, req.query as Record<string, unknown>);
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardsTable).where(where);
  const counts = await db.select({ status: cardsTable.status, total: sql<number>`count(*)::int` }).from(cardsTable)
    .where(listFilters(actor, { ...req.query, status: undefined } as Record<string, unknown>)).groupBy(cardsTable.status);
  return {
    items: await cardRows(actor, where, { limit: pageSize, offset }),
    total: Number(total), page, pageSize,
    byStatus: Object.fromEntries(counts.map((row) => [row.status, Number(row.total)])),
    statusLabels: CARD_STATUS_LABELS,
  };
}));

/** Scan/typed UID, serial or CRD code → the card (for forms). */
router.get("/lookup", handle(async (req) => {
  const actor = actorOf(req);
  const value = normalizeUid(req.query.uid ?? req.query.q);
  if (value.length < 3) fail(400, "Nhập hoặc quét mã thẻ.");
  const where = and(cardScope(actor), or(eq(cardsTable.uidFingerprint, fingerprintOf(value)), eq(cardsTable.cardSerial, value), eq(cardsTable.cardCode, value)))!;
  const [card] = await cardRows(actor, where, { limit: 1, offset: 0 });
  if (!card) {
    const [exists] = await db.select({ id: cardsTable.id }).from(cardsTable).where(eq(cardsTable.uidFingerprint, fingerprintOf(value))).limit(1);
    fail(404, exists ? "Thẻ này thuộc kho/bãi ngoài phạm vi của bạn." : "Mã thẻ chưa được nhập kho.", exists ? "CARD_OUT_OF_SCOPE" : "CARD_NOT_FOUND");
  }
  return card;
}));

router.get("/stock", handle(async (req) => {
  const actor = actorOf(req);
  if (actor.role === "technical_admin") fail(403, "Không có quyền xem kho thẻ.", "ROLE_DENIED");
  const warehouseId = positiveInt(req.query.warehouseId);
  const rows = await db.select({
    warehouseId: cardsTable.currentWarehouseId, productId: cardsTable.productId, productName: cardProductsTable.name, cardTypeName: cardTypesTable.name,
    status: cardsTable.status, total: sql<number>`count(*)::int`,
  }).from(cardsTable)
    .innerJoin(cardProductsTable, eq(cardProductsTable.id, cardsTable.productId))
    .innerJoin(cardTypesTable, eq(cardTypesTable.id, cardProductsTable.cardTypeId))
    .where(and(sql`${cardsTable.currentWarehouseId} in (select ${cardWarehousesTable.id} from ${cardWarehousesTable} where ${warehouseScope(actor)})`, warehouseId ? eq(cardsTable.currentWarehouseId, warehouseId) : sql`true`))
    .groupBy(cardsTable.currentWarehouseId, cardsTable.productId, cardProductsTable.name, cardTypesTable.name, cardsTable.status);
  return { items: rows.map((row) => ({ ...row, total: Number(row.total), statusLabel: CARD_STATUS_LABELS[row.status] })) };
}));

/** Stock ledger: every movement of a card between warehouses, into use and out of use (TQ-13). */
router.get("/stock-transactions", handle(async (req) => {
  const actor = actorOf(req);
  if (!isAdmin(actor)) fail(403, "Không có quyền xem sổ kho thẻ.", "ROLE_DENIED");
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  const moves = cardStockTransactionsTable;
  const inScope = sql`(select ${cardWarehousesTable.id} from ${cardWarehousesTable} where ${warehouseScope(actor)})`;
  const conditions: SQL[] = [actor.isSuper ? sql`true` : or(sql`${moves.fromWarehouseId} in ${inScope}`, sql`${moves.toWarehouseId} in ${inScope}`)!];
  const warehouseId = positiveInt(req.query.warehouseId);
  if (warehouseId) conditions.push(or(eq(moves.fromWarehouseId, warehouseId), eq(moves.toWarehouseId, warehouseId))!);
  const type = text(req.query.type, 30);
  if (type && STOCK_TYPE_LABELS[type]) conditions.push(eq(moves.transactionType, type));
  const q = text(req.query.q, 80);
  if (q) conditions.push(or(ilike(moves.referenceCode, `%${q}%`), sql`${moves.cardId} in (select id from cards where card_code ilike ${`%${q}%`})`)!);
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(moves).where(where);
  const rows = await db.select({
    move: moves, cardCode: cardsTable.cardCode, actorName: usersTable.name,
    fromName: sql<string | null>`(select name from card_warehouses where id = ${moves.fromWarehouseId})`,
    toName: sql<string | null>`(select name from card_warehouses where id = ${moves.toWarehouseId})`,
  }).from(moves).innerJoin(cardsTable, eq(cardsTable.id, moves.cardId)).leftJoin(usersTable, eq(usersTable.id, moves.createdBy))
    .where(where).orderBy(desc(moves.id)).limit(pageSize).offset(offset);
  return {
    items: rows.map((row) => ({
      id: row.move.id, cardId: row.move.cardId, cardCode: row.cardCode, transactionType: row.move.transactionType,
      typeLabel: STOCK_TYPE_LABELS[row.move.transactionType] ?? row.move.transactionType, fromName: row.fromName, toName: row.toName,
      referenceType: row.move.referenceType, referenceCode: row.move.referenceCode, note: row.move.note, actorName: row.actorName ?? "Hệ thống", createdAt: row.move.createdAt,
    })),
    total: Number(total), page, pageSize, typeLabels: STOCK_TYPE_LABELS,
  };
}));

// ───────────── Batch import (TQ-15) ─────────────

const batchBody = z.object({
  productId: z.number().int().positive(),
  warehouseId: z.number().int().positive().optional(),
  providerId: z.number().int().positive().optional(),
  receivedDate: z.string().refine(isIsoDate).optional(),
  notes: z.string().trim().max(500).optional(),
  mode: z.enum(["RANGE", "LIST"]),
  prefix: z.string().trim().max(20).regex(/^[A-Za-z0-9._-]*$/).optional(),
  start: z.number().int().min(0).max(999_999_999_999).optional(),
  quantity: z.number().int().min(1).max(500).optional(),
  padLength: z.number().int().min(0).max(16).optional(),
  lines: z.string().max(40_000).optional(),
});

function parseLines(lines: string) {
  return lines.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const [uid, serial] = line.split(/[,;\t]/).map((part) => normalizeUid(part));
    return { uid, serial: serial || null };
  }).filter((item) => item.uid);
}

router.get("/batches", handle(async (req) => {
  const actor = actorOf(req);
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  const where = sql`${cardBatchesTable.warehouseId} in (select ${cardWarehousesTable.id} from ${cardWarehousesTable} where ${warehouseScope(actor)})`;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardBatchesTable).where(where);
  const rows = await db.select({
    batch: cardBatchesTable, productName: cardProductsTable.name, warehouseName: cardWarehousesTable.name, providerName: cardProvidersTable.name,
  }).from(cardBatchesTable)
    .innerJoin(cardProductsTable, eq(cardProductsTable.id, cardBatchesTable.productId))
    .innerJoin(cardWarehousesTable, eq(cardWarehousesTable.id, cardBatchesTable.warehouseId))
    .leftJoin(cardProvidersTable, eq(cardProvidersTable.id, cardBatchesTable.providerId))
    .where(where).orderBy(desc(cardBatchesTable.id)).limit(pageSize).offset(offset);
  return { items: rows.map((row) => ({ ...row.batch, productName: row.productName, warehouseName: row.warehouseName, providerName: row.providerName })), total: Number(total), page, pageSize };
}));

router.post("/batches", handle(async (req, res) => {
  const actor = actorOf(req);
  if (!actor.isSuper && actor.role !== "partner_admin") fail(403, "Chỉ Super Admin (kho nền tảng) hoặc Đối tác (kho đối tác) được nhập lô thẻ.", "ROLE_DENIED");
  const parsed = batchBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  const input = parsed.data;
  const [product] = await db.select({ product: cardProductsTable, uidPattern: cardFormatsTable.uidPattern }).from(cardProductsTable)
    .leftJoin(cardFormatsTable, eq(cardFormatsTable.id, cardProductsTable.formatId)).where(eq(cardProductsTable.id, input.productId)).limit(1);
  if (!product || product.product.status !== "active") fail(404, "Không tìm thấy sản phẩm thẻ đang dùng.", "PRODUCT_NOT_FOUND");
  const warehouse = input.warehouseId ? await loadWarehouse(db, input.warehouseId)
    : actor.isSuper ? await ensurePlatformWarehouse(db) : await ensurePartnerWarehouse(db, actor.partnerId!);
  if (!actor.isSuper && !(warehouse.locationType === "PARTNER" && warehouse.partnerId === actor.partnerId)) {
    fail(403, "Đối tác chỉ nhập lô vào kho đối tác của mình.", "SCOPE_DENIED");
  }
  if (!canManageWarehouse(actor, warehouse)) fail(403, "Bạn không quản lý kho này.", "SCOPE_DENIED");
  let items: Array<{ uid: string; serial: string | null }> = [];
  if (input.mode === "RANGE") {
    if (input.start === undefined || !input.quantity) fail(400, "Nhập số bắt đầu và số lượng.", "RANGE_REQUIRED");
    const prefix = normalizeUid(input.prefix ?? "");
    const width = input.padLength ?? String(input.start + input.quantity - 1).length;
    items = Array.from({ length: input.quantity }, (_, index) => ({ uid: `${prefix}${String(input.start! + index).padStart(width, "0")}`, serial: null }));
  } else {
    items = parseLines(input.lines ?? "");
    if (!items.length) fail(400, "Dán danh sách UID, mỗi dòng một thẻ (UID hoặc UID,serial).", "LIST_REQUIRED");
    if (items.length > 500) fail(400, "Mỗi lần nhập tối đa 500 thẻ.", "TOO_MANY");
  }
  const skipped: Array<{ uid: string; reason: string }> = [];
  const pattern = product.uidPattern ? new RegExp(product.uidPattern) : null;
  const seen = new Set<string>();
  const valid = items.filter((item) => {
    if (seen.has(item.uid)) { skipped.push({ uid: item.uid, reason: "Trùng trong danh sách" }); return false; }
    seen.add(item.uid);
    if (item.uid.length < 3 || item.uid.length > 64) { skipped.push({ uid: item.uid, reason: "Độ dài UID không hợp lệ" }); return false; }
    if (pattern && !pattern.test(item.uid)) { skipped.push({ uid: item.uid, reason: `Không đúng định dạng ${product.uidPattern}` }); return false; }
    return true;
  });
  const existing = valid.length ? await db.select({ fingerprint: cardsTable.uidFingerprint, cardSerial: cardsTable.cardSerial }).from(cardsTable)
    .where(or(inArray(cardsTable.uidFingerprint, valid.map((item) => fingerprintOf(item.uid))), inArray(cardsTable.cardSerial, ["#", ...valid.map((item) => item.serial ?? "#")]))) : [];
  const fresh = valid.filter((item) => {
    if (existing.some((row) => row.fingerprint === fingerprintOf(item.uid))) { skipped.push({ uid: item.uid, reason: "UID đã có trong hệ thống" }); return false; }
    if (item.serial && existing.some((row) => row.cardSerial === item.serial)) { skipped.push({ uid: item.uid, reason: `Serial ${item.serial} đã có` }); return false; }
    return true;
  });
  // Importing the same list again creates nothing (TQ-15): no empty batch is recorded.
  if (!fresh.length) {
    fail(409, "Không có thẻ mới để nhập: mọi UID trong danh sách đã có trong hệ thống hoặc không hợp lệ.", "NOTHING_TO_IMPORT", { skipped: skipped.slice(0, 200) });
  }
  const result = await db.transaction(async (tx) => {
    const [batchId] = await reserveIds(tx, "card_batches");
    const [batch] = await tx.insert(cardBatchesTable).values({
      id: batchId, batchCode: documentCode("batch", batchId), providerId: input.providerId ?? product.product.providerId, productId: product.product.id,
      warehouseId: warehouse.id, quantity: Math.max(1, items.length), receivedQuantity: fresh.length, receivedDate: input.receivedDate ?? vnDate(),
      status: "RECEIVED", notes: input.notes ?? null, createdBy: actor.userId,
    }).returning();
    const ids = await reserveIds(tx, "cards", fresh.length);
    const created = [];
    for (let index = 0; index < fresh.length; index += 250) {
      const chunk = fresh.slice(index, index + 250);
      created.push(...await tx.insert(cardsTable).values(chunk.map((item, offset) => {
        const id = ids[index + offset];
        return {
          id, cardCode: documentCode("card", id), cardUid: item.uid, uidFingerprint: fingerprintOf(item.uid), cardSerial: item.serial,
          productId: product.product.id, batchId: batch.id, issuerPartnerId: warehouse.partnerId, currentWarehouseId: warehouse.id,
          status: "IN_STOCK", createdBy: actor.userId, updatedBy: actor.userId,
        };
      })).returning({ id: cardsTable.id, cardCode: cardsTable.cardCode, cardUid: cardsTable.cardUid }));
    }
    await writeStockMoves(tx, actor, created.map((card) => ({ cardId: card.id, transactionType: "RECEIVE", toWarehouseId: warehouse.id, referenceType: "BATCH", referenceId: batch.id, referenceCode: batch.batchCode })));
    await writeAudit(tx, actor, {
      entityType: "card_batch", entityId: batch.id, action: "IMPORT_BATCH",
      after: { batchCode: batch.batchCode, warehouse: warehouse.code, product: product.product.productCode, requested: items.length, created: created.length, skipped: skipped.length },
      requestRef: batch.batchCode,
    });
    return { batch, created };
  });
  res.status(201);
  return { batch: result.batch, createdCount: result.created.length, skipped, sample: result.created.slice(0, 10) };
}));

// ───────────── Stocktake (TQ-16): report only, never changes data ─────────────

router.post("/stocktake", handle(async (req) => {
  const actor = actorOf(req);
  const parsed = z.object({ warehouseId: z.number().int().positive(), lines: z.string().max(60_000) }).safeParse(req.body);
  if (!parsed.success) fail(400, "Chọn kho và dán danh sách UID đã quét.", "VALIDATION");
  const warehouse = await loadWarehouse(db, parsed.data.warehouseId);
  if (!canManageWarehouse(actor, warehouse)) fail(403, "Bạn không quản lý kho này.", "SCOPE_DENIED");
  const scanned = [...new Set(parseLines(parsed.data.lines).map((item) => item.uid))];
  if (scanned.length > 5000) fail(400, "Mỗi lần kiểm kê tối đa 5.000 thẻ.");
  const inWarehouse = await db.select({ id: cardsTable.id, cardCode: cardsTable.cardCode, cardUid: cardsTable.cardUid, fingerprint: cardsTable.uidFingerprint, status: cardsTable.status, cardSerial: cardsTable.cardSerial })
    .from(cardsTable).where(and(eq(cardsTable.currentWarehouseId, warehouse.id), inArray(cardsTable.status, ["IN_STOCK", "RESERVED", "RETURNED", "DAMAGED"])));
  const scannedFingerprints = new Map(scanned.map((uid) => [fingerprintOf(uid), uid]));
  const matched = inWarehouse.filter((card) => scannedFingerprints.has(card.fingerprint) || (card.cardSerial && scanned.includes(card.cardSerial)) || scanned.includes(card.cardCode));
  const missing = inWarehouse.filter((card) => !matched.includes(card) && ["IN_STOCK", "RESERVED"].includes(card.status));
  const known = new Set(matched.flatMap((card) => [card.fingerprint, card.cardSerial ? fingerprintOf(card.cardSerial) : "", fingerprintOf(card.cardCode)]));
  const strangers = scanned.filter((uid) => !known.has(fingerprintOf(uid)));
  const elsewhere = strangers.length ? await db.select({ cardCode: cardsTable.cardCode, fingerprint: cardsTable.uidFingerprint, status: cardsTable.status, warehouseName: cardWarehousesTable.name })
    .from(cardsTable).innerJoin(cardWarehousesTable, eq(cardWarehousesTable.id, cardsTable.currentWarehouseId))
    .where(inArray(cardsTable.uidFingerprint, strangers.map(fingerprintOf))) : [];
  const report = {
    warehouse: { id: warehouse.id, code: warehouse.code, name: warehouse.name },
    scannedCount: scanned.length, expectedCount: inWarehouse.filter((card) => ["IN_STOCK", "RESERVED"].includes(card.status)).length,
    matchedCount: matched.length,
    missing: missing.map((card) => ({ id: card.id, cardCode: card.cardCode, uid: uidVisible(actor) ? card.cardUid : maskUid(card.cardUid), status: card.status, statusLabel: CARD_STATUS_LABELS[card.status] })),
    unexpected: strangers.map((uid) => {
      const found = elsewhere.find((row) => row.fingerprint === fingerprintOf(uid));
      return found ? { uid, cardCode: found.cardCode, status: found.status, statusLabel: CARD_STATUS_LABELS[found.status], location: found.warehouseName } : { uid, cardCode: null, status: null, statusLabel: "Chưa nhập kho", location: null };
    }),
  };
  await writeAudit(db, actor, {
    entityType: "card_warehouse", entityId: warehouse.id, lotId: warehouse.lotId, action: "STOCKTAKE",
    after: { scanned: report.scannedCount, expected: report.expectedCount, matched: report.matchedCount, missing: report.missing.length, unexpected: report.unexpected.length },
  });
  return report;
}));

export default router;
