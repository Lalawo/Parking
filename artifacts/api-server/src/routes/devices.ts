import { Router } from "express";
import { db, devicesTable, deviceLogsTable, parkingLotsTable, deviceModelCatalogTable, deviceModelDocumentationTable, deviceCompatibilityHistoryTable } from "@workspace/db";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { CreateDeviceBody, ListDevicesQueryParams } from "@workspace/api-zod";
import { compareVersions, getCompatibility, isSafeDocumentationUrl } from "./device-compatibility.js";

const router = Router();

function isValidCatalogDraft(body: any): boolean {
  const documentationUrlValid = body.documentationUrl == null || body.documentationUrl === "" || typeof body.documentationUrl === "string" && body.documentationUrl.length <= 1000 && isSafeDocumentationUrl(body.documentationUrl.trim());
  return typeof body.manufacturer === "string" && !!body.manufacturer.trim() && body.manufacturer.length <= 120
    && typeof body.model === "string" && !!body.model.trim() && body.model.length <= 120
    && ["lpr_camera", "barrier", "ticket_machine", "qr_scanner", "sensor"].includes(body.deviceType)
    && Array.isArray(body.connectionTypes) && body.connectionTypes.length > 0
    && body.connectionTypes.every((value: unknown) => typeof value === "string" && ["LAN", "SERIAL", "USB", "GPIO", "VIRTUAL"].includes(value))
    && Array.isArray(body.protocols) && body.protocols.length > 0
    && body.protocols.every((value: unknown) => typeof value === "string" && !!value.trim() && value.length <= 80)
    && (body.firmwareMin == null || typeof body.firmwareMin === "string" && body.firmwareMin.length <= 80)
    && (body.firmwareMax == null || typeof body.firmwareMax === "string" && body.firmwareMax.length <= 80)
    && (body.documentationName == null || typeof body.documentationName === "string" && body.documentationName.length <= 200)
    && documentationUrlValid
    && (body.documentationReference == null || typeof body.documentationReference === "string" && body.documentationReference.length <= 200)
    && typeof body.active === "boolean"
    && (body.documentationSources === undefined || Array.isArray(body.documentationSources) && body.documentationSources.length <= 30
      && body.documentationSources.every((source: any) => source && typeof source.name === "string" && !!source.name.trim() && source.name.length <= 200
        && typeof source.url === "string" && source.url.length <= 1000 && isSafeDocumentationUrl(source.url.trim())
        && (source.reference == null || typeof source.reference === "string" && source.reference.length <= 200)
        && (source.firmwareMin == null || typeof source.firmwareMin === "string" && source.firmwareMin.length <= 80)
        && (source.firmwareMax == null || typeof source.firmwareMax === "string" && source.firmwareMax.length <= 80)
        && (!source.firmwareMin || !source.firmwareMax || compareVersions(source.firmwareMin, source.firmwareMax) !== null && compareVersions(source.firmwareMin, source.firmwareMax)! <= 0)));
}

function catalogDraft(body: any) {
  return {
    manufacturer: body.manufacturer.trim(),
    model: body.model.trim(),
    deviceType: body.deviceType,
    connectionTypes: body.connectionTypes,
    protocols: body.protocols.map((value: string) => value.trim()),
    firmwareMin: body.firmwareMin || null,
    firmwareMax: body.firmwareMax || null,
    documentationName: body.documentationSources !== undefined ? null : typeof body.documentationName === "string" ? body.documentationName.trim() || null : null,
    documentationUrl: body.documentationSources !== undefined ? null : typeof body.documentationUrl === "string" ? body.documentationUrl.trim() || null : null,
    documentationReference: body.documentationSources !== undefined ? null : typeof body.documentationReference === "string" ? body.documentationReference.trim() || null : null,
    active: body.active,
  };
}

type DocumentationDraft = {
  name: string;
  url: string;
  reference: string | null;
  firmwareMin: string | null;
  firmwareMax: string | null;
  sortOrder: number;
};

function documentationDraft(body: any): DocumentationDraft[] {
  if (Array.isArray(body.documentationSources)) return body.documentationSources.map((source: any, sortOrder: number) => ({
    name: source.name.trim(), url: source.url.trim(), reference: typeof source.reference === "string" ? source.reference.trim() || null : null,
    firmwareMin: source.firmwareMin || null, firmwareMax: source.firmwareMax || null, sortOrder,
  }));
  return body.documentationName && body.documentationUrl ? [{
    name: body.documentationName.trim(), url: body.documentationUrl.trim(), reference: body.documentationReference || null,
    firmwareMin: null, firmwareMax: null, sortOrder: 0,
  }] : [];
}

async function loadProfilesWithDocuments(executor: any = db) {
  const [profiles, documents] = await Promise.all([
    executor.select().from(deviceModelCatalogTable),
    executor.select().from(deviceModelDocumentationTable).orderBy(asc(deviceModelDocumentationTable.sortOrder), asc(deviceModelDocumentationTable.id)),
  ]);
  return profiles.map((profile: any) => {
    const documentationSources = documents.filter((document: any) => document.catalogId === profile.id);
    const legacySource = profile.documentationName && profile.documentationUrl ? [{
      name: profile.documentationName,
      url: profile.documentationUrl,
      reference: profile.documentationReference,
      firmwareMin: null,
      firmwareMax: null,
      checkStatus: profile.documentationCheckStatus,
      checkedAt: profile.documentationCheckedAt,
      checkMessage: profile.documentationCheckMessage,
    }] : [];
    return { ...profile, documentationSources: documentationSources.length ? documentationSources : legacySource };
  });
}

function impactFingerprint(rows: { deviceId: number; before: { status: string; issues: string[] }; after: { status: string; issues: string[] } }[]): string {
  return JSON.stringify([...rows].sort((a, b) => a.deviceId - b.deviceId).map(({ deviceId, before, after }) => ({ deviceId, before, after })));
}

router.get("/model-catalog", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Super Admin only." }); return; }
  const profiles = await loadProfilesWithDocuments();
  res.json(profiles.sort((a: any, b: any) => a.manufacturer.localeCompare(b.manufacturer) || a.model.localeCompare(b.model)));
});

router.post("/model-catalog", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Super Admin only." }); return; }
  const body = req.body ?? {};
  if (!isValidCatalogDraft(body)) { res.status(400).json({ error: "Thông tin model hoặc khả năng tương thích không hợp lệ." }); return; }
  const draft = catalogDraft(body);
  const [existing] = await db.select().from(deviceModelCatalogTable).where(and(
    eq(deviceModelCatalogTable.deviceType, draft.deviceType),
    eq(deviceModelCatalogTable.manufacturer, draft.manufacturer),
    eq(deviceModelCatalogTable.model, draft.model),
  )).limit(1);
  if (existing) { res.status(409).json({ error: "Model này đã có trong danh mục." }); return; }
  const [profile] = await db.insert(deviceModelCatalogTable).values({
    ...draft, updatedBy: req.auth.userId,
  }).returning();
  const documents = documentationDraft(body);
  if (documents.length) await db.insert(deviceModelDocumentationTable).values(documents.map((document: any) => ({ ...document, catalogId: profile.id })));
  await db.insert(deviceCompatibilityHistoryTable).values({
    catalogId: profile.id, eventType: "catalog_created", result: "recorded", note: "Tạo hồ sơ model tương thích.",
    afterSnapshot: { ...profile, documentationSources: documents }, actorUserId: req.auth.userId,
  });
  res.status(201).json({ ...profile, documentationSources: documents });
});

router.post("/model-catalog/:id/impact-preview", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Super Admin only." }); return; }
  const id = Number(req.params.id), body = req.body ?? {};
  if (!Number.isSafeInteger(id) || id < 1 || !isValidCatalogDraft(body)) { res.status(400).json({ error: "Thông tin xem trước không hợp lệ." }); return; }
  const [before] = await db.select().from(deviceModelCatalogTable).where(eq(deviceModelCatalogTable.id, id));
  if (!before) { res.status(404).json({ error: "Không tìm thấy hồ sơ model." }); return; }
  const draft = catalogDraft(body);
  const [duplicate] = await db.select({ id: deviceModelCatalogTable.id }).from(deviceModelCatalogTable).where(and(
    eq(deviceModelCatalogTable.deviceType, draft.deviceType),
    eq(deviceModelCatalogTable.manufacturer, draft.manufacturer),
    eq(deviceModelCatalogTable.model, draft.model),
  )).limit(1);
  if (duplicate && duplicate.id !== id) { res.status(409).json({ error: "Model này đã có trong danh mục." }); return; }
  const [profiles, devices, lots] = await Promise.all([
    loadProfilesWithDocuments(),
    db.select().from(devicesTable),
    db.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable),
  ]);
  const proposedProfile = { ...before, ...draft, documentationSources: documentationDraft(body) };
  const proposedCatalog = profiles.map((profile: any) => profile.id === id ? proposedProfile : profile);
  const lotNames = new Map(lots.map((lot) => [lot.id, lot.name]));
  const affectedDevices = devices.flatMap((device) => {
    const previous = getCompatibility(device, profiles);
    const proposed = getCompatibility(device, proposedCatalog);
    if (JSON.stringify([previous.status, previous.issues]) === JSON.stringify([proposed.status, proposed.issues])) return [];
    return [{
      deviceId: device.id, name: device.name, lotId: device.lotId,
      lotName: lotNames.get(device.lotId) ?? `Bãi #${device.lotId}`,
      laneCode: device.laneCode,
      before: { status: previous.status, issues: previous.issues },
      after: { status: proposed.status, issues: proposed.issues },
    }];
  });
  res.json({ catalogId: id, affectedDevices, affectedCount: affectedDevices.length, impactFingerprint: impactFingerprint(affectedDevices) });
});

router.put("/model-catalog/:id", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") { res.status(403).json({ error: "Super Admin only." }); return; }
  const id = Number(req.params.id), body = req.body ?? {};
  if (!Number.isSafeInteger(id) || id < 1 || !isValidCatalogDraft(body)) { res.status(400).json({ error: "Thông tin model không hợp lệ." }); return; }
  const draft = catalogDraft(body);
  const result = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(deviceModelCatalogTable).where(eq(deviceModelCatalogTable.id, id));
    if (!before) return { error: "not_found" as const };
    const [duplicate] = await tx.select({ id: deviceModelCatalogTable.id }).from(deviceModelCatalogTable).where(and(
      eq(deviceModelCatalogTable.deviceType, draft.deviceType),
      eq(deviceModelCatalogTable.manufacturer, draft.manufacturer),
      eq(deviceModelCatalogTable.model, draft.model),
    )).limit(1);
    if (duplicate && duplicate.id !== id) return { error: "duplicate" as const };
    const profiles = await loadProfilesWithDocuments(tx);
    const devices = await tx.select().from(devicesTable);
    const lots = await tx.select({ id: parkingLotsTable.id, name: parkingLotsTable.name }).from(parkingLotsTable);
    const proposedCatalog = profiles.map((profile: any) => profile.id === id ? { ...before, ...draft, documentationSources: documentationDraft(body) } : profile);
    const lotNames = new Map(lots.map((lot) => [lot.id, lot.name]));
    const impactFacts = devices.flatMap((device) => {
      const previous = getCompatibility(device, profiles), next = getCompatibility(device, proposedCatalog);
      return JSON.stringify([previous.status, previous.issues]) === JSON.stringify([next.status, next.issues]) ? [] : [{ device, previous, next }];
    });
    const fingerprint = impactFingerprint(impactFacts.map(({ device, previous, next }) => ({
      deviceId: device.id, before: { status: previous.status, issues: previous.issues }, after: { status: next.status, issues: next.issues },
    })));
    if (typeof body.expectedImpactFingerprint !== "string" || body.expectedImpactFingerprint !== fingerprint) return { error: "stale_preview" as const };
    const impacts = impactFacts.map(({ device, previous, next }) => ({
      deviceId: device.id, catalogId: id, eventType: "catalog_impact", result: next.status,
      note: `Model thay đổi: ${previous.status} → ${next.status}. ${next.issues.join(" ") || "Thiết bị vẫn tương thích."}`,
      beforeSnapshot: { compatibility: previous, deviceConfiguration: { type: device.type, vendor: device.vendor, model: device.model, connectionType: device.connectionType, protocol: device.protocol, firmwareVersion: device.firmwareVersion } },
      afterSnapshot: { compatibility: next, deviceConfiguration: { type: device.type, vendor: device.vendor, model: device.model, connectionType: device.connectionType, protocol: device.protocol, firmwareVersion: device.firmwareVersion }, lotName: lotNames.get(device.lotId) ?? null, laneCode: device.laneCode },
      actorUserId: req.auth!.userId,
    }));
    const documentationChanged = before.documentationUrl !== draft.documentationUrl;
    const [after] = await tx.update(deviceModelCatalogTable).set({
      ...draft,
      documentationCheckStatus: documentationChanged ? "unchecked" : before.documentationCheckStatus,
      documentationCheckedAt: documentationChanged ? null : before.documentationCheckedAt,
      documentationCheckMessage: documentationChanged ? null : before.documentationCheckMessage,
      updatedBy: req.auth!.userId,
      updatedAt: new Date(),
    }).where(eq(deviceModelCatalogTable.id, id)).returning();
    const existingDocuments = await tx.select().from(deviceModelDocumentationTable)
      .where(eq(deviceModelDocumentationTable.catalogId, id));
    await tx.delete(deviceModelDocumentationTable).where(eq(deviceModelDocumentationTable.catalogId, id));
    const documents = documentationDraft(body).map((document) => {
      const previous = existingDocuments.find((candidate: any) =>
        candidate.url === document.url && candidate.name === document.name);
      const legacyMatch = !previous && before.documentationUrl === document.url
        && before.documentationName === document.name;
      const previousStatus = previous?.checkStatus ?? (legacyMatch ? before.documentationCheckStatus : null);
      const previousCheckedAt = previous?.checkedAt ?? (legacyMatch ? before.documentationCheckedAt : null);
      const previousMessage = previous?.checkMessage ?? (legacyMatch ? before.documentationCheckMessage : null);
      const preserveResult = previousStatus && previousStatus !== "checking";
      return {
        ...document,
        ...(preserveResult ? {
          checkStatus: previousStatus,
          checkedAt: previousCheckedAt,
          checkMessage: previousMessage,
        } : {}),
        ...(!preserveResult ? { checkStatus: "unchecked", checkedAt: null, checkMessage: null } : {}),
      };
    });
    if (documents.length) await tx.insert(deviceModelDocumentationTable).values(documents.map((document: any) => ({ ...document, catalogId: id })));
    const beforeProfile = profiles.find((profile: any) => profile.id === id) ?? before;
    await tx.insert(deviceCompatibilityHistoryTable).values({
      catalogId: id, eventType: "catalog_updated", result: "recorded", note: `Cập nhật hồ sơ model; ảnh hưởng đến ${impacts.length} thiết bị.`,
      beforeSnapshot: beforeProfile, afterSnapshot: { ...after, documentationSources: documents }, actorUserId: req.auth!.userId,
    });
    if (impacts.length) await tx.insert(deviceCompatibilityHistoryTable).values(impacts);
    return { profile: { ...after, documentationSources: documents }, affectedCount: impacts.length };
  });
  if ("error" in result) {
    res.status(result.error === "not_found" ? 404 : 409).json({ error: result.error === "not_found" ? "Không tìm thấy hồ sơ model." : result.error === "duplicate" ? "Model này đã có trong danh mục." : "Danh sách thiết bị đã thay đổi sau bước xem trước. Hãy xem trước lại." });
    return;
  }
  res.json({ ...result.profile, impactRecordedCount: result.affectedCount });
});

router.get("/compatibility-history", async (req, res): Promise<void> => {
  const deviceId = req.query.deviceId ? Number(req.query.deviceId) : undefined;
  if (!req.auth || !["super_admin", "technical_admin"].includes(req.auth.role)) { res.status(403).json({ error: "Không đủ quyền." }); return; }
  if (deviceId && req.auth.role === "technical_admin") {
    const [device] = await db.select().from(devicesTable).where(eq(devicesTable.id, deviceId));
    if (!device || !req.auth.allowedLotIds.includes(device.lotId)) { res.status(404).json({ error: "Không tìm thấy thiết bị trong phạm vi." }); return; }
  }
  const deviceScope = req.auth.role === "technical_admin"
    ? await db.select({ id: devicesTable.id }).from(devicesTable).where(inArray(devicesTable.lotId, req.auth.allowedLotIds.length ? req.auth.allowedLotIds : [-1]))
    : [];
  const query = db.select().from(deviceCompatibilityHistoryTable);
  const rows = deviceId ? await query.where(eq(deviceCompatibilityHistoryTable.deviceId, deviceId)).orderBy(desc(deviceCompatibilityHistoryTable.createdAt)).limit(100)
    : await query.orderBy(desc(deviceCompatibilityHistoryTable.createdAt)).limit(200);
  res.json(req.auth.role === "super_admin" ? rows : rows.filter((row) => row.deviceId !== null && deviceScope.some((device) => device.id === row.deviceId)));
});

router.post("/:id/compatibility-confirmations", async (req, res): Promise<void> => {
  const id = Number(req.params.id), auth = req.auth, { note, result } = req.body ?? {};
  if (!auth || !["technical_admin", "super_admin"].includes(auth.role)) { res.status(403).json({ error: "Chỉ kỹ thuật viên được xác nhận." }); return; }
  if (!Number.isSafeInteger(id) || id < 1 || typeof note !== "string" || note.trim().length < 8 || note.length > 500 || !["compatible", "mismatch", "not_applicable"].includes(result)) {
    res.status(400).json({ error: "Ghi chú và kết quả xác nhận không hợp lệ." }); return;
  }
  const [device] = await db.select().from(devicesTable).where(eq(devicesTable.id, id));
  if (!device || (auth.role === "technical_admin" && !auth.allowedLotIds.includes(device.lotId))) { res.status(404).json({ error: "Không tìm thấy thiết bị trong phạm vi." }); return; }
  const profiles = await loadProfilesWithDocuments();
  const compatibility = getCompatibility(device, profiles);
  const [record] = await db.insert(deviceCompatibilityHistoryTable).values({
    deviceId: id, catalogId: compatibility.catalogId, eventType: "technical_confirmation", result,
    note: note.trim(), afterSnapshot: { observedCompatibility: compatibility, deviceConfiguration: { type: device.type, vendor: device.vendor, model: device.model, connectionType: device.connectionType, protocol: device.protocol, firmwareVersion: device.firmwareVersion } },
    actorUserId: auth.userId,
  }).returning();
  res.status(201).json(record);
});

router.get("/monitoring", async (req, res): Promise<void> => {
  try {
    const requestedLotId = Number(req.query.lotId);
    const lotId = req.auth?.role === "lot_admin" ? req.auth.parkingLotId
      : req.auth?.role === "technical_admin"
        ? Number.isInteger(requestedLotId) && requestedLotId > 0 ? req.auth.allowedLotIds.includes(requestedLotId) ? requestedLotId : null : req.auth.allowedLotIds.length === 1 ? req.auth.allowedLotIds[0] : null
        : req.auth?.role === "super_admin" && Number.isInteger(requestedLotId) && requestedLotId > 0 ? requestedLotId : null;
    if (!lotId) { res.status(403).json({ error: "A site-scoped account is required to view device monitoring." }); return; }
    if (req.auth?.role === "lot_admin" && requestedLotId && requestedLotId !== lotId) { res.status(403).json({ error: "Parking lot scope violation." }); return; }
    const devices = await db.select().from(devicesTable).where(eq(devicesTable.lotId, lotId)).orderBy(devicesTable.name);
    const observedAt = new Date(), windowStart = new Date(observedAt.getTime() - 24 * 60 * 60 * 1000);
    const logs = devices.length ? await db.select().from(deviceLogsTable).where(and(inArray(deviceLogsTable.deviceId, devices.map((device) => device.id)), gte(deviceLogsTable.createdAt, windowStart))).orderBy(desc(deviceLogsTable.createdAt)) : [];
    const activityByDevice = new Map<number, { eventCount24h: number; lastEventAt: Date | null; lastEventType: string | null; lastEventLevel: string | null }>();
    for (const log of logs) {
      const activity = activityByDevice.get(log.deviceId) ?? { eventCount24h: 0, lastEventAt: log.createdAt, lastEventType: log.eventType, lastEventLevel: log.level };
      activity.eventCount24h += 1; activityByDevice.set(log.deviceId, activity);
    }
    const workstations = devices.filter((device) => device.type === "ticket_machine" || device.type === "qr_scanner").map((device) => ({
      deviceId: device.id, deviceCode: device.deviceId, deviceName: device.name, deviceType: device.type,
      eventCount24h: activityByDevice.get(device.id)?.eventCount24h ?? 0, lastEventAt: activityByDevice.get(device.id)?.lastEventAt ?? null,
      lastEventType: activityByDevice.get(device.id)?.lastEventType ?? null, lastEventLevel: activityByDevice.get(device.id)?.lastEventLevel ?? null,
    }));
    const [lot] = await db.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId));
    res.json({ observedAt, windowStart, devices: devices.map((device) => ({ ...device, lotName: lot?.name ?? "" })), workstations });
  } catch (err) {
    req.log.error({ err }, "getDeviceMonitoring error");
    res.status(500).json({ error: "Could not load device monitoring data." });
  }
});

router.get("/", async (req, res) => {
  try {
    const query = ListDevicesQueryParams.safeParse(req.query);
    let devices = await db.select().from(devicesTable).orderBy(devicesTable.name);
    const lots = await db.select().from(parkingLotsTable);
    const modelProfiles = await loadProfilesWithDocuments();
    const lotMap = Object.fromEntries(lots.map((l) => [l.id, l.name]));
    if (req.auth?.role === "partner_admin") {
      const partnerLotIds = new Set(lots.filter((lot) => lot.partnerId === req.auth?.partnerId).map((lot) => lot.id));
      devices = devices.filter((device) => partnerLotIds.has(device.lotId));
    }
    if (req.auth?.role === "lot_admin") devices = devices.filter((d) => d.lotId === req.auth?.parkingLotId);
    if (req.auth?.role === "technical_admin") devices = devices.filter((d) => req.auth?.allowedLotIds.includes(d.lotId));
    if (query.data?.lotId) devices = devices.filter((d) => d.lotId === query.data!.lotId!);
    res.json(devices.map((d) => ({ ...d, lotName: lotMap[d.lotId] ?? "Unknown", compatibility: getCompatibility(d, modelProfiles) })));
  } catch (err) {
    req.log.error({ err }, "listDevices error"); res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const parsed = CreateDeviceBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error }); return; }
    const [device] = await db.insert(devicesTable).values(parsed.data).returning();
    const [lot] = await db.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, device.lotId));
    res.status(201).json({ ...device, lotName: lot?.name ?? "" });
  } catch (err) { req.log.error({ err }, "createDevice error"); res.status(500).json({ error: "Internal server error" }); }
});

router.put("/:id", async (req, res): Promise<void> => {
  try {
    const id = parseInt(req.params.id), parsed = CreateDeviceBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error }); return; }
    const [device] = await db.update(devicesTable).set(parsed.data).where(eq(devicesTable.id, id)).returning();
    if (!device) { res.status(404).json({ error: "Not found" }); return; }
    res.json({ ...device, lotName: "" });
  } catch (err) { req.log.error({ err }, "updateDevice error"); res.status(500).json({ error: "Internal server error" }); }
});

router.delete("/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await db.delete(devicesTable).where(eq(devicesTable.id, id));
    res.json({ success: true });
  } catch (err) { req.log.error({ err }, "deleteDevice error"); res.status(500).json({ error: "Internal server error" }); }
});

export default router;
