import { createHash } from "node:crypto";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import {
  accessProfileRulesTable, cardAssignmentsTable, cardProductsTable, cardSyncJobsTable, cardTechnologiesTable, cardsTable, db,
  entitlementCardsTable, entitlementSchedulesTable, entitlementSitesTable, entitlementVehiclesTable, parkingEntitlementsTable,
  parkingLotsTable, ticketsTable, vehiclesTable,
} from "@workspace/db";
import { logger } from "../logger";
import { UNUSABLE_CARD_STATUSES, sqlList, vnDate, type Executor } from "./common";
import { effectiveRules } from "./policy";

/**
 * Versioned per-site credential snapshots for Local Core / edge controllers (TQ-90..92).
 * Only fingerprints leave the cloud, never raw UIDs. Offline use is bounded by valid_until.
 */
export async function buildSiteSnapshot(ex: Executor, lotId: number) {
  const [lot] = await ex.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  if (!lot) return null;
  const rules = await effectiveRules(ex, { lotId, partnerId: lot.partnerId });
  const now = new Date();
  const today = vnDate(now);
  const entitlements = await ex.select().from(parkingEntitlementsTable).where(and(
    inArray(parkingEntitlementsTable.status, ["ACTIVE", "PENDING"]),
    or(sql`${parkingEntitlementsTable.validTo} is null`, sql`${parkingEntitlementsTable.validTo} > ${now}`),
    or(eq(parkingEntitlementsTable.lotId, lotId), sql`exists (select 1 from ${entitlementSitesTable} s where s.entitlement_id = ${parkingEntitlementsTable.id} and s.lot_id = ${lotId})`),
  ));
  const ticketIds = entitlements.map((ent) => ent.ticketId).filter((id): id is number => id !== null);
  const tickets = ticketIds.length ? await ex.select().from(ticketsTable).where(inArray(ticketsTable.id, ticketIds)) : [];
  const usable = entitlements.filter((ent) => {
    if (!ent.ticketId) return true;
    const ticket = tickets.find((row) => row.id === ent.ticketId);
    return Boolean(ticket && ticket.status === "active" && ticket.membershipStatus === "active" && (!ticket.expiresAt || ticket.expiresAt >= today)
      && (!ticket.relationshipValidUntil || ticket.relationshipValidUntil >= today));
  });
  const ids = usable.map((ent) => ent.id);
  const [links, plates, schedules, profileRules] = ids.length ? await Promise.all([
    ex.select().from(entitlementCardsTable).where(and(inArray(entitlementCardsTable.entitlementId, ids), eq(entitlementCardsTable.status, "ACTIVE"))),
    ex.select().from(entitlementVehiclesTable).where(and(inArray(entitlementVehiclesTable.entitlementId, ids), eq(entitlementVehiclesTable.status, "ACTIVE"))),
    ex.select().from(entitlementSchedulesTable).where(inArray(entitlementSchedulesTable.entitlementId, ids)),
    ex.select().from(accessProfileRulesTable).where(inArray(accessProfileRulesTable.profileId, usable.map((ent) => ent.accessProfileId ?? 0))),
  ]) : [[], [], [], []];
  const cardToEntitlements = new Map<number, Set<number>>();
  const addLink = (cardId: number, entitlementId: number) => {
    if (!cardToEntitlements.has(cardId)) cardToEntitlements.set(cardId, new Set());
    cardToEntitlements.get(cardId)!.add(entitlementId);
  };
  for (const link of links) addLink(link.cardId, link.entitlementId);
  const subjectOnly = usable.filter((ent) => !links.some((link) => link.entitlementId === ent.id));
  if (subjectOnly.length) {
    const pick = (key: "customerId" | "vehicleId" | "organizationId" | "staffId") => subjectOnly.map((ent) => ent[key]).filter((id): id is number => id !== null);
    const poolOrgs = subjectOnly.filter((ent) => ent.organizationId && ["CORPORATE", "CONTRACT"].includes(ent.entitlementType)).map((ent) => ent.organizationId!);
    const conditions = [
      pick("customerId").length ? inArray(cardAssignmentsTable.customerId, pick("customerId")) : null,
      pick("vehicleId").length ? inArray(cardAssignmentsTable.vehicleId, pick("vehicleId")) : null,
      pick("organizationId").length ? inArray(cardAssignmentsTable.organizationId, pick("organizationId")) : null,
      pick("staffId").length ? inArray(cardAssignmentsTable.staffId, pick("staffId")) : null,
      poolOrgs.length ? inArray(cardAssignmentsTable.employerOrganizationId, poolOrgs) : null,
    ].filter((condition): condition is NonNullable<typeof condition> => condition !== null);
    const assignments = conditions.length ? await ex.select().from(cardAssignmentsTable).where(and(eq(cardAssignmentsTable.status, "ACTIVE"), or(...conditions))) : [];
    for (const assignment of assignments) {
      for (const ent of subjectOnly) {
        if ((ent.customerId && ent.customerId === assignment.customerId) || (ent.vehicleId && ent.vehicleId === assignment.vehicleId)
          || (ent.organizationId && ent.organizationId === assignment.organizationId) || (ent.staffId && ent.staffId === assignment.staffId)
          || (ent.organizationId && ["CORPORATE", "CONTRACT"].includes(ent.entitlementType) && ent.organizationId === assignment.employerOrganizationId)) {
          addLink(assignment.cardId, ent.id);
        }
      }
    }
  }
  const cardIds = [...cardToEntitlements.keys()];
  const cards = cardIds.length ? await ex.select({
    id: cardsTable.id, cardCode: cardsTable.cardCode, fingerprint: cardsTable.uidFingerprint, credentialKind: cardTechnologiesTable.credentialKind,
  }).from(cardsTable)
    .innerJoin(cardProductsTable, eq(cardProductsTable.id, cardsTable.productId))
    .innerJoin(cardTechnologiesTable, eq(cardTechnologiesTable.id, cardProductsTable.technologyId))
    .where(and(inArray(cardsTable.id, cardIds), eq(cardsTable.status, "ACTIVE"))) : [];
  const activeAssignments = cards.length ? await ex.select().from(cardAssignmentsTable).where(and(
    inArray(cardAssignmentsTable.cardId, cards.map((card) => card.id)), eq(cardAssignmentsTable.status, "ACTIVE"),
    or(sql`${cardAssignmentsTable.validTo} is null`, sql`${cardAssignmentsTable.validTo} > ${now}`),
  )) : [];
  const vehicleIds = usable.map((ent) => ent.vehicleId).filter((id): id is number => id !== null);
  const vehicles = vehicleIds.length ? await ex.select({ id: vehiclesTable.id, plateNumber: vehiclesTable.plateNumber }).from(vehiclesTable).where(inArray(vehiclesTable.id, vehicleIds)) : [];
  const entitlementView = (id: number) => {
    const ent = usable.find((item) => item.id === id)!;
    const ticket = tickets.find((row) => row.id === ent.ticketId);
    const rulesOf = (type: string) => profileRules.filter((rule) => rule.profileId === ent.accessProfileId && rule.ruleType === type).map((rule) => rule.ruleValue);
    return {
      code: ent.entitlementCode,
      type: ent.entitlementType,
      validFrom: ticket?.startsAt ?? ent.validFrom.toISOString(),
      validTo: ticket?.expiresAt ?? ent.validTo?.toISOString() ?? null,
      plates: [...new Set([
        ...plates.filter((row) => row.entitlementId === ent.id).map((row) => row.plateNumber),
        ...(ticket ? [ticket.plateNumber] : []),
        ...vehicles.filter((row) => row.id === ent.vehicleId).map((row) => row.plateNumber),
      ])].sort(),
      schedules: schedules.filter((row) => row.entitlementId === ent.id).map(({ daysOfWeek, startTime, endTime }) => ({ daysOfWeek, startTime, endTime })),
      directions: rulesOf("DIRECTION"), lanes: rulesOf("LANE"), deniedLanes: rulesOf("DENY_LANE"),
      coversParkingFee: ent.coversParkingFee, requirePlateMatch: ent.requirePlateMatch, maxConcurrent: ent.maxConcurrent,
    };
  };
  const credentials = cards
    .map((card) => {
      const assignment = activeAssignments.find((row) => row.cardId === card.id);
      if (!assignment) return null;
      return {
        fingerprint: card.fingerprint, cardCode: card.cardCode, credentialKind: card.credentialKind,
        assignment: { targetType: assignment.targetType, validFrom: assignment.validFrom.toISOString(), validTo: assignment.validTo?.toISOString() ?? null },
        entitlements: [...cardToEntitlements.get(card.id)!].sort((left, right) => left - right).map(entitlementView),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((left, right) => left.cardCode.localeCompare(right.cardCode));
  const revokedRows = await ex.execute(sql`
    select c.uid_fingerprint as fingerprint, c.card_code as "cardCode", c.status, c.updated_at as "changedAt"
    from cards c
    where c.status in (${sqlList(UNUSABLE_CARD_STATUSES)}) and c.updated_at > now() - interval '90 days'
      and (exists (select 1 from card_assignments a where a.card_id = c.id and a.lot_id = ${lotId})
        or exists (select 1 from entitlement_cards ec join parking_entitlements e on e.id = ec.entitlement_id
          where ec.card_id = c.id and (e.lot_id = ${lotId} or exists (select 1 from entitlement_sites s where s.entitlement_id = e.id and s.lot_id = ${lotId}))))
    order by c.card_code`);
  const revoked = (revokedRows.rows as Array<{ fingerprint: string; cardCode: string; status: string; changedAt: Date }>)
    .map((row) => ({ fingerprint: row.fingerprint, cardCode: row.cardCode, status: row.status, changedAt: new Date(row.changedAt).toISOString() }));
  const policy = { offlineGraceHours: rules.OFFLINE_GRACE_HOURS, denyOnPlateMismatch: rules.DENY_ON_PLATE_MISMATCH, requirePlateMatch: rules.REQUIRE_PLATE_MATCH, policyVersion: rules.version };
  const hash = createHash("sha256").update(JSON.stringify({ credentials, revoked: revoked.map(({ fingerprint, status }) => ({ fingerprint, status })), policy })).digest("hex");
  return { lotId, policy, credentials, revoked, hash };
}

/** Creates a new snapshot version when the content changed (or when forced). Serialised per lot. */
export async function generateSyncJob(lotId: number, options: { actorUserId?: number | null; force?: boolean; installationId?: number | null } = {}) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`card_sync:${lotId}`}))`);
    const snapshot = await buildSiteSnapshot(tx, lotId);
    if (!snapshot) return null;
    const [latest] = await tx.select().from(cardSyncJobsTable).where(eq(cardSyncJobsTable.lotId, lotId)).orderBy(desc(cardSyncJobsTable.version)).limit(1);
    // Same content keeps its version; the offline window (valid_until) is restarted when the site pulls the package.
    if (latest && latest.snapshotHash === snapshot.hash && !options.force && latest.status !== "FAILED") {
      return { job: latest, snapshot, changed: false };
    }
    await tx.update(cardSyncJobsTable).set({ status: "SUPERSEDED" })
      .where(and(eq(cardSyncJobsTable.lotId, lotId), inArray(cardSyncJobsTable.status, ["GENERATED", "DELIVERED"])));
    const [job] = await tx.insert(cardSyncJobsTable).values({
      lotId, installationId: options.installationId ?? null, version: (latest?.version ?? 0) + 1, snapshotHash: snapshot.hash,
      credentialCount: snapshot.credentials.length, revokedCount: snapshot.revoked.length, status: "GENERATED",
      generatedBy: options.actorUserId ?? null, validUntil: new Date(Date.now() + Math.max(1, snapshot.policy.offlineGraceHours) * 3_600_000),
    }).returning();
    return { job, snapshot, changed: true };
  });
}

const pending = new Map<number, NodeJS.Timeout>();
/** Debounced: many changes in a burst produce one new version per lot (TQ-54). Call after the transaction commits. */
export function scheduleSiteSync(lotIds: Iterable<number | null | undefined>) {
  for (const lotId of new Set([...lotIds].filter((id): id is number => typeof id === "number" && id > 0))) {
    clearTimeout(pending.get(lotId));
    const timer = setTimeout(() => {
      pending.delete(lotId);
      generateSyncJob(lotId).catch((error) => logger.error({ err: error, lotId }, "card snapshot generation failed"));
    }, 1500);
    timer.unref?.();
    pending.set(lotId, timer);
  }
}
