import { eq, sql } from "drizzle-orm";
import { customersTable, vehiclesTable } from "@workspace/db";
import { compactPlate, compactPlateSql, digitsOnly, normalizePlate, type Executor } from "./cards/common";

/**
 * The customer behind a monthly pass (spec 11 §1: customers and vehicles are the shared master data).
 * Finds the customer by phone, or creates one, and attaches the plate to that customer when the vehicle has no owner
 * yet. Returns null when there is no usable phone: the pass then stays on its owner name only, as before.
 */
export async function passHolderCustomerId(ex: Executor, holder: {
  ownerName: string | null | undefined; ownerPhone: string | null | undefined; plateNumber: string; vehicleType: string; partnerId: number;
}): Promise<number | null> {
  const phone = digitsOnly(holder.ownerPhone);
  if (phone.length < 8) return null;
  const name = holder.ownerName?.trim() || null;
  let [customer] = await ex.select({ id: customersTable.id, name: customersTable.name }).from(customersTable)
    .where(sql`regexp_replace(coalesce(${customersTable.phone}, ''), '\\D', '', 'g') = ${phone}`).limit(1);
  if (!customer) {
    const sourceKey = `card-holder:phone:${phone}`;
    [customer] = await ex.insert(customersTable).values({ customerKind: "identified", name, phone: holder.ownerPhone!.trim(), sourceKey })
      .onConflictDoNothing().returning({ id: customersTable.id, name: customersTable.name });
    if (!customer) [customer] = await ex.select({ id: customersTable.id, name: customersTable.name }).from(customersTable).where(eq(customersTable.sourceKey, sourceKey)).limit(1);
    if (!customer) return null;
  } else if (!customer.name && name) {
    await ex.update(customersTable).set({ name }).where(eq(customersTable.id, customer.id));
  }
  const plate = normalizePlate(holder.plateNumber);
  if (compactPlate(plate).length >= 5) {
    const [vehicle] = await ex.select({ id: vehiclesTable.id, customerId: vehiclesTable.customerId }).from(vehiclesTable)
      .where(sql`${compactPlateSql(vehiclesTable.plateNumber)} = ${compactPlate(plate)}`).limit(1);
    if (!vehicle) {
      await ex.insert(vehiclesTable).values({
        plateNumber: plate, vehicleType: (["car", "motorbike", "truck", "bus", "bicycle"].includes(holder.vehicleType) ? holder.vehicleType : "car") as "car",
        ownerName: name, ownerPhone: holder.ownerPhone?.trim() || null, customerId: customer.id, partnerId: holder.partnerId, notes: "Tạo từ vé tháng.",
      }).onConflictDoNothing();
    } else if (!vehicle.customerId) {
      await ex.update(vehiclesTable).set({ customerId: customer.id, updatedAt: new Date() }).where(eq(vehiclesTable.id, vehicle.id));
    }
  }
  return customer.id;
}
