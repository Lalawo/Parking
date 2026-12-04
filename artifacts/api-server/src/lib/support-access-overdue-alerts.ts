import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { alertsTable, db, parkingLotsTable, supportAccessGrantsTable, supportAccessSlaSettingsTable, usersTable } from "@workspace/db";

export const SUPPORT_ACCESS_OVERDUE_ALERT_TYPE = "support_access_overdue";
export const SUPPORT_ACCESS_OVERDUE_AFTER_MS = 30 * 60 * 1000;
const SUPPORT_ACCESS_ALERT_LOCK_NAMESPACE = 47101;

const alertRequestId = (requestId: number) =>
  sql`${alertsTable.details}::jsonb ->> 'supportAccessGrantId' = ${String(requestId)}`;

export async function lockSupportAccessGrant(tx: Pick<typeof db, "execute">, requestId: number) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${SUPPORT_ACCESS_ALERT_LOCK_NAMESPACE}, ${requestId})`);
}

export async function syncOverdueSupportAccessAlerts() {
  await db.insert(supportAccessSlaSettingsTable).values({ id: 1 }).onConflictDoNothing();
  const [sla] = await db.select({ overdueAfterMinutes: supportAccessSlaSettingsTable.overdueAfterMinutes })
    .from(supportAccessSlaSettingsTable).where(eq(supportAccessSlaSettingsTable.id, 1)).limit(1);
  const overdueAfterMs = (sla?.overdueAfterMinutes ?? 30) * 60_000;
  const cutoff = new Date(Date.now() - overdueAfterMs);
  const candidates = await db.select({
    id: supportAccessGrantsTable.id,
    requesterId: supportAccessGrantsTable.requesterId,
    requesterName: usersTable.name,
    lotId: supportAccessGrantsTable.lotId,
    lotName: parkingLotsTable.name,
    partnerId: parkingLotsTable.partnerId,
    createdAt: supportAccessGrantsTable.createdAt,
  }).from(supportAccessGrantsTable)
    .innerJoin(usersTable, eq(usersTable.id, supportAccessGrantsTable.requesterId))
    .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, supportAccessGrantsTable.lotId))
    .where(and(eq(supportAccessGrantsTable.status, "requested"), lt(supportAccessGrantsTable.createdAt, cutoff)));

  for (const candidate of candidates) {
    await db.transaction(async (tx) => {
      await lockSupportAccessGrant(tx, candidate.id);
      const [current] = await tx.select({
        status: supportAccessGrantsTable.status,
        createdAt: supportAccessGrantsTable.createdAt,
      }).from(supportAccessGrantsTable)
        .where(eq(supportAccessGrantsTable.id, candidate.id)).limit(1);
      if (current?.status !== "requested" || Date.now() - current.createdAt.getTime() <= overdueAfterMs) return;

      const [existing] = await tx.select({ id: alertsTable.id }).from(alertsTable)
        .where(and(
          eq(alertsTable.alertType, SUPPORT_ACCESS_OVERDUE_ALERT_TYPE),
          eq(alertsTable.lotId, candidate.lotId),
          alertRequestId(candidate.id),
        )).limit(1);
      if (existing) return;

      const waitingMinutes = Math.floor((Date.now() - current.createdAt.getTime()) / 60_000);
      const linkTo = `/support/operations-center?requestId=${candidate.id}`;
      await tx.insert(alertsTable).values({
        lotId: candidate.lotId,
        partnerId: candidate.partnerId,
        alertType: SUPPORT_ACCESS_OVERDUE_ALERT_TYPE,
        severity: "high",
        message: `Yêu cầu quyền truy cập tạm thời quá hạn: ${candidate.requesterName} · ${candidate.lotName}`,
        details: JSON.stringify({
          supportAccessGrantId: candidate.id,
          requesterId: candidate.requesterId,
          requesterName: candidate.requesterName,
          lotName: candidate.lotName,
          waitingMinutes,
          linkTo,
        }),
      });
    });
  }
}

export async function listOpenOverdueSupportAccessAlerts(lotIds: number[] | null) {
  await syncOverdueSupportAccessAlerts();
  if (lotIds && lotIds.length === 0) return [];
  return db.select({
    id: alertsTable.id,
    lotId: alertsTable.lotId,
    alertType: alertsTable.alertType,
    severity: alertsTable.severity,
    message: alertsTable.message,
    details: alertsTable.details,
    status: alertsTable.status,
    createdAt: alertsTable.createdAt,
  }).from(alertsTable)
    .where(and(
      eq(alertsTable.alertType, SUPPORT_ACCESS_OVERDUE_ALERT_TYPE),
      inArray(alertsTable.status, ["open", "acknowledged"]),
      ...(lotIds ? [inArray(alertsTable.lotId, lotIds)] : []),
    ))
    .orderBy(desc(alertsTable.createdAt), desc(alertsTable.id))
    .limit(100);
}

export async function resolveOverdueSupportAccessAlert(tx: Pick<typeof db, "update">, requestId: number, lotId: number) {
  await tx.update(alertsTable).set({ status: "resolved", resolvedAt: new Date() })
    .where(and(
      eq(alertsTable.alertType, SUPPORT_ACCESS_OVERDUE_ALERT_TYPE),
      eq(alertsTable.lotId, lotId),
      alertRequestId(requestId),
      inArray(alertsTable.status, ["open", "acknowledged"]),
    ));
}
