import { Router } from "express";
import { db, parkingLotsTable, pricingRulesTable, pricingPromotionsTable, apiAuditLogsTable } from "@workspace/db";
import { and, eq, ne, or, isNull } from "drizzle-orm";
import { CreatePricingRuleBody, ListPricingRulesQueryParams } from "@workspace/api-zod";
import { z } from "zod";

const router = Router();
// The portal forms send null for prices that do not apply to the chosen cycle.
const optionalPrice = z.number().nonnegative().nullable().optional().transform((value) => value ?? undefined);
const pricingRuleBody = CreatePricingRuleBody.extend({
  lotId: z.number().nullable().optional(),
  pricePerHour: optionalPrice,
  pricePerDay: optionalPrice,
  pricePerMonth: optionalPrice,
  maxDailyPrice: optionalPrice,
});
const validationMessage = (error: z.ZodError) => error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; ");

/**
 * Scoped roles may only manage rules that belong to a lot they control.
 * Network-wide rules (lotId = null) stay Super Admin only.
 */
async function canManagePricingLot(req: any, lotId: number | null | undefined): Promise<boolean> {
  const role = req.auth?.role;
  if (role === "super_admin") return true;
  if (lotId === null || lotId === undefined) return false;
  if (role === "lot_admin") return lotId === req.auth.parkingLotId;
  if (role === "partner_admin") {
    const [lot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
    return Boolean(lot && lot.partnerId === req.auth.partnerId);
  }
  return false;
}

router.get("/", async (req, res) => {
  try {
    const query = ListPricingRulesQueryParams.safeParse(req.query);
    let rules = await db.select().from(pricingRulesTable).orderBy(pricingRulesTable.name);
    if (req.auth?.role === "lot_admin" || req.auth?.role === "staff") rules = rules.filter((rule) => rule.lotId === req.auth?.parkingLotId || rule.lotId === null);
    if (req.auth?.role === "partner_admin") {
      const accessibleLotIds = new Set((await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable).where(eq(parkingLotsTable.partnerId, req.auth.partnerId!))).map((lot) => lot.id));
      rules = rules.filter((rule) => rule.lotId === null || accessibleLotIds.has(rule.lotId));
    }
    if (query.data?.lotId) rules = rules.filter(r => r.lotId === query.data!.lotId! || r.lotId === null);
    const result = rules.map(r => ({
      ...r,
      pricePerHour: r.pricePerHour ? parseFloat(r.pricePerHour) : null,
      pricePerDay: r.pricePerDay ? parseFloat(r.pricePerDay) : null,
      pricePerMonth: r.pricePerMonth ? parseFloat(r.pricePerMonth) : null,
      maxDailyPrice: r.maxDailyPrice ? parseFloat(r.maxDailyPrice) : null,
    }));
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "listPricing error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const parsed = pricingRuleBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: `Dữ liệu biểu giá không hợp lệ: ${validationMessage(parsed.error)}` }); return; }
    if (req.auth?.role === "lot_admin" && parsed.data.lotId === undefined) parsed.data.lotId = req.auth.parkingLotId;
    if (!await canManagePricingLot(req, parsed.data.lotId)) { res.status(403).json({ error: "Chỉ được tạo biểu giá cho bãi thuộc phạm vi được cấp." }); return; }
    const [rule] = await db.insert(pricingRulesTable).values({
      ...parsed.data,
      pricePerHour: parsed.data.pricePerHour?.toString(),
      pricePerDay: parsed.data.pricePerDay?.toString(),
      pricePerMonth: parsed.data.pricePerMonth?.toString(),
      maxDailyPrice: parsed.data.maxDailyPrice?.toString(),
    }).returning();
    res.status(201).json({ ...rule, pricePerHour: rule.pricePerHour ? parseFloat(rule.pricePerHour) : null, pricePerDay: rule.pricePerDay ? parseFloat(rule.pricePerDay) : null, pricePerMonth: rule.pricePerMonth ? parseFloat(rule.pricePerMonth) : null, maxDailyPrice: rule.maxDailyPrice ? parseFloat(rule.maxDailyPrice) : null });
  } catch (err) {
    req.log.error({ err }, "createPricing error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/:id", async (req, res): Promise<void> => {
  try {
    const id = parseInt(req.params.id);
    const parsed = pricingRuleBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: `Dữ liệu biểu giá không hợp lệ: ${validationMessage(parsed.error)}` }); return; }
    const [existing] = await db.select({ lotId: pricingRulesTable.lotId }).from(pricingRulesTable).where(eq(pricingRulesTable.id, id)).limit(1);
    if (!existing) { res.status(404).json({ error: "Pricing rule not found." }); return; }
    if (req.auth?.role === "lot_admin" && parsed.data.lotId === undefined) parsed.data.lotId = existing.lotId;
    if (!await canManagePricingLot(req, existing.lotId) || !await canManagePricingLot(req, parsed.data.lotId)) {
      res.status(403).json({ error: "Biểu giá này nằm ngoài phạm vi được cấp." }); return;
    }
    const [rule] = await db.update(pricingRulesTable).set({
      ...parsed.data,
      // PUT replaces the rule: an omitted price clears the stored value.
      pricePerHour: parsed.data.pricePerHour?.toString() ?? null,
      pricePerDay: parsed.data.pricePerDay?.toString() ?? null,
      pricePerMonth: parsed.data.pricePerMonth?.toString() ?? null,
      maxDailyPrice: parsed.data.maxDailyPrice?.toString() ?? null,
    }).where(eq(pricingRulesTable.id, id)).returning();
    if (!rule) { res.status(404).json({ error: "Pricing rule not found." }); return; }
    res.json({
      ...rule,
      pricePerHour: rule.pricePerHour ? parseFloat(rule.pricePerHour) : null,
      pricePerDay: rule.pricePerDay ? parseFloat(rule.pricePerDay) : null,
      pricePerMonth: rule.pricePerMonth ? parseFloat(rule.pricePerMonth) : null,
      maxDailyPrice: rule.maxDailyPrice ? parseFloat(rule.maxDailyPrice) : null,
    });
  } catch (err) {
    req.log.error({ err }, "updatePricing error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const [existing] = await db.select({ lotId: pricingRulesTable.lotId }).from(pricingRulesTable).where(eq(pricingRulesTable.id, id)).limit(1);
    if (!existing) { res.status(404).json({ error: "Pricing rule not found." }); return; }
    if (!await canManagePricingLot(req, existing.lotId)) { res.status(403).json({ error: "Biểu giá này nằm ngoài phạm vi được cấp." }); return; }
    await db.delete(pricingRulesTable).where(eq(pricingRulesTable.id, id));
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "deletePricing error");
    res.status(500).json({ error: "Internal server error" });
  }
});

const promotionInput = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,32}$/),
  name: z.string().trim().min(2).max(120),
  lotId: z.number().int().positive().nullable(),
  vehicleType: z.enum(["motorbike", "car", "truck", "all"]),
  discountType: z.enum(["percent", "fixed", "free"]),
  discountValue: z.number().nonnegative(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  maxUses: z.number().int().positive().nullable(),
}).superRefine((value, ctx) => {
  if (Date.parse(value.endsAt) <= Date.parse(value.startsAt)) ctx.addIssue({ code: "custom", message: "Ngày kết thúc phải sau ngày bắt đầu.", path: ["endsAt"] });
  if (value.discountType === "percent" && (value.discountValue <= 0 || value.discountValue > 100)) ctx.addIssue({ code: "custom", message: "Phần trăm giảm phải từ 1 đến 100.", path: ["discountValue"] });
  if (value.discountType === "free" && value.discountValue !== 0) ctx.addIssue({ code: "custom", message: "Miễn phí không nhận thêm giá trị giảm.", path: ["discountValue"] });
});

function isSuperAdmin(req: any, res: any): boolean {
  if (req.auth?.role === "super_admin") return true;
  res.status(403).json({ error: "Chỉ Super Admin được quản lý chính sách ưu đãi." });
  return false;
}

router.get("/promotions", async (req, res): Promise<void> => {
  if (!isSuperAdmin(req, res)) return;
  const rows = await db.select().from(pricingPromotionsTable).orderBy(pricingPromotionsTable.createdAt);
  res.setHeader("Cache-Control", "no-store");
  res.json(rows);
});

router.post("/promotions", async (req, res): Promise<void> => {
  if (!isSuperAdmin(req, res)) return;
  const parsed = promotionInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Thông tin ưu đãi không hợp lệ." }); return; }
  try {
    const [row] = await db.transaction(async (tx) => {
      const [created] = await tx.insert(pricingPromotionsTable).values({
        ...parsed.data,
        discountValue: String(parsed.data.discountValue),
        startsAt: new Date(parsed.data.startsAt),
        endsAt: new Date(parsed.data.endsAt),
        status: "draft",
        submittedBy: req.auth!.userId,
      }).returning();
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId, action: "pricing.promotion.created", resource: "pricing_promotion",
        resourceId: String(created.id), outcome: JSON.stringify({ status: created.status, version: created.version, code: created.code }),
      });
      return [created];
    });
    res.status(201).json(row);
  } catch (error) {
    req.log.error({ err: error }, "pricing promotion creation failed");
    res.status(409).json({ error: "Mã ưu đãi đã tồn tại hoặc không thể lưu." });
  }
});

router.post("/promotions/:id/submit", async (req, res): Promise<void> => {
  if (!isSuperAdmin(req, res)) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Mã ưu đãi không hợp lệ." }); return; }
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(pricingPromotionsTable).where(eq(pricingPromotionsTable.id, id)).for("update");
    if (!row || !["draft", "rejected"].includes(row.status)) return null;
    const [updated] = await tx.update(pricingPromotionsTable).set({
      status: "pending_approval", submittedBy: req.auth!.userId, approvedBy: null, approvedAt: null, reviewReason: null, updatedAt: new Date(),
    }).where(eq(pricingPromotionsTable.id, id)).returning();
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: req.auth!.userId, action: "pricing.promotion.submitted", resource: "pricing_promotion",
      resourceId: String(id), outcome: JSON.stringify({ status: updated.status, version: updated.version }),
    });
    return updated;
  });
  if (!result) { res.status(409).json({ error: "Chỉ ưu đãi nháp hoặc bị từ chối mới được gửi duyệt." }); return; }
  res.json(result);
});

router.post("/promotions/:id/review", async (req, res): Promise<void> => {
  if (!isSuperAdmin(req, res)) return;
  const id = Number(req.params.id);
  const decision = z.object({ decision: z.enum(["approve", "reject"]), reason: z.string().trim().min(8).max(300).optional() }).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id < 1 || !decision.success || (decision.data.decision === "reject" && !decision.data.reason)) {
    res.status(400).json({ error: "Chọn duyệt hoặc từ chối và ghi rõ lý do khi từ chối." }); return;
  }
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(pricingPromotionsTable).where(eq(pricingPromotionsTable.id, id)).for("update");
    if (!row || row.status !== "pending_approval" || row.submittedBy === req.auth!.userId) return null;
    const status = decision.data.decision === "approve" ? "approved" : "rejected";
    const [updated] = await tx.update(pricingPromotionsTable).set({
      status, approvedBy: req.auth!.userId, approvedAt: new Date(),
      reviewReason: status === "rejected" ? decision.data.reason!.trim() : null,
      updatedAt: new Date(),
    }).where(and(eq(pricingPromotionsTable.id, id), ne(pricingPromotionsTable.status, "disabled"))).returning();
    if (!updated) return null;
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: req.auth!.userId, action: `pricing.promotion.${status}`, resource: "pricing_promotion",
      resourceId: String(id), outcome: JSON.stringify({ status, version: row.version, reason: decision.data.reason ?? null }),
    });
    return updated;
  });
  if (!result) { res.status(409).json({ error: "Yêu cầu không còn chờ duyệt hoặc người gửi không được tự duyệt." }); return; }
  res.json(result);
});

function getAssignedSiteLotId(req: any, res: any): number | null {
  const lotId = req.auth?.parkingLotId;
  if (req.auth?.role !== "lot_admin" || !Number.isSafeInteger(lotId) || !req.auth.allowedLotIds?.includes(lotId)) {
    res.status(403).json({ error: "Chỉ Site Admin của bãi được phân quyền mới có thể quản lý ưu đãi." });
    return null;
  }
  return lotId;
}

router.get("/site-promotions", async (req, res): Promise<void> => {
  const lotId = getAssignedSiteLotId(req, res);
  if (lotId === null) return;
  const rows = await db.select().from(pricingPromotionsTable)
    .where(or(isNull(pricingPromotionsTable.lotId), eq(pricingPromotionsTable.lotId, lotId)))
    .orderBy(pricingPromotionsTable.createdAt);
  res.setHeader("Cache-Control", "no-store");
  res.json(rows.map((row) => ({
    ...row,
    reviewReason: row.lotId === lotId ? row.reviewReason : null,
  })));
});

router.post("/site-promotions", async (req, res): Promise<void> => {
  const lotId = getAssignedSiteLotId(req, res);
  if (lotId === null) return;
  const parsed = promotionInput.safeParse({ ...req.body, lotId });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Thông tin ưu đãi không hợp lệ." });
    return;
  }
  try {
    const [row] = await db.transaction(async (tx) => {
      const [created] = await tx.insert(pricingPromotionsTable).values({
        ...parsed.data,
        lotId,
        discountValue: String(parsed.data.discountValue),
        startsAt: new Date(parsed.data.startsAt),
        endsAt: new Date(parsed.data.endsAt),
        status: "draft",
        submittedBy: req.auth!.userId,
      }).returning();
      await tx.insert(apiAuditLogsTable).values({
        actorUserId: req.auth!.userId, action: "pricing.promotion.created", resource: "pricing_promotion",
        resourceId: String(created.id), outcome: JSON.stringify({ status: created.status, version: created.version, code: created.code, lotId }),
      });
      return [created];
    });
    res.status(201).json(row);
  } catch (error) {
    req.log.error({ err: error }, "site promotion creation failed");
    res.status(409).json({ error: "Mã ưu đãi đã tồn tại hoặc không thể lưu." });
  }
});

router.post("/site-promotions/:id/submit", async (req, res): Promise<void> => {
  const lotId = getAssignedSiteLotId(req, res);
  if (lotId === null) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Mã ưu đãi không hợp lệ." }); return; }
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(pricingPromotionsTable)
      .where(and(eq(pricingPromotionsTable.id, id), eq(pricingPromotionsTable.lotId, lotId))).for("update");
    if (!row || !["draft", "rejected"].includes(row.status)) return null;
    const [updated] = await tx.update(pricingPromotionsTable).set({
      status: "pending_approval", submittedBy: req.auth!.userId, approvedBy: null, approvedAt: null, reviewReason: null, updatedAt: new Date(),
    }).where(eq(pricingPromotionsTable.id, id)).returning();
    await tx.insert(apiAuditLogsTable).values({
      actorUserId: req.auth!.userId, action: "pricing.promotion.submitted", resource: "pricing_promotion",
      resourceId: String(id), outcome: JSON.stringify({ status: updated.status, version: updated.version, lotId }),
    });
    return updated;
  });
  if (!result) { res.status(409).json({ error: "Chỉ ưu đãi nháp hoặc bị từ chối thuộc bãi này mới được gửi duyệt." }); return; }
  res.json(result);
});

export default router;
