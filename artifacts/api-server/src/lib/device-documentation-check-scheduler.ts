import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { db, deviceModelCatalogTable, deviceModelDocumentationTable } from "@workspace/db";
import { checkDocumentationUrl, DOCUMENTATION_CHECK_BATCH_SIZE, DOCUMENTATION_CHECK_SWEEP_INTERVAL_MS, DOCUMENTATION_RECHECK_INTERVAL_MS } from "./device-documentation-checker.js";
import { logger } from "./logger.js";

let sweepRunning = false;

type DocumentationRow = {
  kind: "catalog" | "source";
  id: number;
  url: string;
  status: string;
  checkedAt: Date | null;
};

async function claim(row: DocumentationRow, claimTime: Date): Promise<boolean> {
  if (row.kind === "catalog") {
    const [result] = await db.update(deviceModelCatalogTable)
      .set({ documentationCheckStatus: "checking", documentationCheckedAt: claimTime, documentationCheckMessage: null })
      .where(and(
        eq(deviceModelCatalogTable.id, row.id),
        eq(deviceModelCatalogTable.documentationUrl, row.url),
        eq(deviceModelCatalogTable.documentationCheckStatus, row.status),
        row.checkedAt
          ? eq(deviceModelCatalogTable.documentationCheckedAt, row.checkedAt)
          : isNull(deviceModelCatalogTable.documentationCheckedAt),
      ))
      .returning({ id: deviceModelCatalogTable.id });
    return Boolean(result);
  }
  const [result] = await db.update(deviceModelDocumentationTable)
    .set({ checkStatus: "checking", checkedAt: claimTime, checkMessage: null })
    .where(and(
      eq(deviceModelDocumentationTable.id, row.id),
      eq(deviceModelDocumentationTable.url, row.url),
      eq(deviceModelDocumentationTable.checkStatus, row.status),
      row.checkedAt
        ? eq(deviceModelDocumentationTable.checkedAt, row.checkedAt)
        : isNull(deviceModelDocumentationTable.checkedAt),
    ))
    .returning({ id: deviceModelDocumentationTable.id });
  return Boolean(result);
}

async function saveResult(row: DocumentationRow, status: string, checkedAt: Date, message: string): Promise<void> {
  if (row.kind === "catalog") {
    await db.update(deviceModelCatalogTable)
      .set({ documentationCheckStatus: status, documentationCheckedAt: checkedAt, documentationCheckMessage: message })
      .where(and(
        eq(deviceModelCatalogTable.id, row.id),
        eq(deviceModelCatalogTable.documentationUrl, row.url),
        eq(deviceModelCatalogTable.documentationCheckStatus, "checking"),
      ));
    return;
  }
  await db.update(deviceModelDocumentationTable)
    .set({ checkStatus: status, checkedAt, checkMessage: message })
    .where(and(
      eq(deviceModelDocumentationTable.id, row.id),
      eq(deviceModelDocumentationTable.url, row.url),
      eq(deviceModelDocumentationTable.checkStatus, "checking"),
    ));
}

export async function syncDeviceDocumentationChecks(): Promise<void> {
  if (sweepRunning) return;
  sweepRunning = true;
  try {
    const [catalogRows, documentRows] = await Promise.all([
      db.select({
      id: deviceModelCatalogTable.id,
      url: deviceModelCatalogTable.documentationUrl,
      status: deviceModelCatalogTable.documentationCheckStatus,
      checkedAt: deviceModelCatalogTable.documentationCheckedAt,
      }).from(deviceModelCatalogTable)
        .where(isNotNull(deviceModelCatalogTable.documentationUrl))
        .orderBy(asc(deviceModelCatalogTable.documentationCheckedAt)),
      db.select({
        id: deviceModelDocumentationTable.id,
        catalogId: deviceModelDocumentationTable.catalogId,
        url: deviceModelDocumentationTable.url,
        status: deviceModelDocumentationTable.checkStatus,
        checkedAt: deviceModelDocumentationTable.checkedAt,
      }).from(deviceModelDocumentationTable)
        .orderBy(asc(deviceModelDocumentationTable.checkedAt)),
    ]);
    const catalogsWithSourceRows = new Set(documentRows.map((row) => row.catalogId));
    const rows: DocumentationRow[] = [
      ...catalogRows
        .filter((row) => row.url && !catalogsWithSourceRows.has(row.id))
        .map((row) => ({ ...row, url: row.url!, kind: "catalog" as const })),
      ...documentRows.map((row) => ({ ...row, kind: "source" as const })),
    ];

    const now = Date.now();
    const due = rows
      .filter((row) => !row.checkedAt || now - row.checkedAt.getTime() >= DOCUMENTATION_RECHECK_INTERVAL_MS)
      .sort((a, b) => (a.checkedAt?.getTime() ?? 0) - (b.checkedAt?.getTime() ?? 0))
      .slice(0, DOCUMENTATION_CHECK_BATCH_SIZE);

    for (const row of due) {
      if (!row.url) continue;
      const claimTime = new Date();
      if (!await claim(row, claimTime)) continue;

      const result = await checkDocumentationUrl(row.url);
      await saveResult(row, result.status, new Date(), result.message);
    }
  } finally {
    sweepRunning = false;
  }
}

export function startDeviceDocumentationCheckScheduler(): void {
  const timer = setInterval(() => {
    void syncDeviceDocumentationChecks().catch((error) =>
      logger.error({ error }, "device documentation link check sweep failed"),
    );
  }, DOCUMENTATION_CHECK_SWEEP_INTERVAL_MS);
  timer.unref();
  void syncDeviceDocumentationChecks().catch((error) =>
    logger.error({ error }, "device documentation link check sweep failed"),
  );
}
