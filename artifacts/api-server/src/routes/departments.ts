import { Router, type Request, type Response } from "express";
import { asc, eq } from "drizzle-orm";
import { db, departmentsTable } from "@workspace/db";
import { CreateDepartmentBody, UpdateDepartmentBody, UpdateDepartmentParams } from "@workspace/api-zod";

const router = Router();

function isSuperAdmin(req: Request, res: Response) {
  if (req.auth?.role === "super_admin") return true;
  res.status(403).json({ error: "Chỉ Super Admin mới được quản lý bộ phận." });
  return false;
}

function isUniqueConflict(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

router.get("/", async (req, res): Promise<void> => {
  if (!isSuperAdmin(req, res)) return;
  try {
    const rows = await db.select().from(departmentsTable).orderBy(asc(departmentsTable.name));
    res.json(rows);
  } catch (error) {
    req.log.error({ err: error }, "listDepartments error");
    res.status(500).json({ error: "Không tải được danh sách bộ phận." });
  }
});

router.post("/", async (req, res): Promise<void> => {
  if (!isSuperAdmin(req, res)) return;
  const parsed = CreateDepartmentBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  try {
    const input = {
      ...parsed.data,
      code: parsed.data.code.trim().toUpperCase(),
      name: parsed.data.name.trim(),
      description: parsed.data.description?.trim() || null,
    };
    const [department] = await db.insert(departmentsTable).values(input).returning();
    res.status(201).json(department);
  } catch (error) {
    if (isUniqueConflict(error)) {
      res.status(409).json({ error: "Mã bộ phận đã được sử dụng." });
      return;
    }
    req.log.error({ err: error }, "createDepartment error");
    res.status(500).json({ error: "Không tạo được bộ phận." });
  }
});

router.patch("/:id", async (req, res): Promise<void> => {
  if (!isSuperAdmin(req, res)) return;
  const params = UpdateDepartmentParams.safeParse(req.params);
  const parsed = UpdateDepartmentBody.safeParse(req.body);
  if (!params.success || !parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
    res.status(400).json({ error: "Thông tin cập nhật bộ phận không hợp lệ." });
    return;
  }
  try {
    const input = {
      ...parsed.data,
      ...(parsed.data.code === undefined ? {} : { code: parsed.data.code.trim().toUpperCase() }),
      ...(parsed.data.name === undefined ? {} : { name: parsed.data.name.trim() }),
      ...(parsed.data.description === undefined ? {} : { description: parsed.data.description?.trim() || null }),
      updatedAt: new Date(),
    };
    const [department] = await db.update(departmentsTable).set(input)
      .where(eq(departmentsTable.id, params.data.id)).returning();
    if (!department) {
      res.status(404).json({ error: "Không tìm thấy bộ phận." });
      return;
    }
    res.json(department);
  } catch (error) {
    if (isUniqueConflict(error)) {
      res.status(409).json({ error: "Mã bộ phận đã được sử dụng." });
      return;
    }
    req.log.error({ err: error }, "updateDepartment error");
    res.status(500).json({ error: "Không cập nhật được bộ phận." });
  }
});

export default router;
