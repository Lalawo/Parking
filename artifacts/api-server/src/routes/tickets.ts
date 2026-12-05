import { Router } from "express";
import { entryBlockReason } from "../lib/entry-guards";
import { randomUUID } from "node:crypto";
import { db, ticketsTable, parkingLotsTable, partnersTable, vehicleCardPortalAccessTable, vehicleCardSensitiveAccessTable, apiAuditLogsTable, notificationsTable, cardPassPoliciesTable, cardPassCardsTable, cardPassRegistrationRequestsTable, cardPassNotificationPreferencesTable, localAccessEventsTable, usersTable, monthlyPassImportBatchesTable, monthlyPassImportRowsTable } from "@workspace/db";
import { and, asc, count, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import {
  CreateMonthlyPassBody,
  ListMonthlyPassesResponse,
  ListMonthlyPassesResponseItem,
  UpdateMonthlyPassDetailsBody,
  UpdateMonthlyPassDetailsParams,
  UpdateMonthlyPassDetailsResponse,
  RenewMonthlyPassBody,
  RenewMonthlyPassParams,
  RenewMonthlyPassResponse,
  ImportMonthlyPassesBody,
  ImportMonthlyPassesResponse,
  ListMonthlyPassImportHistoryResponse,
  GetMonthlyPassImportHistoryResponse,
  PreviewMonthlyPassImportBody,
  PreviewMonthlyPassImportResponse,
  UpdateMonthlyPassStatusBody,
  UpdateMonthlyPassStatusParams,
  UpdateMonthlyPassStatusResponse,
  LookupMonthlyPassAccessQueryParams,
  LookupMonthlyPassAccessResponse,
  UpdateCardPassNotificationReadStatusBody,
  UpdateCardPassNotificationReadStatusResponse,
} from "@workspace/api-zod";
import { z } from "zod";
import { isRegistrantCategoryEligible, REGISTRANT_CATEGORIES } from "@workspace/card-pass-policy";

const router = Router();
function vietnamDate(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
}

/** Site Admin manages passes of the own site; Super Admin manages every site. */
function canManagePasses(req: any): boolean {
  return req.auth?.role === "super_admin" || (req.auth?.role === "lot_admin" && Boolean(req.auth.parkingLotId));
}
function passInManageScope(req: any, lotId: number): boolean {
  return req.auth?.role === "super_admin" || (req.auth?.role === "lot_admin" && req.auth.parkingLotId === lotId);
}
const MANAGE_DENIED = "Chỉ Quản trị bãi (của bãi đó) hoặc Super Admin mới thao tác được vé tháng.";
const OUT_OF_SCOPE = "Vé tháng này thuộc bãi khác, ngoài phạm vi được cấp.";

function activeMonthlyPassOn(date: string) {
  return and(
    eq(ticketsTable.ticketType, "monthly"),
    eq(ticketsTable.status, "active"),
    eq(ticketsTable.membershipStatus, "active"),
    or(isNull(ticketsTable.startsAt), lte(ticketsTable.startsAt, date)),
    or(isNull(ticketsTable.expiresAt), gte(ticketsTable.expiresAt, date)),
    or(isNull(ticketsTable.relationshipValidUntil), gte(ticketsTable.relationshipValidUntil, date)),
  )!;
}

function isMonthlyPassActiveOn(ticket: typeof ticketsTable.$inferSelect, date: string): boolean {
  return ticket.ticketType === "monthly"
    && ticket.status === "active"
    && ticket.membershipStatus === "active"
    && (!ticket.startsAt || ticket.startsAt <= date)
    && (!ticket.expiresAt || ticket.expiresAt >= date)
    && (!ticket.relationshipValidUntil || ticket.relationshipValidUntil >= date);
}

const portalRoles = ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin"] as const;
const portalRoleLabels: Record<string, string> = {
  super_admin: "Super Admin",
  technical_admin: "Technical Admin",
  partner_admin: "Partner Admin",
  lot_admin: "Site Admin",
  staff: "Local Operator",
};
const portalAccessCsvFormulaPrefix = /^[\u0000-\u0020\s\uFEFF]*[=+\-@]/u;
function encodePortalAccessCsvCell(value: string): string {
  const safeValue = portalAccessCsvFormulaPrefix.test(value) ? `'${value}` : value;
  return `"${safeValue.replace(/"/g, '""')}"`;
}

const parseAuditDate = (value: unknown): Date | null | undefined => {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) return null;
  return new Date(`${value}T00:00:00.000+07:00`);
};
const decodePortalAuditCursor = (value: unknown): { createdAt: Date; id: number } | null | undefined => {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || value.length > 500) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    const createdAt = new Date(parsed.createdAt);
    if (!Number.isSafeInteger(parsed.id) || parsed.id < 1 || !Number.isFinite(createdAt.getTime())) return null;
    return { createdAt, id: parsed.id };
  } catch {
    return null;
  }
};
const encodePortalAuditCursor = (row: { createdAt: Date; id: number }) =>
  Buffer.from(JSON.stringify({ createdAt: row.createdAt.toISOString(), id: row.id })).toString("base64url");
const cardPassFeatureRoutes = [
  /^\/registration-requests(?:\/|$)/,
  /^\/card-pass(?:\/|$)/,
  /^\/monthly(?:\/|$)/,
  /^\/\d+\/monthly-(?:history|details|renewals|status|payment)(?:\/|$)/,
  /^\/access-(?:lookup|history)(?:\/|$)/,
];

router.use(async (req, res, next) => {
  if (!cardPassFeatureRoutes.some((pattern) => pattern.test(req.path))) {
    next();
    return;
  }
  if (!req.auth) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }
  if (req.auth.role === "super_admin" || !portalRoles.includes(req.auth.role as typeof portalRoles[number])) {
    next();
    return;
  }
  try {
    const [access] = await db.select({ enabled: vehicleCardPortalAccessTable.enabled })
      .from(vehicleCardPortalAccessTable)
      .where(eq(vehicleCardPortalAccessTable.role, req.auth.role))
      .limit(1);
    if (access?.enabled !== true) {
      res.status(403).json({
        error: "The Card & Pass module is disabled for this portal.",
        code: "CARD_PASS_MODULE_DISABLED",
      });
      return;
    }
    next();
  } catch (error) {
    req.log.error({ error, role: req.auth.role }, "Card & Pass module access check failed");
    res.status(503).json({ error: "Card & Pass module access could not be verified." });
  }
});

async function getSensitiveAccess(userId: number) {
  const [access] = await db.select({
    ownerData: vehicleCardSensitiveAccessTable.ownerDataEnabled,
    paymentData: vehicleCardSensitiveAccessTable.paymentDataEnabled,
  }).from(vehicleCardSensitiveAccessTable).where(eq(vehicleCardSensitiveAccessTable.userId, userId)).limit(1);
  return { ownerData: access?.ownerData === true, paymentData: access?.paymentData === true };
}

const registrationRequestInput = z.object({
  lotId: z.number().int().positive(),
  credentialType: z.enum(["RFID", "NFC", "QR", "ANPR_PLATE", "PAPER_TICKET"]),
  parkingUserType: z.enum(REGISTRANT_CATEGORIES),
  employeeCode: z.string().trim().max(80).optional(),
  department: z.string().trim().max(120).optional(),
  apartmentCode: z.string().trim().max(80).optional(),
  residencyType: z.enum(["owner", "tenant"]).optional(),
  affiliationCode: z.string().trim().max(100).optional(),
  affiliationUnit: z.string().trim().max(120).optional(),
  relationshipValidUntil: z.string().date().optional(),
  verificationSource: z.string().trim().min(3).max(160),
  verificationIssuer: z.string().trim().min(2).max(160),
  plateNumber: z.string().trim().min(2).max(24),
  vehicleType: z.enum(["car", "motorbike", "truck"]),
  ownerName: z.string().trim().min(1).max(120),
  ownerPhone: z.string().trim().min(8).max(24),
  cardNumber: z.string().trim().max(80).optional(),
  rfid: z.string().trim().max(120).optional(),
  zone: z.string().trim().max(40).optional(),
  startsAt: z.string().date(),
  termMonths: z.number().int().min(1).max(24),
  monthlyFee: z.number().min(0).max(1_000_000_000),
}).superRefine((input, context) => {
  if (input.parkingUserType === "employee" && !input.employeeCode?.trim()) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["employeeCode"], message: "Mã nhân viên là bắt buộc." });
  }
  if (input.parkingUserType === "resident") {
    if (!input.apartmentCode?.trim()) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["apartmentCode"], message: "Mã căn hộ là bắt buộc." });
    }
    if (!input.residencyType) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["residencyType"], message: "Chọn chủ hộ hoặc người thuê." });
    }
  }
  if (input.parkingUserType !== "employee" && input.parkingUserType !== "resident" && !input.affiliationCode?.trim()) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["affiliationCode"], message: "Mã liên kết với đơn vị là bắt buộc." });
  }
  if (input.parkingUserType === "monthly_subscriber" && !input.relationshipValidUntil) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["relationshipValidUntil"], message: "Thuê bao tháng cần ngày hết hạn hợp đồng." });
  }
  if (input.relationshipValidUntil && input.relationshipValidUntil < input.startsAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["relationshipValidUntil"], message: "Ngày hết hiệu lực không được trước ngày bắt đầu vé." });
  }
});
const maskCardPassCredential = (value: string | null) => {
  if (!value) return "Chưa gán";
  return value.length <= 4 ? "••••" : `${value.slice(0, 2)}••••${value.slice(-2)}`;
};

type CardPassPolicyAvailability = typeof cardPassPoliciesTable.$inferSelect & {
  activeVehicles: number;
  remainingVehicles: number;
};

async function getCardPassPolicyAvailability(): Promise<CardPassPolicyAvailability[]> {
  const today = vietnamDate();
  const [policies, activeCounts] = await Promise.all([
    db.select().from(cardPassPoliciesTable).orderBy(asc(cardPassPoliciesTable.name)),
    db.select({
      policyId: ticketsTable.cardPassPolicyId,
      total: count(),
    }).from(ticketsTable).where(and(
      activeMonthlyPassOn(today),
      isNotNull(ticketsTable.cardPassPolicyId),
    )).groupBy(ticketsTable.cardPassPolicyId),
  ]);
  const activeByPolicy = new Map(activeCounts.flatMap((row) =>
    row.policyId === null ? [] : [[row.policyId, Number(row.total)] as const]));
  return policies.map((policy) => {
    const activeVehicles = activeByPolicy.get(policy.id) ?? 0;
    return {
      ...policy,
      activeVehicles,
      remainingVehicles: Math.max(0, policy.maxVehicles - activeVehicles),
    };
  });
}

router.get("/registration-requests", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "partner_admin", "lot_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "This portal cannot view Card & Pass registration requests." }); return;
  }
  try {
    let requests = await db.select().from(cardPassRegistrationRequestsTable).orderBy(desc(cardPassRegistrationRequestsTable.createdAt));
    if (req.auth.role === "partner_admin") {
      requests = requests.filter((request) => request.partnerId === req.auth!.partnerId && req.auth!.allowedLotIds.includes(request.lotId));
    } else if (req.auth.role === "lot_admin") {
      requests = requests.filter((request) => request.lotId === req.auth!.parkingLotId);
    }
    const ownerDataAllowed = req.auth.role !== "super_admin" || (await getSensitiveAccess(req.auth.userId)).ownerData;
    const linkedTicketIds = requests.flatMap((request) => request.ticketId ? [request.ticketId] : []);
    const issuedTickets = linkedTicketIds.length
      ? await db.select({
        id: ticketsTable.id,
        ticketNumber: ticketsTable.ticketNumber,
        startsAt: ticketsTable.startsAt,
        expiresAt: ticketsTable.expiresAt,
        paymentStatus: ticketsTable.paymentStatus,
        monthlyFee: ticketsTable.monthlyFee,
      }).from(ticketsTable).where(inArray(ticketsTable.id, linkedTicketIds))
      : [];
    const issuedTicketById = new Map(issuedTickets.map((ticket) => [ticket.id, ticket]));
    const policyAvailability = await getCardPassPolicyAvailability();
    res.setHeader("Cache-Control", "no-store");
    res.json(requests.map((request) => ({
      ...(!ownerDataAllowed ? {
        ...request,
        ownerName: null,
        ownerPhone: null,
        employeeCode: null,
        department: null,
        apartmentCode: null,
        residencyType: null,
        affiliationCode: null,
        affiliationUnit: null,
        relationshipValidUntil: null,
        verificationSource: null,
        verificationIssuer: null,
      } : request),
      issuedTicket: request.ticketId ? issuedTicketById.get(request.ticketId) ?? null : null,
      policyCapacity: (() => {
        const matching = policyAvailability.filter((policy) =>
          policy.vehicleType === request.vehicleType
          && (policy.allowedLotIds.length === 0 || policy.allowedLotIds.includes(request.lotId))
          && policy.termMonths === request.termMonths
          && Number(policy.monthlyFee) === Number(request.monthlyFee)
          && (!policy.allowedZones.length || (request.zone && policy.allowedZones.includes(request.zone))));
        if (matching.length !== 1) return null;
        const policy = matching[0];
        return {
          policyId: policy.id,
          policyName: policy.name,
          enabled: policy.enabled,
          activeVehicles: policy.activeVehicles,
          maxVehicles: policy.maxVehicles,
          remainingVehicles: policy.remainingVehicles,
          maxVehiclesPerEmployee: policy.maxVehiclesPerEmployee,
          maxVehiclesPerApartment: policy.maxVehiclesPerApartment,
        };
      })(),
      proposedPolicy: request.proposedPolicyId
        ? (() => {
          const policy = policyAvailability.find((candidate) => candidate.id === request.proposedPolicyId);
          return policy ? {
            id: policy.id, name: policy.name, vehicleType: policy.vehicleType,
            monthlyFee: policy.monthlyFee, termMonths: policy.termMonths, enabled: policy.enabled,
          } : null;
        })()
        : null,
    })));
  } catch (error) {
    req.log.error({ error }, "Card & Pass registration request listing failed");
    res.status(500).json({ error: "Could not load registration requests." });
  }
});

router.get("/registration-requests/related-vehicles", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId) {
    res.status(403).json({ error: "Only the assigned Site Admin can search related vehicles." }); return;
  }
  const employeeCode = typeof req.query.employeeCode === "string" ? req.query.employeeCode.trim() : "";
  const apartmentCode = typeof req.query.apartmentCode === "string" ? req.query.apartmentCode.trim() : "";
  if (Boolean(employeeCode) === Boolean(apartmentCode) || (employeeCode.length > 80 || apartmentCode.length > 80)) {
    res.status(400).json({ error: "Search by exactly one employee code or apartment code." }); return;
  }
  const identityColumn = employeeCode ? ticketsTable.employeeCode : ticketsTable.apartmentCode;
  const identityValue = employeeCode || apartmentCode;
  try {
    const tickets = await db.select({
      id: ticketsTable.id,
      ticketNumber: ticketsTable.ticketNumber,
      plateNumber: ticketsTable.plateNumber,
      vehicleType: ticketsTable.vehicleType,
      status: ticketsTable.status,
      membershipStatus: ticketsTable.membershipStatus,
      startsAt: ticketsTable.startsAt,
      expiresAt: ticketsTable.expiresAt,
      parkingUserType: ticketsTable.parkingUserType,
      employeeCode: ticketsTable.employeeCode,
      apartmentCode: ticketsTable.apartmentCode,
    }).from(ticketsTable).where(and(
      eq(ticketsTable.lotId, req.auth.parkingLotId),
      eq(ticketsTable.ticketType, "monthly"),
      sql`lower(${identityColumn}) = lower(${identityValue})`,
    )).orderBy(desc(ticketsTable.createdAt), desc(ticketsTable.id));
    res.setHeader("Cache-Control", "no-store");
    res.json(tickets);
  } catch (error) {
    req.log.error({ error }, "Related card-pass vehicle search failed");
    res.status(500).json({ error: "Could not search related vehicles." });
  }
});

router.get("/registration-requests/notifications", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId) {
    res.status(403).json({ error: "Only an assigned Site Admin can view these notifications." }); return;
  }
  const notifications = await db.select({
    id: notificationsTable.id,
    title: notificationsTable.title,
    message: notificationsTable.message,
    type: notificationsTable.type,
    isRead: notificationsTable.isRead,
    linkTo: notificationsTable.linkTo,
    createdAt: notificationsTable.createdAt,
  }).from(notificationsTable).where(eq(notificationsTable.userId, req.auth.userId))
    .orderBy(desc(notificationsTable.createdAt)).limit(30);
  res.setHeader("Cache-Control", "no-store");
  res.json(notifications);
});

const notificationFiltersInput = z.object({
  read: z.enum(["all", "unread", "read"]),
  fromDate: z.string().date().nullable(),
  toDate: z.string().date().nullable(),
});

router.get("/registration-requests/notification-filters", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId) {
    res.status(403).json({ error: "Only an assigned Site Admin can view these preferences." }); return;
  }
  try {
    const [preferences] = await db.select().from(cardPassNotificationPreferencesTable)
      .where(eq(cardPassNotificationPreferencesTable.userId, req.auth.userId)).limit(1);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      read: preferences?.readFilter ?? "all",
      fromDate: preferences?.fromDate ?? "",
      toDate: preferences?.toDate ?? "",
    });
  } catch (error) {
    req.log.error({ error }, "Card & Pass notification filter preferences load failed");
    res.status(500).json({ error: "Could not load notification filter preferences." });
  }
});

router.put("/registration-requests/notification-filters", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId) {
    res.status(403).json({ error: "Only an assigned Site Admin can update these preferences." }); return;
  }
  const input = notificationFiltersInput.safeParse(req.body);
  if (!input.success) {
    req.log.warn({ issues: input.error.issues }, "Invalid card-pass notification filter preference request");
    res.status(400).json({ error: "Invalid notification filter preferences." }); return;
  }
  try {
    const [saved] = await db.insert(cardPassNotificationPreferencesTable).values({
      userId: req.auth.userId,
      readFilter: input.data.read,
      fromDate: input.data.fromDate,
      toDate: input.data.toDate,
    }).onConflictDoUpdate({
      target: cardPassNotificationPreferencesTable.userId,
      set: {
        readFilter: input.data.read,
        fromDate: input.data.fromDate,
        toDate: input.data.toDate,
        updatedAt: new Date(),
      },
    }).returning();
    res.setHeader("Cache-Control", "no-store");
    res.json({
      read: saved.readFilter,
      fromDate: saved.fromDate ?? "",
      toDate: saved.toDate ?? "",
    });
  } catch (error) {
    req.log.error({ error }, "Card & Pass notification filter preferences save failed");
    res.status(500).json({ error: "Could not save notification filter preferences." });
  }
});

router.patch("/registration-requests/notifications/:id", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId) {
    res.status(403).json({ error: "Only an assigned Site Admin can update these notifications." });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ error: "Invalid notification ID." });
    return;
  }
  const input = UpdateCardPassNotificationReadStatusBody.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: "A boolean isRead value is required." });
    return;
  }
  try {
    const [updated] = await db.update(notificationsTable)
      .set({ isRead: input.data.isRead ? 1 : 0 })
      .where(and(
        eq(notificationsTable.id, id),
        eq(notificationsTable.userId, req.auth.userId),
      ))
      .returning({ id: notificationsTable.id, isRead: notificationsTable.isRead });
    if (!updated) {
      res.status(404).json({ error: "Notification not found for this user." });
      return;
    }
    res.json(UpdateCardPassNotificationReadStatusResponse.parse(updated));
  } catch (error) {
    req.log.error({ err: error, notificationId: id }, "updateCardPassNotificationReadStatus error");
    res.status(500).json({ error: "Could not update notification read status." });
  }
});

router.get("/registration-requests/:id/history", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "partner_admin", "lot_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "This portal cannot view registration request history." }); return;
  }
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Invalid request ID." }); return; }
  const [registration] = await db.select().from(cardPassRegistrationRequestsTable)
    .where(eq(cardPassRegistrationRequestsTable.id, id)).limit(1);
  if (!registration) { res.status(404).json({ error: "Registration request not found." }); return; }
  if (req.auth.role === "lot_admin" && registration.lotId !== req.auth.parkingLotId
    || req.auth.role === "partner_admin" && (registration.partnerId !== req.auth.partnerId
      || !req.auth.allowedLotIds.includes(registration.lotId))) {
    res.status(403).json({ error: "This request is outside the assigned scope." }); return;
  }
  const logs = await db.select().from(apiAuditLogsTable).where(and(
    eq(apiAuditLogsTable.resource, "card_pass_registration_request"),
    eq(apiAuditLogsTable.resourceId, String(id)),
  )).orderBy(asc(apiAuditLogsTable.createdAt), asc(apiAuditLogsTable.id));
  const actorIds = [...new Set(logs.flatMap((log) => log.actorUserId ? [log.actorUserId] : []))];
  const actors = actorIds.length
    ? await db.select({ id: usersTable.id, name: usersTable.name }).from(usersTable).where(inArray(usersTable.id, actorIds))
    : [];
  const actorById = new Map(actors.map((actor) => [actor.id, actor.name]));
  const policyIds = [...new Set([
    registration.policyId,
    registration.proposedPolicyId,
    ...logs.flatMap((log) => {
      try {
        const detail = JSON.parse(log.outcome) as Record<string, unknown>;
        return [detail.policyId, detail.originalPolicyId, detail.proposedPolicyId]
          .filter((value): value is number => Number.isInteger(value));
      } catch { return []; }
    }),
  ].filter((value): value is number => Number.isInteger(value)))];
  const policyRows = policyIds.length
    ? await db.select({ id: cardPassPoliciesTable.id, name: cardPassPoliciesTable.name })
      .from(cardPassPoliciesTable).where(inArray(cardPassPoliciesTable.id, policyIds))
    : [];
  const policyNameById = new Map(policyRows.map((policy) => [policy.id, policy.name]));
  res.setHeader("Cache-Control", "no-store");
  res.json(logs.map((log) => {
    let details: Record<string, unknown> = {};
    try { details = JSON.parse(log.outcome) as Record<string, unknown>; } catch { /* keep empty details */ }
    const isPolicyProposal = log.action === "card_pass.registration_policy_proposed";
    const isPolicyApproval = log.action === "card_pass.registration_policy_proposal_approved";
    const isPolicyReviewRequired = log.action === "card_pass.registration_policy_review_required";
    const oldPolicyId = Number.isInteger(details.originalPolicyId) ? Number(details.originalPolicyId)
      : isPolicyReviewRequired && Number.isInteger(details.policyId) ? Number(details.policyId) : null;
    const newPolicyId = Number.isInteger(details.proposedPolicyId) ? Number(details.proposedPolicyId)
      : (isPolicyProposal || isPolicyApproval) && Number.isInteger(details.policyId) ? Number(details.policyId) : null;
    return {
      id: log.id,
      action: log.action.replace(/^card_pass\./, ""),
      actorUserId: log.actorUserId,
      actorName: log.actorUserId ? actorById.get(log.actorUserId) ?? "Tài khoản đã xóa" : "Hệ thống",
      occurredAt: log.createdAt,
      details: {
        ...details,
        policyBefore: oldPolicyId ? { id: oldPolicyId, name: String(details.originalPolicyName ?? policyNameById.get(oldPolicyId) ?? "Chính sách không còn tồn tại") } : null,
        policyAfter: newPolicyId ? { id: newPolicyId, name: String(details.policyName ?? policyNameById.get(newPolicyId) ?? "Chính sách không còn tồn tại") } : null,
        credentialBefore: details.credentialBefore ?? maskCardPassCredential(registration.cardNumber ?? registration.rfid),
        credentialAfter: details.credentialAfter ?? maskCardPassCredential(registration.cardNumber ?? registration.rfid),
        credentialTypeBefore: details.credentialTypeBefore ?? registration.credentialType,
        credentialTypeAfter: details.credentialTypeAfter ?? registration.credentialType,
      },
    };
  }));
});

router.post("/registration-requests", async (req, res): Promise<void> => {
  if (!req.auth || !["partner_admin", "lot_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Only Partner or Site Admin can submit a registration request." }); return;
  }
  const idempotencyKey = z.string().uuid().safeParse(req.get("Idempotency-Key"));
  if (!idempotencyKey.success) { res.status(400).json({ error: "A valid Idempotency-Key header is required." }); return; }
  const requestCode = `CPR-${idempotencyKey.data.replaceAll("-", "").toUpperCase()}`;
  try {
    const [existing] = await db.select().from(cardPassRegistrationRequestsTable)
      .where(and(eq(cardPassRegistrationRequestsTable.requestCode, requestCode), eq(cardPassRegistrationRequestsTable.createdBy, req.auth.userId)))
      .limit(1);
    if (existing) {
      const inScope = req.auth.role === "partner_admin"
        ? existing.partnerId === req.auth.partnerId && req.auth.allowedLotIds.includes(existing.lotId)
        : existing.lotId === req.auth.parkingLotId;
      if (!inScope) { res.status(403).json({ error: "This request is outside the assigned portal scope." }); return; }
      res.status(200).json(existing); return;
    }
  } catch (error) {
    req.log.error({ error }, "Card & Pass idempotency lookup failed");
    res.status(500).json({ error: "Could not check registration request status." }); return;
  }
  const parsed = registrationRequestInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  try {
    const [lot] = await db.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId, siteType: parkingLotsTable.siteType })
      .from(parkingLotsTable).where(eq(parkingLotsTable.id, parsed.data.lotId)).limit(1);
    if (!lot) { res.status(404).json({ error: "Parking lot not found." }); return; }
    if (!isRegistrantCategoryEligible(lot.siteType, parsed.data.parkingUserType)) {
      res.status(400).json({ error: "This registration category is not available for the parking site's type." }); return;
    }
    if (req.auth.role === "partner_admin"
      && (lot.partnerId !== req.auth.partnerId || !req.auth.allowedLotIds.includes(lot.id))) {
      res.status(403).json({ error: "This parking lot is outside the assigned partner scope." }); return;
    }
    if (req.auth.role === "lot_admin" && lot.id !== req.auth.parkingLotId) {
      res.status(403).json({ error: "This parking lot is outside the assigned site scope." }); return;
    }
    let request: typeof cardPassRegistrationRequestsTable.$inferSelect;
    try {
      const allPolicies = await db.select().from(cardPassPoliciesTable);
      const matching = allPolicies.filter((policy) =>
        policy.enabled && policy.vehicleType === parsed.data.vehicleType
        && (policy.allowedLotIds.length === 0 || policy.allowedLotIds.includes(lot.id))
        && policy.termMonths === parsed.data.termMonths
        && Number(policy.monthlyFee) === parsed.data.monthlyFee
        && (!policy.allowedZones.length || (!!parsed.data.zone && policy.allowedZones.includes(parsed.data.zone))));
      const groupCode = parsed.data.parkingUserType === "employee"
        ? parsed.data.employeeCode?.trim()
        : parsed.data.parkingUserType === "resident" ? parsed.data.apartmentCode?.trim() : undefined;
      const groupField = parsed.data.parkingUserType === "employee" ? "employee" : "apartment";
      const uniqueMatchingPolicy = matching.length === 1 ? matching[0] : undefined;
      const created = await db.transaction(async (tx) => {
        const idempotencyLockKey = `card-pass-idempotency:${req.auth!.userId}:${requestCode}`;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${idempotencyLockKey}))`);
        const [existingRequest] = await tx.select().from(cardPassRegistrationRequestsTable).where(and(
          eq(cardPassRegistrationRequestsTable.requestCode, requestCode),
          eq(cardPassRegistrationRequestsTable.createdBy, req.auth!.userId),
        )).limit(1);
        if (existingRequest) return { request: existingRequest, alreadyExists: true };
        let policyId = uniqueMatchingPolicy?.id ?? null;
        if (groupCode && uniqueMatchingPolicy) {
          const [policy] = await tx.select().from(cardPassPoliciesTable)
            .where(eq(cardPassPoliciesTable.id, uniqueMatchingPolicy.id)).for("update").limit(1);
          if (!policy || !policy.enabled || policy.vehicleType !== parsed.data.vehicleType
            || policy.termMonths !== parsed.data.termMonths
            || Number(policy.monthlyFee) !== parsed.data.monthlyFee
            || (policy.allowedLotIds.length > 0 && !policy.allowedLotIds.includes(lot.id))
            || (policy.allowedZones.length > 0 && (!parsed.data.zone || !policy.allowedZones.includes(parsed.data.zone)))) {
            return { error: "Chính sách đăng ký vừa thay đổi; hãy tải lại và thử lại." };
          }
          policyId = policy.id;
          const groupLimit = groupField === "employee" ? policy.maxVehiclesPerEmployee : policy.maxVehiclesPerApartment;
          if (groupLimit > 0) {
            const lockKey = `card-pass-group:${lot.id}:${groupField}:${groupCode.toLocaleUpperCase("vi-VN")}`;
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
            const today = vietnamDate();
            const ticketGroup = await tx.select({ total: count() }).from(ticketsTable).where(and(
              eq(ticketsTable.lotId, lot.id),
              activeMonthlyPassOn(today),
              sql`lower(${groupField === "employee" ? ticketsTable.employeeCode : ticketsTable.apartmentCode}) = lower(${groupCode})`,
            ));
            const requestGroup = await tx.select({ total: count() }).from(cardPassRegistrationRequestsTable).where(and(
              eq(cardPassRegistrationRequestsTable.lotId, lot.id),
              groupField === "employee"
                ? eq(cardPassRegistrationRequestsTable.employeeCode, groupCode)
                : eq(cardPassRegistrationRequestsTable.apartmentCode, groupCode),
              inArray(cardPassRegistrationRequestsTable.status, ["submitted", "approved", "policy_review"]),
              isNull(cardPassRegistrationRequestsTable.ticketId),
            ));
            if (Number(ticketGroup[0]?.total ?? 0) + Number(requestGroup[0]?.total ?? 0) >= groupLimit) {
              return { error: `Đã đạt hạn mức ${groupLimit} xe theo ${groupField === "employee" ? "mã nhân viên" : "căn hộ"}.` };
            }
          }
        }
        const [request] = await tx.insert(cardPassRegistrationRequestsTable).values({
          requestCode,
          credentialType: parsed.data.credentialType,
          partnerId: lot.partnerId,
          lotId: lot.id,
          createdBy: req.auth!.userId,
          parkingUserType: parsed.data.parkingUserType,
          employeeCode: parsed.data.parkingUserType === "employee" ? parsed.data.employeeCode!.trim() : null,
          department: parsed.data.department?.trim() || null,
          apartmentCode: parsed.data.parkingUserType === "resident" ? parsed.data.apartmentCode!.trim() : null,
          residencyType: parsed.data.parkingUserType === "resident" ? parsed.data.residencyType! : null,
          affiliationCode: parsed.data.affiliationCode?.trim() || null,
          affiliationUnit: parsed.data.affiliationUnit?.trim() || null,
          relationshipValidUntil: parsed.data.relationshipValidUntil || null,
          verificationSource: parsed.data.verificationSource,
          verificationIssuer: parsed.data.verificationIssuer,
          plateNumber: parsed.data.plateNumber.toUpperCase(),
          vehicleType: parsed.data.vehicleType,
          ownerName: parsed.data.ownerName,
          ownerPhone: parsed.data.ownerPhone,
          cardNumber: parsed.data.cardNumber || null,
          rfid: parsed.data.rfid || null,
          zone: parsed.data.zone || null,
          startsAt: parsed.data.startsAt,
          termMonths: parsed.data.termMonths,
          monthlyFee: String(parsed.data.monthlyFee),
          policyId,
        }).returning();
        return { request, alreadyExists: false };
      });
      if ("error" in created) { res.status(409).json({ error: created.error }); return; }
      request = created.request;
      if (created.alreadyExists) { res.status(200).json(request); return; }
    } catch (insertError) {
      const [racedRequest] = await db.select().from(cardPassRegistrationRequestsTable)
        .where(and(eq(cardPassRegistrationRequestsTable.requestCode, requestCode), eq(cardPassRegistrationRequestsTable.createdBy, req.auth.userId)))
        .limit(1);
      if (racedRequest) { res.status(200).json(racedRequest); return; }
      throw insertError;
    }
    await db.insert(apiAuditLogsTable).values({
      actorUserId: req.auth.userId, action: "card_pass.registration_submitted",
      resource: "card_pass_registration_request", resourceId: String(request.id),
      outcome: JSON.stringify({ requestCode: request.requestCode, lotId: request.lotId, status: request.status }),
      ipAddress: req.ip ?? null,
    });
    res.status(201).json(request);
  } catch (error) {
    req.log.error({ error }, "Card & Pass registration request creation failed");
    res.status(500).json({ error: "Could not submit registration request." });
  }
});

router.get("/registration-requests/submission-status", async (req, res): Promise<void> => {
  if (!req.auth || !["partner_admin", "lot_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Only Partner or Site Admin can check a registration submission." }); return;
  }
  const idempotencyKey = z.string().uuid().safeParse(req.get("Idempotency-Key"));
  if (!idempotencyKey.success) { res.status(400).json({ error: "A valid Idempotency-Key header is required." }); return; }
  const requestCode = `CPR-${idempotencyKey.data.replaceAll("-", "").toUpperCase()}`;
  const [request] = await db.select().from(cardPassRegistrationRequestsTable)
    .where(and(eq(cardPassRegistrationRequestsTable.requestCode, requestCode), eq(cardPassRegistrationRequestsTable.createdBy, req.auth.userId)))
    .limit(1);
  res.setHeader("Cache-Control", "no-store");
  res.json({ state: request ? "received" : "not_found", request: request ?? null });
});

router.patch("/registration-requests/:id/review", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "lot_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Only Super Admin or the assigned Site Admin can review requests." }); return;
  }
  const id = Number(req.params.id);
  const parsed = z.object({
    decision: z.enum(["approved", "rejected"]),
    note: z.string().trim().max(500).optional(),
  }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) {
    res.status(400).json({ error: "Invalid request ID or review decision." }); return;
  }
  const [existing] = await db.select().from(cardPassRegistrationRequestsTable)
    .where(eq(cardPassRegistrationRequestsTable.id, id)).limit(1);
  if (!existing) { res.status(404).json({ error: "Registration request not found." }); return; }
  if (req.auth.role === "lot_admin" && existing.lotId !== req.auth.parkingLotId) {
    res.status(403).json({ error: "This request is outside the assigned site scope." }); return;
  }
  if (!parsed.data.note) {
    res.status(400).json({ error: "A review reason is required before approving or rejecting this request." }); return;
  }
  if (existing.status === "submitted" && parsed.data.decision === "approved" && req.auth.role === "super_admin"
    && !(await getSensitiveAccess(req.auth.userId)).ownerData) {
    res.status(403).json({ error: "Owner-data permission is required to review verification evidence." }); return;
  }
  if (existing.status === "submitted" && parsed.data.decision === "approved"
    && (!existing.verificationSource || !existing.verificationIssuer)) {
    res.status(409).json({ error: "The applicant must provide a verification source and issuing organization before approval." }); return;
  }
  if (existing.status === "policy_review" && existing.proposedPolicyId) {
    try {
      const result = await db.transaction(async (tx) => {
        const [request] = await tx.select().from(cardPassRegistrationRequestsTable)
          .where(eq(cardPassRegistrationRequestsTable.id, id)).for("update").limit(1);
        if (!request || request.status !== "policy_review" || request.ticketId) {
          return { error: "This policy proposal is no longer pending review.", status: 409 as const };
        }
        if (!request.proposedPolicyId) {
          return { error: "This request is not awaiting a replacement policy proposal.", status: 409 as const };
        }
        if (request.policyProposedBy === req.auth!.userId) {
          return { error: "A different authorized reviewer must approve or reject the policy change.", status: 409 as const };
        }
        const [policy] = await tx.select().from(cardPassPoliciesTable)
          .where(eq(cardPassPoliciesTable.id, request.proposedPolicyId)).for("update").limit(1);
        if (!policy || !policy.enabled || policy.vehicleType !== request.vehicleType
          || (policy.allowedLotIds.length > 0 && !policy.allowedLotIds.includes(request.lotId))
          || (policy.allowedZones.length > 0 && (!request.zone || !policy.allowedZones.includes(request.zone)))) {
          return { error: "The proposed policy changed or is no longer valid for this request. Submit a new proposal.", status: 409 as const };
        }
        const approved = parsed.data.decision === "approved";
        const [updated] = await tx.update(cardPassRegistrationRequestsTable).set({
          status: approved ? "approved" : "policy_review",
          ...(approved ? {
            policyId: policy.id,
            monthlyFee: String(policy.monthlyFee),
            termMonths: policy.termMonths,
          } : {}),
          reviewedBy: req.auth!.userId,
          reviewNote: approved
            ? `Replacement policy approved${parsed.data.note ? `: ${parsed.data.note}` : ""}. Proposal reason: ${request.policyProposalReason ?? "—"}`
            : `Replacement policy rejected. ${parsed.data.note ?? "No additional note."}`,
          reviewedAt: new Date(),
          proposedPolicyId: null,
          policyProposalReason: null,
          policyProposedBy: null,
          policyProposedAt: null,
        }).where(and(
          eq(cardPassRegistrationRequestsTable.id, id),
          eq(cardPassRegistrationRequestsTable.status, "policy_review"),
        )).returning();
        if (!updated) return { error: "This policy proposal is no longer pending review.", status: 409 as const };
        await tx.insert(apiAuditLogsTable).values({
          actorUserId: req.auth!.userId,
          action: `card_pass.registration_policy_proposal_${parsed.data.decision}`,
          resource: "card_pass_registration_request",
          resourceId: String(id),
          outcome: JSON.stringify({
            requestCode: request.requestCode,
            proposalBy: request.policyProposedBy,
            proposalReason: request.policyProposalReason,
            policyId: policy.id,
            decision: parsed.data.decision,
            originalFee: request.monthlyFee,
            originalTermMonths: request.termMonths,
            approvedFee: approved ? policy.monthlyFee : null,
            approvedTermMonths: approved ? policy.termMonths : null,
            reviewNote: parsed.data.note ?? null,
            credentialChanged: false,
          }),
          ipAddress: req.ip ?? null,
        });
        if (!approved) {
          const recipients = await tx.select({ id: usersTable.id }).from(usersTable).where(and(
            eq(usersTable.role, "lot_admin"),
            eq(usersTable.parkingLotId, request.lotId),
            eq(usersTable.status, "active"),
          ));
          if (recipients.length) {
            await tx.insert(notificationsTable).values(recipients.map((recipient) => ({
              userId: recipient.id,
              title: "Đề xuất chính sách bị từ chối",
              message: `${request.requestCode}: ${parsed.data.note}`,
              type: "warning",
              isRead: 0,
              linkTo: `/lot/card-pass/requests?requestId=${request.id}&showHistory=1`,
            })));
          }
        }
        return { request: updated };
      });
      if ("error" in result) { res.status(result.status ?? 409).json({ error: result.error }); return; }
      res.json(result.request);
      return;
    } catch (error) {
      req.log.error({ error, requestId: id }, "Card & Pass policy proposal review failed");
      res.status(500).json({ error: "Could not review the replacement policy." });
      return;
    }
  }
  if (existing.status !== "submitted") { res.status(409).json({ error: "This request has already been reviewed." }); return; }
  const [updated] = await db.update(cardPassRegistrationRequestsTable).set({
    status: parsed.data.decision, reviewedBy: req.auth.userId,
    reviewNote: parsed.data.note ?? null, reviewedAt: new Date(),
  }).where(and(eq(cardPassRegistrationRequestsTable.id, id), eq(cardPassRegistrationRequestsTable.status, "submitted")))
    .returning();
  if (!updated) { res.status(409).json({ error: "This request has already been reviewed." }); return; }
  await db.insert(apiAuditLogsTable).values({
    actorUserId: req.auth.userId, action: `card_pass.registration_${parsed.data.decision}`,
    resource: "card_pass_registration_request", resourceId: String(id),
    outcome: JSON.stringify({ status: updated.status, note: updated.reviewNote }),
    ipAddress: req.ip ?? null,
  });
  res.json(updated);
});

router.post("/registration-requests/:id/policy-proposal", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin") {
    res.status(403).json({ error: "Only the assigned Site Admin can propose a replacement policy." }); return;
  }
  const id = Number(req.params.id);
  const parsed = z.object({
    policyId: z.number().int().positive(),
    reason: z.string().trim().min(5).max(500),
  }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) {
    res.status(400).json({ error: parsed.success ? "Invalid request ID." : parsed.error.message }); return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [request] = await tx.select().from(cardPassRegistrationRequestsTable)
        .where(eq(cardPassRegistrationRequestsTable.id, id)).for("update").limit(1);
      if (!request) return { error: "Registration request not found.", status: 404 as const };
      if (request.lotId !== req.auth!.parkingLotId) return { error: "This request is outside the assigned site scope.", status: 403 as const };
      if (request.status !== "policy_review" || request.ticketId) {
        return { error: "This request is not awaiting a replacement policy proposal.", status: 409 as const };
      }
      if (request.proposedPolicyId) {
        return {
          error: "This request already has a pending policy proposal.",
          code: "CARD_PASS_PROPOSAL_ALREADY_PENDING" as const,
          status: 409 as const,
        };
      }
      const [policy] = await tx.select().from(cardPassPoliciesTable)
        .where(eq(cardPassPoliciesTable.id, parsed.data.policyId)).for("update").limit(1);
      if (!policy || !policy.enabled || policy.vehicleType !== request.vehicleType
        || (policy.allowedLotIds.length > 0 && !policy.allowedLotIds.includes(request.lotId))
        || (policy.allowedZones.length > 0 && (!request.zone || !policy.allowedZones.includes(request.zone)))) {
        return { error: "Choose an active policy available for this vehicle, lot, and zone.", status: 400 as const };
      }
      const priorPolicies = await tx.select().from(cardPassPoliciesTable)
        .where(eq(cardPassPoliciesTable.vehicleType, request.vehicleType));
      const priorMatches = priorPolicies.filter((candidate) =>
        candidate.id !== policy.id
        && candidate.termMonths === request.termMonths
        && Number(candidate.monthlyFee) === Number(request.monthlyFee)
        && (candidate.allowedLotIds.length === 0 || candidate.allowedLotIds.includes(request.lotId))
        && (!candidate.allowedZones.length || (!!request.zone && candidate.allowedZones.includes(request.zone))));
      const originalPolicyId = request.policyId ?? (priorMatches.length === 1 ? priorMatches[0].id : null);
      const [updated] = await tx.update(cardPassRegistrationRequestsTable).set({
        proposedPolicyId: policy.id,
        policyProposalReason: parsed.data.reason,
        policyProposedBy: req.auth!.userId,
        policyProposedAt: new Date(),
      }).where(and(
        eq(cardPassRegistrationRequestsTable.id, id),
        eq(cardPassRegistrationRequestsTable.status, "policy_review"),
        isNull(cardPassRegistrationRequestsTable.ticketId),
        isNull(cardPassRegistrationRequestsTable.proposedPolicyId),
      )).returning();
      if (!updated) return {
        error: "This request already has a pending policy proposal.",
        code: "CARD_PASS_PROPOSAL_ALREADY_PENDING" as const,
        status: 409 as const,
      };
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId,
        action: "card_pass.registration_policy_proposed",
        resource: "card_pass_registration_request",
        resourceId: String(id),
        outcome: JSON.stringify({
          requestCode: request.requestCode,
          policyId: policy.id,
          originalPolicyId,
          originalPolicyName: priorMatches.find((candidate) => candidate.id === originalPolicyId)?.name ?? null,
          proposedPolicyId: policy.id,
          policyName: policy.name,
          reason: parsed.data.reason,
          originalMonthlyFee: request.monthlyFee,
          originalTermMonths: request.termMonths,
          proposedMonthlyFee: policy.monthlyFee,
          proposedTermMonths: policy.termMonths,
          credentialChanged: false,
          credentialBefore: maskCardPassCredential(request.cardNumber ?? request.rfid),
          credentialAfter: maskCardPassCredential(request.cardNumber ?? request.rfid),
          credentialTypeBefore: request.credentialType,
          credentialTypeAfter: request.credentialType,
        }),
        ipAddress: req.ip ?? null,
      });
      return { request: updated };
    });
    if ("error" in result) {
      res.status(result.status ?? 409).json({
        error: result.error,
        ...("code" in result ? { code: result.code } : {}),
      });
      return;
    }
    res.status(200).json(result.request);
  } catch (error) {
    req.log.error({ error, requestId: id }, "Card & Pass replacement policy proposal failed");
    res.status(500).json({ error: "Could not submit a replacement policy proposal." });
  }
});

router.post("/registration-requests/:id/issue", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin") {
    res.status(403).json({ error: "Only the assigned Site Admin can issue an approved request." }); return;
  }
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Invalid request ID." }); return; }

  try {
    const result = await db.transaction(async (tx) => {
      const [request] = await tx.select().from(cardPassRegistrationRequestsTable)
        .where(eq(cardPassRegistrationRequestsTable.id, id)).for("update").limit(1);
      if (!request) return { status: 404 as const, error: "Registration request not found." };
      if (request.lotId !== req.auth!.parkingLotId) return { status: 403 as const, error: "This request is outside the assigned site scope." };
      if (request.status === "issued" && request.ticketId) {
        const [ticket] = await tx.select().from(ticketsTable).where(eq(ticketsTable.id, request.ticketId)).limit(1);
        if (!ticket) return { status: 409 as const, error: "Issued request is missing its linked ticket." };
        return { status: 200 as const, request, ticket, alreadyIssued: true };
      }
      if (request.status !== "approved" || request.ticketId) {
        return { status: 409 as const, error: "Only an approved, not-yet-issued request can be issued." };
      }
      if (!request.verificationSource || !request.verificationIssuer) {
        return { status: 409 as const, error: "Verification evidence is required before issuing this long-term pass." };
      }
      const today = vietnamDate();
      const requestedExpiresAt = request.relationshipValidUntil && request.relationshipValidUntil < addMonths(request.startsAt, request.termMonths)
        ? request.relationshipValidUntil
        : addMonths(request.startsAt, request.termMonths);
      if (requestedExpiresAt < today || (request.relationshipValidUntil && request.relationshipValidUntil < today)) {
        return { status: 409 as const, error: "Thời hạn đăng ký đã hết. Cập nhật hồ sơ và gửi yêu cầu cấp thẻ mới." };
      }
      const markPolicyReview = async (reason: string) => {
        await tx.update(cardPassRegistrationRequestsTable).set({
          status: "policy_review",
          reviewNote: reason,
          reviewedBy: req.auth!.userId,
          reviewedAt: new Date(),
        }).where(and(
          eq(cardPassRegistrationRequestsTable.id, id),
          eq(cardPassRegistrationRequestsTable.status, "approved"),
          isNull(cardPassRegistrationRequestsTable.ticketId),
        ));
        await tx.insert(apiAuditLogsTable).values({
          actorUserId: req.auth!.userId,
          action: "card_pass.registration_policy_review_required",
          resource: "card_pass_registration_request",
          resourceId: String(id),
          outcome: JSON.stringify({
            requestCode: request.requestCode,
            reason,
            policyId: request.policyId,
            originalMonthlyFee: request.monthlyFee,
            originalTermMonths: request.termMonths,
            ticketCreated: false,
          }),
          ipAddress: req.ip ?? null,
        });
        return { status: 409 as const, error: reason };
      };

      const [activeDuplicate] = await tx.select({ id: ticketsTable.id }).from(ticketsTable).where(and(
        eq(ticketsTable.lotId, request.lotId),
        eq(ticketsTable.plateNumber, request.plateNumber),
        activeMonthlyPassOn(today),
      )).limit(1);
      if (activeDuplicate) return { status: 409 as const, error: "An active monthly pass already exists for this vehicle at this lot." };

      const policies = request.policyId
        ? await tx.select().from(cardPassPoliciesTable).where(eq(cardPassPoliciesTable.id, request.policyId))
        : await tx.select().from(cardPassPoliciesTable).where(eq(cardPassPoliciesTable.vehicleType, request.vehicleType));
      const applicablePolicies = policies.filter((policy) =>
        policy.vehicleType === request.vehicleType
        && (policy.allowedLotIds.length === 0 || policy.allowedLotIds.includes(request.lotId)));
      const matchingPolicies = applicablePolicies.filter((policy) =>
        policy.termMonths === request.termMonths &&
        Number(policy.monthlyFee) === Number(request.monthlyFee) &&
        (!policy.allowedZones.length || (request.zone && policy.allowedZones.includes(request.zone))));
      const enabledMatchingPolicies = matchingPolicies.filter((policy) => policy.enabled);
      if ((request.policyId || applicablePolicies.length) && enabledMatchingPolicies.length !== 1) {
        return markPolicyReview("Chính sách đã duyệt không còn khớp hoặc đã bị tắt. Yêu cầu được chuyển sang cần rà soát chính sách.");
      }
      let policy = enabledMatchingPolicies[0];
      if (policy) {
        const [lockedPolicy] = await tx.select().from(cardPassPoliciesTable)
          .where(eq(cardPassPoliciesTable.id, policy.id)).for("update").limit(1);
        if (!lockedPolicy || !lockedPolicy.enabled
          || lockedPolicy.vehicleType !== request.vehicleType
          || (lockedPolicy.allowedLotIds.length > 0 && !lockedPolicy.allowedLotIds.includes(request.lotId))
          || lockedPolicy.termMonths !== request.termMonths
          || Number(lockedPolicy.monthlyFee) !== Number(request.monthlyFee)
          || (lockedPolicy.allowedZones.length > 0 && (!request.zone || !lockedPolicy.allowedZones.includes(request.zone)))) {
          return markPolicyReview("Chính sách vừa thay đổi trong lúc cấp vé. Yêu cầu được chuyển sang cần rà soát chính sách.");
        }
        policy = lockedPolicy;
        const [activePasses] = await tx.select({ total: count() }).from(ticketsTable).where(sql`
          card_pass_policy_id = ${policy.id}
          AND ticket_type = 'monthly'
          AND status = 'active'
          AND membership_status = 'active'
          AND (starts_at IS NULL OR starts_at <= ${today})
          AND (expires_at IS NULL OR expires_at >= ${today})
          AND (relationship_valid_until IS NULL OR relationship_valid_until >= ${today})
        `);
        if (activePasses.total >= policy.maxVehicles) {
          return { status: 409 as const, error: "This pass policy has reached its active vehicle limit." };
        }
        const groupField = request.parkingUserType === "employee" ? "employee"
          : request.parkingUserType === "resident" ? "apartment" : null;
        const groupCode = groupField === "employee" ? request.employeeCode
          : groupField === "apartment" ? request.apartmentCode : null;
        const groupLimit = groupField === "employee" ? lockedPolicy.maxVehiclesPerEmployee
          : groupField === "apartment" ? lockedPolicy.maxVehiclesPerApartment : null;
        if (groupField && groupCode && groupLimit) {
          const lockKey = `card-pass-group:${request.lotId}:${groupField}:${groupCode.toLocaleUpperCase("vi-VN")}`;
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
          const ticketGroup = await tx.select({ total: count() }).from(ticketsTable).where(and(
            eq(ticketsTable.lotId, request.lotId),
            activeMonthlyPassOn(today),
            groupField === "employee" ? eq(ticketsTable.employeeCode, groupCode) : eq(ticketsTable.apartmentCode, groupCode),
          ));
          const requestGroup = await tx.select({ total: count() }).from(cardPassRegistrationRequestsTable).where(and(
            eq(cardPassRegistrationRequestsTable.lotId, request.lotId),
            groupField === "employee"
              ? sql`lower(${cardPassRegistrationRequestsTable.employeeCode}) = lower(${groupCode})`
              : sql`lower(${cardPassRegistrationRequestsTable.apartmentCode}) = lower(${groupCode})`,
            inArray(cardPassRegistrationRequestsTable.status, ["submitted", "approved", "policy_review"]),
            isNull(cardPassRegistrationRequestsTable.ticketId),
          ));
          if (Number(ticketGroup[0]?.total ?? 0) + Number(requestGroup[0]?.total ?? 0) > groupLimit) {
            return { status: 409 as const, error: `This employee or apartment has reached its limit of ${groupLimit} vehicles.` };
          }
        }
      }
      const ticketValues = {
        ticketNumber: generateTicketNumber(),
        lotId: request.lotId,
        partnerId: request.partnerId,
        plateNumber: request.plateNumber,
        vehicleType: request.vehicleType,
        ticketType: "monthly",
        cardPassPolicyId: policy?.id ?? null,
        entryTime: new Date(`${request.startsAt}T00:00:00.000Z`),
        feeAmount: request.monthlyFee,
        paymentStatus: "pending",
        status: "active",
        ownerName: request.ownerName,
        ownerPhone: request.ownerPhone,
        parkingUserType: request.parkingUserType,
        employeeCode: request.employeeCode,
        department: request.department,
        apartmentCode: request.apartmentCode,
        residencyType: request.residencyType,
        affiliationCode: request.affiliationCode,
        affiliationUnit: request.affiliationUnit,
        relationshipValidUntil: request.relationshipValidUntil,
        cardNumber: request.cardNumber,
        rfid: request.rfid,
        zone: request.zone,
        monthlyFee: request.monthlyFee,
        startsAt: request.startsAt,
        expiresAt: requestedExpiresAt,
        membershipStatus: "active",
        notes: `Issued from registration request ${request.requestCode}`,
        operatorId: req.auth!.userId,
      } as typeof ticketsTable.$inferInsert;
      const cardProblem = await inventoryCardProblem(tx, request.lotId, [request.cardNumber, request.rfid], null);
      if (cardProblem) return { status: 409 as const, error: cardProblem };
      const [ticket] = await tx.insert(ticketsTable).values(ticketValues).returning();
      await linkInventoryCards(tx, ticket, req.auth!.userId);
      const [updated] = await tx.update(cardPassRegistrationRequestsTable).set({
        status: "issued",
        ticketId: ticket.id,
        issuedBy: req.auth!.userId,
        issuedAt: new Date(),
      }).where(and(
        eq(cardPassRegistrationRequestsTable.id, id),
        eq(cardPassRegistrationRequestsTable.status, "approved"),
        isNull(cardPassRegistrationRequestsTable.ticketId),
      )).returning();
      if (!updated) {
        await tx.delete(ticketsTable).where(eq(ticketsTable.id, ticket.id));
        return { status: 409 as const, error: "This request has already been issued." };
      }
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId,
        action: "card_pass.registration_issued",
        resource: "card_pass_registration_request",
        resourceId: String(id),
        outcome: JSON.stringify({ requestCode: request.requestCode, ticketId: ticket.id, ticketNumber: ticket.ticketNumber }),
        ipAddress: req.ip ?? null,
      });
      return { status: 201 as const, request: updated, ticket, alreadyIssued: false };
    });
    if ("error" in result) { res.status(result.status).json({ error: result.error }); return; }
    res.status(result.status).json({ request: result.request, ticket: result.ticket, alreadyIssued: result.alreadyIssued });
  } catch (error) {
    req.log.error({ error, requestId: id }, "Card & Pass registration request issuance failed");
    res.status(500).json({ error: "Could not issue a ticket from this registration request." });
  }
});

const cardPassPolicyInput = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(120),
  vehicleType: z.enum(["car", "motorbike", "truck"]),
  monthlyFee: z.number().min(0).max(1000000000),
  termMonths: z.number().int().min(1).max(24),
  maxVehicles: z.number().int().min(1).max(100),
  maxVehiclesPerEmployee: z.number().int().min(1).max(100).default(1),
  maxVehiclesPerApartment: z.number().int().min(1).max(100).default(1),
  allowedLotIds: z.array(z.number().int().positive()).max(500),
  allowedZones: z.array(z.string().trim().min(1).max(40)).max(100),
  renewalWindowDays: z.number().int().min(0).max(365),
  enabled: z.boolean(),
});

router.get("/card-pass/policies", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "lot_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "Role is not allowed to view card-pass policies." }); return;
  }
  const policies = await getCardPassPolicyAvailability();
  const visible = req.auth.role === "super_admin"
    ? policies
    : policies.filter((policy) => policy.enabled &&
      (policy.allowedLotIds.length === 0 || policy.allowedLotIds.includes(req.auth!.parkingLotId ?? -1)));
  res.json(visible);
});

router.post("/card-pass/policies", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Only Super Admin can create policies." }); return; }
  const parsed = cardPassPolicyInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const lots = await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable);
  if (parsed.data.allowedLotIds.some((id) => !lots.some((lot) => lot.id === id))) {
    res.status(400).json({ error: "A selected parking lot does not exist." }); return;
  }
  try {
    const [policy] = await db.insert(cardPassPoliciesTable).values({
      ...parsed.data, monthlyFee: String(parsed.data.monthlyFee), updatedBy: req.auth.userId,
    }).returning();
    await db.insert(apiAuditLogsTable).values({ actorUserId: req.auth.userId, action: "card_pass.policy_created", resource: "card_pass_policy", resourceId: String(policy.id), outcome: JSON.stringify({ code: policy.code, enabled: policy.enabled }), ipAddress: req.ip ?? null });
    res.status(201).json(policy);
  } catch (error) {
    if (String(error).includes("unique")) { res.status(409).json({ error: "Policy code already exists." }); return; }
    throw error;
  }
});

router.patch("/card-pass/policies/:id", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Only Super Admin can update policies." }); return; }
  const id = Number(req.params.id);
  const parsed = cardPassPolicyInput.partial().safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success || Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: parsed.success ? "Provide a policy update." : parsed.error.message }); return;
  }
  if (parsed.data.allowedLotIds) {
    const lots = await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable);
    if (parsed.data.allowedLotIds.some((lotId) => !lots.some((lot) => lot.id === lotId))) {
      res.status(400).json({ error: "A selected parking lot does not exist." }); return;
    }
  }
  if (parsed.data.maxVehicles !== undefined) {
    const [activeResult] = await db.select({ total: count() }).from(ticketsTable)
      .where(and(eq(ticketsTable.cardPassPolicyId, id), activeMonthlyPassOn(vietnamDate())));
    if ((activeResult?.total ?? 0) > parsed.data.maxVehicles) {
      res.status(409).json({ error: `There are already ${activeResult.total} active passes under this policy; the limit cannot be reduced below that count.` }); return;
    }
  }
  const { monthlyFee, ...policyUpdates } = parsed.data;
  const [policy] = await db.update(cardPassPoliciesTable).set({
    ...policyUpdates,
    ...(monthlyFee === undefined ? {} : { monthlyFee: String(monthlyFee) }),
    updatedBy: req.auth.userId,
    updatedAt: new Date(),
  }).where(eq(cardPassPoliciesTable.id, id)).returning();
  if (!policy) { res.status(404).json({ error: "Policy not found." }); return; }
  await db.insert(apiAuditLogsTable).values({ actorUserId: req.auth.userId, action: "card_pass.policy_updated", resource: "card_pass_policy", resourceId: String(policy.id), outcome: JSON.stringify(parsed.data), ipAddress: req.ip ?? null });
  res.json(policy);
});

// ---------------------------------------------------------------------------
// Kho thẻ (physical card stock): register → allocate to a site → assign to a pass.
// ---------------------------------------------------------------------------
const CARD_STATUSES = ["in_stock", "allocated", "assigned", "locked", "lost", "damaged", "retired"] as const;
const BLOCKED_CARD_STATUSES = ["locked", "lost", "damaged", "retired"];
const CARD_STATUS_TEXT: Record<string, string> = {
  in_stock: "Trong kho", allocated: "Đã phân bổ về bãi", assigned: "Đang gán cho vé",
  locked: "Tạm khóa", lost: "Báo mất", damaged: "Hỏng", retired: "Đã thu hồi",
};
type CardExecutor = Pick<typeof db, "select" | "update">;

async function findInventoryCards(executor: Pick<typeof db, "select">, values: Array<string | null | undefined>) {
  const normalized = [...new Set(values.map((value) => value?.trim().toUpperCase()).filter((value): value is string => Boolean(value)))];
  if (!normalized.length) return [];
  const list = sql.join(normalized.map((value) => sql`${value}`), sql`, `);
  return executor.select().from(cardPassCardsTable).where(or(
    sql`upper(${cardPassCardsTable.cardNumber}) in (${list})`,
    sql`upper(coalesce(${cardPassCardsTable.rfid}, '')) in (${list})`,
  ));
}

/** Returns why a card number / RFID typed on a pass cannot be used, or null. Unknown cards are allowed. */
async function inventoryCardProblem(executor: Pick<typeof db, "select">, lotId: number, values: Array<string | null | undefined>, ticketId: number | null): Promise<string | null> {
  for (const card of await findInventoryCards(executor, values)) {
    if (BLOCKED_CARD_STATUSES.includes(card.status)) return `Thẻ ${card.cardNumber} đang ở trạng thái "${CARD_STATUS_TEXT[card.status]}", không gán được.`;
    if (card.lotId !== null && card.lotId !== lotId) return `Thẻ ${card.cardNumber} đã được phân bổ cho bãi khác.`;
    if (card.status === "assigned" && card.ticketId !== null && card.ticketId !== ticketId) return `Thẻ ${card.cardNumber} đang gán cho một vé tháng khác.`;
  }
  return null;
}

/** Keeps the stock in step with the card number / RFID stored on a pass. */
async function linkInventoryCards(executor: CardExecutor, ticket: typeof ticketsTable.$inferSelect, userId: number | null) {
  const now = new Date();
  const linked = await executor.select().from(cardPassCardsTable).where(eq(cardPassCardsTable.ticketId, ticket.id));
  const values = [ticket.cardNumber, ticket.rfid].map((value) => value?.trim().toUpperCase()).filter(Boolean);
  for (const card of linked) {
    const stillUsed = ticket.membershipStatus !== "cancelled" && values.some((value) => value === card.cardNumber.toUpperCase() || value === card.rfid?.toUpperCase());
    if (!stillUsed) {
      await executor.update(cardPassCardsTable).set({
        ticketId: null, assignedAt: null, updatedBy: userId, updatedAt: now,
        ...(card.status === "assigned" ? { status: "allocated" } : {}),
      }).where(eq(cardPassCardsTable.id, card.id));
    }
  }
  if (ticket.membershipStatus === "cancelled") return;
  for (const card of await findInventoryCards(executor, [ticket.cardNumber, ticket.rfid])) {
    if (BLOCKED_CARD_STATUSES.includes(card.status)) continue;
    if (card.lotId !== null && card.lotId !== ticket.lotId) continue;
    if (card.status === "assigned" && card.ticketId === ticket.id) continue;
    if (card.status === "assigned" && card.ticketId !== null) continue;
    await executor.update(cardPassCardsTable).set({
      status: "assigned", ticketId: ticket.id, lotId: ticket.lotId, partnerId: ticket.partnerId,
      assignedAt: now, updatedBy: userId, updatedAt: now,
    }).where(eq(cardPassCardsTable.id, card.id));
  }
}

async function auditCard(req: any, action: string, card: typeof cardPassCardsTable.$inferSelect, details: Record<string, unknown> = {}) {
  try {
    await db.insert(apiAuditLogsTable).values({
      actorUserId: req.auth.userId,
      action: `card_pass_card.${action}`,
      resource: "card_pass_card",
      resourceId: String(card.id),
      outcome: JSON.stringify({ cardNumber: card.cardNumber, status: card.status, lotId: card.lotId, ticketId: card.ticketId, ...details }),
      ipAddress: req.ip ?? null,
    });
  } catch (error) {
    req.log.error({ error, cardId: card.id, action }, "Card stock audit logging failed");
  }
}

function canViewCards(req: any) {
  return ["super_admin", "lot_admin", "partner_admin"].includes(req.auth?.role);
}
function cardInViewScope(req: any, card: { lotId: number | null; partnerId: number | null }) {
  if (req.auth.role === "super_admin") return true;
  if (req.auth.role === "lot_admin") return card.lotId === req.auth.parkingLotId;
  return card.lotId !== null && req.auth.allowedLotIds.includes(card.lotId) && card.partnerId === req.auth.partnerId;
}
function cardInManageScope(req: any, card: { lotId: number | null }) {
  return req.auth.role === "super_admin" || (req.auth.role === "lot_admin" && card.lotId === req.auth.parkingLotId);
}

router.get("/card-pass/cards", async (req, res): Promise<void> => {
  if (!canViewCards(req)) { res.status(403).json({ error: "Tài khoản này không xem được kho thẻ." }); return; }
  const q = typeof req.query.q === "string" ? req.query.q.trim().toUpperCase().slice(0, 80) : "";
  const status = typeof req.query.status === "string" ? req.query.status : "all";
  const lotFilter = typeof req.query.lotId === "string" ? req.query.lotId : "all";
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = 50;
  try {
    const allLots = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name, city: parkingLotsTable.city, partnerId: parkingLotsTable.partnerId })
      .from(parkingLotsTable).orderBy(asc(parkingLotsTable.name));
    const lots = req.auth!.role === "super_admin" ? allLots
      : req.auth!.role === "lot_admin" ? allLots.filter((lot) => lot.id === req.auth!.parkingLotId)
        : allLots.filter((lot) => lot.partnerId === req.auth!.partnerId && req.auth!.allowedLotIds.includes(lot.id));
    const scope: SQL[] = [];
    if (req.auth!.role !== "super_admin") {
      const ids = lots.map((lot) => lot.id);
      scope.push(ids.length ? inArray(cardPassCardsTable.lotId, ids) : sql`false`);
    }
    if (lotFilter === "none") scope.push(isNull(cardPassCardsTable.lotId));
    else if (lotFilter !== "all" && Number.isSafeInteger(Number(lotFilter))) scope.push(eq(cardPassCardsTable.lotId, Number(lotFilter)));
    const where = scope.length ? and(...scope) : undefined;
    const counts = await db.select({ status: cardPassCardsTable.status, total: count() }).from(cardPassCardsTable).where(where).groupBy(cardPassCardsTable.status);
    const filters = [...scope];
    if (status === "blocked") filters.push(inArray(cardPassCardsTable.status, ["locked", "lost", "damaged"]));
    else if (status !== "all" && (CARD_STATUSES as readonly string[]).includes(status)) filters.push(eq(cardPassCardsTable.status, status));
    if (q) filters.push(or(
      sql`upper(${cardPassCardsTable.cardNumber}) like ${`%${q}%`}`,
      sql`upper(coalesce(${cardPassCardsTable.rfid}, '')) like ${`%${q}%`}`,
      sql`upper(coalesce(${cardPassCardsTable.batchCode}, '')) like ${`%${q}%`}`,
      sql`${cardPassCardsTable.ticketId} in (select id from tickets where upper(plate_number) like ${`%${q}%`} or upper(ticket_number) like ${`%${q}%`})`,
    )!);
    const filteredWhere = filters.length ? and(...filters) : undefined;
    const [{ total }] = await db.select({ total: count() }).from(cardPassCardsTable).where(filteredWhere);
    const rows = await db.select().from(cardPassCardsTable).where(filteredWhere)
      .orderBy(desc(cardPassCardsTable.updatedAt), desc(cardPassCardsTable.id)).limit(pageSize).offset((page - 1) * pageSize);
    const ticketIds = rows.map((row) => row.ticketId).filter((id): id is number => id !== null);
    const passes = ticketIds.length ? await db.select({
      id: ticketsTable.id, ticketNumber: ticketsTable.ticketNumber, plateNumber: ticketsTable.plateNumber,
      ownerName: ticketsTable.ownerName, expiresAt: ticketsTable.expiresAt, membershipStatus: ticketsTable.membershipStatus,
    }).from(ticketsTable).where(inArray(ticketsTable.id, ticketIds)) : [];
    const sensitive = req.auth!.role === "super_admin" ? await getSensitiveAccess(req.auth!.userId) : { ownerData: true, paymentData: true };
    const passById = new Map(passes.map((pass) => [pass.id, { ...pass, ownerName: sensitive.ownerData ? pass.ownerName : null }]));
    const lotById = new Map(allLots.map((lot) => [lot.id, lot]));
    const summary = Object.fromEntries(CARD_STATUSES.map((key) => [key, 0])) as Record<string, number>;
    for (const row of counts) summary[row.status] = Number(row.total);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      items: rows.map((row) => ({
        ...row,
        lotName: row.lotId ? lotById.get(row.lotId)?.name ?? `Bãi ${row.lotId}` : null,
        pass: row.ticketId ? passById.get(row.ticketId) ?? null : null,
      })),
      total: Number(total), page, pageCount: Math.max(1, Math.ceil(Number(total) / pageSize)),
      summary: { ...summary, total: Object.values(summary).reduce((sum, value) => sum + value, 0) },
      lots: lots.map(({ id, name, city }) => ({ id, name, city })),
      canManage: req.auth!.role === "super_admin" || req.auth!.role === "lot_admin",
      canAllocate: req.auth!.role === "super_admin",
    });
  } catch (error) {
    req.log.error({ error }, "Card stock list failed");
    res.status(500).json({ error: "Không tải được kho thẻ." });
  }
});

const cardInput = z.object({
  cardNumber: z.string().trim().min(2, "Số thẻ cần ít nhất 2 ký tự.").max(40).regex(/^[A-Za-z0-9._-]+$/, "Số thẻ chỉ gồm chữ, số, dấu chấm, gạch."),
  rfid: z.string().trim().max(120).optional().nullable(),
  cardType: z.enum(["RFID", "NFC", "QR", "MAGNETIC", "PAPER"]).default("RFID"),
  lotId: z.number().int().positive().optional().nullable(),
  batchCode: z.string().trim().max(60).optional().nullable(),
  notes: z.string().trim().max(300).optional().nullable(),
});

async function resolveTargetLot(req: any, requestedLotId: number | null | undefined) {
  if (req.auth.role === "lot_admin") return { lotId: req.auth.parkingLotId as number };
  if (!requestedLotId) return { lotId: null };
  const [lot] = await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable).where(eq(parkingLotsTable.id, requestedLotId)).limit(1);
  return lot ? { lotId: lot.id } : { error: "Không tìm thấy bãi xe đã chọn." };
}
async function lotPartnerId(lotId: number | null) {
  if (!lotId) return null;
  const [lot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  return lot?.partnerId ?? null;
}

router.post("/card-pass/cards", async (req, res): Promise<void> => {
  if (!canManagePasses(req)) { res.status(403).json({ error: "Chỉ Super Admin hoặc Quản trị bãi mới đăng ký thẻ vào kho." }); return; }
  const parsed = cardInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Thông tin thẻ không hợp lệ." }); return; }
  const target = await resolveTargetLot(req, parsed.data.lotId);
  if ("error" in target) { res.status(400).json({ error: target.error }); return; }
  const cardNumber = parsed.data.cardNumber.toUpperCase();
  const rfid = parsed.data.rfid?.trim().toUpperCase() || null;
  const existing = await findInventoryCards(db, [cardNumber, rfid]);
  if (existing.length) { res.status(409).json({ error: `Số thẻ hoặc RFID đã có trong kho (thẻ ${existing[0].cardNumber}).` }); return; }
  try {
    const [card] = await db.insert(cardPassCardsTable).values({
      cardNumber, rfid, cardType: parsed.data.cardType,
      status: target.lotId ? "allocated" : "in_stock",
      lotId: target.lotId, partnerId: await lotPartnerId(target.lotId),
      batchCode: parsed.data.batchCode?.trim() || null, notes: parsed.data.notes?.trim() || null,
      createdBy: req.auth!.userId, updatedBy: req.auth!.userId,
    }).returning();
    await auditCard(req, "registered", card);
    res.status(201).json(card);
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") { res.status(409).json({ error: "Số thẻ đã có trong kho." }); return; }
    req.log.error({ error }, "Card registration failed");
    res.status(500).json({ error: "Không đăng ký được thẻ." });
  }
});

router.post("/card-pass/cards/batch", async (req, res): Promise<void> => {
  if (!canManagePasses(req)) { res.status(403).json({ error: "Chỉ Super Admin hoặc Quản trị bãi mới nhập lô thẻ." }); return; }
  const parsed = z.object({
    prefix: z.string().trim().max(20).regex(/^[A-Za-z0-9._-]*$/, "Tiền tố chỉ gồm chữ, số, dấu chấm, gạch."),
    startNumber: z.number().int().min(0).max(999_999_999),
    count: z.number().int().min(1, "Số lượng tối thiểu 1.").max(500, "Mỗi lô tối đa 500 thẻ."),
    padLength: z.number().int().min(1).max(12).default(6),
    cardType: z.enum(["RFID", "NFC", "QR", "MAGNETIC", "PAPER"]).default("RFID"),
    lotId: z.number().int().positive().optional().nullable(),
    batchCode: z.string().trim().max(60).optional().nullable(),
  }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Thông tin lô thẻ không hợp lệ." }); return; }
  const target = await resolveTargetLot(req, parsed.data.lotId);
  if ("error" in target) { res.status(400).json({ error: target.error }); return; }
  const numbers = Array.from({ length: parsed.data.count }, (_, index) =>
    `${parsed.data.prefix.toUpperCase()}${String(parsed.data.startNumber + index).padStart(parsed.data.padLength, "0")}`);
  try {
    const existing = new Set((await findInventoryCards(db, numbers)).map((card) => card.cardNumber.toUpperCase()));
    const fresh = numbers.filter((value) => !existing.has(value));
    const partnerId = await lotPartnerId(target.lotId);
    const batchCode = parsed.data.batchCode?.trim() || `LO-${vietnamDate().replaceAll("-", "")}-${randomUUID().slice(0, 4).toUpperCase()}`;
    const created = fresh.length ? await db.insert(cardPassCardsTable).values(fresh.map((cardNumber) => ({
      cardNumber, cardType: parsed.data.cardType, status: target.lotId ? "allocated" : "in_stock",
      lotId: target.lotId, partnerId, batchCode, createdBy: req.auth!.userId, updatedBy: req.auth!.userId,
    }))).onConflictDoNothing().returning() : [];
    try {
      await db.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId, action: "card_pass_card.batch_registered", resource: "card_pass_card_batch", resourceId: batchCode,
        outcome: JSON.stringify({ created: created.length, skipped: numbers.length - created.length, lotId: target.lotId, first: numbers[0], last: numbers[numbers.length - 1] }),
        ipAddress: req.ip ?? null,
      });
    } catch (error) { req.log.error({ error }, "Card batch audit failed"); }
    res.status(201).json({ batchCode, created: created.length, skipped: numbers.length - created.length, skippedNumbers: numbers.filter((value) => existing.has(value)).slice(0, 50) });
  } catch (error) {
    req.log.error({ error }, "Card batch registration failed");
    res.status(500).json({ error: "Không nhập được lô thẻ." });
  }
});

async function loadCardForAction(req: any, res: any) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Mã thẻ không hợp lệ." }); return null; }
  const [card] = await db.select().from(cardPassCardsTable).where(eq(cardPassCardsTable.id, id)).limit(1);
  if (!card) { res.status(404).json({ error: "Không tìm thấy thẻ trong kho." }); return null; }
  return card;
}

router.get("/card-pass/cards/:id/history", async (req, res): Promise<void> => {
  if (!canViewCards(req)) { res.status(403).json({ error: "Tài khoản này không xem được kho thẻ." }); return; }
  const card = await loadCardForAction(req, res); if (!card) return;
  if (!cardInViewScope(req, card)) { res.status(403).json({ error: "Thẻ nằm ngoài phạm vi được cấp." }); return; }
  const logs = await db.select().from(apiAuditLogsTable).where(and(
    eq(apiAuditLogsTable.resource, "card_pass_card"), eq(apiAuditLogsTable.resourceId, String(card.id)),
  )).orderBy(desc(apiAuditLogsTable.createdAt)).limit(100);
  const actorIds = [...new Set(logs.map((log) => log.actorUserId).filter((id): id is number => id !== null))];
  const actors = actorIds.length ? await db.select({ id: usersTable.id, name: usersTable.name }).from(usersTable).where(inArray(usersTable.id, actorIds)) : [];
  const actorById = new Map(actors.map((actor) => [actor.id, actor.name]));
  res.json(logs.map((log) => ({
    id: log.id, action: log.action.replace(/^card_pass_card\./, ""), createdAt: log.createdAt,
    actorName: log.actorUserId ? actorById.get(log.actorUserId) ?? `#${log.actorUserId}` : "Hệ thống",
    details: (() => { try { return JSON.parse(log.outcome); } catch { return {}; } })(),
  })));
});

router.post("/card-pass/cards/:id/allocate", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Chỉ Super Admin phân bổ thẻ giữa các bãi." }); return; }
  const card = await loadCardForAction(req, res); if (!card) return;
  const requested = req.body?.lotId === null || req.body?.lotId === undefined ? null : Number(req.body.lotId);
  if (card.status === "assigned") { res.status(409).json({ error: "Thẻ đang gán cho vé; gỡ thẻ khỏi vé trước khi chuyển bãi." }); return; }
  if (BLOCKED_CARD_STATUSES.includes(card.status)) { res.status(409).json({ error: `Thẻ đang "${CARD_STATUS_TEXT[card.status]}", không phân bổ được.` }); return; }
  const target = await resolveTargetLot(req, requested);
  if ("error" in target) { res.status(400).json({ error: target.error }); return; }
  const [updated] = await db.update(cardPassCardsTable).set({
    lotId: target.lotId, partnerId: await lotPartnerId(target.lotId), status: target.lotId ? "allocated" : "in_stock",
    updatedBy: req.auth.userId, updatedAt: new Date(),
  }).where(eq(cardPassCardsTable.id, card.id)).returning();
  await auditCard(req, target.lotId ? "allocated" : "returned_to_stock", updated, { previousLotId: card.lotId });
  res.json(updated);
});

router.get("/card-pass/cards/assignable-passes", async (req, res): Promise<void> => {
  if (!canManagePasses(req)) { res.status(403).json({ error: MANAGE_DENIED }); return; }
  const lotId = req.auth!.role === "lot_admin" ? req.auth!.parkingLotId! : Number(req.query.lotId);
  const q = typeof req.query.q === "string" ? req.query.q.trim().toUpperCase().slice(0, 60) : "";
  if (!Number.isSafeInteger(lotId) || lotId < 1) { res.status(400).json({ error: "Thẻ chưa được phân bổ về bãi nào." }); return; }
  const rows = await db.select({
    id: ticketsTable.id, ticketNumber: ticketsTable.ticketNumber, plateNumber: ticketsTable.plateNumber,
    ownerName: ticketsTable.ownerName, cardNumber: ticketsTable.cardNumber, expiresAt: ticketsTable.expiresAt,
    membershipStatus: ticketsTable.membershipStatus,
  }).from(ticketsTable).where(and(
    eq(ticketsTable.lotId, lotId), eq(ticketsTable.ticketType, "monthly"),
    inArray(ticketsTable.membershipStatus, ["active", "suspended"]),
    q ? or(
      sql`upper(${ticketsTable.plateNumber}) like ${`%${q}%`}`,
      sql`upper(${ticketsTable.ticketNumber}) like ${`%${q}%`}`,
      sql`upper(coalesce(${ticketsTable.ownerName}, '')) like ${`%${q}%`}`,
    ) : undefined,
  )).orderBy(desc(ticketsTable.createdAt)).limit(30);
  res.json(rows);
});

router.post("/card-pass/cards/:id/assign", async (req, res): Promise<void> => {
  if (!canManagePasses(req)) { res.status(403).json({ error: MANAGE_DENIED }); return; }
  const card = await loadCardForAction(req, res); if (!card) return;
  const ticketId = Number(req.body?.ticketId);
  if (!Number.isSafeInteger(ticketId) || ticketId < 1) { res.status(400).json({ error: "Chọn vé tháng để gán thẻ." }); return; }
  const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, ticketId)).limit(1);
  if (!ticket || ticket.ticketType !== "monthly" || ticket.membershipStatus === null) { res.status(404).json({ error: "Không tìm thấy vé tháng." }); return; }
  if (!passInManageScope(req, ticket.lotId)) { res.status(403).json({ error: OUT_OF_SCOPE }); return; }
  if (ticket.membershipStatus === "cancelled") { res.status(409).json({ error: "Vé tháng đã hủy, không gán thẻ được." }); return; }
  if (BLOCKED_CARD_STATUSES.includes(card.status)) { res.status(409).json({ error: `Thẻ đang "${CARD_STATUS_TEXT[card.status]}", không gán được.` }); return; }
  if (card.status === "assigned" && card.ticketId !== ticket.id) { res.status(409).json({ error: "Thẻ đang gán cho vé khác; gỡ thẻ trước." }); return; }
  if (card.lotId !== null && card.lotId !== ticket.lotId) { res.status(409).json({ error: "Thẻ được phân bổ cho bãi khác với bãi của vé." }); return; }
  if (req.auth!.role === "lot_admin" && card.lotId === null) { res.status(409).json({ error: "Thẻ chưa được phân bổ về bãi của bạn." }); return; }
  const lotPasses = await db.select().from(ticketsTable).where(eq(ticketsTable.lotId, ticket.lotId));
  if (lotPasses.some((candidate) => matchesActivePassIdentity(candidate, ticket, { plateNumber: "", cardNumber: card.cardNumber, rfid: card.rfid }))) {
    res.status(409).json({ error: "Số thẻ/RFID này đang được một vé tháng khác sử dụng." }); return;
  }
  const result = await db.transaction(async (tx) => {
    const [updatedTicket] = await tx.update(ticketsTable).set({ cardNumber: card.cardNumber, rfid: card.rfid })
      .where(eq(ticketsTable.id, ticket.id)).returning();
    await tx.update(cardPassCardsTable).set({ lotId: ticket.lotId, partnerId: ticket.partnerId, updatedAt: new Date() })
      .where(eq(cardPassCardsTable.id, card.id));
    await linkInventoryCards(tx, updatedTicket, req.auth!.userId);
    const [updatedCard] = await tx.select().from(cardPassCardsTable).where(eq(cardPassCardsTable.id, card.id));
    return { updatedTicket, updatedCard };
  });
  await auditCard(req, "assigned", result.updatedCard, { ticketNumber: ticket.ticketNumber, plateNumber: ticket.plateNumber, previousCardNumber: ticket.cardNumber });
  await auditCardPass(req, "card_assigned", result.updatedTicket, { cardNumber: card.cardNumber, previousCardNumber: ticket.cardNumber });
  res.json(result.updatedCard);
});

router.post("/card-pass/cards/:id/unassign", async (req, res): Promise<void> => {
  if (!canManagePasses(req)) { res.status(403).json({ error: MANAGE_DENIED }); return; }
  const card = await loadCardForAction(req, res); if (!card) return;
  if (!cardInManageScope(req, card)) { res.status(403).json({ error: "Thẻ nằm ngoài phạm vi được cấp." }); return; }
  if (!card.ticketId) { res.status(409).json({ error: "Thẻ chưa gán cho vé nào." }); return; }
  const result = await db.transaction(async (tx) => {
    const [ticket] = await tx.select().from(ticketsTable).where(eq(ticketsTable.id, card.ticketId!)).limit(1);
    let updatedTicket = ticket;
    if (ticket) {
      const same = (value: string | null, other: string | null) => !!value && !!other && value.trim().toUpperCase() === other.trim().toUpperCase();
      [updatedTicket] = await tx.update(ticketsTable).set({
        cardNumber: same(ticket.cardNumber, card.cardNumber) || same(ticket.cardNumber, card.rfid) ? null : ticket.cardNumber,
        rfid: same(ticket.rfid, card.rfid) || same(ticket.rfid, card.cardNumber) ? null : ticket.rfid,
      }).where(eq(ticketsTable.id, ticket.id)).returning();
    }
    const [updatedCard] = await tx.update(cardPassCardsTable).set({
      ticketId: null, assignedAt: null, status: card.status === "assigned" ? "allocated" : card.status,
      updatedBy: req.auth!.userId, updatedAt: new Date(),
    }).where(eq(cardPassCardsTable.id, card.id)).returning();
    return { ticket: updatedTicket, updatedCard };
  });
  await auditCard(req, "unassigned", result.updatedCard, { ticketNumber: result.ticket?.ticketNumber ?? null });
  if (result.ticket) await auditCardPass(req, "card_unassigned", result.ticket, { cardNumber: card.cardNumber });
  res.json(result.updatedCard);
});

router.post("/card-pass/cards/:id/status", async (req, res): Promise<void> => {
  if (!canManagePasses(req)) { res.status(403).json({ error: MANAGE_DENIED }); return; }
  const card = await loadCardForAction(req, res); if (!card) return;
  if (!cardInManageScope(req, card)) { res.status(403).json({ error: "Thẻ nằm ngoài phạm vi được cấp." }); return; }
  const action = String(req.body?.action ?? "");
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 300) : "";
  if (!["lock", "unlock", "lost", "damaged", "retire"].includes(action)) { res.status(400).json({ error: "Thao tác không hợp lệ." }); return; }
  if (["lost", "damaged", "retire", "lock"].includes(action) && reason.length < 3) { res.status(400).json({ error: "Nhập lý do (ít nhất 3 ký tự)." }); return; }
  if (card.status === "retired") { res.status(409).json({ error: "Thẻ đã thu hồi, không thay đổi được nữa." }); return; }
  let next: Partial<typeof cardPassCardsTable.$inferInsert>;
  if (action === "unlock") {
    if (!BLOCKED_CARD_STATUSES.includes(card.status)) { res.status(409).json({ error: "Thẻ không ở trạng thái khóa/mất/hỏng." }); return; }
    const restored = card.ticketId ? "assigned" : card.lotId ? "allocated" : "in_stock";
    next = { status: card.status === "locked" && card.statusBeforeLock && card.statusBeforeLock !== "assigned" ? card.statusBeforeLock : restored, statusBeforeLock: null };
  } else if (action === "lock") {
    if (BLOCKED_CARD_STATUSES.includes(card.status)) { res.status(409).json({ error: `Thẻ đang "${CARD_STATUS_TEXT[card.status]}".` }); return; }
    next = { status: "locked", statusBeforeLock: card.status };
  } else if (action === "retire") {
    next = { status: "retired", ticketId: null, assignedAt: null, statusBeforeLock: null };
  } else {
    next = { status: action, statusBeforeLock: BLOCKED_CARD_STATUSES.includes(card.status) ? card.statusBeforeLock : card.status };
  }
  const result = await db.transaction(async (tx) => {
    if (action === "retire" && card.ticketId) {
      const [ticket] = await tx.select().from(ticketsTable).where(eq(ticketsTable.id, card.ticketId)).limit(1);
      if (ticket) {
        const same = (value: string | null, other: string | null) => !!value && !!other && value.trim().toUpperCase() === other.trim().toUpperCase();
        await tx.update(ticketsTable).set({
          cardNumber: same(ticket.cardNumber, card.cardNumber) ? null : ticket.cardNumber,
          rfid: same(ticket.rfid, card.rfid) ? null : ticket.rfid,
        }).where(eq(ticketsTable.id, ticket.id));
      }
    }
    const [updated] = await tx.update(cardPassCardsTable).set({ ...next, updatedBy: req.auth!.userId, updatedAt: new Date() })
      .where(eq(cardPassCardsTable.id, card.id)).returning();
    return updated;
  });
  await auditCard(req, `status_${action}`, result, { previousStatus: card.status, ...(reason ? { reason } : {}) });
  res.json(result);
});

router.post("/:id/monthly-payment", async (req, res): Promise<void> => {
  if (!canManagePasses(req)) { res.status(403).json({ error: MANAGE_DENIED }); return; }
  const id = Number(req.params.id);
  const parsed = z.object({
    method: z.enum(["cash", "transfer", "card", "qr"]),
    amount: z.number().min(0).max(1_000_000_000).optional(),
    reference: z.string().trim().max(80).optional(),
  }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) { res.status(400).json({ error: "Chọn hình thức thanh toán hợp lệ." }); return; }
  const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, id)).limit(1);
  if (!ticket || ticket.ticketType !== "monthly" || ticket.membershipStatus === null) { res.status(404).json({ error: "Không tìm thấy vé tháng." }); return; }
  if (!passInManageScope(req, ticket.lotId)) { res.status(403).json({ error: OUT_OF_SCOPE }); return; }
  if (ticket.membershipStatus === "cancelled") { res.status(409).json({ error: "Vé đã hủy, không ghi nhận thanh toán." }); return; }
  if (ticket.paymentStatus === "paid") { res.status(409).json({ error: "Kỳ phí hiện tại đã được ghi nhận thanh toán." }); return; }
  const amount = parsed.data.amount ?? Number(ticket.feeAmount ?? ticket.monthlyFee ?? 0);
  const [updated] = await db.update(ticketsTable).set({
    paymentStatus: "paid", paymentMethod: parsed.data.method, feeAmount: amount.toFixed(2),
  }).where(and(eq(ticketsTable.id, ticket.id), sql`${ticketsTable.paymentStatus} <> 'paid'`)).returning();
  if (!updated) { res.status(409).json({ error: "Kỳ phí hiện tại vừa được ghi nhận bởi người khác." }); return; }
  await auditCardPass(req, "payment_recorded", updated, {
    paymentStatus: "paid", previousPaymentStatus: ticket.paymentStatus, method: parsed.data.method, amount,
    ...(parsed.data.reference ? { reference: parsed.data.reference } : {}),
  });
  res.json(monthlyPassResponse(updated));
});

async function auditCardPass(req: any, action: string, pass: typeof ticketsTable.$inferSelect, details: Record<string, unknown>) {
  try {
    await db.insert(apiAuditLogsTable).values({
      actorUserId: req.auth.userId,
      action: `card_pass.${action}`,
      resource: "card_pass",
      resourceId: String(pass.id),
      outcome: JSON.stringify({ lotId: pass.lotId, partnerId: pass.partnerId, ticketNumber: pass.ticketNumber, ...details }),
      ipAddress: req.ip ?? null,
    });
  } catch (error) {
    req.log.error({ error, ticketId: pass.id, action }, "Card and pass audit logging failed");
  }
}

async function auditSensitivePassViews(
  req: any,
  passes: Array<{ id: number; lotId: number; partnerId: number; ticketNumber: string }>,
  access: { ownerData: boolean; paymentData: boolean },
): Promise<void> {
  const actions = [
    ...(access.ownerData ? ["card_pass.owner_data_viewed"] : []),
    ...(access.paymentData ? ["card_pass.payment_data_viewed"] : []),
  ];
  if (actions.length === 0 || passes.length === 0) return;
  try {
    await db.insert(apiAuditLogsTable).values(passes.flatMap((pass) => actions.map((action) => ({
      actorUserId: req.auth.userId,
      action,
      resource: "card_pass",
      resourceId: String(pass.id),
      outcome: JSON.stringify({ lotId: pass.lotId, partnerId: pass.partnerId, ticketNumber: pass.ticketNumber }),
      ipAddress: req.ip ?? null,
    }))));
  } catch (error) {
    req.log.error({ error }, "Sensitive Card & Pass view audit logging failed");
    throw error;
  }
}

router.get("/sensitive-access", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Only Super Admin can manage sensitive-data access." });
    return;
  }
  const accounts = await db.select({
    id: usersTable.id,
    name: usersTable.name,
    email: usersTable.email,
    status: usersTable.status,
    ownerData: vehicleCardSensitiveAccessTable.ownerDataEnabled,
    paymentData: vehicleCardSensitiveAccessTable.paymentDataEnabled,
    updatedAt: vehicleCardSensitiveAccessTable.updatedAt,
  }).from(usersTable)
    .leftJoin(vehicleCardSensitiveAccessTable, eq(vehicleCardSensitiveAccessTable.userId, usersTable.id))
    .where(eq(usersTable.role, "super_admin"))
    .orderBy(usersTable.name);
  res.setHeader("Cache-Control", "no-store");
  res.json(accounts.map((account) => ({
    id: account.id,
    name: account.name,
    email: account.email,
    status: account.status,
    ownerData: account.ownerData === true,
    paymentData: account.paymentData === true,
    updatedAt: account.updatedAt?.toISOString() ?? null,
  })));
});

router.get("/sensitive-access/history", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Only Super Admin can review sensitive-data access history." });
    return;
  }
  const rows = await db.select().from(apiAuditLogsTable).where(and(
    eq(apiAuditLogsTable.action, "card_pass.sensitive_access_changed"),
    eq(apiAuditLogsTable.resource, "vehicle_card_sensitive_access"),
  )).orderBy(desc(apiAuditLogsTable.createdAt), desc(apiAuditLogsTable.id)).limit(100);
  const parsedRows = rows.map((row) => {
    try {
      return { row, outcome: JSON.parse(row.outcome) as Record<string, any> };
    } catch {
      return { row, outcome: {} as Record<string, any> };
    }
  });
  const relatedUserIds = [...new Set(parsedRows.flatMap(({ row }) => [
    ...(row.actorUserId === null ? [] : [row.actorUserId]),
    ...(Number.isSafeInteger(Number(row.resourceId)) ? [Number(row.resourceId)] : []),
  ]))];
  const relatedUsers = relatedUserIds.length
    ? await db.select({ id: usersTable.id, name: usersTable.name, email: usersTable.email })
      .from(usersTable).where(inArray(usersTable.id, relatedUserIds))
    : [];
  const userById = new Map(relatedUsers.map((user) => [user.id, user]));
  const toAccount = (snapshot: any, id: number | null) => {
    if (snapshot && typeof snapshot.name === "string" && typeof snapshot.email === "string") {
      return { id: Number(snapshot.id ?? id), name: snapshot.name, email: snapshot.email };
    }
    const current = id === null ? undefined : userById.get(id);
    return current ? { id: current.id, name: current.name, email: current.email } : null;
  };
  res.setHeader("Cache-Control", "no-store");
  res.json(parsedRows.map(({ row, outcome }) => {
    const before = outcome.before ?? {};
    const after = outcome.after ?? {};
    const changedFields = Array.isArray(outcome.changedFields)
      ? outcome.changedFields
      : (["ownerData", "paymentData"] as const).filter((field) => before[field] !== after[field]);
    return {
      id: row.id,
      actor: toAccount(outcome.actor, row.actorUserId),
      affectedAccount: toAccount(outcome.affectedAccount, Number.isSafeInteger(Number(row.resourceId)) ? Number(row.resourceId) : null),
      changes: changedFields.filter((field: string) => field === "ownerData" || field === "paymentData").map((field: "ownerData" | "paymentData") => ({
        field,
        before: before[field] === true,
        after: after[field] === true,
      })),
      createdAt: row.createdAt.toISOString(),
    };
  }));
});

router.put("/sensitive-access/:userId", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Only Super Admin can manage sensitive-data access." });
    return;
  }
  const userId = Number(req.params.userId);
  const { ownerData, paymentData, expectedUpdatedAt } = req.body ?? {};
  if (!Number.isSafeInteger(userId) || userId < 1
    || typeof ownerData !== "boolean" || typeof paymentData !== "boolean"
    || !(expectedUpdatedAt === null || (typeof expectedUpdatedAt === "string" && Number.isFinite(Date.parse(expectedUpdatedAt))))) {
    res.status(400).json({ error: "Provide a valid Super Admin account, both permission flags, and the loaded permission version." });
    return;
  }
  const [target] = await db.select({ id: usersTable.id, name: usersTable.name, email: usersTable.email, role: usersTable.role })
    .from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  if (!target || target.role !== "super_admin") {
    res.status(404).json({ error: "Super Admin account not found." });
    return;
  }
  const [actor] = await db.select({ id: usersTable.id, name: usersTable.name, email: usersTable.email })
    .from(usersTable).where(eq(usersTable.id, req.auth.userId)).limit(1);
  if (!actor) {
    res.status(503).json({ error: "The acting Super Admin could not be verified." });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      // Lock the account row so first-time grants, which have no settings row yet,
      // are serialized in the same way as subsequent permission updates.
      await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).for("update");
      const [previous] = await tx.select({
        ownerData: vehicleCardSensitiveAccessTable.ownerDataEnabled,
        paymentData: vehicleCardSensitiveAccessTable.paymentDataEnabled,
        updatedAt: vehicleCardSensitiveAccessTable.updatedAt,
      }).from(vehicleCardSensitiveAccessTable).where(eq(vehicleCardSensitiveAccessTable.userId, userId)).limit(1);
      const currentVersion = previous?.updatedAt?.toISOString() ?? null;
      if (currentVersion !== expectedUpdatedAt) {
        return {
          conflict: {
            ownerData: previous?.ownerData === true,
            paymentData: previous?.paymentData === true,
            updatedAt: currentVersion,
          },
        };
      }
      const before = { ownerData: previous?.ownerData === true, paymentData: previous?.paymentData === true };
      const [updated] = await tx.insert(vehicleCardSensitiveAccessTable).values({
        userId, ownerDataEnabled: ownerData, paymentDataEnabled: paymentData, updatedBy: req.auth!.userId,
      }).onConflictDoUpdate({
        target: vehicleCardSensitiveAccessTable.userId,
        set: {
          ownerDataEnabled: ownerData,
          paymentDataEnabled: paymentData,
          updatedBy: req.auth!.userId,
          updatedAt: sql`GREATEST(now(), ${vehicleCardSensitiveAccessTable.updatedAt} + INTERVAL '1 millisecond')`,
        },
      }).returning({
        ownerData: vehicleCardSensitiveAccessTable.ownerDataEnabled,
        paymentData: vehicleCardSensitiveAccessTable.paymentDataEnabled,
        updatedAt: vehicleCardSensitiveAccessTable.updatedAt,
      });
      if (!updated || updated.ownerData !== ownerData || updated.paymentData !== paymentData) {
        throw new Error("Sensitive-data permissions did not match the requested persisted values.");
      }
      if (before.ownerData !== ownerData || before.paymentData !== paymentData) {
        const changedFields = [
          ...(before.ownerData !== ownerData ? ["ownerData"] : []),
          ...(before.paymentData !== paymentData ? ["paymentData"] : []),
        ];
        await tx.insert(apiAuditLogsTable).values({
          actorUserId: req.auth!.userId,
          action: "card_pass.sensitive_access_changed",
          resource: "vehicle_card_sensitive_access",
          resourceId: String(userId),
          outcome: JSON.stringify({
            actor: { id: actor.id, name: actor.name, email: actor.email },
            affectedAccount: { id: target.id, name: target.name, email: target.email },
            changedFields,
            before,
            after: { ownerData, paymentData },
          }),
          ipAddress: req.ip ?? null,
        });
      }
      return {
        saved: {
          ownerData: updated.ownerData,
          paymentData: updated.paymentData,
          updatedAt: updated.updatedAt.toISOString(),
        },
      };
    });
    if ("conflict" in result) {
      res.status(409).json({
        error: "This permission was changed by another administrator. The latest values are included; reload before saving again.",
        current: result.conflict,
      });
      return;
    }
    res.json({ ok: true, userId, ...result.saved });
  } catch (error) {
    req.log.error({ error, targetUserId: userId }, "Sensitive-data permission update failed");
    res.status(503).json({ error: "Permissions could not be saved with their audit record." });
    return;
  }
});

router.get("/portal-access/me", async (req, res) => {
  if (!req.auth) return res.status(401).json({ error: "Authentication required." });
  if (req.auth.role === "super_admin") return res.json({ enabled: true });
  const [row] = await db.select().from(vehicleCardPortalAccessTable).where(eq(vehicleCardPortalAccessTable.role, req.auth.role));
  return res.json({ enabled: row?.enabled === true });
});

router.get("/portal-access", async (req, res) => {
  if (req.auth?.role !== "super_admin") return res.status(403).json({ error: "Only Super Admin can manage vehicle-card portal access." });
  const rows = await db.select().from(vehicleCardPortalAccessTable);
  const enabledByRole = new Map(rows.map((row) => [row.role, row.enabled]));
  const versionByRole = new Map(rows.map((row) => [row.role, row.updatedAt.toISOString()]));
  return res.json(portalRoles.map((role) => ({
    role,
    enabled: role === "super_admin" || enabledByRole.get(role) === true,
    updatedAt: versionByRole.get(role) ?? null,
  })));
});

router.get("/portal-access/history", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Only Super Admin can review portal access history." });
    return;
  }
  const role = typeof req.query.role === "string" ? req.query.role : undefined;
  const fromDate = parseAuditDate(req.query.fromDate);
  const toDate = parseAuditDate(req.query.toDate);
  const cursor = decodePortalAuditCursor(req.query.cursor);
  const pageSize = req.query.limit === undefined ? 100 : Number(req.query.limit);
  if (role && !portalRoles.includes(role as typeof portalRoles[number])) {
    res.status(400).json({ error: "Invalid portal role filter." });
    return;
  }
  if (fromDate === null || toDate === null || cursor === null || (fromDate && toDate && fromDate > toDate)
    || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    res.status(400).json({ error: "Provide valid dates, a valid cursor, and a page size from 1 to 100." });
    return;
  }
  const conditions = [
    eq(apiAuditLogsTable.action, "portal_access.card_pass_changed"),
    eq(apiAuditLogsTable.resource, "portal_access"),
  ];
  if (role) conditions.push(sql`EXISTS (
    SELECT 1 FROM jsonb_array_elements(${apiAuditLogsTable.outcome}::jsonb) AS change
    WHERE change->>'role' = ${role}
  )`);
  if (fromDate) conditions.push(gte(apiAuditLogsTable.createdAt, fromDate));
  if (toDate) conditions.push(lt(apiAuditLogsTable.createdAt, new Date(toDate.getTime() + 86_400_000)));
  if (cursor) conditions.push(or(
    lt(apiAuditLogsTable.createdAt, cursor.createdAt),
    and(eq(apiAuditLogsTable.createdAt, cursor.createdAt), lt(apiAuditLogsTable.id, cursor.id)),
  )!);
  const selected = await db.select().from(apiAuditLogsTable).where(and(...conditions))
    .orderBy(desc(apiAuditLogsTable.createdAt), desc(apiAuditLogsTable.id)).limit(pageSize + 1);
  const hasMore = selected.length > pageSize;
  const rows = selected.slice(0, pageSize);
  const actorIds = [...new Set(rows.map((row) => row.actorUserId).filter((id): id is number => id !== null))];
  const actors = actorIds.length ? await db.select({
    id: usersTable.id, name: usersTable.name, email: usersTable.email,
  }).from(usersTable).where(inArray(usersTable.id, actorIds)) : [];
  const actorsById = new Map(actors.map((actor) => [actor.id, actor]));
  res.json({
    items: rows.map((row) => ({
    id: row.id,
    actor: row.actorUserId ? actorsById.get(row.actorUserId) ?? { id: row.actorUserId, name: "Tài khoản đã xóa", email: "" } : null,
    createdAt: row.createdAt.toISOString(),
    changes: JSON.parse(row.outcome) as Array<{ role: string; before: { enabled: boolean }; after: { enabled: boolean } }>,
    })),
    nextCursor: hasMore && rows.length ? encodePortalAuditCursor(rows[rows.length - 1]) : null,
  });
});

router.get("/portal-access/history.csv", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Only Super Admin can download portal access history." });
    return;
  }
  const role = typeof req.query.role === "string" ? req.query.role : undefined;
  const moduleFilter = typeof req.query.module === "string" ? req.query.module : "all";
  const fromDate = parseAuditDate(req.query.fromDate);
  const toDate = parseAuditDate(req.query.toDate);
  if (role && !portalRoles.includes(role as typeof portalRoles[number])) {
    res.status(400).json({ error: "Invalid portal role filter." });
    return;
  }
  if (!["all", "card_pass", "parking_360"].includes(moduleFilter)) {
    res.status(400).json({ error: "Invalid portal module filter." });
    return;
  }
  if (fromDate === null || toDate === null || (fromDate && toDate && fromDate > toDate)) {
    res.status(400).json({ error: "Provide valid dates in YYYY-MM-DD format; start date must not exceed end date." });
    return;
  }

  try {
    const loadModuleHistory = async (source: "card_pass" | "parking_360") => {
      const conditions = [
        eq(apiAuditLogsTable.action, source === "card_pass"
          ? "portal_access.card_pass_changed"
          : "portal_access.parking360_changed"),
        eq(apiAuditLogsTable.resource, "portal_access"),
      ];
      if (role) conditions.push(sql`EXISTS (
        SELECT 1 FROM jsonb_array_elements(${apiAuditLogsTable.outcome}::jsonb) AS change
        WHERE change->>'role' = ${role}
      )`);
      if (fromDate) conditions.push(gte(apiAuditLogsTable.createdAt, fromDate));
      if (toDate) conditions.push(lt(apiAuditLogsTable.createdAt, new Date(toDate.getTime() + 86_400_000)));
      const rows = await db.select().from(apiAuditLogsTable).where(and(...conditions))
        .orderBy(desc(apiAuditLogsTable.createdAt), desc(apiAuditLogsTable.id)).limit(100);
      return rows.map((row) => ({ row, source }));
    };

    const sources: Array<"card_pass" | "parking_360"> = moduleFilter === "all"
      ? ["card_pass", "parking_360"]
      : [moduleFilter as "card_pass" | "parking_360"];
    const histories = await Promise.all(sources.map((source) => loadModuleHistory(source)));
    const rows = histories.flat().sort((a, b) =>
      b.row.createdAt.getTime() - a.row.createdAt.getTime()
      || (a.source === b.source ? b.row.id - a.row.id : a.source === "card_pass" ? -1 : 1));
    const actorIds = [...new Set(rows.map(({ row }) => row.actorUserId).filter((id): id is number => id !== null))];
    const actors = actorIds.length ? await db.select({
      id: usersTable.id, name: usersTable.name, email: usersTable.email,
    }).from(usersTable).where(inArray(usersTable.id, actorIds)) : [];
    const actorsById = new Map(actors.map((actor) => [actor.id, actor]));
    const csvRows = [["actor", "actor_email", "time", "role", "module", "before", "after"]];
    for (const { row, source } of rows) {
      const actor = row.actorUserId
        ? actorsById.get(row.actorUserId) ?? { id: row.actorUserId, name: "Tài khoản đã xóa", email: "" }
        : { id: 0, name: "Tài khoản không xác định", email: "" };
      const changes = JSON.parse(row.outcome) as Array<{
        role: string;
        before: { enabled?: boolean; canView?: boolean; canDownload?: boolean };
        after: { enabled?: boolean; canView?: boolean; canDownload?: boolean };
      }>;
      for (const change of changes) {
        if (role && change.role !== role) continue;
        const before = source === "card_pass"
          ? change.before.enabled ? "Bật" : "Tắt"
          : `Xem: ${change.before.canView ? "Bật" : "Tắt"}; Tải: ${change.before.canDownload ? "Bật" : "Tắt"}`;
        const after = source === "card_pass"
          ? change.after.enabled ? "Bật" : "Tắt"
          : `Xem: ${change.after.canView ? "Bật" : "Tắt"}; Tải: ${change.after.canDownload ? "Bật" : "Tắt"}`;
        csvRows.push([
          actor.name,
          actor.email,
          row.createdAt.toISOString(),
          portalRoleLabels[change.role] ?? change.role,
          source === "card_pass" ? "Card & Pass" : "Parking 360 Data Export",
          before,
          after,
        ]);
      }
    }

    const csv = `\uFEFF${csvRows.map((row) => row.map(encodePortalAccessCsvCell).join(",")).join("\r\n")}`;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="portal-access-history.csv"');
    res.send(csv);
  } catch (error) {
    req.log.error({ error }, "Portal access history CSV export failed");
    res.status(500).json({ error: "Could not download portal access history." });
  }
});

router.put("/portal-access", async (req, res) => {
  if (req.auth?.role !== "super_admin") return res.status(403).json({ error: "Only Super Admin can manage vehicle-card portal access." });
  const access = req.body?.access;
  if (!Array.isArray(access) || access.some((item) => !portalRoles.includes(item.role) || typeof item.enabled !== "boolean"
    || !(item.updatedAt === null || (typeof item.updatedAt === "string" && Number.isFinite(Date.parse(item.updatedAt)))))
    || new Set(access.map((item: { role: string }) => item.role)).size !== access.length) {
    return res.status(400).json({ error: "Provide a valid enabled flag and loaded version for each portal." });
  }
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE vehicle_card_portal_access IN SHARE ROW EXCLUSIVE MODE`);
    const rows = await tx.select().from(vehicleCardPortalAccessTable);
    const byRole = new Map(rows.map((row) => [row.role, row]));
    const conflict = access.find((item: { role: string; updatedAt: string | null }) =>
      item.role !== "super_admin" && (byRole.get(item.role)?.updatedAt.toISOString() ?? null) !== item.updatedAt);
    if (conflict) {
      return {
        conflict: portalRoles.map((role) => ({
          role,
          enabled: role === "super_admin" || byRole.get(role)?.enabled === true,
          updatedAt: byRole.get(role)?.updatedAt.toISOString() ?? null,
        })),
      };
    }
    const changes = access.flatMap((item: { role: string; enabled: boolean }) => {
      if (item.role === "super_admin") return [];
      const before = byRole.get(item.role)?.enabled === true;
      return before === item.enabled ? [] : [{ role: item.role, before: { enabled: before }, after: { enabled: item.enabled } }];
    });
    for (const item of access) {
      if (item.role === "super_admin") continue;
      const current = byRole.get(item.role);
      if (current?.enabled === item.enabled || (!current && !item.enabled)) continue;
      await tx.insert(vehicleCardPortalAccessTable).values({
        role: item.role, enabled: item.enabled, updatedBy: req.auth!.userId,
      }).onConflictDoUpdate({
        target: vehicleCardPortalAccessTable.role,
        set: {
          enabled: item.enabled,
          updatedBy: req.auth!.userId,
          updatedAt: sql`GREATEST(now(), ${vehicleCardPortalAccessTable.updatedAt} + INTERVAL '1 millisecond')`,
        },
      });
    }
    if (changes.length) {
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId,
        action: "portal_access.card_pass_changed",
        resource: "portal_access",
        resourceId: "card_pass",
        outcome: JSON.stringify(changes),
        ipAddress: req.ip ?? null,
      });
    }
    const saved = await tx.select().from(vehicleCardPortalAccessTable);
    const savedByRole = new Map(saved.map((row) => [row.role, row]));
    return {
      access: portalRoles.map((role) => ({
        role,
        enabled: role === "super_admin" || savedByRole.get(role)?.enabled === true,
        updatedAt: savedByRole.get(role)?.updatedAt.toISOString() ?? null,
      })),
    };
  });
  if ("conflict" in result) {
    return res.status(409).json({
      error: "Portal access was changed by another administrator. Latest values are included; reload before saving again.",
      current: result.conflict,
    });
  }
  return res.json({ ok: true, access: result.access });
});

router.get("/monthly/network", async (req, res): Promise<void> => {
  const auth = req.auth;
  const isSuperAdmin = auth?.role === "super_admin";
  const isPartner = auth?.role === "partner_admin";
  if (!auth || (!isSuperAdmin && !isPartner)) {
    res.status(403).json({ error: "This portal cannot view the Card & Pass registry." });
    return;
  }
  if (isPartner && (!auth.partnerId || !auth.allowedLotIds.length)) {
    res.status(403).json({ error: "No parking lots are assigned to this partner account." });
    return;
  }
  const sensitiveAccess = isSuperAdmin
    ? await getSensitiveAccess(auth.userId)
    : { ownerData: false, paymentData: false };
  const parsePositiveInt = (value: unknown, fallback: number) => {
    if (typeof value !== "string" || !/^\d+$/.test(value)) return fallback;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
  };
  const page = parsePositiveInt(req.query.page, 1);
  const pageSize = Math.min(parsePositiveInt(req.query.pageSize, 25), 100);
  const lotId = req.query.lotId === "all" || req.query.lotId === undefined ? undefined : parsePositiveInt(req.query.lotId, 0);
  const partnerId = req.query.partnerId === "all" || req.query.partnerId === undefined ? undefined : parsePositiveInt(req.query.partnerId, 0);
  const vehicleType = typeof req.query.vehicleType === "string" ? req.query.vehicleType : "all";
  const status = typeof req.query.status === "string" ? req.query.status : "all";
  const paymentStatus = typeof req.query.paymentStatus === "string" ? req.query.paymentStatus : "all";
  const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
  if (lotId === 0 || partnerId === 0
    || !["all", "car", "motorbike", "truck"].includes(vehicleType)
    || !["all", "active", "scheduled", "suspended", "expired", "revoked", "cancelled"].includes(status)
    || !["all", "pending", "paid", "failed", "refunded"].includes(paymentStatus)) {
    res.status(400).json({ error: "One or more Card & Pass filters are invalid." });
    return;
  }
  if (isPartner && (partnerId !== undefined && partnerId !== auth.partnerId
    || lotId !== undefined && !auth.allowedLotIds.includes(lotId))) {
    res.status(403).json({ error: "The requested Card & Pass scope is outside this partner's assignments." });
    return;
  }
  if (!sensitiveAccess.paymentData && paymentStatus !== "all") {
    res.status(403).json({ error: "Payment-data access is required to filter by payment status." });
    return;
  }

  const today = vietnamDate();
  const soon = new Date(`${today}T00:00:00.000Z`);
  soon.setUTCDate(soon.getUTCDate() + 7);
  const expiringBy = soon.toISOString().slice(0, 10);
  const eligible = and(eq(ticketsTable.ticketType, "monthly"), isNotNull(ticketsTable.membershipStatus))!;
  const active = activeMonthlyPassOn(today);
  const scheduled = and(
    eq(ticketsTable.membershipStatus, "active"),
    gt(ticketsTable.startsAt, today),
    or(isNull(ticketsTable.relationshipValidUntil), gte(ticketsTable.relationshipValidUntil, today)),
  )!;
  const expired = or(
    eq(ticketsTable.membershipStatus, "expired"),
    and(eq(ticketsTable.membershipStatus, "active"), or(
      lt(ticketsTable.expiresAt, today),
      lt(ticketsTable.relationshipValidUntil, today),
    )),
  )!;
  const filters = [eligible];
  if (isPartner) {
    filters.push(eq(ticketsTable.partnerId, auth.partnerId!));
    filters.push(inArray(ticketsTable.lotId, auth.allowedLotIds));
  }
  if (lotId !== undefined) filters.push(eq(ticketsTable.lotId, lotId));
  if (partnerId !== undefined) filters.push(eq(ticketsTable.partnerId, partnerId));
  if (vehicleType !== "all") filters.push(eq(ticketsTable.vehicleType, vehicleType));
  if (paymentStatus !== "all") filters.push(eq(ticketsTable.paymentStatus, paymentStatus));
  if (status === "active") filters.push(active);
  if (status === "scheduled") filters.push(scheduled);
  if (status === "suspended" || status === "revoked" || status === "cancelled") filters.push(eq(ticketsTable.membershipStatus, status));
  if (status === "expired") filters.push(expired);
  if (query) {
    const pattern = `%${query}%`;
    filters.push(or(
      ilike(ticketsTable.plateNumber, pattern),
      ilike(ticketsTable.ticketNumber, pattern),
      ilike(ticketsTable.cardNumber, pattern),
      ilike(ticketsTable.rfid, pattern),
    )!);
  }

  try {
    const [countResult, resultRows, summaryRows, lots, partners] = await Promise.all([
      db.select({ total: count() }).from(ticketsTable).where(and(...filters)),
      db.select({
        id: ticketsTable.id,
        ticketNumber: ticketsTable.ticketNumber,
        lotId: ticketsTable.lotId,
        partnerId: ticketsTable.partnerId,
        plateNumber: ticketsTable.plateNumber,
        vehicleType: ticketsTable.vehicleType,
        ticketType: ticketsTable.ticketType,
        ...(!isPartner ? {
          cardNumber: ticketsTable.cardNumber,
          rfid: ticketsTable.rfid,
        } : {}),
        zone: ticketsTable.zone,
        startsAt: ticketsTable.startsAt,
        expiresAt: ticketsTable.expiresAt,
        relationshipValidUntil: ticketsTable.relationshipValidUntil,
        membershipStatus: ticketsTable.membershipStatus,
        createdAt: ticketsTable.createdAt,
        ...(sensitiveAccess.ownerData ? {
          ownerName: ticketsTable.ownerName,
          ownerPhone: ticketsTable.ownerPhone,
        } : {}),
        ...(sensitiveAccess.paymentData ? {
          monthlyFee: ticketsTable.monthlyFee,
          paymentStatus: ticketsTable.paymentStatus,
        } : {}),
        lotName: parkingLotsTable.name,
        partnerName: partnersTable.companyName,
      }).from(ticketsTable)
        .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, ticketsTable.lotId))
        .innerJoin(partnersTable, eq(partnersTable.id, ticketsTable.partnerId))
        .where(and(...filters))
        .orderBy(desc(ticketsTable.createdAt), desc(ticketsTable.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db.select({
        total: count(),
        active: sql<number>`count(*) filter (where ${active})`,
        scheduled: sql<number>`count(*) filter (where ${scheduled})`,
        suspended: sql<number>`count(*) filter (where ${ticketsTable.membershipStatus} = 'suspended')`,
        expired: sql<number>`count(*) filter (where ${expired})`,
        revoked: sql<number>`count(*) filter (where ${ticketsTable.membershipStatus} = 'revoked')`,
        cancelled: sql<number>`count(*) filter (where ${ticketsTable.membershipStatus} = 'cancelled')`,
        expiringSoon: sql<number>`count(*) filter (where ${active} and coalesce(least(${ticketsTable.expiresAt}, ${ticketsTable.relationshipValidUntil}), ${ticketsTable.expiresAt}, ${ticketsTable.relationshipValidUntil}) between ${today} and ${expiringBy})`,
        ...(sensitiveAccess.paymentData ? {
          paymentPending: sql<number>`count(*) filter (where ${ticketsTable.paymentStatus} = 'pending')`,
        } : {}),
      }).from(ticketsTable).where(and(eligible, ...(isPartner ? [
        eq(ticketsTable.partnerId, auth.partnerId!),
        inArray(ticketsTable.lotId, auth.allowedLotIds),
      ] : []))),
      db.select({
        id: parkingLotsTable.id,
        name: parkingLotsTable.name,
        city: parkingLotsTable.city,
        total: count(),
        active: sql<number>`count(*) filter (where ${active})`,
        expiringSoon: sql<number>`count(*) filter (where ${active} and coalesce(least(${ticketsTable.expiresAt}, ${ticketsTable.relationshipValidUntil}), ${ticketsTable.expiresAt}, ${ticketsTable.relationshipValidUntil}) between ${today} and ${expiringBy})`,
      })
        .from(ticketsTable).innerJoin(parkingLotsTable, eq(parkingLotsTable.id, ticketsTable.lotId))
        .where(and(eligible, ...(isPartner ? [
          eq(ticketsTable.partnerId, auth.partnerId!),
          inArray(ticketsTable.lotId, auth.allowedLotIds),
        ] : []))).groupBy(parkingLotsTable.id, parkingLotsTable.name, parkingLotsTable.city)
        .orderBy(asc(parkingLotsTable.name)),
      db.selectDistinct({ id: partnersTable.id, name: partnersTable.companyName })
        .from(ticketsTable).innerJoin(partnersTable, eq(partnersTable.id, ticketsTable.partnerId))
        .where(and(eligible, ...(isPartner ? [
          eq(ticketsTable.partnerId, auth.partnerId!),
          inArray(ticketsTable.lotId, auth.allowedLotIds),
        ] : []))).orderBy(asc(partnersTable.companyName)),
    ]);
    const total = countResult[0]?.total ?? 0;
    const rawSummary = summaryRows[0];
    await auditSensitivePassViews(req, resultRows, sensitiveAccess);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      items: resultRows.map((row) => ({
        ...row,
        ...(sensitiveAccess.paymentData ? {
          monthlyFee: row.monthlyFee === null ? null : Number(row.monthlyFee),
        } : {}),
        effectiveStatus: row.membershipStatus === "active"
          ? row.startsAt && row.startsAt > today
            ? row.relationshipValidUntil && row.relationshipValidUntil < today ? "expired" : "scheduled"
            : row.expiresAt && row.expiresAt < today || row.relationshipValidUntil && row.relationshipValidUntil < today ? "expired" : "active"
          : row.membershipStatus,
      })),
      total,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      summary: Object.fromEntries(Object.entries(rawSummary).map(([key, value]) => [key, Number(value ?? 0)])),
      sensitiveAccess,
      lots,
      partners,
    });
  } catch (error) {
    req.log.error({ error }, "Network Card & Pass registry failed");
    res.status(500).json({ error: "Could not load the network-wide Card & Pass registry." });
  }
});

function generateTicketNumber(): string {
  const now = new Date();
  const date = now.toISOString().slice(0, 10).replace(/-/g, "");
  return `TK${date}${randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}`;
}

function addMonths(date: string, months: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  const day = value.getUTCDate();
  value.setUTCDate(1);
  value.setUTCMonth(value.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
  value.setUTCDate(Math.min(day, lastDay));
  return value.toISOString().slice(0, 10);
}

function monthlyPassResponse(ticket: typeof ticketsTable.$inferSelect) {
  return {
    ...ticket,
    businessType: "monthly" as const,
    monthlyFee: ticket.monthlyFee === null ? null : Number(ticket.monthlyFee),
    startsAt: ticket.startsAt ?? null,
    expiresAt: ticket.expiresAt ?? null,
  };
}

function matchesActivePassIdentity(
  candidate: typeof ticketsTable.$inferSelect,
  current: typeof ticketsTable.$inferSelect,
  identity: { plateNumber: string; cardNumber: string | null; rfid: string | null },
): boolean {
  if (candidate.id === current.id || !isMonthlyPassActiveOn(candidate, vietnamDate())) {
    return false;
  }
  const same = (left: string | null, right: string | null) =>
    !!left && !!right && left.trim().toLocaleUpperCase("en-US") === right.trim().toLocaleUpperCase("en-US");
  return same(candidate.plateNumber, identity.plateNumber) ||
    same(candidate.cardNumber, identity.cardNumber) ||
    same(candidate.rfid, identity.rfid);
}

function evaluateMonthlyImport(
  rows: Array<{
    rowNumber: number;
    policyCode?: string;
    plateNumber: string;
    vehicleType: string;
    ownerName: string;
    ownerPhone: string;
    cardNumber: string;
    rfid: string;
    startsAt: string;
    expiresAt: string;
    zone: string;
    monthlyFee: string;
  }>,
  existing: Array<typeof ticketsTable.$inferSelect>,
  policies: Array<typeof cardPassPoliciesTable.$inferSelect>,
  lotId?: number,
  fallbackPolicy?: typeof cardPassPoliciesTable.$inferSelect,
) {
  const used = {
    plate: new Set<string>(),
    card: new Set<string>(),
    rfid: new Set<string>(),
  };
  for (const pass of existing) {
    if (pass.ticketType !== "monthly" || pass.membershipStatus !== "active") continue;
    if (pass.plateNumber.trim()) used.plate.add(pass.plateNumber.trim().toLocaleUpperCase("en-US"));
    if (pass.cardNumber?.trim()) used.card.add(pass.cardNumber.trim().toLocaleUpperCase("en-US"));
    if (pass.rfid?.trim()) used.rfid.add(pass.rfid.trim().toLocaleUpperCase("en-US"));
  }

  const policyAccepted = new Map<number, number>();
  return rows.map((row) => {
    const value = {
      ...row,
      policyCode: (row.policyCode ?? "").trim(),
      plateNumber: row.plateNumber.trim().toLocaleUpperCase("en-US"),
      vehicleType: row.vehicleType.trim().toLocaleLowerCase("en-US"),
      ownerName: row.ownerName.trim(),
      ownerPhone: row.ownerPhone.trim(),
      cardNumber: row.cardNumber.trim(),
      rfid: row.rfid.trim(),
      startsAt: row.startsAt.trim(),
      expiresAt: row.expiresAt.trim(),
      zone: row.zone.trim(),
      monthlyFee: row.monthlyFee.trim(),
    };
    const errors: string[] = [];
    const rowPolicy = value.policyCode
      ? policies.find((candidate) => candidate.code === value.policyCode)
      : fallbackPolicy;
    let policy = rowPolicy;
    if (value.policyCode && (!rowPolicy || !rowPolicy.enabled ||
      (lotId !== undefined && rowPolicy.allowedLotIds.length > 0 && !rowPolicy.allowedLotIds.includes(lotId)))) {
      errors.push(`Mã chính sách "${value.policyCode}" không tồn tại, đã tắt hoặc không áp dụng cho bãi này.`);
      policy = undefined;
    } else if (!value.policyCode && !fallbackPolicy && lotId !== undefined &&
      policies.some((candidate) => candidate.enabled &&
        (candidate.allowedLotIds.length === 0 || candidate.allowedLotIds.includes(lotId)) &&
        candidate.vehicleType === value.vehicleType)) {
      errors.push("Thiếu mã chính sách đang bật áp dụng cho loại xe và bãi này.");
    }
    if (policy && value.vehicleType !== policy.vehicleType) {
      errors.push(`Chính sách "${policy.name}" chỉ áp dụng cho loại xe ${policy.vehicleType}.`);
    }
    if (policy && policy.allowedZones.length > 0 && value.zone && !policy.allowedZones.includes(value.zone)) {
      errors.push(`Khu vực ${value.zone} không được phép theo chính sách "${policy.name}".`);
    }
    if (policy && policy.allowedZones.length > 0 && !value.zone) {
      errors.push(`Chính sách "${policy.name}" yêu cầu khai báo khu vực được phép.`);
    }
    if (value.plateNumber.length < 2 || value.plateNumber.length > 20) errors.push("Biển số phải có 2–20 ký tự.");
    if (!["car", "motorbike", "truck"].includes(value.vehicleType)) errors.push("Loại xe phải là car, motorbike hoặc truck.");
    if (!value.ownerName || value.ownerName.length > 120) errors.push("Tên chủ xe là bắt buộc và tối đa 120 ký tự.");
    if (value.ownerPhone && (value.ownerPhone.length < 8 || value.ownerPhone.length > 20)) errors.push("Số điện thoại phải có 8–20 ký tự.");
    if (value.cardNumber.length > 32) errors.push("Mã thẻ tối đa 32 ký tự.");
    if (value.rfid.length > 64) errors.push("Mã RFID tối đa 64 ký tự.");
    if (value.zone.length > 40) errors.push("Khu vực tối đa 40 ký tự.");
    const isDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) &&
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
    if (!isDate(value.startsAt)) errors.push("Ngày bắt đầu phải theo định dạng YYYY-MM-DD.");
    if (!isDate(value.expiresAt)) errors.push("Ngày hết hạn phải theo định dạng YYYY-MM-DD.");
    if (isDate(value.startsAt) && isDate(value.expiresAt) && value.expiresAt < value.startsAt) errors.push("Ngày hết hạn phải bằng hoặc sau ngày bắt đầu.");
    if (policy) value.monthlyFee = String(policy.monthlyFee);
    if (!/^\d+(\.\d{1,2})?$/.test(value.monthlyFee) || !Number.isFinite(Number(value.monthlyFee)) || Number(value.monthlyFee) > 9999999999.99) {
      errors.push("Phí tháng phải là số không âm, tối đa 2 chữ số thập phân và không vượt quá 9.999.999.999,99.");
    }
    if (policy && isDate(value.startsAt) && isDate(value.expiresAt)) {
      const expectedExpiry = addMonths(value.startsAt, policy.termMonths);
      if (value.expiresAt !== expectedExpiry) {
        errors.push(`Chính sách yêu cầu kỳ hạn ${policy.termMonths} tháng; ngày hết hạn phải là ${expectedExpiry}.`);
      }
    }
    if (policy) {
      const activeCount = existing.filter((pass) =>
        isMonthlyPassActiveOn(pass, vietnamDate()) && pass.cardPassPolicyId === policy.id).length;
      const alreadyAccepted = policyAccepted.get(policy.id) ?? 0;
      if (activeCount + alreadyAccepted >= policy.maxVehicles) {
        errors.push(`Chính sách đã đạt giới hạn ${policy.maxVehicles} xe đang hoạt động.`);
      }
    }

    const identities = {
      plate: value.plateNumber.toLocaleUpperCase("en-US"),
      card: value.cardNumber.toLocaleUpperCase("en-US"),
      rfid: value.rfid.toLocaleUpperCase("en-US"),
    };
    const isDuplicate = used.plate.has(identities.plate) ||
      (!!identities.card && used.card.has(identities.card)) ||
      (!!identities.rfid && used.rfid.has(identities.rfid));
    if (isDuplicate) errors.push("Biển số, mã thẻ hoặc RFID bị trùng với thẻ đang hoạt động hoặc dòng hợp lệ trước đó.");
    if (errors.length === 0) {
      used.plate.add(identities.plate);
      if (identities.card) used.card.add(identities.card);
      if (identities.rfid) used.rfid.add(identities.rfid);
      if (policy) policyAccepted.set(policy.id, (policyAccepted.get(policy.id) ?? 0) + 1);
    }

    return { value, errors };
  });
}

router.get("/monthly", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId) {
    res.status(403).json({ error: "Only the assigned site administrator can manage monthly passes." });
    return;
  }
  try {
    const records = await db.select().from(ticketsTable).where(eq(ticketsTable.lotId, req.auth.parkingLotId))
      .orderBy(desc(ticketsTable.createdAt));
    const selectedPasses = records.filter((ticket) => ticket.ticketType === "monthly" && ticket.membershipStatus !== null);
    await auditSensitivePassViews(req, selectedPasses, { ownerData: true, paymentData: true });
    const passes = selectedPasses.map(monthlyPassResponse);
    res.json(ListMonthlyPassesResponse.parse(passes));
  } catch (err) {
    req.log.error({ err }, "listMonthlyPasses error");
    res.status(500).json({ error: "Could not load monthly passes." });
  }
});

router.get("/:id/monthly-history", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "partner_admin", "lot_admin"].includes(req.auth.role)) {
    res.status(403).json({ error: "This portal cannot view card lifecycle history." }); return;
  }
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Invalid monthly pass ID." }); return; }
  const [pass] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, id)).limit(1);
  if (!pass || pass.ticketType !== "monthly" || pass.membershipStatus === null) { res.status(404).json({ error: "Monthly pass not found." }); return; }
  if (req.auth.role === "lot_admin" && pass.lotId !== req.auth.parkingLotId
    || req.auth.role === "partner_admin" && (pass.partnerId !== req.auth.partnerId || !req.auth.allowedLotIds.includes(pass.lotId))) {
    res.status(403).json({ error: "This monthly pass is outside the assigned scope." }); return;
  }
  const logs = await db.select().from(apiAuditLogsTable)
    .where(eq(apiAuditLogsTable.resourceId, String(id)));
  const sensitiveAccess = req.auth.role === "super_admin"
    ? await getSensitiveAccess(req.auth.userId)
    : { ownerData: true, paymentData: true };
  const cardPassLogs = logs.filter((log) => log.resource === "card_pass");
  if (sensitiveAccess.paymentData && cardPassLogs.some((log) => {
    try { return Object.hasOwn(JSON.parse(log.outcome), "paymentStatus"); } catch { return false; }
  })) {
    await auditSensitivePassViews(req, [pass], { ownerData: false, paymentData: true });
  }
  res.json(cardPassLogs.map((log) => ({
    id: log.id, action: log.action.replace(/^card_pass\./, ""), actorUserId: log.actorUserId,
    createdAt: log.createdAt, details: (() => {
      try {
        const details = JSON.parse(log.outcome);
        if (req.auth?.role === "super_admin" && !sensitiveAccess.paymentData) delete details.paymentStatus;
        return details;
      } catch { return {}; }
    })(),
  })));
});

router.post("/monthly/import-preview", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId) {
    res.status(403).json({ error: "Only the assigned site administrator can preview monthly pass imports." });
    return;
  }
  const parsed = PreviewMonthlyPassImportBody.safeParse(req.body);
  if (!parsed.success || parsed.data.rows.length === 0) {
    res.status(400).json({ error: parsed.success ? "Import file contains no data rows." : parsed.error.message });
    return;
  }
  try {
    const existing = await db.select().from(ticketsTable).where(eq(ticketsTable.lotId, req.auth.parkingLotId));
    const enabledPolicies = await db.select().from(cardPassPoliciesTable).where(eq(cardPassPoliciesTable.enabled, true));
    const selectedPolicy = parsed.data.policyId
      ? enabledPolicies.find((policy) => policy.id === parsed.data.policyId &&
        (policy.allowedLotIds.length === 0 || policy.allowedLotIds.includes(req.auth!.parkingLotId!)))
      : undefined;
    if (parsed.data.policyId && !selectedPolicy) {
      res.status(400).json({ error: "Selected policy is disabled or not available at this parking lot." }); return;
    }
    const evaluated = evaluateMonthlyImport(parsed.data.rows, existing, enabledPolicies, req.auth.parkingLotId, selectedPolicy);
    const rows = evaluated.map(({ value, errors }) => ({ ...value, monthlyFee: value.monthlyFee, errors }));
    res.json(PreviewMonthlyPassImportResponse.parse({
      rows,
      validCount: rows.filter((row) => row.errors.length === 0).length,
      invalidCount: rows.filter((row) => row.errors.length > 0).length,
      duplicateCount: rows.filter((row) => row.errors.some((error) => error.startsWith("Biển số, mã thẻ"))).length,
    }));
  } catch (err) {
    req.log.error({ err }, "previewMonthlyPassImport error");
    res.status(500).json({ error: "Could not validate monthly pass import." });
  }
});

router.post("/monthly/import", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId) {
    res.status(403).json({ error: "Only the assigned site administrator can import monthly passes." });
    return;
  }
  const parsed = ImportMonthlyPassesBody.safeParse(req.body);
  if (!parsed.success || parsed.data.rows.length === 0) {
    res.status(400).json({ error: parsed.success ? "Import file contains no data rows." : parsed.error.message });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [lot] = await tx.select({
        id: parkingLotsTable.id,
        partnerId: parkingLotsTable.partnerId,
      }).from(parkingLotsTable).where(eq(parkingLotsTable.id, req.auth!.parkingLotId!)).limit(1);
      if (!lot) return { missingLot: true as const };

      const enabledPolicies = await tx.select().from(cardPassPoliciesTable).where(eq(cardPassPoliciesTable.enabled, true));
      const selectedPolicy = parsed.data.policyId
        ? enabledPolicies.find((policy) => policy.id === parsed.data.policyId &&
          (policy.allowedLotIds.length === 0 || policy.allowedLotIds.includes(lot.id)))
        : undefined;
      if (parsed.data.policyId && !selectedPolicy) {
        return { missingLot: false as const, policyInvalid: true as const };
      }
      const existing = await tx.select().from(ticketsTable).where(eq(ticketsTable.lotId, lot.id));
      const evaluated = evaluateMonthlyImport(parsed.data.rows, existing, enabledPolicies, lot.id, selectedPolicy);
      const validRows = evaluated.filter(({ errors }) => errors.length === 0);
      const inserted = validRows.length
        ? await tx.insert(ticketsTable).values(validRows.map(({ value }) => ({
          ticketNumber: generateTicketNumber(),
          lotId: lot.id,
          partnerId: lot.partnerId,
          plateNumber: value.plateNumber,
          vehicleType: value.vehicleType,
          ticketType: "monthly" as const,
          status: "active" as const,
          paymentStatus: "pending",
          ownerName: value.ownerName,
          ownerPhone: value.ownerPhone || null,
          cardNumber: value.cardNumber || null,
          rfid: value.rfid || null,
          zone: value.zone || null,
          monthlyFee: value.monthlyFee,
          startsAt: value.startsAt,
          expiresAt: value.expiresAt,
          membershipStatus: "active",
          cardPassPolicyId: value.policyCode
            ? enabledPolicies.find((policy) => policy.code === value.policyCode)?.id ?? null
            : selectedPolicy?.id ?? null,
        }))).returning()
        : [];
      const rejectedRows = evaluated.filter(({ errors }) => errors.length > 0)
        .map(({ value, errors }) => ({
          rowNumber: value.rowNumber,
          plateNumber: value.plateNumber,
          errors,
        }));
      const [batch] = await tx.insert(monthlyPassImportBatchesTable).values({
        lotId: lot.id,
        totalRows: evaluated.length,
        importedCount: inserted.length,
        rejectedCount: rejectedRows.length,
      }).returning({ id: monthlyPassImportBatchesTable.id });
      if (evaluated.length) {
        await tx.insert(monthlyPassImportRowsTable).values(evaluated.map(({ value, errors }) => ({
          batchId: batch.id,
          rowNumber: value.rowNumber,
          plateNumber: value.plateNumber,
          status: errors.length ? "rejected" : "imported",
          rejectionReason: errors.length ? errors.join(" ") : null,
        })));
      }
      return {
        missingLot: false as const,
        importedCount: inserted.length,
        importedPasses: inserted.map(monthlyPassResponse),
        rejectedRows,
      };
    });
    if (result.missingLot) {
      res.status(404).json({ error: "Assigned parking lot not found." });
      return;
    }
    if ("policyInvalid" in result && result.policyInvalid) {
      res.status(400).json({ error: "Selected policy is disabled or not available at this parking lot." });
      return;
    }
    res.json(ImportMonthlyPassesResponse.parse(result));
  } catch (err) {
    req.log.error({ err }, "importMonthlyPasses error");
    res.status(500).json({ error: "Could not import monthly passes." });
  }
});

router.get("/monthly/import-history", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId) {
    res.status(403).json({ error: "Only the assigned site administrator can view monthly pass import history." });
    return;
  }
  try {
    const batches = await db.select({
      id: monthlyPassImportBatchesTable.id,
      totalRows: monthlyPassImportBatchesTable.totalRows,
      importedCount: monthlyPassImportBatchesTable.importedCount,
      rejectedCount: monthlyPassImportBatchesTable.rejectedCount,
      createdAt: monthlyPassImportBatchesTable.createdAt,
    }).from(monthlyPassImportBatchesTable)
      .where(eq(monthlyPassImportBatchesTable.lotId, req.auth.parkingLotId))
      .orderBy(desc(monthlyPassImportBatchesTable.createdAt), desc(monthlyPassImportBatchesTable.id));
    res.json(ListMonthlyPassImportHistoryResponse.parse(batches));
  } catch (err) {
    req.log.error({ err }, "listMonthlyPassImportHistory error");
    res.status(500).json({ error: "Could not load monthly pass import history." });
  }
});

router.get("/monthly/import-history/:id", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId) {
    res.status(403).json({ error: "Only the assigned site administrator can view monthly pass import history." });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ error: "Invalid monthly pass import ID." });
    return;
  }
  try {
    const [batch] = await db.select({
      id: monthlyPassImportBatchesTable.id,
      lotId: monthlyPassImportBatchesTable.lotId,
      totalRows: monthlyPassImportBatchesTable.totalRows,
      importedCount: monthlyPassImportBatchesTable.importedCount,
      rejectedCount: monthlyPassImportBatchesTable.rejectedCount,
      createdAt: monthlyPassImportBatchesTable.createdAt,
    }).from(monthlyPassImportBatchesTable)
      .where(and(
        eq(monthlyPassImportBatchesTable.id, id),
        eq(monthlyPassImportBatchesTable.lotId, req.auth.parkingLotId),
      )).limit(1);
    if (!batch) {
      res.status(404).json({ error: "Import batch not found." });
      return;
    }
    const rows = await db.select({
      rowNumber: monthlyPassImportRowsTable.rowNumber,
      plateNumber: monthlyPassImportRowsTable.plateNumber,
      status: monthlyPassImportRowsTable.status,
      rejectionReason: monthlyPassImportRowsTable.rejectionReason,
    }).from(monthlyPassImportRowsTable)
      .where(eq(monthlyPassImportRowsTable.batchId, batch.id))
      .orderBy(asc(monthlyPassImportRowsTable.rowNumber));
    res.json(GetMonthlyPassImportHistoryResponse.parse({
      id: batch.id,
      totalRows: batch.totalRows,
      importedCount: batch.importedCount,
      rejectedCount: batch.rejectedCount,
      createdAt: batch.createdAt,
      rows,
    }));
  } catch (err) {
    req.log.error({ err, importId: id }, "getMonthlyPassImportHistory error");
    res.status(500).json({ error: "Could not load monthly pass import results." });
  }
});

router.post("/monthly", async (req, res): Promise<void> => {
  if (!canManagePasses(req)) {
    res.status(403).json({ error: MANAGE_DENIED });
    return;
  }
  const targetLotId = req.auth!.role === "super_admin" ? Number(req.body?.lotId) : req.auth!.parkingLotId!;
  if (!Number.isSafeInteger(targetLotId) || targetLotId < 1) {
    res.status(400).json({ error: "Chọn bãi xe để cấp vé tháng." });
    return;
  }
  const parsed = CreateMonthlyPassBody.extend({ policyId: z.number().int().positive().optional(), lotId: z.number().int().positive().optional() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!Number.isInteger(parsed.data.months)) {
    res.status(400).json({ error: "months must be a whole number." });
    return;
  }
  try {
    const [lot] = await db.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId })
      .from(parkingLotsTable).where(eq(parkingLotsTable.id, targetLotId)).limit(1);
    if (!lot) {
      res.status(404).json({ error: "Không tìm thấy bãi xe." });
      return;
    }
    const applicablePolicies = (await db.select().from(cardPassPoliciesTable)
      .where(and(eq(cardPassPoliciesTable.enabled, true), eq(cardPassPoliciesTable.vehicleType, parsed.data.vehicleType))))
      .filter((policy) => policy.allowedLotIds.length === 0 || policy.allowedLotIds.includes(lot.id));
    let selectedPolicy: typeof applicablePolicies[number] | undefined;
    if (applicablePolicies.length > 0 && !parsed.data.policyId) {
      res.status(400).json({ error: "Chọn loại vé (chính sách) đang áp dụng trước khi cấp vé." }); return;
    }
    if (parsed.data.policyId) {
      selectedPolicy = applicablePolicies.find((policy) => policy.id === parsed.data.policyId);
      if (!selectedPolicy) { res.status(400).json({ error: "Loại vé đã chọn đang tắt, khác loại xe hoặc không áp dụng cho bãi này." }); return; }
    }
    const plate = parsed.data.plateNumber.trim().toUpperCase();
    const cardNumber = parsed.data.cardNumber?.trim() || null;
    const rfid = parsed.data.rfid?.trim() || null;
    const startsAt = parsed.data.startsAt.toISOString().slice(0, 10);
    const issue = await db.transaction(async (tx) => {
      let effectivePolicy = selectedPolicy;
      if (selectedPolicy) {
        const [lockedPolicy] = await tx.select().from(cardPassPoliciesTable)
          .where(eq(cardPassPoliciesTable.id, selectedPolicy.id)).for("update").limit(1);
        if (!lockedPolicy || !lockedPolicy.enabled || lockedPolicy.vehicleType !== parsed.data.vehicleType
          || (lockedPolicy.allowedLotIds.length > 0 && !lockedPolicy.allowedLotIds.includes(lot.id))) {
          return { error: "Selected policy is disabled or no longer available at this parking lot.", status: 409 as const };
        }
        if (parsed.data.zone?.trim() && lockedPolicy.allowedZones.length > 0 && !lockedPolicy.allowedZones.includes(parsed.data.zone.trim())) {
          return { error: "Selected policy does not allow this parking zone.", status: 400 as const };
        }
        effectivePolicy = lockedPolicy;
        const [activeUnderPolicy] = await tx.select({ total: count() }).from(ticketsTable).where(and(
          eq(ticketsTable.cardPassPolicyId, lockedPolicy.id),
          activeMonthlyPassOn(vietnamDate()),
        ));
        if (activeUnderPolicy.total >= lockedPolicy.maxVehicles) {
          return { error: `This policy has reached its limit of ${lockedPolicy.maxVehicles} active vehicles.`, status: 409 as const };
        }
      }
      const existing = await tx.select().from(ticketsTable).where(eq(ticketsTable.lotId, lot.id));
      const duplicate = existing.some((ticket) =>
        isMonthlyPassActiveOn(ticket, vietnamDate()) &&
        (ticket.plateNumber.trim().toLocaleUpperCase("en-US") === plate ||
          (!!cardNumber && ticket.cardNumber?.trim().toLocaleUpperCase("en-US") === cardNumber.toLocaleUpperCase("en-US")) ||
          (!!rfid && ticket.rfid?.trim().toLocaleUpperCase("en-US") === rfid.toLocaleUpperCase("en-US"))),
      );
      if (duplicate) return { error: "Biển số, số thẻ hoặc RFID này đang thuộc một vé tháng còn hiệu lực tại bãi.", status: 409 as const };
      const cardProblem = await inventoryCardProblem(tx, lot.id, [cardNumber, rfid], null);
      if (cardProblem) return { error: cardProblem, status: 409 as const };
      const expiresAt = addMonths(startsAt, effectivePolicy?.termMonths ?? parsed.data.months);
      const [ticket] = await tx.insert(ticketsTable).values({
        ticketNumber: generateTicketNumber(),
        lotId: lot.id,
        partnerId: lot.partnerId,
        plateNumber: plate,
        vehicleType: parsed.data.vehicleType,
        ticketType: "monthly",
        entryTime: new Date(),
        status: "active",
        paymentStatus: "pending",
        ownerName: parsed.data.ownerName.trim(),
        ownerPhone: parsed.data.ownerPhone.trim(),
        cardNumber,
        rfid,
        zone: parsed.data.zone?.trim() || null,
        monthlyFee: String(effectivePolicy?.monthlyFee ?? parsed.data.monthlyFee),
        startsAt,
        expiresAt,
        membershipStatus: "active",
        cardPassPolicyId: effectivePolicy?.id ?? null,
      }).returning();
      await linkInventoryCards(tx, ticket, req.auth!.userId);
      return { ticket };
    });
    if ("error" in issue) { res.status(issue.status ?? 409).json({ error: issue.error }); return; }
    const ticket = issue.ticket;
    await auditCardPass(req, "issued", ticket, {
      fields: ["plateNumber", "cardNumber", "rfid", "startsAt", "expiresAt"],
      paymentStatus: ticket.paymentStatus,
    });
    res.status(201).json(ListMonthlyPassesResponseItem.parse(monthlyPassResponse(ticket)));
  } catch (err) {
    req.log.error({ err }, "createMonthlyPass error");
    res.status(500).json({ error: "Không cấp được vé tháng." });
  }
});

router.patch("/:id/monthly-details", async (req, res): Promise<void> => {
  if (!canManagePasses(req)) {
    res.status(403).json({ error: MANAGE_DENIED });
    return;
  }
  const params = UpdateMonthlyPassDetailsParams.safeParse(req.params);
  const parsed = UpdateMonthlyPassDetailsBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const [ticket] = await db.select().from(ticketsTable)
      .where(eq(ticketsTable.id, params.data.id)).limit(1);
    if (!ticket) {
      res.status(404).json({ error: "Monthly pass not found." });
      return;
    }
    if (!passInManageScope(req, ticket.lotId)) {
      res.status(403).json({ error: OUT_OF_SCOPE });
      return;
    }
    if (ticket.ticketType !== "monthly" || ticket.membershipStatus === null) {
      res.status(404).json({ error: "Monthly pass not found." });
      return;
    }
    const plateNumber = parsed.data.plateNumber.trim();
    const ownerName = parsed.data.ownerName.trim();
    const ownerPhone = parsed.data.ownerPhone.trim();
    if (plateNumber.length < 2 || ownerName.length < 1 || ownerPhone.length < 8) {
      res.status(400).json({ error: "Plate, owner name, and phone must remain valid after trimming." });
      return;
    }
    const employeeCode = parsed.data.employeeCode?.trim() || null;
    const department = parsed.data.department?.trim() || null;
    const apartmentCode = parsed.data.apartmentCode?.trim() || null;
    const relationshipValidUntil = parsed.data.relationshipValidUntil ?? null;
    if (ticket.parkingUserType === "employee" && !employeeCode) {
      res.status(400).json({ error: "Employee passes require an employee code." });
      return;
    }
    if (ticket.parkingUserType === "resident" && (!apartmentCode || !parsed.data.residencyType)) {
      res.status(400).json({ error: "Resident passes require an apartment code and residency type." });
      return;
    }
    if (relationshipValidUntil) {
      const parsedRelationshipDate = new Date(`${relationshipValidUntil}T00:00:00.000Z`);
      if (Number.isNaN(parsedRelationshipDate.getTime()) || parsedRelationshipDate.toISOString().slice(0, 10) !== relationshipValidUntil) {
        res.status(400).json({ error: "Relationship validity must be a real calendar date." });
        return;
      }
    }
    if (relationshipValidUntil && ticket.startsAt && relationshipValidUntil < ticket.startsAt) {
      res.status(400).json({ error: "Relationship validity cannot end before the pass starts." });
      return;
    }
    const identity = {
      plateNumber: plateNumber.toUpperCase(),
      cardNumber: parsed.data.cardNumber?.trim() || null,
      rfid: parsed.data.rfid?.trim() || null,
    };
    const lotPasses = await db.select().from(ticketsTable).where(eq(ticketsTable.lotId, ticket.lotId));
    if (lotPasses.some((candidate) => matchesActivePassIdentity(candidate, ticket, identity))) {
      res.status(409).json({ error: "Biển số, số thẻ hoặc RFID này đang thuộc một vé tháng khác còn hiệu lực tại bãi." });
      return;
    }
    const cardProblem = await inventoryCardProblem(db, ticket.lotId, [identity.cardNumber, identity.rfid], ticket.id);
    if (cardProblem) { res.status(409).json({ error: cardProblem }); return; }
    const expiresAt = relationshipValidUntil && ticket.expiresAt && relationshipValidUntil < ticket.expiresAt
      ? relationshipValidUntil
      : ticket.expiresAt;
    const detailsUpdate = {
      plateNumber: identity.plateNumber,
      vehicleType: parsed.data.vehicleType,
      ownerName,
      ownerPhone,
      cardNumber: identity.cardNumber,
      rfid: identity.rfid,
      zone: parsed.data.zone?.trim() || null,
      employeeCode,
      department,
      apartmentCode,
      residencyType: parsed.data.residencyType ?? null,
      relationshipValidUntil,
      expiresAt,
    };
    const identityChanged = ticket.employeeCode !== employeeCode || ticket.apartmentCode !== apartmentCode;
    const updateResult = await db.transaction(async (tx) => {
      const groupField = ticket.parkingUserType === "employee" ? "employee"
        : ticket.parkingUserType === "resident" ? "apartment" : null;
      const groupCode = groupField === "employee" ? employeeCode
        : groupField === "apartment" ? apartmentCode : null;
      if (identityChanged && ticket.membershipStatus === "active" && groupField && groupCode && ticket.cardPassPolicyId) {
        const [policy] = await tx.select().from(cardPassPoliciesTable)
          .where(eq(cardPassPoliciesTable.id, ticket.cardPassPolicyId)).for("update").limit(1);
        const groupLimit = groupField === "employee" ? policy?.maxVehiclesPerEmployee : policy?.maxVehiclesPerApartment;
        if (policy && groupLimit) {
          const lockKey = `card-pass-group:${ticket.lotId}:${groupField}:${groupCode.toLocaleUpperCase("vi-VN")}`;
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
          const ticketGroup = await tx.select({ total: count() }).from(ticketsTable).where(and(
            eq(ticketsTable.lotId, ticket.lotId),
            activeMonthlyPassOn(vietnamDate()),
            sql`${groupField === "employee" ? ticketsTable.employeeCode : ticketsTable.apartmentCode} = ${groupCode}`,
            sql`${ticketsTable.id} <> ${ticket.id}`,
          ));
          const requestGroup = await tx.select({ total: count() }).from(cardPassRegistrationRequestsTable).where(and(
            eq(cardPassRegistrationRequestsTable.lotId, ticket.lotId),
            groupField === "employee"
              ? eq(cardPassRegistrationRequestsTable.employeeCode, groupCode)
              : eq(cardPassRegistrationRequestsTable.apartmentCode, groupCode),
            inArray(cardPassRegistrationRequestsTable.status, ["submitted", "approved", "policy_review"]),
            isNull(cardPassRegistrationRequestsTable.ticketId),
          ));
          if (Number(ticketGroup[0]?.total ?? 0) + Number(requestGroup[0]?.total ?? 0) >= groupLimit) {
            return { error: `Đã đạt hạn mức ${groupLimit} xe theo ${groupField === "employee" ? "mã nhân viên" : "căn hộ"}.` };
          }
        }
      }
      const [updated] = await tx.update(ticketsTable).set(detailsUpdate)
        .where(eq(ticketsTable.id, ticket.id)).returning();
      await linkInventoryCards(tx, updated, req.auth!.userId);
      return { updated };
    });
    if ("error" in updateResult) { res.status(409).json({ error: updateResult.error }); return; }
    const updated = updateResult.updated;
    const auditedFields = [
      "plateNumber", "vehicleType", "ownerName", "ownerPhone", "cardNumber", "rfid", "zone",
      "employeeCode", "department", "apartmentCode", "residencyType", "relationshipValidUntil", "expiresAt",
    ] as const;
    const changedFields = auditedFields
      .filter((field) => (ticket[field] ?? null) !== (updated[field] ?? null));
    const before = Object.fromEntries(changedFields.map((field) => [field, ticket[field] ?? null]));
    const after = Object.fromEntries(changedFields.map((field) => [field, updated[field] ?? null]));
    await auditCardPass(req, "details_changed", updated, { changedFields, before, after });
    res.json(UpdateMonthlyPassDetailsResponse.parse(monthlyPassResponse(updated)));
  } catch (err) {
    req.log.error({ err }, "updateMonthlyPassDetails error");
    res.status(500).json({ error: "Could not update monthly pass details." });
  }
});

router.post("/:id/monthly-renewals", async (req, res): Promise<void> => {
  if (!canManagePasses(req)) {
    res.status(403).json({ error: MANAGE_DENIED });
    return;
  }
  const params = RenewMonthlyPassParams.safeParse(req.params);
  const parsed = RenewMonthlyPassBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!Number.isInteger(parsed.data.months)) {
    res.status(400).json({ error: "months must be a whole number." });
    return;
  }
  try {
    const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, params.data.id)).limit(1);
    if (!ticket) {
      res.status(404).json({ error: "Monthly pass not found." });
      return;
    }
    if (!passInManageScope(req, ticket.lotId)) {
      res.status(403).json({ error: OUT_OF_SCOPE });
      return;
    }
    if (ticket.ticketType !== "monthly" || ticket.membershipStatus === null) {
      res.status(404).json({ error: "Monthly pass not found." });
      return;
    }
    if (ticket.membershipStatus !== "active") {
      res.status(409).json({ error: "Vé đang tạm khóa hoặc đã hủy thì không gia hạn được. Mở khóa vé trước." });
      return;
    }
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
    if (ticket.relationshipValidUntil && ticket.relationshipValidUntil < today) {
      res.status(409).json({ error: "Quan hệ nhân viên/cư dân đã hết hiệu lực; cập nhật hồ sơ trước khi gia hạn." });
      return;
    }
    const policy = ticket.cardPassPolicyId
      ? (await db.select().from(cardPassPoliciesTable).where(eq(cardPassPoliciesTable.id, ticket.cardPassPolicyId)).limit(1))[0]
      : undefined;
    if (policy && !policy.enabled) {
      res.status(409).json({ error: "Loại vé của vé này đang bị tắt; liên hệ Super Admin trước khi gia hạn." }); return;
    }
    const renewalBase = ticket.expiresAt && ticket.expiresAt > today ? ticket.expiresAt : today;
    if (policy && ticket.expiresAt && ticket.expiresAt > today) {
      const daysRemaining = Math.ceil((Date.parse(`${ticket.expiresAt}T00:00:00+07:00`) - Date.parse(`${today}T00:00:00+07:00`)) / 86400000);
      if (daysRemaining > policy.renewalWindowDays) {
        res.status(409).json({ error: `Chỉ gia hạn được trong vòng ${policy.renewalWindowDays} ngày trước khi hết hạn.` }); return;
      }
    }
    const renewalMonths = policy?.termMonths ?? parsed.data.months;
    // keepFee: renew at the pass's current monthly fee (used by screens that may not show the fee).
    const renewalFee = policy ? Number(policy.monthlyFee) : req.body?.keepFee === true ? Number(ticket.monthlyFee ?? 0) : parsed.data.monthlyFee;
    const renewedExpiresAt = addMonths(renewalBase, renewalMonths);
    if (ticket.relationshipValidUntil && renewedExpiresAt > ticket.relationshipValidUntil) {
      res.status(409).json({ error: "Thời hạn mới vượt quá ngày hết hiệu lực nhân viên/cư dân; cập nhật hồ sơ trước." });
      return;
    }
    const [updated] = await db.update(ticketsTable).set({
      expiresAt: renewedExpiresAt,
      monthlyFee: String(renewalFee),
      feeAmount: String(renewalFee),
      paymentStatus: "pending",
    }).where(eq(ticketsTable.id, ticket.id)).returning();
    await auditCardPass(req, "renewed", updated, {
      previousExpiresAt: ticket.expiresAt, expiresAt: updated.expiresAt,
      paymentStatus: updated.paymentStatus,
    });
    res.json(RenewMonthlyPassResponse.parse(monthlyPassResponse(updated)));
  } catch (err) {
    req.log.error({ err }, "renewMonthlyPass error");
    res.status(500).json({ error: "Could not renew monthly pass." });
  }
});

router.patch("/:id/monthly-status", async (req, res): Promise<void> => {
  if (!canManagePasses(req)) {
    res.status(403).json({ error: MANAGE_DENIED });
    return;
  }
  const params = UpdateMonthlyPassStatusParams.safeParse(req.params);
  const parsed = UpdateMonthlyPassStatusBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, params.data.id)).limit(1);
    if (!ticket) {
      res.status(404).json({ error: "Monthly pass not found." });
      return;
    }
    if (!passInManageScope(req, ticket.lotId)) {
      res.status(403).json({ error: OUT_OF_SCOPE });
      return;
    }
    if (ticket.ticketType !== "monthly" || ticket.membershipStatus === null) {
      res.status(404).json({ error: "Monthly pass not found." });
      return;
    }
    if (parsed.data.membershipStatus === "active" && ticket.membershipStatus !== "active") {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
      if (ticket.relationshipValidUntil && ticket.relationshipValidUntil < today) {
        res.status(409).json({ error: "Quan hệ nhân viên/cư dân đã hết hiệu lực; cập nhật hồ sơ trước khi mở khóa." });
        return;
      }
      const lotPasses = await db.select().from(ticketsTable).where(eq(ticketsTable.lotId, ticket.lotId));
      if (lotPasses.some((candidate) => matchesActivePassIdentity(candidate, ticket, {
        plateNumber: ticket.plateNumber,
        cardNumber: ticket.cardNumber,
        rfid: ticket.rfid,
      }))) {
        res.status(409).json({ error: "Biển số, số thẻ hoặc RFID này đang thuộc một vé tháng khác còn hiệu lực tại bãi." });
        return;
      }
    }
    if (ticket.membershipStatus === "cancelled" && parsed.data.membershipStatus !== "cancelled") {
      res.status(409).json({ error: "Vé đã hủy không mở lại được; hãy cấp vé mới." });
      return;
    }
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 300) : "";
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx.update(ticketsTable).set({
        membershipStatus: parsed.data.membershipStatus,
        status: parsed.data.membershipStatus === "cancelled" ? "cancelled" : "active",
      }).where(eq(ticketsTable.id, ticket.id)).returning();
      // A cancelled pass gives its physical card back to the site's stock.
      if (parsed.data.membershipStatus === "cancelled") {
        await tx.update(cardPassCardsTable).set({ status: "allocated", ticketId: null, assignedAt: null, updatedBy: req.auth!.userId, updatedAt: new Date() })
          .where(and(eq(cardPassCardsTable.ticketId, ticket.id), eq(cardPassCardsTable.status, "assigned")));
      }
      return row;
    });
    await auditCardPass(req, "status_changed", updated, {
      previousStatus: ticket.membershipStatus, status: updated.membershipStatus, ...(reason ? { reason } : {}),
    });
    res.json(UpdateMonthlyPassStatusResponse.parse(monthlyPassResponse(updated)));
  } catch (err) {
    req.log.error({ err }, "updateMonthlyPassStatus error");
    res.status(500).json({ error: "Could not update monthly pass status." });
  }
});

router.get("/access-lookup", async (req, res): Promise<void> => {
  if (req.auth?.role !== "staff" || !req.auth.parkingLotId
    || !req.auth.allowedLotIds.includes(req.auth.parkingLotId)) {
    res.status(403).json({ error: "Only an assigned Local Operator can validate access at this site." });
    return;
  }
  const parsedQuery = LookupMonthlyPassAccessQueryParams.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({ error: "Enter 2–80 characters to look up a pass." });
    return;
  }
  const query = parsedQuery.data.q.trim().toLocaleUpperCase("en-US");
  try {
    const passes = await db.select({
      id: ticketsTable.id,
      ticketNumber: ticketsTable.ticketNumber,
      plateNumber: ticketsTable.plateNumber,
      vehicleType: ticketsTable.vehicleType,
      ticketType: ticketsTable.ticketType,
      cardNumber: ticketsTable.cardNumber,
      rfid: ticketsTable.rfid,
      startsAt: ticketsTable.startsAt,
      expiresAt: ticketsTable.expiresAt,
      relationshipValidUntil: ticketsTable.relationshipValidUntil,
      membershipStatus: ticketsTable.membershipStatus,
      lotId: ticketsTable.lotId,
      zone: ticketsTable.zone,
      cardPassPolicyId: ticketsTable.cardPassPolicyId,
    }).from(ticketsTable)
      .where(eq(ticketsTable.lotId, req.auth.parkingLotId))
      .orderBy(desc(ticketsTable.createdAt))
      .limit(500);
    const policyIds = [...new Set(passes.map((pass) => pass.cardPassPolicyId).filter((id): id is number => id !== null))];
    const policies = policyIds.length
      ? await db.select().from(cardPassPoliciesTable).where(inArray(cardPassPoliciesTable.id, policyIds))
      : [];
    const policyById = new Map(policies.map((policy) => [policy.id, policy]));
    const lot = await db.select({ name: parkingLotsTable.name }).from(parkingLotsTable)
      .where(eq(parkingLotsTable.id, req.auth.parkingLotId)).limit(1);
    const today = vietnamDate();
    const blockedCards = (await findInventoryCards(db, passes.flatMap((pass) => [pass.cardNumber, pass.rfid])))
      .filter((card) => BLOCKED_CARD_STATUSES.includes(card.status));
    const blockedCardFor = (pass: { cardNumber: string | null; rfid: string | null }) => blockedCards.find((card) =>
      [pass.cardNumber, pass.rfid].some((value) => value && (value.trim().toUpperCase() === card.cardNumber.toUpperCase() || value.trim().toUpperCase() === card.rfid?.toUpperCase())));
    const results = passes.filter((pass) => pass.ticketType === "monthly" && pass.membershipStatus !== null
      && [pass.plateNumber, pass.ticketNumber, pass.cardNumber, pass.rfid]
        .some((value) => value?.trim().toLocaleUpperCase("en-US").includes(query)))
      .slice(0, 20)
      .map((pass) => {
        let effectiveStatus = pass.membershipStatus ?? "unknown";
        if (effectiveStatus === "active" && pass.relationshipValidUntil && pass.relationshipValidUntil < today) effectiveStatus = "expired";
        else if (effectiveStatus === "active" && pass.startsAt && pass.startsAt > today) effectiveStatus = "scheduled";
        else if (effectiveStatus === "active" && pass.expiresAt && pass.expiresAt < today) effectiveStatus = "expired";
        const policy = pass.cardPassPolicyId ? policyById.get(pass.cardPassPolicyId) : undefined;
        const scopeAllowed = !policy ||
          (policy.allowedLotIds.length === 0 || policy.allowedLotIds.includes(req.auth!.parkingLotId!)) &&
          (policy.allowedZones.length === 0 || !pass.zone || policy.allowedZones.includes(pass.zone));
        const blockedCard = blockedCardFor(pass);
        const cardMatchedQuery = blockedCard && [pass.cardNumber, pass.rfid].some((value) => value?.trim().toLocaleUpperCase("en-US").includes(query));
        if (effectiveStatus === "active" && blockedCard && cardMatchedQuery) effectiveStatus = "card_blocked";
        const allowed = effectiveStatus === "active" && scopeAllowed;
        return {
          id: pass.id,
          ticketNumber: pass.ticketNumber,
          plateNumber: pass.plateNumber,
          vehicleType: pass.vehicleType,
          cardNumber: pass.cardNumber,
          rfid: pass.rfid,
          startsAt: pass.startsAt,
          expiresAt: pass.expiresAt,
          lotName: lot[0]?.name ?? "Bãi được phân công",
          effectiveStatus,
          allowed,
          decisionReason: allowed ? "Vé hợp lệ tại bãi này." : effectiveStatus === "card_blocked" && blockedCard ? `Thẻ ${blockedCard.cardNumber} đang "${CARD_STATUS_TEXT[blockedCard.status]}".` : !scopeAllowed ? "Chính sách vé không cho phép bãi/khu vực này." : effectiveStatus,
        };
      });
    res.setHeader("Cache-Control", "no-store");
    res.json(LookupMonthlyPassAccessResponse.parse(results));
  } catch (error) {
    req.log.error({ error }, "Card and pass access lookup failed");
    res.status(500).json({ error: "Could not validate access." });
  }
});

router.get("/access-history", async (req, res): Promise<void> => {
  if (!req.auth || !["super_admin", "partner_admin", "lot_admin", "staff"].includes(req.auth.role)) {
    res.status(403).json({ error: "This role cannot view access history." }); return;
  }
  const params = z.object({
    from: z.string().date().optional(),
    to: z.string().date().optional(),
    lotId: z.coerce.number().int().positive().optional(),
    laneKey: z.string().trim().min(1).max(100).optional(),
    decision: z.enum(["allow", "deny"]).optional(),
    q: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  }).safeParse(req.query);
  if (!params.success || (params.data.from && params.data.to && params.data.from > params.data.to)) {
    res.status(400).json({ error: "Invalid access history filters." }); return;
  }
  const filters: SQL[] = [];
  if (req.auth.role === "staff") {
    if (!req.auth.parkingLotId || !req.auth.allowedLotIds.includes(req.auth.parkingLotId) || !req.auth.assignedLanes.length) {
      res.status(403).json({ error: "No assigned lane scope is available." }); return;
    }
    if (params.data.lotId && params.data.lotId !== req.auth.parkingLotId) {
      res.status(403).json({ error: "The requested lot is outside your lane scope." }); return;
    }
    filters.push(eq(localAccessEventsTable.lotId, req.auth.parkingLotId));
    filters.push(inArray(localAccessEventsTable.laneKey, req.auth.assignedLanes));
  } else if (req.auth.role === "lot_admin") {
    if (!req.auth.parkingLotId || !req.auth.allowedLotIds.includes(req.auth.parkingLotId)) {
      res.status(403).json({ error: "No assigned site scope is available." }); return;
    }
    filters.push(eq(localAccessEventsTable.lotId, req.auth.parkingLotId));
    if (params.data.lotId && params.data.lotId !== req.auth.parkingLotId) {
      res.status(403).json({ error: "The requested lot is outside your site scope." }); return;
    }
  } else if (req.auth.role === "partner_admin") {
    if (!req.auth.allowedLotIds.length) { res.status(403).json({ error: "No assigned parking lots are available." }); return; }
    filters.push(inArray(localAccessEventsTable.lotId, req.auth.allowedLotIds));
  } else if (params.data.lotId) {
    filters.push(eq(localAccessEventsTable.lotId, params.data.lotId));
  }
  if (params.data.from) filters.push(gte(localAccessEventsTable.occurredAt, new Date(`${params.data.from}T00:00:00.000+07:00`)));
  if (params.data.to) {
    const until = new Date(`${params.data.to}T00:00:00.000+07:00`);
    until.setUTCDate(until.getUTCDate() + 1);
    filters.push(lt(localAccessEventsTable.occurredAt, until));
  }
  if (params.data.laneKey) {
    if (req.auth.role === "staff" && !req.auth.assignedLanes.includes(params.data.laneKey)) {
      res.status(403).json({ error: "The requested lane is outside your assigned scope." }); return;
    }
    filters.push(eq(localAccessEventsTable.laneKey, params.data.laneKey));
  }
  if (params.data.decision) filters.push(eq(localAccessEventsTable.decision, params.data.decision));
  if (params.data.q) {
    const pattern = `%${params.data.q}%`;
    filters.push(or(
      ilike(localAccessEventsTable.eventId, pattern),
      ilike(localAccessEventsTable.credentialFingerprint, pattern),
      ilike(ticketsTable.plateNumber, pattern),
      ilike(ticketsTable.ticketNumber, pattern),
    )!);
  }
  try {
    const rows = await db.select({
      eventId: localAccessEventsTable.eventId,
      lotId: localAccessEventsTable.lotId,
      lotName: parkingLotsTable.name,
      laneKey: localAccessEventsTable.laneKey,
      credentialFingerprint: localAccessEventsTable.credentialFingerprint,
      passId: localAccessEventsTable.passId,
      plateNumber: ticketsTable.plateNumber,
      ticketNumber: ticketsTable.ticketNumber,
      decision: localAccessEventsTable.decision,
      reason: localAccessEventsTable.reason,
      occurredAt: localAccessEventsTable.occurredAt,
    }).from(localAccessEventsTable)
      .innerJoin(parkingLotsTable, eq(localAccessEventsTable.lotId, parkingLotsTable.id))
      .leftJoin(ticketsTable, eq(localAccessEventsTable.passId, ticketsTable.id))
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(localAccessEventsTable.occurredAt))
      .limit(params.data.limit);
    res.setHeader("Cache-Control", "no-store");
    res.json(rows.map(({ credentialFingerprint, ...row }) => ({
      ...row,
      credentialHint: `••••${credentialFingerprint.slice(-4)}`,
    })));
  } catch (error) {
    req.log.error({ error }, "Card & Pass access history listing failed");
    res.status(500).json({ error: "Could not load access history." });
  }
});

router.get("/", async (req, res) => {
  try {
    const { lotId, status, limit } = req.query;
    let tickets = await db.select().from(ticketsTable).orderBy(desc(ticketsTable.createdAt));
    if (req.auth?.role === "partner_admin") tickets = tickets.filter((t) => t.partnerId === req.auth?.partnerId && req.auth?.allowedLotIds.includes(t.lotId));
    if (req.auth?.role === "lot_admin" || req.auth?.role === "staff") tickets = tickets.filter((t) => t.lotId === req.auth?.parkingLotId && req.auth.allowedLotIds.includes(t.lotId));
    if (req.auth?.role === "technical_admin") tickets = tickets.filter((t) => req.auth?.allowedLotIds.includes(t.lotId));
    if (lotId) tickets = tickets.filter(t => t.lotId === parseInt(lotId as string));
    if (status && status !== "all") tickets = tickets.filter(t => t.status === status);
    const requestedLimit = Number.parseInt(limit as string) || 200;
    tickets = tickets.slice(0, Math.max(1, Math.min(requestedLimit, 500)));

    const lots = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable);
    const partners = await db.select({ id: partnersTable.id, companyName: partnersTable.companyName }).from(partnersTable);
    const lotMap = Object.fromEntries(lots.map(l => [l.id, l.name]));
    const partnerMap = Object.fromEntries(partners.map(p => [p.id, p.companyName]));
    const sensitiveAccess = req.auth?.role === "super_admin" && req.auth
      ? await getSensitiveAccess(req.auth.userId)
      : { ownerData: true, paymentData: true };

    const result = tickets.map((t) => req.auth?.role === "staff"
      ? {
        id: t.id, ticketNumber: t.ticketNumber, lotId: t.lotId, partnerId: t.partnerId,
        plateNumber: t.plateNumber, vehicleType: t.vehicleType, ticketType: t.ticketType,
        entryTime: t.entryTime, exitTime: t.exitTime, status: t.status,
        startsAt: t.startsAt, expiresAt: t.expiresAt, membershipStatus: t.membershipStatus,
        cardNumber: t.cardNumber, rfid: t.rfid, lotName: lotMap[t.lotId] || "N/A",
        businessType: t.ticketType === "monthly" ? "monthly" as const : "transient" as const,
      }
      : {
        ...t,
        ...(req.auth?.role === "technical_admin" ? { ownerName: null, ownerPhone: null } : {}),
        ...(req.auth?.role === "super_admin" && !sensitiveAccess.ownerData ? { ownerName: undefined, ownerPhone: undefined } : {}),
        ...(req.auth?.role === "super_admin" && !sensitiveAccess.paymentData
          ? { paymentStatus: undefined, paymentMethod: undefined, feeAmount: undefined, monthlyFee: undefined }
          : {}),
        businessType: t.ticketType === "monthly" ? "monthly" as const : "transient" as const,
        ...(req.auth?.role !== "super_admin" || sensitiveAccess.paymentData
          ? { feeAmount: t.feeAmount ? parseFloat(t.feeAmount) : null }
          : {}),
        lotName: lotMap[t.lotId] || "N/A", partnerName: partnerMap[t.partnerId] || "N/A",
      });
    if (req.auth?.role === "super_admin") {
      await auditSensitivePassViews(req, tickets, sensitiveAccess);
    } else if (req.auth?.role !== "staff" && req.auth?.role !== "technical_admin") {
      await auditSensitivePassViews(req, tickets, { ownerData: true, paymentData: true });
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch tickets" });
  }
});

router.get("/stats", async (req, res) => {
  try {
    const tickets = await db.select().from(ticketsTable);
    const scopedTickets = req.auth?.role === "partner_admin"
      ? tickets.filter((t) => t.partnerId === req.auth?.partnerId && req.auth.allowedLotIds.includes(t.lotId))
      : req.auth?.role === "lot_admin" || req.auth?.role === "staff"
        ? tickets.filter((t) => t.lotId === req.auth?.parkingLotId && req.auth.allowedLotIds.includes(t.lotId))
        : req.auth?.role === "technical_admin"
          ? tickets.filter((t) => req.auth?.allowedLotIds.includes(t.lotId))
          : tickets;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const todayTickets = scopedTickets.filter(t => new Date(t.createdAt) >= today);
    const totalRevenue = scopedTickets.filter(t => t.paymentStatus === "paid").reduce((sum, t) => sum + parseFloat(t.feeAmount || "0"), 0);
    const todayRevenue = todayTickets.filter(t => t.paymentStatus === "paid").reduce((sum, t) => sum + parseFloat(t.feeAmount || "0"), 0);
    const monthlyTickets = scopedTickets.filter((ticket) => ticket.ticketType === "monthly");
    const transientTickets = scopedTickets.filter((ticket) => ticket.ticketType !== "monthly");
    const summary = {
      total: scopedTickets.length, active: scopedTickets.filter(t => t.status === "active").length,
      completed: scopedTickets.filter(t => t.status === "completed").length,
      todayCount: todayTickets.length, totalRevenue, todayRevenue,
      monthlyCount: monthlyTickets.length,
      transientCount: transientTickets.length,
      monthlyRevenue: monthlyTickets.filter(t => t.paymentStatus === "paid").reduce((sum, t) => sum + parseFloat(t.feeAmount || "0"), 0),
      transientRevenue: transientTickets.filter(t => t.paymentStatus === "paid").reduce((sum, t) => sum + parseFloat(t.feeAmount || "0"), 0),
    };
    if (req.auth?.role === "staff") {
      res.json({
        total: summary.total, active: summary.active, completed: summary.completed,
        todayCount: summary.todayCount, monthlyCount: summary.monthlyCount, transientCount: summary.transientCount,
      });
      return;
    }
    if (req.auth?.role === "super_admin") {
      const sensitiveAccess = await getSensitiveAccess(req.auth.userId);
      if (!sensitiveAccess.paymentData) {
        const {
          totalRevenue: _totalRevenue,
          todayRevenue: _todayRevenue,
          monthlyRevenue: _monthlyRevenue,
          transientRevenue: _transientRevenue,
          ...nonPaymentSummary
        } = summary;
        res.json(nonPaymentSummary);
        return;
      }
    }
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch ticket stats" });
  }
});

router.post("/entry", async (req, res): Promise<void> => {
  try {
    const { lotId, partnerId, plateNumber, vehicleType, entryGateId, ticketType, operatorId } = req.body;
    if (!lotId || !plateNumber) {
      res.status(400).json({ error: "lotId and plateNumber are required" });
      return;
    }
    if (ticketType === "monthly") {
      res.status(400).json({ error: "Monthly passes must be issued through the monthly-pass management flow." });
      return;
    }
    if (ticketType !== undefined && !["hourly", "daily", "free"].includes(ticketType)) {
      res.status(400).json({ error: "Transient tickets support hourly, daily, or free ticket types only." });
      return;
    }
    const [lot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, parseInt(lotId))).limit(1);
    if (!lot) {
      res.status(404).json({ error: "Parking lot not found" });
      return;
    }
    const blocked = await entryBlockReason(parseInt(lotId), String(plateNumber));
    if (blocked) { res.status(blocked.status).json({ error: blocked.error, code: blocked.code }); return; }
    const [ticket] = await db.insert(ticketsTable).values({
      ticketNumber: generateTicketNumber(), lotId: parseInt(lotId),
      partnerId: lot.partnerId, plateNumber: plateNumber.toUpperCase(),
      vehicleType: vehicleType || "car", ticketType: ticketType || "hourly",
      entryGateId: entryGateId ? parseInt(entryGateId) : null,
      operatorId: operatorId ? parseInt(operatorId) : null,
      entryTime: new Date(), status: "active", paymentStatus: "pending"
    }).returning();
    res.status(201).json({ ...ticket, businessType: "transient" });
  } catch (err) {
    res.status(500).json({ error: "Failed to create entry ticket" });
  }
});

router.post("/:id/exit", async (req, res): Promise<void> => {
  try {
    const { paymentMethod, exitGateId } = req.body;
    const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, parseInt(req.params.id)));
    if (!ticket) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }

    const exitTime = new Date();
    const durationMs = exitTime.getTime() - new Date(ticket.entryTime).getTime();
    const durationMinutes = Math.ceil(durationMs / 60000);
    const durationHours = durationMinutes / 60;
    const hourlyRate = ticket.vehicleType === "motorbike" ? 5000 : 10000;
    const feeAmount = Math.ceil(durationHours) * hourlyRate;

    const [updated] = await db.update(ticketsTable).set({
      exitTime, durationMinutes, feeAmount: String(feeAmount),
      paymentMethod: paymentMethod || "cash", paymentStatus: "paid",
      exitGateId: exitGateId ? parseInt(exitGateId) : null, status: "completed"
    }).where(eq(ticketsTable.id, parseInt(req.params.id))).returning();
    res.json({ ...updated, businessType: "transient", feeAmount });
  } catch (err) {
    res.status(500).json({ error: "Failed to process exit" });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const ticket = await db.select().from(ticketsTable).where(eq(ticketsTable.id, parseInt(req.params.id)));
    if (!ticket.length) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }
    if (req.auth?.role === "partner_admin"
      && (ticket[0].partnerId !== req.auth.partnerId || !req.auth.allowedLotIds.includes(ticket[0].lotId))) {
      res.status(403).json({ error: "This ticket is outside the assigned partner scope." });
      return;
    }
    if ((req.auth?.role === "lot_admin" || req.auth?.role === "staff")
      && (ticket[0].lotId !== req.auth.parkingLotId || !req.auth.allowedLotIds.includes(ticket[0].lotId))) {
      res.status(403).json({ error: "This ticket is outside the assigned site scope." });
      return;
    }
    if (req.auth?.role === "technical_admin" && !req.auth.allowedLotIds.includes(ticket[0].lotId)) {
      res.status(403).json({ error: "This ticket is outside the assigned technical scope." });
      return;
    }
    if (req.auth?.role === "staff") {
      const item = ticket[0];
      res.json({
        id: item.id, ticketNumber: item.ticketNumber, lotId: item.lotId,
        plateNumber: item.plateNumber, vehicleType: item.vehicleType,
        ticketType: item.ticketType, entryTime: item.entryTime, exitTime: item.exitTime,
        status: item.status, startsAt: item.startsAt, expiresAt: item.expiresAt,
        membershipStatus: item.membershipStatus,
      });
      return;
    }
    const sensitiveAccess = req.auth?.role === "super_admin" && req.auth
      ? await getSensitiveAccess(req.auth.userId)
      : { ownerData: true, paymentData: true };
    await auditSensitivePassViews(req, [ticket[0]], sensitiveAccess);
    const response = {
      ...ticket[0],
      ...(req.auth?.role === "super_admin" && !sensitiveAccess.ownerData ? { ownerName: undefined, ownerPhone: undefined } : {}),
      ...(req.auth?.role === "super_admin" && !sensitiveAccess.paymentData
        ? { paymentStatus: undefined, paymentMethod: undefined, feeAmount: undefined, monthlyFee: undefined }
        : {}),
      businessType: ticket[0].ticketType === "monthly" ? "monthly" : "transient",
      ...(req.auth?.role !== "super_admin" || sensitiveAccess.paymentData
        ? { feeAmount: ticket[0].feeAmount ? parseFloat(ticket[0].feeAmount) : null }
        : {}),
    };
    res.json(response);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch ticket" });
  }
});

export default router;
