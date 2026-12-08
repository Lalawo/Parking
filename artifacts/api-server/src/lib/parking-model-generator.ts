/**
 * Generates a Parking Model from Parking Lot Type + Lane Type (lane mode), optionally with a Parking Operation Model,
 * without database access so it can be unit tested. Lot type × the 11 Lane Types of the matrix gives the catalog
 * RES-01 "Residential – 1 IN + 1 OUT" … MIX-11 (lib/parking-model-matrix.ts keeps it in step with the Lane Types each
 * lot type enables); the operation method (ANPR, RFID, QR, Ticket…) is configured in the model afterwards, or picked
 * in the generator (POST …/model-draft) for a variant such as RES-01-ANPR.
 */
export type CatalogRecord = { id: number; code: string; name: string; attributes: Record<string, unknown> };

export type GeneratorInput = {
  lotType: CatalogRecord; laneMode: CatalogRecord; operationModel: CatalogRecord | null;
  /** Category of each device type the template names (by record id), to drop barrier lines on free-flow lanes. */
  deviceCategories: Map<number, string | null>;
  /** Device lines (record ids resolved) of a model without operation model: the lane structure (BASE_DEVICE_TEMPLATE). */
  baseTemplate?: Array<Record<string, unknown>>;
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
export function isFreeFlow(laneMode: CatalogRecord, operationModel: CatalogRecord | null) {
  const barrier = `${text(laneMode.attributes.barrier) ?? ""} ${text(operationModel?.attributes.barrierRequirement) ?? ""}`.toLowerCase();
  return barrier.includes("không barie") || barrier.includes("không dùng barie");
}

/** Position of a lane mode in the 11 Lane Types of the matrix (1–99), or null outside the matrix. */
export function matrixNoOf(laneMode: CatalogRecord) {
  const value = positiveInt(laneMode.attributes.matrixNo);
  return value !== null && value < 100 ? value : null;
}

/** Short label of a lot type in model names: its modelLabel, else its name without "Parking" and alternatives ("Apartment / Condominium Parking" → "Apartment"). */
export function lotTypeLabel(lotType: CatalogRecord) {
  return text(lotType.attributes.modelLabel) ?? (lotType.name.split("/")[0].replace(/\s+Parking$/i, "").trim() || lotType.name);
}

const operationShort = (operationModel: CatalogRecord) => codePart(text(operationModel.attributes.shortCode) ?? operationModel.code.replace(/^OM-/i, ""));

/**
 * Proposed code: lot type prefix and matrix number, RES-01 … RES-11, with the operation short code for a variant
 * (RES-01-ANPR). Lane modes outside the matrix: prefix, operation, lane layout (COM-ANPR-1BIDIR).
 */
export function modelCodeFor(lotType: CatalogRecord, laneMode: CatalogRecord, operationModel: CatalogRecord | null = null) {
  const prefix = codePart(text(lotType.attributes.modelPrefix) ?? lotType.code);
  const short = operationModel ? operationShort(operationModel) : "";
  const matrixNo = matrixNoOf(laneMode);
  if (matrixNo !== null) return [prefix, String(matrixNo).padStart(2, "0"), short].filter(Boolean).join("-").slice(0, 60);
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

/** Proposed name: "Residential – 1 IN + 1 OUT", with the operation method for a variant ("Commercial – 1 IN + 1 OUT · ANPR"). */
export function modelNameFor(lotType: CatalogRecord, laneMode: CatalogRecord, operationModel: CatalogRecord | null = null) {
  const base = `${lotTypeLabel(lotType)} – ${laneMode.name}`;
  if (!operationModel) return base.slice(0, 200);
  const operation = text(operationModel.attributes.shortCode) ?? operationModel.name.split("·")[0].trim();
  const label = operation === "HYBRID" ? "ANPR + RFID" : operation === "FREEFLOW" ? "Free-flow" : operation === "MULTI" ? "Multi-Mode"
    : operation === "MANUAL" ? "Manual" : operation === "TICKET" ? "Ticket" : operation;
  return `${base} · ${label}`.slice(0, 200);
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
 * The Parking Model attributes for a lot type and lane mode, with or without an operation model: lanes from the lane
 * mode, wheel groups from the lot type; workflow, access and device lines from the operation model's template, or
 * the lane structure (baseTemplate) when there is none. No barrier, loop and controller lines on free-flow lanes.
 */
export function generateParkingModel(input: GeneratorInput, takenCodes: Iterable<string> = []): GeneratedModel {
  const { lotType, laneMode, operationModel } = input;
  const op = operationModel?.attributes ?? {};
  const lanes = fixedLanes(laneMode);
  const freeFlow = isFreeFlow(laneMode, operationModel);
  const template = operationModel
    ? Array.isArray(op.deviceTemplate) ? op.deviceTemplate as Array<Record<string, unknown>> : []
    : input.baseTemplate ?? [];
  const deviceRequirements = template
    .filter((row) => row && typeof row === "object" && !(freeFlow && BARRIER_CATEGORIES.has(input.deviceCategories.get(Number(row.deviceTypeId)) ?? "")))
    .map((row) => ({
      deviceTypeId: Number(row.deviceTypeId) || null, mandatory: row.mandatory !== false, quantityRule: text(row.quantityRule) ?? "Mỗi làn",
      quantity: positiveInt(row.quantity) ?? 1, scope: text(row.scope) ?? "Lane", profileId: Number(row.profileId) || null,
    }))
    .filter((row) => row.deviceTypeId !== null);
  const typeName = text(lotType.attributes.nameVi) ?? lotType.name;
  const attributes: Record<string, unknown> = {
    description: operationModel
      ? [text(op.description), `Bố trí làn: ${laneMode.name}.`].filter(Boolean).join(" ")
      : `${typeName}, bố trí làn ${laneMode.name}. Phương thức vận hành (ANPR, RFID, QR, Ticket…) cấu hình riêng trong model.`,
    summary: text(op.suitableFor) ?? text(lotType.attributes.characteristics),
    parkingLotTypeId: lotType.id,
    vehicleGroupIds: ids(lotType.attributes.vehicleGroupIds),
    laneModeId: laneMode.id,
    operationModelId: operationModel?.id ?? null,
    entryFlow: text(op.entryFlow), exitFlow: text(op.exitFlow), exceptionFlow: text(op.exceptionFlow),
    feeModel: text(op.feeModel), paymentFlow: text(op.paymentFlow), offlineMode: "Local Core xếp hàng rồi đồng bộ",
    entryLanes: lanes?.entry ?? null, exitLanes: lanes?.exit ?? null,
    laneDirection: text(laneMode.attributes.layout),
    accessControlMode: freeFlow ? "Free-flow (không barie)" : text(op.accessControlMode),
    accessMethodIds: ids(op.accessMethodIds),
    barrierRequirement: freeFlow ? "Không dùng barie (free-flow)" : operationModel ? text(op.barrierRequirement) : "Bắt buộc mỗi làn",
    accessValidation: text(op.accessValidation),
    deviceRequirements,
    compatibilityProtocols: Array.isArray(op.compatibilityProtocols) ? (op.compatibilityProtocols as unknown[]).filter((item) => typeof item === "string") : [],
    deploymentMode: deploymentModeFor(lanes),
    generatedFrom: { parkingLotTypeId: lotType.id, laneModeId: laneMode.id, operationModelId: operationModel?.id ?? null },
    releaseNote: `Sinh từ ${[lotType.code, laneMode.code, operationModel?.code].filter(Boolean).join(" + ")}.`,
  };
  for (const key of Object.keys(attributes)) if (attributes[key] === null) delete attributes[key];
  return {
    code: uniqueCode(modelCodeFor(lotType, laneMode, operationModel), takenCodes),
    name: modelNameFor(lotType, laneMode, operationModel),
    attributes,
  };
}

const idsOf = (value: unknown) => Array.isArray(value) ? value.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0) : null;

/**
 * Whether a model is offered when creating a lot: its Lane Type is one its Parking Lot Type enables (`laneModeIds`).
 * Models without lot type or lane type, and lot types that never had the setting, are always offered.
 */
export function modelEnabled(model: Record<string, unknown>, lotTypes: Map<number, Record<string, unknown>>) {
  const lotType = lotTypes.get(Number(model.parkingLotTypeId));
  const enabled = lotType ? idsOf(lotType.laneModeIds) : null;
  const laneModeId = Number(model.laneModeId);
  if (!enabled || !(laneModeId > 0)) return true;
  return enabled.includes(laneModeId);
}

/**
 * Lot type × Lane Type pairs of the matrix that still need their model: the lane type is enabled on the lot type
 * and no matrix model (`matrix: true`, any status, archived included) exists for the pair.
 */
export function matrixPairsToCreate(lotTypes: CatalogRecord[], laneModes: CatalogRecord[], models: Array<{ attributes: Record<string, unknown> }>) {
  const existing = new Set(models.filter((model) => model.attributes.matrix === true)
    .map((model) => `${Number(model.attributes.parkingLotTypeId)}:${Number(model.attributes.laneModeId)}`));
  const byId = new Map(laneModes.map((mode) => [mode.id, mode]));
  const pairs: Array<{ lotType: CatalogRecord; laneMode: CatalogRecord }> = [];
  for (const lotType of lotTypes) {
    for (const laneModeId of idsOf(lotType.attributes.laneModeIds) ?? []) {
      const laneMode = byId.get(laneModeId);
      if (laneMode && !existing.has(`${lotType.id}:${laneMode.id}`)) pairs.push({ lotType, laneMode });
    }
  }
  return pairs;
}
