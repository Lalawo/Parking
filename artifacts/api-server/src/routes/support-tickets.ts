import { randomUUID } from "node:crypto";
import { Router, type Request } from "express";
import { and, count, desc, eq, gt, ilike, inArray, isNull, or } from "drizzle-orm";
import {
  db,
  devicesTable,
  localInstallationsTable,
  parkingLotsTable,
  parkingSessionsTable,
  supportTicketEventsTable,
  supportTicketSourceTypes,
  supportTicketsTable,
  transactionsTable,
  usersTable,
} from "@workspace/db";
import {
  CreateSupportTicketBody,
  GetSupportTicketParams,
  GetSupportTicketResponse,
  ListSupportTicketAgentsResponse,
  ListSupportTicketsQueryParams,
  ListSupportTicketsResponse,
  UpdateSupportTicketBody,
  UpdateSupportTicketParams,
  UpdateSupportTicketResponse,
} from "@workspace/api-zod";

const router = Router();
const slaHours = { low: 72, normal: 24, high: 8, urgent: 4 } as const;
type SourceType = typeof supportTicketSourceTypes[number];

function createTicketNumber() {
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  return `SP${day}${randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}`;
}

async function ticketResponses(records: (typeof supportTicketsTable.$inferSelect)[]) {
  if (records.length === 0) return [];
  const userIds = [...new Set(records.flatMap((row) => [row.requesterId, row.assignedTo].filter((id): id is number => id !== null)))];
  const names = await db.select({ id: usersTable.id, name: usersTable.name })
    .from(usersTable).where(inArray(usersTable.id, userIds));
  const nameById = new Map(names.map((user) => [user.id, user.name]));
  return records.map((row) => ({
    ...row,
    requesterName: nameById.get(row.requesterId) ?? "Tài khoản đã ngừng hoạt động",
    assignedToName: row.assignedTo === null ? null : nameById.get(row.assignedTo) ?? "Tài khoản đã ngừng hoạt động",
  }));
}

function canReadTicket(req: Request, ticket: typeof supportTicketsTable.$inferSelect) {
  if (req.auth?.role === "super_admin") return true;
  // Must mirror the list filter: a site-scoped ticket is visible inside its site,
  // and a personal request is visible to its requester or assignee.
  if (ticket.sourceLotId !== null && ticket.sourceLotId > 0 && req.auth?.allowedLotIds.includes(ticket.sourceLotId) === true) return true;
  if (ticket.sourceType !== null) return false;
  return ticket.requesterId === req.auth?.userId || ticket.assignedTo === req.auth?.userId;
}

async function resolveIncidentSource(sourceType: SourceType, sourceId: string) {
  const id = Number(sourceId);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  if (sourceType === "device") {
    const [device] = await db.select({ id: devicesTable.id, lotId: devicesTable.lotId, name: devicesTable.name, status: devicesTable.status })
      .from(devicesTable).where(eq(devicesTable.id, id)).limit(1);
    return device ? { lotId: device.lotId, label: `${device.name} · ${device.status}`, current: device.status === "offline" || device.status === "error" } : null;
  }
  if (sourceType === "local_core") {
    const [installation] = await db.select({ id: localInstallationsTable.id, lotId: localInstallationsTable.lotId, name: localInstallationsTable.name, lastHeartbeatAt: localInstallationsTable.lastHeartbeatAt })
      .from(localInstallationsTable).where(eq(localInstallationsTable.id, id)).limit(1);
    return installation ? { lotId: installation.lotId, label: `${installation.name} · Local Core`, current: true } : null;
  }
  if (sourceType === "capacity") {
    const [lot] = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name, capacity: parkingLotsTable.capacity })
      .from(parkingLotsTable).where(eq(parkingLotsTable.id, id)).limit(1);
    if (!lot) return null;
    const [occupancy] = await db.select({ total: count() }).from(parkingSessionsTable)
      .where(and(eq(parkingSessionsTable.lotId, lot.id), eq(parkingSessionsTable.status, "active")));
    const total = Number(occupancy?.total ?? 0);
    return { lotId: lot.id, label: `${lot.name} · ${total}/${lot.capacity} xe`, current: lot.capacity > 0 && total / lot.capacity >= 0.9 };
  }
  const [transaction] = await db.select({ id: transactionsTable.id, lotId: transactionsTable.lotId, status: transactionsTable.status })
    .from(transactionsTable).where(eq(transactionsTable.id, id)).limit(1);
  return transaction ? {
    lotId: transaction.lotId,
    label: `Giao dịch #${transaction.id} · ${transaction.status}`,
    current: transaction.status === "failed",
  } : null;
}

router.get("/", async (req, res): Promise<void> => {
  const parsed = ListSupportTicketsQueryParams.safeParse(req.query);
  if (!parsed.success || !req.auth) {
    res.status(400).json({ error: "Bộ lọc ticket không hợp lệ." });
    return;
  }
  try {
    const { status, priority, assignedTo, search } = parsed.data;
    const conditions = [];
    if (status) conditions.push(eq(supportTicketsTable.status, status));
    if (priority) conditions.push(eq(supportTicketsTable.priority, priority));
    if (assignedTo !== undefined) conditions.push(eq(supportTicketsTable.assignedTo, assignedTo));
    if (search?.trim()) {
      const term = `%${search.trim()}%`;
      conditions.push(or(
        ilike(supportTicketsTable.ticketNumber, term),
        ilike(supportTicketsTable.subject, term),
        ilike(supportTicketsTable.description, term),
      )!);
    }
    if (req.auth.role !== "super_admin") {
      const ownOrAssigned = or(
        and(isNull(supportTicketsTable.sourceType), or(
          eq(supportTicketsTable.requesterId, req.auth.userId),
          eq(supportTicketsTable.assignedTo, req.auth.userId),
        )!),
        ...(req.auth.allowedLotIds.length ? [and(
          gt(supportTicketsTable.sourceLotId, 0),
          inArray(supportTicketsTable.sourceLotId, req.auth.allowedLotIds),
        )] : []),
      )!;
      conditions.push(ownOrAssigned);
    }
    const rows = await db.select().from(supportTicketsTable)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(supportTicketsTable.updatedAt));
    res.json(ListSupportTicketsResponse.parse(await ticketResponses(rows)));
  } catch (err) {
    req.log.error({ err }, "list support tickets failed");
    res.status(500).json({ error: "Không thể tải yêu cầu hỗ trợ." });
  }
});

router.post("/", async (req, res): Promise<void> => {
  const parsed = CreateSupportTicketBody.safeParse(req.body);
  if (!parsed.success || !req.auth) {
    res.status(400).json({ error: parsed.success ? "Tài khoản chưa được xác thực." : parsed.error.message });
    return;
  }
  try {
    if ((parsed.data.sourceType === undefined) !== (parsed.data.sourceId === undefined)) {
      res.status(400).json({ error: "Nguồn cảnh báo và mã nguồn phải được cung cấp cùng nhau." });
      return;
    }
    let source: { lotId: number; label: string; current: boolean } | null = null;
    if (parsed.data.sourceType && parsed.data.sourceId) {
      source = await resolveIncidentSource(parsed.data.sourceType, parsed.data.sourceId);
      if (!source || (req.auth.role !== "super_admin" && !req.auth.allowedLotIds.includes(source.lotId))) {
        res.status(404).json({ error: "Không tìm thấy cảnh báo trong phạm vi được cấp." });
        return;
      }
      if (!source.current) {
        res.status(409).json({ error: "Cảnh báo nguồn đã hết hiệu lực; hãy làm mới danh sách trước khi tạo sự cố." });
        return;
      }
      const [existing] = await db.select().from(supportTicketsTable).where(and(
        eq(supportTicketsTable.sourceType, parsed.data.sourceType),
        eq(supportTicketsTable.sourceId, parsed.data.sourceId),
      )).limit(1);
      if (existing) {
        if (!canReadTicket(req, existing)) {
          res.status(404).json({ error: "Không tìm thấy sự cố trong phạm vi được cấp." });
          return;
        }
        const [response] = await ticketResponses([existing]);
        res.json(UpdateSupportTicketResponse.parse(response));
        return;
      }
    }
    const result = await db.transaction(async (tx) => {
      const now = new Date();
      const [ticket] = await tx.insert(supportTicketsTable).values({
        ticketNumber: createTicketNumber(),
        ...parsed.data,
        status: "open",
        requesterId: req.auth!.userId,
        assignedTo: null,
        sourceLotId: source?.lotId ?? null,
        sourceLabel: source?.label ?? null,
        slaDueAt: new Date(now.getTime() + slaHours[parsed.data.priority] * 60 * 60 * 1000),
      }).returning();
      await tx.insert(supportTicketEventsTable).values({
        ticketId: ticket.id,
        actorId: req.auth!.userId,
        action: "created",
        toValue: "open",
        note: "Ticket hỗ trợ được tạo.",
      });
      return ticket;
    });
    const [response] = await ticketResponses([result]);
    res.status(201).json(UpdateSupportTicketResponse.parse(response));
  } catch (err) {
    if (parsed.data.sourceType && parsed.data.sourceId) {
      const [existing] = await db.select().from(supportTicketsTable).where(and(
        eq(supportTicketsTable.sourceType, parsed.data.sourceType),
        eq(supportTicketsTable.sourceId, parsed.data.sourceId),
      )).limit(1);
      if (existing && canReadTicket(req, existing)) {
        const [response] = await ticketResponses([existing]);
        res.json(UpdateSupportTicketResponse.parse(response));
        return;
      }
    }
    req.log.error({ err }, "create support ticket failed");
    res.status(500).json({ error: "Không thể tạo yêu cầu hỗ trợ." });
  }
});

router.get("/agents", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được xem danh sách người xử lý." });
    return;
  }
  try {
    const agents = await db.select({
      id: usersTable.id,
      name: usersTable.name,
      email: usersTable.email,
    }).from(usersTable).where(and(eq(usersTable.role, "super_admin"), eq(usersTable.status, "active")))
      .orderBy(usersTable.name);
    res.json(ListSupportTicketAgentsResponse.parse(agents));
  } catch (err) {
    req.log.error({ err }, "list support ticket agents failed");
    res.status(500).json({ error: "Không thể tải danh sách người xử lý." });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  const params = GetSupportTicketParams.safeParse(req.params);
  if (!params.success || !req.auth) {
    res.status(400).json({ error: "Mã ticket không hợp lệ." });
    return;
  }
  try {
    const [ticket] = await db.select().from(supportTicketsTable)
      .where(eq(supportTicketsTable.id, params.data.id)).limit(1);
    if (!ticket) {
      res.status(404).json({ error: "Không tìm thấy ticket hỗ trợ." });
      return;
    }
    if (!canReadTicket(req, ticket)) {
      res.status(403).json({ error: "Bạn không có quyền xem ticket này." });
      return;
    }
    const [summary] = await ticketResponses([ticket]);
    const events = await db.select({
      id: supportTicketEventsTable.id,
      actorId: supportTicketEventsTable.actorId,
      action: supportTicketEventsTable.action,
      fromValue: supportTicketEventsTable.fromValue,
      toValue: supportTicketEventsTable.toValue,
      note: supportTicketEventsTable.note,
      createdAt: supportTicketEventsTable.createdAt,
    }).from(supportTicketEventsTable)
      .where(eq(supportTicketEventsTable.ticketId, ticket.id))
      .orderBy(desc(supportTicketEventsTable.createdAt), desc(supportTicketEventsTable.id));
    const actors = events.length
      ? await db.select({ id: usersTable.id, name: usersTable.name }).from(usersTable)
        .where(inArray(usersTable.id, [...new Set(events.map((event) => event.actorId))]))
      : [];
    const nameById = new Map(actors.map((actor) => [actor.id, actor.name]));
    res.json(GetSupportTicketResponse.parse({
      ticket: summary,
      events: events.map(({ actorId, ...event }) => ({
        ...event,
        actorName: nameById.get(actorId) ?? "Tài khoản đã ngừng hoạt động",
      })),
    }));
  } catch (err) {
    req.log.error({ err }, "get support ticket failed");
    res.status(500).json({ error: "Không thể tải chi tiết ticket." });
  }
});

router.patch("/:id", async (req, res): Promise<void> => {
  const params = UpdateSupportTicketParams.safeParse(req.params);
  const parsed = UpdateSupportTicketBody.safeParse(req.body);
  if (!params.success || !parsed.success || !req.auth) {
    res.status(400).json({ error: params.success ? parsed.error?.message ?? "Tài khoản chưa được xác thực." : "Mã ticket không hợp lệ." });
    return;
  }
  if (req.auth.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được phân công và cập nhật ticket." });
    return;
  }
  try {
    const updated = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(supportTicketsTable)
        .where(eq(supportTicketsTable.id, params.data.id)).limit(1);
      if (!current) return { missing: true as const };

      const patch = parsed.data;
      const changes: Array<{ action: string; fromValue: string | null; toValue: string | null }> = [];
      const values: Partial<typeof supportTicketsTable.$inferInsert> = {};
      if (patch.status !== undefined && patch.status !== current.status) {
        values.status = patch.status;
        values.resolvedAt = patch.status === "resolved" || patch.status === "closed" ? new Date() : null;
        changes.push({ action: "status", fromValue: current.status, toValue: patch.status });
      }
      if (patch.priority !== undefined && patch.priority !== current.priority) {
        values.priority = patch.priority;
        changes.push({ action: "priority", fromValue: current.priority, toValue: patch.priority });
        const nextSlaDueAt = new Date(Date.now() + slaHours[patch.priority] * 60 * 60 * 1000);
        values.slaDueAt = nextSlaDueAt;
        changes.push({ action: "sla", fromValue: current.slaDueAt.toISOString(), toValue: nextSlaDueAt.toISOString() });
      }
      if (patch.assignedTo !== undefined && patch.assignedTo !== current.assignedTo) {
        if (patch.assignedTo !== null) {
          const [assignee] = await tx.select({ id: usersTable.id }).from(usersTable)
            .where(and(eq(usersTable.id, patch.assignedTo), eq(usersTable.role, "super_admin"), eq(usersTable.status, "active"))).limit(1);
          if (!assignee) return { invalidAssignee: true as const };
        }
        values.assignedTo = patch.assignedTo;
        changes.push({ action: "assignment", fromValue: current.assignedTo?.toString() ?? null, toValue: patch.assignedTo?.toString() ?? null });
      }
      if (patch.note?.trim()) changes.push({ action: "note", fromValue: null, toValue: null });
      if (changes.length === 0) return { unchanged: true as const, ticket: current };

      values.updatedAt = new Date();
      let ticket = current;
      if (Object.keys(values).length > 0) {
        [ticket] = await tx.update(supportTicketsTable).set(values)
          .where(eq(supportTicketsTable.id, current.id)).returning();
      }
      await tx.insert(supportTicketEventsTable).values(changes.map((change) => ({
        ticketId: ticket.id,
        actorId: req.auth!.userId,
        ...change,
        note: change.action === "note" ? patch.note!.trim() : null,
      })));
      return { ticket };
    });
    if ("missing" in updated) {
      res.status(404).json({ error: "Không tìm thấy ticket hỗ trợ." });
      return;
    }
    if ("invalidAssignee" in updated) {
      res.status(400).json({ error: "Người xử lý phải là tài khoản Super Admin đang hoạt động." });
      return;
    }
    const [response] = await ticketResponses([updated.ticket]);
    res.json(UpdateSupportTicketResponse.parse(response));
  } catch (err) {
    req.log.error({ err }, "update support ticket failed");
    res.status(500).json({ error: "Không thể cập nhật ticket." });
  }
});

export default router;
