import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  accessProfilesTable, entitlementCardsTable, entitlementHistoryTable, entitlementSchedulesTable, entitlementSitesTable,
  entitlementVehiclesTable, parkingEntitlementsTable, parkingLotsTable, ticketsTable, vehiclesTable, ENTITLEMENT_TYPES,
  type ParkingEntitlement,
} from "@workspace/db";
import {
  compactPlate, documentCode, fail, isIsoDate, normalizePlate, reserveIds, vnDate, vnDayEnd, vnDayStart, type Executor,
} from "./common";
import { effectiveRules } from "./policy";
import { type CardActor, lotVisible } from "./scope";

const hhmm = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "Giờ dạng HH:MM");
export const entitlementInputSchema = z.object({
  entitlementType: z.enum(ENTITLEMENT_TYPES),
  ticketId: z.number().int().positive().optional(),
  validFrom: z.string().refine(isIsoDate, "Ngày dạng YYYY-MM-DD").optional(),
  validTo: z.string().refine(isIsoDate, "Ngày dạng YYYY-MM-DD").optional(),
  extraLotIds: z.array(z.number().int().positive()).max(50).optional(),
  plates: z.array(z.string().trim().min(4).max(24)).max(20).optional(),
  schedule: z.object({ daysOfWeek: z.string().regex(/^[1-7](,[1-7])*$/), startTime: hhmm, endTime: hhmm }).optional(),
  accessProfileId: z.number().int().positive().optional(),
  coversParkingFee: z.boolean().optional(),
  maxVehicles: z.number().int().min(1).max(50).optional(),
  maxConcurrent: z.number().int().min(1).max(500).optional(),
  maxUses: z.number().int().min(1).max(100000).optional(),
  requirePlateMatch: z.boolean().optional(),
  zone: z.string().trim().max(60).optional(),
  notes: z.string().trim().max(500).optional(),
});
export type EntitlementInput = z.infer<typeof entitlementInputSchema>;
export const PASS_ENTITLEMENT_TYPES = ["MONTHLY_PASS", "QUARTERLY_PASS", "YEARLY_PASS"];

type Subject = { targetType: string; customerId: number | null; vehicleId: number | null; organizationId: number | null; staffId: number | null; holderName?: string | null; plateNumber?: string | null };

export async function writeEntitlementHistory(ex: Executor, actor: CardActor | null, entitlementId: number, action: string, extra: { fromStatus?: string | null; toStatus?: string | null; details?: Record<string, unknown>; reason?: string | null } = {}) {
  await ex.insert(entitlementHistoryTable).values({
    entitlementId, action, fromStatus: extra.fromStatus ?? null, toStatus: extra.toStatus ?? null,
    details: extra.details ?? null, reason: extra.reason ?? null, actorUserId: actor?.userId ?? null,
  });
}

/** Pass status → entitlement status, so lists show the same state as the pass (the gate still reads the pass live). */
export function statusFromTicket(ticket: typeof ticketsTable.$inferSelect): string {
  if (ticket.membershipStatus === "cancelled" || ticket.status === "cancelled") return "REVOKED";
  if (ticket.membershipStatus === "suspended") return "SUSPENDED";
  if (ticket.expiresAt && ticket.expiresAt < vnDate()) return "EXPIRED";
  return "ACTIVE";
}

export async function loadMonthlyTicket(ex: Executor, actor: CardActor, ticketId: number) {
  const [ticket] = await ex.select().from(ticketsTable).where(eq(ticketsTable.id, ticketId)).limit(1);
  if (!ticket || ticket.ticketType !== "monthly") fail(404, "Không tìm thấy vé tháng.", "PASS_NOT_FOUND");
  if (!lotVisible(actor, ticket.lotId)) fail(403, "Vé tháng thuộc bãi ngoài phạm vi.", "SCOPE_DENIED");
  return ticket;
}

export async function addEntitlementPlates(ex: Executor, actor: CardActor | null, entitlement: ParkingEntitlement, plates: string[]) {
  const existing = await ex.select().from(entitlementVehiclesTable)
    .where(and(eq(entitlementVehiclesTable.entitlementId, entitlement.id), eq(entitlementVehiclesTable.status, "ACTIVE")));
  const known = new Set(existing.map((row) => compactPlate(row.plateNumber)));
  const fresh = [...new Map(plates.map((plate) => [compactPlate(plate), normalizePlate(plate)])).entries()]
    .filter(([compact]) => compact.length >= 4 && !known.has(compact));
  if (existing.length + fresh.length > entitlement.maxVehicles) {
    fail(409, `Quyền gửi xe chỉ cho tối đa ${entitlement.maxVehicles} xe.`, "MAX_VEHICLES");
  }
  for (const [, plate] of fresh) {
    const [vehicle] = await ex.select({ id: vehiclesTable.id, vehicleType: vehiclesTable.vehicleType }).from(vehiclesTable)
      .where(sql`regexp_replace(upper(${vehiclesTable.plateNumber}), '[^0-9A-Z]', '', 'g') = ${compactPlate(plate)}`).limit(1);
    await ex.insert(entitlementVehiclesTable).values({
      entitlementId: entitlement.id, plateNumber: plate, vehicleId: vehicle?.id ?? null, vehicleType: vehicle?.vehicleType ?? null, addedBy: actor?.userId ?? null,
    });
  }
  return fresh.length;
}

export async function linkCardToEntitlement(ex: Executor, actor: CardActor | null, entitlementId: number, cardId: number) {
  const [existing] = await ex.select({ id: entitlementCardsTable.id }).from(entitlementCardsTable).where(and(
    eq(entitlementCardsTable.entitlementId, entitlementId), eq(entitlementCardsTable.cardId, cardId), eq(entitlementCardsTable.status, "ACTIVE"),
  )).limit(1);
  if (existing) return false;
  await ex.insert(entitlementCardsTable).values({ entitlementId, cardId, linkedBy: actor?.userId ?? null });
  return true;
}

/** Removes a card from every entitlement (return, destroy). Returns the entitlement ids touched. */
export async function unlinkCardFromEntitlements(ex: Executor, cardId: number, exceptEntitlementId?: number) {
  const rows = await ex.update(entitlementCardsTable).set({ status: "REMOVED", unlinkedAt: new Date() }).where(and(
    eq(entitlementCardsTable.cardId, cardId), eq(entitlementCardsTable.status, "ACTIVE"),
    exceptEntitlementId ? ne(entitlementCardsTable.entitlementId, exceptEntitlementId) : sql`true`,
  )).returning({ entitlementId: entitlementCardsTable.entitlementId });
  return rows.map((row) => row.entitlementId);
}

/** Moves active entitlement links from a replaced card to its replacement (TQ-72). */
export async function moveCardLinks(ex: Executor, actor: CardActor | null, oldCardId: number, newCardId: number) {
  const moved = await ex.update(entitlementCardsTable).set({ status: "REMOVED", unlinkedAt: new Date() })
    .where(and(eq(entitlementCardsTable.cardId, oldCardId), eq(entitlementCardsTable.status, "ACTIVE")))
    .returning({ entitlementId: entitlementCardsTable.entitlementId });
  for (const { entitlementId } of moved) {
    await linkCardToEntitlement(ex, actor, entitlementId, newCardId);
    await writeEntitlementHistory(ex, actor, entitlementId, "CARD_REPLACED", { details: { oldCardId, newCardId } });
  }
  return moved.map((row) => row.entitlementId);
}

export async function entitlementLotIds(ex: Executor, entitlementIds: number[]): Promise<number[]> {
  if (!entitlementIds.length) return [];
  const [main, extra] = await Promise.all([
    ex.select({ lotId: parkingEntitlementsTable.lotId }).from(parkingEntitlementsTable).where(inArray(parkingEntitlementsTable.id, entitlementIds)),
    ex.select({ lotId: entitlementSitesTable.lotId }).from(entitlementSitesTable).where(inArray(entitlementSitesTable.entitlementId, entitlementIds)),
  ]);
  return [...new Set([...main, ...extra].map((row) => row.lotId))];
}

/**
 * Creates a parking entitlement (TQ-50..54). Pass-type entitlements always point at an existing monthly pass and reuse
 * it when it already has one, so the Ticket & Subscription module stays the single source of validity.
 */
export async function createEntitlement(ex: Executor, actor: CardActor, input: {
  lot: { id: number; partnerId: number };
  subject: Subject;
  data: EntitlementInput;
  cardIds?: number[];
}): Promise<{ entitlement: ParkingEntitlement; created: boolean }> {
  const { lot, subject, data } = input;
  let ticket: typeof ticketsTable.$inferSelect | null = null;
  if (PASS_ENTITLEMENT_TYPES.includes(data.entitlementType) && !data.ticketId) {
    fail(400, "Vé tháng/quý/năm phải liên kết một vé tháng có sẵn (phân hệ Thẻ & vé tháng quản lý thời hạn và phí).", "PASS_REQUIRED");
  }
  if (data.ticketId) {
    ticket = await loadMonthlyTicket(ex, actor, data.ticketId);
    const [existing] = await ex.select().from(parkingEntitlementsTable).where(eq(parkingEntitlementsTable.ticketId, ticket.id)).limit(1);
    if (existing) {
      for (const cardId of input.cardIds ?? []) {
        if (await linkCardToEntitlement(ex, actor, existing.id, cardId)) {
          await writeEntitlementHistory(ex, actor, existing.id, "CARD_LINKED", { details: { cardId } });
        }
      }
      return { entitlement: existing, created: false };
    }
  }
  const extraLotIds = [...new Set((data.extraLotIds ?? []).filter((id) => id !== lot.id))];
  for (const lotId of extraLotIds) {
    if (!lotVisible(actor, lotId)) fail(403, `Bãi #${lotId} nằm ngoài phạm vi được cấp.`, "SCOPE_DENIED");
  }
  if (extraLotIds.length) {
    const lots = await ex.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(inArray(parkingLotsTable.id, extraLotIds));
    if (lots.length !== extraLotIds.length) fail(404, "Có bãi bổ sung không tồn tại.", "LOT_NOT_FOUND");
    if (!actor.isSuper && lots.some((item) => item.partnerId !== lot.partnerId)) fail(403, "Bãi bổ sung phải cùng đối tác.", "SCOPE_DENIED");
  }
  if (data.accessProfileId) {
    const [profile] = await ex.select().from(accessProfilesTable).where(eq(accessProfilesTable.id, data.accessProfileId)).limit(1);
    if (!profile || profile.status !== "active") fail(404, "Không tìm thấy hồ sơ truy cập.", "PROFILE_NOT_FOUND");
    if (profile.scopeType === "SITE" && profile.lotId !== lot.id) fail(400, "Hồ sơ truy cập thuộc bãi khác.", "PROFILE_SCOPE");
    if (profile.scopeType === "PARTNER" && profile.partnerId !== lot.partnerId) fail(400, "Hồ sơ truy cập thuộc đối tác khác.", "PROFILE_SCOPE");
  }
  const rules = await effectiveRules(ex, { lotId: lot.id, partnerId: lot.partnerId });
  const today = vnDate();
  let validFrom = vnDayStart(data.validFrom ?? today);
  let validTo: Date | null = data.validTo ? vnDayEnd(data.validTo) : null;
  if (ticket) {
    validFrom = vnDayStart(ticket.startsAt ?? today);
    validTo = ticket.expiresAt ? vnDayEnd(ticket.expiresAt) : null;
  } else if (data.entitlementType === "VISITOR" && !validTo) {
    validTo = vnDayEnd(data.validFrom ?? today);
  }
  if (validTo && validTo <= validFrom) fail(400, "Ngày kết thúc phải sau ngày bắt đầu.", "DATES_INVALID");
  const plates = [...(data.plates ?? [])];
  if (ticket?.plateNumber) plates.push(ticket.plateNumber);
  if (subject.plateNumber) plates.push(subject.plateNumber);
  if (subject.vehicleId) {
    const [vehicle] = await ex.select({ plateNumber: vehiclesTable.plateNumber }).from(vehiclesTable).where(eq(vehiclesTable.id, subject.vehicleId)).limit(1);
    if (vehicle) plates.push(vehicle.plateNumber);
  }
  const distinctPlates = [...new Set(plates.map(compactPlate).filter((plate) => plate.length >= 4))];
  const maxVehicles = data.maxVehicles ?? Math.max(1, distinctPlates.length);
  if (distinctPlates.length > maxVehicles) fail(400, `Đã khai báo ${distinctPlates.length} xe nhưng giới hạn là ${maxVehicles}.`, "MAX_VEHICLES");
  const [id] = await reserveIds(ex, "parking_entitlements");
  const [entitlement] = await ex.insert(parkingEntitlementsTable).values({
    id,
    entitlementCode: documentCode("entitlement", id),
    entitlementType: data.entitlementType,
    targetType: subject.targetType,
    customerId: subject.customerId, vehicleId: subject.vehicleId, organizationId: subject.organizationId, staffId: subject.staffId,
    holderName: subject.holderName ?? ticket?.ownerName ?? null,
    lotId: lot.id,
    partnerId: lot.partnerId,
    accessProfileId: data.accessProfileId ?? null,
    ticketId: ticket?.id ?? null,
    cardPassPolicyId: ticket?.cardPassPolicyId ?? null,
    validFrom,
    validTo,
    status: ticket ? statusFromTicket(ticket) : validFrom > new Date() ? "PENDING" : "ACTIVE",
    coversParkingFee: data.coversParkingFee ?? true,
    maxVehicles,
    maxConcurrent: data.maxConcurrent ?? Math.max(1, rules.MAX_CONCURRENT_SESSIONS),
    maxUses: data.maxUses ?? (data.entitlementType === "SINGLE_USE" ? 1 : null),
    requirePlateMatch: data.requirePlateMatch ?? false,
    zone: data.zone ?? ticket?.zone ?? null,
    notes: data.notes ?? null,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  }).returning();
  if (extraLotIds.length) {
    await ex.insert(entitlementSitesTable).values(extraLotIds.map((lotId) => ({ entitlementId: entitlement.id, lotId })));
  }
  if (data.schedule) {
    await ex.insert(entitlementSchedulesTable).values({ entitlementId: entitlement.id, ...data.schedule });
  }
  await addEntitlementPlates(ex, actor, entitlement, plates);
  for (const cardId of input.cardIds ?? []) await linkCardToEntitlement(ex, actor, entitlement.id, cardId);
  await writeEntitlementHistory(ex, actor, entitlement.id, "CREATED", {
    toStatus: entitlement.status,
    details: { type: entitlement.entitlementType, ticketId: entitlement.ticketId, extraLotIds, plates: distinctPlates, cardIds: input.cardIds ?? [] },
  });
  return { entitlement, created: true };
}
