import { Router } from "express";
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  apiAuditLogsTable, cardAssignmentsTable, cardsTable, customerAccountLinksTable, customerBusinessVehiclesTable, customersTable, db,
  lprLogsTable, organizationsTable, parkingSessionsTable, ticketsTable, vehicleBlacklistTable, vehicleCardSensitiveAccessTable, vehiclesTable,
} from "@workspace/db";
import { compactPlate, compactPlateSql, digitsOnly, fail, handle, normalizePlate } from "../lib/cards/common";

/**
 * Super Admin · 08 Customer & Vehicle Management.
 *
 * One read model over the platform's real customer data (spec 11 §1: customers, organizations, vehicles are the only
 * customer master data; cards, monthly passes and the customer portal all point at them). Individual customers are
 * `customers`, business customers are `organizations` of type `business_customer` (or any organization that holds
 * business vehicles, cards or a portal account). Owner data follows the same sensitive-data switch as Vehicle Master.
 */
const router = Router();

export const BUSINESS_CUSTOMER_TYPE = "business_customer";
const VEHICLE_TYPES = ["motorbike", "car", "truck", "bus", "bicycle"] as const;

const plateList = z.array(z.string().trim().max(24)).max(50).default([]);
const customerBody = z.object({
  name: z.string().trim().min(2, "Nhập họ tên (ít nhất 2 ký tự).").max(160),
  phone: z.string().trim().max(32).refine((value) => digitsOnly(value).length >= 8, "Nhập số điện thoại hợp lệ."),
  email: z.union([z.literal(""), z.string().trim().email("Email không hợp lệ.").max(254)]).optional(),
  plates: plateList,
  vehicleType: z.enum(VEHICLE_TYPES).default("motorbike"),
});
const businessBody = z.object({
  name: z.string().trim().min(2, "Nhập tên doanh nghiệp.").max(200),
  taxCode: z.string().trim().max(32).optional(),
  contactPhone: z.string().trim().max(32).optional(),
  contactEmail: z.union([z.literal(""), z.string().trim().email("Email không hợp lệ.").max(254)]).optional(),
  address: z.string().trim().max(300).optional(),
  plates: plateList,
  vehicleType: z.enum(VEHICLE_TYPES).default("car"),
});
const updateCustomerBody = customerBody.partial({ name: true, phone: true }).extend({ removeVehicleIds: z.array(z.number().int().positive()).max(50).default([]) });
const updateBusinessBody = businessBody.partial({ name: true }).extend({
  status: z.enum(["active", "inactive"]).optional(),
  removeVehicleIds: z.array(z.number().int().positive()).max(50).default([]),
});

function parse<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) fail(400, parsed.error.issues.map((issue) => issue.message).join(" "), "VALIDATION");
  return parsed.data;
}

// ───────────── privacy ─────────────

async function ownerDataVisible(userId: number) {
  const [permissions] = await db.select({ ownerData: vehicleCardSensitiveAccessTable.ownerDataEnabled })
    .from(vehicleCardSensitiveAccessTable).where(eq(vehicleCardSensitiveAccessTable.userId, userId)).limit(1);
  return permissions?.ownerData === true;
}
const maskName = (value: string | null) => {
  if (!value) return value;
  const words = value.trim().split(/\s+/);
  return words.length < 2 ? `${words[0][0]}***` : `${words.slice(0, -1).map((word) => `${word[0]}.`).join(" ")} ${words.at(-1)}`;
};
const maskPhone = (value: string | null) => {
  const digits = digitsOnly(value);
  return digits ? `••••${digits.slice(-3)}` : value;
};
const maskEmail = (value: string | null) => {
  if (!value || !value.includes("@")) return value;
  const [local, domain] = value.split("@");
  return `${local[0]}•••@${domain}`;
};

// ───────────── vehicles ─────────────

async function attachPlates(plates: string[], owner: { customerId?: number; organizationId?: number; ownerName: string | null; ownerPhone: string | null; vehicleType: string }) {
  const warnings: string[] = [];
  for (const raw of plates) {
    const plate = normalizePlate(raw);
    if (!plate) continue;
    if (compactPlate(plate).length < 5) { warnings.push(`${plate}: biển số không hợp lệ.`); continue; }
    let [vehicle] = await db.select().from(vehiclesTable).where(sql`${compactPlateSql(vehiclesTable.plateNumber)} = ${compactPlate(plate)}`).limit(1);
    if (!vehicle) {
      [vehicle] = await db.insert(vehiclesTable).values({
        plateNumber: plate, vehicleType: owner.vehicleType as "car", ownerName: owner.ownerName, ownerPhone: owner.ownerPhone,
        customerId: owner.customerId ?? null, notes: "Tạo từ Quản lý khách hàng.",
      }).returning();
    }
    if (vehicle.isBlacklisted) warnings.push(`${vehicle.plateNumber}: xe đang trong danh sách cấm, đã gắn nhưng không cấp được thẻ hay vé tháng.`);
    if (owner.customerId) {
      if (vehicle.customerId && vehicle.customerId !== owner.customerId) { warnings.push(`${vehicle.plateNumber}: đã thuộc khách hàng khác, không đổi chủ.`); continue; }
      await db.update(vehiclesTable).set({ customerId: owner.customerId, ownerName: vehicle.ownerName ?? owner.ownerName, ownerPhone: vehicle.ownerPhone ?? owner.ownerPhone, updatedAt: new Date() })
        .where(eq(vehiclesTable.id, vehicle.id));
    }
    if (owner.organizationId) {
      const [existing] = await db.select().from(customerBusinessVehiclesTable).where(eq(customerBusinessVehiclesTable.vehicleId, vehicle.id)).limit(1);
      if (existing && existing.organizationId !== owner.organizationId) { warnings.push(`${vehicle.plateNumber}: đã thuộc doanh nghiệp khác.`); continue; }
      if (!existing) await db.insert(customerBusinessVehiclesTable).values({ organizationId: owner.organizationId, vehicleId: vehicle.id, employeeName: owner.ownerName ?? "Doanh nghiệp" });
    }
  }
  return warnings;
}

// ───────────── read model ─────────────

type Relation = {
  ownerType: "individual" | "business"; ownerId: number; vehicleId: number | null; plateNumber: string; vehicleType: string | null;
  source: "vehicle" | "card" | "pass" | "business_fleet"; reference: string | null; lotId: number | null; validFrom: string | null; validTo: string | null; active: boolean;
};

const iso = (value: Date | string | null | undefined) => value ? new Date(value).toISOString() : null;
const todayVn = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });

async function directory() {
  const today = todayVn();
  const now = new Date();
  const [customers, organizationsAll, linkedVehicles, assignments, passes, fleet, links] = await Promise.all([
    db.select().from(customersTable).limit(5000),
    db.select().from(organizationsTable),
    db.select().from(vehiclesTable).where(isNotNull(vehiclesTable.customerId)),
    db.select().from(cardAssignmentsTable).where(or(isNotNull(cardAssignmentsTable.customerId), isNotNull(cardAssignmentsTable.organizationId), isNotNull(cardAssignmentsTable.employerOrganizationId))),
    db.select().from(ticketsTable).where(eq(ticketsTable.ticketType, "monthly")),
    db.select().from(customerBusinessVehiclesTable),
    db.select().from(customerAccountLinksTable),
  ]);
  const vehicleIds = [...new Set([...assignments.map((row) => row.vehicleId), ...fleet.map((row) => row.vehicleId)].filter((id): id is number => id !== null))];
  const extraVehicles = vehicleIds.length ? await db.select().from(vehiclesTable).where(inArray(vehiclesTable.id, vehicleIds)) : [];
  const vehicles = new Map([...linkedVehicles, ...extraVehicles].map((row) => [row.id, row]));
  const cardIds = [...new Set(assignments.map((row) => row.cardId))];
  const cards = cardIds.length ? new Map((await db.select({ id: cardsTable.id, cardCode: cardsTable.cardCode }).from(cardsTable).where(inArray(cardsTable.id, cardIds))).map((row) => [row.id, row.cardCode])) : new Map<number, string>();

  const businessOrgIds = new Set<number>([
    ...organizationsAll.filter((row) => row.organizationType === BUSINESS_CUSTOMER_TYPE).map((row) => row.id),
    ...fleet.map((row) => row.organizationId),
    ...assignments.flatMap((row) => [row.organizationId, row.employerOrganizationId]).filter((id): id is number => id !== null),
    ...links.map((row) => row.organizationId).filter((id): id is number => id !== null),
  ]);
  const organizations = organizationsAll.filter((row) => businessOrgIds.has(row.id));

  // Passes issued before they were linked to a customer: match them by phone, read-only.
  const byPhone = new Map(customers.filter((row) => digitsOnly(row.phone).length >= 8).map((row) => [digitsOnly(row.phone), row.id]));
  for (const pass of passes) if (!pass.customerId) pass.customerId = byPhone.get(digitsOnly(pass.ownerPhone)) ?? null;
  const relations: Relation[] = [];
  for (const vehicle of linkedVehicles) {
    relations.push({ ownerType: "individual", ownerId: vehicle.customerId!, vehicleId: vehicle.id, plateNumber: vehicle.plateNumber, vehicleType: vehicle.vehicleType,
      source: "vehicle", reference: null, lotId: null, validFrom: iso(vehicle.createdAt), validTo: null, active: true });
  }
  for (const row of assignments) {
    const vehicle = row.vehicleId ? vehicles.get(row.vehicleId) : undefined;
    const active = row.status === "ACTIVE" && new Date(row.validFrom) <= now && (!row.validTo || new Date(row.validTo) > now);
    const owner = row.customerId ? { ownerType: "individual" as const, ownerId: row.customerId } : { ownerType: "business" as const, ownerId: (row.organizationId ?? row.employerOrganizationId)! };
    relations.push({ ...owner, vehicleId: row.vehicleId, plateNumber: vehicle?.plateNumber ?? "", vehicleType: vehicle?.vehicleType ?? null,
      source: "card", reference: cards.get(row.cardId) ?? `#${row.cardId}`, lotId: row.lotId, validFrom: iso(row.validFrom), validTo: iso(row.validTo), active });
  }
  const passActive = (row: typeof passes[number]) => row.status === "active" && row.membershipStatus === "active" && (!row.startsAt || row.startsAt <= today) && (!row.expiresAt || row.expiresAt >= today);
  for (const row of passes.filter((pass) => pass.customerId)) {
    relations.push({ ownerType: "individual", ownerId: row.customerId!, vehicleId: null, plateNumber: row.plateNumber, vehicleType: row.vehicleType,
      source: "pass", reference: row.ticketNumber, lotId: row.lotId, validFrom: row.startsAt, validTo: row.expiresAt, active: passActive(row) });
  }
  for (const row of fleet) {
    const vehicle = vehicles.get(row.vehicleId);
    relations.push({ ownerType: "business", ownerId: row.organizationId, vehicleId: row.vehicleId, plateNumber: vehicle?.plateNumber ?? "", vehicleType: vehicle?.vehicleType ?? null,
      source: "business_fleet", reference: row.employeeName, lotId: null, validFrom: iso(row.createdAt), validTo: null, active: true });
  }

  const plates = [...new Set(relations.map((row) => row.plateNumber).filter(Boolean))];
  const visits = plates.length ? await db.select({ plate: parkingSessionsTable.plateNumber, total: sql<number>`count(*)::int`, last: sql<string>`max(${parkingSessionsTable.entryTime})` })
    .from(parkingSessionsTable).where(inArray(parkingSessionsTable.plateNumber, plates)).groupBy(parkingSessionsTable.plateNumber) : [];
  const visitOf = new Map(visits.map((row) => [row.plate, row]));
  const summarize = (ownerType: Relation["ownerType"], ownerId: number) => {
    const own = relations.filter((row) => row.ownerType === ownerType && row.ownerId === ownerId);
    const ownPlates = [...new Set(own.map((row) => row.plateNumber).filter(Boolean))];
    const lastVisit = ownPlates.map((plate) => visitOf.get(plate)?.last).filter(Boolean).sort().at(-1) ?? null;
    return {
      plates: ownPlates,
      activeCards: own.filter((row) => row.source === "card" && row.active).length,
      activePasses: own.filter((row) => row.source === "pass" && row.active).length,
      visits: ownPlates.reduce((total, plate) => total + (visitOf.get(plate)?.total ?? 0), 0),
      lastVisitAt: iso(lastVisit),
    };
  };
  return {
    relations,
    individuals: customers.map((row) => ({
      id: row.id, kind: row.customerKind, name: row.name, phone: row.phone, email: row.email, createdAt: iso(row.createdAt),
      portalLinked: links.some((link) => link.customerId === row.id), ...summarize("individual", row.id),
    })),
    businesses: organizations.map((row) => ({
      id: row.id, code: row.organizationCode, name: row.organizationName, type: row.organizationType, taxCode: row.taxCode, phone: row.contactPhone, email: row.contactEmail,
      address: row.address, status: row.status, createdAt: iso(row.createdAt), portalLinked: links.some((link) => link.organizationId === row.id),
      employees: new Set(assignments.filter((item) => item.employerOrganizationId === row.id).map((item) => item.customerId)).size, ...summarize("business", row.id),
    })),
    passes: passes.map((row) => ({
      id: row.id, ticketNumber: row.ticketNumber, plateNumber: row.plateNumber, vehicleType: row.vehicleType, lotId: row.lotId, partnerId: row.partnerId,
      customerId: row.customerId, ownerName: row.ownerName, ownerPhone: row.ownerPhone, parkingUserType: row.parkingUserType,
      startsAt: row.startsAt, expiresAt: row.expiresAt, monthlyFee: row.monthlyFee === null ? null : Number(row.monthlyFee), status: row.status, membershipStatus: row.membershipStatus,
      active: passActive(row),
      // Same rule as the access engine: only an active pass with an active membership inside its dates lets the car in.
      state: passActive(row) ? "active" : row.expiresAt && row.expiresAt < today ? "expired" : row.startsAt && row.startsAt > today ? "upcoming"
        : row.status === "active" && (!row.membershipStatus || row.membershipStatus === "pending") ? "pending" : "inactive",
    })),
  };
}

router.get("/", handle(async (req) => {
  const visible = await ownerDataVisible(req.auth!.userId);
  const data = await directory();
  if (visible) {
    await db.insert(apiAuditLogsTable).values({ actorUserId: req.auth!.userId, action: "customer.directory_viewed", resource: "customer", resourceId: null,
      outcome: JSON.stringify({ individuals: data.individuals.length, businesses: data.businesses.length }), ipAddress: req.ip ?? null });
    return { ownerDataVisible: true, ...data };
  }
  return {
    ownerDataVisible: false, ...data,
    individuals: data.individuals.map((row) => ({ ...row, name: maskName(row.name), phone: maskPhone(row.phone), email: maskEmail(row.email) })),
    businesses: data.businesses.map((row) => ({ ...row, phone: maskPhone(row.phone), email: maskEmail(row.email) })),
    passes: data.passes.map((row) => ({ ...row, ownerName: maskName(row.ownerName), ownerPhone: maskPhone(row.ownerPhone) })),
  };
}));

/** Vehicle 360: everything known about one plate. */
router.get("/vehicle", handle(async (req) => {
  const plate = normalizePlate(req.query.plate);
  if (compactPlate(plate).length < 4) fail(400, "Nhập biển số.", "PLATE_REQUIRED");
  const compact = compactPlate(plate);
  const visible = await ownerDataVisible(req.auth!.userId);
  const [vehicle] = await db.select().from(vehiclesTable).where(sql`${compactPlateSql(vehiclesTable.plateNumber)} = ${compact}`).limit(1);
  const [sessions, passes, blacklist, assignments, fleet, lpr] = await Promise.all([
    db.select().from(parkingSessionsTable).where(sql`${compactPlateSql(parkingSessionsTable.plateNumber)} = ${compact}`).orderBy(sql`${parkingSessionsTable.entryTime} desc`).limit(200),
    db.select().from(ticketsTable).where(and(eq(ticketsTable.ticketType, "monthly"), sql`${compactPlateSql(ticketsTable.plateNumber)} = ${compact}`)),
    db.select().from(vehicleBlacklistTable).where(sql`${compactPlateSql(vehicleBlacklistTable.plateNumber)} = ${compact}`),
    vehicle ? db.select().from(cardAssignmentsTable).where(eq(cardAssignmentsTable.vehicleId, vehicle.id)) : Promise.resolve([]),
    vehicle ? db.select().from(customerBusinessVehiclesTable).where(eq(customerBusinessVehiclesTable.vehicleId, vehicle.id)) : Promise.resolve([]),
    db.select().from(lprLogsTable).where(sql`${compactPlateSql(lprLogsTable.plateNumber)} = ${compact}`).orderBy(sql`${lprLogsTable.processedAt} desc`).limit(200),
  ]);
  const customerIds = [...new Set([vehicle?.customerId, ...passes.map((row) => row.customerId), ...assignments.map((row) => row.customerId)].filter((id): id is number => Boolean(id)))];
  const organizationIds = [...new Set([...fleet.map((row) => row.organizationId), ...assignments.map((row) => row.organizationId)].filter((id): id is number => Boolean(id)))];
  const [customers, organizations, cards] = await Promise.all([
    customerIds.length ? db.select().from(customersTable).where(inArray(customersTable.id, customerIds)) : Promise.resolve([]),
    organizationIds.length ? db.select().from(organizationsTable).where(inArray(organizationsTable.id, organizationIds)) : Promise.resolve([]),
    db.select({ id: cardsTable.id, cardCode: cardsTable.cardCode, status: cardsTable.status }).from(cardsTable).where(inArray(cardsTable.id, [0, ...assignments.map((row) => row.cardId)])),
  ]);
  const today = todayVn();
  return {
    ownerDataVisible: visible,
    plateNumber: vehicle?.plateNumber ?? plate,
    vehicle: vehicle ? (visible ? vehicle : { ...vehicle, ownerName: maskName(vehicle.ownerName), ownerPhone: maskPhone(vehicle.ownerPhone), ownerEmail: maskEmail(vehicle.ownerEmail) }) : null,
    owners: [
      ...customers.map((row) => ({ type: "individual", id: row.id, name: visible ? row.name : maskName(row.name), phone: visible ? row.phone : maskPhone(row.phone) })),
      ...organizations.map((row) => ({ type: "business", id: row.id, name: row.organizationName, phone: visible ? row.contactPhone : maskPhone(row.contactPhone) })),
    ],
    sessions,
    passes: passes.map((row) => ({ id: row.id, ticketNumber: row.ticketNumber, lotId: row.lotId, startsAt: row.startsAt, expiresAt: row.expiresAt, status: row.status, membershipStatus: row.membershipStatus,
      active: row.status === "active" && row.membershipStatus === "active" && (!row.expiresAt || row.expiresAt >= today) })),
    cards: assignments.map((row) => ({ id: row.id, cardCode: cards.find((card) => card.id === row.cardId)?.cardCode ?? `#${row.cardId}`, cardStatus: cards.find((card) => card.id === row.cardId)?.status ?? null,
      lotId: row.lotId, status: row.status, validFrom: iso(row.validFrom), validTo: iso(row.validTo) })),
    blacklist,
    lpr,
  };
}));

router.post("/customers", handle(async (req, res) => {
  const body = parse(customerBody, req.body);
  const phone = digitsOnly(body.phone);
  const [existing] = await db.select().from(customersTable).where(sql`regexp_replace(coalesce(${customersTable.phone}, ''), '\\D', '', 'g') = ${phone}`).limit(1);
  if (existing) fail(409, `Số điện thoại này đã thuộc khách hàng #${existing.id}${existing.name ? ` (${existing.name})` : ""}. Mở hồ sơ đó để thêm xe.`, "CUSTOMER_EXISTS", { customerId: existing.id });
  const [customer] = await db.insert(customersTable).values({
    customerKind: "identified", name: body.name, phone: body.phone, email: body.email || null, sourceKey: `card-holder:phone:${phone}`,
  }).returning();
  const warnings = await attachPlates(body.plates, { customerId: customer.id, ownerName: customer.name, ownerPhone: customer.phone, vehicleType: body.vehicleType });
  await db.insert(apiAuditLogsTable).values({ actorUserId: req.auth!.userId, action: "customer.created", resource: "customer", resourceId: String(customer.id), outcome: JSON.stringify({ plates: body.plates }), ipAddress: req.ip ?? null });
  res.status(201);
  return { id: customer.id, warnings };
}));

router.post("/customers/:id", handle(async (req) => {
  const id = Number(req.params.id);
  const body = parse(updateCustomerBody, req.body);
  const [customer] = await db.select().from(customersTable).where(eq(customersTable.id, id)).limit(1);
  if (!customer) fail(404, "Không tìm thấy khách hàng.", "CUSTOMER_NOT_FOUND");
  const patch: Partial<typeof customersTable.$inferInsert> = {};
  if (body.name !== undefined) patch.name = body.name;
  if (body.email !== undefined) patch.email = body.email || null;
  if (body.phone !== undefined && digitsOnly(body.phone) !== digitsOnly(customer.phone)) {
    const phone = digitsOnly(body.phone);
    const [clash] = await db.select({ id: customersTable.id }).from(customersTable).where(sql`regexp_replace(coalesce(${customersTable.phone}, ''), '\\D', '', 'g') = ${phone}`).limit(1);
    if (clash && clash.id !== id) fail(409, `Số điện thoại này đã thuộc khách hàng #${clash.id}.`, "CUSTOMER_EXISTS");
    patch.phone = body.phone;
    if (customer.customerKind === "anonymous") patch.customerKind = "identified";
  }
  if (Object.keys(patch).length) await db.update(customersTable).set(patch).where(eq(customersTable.id, id));
  if (body.removeVehicleIds.length) {
    await db.update(vehiclesTable).set({ customerId: null, updatedAt: new Date() }).where(and(eq(vehiclesTable.customerId, id), inArray(vehiclesTable.id, body.removeVehicleIds)));
  }
  const warnings = await attachPlates(body.plates, { customerId: id, ownerName: patch.name ?? customer.name, ownerPhone: patch.phone ?? customer.phone, vehicleType: body.vehicleType });
  await db.insert(apiAuditLogsTable).values({ actorUserId: req.auth!.userId, action: "customer.updated", resource: "customer", resourceId: String(id),
    outcome: JSON.stringify({ fields: Object.keys(patch), addedPlates: body.plates, removedVehicleIds: body.removeVehicleIds }), ipAddress: req.ip ?? null });
  return { id, warnings };
}));

async function nextBusinessCode() {
  const [row] = await db.select({ total: sql<number>`count(*)::int` }).from(organizationsTable).where(eq(organizationsTable.organizationType, BUSINESS_CUSTOMER_TYPE));
  for (let n = (row?.total ?? 0) + 1; ; n += 1) {
    const code = `KHDN-${String(n).padStart(4, "0")}`;
    const [taken] = await db.select({ id: organizationsTable.id }).from(organizationsTable).where(eq(organizationsTable.organizationCode, code)).limit(1);
    if (!taken) return code;
  }
}

router.post("/businesses", handle(async (req, res) => {
  const body = parse(businessBody, req.body);
  if (body.taxCode) {
    const [clash] = await db.select({ id: organizationsTable.id, name: organizationsTable.organizationName }).from(organizationsTable).where(eq(organizationsTable.taxCode, body.taxCode)).limit(1);
    if (clash) fail(409, `Mã số thuế đã thuộc ${clash.name}.`, "BUSINESS_EXISTS", { organizationId: clash.id });
  }
  const [organization] = await db.insert(organizationsTable).values({
    organizationCode: await nextBusinessCode(), organizationName: body.name, organizationType: BUSINESS_CUSTOMER_TYPE, taxCode: body.taxCode || null,
    contactPhone: body.contactPhone || null, contactEmail: body.contactEmail || null, address: body.address ?? "", status: "active",
  }).returning();
  const warnings = await attachPlates(body.plates, { organizationId: organization.id, ownerName: organization.organizationName, ownerPhone: organization.contactPhone, vehicleType: body.vehicleType });
  await db.insert(apiAuditLogsTable).values({ actorUserId: req.auth!.userId, action: "business_customer.created", resource: "organization", resourceId: String(organization.id), outcome: JSON.stringify({ plates: body.plates }), ipAddress: req.ip ?? null });
  res.status(201);
  return { id: organization.id, code: organization.organizationCode, warnings };
}));

router.post("/businesses/:id", handle(async (req) => {
  const id = Number(req.params.id);
  const body = parse(updateBusinessBody, req.body);
  const [organization] = await db.select().from(organizationsTable).where(eq(organizationsTable.id, id)).limit(1);
  if (!organization) fail(404, "Không tìm thấy doanh nghiệp.", "ORGANIZATION_NOT_FOUND");
  // Partner organizations are edited in Partner Management; here only their fleet can change.
  const own = organization.organizationType === BUSINESS_CUSTOMER_TYPE;
  const patch: Partial<typeof organizationsTable.$inferInsert> = {};
  if (own) {
    if (body.name !== undefined) patch.organizationName = body.name;
    if (body.taxCode !== undefined) patch.taxCode = body.taxCode || null;
    if (body.contactPhone !== undefined) patch.contactPhone = body.contactPhone || null;
    if (body.contactEmail !== undefined) patch.contactEmail = body.contactEmail || null;
    if (body.address !== undefined) patch.address = body.address;
    if (body.status !== undefined) patch.status = body.status;
  }
  if (Object.keys(patch).length) await db.update(organizationsTable).set(patch).where(eq(organizationsTable.id, id));
  if (body.removeVehicleIds.length) {
    await db.delete(customerBusinessVehiclesTable).where(and(eq(customerBusinessVehiclesTable.organizationId, id), inArray(customerBusinessVehiclesTable.vehicleId, body.removeVehicleIds)));
  }
  const warnings = await attachPlates(body.plates, { organizationId: id, ownerName: patch.organizationName ?? organization.organizationName, ownerPhone: patch.contactPhone ?? organization.contactPhone, vehicleType: body.vehicleType });
  await db.insert(apiAuditLogsTable).values({ actorUserId: req.auth!.userId, action: "business_customer.updated", resource: "organization", resourceId: String(id),
    outcome: JSON.stringify({ fields: Object.keys(patch), addedPlates: body.plates, removedVehicleIds: body.removeVehicleIds }), ipAddress: req.ip ?? null });
  return { id, warnings, partnerRecord: !own };
}));

export default router;
