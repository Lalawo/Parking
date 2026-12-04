import { Router } from "express";
import { db, systemLogsTable, alertsTable, notificationsTable, deviceLogsTable, usersTable } from "@workspace/db";
import { and, count, desc, eq, gte, ilike, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod/v4";
import { subscribeAlertChanges } from "../lib/alert-change-notifications";

const router = Router();
const alertStatusUpdate = z.object({ status: z.enum(["acknowledged", "resolved"]) });
const alertListQuery = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  includeTotal: z.enum(["true"]).optional(),
  cursorMode: z.enum(["true"]).optional(),
  cursor: z.string().min(1).max(500).optional(),
  status: z.enum(["all", "open", "acknowledged", "resolved"]).default("all"),
  alertType: z.string().trim().min(1).max(100).optional(),
  severity: z.enum(["low", "medium", "high", "critical"]).optional(),
  operator: z.string().trim().min(1).max(100).optional(),
  createdFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  createdTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  acknowledgedFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  acknowledgedTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

function parseVietnamDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) {
    return null;
  }
  return new Date(`${value}T00:00:00.000+07:00`);
}

function serializeAlert(alert: typeof alertsTable.$inferSelect, acknowledgedByName: string | null) {
  const { acknowledgedBy: _acknowledgedBy, ...safeAlert } = alert;
  return { ...safeAlert, acknowledgedByName: acknowledgedByName?.trim() || null };
}

function encodeAlertCursor(createdAt: string, id: number) {
  return Buffer.from(JSON.stringify({
    createdAt,
    id,
  })).toString("base64url");
}

function decodeAlertCursor(cursor: string): { createdAt: string; id: number } | null {
  try {
    const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof decoded?.createdAt !== "string" || !Number.isSafeInteger(decoded?.id) || decoded.id < 1) return null;
    const match = decoded.createdAt.match(/^(\d{4})-(\d{2})-(\d{2}) ((?:[01]\d|2[0-3])):([0-5]\d):([0-5]\d)\.(\d{6})$/);
    if (!match) return null;
    const [, yearText, monthText, dayText] = match;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const calendarDate = new Date(Date.UTC(year, month - 1, day));
    if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) {
      return null;
    }
    return { createdAt: decoded.createdAt, id: decoded.id };
  } catch {
    return null;
  }
}

router.get("/", async (req, res) => {
  try {
    const { module, level, limit } = req.query;
    let logs = await db.select().from(systemLogsTable).orderBy(desc(systemLogsTable.createdAt)).limit(parseInt(limit as string) || 100);
    if (req.auth?.role === "lot_admin" || req.auth?.role === "staff") {
      const lotId = req.auth.parkingLotId;
      if (!lotId || !req.auth.allowedLotIds.includes(lotId)) {
        res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi được cấp." });
        return;
      }
      logs = logs.filter((log) => "lotId" in log && log.lotId === lotId);
    }
    if (module) logs = logs.filter(l => l.module === module);
    if (level) logs = logs.filter(l => l.level === level);
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch system logs" });
  }
});

router.post("/", async (req, res) => {
  try {
    const { userId, action, module, entityType, entityId, details, ipAddress, level } = req.body;
    const [log] = await db.insert(systemLogsTable).values({
      userId, action, module, entityType, entityId, details, ipAddress, level: level || "info"
    }).returning();
    res.status(201).json(log);
  } catch (err) {
    res.status(500).json({ error: "Failed to create log" });
  }
});

router.get("/alerts/stream", (req, res) => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Only Super Admin can subscribe to global alerts." });
    return;
  }

  res.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();

  let closed = false;
  const sendEvent = (event: string, data: unknown) => {
    if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const unsubscribe = subscribeAlertChanges((event) => sendEvent(event, {}));
  sendEvent("connected", {});
  const heartbeatTimer = setInterval(() => {
    if (!closed) res.write(": keep-alive\n\n");
  }, 20_000);
  res.on("close", () => {
    closed = true;
    unsubscribe();
    clearInterval(heartbeatTimer);
  });
});

router.get("/alerts/types", async (req, res) => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Only Super Admin can access global alert types." });
    return;
  }
  try {
    const rows = await db.selectDistinct({ alertType: alertsTable.alertType })
      .from(alertsTable)
      .where(sql`${alertsTable.alertType} IS NOT NULL AND btrim(${alertsTable.alertType}) <> ''`);
    res.json(rows.map(({ alertType }) => alertType).sort());
  } catch (err) {
    req.log?.error({ err }, "failed to fetch alert types");
    res.status(500).json({ error: "Failed to fetch alert types" });
  }
});

router.get("/alerts", async (req, res) => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Only Super Admin can access global alerts." });
    return;
  }
  try {
    const parsedQuery = alertListQuery.safeParse(req.query);
    if (!parsedQuery.success || (parsedQuery.data.pageSize !== undefined && parsedQuery.data.limit !== undefined)) {
      res.status(400).json({ error: "Invalid alert history filters or pagination." });
      return;
    }
    const {
      page: requestedPage, pageSize, limit, includeTotal, cursorMode, cursor,
      status, severity, alertType, operator, createdFrom, createdTo, acknowledgedFrom, acknowledgedTo,
    } = parsedQuery.data;
    const useCursor = cursorMode === "true";
    if ((cursor && !useCursor) || (useCursor && (requestedPage !== undefined || limit !== undefined))) {
      res.status(400).json({ error: "Cursor pagination cannot be combined with offset pagination." });
      return;
    }
    const decodedCursor = cursor ? decodeAlertCursor(cursor) : null;
    if (cursor && !decodedCursor) {
      res.status(400).json({ error: "Invalid alert history cursor." });
      return;
    }
    const page = requestedPage ?? 1;
    const createdFromDate = createdFrom ? parseVietnamDate(createdFrom) : undefined;
    const createdToDate = createdTo ? parseVietnamDate(createdTo) : undefined;
    const acknowledgedFromDate = acknowledgedFrom ? parseVietnamDate(acknowledgedFrom) : undefined;
    const acknowledgedToDate = acknowledgedTo ? parseVietnamDate(acknowledgedTo) : undefined;
    if ((createdFrom && !createdFromDate) || (createdTo && !createdToDate)
      || (createdFromDate && createdToDate && createdFromDate > createdToDate)
      || (acknowledgedFrom && !acknowledgedFromDate) || (acknowledgedTo && !acknowledgedToDate)
      || (acknowledgedFromDate && acknowledgedToDate && acknowledgedFromDate > acknowledgedToDate)) {
      res.status(400).json({ error: "Invalid alert date range." });
      return;
    }
    const conditions: SQL[] = [];
    const sharedConditions: SQL[] = [];
    let selectedStatusCondition: SQL | undefined;
    let selectedSeverityCondition: SQL | undefined;
    const addSharedCondition = (condition: SQL) => {
      conditions.push(condition);
      sharedConditions.push(condition);
    };
    if (status !== "all") {
      selectedStatusCondition = eq(alertsTable.status, status);
      conditions.push(selectedStatusCondition);
    }
    if (severity) {
      selectedSeverityCondition = eq(alertsTable.severity, severity);
      conditions.push(selectedSeverityCondition);
    }
    if (alertType) addSharedCondition(eq(alertsTable.alertType, alertType));
    if (operator) {
      const escapedOperator = operator.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
      addSharedCondition(ilike(usersTable.name, `%${escapedOperator}%`));
    }
    if (createdFromDate) addSharedCondition(gte(alertsTable.createdAt, createdFromDate));
    if (createdToDate) addSharedCondition(lt(alertsTable.createdAt, new Date(createdToDate.getTime() + 86_400_000)));
    if (acknowledgedFromDate || acknowledgedToDate) addSharedCondition(isNotNull(alertsTable.acknowledgedAt));
    if (acknowledgedFromDate) addSharedCondition(gte(alertsTable.acknowledgedAt, acknowledgedFromDate));
    if (acknowledgedToDate) addSharedCondition(lt(alertsTable.acknowledgedAt, new Date(acknowledgedToDate.getTime() + 86_400_000)));
    const effectivePageSize = pageSize ?? limit ?? 100;
    const cursorCondition = decodedCursor
      ? sql`(${alertsTable.createdAt}, ${alertsTable.id}) < (${decodedCursor.createdAt}::timestamp, ${decodedCursor.id})`
      : undefined;
    const pageConditions = cursorCondition
      ? and(...conditions, cursorCondition)
      : conditions.length ? and(...conditions) : undefined;
    const alertsQuery = db.select({
      alert: alertsTable,
      acknowledgedByName: usersTable.name,
      cursorCreatedAt: sql<string>`to_char(${alertsTable.createdAt}, 'YYYY-MM-DD HH24:MI:SS.US')`,
    }).from(alertsTable)
      .leftJoin(usersTable, eq(alertsTable.acknowledgedBy, usersTable.id))
      .where(pageConditions)
      .orderBy(desc(alertsTable.createdAt), desc(alertsTable.id))
      .limit(effectivePageSize + (useCursor ? 1 : 0))
      .offset(useCursor ? 0 : (page - 1) * effectivePageSize);
    const alerts = await alertsQuery;
    const hasMore = useCursor && alerts.length > effectivePageSize;
    const pageRows = useCursor ? alerts.slice(0, effectivePageSize) : alerts;
    const nextCursor = hasMore && pageRows.length
      ? encodeAlertCursor(pageRows[pageRows.length - 1].cursorCreatedAt, pageRows[pageRows.length - 1].alert.id)
      : null;
    if (includeTotal) {
      const statusFilter = selectedStatusCondition ?? sql`TRUE`;
      const severityFilter = selectedSeverityCondition ?? sql`TRUE`;
      const summaryRows = await db.select({
        grouping: sql<number>`GROUPING(${alertsTable.severity}, ${alertsTable.status})`.mapWith(Number),
        severity: alertsTable.severity,
        status: alertsTable.status,
        total: sql<number>`
          count(${alertsTable.id}) FILTER (WHERE ${statusFilter} AND ${severityFilter})
        `.mapWith(Number),
        severityTotal: sql<number>`
          count(${alertsTable.id}) FILTER (WHERE ${statusFilter})
        `.mapWith(Number),
        statusTotal: sql<number>`
          count(${alertsTable.id}) FILTER (WHERE ${severityFilter})
        `.mapWith(Number),
      }).from(alertsTable)
        .leftJoin(usersTable, eq(alertsTable.acknowledgedBy, usersTable.id))
        .where(sharedConditions.length ? and(...sharedConditions) : undefined)
        .groupBy(sql`GROUPING SETS ((${alertsTable.severity}), (${alertsTable.status}), ())`);
      const severityTotals = { low: 0, medium: 0, high: 0, critical: 0 };
      const statusTotals = { open: 0, acknowledged: 0, resolved: 0 };
      let total = 0;
      for (const row of summaryRows) {
        if (row.grouping === 3) {
          total = row.total;
        } else if (row.grouping === 1 && row.severity) {
          severityTotals[row.severity] = row.severityTotal;
        } else if (row.grouping === 2 && row.status) {
          statusTotals[row.status] = row.statusTotal;
        }
      }
      const response: Record<string, unknown> = {
        items: pageRows.map(({ alert, acknowledgedByName }) => serializeAlert(alert, acknowledgedByName)),
        total,
        severityTotals,
        statusTotals,
      };
      if (useCursor) Object.assign(response, { hasMore, nextCursor });
      res.json(response);
      return;
    }
    if (useCursor) {
      res.json({
        items: pageRows.map(({ alert, acknowledgedByName }) => serializeAlert(alert, acknowledgedByName)),
        hasMore,
        nextCursor,
      });
      return;
    }
    res.json(pageRows.map(({ alert, acknowledgedByName }) => serializeAlert(alert, acknowledgedByName)));
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch alerts" });
  }
});

router.post("/alerts", async (req, res) => {
  try {
    const { lotId, deviceId, cameraId, partnerId, alertType, severity, message, details } = req.body;
    const [alert] = await db.insert(alertsTable).values({
      lotId: lotId ? parseInt(lotId) : null,
      deviceId: deviceId ? parseInt(deviceId) : null,
      cameraId: cameraId ? parseInt(cameraId) : null,
      partnerId: partnerId ? parseInt(partnerId) : null,
      alertType, severity: severity || "medium", message, details, status: "open"
    }).returning();
    res.status(201).json(alert);
  } catch (err) {
    res.status(500).json({ error: "Failed to create alert" });
  }
});

router.patch("/alerts/:id/status", async (req, res) => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Only Super Admin can manage global alerts." });
    return;
  }
  const id = Number(req.params.id);
  const parsed = alertStatusUpdate.safeParse(req.body);
  if (!Number.isInteger(id) || id < 1 || !parsed.success) {
    res.status(400).json({ error: "Invalid alert status update." });
    return;
  }
  try {
    const { status } = parsed.data;
    const updates: Partial<typeof alertsTable.$inferInsert> = { status };
    if (status === "acknowledged") {
      updates.acknowledgedBy = req.auth?.userId ?? null;
      updates.acknowledgedAt = new Date();
    }
    if (status === "resolved") updates.resolvedAt = new Date();
    const [alert] = await db.update(alertsTable).set(updates)
      .where(eq(alertsTable.id, id)).returning();
    if (!alert) {
      res.status(404).json({ error: "Alert not found" });
      return;
    }
    const [acknowledger] = alert.acknowledgedBy == null
      ? []
      : await db.select({ name: usersTable.name }).from(usersTable)
        .where(eq(usersTable.id, alert.acknowledgedBy)).limit(1);
    res.json(serializeAlert(alert, acknowledger?.name ?? null));
  } catch (err) {
    req.log.error({ err }, "update alert status failed");
    res.status(500).json({ error: "Failed to update alert" });
  }
});

router.get("/device-logs", async (req, res) => {
  try {
    const { deviceId, limit } = req.query;
    let logs = await db.select().from(deviceLogsTable).orderBy(desc(deviceLogsTable.createdAt)).limit(parseInt(limit as string) || 50);
    if (deviceId) logs = logs.filter(l => l.deviceId === parseInt(deviceId as string));
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch device logs" });
  }
});

router.get("/notifications", async (req, res) => {
  try {
    const { userId } = req.query;
    let notifs = await db.select().from(notificationsTable).orderBy(desc(notificationsTable.createdAt)).limit(50);
    if (userId) notifs = notifs.filter(n => n.userId === parseInt(userId as string));
    res.json(notifs);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch notifications" });
  }
});

export default router;
