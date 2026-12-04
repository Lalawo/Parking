import { Router } from "express";
import { enqueueWebhookEvent } from "../lib/webhook-delivery";
import { createHash } from "node:crypto";
import { db, partnersTable, organizationsTable, parkingLotsTable, staffTable, transactionsTable, partnerContractsTable, organizationSiteRolesTable, partnerStatusHistoryTable, organizationContactsTable, partnerDocumentsTable, usersTable, organizationUsersTable, parkingSessionsTable, devicesTable, camerasTable, parkingGatesTable, iotGatewaysTable, deviceLogsTable, alertsTable, systemLogsTable, ticketsTable, subscriptionsTable, vehiclesTable, vehicleBlacklistTable, lprLogsTable } from "@workspace/db";
import { eq, count, and, gte, sum, desc, inArray, or } from "drizzle-orm";
import { CreatePartnerBody, CreatePartnerContractBody, AddPartnerSiteRoleBody } from "@workspace/api-zod";
import { randomUUID } from "node:crypto";
import { getDatabaseErrorCode } from "../lib/database-errors";
import { hashPassword } from "../lib/auth-middleware";
import { z } from "zod";

const router = Router();

async function countRows(table: any, condition: any, queryDb: any = db) {
  const [row] = await queryDb.select({ value: count() }).from(table).where(condition);
  return Number(row?.value ?? 0);
}

function canReadPartner(req: any, partnerId: number) {
  return req.auth?.role === "super_admin"
    || (req.auth?.role === "partner_admin" && req.auth.partnerId === partnerId);
}

async function partnerCleanupPreview(id: number, queryDb: any = db) {
  const count = (table: any, condition: any) => countRows(table, condition, queryDb);
  const [partner] = await queryDb.select().from(partnersTable).where(eq(partnersTable.id, id)).limit(1);
  if (!partner) return null;
  const lots = await queryDb.select({ id: parkingLotsTable.id }).from(parkingLotsTable).where(eq(parkingLotsTable.partnerId, id));
  const lotIds = lots.map((row: { id: number }) => row.id);
  const devices = lotIds.length ? await queryDb.select({ id: devicesTable.id }).from(devicesTable).where(inArray(devicesTable.lotId, lotIds)) : [];
  const gateways = lotIds.length ? await queryDb.select({ id: iotGatewaysTable.id }).from(iotGatewaysTable).where(inArray(iotGatewaysTable.lotId, lotIds)) : [];
  const deviceIds = devices.map((row: { id: number }) => row.id);
  const gatewayIds = gateways.map((row: { id: number }) => row.id);
  const counts = {
    parkingLots: lotIds.length,
    sessions: lotIds.length ? await count(parkingSessionsTable, inArray(parkingSessionsTable.lotId, lotIds)) : 0,
    activeSessions: lotIds.length ? await count(parkingSessionsTable, and(inArray(parkingSessionsTable.lotId, lotIds), eq(parkingSessionsTable.status, "active"))) : 0,
    lprLogs: lotIds.length ? await count(lprLogsTable, inArray(lprLogsTable.lotId, lotIds)) : 0,
    devices: deviceIds.length,
    cameras: lotIds.length ? await count(camerasTable, inArray(camerasTable.lotId, lotIds)) : 0,
    gates: lotIds.length ? await count(parkingGatesTable, inArray(parkingGatesTable.lotId, lotIds)) : 0,
    gateways: gatewayIds.length,
    logs: await count(alertsTable, lotIds.length ? or(eq(alertsTable.partnerId, id), inArray(alertsTable.lotId, lotIds)) : eq(alertsTable.partnerId, id))
      + await count(systemLogsTable, lotIds.length
        ? or(and(eq(systemLogsTable.entityType, "partner"), eq(systemLogsTable.entityId, id)), and(inArray(systemLogsTable.entityType, ["lot", "parking_lot"]), inArray(systemLogsTable.entityId, lotIds)))
        : and(eq(systemLogsTable.entityType, "partner"), eq(systemLogsTable.entityId, id)))
      + (deviceIds.length || gatewayIds.length
        ? await count(deviceLogsTable, deviceIds.length && gatewayIds.length
          ? or(inArray(deviceLogsTable.deviceId, deviceIds), inArray(deviceLogsTable.gatewayId, gatewayIds))
          : deviceIds.length ? inArray(deviceLogsTable.deviceId, deviceIds) : inArray(deviceLogsTable.gatewayId, gatewayIds))
        : 0),
    accounts: await count(usersTable, lotIds.length ? or(eq(usersTable.partnerId, id), inArray(usersTable.parkingLotId, lotIds)) : eq(usersTable.partnerId, id)),
    organizationUserLinks: await count(organizationUsersTable, eq(organizationUsersTable.partnerId, id)),
    staff: await count(staffTable, lotIds.length ? or(eq(staffTable.partnerId, id), inArray(staffTable.lotId, lotIds)) : eq(staffTable.partnerId, id)),
    contracts: await count(partnerContractsTable, eq(partnerContractsTable.partnerId, id)),
    documents: await count(partnerDocumentsTable, eq(partnerDocumentsTable.partnerId, id)),
    contacts: await count(organizationContactsTable, eq(organizationContactsTable.partnerId, id)),
    siteRelationships: await count(organizationSiteRolesTable, partner.organizationId
      ? or(eq(organizationSiteRolesTable.partnerId, id), eq(organizationSiteRolesTable.organizationId, partner.organizationId))
      : eq(organizationSiteRolesTable.partnerId, id)),
    statusHistory: await count(partnerStatusHistoryTable, eq(partnerStatusHistoryTable.partnerId, id)),
    tickets: await count(ticketsTable, lotIds.length ? or(eq(ticketsTable.partnerId, id), inArray(ticketsTable.lotId, lotIds)) : eq(ticketsTable.partnerId, id)),
    transactions: await count(transactionsTable, lotIds.length ? or(eq(transactionsTable.partnerId, id), inArray(transactionsTable.lotId, lotIds)) : eq(transactionsTable.partnerId, id)),
    subscriptions: await count(subscriptionsTable, eq(subscriptionsTable.partnerId, id)),
    vehicles: await count(vehiclesTable, eq(vehiclesTable.partnerId, id)),
    blacklistEntries: await count(vehicleBlacklistTable, lotIds.length ? or(eq(vehicleBlacklistTable.partnerId, id), inArray(vehicleBlacklistTable.lotId, lotIds)) : eq(vehicleBlacklistTable.partnerId, id)),
  };
  const blockers: string[] = [];
  if (process.env.NODE_ENV === "production") blockers.push("Dọn dữ liệu bị khóa trong môi trường production.");
  if (counts.transactions > 0) blockers.push(`Có ${counts.transactions} giao dịch tài chính trong phạm vi.`);
  if (counts.activeSessions > 0) blockers.push(`Có ${counts.activeSessions} phiên gửi xe đang hoạt động.`);
  const relatedCount = Object.values(counts).reduce((total, value) => total + value, 0);
  const action = blockers.length ? "blocked" : relatedCount ? "deactivate" : "delete";
  const labels: Record<string, string> = {
    parkingLots: "Bãi xe", sessions: "Phiên gửi xe", activeSessions: "Phiên đang hoạt động", lprLogs: "Log nhận diện biển số",
    devices: "Thiết bị", cameras: "Camera", gates: "Cổng", gateways: "Gateway IoT",
    logs: "Log và cảnh báo", accounts: "Tài khoản", organizationUserLinks: "Liên kết tài khoản",
    staff: "Nhân viên", contracts: "Hợp đồng", documents: "Tài liệu", contacts: "Liên hệ",
    siteRelationships: "Quan hệ tổ chức–bãi", statusHistory: "Lịch sử trạng thái",
    tickets: "Vé", transactions: "Giao dịch", subscriptions: "Thuê bao", vehicles: "Hồ sơ xe", blacklistEntries: "Biển số trong danh sách hạn chế",
  };
  const result = {
    target: { id, type: "partner" as const, name: partner.companyName, status: partner.status },
    action,
    actionLabel: action === "delete" ? "Xóa hồ sơ đối tác" : action === "deactivate" ? "Vô hiệu hóa, giữ nguyên hồ sơ liên kết" : "Bị chặn",
    beforeCounts: { record: 1, ...counts },
    afterCounts: { record: action === "delete" ? 0 : 1, ...counts },
    linkedRecords: Object.entries(counts).filter(([, value]) => value > 0).map(([key, value]) => ({
      category: labels[key] ?? key,
      count: value,
      handling: action === "deactivate" ? "Giữ nguyên; hồ sơ đối tác sẽ chuyển sang suspended." : "Không bị thay đổi.",
    })),
    blockers,
  };
  const previewToken = createHash("sha256").update(JSON.stringify({
    target: result.target, action: result.action, beforeCounts: result.beforeCounts, blockers: result.blockers,
  })).digest("hex");
  return { ...result, previewToken };
}

router.get("/:id/cleanup-preview", async (req, res) => {
  if (req.auth?.role !== "super_admin") return res.status(403).json({ error: "Chỉ Super Admin được xem trước thao tác dọn." });
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Partner ID không hợp lệ." });
  try {
    const preview = await partnerCleanupPreview(id);
    return preview ? res.json(preview) : res.status(404).json({ error: "Không tìm thấy đối tác." });
  } catch (err) {
    req.log.error({ err }, "partner cleanup preview failed");
    return res.status(500).json({ error: "Không thể tạo bản xem trước dọn đối tác." });
  }
});

router.post("/:id/cleanup", async (req, res) => {
  if (req.auth?.role !== "super_admin") return res.status(403).json({ error: "Chỉ Super Admin được xác nhận thao tác dọn." });
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Partner ID không hợp lệ." });
  try {
    const outcome = await db.transaction(async (tx) => {
      const [lockedPartner] = await tx.select({ id: partnersTable.id }).from(partnersTable)
        .where(eq(partnersTable.id, id)).for("update");
      if (!lockedPartner) return { status: 404, body: { error: "Không tìm thấy đối tác." } };
      await tx.select({ id: parkingLotsTable.id }).from(parkingLotsTable)
        .where(eq(parkingLotsTable.partnerId, id)).for("update");
      const preview = await partnerCleanupPreview(id, tx);
      if (!preview) return { status: 404, body: { error: "Không tìm thấy đối tác." } };
      if (req.body?.confirmation !== preview.target.name) {
        return { status: 400, body: { error: "Vui lòng nhập chính xác tên đối tác để xác nhận.", preview } };
      }
      if (req.body?.previewToken !== preview.previewToken) {
        return { status: 409, body: { error: "Dữ liệu đã thay đổi từ lúc xem trước. Hãy kiểm tra bản xem trước mới trước khi xác nhận.", preview } };
      }
      if (preview.action === "blocked") return { status: 409, body: { error: preview.blockers.join(" "), preview } };

      let afterCounts: Record<string, number>;
      if (preview.action === "delete") {
        await tx.delete(partnersTable).where(eq(partnersTable.id, id));
        afterCounts = { record: 0, ...Object.fromEntries(Object.keys(preview.beforeCounts).filter((key) => key !== "record").map((key) => [key, 0])) };
      } else {
        await tx.update(partnersTable).set({ status: "suspended" }).where(eq(partnersTable.id, id));
        const refreshed = await partnerCleanupPreview(id, tx);
        if (!refreshed) return { status: 409, body: { error: "Đối tác không còn tồn tại sau thao tác." } };
        afterCounts = refreshed.beforeCounts;
      }
      return { status: 200, body: { ...preview, afterCounts, completed: true } };
    });
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    if (getDatabaseErrorCode(err) === "23503") {
      const preview = await partnerCleanupPreview(id);
      return res.status(409).json({ error: "Có bản ghi liên kết mới phát sinh. Không có dữ liệu nào bị xóa; hãy tạo lại bản xem trước.", ...(preview ? { preview } : {}) });
    }
    req.log.error({ err }, "partner cleanup failed");
    return res.status(500).json({ error: "Không thể hoàn tất thao tác dọn đối tác." });
  }
});

router.get("/", async (req, res) => {
  try {
    const statusFilter = req.query.status as string | undefined;
    let partners = await db.select().from(partnersTable).orderBy(desc(partnersTable.createdAt));
    if (req.auth?.role === "partner_admin") partners = partners.filter((p) => p.id === req.auth?.partnerId);
    const search = String(req.query.q ?? "").trim().toLocaleLowerCase();
    if (search) partners = partners.filter(p => [p.companyName, p.partnerCode, p.taxCode, p.email, p.phone].some(v => v?.toLocaleLowerCase().includes(search)));
    if (statusFilter && statusFilter !== "all") {
      const statuses = statusFilter.split(",");
      partners = partners.filter(p => statuses.includes(p.status));
    }
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    // One grouped query per metric instead of three queries per partner.
    const [lotCounts, staffCounts, revenues] = await Promise.all([
      db.select({ id: parkingLotsTable.partnerId, n: count() }).from(parkingLotsTable).groupBy(parkingLotsTable.partnerId),
      db.select({ id: staffTable.partnerId, n: count() }).from(staffTable).groupBy(staffTable.partnerId),
      db.select({ id: transactionsTable.partnerId, total: sum(transactionsTable.amount) }).from(transactionsTable)
        .where(gte(transactionsTable.createdAt, monthStart)).groupBy(transactionsTable.partnerId),
    ]);
    const lotsByPartner = new Map(lotCounts.map((r) => [r.id, Number(r.n)]));
    const staffByPartner = new Map(staffCounts.map((r) => [r.id, Number(r.n)]));
    const revenueByPartner = new Map(revenues.map((r) => [r.id, Number(r.total ?? 0)]));
    const result = partners.map((p) => ({
      ...p,
      commissionRate: parseFloat(p.commissionRate || "10"),
      totalParkingLots: lotsByPartner.get(p.id) ?? 0,
      totalStaff: staffByPartner.get(p.id) ?? 0,
      revenueThisMonth: revenueByPartner.get(p.id) ?? 0,
    }));
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "listPartners error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const parsed = CreatePartnerBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const partnerCode = parsed.data.partnerCode?.trim() || `ORG-${randomUUID().slice(0, 8).toUpperCase()}`;
    const [partner] = await db.transaction(async (tx) => {
      const [organization] = await tx.insert(organizationsTable).values({
        organizationCode: partnerCode,
        organizationName: parsed.data.companyName,
        organizationType: parsed.data.partnerType || "operator",
        taxCode: parsed.data.taxCode,
        contactEmail: parsed.data.email,
        contactPhone: parsed.data.phone,
        address: parsed.data.address,
        status: "pending",
      }).returning();
      return tx.insert(partnersTable).values({
        ...parsed.data,
        organizationId: organization.id,
        commissionRate: String(parsed.data.commissionRate),
        partnerCode,
        partnerType: parsed.data.partnerType || "operator",
        status: "pending",
      }).returning();
    });
    await enqueueWebhookEvent("partner.created", { partnerId: partner.id, partnerCode: partner.partnerCode, status: partner.status }, `partner.created:${partner.id}`)
      .catch((error) => req.log.error({ error, eventType: "partner.created" }, "could not enqueue webhook event"));
    res.status(201).json({ ...partner, commissionRate: parseFloat(partner.commissionRate || "10"), totalParkingLots: 0, totalStaff: 0, revenueThisMonth: 0 });
  } catch (err) {
    if (getDatabaseErrorCode(err) === "23505") {
      res.status(409).json({ error: "Mã đối tác hoặc mã số thuế đã tồn tại." });
      return;
    }
    req.log.error({ err }, "createPartner error");
    res.status(500).json({ error: "Internal server error" });
  }
});

const OnboardPartnerBody = z.object({
  companyName: z.string().trim().min(3, "Tên pháp lý tối thiểu 3 ký tự."),
  partnerCode: z.string().trim().regex(/^[A-Za-z0-9-]{3,20}$/, "Mã đối tác gồm 3-20 chữ, số hoặc dấu gạch.").optional().or(z.literal("")),
  partnerType: z.enum(["owner", "operator", "franchise", "service"]).default("operator"),
  taxCode: z.string().trim().regex(/^\d{10}(-?\d{3})?$/, "Mã số thuế gồm 10 hoặc 13 chữ số."),
  address: z.string().trim().min(5, "Địa chỉ tối thiểu 5 ký tự."),
  city: z.string().trim().min(2, "Chọn tỉnh/thành phố."),
  contactPerson: z.string().trim().min(2, "Nhập tên người đại diện."),
  contactTitle: z.string().trim().max(80).optional(),
  phone: z.string().trim().regex(/^(\+84|0)\d{9,10}$/, "Số điện thoại không hợp lệ (VD: 0901234567)."),
  email: z.string().trim().toLowerCase().email("Email không hợp lệ."),
  commissionRate: z.number().min(0, "Tỷ lệ hoa hồng từ 0 đến 100.").max(100, "Tỷ lệ hoa hồng từ 0 đến 100."),
  adminAccount: z.object({
    name: z.string().trim().min(2, "Nhập họ tên quản trị viên."),
    email: z.string().trim().toLowerCase().email("Email đăng nhập không hợp lệ."),
    password: z.string().min(8, "Mật khẩu tối thiểu 8 ký tự.").max(128),
  }).optional(),
  contract: z.object({
    contractCode: z.string().trim().min(3, "Mã hợp đồng tối thiểu 3 ký tự."),
    servicePackage: z.string().trim().min(2, "Nhập gói dịch vụ."),
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
    platformFee: z.number().min(0, "Phí nền tảng không được âm."),
    feePaymentStatus: z.enum(["paid", "unpaid", "overdue", "waived"]).default("unpaid"),
  }).refine((value) => value.endDate > value.startDate, { message: "Ngày kết thúc hợp đồng phải sau ngày bắt đầu.", path: ["endDate"] }).optional(),
  activate: z.boolean().default(false),
});

/**
 * Guided partner onboarding: profile + primary contact + (optional) Partner Admin account and first contract,
 * and optional activation, all in one transaction so a half-created partner never remains.
 */
router.post("/onboard", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Chỉ Super Admin được tạo đối tác." }); return; }
  const parsed = OnboardPartnerBody.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors = Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join("."), issue.message]));
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Thông tin đối tác không hợp lệ.", fieldErrors });
    return;
  }
  const data = parsed.data;
  if (data.activate && !data.adminAccount) {
    res.status(400).json({ error: "Cần tạo tài khoản quản trị đối tác trước khi kích hoạt.", fieldErrors: { activate: "Cần tài khoản quản trị để kích hoạt ngay." } });
    return;
  }
  const partnerCode = data.partnerCode?.trim().toUpperCase() || `ORG-${randomUUID().slice(0, 8).toUpperCase()}`;
  const status = data.activate ? "active" : "pending";
  try {
    const duplicates: Record<string, string> = {};
    const [sameTax] = await db.select({ id: partnersTable.id }).from(partnersTable).where(eq(partnersTable.taxCode, data.taxCode)).limit(1);
    if (sameTax) duplicates.taxCode = "Mã số thuế đã thuộc một đối tác khác.";
    const [sameCode] = await db.select({ id: partnersTable.id }).from(partnersTable).where(eq(partnersTable.partnerCode, partnerCode)).limit(1);
    if (sameCode) duplicates.partnerCode = "Mã đối tác đã tồn tại.";
    if (data.adminAccount) {
      const [sameEmail] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, data.adminAccount.email)).limit(1);
      if (sameEmail) duplicates["adminAccount.email"] = "Email đăng nhập đã được dùng cho tài khoản khác.";
    }
    if (data.contract) {
      const [sameContract] = await db.select({ id: partnerContractsTable.id }).from(partnerContractsTable).where(eq(partnerContractsTable.contractCode, data.contract.contractCode)).limit(1);
      if (sameContract) duplicates["contract.contractCode"] = "Mã hợp đồng đã tồn tại.";
    }
    if (Object.keys(duplicates).length) {
      res.status(409).json({ error: Object.values(duplicates)[0], fieldErrors: duplicates });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const [organization] = await tx.insert(organizationsTable).values({
        organizationCode: partnerCode, organizationName: data.companyName, organizationType: data.partnerType,
        taxCode: data.taxCode, contactEmail: data.email, contactPhone: data.phone, address: data.address, status,
      }).returning();
      const [partner] = await tx.insert(partnersTable).values({
        companyName: data.companyName, partnerCode, partnerType: data.partnerType, taxCode: data.taxCode,
        address: data.address, city: data.city, contactPerson: data.contactPerson, phone: data.phone, email: data.email,
        commissionRate: String(data.commissionRate), organizationId: organization.id, status,
      }).returning();
      await tx.insert(organizationContactsTable).values({
        partnerId: partner.id, name: data.contactPerson, title: data.contactTitle || "Người đại diện", email: data.email, phone: data.phone, isPrimary: true,
      });
      let adminUserId: number | null = null;
      if (data.adminAccount) {
        const [user] = await tx.insert(usersTable).values({
          name: data.adminAccount.name, email: data.adminAccount.email, passwordHash: hashPassword(data.adminAccount.password),
          role: "partner_admin", partnerId: partner.id, status: "active",
        }).returning({ id: usersTable.id });
        adminUserId = user.id;
        await tx.insert(organizationUsersTable).values({ partnerId: partner.id, userId: user.id, role: "partner_admin", dataScope: "organization" });
      }
      let contractId: number | null = null;
      if (data.contract) {
        const [contract] = await tx.insert(partnerContractsTable).values({
          ...data.contract, partnerId: partner.id, platformFee: String(data.contract.platformFee), notes: "Tạo trong quy trình đăng ký đối tác.",
        }).returning({ id: partnerContractsTable.id });
        contractId = contract.id;
      }
      await tx.insert(partnerStatusHistoryTable).values({
        partnerId: partner.id, fromStatus: "pending", toStatus: status,
        notes: data.activate ? "Kích hoạt ngay khi tạo hồ sơ." : "Tạo hồ sơ đối tác, chờ kích hoạt.", changedBy: req.auth?.userId ?? null,
      });
      return { partner, adminUserId, contractId };
    });
    await enqueueWebhookEvent("partner.created", { partnerId: result.partner.id, partnerCode: result.partner.partnerCode, status: result.partner.status }, `partner.created:${result.partner.id}`)
      .catch((error) => req.log.error({ error, eventType: "partner.created" }, "could not enqueue webhook event"));
    res.status(201).json({
      ...result.partner, commissionRate: parseFloat(result.partner.commissionRate || "10"),
      totalParkingLots: 0, totalStaff: 0, revenueThisMonth: 0,
      onboarding: { adminUserId: result.adminUserId, contractId: result.contractId, activated: data.activate },
    });
  } catch (err) {
    if (getDatabaseErrorCode(err) === "23505") {
      res.status(409).json({ error: "Mã đối tác, mã số thuế, email đăng nhập hoặc mã hợp đồng đã tồn tại." });
      return;
    }
    req.log.error({ err }, "onboardPartner error");
    res.status(500).json({ error: "Không thể tạo đối tác. Vui lòng thử lại." });
  }
});

router.get("/:id/contracts", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Partner ID không hợp lệ." });
  if (!canReadPartner(req, id)) return res.status(403).json({ error: "Không có quyền xem hợp đồng của đối tác này." });
  const rows = await db.select().from(partnerContractsTable).where(eq(partnerContractsTable.partnerId, id)).orderBy(desc(partnerContractsTable.createdAt));
  return res.json(rows);
});

router.post("/:id/contracts", async (req, res) => {
  if (req.auth?.role !== "super_admin") return res.status(403).json({ error: "Chỉ Super Admin được tạo hợp đồng." });
  const id = Number(req.params.id);
  const parsed = CreatePartnerContractBody.safeParse(req.body);
  if (!Number.isInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: "Thông tin hợp đồng không hợp lệ." });
  if (new Date(parsed.data.endDate) <= new Date(parsed.data.startDate)) return res.status(400).json({ error: "Ngày kết thúc phải sau ngày bắt đầu." });
  try {
    const [row] = await db.insert(partnerContractsTable).values({ ...parsed.data, partnerId: id, platformFee: String(parsed.data.platformFee) }).returning();
    return res.status(201).json(row);
  } catch (err) {
    if ((err as any)?.code === "23505") return res.status(409).json({ error: "Mã hợp đồng đã tồn tại." });
    req.log.error({ err }, "create partner contract failed");
    return res.status(500).json({ error: "Không thể lưu hợp đồng." });
  }
});

router.patch("/:id/contracts/:contractId", async (req, res) => {
  if (req.auth?.role !== "super_admin") return res.status(403).json({ error: "Chỉ Super Admin được cập nhật hợp đồng." });
  const partnerId = Number(req.params.id), contractId = Number(req.params.contractId);
  const parsed = CreatePartnerContractBody.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Thông tin hợp đồng không hợp lệ." });
  const changes = { ...parsed.data, ...(parsed.data.platformFee !== undefined ? { platformFee: String(parsed.data.platformFee) } : {}) };
  const [row] = await db.update(partnerContractsTable).set(changes as any)
    .where(and(eq(partnerContractsTable.id, contractId), eq(partnerContractsTable.partnerId, partnerId))).returning();
  return row ? res.json(row) : res.status(404).json({ error: "Không tìm thấy hợp đồng." });
});

router.delete("/:id/contracts/:contractId", async (req, res) => {
  if (req.auth?.role !== "super_admin") return res.status(403).json({ error: "Chỉ Super Admin được xóa hợp đồng." });
  const partnerId = Number(req.params.id), contractId = Number(req.params.contractId);
  const [row] = await db.delete(partnerContractsTable).where(and(
    eq(partnerContractsTable.id, contractId), eq(partnerContractsTable.partnerId, partnerId),
  )).returning({ id: partnerContractsTable.id });
  return row ? res.json({ success: true }) : res.status(404).json({ error: "Không tìm thấy hợp đồng." });
});

router.get("/:id/sites", async (req, res) => {
  const id = Number(req.params.id);
  const rows = await db.select({
    id: organizationSiteRolesTable.id,
    partnerId: organizationSiteRolesTable.partnerId,
    parkingLotId: organizationSiteRolesTable.parkingLotId,
    relationshipRole: organizationSiteRolesTable.relationshipRole,
    isPrimaryManager: organizationSiteRolesTable.isPrimaryManager,
    changedBy: organizationSiteRolesTable.changedBy,
    changedByName: usersTable.name,
    changedByEmail: usersTable.email,
    createdAt: organizationSiteRolesTable.createdAt,
    lotName: parkingLotsTable.name,
    city: parkingLotsTable.city,
  }).from(organizationSiteRolesTable)
    .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, organizationSiteRolesTable.parkingLotId))
    .leftJoin(usersTable, eq(usersTable.id, organizationSiteRolesTable.changedBy))
    .where(eq(organizationSiteRolesTable.partnerId, id)).orderBy(desc(organizationSiteRolesTable.createdAt));
  return res.json(rows);
});

router.post("/:id/sites", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = AddPartnerSiteRoleBody.safeParse(req.body);
  const isPrimaryManager = req.body?.isPrimaryManager === true;
  if (!Number.isInteger(id) || id < 1 || !parsed.success) return res.status(400).json({ error: "Quan hệ đối tác-bãi không hợp lệ." });
  const [partner] = await db.select({ id: partnersTable.id, organizationId: partnersTable.organizationId })
    .from(partnersTable).where(eq(partnersTable.id, id));
  if (!partner) return res.status(404).json({ error: "Không tìm thấy đối tác." });
  const [lot] = await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable).where(eq(parkingLotsTable.id, parsed.data.parkingLotId));
  if (!lot) return res.status(404).json({ error: "Không tìm thấy bãi xe." });
  try {
    if (isPrimaryManager) {
      const [manager] = await db.select({ id: organizationSiteRolesTable.id }).from(organizationSiteRolesTable)
        .where(and(eq(organizationSiteRolesTable.parkingLotId, lot.id), eq(organizationSiteRolesTable.isPrimaryManager, true), eq(organizationSiteRolesTable.status, "active")));
      if (manager) return res.status(409).json({ error: "Bãi xe đã có đơn vị quản lý chính." });
    }
    const [row] = await db.insert(organizationSiteRolesTable).values({
      ...parsed.data,
      partnerId: id,
      organizationId: partner.organizationId,
      isPrimaryManager,
      changedBy: req.auth?.userId ?? null,
    }).returning();
    const [roleDetails] = await db.select({
      id: organizationSiteRolesTable.id,
      partnerId: organizationSiteRolesTable.partnerId,
      parkingLotId: organizationSiteRolesTable.parkingLotId,
      relationshipRole: organizationSiteRolesTable.relationshipRole,
      isPrimaryManager: organizationSiteRolesTable.isPrimaryManager,
      lotName: parkingLotsTable.name,
      changedBy: organizationSiteRolesTable.changedBy,
      changedByName: usersTable.name,
      changedByEmail: usersTable.email,
      createdAt: organizationSiteRolesTable.createdAt,
    }).from(organizationSiteRolesTable)
      .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, organizationSiteRolesTable.parkingLotId))
      .leftJoin(usersTable, eq(usersTable.id, organizationSiteRolesTable.changedBy))
      .where(eq(organizationSiteRolesTable.id, row.id));
    return res.status(201).json(roleDetails);
  } catch (err) {
    if ((err as any)?.code === "23505") return res.status(409).json({ error: "Quan hệ này đã được thêm." });
    req.log.error({ err }, "add partner site relationship failed");
    return res.status(500).json({ error: "Không thể lưu quan hệ bãi xe." });
  }
});

router.delete("/:id/sites/:relationId", async (req, res) => {
  const partnerId = Number(req.params.id), relationId = Number(req.params.relationId);
  const [current] = await db.select({ validFrom: organizationSiteRolesTable.validFrom }).from(organizationSiteRolesTable).where(and(
    eq(organizationSiteRolesTable.id, relationId), eq(organizationSiteRolesTable.partnerId, partnerId),
    eq(organizationSiteRolesTable.status, "active"),
  ));
  if (!current) return res.status(404).json({ error: "Không tìm thấy quan hệ đang hiệu lực." });
  const now = new Date();
  const [row] = await db.update(organizationSiteRolesTable).set({
    status: "ended",
    ...(current.validFrom > now ? {} : { validTo: now }),
    changedBy: req.auth?.userId ?? null,
  }).where(and(
    eq(organizationSiteRolesTable.id, relationId), eq(organizationSiteRolesTable.partnerId, partnerId),
    eq(organizationSiteRolesTable.status, "active"),
  )).returning({ id: organizationSiteRolesTable.id });
  return row ? res.json({ success: true }) : res.status(404).json({ error: "Không tìm thấy quan hệ đang hiệu lực." });
});

router.get("/:id/history", async (req, res) => {
  const id = Number(req.params.id);
  const rows = await db.select().from(partnerStatusHistoryTable)
    .where(eq(partnerStatusHistoryTable.partnerId, id)).orderBy(desc(partnerStatusHistoryTable.createdAt));
  return res.json(rows);
});

router.get("/:id/contacts", async (req, res) => {
  const id = Number(req.params.id);
  const rows = await db.select().from(organizationContactsTable)
    .where(eq(organizationContactsTable.partnerId, id)).orderBy(desc(organizationContactsTable.createdAt));
  return res.json(rows);
});

router.get("/:id/users", async (req, res) => {
  const id = Number(req.params.id);
  const rows = await db.select({
    id: usersTable.id, name: usersTable.name, email: usersTable.email,
    role: usersTable.role, status: usersTable.status, parkingLotId: usersTable.parkingLotId,
    organizationRole: organizationUsersTable.role, dataScope: organizationUsersTable.dataScope,
  }).from(usersTable).leftJoin(organizationUsersTable, and(
    eq(organizationUsersTable.userId, usersTable.id), eq(organizationUsersTable.partnerId, id),
  )).where(eq(usersTable.partnerId, id));
  return res.json(rows);
});

router.post("/:id/contacts", async (req, res) => {
  const id = Number(req.params.id);
  const { name, title, email, phone, isPrimary = false } = req.body ?? {};
  if (!Number.isInteger(id) || id < 1 || typeof name !== "string" || !name.trim()) return res.status(400).json({ error: "Tên liên hệ là bắt buộc." });
  if (isPrimary) await db.update(organizationContactsTable).set({ isPrimary: false }).where(eq(organizationContactsTable.partnerId, id));
  const [row] = await db.insert(organizationContactsTable).values({ partnerId: id, name: name.trim(), title, email, phone, isPrimary: Boolean(isPrimary) }).returning();
  return res.status(201).json(row);
});

router.get("/:id/documents", async (req, res) => {
  const id = Number(req.params.id);
  const rows = await db.select().from(partnerDocumentsTable).where(eq(partnerDocumentsTable.partnerId, id)).orderBy(desc(partnerDocumentsTable.createdAt));
  return res.json(rows);
});

router.post("/:id/documents", async (req, res) => {
  const id = Number(req.params.id);
  const { fileName, objectPath, contentType, contractId } = req.body ?? {};
  if (!Number.isInteger(id) || id < 1 || typeof fileName !== "string" || !fileName.trim() || typeof objectPath !== "string" || !objectPath.trim() || typeof contentType !== "string") {
    return res.status(400).json({ error: "Tên tài liệu, đường dẫn lưu trữ và loại tệp là bắt buộc." });
  }
  const [row] = await db.insert(partnerDocumentsTable).values({
    partnerId: id, fileName: fileName.trim(), objectPath: objectPath.trim(), contentType,
    contractId: contractId ? Number(contractId) : null, uploadedBy: req.auth?.userId ?? null,
  }).returning();
  return res.status(201).json(row);
});

router.patch("/:id/status", async (req, res): Promise<void> => {
  try {
    const id = parseInt(req.params.id);
    const { status, notes } = req.body as { status: string; notes?: string };
    if (!["active", "suspended", "pending", "rejected"].includes(status)) {
      res.status(400).json({ error: "Invalid status" });
      return;
    }
    const updateData: Record<string, any> = { status };
    if (notes !== undefined) updateData.notes = notes;
    const outcome = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(partnersTable).where(eq(partnersTable.id, id));
      if (!before) return { kind: "missing" as const };
      const [partner] = await tx.update(partnersTable).set(updateData as any).where(eq(partnersTable.id, id)).returning();
      if (!partner) return { kind: "missing" as const };
      if (partner.organizationId) {
        await tx.update(organizationsTable).set({ status: partner.status }).where(eq(organizationsTable.id, partner.organizationId));
      }
      if (before.status !== partner.status) {
        await tx.insert(partnerStatusHistoryTable).values({
          partnerId: id,
          fromStatus: before.status,
          toStatus: partner.status,
          notes: notes ?? null,
          changedBy: req.auth?.userId ?? null,
        });
      }
      return { kind: "updated" as const, partner };
    });
    if (outcome.kind === "missing") {
      res.status(404).json({ error: "Partner not found" });
      return;
    }
    const partner = outcome.partner;
    res.json({ ...partner, commissionRate: parseFloat(partner.commissionRate || "10") });
  } catch (err) {
    req.log.error({ err }, "updatePartnerStatus error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const id = parseInt(req.params.id);
    const [partner] = await db.select().from(partnersTable).where(eq(partnersTable.id, id));
    if (!partner) {
      res.status(404).json({ error: "Partner not found" });
      return;
    }
    const lots = await db.select({ count: count() }).from(parkingLotsTable).where(eq(parkingLotsTable.partnerId, id));
    const staffCount = await db.select({ count: count() }).from(staffTable).where(eq(staffTable.partnerId, id));
    res.json({ ...partner, commissionRate: parseFloat(partner.commissionRate || "10"), totalParkingLots: lots[0]?.count ?? 0, totalStaff: staffCount[0]?.count ?? 0, revenueThisMonth: 0 });
  } catch (err) {
    req.log.error({ err }, "getPartner error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/:id", async (req, res): Promise<void> => {
  try {
    const id = parseInt(req.params.id);
    const parsed = CreatePartnerBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const [partner] = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(partnersTable).where(eq(partnersTable.id, id)).limit(1);
      if (!current) return [];
      let organizationId = current.organizationId;
      const organizationValues = {
        organizationCode: parsed.data.partnerCode?.trim() || current.partnerCode || `PARTNER-${id}`,
        organizationName: parsed.data.companyName,
        organizationType: parsed.data.partnerType || "operator",
        taxCode: parsed.data.taxCode,
        contactEmail: parsed.data.email,
        contactPhone: parsed.data.phone,
        address: parsed.data.address,
      };
      if (organizationId) {
        await tx.update(organizationsTable).set(organizationValues).where(eq(organizationsTable.id, organizationId));
      } else {
        const [organization] = await tx.insert(organizationsTable).values({
          ...organizationValues,
          status: current.status,
        }).returning({ id: organizationsTable.id });
        organizationId = organization.id;
      }
      return tx.update(partnersTable)
        .set({ ...parsed.data, organizationId, commissionRate: String(parsed.data.commissionRate) })
        .where(eq(partnersTable.id, id))
        .returning();
    });
    if (!partner) {
      res.status(404).json({ error: "Partner not found" });
      return;
    }
    res.json({ ...partner, commissionRate: parseFloat(partner.commissionRate || "10"), totalParkingLots: 0, totalStaff: 0, revenueThisMonth: 0 });
  } catch (err) {
    req.log.error({ err }, "updatePartner error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/:id", async (req, res) => {
  return res.status(409).json({ error: "Hãy xem trước và xác nhận dọn tại POST /partners/:id/cleanup." });
});

export default router;
