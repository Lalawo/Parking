import { and, eq } from "drizzle-orm";
import { cardWarehousesTable, parkingLotsTable, partnersTable, type CardWarehouse } from "@workspace/db";
import { fail, type Executor } from "./common";

/** Warehouses are created on demand: one platform, one per partner, one per site (TQ-13). */
export async function ensurePlatformWarehouse(ex: Executor): Promise<CardWarehouse> {
  const [existing] = await ex.select().from(cardWarehousesTable).where(eq(cardWarehousesTable.locationType, "PLATFORM")).limit(1);
  if (existing) return existing;
  await ex.insert(cardWarehousesTable).values({ code: "KHO-NEN-TANG", name: "Kho thẻ nền tảng", locationType: "PLATFORM" }).onConflictDoNothing();
  const [created] = await ex.select().from(cardWarehousesTable).where(eq(cardWarehousesTable.locationType, "PLATFORM")).limit(1);
  return created;
}

export async function ensurePartnerWarehouse(ex: Executor, partnerId: number): Promise<CardWarehouse> {
  const where = and(eq(cardWarehousesTable.locationType, "PARTNER"), eq(cardWarehousesTable.partnerId, partnerId));
  const [existing] = await ex.select().from(cardWarehousesTable).where(where).limit(1);
  if (existing) return existing;
  const [partner] = await ex.select({ id: partnersTable.id, name: partnersTable.companyName }).from(partnersTable).where(eq(partnersTable.id, partnerId)).limit(1);
  if (!partner) fail(404, "Không tìm thấy đối tác.", "PARTNER_NOT_FOUND");
  await ex.insert(cardWarehousesTable).values({
    code: `KHO-DT-${partnerId}`, name: `Kho thẻ đối tác · ${partner.name}`, locationType: "PARTNER", partnerId,
  }).onConflictDoNothing();
  const [created] = await ex.select().from(cardWarehousesTable).where(where).limit(1);
  return created;
}

export async function ensureSiteWarehouse(ex: Executor, lotId: number): Promise<CardWarehouse> {
  const where = and(eq(cardWarehousesTable.locationType, "SITE"), eq(cardWarehousesTable.lotId, lotId));
  const [existing] = await ex.select().from(cardWarehousesTable).where(where).limit(1);
  if (existing) return existing;
  const [lot] = await ex.select({ id: parkingLotsTable.id, name: parkingLotsTable.name, partnerId: parkingLotsTable.partnerId, address: parkingLotsTable.address })
    .from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  if (!lot) fail(404, "Không tìm thấy bãi xe.", "LOT_NOT_FOUND");
  await ex.insert(cardWarehousesTable).values({
    code: `KHO-BAI-${lotId}`, name: `Kho thẻ bãi · ${lot.name}`, locationType: "SITE", partnerId: lot.partnerId, lotId, address: lot.address,
  }).onConflictDoNothing();
  const [created] = await ex.select().from(cardWarehousesTable).where(where).limit(1);
  return created;
}

export async function loadWarehouse(ex: Executor, warehouseId: number): Promise<CardWarehouse> {
  const [warehouse] = await ex.select().from(cardWarehousesTable).where(eq(cardWarehousesTable.id, warehouseId)).limit(1);
  if (!warehouse) fail(404, "Không tìm thấy kho thẻ.", "WAREHOUSE_NOT_FOUND");
  return warehouse;
}

export const WAREHOUSE_TYPE_LABELS: Record<string, string> = { PLATFORM: "Kho nền tảng", PARTNER: "Kho đối tác", SITE: "Kho bãi" };

/**
 * Valid stock flows (TQ-21): platform → partner/site, partner → own sites, returns upwards
 * (site → own partner or platform, partner → platform). Never sideways between partners.
 */
export async function assertDistributionRoute(ex: Executor, from: CardWarehouse, to: CardWarehouse) {
  if (from.id === to.id) fail(400, "Kho xuất và kho nhận phải khác nhau.", "SAME_WAREHOUSE");
  if (from.status !== "active" || to.status !== "active") fail(409, "Kho đang ngừng hoạt động.", "WAREHOUSE_INACTIVE");
  const key = `${from.locationType}>${to.locationType}`;
  if (key === "PLATFORM>PARTNER" || key === "PLATFORM>SITE" || key === "PARTNER>PLATFORM" || key === "SITE>PLATFORM") return;
  if (key === "PARTNER>SITE" || key === "SITE>PARTNER") {
    const partnerWarehouse = from.locationType === "PARTNER" ? from : to;
    const siteWarehouse = from.locationType === "SITE" ? from : to;
    const [lot] = await ex.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, siteWarehouse.lotId!)).limit(1);
    if (lot?.partnerId === partnerWarehouse.partnerId) return;
    fail(400, "Đối tác chỉ phân bổ cho bãi của chính mình.", "ROUTE_NOT_ALLOWED");
  }
  fail(400, "Không phân bổ ngang giữa hai đối tác hoặc hai bãi. Chuyển qua kho cấp trên.", "ROUTE_NOT_ALLOWED");
}
