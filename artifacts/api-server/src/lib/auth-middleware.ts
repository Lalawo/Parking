import type { NextFunction, Request, Response } from "express";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { apiAuditLogsTable, apiClientCredentialsTable, authSessionsTable, camerasTable, db, devicesTable, iotGatewaysTable, localInstallationsTable, parkingGatesTable, parkingLotsTable, parkingSessionsTable, staffTable, subscriptionsTable, ticketsTable, transactionsTable, pricingRulesTable, userLocalInstallationsTable, usersTable, supportAccessGrantsTable, platformAdminConfigsTable } from "@workspace/db";
import { laneScopeMatches, lotScopeMatches, partnerScopeMatches, provinceScopeMatches, requiredRoleScope, roleCanAccessPath, roleCanMutate } from "./role-policy";
import { enforcePlatformRuntimePolicy } from "./platform-runtime-policy";
import { apiClientScopeAllows, credentialIsUsable, digestApiKey } from "./api-client-credentials";

export type AuthContext = {
  userId: number;
  role: string;
  partnerId: number | null;
  parkingLotId: number | null;
  assignedInstallationIds: number[];
  assignedProvinces: string[];
  assignedLanes: string[];
  allowedLotIds: number[];
  /** True when the account was explicitly limited to provinces (not merely derived from its current lots). */
  provincesRestricted?: boolean;
  sessionHash: string;
  apiClientId?: number;
  apiClientScopes?: string[];
  apiClientRateLimit?: number;
};

declare global {
  namespace Express {
    interface Request { auth?: AuthContext }
  }
}

export const hashSessionToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function passwordMatches(password: string, stored: string) {
  const parts = stored.split(":");
  if (parts.length === 4 && parts[0] === "scrypt" && parts[1] === "v1") {
    const actual = scryptSync(password, parts[2], 64);
    const expected = Buffer.from(parts[3], "hex");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
  const actual = Buffer.from(password);
  const expected = Buffer.from(stored);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:v1:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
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
const makeLaneKey = (lotId: number, direction: "entry" | "exit", number: number) => `${lotId}:${direction}:${number}`;
const apiClientRateWindows = new Map<number, { startedAt: number; count: number }>();

async function resolveAccountAssignments(user: typeof usersTable.$inferSelect) {
  const assignedInstallations = user.role === "technical_admin"
    ? await db.select({
      installationId: userLocalInstallationsTable.installationId,
      lotId: localInstallationsTable.lotId,
    }).from(userLocalInstallationsTable)
      .innerJoin(localInstallationsTable, eq(userLocalInstallationsTable.installationId, localInstallationsTable.id))
      .where(eq(userLocalInstallationsTable.userId, user.id))
    : [];
  const assignedInstallationIds = assignedInstallations.map(({ installationId }) => installationId);
  const technicalLotIds = new Set(assignedInstallations.map(({ lotId }) => lotId));
  const allLots = await db.select({
    id: parkingLotsTable.id,
    partnerId: parkingLotsTable.partnerId,
    city: parkingLotsTable.city,
    entryLaneCount: parkingLotsTable.entryLaneCount,
    exitLaneCount: parkingLotsTable.exitLaneCount,
  }).from(parkingLotsTable);
  const baseLots = user.role === "technical_admin"
    ? allLots.filter((lot) => technicalLotIds.has(lot.id))
    : user.role === "partner_admin"
    ? allLots.filter((lot) => lot.partnerId === user.partnerId)
    : user.role === "support_noc"
      ? allLots.filter((lot) => user.assignedProvinces.includes(canonicalProvince(lot.city)))
    : user.parkingLotId ? allLots.filter((lot) => lot.id === user.parkingLotId) : [];
  const assignedProvinces = user.assignedProvinces.length
    ? user.assignedProvinces
    : [...new Set(baseLots.map((lot) => canonicalProvince(lot.city)))];
  const availableLanes = baseLots.flatMap((lot) => [
    ...Array.from({ length: lot.entryLaneCount }, (_, i) => makeLaneKey(lot.id, "entry", i + 1)),
    ...Array.from({ length: lot.exitLaneCount }, (_, i) => makeLaneKey(lot.id, "exit", i + 1)),
  ]);
  const assignedLanes = user.assignedLanes.length
    ? user.assignedLanes.filter((lane) => availableLanes.includes(lane))
    : availableLanes;
  const allowedLotIds = user.role === "technical_admin"
    ? [...technicalLotIds]
    : user.role === "support_noc" ? baseLots.map((lot) => lot.id)
    : user.role === "super_admin" ? allLots.map((lot) => lot.id) : baseLots
    .filter((lot) => provinceScopeMatches(assignedProvinces, canonicalProvince(lot.city)))
    .filter((lot) => assignedLanes.some((key) => key.startsWith(`${lot.id}:`)))
    .map((lot) => lot.id);
  return { assignedProvinces, assignedLanes, allowedLotIds, assignedInstallationIds, provincesRestricted: user.assignedProvinces.length > 0 };
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (req.path === "/local-core/sync/batch" || req.path === "/local-core/sync/heartbeat" ||
    req.path === "/local-core/sync/diagnostics" || req.path === "/local-core/agent/poll" ||
    req.path === "/local-core/agent/report" || req.path === "/local-core/cameras/plate-events" ||
    req.path === "/local-core/sync/card-snapshot" || req.path === "/local-core/sync/card-snapshot/ack") return next();
  const token = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{40,})$/)?.[1];
  if (!token) return res.status(401).json({ error: "Authentication required." });
  const sessionHash = hashSessionToken(token);
  try {
    if (token.startsWith("parkos_api_")) {
      const [credential] = await db.select().from(apiClientCredentialsTable)
      .where(eq(apiClientCredentialsTable.keyHash, digestApiKey(token))).limit(1);
      if (!credential || !credentialIsUsable(credential.status, credential.expiresAt)) {
        return res.status(401).json({ error: "API key invalid, expired, or revoked." });
      }
      const [config] = await db.select().from(platformAdminConfigsTable)
        .where(eq(platformAdminConfigsTable.id, credential.configId)).limit(1);
      if (!config || config.category !== "api_client" || config.status !== "published" || !config.enabled) {
        return res.status(401).json({ error: "API client disabled." });
      }
      const scopes = Array.isArray(config.configuration.scopes) ? config.configuration.scopes.filter((scope): scope is string => typeof scope === "string") : [];
      const allowedLotIds = Array.isArray(config.configuration.parkingLotIds)
        ? config.configuration.parkingLotIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0) : [];
      await db.update(apiClientCredentialsTable).set({ lastUsedAt: new Date() }).where(eq(apiClientCredentialsTable.id, credential.id));
      req.auth = {
        userId: credential.createdBy ?? config.updatedBy ?? 0, role: "api_client",
        partnerId: null, parkingLotId: null, assignedInstallationIds: [], assignedProvinces: [], assignedLanes: [],
        allowedLotIds, sessionHash, apiClientId: config.id, apiClientScopes: scopes,
        apiClientRateLimit: Number(config.configuration.rateLimitPerMinute) || 60,
      };
      return next();
    }
    const [session] = await db.select().from(authSessionsTable).where(eq(authSessionsTable.tokenHash, sessionHash)).limit(1);
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) return res.status(401).json({ error: "Session expired or revoked." });
    if (Date.now() - session.lastSeenAt.getTime() >= 60_000) {
      await db.update(authSessionsTable).set({ lastSeenAt: new Date() }).where(eq(authSessionsTable.tokenHash, sessionHash));
    }
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, session.userId)).limit(1);
    if (!user || user.status !== "active") return res.status(401).json({ error: "Account inactive." });
    const assignments = await resolveAccountAssignments(user);
    req.auth = {
      userId: user.id,
      role: user.role,
      partnerId: user.partnerId,
      parkingLotId: user.parkingLotId,
      ...assignments,
      sessionHash,
    };
    return next();
  } catch (error) {
    req.log?.error({ error }, "authentication check failed");
    return res.status(503).json({ error: "Authentication service unavailable." });
  }
}

export async function authorizeApi(req: Request, res: Response, next: NextFunction) {
  if (req.path === "/local-core/sync/batch" || req.path === "/local-core/sync/heartbeat" ||
    req.path === "/local-core/sync/diagnostics" || req.path === "/local-core/agent/poll" ||
    req.path === "/local-core/agent/report" || req.path === "/local-core/cameras/plate-events" ||
    req.path === "/local-core/sync/card-snapshot" || req.path === "/local-core/sync/card-snapshot/ack") return next();
  const auth = req.auth;
  if (!auth) return res.status(401).json({ error: "Authentication required." });
  if (auth.apiClientId) {
    if (!apiClientScopeAllows(auth.apiClientScopes ?? [], req.method, req.path) || auth.allowedLotIds.length === 0) {
      return res.status(403).json({ error: "API key scope does not permit this request." });
    }
    const requestedLotId = Number(req.query.lotId ?? req.params.id);
    if (Number.isSafeInteger(requestedLotId) && requestedLotId > 0 && !auth.allowedLotIds.includes(requestedLotId)) {
      return res.status(403).json({ error: "API key parking lot scope violation." });
    }
    const now = Date.now();
    let window = apiClientRateWindows.get(auth.apiClientId);
    if (!window || now - window.startedAt >= 60_000) window = { startedAt: now, count: 0 };
    window.count += 1; apiClientRateWindows.set(auth.apiClientId, window);
    if (window.count > (auth.apiClientRateLimit ?? 60)) return res.status(429).json({ error: "API client rate limit exceeded." });
  }
  const requiredScope = requiredRoleScope(auth.role);
  if (requiredScope === "partner" && !auth.partnerId) return res.status(403).json({ error: "This account has no assigned partner scope." });
  if (requiredScope === "site" && auth.role === "support_noc" && auth.allowedLotIds.length === 0) return res.status(403).json({ error: "This account has no assigned support sites." });
  if (requiredScope === "site" && auth.role !== "support_noc" && !auth.parkingLotId) return res.status(403).json({ error: "This account has no assigned site scope." });
  if (requiredScope === "installation" && auth.assignedInstallationIds.length === 0) return res.status(403).json({ error: "This account has no assigned Local Installation." });
  const path = req.path;
  if (!roleCanAccessPath(auth.role, path)) {
    return res.status(403).json({ error: "Role is not permitted to access this API." });
  }
  if (!roleCanMutate(auth.role, req.method, path)) return res.status(403).json({ error: "Role is not permitted to perform this action." });
  try {
    if (!await enforcePlatformRuntimePolicy(req, res)) return;
  } catch (error) {
    req.log?.error({ error }, "platform runtime policy check failed");
    return res.status(503).json({ error: "Runtime policy could not be verified." });
  }
  if (auth.role === "support_noc" && path.startsWith("/transactions") && req.method === "GET") {
    const lotId = Number(req.query.lotId);
    if (!Number.isSafeInteger(lotId) || !auth.allowedLotIds.includes(lotId)) {
      return res.status(403).json({ error: "A scoped, approved temporary access grant is required." });
    }
    const [grant] = await db.select({ id: supportAccessGrantsTable.id }).from(supportAccessGrantsTable)
      .where(and(
        eq(supportAccessGrantsTable.requesterId, auth.userId),
        eq(supportAccessGrantsTable.lotId, lotId),
        eq(supportAccessGrantsTable.status, "approved"),
        gt(supportAccessGrantsTable.expiresAt, new Date()),
      )).limit(1);
    if (!grant) return res.status(403).json({ error: "Temporary transaction-view access is not active." });
  }
  const allowedLotIds = new Set(auth.allowedLotIds);
  // A route that has just created a lot inside the caller's scope registers it here,
  // otherwise the response filter below would drop the brand-new row (empty 201 body).
  res.locals.grantLotScope = (lotId: number) => { allowedLotIds.add(lotId); };
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    const restrict = (value: unknown): unknown => {
      if (value instanceof Date) return value.toISOString();
      if (Array.isArray(value)) return value.map(restrict).filter((item) => item !== undefined);
      if (!value || typeof value !== "object") return value;
      const row = value as Record<string, unknown>;
      const rowLotId = Number(row.lotId);
      const looksLikeLot = row.city !== undefined && row.partnerId !== undefined && row.id !== undefined &&
        (row.address !== undefined || row.capacity !== undefined);
      const lotId = looksLikeLot ? Number(row.id) : rowLotId;
      if (auth.role !== "super_admin" && Number.isSafeInteger(lotId) && lotId > 0 && !allowedLotIds.has(lotId)) return undefined;
      const lane = typeof row.laneKey === "string" ? row.laneKey : typeof row.laneId === "string" ? row.laneId : null;
      if (auth.role !== "super_admin" && lane && !laneScopeMatches(auth.assignedLanes, lane)) return undefined;
      return Object.fromEntries(Object.entries(row).map(([key, item]) => [key, restrict(item)]).filter(([, item]) => item !== undefined));
    };
    return originalJson(restrict(body));
  }) as typeof res.json;
  const requestedProvince = req.query.province ?? req.query.city ?? req.body?.province ?? req.body?.city;
  // A Partner Admin without an explicit province restriction may register a lot in a new province
  // (its province scope is otherwise only derived from the lots it already has, so the first lot could never be created).
  const registeringOwnLot = auth.role === "partner_admin" && !auth.provincesRestricted && path === "/parking-lots" && req.method === "POST";
  if (auth.role !== "super_admin" && !registeringOwnLot && typeof requestedProvince === "string" && !provinceScopeMatches(auth.assignedProvinces, canonicalProvince(requestedProvince))) {
    return res.status(403).json({ error: "Province assignment violation." });
  }
  const requestedLane = req.query.laneId ?? req.query.laneKey ?? req.body?.laneId ?? req.body?.laneKey;
  let requestedLaneLotId: number | null = null;
  if (requestedLane !== undefined && auth.role !== "super_admin") {
    if (typeof requestedLane !== "string" || !laneScopeMatches(auth.assignedLanes, requestedLane)) {
      return res.status(403).json({ error: "Lane assignment violation." });
    }
    requestedLaneLotId = Number(requestedLane.split(":")[0]);
    if (!allowedLotIds.has(requestedLaneLotId)) return res.status(403).json({ error: "Lane assignment violation." });
    const targetLotId = Number(req.body?.lotId ?? req.query.lotId);
    if (Number.isInteger(targetLotId) && targetLotId > 0 && targetLotId !== requestedLaneLotId) {
      return res.status(403).json({ error: "The selected lane does not belong to the requested parking lot." });
    }
  }
  const laneDirection = auth.role === "super_admin" ? null : path === "/tickets/entry" || (path === "/parking-sessions" && req.method === "POST")
    ? "entry"
    : (path.endsWith("/exit") || (path.endsWith("/exit-authorization") && req.method === "POST")) && (path.startsWith("/tickets/") || path.startsWith("/parking-sessions/"))
      ? "exit"
      : null;
  if (laneDirection && !auth.assignedLanes.some((lane) => lane.split(":")[1] === laneDirection)) {
    return res.status(403).json({ error: `${laneDirection === "entry" ? "Entry" : "Exit"} lane assignment required.` });
  }
  const isLaneMutation = auth.role !== "super_admin" && (path === "/tickets/entry" || (path === "/parking-sessions" && req.method === "POST") ||
    ((path.endsWith("/exit") || (path.endsWith("/exit-authorization") && req.method === "POST")) && (path.startsWith("/tickets/") || path.startsWith("/parking-sessions/")))) &&
    ["POST", "PUT", "PATCH"].includes(req.method);
  if (isLaneMutation) {
    if (typeof requestedLane !== "string" || requestedLane.split(":")[1] !== laneDirection) {
      return res.status(403).json({ error: "Select an assigned lane for this operation." });
    }
  }
  const sitePromotionMutation = path === "/pricing/site-promotions"
    || /^\/pricing\/site-promotions\/\d+\/submit$/.test(path);
  if (path.startsWith("/pricing") && req.method !== "GET" && auth.role !== "super_admin" && !sitePromotionMutation && !Number(req.body?.lotId)) {
    return res.status(403).json({ error: "A site-specific pricing rule is required." });
  }
  if (auth.role === "partner_admin" && auth.partnerId) {
    if (req.query.partnerId && String(req.query.partnerId) !== String(auth.partnerId)) return res.status(403).json({ error: "Partner scope violation." });
    if (req.body && typeof req.body === "object") {
      if (req.body.partnerId != null && Number(req.body.partnerId) !== auth.partnerId) return res.status(403).json({ error: "Partner scope violation." });
      req.body.partnerId = auth.partnerId;
    }
  }
  if ((auth.role === "lot_admin" || auth.role === "staff") && auth.parkingLotId) {
    if (req.query.lotId && Number(req.query.lotId) !== auth.parkingLotId) return res.status(403).json({ error: "Parking lot scope violation." });
    if (req.body && typeof req.body === "object") {
      if (req.body.lotId != null && Number(req.body.lotId) !== auth.parkingLotId) return res.status(403).json({ error: "Parking lot scope violation." });
      req.body.lotId = auth.parkingLotId;
    }
  }
  try {
    const submittedPartnerId = Number(req.body?.partnerId);
    if (Number.isInteger(submittedPartnerId) && submittedPartnerId > 0 && auth.role !== "super_admin") {
      if (auth.role === "partner_admin" && submittedPartnerId !== auth.partnerId) return res.status(403).json({ error: "Partner scope violation." });
      if ((auth.role === "lot_admin" || auth.role === "staff") && auth.parkingLotId) {
        const [assignedLot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, auth.parkingLotId)).limit(1);
        if (!assignedLot || assignedLot.partnerId !== submittedPartnerId) return res.status(403).json({ error: "Partner scope violation." });
      }
    }
    const parts = path.split("/").filter(Boolean);
    const id = Number(parts[1]);
    const lotId = Number(req.body?.lotId ?? req.query.lotId);
    if (Number.isInteger(lotId) && lotId > 0 && auth.role !== "super_admin") {
      const [lot] = await db.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
      const allowed = lot && (auth.role === "partner_admin"
        ? partnerScopeMatches(auth.role, auth.partnerId, lot.partnerId)
        : auth.role === "technical_admin" || auth.role === "support_noc"
          ? auth.allowedLotIds.includes(lot.id)
          : lotScopeMatches(auth.role, auth.parkingLotId, lot.id));
      if (!allowed || !allowedLotIds.has(lot.id)) return res.status(403).json({ error: "Parking lot or assignment scope violation." });
    }
    if (!Number.isInteger(id) || id < 1 || auth.role === "super_admin") return next();
    if (parts[0] === "parking-lots" && requestedLaneLotId !== null && requestedLaneLotId !== id) {
      return res.status(403).json({ error: "The selected lane does not belong to the requested parking lot." });
    }
    if (parts[0] === "partners" && auth.role === "partner_admin" && !partnerScopeMatches(auth.role, auth.partnerId, id)) {
      return res.status(403).json({ error: "Partner scope violation." });
    }
    if (parts[0] === "parking-lots" && (auth.role === "lot_admin" || auth.role === "staff")) {
      if (!lotScopeMatches(auth.role, auth.parkingLotId, id) || !allowedLotIds.has(id)) return res.status(403).json({ error: "Parking lot scope violation." });
    }
    if (parts[0] === "parking-lots" && auth.role === "partner_admin") {
      const [lot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, id)).limit(1);
      if (!lot || lot.partnerId !== auth.partnerId || !allowedLotIds.has(id)) return res.status(403).json({ error: "Partner scope violation." });
    }
    if (["devices", "cameras", "iot-gateways", "parking-gates"].includes(parts[0] ?? "") && Number.isInteger(id) && id > 0) {
      const tables = { devices: devicesTable, cameras: camerasTable, "iot-gateways": iotGatewaysTable, "parking-gates": parkingGatesTable } as const;
      const [row] = await db.select({ lotId: tables[parts[0] as keyof typeof tables].lotId })
        .from(tables[parts[0] as keyof typeof tables])
        .where(eq(tables[parts[0] as keyof typeof tables].id, id)).limit(1);
      if (!row || !allowedLotIds.has(row.lotId)) {
        return res.status(403).json({ error: "Installation scope violation." });
      }
    }
    if (parts[0] === "parking-sessions") {
      const [row] = await db.select({ lotId: parkingSessionsTable.lotId }).from(parkingSessionsTable).where(eq(parkingSessionsTable.id, id)).limit(1);
      if (!row) return res.status(404).json({ error: "Session not found." });
      if (requestedLaneLotId !== null && requestedLaneLotId !== row.lotId) return res.status(403).json({ error: "The selected lane does not belong to this session." });
      const [lot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, row.lotId)).limit(1);
      const allowed = auth.role === "partner_admin" ? lot?.partnerId === auth.partnerId && allowedLotIds.has(row.lotId) : row.lotId === auth.parkingLotId && allowedLotIds.has(row.lotId);
      if (!allowed) return res.status(403).json({ error: "Parking lot scope violation." });
    } else if (parts[0] === "tickets") {
      const [row] = await db.select({ lotId: ticketsTable.lotId }).from(ticketsTable).where(eq(ticketsTable.id, id)).limit(1);
      if (!row) return res.status(404).json({ error: "Ticket not found." });
      if (requestedLaneLotId !== null && requestedLaneLotId !== row.lotId) return res.status(403).json({ error: "The selected lane does not belong to this ticket." });
      const [lot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, row.lotId)).limit(1);
      const allowed = auth.role === "partner_admin" ? lot?.partnerId === auth.partnerId && allowedLotIds.has(row.lotId) : row.lotId === auth.parkingLotId && allowedLotIds.has(row.lotId);
      if (!allowed) return res.status(403).json({ error: "Parking lot scope violation." });
    } else if (parts[0] === "staff") {
      const [row] = await db.select({ partnerId: staffTable.partnerId, lotId: staffTable.lotId }).from(staffTable).where(eq(staffTable.id, id)).limit(1);
      if (!row) return res.status(404).json({ error: "Staff record not found." });
      const allowed = row.lotId !== null && (auth.role === "partner_admin"
        ? row.partnerId === auth.partnerId && allowedLotIds.has(row.lotId)
        : row.lotId === auth.parkingLotId && allowedLotIds.has(row.lotId));
      if (!allowed) return res.status(403).json({ error: "Data scope violation." });
    } else if (parts[0] === "subscriptions") {
      const [row] = await db.select({ partnerId: subscriptionsTable.partnerId }).from(subscriptionsTable).where(eq(subscriptionsTable.id, id)).limit(1);
      if (!row || (auth.role === "partner_admin" && row.partnerId !== auth.partnerId)) return res.status(403).json({ error: "Partner scope violation." });
    } else if (parts[0] === "transactions") {
      const [row] = await db.select({ partnerId: transactionsTable.partnerId, lotId: transactionsTable.lotId }).from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
      if (!row) return res.status(404).json({ error: "Transaction not found." });
      const allowed = auth.role === "partner_admin"
        ? row.partnerId === auth.partnerId && allowedLotIds.has(row.lotId)
        : row.lotId === auth.parkingLotId && allowedLotIds.has(row.lotId);
      if (!allowed) return res.status(403).json({ error: "Data scope violation." });
    } else if (parts[0] === "pricing") {
      const [row] = await db.select({ lotId: pricingRulesTable.lotId }).from(pricingRulesTable).where(eq(pricingRulesTable.id, id)).limit(1);
      if (!row || row.lotId === null) return res.status(403).json({ error: "Parking lot scope violation." });
      const [lot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, row.lotId)).limit(1);
      const allowed = auth.role === "partner_admin" ? lot?.partnerId === auth.partnerId && allowedLotIds.has(row.lotId) : row.lotId === auth.parkingLotId && allowedLotIds.has(row.lotId);
      if (!allowed) return res.status(403).json({ error: "Parking lot scope violation." });
    }
    return next();
  } catch (error) {
    req.log?.error({ error }, "scope check failed");
    if (!res.headersSent) res.status(503).json({ error: "Authorization service unavailable." });
  }
}

export function auditSensitiveApi(req: Request, res: Response, next: NextFunction) {
  const mutation = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method);
  res.once("finish", () => {
    // Keep successful reads quiet, but capture denied reads and all attempted mutations.
    if (!mutation && res.statusCode < 400) return;
    const pathname = req.originalUrl.split("?")[0];
    const alertDecision = pathname.match(/^\/api\/system-logs\/alerts\/(\d+)\/status$/);
    const requestedAlertStatus = req.body?.status;
    const decisionAction = alertDecision && ["acknowledged", "resolved"].includes(requestedAlertStatus)
      ? `alert.${requestedAlertStatus}`
      : null;
    const [resource = "api", resourceId] = pathname.replace(/^\/api\//, "").split("/");
    void db.insert(apiAuditLogsTable).values({
      actorUserId: req.auth?.userId ?? null,
      action: decisionAction ?? req.method,
      resource: alertDecision ? "global_alert" : resource,
      resourceId: alertDecision?.[1] ?? (resourceId && /^\d+$/.test(resourceId) ? resourceId : null),
      outcome: res.statusCode < 400 ? "success" : "failure",
      ipAddress: req.ip ?? null,
    }).catch((error) => req.log?.error({ error }, "audit log write failed"));
  });
  return next();
}
