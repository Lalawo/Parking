import { Router } from "express";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { GetPortalPreferenceResponse, LoginBody, UpdatePortalPreferenceBody, UpdatePortalPreferenceResponse } from "@workspace/api-zod";
import { apiAuditLogsTable, authMfaPolicyTable, authSessionsTable, db, localInstallationsTable, parkingLotsTable, partnersTable, userLocalInstallationsTable, usersTable, userMfaCredentialsTable, userMfaRecoveryCodesTable } from "@workspace/db";
import { auditSensitiveApi, hashPassword, hashSessionToken, passwordMatches, requireAuth } from "../lib/auth-middleware";
import { decryptTotpSecret, encryptTotpSecret, hashRecoveryCode, issueRecoveryCodes, makeTotpSecret, matchingTotpCounter, totpUri } from "../lib/mfa";

const router = Router();
const SESSION_MS = 8 * 60 * 60 * 1000;
const loginAttempts = new Map<string, number[]>();
const mfaActionAttempts = new Map<number, number[]>();
const TEST_PORTAL_ROLES = ["super_admin", "partner_admin", "lot_admin", "staff", "technical_admin"] as const;
type TestPortalRole = typeof TEST_PORTAL_ROLES[number];

function rateLimitMfaAction(req: any, res: any): boolean {
  const userId = req.auth?.userId;
  if (!userId) { res.status(401).json({ error: "Authentication required." }); return false; }
  const now = Date.now();
  const attempts = (mfaActionAttempts.get(userId) ?? []).filter((at) => now - at < 10 * 60 * 1000);
  if (attempts.length >= 10) { res.status(429).json({ error: "MFA action limit reached. Try again later." }); return false; }
  attempts.push(now); mfaActionAttempts.set(userId, attempts);
  return true;
}

router.post("/bootstrap", async (req, res) => {
  const configuredSecret = process.env.SESSION_SECRET;
  const suppliedSecret = req.headers["x-bootstrap-secret"];
  if (!configuredSecret || typeof suppliedSecret !== "string") return res.status(401).json({ error: "Unauthorized bootstrap request." });
  const supplied = Buffer.from(suppliedSecret);
  const expected = Buffer.from(configuredSecret);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return res.status(401).json({ error: "Unauthorized bootstrap request." });
  const { name, email, password } = req.body ?? {};
  if (typeof name !== "string" || name.trim().length < 2 || typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== "string" || password.length < 12) {
    return res.status(400).json({ error: "Provide a name, valid email, and password of at least 12 characters." });
  }
  try {
    const created = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(824761903)`);
      const [existing] = await tx.select({ id: usersTable.id }).from(usersTable).limit(1);
      if (existing) return false;
      const [user] = await tx.insert(usersTable).values({
        name: name.trim(), email: email.trim().toLowerCase(), passwordHash: hashPassword(password),
        role: "super_admin", status: "active",
      }).returning({ id: usersTable.id });
      await tx.insert(apiAuditLogsTable).values({ actorUserId: user.id, action: "BOOTSTRAP", resource: "auth", outcome: "success", ipAddress: req.ip ?? null });
      return true;
    });
    if (!created) return res.status(409).json({ error: "Initial administrator is already configured." });
    return res.status(201).json({ created: true, message: "Initial administrator created. Sign in to continue." });
  } catch (error) {
    req.log.error({ error }, "bootstrap failed");
    return res.status(503).json({ error: "Administrator setup failed." });
  }
});

router.post("/recover-super-admin", async (req, res) => {
  if (process.env.NODE_ENV !== "production" && process.env.API_INTEGRATION_TEST_HOOKS !== "1") {
    return res.status(404).json({ error: "Not found." });
  }
  const configuredSecret = process.env.SESSION_SECRET;
  const suppliedSecret = req.headers["x-bootstrap-secret"];
  if (!configuredSecret || typeof suppliedSecret !== "string") {
    return res.status(401).json({ error: "Unauthorized recovery request." });
  }
  const supplied = Buffer.from(suppliedSecret);
  const expected = Buffer.from(configuredSecret);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return res.status(401).json({ error: "Unauthorized recovery request." });
  }

  const parsed = z.object({
    name: z.string().trim().min(2).max(120),
    email: z.string().email().max(254),
    password: z.string().min(12).max(256),
  }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Provide a name, valid email, and password of at least 12 characters." });
  }

  const email = parsed.data.email.trim().toLowerCase();
  try {
    const recovery = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(824761904)`);
      const [used] = await tx.select({ id: apiAuditLogsTable.id })
        .from(apiAuditLogsTable)
        .where(and(
          eq(apiAuditLogsTable.action, "ADMIN_CREDENTIAL_RECOVERY"),
          eq(apiAuditLogsTable.resource, "auth"),
        ))
        .limit(1);
      if (used) return { kind: "already_used" as const };

      const [existing] = await tx.select({
        id: usersTable.id,
        role: usersTable.role,
        status: usersTable.status,
      }).from(usersTable).where(eq(usersTable.email, email)).for("update");

      if (existing && existing.role !== "super_admin") return { kind: "email_role_conflict" as const };
      if (existing && existing.status !== "active") return { kind: "account_inactive" as const };

      const user = existing
        ? (await tx.update(usersTable)
          .set({ passwordHash: hashPassword(parsed.data.password) })
          .where(eq(usersTable.id, existing.id))
          .returning({ id: usersTable.id }))[0]
        : (await tx.insert(usersTable).values({
          name: parsed.data.name,
          email,
          passwordHash: hashPassword(parsed.data.password),
          role: "super_admin",
          status: "active",
        }).returning({ id: usersTable.id }))[0];

      await tx.update(authSessionsTable).set({ revokedAt: new Date() })
        .where(and(eq(authSessionsTable.userId, user.id), isNull(authSessionsTable.revokedAt)));
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: null,
        action: "ADMIN_CREDENTIAL_RECOVERY",
        resource: "auth",
        resourceId: String(user.id),
        outcome: existing ? "password_reset" : "account_created",
        ipAddress: req.ip ?? null,
      });
      return { kind: existing ? "password_reset" as const : "account_created" as const };
    });

    if (recovery.kind === "already_used") {
      return res.status(409).json({ error: "The one-time Super Admin recovery has already been used." });
    }
    if (recovery.kind === "email_role_conflict") {
      return res.status(409).json({ error: "The email belongs to an account that is not a Super Admin." });
    }
    if (recovery.kind === "account_inactive") {
      return res.status(409).json({ error: "The Super Admin account is inactive; ask an administrator to review its status." });
    }
    return res.status(recovery.kind === "account_created" ? 201 : 200).json({
      success: true,
      created: recovery.kind === "account_created",
      message: "Super Admin credentials updated. Sign in with the new password.",
    });
  } catch (error) {
    req.log.error({ error }, "Super Admin credential recovery failed");
    return res.status(503).json({ error: "Super Admin recovery is unavailable." });
  }
});

router.post("/test-login", async (req, res) => {
  if (process.env.NODE_ENV !== "development") return res.status(404).json({ error: "Not found." });
  const role = req.body?.role;
  if (!TEST_PORTAL_ROLES.includes(role)) return res.status(400).json({ error: "Choose a valid test portal." });

  try {
    let partnerId: number | null = null;
    let parkingLotId: number | null = null;
    let localInstallationLotId: number | null = null;
    let assignedInstallationIds: number[] = [];

    if (role === "partner_admin") {
      const [partner] = await db.select({ id: partnersTable.id }).from(partnersTable).orderBy(partnersTable.id).limit(1);
      if (!partner) return res.status(409).json({ error: "Create a partner before testing the Partner Portal." });
      partnerId = partner.id;
    } else if (role === "lot_admin" || role === "staff" || role === "technical_admin") {
      const [lot] = await db.select({
        id: parkingLotsTable.id,
        partnerId: parkingLotsTable.partnerId,
      }).from(parkingLotsTable).orderBy(parkingLotsTable.id).limit(1); // deterministic: always the first site
      if (!lot) return res.status(409).json({ error: "Create a parking site before testing this portal." });
      partnerId = role === "technical_admin" ? null : lot.partnerId;
      if (role === "technical_admin") localInstallationLotId = lot.id;
      else parkingLotId = lot.id;
    }

    const email = `portal-test-${role}@parkos.local`;
    let [user] = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
    if (user && (user.role !== role || user.status !== "active")) {
      return res.status(409).json({ error: "The test account is inactive or has a different role. Ask an administrator to review it." });
    }

    if (!user) {
      const [created] = await db.insert(usersTable).values({
        name: `Portal test — ${role}`,
        email,
        passwordHash: hashPassword(randomBytes(32).toString("base64url")),
        role: role as TestPortalRole,
        partnerId,
        parkingLotId,
        status: "active",
      }).onConflictDoNothing().returning();
      user = created ?? (await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1))[0];
    }
    if (!user || user.role !== role || user.status !== "active") {
      return res.status(409).json({ error: "Could not prepare a scoped portal test account." });
    }
    if (user.partnerId !== partnerId || user.parkingLotId !== parkingLotId) {
      const [updated] = await db.update(usersTable)
        // Lane assignments belong to one site: drop the ones that do not match the new scope.
        .set({ partnerId, parkingLotId, assignedLanes: user.assignedLanes.filter((lane) => parkingLotId !== null && lane.startsWith(`${parkingLotId}:`)) })
        .where(eq(usersTable.id, user.id))
        .returning();
      if (!updated) return res.status(409).json({ error: "Could not update the scoped portal test account." });
      user = updated;
    }
    if (role === "technical_admin") {
      const [createdInstallation] = await db.insert(localInstallationsTable).values({ lotId: localInstallationLotId! })
        .onConflictDoNothing({ target: localInstallationsTable.lotId })
        .returning({ id: localInstallationsTable.id });
      const [installation] = createdInstallation
        ? [createdInstallation]
        : await db.select({ id: localInstallationsTable.id }).from(localInstallationsTable)
          .where(eq(localInstallationsTable.lotId, localInstallationLotId!)).limit(1);
      if (!installation) return res.status(409).json({ error: "Create a Local Installation before testing the technical portal." });
      assignedInstallationIds = [installation.id];
      await db.delete(userLocalInstallationsTable).where(eq(userLocalInstallationsTable.userId, user.id));
      await db.insert(userLocalInstallationsTable).values({
        userId: user.id, installationId: installation.id,
      }).onConflictDoNothing();
    }

    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + SESSION_MS);
    await db.insert(authSessionsTable).values({
      tokenHash: hashSessionToken(token),
      userId: user.id,
      expiresAt,
    });
    await db.insert(apiAuditLogsTable).values({
      actorUserId: user.id,
      action: "TEST_LOGIN",
      resource: "auth",
      outcome: "success",
      ipAddress: req.ip ?? null,
    });
    const { passwordHash: _secret, ...userSafe } = user;
    return res.json({ user: { ...userSafe, assignedInstallationIds }, token, expiresAt });
  } catch (error) {
    req.log.error({ error }, "test portal login failed");
    return res.status(503).json({ error: "Test portal login is unavailable." });
  }
});

router.post("/login", async (req, res) => {
  const ip = req.ip ?? "unknown";
  const now = Date.now();
  const attempts = (loginAttempts.get(ip) ?? []).filter((at) => now - at < 10 * 60 * 1000);
  if (attempts.length >= 10) return res.status(429).json({ error: "Too many login attempts. Try again later." });
  attempts.push(now);
  loginAttempts.set(ip, attempts);
  const parsed = LoginBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid credentials" });
  try {
    const email = parsed.data.email.trim().toLowerCase();
    const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
    if (!user || user.status !== "active" || !passwordMatches(parsed.data.password, user.passwordHash)) {
      await db.insert(apiAuditLogsTable).values({ actorUserId: null, action: "LOGIN", resource: "auth", outcome: "failure", ipAddress: ip });
      return res.status(401).json({ error: "Email hoặc mật khẩu không đúng" });
    }
    if (!user.passwordHash.startsWith("scrypt:v1:")) {
      await db.update(usersTable).set({ passwordHash: hashPassword(parsed.data.password) }).where(eq(usersTable.id, user.id));
    }
    const [policy] = await db.select().from(authMfaPolicyTable).where(eq(authMfaPolicyTable.id, 1)).limit(1);
    const [credential] = await db.select().from(userMfaCredentialsTable).where(eq(userMfaCredentialsTable.userId, user.id)).limit(1);
    const policyRequired = Boolean(policy?.requireMfa && policy.requiredRoles.includes(user.role));
    if (policyRequired && !credential?.enabledAt) {
      await db.insert(apiAuditLogsTable).values({ actorUserId: user.id, action: "LOGIN_MFA_REQUIRED", resource: "auth", outcome: "enrollment_required", ipAddress: ip });
      return res.status(403).json({ error: "Tài khoản cần thiết lập MFA trước khi chính sách có hiệu lực.", mfaEnrollmentRequired: true });
    }
    if (credential?.enabledAt || policyRequired) {
      if (!parsed.data.mfaCode) {
        return res.status(401).json({ error: "Nhập mã MFA hoặc mã khôi phục để tiếp tục.", mfaRequired: true });
      }
    }
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + SESSION_MS);
    const verified = await db.transaction(async (tx) => {
      if (credential?.enabledAt) {
        const [locked] = await tx.select().from(userMfaCredentialsTable)
          .where(eq(userMfaCredentialsTable.userId, user.id)).for("update");
        if (!locked?.enabledAt) return false;
        const secret = decryptTotpSecret(locked);
        const matchedCounter = matchingTotpCounter(secret, parsed.data.mfaCode ?? "", Date.now(), locked.lastTotpCounter);
        if (matchedCounter !== null) {
          await tx.update(userMfaCredentialsTable).set({ lastTotpCounter: matchedCounter, updatedAt: new Date() })
            .where(eq(userMfaCredentialsTable.userId, user.id));
        } else {
          const codeHash = hashRecoveryCode(parsed.data.mfaCode ?? "");
          const [recovery] = await tx.select().from(userMfaRecoveryCodesTable).where(and(
            eq(userMfaRecoveryCodesTable.userId, user.id), eq(userMfaRecoveryCodesTable.codeHash, codeHash),
            isNull(userMfaRecoveryCodesTable.usedAt),
          )).for("update");
          if (!recovery) return false;
          await tx.update(userMfaRecoveryCodesTable).set({ usedAt: new Date() }).where(eq(userMfaRecoveryCodesTable.id, recovery.id));
          await tx.insert(apiAuditLogsTable).values({ actorUserId: user.id, action: "MFA_RECOVERY_CODE_USED", resource: "auth", outcome: "success", ipAddress: ip });
        }
      }
      await tx.insert(authSessionsTable).values({
        tokenHash: hashSessionToken(token), userId: user.id, expiresAt,
        ipAddress: ip, userAgent: String(req.headers["user-agent"] ?? "").slice(0, 500) || null,
      });
      await tx.insert(apiAuditLogsTable).values({ actorUserId: user.id, action: "LOGIN", resource: "auth", outcome: credential?.enabledAt ? "success_mfa" : "success", ipAddress: ip });
      return true;
    });
    if (!verified) {
      await db.insert(apiAuditLogsTable).values({ actorUserId: user.id, action: "LOGIN_MFA_FAILED", resource: "auth", outcome: "invalid_or_replayed_code", ipAddress: ip });
      return res.status(401).json({ error: "Mã MFA không đúng, đã dùng hoặc đã hết hạn.", mfaRequired: true });
    }
    const { passwordHash: _secret, ...userSafe } = user;
    return res.json({ user: userSafe, token, expiresAt });
  } catch (error) {
    req.log.error({ error }, "login failed");
    return res.status(503).json({ error: "Authentication service unavailable." });
  }
});

router.post("/logout", requireAuth, auditSensitiveApi, async (req, res) => {
  await db.update(authSessionsTable).set({ revokedAt: new Date() }).where(eq(authSessionsTable.tokenHash, req.auth!.sessionHash));
  return res.json({ success: true });
});

router.get("/me", requireAuth, async (req, res) => {
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.auth!.userId)).limit(1);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const { passwordHash: _secret, ...userSafe } = user;
  return res.json({ ...userSafe, assignedInstallationIds: req.auth!.assignedInstallationIds });
});

router.get("/portal-preference", requireAuth, async (req, res): Promise<void> => {
  const [user] = await db.select({ preferredPortalRole: usersTable.preferredPortalRole })
    .from(usersTable).where(eq(usersTable.id, req.auth!.userId)).limit(1);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  res.setHeader("Cache-Control", "no-store");
  res.json(GetPortalPreferenceResponse.parse({ portalRole: user.preferredPortalRole ?? "super_admin" }));
});

router.put("/portal-preference", requireAuth, async (req, res): Promise<void> => {
  const parsed = UpdatePortalPreferenceBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Choose a valid portal." }); return; }
  const [user] = await db.update(usersTable)
    .set({ preferredPortalRole: parsed.data.portalRole })
    .where(eq(usersTable.id, req.auth!.userId))
    .returning({ preferredPortalRole: usersTable.preferredPortalRole });
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  res.setHeader("Cache-Control", "no-store");
  res.json(UpdatePortalPreferenceResponse.parse({ portalRole: user.preferredPortalRole }));
});

router.get("/mfa/status", requireAuth, async (req, res): Promise<void> => {
  const [credential] = await db.select().from(userMfaCredentialsTable)
    .where(eq(userMfaCredentialsTable.userId, req.auth!.userId)).limit(1);
  const [policy] = await db.select().from(authMfaPolicyTable).where(eq(authMfaPolicyTable.id, 1)).limit(1);
  const unusedCodes = credential?.enabledAt
    ? await db.select({ id: userMfaRecoveryCodesTable.id }).from(userMfaRecoveryCodesTable).where(and(
      eq(userMfaRecoveryCodesTable.userId, req.auth!.userId), isNull(userMfaRecoveryCodesTable.usedAt),
    )) : [];
  res.setHeader("Cache-Control", "no-store");
  res.json({
    enabled: Boolean(credential?.enabledAt),
    recoveryCodesRemaining: unusedCodes.length,
    policyRequired: Boolean(policy?.requireMfa && policy.requiredRoles.includes(req.auth!.role)),
  });
});

router.post("/mfa/setup/start", requireAuth, async (req, res): Promise<void> => {
  if (!rateLimitMfaAction(req, res)) return;
  const parsed = z.object({ password: z.string().min(1).max(256) }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Nhập lại mật khẩu để bắt đầu thiết lập MFA." }); return; }
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.auth!.userId)).limit(1);
  if (!user || !passwordMatches(parsed.data.password, user.passwordHash)) { res.status(401).json({ error: "Mật khẩu không đúng." }); return; }
  const [existing] = await db.select().from(userMfaCredentialsTable).where(eq(userMfaCredentialsTable.userId, user.id)).limit(1);
  if (existing?.enabledAt) { res.status(409).json({ error: "MFA đã bật. Hãy dùng chức năng quản lý MFA thay vì tạo lại bí mật." }); return; }
  try {
    const secret = makeTotpSecret();
    const encrypted = encryptTotpSecret(secret);
    await db.insert(userMfaCredentialsTable).values({ userId: user.id, ...encrypted, lastTotpCounter: -1 })
      .onConflictDoUpdate({ target: userMfaCredentialsTable.userId, set: { ...encrypted, enabledAt: null, lastTotpCounter: -1, updatedAt: new Date() } });
    await db.insert(apiAuditLogsTable).values({ actorUserId: user.id, action: "MFA_SETUP_STARTED", resource: "auth", outcome: "success", ipAddress: req.ip ?? null });
    res.setHeader("Cache-Control", "no-store");
    res.json({ secret, otpauthUri: totpUri(secret, user.email), algorithm: "TOTP-SHA1", digits: 6, periodSeconds: 30 });
  } catch (error) {
    req.log.error({ error }, "MFA setup secret encryption failed");
    res.status(503).json({ error: "Không thể bảo vệ bí mật MFA. Hãy kiểm tra cấu hình bảo mật máy chủ." });
  }
});

router.post("/mfa/setup/confirm", requireAuth, async (req, res): Promise<void> => {
  if (!rateLimitMfaAction(req, res)) return;
  const parsed = z.object({ code: z.string().trim().min(6).max(10) }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Nhập mã 6 số từ ứng dụng xác thực." }); return; }
  const issued = issueRecoveryCodes();
  const result = await db.transaction(async (tx) => {
    const [credential] = await tx.select().from(userMfaCredentialsTable).where(eq(userMfaCredentialsTable.userId, req.auth!.userId)).for("update");
    if (!credential || credential.enabledAt) return false;
    const counter = matchingTotpCounter(decryptTotpSecret(credential), parsed.data.code);
    if (counter === null) return false;
    await tx.update(userMfaCredentialsTable).set({ enabledAt: new Date(), lastTotpCounter: counter, updatedAt: new Date() })
      .where(eq(userMfaCredentialsTable.userId, req.auth!.userId));
    await tx.delete(userMfaRecoveryCodesTable).where(eq(userMfaRecoveryCodesTable.userId, req.auth!.userId));
    await tx.insert(userMfaRecoveryCodesTable).values(issued.hashes.map((codeHash) => ({ userId: req.auth!.userId, codeHash })));
    await tx.insert(apiAuditLogsTable).values({ actorUserId: req.auth!.userId, action: "MFA_ENABLED", resource: "auth", outcome: "success", ipAddress: req.ip ?? null });
    return true;
  });
  if (!result) { res.status(400).json({ error: "Mã xác minh không hợp lệ hoặc đã được dùng." }); return; }
  res.setHeader("Cache-Control", "no-store");
  res.json({ enabled: true, recoveryCodes: issued.codes });
});

router.post("/mfa/recovery-codes/regenerate", requireAuth, async (req, res): Promise<void> => {
  if (!rateLimitMfaAction(req, res)) return;
  const parsed = z.object({ password: z.string().min(1).max(256), code: z.string().min(6).max(10) }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Nhập mật khẩu và mã TOTP hiện tại." }); return; }
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.auth!.userId)).limit(1);
  if (!user || !passwordMatches(parsed.data.password, user.passwordHash)) { res.status(401).json({ error: "Mật khẩu không đúng." }); return; }
  const issued = issueRecoveryCodes();
  const result = await db.transaction(async (tx) => {
    const [credential] = await tx.select().from(userMfaCredentialsTable).where(eq(userMfaCredentialsTable.userId, user.id)).for("update");
    if (!credential?.enabledAt) return false;
    const counter = matchingTotpCounter(decryptTotpSecret(credential), parsed.data.code, Date.now(), credential.lastTotpCounter);
    if (counter === null) return false;
    await tx.update(userMfaCredentialsTable).set({ lastTotpCounter: counter, updatedAt: new Date() }).where(eq(userMfaCredentialsTable.userId, user.id));
    await tx.delete(userMfaRecoveryCodesTable).where(eq(userMfaRecoveryCodesTable.userId, user.id));
    await tx.insert(userMfaRecoveryCodesTable).values(issued.hashes.map((codeHash) => ({ userId: user.id, codeHash })));
    await tx.insert(apiAuditLogsTable).values({ actorUserId: user.id, action: "MFA_RECOVERY_CODES_REPLACED", resource: "auth", outcome: "success", ipAddress: req.ip ?? null });
    return true;
  });
  if (!result) { res.status(401).json({ error: "MFA code is invalid or already used." }); return; }
  res.setHeader("Cache-Control", "no-store");
  res.json({ recoveryCodes: issued.codes });
});

router.post("/mfa/disable", requireAuth, async (req, res): Promise<void> => {
  if (!rateLimitMfaAction(req, res)) return;
  const parsed = z.object({ password: z.string().min(1).max(256), code: z.string().min(6).max(10), reason: z.string().trim().min(8).max(300) }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Nhập mật khẩu, mã TOTP và lý do tắt MFA." }); return; }
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.auth!.userId)).limit(1);
  if (!user || !passwordMatches(parsed.data.password, user.passwordHash)) { res.status(401).json({ error: "Mật khẩu không đúng." }); return; }
  const [policy] = await db.select().from(authMfaPolicyTable).where(eq(authMfaPolicyTable.id, 1)).limit(1);
  if (policy?.requireMfa && policy.requiredRoles.includes(user.role)) { res.status(409).json({ error: "Chính sách MFA đang bắt buộc với vai trò này; không thể tắt." }); return; }
  const result = await db.transaction(async (tx) => {
    const [credential] = await tx.select().from(userMfaCredentialsTable).where(eq(userMfaCredentialsTable.userId, user.id)).for("update");
    if (!credential?.enabledAt) return false;
    const counter = matchingTotpCounter(decryptTotpSecret(credential), parsed.data.code, Date.now(), credential.lastTotpCounter);
    if (counter === null) return false;
    await tx.delete(userMfaRecoveryCodesTable).where(eq(userMfaRecoveryCodesTable.userId, user.id));
    await tx.delete(userMfaCredentialsTable).where(eq(userMfaCredentialsTable.userId, user.id));
    await tx.insert(apiAuditLogsTable).values({ actorUserId: user.id, action: "MFA_DISABLED", resource: "auth", outcome: JSON.stringify({ reason: parsed.data.reason }), ipAddress: req.ip ?? null });
    return true;
  });
  if (!result) { res.status(401).json({ error: "MFA code is invalid or already used." }); return; }
  res.json({ enabled: false });
});

export default router;
