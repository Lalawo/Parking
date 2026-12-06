import { and, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { cardPassCardsTable, cardProductsTable, cardsTable, db, ticketsTable } from "@workspace/db";
import { writeAudit, writeStockMoves } from "./audit";
import { documentCode, fingerprintOf, normalizeUid, reserveIds, type Executor } from "./common";
import { ensureCardMasterData } from "./master-seed";
import { syncPassCards } from "./pass-link";
import type { CardActor } from "./scope";
import { ensurePartnerWarehouse, ensurePlatformWarehouse, ensureSiteWarehouse } from "./warehouses";

/**
 * Data migration (docs/specs/11-the-va-quyen-ra-vao/08-chuyen-du-lieu.md). Idempotent:
 *  1. PR 1 stock (`card_pass_cards`) → `cards` (keeps legacy id in legacy_card_pass_card_id).
 *  2. Card numbers/RFID typed on monthly passes → `cards`, issued to the pass holder and linked through an entitlement.
 */
const LEGACY_STATUS: Record<string, string> = {
  in_stock: "IN_STOCK", allocated: "IN_STOCK", assigned: "IN_STOCK", locked: "SUSPENDED", lost: "LOST", damaged: "DAMAGED", retired: "DESTROYED",
};

async function productIdFor(ex: Executor, code: string) {
  const [product] = await ex.select({ id: cardProductsTable.id }).from(cardProductsTable).where(eq(cardProductsTable.productCode, code)).limit(1);
  if (product) return product.id;
  const [fallback] = await ex.select({ id: cardProductsTable.id }).from(cardProductsTable).limit(1);
  return fallback.id;
}

async function existingUids(ex: Executor, uids: string[]) {
  if (!uids.length) return new Set<string>();
  const rows = await ex.select({ fingerprint: cardsTable.uidFingerprint }).from(cardsTable).where(inArray(cardsTable.uidFingerprint, uids.map(fingerprintOf)));
  return new Set(rows.map((row) => row.fingerprint));
}

export async function migrationPreview() {
  await ensureCardMasterData();
  const legacy = await db.select().from(cardPassCardsTable).where(sql`not exists (select 1 from cards c where c.legacy_card_pass_card_id = ${cardPassCardsTable.id})`);
  const legacyKnown = await existingUids(db, legacy.map((row) => normalizeUid(row.rfid || row.cardNumber)));
  const passes = await db.select({ id: ticketsTable.id, cardNumber: ticketsTable.cardNumber, rfid: ticketsTable.rfid }).from(ticketsTable).where(and(
    eq(ticketsTable.ticketType, "monthly"), isNotNull(ticketsTable.membershipStatus), ne(ticketsTable.membershipStatus, "cancelled"),
    or(and(isNotNull(ticketsTable.cardNumber), ne(ticketsTable.cardNumber, "")), and(isNotNull(ticketsTable.rfid), ne(ticketsTable.rfid, ""))),
  ));
  const passKnown = await existingUids(db, passes.map((row) => normalizeUid(row.rfid || row.cardNumber)));
  return {
    legacyStockCards: legacy.length,
    legacyStockAlreadyInCards: legacy.filter((row) => legacyKnown.has(fingerprintOf(row.rfid || row.cardNumber))).length,
    passesWithCardNumber: passes.length,
    passesNotYetInCards: passes.filter((row) => !passKnown.has(fingerprintOf(row.rfid || row.cardNumber))).length,
  };
}

export async function runMigration(actor: CardActor) {
  await ensureCardMasterData();
  const report = { legacyMigrated: 0, legacySkipped: [] as string[], passCardsCreated: 0, passesLinked: 0, passErrors: [] as string[], lotIds: new Set<number>() };
  const defaultProduct = await productIdFor(db, "SP-RFID-CANHAN");
  // 1. PR 1 stock rows.
  const legacy = await db.select().from(cardPassCardsTable).where(sql`not exists (select 1 from cards c where c.legacy_card_pass_card_id = ${cardPassCardsTable.id})`);
  for (const row of legacy) {
    await db.transaction(async (tx) => {
      const uid = normalizeUid(row.rfid || row.cardNumber);
      if ((await existingUids(tx, [uid])).size) { report.legacySkipped.push(`${row.cardNumber}: UID đã có trong kho thẻ mới`); return; }
      const warehouse = row.lotId ? await ensureSiteWarehouse(tx, row.lotId) : row.partnerId ? await ensurePartnerWarehouse(tx, row.partnerId) : await ensurePlatformWarehouse(tx);
      const status = LEGACY_STATUS[row.status] ?? "IN_STOCK";
      const [id] = await reserveIds(tx, "cards");
      const serial = row.rfid && normalizeUid(row.cardNumber) !== uid ? normalizeUid(row.cardNumber) : null;
      const [serialTaken] = serial ? await tx.select({ id: cardsTable.id }).from(cardsTable).where(eq(cardsTable.cardSerial, serial)).limit(1) : [];
      const [card] = await tx.insert(cardsTable).values({
        id, cardCode: documentCode("card", id), cardUid: uid, uidFingerprint: fingerprintOf(uid), cardSerial: serialTaken ? null : serial,
        productId: defaultProduct, issuerPartnerId: row.partnerId, currentWarehouseId: warehouse.id, status,
        statusBeforeSuspend: status === "SUSPENDED" ? "IN_STOCK" : null, legacyCardPassCardId: row.id,
        notes: [row.notes, row.batchCode ? `Lô cũ ${row.batchCode}` : null, "Chuyển từ kho thẻ Card & Pass (PR 1)."].filter(Boolean).join(" · "),
        createdBy: actor.userId, updatedBy: actor.userId,
      }).returning();
      await writeStockMoves(tx, actor, [{ cardId: card.id, transactionType: "MIGRATION", toWarehouseId: warehouse.id, referenceType: "CARD_PASS_CARD", referenceId: row.id, note: `Trạng thái cũ: ${row.status}` }]);
      report.legacyMigrated += 1;
      if (row.lotId) report.lotIds.add(row.lotId);
    });
  }
  // 2. Monthly passes carrying a card number / RFID.
  const passes = await db.select().from(ticketsTable).where(and(
    eq(ticketsTable.ticketType, "monthly"), isNotNull(ticketsTable.membershipStatus), ne(ticketsTable.membershipStatus, "cancelled"),
    or(and(isNotNull(ticketsTable.cardNumber), ne(ticketsTable.cardNumber, "")), and(isNotNull(ticketsTable.rfid), ne(ticketsTable.rfid, ""))),
  ));
  for (const pass of passes) {
    try {
      await db.transaction(async (tx) => {
        const uid = normalizeUid(pass.rfid || pass.cardNumber);
        if (!(await existingUids(tx, [uid])).size) {
          const warehouse = await ensureSiteWarehouse(tx, pass.lotId);
          const productCode = pass.parkingUserType === "resident" ? "SP-RFID-CUDAN" : pass.parkingUserType === "employee" ? "SP-MIFARE-NHANVIEN" : "SP-RFID-CANHAN";
          const serial = pass.rfid && pass.cardNumber && normalizeUid(pass.cardNumber) !== uid ? normalizeUid(pass.cardNumber) : null;
          const [serialTaken] = serial ? await tx.select({ id: cardsTable.id }).from(cardsTable).where(eq(cardsTable.cardSerial, serial)).limit(1) : [];
          const [id] = await reserveIds(tx, "cards");
          const [card] = await tx.insert(cardsTable).values({
            id, cardCode: documentCode("card", id), cardUid: uid, uidFingerprint: fingerprintOf(uid), cardSerial: serialTaken ? null : serial,
            productId: await productIdFor(tx, productCode), issuerPartnerId: pass.partnerId, currentWarehouseId: warehouse.id, status: "IN_STOCK",
            notes: `Chuyển từ vé tháng ${pass.ticketNumber}.`, createdBy: actor.userId, updatedBy: actor.userId,
          }).returning();
          await writeStockMoves(tx, actor, [{ cardId: card.id, transactionType: "MIGRATION", toWarehouseId: warehouse.id, referenceType: "TICKET", referenceId: pass.id, referenceCode: pass.ticketNumber }]);
          report.passCardsCreated += 1;
        }
        // Only the chip UID is registered; drop the printed number from the pass link check when it matches the serial.
        const lots = await syncPassCards(tx, actor, { ...pass, cardNumber: pass.rfid ? null : pass.cardNumber });
        lots.forEach((lotId) => report.lotIds.add(lotId));
        report.passesLinked += 1;
      });
    } catch (error) {
      report.passErrors.push(`${pass.ticketNumber}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  await writeAudit(db, actor, {
    entityType: "migration", action: "RUN_MIGRATION",
    after: { legacyMigrated: report.legacyMigrated, legacySkipped: report.legacySkipped.length, passCardsCreated: report.passCardsCreated, passesLinked: report.passesLinked, passErrors: report.passErrors.length },
  });
  return { ...report, lotIds: [...report.lotIds] };
}

