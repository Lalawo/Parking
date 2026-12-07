import { Router } from "express";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { cardDistributionItemsTable, cardDistributionOrdersTable, cardProductsTable, cardWarehousesTable, cardsTable, db, type Card } from "@workspace/db";
import { changeCardStatus, writeAudit, writeStockMoves } from "../../lib/cards/audit";
import { CARD_STATUS_LABELS, documentCode, fail, fingerprintOf, handle, isIsoDate, maskUid, normalizeUid, pageParams, positiveInt, requireReason, reserveIds, text, type Executor } from "../../lib/cards/common";
import { actorOf, canManageWarehouse, canSeeWarehouse, warehouseScope, type CardActor } from "../../lib/cards/scope";
import { WAREHOUSE_TYPE_LABELS, assertDistributionRoute, loadWarehouse } from "../../lib/cards/warehouses";
import { uidVisible } from "./inventory";

/**
 * Stock distribution (TQ-20..23): DRAFT → SUBMITTED → APPROVED (cards RESERVED) → IN_TRANSIT → RECEIVED → COMPLETED.
 * Location changes only when the receiving warehouse confirms receipt.
 */
const router = Router();
const STATUS_LABELS: Record<string, string> = {
  DRAFT: "Nháp", SUBMITTED: "Chờ duyệt", APPROVED: "Đã duyệt, chờ xuất", IN_TRANSIT: "Đang vận chuyển", RECEIVED: "Đã nhận",
  COMPLETED: "Hoàn tất", REJECTED: "Từ chối", CANCELLED: "Đã hủy",
};
const TYPE_LABELS: Record<string, string> = { ALLOCATION_REQUEST: "Yêu cầu cấp phát", DISTRIBUTION: "Phiếu phân bổ" };
const OPEN_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "IN_TRANSIT", "RECEIVED"];
const CLOSED_STATUSES = ["COMPLETED", "REJECTED", "CANCELLED"];

async function loadOrder(ex: Executor, id: number, lock = false) {
  const query = ex.select().from(cardDistributionOrdersTable).where(eq(cardDistributionOrdersTable.id, id));
  const [order] = lock ? await query.for("update") : await query.limit(1);
  if (!order) fail(404, "Không tìm thấy phiếu phân bổ.", "ORDER_NOT_FOUND");
  return order;
}

async function orderContext(actor: CardActor, order: typeof cardDistributionOrdersTable.$inferSelect) {
  const [from, to] = await Promise.all([loadWarehouse(db, order.fromWarehouseId), loadWarehouse(db, order.toWarehouseId)]);
  if (!canSeeWarehouse(actor, from) && !canSeeWarehouse(actor, to)) fail(404, "Không tìm thấy phiếu phân bổ.", "ORDER_NOT_FOUND");
  return { from, to, supplier: canManageWarehouse(actor, from), receiver: canManageWarehouse(actor, to) };
}

router.get("/distribution", handle(async (req) => {
  const actor = actorOf(req);
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  const visible = sql`select ${cardWarehousesTable.id} from ${cardWarehousesTable} where ${warehouseScope(actor)}`;
  const direction = req.query.direction === "in" ? sql`${cardDistributionOrdersTable.toWarehouseId} in (${visible})`
    : req.query.direction === "out" ? sql`${cardDistributionOrdersTable.fromWarehouseId} in (${visible})`
      : or(sql`${cardDistributionOrdersTable.toWarehouseId} in (${visible})`, sql`${cardDistributionOrdersTable.fromWarehouseId} in (${visible})`)!;
  const status = typeof req.query.status === "string" && STATUS_LABELS[req.query.status] ? eq(cardDistributionOrdersTable.status, req.query.status) : sql`true`;
  // The menu splits documents into allocation requests, distribution orders and closed history (06-man-hinh.md).
  const orderType = req.query.orderType === "ALLOCATION_REQUEST" || req.query.orderType === "DISTRIBUTION" ? eq(cardDistributionOrdersTable.orderType, req.query.orderType) : sql`true`;
  const stage = req.query.stage === "open" ? inArray(cardDistributionOrdersTable.status, OPEN_STATUSES)
    : req.query.stage === "closed" ? inArray(cardDistributionOrdersTable.status, CLOSED_STATUSES) : sql`true`;
  const where = and(direction, status, orderType, stage)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardDistributionOrdersTable).where(where);
  const anySide = or(sql`${cardDistributionOrdersTable.toWarehouseId} in (${visible})`, sql`${cardDistributionOrdersTable.fromWarehouseId} in (${visible})`)!;
  const [counts] = await db.select({
    requests: sql<number>`count(*) filter (where ${cardDistributionOrdersTable.orderType} = 'ALLOCATION_REQUEST' and ${inArray(cardDistributionOrdersTable.status, OPEN_STATUSES)})::int`,
    orders: sql<number>`count(*) filter (where ${cardDistributionOrdersTable.orderType} = 'DISTRIBUTION' and ${inArray(cardDistributionOrdersTable.status, OPEN_STATUSES)})::int`,
    receive: sql<number>`count(*) filter (where ${cardDistributionOrdersTable.status} = 'IN_TRANSIT' and ${cardDistributionOrdersTable.toWarehouseId} in (${visible}))::int`,
  }).from(cardDistributionOrdersTable).where(anySide);
  const orders = await db.select().from(cardDistributionOrdersTable).where(where).orderBy(desc(cardDistributionOrdersTable.id)).limit(pageSize).offset(offset);
  const warehouseIds = [...new Set(orders.flatMap((order) => [order.fromWarehouseId, order.toWarehouseId]))];
  const warehouses = warehouseIds.length ? await db.select().from(cardWarehousesTable).where(inArray(cardWarehousesTable.id, warehouseIds)) : [];
  const products = await db.select({ id: cardProductsTable.id, name: cardProductsTable.name }).from(cardProductsTable);
  return {
    items: orders.map((order) => {
      const from = warehouses.find((warehouse) => warehouse.id === order.fromWarehouseId)!;
      const to = warehouses.find((warehouse) => warehouse.id === order.toWarehouseId)!;
      return {
        ...order, statusLabel: STATUS_LABELS[order.status], orderTypeLabel: TYPE_LABELS[order.orderType],
        fromWarehouseName: from?.name, fromWarehouseType: from?.locationType, toWarehouseName: to?.name, toWarehouseType: to?.locationType,
        productName: products.find((product) => product.id === order.productId)?.name ?? "Mọi loại",
        canSupply: from ? canManageWarehouse(actor, from) : false, canReceive: to ? canManageWarehouse(actor, to) : false,
      };
    }),
    total: Number(total), page, pageSize, statusLabels: STATUS_LABELS,
    tabCounts: { requests: Number(counts?.requests ?? 0), orders: Number(counts?.orders ?? 0), receive: Number(counts?.receive ?? 0) },
  };
}));

router.get("/distribution/:id", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã phiếu không hợp lệ.");
  const order = await loadOrder(db, id);
  const context = await orderContext(actor, order);
  const items = await db.select({ item: cardDistributionItemsTable, cardCode: cardsTable.cardCode, cardUid: cardsTable.cardUid, cardStatus: cardsTable.status })
    .from(cardDistributionItemsTable).innerJoin(cardsTable, eq(cardsTable.id, cardDistributionItemsTable.cardId))
    .where(eq(cardDistributionItemsTable.orderId, id)).orderBy(asc(cardsTable.cardCode));
  const showUid = uidVisible(actor);
  return {
    ...order, statusLabel: STATUS_LABELS[order.status], orderTypeLabel: TYPE_LABELS[order.orderType],
    fromWarehouse: { id: context.from.id, name: context.from.name, type: context.from.locationType, typeLabel: WAREHOUSE_TYPE_LABELS[context.from.locationType] },
    toWarehouse: { id: context.to.id, name: context.to.name, type: context.to.locationType, typeLabel: WAREHOUSE_TYPE_LABELS[context.to.locationType] },
    canSupply: context.supplier, canReceive: context.receiver,
    items: items.map((row) => ({
      id: row.item.id, cardId: row.item.cardId, cardCode: row.cardCode, uid: showUid ? row.cardUid : maskUid(row.cardUid),
      itemStatus: row.item.itemStatus, receivedNote: row.item.receivedNote, cardStatus: row.cardStatus, cardStatusLabel: CARD_STATUS_LABELS[row.cardStatus],
    })),
  };
}));

router.post("/distribution", handle(async (req, res) => {
  const actor = actorOf(req);
  const parsed = z.object({
    orderType: z.enum(["ALLOCATION_REQUEST", "DISTRIBUTION"]),
    fromWarehouseId: z.number().int().positive(),
    toWarehouseId: z.number().int().positive(),
    productId: z.number().int().positive().optional(),
    requestedQuantity: z.number().int().min(1).max(5000),
    deliveryDate: z.string().refine(isIsoDate).optional(),
    notes: z.string().trim().max(500).optional(),
    submit: z.boolean().default(true),
  }).safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  const input = parsed.data;
  const [from, to] = await Promise.all([loadWarehouse(db, input.fromWarehouseId), loadWarehouse(db, input.toWarehouseId)]);
  await assertDistributionRoute(db, from, to);
  // A request is raised by the receiving level; a distribution is pushed by the supplying level.
  if (input.orderType === "ALLOCATION_REQUEST" && !canManageWarehouse(actor, to)) fail(403, "Chỉ kho nhận (cấp dưới) được gửi yêu cầu cấp phát.", "SCOPE_DENIED");
  if (input.orderType === "DISTRIBUTION" && !canManageWarehouse(actor, from)) fail(403, "Chỉ kho xuất (cấp trên) được tạo phiếu phân bổ.", "SCOPE_DENIED");
  const order = await db.transaction(async (tx) => {
    const [id] = await reserveIds(tx, "card_distribution_orders");
    const [row] = await tx.insert(cardDistributionOrdersTable).values({
      id, orderCode: documentCode("distribution", id), orderType: input.orderType, fromWarehouseId: from.id, toWarehouseId: to.id,
      productId: input.productId ?? null, requestedQuantity: input.requestedQuantity, deliveryDate: input.deliveryDate ?? null,
      status: input.submit ? "SUBMITTED" : "DRAFT", requestedBy: actor.userId, notes: input.notes ?? null,
    }).returning();
    await writeAudit(tx, actor, { entityType: "card_distribution", entityId: row.id, lotId: to.lotId ?? from.lotId, action: "CREATE", after: row, requestRef: row.orderCode });
    return row;
  });
  res.status(201);
  return order;
}));

router.post("/distribution/:id/submit", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã phiếu không hợp lệ.");
  return db.transaction(async (tx) => {
    const order = await loadOrder(tx, id, true);
    const context = await orderContext(actor, order);
    if (order.status !== "DRAFT") fail(409, "Chỉ gửi được phiếu nháp.", "ORDER_STATE");
    if (!context.supplier && !context.receiver) fail(403, "Không thao tác được phiếu này.", "SCOPE_DENIED");
    const [row] = await tx.update(cardDistributionOrdersTable).set({ status: "SUBMITTED", updatedAt: new Date() }).where(eq(cardDistributionOrdersTable.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "card_distribution", entityId: id, action: "SUBMIT", before: { status: order.status }, after: { status: row.status }, requestRef: order.orderCode });
    return row;
  });
}));

/** Supplier approves and picks concrete cards (auto by product, or a pasted UID list). Cards become RESERVED. */
router.post("/distribution/:id/approve", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  const parsed = z.object({ lines: z.string().max(60_000).optional(), quantity: z.number().int().min(1).max(5000).optional(), note: z.string().trim().max(500).optional() }).safeParse(req.body ?? {});
  if (!id || !parsed.success) fail(400, "Dữ liệu không hợp lệ.", "VALIDATION");
  return db.transaction(async (tx) => {
    const order = await loadOrder(tx, id, true);
    const context = await orderContext(actor, order);
    if (!context.supplier) fail(403, "Chỉ kho xuất được duyệt và chọn thẻ.", "SCOPE_DENIED");
    if (!["DRAFT", "SUBMITTED"].includes(order.status)) fail(409, `Phiếu đang "${STATUS_LABELS[order.status]}", không duyệt được.`, "ORDER_STATE");
    const quantity = parsed.data.quantity ?? order.requestedQuantity;
    let cards: Card[];
    if (parsed.data.lines?.trim()) {
      const values = [...new Set(parsed.data.lines.split(/\r?\n/).map((line) => normalizeUid(line.split(/[,;\t]/)[0])).filter(Boolean))];
      cards = await tx.select().from(cardsTable).where(and(
        eq(cardsTable.currentWarehouseId, context.from.id), eq(cardsTable.status, "IN_STOCK"),
        or(inArray(cardsTable.uidFingerprint, values.map(fingerprintOf)), inArray(cardsTable.cardCode, values), inArray(cardsTable.cardSerial, values)),
        order.productId ? eq(cardsTable.productId, order.productId) : sql`true`,
      )).for("update");
      if (cards.length < values.length) {
        fail(409, `Có ${values.length - cards.length} mã không phải thẻ "Trong kho" của kho xuất${order.productId ? " đúng sản phẩm" : ""}.`, "CARDS_NOT_AVAILABLE");
      }
    } else {
      cards = await tx.select().from(cardsTable).where(and(
        eq(cardsTable.currentWarehouseId, context.from.id), eq(cardsTable.status, "IN_STOCK"),
        order.productId ? eq(cardsTable.productId, order.productId) : sql`true`,
      )).orderBy(asc(cardsTable.id)).limit(quantity).for("update", { skipLocked: true });
      if (cards.length < quantity) fail(409, `Kho xuất chỉ còn ${cards.length} thẻ phù hợp, phiếu cần ${quantity}.`, "INSUFFICIENT_STOCK");
    }
    await tx.update(cardsTable).set({ status: "RESERVED", statusReason: `Giữ chỗ cho ${order.orderCode}`, updatedBy: actor.userId, updatedAt: new Date() })
      .where(inArray(cardsTable.id, cards.map((card) => card.id)));
    await tx.insert(cardDistributionItemsTable).values(cards.map((card) => ({ orderId: id, cardId: card.id })));
    await writeStockMoves(tx, actor, cards.map((card) => ({ cardId: card.id, transactionType: "RESERVE", fromWarehouseId: context.from.id, toWarehouseId: context.to.id, referenceType: "DISTRIBUTION", referenceId: id, referenceCode: order.orderCode })));
    const [row] = await tx.update(cardDistributionOrdersTable).set({
      status: "APPROVED", approvedBy: actor.userId, approvedAt: new Date(), shippedQuantity: cards.length, updatedAt: new Date(),
      notes: parsed.data.note ? [order.notes, parsed.data.note].filter(Boolean).join("\n") : order.notes,
    }).where(eq(cardDistributionOrdersTable.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "card_distribution", entityId: id, lotId: context.to.lotId, action: "APPROVE", before: { status: order.status }, after: { status: row.status, cards: cards.length }, requestRef: order.orderCode });
    return row;
  });
}));

router.post("/distribution/:id/reject", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã phiếu không hợp lệ.");
  const reason = requireReason(req.body?.reason);
  return db.transaction(async (tx) => {
    const order = await loadOrder(tx, id, true);
    const context = await orderContext(actor, order);
    if (!context.supplier) fail(403, "Chỉ kho xuất được từ chối.", "SCOPE_DENIED");
    if (order.status !== "SUBMITTED") fail(409, "Chỉ từ chối được phiếu đang chờ duyệt.", "ORDER_STATE");
    const [row] = await tx.update(cardDistributionOrdersTable).set({ status: "REJECTED", rejectionReason: reason, approvedBy: actor.userId, approvedAt: new Date(), updatedAt: new Date() })
      .where(eq(cardDistributionOrdersTable.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "card_distribution", entityId: id, action: "REJECT", reason, before: { status: order.status }, after: { status: row.status }, requestRef: order.orderCode });
    return row;
  });
}));

router.post("/distribution/:id/cancel", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã phiếu không hợp lệ.");
  const reason = requireReason(req.body?.reason);
  return db.transaction(async (tx) => {
    const order = await loadOrder(tx, id, true);
    const context = await orderContext(actor, order);
    if (!context.supplier && !(context.receiver && ["DRAFT", "SUBMITTED"].includes(order.status))) fail(403, "Không hủy được phiếu này.", "SCOPE_DENIED");
    if (!["DRAFT", "SUBMITTED", "APPROVED"].includes(order.status)) fail(409, "Chỉ hủy được phiếu chưa xuất kho.", "ORDER_STATE");
    const items = await tx.select().from(cardDistributionItemsTable).where(eq(cardDistributionItemsTable.orderId, id));
    if (items.length) {
      await tx.update(cardsTable).set({ status: "IN_STOCK", statusReason: null, updatedBy: actor.userId, updatedAt: new Date() })
        .where(and(inArray(cardsTable.id, items.map((item) => item.cardId)), eq(cardsTable.status, "RESERVED")));
      await writeStockMoves(tx, actor, items.map((item) => ({ cardId: item.cardId, transactionType: "RELEASE", fromWarehouseId: order.fromWarehouseId, referenceType: "DISTRIBUTION", referenceId: id, referenceCode: order.orderCode, note: reason })));
    }
    const [row] = await tx.update(cardDistributionOrdersTable).set({ status: "CANCELLED", rejectionReason: reason, updatedAt: new Date() }).where(eq(cardDistributionOrdersTable.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "card_distribution", entityId: id, action: "CANCEL", reason, before: { status: order.status }, after: { status: row.status, released: items.length }, requestRef: order.orderCode });
    return row;
  });
}));

router.post("/distribution/:id/ship", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  const deliveryDate = typeof req.body?.deliveryDate === "string" && isIsoDate(req.body.deliveryDate) ? req.body.deliveryDate : null;
  if (!id) fail(400, "Mã phiếu không hợp lệ.");
  return db.transaction(async (tx) => {
    const order = await loadOrder(tx, id, true);
    const context = await orderContext(actor, order);
    if (!context.supplier) fail(403, "Chỉ kho xuất được xác nhận xuất kho.", "SCOPE_DENIED");
    if (order.status !== "APPROVED") fail(409, "Phiếu phải ở trạng thái đã duyệt.", "ORDER_STATE");
    const items = await tx.select().from(cardDistributionItemsTable).where(eq(cardDistributionItemsTable.orderId, id));
    await writeStockMoves(tx, actor, items.map((item) => ({ cardId: item.cardId, transactionType: "TRANSFER_OUT", fromWarehouseId: context.from.id, toWarehouseId: context.to.id, referenceType: "DISTRIBUTION", referenceId: id, referenceCode: order.orderCode })));
    const [row] = await tx.update(cardDistributionOrdersTable).set({
      status: "IN_TRANSIT", shippedBy: actor.userId, shippedAt: new Date(), shippedQuantity: items.length, deliveryDate: deliveryDate ?? order.deliveryDate, updatedAt: new Date(),
    }).where(eq(cardDistributionOrdersTable.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "card_distribution", entityId: id, lotId: context.to.lotId, action: "SHIP", before: { status: order.status }, after: { status: row.status, cards: items.length }, requestRef: order.orderCode });
    return row;
  });
}));

/** Receiver confirms; only now cards change location. Missing → LOST at the sender, damaged → DAMAGED at the receiver (TQ-23). */
router.post("/distribution/:id/receive", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  const parsed = z.object({ missingCardIds: z.array(z.number().int().positive()).max(5000).default([]), damagedCardIds: z.array(z.number().int().positive()).max(5000).default([]), note: z.string().trim().max(1000).optional() }).safeParse(req.body ?? {});
  if (!id || !parsed.success) fail(400, "Dữ liệu không hợp lệ.", "VALIDATION");
  const { missingCardIds, damagedCardIds } = parsed.data;
  if ((missingCardIds.length || damagedCardIds.length) && !text(parsed.data.note, 1000)) fail(400, "Ghi rõ lý do chênh lệch (thiếu/hỏng).", "DISCREPANCY_NOTE_REQUIRED");
  return db.transaction(async (tx) => {
    const order = await loadOrder(tx, id, true);
    const context = await orderContext(actor, order);
    if (!context.receiver) fail(403, "Chỉ kho nhận được xác nhận đã nhận.", "SCOPE_DENIED");
    if (order.status !== "IN_TRANSIT") fail(409, "Phiếu chưa xuất kho hoặc đã nhận rồi.", "ORDER_STATE");
    const items = await tx.select().from(cardDistributionItemsTable).where(eq(cardDistributionItemsTable.orderId, id));
    const itemCardIds = new Set(items.map((item) => item.cardId));
    if ([...missingCardIds, ...damagedCardIds].some((cardId) => !itemCardIds.has(cardId))) fail(400, "Có thẻ không thuộc phiếu này.", "CARD_NOT_IN_ORDER");
    const cards = await tx.select().from(cardsTable).where(inArray(cardsTable.id, [...itemCardIds])).for("update");
    let received = 0;
    for (const card of cards) {
      if (missingCardIds.includes(card.id)) {
        await changeCardStatus(tx, actor, card, "LOST", { reason: `Thất lạc khi vận chuyển ${order.orderCode}`, referenceType: "DISTRIBUTION", referenceCode: order.orderCode });
        await tx.update(cardDistributionItemsTable).set({ itemStatus: "MISSING", receivedNote: parsed.data.note ?? null }).where(and(eq(cardDistributionItemsTable.orderId, id), eq(cardDistributionItemsTable.cardId, card.id)));
        await writeStockMoves(tx, actor, [{ cardId: card.id, transactionType: "WRITE_OFF", fromWarehouseId: context.from.id, referenceType: "DISTRIBUTION", referenceId: id, referenceCode: order.orderCode, note: "Thiếu khi nhận" }]);
        continue;
      }
      const damaged = damagedCardIds.includes(card.id);
      await changeCardStatus(tx, actor, card, damaged ? "DAMAGED" : "IN_STOCK", {
        reason: damaged ? `Hỏng khi nhận ${order.orderCode}` : `Nhận theo ${order.orderCode}`, referenceType: "DISTRIBUTION", referenceCode: order.orderCode,
        set: { currentWarehouseId: context.to.id },
      });
      await tx.update(cardDistributionItemsTable).set({ itemStatus: damaged ? "DAMAGED" : "RECEIVED", receivedNote: damaged ? parsed.data.note ?? null : null })
        .where(and(eq(cardDistributionItemsTable.orderId, id), eq(cardDistributionItemsTable.cardId, card.id)));
      await writeStockMoves(tx, actor, [{ cardId: card.id, transactionType: "TRANSFER_IN", fromWarehouseId: context.from.id, toWarehouseId: context.to.id, referenceType: "DISTRIBUTION", referenceId: id, referenceCode: order.orderCode, note: damaged ? "Hỏng khi nhận" : null }]);
      received += 1;
    }
    const [row] = await tx.update(cardDistributionOrdersTable).set({
      status: "RECEIVED", receivedBy: actor.userId, receivedAt: new Date(), receivedQuantity: received,
      discrepancyNote: missingCardIds.length || damagedCardIds.length ? `Thiếu ${missingCardIds.length}, hỏng ${damagedCardIds.length}: ${parsed.data.note}` : null,
      updatedAt: new Date(),
    }).where(eq(cardDistributionOrdersTable.id, id)).returning();
    await writeAudit(tx, actor, {
      entityType: "card_distribution", entityId: id, lotId: context.to.lotId, action: "RECEIVE",
      before: { status: order.status }, after: { status: row.status, received, missing: missingCardIds.length, damaged: damagedCardIds.length }, reason: parsed.data.note ?? null, requestRef: order.orderCode,
    });
    return row;
  });
}));

router.post("/distribution/:id/complete", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã phiếu không hợp lệ.");
  return db.transaction(async (tx) => {
    const order = await loadOrder(tx, id, true);
    const context = await orderContext(actor, order);
    if (!context.supplier && !context.receiver) fail(403, "Không thao tác được phiếu này.", "SCOPE_DENIED");
    if (order.status !== "RECEIVED") fail(409, "Chỉ hoàn tất được phiếu đã nhận.", "ORDER_STATE");
    const [row] = await tx.update(cardDistributionOrdersTable).set({ status: "COMPLETED", completedAt: new Date(), updatedAt: new Date() }).where(eq(cardDistributionOrdersTable.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "card_distribution", entityId: id, action: "COMPLETE", before: { status: order.status }, after: { status: row.status }, requestRef: order.orderCode });
    return row;
  });
}));

export default router;
