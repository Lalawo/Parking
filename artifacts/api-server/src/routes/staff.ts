import { Router, type Request, type Response } from "express";
import { db, staffTable, parkingLotsTable, usersTable, systemLogsTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { CreateStaffBody, ListStaffQueryParams } from "@workspace/api-zod";
import { effectiveSitePermissions } from "../lib/role-policy";

const router = Router();
const canManageStaff = (req: Request, staff: { lotId: number | null; partnerId: number | null }) =>
  req.auth?.role === "super_admin" ||
  (req.auth?.role === "lot_admin" && staff.lotId === req.auth.parkingLotId && !!staff.lotId && req.auth.allowedLotIds.includes(staff.lotId)) ||
  (req.auth?.role === "partner_admin" && staff.partnerId === req.auth.partnerId);
const publicStaff = ({ passwordHash: _passwordHash, ...staff }: typeof staffTable.$inferSelect) => staff;

function requireSiteAdmin(req: Request, res: Response) {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId || !req.auth.allowedLotIds.includes(req.auth.parkingLotId)) {
    res.status(403).json({ error: "Chỉ Site Admin của bãi được phân quyền mới có thể quản lý quyền nhân viên." });
    return null;
  }
  return req.auth.parkingLotId;
}

router.get("/site-access", async (req, res) => {
  const lotId = requireSiteAdmin(req, res);
  if (!lotId) return;
  const accounts = await db.select({
    id: usersTable.id, name: usersTable.name, email: usersTable.email, parkingLotId: usersTable.parkingLotId,
    role: usersTable.role, status: usersTable.status, assignedLanes: usersTable.assignedLanes,
  }).from(usersTable).where(and(eq(usersTable.parkingLotId, lotId), eq(usersTable.role, "staff")));
  const [lot] = await db.select({ entryLaneCount: parkingLotsTable.entryLaneCount, exitLaneCount: parkingLotsTable.exitLaneCount })
    .from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId));
  const lanes = [
    ...Array.from({ length: lot?.entryLaneCount ?? 0 }, (_, index) => `${lotId}:entry:${index + 1}`),
    ...Array.from({ length: lot?.exitLaneCount ?? 0 }, (_, index) => `${lotId}:exit:${index + 1}`),
  ];
  res.json({
    accounts: accounts.map((account) => ({ ...account, effectivePermissions: effectiveSitePermissions(account.role) })),
    lanes,
  });
});

router.patch("/site-access/:id", async (req, res) => {
  const lotId = requireSiteAdmin(req, res);
  if (!lotId) return;
  const id = Number(req.params.id);
  const lanes = req.body?.assignedLanes;
  if (!Number.isSafeInteger(id) || id < 1 || !Array.isArray(lanes) || !lanes.length || lanes.some((lane: unknown) => typeof lane !== "string" || !lane.trim()) || req.body?.confirmed !== true) {
    res.status(400).json({ error: "Xác nhận thay đổi và chọn ít nhất một làn hợp lệ." });
    return;
  }
  const [account] = await db.select().from(usersTable).where(and(eq(usersTable.id, id), eq(usersTable.parkingLotId, lotId), eq(usersTable.role, "staff")));
  if (!account) { res.status(404).json({ error: "Không tìm thấy tài khoản nhân viên trong bãi này." }); return; }
  const [lot] = await db.select({ entryLaneCount: parkingLotsTable.entryLaneCount, exitLaneCount: parkingLotsTable.exitLaneCount })
    .from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId));
  const validLanes = new Set([
    ...Array.from({ length: lot?.entryLaneCount ?? 0 }, (_, index) => `${lotId}:entry:${index + 1}`),
    ...Array.from({ length: lot?.exitLaneCount ?? 0 }, (_, index) => `${lotId}:exit:${index + 1}`),
  ]);
  const assignedLanes = [...new Set((lanes as string[]).map((lane) => lane.trim()))];
  if (assignedLanes.some((lane) => !validLanes.has(lane))) { res.status(400).json({ error: "Chỉ được gán làn thuộc bãi hiện tại." }); return; }
  await db.transaction(async (tx) => {
    await tx.update(usersTable).set({ assignedLanes }).where(and(eq(usersTable.id, id), eq(usersTable.parkingLotId, lotId)));
    await tx.insert(systemLogsTable).values({
      userId: req.auth!.userId, action: "staff.site_access.lanes_changed", module: "staff",
      entityType: "user", entityId: id, details: JSON.stringify({ lotId, assignedLanes }), level: "warning",
    });
  });
  res.json({ id, assignedLanes, effectivePermissions: effectiveSitePermissions(account.role) });
});

router.get("/me", async (req, res) => {
  if (!req.auth || req.auth.role !== "staff") {
    res.status(403).json({ error: "Chỉ nhân viên đăng nhập mới xem được phân công của mình." });
    return;
  }
  try {
    const [account] = await db.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, req.auth.userId));
    if (!account) {
      res.status(404).json({ error: "Không tìm thấy tài khoản đăng nhập." });
      return;
    }
    const [staff] = await db.select().from(staffTable).where(eq(staffTable.email, account.email));
    if (!staff || !staff.lotId || staff.lotId !== req.auth.parkingLotId || !req.auth.allowedLotIds.includes(staff.lotId)) {
      res.json({ staffId: null, lotId: req.auth.parkingLotId, lotName: null, city: null, shift: null });
      return;
    }
    const [lot] = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name, city: parkingLotsTable.city })
      .from(parkingLotsTable).where(eq(parkingLotsTable.id, staff.lotId));
    res.json({ staffId: staff.id, lotId: staff.lotId, lotName: lot?.name ?? null, city: lot?.city ?? null, shift: staff.shift });
  } catch (err) {
    req.log.error({ err }, "getMyStaffAssignment error");
    res.status(500).json({ error: "Không tải được phân công nhân viên." });
  }
});

router.get("/", async (req, res) => {
  try {
    const query = ListStaffQueryParams.safeParse(req.query);
    let staffList = await db.select().from(staffTable).orderBy(staffTable.name);
    const lots = await db.select().from(parkingLotsTable);
    const lotMap = Object.fromEntries(lots.map(l => [l.id, l.name]));
    if (req.auth?.role === "partner_admin") staffList = staffList.filter((s) => s.partnerId === req.auth?.partnerId);
    if (req.auth?.role === "lot_admin" || req.auth?.role === "staff") staffList = staffList.filter((s) => s.lotId === req.auth?.parkingLotId);

    if (query.data?.lotId) staffList = staffList.filter(s => s.lotId === query.data!.lotId!);
    if (query.data?.partnerId) staffList = staffList.filter(s => s.partnerId === query.data!.partnerId!);

    const result = staffList.map(s => ({ ...s, lotName: s.lotId ? lotMap[s.lotId] ?? null : null, passwordHash: undefined }));
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "listStaff error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const parsed = CreateStaffBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    if (req.auth?.role === "lot_admin" && (parsed.data.lotId !== req.auth.parkingLotId || !req.auth.allowedLotIds.includes(req.auth.parkingLotId!))) {
      res.status(403).json({ error: "Chỉ được tạo nhân viên trong bãi được phân quyền." }); return;
    }
    if (req.auth?.role === "partner_admin" && parsed.data.partnerId !== req.auth.partnerId) {
      res.status(403).json({ error: "Chỉ được tạo nhân viên thuộc đối tác được phân quyền." }); return;
    }
    const employeeId = `EMP${Date.now()}`;
    const [staff] = await db.insert(staffTable).values({
      ...parsed.data,
      employeeId,
      passwordHash: parsed.data.password ?? "default123",
    }).returning();
    const lots = await db.select().from(parkingLotsTable);
    const lotMap = Object.fromEntries(lots.map(l => [l.id, l.name]));
    res.status(201).json({ ...publicStaff(staff), lotName: staff.lotId ? lotMap[staff.lotId] ?? null : null });
  } catch (err) {
    req.log.error({ err }, "createStaff error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const id = parseInt(req.params.id);
    const [staff] = await db.select().from(staffTable).where(eq(staffTable.id, id));
    if (!staff) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    if (!canManageStaff(req, staff)) { res.status(404).json({ error: "Not found" }); return; }
    const lots = await db.select().from(parkingLotsTable);
    const lotMap = Object.fromEntries(lots.map(l => [l.id, l.name]));
    res.json({ ...publicStaff(staff), lotName: staff.lotId ? lotMap[staff.lotId] ?? null : null });
  } catch (err) {
    req.log.error({ err }, "getStaff error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/:id", async (req, res): Promise<void> => {
  try {
    const id = parseInt(req.params.id);
    const parsed = CreateStaffBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const [existing] = await db.select().from(staffTable).where(eq(staffTable.id, id));
    if (!existing || !canManageStaff(req, existing)) { res.status(404).json({ error: "Not found" }); return; }
    const updated = {
      ...parsed.data,
      ...(req.auth?.role === "lot_admin" ? { lotId: existing.lotId, partnerId: existing.partnerId } : {}),
      ...(req.auth?.role === "partner_admin" ? { partnerId: existing.partnerId } : {}),
    };
    const [staff] = await db.update(staffTable).set(updated).where(eq(staffTable.id, id)).returning();
    if (!staff) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json({ ...publicStaff(staff), lotName: null });
  } catch (err) {
    req.log.error({ err }, "updateStaff error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const [existing] = await db.select().from(staffTable).where(eq(staffTable.id, id));
    if (!existing || !canManageStaff(req, existing)) { res.status(404).json({ error: "Not found" }); return; }
    await db.delete(staffTable).where(eq(staffTable.id, id));
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "deleteStaff error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
