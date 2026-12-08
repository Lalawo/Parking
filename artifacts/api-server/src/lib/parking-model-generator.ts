/**
 * Generates a Parking Model from Parking Lot Type + Lane Type (lane mode) + Parking Operation Model, without database
 * access so it can be unit tested. Super Admin then only sets the code and name (both proposed here) and may edit
 * anything before saving. lib/parking-lot-deployment.ts loads the records and calls it (POST …/model-draft); the seed
 * uses it for the example models of each parking lot type.
 */
export type CatalogRecord = { id: number; code: string; name: string; attributes: Record<string, unknown> };

export type GeneratorInput = {
  lotType: CatalogRecord; laneMode: CatalogRecord; operationModel: CatalogRecord;
  /** Category of each device type the template names (by record id), to drop barrier lines on free-flow lanes. */
  deviceCategories: Map<number, string | null>;
};

export type GeneratedModel = { code: string; name: string; attributes: Record<string, unknown> };

const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const positiveInt = (value: unknown) => {
  const number = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof number === "number" && Number.isInteger(number) && number > 0 ? number : null;
};
const ids = (value: unknown) => Array.isArray(value) ? value.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0) : [];
const codePart = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Fixed lane counts of a lane mode, or null when the counts are chosen per lot (flexible or not set). */
export function fixedLanes(laneMode: CatalogRecord) {
  const entry = positiveInt(laneMode.attributes.entryLanes);
  const exit = positiveInt(laneMode.attributes.exitLanes);
  return laneMode.attributes.flexibleLanes === true || entry === null || exit === null ? null : { entry, exit };
}

/** Free-flow lanes: the lane mode has no barrier, or the operation model works without one. */
export function isFreeFlow(laneMode: CatalogRecord, operationModel: CatalogRecord) {
  const barrier = `${text(laneMode.attributes.barrier) ?? ""} ${text(operationModel.attributes.barrierRequirement) ?? ""}`.toLowerCase();
  return barrier.includes("không barie") || barrier.includes("không dùng barie");
}

/** Proposed code: lot type prefix, operation short code, lane layout, e.g. COM-ANPR-1IN1OUT. */
export function modelCodeFor(lotType: CatalogRecord, laneMode: CatalogRecord, operationModel: CatalogRecord) {
  const prefix = codePart(text(lotType.attributes.modelPrefix) ?? lotType.code);
  const short = codePart(text(operationModel.attributes.shortCode) ?? operationModel.code.replace(/^OM-/i, ""));
  const lanes = fixedLanes(laneMode);
  let suffix = codePart(text(laneMode.attributes.codeSuffix) ?? (lanes ? `${lanes.entry}IN${lanes.exit}OUT` : "CUSTOM"));
  if (suffix === short) suffix = lanes ? `${lanes.entry}IN${lanes.exit}OUT` : "STD";
  return [prefix, short, suffix].filter(Boolean).join("-").slice(0, 60);
}

/** `code`, else `code-2`, `code-3`… : the first one not taken (case-insensitive). */
export function uniqueCode(code: string, taken: Iterable<string>) {
  const used = new Set([...taken].map((item) => item.toUpperCase()));
  if (!used.has(code.toUpperCase())) return code;
  for (let n = 2; ; n += 1) {
    const candidate = `${code}-${n}`;
    if (!used.has(candidate.toUpperCase())) return candidate;
  }
}

/** Proposed name, e.g. "Commercial ANPR · 1 Entry / 1 Exit". */
export function modelNameFor(lotType: CatalogRecord, laneMode: CatalogRecord, operationModel: CatalogRecord) {
  const type = lotType.name.replace(/\s+Parking$/i, "").trim() || lotType.name;
  const operation = text(operationModel.attributes.shortCode) ?? operationModel.name.split("·")[0].trim();
  const label = operation === "HYBRID" ? "ANPR + RFID" : operation === "FREEFLOW" ? "Free-flow" : operation === "MULTI" ? "Multi-Mode"
    : operation === "MANUAL" ? "Manual" : operation === "TICKET" ? "Ticket" : operation;
  return `${type} ${label} · ${laneMode.name}`.slice(0, 200);
}

const DEPLOYMENT = {
  single: "SINGLE_LOCAL · Một máy tại bãi",
  edge: "SITE_CORE_EDGE · Máy trung tâm + máy tại làn",
  ha: "HIGH_AVAILABILITY · Dự phòng (HA)",
};
/** One Local Core machine up to 2 lanes, Site Core + Edge up to 8, redundant cores beyond; flexible lanes start at Site Core + Edge. */
export function deploymentModeFor(lanes: { entry: number; exit: number } | null) {
  if (!lanes) return DEPLOYMENT.edge;
  const total = lanes.entry + lanes.exit;
  return total <= 2 ? DEPLOYMENT.single : total <= 8 ? DEPLOYMENT.edge : DEPLOYMENT.ha;
}

const BARRIER_CATEGORIES = new Set(["Barrier", "Loop sensor", "Controller"]);

/**
 * The Parking Model attributes for a lot type, lane mode and operation model: workflow and access from the operation
 * model, lanes from the lane mode, wheel groups from the lot type, device lines from the operation model's template
 * (without barrier, loop and controller lines on free-flow lanes).
 */
export function generateParkingModel(input: GeneratorInput, takenCodes: Iterable<string> = []): GeneratedModel {
  const { lotType, laneMode, operationModel } = input;
  const op = operationModel.attributes;
  const lanes = fixedLanes(laneMode);
  const freeFlow = isFreeFlow(laneMode, operationModel);
  const template = Array.isArray(op.deviceTemplate) ? op.deviceTemplate as Array<Record<string, unknown>> : [];
  const deviceRequirements = template
    .filter((row) => row && typeof row === "object" && !(freeFlow && BARRIER_CATEGORIES.has(input.deviceCategories.get(Number(row.deviceTypeId)) ?? "")))
    .map((row) => ({
      deviceTypeId: Number(row.deviceTypeId) || null, mandatory: row.mandatory !== false, quantityRule: text(row.quantityRule) ?? "Mỗi làn",
      quantity: positiveInt(row.quantity) ?? 1, scope: text(row.scope) ?? "Lane", profileId: Number(row.profileId) || null,
    }))
    .filter((row) => row.deviceTypeId !== null);
  const attributes: Record<string, unknown> = {
    description: [text(op.description), `Bố trí làn: ${laneMode.name}.`].filter(Boolean).join(" "),
    summary: text(op.suitableFor) ?? text(lotType.attributes.characteristics),
    parkingLotTypeId: lotType.id,
    vehicleGroupIds: ids(lotType.attributes.vehicleGroupIds),
    laneModeId: laneMode.id,
    operationModelId: operationModel.id,
    entryFlow: text(op.entryFlow), exitFlow: text(op.exitFlow), exceptionFlow: text(op.exceptionFlow),
    feeModel: text(op.feeModel), paymentFlow: text(op.paymentFlow), offlineMode: "Local Core xếp hàng rồi đồng bộ",
    entryLanes: lanes?.entry ?? null, exitLanes: lanes?.exit ?? null,
    laneDirection: text(laneMode.attributes.layout),
    accessControlMode: freeFlow ? "Free-flow (không barie)" : text(op.accessControlMode),
    accessMethodIds: ids(op.accessMethodIds),
    barrierRequirement: freeFlow ? "Không dùng barie (free-flow)" : text(op.barrierRequirement),
    accessValidation: text(op.accessValidation),
    deviceRequirements,
    compatibilityProtocols: Array.isArray(op.compatibilityProtocols) ? (op.compatibilityProtocols as unknown[]).filter((item) => typeof item === "string") : [],
    deploymentMode: deploymentModeFor(lanes),
    generatedFrom: { parkingLotTypeId: lotType.id, laneModeId: laneMode.id, operationModelId: operationModel.id },
    releaseNote: `Sinh từ ${lotType.code} + ${laneMode.code} + ${operationModel.code}.`,
  };
  for (const key of Object.keys(attributes)) if (attributes[key] === null) delete attributes[key];
  return {
    code: uniqueCode(modelCodeFor(lotType, laneMode, operationModel), takenCodes),
    name: modelNameFor(lotType, laneMode, operationModel),
    attributes,
  };
}
