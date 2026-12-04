import { Router } from "express";
import { and, eq, lt, sql } from "drizzle-orm";
import {
  db,
  organizationSiteRolesTable,
  organizationsTable,
  parkingLotsTable,
  partnersTable,
  usersTable,
} from "@workspace/db";
import {
  CreateOrganizationSiteRoleBody,
  UpdateOrganizationSiteRoleBody,
} from "@workspace/api-zod";

const router = Router();
const roleValues = new Set(["owner", "investor", "operator", "franchise", "service"]);

function validId(value: string) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function overlapsWhere(lotId: number, from: Date, to: Date | null, excludeId?: number) {
  return and(
    eq(organizationSiteRolesTable.parkingLotId, lotId),
    eq(organizationSiteRolesTable.isPrimaryManager, true),
    eq(organizationSiteRolesTable.status, "active"),
    lt(organizationSiteRolesTable.validFrom, to ?? new Date("9999-12-31T23:59:59.999Z")),
    sql`(${organizationSiteRolesTable.validTo} is null or ${organizationSiteRolesTable.validTo} > ${from})`,
    ...(excludeId ? [sql`${organizationSiteRolesTable.id} <> ${excludeId}`] : []),
  );
}

function requireSuperAdmin(req: any, res: any) {
  if (req.auth?.role === "super_admin") return true;
  res.status(403).json({ error: "Chỉ Super Admin được quản lý quan hệ tổ chức-bãi xe." });
  return false;
}

function roleDetailsQuery(queryDb: any) {
  return queryDb.select({
    id: organizationSiteRolesTable.id,
    organizationId: sql<number | null>`coalesce(${organizationSiteRolesTable.organizationId}, ${partnersTable.organizationId})`,
    organizationName: sql<string | null>`coalesce(${organizationsTable.organizationName}, ${partnersTable.companyName})`,
    partnerId: organizationSiteRolesTable.partnerId,
    parkingLotId: organizationSiteRolesTable.parkingLotId,
    lotName: parkingLotsTable.name,
    city: parkingLotsTable.city,
    relationshipRole: organizationSiteRolesTable.relationshipRole,
    isPrimaryManager: organizationSiteRolesTable.isPrimaryManager,
    validFrom: organizationSiteRolesTable.validFrom,
    validTo: organizationSiteRolesTable.validTo,
    status: organizationSiteRolesTable.status,
    changedBy: organizationSiteRolesTable.changedBy,
    changedByName: usersTable.name,
    changedByEmail: usersTable.email,
    createdAt: organizationSiteRolesTable.createdAt,
  }).from(organizationSiteRolesTable)
    .leftJoin(organizationsTable, eq(organizationsTable.id, organizationSiteRolesTable.organizationId))
    .leftJoin(partnersTable, eq(partnersTable.id, organizationSiteRolesTable.partnerId))
    .leftJoin(usersTable, eq(usersTable.id, organizationSiteRolesTable.changedBy))
    .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, organizationSiteRolesTable.parkingLotId));
}

router.get("/", async (req, res): Promise<void> => {
  if (!requireSuperAdmin(req, res)) return;
  try {
    const rows = await roleDetailsQuery(db)
      .orderBy(organizationSiteRolesTable.parkingLotId, organizationSiteRolesTable.validFrom);
    res.json(rows);
  } catch (err) {
    req.log.error({ err }, "list organization site roles failed");
    res.status(500).json({ error: "Không thể tải quan hệ tổ chức-bãi xe." });
  }
});

router.post("/", async (req, res): Promise<void> => {
  if (!requireSuperAdmin(req, res)) return;
  const parsed = CreateOrganizationSiteRoleBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Thông tin quan hệ tổ chức-bãi xe không hợp lệ." });
    return;
  }
  const { organizationId, parkingLotId, relationshipRole, isPrimaryManager, validFrom: fromInput, validTo: toInput } = parsed.data;
  if (!roleValues.has(relationshipRole)) {
    res.status(400).json({ error: "Vai trò tổ chức không hợp lệ." });
    return;
  }
  const validFrom = fromInput ? new Date(fromInput) : new Date();
  const validTo = toInput ? new Date(toInput) : null;
  if (validTo && validTo <= validFrom) {
    res.status(400).json({ error: "Ngày kết thúc phải sau ngày bắt đầu." });
    return;
  }

  try {
    const outcome = await db.transaction(async (tx) => {
      const [lot] = await tx.select({ id: parkingLotsTable.id }).from(parkingLotsTable)
        .where(eq(parkingLotsTable.id, parkingLotId)).for("update");
      if (!lot) return { status: 404, body: { error: "Không tìm thấy bãi xe." } };
      const [organization] = await tx.select({ id: organizationsTable.id }).from(organizationsTable)
        .where(eq(organizationsTable.id, organizationId));
      if (!organization) return { status: 404, body: { error: "Không tìm thấy tổ chức." } };
      if (isPrimaryManager) {
        const [manager] = await tx.select({ id: organizationSiteRolesTable.id }).from(organizationSiteRolesTable)
          .where(overlapsWhere(parkingLotId, validFrom, validTo)).limit(1);
        if (manager) return { status: 409, body: { error: "Bãi xe đã có đơn vị quản lý chính trong khoảng hiệu lực này." } };
      }
      const [row] = await tx.insert(organizationSiteRolesTable).values({
        organizationId, parkingLotId, relationshipRole, isPrimaryManager, validFrom, validTo, status: "active",
        changedBy: req.auth?.userId ?? null,
      }).returning();
      const [details] = await roleDetailsQuery(tx).where(eq(organizationSiteRolesTable.id, row.id));
      return { status: 201, body: details };
    });
    res.status(outcome.status).json(outcome.body);
  } catch (err) {
    if ((err as any)?.code === "23505") {
      res.status(409).json({ error: "Quan hệ này đã tồn tại hoặc bãi xe đã có đơn vị quản lý chính." });
      return;
    }
    req.log.error({ err }, "create organization site role failed");
    res.status(500).json({ error: "Không thể lưu quan hệ tổ chức-bãi xe." });
  }
});

router.patch("/:id", async (req, res): Promise<void> => {
  if (!requireSuperAdmin(req, res)) return;
  const roleId = validId(req.params.id);
  const parsed = UpdateOrganizationSiteRoleBody.safeParse(req.body);
  if (!roleId || !parsed.success || !Object.keys(parsed.data).length) {
    res.status(400).json({ error: "Thông tin chỉnh sửa quan hệ không hợp lệ." });
    return;
  }
  const validTo = parsed.data.validTo == null ? null : new Date(parsed.data.validTo);
  const now = new Date();
  try {
    const outcome = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(organizationSiteRolesTable)
        .where(eq(organizationSiteRolesTable.id, roleId)).for("update");
      if (!current || current.status !== "active") return { status: 404, body: { error: "Không tìm thấy quan hệ đang hiệu lực." } };
      await tx.select({ id: parkingLotsTable.id }).from(parkingLotsTable)
        .where(eq(parkingLotsTable.id, current.parkingLotId)).for("update");
      const nextRole = parsed.data.relationshipRole ?? current.relationshipRole;
      const nextManager = parsed.data.isPrimaryManager ?? current.isPrimaryManager;
      const replacementStart = current.validFrom > now ? current.validFrom : now;
      const nextValidTo = parsed.data.validTo === undefined ? current.validTo : validTo;
      if (!roleValues.has(nextRole) || (nextValidTo && nextValidTo <= replacementStart)) {
        return { status: 400, body: { error: "Vai trò hoặc ngày kết thúc không hợp lệ." } };
      }
      await tx.update(organizationSiteRolesTable)
        .set({
          status: "ended",
          ...(current.validFrom > now ? {} : { validTo: now }),
          changedBy: req.auth?.userId ?? null,
        })
        .where(eq(organizationSiteRolesTable.id, roleId)).returning();
      const [conflict] = nextManager ? await tx.select({ id: organizationSiteRolesTable.id })
        .from(organizationSiteRolesTable)
        .where(overlapsWhere(current.parkingLotId, replacementStart, nextValidTo, roleId)).limit(1) : [];
      if (conflict) {
        await tx.update(organizationSiteRolesTable).set({
          status: current.status,
          validTo: current.validTo,
          changedBy: current.changedBy,
        }).where(eq(organizationSiteRolesTable.id, roleId));
        return { status: 409, body: { error: "Bãi xe đã có đơn vị quản lý chính trong khoảng hiệu lực này." } };
      }
      const [row] = await tx.insert(organizationSiteRolesTable).values({
        organizationId: current.organizationId,
        partnerId: current.partnerId,
        parkingLotId: current.parkingLotId,
        relationshipRole: nextRole,
        isPrimaryManager: nextManager,
        validFrom: replacementStart,
        validTo: nextValidTo,
        status: "active",
        changedBy: req.auth?.userId ?? null,
      }).returning();
      const [details] = await roleDetailsQuery(tx).where(eq(organizationSiteRolesTable.id, row.id));
      return { status: 200, body: details };
    });
    res.status(outcome.status).json(outcome.body);
  } catch (err) {
    if ((err as any)?.code === "23505") {
      res.status(409).json({ error: "Quan hệ này đã tồn tại hoặc bãi xe đã có đơn vị quản lý chính." });
      return;
    }
    req.log.error({ err, roleId }, "update organization site role failed");
    res.status(500).json({ error: "Không thể cập nhật quan hệ tổ chức-bãi xe." });
  }
});

router.post("/:id/end", async (req, res): Promise<void> => {
  if (!requireSuperAdmin(req, res)) return;
  const roleId = validId(req.params.id);
  if (!roleId) {
    res.status(400).json({ error: "Mã quan hệ không hợp lệ." });
    return;
  }
  try {
    const [current] = await db.select().from(organizationSiteRolesTable)
      .where(eq(organizationSiteRolesTable.id, roleId));
    if (!current || current.status !== "active") {
      res.status(404).json({ error: "Không tìm thấy quan hệ đang hiệu lực." });
      return;
    }
    const now = new Date();
    const [row] = await db.update(organizationSiteRolesTable)
      .set({
        status: "ended",
        ...(current.validFrom > now ? {} : { validTo: now }),
        changedBy: req.auth?.userId ?? null,
      })
      .where(and(eq(organizationSiteRolesTable.id, roleId), eq(organizationSiteRolesTable.status, "active")))
      .returning();
    if (!row) {
      res.status(409).json({ error: "Quan hệ đã được thay đổi. Tải lại danh sách trước khi tiếp tục." });
      return;
    }
    const [details] = await roleDetailsQuery(db).where(eq(organizationSiteRolesTable.id, row.id));
    res.json(details);
  } catch (err) {
    req.log.error({ err, roleId }, "end organization site role failed");
    res.status(500).json({ error: "Không thể kết thúc quan hệ tổ chức-bãi xe." });
  }
});

export default router;
