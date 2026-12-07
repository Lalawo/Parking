import { and, eq, inArray, sql } from "drizzle-orm";
import {
  cardAssignmentsTable, cardDepositsTable, cardFeeTransactionsTable, cardIssuanceRequestsTable, cardIssuancesTable, cardProductsTable,
  cardWarehousesTable, cashierShiftsTable, parkingEntitlementsTable, type Card,
} from "@workspace/db";
import { changeCardStatus, writeAudit, writeStockMoves } from "./audit";
import {
  CARD_STATUS_LABELS, TARGET_TYPE_LABELS, documentCode, fail, money, moneyText, reserveIds, type Executor,
} from "./common";
import { createEntitlement, linkCardToEntitlement, writeEntitlementHistory, type EntitlementInput } from "./entitlements";
import { effectiveFee, effectiveRules, type FeeType } from "./policy";
import type { CardActor } from "./scope";
import { subjectColumns, type ResolvedSubject } from "./subjects";
import { ensureSiteWarehouse } from "./warehouses";

export type PaymentMethod = "cash" | "transfer" | "card" | "qr" | "waived" | "deposit";

/** Card fees/deposits ledger (TQ-81). Cash collected by an operator with an open shift is tied to that shift. */
export async function recordCardMoney(ex: Executor, actor: CardActor | null, input: {
  lotId: number; partnerId: number; cardId: number | null; feeType: string; amount: number; paymentMethod: PaymentMethod;
  issuanceId?: number | null; replacementId?: number | null; returnId?: number | null; payerName?: string | null; notes?: string | null;
}) {
  const [id] = await reserveIds(ex, "card_fee_transactions");
  let cashierShiftId: number | null = null;
  if (input.paymentMethod === "cash" && actor) {
    const [shift] = await ex.select({ id: cashierShiftsTable.id }).from(cashierShiftsTable).where(and(
      eq(cashierShiftsTable.operatorUserId, actor.userId), eq(cashierShiftsTable.lotId, input.lotId), eq(cashierShiftsTable.status, "open"),
    )).limit(1);
    cashierShiftId = shift?.id ?? null;
  }
  const [row] = await ex.insert(cardFeeTransactionsTable).values({
    id, transactionCode: documentCode("fee", id), cardId: input.cardId, issuanceId: input.issuanceId ?? null,
    replacementId: input.replacementId ?? null, returnId: input.returnId ?? null, lotId: input.lotId, partnerId: input.partnerId,
    feeType: input.feeType, amount: moneyText(input.amount), paymentMethod: input.paymentMethod, status: "PAID",
    cashierShiftId, payerName: input.payerName ?? null, collectedBy: actor?.userId ?? null, notes: input.notes ?? null,
  }).returning();
  return row;
}

export type IssueParams = {
  lot: { id: number; partnerId: number; name: string };
  card: Card;
  subject: ResolvedSubject;
  issueType: "NEW" | "ADDITIONAL" | "REPLACEMENT";
  requestId?: number | null;
  assignment: { assignmentType?: "PRIMARY" | "SECONDARY" | "TEMPORARY"; validFrom?: Date; validTo?: Date | null; zone?: string | null; notes?: string | null };
  entitlement?: { mode: "NONE" } | { mode: "NEW"; data: EntitlementInput } | { mode: "EXISTING"; entitlementId: number } | { mode: "PASS"; ticketId: number };
  payment?: { feeAmount?: number | null; depositAmount?: number | null; paymentMethod?: PaymentMethod; payerName?: string | null; feeType?: FeeType };
  notes?: string | null;
  /** Replacement: the old card's deposit moves over instead of a new one being collected. */
  skipDeposit?: boolean;
  /** Replacement keeps the holder's slot, so the per-holder limit is not re-checked. */
  skipHolderLimit?: boolean;
  referenceCode?: string | null;
};

/**
 * One issuance (TQ-31), inside the caller's transaction: issuance → assignment → entitlement link → fees/deposit → card ACTIVE.
 * The card must be IN_STOCK in the issuing site's warehouse (TQ-30).
 */
export async function issueCard(ex: Executor, actor: CardActor, params: IssueParams) {
  const { lot, card, subject } = params;
  const siteWarehouse = await ensureSiteWarehouse(ex, lot.id);
  if (card.status !== "IN_STOCK") {
    fail(409, `Thẻ ${card.cardCode} đang "${CARD_STATUS_LABELS[card.status] ?? card.status}", chỉ cấp được thẻ đang trong kho.`, "CARD_NOT_IN_STOCK");
  }
  if (card.currentWarehouseId !== siteWarehouse.id) {
    const [warehouse] = await ex.select({ name: cardWarehousesTable.name }).from(cardWarehousesTable).where(eq(cardWarehousesTable.id, card.currentWarehouseId)).limit(1);
    fail(409, `Thẻ ${card.cardCode} đang thuộc "${warehouse?.name ?? "kho khác"}", chưa được phân bổ về kho của bãi ${lot.name}.`, "CARD_OTHER_WAREHOUSE");
  }
  const [product] = await ex.select({ cardTypeId: cardProductsTable.cardTypeId }).from(cardProductsTable).where(eq(cardProductsTable.id, card.productId)).limit(1);
  const rules = await effectiveRules(ex, { lotId: lot.id, partnerId: lot.partnerId, cardTypeId: product?.cardTypeId ?? null });
  if (rules.ALLOWED_TARGET_TYPES && !rules.ALLOWED_TARGET_TYPES.includes(subject.targetType)) {
    fail(409, `Chính sách không cho cấp loại thẻ này cho "${TARGET_TYPE_LABELS[subject.targetType]}".`, "TARGET_NOT_ALLOWED");
  }
  const assignmentType = params.assignment.assignmentType ?? "PRIMARY";
  if (!params.skipHolderLimit && assignmentType === "PRIMARY") {
    const subjectFilter = subject.customerId ? eq(cardAssignmentsTable.customerId, subject.customerId)
      : subject.vehicleId ? eq(cardAssignmentsTable.vehicleId, subject.vehicleId)
        : subject.organizationId ? eq(cardAssignmentsTable.organizationId, subject.organizationId)
          : eq(cardAssignmentsTable.staffId, subject.staffId!);
    const [{ total }] = await ex.select({ total: sql<number>`count(*)::int` }).from(cardAssignmentsTable).where(and(
      subjectFilter, eq(cardAssignmentsTable.assignmentType, "PRIMARY"), inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"]),
    ));
    if (Number(total) >= rules.MAX_CARDS_PER_HOLDER) {
      fail(409, `Chủ thể đã có ${total} thẻ đang dùng, tối đa ${rules.MAX_CARDS_PER_HOLDER} theo chính sách.`, "MAX_CARDS_PER_HOLDER");
    }
  }
  const feeType: FeeType = params.payment?.feeType ?? (params.issueType === "REPLACEMENT" ? "REPLACEMENT_FEE" : "ISSUE_FEE");
  const configuredFee = await effectiveFee(ex, { lotId: lot.id, partnerId: lot.partnerId, cardTypeId: product?.cardTypeId, feeType });
  const configuredDeposit = params.skipDeposit ? null : await effectiveFee(ex, { lotId: lot.id, partnerId: lot.partnerId, cardTypeId: product?.cardTypeId, feeType: "DEPOSIT" });
  const paymentMethod = params.payment?.paymentMethod ?? "cash";
  const feeAmount = paymentMethod === "waived" ? 0 : money(params.payment?.feeAmount ?? configuredFee?.amount ?? 0);
  const depositAmount = params.skipDeposit ? 0 : money(params.payment?.depositAmount ?? configuredDeposit?.amount ?? 0);
  if (feeAmount < 0 || depositAmount < 0) fail(400, "Số tiền không được âm.", "AMOUNT_INVALID");
  if (rules.REQUIRE_DEPOSIT && !params.skipDeposit && depositAmount <= 0) fail(409, "Chính sách yêu cầu thu tiền cọc khi cấp thẻ.", "DEPOSIT_REQUIRED");

  const [issuanceId] = await reserveIds(ex, "card_issuances");
  const issuanceCode = documentCode("issuance", issuanceId);
  const now = new Date();
  const validFrom = params.assignment.validFrom ?? now;
  const validTo = params.assignment.validTo ?? null;
  if (validTo && validTo <= validFrom) fail(400, "Ngày kết thúc lần gán phải sau ngày bắt đầu.", "DATES_INVALID");
  const [issuance] = await ex.insert(cardIssuancesTable).values({
    id: issuanceId, issuanceCode, requestId: params.requestId ?? null, cardId: card.id, lotId: lot.id, partnerId: lot.partnerId,
    issueType: params.issueType, issuerUserId: actor.userId, ...subjectColumns(subject),
    feeAmount: moneyText(feeAmount), depositAmount: moneyText(depositAmount), notes: params.notes ?? null,
  }).returning();
  const [assignment] = await ex.insert(cardAssignmentsTable).values({
    cardId: card.id, issuanceId: issuance.id, ...subjectColumns(subject),
    employerOrganizationId: subject.employerOrganizationId, apartmentCode: subject.apartmentCode, employeeCode: subject.employeeCode,
    lotId: lot.id, zone: params.assignment.zone ?? null, assignmentType, validFrom, validTo,
    status: validFrom > now ? "PENDING" : "ACTIVE", assignedBy: actor.userId, notes: params.assignment.notes ?? null,
  }).returning();

  let entitlement = null as typeof parkingEntitlementsTable.$inferSelect | null;
  const mode = params.entitlement?.mode ?? "NONE";
  if (params.entitlement?.mode === "NEW") {
    ({ entitlement } = await createEntitlement(ex, actor, { lot, subject, data: params.entitlement.data, cardIds: [card.id] }));
  } else if (params.entitlement?.mode === "PASS") {
    ({ entitlement } = await createEntitlement(ex, actor, { lot, subject, data: { entitlementType: "MONTHLY_PASS", ticketId: params.entitlement.ticketId }, cardIds: [card.id] }));
  } else if (params.entitlement?.mode === "EXISTING") {
    const [existing] = await ex.select().from(parkingEntitlementsTable).where(eq(parkingEntitlementsTable.id, params.entitlement.entitlementId)).limit(1);
    if (!existing) fail(404, "Không tìm thấy quyền gửi xe.", "ENTITLEMENT_NOT_FOUND");
    if (!actor.isSuper && !actor.lotIds.includes(existing.lotId)) fail(403, "Quyền gửi xe thuộc bãi ngoài phạm vi.", "SCOPE_DENIED");
    if (["REVOKED", "EXPIRED"].includes(existing.status)) fail(409, "Quyền gửi xe đã hết hiệu lực.", "ENTITLEMENT_INACTIVE");
    await linkCardToEntitlement(ex, actor, existing.id, card.id);
    await writeEntitlementHistory(ex, actor, existing.id, "CARD_LINKED", { details: { cardId: card.id, issuanceCode } });
    entitlement = existing;
  }

  const feeTransactions = [];
  if (feeAmount > 0) {
    feeTransactions.push(await recordCardMoney(ex, actor, {
      lotId: lot.id, partnerId: lot.partnerId, cardId: card.id, issuanceId: issuance.id, feeType, amount: feeAmount,
      paymentMethod, payerName: params.payment?.payerName ?? subject.holderName, notes: `${issuanceCode}`,
    }));
  }
  let deposit = null;
  if (depositAmount > 0) {
    const collect = await recordCardMoney(ex, actor, {
      lotId: lot.id, partnerId: lot.partnerId, cardId: card.id, issuanceId: issuance.id, feeType: "DEPOSIT_COLLECT", amount: depositAmount,
      paymentMethod: paymentMethod === "waived" ? "cash" : paymentMethod, payerName: params.payment?.payerName ?? subject.holderName, notes: `Cọc thẻ ${card.cardCode}`,
    });
    feeTransactions.push(collect);
    [deposit] = await ex.insert(cardDepositsTable).values({
      cardId: card.id, issuanceId: issuance.id, lotId: lot.id, amount: moneyText(depositAmount), collectTransactionId: collect.id,
    }).returning();
  }
  [issuance.assignmentId, issuance.entitlementId] = [assignment.id, entitlement?.id ?? null];
  await ex.update(cardIssuancesTable).set({ assignmentId: assignment.id, entitlementId: entitlement?.id ?? null }).where(eq(cardIssuancesTable.id, issuance.id));
  const updatedCard = await changeCardStatus(ex, actor, card, "ACTIVE", {
    reason: params.issueType === "REPLACEMENT" ? `Cấp thay thế (${params.referenceCode ?? issuanceCode})` : `Cấp thẻ ${issuanceCode}`,
    referenceType: "ISSUANCE", referenceCode: issuanceCode,
    set: { issuedAt: now, activatedAt: now, statusBeforeSuspend: null },
  });
  await writeStockMoves(ex, actor, [{ cardId: card.id, transactionType: "ISSUE", fromWarehouseId: siteWarehouse.id, referenceType: "ISSUANCE", referenceId: issuance.id, referenceCode: issuanceCode }]);
  if (params.requestId) {
    await ex.update(cardIssuanceRequestsTable).set({
      fulfilledQuantity: sql`${cardIssuanceRequestsTable.fulfilledQuantity} + 1`,
      status: sql`case when ${cardIssuanceRequestsTable.fulfilledQuantity} + 1 >= ${cardIssuanceRequestsTable.quantity} then 'FULFILLED' else ${cardIssuanceRequestsTable.status} end`,
      fulfilledAt: sql`case when ${cardIssuanceRequestsTable.fulfilledQuantity} + 1 >= ${cardIssuanceRequestsTable.quantity} then now() else ${cardIssuanceRequestsTable.fulfilledAt} end`,
      updatedAt: now,
    }).where(eq(cardIssuanceRequestsTable.id, params.requestId));
  }
  await writeAudit(ex, actor, {
    entityType: "card_issuance", entityId: issuance.id, cardId: card.id, lotId: lot.id, action: params.issueType === "REPLACEMENT" ? "ISSUE_REPLACEMENT" : "ISSUE",
    after: {
      issuanceCode, targetType: subject.targetType, holder: subject.holderName, assignmentId: assignment.id, entitlementId: entitlement?.id ?? null,
      entitlementMode: mode, feeAmount, depositAmount, paymentMethod, createdMasterData: subject.created,
    },
    requestRef: params.referenceCode ?? issuanceCode,
  });
  return { issuance, assignment, entitlement, feeTransactions, deposit, card: updatedCard };
}
