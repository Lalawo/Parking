import { Router } from "express";
import { and, asc, eq, inArray, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  accessProfileRulesTable, accessProfilesTable, cardFeePoliciesTable, cardFormatsTable, cardPoliciesTable, cardPolicyRulesTable,
  cardProductsTable, cardProvidersTable, cardReadersTable, cardTechnologiesTable, cardTypesTable, cardWarehousesTable, cardsTable, db,
  devicesTable, parkingLotsTable, CARD_POLICY_RULE_TYPES, CARD_TARGET_TYPES,
} from "@workspace/db";
import { writeAudit } from "../../lib/cards/audit";
import { CARD_STATUS_LABELS, documentCode, fail, handle, isIsoDate, moneyText, positiveInt, reserveIds } from "../../lib/cards/common";
import { DEFAULT_RULES, FEE_TYPE_LABELS, RULE_LABELS, effectiveFee, effectiveRules } from "../../lib/cards/policy";
import { actorOf, assertLotVisible, canSeeWarehouse, requireAdmin, requireSuper, warehouseScope, type CardActor } from "../../lib/cards/scope";
import { scheduleSiteSync } from "../../lib/cards/sync";
import { WAREHOUSE_TYPE_LABELS, ensurePartnerWarehouse, ensureSiteWarehouse } from "../../lib/cards/warehouses";

const router = Router();
const statusSchema = z.enum(["active", "inactive"]);

// ───────────── Catalogue (TQ-10): Super Admin edits, everyone in the module reads ─────────────

router.get("/master", handle(async () => {
  const [types, technologies, formats, providers, products] = await Promise.all([
    db.select().from(cardTypesTable).orderBy(asc(cardTypesTable.sortOrder), asc(cardTypesTable.id)),
    db.select().from(cardTechnologiesTable).orderBy(asc(cardTechnologiesTable.id)),
    db.select().from(cardFormatsTable).orderBy(asc(cardFormatsTable.id)),
    db.select().from(cardProvidersTable).orderBy(asc(cardProvidersTable.id)),
    db.select().from(cardProductsTable).orderBy(asc(cardProductsTable.id)),
  ]);
  return {
    types, technologies, formats, providers,
    products: products.map((product) => ({
      ...product,
      cardTypeName: types.find((type) => type.id === product.cardTypeId)?.name ?? null,
      cardTypeCode: types.find((type) => type.id === product.cardTypeId)?.code ?? null,
      technologyName: technologies.find((tech) => tech.id === product.technologyId)?.name ?? null,
      credentialKind: technologies.find((tech) => tech.id === product.technologyId)?.credentialKind ?? null,
      formatName: formats.find((format) => format.id === product.formatId)?.name ?? null,
      uidPattern: formats.find((format) => format.id === product.formatId)?.uidPattern ?? null,
      providerName: providers.find((provider) => provider.id === product.providerId)?.name ?? null,
    })),
    statusLabels: CARD_STATUS_LABELS,
    ruleLabels: RULE_LABELS,
    feeTypeLabels: FEE_TYPE_LABELS,
  };
}));

const code = z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_.-]+$/, "Mã chỉ gồm chữ, số, dấu chấm, gạch").transform((value) => value.toUpperCase());
const catalogs = {
  types: {
    table: cardTypesTable,
    create: z.object({ code, name: z.string().trim().min(2).max(120), description: z.string().trim().max(500).optional(), defaultTargetType: z.enum(CARD_TARGET_TYPES).default("CUSTOMER"), sortOrder: z.number().int().min(0).max(999).optional() }),
  },
  technologies: {
    table: cardTechnologiesTable,
    create: z.object({ code, name: z.string().trim().min(2).max(120), credentialKind: z.enum(["RFID", "NFC", "QR", "UHF"]), description: z.string().trim().max(500).optional() }),
  },
  formats: {
    table: cardFormatsTable,
    create: z.object({
      code, name: z.string().trim().min(2).max(120), technologyId: z.number().int().positive().optional(),
      uidPattern: z.string().trim().min(2).max(200).refine((value) => { try { new RegExp(value); return true; } catch { return false; } }, "Biểu thức không hợp lệ"),
      serialPattern: z.string().trim().max(200).optional(), example: z.string().trim().max(64).optional(),
    }),
  },
  providers: {
    table: cardProvidersTable,
    create: z.object({
      code, name: z.string().trim().min(2).max(160), contactName: z.string().trim().max(120).optional(), contactPhone: z.string().trim().max(32).optional(),
      contactEmail: z.string().trim().max(254).optional(), taxCode: z.string().trim().max(32).optional(), address: z.string().trim().max(300).optional(), notes: z.string().trim().max(500).optional(),
    }),
  },
  products: {
    table: cardProductsTable,
    create: z.object({
      productCode: code, name: z.string().trim().min(2).max(160), cardTypeId: z.number().int().positive(), technologyId: z.number().int().positive(),
      formatId: z.number().int().positive().optional(), providerId: z.number().int().positive().optional(), unitCost: z.number().min(0).max(100_000_000).optional(),
      description: z.string().trim().max(500).optional(),
    }),
  },
} as const;

for (const [path, catalog] of Object.entries(catalogs)) {
  router.post(`/${path}`, handle(async (req, res) => {
    const actor = actorOf(req);
    requireSuper(actor, "Chỉ Super Admin quản lý danh mục thẻ.");
    const parsed = catalog.create.safeParse(req.body);
    if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
    const values = { ...parsed.data, ...("unitCost" in parsed.data && parsed.data.unitCost !== undefined ? { unitCost: moneyText(parsed.data.unitCost) } : {}) };
    const [row] = await db.insert(catalog.table).values(values as never).returning();
    await writeAudit(db, actor, { entityType: `card_${path}`, entityId: (row as { id: number }).id, action: "CREATE", after: row as Record<string, unknown> });
    res.status(201);
    return row;
  }));
  router.patch(`/${path}/:id`, handle(async (req) => {
    const actor = actorOf(req);
    requireSuper(actor, "Chỉ Super Admin quản lý danh mục thẻ.");
    const id = positiveInt(req.params.id);
    if (!id) fail(400, "Mã không hợp lệ.");
    const parsed = (catalog.create as z.AnyZodObject).partial().extend({ status: statusSchema.optional() }).safeParse(req.body);
    if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
    const table = catalog.table as typeof cardTypesTable;
    const [before] = await db.select().from(table).where(eq(table.id, id)).limit(1);
    if (!before) fail(404, "Không tìm thấy bản ghi danh mục.");
    const data = { ...parsed.data } as Record<string, unknown>;
    if (typeof data.unitCost === "number") data.unitCost = moneyText(data.unitCost);
    const [row] = await db.update(table).set({ ...data, updatedAt: new Date() } as never).where(eq(table.id, id)).returning();
    await writeAudit(db, actor, { entityType: `card_${path}`, entityId: id, action: "UPDATE", before: before as Record<string, unknown>, after: row as Record<string, unknown> });
    return row;
  }));
}

// ───────────── Policies (TQ-32/33/41/62/91) ─────────────

type ScopedTable = { scopeType: AnyColumn; partnerId: AnyColumn; lotId: AnyColumn };

function policyVisibility(actor: CardActor, table: ScopedTable): SQL {
  if (actor.isSuper) return sql`true`;
  const conditions: SQL[] = [sql`${table.scopeType} = 'GLOBAL'`];
  if (actor.partnerId) conditions.push(sql`${table.scopeType} = 'PARTNER' and ${table.partnerId} = ${actor.partnerId}`);
  if (actor.lotIds.length) {
    conditions.push(sql`${table.scopeType} = 'SITE' and ${table.lotId} in (${sql.join(actor.lotIds.map((id) => sql`${id}`), sql`, `)})`);
    conditions.push(sql`${table.scopeType} = 'PARTNER' and ${table.partnerId} in (select partner_id from parking_lots where id in (${sql.join(actor.lotIds.map((id) => sql`${id}`), sql`, `)}))`);
  }
  return or(...conditions)!;
}

/** Partner may own PARTNER/SITE policies of its network; Super Admin anything; Site Admin reads only. */
async function assertPolicyScope(actor: CardActor, scope: { scopeType: string; partnerId?: number | null; lotId?: number | null }) {
  if (actor.isSuper) return;
  if (actor.role !== "partner_admin") fail(403, "Chỉ Super Admin hoặc Đối tác cấu hình chính sách.", "ROLE_DENIED");
  if (scope.scopeType === "GLOBAL") fail(403, "Chính sách toàn quốc do Super Admin quản lý.", "ROLE_DENIED");
  if (scope.scopeType === "PARTNER" && scope.partnerId !== actor.partnerId) fail(403, "Chỉ cấu hình cho đối tác của mình.", "SCOPE_DENIED");
  if (scope.scopeType === "SITE") assertLotVisible(actor, scope.lotId);
}

async function normaliseScope(input: { scopeType: string; partnerId?: number | null; lotId?: number | null }) {
  if (input.scopeType === "GLOBAL") return { scopeType: "GLOBAL", partnerId: null, lotId: null };
  if (input.scopeType === "PARTNER") {
    if (!input.partnerId) fail(400, "Chọn đối tác.", "PARTNER_REQUIRED");
    return { scopeType: "PARTNER", partnerId: input.partnerId, lotId: null };
  }
  if (!input.lotId) fail(400, "Chọn bãi xe.", "LOT_REQUIRED");
  const [lot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, input.lotId)).limit(1);
  if (!lot) fail(404, "Không tìm thấy bãi xe.");
  return { scopeType: "SITE", partnerId: lot.partnerId, lotId: input.lotId };
}

const ruleValues = z.record(z.enum(CARD_POLICY_RULE_TYPES), z.union([z.string().max(200), z.number(), z.boolean()]));
const policyBody = z.object({
  code: code.optional(), name: z.string().trim().min(2).max(160), scopeType: z.enum(["GLOBAL", "PARTNER", "SITE"]),
  partnerId: z.number().int().positive().optional(), lotId: z.number().int().positive().optional(), cardTypeId: z.number().int().positive().optional(),
  description: z.string().trim().max(500).optional(), rules: ruleValues.default({}),
});

router.get("/policies", handle(async (req) => {
  const actor = actorOf(req);
  const policies = await db.select().from(cardPoliciesTable).where(policyVisibility(actor, cardPoliciesTable)).orderBy(asc(cardPoliciesTable.scopeType), asc(cardPoliciesTable.id));
  const rules = policies.length ? await db.select().from(cardPolicyRulesTable).where(inArray(cardPolicyRulesTable.policyId, policies.map((policy) => policy.id))) : [];
  const lots = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable)
    .where(inArray(parkingLotsTable.id, [0, ...policies.map((policy) => policy.lotId ?? 0)]));
  return {
    items: policies.map((policy) => ({
      ...policy, lotName: lots.find((lot) => lot.id === policy.lotId)?.name ?? null,
      rules: rules.filter((rule) => rule.policyId === policy.id).map(({ ruleType, ruleValue }) => ({ ruleType, ruleValue, label: RULE_LABELS[ruleType] ?? ruleType })),
      canEdit: actor.isSuper || (actor.role === "partner_admin" && policy.scopeType !== "GLOBAL"),
    })),
    defaults: DEFAULT_RULES, ruleLabels: RULE_LABELS,
  };
}));

router.get("/policies/effective", handle(async (req) => {
  const actor = actorOf(req);
  const lotId = positiveInt(req.query.lotId);
  if (!lotId) fail(400, "Chọn bãi xe.");
  assertLotVisible(actor, lotId);
  const [lot] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  const cardTypeId = positiveInt(req.query.cardTypeId);
  const rules = await effectiveRules(db, { lotId, partnerId: lot?.partnerId, cardTypeId });
  const fees = Object.fromEntries(await Promise.all((["ISSUE_FEE", "REPLACEMENT_FEE", "LOST_CARD_FEE", "DAMAGED_CARD_FEE", "DEPOSIT"] as const)
    .map(async (feeType) => [feeType, (await effectiveFee(db, { lotId, partnerId: lot!.partnerId, cardTypeId, feeType }))?.amount ?? null])));
  return { rules, fees };
}));

router.post("/policies", handle(async (req, res) => {
  const actor = actorOf(req);
  const parsed = policyBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  const scope = await normaliseScope(parsed.data);
  await assertPolicyScope(actor, scope);
  const policy = await db.transaction(async (tx) => {
    const [id] = await reserveIds(tx, "card_policies");
    const [row] = await tx.insert(cardPoliciesTable).values({
      id, code: parsed.data.code ?? documentCode("policy", id), name: parsed.data.name, ...scope, cardTypeId: parsed.data.cardTypeId ?? null,
      description: parsed.data.description ?? null, createdBy: actor.userId, updatedBy: actor.userId,
    }).returning();
    const entries = Object.entries(parsed.data.rules);
    if (entries.length) await tx.insert(cardPolicyRulesTable).values(entries.map(([ruleType, value]) => ({ policyId: row.id, ruleType, ruleValue: String(value) })));
    await writeAudit(tx, actor, { entityType: "card_policy", entityId: row.id, lotId: row.lotId, action: "CREATE", after: { ...row, rules: parsed.data.rules } });
    return row;
  });
  res.status(201);
  return policy;
}));

router.patch("/policies/:id", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  const parsed = z.object({ name: z.string().trim().min(2).max(160).optional(), description: z.string().trim().max(500).optional(), status: statusSchema.optional(), rules: ruleValues.optional() }).safeParse(req.body);
  if (!id || !parsed.success) fail(400, parsed.success ? "Mã không hợp lệ." : parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  const [before] = await db.select().from(cardPoliciesTable).where(eq(cardPoliciesTable.id, id)).limit(1);
  if (!before) fail(404, "Không tìm thấy chính sách.");
  await assertPolicyScope(actor, before);
  const beforeRules = await db.select().from(cardPolicyRulesTable).where(eq(cardPolicyRulesTable.policyId, id));
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx.update(cardPoliciesTable).set({
      ...(parsed.data.name ? { name: parsed.data.name } : {}), ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
      ...(parsed.data.status ? { status: parsed.data.status } : {}), version: before.version + 1, updatedBy: actor.userId, updatedAt: new Date(),
    }).where(eq(cardPoliciesTable.id, id)).returning();
    if (parsed.data.rules) {
      await tx.delete(cardPolicyRulesTable).where(eq(cardPolicyRulesTable.policyId, id));
      const entries = Object.entries(parsed.data.rules).filter(([, value]) => String(value).trim() !== "");
      if (entries.length) await tx.insert(cardPolicyRulesTable).values(entries.map(([ruleType, value]) => ({ policyId: id, ruleType, ruleValue: String(value) })));
    }
    await writeAudit(tx, actor, {
      entityType: "card_policy", entityId: id, lotId: row.lotId, action: "UPDATE",
      before: { ...before, rules: Object.fromEntries(beforeRules.map((rule) => [rule.ruleType, rule.ruleValue])) },
      after: { ...row, rules: parsed.data.rules ?? Object.fromEntries(beforeRules.map((rule) => [rule.ruleType, rule.ruleValue])) },
    });
    return row;
  });
  // Policy changes reach Local Core snapshots (grace hours, plate rules).
  const lots = updated.scopeType === "SITE" ? [updated.lotId] : (await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable)
    .where(updated.scopeType === "PARTNER" ? eq(parkingLotsTable.partnerId, updated.partnerId!) : sql`true`)).map((lot) => lot.id);
  scheduleSiteSync(lots);
  return updated;
}));

// ───────────── Fee policies (TQ-80) ─────────────

const feePolicyBody = z.object({
  scopeType: z.enum(["GLOBAL", "PARTNER", "SITE"]), partnerId: z.number().int().positive().optional(), lotId: z.number().int().positive().optional(),
  cardTypeId: z.number().int().positive().optional(), feeType: z.enum(["ISSUE_FEE", "REPLACEMENT_FEE", "LOST_CARD_FEE", "DAMAGED_CARD_FEE", "DEPOSIT"]),
  amount: z.number().min(0).max(100_000_000), effectiveFrom: z.string().refine(isIsoDate).optional(), effectiveTo: z.string().refine(isIsoDate).optional(),
});

router.get("/fee-policies", handle(async (req) => {
  const actor = actorOf(req);
  const rows = await db.select().from(cardFeePoliciesTable).where(policyVisibility(actor, cardFeePoliciesTable)).orderBy(asc(cardFeePoliciesTable.feeType), asc(cardFeePoliciesTable.id));
  const lots = await db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable).where(inArray(parkingLotsTable.id, [0, ...rows.map((row) => row.lotId ?? 0)]));
  return {
    items: rows.map((row) => ({ ...row, feeTypeLabel: FEE_TYPE_LABELS[row.feeType], lotName: lots.find((lot) => lot.id === row.lotId)?.name ?? null, canEdit: actor.isSuper || (actor.role === "partner_admin" && row.scopeType !== "GLOBAL") })),
  };
}));

router.post("/fee-policies", handle(async (req, res) => {
  const actor = actorOf(req);
  const parsed = feePolicyBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  const scope = await normaliseScope(parsed.data);
  await assertPolicyScope(actor, scope);
  if (parsed.data.effectiveFrom && parsed.data.effectiveTo && parsed.data.effectiveTo < parsed.data.effectiveFrom) fail(400, "Ngày kết thúc phải sau ngày bắt đầu.");
  const [row] = await db.insert(cardFeePoliciesTable).values({
    ...scope, cardTypeId: parsed.data.cardTypeId ?? null, feeType: parsed.data.feeType, amount: moneyText(parsed.data.amount),
    effectiveFrom: parsed.data.effectiveFrom ?? null, effectiveTo: parsed.data.effectiveTo ?? null, createdBy: actor.userId,
  }).returning();
  await writeAudit(db, actor, { entityType: "card_fee_policy", entityId: row.id, lotId: row.lotId, action: "CREATE", after: row });
  res.status(201);
  return row;
}));

router.patch("/fee-policies/:id", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  const parsed = z.object({ amount: z.number().min(0).max(100_000_000).optional(), status: statusSchema.optional(), effectiveFrom: z.string().refine(isIsoDate).nullable().optional(), effectiveTo: z.string().refine(isIsoDate).nullable().optional() }).safeParse(req.body);
  if (!id || !parsed.success) fail(400, "Dữ liệu không hợp lệ.", "VALIDATION");
  const [before] = await db.select().from(cardFeePoliciesTable).where(eq(cardFeePoliciesTable.id, id)).limit(1);
  if (!before) fail(404, "Không tìm thấy mức phí.");
  await assertPolicyScope(actor, before);
  const [row] = await db.update(cardFeePoliciesTable).set({
    ...(parsed.data.amount !== undefined ? { amount: moneyText(parsed.data.amount) } : {}), ...(parsed.data.status ? { status: parsed.data.status } : {}),
    ...(parsed.data.effectiveFrom !== undefined ? { effectiveFrom: parsed.data.effectiveFrom } : {}), ...(parsed.data.effectiveTo !== undefined ? { effectiveTo: parsed.data.effectiveTo } : {}),
    updatedAt: new Date(),
  }).where(eq(cardFeePoliciesTable.id, id)).returning();
  await writeAudit(db, actor, { entityType: "card_fee_policy", entityId: id, lotId: row.lotId, action: "UPDATE", before, after: row });
  return row;
}));

// ───────────── Access profiles (lane / direction / vehicle type / schedule allow-lists) ─────────────

const profileRule = z.object({ ruleType: z.enum(["LANE", "DENY_LANE", "ZONE", "DIRECTION", "VEHICLE_TYPE", "SCHEDULE"]), ruleValue: z.string().trim().min(1).max(120) });

router.get("/access-profiles", handle(async (req) => {
  const actor = actorOf(req);
  const lotId = positiveInt(req.query.lotId);
  const where = and(policyVisibility(actor, accessProfilesTable), lotId ? or(eq(accessProfilesTable.lotId, lotId), sql`${accessProfilesTable.scopeType} <> 'SITE'`) : sql`true`);
  const profiles = await db.select().from(accessProfilesTable).where(where).orderBy(asc(accessProfilesTable.id));
  const rules = profiles.length ? await db.select().from(accessProfileRulesTable).where(inArray(accessProfileRulesTable.profileId, profiles.map((profile) => profile.id))) : [];
  return { items: profiles.map((profile) => ({ ...profile, rules: rules.filter((rule) => rule.profileId === profile.id) })) };
}));

router.post("/access-profiles", handle(async (req, res) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const parsed = z.object({
    name: z.string().trim().min(2).max(160), scopeType: z.enum(["GLOBAL", "PARTNER", "SITE"]).default("SITE"),
    partnerId: z.number().int().positive().optional(), lotId: z.number().int().positive().optional(), description: z.string().trim().max(500).optional(),
    rules: z.array(profileRule).max(100).default([]),
  }).safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  const scope = await normaliseScope(parsed.data);
  if (!(actor.role === "lot_admin" && scope.scopeType === "SITE")) await assertPolicyScope(actor, scope);
  else assertLotVisible(actor, scope.lotId);
  const profile = await db.transaction(async (tx) => {
    const [id] = await reserveIds(tx, "access_profiles");
    const [row] = await tx.insert(accessProfilesTable).values({ id, code: documentCode("profile", id), name: parsed.data.name, ...scope, description: parsed.data.description ?? null, createdBy: actor.userId }).returning();
    if (parsed.data.rules.length) await tx.insert(accessProfileRulesTable).values(parsed.data.rules.map((rule) => ({ profileId: row.id, ruleType: rule.ruleType, ruleValue: rule.ruleValue.toUpperCase() })));
    await writeAudit(tx, actor, { entityType: "access_profile", entityId: row.id, lotId: row.lotId, action: "CREATE", after: { ...row, rules: parsed.data.rules } });
    return row;
  });
  res.status(201);
  return profile;
}));

router.patch("/access-profiles/:id", handle(async (req) => {
  const actor = actorOf(req);
  requireAdmin(actor);
  const id = positiveInt(req.params.id);
  const parsed = z.object({ name: z.string().trim().min(2).max(160).optional(), description: z.string().trim().max(500).optional(), status: statusSchema.optional(), rules: z.array(profileRule).max(100).optional() }).safeParse(req.body);
  if (!id || !parsed.success) fail(400, "Dữ liệu không hợp lệ.", "VALIDATION");
  const [before] = await db.select().from(accessProfilesTable).where(eq(accessProfilesTable.id, id)).limit(1);
  if (!before) fail(404, "Không tìm thấy hồ sơ truy cập.");
  if (!(actor.role === "lot_admin" && before.scopeType === "SITE")) await assertPolicyScope(actor, before);
  else assertLotVisible(actor, before.lotId);
  const row = await db.transaction(async (tx) => {
    const [updated] = await tx.update(accessProfilesTable).set({
      ...(parsed.data.name ? { name: parsed.data.name } : {}), ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
      ...(parsed.data.status ? { status: parsed.data.status } : {}), version: before.version + 1, updatedAt: new Date(),
    }).where(eq(accessProfilesTable.id, id)).returning();
    if (parsed.data.rules) {
      await tx.delete(accessProfileRulesTable).where(eq(accessProfileRulesTable.profileId, id));
      if (parsed.data.rules.length) await tx.insert(accessProfileRulesTable).values(parsed.data.rules.map((rule) => ({ profileId: id, ruleType: rule.ruleType, ruleValue: rule.ruleValue.toUpperCase() })));
    }
    await writeAudit(tx, actor, { entityType: "access_profile", entityId: id, lotId: updated.lotId, action: "UPDATE", before, after: { ...updated, rules: parsed.data.rules } });
    return updated;
  });
  if (row.lotId) scheduleSiteSync([row.lotId]);
  return row;
}));

// ───────────── Readers (reader_devices + lane assignment + configuration) ─────────────

const readerBody = z.object({
  name: z.string().trim().min(2).max(120), lotId: z.number().int().positive(), laneKey: z.string().trim().max(40).optional(),
  deviceId: z.number().int().positive().optional(), readerType: z.enum(["RFID", "NFC", "QR", "UHF"]).default("RFID"),
  vendor: z.string().trim().max(80).optional(), model: z.string().trim().max(80).optional(), protocol: z.enum(["USB_HID", "WIEGAND", "RS485", "TCP", "HTTP"]).default("USB_HID"),
  configuration: z.record(z.string(), z.unknown()).optional(), status: z.enum(["active", "inactive", "maintenance"]).optional(),
});

function canManageReaders(actor: CardActor, lotId: number) {
  return actor.isSuper || ((["partner_admin", "lot_admin", "technical_admin"].includes(actor.role)) && actor.lotIds.includes(lotId));
}

router.get("/readers", handle(async (req) => {
  const actor = actorOf(req);
  const lotId = positiveInt(req.query.lotId);
  if (lotId) assertLotVisible(actor, lotId);
  const conditions = [lotId ? eq(cardReadersTable.lotId, lotId) : sql`true`];
  if (!actor.isSuper) conditions.push(actor.lotIds.length ? inArray(cardReadersTable.lotId, actor.lotIds) : sql`false`);
  const rows = await db.select({ reader: cardReadersTable, lotName: parkingLotsTable.name }).from(cardReadersTable)
    .innerJoin(parkingLotsTable, eq(parkingLotsTable.id, cardReadersTable.lotId)).where(and(...conditions)).orderBy(asc(cardReadersTable.lotId), asc(cardReadersTable.id));
  return { items: rows.map((row) => ({ ...row.reader, lotName: row.lotName })) };
}));

router.post("/readers", handle(async (req, res) => {
  const actor = actorOf(req);
  const parsed = readerBody.safeParse(req.body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", "VALIDATION");
  if (!canManageReaders(actor, parsed.data.lotId)) fail(403, "Bạn không quản lý thiết bị của bãi này.", "SCOPE_DENIED");
  if (parsed.data.laneKey && !parsed.data.laneKey.startsWith(`${parsed.data.lotId}:`)) fail(400, "Làn không thuộc bãi đã chọn.", "LANE_INVALID");
  if (parsed.data.deviceId) {
    const [device] = await db.select({ lotId: devicesTable.lotId }).from(devicesTable).where(eq(devicesTable.id, parsed.data.deviceId)).limit(1);
    if (!device || device.lotId !== parsed.data.lotId) fail(400, "Thiết bị không thuộc bãi đã chọn.", "DEVICE_INVALID");
  }
  const row = await db.transaction(async (tx) => {
    const [id] = await reserveIds(tx, "card_readers");
    const [reader] = await tx.insert(cardReadersTable).values({ id, readerCode: documentCode("reader", id), ...parsed.data, configuration: parsed.data.configuration ?? {} }).returning();
    await writeAudit(tx, actor, { entityType: "card_reader", entityId: reader.id, lotId: reader.lotId, action: "CREATE", after: reader });
    return reader;
  });
  res.status(201);
  return row;
}));

router.patch("/readers/:id", handle(async (req) => {
  const actor = actorOf(req);
  const id = positiveInt(req.params.id);
  const parsed = readerBody.partial().omit({ lotId: true }).safeParse(req.body);
  if (!id || !parsed.success) fail(400, "Dữ liệu không hợp lệ.", "VALIDATION");
  const [before] = await db.select().from(cardReadersTable).where(eq(cardReadersTable.id, id)).limit(1);
  if (!before) fail(404, "Không tìm thấy đầu đọc.");
  if (!canManageReaders(actor, before.lotId)) fail(403, "Bạn không quản lý thiết bị của bãi này.", "SCOPE_DENIED");
  if (parsed.data.laneKey && !parsed.data.laneKey.startsWith(`${before.lotId}:`)) fail(400, "Làn không thuộc bãi của đầu đọc.", "LANE_INVALID");
  const [row] = await db.update(cardReadersTable).set({ ...parsed.data, updatedAt: new Date() }).where(eq(cardReadersTable.id, id)).returning();
  await writeAudit(db, actor, { entityType: "card_reader", entityId: id, lotId: row.lotId, action: "UPDATE", before, after: row });
  return row;
}));

// ───────────── Warehouses & stock levels (TQ-13/14) ─────────────

router.get("/warehouses", handle(async (req) => {
  const actor = actorOf(req);
  if (actor.role === "technical_admin") fail(403, "Không có quyền xem kho thẻ.", "ROLE_DENIED");
  // Warehouses appear on demand for every lot/partner in scope.
  // A Site Admin requests stock from its partner's warehouse, so that warehouse must exist too.
  if (["partner_admin", "lot_admin"].includes(actor.role) && actor.partnerId) await ensurePartnerWarehouse(db, actor.partnerId);
  const lots = actor.isSuper ? await db.select({ id: parkingLotsTable.id, partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable) : [];
  const lotIds = actor.isSuper ? lots.map((lot) => lot.id) : actor.lotIds;
  if (actor.isSuper) {
    // Super Admin distributes to any partner, so every partner that owns a lot gets its warehouse.
    const partnerRows = await db.select({ partnerId: cardWarehousesTable.partnerId }).from(cardWarehousesTable).where(eq(cardWarehousesTable.locationType, "PARTNER"));
    const missing = [...new Set(lots.map((lot) => lot.partnerId).filter((id): id is number => Boolean(id)))].filter((id) => !partnerRows.some((row) => row.partnerId === id));
    for (const partnerId of missing) await ensurePartnerWarehouse(db, partnerId);
  }
  const existing = await db.select({ lotId: cardWarehousesTable.lotId }).from(cardWarehousesTable).where(eq(cardWarehousesTable.locationType, "SITE"));
  for (const lotId of lotIds.filter((id) => !existing.some((row) => row.lotId === id))) await ensureSiteWarehouse(db, lotId);
  const warehouses = await db.select().from(cardWarehousesTable).where(warehouseScope(actor)).orderBy(asc(cardWarehousesTable.locationType), asc(cardWarehousesTable.id));
  const counts = warehouses.length ? await db.select({ warehouseId: cardsTable.currentWarehouseId, status: cardsTable.status, total: sql<number>`count(*)::int` })
    .from(cardsTable).where(inArray(cardsTable.currentWarehouseId, warehouses.map((warehouse) => warehouse.id))).groupBy(cardsTable.currentWarehouseId, cardsTable.status) : [];
  // Parents a lower level may request stock from (shown as names only).
  const parents = actor.isSuper ? [] : await db.select({ id: cardWarehousesTable.id, code: cardWarehousesTable.code, name: cardWarehousesTable.name, locationType: cardWarehousesTable.locationType, partnerId: cardWarehousesTable.partnerId })
    .from(cardWarehousesTable).where(or(eq(cardWarehousesTable.locationType, "PLATFORM"), actor.partnerId ? and(eq(cardWarehousesTable.locationType, "PARTNER"), eq(cardWarehousesTable.partnerId, actor.partnerId)) : sql`false`,
      actor.lotIds.length ? and(eq(cardWarehousesTable.locationType, "PARTNER"), sql`${cardWarehousesTable.partnerId} in (select partner_id from parking_lots where id in (${sql.join(actor.lotIds.map((id) => sql`${id}`), sql`, `)}))`) : sql`false`));
  return {
    items: warehouses.filter((warehouse) => canSeeWarehouse(actor, warehouse)).map((warehouse) => {
      const byStatus = Object.fromEntries(counts.filter((row) => row.warehouseId === warehouse.id).map((row) => [row.status, Number(row.total)]));
      return { ...warehouse, typeLabel: WAREHOUSE_TYPE_LABELS[warehouse.locationType], byStatus, inStock: byStatus.IN_STOCK ?? 0, total: Object.values(byStatus).reduce((sum: number, value) => sum + Number(value), 0) };
    }),
    requestTargets: parents.filter((parent) => !warehouses.some((warehouse) => warehouse.id === parent.id)).map((parent) => ({ ...parent, typeLabel: WAREHOUSE_TYPE_LABELS[parent.locationType] })),
  };
}));

router.patch("/warehouses/:id", handle(async (req) => {
  const actor = actorOf(req);
  requireSuper(actor);
  const id = positiveInt(req.params.id);
  const parsed = z.object({ name: z.string().trim().min(2).max(160).optional(), address: z.string().trim().max(300).optional(), status: statusSchema.optional() }).safeParse(req.body);
  if (!id || !parsed.success) fail(400, "Dữ liệu không hợp lệ.", "VALIDATION");
  const [before] = await db.select().from(cardWarehousesTable).where(eq(cardWarehousesTable.id, id)).limit(1);
  if (!before) fail(404, "Không tìm thấy kho.");
  const [row] = await db.update(cardWarehousesTable).set({ ...parsed.data, updatedAt: new Date() }).where(eq(cardWarehousesTable.id, id)).returning();
  await writeAudit(db, actor, { entityType: "card_warehouse", entityId: id, action: "UPDATE", before, after: row });
  return row;
}));

export default router;
