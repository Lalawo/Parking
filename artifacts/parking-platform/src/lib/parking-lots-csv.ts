import type { CreateParkingLotRequest, ParkingLot } from "@workspace/api-client-react";
import { PARKING_MODEL_CODES } from "@/lib/parking-models";

export const PARKING_LOT_CSV_HEADERS = [
  "id", "name", "address", "city", "partnerId", "partnerName", "capacity", "carCapacity",
  "motorbikeCapacity", "siteType", "parkingMode", "deploymentMode", "paymentMode",
  "entryLaneCount", "exitLaneCount", "openingHour", "closingHour", "status",
  "latitude", "longitude", "googleMapsUrl", "notes", "simulationCode", "createdAt",
] as const;

const siteTypes = new Set([
  "residential", "shopping_mall", "university", "factory", "hospital", "airport",
  "bus_terminal", "hotel", "urban_parking", "independent_parking_lot", "other",
]);
const parkingModes = new Set<string>(PARKING_MODEL_CODES);
const deploymentModes = new Set(["SINGLE_LOCAL", "SITE_CORE_EDGE", "HIGH_AVAILABILITY", "MULTI_SITE"]);
const paymentModes = new Set(["cash", "qr", "cash_qr"]);

export function parseParkingLotCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (quoted) throw new Error("Tệp CSV có dấu ngoặc kép chưa đóng.");
  if (cell.length || row.length) {
    row.push(cell);
    if (row.some((value) => value.trim() !== "")) rows.push(row);
  }
  return rows;
}

function numberValue(value: string | undefined, label: string, rowNumber: number, options: { required?: boolean; min?: number; max?: number } = {}) {
  const trimmed = value?.trim() ?? "";
  if (!trimmed && !options.required) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || (options.min !== undefined && parsed < options.min) || (options.max !== undefined && parsed > options.max)) {
    throw new Error(`Dòng ${rowNumber}: cột ${label} không phải số nguyên hợp lệ.`);
  }
  return parsed;
}

function decimalValue(value: string | undefined, label: string, rowNumber: number) {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) throw new Error(`Dòng ${rowNumber}: cột ${label} không phải số hợp lệ.`);
  return parsed;
}

export function parseParkingLotImport(text: string): CreateParkingLotRequest[] {
  const [headerRow, ...rows] = parseParkingLotCsv(text);
  if (!headerRow?.length) throw new Error("Tệp CSV đang trống.");
  const headers = headerRow.map((header) => header.trim());
  const required = ["name", "address", "city", "partnerId", "carCapacity", "motorbikeCapacity", "siteType", "parkingMode", "entryLaneCount", "exitLaneCount", "openingHour", "closingHour"];
  const missing = required.filter((header) => !headers.includes(header));
  if (missing.length) throw new Error(`Thiếu cột bắt buộc: ${missing.join(", ")}.`);
  if (!rows.length) throw new Error("Tệp CSV không có dòng dữ liệu.");

  return rows.map((values, index) => {
    const rowNumber = index + 2;
    const record = Object.fromEntries(headers.map((header, column) => [header, values[column] ?? ""])) as Record<string, string>;
    const requiredText = (key: string) => {
      const value = record[key]?.trim();
      if (!value) throw new Error(`Dòng ${rowNumber}: chưa có ${key}.`);
      return value;
    };
    const siteType = requiredText("siteType");
    const parkingMode = requiredText("parkingMode");
    const deploymentMode = record.deploymentMode?.trim() || "SINGLE_LOCAL";
    const paymentMode = record.paymentMode?.trim() || "cash_qr";
    if (!siteTypes.has(siteType)) throw new Error(`Dòng ${rowNumber}: siteType không hợp lệ.`);
    if (!parkingModes.has(parkingMode)) throw new Error(`Dòng ${rowNumber}: parkingMode không hợp lệ.`);
    if (!deploymentModes.has(deploymentMode)) throw new Error(`Dòng ${rowNumber}: deploymentMode không hợp lệ.`);
    if (!paymentModes.has(paymentMode)) throw new Error(`Dòng ${rowNumber}: paymentMode không hợp lệ.`);

    const carCapacity = numberValue(record.carCapacity, "carCapacity", rowNumber, { required: true, min: 0 })!;
    const motorbikeCapacity = numberValue(record.motorbikeCapacity, "motorbikeCapacity", rowNumber, { required: true, min: 0 })!;
    const entryLaneCount = numberValue(record.entryLaneCount, "entryLaneCount", rowNumber, { required: true, min: 1, max: 16 })!;
    const exitLaneCount = numberValue(record.exitLaneCount, "exitLaneCount", rowNumber, { required: true, min: 1, max: 16 })!;
    const latitude = decimalValue(record.latitude, "latitude", rowNumber);
    const longitude = decimalValue(record.longitude, "longitude", rowNumber);
    if ((latitude === undefined) !== (longitude === undefined)) {
      throw new Error(`Dòng ${rowNumber}: cần nhập cả latitude và longitude hoặc để trống cả hai.`);
    }
    if (latitude !== undefined && (latitude < -90 || latitude > 90)) throw new Error(`Dòng ${rowNumber}: latitude phải từ -90 đến 90.`);
    if (longitude !== undefined && (longitude < -180 || longitude > 180)) throw new Error(`Dòng ${rowNumber}: longitude phải từ -180 đến 180.`);

    return {
      name: requiredText("name"),
      address: requiredText("address"),
      city: requiredText("city"),
      partnerId: numberValue(record.partnerId, "partnerId", rowNumber, { required: true, min: 1 })!,
      capacity: carCapacity + motorbikeCapacity,
      carCapacity,
      motorbikeCapacity,
      siteType: siteType as CreateParkingLotRequest["siteType"],
      parkingMode: parkingMode as CreateParkingLotRequest["parkingMode"],
      deploymentMode: deploymentMode as CreateParkingLotRequest["deploymentMode"],
      paymentMode: paymentMode as CreateParkingLotRequest["paymentMode"],
      entryLaneCount,
      exitLaneCount,
      openingHour: requiredText("openingHour"),
      closingHour: requiredText("closingHour"),
      ...(latitude !== undefined ? { latitude, longitude } : {}),
      ...(record.googleMapsUrl?.trim() ? { googleMapsUrl: record.googleMapsUrl.trim() } : {}),
    };
  });
}

export function parkingLotCsvRows(lots: ParkingLot[]) {
  return lots.map((lot) => {
    const row = lot as ParkingLot & Record<string, unknown>;
    return PARKING_LOT_CSV_HEADERS.map((header) => {
      if (header === "partnerName") return row.partnerName ?? "";
      return row[header] as string | number | null | undefined;
    });
  });
}
