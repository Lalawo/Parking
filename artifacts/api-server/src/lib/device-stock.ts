import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  camerasTable, db, deviceStockTable, devicesTable, iotGatewaysTable, parkingGatesTable, parkingLotDeviceRequirementsTable, platformMasterRecordsTable,
} from "@workspace/db";
import { parseCameraAddress } from "./lane-equipment";
import { barrierOpenMethod, laneRoleOf, stockInstallKind } from "./parking-lot-deployment-rules";

/**
 * Device stock (Kho thiết bị) and lane wiring.
 *  - Devices bought are declared once, with their Device Type, before any lot exists.
 *  - Step 5 of the deployment installs a stock item on a requirement line of the same Device Type.
 *  - A device put on a lane line is wired to the lane: a plate camera becomes the lane's ANPR camera (with its plate
 *    link), a barrier becomes the lane's barrier, so the lane works once the required devices are assigned.
 */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Line = typeof parkingLotDeviceRequirementsTable.$inferSelect;
type Device = typeof devicesTable.$inferSelect;

export class StockError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const text = (value: unknown, max = 200) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new StockError(400, "Dữ liệu không hợp lệ.");
  const trimmed = value.trim();
  if (trimmed.length > max) throw new StockError(400, `Tối đa ${max} ký tự.`);
  return trimmed || null;
};

export type StockInput = {
  deviceTypeRecordId?: unknown; name?: unknown; vendor?: unknown; model?: unknown; serialNumber?: unknown; macAddress?: unknown;
  ipAddress?: unknown; port?: unknown; protocol?: unknown; firmwareVersion?: unknown; note?: unknown;
};

async function stockValues(input: StockInput, current?: typeof deviceStockTable.$inferSelect) {
  const typeId = input.deviceTypeRecordId === undefined && current ? current.deviceTypeRecordId : Number(input.deviceTypeRecordId);
  const [type] = typeId && Number.isSafeInteger(typeId) && typeId > 0
    ? await db.select().from(platformMasterRecordsTable).where(and(
      eq(platformMasterRecordsTable.id, typeId), eq(platformMasterRecordsTable.moduleKey, "device-type"),
    )).limit(1)
    : [];
  if (!type) throw new StockError(400, "Chọn loại thiết bị trong danh mục Device Type.");
  const category = typeof (type.attributes as Record<string, unknown>)?.category === "string" ? String((type.attributes as Record<string, unknown>).category) : null;
  const serialNumber = text(input.serialNumber, 120);
  const port = input.port === undefined || input.port === null || input.port === "" ? null : Number(input.port);
  if (port !== null && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new StockError(400, "Cổng phải từ 1 đến 65535.");
  const ipAddress = text(input.ipAddress, 120);
  if (ipAddress && !/^[A-Za-z0-9.:-]+$/.test(ipAddress)) throw new StockError(400, "Địa chỉ IP chỉ gồm số, chữ, dấu chấm, hai chấm, gạch ngang.");
  if (stockInstallKind(type.code, category).kind === "gateway" && !serialNumber) {
    throw new StockError(400, `${type.name} cần số serial (dùng để ghép Device Gateway).`);
  }
  return {
    deviceTypeRecordId: type.id, deviceTypeCode: type.code, deviceTypeName: type.name, deviceCategory: category,
    name: text(input.name) ?? `${type.name}${serialNumber ? ` ${serialNumber}` : ""}`,
    vendor: text(input.vendor, 120), model: text(input.model, 120), serialNumber, macAddress: text(input.macAddress, 60),
    ipAddress, port, protocol: text(input.protocol, 60), firmwareVersion: text(input.firmwareVersion, 60), note: text(input.note, 1000),
  };
}

async function serialTaken(serial: string | null, exceptStockId?: number) {
  if (!serial) return false;
  const [stock] = await db.select({ id: deviceStockTable.id }).from(deviceStockTable)
    .where(and(eq(deviceStockTable.serialNumber, serial), exceptStockId ? sql`${deviceStockTable.id} <> ${exceptStockId}` : sql`true`)).limit(1);
  if (stock) return true;
  const [device] = await db.select({ id: devicesTable.id }).from(devicesTable).where(eq(devicesTable.serialNumber, serial)).limit(1);
  if (device) return true;
  const [gateway] = await db.select({ id: iotGatewaysTable.id }).from(iotGatewaysTable).where(eq(iotGatewaysTable.serialNumber, serial)).limit(1);
  return Boolean(gateway);
}

export async function listStock(filter: { status?: string; deviceTypeCode?: string }) {
  const conditions = [];
  if (filter.status === "in_stock" || filter.status === "installed") conditions.push(eq(deviceStockTable.status, filter.status));
  if (filter.deviceTypeCode) conditions.push(eq(deviceStockTable.deviceTypeCode, filter.deviceTypeCode));
  return db.select().from(deviceStockTable).where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(deviceStockTable.status), desc(deviceStockTable.createdAt)).limit(2000);
}

export async function registerStock(input: StockInput, actorUserId: number | null) {
  const values = await stockValues(input);
  if (await serialTaken(values.serialNumber)) throw new StockError(409, `Số serial ${values.serialNumber} đã có trong hệ thống.`);
  const [row] = await db.insert(deviceStockTable).values({ ...values, createdBy: actorUserId }).returning();
  return row;
}

export async function updateStock(id: number, input: StockInput) {
  const [current] = await db.select().from(deviceStockTable).where(eq(deviceStockTable.id, id)).limit(1);
  if (!current) throw new StockError(404, "Không tìm thấy thiết bị trong kho.");
  if (current.status !== "in_stock") throw new StockError(409, "Thiết bị đã lắp vào bãi; sửa ở Device Inventory của bãi.");
  const values = await stockValues({ ...current, ...input }, current);
  if (await serialTaken(values.serialNumber, id)) throw new StockError(409, `Số serial ${values.serialNumber} đã có trong hệ thống.`);
  const [row] = await db.update(deviceStockTable).set({ ...values, updatedAt: new Date() }).where(eq(deviceStockTable.id, id)).returning();
  return row;
}

export async function deleteStock(id: number) {
  const [row] = await db.delete(deviceStockTable).where(and(eq(deviceStockTable.id, id), eq(deviceStockTable.status, "in_stock"))).returning();
  if (!row) throw new StockError(409, "Chỉ xóa được thiết bị còn trong kho.");
  return row;
}

/** Installs a stock item in a lot for a requirement line: creates the lot's device (or Device Gateway) from it. */
export async function installStock(tx: Tx, stockId: number, lotId: number, line: Line) {
  const [stock] = await tx.select().from(deviceStockTable).where(eq(deviceStockTable.id, stockId)).for("update").limit(1);
  if (!stock) throw new StockError(404, "Không tìm thấy thiết bị trong kho.");
  if (stock.status !== "in_stock") throw new StockError(409, "Thiết bị này đã được lắp ở bãi khác.");
  const fits = (stock.deviceTypeRecordId && line.deviceTypeRecordId) ? stock.deviceTypeRecordId === line.deviceTypeRecordId : stock.deviceTypeCode === line.deviceTypeCode;
  if (!fits) throw new StockError(400, `Thiết bị trong kho là ${stock.deviceTypeName}, dòng này cần ${line.deviceTypeName}.`);
  const install = stockInstallKind(stock.deviceTypeCode, stock.deviceCategory);
  const now = new Date();
  if (install.kind === "gateway") {
    const [gateway] = await tx.insert(iotGatewaysTable).values({
      lotId, name: stock.name, serialNumber: stock.serialNumber!, ipAddress: stock.ipAddress, macAddress: stock.macAddress, model: stock.model,
      ...(stock.vendor ? { manufacturer: stock.vendor } : {}), ...(stock.firmwareVersion ? { firmwareVersion: stock.firmwareVersion } : {}),
      status: "offline",
    }).onConflictDoNothing().returning();
    if (!gateway) throw new StockError(409, `Số serial ${stock.serialNumber} đã là một Device Gateway.`);
    await tx.update(deviceStockTable).set({ status: "installed", installedGatewayId: gateway.id, installedLotId: lotId, installedAt: now, updatedAt: now })
      .where(eq(deviceStockTable.id, stock.id));
    return { gatewayId: gateway.id, deviceId: null };
  }
  if (stock.serialNumber) {
    const [taken] = await tx.select({ id: devicesTable.id }).from(devicesTable).where(eq(devicesTable.serialNumber, stock.serialNumber)).limit(1);
    if (taken) throw new StockError(409, `Số serial ${stock.serialNumber} đã là thiết bị của một bãi.`);
  }
  // Protocol and port not declared on the item come from the line's default Device Profile (Parking Model part C).
  const [profile] = line.profileRecordId
    ? await tx.select().from(platformMasterRecordsTable).where(eq(platformMasterRecordsTable.id, line.profileRecordId)).limit(1) : [];
  const profileAttributes = (profile?.attributes ?? {}) as Record<string, unknown>;
  const profilePort = Number(profileAttributes.port);
  const [device] = await tx.insert(devicesTable).values({
    deviceId: `STK-${String(stock.id).padStart(6, "0")}`, name: stock.name, type: install.type, lotId,
    vendor: stock.vendor, model: stock.model, serialNumber: stock.serialNumber, ipAddress: stock.ipAddress,
    port: stock.port ?? (Number.isInteger(profilePort) && profilePort > 0 ? profilePort : null),
    protocol: stock.protocol ?? (typeof profileAttributes.protocol === "string" && profileAttributes.protocol ? profileAttributes.protocol : null),
    connectionType: stock.ipAddress ? "LAN" : null, firmwareVersion: stock.firmwareVersion, status: "offline",
  }).returning();
  await tx.update(deviceStockTable).set({ status: "installed", installedDeviceId: device.id, installedLotId: lotId, installedAt: now, updatedAt: now })
    .where(eq(deviceStockTable.id, stock.id));
  return { deviceId: device.id, gatewayId: null };
}

const laneIndex = (laneKey: string) => Number(laneKey.split(":")[2]) || 1;

/**
 * Wires a device on a lane line to the lane, so the lane works: a plate camera becomes the lane's ANPR camera (the
 * camera then sends plates to its plate link), an overview camera is attached to the lane, a barrier becomes the
 * lane's barrier with an opening method. Returns what was wired, for the log.
 */
export async function wireLaneDevice(tx: Tx, lotId: number, line: Line, device: Device) {
  if (line.scope !== "lane" || !line.laneKey) return null;
  const [gate] = await tx.select().from(parkingGatesTable).where(and(eq(parkingGatesTable.lotId, lotId), eq(parkingGatesTable.laneKey, line.laneKey))).limit(1);
  if (!gate) return null;
  const direction = gate.gateType === "exit" ? "exit" as const : "entry" as const;
  await tx.update(devicesTable).set({ laneCode: line.laneKey, laneDirection: direction }).where(eq(devicesTable.id, device.id));
  const role = laneRoleOf(line.deviceTypeCode, line.deviceCategory);
  if ((role === "anpr" || role === "overview") && device.type === "lpr_camera") {
    const plate = role === "anpr";
    const cameras = await tx.select().from(camerasTable).where(eq(camerasTable.lotId, lotId));
    const existing = cameras.find((camera) => camera.deviceId === device.id)
      ?? cameras.find((camera) => camera.gateId === gate.id && camera.deviceId === null
        && (plate ? camera.lprEnabled && camera.position === direction : camera.position === "overview" || camera.position === "monitoring"));
    const address = device.ipAddress ? parseCameraAddress(device.ipAddress) : null;
    const values = {
      gateId: gate.id, deviceId: device.id, name: `${gate.name} · ${plate ? "Camera biển số" : "Camera toàn cảnh"}`,
      position: plate ? direction : "overview" as const, lprEnabled: plate, aiEnabled: plate,
      ipAddress: device.ipAddress ?? existing?.ipAddress ?? null, manufacturer: device.vendor ?? existing?.manufacturer ?? null, model: device.model ?? existing?.model ?? null,
      rtspUrl: existing?.rtspUrl ?? (address?.candidates[0]?.startsWith("rtsp") ? address.candidates[0] : null),
    };
    const camera = existing
      ? (await tx.update(camerasTable).set(values).where(eq(camerasTable.id, existing.id)).returning())[0]
      : (await tx.insert(camerasTable).values({ ...values, lotId, status: "offline" }).returning())[0];
    if (plate) await tx.update(parkingGatesTable).set({ cameraId: camera.id }).where(eq(parkingGatesTable.id, gate.id));
    return { lane: line.laneKey, camera: camera.id, plate };
  }
  if (role === "barrier" && device.type === "barrier") {
    await tx.update(parkingGatesTable).set({ deviceId: device.id }).where(eq(parkingGatesTable.id, gate.id));
    if (!device.connectionType || device.connectionType === "LAN") {
      const laneLines = await tx.select().from(parkingLotDeviceRequirementsTable)
        .where(and(eq(parkingLotDeviceRequirementsTable.lotId, lotId), eq(parkingLotDeviceRequirementsTable.laneKey, line.laneKey)));
      const controllerIds = laneLines.filter((row) => laneRoleOf(row.deviceTypeCode, row.deviceCategory) === "controller" && row.assignedDeviceId).map((row) => row.assignedDeviceId!);
      const [controller] = controllerIds.length
        ? await tx.select().from(devicesTable).where(and(inArray(devicesTable.id, controllerIds), isNotNull(devicesTable.ipAddress))).limit(1) : [];
      const hasPlateCamera = laneLines.some((row) => laneRoleOf(row.deviceTypeCode, row.deviceCategory) === "anpr" && row.assignedDeviceId);
      const method = barrierOpenMethod({ controllerAddress: controller?.ipAddress ?? null, hasPlateCamera });
      await tx.update(devicesTable).set({
        connectionType: method.connectionType, protocol: method.connectionType,
        ...(method.ipAddress && !device.ipAddress ? { ipAddress: method.ipAddress } : {}),
      }).where(eq(devicesTable.id, device.id));
    }
    return { lane: line.laneKey, barrier: device.id };
  }
  return null;
}

/** Undoes wireLaneDevice when a device is taken off a line: the camera leaves the lane, the exit lane gets its manual barrier back. */
export async function unwireLaneDevice(tx: Tx, lotId: number, line: Line, deviceId: number) {
  if (line.scope !== "lane" || !line.laneKey) return;
  const [gate] = await tx.select().from(parkingGatesTable).where(and(eq(parkingGatesTable.lotId, lotId), eq(parkingGatesTable.laneKey, line.laneKey))).limit(1);
  if (!gate) return;
  const cameras = await tx.select().from(camerasTable).where(and(eq(camerasTable.lotId, lotId), eq(camerasTable.deviceId, deviceId)));
  for (const camera of cameras) {
    await tx.update(camerasTable).set({ gateId: null, lprEnabled: false, status: "maintenance" }).where(eq(camerasTable.id, camera.id));
    if (gate.cameraId === camera.id) await tx.update(parkingGatesTable).set({ cameraId: null }).where(eq(parkingGatesTable.id, gate.id));
  }
  if (gate.deviceId === deviceId) {
    const [manual] = gate.gateType === "exit"
      ? await tx.select({ id: devicesTable.id }).from(devicesTable).where(eq(devicesTable.deviceId, `LOT-${lotId}-BARRIER-OUT-${laneIndex(line.laneKey)}`)).limit(1)
      : [];
    await tx.update(parkingGatesTable).set({ deviceId: manual?.id ?? null }).where(eq(parkingGatesTable.id, gate.id));
  }
}
