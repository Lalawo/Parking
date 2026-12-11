import { Router } from "express";
import {
  db, vehiclesTable, vehicleBlacklistTable, lprLogsTable, vehicleCardSensitiveAccessTable,
  apiAuditLogsTable, parkingSessionsTable, customersTable, ticketsTable,
} from "@workspace/db";
import { and, eq, desc, ilike, inArray, isNull, sql } from "drizzle-orm";

const router = Router();

router.get("/", async (req, res) => {
  try {
    const { blacklisted, search } = req.query;
    const [permissions] = req.auth?.role === "super_admin"
      ? await db.select({ ownerData: vehicleCardSensitiveAccessTable.ownerDataEnabled })
        .from(vehicleCardSensitiveAccessTable).where(eq(vehicleCardSensitiveAccessTable.userId, req.auth.userId)).limit(1)
      : [];
    const canViewOwnerData = req.auth?.role !== "super_admin" || permissions?.ownerData === true;
    let vehicles = await db.select().from(vehiclesTable).orderBy(desc(vehiclesTable.createdAt));
    if (blacklisted === "true") vehicles = vehicles.filter(v => v.isBlacklisted);
    if (search) {
      const q = (search as string).toLowerCase();
      vehicles = vehicles.filter(v => v.plateNumber.toLowerCase().includes(q)
        || canViewOwnerData && (v.ownerName || "").toLowerCase().includes(q));
    }
    if (req.auth?.role === "super_admin" && canViewOwnerData && vehicles.length) {
      await db.insert(apiAuditLogsTable).values(vehicles.map((vehicle) => ({
        actorUserId: req.auth!.userId,
        action: "vehicle.owner_data_viewed",
        resource: "vehicle",
        resourceId: String(vehicle.id),
        outcome: JSON.stringify({ plateNumber: vehicle.plateNumber }),
        ipAddress: req.ip ?? null,
      })));
    }
    res.json(vehicles.map(({ ownerName, ownerPhone, ownerEmail, ...vehicle }) => (
      canViewOwnerData ? { ...vehicle, ownerName, ownerPhone, ownerEmail } : vehicle
    )));
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch vehicles" });
  }
});

router.get("/customer-ledger", async (req, res): Promise<void> => {
  if (req.auth?.role !== "lot_admin" || !req.auth.parkingLotId) {
    res.status(403).json({ error: "Chỉ quản trị viên bãi được xem hồ sơ liên kết." });
    return;
  }
  try {
    const lotId = req.auth.parkingLotId;
    const [sessions, tickets] = await Promise.all([
      db.select().from(parkingSessionsTable)
        .where(eq(parkingSessionsTable.lotId, lotId))
        .orderBy(desc(parkingSessionsTable.entryTime)).limit(500),
      db.select().from(ticketsTable)
        .where(eq(ticketsTable.lotId, lotId))
        .orderBy(desc(ticketsTable.createdAt)).limit(500),
    ]);
    const plates = [...new Set([...sessions.map((row) => row.plateNumber), ...tickets.map((row) => row.plateNumber)])];
    const vehicles = plates.length
      ? await db.select().from(vehiclesTable).where(inArray(vehiclesTable.plateNumber, plates))
      : [];
    const customerIds = [...new Set([
      ...vehicles.map((vehicle) => vehicle.customerId),
      ...tickets.map((ticket) => ticket.customerId),
    ].filter((id): id is number => id !== null))];
    const customers = customerIds.length
      ? await db.select({
        id: customersTable.id, customerKind: customersTable.customerKind,
        name: customersTable.name, phone: customersTable.phone, email: customersTable.email,
      }).from(customersTable).where(inArray(customersTable.id, customerIds))
      : [];
    const vehicleByPlate = new Map(vehicles.map((vehicle) => [vehicle.plateNumber, vehicle]));
    const vehiclesByCustomer = new Map<number, number[]>();
    for (const vehicle of vehicles) {
      if (vehicle.customerId !== null) {
        vehiclesByCustomer.set(vehicle.customerId, [...(vehiclesByCustomer.get(vehicle.customerId) ?? []), vehicle.id]);
      }
    }
    const ticketsByCustomer = new Map<number, number[]>();
    for (const ticket of tickets) {
      if (ticket.customerId !== null) {
        ticketsByCustomer.set(ticket.customerId, [...(ticketsByCustomer.get(ticket.customerId) ?? []), ticket.id]);
      }
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      lotId,
      customers: customers.map((customer) => ({
        ...customer,
        vehicleIds: vehiclesByCustomer.get(customer.id) ?? [],
        ticketIds: ticketsByCustomer.get(customer.id) ?? [],
      })),
      vehicles: vehicles.map((vehicle) => ({
        id: vehicle.id, customerId: vehicle.customerId, plateNumber: vehicle.plateNumber,
        vehicleType: vehicle.vehicleType, brand: vehicle.brand, model: vehicle.model,
        color: vehicle.color, isBlacklisted: vehicle.isBlacklisted,
        legacyOwnerName: vehicle.ownerName, legacyOwnerPhone: vehicle.ownerPhone,
      })),
      sessions: sessions.map((session) => {
        const vehicle = vehicleByPlate.get(session.plateNumber);
        return {
          id: session.id, lotId: session.lotId, plateNumber: session.plateNumber,
          vehicleType: session.vehicleType, status: session.status, entryTime: session.entryTime,
          exitTime: session.exitTime, fee: session.fee === null ? null : Number(session.fee), paymentMethod: session.paymentMethod,
          duration: session.duration, zone: session.zone,
          vehicleId: vehicle?.id ?? null, customerId: vehicle?.customerId ?? null,
        };
      }),
      linkPolicy: "Lượt được liên kết với hồ sơ xe theo biển số chính xác; khách không có customerId vẫn là chưa định danh.",
    });
  } catch (err) {
    req.log.error({ err, lotId: req.auth.parkingLotId }, "Failed to load site admin customer ledger");
    res.status(500).json({ error: "Không thể tải hồ sơ khách, xe và lượt gửi." });
  }
});

router.get("/staff-lookup", async (req, res): Promise<void> => {
  const auth = req.auth;
  const lotId = auth?.parkingLotId;
  if (auth?.role !== "staff" || !lotId || !auth.allowedLotIds.includes(lotId)) {
    res.status(403).json({ error: "Chỉ nhân viên được gán bãi mới tra cứu xe tại bãi đó." });
    return;
  }
  const q = String(req.query.q ?? "").trim().toLocaleUpperCase("vi");
  if (q.length < 3 || q.length > 20) {
    res.status(400).json({ error: "Nhập ít nhất 3 ký tự biển số để tra cứu." });
    return;
  }
  try {
    const pattern = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    const [sessions, tickets] = await Promise.all([
      db.select().from(parkingSessionsTable).where(and(
        eq(parkingSessionsTable.lotId, lotId), ilike(parkingSessionsTable.plateNumber, pattern),
      )).orderBy(desc(parkingSessionsTable.entryTime)).limit(50),
      db.select().from(ticketsTable).where(and(
        eq(ticketsTable.lotId, lotId), ilike(ticketsTable.plateNumber, pattern),
      )).orderBy(desc(ticketsTable.createdAt)).limit(50),
    ]);
    const plates = [...new Set([...sessions.map((row) => row.plateNumber), ...tickets.map((row) => row.plateNumber)])];
    const vehicles = plates.length ? await db.select().from(vehiclesTable).where(inArray(vehiclesTable.plateNumber, plates)) : [];
    const customerIds = [...new Set(vehicles.map((vehicle) => vehicle.customerId).filter((id): id is number => id !== null))];
    const customers = customerIds.length ? await db.select({
      id: customersTable.id, customerKind: customersTable.customerKind, name: customersTable.name,
    }).from(customersTable).where(inArray(customersTable.id, customerIds)) : [];
    const vehicleByPlate = new Map(vehicles.map((vehicle) => [vehicle.plateNumber, vehicle]));
    const customerById = new Map(customers.map((customer) => [customer.id, customer]));
    const items = plates.map((plateNumber) => {
      const vehicle = vehicleByPlate.get(plateNumber);
      const customer = vehicle?.customerId ? customerById.get(vehicle.customerId) : undefined;
      return {
        plateNumber,
        vehicle: vehicle ? {
          id: vehicle.id, vehicleType: vehicle.vehicleType, brand: vehicle.brand, model: vehicle.model,
          color: vehicle.color, isBlacklisted: vehicle.isBlacklisted,
        } : null,
        customer: customer ? { id: customer.id, kind: customer.customerKind, name: customer.name } : null,
        sessions: sessions.filter((session) => session.plateNumber === plateNumber).slice(0, 10).map((session) => ({
          id: session.id, status: session.status, entryTime: session.entryTime, exitTime: session.exitTime,
          fee: session.fee === null ? null : Number(session.fee), paymentMethod: session.paymentMethod, zone: session.zone,
        })),
        passes: tickets.filter((ticket) => ticket.plateNumber === plateNumber).slice(0, 10).map((ticket) => ({
          id: ticket.id, ticketNumber: ticket.ticketNumber, type: ticket.ticketType, status: ticket.status,
          startsAt: ticket.startsAt, expiresAt: ticket.expiresAt, paymentStatus: ticket.paymentStatus,
        })),
      };
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ lotId, query: q, items });
  } catch (err) {
    req.log.error({ err, lotId }, "staff vehicle lookup failed");
    res.status(500).json({ error: "Không thể tra cứu xe trong phạm vi bãi." });
  }
});

router.get("/blacklist", async (req, res) => {
  try {
    let list = await db.select().from(vehicleBlacklistTable).orderBy(desc(vehicleBlacklistTable.createdAt));
    // Site roles see network-wide entries plus entries of their own lot.
    if (req.auth?.role === "lot_admin" || req.auth?.role === "staff") list = list.filter((entry) => entry.lotId === null || entry.lotId === req.auth?.parkingLotId);
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch blacklist" });
  }
});

router.get("/lpr-logs", async (req, res) => {
  try {
    const { lotId, limit } = req.query;
    let logs = await db.select().from(lprLogsTable).orderBy(desc(lprLogsTable.processedAt)).limit(parseInt(limit as string) || 100);
    if (lotId) logs = logs.filter(l => l.lotId === parseInt(lotId as string));
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch LPR logs" });
  }
});

router.get("/:plateOrId", async (req, res): Promise<void> => {
  try {
    const param = req.params.plateOrId;
    const byId = !isNaN(parseInt(param));
    const vehicles = byId
      ? await db.select().from(vehiclesTable).where(eq(vehiclesTable.id, parseInt(param)))
      : await db.select().from(vehiclesTable).where(eq(vehiclesTable.plateNumber, param));
    if (!vehicles.length) {
      res.status(404).json({ error: "Vehicle not found" });
      return;
    }
    const [permissions] = req.auth?.role === "super_admin"
      ? await db.select({ ownerData: vehicleCardSensitiveAccessTable.ownerDataEnabled })
        .from(vehicleCardSensitiveAccessTable).where(eq(vehicleCardSensitiveAccessTable.userId, req.auth.userId)).limit(1)
      : [];
    const canViewOwnerData = req.auth?.role !== "super_admin" || permissions?.ownerData === true;
    if (req.auth?.role === "super_admin" && canViewOwnerData) {
      await db.insert(apiAuditLogsTable).values({
        actorUserId: req.auth.userId,
        action: "vehicle.owner_data_viewed",
        resource: "vehicle",
        resourceId: String(vehicles[0].id),
        outcome: JSON.stringify({ plateNumber: vehicles[0].plateNumber }),
        ipAddress: req.ip ?? null,
      });
    }
    if (!canViewOwnerData) {
      const { ownerName: _ownerName, ownerPhone: _ownerPhone, ownerEmail: _ownerEmail, ...vehicle } = vehicles[0];
      res.json(vehicle);
      return;
    }
    res.json(vehicles[0]);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch vehicle" });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const { plateNumber, vehicleType, ownerName, ownerPhone, ownerEmail, color, brand, model, partnerId, notes } = req.body;
    const plate = typeof plateNumber === "string" ? plateNumber.trim().toUpperCase().replace(/\s+/g, "") : "";
    if (plate.replace(/[^0-9A-Z]/g, "").length < 5) {
      res.status(400).json({ error: "Nhập biển số hợp lệ (ít nhất 5 ký tự chữ và số)." });
      return;
    }
    // "51A-123.45" and "51A12345" are the same vehicle.
    const [same] = await db.select({ plateNumber: vehiclesTable.plateNumber }).from(vehiclesTable)
      .where(sql`regexp_replace(upper(${vehiclesTable.plateNumber}), '[^0-9A-Z]', '', 'g') = ${plate.replace(/[^0-9A-Z]/g, "")}`).limit(1);
    if (same) {
      res.status(400).json({ error: `Biển số xe đã tồn tại (${same.plateNumber}).` });
      return;
    }
    const [vehicle] = await db.insert(vehiclesTable).values({
      plateNumber: plate, vehicleType: vehicleType || "car",
      ownerName, ownerPhone, ownerEmail, color, brand, model,
      partnerId: partnerId ? parseInt(partnerId) : null, notes
    }).returning();
    res.status(201).json(vehicle);
  } catch (err: any) {
    if (err.code === "23505") {
      res.status(400).json({ error: "Biển số xe đã tồn tại" });
      return;
    }
    res.status(500).json({ error: "Failed to create vehicle" });
  }
});

router.post("/blacklist", async (req, res): Promise<void> => {
  try {
    const { plateNumber, reason } = req.body;
    const siteScoped = req.auth?.role === "lot_admin";
    const lotId = siteScoped ? req.auth?.parkingLotId : req.body?.lotId;
    const partnerId = siteScoped ? req.auth?.partnerId : req.body?.partnerId;
    if (typeof plateNumber !== "string" || !plateNumber.trim() || typeof reason !== "string" || reason.trim().length < 3) {
      res.status(400).json({ error: "Cần nhập biển số và lý do (tối thiểu 3 ký tự)." });
      return;
    }
    const plate = plateNumber.trim().toUpperCase();
    const [duplicate] = await db.select({ id: vehicleBlacklistTable.id }).from(vehicleBlacklistTable)
      .where(and(eq(vehicleBlacklistTable.plateNumber, plate), lotId ? eq(vehicleBlacklistTable.lotId, Number(lotId)) : isNull(vehicleBlacklistTable.lotId))).limit(1);
    if (duplicate) { res.status(409).json({ error: `Biển số ${plate} đã có trong danh sách cảnh báo.` }); return; }
    const [entry] = await db.insert(vehicleBlacklistTable).values({
      plateNumber: plateNumber.trim().toUpperCase(), reason: reason.trim(),
      lotId: lotId ? Number(lotId) : null,
      partnerId: partnerId ? Number(partnerId) : null,
      addedBy: req.auth?.userId ?? null,
    }).returning();
    await db.update(vehiclesTable).set({ isBlacklisted: true }).where(eq(vehiclesTable.plateNumber, plateNumber.toUpperCase()));
    res.status(201).json(entry);
  } catch (err) {
    res.status(500).json({ error: "Failed to add to blacklist" });
  }
});

router.delete("/blacklist/:id", async (req, res) => {
  try {
    const [entry] = await db.select().from(vehicleBlacklistTable).where(eq(vehicleBlacklistTable.id, parseInt(req.params.id)));
    if (!entry) { res.status(404).json({ error: "Không tìm thấy bản ghi danh sách đen." }); return; }
    if (req.auth?.role === "lot_admin" && entry.lotId !== req.auth.parkingLotId) {
      res.status(403).json({ error: "Chỉ được gỡ cảnh báo do bãi của bạn tạo." }); return;
    }
    await db.delete(vehicleBlacklistTable).where(eq(vehicleBlacklistTable.id, entry.id));
    // The vehicle stays flagged while another entry (another lot, or network-wide) still lists the plate.
    const [remaining] = await db.select({ id: vehicleBlacklistTable.id }).from(vehicleBlacklistTable)
      .where(eq(vehicleBlacklistTable.plateNumber, entry.plateNumber)).limit(1);
    if (!remaining) await db.update(vehiclesTable).set({ isBlacklisted: false }).where(eq(vehiclesTable.plateNumber, entry.plateNumber));
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to remove from blacklist" });
  }
});

export default router;
