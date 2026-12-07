import { Router } from "express";
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  cardIssuanceApprovalsTable, cardIssuanceRequestsTable, cardIssuancesTable, cardTypesTable, cardsTable, customersTable, db,
  organizationsTable, parkingLotsTable, staffTable, ticketsTable, usersTable, vehiclesTable, CARD_TARGET_TYPES, ENTITLEMENT_TYPES,
} from "@workspace/db";
import { writeAudit } from "../../lib/cards/audit";
import {
  TARGET_TYPE_LABELS, compactPlate, documentCode, fail, fingerprintOf, handle, isIsoDate, maskUid, normalizeUid, pageParams,
  positiveInt, requireReason, reserveIds, text, vnDate, vnDayEnd, vnDayStart,
} from "../../lib/cards/common";
import { entitlementInputSchema, entitlementLotIds } from "../../lib/cards/entitlements";
import { issueCard } from "../../lib/cards/issuance";
import { effectiveRules } from "../../lib/cards/policy";
import { actorOf, assertLotManageable, assertLotVisible, cardScope, loadLot, requireAdmin, type CardActor } from "../../lib/cards/scope";
import { holderNames, resolveSubject, subjectInputSchema, type SubjectInput } from "../../lib/cards/subjects";
import { scheduleSiteSync } from "../../lib/cards/sync";

const router = Router();
const REQUEST_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Nháp", SUBMITTED: "Chờ duyệt", APPROVED: "Đã duyệt, chờ cấp", REJECTED: "Từ chối", FULFILLED: "Đã cấp đủ", CANCELLED: "Đã hủy",
};
const DECISION_LABELS: Record<string, string> = { APPROVED: "Duyệt", REJECTED: "Từ chối", RETURNED: "Trả lại bổ sung", CANCELLED: "Hủy" };
const APPROVER_ROLE_LABELS: Record<string, string> = { super_admin: "Super Admin", partner_admin: "Đối tác", lot_admin: "Site Admin" };
const SOURCE_LABELS: Record<string, string> = { PORTAL_STAFF: "Nhân viên bãi", CUSTOMER_PORTAL: "Cổng khách hàng", BUSINESS_PORTAL: "Cổng doanh nghiệp", MIGRATION: "Chuyển dữ liệu" };

const lotScopeSql = (actor: CardActor, column: unknown): SQL => actor.isSuper ? sql`true`
  : actor.lotIds.length ? sql`${column} in (${sql.join(actor.lotIds.map((id) => sql`${id}`), sql`, `)})` : sql`false`;

// ───────────── Subject search for the dynamic issuance form (TQ-34) ─────────────

router.get("/subjects/search", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const type = String(req.query.type ?? "CUSTOMER");
  const q = text(req.query.q, 80) ?? "";
  const lotId = positiveInt(req.query.lotId);
  if (lotId) assertLotVisible(actor, lotId);
  if (q.length < 2 && type !== "STAFF") return { items: [] };
  const like = `%${q}%`;
  if (["CUSTOMER", "RESIDENT", "EMPLOYEE", "VISITOR"].includes(type)) {
    const rows = await db.select({ id: customersTable.id, name: customersTable.name, phone: customersTable.phone, email: customersTable.email, kind: customersTable.customerKind })
      .from(customersTable).where(or(ilike(customersTable.name, like), ilike(customersTable.phone, like), ilike(customersTable.email, like))).limit(15);
    return { items: rows.map((row) => ({ id: row.id, label: row.name ?? `Khách hàng #${row.id}`, detail: [row.phone, row.email].filter(Boolean).join(" · "), kind: row.kind })) };
  }
  if (type === "VEHICLE") {
    const compact = compactPlate(q);
    const rows = await db.select({ id: vehiclesTable.id, plateNumber: vehiclesTable.plateNumber, vehicleType: vehiclesTable.vehicleType, ownerName: vehiclesTable.ownerName, isBlacklisted: vehiclesTable.isBlacklisted })
      .from(vehiclesTable).where(sql`regexp_replace(upper(${vehiclesTable.plateNumber}), '[^0-9A-Z]', '', 'g') like ${`%${compact}%`}`).limit(15);
    return { items: rows.map((row) => ({ id: row.id, label: row.plateNumber, detail: [row.vehicleType, row.ownerName, row.isBlacklisted ? "ĐANG BỊ CẤM" : null].filter(Boolean).join(" · "), blocked: row.isBlacklisted })) };
  }
  if (type === "BUSINESS") {
    const rows = await db.select({ id: organizationsTable.id, name: organizationsTable.organizationName, code: organizationsTable.organizationCode, taxCode: organizationsTable.taxCode, status: organizationsTable.status })
      .from(organizationsTable).where(or(ilike(organizationsTable.organizationName, like), ilike(organizationsTable.organizationCode, like), ilike(organizationsTable.taxCode, like))).limit(15);
    return { items: rows.map((row) => ({ id: row.id, label: row.name, detail: [row.code, row.taxCode ? `MST ${row.taxCode}` : null, row.status !== "active" ? row.status : null].filter(Boolean).join(" · ") })) };
  }
  if (type === "STAFF") {
    const scope = actor.isSuper ? sql`true` : actor.role === "partner_admin" ? eq(staffTable.partnerId, actor.partnerId ?? 0) : lotScopeSql(actor, staffTable.lotId);
    const rows = await db.select({ id: staffTable.id, name: staffTable.name, employeeId: staffTable.employeeId, role: staffTable.role, lotId: staffTable.lotId })
      .from(staffTable).where(and(scope, eq(staffTable.status, "active"), q ? or(ilike(staffTable.name, like), ilike(staffTable.employeeId, like)) : sql`true`, lotId ? eq(staffTable.lotId, lotId) : sql`true`)).limit(20);
    return { items: rows.map((row) => ({ id: row.id, label: `${row.name} (${row.employeeId})`, detail: row.role })) };
  }
  if (type === "PASS") {
    const compact = compactPlate(q);
    const rows = await db.select({ id: ticketsTable.id, ticketNumber: ticketsTable.ticketNumber, plateNumber: ticketsTable.plateNumber, ownerName: ticketsTable.ownerName,
      startsAt: ticketsTable.startsAt, expiresAt: ticketsTable.expiresAt, membershipStatus: ticketsTable.membershipStatus, cardNumber: ticketsTable.cardNumber, customerId: ticketsTable.customerId })
      .from(ticketsTable).where(and(
        eq(ticketsTable.ticketType, "monthly"), lotId ? eq(ticketsTable.lotId, lotId) : lotScopeSql(actor, ticketsTable.lotId),
        or(ilike(ticketsTable.ticketNumber, like), ilike(ticketsTable.ownerName, like), sql`regexp_replace(upper(${ticketsTable.plateNumber}), '[^0-9A-Z]', '', 'g') like ${`%${compact}%`}`),
      )).orderBy(desc(ticketsTable.createdAt)).limit(15);
    return {
      items: rows.map((row) => ({
        id: row.id, label: `${row.ticketNumber} · ${row.plateNumber}`, customerId: row.customerId, plateNumber: row.plateNumber, ownerName: row.ownerName,
        detail: [row.ownerName, row.startsAt && row.expiresAt ? `${row.startsAt.split("-").reverse().join("/")}–${row.expiresAt.split("-").reverse().join("/")}` : null, row.membershipStatus, row.cardNumber ? `đang ghi thẻ ${row.cardNumber}` : null].filter(Boolean).join(" · "),
      })),
    };
  }
  fail(400, "Loại tìm kiếm không hợp lệ.");
}));

// ───────────── Issuance requests (TQ-32) ─────────────

const requestBody = z.object({
  lotId: z.number().int().positive(),
  requestType: z.enum(["NEW", "ADDITIONAL", "REPLACEMENT"]).default("NEW"),
  subject: subjectInputSchema,
  cardTypeId: z.number().int().positive().optional(),
  productId: z.number().int().positive().optional(),
  quantity: z.number().int().min(1).max(500).default(1),
  entitlementType: z.enum(ENTITLEMENT_TYPES).optional(),
  ticketId: z.number().int().positive().optional(),
  validFrom: z.string().refine(isIsoDate).optional(),
  validTo: z.string().refine(isIsoDate).optional(),
  proposedFee: z.number().min(0).max(100_000_000).optional(),
  proposedDeposit: z.number().min(0).max(100_000_000).optional(),
  replacesCardId: z.number().int().positive().optional(),
  notes: z.string().trim().max(1000).optional(),
  submit: z.boolean().default(true),
});

export async function createIssuanceRequest(actor: CardActor, input: z.infer<typeof requestBody>, source: "PORTAL_STAFF" | "CUSTOMER_PORTAL" | "BUSINESS_PORTAL") {
  const lot = await loadLot(db, input.lotId);
  if (lot.status !== "active") fail(409, "Bãi xe chưa hoạt động.", "LOT_INACTIVE");
  return db.transaction(async (tx) => {
    const [id] = await reserveIds(tx, "card_issuance_requests");
    const subject = input.subject;
    const [row] = await tx.insert(cardIssuanceRequestsTable).values({
      id, requestCode: documentCode("request", id), requestType: input.requestType,
      requesterType: source === "PORTAL_STAFF" ? (actor.role === "partner_admin" ? "PARTNER" : actor.isSuper ? "PLATFORM" : "SITE") : source === "CUSTOMER_PORTAL" ? "CUSTOMER" : "BUSINESS",
      requesterUserId: actor.userId, source, lotId: lot.id, partnerId: lot.partnerId, targetType: subject.targetType,
      customerId: subject.customerId ?? null, vehicleId: subject.vehicleId ?? null, organizationId: subject.organizationId ?? subject.employerOrganizationId ?? null, staffId: subject.staffId ?? null,
      holderName: subject.holderName ?? null, holderPhone: subject.holderPhone ?? null, plateNumber: subject.plateNumber ?? null, vehicleType: subject.vehicleType ?? null,
      apartmentCode: subject.apartmentCode ?? null, employeeCode: subject.employeeCode ?? null, cardTypeId: input.cardTypeId ?? null, productId: input.productId ?? null,
      quantity: input.quantity, entitlementType: input.entitlementType ?? null, ticketId: input.ticketId ?? null, validFrom: input.validFrom ?? null, validTo: input.validTo ?? null,
      proposedFee: input.proposedFee?.toFixed(2) ?? null, proposedDeposit: input.proposedDeposit?.toFixed(2) ?? null, replacesCardId: input.replacesCardId ?? null,
      status: input.submit ? "SUBMITTED" : "DRAFT", notes: input.notes ?? null,
    }).returning();
    await writeAudit(tx, actor, { entityType: "card_issuance_request", entityId: row.id, lotId: lot.id, action: "CREATE", after: row, requestRef: row.requestCode, source: source === "PORTAL_STAFF" ? "PORTAL" : source });
    return row;
  });
}

router.get("/requests", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  const conditions: SQL[] = [lotScopeSql(actor, cardIssuanceRequestsTable.lotId)];
  const status = typeof req.query.status === "string" ? req.query.status : "";
  if (status === "OPEN") conditions.push(inArray(cardIssuanceRequestsTable.status, ["DRAFT", "SUBMITTED", "APPROVED"]));
  else if (REQUEST_STATUS_LABELS[status]) conditions.push(eq(cardIssuanceRequestsTable.status, status));
  const lotId = positiveInt(req.query.lotId);
  if (lotId) conditions.push(eq(cardIssuanceRequestsTable.lotId, lotId));
  if (typeof req.query.source === "string" && SOURCE_LABELS[req.query.source]) conditions.push(eq(cardIssuanceRequestsTable.source, req.query.source));
  const q = text(req.query.q, 80);
  if (q) conditions.push(or(ilike(cardIssuanceRequestsTable.requestCode, `%${q}%`), ilike(cardIssuanceRequestsTable.holderName, `%${q}%`), ilike(cardIssuanceRequestsTable.plateNumber, `%${q}%`))!);
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardIssuanceRequestsTable).where(where);
  const rows = await db.select({ request: cardIssuanceRequestsTable, lotName: parkingLotsTable.name, cardTypeName: cardTypesTable.name })
    .from(cardIssuanceRequestsTable).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardIssuanceRequestsTable.lotId))
    .leftJoin(cardTypesTable, eq(cardTypesTable.id, cardIssuanceRequestsTable.cardTypeId))
    .where(where).orderBy(desc(cardIssuanceRequestsTable.id)).limit(pageSize).offset(offset);
  const names = await holderNames(db, rows.map((row) => ({ ...row.request, organizationId: row.request.targetType === "BUSINESS" ? row.request.organizationId : null })));
  const approverRules = new Map<number, boolean>();
  for (const row of rows) {
    if (!approverRules.has(row.request.lotId)) approverRules.set(row.request.lotId, (await effectiveRules(db, { lotId: row.request.lotId, partnerId: row.request.partnerId })).REQUIRE_ISSUANCE_APPROVAL);
  }
  return {
    items: rows.map((row) => {
      const needsHigherApproval = approverRules.get(row.request.lotId) ?? false;
      return {
        ...row.request, lotName: row.lotName, cardTypeName: row.cardTypeName, statusLabel: REQUEST_STATUS_LABELS[row.request.status],
        sourceLabel: SOURCE_LABELS[row.request.source], targetTypeLabel: TARGET_TYPE_LABELS[row.request.targetType],
        holderDisplay: row.request.holderName ?? (row.request.customerId || row.request.vehicleId || row.request.organizationId || row.request.staffId ? names({ ...row.request, organizationId: row.request.targetType === "BUSINESS" ? row.request.organizationId : null }).name : "—"),
        needsHigherApproval,
        canApprove: row.request.status === "SUBMITTED" && (actor.isSuper || actor.role === "partner_admin" || (!needsHigherApproval && actor.role === "lot_admin")),
        canIssue: ["APPROVED", ...(needsHigherApproval ? [] : ["SUBMITTED"])].includes(row.request.status) && row.request.fulfilledQuantity < row.request.quantity,
      };
    }),
    total: Number(total), page, pageSize, statusLabels: REQUEST_STATUS_LABELS,
  };
}));

router.post("/requests", handle(async (req, res) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const parsed = requestBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  assertLotManageable(actor, parsed.data.lotId);
  res.status(201);
  return createIssuanceRequest(actor, parsed.data, "PORTAL_STAFF");
}));

async function decideRequest(actor: CardActor, id: number, decision: "APPROVED" | "REJECTED" | "CANCELLED", note: string | null) {
  return db.transaction(async (tx) => {
    const [request] = await tx.select().from(cardIssuanceRequestsTable).where(eq(cardIssuanceRequestsTable.id, id)).for("update");
    if (!request) fail(404, "Không tìm thấy yêu cầu cấp thẻ.");
    assertLotManageable(actor, request.lotId);
    if (decision === "CANCELLED") {
      if (!["DRAFT", "SUBMITTED", "APPROVED"].includes(request.status)) fail(409, "Yêu cầu đã kết thúc.", "REQUEST_STATE");
    } else if (request.status !== "SUBMITTED") fail(409, "Chỉ duyệt/từ chối yêu cầu đang chờ duyệt.", "REQUEST_STATE");
    if (decision === "APPROVED") {
      const rules = await effectiveRules(tx, { lotId: request.lotId, partnerId: request.partnerId });
      if (rules.REQUIRE_ISSUANCE_APPROVAL && actor.role === "lot_admin") fail(403, "Chính sách yêu cầu Đối tác hoặc Super Admin duyệt.", "APPROVER_REQUIRED");
    }
    const [row] = await tx.update(cardIssuanceRequestsTable).set({ status: decision, decisionNote: note, decidedBy: actor.userId, decidedAt: new Date(), updatedAt: new Date() })
      .where(eq(cardIssuanceRequestsTable.id, id)).returning();
    await tx.insert(cardIssuanceApprovalsTable).values({ requestId: id, approverId: actor.userId, approverRole: actor.role, decision, note });
    await writeAudit(tx, actor, { entityType: "card_issuance_request", entityId: id, lotId: request.lotId, action: decision, reason: note, before: { status: request.status }, after: { status: decision }, requestRef: request.requestCode });
    return row;
  });
}

/** Issuance Approvals: every approve, reject or cancel decision taken on an issuance request, newest first. */
router.get("/approvals", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  const conditions: SQL[] = [lotScopeSql(actor, cardIssuanceRequestsTable.lotId)];
  const decision = typeof req.query.decision === "string" ? req.query.decision : "";
  if (DECISION_LABELS[decision]) conditions.push(eq(cardIssuanceApprovalsTable.decision, decision));
  const lotId = positiveInt(req.query.lotId);
  if (lotId) conditions.push(eq(cardIssuanceRequestsTable.lotId, lotId));
  const q = text(req.query.q, 80);
  if (q) conditions.push(or(ilike(cardIssuanceRequestsTable.requestCode, `%${q}%`), ilike(cardIssuanceRequestsTable.holderName, `%${q}%`), ilike(cardIssuanceRequestsTable.plateNumber, `%${q}%`))!);
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardIssuanceApprovalsTable)
    .innerJoin(cardIssuanceRequestsTable, eq(cardIssuanceRequestsTable.id, cardIssuanceApprovalsTable.requestId)).where(where);
  const rows = await db.select({ approval: cardIssuanceApprovalsTable, request: cardIssuanceRequestsTable, lotName: parkingLotsTable.name, approverName: usersTable.name })
    .from(cardIssuanceApprovalsTable)
    .innerJoin(cardIssuanceRequestsTable, eq(cardIssuanceRequestsTable.id, cardIssuanceApprovalsTable.requestId))
    .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardIssuanceRequestsTable.lotId))
    .leftJoin(usersTable, eq(usersTable.id, cardIssuanceApprovalsTable.approverId))
    .where(where).orderBy(desc(cardIssuanceApprovalsTable.id)).limit(pageSize).offset(offset);
  const names = await holderNames(db, rows.map((row) => ({ ...row.request, organizationId: row.request.targetType === "BUSINESS" ? row.request.organizationId : null })));
  return {
    items: rows.map(({ approval, request, lotName, approverName }) => ({
      id: approval.id, requestId: request.id, requestCode: request.requestCode, requestType: request.requestType, quantity: request.quantity,
      lotName, targetTypeLabel: TARGET_TYPE_LABELS[request.targetType],
      holderDisplay: request.holderName ?? names({ ...request, organizationId: request.targetType === "BUSINESS" ? request.organizationId : null }).name,
      decision: approval.decision, decisionLabel: DECISION_LABELS[approval.decision] ?? approval.decision, note: approval.note,
      approverName: approverName ?? "Hệ thống", approverRoleLabel: approval.approverRole ? APPROVER_ROLE_LABELS[approval.approverRole] ?? approval.approverRole : null,
      decidedAt: approval.decidedAt, requestStatus: request.status, requestStatusLabel: REQUEST_STATUS_LABELS[request.status],
    })),
    total: Number(total), page, pageSize, decisionLabels: DECISION_LABELS,
  };
}));

/** A draft saved through the API (`submit: false`) goes to the approval queue (05-trang-thai.md §3). */
router.post("/requests/:id/submit", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã yêu cầu không hợp lệ.");
  return db.transaction(async (tx) => {
    const [request] = await tx.select().from(cardIssuanceRequestsTable).where(eq(cardIssuanceRequestsTable.id, id)).for("update");
    if (!request) fail(404, "Không tìm thấy yêu cầu cấp thẻ.");
    assertLotManageable(actor, request.lotId);
    if (request.status !== "DRAFT") fail(409, "Chỉ gửi được yêu cầu nháp.", "REQUEST_STATE");
    const [row] = await tx.update(cardIssuanceRequestsTable).set({ status: "SUBMITTED", updatedAt: new Date() }).where(eq(cardIssuanceRequestsTable.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "card_issuance_request", entityId: id, lotId: request.lotId, action: "SUBMIT", before: { status: request.status }, after: { status: row.status }, requestRef: request.requestCode });
    return row;
  });
}));
router.post("/requests/:id/approve", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã yêu cầu không hợp lệ.");
  return decideRequest(actor, id, "APPROVED", text(req.body?.note));
}));
router.post("/requests/:id/reject", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã yêu cầu không hợp lệ.");
  return decideRequest(actor, id, "REJECTED", requireReason(req.body?.reason ?? req.body?.note));
}));
router.post("/requests/:id/cancel", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã yêu cầu không hợp lệ.");
  return decideRequest(actor, id, "CANCELLED", requireReason(req.body?.reason ?? req.body?.note));
}));

// ───────────── Issuance (TQ-30/31/33/34) ─────────────

const dateString = z.string().refine(isIsoDate, "Ngày dạng YYYY-MM-DD");
export const issueBody = z.object({
  lotId: z.number().int().positive(),
  requestId: z.number().int().positive().optional(),
  cardId: z.number().int().positive().optional(),
  cardUid: z.string().trim().max(64).optional(),
  issueType: z.enum(["NEW", "ADDITIONAL"]).default("NEW"),
  subject: subjectInputSchema.optional(),
  assignment: z.object({
    assignmentType: z.enum(["PRIMARY", "SECONDARY", "TEMPORARY"]).default("PRIMARY"),
    validFrom: dateString.optional(), validTo: dateString.optional(), zone: z.string().trim().max(60).optional(), notes: z.string().trim().max(500).optional(),
  }).default({ assignmentType: "PRIMARY" }),
  entitlement: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("NONE") }),
    z.object({ mode: z.literal("NEW"), data: entitlementInputSchema }),
    z.object({ mode: z.literal("EXISTING"), entitlementId: z.number().int().positive() }),
    z.object({ mode: z.literal("PASS"), ticketId: z.number().int().positive() }),
  ]).default({ mode: "NONE" }),
  payment: z.object({
    feeAmount: z.number().min(0).max(100_000_000).optional(), depositAmount: z.number().min(0).max(100_000_000).optional(),
    paymentMethod: z.enum(["cash", "transfer", "card", "qr", "waived"]).default("cash"), payerName: z.string().trim().max(160).optional(),
  }).default({ paymentMethod: "cash" }),
  notes: z.string().trim().max(500).optional(),
});

export function assignmentWindow(input: { validFrom?: string; validTo?: string }) {
  const today = vnDate();
  const validFrom = !input.validFrom || input.validFrom <= today ? new Date() : vnDayStart(input.validFrom);
  const validTo = input.validTo ? vnDayEnd(input.validTo) : null;
  return { validFrom, validTo };
}

export async function lockCardForIssue(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], actor: CardActor, input: { cardId?: number; cardUid?: string }) {
  if (!input.cardId && !input.cardUid) fail(400, "Chọn hoặc quét thẻ cần cấp.", "CARD_REQUIRED");
  const value = input.cardUid ? normalizeUid(input.cardUid) : "";
  const [card] = await tx.select().from(cardsTable).where(and(
    input.cardId ? eq(cardsTable.id, input.cardId) : or(eq(cardsTable.uidFingerprint, fingerprintOf(value)), eq(cardsTable.cardSerial, value), eq(cardsTable.cardCode, value)),
    cardScope(actor),
  )).for("update");
  if (!card) fail(404, "Không tìm thấy thẻ trong kho thuộc phạm vi của bạn. Kiểm tra mã thẻ hoặc phân bổ thẻ về bãi trước.", "CARD_NOT_FOUND");
  return card;
}

function subjectFromRequest(request: typeof cardIssuanceRequestsTable.$inferSelect): SubjectInput {
  return {
    targetType: request.targetType as SubjectInput["targetType"],
    customerId: request.customerId ?? undefined, vehicleId: request.vehicleId ?? undefined,
    organizationId: request.targetType === "BUSINESS" ? request.organizationId ?? undefined : undefined,
    employerOrganizationId: request.targetType === "EMPLOYEE" ? request.organizationId ?? undefined : undefined,
    staffId: request.staffId ?? undefined, holderName: request.holderName ?? undefined, holderPhone: request.holderPhone ?? undefined,
    plateNumber: request.plateNumber ?? undefined, vehicleType: (request.vehicleType ?? undefined) as SubjectInput["vehicleType"],
    apartmentCode: request.apartmentCode ?? undefined, employeeCode: request.employeeCode ?? undefined,
  };
}

router.post("/issuances", handle(async (req, res) => {
  const actor = actorOf(req);
  requireAdmin(actor, "Chỉ Site Admin, Đối tác hoặc Super Admin được cấp thẻ.");
  const parsed = issueBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0] ? `${parsed.error.issues[0].path.join(".")}: ${parsed.error.issues[0].message}` : "Dữ liệu không hợp lệ.", "VALIDATION");
  const input = parsed.data;
  assertLotManageable(actor, input.lotId);
  const lot = await loadLot(db, input.lotId);
  const result = await db.transaction(async (tx) => {
    let request: typeof cardIssuanceRequestsTable.$inferSelect | null = null;
    const rules = await effectiveRules(tx, { lotId: lot.id, partnerId: lot.partnerId });
    if (input.requestId) {
      [request] = await tx.select().from(cardIssuanceRequestsTable).where(eq(cardIssuanceRequestsTable.id, input.requestId)).for("update");
      if (!request || request.lotId !== lot.id) fail(404, "Không tìm thấy yêu cầu cấp thẻ của bãi này.", "REQUEST_NOT_FOUND");
      const issuable = request.status === "APPROVED" || (request.status === "SUBMITTED" && (!rules.REQUIRE_ISSUANCE_APPROVAL || actor.role !== "lot_admin"));
      if (!issuable) fail(409, request.status === "SUBMITTED" ? "Yêu cầu đang chờ Đối tác/Super Admin duyệt." : "Yêu cầu không còn hiệu lực để cấp.", "REQUEST_STATE");
      if (request.fulfilledQuantity >= request.quantity) fail(409, "Yêu cầu đã được cấp đủ số lượng.", "REQUEST_FULFILLED");
    } else if (rules.REQUIRE_ISSUANCE_APPROVAL && actor.role === "lot_admin") {
      fail(409, "Chính sách yêu cầu duyệt trước khi cấp: tạo yêu cầu cấp thẻ để Đối tác/Super Admin duyệt.", "APPROVAL_REQUIRED");
    }
    const subjectInput = input.subject ?? (request ? subjectFromRequest(request) : null);
    if (!subjectInput) fail(400, "Chọn đối tượng được cấp thẻ.", "SUBJECT_REQUIRED");
    const card = await lockCardForIssue(tx, actor, input);
    const subject = await resolveSubject(tx, subjectInput, lot);
    const entitlement = input.entitlement.mode === "NONE" && request?.ticketId ? { mode: "PASS" as const, ticketId: request.ticketId } : input.entitlement;
    return issueCard(tx, actor, {
      lot, card, subject, issueType: request?.requestType === "ADDITIONAL" ? "ADDITIONAL" : input.issueType, requestId: request?.id ?? null,
      assignment: { assignmentType: input.assignment.assignmentType, ...assignmentWindow(input.assignment), zone: input.assignment.zone ?? null, notes: input.assignment.notes ?? null },
      entitlement,
      payment: {
        feeAmount: input.payment.feeAmount ?? (request?.proposedFee ? Number(request.proposedFee) : undefined),
        depositAmount: input.payment.depositAmount ?? (request?.proposedDeposit ? Number(request.proposedDeposit) : undefined),
        paymentMethod: input.payment.paymentMethod, payerName: input.payment.payerName ?? null,
      },
      notes: input.notes ?? null, referenceCode: request?.requestCode ?? null,
    });
  });
  scheduleSiteSync([lot.id, ...await entitlementLotIds(db, result.entitlement ? [result.entitlement.id] : [])]);
  res.status(201);
  return {
    ...result,
    card: { ...result.card, cardUid: undefined, uidMasked: maskUid(result.card.cardUid) },
  };
}));

router.get("/issuances", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>);
  const conditions: SQL[] = [lotScopeSql(actor, cardIssuancesTable.lotId)];
  const lotId = positiveInt(req.query.lotId);
  if (lotId) conditions.push(eq(cardIssuancesTable.lotId, lotId));
  const q = text(req.query.q, 80);
  if (q) conditions.push(or(ilike(cardIssuancesTable.issuanceCode, `%${q}%`), sql`${cardIssuancesTable.cardId} in (select id from cards where card_code ilike ${`%${q}%`})`)!);
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardIssuancesTable).where(where);
  const rows = await db.select({ issuance: cardIssuancesTable, cardCode: cardsTable.cardCode, lotName: parkingLotsTable.name })
    .from(cardIssuancesTable).innerJoin(cardsTable, eq(cardsTable.id, cardIssuancesTable.cardId)).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardIssuancesTable.lotId))
    .where(where).orderBy(desc(cardIssuancesTable.id)).limit(pageSize).offset(offset);
  const names = await holderNames(db, rows.map((row) => row.issuance));
  return {
    items: rows.map((row) => ({ ...row.issuance, cardCode: row.cardCode, lotName: row.lotName, holderName: names(row.issuance).name, targetTypeLabel: TARGET_TYPE_LABELS[row.issuance.targetType] })),
    total: Number(total), page, pageSize,
  };
}));

export default router;
