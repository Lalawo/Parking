import { Router, type Request } from "express";
import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  cardAccessEventsTable, cardAssignmentsTable, cardIncidentReportsTable, cardIssuanceRequestsTable, cardProductsTable, cardTypesTable, cardsTable,
  customerAccountLinksTable, customerBusinessVehiclesTable, customersTable, db, organizationsTable, parkingLotsTable, ticketsTable, vehiclesTable,
} from "@workspace/db";
import { entitlementsForCard } from "../../lib/cards/access-engine";
import {
  CARD_STATUS_LABELS, DECISION_LABELS, ENTITLEMENT_TYPE_LABELS, REASON_LABELS, TARGET_TYPE_LABELS, compactPlate, fail, handle, maskUid,
  normalizePlate, pageParams, positiveInt, requireReason,
} from "../../lib/cards/common";
import { actorOf } from "../../lib/cards/scope";
import { holderNames, type SubjectInput } from "../../lib/cards/subjects";
import { reportCardIncident } from "./cards";
import { createIssuanceRequest } from "./issuance";

/**
 * Customer / Business portal (TQ-32, TQ-71, TQ-100): own cards, own access history, requests and loss reports.
 * Mounted at /customer-portal/cards. Customers hold no lot scope, so responses use `siteId` instead of `lotId`
 * (the API response filter removes rows that carry a lot outside the caller's scope).
 */
const router = Router();
const REQUEST_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Nháp", SUBMITTED: "Đang chờ bãi xe duyệt", APPROVED: "Đã duyệt, chờ nhận thẻ", REJECTED: "Bị từ chối", FULFILLED: "Đã cấp thẻ", CANCELLED: "Đã hủy",
};
const REQUEST_TYPE_LABELS: Record<string, string> = { NEW: "Cấp thẻ mới", ADDITIONAL: "Cấp thêm thẻ", REPLACEMENT: "Đổi thẻ" };

type Owner = { kind: "individual"; customerId: number; userId: number } | { kind: "business"; organizationId: number; userId: number };

async function ownerOf(req: Request): Promise<Owner> {
  const auth = req.auth;
  if (!auth) fail(401, "Authentication required.");
  const [link] = await db.select().from(customerAccountLinksTable).where(eq(customerAccountLinksTable.userId, auth.userId)).limit(1);
  if (auth.role === "individual_customer" && link?.customerId) {
    const [customer] = await db.select({ id: customersTable.id }).from(customersTable)
      .where(and(eq(customersTable.id, link.customerId), eq(customersTable.customerKind, "identified"))).limit(1);
    if (customer) return { kind: "individual", customerId: customer.id, userId: auth.userId };
  }
  if (auth.role === "business_customer_admin" && link?.organizationId) {
    const [organization] = await db.select({ id: organizationsTable.id }).from(organizationsTable)
      .where(and(eq(organizationsTable.id, link.organizationId), eq(organizationsTable.status, "active"))).limit(1);
    if (organization) return { kind: "business", organizationId: organization.id, userId: auth.userId };
  }
  return fail(403, "Tài khoản chưa được liên kết với hồ sơ khách hàng đã xác minh.", "PROFILE_LINK_REQUIRED");
}

/** Assignments that belong to the caller: own profile, own vehicles; a business also sees its employees and fleet. */
function ownAssignments(owner: Owner): SQL {
  if (owner.kind === "individual") {
    return or(
      eq(cardAssignmentsTable.customerId, owner.customerId),
      sql`${cardAssignmentsTable.vehicleId} in (select ${vehiclesTable.id} from ${vehiclesTable} where ${vehiclesTable.customerId} = ${owner.customerId})`,
    )!;
  }
  return or(
    eq(cardAssignmentsTable.organizationId, owner.organizationId),
    eq(cardAssignmentsTable.employerOrganizationId, owner.organizationId),
    sql`${cardAssignmentsTable.vehicleId} in (select ${customerBusinessVehiclesTable.vehicleId} from ${customerBusinessVehiclesTable} where ${customerBusinessVehiclesTable.organizationId} = ${owner.organizationId})`,
  )!;
}

async function ownPlates(owner: Owner): Promise<string[]> {
  const rows = owner.kind === "individual"
    ? await db.select({ plateNumber: vehiclesTable.plateNumber }).from(vehiclesTable).where(eq(vehiclesTable.customerId, owner.customerId)).limit(500)
    : await db.select({ plateNumber: vehiclesTable.plateNumber }).from(customerBusinessVehiclesTable)
      .innerJoin(vehiclesTable, eq(vehiclesTable.id, customerBusinessVehiclesTable.vehicleId))
      .where(eq(customerBusinessVehiclesTable.organizationId, owner.organizationId)).limit(2000);
  return [...new Set(rows.map((row) => compactPlate(row.plateNumber)).filter((plate) => plate.length >= 4))];
}

async function ownCardRows(owner: Owner, options: { limit: number; offset: number; cardId?: number }) {
  const where = and(
    ownAssignments(owner), eq(cardAssignmentsTable.assignmentType, "PRIMARY"), inArray(cardAssignmentsTable.status, ["ACTIVE", "PENDING"]),
    options.cardId ? eq(cardAssignmentsTable.cardId, options.cardId) : sql`true`,
  )!;
  const rows = await db.select({
    card: cardsTable, assignment: cardAssignmentsTable, siteName: parkingLotsTable.name, productName: cardProductsTable.name, cardTypeName: cardTypesTable.name,
  }).from(cardAssignmentsTable)
    .innerJoin(cardsTable, eq(cardsTable.id, cardAssignmentsTable.cardId))
    .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardAssignmentsTable.lotId))
    .innerJoin(cardProductsTable, eq(cardProductsTable.id, cardsTable.productId))
    .innerJoin(cardTypesTable, eq(cardTypesTable.id, cardProductsTable.cardTypeId))
    .where(where).orderBy(desc(cardAssignmentsTable.id)).limit(options.limit).offset(options.offset);
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardAssignmentsTable).where(where);
  return { rows, total: Number(total) };
}

router.get("/", handle(async (req) => {
  const owner = await ownerOf(req);
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>, 50);
  const { rows, total } = await ownCardRows(owner, { limit: Math.min(pageSize, 100), offset });
  const names = await holderNames(db, rows.map((row) => row.assignment));
  const cardIds = rows.map((row) => row.card.id);
  const openIncidents = cardIds.length ? await db.select({ cardId: cardIncidentReportsTable.cardId, reportCode: cardIncidentReportsTable.reportCode })
    .from(cardIncidentReportsTable).where(and(inArray(cardIncidentReportsTable.cardId, cardIds), eq(cardIncidentReportsTable.status, "OPEN"))) : [];
  const now = new Date();
  const cards = [];
  for (const row of rows) {
    const applicable = await entitlementsForCard(db, row.card, row.assignment);
    const siteIds = [...new Set(applicable.entitlements.map((ent) => ent.lotId))];
    const sites = siteIds.length ? await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable).where(inArray(parkingLotsTable.id, siteIds)) : [];
    const holder = names(row.assignment);
    const incident = openIncidents.find((item) => item.cardId === row.card.id);
    cards.push({
      id: row.card.id, cardCode: row.card.cardCode, uidMasked: maskUid(row.card.cardUid), cardSerial: row.card.cardSerial,
      status: row.card.status, statusLabel: CARD_STATUS_LABELS[row.card.status] ?? row.card.status,
      cardTypeName: row.cardTypeName, productName: row.productName, siteId: row.assignment.lotId, siteName: row.siteName,
      targetType: row.assignment.targetType, targetTypeLabel: TARGET_TYPE_LABELS[row.assignment.targetType] ?? row.assignment.targetType,
      holderName: holder.name, plateNumber: holder.plateNumber, apartmentCode: row.assignment.apartmentCode, employeeCode: row.assignment.employeeCode,
      validFrom: row.assignment.validFrom, validTo: row.assignment.validTo, issuedAt: row.card.issuedAt, lastUsedAt: row.card.lastUsedAt,
      entitlements: applicable.entitlements.map((ent) => {
        const status = ent.status === "ACTIVE" && ent.validTo !== null && ent.validTo <= now ? "EXPIRED" : ent.status;
        return {
          entitlementCode: ent.entitlementCode, typeLabel: ENTITLEMENT_TYPE_LABELS[ent.entitlementType] ?? ent.entitlementType, status,
          validFrom: ent.validFrom, validTo: ent.validTo, siteName: sites.find((site) => site.id === ent.lotId)?.name ?? null,
        };
      }),
      pendingLossReport: incident?.reportCode ?? null,
      canReportLost: ["ACTIVE", "ISSUED"].includes(row.card.status),
    });
  }
  return { type: owner.kind, cards, total, page, pageSize, statusLabels: CARD_STATUS_LABELS };
}));

/** Reads of the caller's cards (during the caller's own assignment) and ANPR reads of the caller's vehicles. */
router.get("/history", handle(async (req) => {
  const owner = await ownerOf(req);
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>, 50);
  const plates = await ownPlates(owner);
  const cardId = positiveInt(req.query.cardId);
  const mine = or(
    sql`exists (select 1 from ${cardAssignmentsTable} where ${cardAssignmentsTable.cardId} = ${cardAccessEventsTable.cardId}
      and ${cardAssignmentsTable.assignmentType} = 'PRIMARY' and ${ownAssignments(owner)}
      and ${cardAccessEventsTable.occurredAt} >= ${cardAssignmentsTable.validFrom}
      and (${cardAssignmentsTable.revokedAt} is null or ${cardAccessEventsTable.occurredAt} <= ${cardAssignmentsTable.revokedAt}))`,
    plates.length && !cardId ? sql`${cardAccessEventsTable.cardId} is null and regexp_replace(upper(coalesce(${cardAccessEventsTable.plateNumber}, '')), '[^0-9A-Z]', '', 'g') in (${sql.join(plates.map((plate) => sql`${plate}`), sql`, `)})` : sql`false`,
  )!;
  const where = and(mine, cardId ? eq(cardAccessEventsTable.cardId, cardId) : sql`true`, sql`${cardAccessEventsTable.direction} <> 'LOOKUP'`)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardAccessEventsTable).where(where);
  const rows = await db.select({ event: cardAccessEventsTable, cardCode: cardsTable.cardCode, siteName: parkingLotsTable.name }).from(cardAccessEventsTable)
    .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardAccessEventsTable.lotId)).leftJoin(cardsTable, eq(cardsTable.id, cardAccessEventsTable.cardId))
    .where(where).orderBy(desc(cardAccessEventsTable.occurredAt)).limit(pageSize).offset(offset);
  return {
    items: rows.map(({ event, cardCode, siteName }) => ({
      id: event.id, occurredAt: event.occurredAt, siteId: event.lotId, siteName, direction: event.direction, directionLabel: event.direction === "ENTRY" ? "Vào" : "Ra",
      cardCode, plateNumber: event.plateNumber, decision: event.finalDecision, decisionLabel: DECISION_LABELS[event.finalDecision] ?? event.finalDecision,
      reasonLabel: event.finalDecision === "GRANTED" ? null : REASON_LABELS[event.finalReasonCode] ?? event.finalReasonCode,
    })),
    total: Number(total), page, pageSize,
  };
}));

/** Sites where a card can be requested. */
router.get("/sites", handle(async (req) => {
  await ownerOf(req);
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
  const rows = await db.select({ siteId: parkingLotsTable.id, name: parkingLotsTable.name, city: parkingLotsTable.city, address: parkingLotsTable.address })
    .from(parkingLotsTable).where(and(eq(parkingLotsTable.status, "active"), q ? or(sql`${parkingLotsTable.name} ilike ${`%${q}%`}`, sql`${parkingLotsTable.city} ilike ${`%${q}%`}`) : sql`true`))
    .orderBy(parkingLotsTable.name).limit(200);
  return { sites: rows };
}));

function ownRequests(owner: Owner): SQL {
  return owner.kind === "individual"
    ? or(eq(cardIssuanceRequestsTable.requesterUserId, owner.userId), eq(cardIssuanceRequestsTable.customerId, owner.customerId))!
    : or(eq(cardIssuanceRequestsTable.requesterUserId, owner.userId), and(eq(cardIssuanceRequestsTable.organizationId, owner.organizationId), eq(cardIssuanceRequestsTable.source, "BUSINESS_PORTAL")))!;
}

function requestView(row: typeof cardIssuanceRequestsTable.$inferSelect, siteName: string | null) {
  return {
    id: row.id, requestCode: row.requestCode, requestType: row.requestType, requestTypeLabel: REQUEST_TYPE_LABELS[row.requestType] ?? row.requestType,
    status: row.status, statusLabel: REQUEST_STATUS_LABELS[row.status] ?? row.status, siteId: row.lotId, siteName,
    targetType: row.targetType, targetTypeLabel: TARGET_TYPE_LABELS[row.targetType] ?? row.targetType, holderName: row.holderName, plateNumber: row.plateNumber,
    employeeCode: row.employeeCode, quantity: row.quantity, fulfilledQuantity: row.fulfilledQuantity, decisionNote: row.decisionNote, notes: row.notes,
    createdAt: row.createdAt, decidedAt: row.decidedAt, fulfilledAt: row.fulfilledAt,
  };
}

router.get("/requests", handle(async (req) => {
  const owner = await ownerOf(req);
  const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>, 50);
  // The portal menus split requests: new cards (Request Card, Employee Card Requests) and replacements (Request Replacement).
  const conditions: SQL[] = [ownRequests(owner)];
  if (req.query.kind === "replacement") conditions.push(eq(cardIssuanceRequestsTable.requestType, "REPLACEMENT"));
  else if (req.query.kind === "new") conditions.push(inArray(cardIssuanceRequestsTable.requestType, ["NEW", "ADDITIONAL"]));
  if (req.query.target === "EMPLOYEE" || req.query.target === "VEHICLE" || req.query.target === "BUSINESS") conditions.push(eq(cardIssuanceRequestsTable.targetType, req.query.target));
  const where = and(...conditions)!;
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(cardIssuanceRequestsTable).where(where);
  const rows = await db.select({ request: cardIssuanceRequestsTable, siteName: parkingLotsTable.name }).from(cardIssuanceRequestsTable)
    .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardIssuanceRequestsTable.lotId))
    .where(where).orderBy(desc(cardIssuanceRequestsTable.id)).limit(pageSize).offset(offset);
  return { items: rows.map((row) => requestView(row.request, row.siteName)), total: Number(total), page, pageSize, statusLabels: REQUEST_STATUS_LABELS };
}));

const plate = z.string().trim().min(5).max(16).regex(/^[A-Za-z0-9. -]+$/, "Biển số không hợp lệ");
const requestBody = z.object({
  siteId: z.number().int().positive(),
  requestType: z.enum(["NEW", "ADDITIONAL", "REPLACEMENT"]).default("NEW"),
  // Business accounts choose who the card is for; individuals always request for themselves.
  target: z.enum(["BUSINESS", "EMPLOYEE", "VEHICLE"]).default("BUSINESS"),
  plateNumber: plate.optional(),
  vehicleType: z.enum(["motorbike", "car", "truck", "bus", "bicycle"]).optional(),
  employeeName: z.string().trim().min(2).max(120).optional(),
  employeePhone: z.string().trim().max(32).optional(),
  employeeCode: z.string().trim().max(60).optional(),
  quantity: z.number().int().min(1).max(100).default(1),
  replacesCardId: z.number().int().positive().optional(),
  ticketId: z.number().int().positive().optional(),
  notes: z.string().trim().max(1000).optional(),
});

/** A request only: the site (and, when policy says so, the partner) approves and issues. A customer never activates a card (TQ-32). */
router.post("/requests", handle(async (req, res) => {
  const owner = await ownerOf(req);
  const actor = actorOf(req);
  const parsed = requestBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0] ? `${parsed.error.issues[0].path.join(".")}: ${parsed.error.issues[0].message}` : "Dữ liệu không hợp lệ.", "VALIDATION");
  const input = parsed.data;
  const [open] = await db.select({ total: sql<number>`count(*)::int` }).from(cardIssuanceRequestsTable)
    .where(and(eq(cardIssuanceRequestsTable.requesterUserId, owner.userId), inArray(cardIssuanceRequestsTable.status, ["SUBMITTED", "APPROVED"])));
  if (Number(open?.total ?? 0) >= 20) fail(429, "Bạn đang có quá nhiều yêu cầu chờ xử lý.", "TOO_MANY_REQUESTS");
  if (input.requestType === "REPLACEMENT") {
    if (!input.replacesCardId) fail(400, "Chọn thẻ cần đổi.", "CARD_REQUIRED");
    const { rows } = await ownCardRows(owner, { limit: 1, offset: 0, cardId: input.replacesCardId });
    if (!rows.length) fail(404, "Không tìm thấy thẻ của bạn.", "CARD_NOT_FOUND");
    if (rows[0].assignment.lotId !== input.siteId) fail(409, "Yêu cầu đổi thẻ phải gửi tới bãi xe đã cấp thẻ.", "SITE_MISMATCH");
  }
  let ticketId: number | undefined;
  if (input.ticketId) {
    const [pass] = await db.select({ id: ticketsTable.id, customerId: ticketsTable.customerId, lotId: ticketsTable.lotId, ticketType: ticketsTable.ticketType })
      .from(ticketsTable).where(eq(ticketsTable.id, input.ticketId)).limit(1);
    if (!pass || pass.ticketType !== "monthly" || owner.kind !== "individual" || pass.customerId !== owner.customerId) fail(404, "Không tìm thấy vé tháng của bạn.", "PASS_NOT_FOUND");
    if (pass.lotId !== input.siteId) fail(409, "Vé tháng thuộc bãi xe khác.", "SITE_MISMATCH");
    ticketId = pass.id;
  }
  let subject: SubjectInput;
  let quantity = 1;
  if (owner.kind === "individual") {
    subject = { targetType: "CUSTOMER", customerId: owner.customerId, plateNumber: input.plateNumber ? normalizePlate(input.plateNumber) : undefined, vehicleType: input.vehicleType };
  } else if (input.target === "EMPLOYEE") {
    if (!input.employeeName) fail(400, "Nhập họ tên nhân viên.", "EMPLOYEE_REQUIRED");
    subject = {
      targetType: "EMPLOYEE", holderName: input.employeeName, holderPhone: input.employeePhone, employeeCode: input.employeeCode,
      employerOrganizationId: owner.organizationId, plateNumber: input.plateNumber ? normalizePlate(input.plateNumber) : undefined, vehicleType: input.vehicleType,
    };
  } else if (input.target === "VEHICLE") {
    if (!input.plateNumber) fail(400, "Nhập biển số xe của doanh nghiệp.", "PLATE_REQUIRED");
    const fleet = await ownPlates(owner);
    if (!fleet.includes(compactPlate(input.plateNumber))) fail(409, "Xe chưa có trong danh sách xe của doanh nghiệp. Hãy khai báo xe trước.", "VEHICLE_NOT_IN_FLEET");
    subject = { targetType: "VEHICLE", plateNumber: normalizePlate(input.plateNumber), vehicleType: input.vehicleType };
  } else {
    subject = { targetType: "BUSINESS", organizationId: owner.organizationId };
    quantity = input.quantity;
  }
  const row = await createIssuanceRequest(actor, {
    lotId: input.siteId, requestType: input.requestType, subject, quantity, ticketId, replacesCardId: input.replacesCardId, notes: input.notes, submit: true,
  }, owner.kind === "individual" ? "CUSTOMER_PORTAL" : "BUSINESS_PORTAL");
  if (owner.kind === "business" && subject.targetType !== "BUSINESS") {
    // Keeps the request visible to every admin of the same business.
    await db.update(cardIssuanceRequestsTable).set({ organizationId: owner.organizationId }).where(eq(cardIssuanceRequestsTable.id, row.id));
  }
  const [site] = await db.select({ name: parkingLotsTable.name }).from(parkingLotsTable).where(eq(parkingLotsTable.id, row.lotId)).limit(1);
  res.status(201);
  return requestView(row, site?.name ?? null);
}));

router.post("/requests/:id/cancel", handle(async (req) => {
  const owner = await ownerOf(req);
  const id = positiveInt(req.params.id);
  if (!id) fail(400, "Mã yêu cầu không hợp lệ.");
  const [row] = await db.update(cardIssuanceRequestsTable).set({ status: "CANCELLED", decisionNote: "Khách hàng hủy yêu cầu", decidedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(cardIssuanceRequestsTable.id, id), eq(cardIssuanceRequestsTable.requesterUserId, owner.userId), eq(cardIssuanceRequestsTable.status, "SUBMITTED"))).returning();
  if (!row) fail(409, "Chỉ hủy được yêu cầu của bạn khi còn chờ duyệt.", "REQUEST_STATE");
  return requestView(row, null);
}));

/** Loss report: the card is locked at once; the site confirms (LOST) or rejects (unlocked) — TQ-71. */
router.post("/:id/report-lost", handle(async (req, res) => {
  const owner = await ownerOf(req);
  const actor = actorOf(req);
  const cardId = positiveInt(req.params.id);
  if (!cardId) fail(400, "Mã thẻ không hợp lệ.");
  const description = requireReason(req.body?.description ?? req.body?.reason, "Mô tả");
  const { rows } = await ownCardRows(owner, { limit: 1, offset: 0, cardId });
  if (!rows.length) fail(404, "Không tìm thấy thẻ của bạn.", "CARD_NOT_FOUND");
  const result = await reportCardIncident(actor, cardId, {
    reportType: "LOST", description, reportedByType: owner.kind === "individual" ? "CUSTOMER" : "BUSINESS", confirm: false, skipScope: true,
  });
  res.status(201);
  return {
    reportCode: result.incident.reportCode, status: result.incident.status, cardCode: result.card.cardCode,
    cardStatus: result.card.status, cardStatusLabel: CARD_STATUS_LABELS[result.card.status] ?? result.card.status,
    message: "Thẻ đã được tạm khóa ngay. Bãi xe sẽ xác nhận và liên hệ cấp thẻ thay thế.",
  };
}));

/** Business export: every card of the organisation as CSV (UTF-8 with BOM for Excel). */
router.get("/export.csv", handle(async (req, res) => {
  const owner = await ownerOf(req);
  if (owner.kind !== "business") fail(403, "Chỉ tài khoản doanh nghiệp xuất được danh sách thẻ.", "ROLE_DENIED");
  const { rows } = await ownCardRows(owner, { limit: 5000, offset: 0 });
  const names = await holderNames(db, rows.map((row) => row.assignment));
  const escape = (value: unknown) => {
    const cell = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
    const safe = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = [
    ["Mã thẻ", "Loại thẻ", "Trạng thái", "Đối tượng", "Người/xe sử dụng", "Mã nhân viên", "Bãi xe", "Hiệu lực từ", "Hiệu lực đến", "Dùng lần cuối"],
    ...rows.map((row) => [
      row.card.cardCode, row.cardTypeName, CARD_STATUS_LABELS[row.card.status] ?? row.card.status, TARGET_TYPE_LABELS[row.assignment.targetType] ?? row.assignment.targetType,
      names(row.assignment).name, row.assignment.employeeCode, row.siteName, row.assignment.validFrom, row.assignment.validTo, row.card.lastUsedAt,
    ]),
  ].map((line) => line.map(escape).join(","));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="the-doanh-nghiep-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${lines.join("\r\n")}\r\n`);
  return undefined;
}));

export default router;
