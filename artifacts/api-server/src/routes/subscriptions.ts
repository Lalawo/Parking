import { Router } from "express";
import { db, subscriptionPlansTable, subscriptionsTable, partnersTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const router = Router();

router.get("/plans", async (req, res) => {
  try {
    const plans = await db.select().from(subscriptionPlansTable).orderBy(subscriptionPlansTable.priceMonthly);
    res.json(plans.map(p => ({
      ...p, priceMonthly: parseFloat(p.priceMonthly), priceYearly: parseFloat(p.priceYearly)
    })));
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch plans" });
  }
});

router.post("/plans", async (req, res): Promise<void> => {
  try {
    const { name, code, description, priceMonthly, priceYearly, maxLots, maxDevices, maxCameras, maxUsers, features } = req.body;
    if (!name || !code) {
      res.status(400).json({ error: "name and code are required" });
      return;
    }
    const [plan] = await db.insert(subscriptionPlansTable).values({
      name, code, description, priceMonthly: String(priceMonthly), priceYearly: String(priceYearly),
      maxLots: maxLots || 1, maxDevices: maxDevices || 10, maxCameras: maxCameras || 4,
      maxUsers: maxUsers || 5, features
    }).returning();
    res.status(201).json(plan);
  } catch (err: any) {
    if (err.code === "23505") {
      res.status(400).json({ error: "Plan code đã tồn tại" });
      return;
    }
    res.status(500).json({ error: "Failed to create plan" });
  }
});

router.get("/", async (req, res): Promise<void> => {
  try {
    const { partnerId, status } = req.query;
    let subs = await db.select().from(subscriptionsTable).orderBy(subscriptionsTable.createdAt);
    if (req.auth?.role === "partner_admin") subs = subs.filter((s) => s.partnerId === req.auth?.partnerId);
    if (partnerId) subs = subs.filter(s => s.partnerId === parseInt(partnerId as string));
    if (status && status !== "all") subs = subs.filter(s => s.status === status);

    const partners = await db.select({ id: partnersTable.id, companyName: partnersTable.companyName }).from(partnersTable);
    const plans = await db.select().from(subscriptionPlansTable);
    const partnerMap = Object.fromEntries(partners.map(p => [p.id, p.companyName]));
    const planMap = Object.fromEntries(plans.map(p => [p.id, { name: p.name, code: p.code }]));

    const result = subs.map(s => ({
      ...s, amount: parseFloat(s.amount),
      partnerName: partnerMap[s.partnerId] || "N/A",
      planName: planMap[s.planId]?.name || "N/A",
      planCode: planMap[s.planId]?.code || "N/A",
    }));
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch subscriptions" });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const { partnerId, planId, billingCycle, endDate, amount, notes } = req.body;
    if (!partnerId || !planId || !endDate || !amount) {
      res.status(400).json({ error: "Required fields missing" });
      return;
    }
    const [sub] = await db.insert(subscriptionsTable).values({
      partnerId: parseInt(partnerId), planId: parseInt(planId),
      billingCycle: billingCycle || "monthly", status: "active",
      startDate: new Date(), endDate: new Date(endDate),
      amount: String(amount), notes
    }).returning();
    res.status(201).json(sub);
  } catch (err) {
    res.status(500).json({ error: "Failed to create subscription" });
  }
});

router.patch("/:id/status", async (req, res): Promise<void> => {
  try {
    const { status } = req.body;
    const [sub] = await db.update(subscriptionsTable).set({ status }).where(eq(subscriptionsTable.id, parseInt(req.params.id))).returning();
    if (!sub) {
      res.status(404).json({ error: "Subscription not found" });
      return;
    }
    res.json(sub);
  } catch (err) {
    res.status(500).json({ error: "Failed to update subscription" });
  }
});

export default router;
