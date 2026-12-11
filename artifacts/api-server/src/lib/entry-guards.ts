import { and, eq, isNull, or, sql } from "drizzle-orm";
import { db, parkingSessionsTable, ticketsTable, vehicleBlacklistTable } from "@workspace/db";

export function normalizePlate(plate: string) {
  return plate.trim().toUpperCase();
}

/** Plate without separators: cameras and people write "30E-123.45", "30E12345" or "30E 123.45" for the same vehicle. */
export function compactPlate(plate: string) {
  return plate.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

/** SQL condition: the plate column is the same vehicle as `plate`, whatever separators either side uses. */
export function samePlate(column: unknown, plate: string) {
  return sql`regexp_replace(upper(coalesce(${column}, '')), '[^0-9A-Z]', '', 'g') = ${compactPlate(plate)}`;
}

/**
 * Checks that run before any vehicle is admitted:
 *  - the plate is not on the network-wide or this lot's watch list;
 *  - the plate does not already have an open session/ticket at this lot.
 * Returns an error message for the operator, or null when entry may proceed.
 */
export async function entryBlockReason(lotId: number, plateNumber: string): Promise<{ status: number; error: string; code: string } | null> {
  const plate = normalizePlate(plateNumber);
  const blacklisted = await blacklistBlockReason(lotId, plate);
  if (blacklisted) return blacklisted;
  const [openSession] = await db.select({ id: parkingSessionsTable.id }).from(parkingSessionsTable)
    .where(and(eq(parkingSessionsTable.lotId, lotId), samePlate(parkingSessionsTable.plateNumber, plate), eq(parkingSessionsTable.status, "active")))
    .limit(1);
  if (openSession) return { status: 409, code: "vehicle_already_inside", error: `Xe ${plate} đang có lượt gửi chưa kết thúc (#${openSession.id}) tại bãi này.` };
  const [openTicket] = await db.select({ id: ticketsTable.id, ticketNumber: ticketsTable.ticketNumber }).from(ticketsTable)
    .where(and(eq(ticketsTable.lotId, lotId), samePlate(ticketsTable.plateNumber, plate), eq(ticketsTable.status, "active"), eq(ticketsTable.ticketType, "hourly")))
    .limit(1);
  if (openTicket) return { status: 409, code: "vehicle_already_inside", error: `Xe ${plate} đang có vé lượt chưa kết thúc (${openTicket.ticketNumber}) tại bãi này.` };
  return null;
}

/** Watch-list check only (used where the Local Core store already rejects duplicates). */
export async function blacklistBlockReason(lotId: number, plateNumber: string): Promise<{ status: number; error: string; code: string } | null> {
  const plate = normalizePlate(plateNumber);
  const [blocked] = await db.select({ reason: vehicleBlacklistTable.reason }).from(vehicleBlacklistTable)
    .where(and(samePlate(vehicleBlacklistTable.plateNumber, plate), or(isNull(vehicleBlacklistTable.lotId), eq(vehicleBlacklistTable.lotId, lotId))))
    .limit(1);
  return blocked
    ? { status: 409, code: "vehicle_blacklisted", error: `Xe ${plate} đang trong danh sách cảnh báo: ${blocked.reason}. Liên hệ quản lý bãi trước khi cho vào.` }
    : null;
}
