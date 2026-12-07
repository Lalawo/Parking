import { and, eq, inArray, or } from "drizzle-orm";
import {
  cardAssignmentsTable, cardsTable, entitlementCardsTable, parkingEntitlementsTable, parkingLotsTable,
  ticketsTable, vehiclesTable, type Card,
} from "@workspace/db";
import { CARD_STATUS_LABELS, UNUSABLE_CARD_STATUSES, compactPlate, fail, fingerprintOf, normalizeUid, vnDayEnd, vnDayStart, type Executor } from "./common";
import { addEntitlementPlates, createEntitlement, linkCardToEntitlement, statusFromTicket, writeEntitlementHistory } from "./entitlements";
import { issueCard } from "./issuance";
import { effectiveRules } from "./policy";
import type { CardActor } from "./scope";
import { resolveSubject } from "./subjects";
import { ensureSiteWarehouse } from "./warehouses";

/**
 * Bridge between Ticket & Subscription (monthly passes keep a card number/RFID field) and Card Management.
 * The pass stays the source of validity; a card registered in stock is issued and linked through an entitlement.
 */
type Ticket = typeof ticketsTable.$inferSelect;

function passCredentials(ticket: Pick<Ticket, "cardNumber" | "rfid">) {
  return [...new Set([ticket.cardNumber, ticket.rfid].map(normalizeUid).filter(Boolean))];
}

/** Cards behind the credentials typed on a pass: chip UID, printed serial or CRD code. */
async function cardsFor(ex: Executor, values: string[]) {
  if (!values.length) return [];
  return ex.select().from(cardsTable).where(or(
    inArray(cardsTable.uidFingerprint, values.map((value) => fingerprintOf(value))),
    inArray(cardsTable.cardSerial, values),
    inArray(cardsTable.cardCode, values),
  ));
}

async function sameHolder(ex: Executor, card: Card, ticket: { customerId: number | null; plateNumber: string }) {
  const [assignment] = await ex.select().from(cardAssignmentsTable).where(and(eq(cardAssignmentsTable.cardId, card.id), inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"]))).limit(1);
  if (!assignment) return false;
  if (ticket.customerId && assignment.customerId === ticket.customerId) return true;
  if (assignment.vehicleId) {
    const [vehicle] = await ex.select({ plateNumber: vehiclesTable.plateNumber }).from(vehiclesTable).where(eq(vehiclesTable.id, assignment.vehicleId)).limit(1);
    return vehicle ? compactPlate(vehicle.plateNumber) === compactPlate(ticket.plateNumber) : false;
  }
  return false;
}

/** Why a card number/RFID typed on a pass cannot be used, or null. Cards not registered in stock stay allowed (legacy). */
export async function passCardProblem(ex: Executor, input: { lotId: number; cardNumber?: string | null; rfid?: string | null; ticketId?: number | null; customerId?: number | null; plateNumber?: string | null; actorRole?: string }): Promise<string | null> {
  const cards = await cardsFor(ex, passCredentials({ cardNumber: input.cardNumber ?? null, rfid: input.rfid ?? null }));
  if (!cards.length) return null;
  const siteWarehouse = await ensureSiteWarehouse(ex, input.lotId);
  const [entitlement] = input.ticketId ? await ex.select({ id: parkingEntitlementsTable.id }).from(parkingEntitlementsTable).where(eq(parkingEntitlementsTable.ticketId, input.ticketId)).limit(1) : [];
  for (const card of cards) {
    if ((UNUSABLE_CARD_STATUSES as readonly string[]).includes(card.status)) return `Thẻ ${card.cardCode} đang ở trạng thái "${CARD_STATUS_LABELS[card.status]}", không gán được.`;
    if (card.status === "RESERVED") return `Thẻ ${card.cardCode} đang được giữ chỗ cho một phiếu phân bổ.`;
    if (card.status === "IN_STOCK") {
      if (card.currentWarehouseId !== siteWarehouse.id) return `Thẻ ${card.cardCode} chưa được phân bổ về kho thẻ của bãi này.`;
      const [lot] = await ex.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, input.lotId)).limit(1);
      const rules = await effectiveRules(ex, { lotId: input.lotId, partnerId: lot?.partnerId });
      if (rules.REQUIRE_ISSUANCE_APPROVAL && input.actorRole === "lot_admin") {
        return `Chính sách yêu cầu duyệt khi cấp thẻ: tạo yêu cầu cấp thẻ ${card.cardCode} trong module Thẻ & quyền ra vào.`;
      }
      continue;
    }
    // ACTIVE / ISSUED: fine when it already serves this pass or belongs to the same holder.
    if (entitlement) {
      const [link] = await ex.select({ id: entitlementCardsTable.id }).from(entitlementCardsTable).where(and(
        eq(entitlementCardsTable.entitlementId, entitlement.id), eq(entitlementCardsTable.cardId, card.id), eq(entitlementCardsTable.status, "ACTIVE"),
      )).limit(1);
      if (link) continue;
    }
    if (input.plateNumber && await sameHolder(ex, card, { customerId: input.customerId ?? null, plateNumber: input.plateNumber })) continue;
    return `Thẻ ${card.cardCode} đang được cấp cho người/xe khác (xem Card 360).`;
  }
  return null;
}

/**
 * Keeps the card module in step after a pass is created, edited, renewed or cancelled.
 * Returns the lots whose offline snapshot must be regenerated.
 */
export async function syncPassCards(ex: Executor, actor: CardActor, ticket: Ticket): Promise<number[]> {
  if (ticket.ticketType !== "monthly") return [];
  const [lot] = await ex.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId, name: parkingLotsTable.name }).from(parkingLotsTable).where(eq(parkingLotsTable.id, ticket.lotId)).limit(1);
  if (!lot) return [];
  let [entitlement] = await ex.select().from(parkingEntitlementsTable).where(eq(parkingEntitlementsTable.ticketId, ticket.id)).limit(1);
  const values = passCredentials(ticket);
  const cards = await cardsFor(ex, values);
  if (entitlement) {
    const status = statusFromTicket(ticket);
    const validFrom = vnDayStart(ticket.startsAt ?? entitlement.validFrom.toISOString().slice(0, 10));
    const validTo = ticket.expiresAt ? vnDayEnd(ticket.expiresAt) : null;
    if (status !== entitlement.status || validTo?.getTime() !== entitlement.validTo?.getTime() || validFrom.getTime() !== entitlement.validFrom.getTime()) {
      [entitlement] = await ex.update(parkingEntitlementsTable).set({
        status, validFrom, validTo: validTo && validTo > validFrom ? validTo : entitlement.validTo, updatedBy: actor.userId, updatedAt: new Date(),
        statusReason: status === entitlement.status ? entitlement.statusReason : "Đồng bộ theo vé tháng",
      }).where(eq(parkingEntitlementsTable.id, entitlement.id)).returning();
      await writeEntitlementHistory(ex, actor, entitlement.id, "SYNC_FROM_PASS", { toStatus: status, details: { ticketId: ticket.id, startsAt: ticket.startsAt, expiresAt: ticket.expiresAt } });
    }
    if (status !== "REVOKED") await addEntitlementPlates(ex, actor, entitlement, [ticket.plateNumber]).catch(() => 0);
    // Cards no longer written on the pass stop serving it (the card itself stays with its holder until returned).
    const keep = new Set(cards.map((card) => card.id));
    const links = await ex.select().from(entitlementCardsTable).where(and(eq(entitlementCardsTable.entitlementId, entitlement.id), eq(entitlementCardsTable.status, "ACTIVE")));
    for (const link of links.filter((row) => !keep.has(row.cardId))) {
      await ex.update(entitlementCardsTable).set({ status: "REMOVED", unlinkedAt: new Date() }).where(eq(entitlementCardsTable.id, link.id));
      await writeEntitlementHistory(ex, actor, entitlement.id, "CARD_UNLINKED", { details: { cardId: link.cardId, reason: "Số thẻ trên vé tháng đã đổi" } });
    }
  }
  if (statusFromTicket(ticket) === "REVOKED") return [lot.id];
  for (const card of cards) {
    if (card.status === "IN_STOCK") {
      const [locked] = await ex.select().from(cardsTable).where(eq(cardsTable.id, card.id)).for("update");
      if (!locked || locked.status !== "IN_STOCK") continue;
      const subject = await resolveSubject(ex, ticket.customerId
        ? { targetType: "CUSTOMER", customerId: ticket.customerId, plateNumber: ticket.plateNumber, vehicleType: (["motorbike", "car", "truck", "bus", "bicycle"].includes(ticket.vehicleType) ? ticket.vehicleType : undefined) as "car" | undefined }
        : { targetType: "VEHICLE", plateNumber: ticket.plateNumber, holderName: ticket.ownerName ?? undefined, holderPhone: ticket.ownerPhone ?? undefined, vehicleType: (["motorbike", "car", "truck", "bus", "bicycle"].includes(ticket.vehicleType) ? ticket.vehicleType : undefined) as "car" | undefined },
        lot);
      const result = await issueCard(ex, actor, {
        lot, card: locked, subject, issueType: "NEW",
        assignment: { notes: `Cấp từ vé tháng ${ticket.ticketNumber}` },
        entitlement: entitlement ? { mode: "EXISTING", entitlementId: entitlement.id } : { mode: "PASS", ticketId: ticket.id },
        payment: { paymentMethod: "waived" }, notes: `Cấp tự động khi ghi số thẻ trên vé tháng ${ticket.ticketNumber}.`, skipDeposit: true, skipHolderLimit: true,
      });
      entitlement = result.entitlement ?? entitlement;
    } else if (card.status === "ACTIVE" || card.status === "ISSUED") {
      if (!entitlement) {
        const holder = await sameHolder(ex, card, { customerId: ticket.customerId, plateNumber: ticket.plateNumber });
        if (!holder) continue;
        const [assignment] = await ex.select().from(cardAssignmentsTable).where(and(eq(cardAssignmentsTable.cardId, card.id), eq(cardAssignmentsTable.status, "ACTIVE"))).limit(1);
        if (!assignment) continue;
        ({ entitlement } = await createEntitlement(ex, actor, {
          lot, subject: { targetType: assignment.targetType, customerId: assignment.customerId, vehicleId: assignment.vehicleId, organizationId: assignment.organizationId, staffId: assignment.staffId, holderName: ticket.ownerName },
          data: { entitlementType: "MONTHLY_PASS", ticketId: ticket.id }, cardIds: [card.id],
        }));
      } else if (await linkCardToEntitlement(ex, actor, entitlement.id, card.id)) {
        await writeEntitlementHistory(ex, actor, entitlement.id, "CARD_LINKED", { details: { cardId: card.id, source: "pass" } });
      }
    } else {
      fail(409, `Thẻ ${card.cardCode} đang ở trạng thái "${CARD_STATUS_LABELS[card.status] ?? card.status}", không dùng cho vé tháng được.`, "CARD_UNUSABLE");
    }
  }
  return [lot.id];
}

/**
 * A pass keeps its card number/RFID as text. When the card behind it is replaced, returned or re-assigned,
 * the text follows (new card) or is cleared, so saving the pass later does not bring the old card back.
 */
export async function repointPassCredentials(ex: Executor, entitlementIds: number[], oldCard: Card, newCard: Card | null) {
  if (!entitlementIds.length) return 0;
  const rows = await ex.select({ ticket: ticketsTable }).from(parkingEntitlementsTable)
    .innerJoin(ticketsTable, eq(ticketsTable.id, parkingEntitlementsTable.ticketId))
    .where(inArray(parkingEntitlementsTable.id, entitlementIds));
  const oldSerial = normalizeUid(oldCard.cardSerial);
  const swap = (value: string | null) => {
    if (!value) return value;
    if (fingerprintOf(value) === oldCard.uidFingerprint) return newCard ? newCard.cardUid : null;
    if (oldSerial && normalizeUid(value) === oldSerial) return newCard ? newCard.cardSerial ?? newCard.cardUid : null;
    return value;
  };
  let changed = 0;
  for (const { ticket } of rows) {
    const cardNumber = swap(ticket.cardNumber);
    const rfid = swap(ticket.rfid);
    if (cardNumber === ticket.cardNumber && rfid === ticket.rfid) continue;
    // Two fields pointing at the same new credential would be redundant: keep it once.
    await ex.update(ticketsTable).set({ cardNumber, rfid: rfid && rfid === cardNumber ? null : rfid }).where(eq(ticketsTable.id, ticket.id));
    changed += 1;
  }
  return changed;
}

/** Finds, for a set of passes, the registered card that blocks each one (locked, lost, damaged, returned, replaced, destroyed). */
export async function blockedPassCards(ex: Executor, passes: Array<Pick<Ticket, "cardNumber" | "rfid">>) {
  const values = [...new Set(passes.flatMap((pass) => passCredentials(pass)))];
  const cards = (await cardsFor(ex, values)).filter((card) => (UNUSABLE_CARD_STATUSES as readonly string[]).includes(card.status));
  return (pass: Pick<Ticket, "cardNumber" | "rfid">) => {
    const mine = passCredentials(pass);
    return cards.find((card) => mine.some((value) => fingerprintOf(value) === card.uidFingerprint || value === card.cardSerial || value === card.cardCode)) ?? null;
  };
}
