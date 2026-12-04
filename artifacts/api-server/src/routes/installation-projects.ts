import { Router } from "express";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  installationProjectHistoryTable,
  installationProjectMilestonesTable,
  installationProjectsTable,
  localInstallationsTable,
  parkingLotsTable,
  partnersTable,
  userLocalInstallationsTable,
  usersTable,
} from "@workspace/db";

/**
 * Installation projects: planning and handover tracking for Local Core sites.
 * Technical admins only see and change projects of installations assigned to
 * them; Super Admin sees every project.
 */
const router = Router();

const STATUS = ["planned", "in_progress", "blocked", "completed", "cancelled"] as const;
const MILESTONE_STATUS = ["planned", "in_progress", "completed"] as const;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();
const milestoneInput = z.object({
  title: z.string().trim().min(1).max(160),
  dueDate: isoDate,
  status: z.enum(MILESTONE_STATUS),
});
const createInput = z.object({
  localInstallationId: z.number().int().positive(),
  name: z.string().trim().min(1).max(160),
  description: z.string().max(2000).optional().default(""),
  ownerUserId: z.number().int().positive(),
  status: z.enum(STATUS),
  progress: z.number().int().min(0).max(100),
  startDate: isoDate.optional().default(null),
  targetHandoverDate: isoDate.optional().default(null),
  milestones: z.array(milestoneInput).max(30),
});
const updateInput = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  description: z.string().max(2000).optional(),
  ownerUserId: z.number().int().positive().nullable().optional(),
  status: z.enum(STATUS).optional(),
  progress: z.number().int().min(0).max(100).optional(),
  startDate: isoDate.optional(),
  targetHandoverDate: isoDate.optional(),
  milestones: z.array(milestoneInput).max(30).optional(),
}).refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field." });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

function installationScope(req: any): number[] | undefined {
  return req.auth?.role === "super_admin" ? undefined : (req.auth?.assignedInstallationIds ?? []);
}

function inScope(req: any, installationId: number) {
  const scope = installationScope(req);
  return scope === undefined || scope.includes(installationId);
}

async function isEligibleProjectOwner(executor: Executor, ownerUserId: number, installationId: number) {
  const [owner] = await executor.select({ id: usersTable.id }).from(userLocalInstallationsTable)
    .innerJoin(usersTable, eq(usersTable.id, userLocalInstallationsTable.userId))
    .where(and(
      eq(userLocalInstallationsTable.installationId, installationId),
      eq(usersTable.id, ownerUserId),
      eq(usersTable.role, "technical_admin"),
      eq(usersTable.status, "active"),
    )).limit(1);
  return Boolean(owner);
}

async function loadProjects(executor: Executor, scope: number[] | undefined, projectId?: number) {
  if (scope && scope.length === 0) return [];
  const conditions = [];
  if (scope) conditions.push(inArray(installationProjectsTable.localInstallationId, scope));
  if (projectId) conditions.push(eq(installationProjectsTable.id, projectId));
  const rows = await executor.select({
    project: installationProjectsTable,
    installationName: localInstallationsTable.name,
    lotId: parkingLotsTable.id,
    lotName: parkingLotsTable.name,
    city: parkingLotsTable.city,
    partnerId: partnersTable.id,
    partnerName: partnersTable.companyName,
    ownerName: usersTable.name,
  }).from(installationProjectsTable)
    .innerJoin(localInstallationsTable, eq(localInstallationsTable.id, installationProjectsTable.localInstallationId))
    .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, localInstallationsTable.lotId))
    .innerJoin(partnersTable, eq(partnersTable.id, parkingLotsTable.partnerId))
    .leftJoin(usersTable, eq(usersTable.id, installationProjectsTable.ownerUserId))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(installationProjectsTable.updatedAt), desc(installationProjectsTable.id));
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.project.id);
  const milestones = await executor.select().from(installationProjectMilestonesTable)
    .where(inArray(installationProjectMilestonesTable.projectId, ids))
    .orderBy(asc(installationProjectMilestonesTable.position), asc(installationProjectMilestonesTable.id));
  const history = await executor.select().from(installationProjectHistoryTable)
    .where(inArray(installationProjectHistoryTable.projectId, ids))
    .orderBy(desc(installationProjectHistoryTable.changedAt), desc(installationProjectHistoryTable.id));
  return rows.map(({ project, ...rest }) => ({
    ...project,
    ...rest,
    ownerName: rest.ownerName ?? null,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
    milestones: milestones.filter((item) => item.projectId === project.id).map(({ projectId: _p, completedAt, ...item }) => ({
      ...item, completedAt: completedAt ? completedAt.toISOString() : null,
    })),
    history: history.filter((item) => item.projectId === project.id).map(({ projectId: _p, changedAt, ...item }) => ({
      ...item, changedAt: changedAt.toISOString(),
    })),
  }));
}

async function replaceMilestones(tx: Tx, projectId: number, milestones: z.infer<typeof milestoneInput>[]) {
  await tx.delete(installationProjectMilestonesTable).where(eq(installationProjectMilestonesTable.projectId, projectId));
  if (milestones.length === 0) return;
  await tx.insert(installationProjectMilestonesTable).values(milestones.map((milestone, position) => ({
    projectId,
    title: milestone.title,
    dueDate: milestone.dueDate,
    status: milestone.status,
    position,
    completedAt: milestone.status === "completed" ? new Date() : null,
  })));
}

async function actorName(userId: number | undefined) {
  if (!userId) return "Hệ thống";
  const [user] = await db.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return user?.name ?? `User #${userId}`;
}

router.get("/installation-projects", async (req, res) => {
  try {
    res.json(await loadProjects(db, installationScope(req)));
  } catch (error) {
    req.log.error({ error }, "list installation projects failed");
    res.status(500).json({ error: "Không tải được danh sách dự án lắp đặt." });
  }
});

router.get("/installation-projects/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Mã dự án không hợp lệ." }); return; }
  const [project] = await loadProjects(db, installationScope(req), id);
  if (!project) { res.status(404).json({ error: "Không tìm thấy dự án trong phạm vi được cấp." }); return; }
  res.json(project);
});

router.get("/installation-project-assignees", async (req, res) => {
  const installationId = Number(req.query.installationId);
  if (!Number.isSafeInteger(installationId) || installationId < 1) { res.status(400).json({ error: "installationId không hợp lệ." }); return; }
  if (!inScope(req, installationId)) { res.status(403).json({ error: "Local Installation nằm ngoài phạm vi được cấp." }); return; }
  const assignees = await db.selectDistinct({ id: usersTable.id, name: usersTable.name }).from(userLocalInstallationsTable)
    .innerJoin(usersTable, eq(usersTable.id, userLocalInstallationsTable.userId))
    .where(and(
      eq(userLocalInstallationsTable.installationId, installationId),
      eq(usersTable.role, "technical_admin"),
      eq(usersTable.status, "active"),
    ))
    .orderBy(asc(usersTable.name), asc(usersTable.id));
  res.json(assignees);
});

router.post("/installation-projects", async (req, res) => {
  const parsed = createInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Dữ liệu dự án không hợp lệ.", issues: parsed.error.issues }); return; }
  const input = parsed.data;
  if (!inScope(req, input.localInstallationId)) { res.status(403).json({ error: "Local Installation nằm ngoài phạm vi được cấp." }); return; }
  try {
    const changedByName = await actorName(req.auth?.userId);
    const id = await db.transaction(async (tx) => {
      if (!await isEligibleProjectOwner(tx, input.ownerUserId, input.localInstallationId)) return null;
      const [created] = await tx.insert(installationProjectsTable).values({
        localInstallationId: input.localInstallationId,
        name: input.name,
        description: input.description,
        ownerUserId: input.ownerUserId,
        status: input.status,
        progress: input.progress,
        startDate: input.startDate,
        targetHandoverDate: input.targetHandoverDate,
        createdByUserId: req.auth?.userId ?? null,
      }).returning({ id: installationProjectsTable.id });
      await replaceMilestones(tx, created.id, input.milestones);
      await tx.insert(installationProjectHistoryTable).values({
        projectId: created.id,
        eventType: "created",
        newStatus: input.status,
        newProgress: input.progress,
        changedByUserId: req.auth?.userId ?? null,
        changedByName,
        details: { milestoneCount: input.milestones.length },
      });
      return created.id;
    });
    if (id === null) { res.status(403).json({ error: "Người phụ trách phải là kỹ thuật viên đang được gán vào installation này." }); return; }
    const [project] = await loadProjects(db, undefined, id);
    res.status(201).json(project);
  } catch (error) {
    req.log.error({ error }, "create installation project failed");
    res.status(500).json({ error: "Không lưu được dự án lắp đặt." });
  }
});

router.patch("/installation-projects/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Mã dự án không hợp lệ." }); return; }
  const parsed = updateInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Dữ liệu dự án không hợp lệ.", issues: parsed.error.issues }); return; }
  const input = parsed.data;
  try {
    const changedByName = await actorName(req.auth?.userId);
    const outcome = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(installationProjectsTable).where(eq(installationProjectsTable.id, id)).for("update").limit(1);
      if (!current || !inScope(req, current.localInstallationId)) return "not_found" as const;
      if (input.ownerUserId && !await isEligibleProjectOwner(tx, input.ownerUserId, current.localInstallationId)) return "owner" as const;
      const { milestones, ...fields } = input;
      await tx.update(installationProjectsTable).set({ ...fields, updatedAt: new Date() }).where(eq(installationProjectsTable.id, id));
      if (milestones) await replaceMilestones(tx, id, milestones);
      const statusChanged = input.status !== undefined && input.status !== current.status;
      const progressChanged = input.progress !== undefined && input.progress !== current.progress;
      await tx.insert(installationProjectHistoryTable).values({
        projectId: id,
        eventType: statusChanged ? "status_changed" : progressChanged ? "progress_changed" : "updated",
        previousStatus: current.status,
        newStatus: input.status ?? current.status,
        previousProgress: current.progress,
        newProgress: input.progress ?? current.progress,
        changedByUserId: req.auth?.userId ?? null,
        changedByName,
        details: { changedFields: Object.keys(input) },
      });
      return "ok" as const;
    });
    if (outcome === "not_found") { res.status(404).json({ error: "Không tìm thấy dự án trong phạm vi được cấp." }); return; }
    if (outcome === "owner") { res.status(403).json({ error: "Người phụ trách phải là kỹ thuật viên đang được gán vào installation này." }); return; }
    const [project] = await loadProjects(db, undefined, id);
    res.json(project);
  } catch (error) {
    req.log.error({ error }, "update installation project failed");
    res.status(500).json({ error: "Không cập nhật được dự án lắp đặt." });
  }
});

export default router;
