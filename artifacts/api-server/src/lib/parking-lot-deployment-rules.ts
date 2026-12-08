/**
 * Rules of the Site and Parking Lot deployment workflow, without database access so they can be unit tested.
 * lib/parking-lot-deployment.ts applies them: a Parking Model gives the lanes of a lot (step 3) and the device lines to
 * install (step 4); each line is then filled from the lot's Device Inventory (step 5).
 */
/** Same codes as parking-model-rules.ts; kept import-free so `node --experimental-strip-types` can test this file. */
const PARKING_MODEL_CODES = ["MODE_1", "MODE_2", "MODE_3", "MODE_4", "CUSTOM"] as const;

export type LaneRef = { laneKey: string; direction: "entry" | "exit"; index: number };

export type DeviceRequirementRow = {
  deviceTypeId?: unknown; mandatory?: unknown; quantityRule?: unknown; quantity?: unknown; scope?: unknown; profileId?: unknown;
};

export type CatalogEntry = { id: number; code: string; name: string; category?: string | null };

export type RequirementLine = {
  lineNo: number; deviceTypeRecordId: number | null; deviceTypeCode: string | null; deviceTypeName: string; deviceCategory: string | null;
  required: boolean; scope: "site" | "lot" | "lane"; laneKey: string | null; laneDirection: "entry" | "exit" | null;
  profileRecordId: number | null; profileName: string | null; compatibility: string | null;
};

export const MAX_LANES = 16;
export const MAX_REQUIREMENT_LINES = 400;

const positiveInt = (value: unknown) => {
  const number = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof number === "number" && Number.isInteger(number) && number > 0 ? number : null;
};

/**
 * Lane counts for a lot built from a model. Counts set on the model (part B) are fixed. Otherwise the Lane Mode's counts
 * apply, and a flexible Lane Mode (Multi-Lane, Dedicated…) or one without counts takes what was asked for, else what
 * the lot has, else 1 / 1.
 */
export function laneCountsFor(
  model: Record<string, unknown>, laneMode: Record<string, unknown> | null,
  requested: { entry?: unknown; exit?: unknown }, current: { entry: number; exit: number } | null,
) {
  const modelEntry = positiveInt(model.entryLanes);
  const modelExit = positiveInt(model.exitLanes);
  if (modelEntry !== null && modelExit !== null) {
    return { entry: Math.min(modelEntry, MAX_LANES), exit: Math.min(modelExit, MAX_LANES), flexible: false };
  }
  const modeEntry = positiveInt(laneMode?.entryLanes);
  const modeExit = positiveInt(laneMode?.exitLanes);
  const flexible = laneMode?.flexibleLanes === true || modeEntry === null || modeExit === null;
  const entry = (flexible ? positiveInt(requested.entry) ?? positiveInt(current?.entry) : null) ?? modelEntry ?? modeEntry ?? 1;
  const exit = (flexible ? positiveInt(requested.exit) ?? positiveInt(current?.exit) : null) ?? modelExit ?? modeExit ?? 1;
  return { entry: Math.min(entry, MAX_LANES), exit: Math.min(exit, MAX_LANES), flexible };
}

/** The lot's parking_mode: the built-in code itself (CUSTOM stays CUSTOM), else MODE_n when both directions have n (1–4) lanes, else CUSTOM. */
export function parkingModeFor(modelCode: string, entry: number, exit: number) {
  if (modelCode === "CUSTOM") return "CUSTOM";
  if ((PARKING_MODEL_CODES as readonly string[]).includes(modelCode) && modelCode !== "CUSTOM") {
    const lanes = Number(modelCode.slice(-1));
    if (entry === lanes && exit === lanes) return modelCode;
  }
  return entry === exit && entry >= 1 && entry <= 4 ? `MODE_${entry}` : "CUSTOM";
}

export function lanesOf(lotId: number, entry: number, exit: number): LaneRef[] {
  return [
    ...Array.from({ length: entry }, (_, i) => ({ laneKey: `${lotId}:entry:${i + 1}`, direction: "entry" as const, index: i + 1 })),
    ...Array.from({ length: exit }, (_, i) => ({ laneKey: `${lotId}:exit:${i + 1}`, direction: "exit" as const, index: i + 1 })),
  ];
}

export function laneName(laneKey: string | null) {
  const match = laneKey ? /:(entry|exit):(\d+)$/.exec(laneKey) : null;
  return match ? `${match[1] === "entry" ? "Làn vào" : "Làn ra"} ${match[2]}` : null;
}

/**
 * One line per device to install. Quantity rules: "Mỗi làn" (every lane), "Mỗi làn vào", "Mỗi làn ra", "Mỗi bãi",
 * "Mỗi Site" and "Cố định" (a fixed number for the lot). Rows of an unknown device type are skipped.
 */
export function expandDeviceRequirements(
  rows: unknown, lanes: LaneRef[], deviceTypes: Map<number, CatalogEntry>, profiles: Map<number, CatalogEntry>, compatibility: string | null,
): RequirementLine[] {
  if (!Array.isArray(rows)) return [];
  const lines: RequirementLine[] = [];
  for (const raw of rows as DeviceRequirementRow[]) {
    if (!raw || typeof raw !== "object") continue;
    const type = deviceTypes.get(Number(raw.deviceTypeId));
    if (!type) continue;
    const quantity = Math.min(positiveInt(raw.quantity) ?? 1, 20);
    const rule = typeof raw.quantityRule === "string" ? raw.quantityRule : "";
    const scopeText = typeof raw.scope === "string" ? raw.scope.toLowerCase() : "";
    const profile = profiles.get(Number(raw.profileId)) ?? null;
    const laneRule = rule === "Mỗi làn" ? lanes : rule === "Mỗi làn vào" ? lanes.filter((lane) => lane.direction === "entry")
      : rule === "Mỗi làn ra" ? lanes.filter((lane) => lane.direction === "exit")
      : !rule && scopeText === "lane" ? lanes : null;
    const targets: Array<{ scope: RequirementLine["scope"]; lane: LaneRef | null }> = laneRule
      ? laneRule.map((lane) => ({ scope: "lane", lane }))
      : [{ scope: rule === "Mỗi Site" || scopeText === "site" ? "site" : "lot", lane: null }];
    for (const target of targets) {
      for (let n = 0; n < quantity; n += 1) {
        if (lines.length >= MAX_REQUIREMENT_LINES) return lines;
        lines.push({
          lineNo: lines.length + 1, deviceTypeRecordId: type.id, deviceTypeCode: type.code, deviceTypeName: type.name,
          deviceCategory: type.category ?? null, required: raw.mandatory !== false, scope: target.scope,
          laneKey: target.lane?.laneKey ?? null, laneDirection: target.lane?.direction ?? null,
          profileRecordId: profile?.id ?? null, profileName: profile?.name ?? null, compatibility,
        });
      }
    }
  }
  return lines;
}

export type SlotPreview = { deviceTypeName: string; deviceTypeCode: string | null; deviceCategory: string | null; required: boolean; profileName: string | null };
export type StructurePreview = {
  gates: Array<{ direction: "entry" | "exit"; name: string; lanes: Array<{ index: number; name: string; slots: SlotPreview[] }> }>;
  lot: SlotPreview[]; site: SlotPreview[];
  localCore: SlotPreview[]; deviceGateway: SlotPreview[];
  totals: { lanes: number; slots: number; required: number };
};

/**
 * What a lot built from a model will get, as a tree: the entry gate with its lanes, the exit gate with its lanes, the
 * device slots of each lane, and the slots of the lot (Local Core, Device Gateway…) and of the Site. Slots are the
 * places to fill with real devices later (step 5), not devices.
 */
export function structurePreview(lines: RequirementLine[], lanes: LaneRef[]): StructurePreview {
  const slot = (line: RequirementLine): SlotPreview => ({
    deviceTypeName: line.deviceTypeName, deviceTypeCode: line.deviceTypeCode, deviceCategory: line.deviceCategory, required: line.required, profileName: line.profileName,
  });
  const gate = (direction: "entry" | "exit") => ({
    direction, name: direction === "entry" ? "Cổng vào" : "Cổng ra",
    lanes: lanes.filter((lane) => lane.direction === direction).map((lane) => ({
      index: lane.index, name: laneName(lane.laneKey) ?? lane.laneKey, slots: lines.filter((line) => line.laneKey === lane.laneKey).map(slot),
    })),
  });
  const lot = lines.filter((line) => line.scope === "lot").map(slot);
  return {
    gates: [gate("entry"), gate("exit")].filter((item) => item.lanes.length > 0),
    lot, site: lines.filter((line) => line.scope === "site").map(slot),
    localCore: lot.filter((item) => item.deviceCategory === "Edge computer"),
    deviceGateway: lot.filter((item) => item.deviceCategory === "Gateway"),
    totals: { lanes: lanes.length, slots: lines.length, required: lines.filter((line) => line.required).length },
  };
}

/** Which inventory a device line is filled from: rows of `devices` of these types, and/or Device Gateways. */
export function inventorySourceFor(category: string | null): { deviceTypes: string[]; gateways: boolean } {
  switch (category) {
    case "Camera": case "ANPR engine": return { deviceTypes: ["lpr_camera"], gateways: false };
    case "Barrier": return { deviceTypes: ["barrier"], gateways: false };
    case "Controller": return { deviceTypes: ["sensor"], gateways: true };
    case "Edge computer": case "Gateway": return { deviceTypes: [], gateways: true };
    case "Card reader": case "QR / barcode scanner": return { deviceTypes: ["qr_scanner", "ticket_machine"], gateways: false };
    case "Loop sensor": return { deviceTypes: ["sensor"], gateways: false };
    default: return { deviceTypes: ["lpr_camera", "barrier", "ticket_machine", "qr_scanner", "sensor"], gateways: false };
  }
}

type Assignment = { deviceTypeRecordId: number | null; deviceTypeName: string; laneKey: string | null; assignedDeviceId: number | null; assignedGatewayId: number | null; assignedBy: number | null; assignedAt: Date | null };

/**
 * When a model is applied again, devices already assigned stay on the line of the same device type and lane
 * (first come, first served), so re-generating never loses installation work.
 */
export function carryAssignments<T extends RequirementLine>(lines: T[], previous: Assignment[]) {
  const pool = previous.filter((row) => row.assignedDeviceId !== null || row.assignedGatewayId !== null);
  return lines.map((line) => {
    const index = pool.findIndex((row) => (row.deviceTypeRecordId ?? row.deviceTypeName) === (line.deviceTypeRecordId ?? line.deviceTypeName) && row.laneKey === line.laneKey);
    if (index < 0) return { ...line, assignedDeviceId: null, assignedGatewayId: null, assignedBy: null, assignedAt: null };
    const [kept] = pool.splice(index, 1);
    return { ...line, assignedDeviceId: kept.assignedDeviceId, assignedGatewayId: kept.assignedGatewayId, assignedBy: kept.assignedBy, assignedAt: kept.assignedAt };
  });
}

/** What a stock item of a Device Type becomes when installed: a `devices` row of this type, or a Device Gateway. */
export function stockInstallKind(deviceTypeCode: string | null, category: string | null):
  { kind: "gateway" } | { kind: "device"; type: "lpr_camera" | "barrier" | "ticket_machine" | "qr_scanner" | "sensor" } {
  switch (category) {
    case "Edge computer": case "Gateway": return { kind: "gateway" };
    case "Camera": case "ANPR engine": return { kind: "device", type: "lpr_camera" };
    case "Barrier": return { kind: "device", type: "barrier" };
    case "Card reader": return { kind: "device", type: "qr_scanner" };
    case "QR / barcode scanner": return { kind: "device", type: deviceTypeCode === "DT-TICKET" ? "ticket_machine" : "qr_scanner" };
    default: return { kind: "device", type: "sensor" };
  }
}

/** How a device on a lane line is wired to the lane: plate camera, overview camera, barrier, or nothing. */
export function laneRoleOf(deviceTypeCode: string | null, category: string | null): "anpr" | "overview" | "barrier" | "controller" | null {
  if (deviceTypeCode === "DT-ANPR" || category === "ANPR engine") return "anpr";
  if (category === "Camera") return "overview";
  if (category === "Barrier") return "barrier";
  if (category === "Controller") return "controller";
  return null;
}

/** A stock item fits a requirement line when it has the line's Device Type (by catalog record, else by code). */
export function stockFitsLine(stock: { deviceTypeRecordId: number | null; deviceTypeCode: string }, line: { deviceTypeRecordId: number | null; deviceTypeCode: string | null }) {
  if (stock.deviceTypeRecordId && line.deviceTypeRecordId) return stock.deviceTypeRecordId === line.deviceTypeRecordId;
  return Boolean(line.deviceTypeCode) && stock.deviceTypeCode === line.deviceTypeCode;
}

/** How a barrier opens when nothing was chosen yet: by the lane's network controller, else by its plate camera's relay, else by hand. */
export function barrierOpenMethod(lane: { controllerAddress: string | null; hasPlateCamera: boolean }) {
  if (lane.controllerAddress) return { connectionType: "network_controller", ipAddress: lane.controllerAddress };
  if (lane.hasPlateCamera) return { connectionType: "camera_relay", ipAddress: null };
  return { connectionType: "manual", ipAddress: null };
}
