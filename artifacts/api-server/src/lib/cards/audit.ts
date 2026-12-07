import { eq } from "drizzle-orm";
import { cardAuditLogsTable, cardStatusHistoriesTable, cardStockTransactionsTable, cardsTable, type Card } from "@workspace/db";
import type { Executor } from "./common";
import type { CardActor } from "./scope";

/** Every administrative card action is written here (TQ-04). */
export async function writeAudit(ex: Executor, actor: CardActor | null, entry: {
  entityType: string;
  entityId?: string | number | null;
  cardId?: number | null;
  lotId?: number | null;
  action: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
  requestRef?: string | null;
  source?: string;
}) {
  await ex.insert(cardAuditLogsTable).values({
    actorUserId: actor?.userId ?? null,
    actorRole: actor?.role ?? "system",
    actorScope: actor ? actor.isSuper ? "global" : actor.role === "partner_admin" ? `partner:${actor.partnerId}` : `lots:${actor.lotIds.join(",")}` : "system",
    entityType: entry.entityType,
    entityId: entry.entityId == null ? null : String(entry.entityId),
    cardId: entry.cardId ?? null,
    lotId: entry.lotId ?? null,
    action: entry.action,
    before: entry.before ?? null,
    after: entry.after ?? null,
    reason: entry.reason ?? null,
    requestRef: entry.requestRef ?? null,
    ipAddress: actor?.ip ?? null,
    source: entry.source ?? (actor ? "PORTAL" : "SYSTEM"),
  });
}

export type StockMove = {
  cardId: number;
  transactionType: string;
  fromWarehouseId?: number | null;
  toWarehouseId?: number | null;
  referenceType?: string | null;
  referenceId?: number | null;
  referenceCode?: string | null;
  note?: string | null;
};
export async function writeStockMoves(ex: Executor, actor: CardActor | null, moves: StockMove[]) {
  if (!moves.length) return;
  for (let index = 0; index < moves.length; index += 500) {
    await ex.insert(cardStockTransactionsTable).values(moves.slice(index, index + 500).map((move) => ({
      cardId: move.cardId,
      transactionType: move.transactionType,
      fromWarehouseId: move.fromWarehouseId ?? null,
      toWarehouseId: move.toWarehouseId ?? null,
      referenceType: move.referenceType ?? null,
      referenceId: move.referenceId ?? null,
      referenceCode: move.referenceCode ?? null,
      note: move.note ?? null,
      createdBy: actor?.userId ?? null,
    })));
  }
}

/** Changes a card status and keeps the status history (TQ-12: cards are never deleted). */
export async function changeCardStatus(ex: Executor, actor: CardActor | null, card: Card, toStatus: string, options: {
  reason?: string | null;
  referenceType?: string | null;
  referenceCode?: string | null;
  set?: Partial<typeof cardsTable.$inferInsert>;
} = {}) {
  const now = new Date();
  const [updated] = await ex.update(cardsTable).set({
    status: toStatus,
    statusReason: options.reason ?? null,
    updatedBy: actor?.userId ?? null,
    updatedAt: now,
    ...(options.set ?? {}),
  }).where(eq(cardsTable.id, card.id)).returning();
  if (card.status !== toStatus) {
    await ex.insert(cardStatusHistoriesTable).values({
      cardId: card.id,
      fromStatus: card.status,
      toStatus,
      reason: options.reason ?? null,
      referenceType: options.referenceType ?? null,
      referenceCode: options.referenceCode ?? null,
      actorUserId: actor?.userId ?? null,
    });
  }
  return updated;
}
