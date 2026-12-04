import { Router, type Request, type Response } from "express";
import { and, eq, isNull, isNotNull, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  CreateManagedAccountBody,
  ListManagedAccountsResponseItem,
  UpdateManagedAccountBody,
  UpdateManagedAccountStatusBody,
  UpdateManagedAccountStatusResponse,
  ResetManagedAccountPasswordBody,
  ResetManagedAccountPasswordResponse,
} from "@workspace/api-zod";
import { apiAuditLogsTable, authMfaPolicyTable, authMfaPolicyRequestsTable, authSessionsTable, db, localInstallationsTable, parkingLotsTable, partnersTable, userLocalInstallationsTable, usersTable, userMfaCredentialsTable } from "@workspace/db";
import { hashPassword, requireAuth } from "../lib/auth-middleware";

const router = Router();
const CreateAccountInput = CreateManagedAccountBody.extend({
  assignedProvinces: z.array(z.string()),
  assignedLanes: z.array(z.string()),
  localInstallationIds: z.array(z.number().int().positive()).default([]),
});
const UpdateAccountInput = UpdateManagedAccountBody.extend({
  assignedProvinces: z.array(z.string()).optional(),
  assignedLanes: z.array(z.string()).optional(),
  localInstallationIds: z.array(z.number().int().positive()).optional(),
});
const ManagedAccountResponse = ListManagedAccountsResponseItem.extend({
  localInstallationIds: z.array(z.number()),
  localInstallationNames: z.array(z.string()),
});
const ManagedAccountsResponse = z.array(ManagedAccountResponse);

function isValidId(value: string | string[]) {
  const raw = Array.isArray(value) ? value[0] : value;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const LEGACY_PROVINCES: Record<string, string> = {
  "TP. Hồ Chí Minh": "Hồ Chí Minh", "Bình Dương": "Hồ Chí Minh",
  "Thừa Thiên Huế": "Huế", "Quảng Nam": "Đà Nẵng", "Bình Định": "Gia Lai",
  "Bình Thuận": "Lâm Đồng", "Đắk Nông": "Lâm Đồng", "Phú Yên": "Đắk Lắk",
  "Ninh Thuận": "Khánh Hòa", "Quảng Bình": "Quảng Trị", "Kon Tum": "Quảng Ngãi",
  "Bắc Giang": "Bắc Ninh", "Bắc Kạn": "Thái Nguyên", "Thái Bình": "Hưng Yên",
  "Nam Định": "Ninh Bình", "Vĩnh Phúc": "Phú Thọ", "Hà Nam": "Ninh Bình",
  "Hải Dương": "Hải Phòng", "Long An": "Tây Ninh", "Tiền Giang": "Đồng Tháp",
  "Bến Tre": "Vĩnh Long", "Trà Vinh": "Vĩnh Long", "Sóc Trăng": "Cần Thơ",
  "Hậu Giang": "Cần Thơ", "Kiên Giang": "An Giang", "Bạc Liêu": "Cà Mau",
  "Bình Phước": "Đồng Nai",
};

const canonicalProvince = (province: string) => LEGACY_PROVINCES[province] ?? province;

function laneKey(lotId: number, direction: "entry" | "exit", laneNumber: number) {
  return `${lotId}:${direction}:${laneNumber}`;
}

function requireSuperAdmin(req: Request, res: Response) {
  if (req.auth?.role === "super_admin") return true;
  res.status(403).json({ error: "Only a super administrator can manage accounts." });
  return false;
}

async function readManagedAccount(id: number) {
  const [account] = await db
    .select({
      id: usersTable.id,
      name: usersTable.name,
      email: usersTable.email,
      role: usersTable.role,
      partnerId: usersTable.partnerId,
      parkingLotId: usersTable.parkingLotId,
      assignedProvinces: usersTable.assignedProvinces,
      assignedLanes: usersTable.assignedLanes,
      status: usersTable.status,
      createdAt: usersTable.createdAt,
      partnerName: partnersTable.companyName,
      parkingLotName: parkingLotsTable.name,
    })
    .from(usersTable)
    .leftJoin(partnersTable, eq(usersTable.partnerId, partnersTable.id))
    .leftJoin(parkingLotsTable, eq(usersTable.parkingLotId, parkingLotsTable.id))
    .where(eq(usersTable.id, id))
    .limit(1);
  if (!account) return null;
  const installations = await db.select({
    id: localInstallationsTable.id,
    name: localInstallationsTable.name,
    lotName: parkingLotsTable.name,
  }).from(userLocalInstallationsTable)
    .innerJoin(localInstallationsTable, eq(userLocalInstallationsTable.installationId, localInstallationsTable.id))
    .innerJoin(parkingLotsTable, eq(localInstallationsTable.lotId, parkingLotsTable.id))
    .where(eq(userLocalInstallationsTable.userId, id));
  return ManagedAccountResponse.parse({
    ...account,
    localInstallationIds: installations.map(({ id: installationId }) => installationId),
    localInstallationNames: installations.map(({ name, lotName }) => `${lotName} · ${name}`),
  });
}

async function validScope(role: string, partnerId: number | null, parkingLotId: number | null) {
  if (role === "super_admin") return partnerId === null && parkingLotId === null;
  if (!["partner_admin", "lot_admin", "staff", "technical_admin", "support_noc"].includes(role)) return false;
  if (role === "support_noc") return partnerId === null && parkingLotId === null;
  if (role === "partner_admin") {
    if (!Number.isSafeInteger(partnerId) || partnerId === null || parkingLotId !== null) return false;
  } else if (role === "technical_admin") {
    if (!Number.isSafeInteger(partnerId) || partnerId === null || parkingLotId !== null) return false;
  } else if (!Number.isSafeInteger(partnerId) || partnerId === null || !Number.isSafeInteger(parkingLotId) || parkingLotId === null) {
    return false;
  }

  const [partner] = await db.select({ id: partnersTable.id }).from(partnersTable).where(eq(partnersTable.id, partnerId!)).limit(1);
  if (!partner) return false;
  if (parkingLotId === null) return true;

  const [lot] = await db
    .select({ id: parkingLotsTable.id })
    .from(parkingLotsTable)
    .where(and(eq(parkingLotsTable.id, parkingLotId), eq(parkingLotsTable.partnerId, partnerId!)))
    .limit(1);
  return Boolean(lot);
}

async function validAssignments(
  role: string,
  partnerId: number | null,
  parkingLotId: number | null,
  provinces: string[],
  lanes: string[],
  queryDb: any = db,
) {
  if (role === "super_admin") return provinces.length === 0 && lanes.length === 0;
  if (role === "technical_admin") return provinces.length === 0 && lanes.length === 0;
  if (role === "support_noc") {
    if (!provinces.length || lanes.length !== 0 || new Set(provinces).size !== provinces.length) return false;
    const lots = await queryDb.select({ city: parkingLotsTable.city }).from(parkingLotsTable);
    const available = new Set(lots.map((lot: { city: string }) => canonicalProvince(lot.city)));
    return provinces.every((province) => canonicalProvince(province) === province && available.has(province));
  }
  if (!provinces.length || !lanes.length) return false;
  const uniqueProvinces = new Set(provinces);
  const uniqueLanes = new Set(lanes);
  if (uniqueProvinces.size !== provinces.length || uniqueLanes.size !== lanes.length) return false;
  if (provinces.some((province) => canonicalProvince(province) !== province)) return false;

  const baseConditions = [eq(parkingLotsTable.partnerId, partnerId!)];
  if (parkingLotId !== null) baseConditions.push(eq(parkingLotsTable.id, parkingLotId));
  const scopedLots: Array<Pick<typeof parkingLotsTable.$inferSelect, "id" | "city" | "entryLaneCount" | "exitLaneCount">> = await queryDb.select({
    id: parkingLotsTable.id,
    city: parkingLotsTable.city,
    entryLaneCount: parkingLotsTable.entryLaneCount,
    exitLaneCount: parkingLotsTable.exitLaneCount,
  }).from(parkingLotsTable).where(and(...baseConditions));
  const provincesWithLots = new Set(scopedLots.map((lot) => canonicalProvince(lot.city)));
  if (provinces.some((province) => !provincesWithLots.has(province))) return false;
  if (role !== "partner_admin") {
    const assignedLot = scopedLots[0];
    if (!assignedLot || provinces.length !== 1 || provinces[0] !== canonicalProvince(assignedLot.city)) return false;
  }

  const availableLanes = new Set<string>();
  const provincesWithLanes = new Set<string>();
  for (const lot of scopedLots) {
    if (!provinces.includes(canonicalProvince(lot.city))) continue;
    for (let number = 1; number <= lot.entryLaneCount; number++) {
      availableLanes.add(laneKey(lot.id, "entry", number));
      if (lanes.includes(laneKey(lot.id, "entry", number))) provincesWithLanes.add(canonicalProvince(lot.city));
    }
    for (let number = 1; number <= lot.exitLaneCount; number++) {
      availableLanes.add(laneKey(lot.id, "exit", number));
      if (lanes.includes(laneKey(lot.id, "exit", number))) provincesWithLanes.add(canonicalProvince(lot.city));
    }
  }
  return lanes.every((lane) => availableLanes.has(lane)) && provinces.every((province) => provincesWithLanes.has(province));
}

async function lockAssignmentLots(queryDb: any, role: string, partnerId: number | null, parkingLotId: number | null) {
  if (role === "technical_admin" || partnerId === null) return;
  const conditions = [eq(parkingLotsTable.partnerId, partnerId)];
  if (role !== "partner_admin" && parkingLotId !== null) {
    conditions.push(eq(parkingLotsTable.id, parkingLotId));
  }
  await queryDb.select({ id: parkingLotsTable.id }).from(parkingLotsTable)
    .where(and(...conditions)).orderBy(parkingLotsTable.id).for("update");
}

async function validInstallationAssignments(role: string, partnerId: number | null, installationIds: number[]) {
  if (role !== "technical_admin") return installationIds.length === 0;
  if (!partnerId || installationIds.length === 0 || new Set(installationIds).size !== installationIds.length) return false;
  const validInstallations = await db.select({ id: localInstallationsTable.id })
    .from(localInstallationsTable)
    .innerJoin(parkingLotsTable, eq(localInstallationsTable.lotId, parkingLotsTable.id))
    .where(and(eq(parkingLotsTable.partnerId, partnerId)));
  const validIds = new Set(validInstallations.map(({ id }) => id));
  return installationIds.every((id) => Number.isSafeInteger(id) && validIds.has(id));
}

async function accountInstallationIds(userId: number) {
  const rows = await db.select({ installationId: userLocalInstallationsTable.installationId })
    .from(userLocalInstallationsTable)
    .where(eq(userLocalInstallationsTable.userId, userId));
  return rows.map(({ installationId }) => installationId);
}

function mapDbError(req: Request, res: Response, error: unknown) {
  if ((error as { code?: string })?.code === "23505") {
    res.status(409).json({ error: "This email is already assigned to another account." });
    return;
  }
  req.log.error({ error }, "managed account operation failed");
  res.status(503).json({ error: "Account service is unavailable." });
}

router.use(requireAuth, (req, res, next) => {
  if (!requireSuperAdmin(req, res)) return;
  next();
});

router.get("/security/mfa-policy", async (_req, res): Promise<void> => {
  const [policy] = await db.select().from(authMfaPolicyTable).where(eq(authMfaPolicyTable.id, 1)).limit(1);
  const [pendingRequest] = await db.select().from(authMfaPolicyRequestsTable)
    .where(eq(authMfaPolicyRequestsTable.status, "pending_review")).limit(1);
  const requiredRoles = (policy?.requiredRoles ?? ["super_admin"]) as Array<"staff" | "super_admin" | "support_noc" | "partner_admin" | "lot_admin" | "technical_admin">;
  const eligible = await db.select({ id: usersTable.id }).from(usersTable)
    .where(and(eq(usersTable.status, "active"), inArray(usersTable.role, requiredRoles)));
  const enrolled = eligible.length
    ? await db.select({ userId: userMfaCredentialsTable.userId }).from(userMfaCredentialsTable)
      .where(and(inArray(userMfaCredentialsTable.userId, eligible.map((user) => user.id)), isNotNull(userMfaCredentialsTable.enabledAt)))
    : [];
  res.setHeader("Cache-Control", "no-store");
  res.json({
    policy: policy ?? { id: 1, requireMfa: false, requiredRoles: ["super_admin"], version: 1, approvedBy: null, approvedAt: null },
    pendingRequest,
    eligibleAccountCount: eligible.length,
    accountsNeedingMfa: eligible.length - enrolled.length,
  });
});

router.post("/security/mfa-policy/requests", async (req, res): Promise<void> => {
  const parsed = z.object({
    requireMfa: z.boolean(),
    requiredRoles: z.array(z.literal("super_admin")).length(1),
    reason: z.string().trim().min(8).max(300),
  }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Chọn vai trò, chính sách MFA và ghi rõ lý do." }); return; }
  try {
    const [request] = await db.insert(authMfaPolicyRequestsTable).values({
      requireMfa: parsed.data.requireMfa,
      requiredRoles: [...new Set(parsed.data.requiredRoles)],
      requestedBy: req.auth!.userId,
      requestReason: parsed.data.reason,
    }).returning();
    await db.insert(apiAuditLogsTable).values({
      actorUserId: req.auth!.userId, action: "MFA_POLICY_REQUESTED", resource: "auth_mfa_policy",
      resourceId: String(request.id), outcome: JSON.stringify({ requireMfa: request.requireMfa, requiredRoles: request.requiredRoles, version: request.version, reason: request.requestReason }),
    });
    res.status(201).json(request);
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") { res.status(409).json({ error: "Đã có yêu cầu chính sách MFA đang chờ duyệt." }); return; }
    mapDbError(req, res, error);
  }
});

router.post("/security/mfa-policy/requests/:requestId/review", async (req, res): Promise<void> => {
  const requestId = Number(req.params.requestId);
  const parsed = z.object({ decision: z.enum(["approve", "reject"]), reason: z.string().trim().min(8).max(300) }).safeParse(req.body);
  if (!Number.isSafeInteger(requestId) || requestId < 1 || !parsed.success) { res.status(400).json({ error: "Quyết định duyệt và lý do không hợp lệ." }); return; }
  const outcome = await db.transaction(async (tx) => {
    const [request] = await tx.select().from(authMfaPolicyRequestsTable)
      .where(eq(authMfaPolicyRequestsTable.id, requestId)).for("update");
    if (!request || request.status !== "pending_review" || request.requestedBy === req.auth!.userId) return { conflict: true as const };
    if (parsed.data.decision === "approve" && request.requireMfa) {
      const roles = request.requiredRoles as Array<"staff" | "super_admin" | "support_noc" | "partner_admin" | "lot_admin" | "technical_admin">;
      const users = await tx.select({ id: usersTable.id }).from(usersTable)
        .where(and(eq(usersTable.status, "active"), inArray(usersTable.role, roles)));
      const enrolled = users.length ? await tx.select({ userId: userMfaCredentialsTable.userId }).from(userMfaCredentialsTable)
        .where(and(inArray(userMfaCredentialsTable.userId, users.map((user) => user.id)), isNotNull(userMfaCredentialsTable.enabledAt))) : [];
      if (users.length > enrolled.length) return { missingMfa: users.length - enrolled.length };
    }
    const status = parsed.data.decision === "approve" ? "approved" : "rejected";
    const [updated] = await tx.update(authMfaPolicyRequestsTable).set({
      status, reviewedBy: req.auth!.userId, reviewReason: parsed.data.reason, reviewedAt: new Date(),
    }).where(eq(authMfaPolicyRequestsTable.id, requestId)).returning();
    if (status === "approved") {
      const [current] = await tx.select().from(authMfaPolicyTable).where(eq(authMfaPolicyTable.id, 1)).for("update");
      await tx.insert(authMfaPolicyTable).values({
        id: 1, requireMfa: request.requireMfa, requiredRoles: request.requiredRoles,
        version: (current?.version ?? 0) + 1, approvedBy: req.auth!.userId, approvedAt: new Date(), updatedAt: new Date(),
      }).onConflictDoUpdate({
        target: authMfaPolicyTable.id,
        set: {
          requireMfa: request.requireMfa, requiredRoles: request.requiredRoles,
          version: (current?.version ?? 0) + 1, approvedBy: req.auth!.userId, approvedAt: new Date(), updatedAt: new Date(),
        },
      });
    }
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: req.auth!.userId, action: `MFA_POLICY_${status.toUpperCase()}`, resource: "auth_mfa_policy",
      resourceId: String(requestId), outcome: JSON.stringify({ version: request.version, reason: parsed.data.reason, requestReason: request.requestReason }),
    });
    return { updated };
  });
  if ("conflict" in outcome) { res.status(409).json({ error: "Chỉ một Super Admin khác người gửi được duyệt yêu cầu đang chờ." }); return; }
  if ("missingMfa" in outcome) { res.status(409).json({ error: `${outcome.missingMfa} tài khoản thuộc vai trò được chọn chưa bật MFA; chính sách chưa được áp dụng.`, accountsNeedingMfa: outcome.missingMfa }); return; }
  res.json(outcome.updated);
});

router.get("/:id/sessions", async (req, res): Promise<void> => {
  const id = isValidId(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid account id." }); return; }
  const sessions = await db.select({
    id: authSessionsTable.id, createdAt: authSessionsTable.createdAt, lastSeenAt: authSessionsTable.lastSeenAt,
    expiresAt: authSessionsTable.expiresAt, revokedAt: authSessionsTable.revokedAt,
    ipAddress: authSessionsTable.ipAddress, userAgent: authSessionsTable.userAgent,
  }).from(authSessionsTable).where(eq(authSessionsTable.userId, id)).orderBy(authSessionsTable.createdAt);
  res.setHeader("Cache-Control", "no-store");
  res.json(sessions);
});

router.post("/:id/sessions/:sessionId/revoke", async (req, res): Promise<void> => {
  const id = isValidId(req.params.id), sessionId = Number(req.params.sessionId);
  const parsed = z.object({ reason: z.string().trim().min(8).max(300) }).safeParse(req.body);
  if (!id || !Number.isSafeInteger(sessionId) || sessionId < 1 || !parsed.success) {
    res.status(400).json({ error: "Phiên và lý do thu hồi không hợp lệ." }); return;
  }
  const result = await db.transaction(async (tx) => {
    const [session] = await tx.select({ id: authSessionsTable.id, revokedAt: authSessionsTable.revokedAt })
      .from(authSessionsTable).where(and(eq(authSessionsTable.id, sessionId), eq(authSessionsTable.userId, id))).for("update");
    if (!session || session.revokedAt) return false;
    await tx.update(authSessionsTable).set({ revokedAt: new Date() }).where(eq(authSessionsTable.id, sessionId));
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: req.auth!.userId, action: "AUTH_SESSION_REVOKED", resource: "auth_session",
      resourceId: String(sessionId), outcome: JSON.stringify({ targetUserId: id, reason: parsed.data.reason }),
      ipAddress: req.ip ?? null,
    });
    return true;
  });
  if (!result) { res.status(404).json({ error: "Phiên không tồn tại hoặc đã được thu hồi." }); return; }
  res.json({ success: true, sessionId });
});

router.get("/local-installations", async (req, res): Promise<void> => {
  try {
    const lots = await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable);
    if (lots.length) {
      await db.insert(localInstallationsTable)
        .values(lots.map(({ id }) => ({ lotId: id })))
        .onConflictDoNothing({ target: localInstallationsTable.lotId });
    }
    const installations = await db.select({
      id: localInstallationsTable.id,
      lotId: localInstallationsTable.lotId,
      name: localInstallationsTable.name,
      lotName: parkingLotsTable.name,
      partnerId: parkingLotsTable.partnerId,
    }).from(localInstallationsTable)
      .innerJoin(parkingLotsTable, eq(localInstallationsTable.lotId, parkingLotsTable.id))
      .orderBy(parkingLotsTable.name);
    res.json(installations);
  } catch (error) {
    mapDbError(req, res, error);
  }
});

router.get("/", async (req, res): Promise<void> => {
  try {
    const accounts = await db
      .select({
        id: usersTable.id,
        name: usersTable.name,
        email: usersTable.email,
        role: usersTable.role,
        partnerId: usersTable.partnerId,
        parkingLotId: usersTable.parkingLotId,
        assignedProvinces: usersTable.assignedProvinces,
        assignedLanes: usersTable.assignedLanes,
        status: usersTable.status,
        createdAt: usersTable.createdAt,
        partnerName: partnersTable.companyName,
        parkingLotName: parkingLotsTable.name,
      })
      .from(usersTable)
      .leftJoin(partnersTable, eq(usersTable.partnerId, partnersTable.id))
      .leftJoin(parkingLotsTable, eq(usersTable.parkingLotId, parkingLotsTable.id))
      .orderBy(usersTable.createdAt);
    const links = accounts.length ? await db.select({
      userId: userLocalInstallationsTable.userId,
      installationId: localInstallationsTable.id,
      installationName: localInstallationsTable.name,
      lotName: parkingLotsTable.name,
    }).from(userLocalInstallationsTable)
      .innerJoin(localInstallationsTable, eq(userLocalInstallationsTable.installationId, localInstallationsTable.id))
      .innerJoin(parkingLotsTable, eq(localInstallationsTable.lotId, parkingLotsTable.id)) : [];
    const linksByUser = new Map<number, typeof links>();
    for (const link of links) linksByUser.set(link.userId, [...(linksByUser.get(link.userId) ?? []), link]);
    res.json(ManagedAccountsResponse.parse(accounts.map((account) => {
      const installations = linksByUser.get(account.id) ?? [];
      return {
        ...account,
        localInstallationIds: installations.map(({ installationId }) => installationId),
        localInstallationNames: installations.map(({ installationName, lotName }) => `${lotName} · ${installationName}`),
      };
    })));
  } catch (error) {
    mapDbError(req, res, error);
  }
});

router.post("/", async (req, res): Promise<void> => {
  const parsed = CreateAccountInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a valid name, email, password, role, and account scope." });
    return;
  }
  const data = parsed.data;
  const email = data.email.trim().toLowerCase();
  try {
    if (!(await validScope(data.role, data.partnerId, data.parkingLotId))) {
      res.status(400).json({ error: "The selected partner and parking lot do not match the chosen role." });
      return;
    }
    if (!(await validInstallationAssignments(data.role, data.partnerId, data.localInstallationIds))) {
      res.status(400).json({ error: "Choose at least one Local Installation belonging to the selected partner." });
      return;
    }
    if (!(await validAssignments(data.role, data.partnerId, data.parkingLotId, data.assignedProvinces, data.assignedLanes))) {
      res.status(400).json({ error: "Choose provinces and lanes that belong to the selected partner and parking lot." });
      return;
    }
    const accountId = await db.transaction(async (tx) => {
      await lockAssignmentLots(tx, data.role, data.partnerId, data.parkingLotId);
      if (!(await validAssignments(data.role, data.partnerId, data.parkingLotId, data.assignedProvinces, data.assignedLanes, tx))) {
        return null;
      }
      const [created] = await tx.insert(usersTable).values({
        name: data.name.trim(),
        email,
        passwordHash: hashPassword(data.password),
        role: data.role,
        partnerId: data.partnerId,
        parkingLotId: data.parkingLotId,
        assignedProvinces: data.assignedProvinces,
        assignedLanes: data.assignedLanes,
        status: "active",
      }).returning({ id: usersTable.id });
      if (data.localInstallationIds.length) {
        await tx.insert(userLocalInstallationsTable).values(data.localInstallationIds.map((installationId) => ({
          userId: created.id, installationId,
        })));
      }
      return created.id;
    });
    if (accountId === null) {
      res.status(400).json({ error: "The selected lanes changed while the account was being saved. Review the lane assignments and try again." });
      return;
    }
    res.status(201).json(ManagedAccountResponse.parse(await readManagedAccount(accountId)));
  } catch (error) {
    mapDbError(req, res, error);
  }
});

router.patch("/:id", async (req, res): Promise<void> => {
  const id = isValidId(req.params.id);
  if (!id) {
    res.status(400).json({ error: "Invalid account id." });
    return;
  }
  const parsed = UpdateAccountInput.safeParse(req.body);
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
    res.status(400).json({ error: "Provide valid account details to update." });
    return;
  }
  try {
    const [existing] = await db.select().from(usersTable).where(eq(usersTable.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    if (existing.role === "super_admin") {
      res.status(403).json({ error: "This account role cannot be changed through account management." });
      return;
    }
    const data = parsed.data;
    const role = data.role ?? existing.role;
    const partnerId = data.partnerId === undefined ? existing.partnerId : data.partnerId;
    const parkingLotId = data.parkingLotId === undefined ? existing.parkingLotId : data.parkingLotId;
    const assignedProvinces = data.assignedProvinces ?? existing.assignedProvinces;
    const assignedLanes = data.assignedLanes ?? existing.assignedLanes;
    const localInstallationIds = data.localInstallationIds ?? await accountInstallationIds(id);
    if (existing.role === "technical_admin" && role !== existing.role) {
      res.status(403).json({ error: "A technical account role cannot be changed through account management." });
      return;
    }
    if (!(await validScope(role, partnerId, parkingLotId))) {
      res.status(400).json({ error: "The selected partner and parking lot do not match the chosen role." });
      return;
    }
    if (!(await validInstallationAssignments(role, partnerId, localInstallationIds))) {
      res.status(400).json({ error: "Choose at least one Local Installation belonging to the selected partner." });
      return;
    }
    if (!(await validAssignments(role, partnerId, parkingLotId, assignedProvinces, assignedLanes))) {
      res.status(400).json({ error: "Choose provinces and lanes that belong to the selected partner and parking lot." });
      return;
    }
    const assignmentsSaved = await db.transaction(async (tx) => {
      await lockAssignmentLots(tx, role, partnerId, parkingLotId);
      if (!(await validAssignments(role, partnerId, parkingLotId, assignedProvinces, assignedLanes, tx))) {
        return false;
      }
      await tx.update(usersTable).set({
        ...(data.name !== undefined ? { name: data.name.trim() } : {}),
        ...(data.email !== undefined ? { email: data.email.trim().toLowerCase() } : {}),
        role,
        partnerId,
        parkingLotId,
        assignedProvinces,
        assignedLanes,
      }).where(eq(usersTable.id, id));
      await tx.delete(userLocalInstallationsTable).where(eq(userLocalInstallationsTable.userId, id));
      if (localInstallationIds.length) {
        await tx.insert(userLocalInstallationsTable).values(localInstallationIds.map((installationId) => ({
          userId: id, installationId,
        })));
      }
      return true;
    });
    if (!assignmentsSaved) {
      res.status(400).json({ error: "The selected lanes changed while the account was being saved. Review the lane assignments and try again." });
      return;
    }
    res.json(ManagedAccountResponse.parse(await readManagedAccount(id)));
  } catch (error) {
    mapDbError(req, res, error);
  }
});

router.patch("/:id/status", async (req, res): Promise<void> => {
  const id = isValidId(req.params.id);
  const parsed = UpdateManagedAccountStatusBody.safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: "Provide a valid account id and status." });
    return;
  }
  try {
    const [existing] = await db.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    if (existing.role === "super_admin" || existing.role === "technical_admin") {
      res.status(403).json({ error: "This account role cannot be changed through account management." });
      return;
    }
    await db.transaction(async (tx) => {
      await tx.update(usersTable).set({ status: parsed.data.status }).where(eq(usersTable.id, id));
      if (parsed.data.status !== "active") {
        await tx.update(authSessionsTable).set({ revokedAt: new Date() })
          .where(and(eq(authSessionsTable.userId, id), isNull(authSessionsTable.revokedAt)));
      }
    });
    res.json(UpdateManagedAccountStatusResponse.parse(await readManagedAccount(id)));
  } catch (error) {
    mapDbError(req, res, error);
  }
});

router.post("/:id/reset-password", async (req, res): Promise<void> => {
  const id = isValidId(req.params.id);
  const parsed = ResetManagedAccountPasswordBody.safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: "Provide a valid account id and a password of at least 12 characters." });
    return;
  }
  try {
    const [existing] = await db.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    if (existing.role === "super_admin" || existing.role === "technical_admin") {
      res.status(403).json({ error: "This account role cannot be changed through account management." });
      return;
    }
    await db.transaction(async (tx) => {
      await tx.update(usersTable).set({ passwordHash: hashPassword(parsed.data.password) }).where(eq(usersTable.id, id));
      await tx.update(authSessionsTable).set({ revokedAt: new Date() })
        .where(and(eq(authSessionsTable.userId, id), isNull(authSessionsTable.revokedAt)));
    });
    res.json(ResetManagedAccountPasswordResponse.parse({
      success: true,
      message: "Password updated. The account must sign in again.",
    }));
  } catch (error) {
    mapDbError(req, res, error);
  }
});

export default router;
