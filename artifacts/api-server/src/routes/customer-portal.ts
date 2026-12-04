import { Router } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  apiAuditLogsTable, customerAccountLinksTable, customerBusinessVehiclesTable, customersTable, db,
  organizationsTable, paymentOrdersTable, ticketsTable, transactionsTable, userLocalInstallationsTable, usersTable, vehiclesTable,
} from "@workspace/db";

const router = Router();
const plate = z.string().trim().min(5).max(16).regex(/^[A-Za-z0-9.-]+$/);
const vehicleBody = z.object({
  plateNumber: plate,
  vehicleType: z.enum(["motorbike", "car", "truck", "bus", "bicycle"]).default("car"),
  brand: z.string().trim().max(80).optional(),
  model: z.string().trim().max(80).optional(),
  color: z.string().trim().max(40).optional(),
});
const assignmentBody = vehicleBody.extend({
  employeeName: z.string().trim().min(2).max(120),
  employeeCode: z.string().trim().max(60).optional(),
  employeeEmail: z.string().trim().email().max(254).optional(),
});

async function linkedScope(userId: number) {
  const [link] = await db.select().from(customerAccountLinksTable)
    .where(eq(customerAccountLinksTable.userId, userId)).limit(1);
  if (link?.customerId) {
    const [customer] = await db.select({ id: customersTable.id }).from(customersTable).where(and(
      eq(customersTable.id, link.customerId), eq(customersTable.customerKind, "identified"),
    )).limit(1);
    if (!customer) return undefined;
  }
  if (link?.organizationId) {
    const [organization] = await db.select({ id: organizationsTable.id }).from(organizationsTable).where(and(
      eq(organizationsTable.id, link.organizationId), eq(organizationsTable.status, "active"),
    )).limit(1);
    if (!organization) return undefined;
  }
  return link;
}

router.get("/admin/links", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Super Admin access required." }); return; }
  const [links, customers, organizations, users] = await Promise.all([
    db.select().from(customerAccountLinksTable),
    db.select({ id: customersTable.id, name: customersTable.name, email: customersTable.email, customerKind: customersTable.customerKind }).from(customersTable),
    db.select({ id: organizationsTable.id, organizationName: organizationsTable.organizationName, organizationType: organizationsTable.organizationType }).from(organizationsTable),
    db.select({ id: usersTable.id, name: usersTable.name, email: usersTable.email, role: usersTable.role, status: usersTable.status }).from(usersTable),
  ]);
  res.json({
    links: links.map((link) => ({
      ...link,
      user: users.find((user) => user.id === link.userId) ?? null,
      customer: link.customerId ? customers.find((customer) => customer.id === link.customerId) ?? null : null,
      organization: link.organizationId ? organizations.find((org) => org.id === link.organizationId) ?? null : null,
    })),
    availableUsers: users.filter((user) => user.status === "active" && ["staff", "individual_customer", "business_customer_admin"].includes(user.role)),
    customers: customers.filter((customer) => customer.customerKind === "identified"),
    organizations,
  });
});

router.post("/admin/links", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Super Admin access required." }); return; }
  const parsed = z.object({
    userId: z.number().int().positive(),
    scope: z.discriminatedUnion("type", [
      z.object({ type: z.literal("individual"), customerId: z.number().int().positive() }),
      z.object({ type: z.literal("business"), organizationId: z.number().int().positive() }),
    ]),
  }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Choose an account and exactly one customer or business record." }); return; }

  try {
    const { userId, scope } = parsed.data;
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!user || user.status !== "active" || !["staff", "individual_customer", "business_customer_admin"].includes(user.role)) {
      res.status(409).json({ error: "Only active customer or staff accounts can be linked." }); return;
    }
    if (scope.type === "individual") {
      const [customer] = await db.select({ id: customersTable.id }).from(customersTable)
        .where(and(eq(customersTable.id, scope.customerId), eq(customersTable.customerKind, "identified"))).limit(1);
      if (!customer) { res.status(404).json({ error: "Identified customer record not found." }); return; }
    } else {
      const [organization] = await db.select({ id: organizationsTable.id }).from(organizationsTable)
        .where(and(eq(organizationsTable.id, scope.organizationId), eq(organizationsTable.status, "active"))).limit(1);
      if (!organization) { res.status(404).json({ error: "Business organization not found." }); return; }
    }
    await db.transaction(async (tx) => {
      await tx.insert(customerAccountLinksTable).values({
        userId,
        customerId: scope.type === "individual" ? scope.customerId : null,
        organizationId: scope.type === "business" ? scope.organizationId : null,
        createdBy: req.auth!.userId,
      }).onConflictDoUpdate({
        target: customerAccountLinksTable.userId,
        set: {
          customerId: scope.type === "individual" ? scope.customerId : null,
          organizationId: scope.type === "business" ? scope.organizationId : null,
          createdBy: req.auth!.userId,
          createdAt: new Date(),
        },
      });
      await tx.update(usersTable).set({
        role: scope.type === "individual" ? "individual_customer" : "business_customer_admin",
        partnerId: null, parkingLotId: null, assignedProvinces: [], assignedLanes: [],
      }).where(eq(usersTable.id, userId));
      await tx.delete(userLocalInstallationsTable).where(eq(userLocalInstallationsTable.userId, userId));
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId, action: "CUSTOMER_ACCOUNT_LINKED",
        resource: "customer-portal", resourceId: String(userId),
        outcome: scope.type, ipAddress: req.ip ?? null,
      });
    });
    res.status(201).json({ linked: true });
  } catch (error) {
    req.log.error({ error }, "customer account link failed");
    res.status(409).json({ error: "The account or customer record is already linked." });
  }
});

router.delete("/admin/links/:userId", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Super Admin access required." }); return; }
  const userId = Number(req.params.userId);
  if (!Number.isSafeInteger(userId) || userId < 1) { res.status(400).json({ error: "Invalid account ID." }); return; }
  await db.transaction(async (tx) => {
    await tx.delete(customerAccountLinksTable).where(eq(customerAccountLinksTable.userId, userId));
    await tx.update(usersTable).set({ status: "inactive" })
      .where(and(eq(usersTable.id, userId), inArray(usersTable.role, ["individual_customer", "business_customer_admin"])));
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: req.auth!.userId, action: "CUSTOMER_ACCOUNT_UNLINKED",
      resource: "customer-portal", resourceId: String(userId),
      outcome: "account_deactivated", ipAddress: req.ip ?? null,
    });
  });
  res.json({ unlinked: true });
});

router.get("/me", async (req, res): Promise<void> => {
  const link = await linkedScope(req.auth!.userId);
  if (!link) { res.status(403).json({ error: "This customer account is not linked to a verified profile." }); return; }
  if (req.auth!.role === "individual_customer" && link.customerId) {
    const [customer] = await db.select({ id: customersTable.id, name: customersTable.name, email: customersTable.email, phone: customersTable.phone })
      .from(customersTable).where(eq(customersTable.id, link.customerId)).limit(1);
    res.json({ type: "individual", profile: customer ?? null });
    return;
  }
  if (req.auth!.role === "business_customer_admin" && link.organizationId) {
    const [organization] = await db.select({
      id: organizationsTable.id, name: organizationsTable.organizationName,
      taxCode: organizationsTable.taxCode, email: organizationsTable.contactEmail,
    }).from(organizationsTable).where(eq(organizationsTable.id, link.organizationId)).limit(1);
    res.json({ type: "business", profile: organization ?? null });
    return;
  }
  res.status(403).json({ error: "Customer account role and linked profile do not match." });
});

router.get("/vehicles", async (req, res): Promise<void> => {
  const link = await linkedScope(req.auth!.userId);
  if (!link) { res.status(403).json({ error: "Customer profile link required." }); return; }
  if (req.auth!.role === "individual_customer" && link.customerId) {
    const rows = await db.select({
      id: vehiclesTable.id, plateNumber: vehiclesTable.plateNumber, vehicleType: vehiclesTable.vehicleType,
      brand: vehiclesTable.brand, model: vehiclesTable.model, color: vehiclesTable.color,
      createdAt: vehiclesTable.createdAt,
    }).from(vehiclesTable).where(eq(vehiclesTable.customerId, link.customerId)).orderBy(desc(vehiclesTable.createdAt));
    res.json({ vehicles: rows });
    return;
  }
  if (req.auth!.role === "business_customer_admin" && link.organizationId) {
    const rows = await db.select({
      id: customerBusinessVehiclesTable.id, vehicleId: vehiclesTable.id,
      plateNumber: vehiclesTable.plateNumber, vehicleType: vehiclesTable.vehicleType,
      brand: vehiclesTable.brand, model: vehiclesTable.model, color: vehiclesTable.color,
      employeeName: customerBusinessVehiclesTable.employeeName,
      employeeCode: customerBusinessVehiclesTable.employeeCode,
      employeeEmail: customerBusinessVehiclesTable.employeeEmail,
    }).from(customerBusinessVehiclesTable)
      .innerJoin(vehiclesTable, eq(vehiclesTable.id, customerBusinessVehiclesTable.vehicleId))
      .where(eq(customerBusinessVehiclesTable.organizationId, link.organizationId))
      .orderBy(desc(customerBusinessVehiclesTable.createdAt));
    res.json({ vehicles: rows });
    return;
  }
  res.status(403).json({ error: "Customer profile link required." });
});

router.post("/vehicles", async (req, res): Promise<void> => {
  if (req.auth!.role !== "individual_customer") { res.status(403).json({ error: "Only individual customers can add personal vehicles." }); return; }
  const link = await linkedScope(req.auth!.userId);
  if (!link?.customerId) { res.status(403).json({ error: "Customer profile link required." }); return; }
  const parsed = vehicleBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Check the plate number and vehicle details." }); return; }
  try {
    const [vehicle] = await db.insert(vehiclesTable).values({
      ...parsed.data, customerId: link.customerId, isBlacklisted: false, isWhitelisted: false,
    }).returning({ id: vehiclesTable.id, plateNumber: vehiclesTable.plateNumber });
    res.status(201).json({ vehicle });
  } catch {
    res.status(409).json({ error: "This plate is already registered. Contact the parking site to verify ownership." });
  }
});

router.patch("/vehicles/:id", async (req, res): Promise<void> => {
  if (req.auth!.role !== "individual_customer") { res.status(403).json({ error: "Only individual customers can edit personal vehicles." }); return; }
  const link = await linkedScope(req.auth!.userId);
  const vehicleId = Number(req.params.id);
  const parsed = vehicleBody.partial().safeParse(req.body);
  if (!link?.customerId || !Number.isSafeInteger(vehicleId) || vehicleId < 1 || !parsed.success || !Object.keys(parsed.data).length) {
    res.status(400).json({ error: "Check the vehicle and updated details." }); return;
  }
  const [updated] = await db.update(vehiclesTable).set({ ...parsed.data, updatedAt: new Date() })
    .where(and(eq(vehiclesTable.id, vehicleId), eq(vehiclesTable.customerId, link.customerId)))
    .returning({ id: vehiclesTable.id, plateNumber: vehiclesTable.plateNumber });
  if (!updated) { res.status(404).json({ error: "Vehicle not found in this customer profile." }); return; }
  res.json({ vehicle: updated });
});

router.delete("/vehicles/:id", async (req, res): Promise<void> => {
  if (req.auth!.role !== "individual_customer") { res.status(403).json({ error: "Only individual customers can remove personal vehicles." }); return; }
  const link = await linkedScope(req.auth!.userId);
  const vehicleId = Number(req.params.id);
  if (!link?.customerId || !Number.isSafeInteger(vehicleId) || vehicleId < 1) { res.status(400).json({ error: "Invalid vehicle." }); return; }
  const [removed] = await db.update(vehiclesTable).set({ customerId: null, updatedAt: new Date() })
    .where(and(eq(vehiclesTable.id, vehicleId), eq(vehiclesTable.customerId, link.customerId)))
    .returning({ id: vehiclesTable.id });
  if (!removed) { res.status(404).json({ error: "Vehicle not found in this customer profile." }); return; }
  res.json({ removed: true });
});

router.post("/business/vehicles", async (req, res): Promise<void> => {
  if (req.auth!.role !== "business_customer_admin") { res.status(403).json({ error: "Business administrator access required." }); return; }
  const link = await linkedScope(req.auth!.userId);
  const parsed = assignmentBody.safeParse(req.body);
  if (!link?.organizationId || !parsed.success) { res.status(400).json({ error: "Provide a valid vehicle and employee assignment." }); return; }
  try {
    const assignment = await db.transaction(async (tx) => {
      const [vehicle] = await tx.insert(vehiclesTable).values({
        plateNumber: parsed.data.plateNumber, vehicleType: parsed.data.vehicleType,
        brand: parsed.data.brand, model: parsed.data.model, color: parsed.data.color,
        isBlacklisted: false, isWhitelisted: false,
      }).returning({ id: vehiclesTable.id });
      const [created] = await tx.insert(customerBusinessVehiclesTable).values({
        organizationId: link.organizationId!, vehicleId: vehicle.id,
        employeeName: parsed.data.employeeName, employeeCode: parsed.data.employeeCode ?? null,
        employeeEmail: parsed.data.employeeEmail ?? null,
      }).returning();
      return created;
    });
    res.status(201).json({ assignment });
  } catch {
    res.status(409).json({ error: "This plate is already registered or assigned. Contact support to verify ownership." });
  }
});

router.patch("/business/vehicles/:id", async (req, res): Promise<void> => {
  if (req.auth!.role !== "business_customer_admin") { res.status(403).json({ error: "Business administrator access required." }); return; }
  const link = await linkedScope(req.auth!.userId);
  const assignmentId = Number(req.params.id);
  const parsed = assignmentBody.partial().safeParse(req.body);
  if (!link?.organizationId || !Number.isSafeInteger(assignmentId) || !parsed.success || !Object.keys(parsed.data).length) {
    res.status(400).json({ error: "Check the employee assignment." }); return;
  }
  const [assignment] = await db.select().from(customerBusinessVehiclesTable).where(and(
    eq(customerBusinessVehiclesTable.id, assignmentId),
    eq(customerBusinessVehiclesTable.organizationId, link.organizationId),
  )).limit(1);
  if (!assignment) { res.status(404).json({ error: "Assignment not found in this business." }); return; }
  const { employeeName, employeeCode, employeeEmail, ...vehicleData } = parsed.data;
  if (Object.keys(vehicleData).length) await db.update(vehiclesTable)
    .set({ ...vehicleData, updatedAt: new Date() }).where(eq(vehiclesTable.id, assignment.vehicleId));
  const [updated] = await db.update(customerBusinessVehiclesTable)
    .set({ employeeName, employeeCode, employeeEmail })
    .where(eq(customerBusinessVehiclesTable.id, assignmentId)).returning();
  res.json({ assignment: updated });
});

router.delete("/business/vehicles/:id", async (req, res): Promise<void> => {
  if (req.auth!.role !== "business_customer_admin") { res.status(403).json({ error: "Business administrator access required." }); return; }
  const link = await linkedScope(req.auth!.userId);
  const assignmentId = Number(req.params.id);
  if (!link?.organizationId || !Number.isSafeInteger(assignmentId)) { res.status(400).json({ error: "Invalid assignment." }); return; }
  const [removed] = await db.delete(customerBusinessVehiclesTable).where(and(
    eq(customerBusinessVehiclesTable.id, assignmentId),
    eq(customerBusinessVehiclesTable.organizationId, link.organizationId),
  )).returning({ id: customerBusinessVehiclesTable.id });
  if (!removed) { res.status(404).json({ error: "Assignment not found in this business." }); return; }
  res.json({ removed: true });
});

router.get("/history", async (req, res): Promise<void> => {
  const link = await linkedScope(req.auth!.userId);
  if (!link?.customerId || req.auth!.role !== "individual_customer") { res.status(403).json({ error: "Individual customer profile required." }); return; }
  const tickets = await db.select({
    id: ticketsTable.id, ticketNumber: ticketsTable.ticketNumber, plateNumber: ticketsTable.plateNumber,
    ticketType: ticketsTable.ticketType, entryTime: ticketsTable.entryTime, exitTime: ticketsTable.exitTime,
    feeAmount: ticketsTable.feeAmount, paymentStatus: ticketsTable.paymentStatus, status: ticketsTable.status,
    lotId: ticketsTable.lotId, sessionId: ticketsTable.sessionId,
  }).from(ticketsTable).where(eq(ticketsTable.customerId, link.customerId)).orderBy(desc(ticketsTable.entryTime)).limit(500);
  res.json({ history: tickets });
});

router.get("/passes", async (req, res): Promise<void> => {
  const link = await linkedScope(req.auth!.userId);
  if (!link?.customerId || req.auth!.role !== "individual_customer") { res.status(403).json({ error: "Individual customer profile required." }); return; }
  const passes = await db.select({
    id: ticketsTable.id, ticketNumber: ticketsTable.ticketNumber, plateNumber: ticketsTable.plateNumber,
    startsAt: ticketsTable.startsAt, expiresAt: ticketsTable.expiresAt, monthlyFee: ticketsTable.monthlyFee,
    membershipStatus: ticketsTable.membershipStatus, status: ticketsTable.status,
  }).from(ticketsTable).where(and(eq(ticketsTable.customerId, link.customerId), eq(ticketsTable.ticketType, "monthly")))
    .orderBy(desc(ticketsTable.createdAt)).limit(200);
  res.json({ passes });
});

router.get("/payments", async (req, res): Promise<void> => {
  const link = await linkedScope(req.auth!.userId);
  if (!link?.customerId || req.auth!.role !== "individual_customer") { res.status(403).json({ error: "Individual customer profile required." }); return; }
  const customerTickets = await db.select({ sessionId: ticketsTable.sessionId })
    .from(ticketsTable).where(eq(ticketsTable.customerId, link.customerId));
  const sessionIds = [...new Set(customerTickets.map((ticket) => ticket.sessionId).filter((id): id is number => id !== null))];
  if (!sessionIds.length) { res.json({ payments: [] }); return; }
  const payments = await db.select({
    id: transactionsTable.id, sessionId: transactionsTable.sessionId, amount: transactionsTable.amount,
    paymentMethod: transactionsTable.paymentMethod, status: transactionsTable.status,
    createdAt: transactionsTable.createdAt, refundedAt: transactionsTable.refundedAt,
    providerPaymentId: transactionsTable.providerPaymentId,
    orderReference: paymentOrdersTable.orderReference, currency: paymentOrdersTable.currency,
  }).from(transactionsTable)
    .leftJoin(paymentOrdersTable, eq(paymentOrdersTable.id, transactionsTable.paymentOrderId))
    .where(inArray(transactionsTable.sessionId, sessionIds))
    .orderBy(desc(transactionsTable.createdAt)).limit(500);
  res.json({ payments });
});

export default router;
