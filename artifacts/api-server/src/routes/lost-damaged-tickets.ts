import { Router } from "express";
import { and, desc, eq, ilike, inArray, or } from "drizzle-orm";
import {
  db,
  lostDamagedTicketCasesTable,
  parkingSessionsTable,
  ticketsTable,
} from "@workspace/db";
import {
  CreateLostDamagedTicketCaseBody,
  ListLostDamagedTicketCasesResponse,
  ListLostDamagedTicketSessionsQueryParams,
  ListLostDamagedTicketSessionsResponse,
  ReviewLostDamagedTicketCaseBody,
  ReviewLostDamagedTicketCaseParams,
  ReviewLostDamagedTicketCaseResponse,
} from "@workspace/api-zod";

const router = Router();

function assignedLotId(req: Parameters<Parameters<typeof router.get>[1]>[0], res: Parameters<Parameters<typeof router.get>[1]>[1]): number | null {
  const auth = req.auth;
  if (auth?.role === "lot_admin" && auth.parkingLotId && auth.allowedLotIds.includes(auth.parkingLotId)) {
    return auth.parkingLotId;
  }
  res.status(403).json({ error: "Only an assigned Site Admin can manage lost or damaged ticket cases." });
  return null;
}

function likePattern(value: string) {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
}

function postgresErrorCode(error: unknown): string {
  let current: unknown = error;
  while (current && typeof current === "object") {
    if ("code" in current && typeof current.code === "string") return current.code;
    current = "cause" in current ? current.cause : null;
  }
  return "";
}

async function caseResponse(id: number, lotId: number) {
  const [record] = await db.select().from(lostDamagedTicketCasesTable).where(and(
    eq(lostDamagedTicketCasesTable.id, id),
    eq(lostDamagedTicketCasesTable.lotId, lotId),
  )).limit(1);
  if (!record) return null;
  const [session] = await db.select({
    id: parkingSessionsTable.id,
    plateNumber: parkingSessionsTable.plateNumber,
    vehicleType: parkingSessionsTable.vehicleType,
    status: parkingSessionsTable.status,
    entryTime: parkingSessionsTable.entryTime,
  }).from(parkingSessionsTable).where(and(
    eq(parkingSessionsTable.id, record.sessionId),
    eq(parkingSessionsTable.lotId, lotId),
  )).limit(1);
  if (!session) return null;
  const [ticket] = await db.select({ ticketNumber: ticketsTable.ticketNumber })
    .from(ticketsTable).where(and(
      eq(ticketsTable.lotId, lotId),
      eq(ticketsTable.sessionId, record.sessionId),
    )).orderBy(desc(ticketsTable.createdAt), desc(ticketsTable.id)).limit(1);
  return {
    ...record,
    plateNumber: session.plateNumber,
    vehicleType: session.vehicleType,
    sessionStatus: session.status,
    entryTime: session.entryTime,
    ticketNumber: ticket?.ticketNumber ?? null,
  };
}

router.get("/lost-damaged/sessions", async (req, res): Promise<void> => {
  const lotId = assignedLotId(req, res);
  if (!lotId) return;
  const parsed = ListLostDamagedTicketSessionsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Nhập ít nhất 2 ký tự để tra cứu phiên xe hoặc biển số." });
    return;
  }
  const query = parsed.data.q.trim();
  const pattern = likePattern(query);
  const numericId = /^\d+$/.test(query) && Number.isSafeInteger(Number(query)) ? Number(query) : null;
  try {
    const matchingSessions = await db.select({
      id: parkingSessionsTable.id,
      plateNumber: parkingSessionsTable.plateNumber,
      vehicleType: parkingSessionsTable.vehicleType,
      status: parkingSessionsTable.status,
      entryTime: parkingSessionsTable.entryTime,
      exitTime: parkingSessionsTable.exitTime,
    }).from(parkingSessionsTable).where(and(
      eq(parkingSessionsTable.lotId, lotId),
      or(
        ilike(parkingSessionsTable.plateNumber, pattern),
        ...(numericId === null ? [] : [eq(parkingSessionsTable.id, numericId)]),
      ),
    )).orderBy(desc(parkingSessionsTable.entryTime), desc(parkingSessionsTable.id)).limit(50);
    const ids = matchingSessions.map((session) => session.id);
    if (ids.length === 0) {
      res.setHeader("Cache-Control", "no-store");
      res.json(ListLostDamagedTicketSessionsResponse.parse([]));
      return;
    }
    const [existingCases, tickets] = await Promise.all([
      db.select({ sessionId: lostDamagedTicketCasesTable.sessionId })
        .from(lostDamagedTicketCasesTable)
        .where(and(eq(lostDamagedTicketCasesTable.lotId, lotId), inArray(lostDamagedTicketCasesTable.sessionId, ids))),
      db.select({ sessionId: ticketsTable.sessionId, ticketNumber: ticketsTable.ticketNumber })
        .from(ticketsTable).where(and(eq(ticketsTable.lotId, lotId), inArray(ticketsTable.sessionId, ids)))
        .orderBy(desc(ticketsTable.createdAt), desc(ticketsTable.id)),
    ]);
    const excluded = new Set(existingCases.map((item) => item.sessionId));
    const ticketBySession = new Map<number, string>();
    for (const ticket of tickets) {
      if (ticket.sessionId !== null && !ticketBySession.has(ticket.sessionId)) {
        ticketBySession.set(ticket.sessionId, ticket.ticketNumber);
      }
    }
    const response = matchingSessions.filter((session) => !excluded.has(session.id)).map((session) => ({
      ...session,
      ticketNumber: ticketBySession.get(session.id) ?? null,
    }));
    res.setHeader("Cache-Control", "no-store");
    res.json(ListLostDamagedTicketSessionsResponse.parse(response));
  } catch (error) {
    req.log.error({ error, lotId }, "Lost/damaged ticket session lookup failed");
    res.status(500).json({ error: "Could not search parking sessions." });
  }
});

router.get("/lost-damaged/cases", async (req, res): Promise<void> => {
  const lotId = assignedLotId(req, res);
  if (!lotId) return;
  try {
    const records = await db.select().from(lostDamagedTicketCasesTable)
      .where(eq(lostDamagedTicketCasesTable.lotId, lotId))
      .orderBy(desc(lostDamagedTicketCasesTable.createdAt), desc(lostDamagedTicketCasesTable.id))
      .limit(200);
    const sessions = records.length
      ? await db.select({
        id: parkingSessionsTable.id,
        plateNumber: parkingSessionsTable.plateNumber,
        vehicleType: parkingSessionsTable.vehicleType,
        status: parkingSessionsTable.status,
        entryTime: parkingSessionsTable.entryTime,
      }).from(parkingSessionsTable).where(and(
        eq(parkingSessionsTable.lotId, lotId),
        inArray(parkingSessionsTable.id, records.map((record) => record.sessionId)),
      ))
      : [];
    const tickets = records.length
      ? await db.select({ sessionId: ticketsTable.sessionId, ticketNumber: ticketsTable.ticketNumber })
        .from(ticketsTable).where(and(
          eq(ticketsTable.lotId, lotId),
          inArray(ticketsTable.sessionId, records.map((record) => record.sessionId)),
        )).orderBy(desc(ticketsTable.createdAt), desc(ticketsTable.id))
      : [];
    const sessionById = new Map(sessions.map((session) => [session.id, session]));
    const ticketBySession = new Map<number, string>();
    for (const ticket of tickets) {
      if (ticket.sessionId !== null && !ticketBySession.has(ticket.sessionId)) {
        ticketBySession.set(ticket.sessionId, ticket.ticketNumber);
      }
    }
    const response = records.flatMap((record) => {
      const session = sessionById.get(record.sessionId);
      if (!session) return [];
      return [{
        ...record,
        plateNumber: session.plateNumber,
        vehicleType: session.vehicleType,
        sessionStatus: session.status,
        entryTime: session.entryTime,
        ticketNumber: ticketBySession.get(session.id) ?? null,
      }];
    });
    res.setHeader("Cache-Control", "no-store");
    res.json(ListLostDamagedTicketCasesResponse.parse(response));
  } catch (error) {
    req.log.error({ error, lotId }, "Lost/damaged ticket case listing failed");
    res.status(500).json({ error: "Could not load ticket cases." });
  }
});

router.post("/lost-damaged/cases", async (req, res): Promise<void> => {
  const lotId = assignedLotId(req, res);
  if (!lotId) return;
  const parsed = CreateLostDamagedTicketCaseBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const session = await db.select({ id: parkingSessionsTable.id, lotId: parkingSessionsTable.lotId })
    .from(parkingSessionsTable).where(eq(parkingSessionsTable.id, parsed.data.sessionId)).limit(1);
  if (!session[0]) {
    res.status(404).json({ error: "Original parking session was not found." });
    return;
  }
  if (session[0].lotId !== lotId || !req.auth!.allowedLotIds.includes(session[0].lotId)) {
    res.status(403).json({ error: "Original parking session is outside the assigned lot." });
    return;
  }
  try {
    const [record] = await db.insert(lostDamagedTicketCasesTable).values({
      lotId,
      sessionId: parsed.data.sessionId,
      type: parsed.data.type,
      reason: parsed.data.reason.trim(),
      evidence: parsed.data.evidence.trim(),
      submittedBy: req.auth!.userId,
    }).returning({ id: lostDamagedTicketCasesTable.id });
    const response = await caseResponse(record.id, lotId);
    if (!response) {
      res.status(500).json({ error: "The saved case could not be read back." });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.status(201).json(ReviewLostDamagedTicketCaseResponse.parse(response));
  } catch (error) {
    if (postgresErrorCode(error) === "23505") {
      res.status(409).json({ error: "A lost or damaged ticket case already exists for this session." });
      return;
    }
    req.log.error({ error, lotId, sessionId: parsed.data.sessionId }, "Lost/damaged ticket case creation failed");
    res.status(500).json({ error: "Could not submit the ticket case." });
  }
});

router.post("/lost-damaged/cases/:id/review", async (req, res): Promise<void> => {
  const lotId = assignedLotId(req, res);
  if (!lotId) return;
  const params = ReviewLostDamagedTicketCaseParams.safeParse(req.params);
  const parsed = ReviewLostDamagedTicketCaseBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "The review decision or reason is invalid." });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [record] = await tx.select().from(lostDamagedTicketCasesTable)
        .where(and(
          eq(lostDamagedTicketCasesTable.id, params.data.id),
          eq(lostDamagedTicketCasesTable.lotId, lotId),
        )).limit(1).for("update");
      if (!record) return { kind: "missing" as const };
      if (record.status !== "pending") return { kind: "resolved" as const };
      await tx.update(lostDamagedTicketCasesTable).set({
        status: parsed.data.decision,
        reviewedBy: req.auth!.userId,
        reviewReason: parsed.data.reason.trim(),
        reviewedAt: new Date(),
      }).where(eq(lostDamagedTicketCasesTable.id, record.id));
      return { kind: "updated" as const };
    });
    if (result.kind === "missing") {
      res.status(404).json({ error: "Ticket case was not found in the assigned lot." });
      return;
    }
    if (result.kind === "resolved") {
      res.status(409).json({ error: "This ticket case has already been reviewed." });
      return;
    }
    const response = await caseResponse(params.data.id, lotId);
    if (!response) {
      res.status(404).json({ error: "Ticket case was not found in the assigned lot." });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json(ReviewLostDamagedTicketCaseResponse.parse(response));
  } catch (error) {
    req.log.error({ error, lotId, caseId: params.data.id }, "Lost/damaged ticket case review failed");
    res.status(500).json({ error: "Could not record the review decision." });
  }
});

export default router;
