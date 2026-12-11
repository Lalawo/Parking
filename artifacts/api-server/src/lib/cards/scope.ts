import { and, eq, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import type { Request } from "express";
import { cardAssignmentsTable, cardWarehousesTable, cardsTable, db, parkingLotsTable } from "@workspace/db";
import { fail, type Executor } from "./common";

/** Who is acting and what part of the network they may touch (TQ-100). */
export type CardActor = {
  userId: number;
  role: string;
  isSuper: boolean;
  partnerId: number | null;
  /** Lots the account may see (already narrowed by province/lane assignment in auth middleware). */
  lotIds: number[];
  lanes: string[];
  ip: string | null;
};

export const ADMIN_ROLES = ["super_admin", "partner_admin", "lot_admin"] as const;

export function actorOf(req: Request): CardActor {
  const auth = req.auth;
  if (!auth) fail(401, "Authentication required.");
  return {
    userId: auth.userId,
    role: auth.role,
    isSuper: auth.role === "super_admin",
    partnerId: auth.partnerId,
    lotIds: auth.role === "super_admin" ? [] : auth.allowedLotIds,
    lanes: auth.assignedLanes,
    ip: req.ip ?? null,
  };
}

export function isAdmin(actor: CardActor) {
  return (ADMIN_ROLES as readonly string[]).includes(actor.role);
}
export function requireAdmin(actor: CardActor, message = "Chỉ Super Admin, Đối tác hoặc Site Admin thao tác được.") {
  if (!isAdmin(actor)) fail(403, message, "ROLE_DENIED");
}
export function requireSuper(actor: CardActor, message = "Chỉ Super Admin thao tác được.") {
  if (!actor.isSuper) fail(403, message, "ROLE_DENIED");
}

export function lotVisible(actor: CardActor, lotId: number | null | undefined) {
  if (lotId == null) return false;
  return actor.isSuper || actor.lotIds.includes(lotId);
}
/** Lot-level management (issue, lifecycle): super, partner of the lot, Site Admin of the lot. */
export function lotManageable(actor: CardActor, lotId: number | null | undefined) {
  return lotVisible(actor, lotId) && isAdmin(actor);
}
export function assertLotVisible(actor: CardActor, lotId: number | null | undefined, message = "Bãi xe nằm ngoài phạm vi được cấp.") {
  if (!lotVisible(actor, lotId)) fail(403, message, "SCOPE_DENIED");
}
export function assertLotManageable(actor: CardActor, lotId: number | null | undefined, message = "Bạn không quản lý bãi xe này.") {
  if (!lotManageable(actor, lotId)) fail(403, message, "SCOPE_DENIED");
}

export async function loadLot(ex: Executor, lotId: number) {
  const [lot] = await ex.select({ id: parkingLotsTable.id, name: parkingLotsTable.name, partnerId: parkingLotsTable.partnerId, status: parkingLotsTable.status })
    .from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  if (!lot) fail(404, "Không tìm thấy bãi xe.", "LOT_NOT_FOUND");
  return lot;
}

/** Warehouses the actor can see: platform (super), own partner warehouse, warehouses of visible lots. */
export function warehouseScope(actor: CardActor): SQL {
  if (actor.isSuper) return sql`true`;
  const conditions: SQL[] = [];
  if (actor.role === "partner_admin" && actor.partnerId) {
    conditions.push(and(eq(cardWarehousesTable.locationType, "PARTNER"), eq(cardWarehousesTable.partnerId, actor.partnerId))!);
  }
  if (actor.lotIds.length && ["partner_admin", "lot_admin", "staff"].includes(actor.role)) {
    conditions.push(and(eq(cardWarehousesTable.locationType, "SITE"), inArray(cardWarehousesTable.lotId, actor.lotIds))!);
  }
  return conditions.length ? or(...conditions)! : sql`false`;
}

/** Warehouse the actor may manage (stock moves, receive, approve outgoing). Staff never manages stock. */
export function canManageWarehouse(actor: CardActor, warehouse: { locationType: string; partnerId: number | null; lotId: number | null }) {
  if (actor.isSuper) return true;
  if (warehouse.locationType === "PLATFORM") return false;
  if (warehouse.locationType === "PARTNER") return actor.role === "partner_admin" && actor.partnerId === warehouse.partnerId;
  if (warehouse.locationType === "SITE") {
    if (!warehouse.lotId || !actor.lotIds.includes(warehouse.lotId)) return false;
    return actor.role === "partner_admin" || actor.role === "lot_admin";
  }
  return false;
}
export function canSeeWarehouse(actor: CardActor, warehouse: { locationType: string; partnerId: number | null; lotId: number | null }) {
  if (actor.isSuper) return true;
  if (warehouse.locationType === "PARTNER") return actor.role === "partner_admin" && actor.partnerId === warehouse.partnerId;
  if (warehouse.locationType === "SITE") return Boolean(warehouse.lotId && actor.lotIds.includes(warehouse.lotId));
  return false;
}

/** Cards the actor can see: managed by a visible warehouse, or currently assigned at a visible lot. */
export function cardScope(actor: CardActor): SQL {
  if (actor.isSuper) return sql`true`;
  const conditions: SQL[] = [
    sql`${cardsTable.currentWarehouseId} in (select ${cardWarehousesTable.id} from ${cardWarehousesTable} where ${warehouseScope(actor)})`,
  ];
  if (actor.lotIds.length) {
    conditions.push(sql`exists (select 1 from ${cardAssignmentsTable} where ${cardAssignmentsTable.cardId} = ${cardsTable.id}
      and ${cardAssignmentsTable.status} in ('ACTIVE', 'PENDING') and ${cardAssignmentsTable.lotId} in (${sql.join(actor.lotIds.map((id) => sql`${id}`), sql`, `)}))`);
  }
  return or(...conditions)!;
}

/** Throws unless the actor can see this card; returns the card row. */
export async function loadCardInScope(ex: Executor, actor: CardActor, cardId: number, lock = false) {
  const query = ex.select().from(cardsTable).where(and(eq(cardsTable.id, cardId), cardScope(actor)));
  const [card] = lock ? await query.for("update") : await query.limit(1);
  if (!card) fail(404, "Không tìm thấy thẻ trong phạm vi được cấp.", "CARD_NOT_FOUND");
  return card;
}

/**
 * The assignment that says who holds a card: its primary assignment, or the assignment created when the card was
 * issued (a visitor card is issued with a temporary assignment and has no primary one). Lifecycle actions (lock,
 * report lost, replace, return) work on this assignment.
 */
export const holderAssignmentCondition = (): SQL => and(
  or(eq(cardAssignmentsTable.assignmentType, "PRIMARY"), isNotNull(cardAssignmentsTable.issuanceId)),
  inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"]),
)!;
/** Primary first, then the most recent issued one. */
export const holderAssignmentOrder = [sql`case when ${cardAssignmentsTable.assignmentType} = 'PRIMARY' then 0 else 1 end`, sql`${cardAssignmentsTable.id} desc`];

export async function activeAssignmentOf(ex: Executor, cardId: number) {
  const [assignment] = await ex.select().from(cardAssignmentsTable)
    .where(and(eq(cardAssignmentsTable.cardId, cardId), holderAssignmentCondition()))
    .orderBy(...holderAssignmentOrder).limit(1);
  return assignment ?? null;
}

/** The lot whose admins manage a card's lifecycle: active assignment lot, else the site warehouse lot. */
export async function cardHomeLot(ex: Executor, card: { id: number; currentWarehouseId: number }): Promise<number | null> {
  const assignment = await activeAssignmentOf(ex, card.id);
  if (assignment) return assignment.lotId;
  const [warehouse] = await ex.select({ lotId: cardWarehousesTable.lotId }).from(cardWarehousesTable)
    .where(eq(cardWarehousesTable.id, card.currentWarehouseId)).limit(1);
  return warehouse?.lotId ?? null;
}

export const dbExecutor: Executor = db;
