import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, or, gt, sql } from "drizzle-orm";
import { z } from "zod";
import {
  customersTable, organizationsTable, staffTable, vehicleBlacklistTable, vehiclesTable, CARD_TARGET_TYPES,
} from "@workspace/db";
import { compactPlate, compactPlateSql, digitsOnly, fail, normalizePlate, when, type Executor } from "./common";

/**
 * Card holders are the platform's existing master data (TQ-02, "do not duplicate customer/vehicle"):
 * customers, vehicles, organizations, staff. This module only creates a customer/vehicle when none exists,
 * then reuses its id.
 */
export const subjectInputSchema = z.object({
  targetType: z.enum(CARD_TARGET_TYPES),
  customerId: z.number().int().positive().optional(),
  holderName: z.string().trim().max(160).optional(),
  holderPhone: z.string().trim().max(32).optional(),
  holderEmail: z.string().trim().max(254).optional(),
  apartmentCode: z.string().trim().max(60).optional(),
  employeeCode: z.string().trim().max(60).optional(),
  employerOrganizationId: z.number().int().positive().optional(),
  vehicleId: z.number().int().positive().optional(),
  plateNumber: z.string().trim().max(24).optional(),
  vehicleType: z.enum(["motorbike", "car", "truck", "bus", "bicycle"]).optional(),
  organizationId: z.number().int().positive().optional(),
  staffId: z.number().int().positive().optional(),
});
export type SubjectInput = z.infer<typeof subjectInputSchema>;

export type ResolvedSubject = {
  targetType: string;
  customerId: number | null;
  vehicleId: number | null;
  organizationId: number | null;
  staffId: number | null;
  holderName: string | null;
  holderPhone: string | null;
  plateNumber: string | null;
  vehicleType: string | null;
  apartmentCode: string | null;
  employeeCode: string | null;
  employerOrganizationId: number | null;
  created: string[];
};

const PERSON_TARGETS = ["CUSTOMER", "RESIDENT", "EMPLOYEE", "VISITOR"];

export async function plateBlacklisted(ex: Executor, plate: string, lotId: number | null, partnerId: number | null): Promise<string | null> {
  const compact = compactPlate(plate);
  if (!compact) return null;
  const [vehicle] = await ex.select({ id: vehiclesTable.id }).from(vehiclesTable)
    .where(and(sql`${compactPlateSql(vehiclesTable.plateNumber)} = ${compact}`, eq(vehiclesTable.isBlacklisted, true))).limit(1);
  if (vehicle) return "Xe nằm trong danh sách cấm của hệ thống.";
  const [entry] = await ex.select({ reason: vehicleBlacklistTable.reason }).from(vehicleBlacklistTable).where(and(
    sql`${compactPlateSql(vehicleBlacklistTable.plateNumber)} = ${compact}`,
    or(isNull(vehicleBlacklistTable.expiresAt), gt(vehicleBlacklistTable.expiresAt, new Date())),
    lotId ? or(isNull(vehicleBlacklistTable.lotId), eq(vehicleBlacklistTable.lotId, lotId)) : isNull(vehicleBlacklistTable.lotId),
    partnerId ? or(isNull(vehicleBlacklistTable.partnerId), eq(vehicleBlacklistTable.partnerId, partnerId)) : isNull(vehicleBlacklistTable.partnerId),
  )).limit(1);
  return entry ? `Xe nằm trong danh sách cấm: ${entry.reason}` : null;
}

async function findOrCreateVehicle(ex: Executor, input: { plateNumber: string; vehicleType?: string; partnerId: number; ownerName?: string | null; ownerPhone?: string | null; customerId?: number | null }, created: string[]) {
  const plate = normalizePlate(input.plateNumber);
  if (compactPlate(plate).length < 5) fail(400, "Biển số không hợp lệ.", "PLATE_INVALID");
  const [existing] = await ex.select().from(vehiclesTable).where(sql`${compactPlateSql(vehiclesTable.plateNumber)} = ${compactPlate(plate)}`).limit(1);
  if (existing) return existing;
  const [vehicle] = await ex.insert(vehiclesTable).values({
    plateNumber: plate,
    vehicleType: (input.vehicleType ?? "motorbike") as "motorbike",
    partnerId: input.partnerId,
    ownerName: input.ownerName ?? null,
    ownerPhone: input.ownerPhone ?? null,
    customerId: input.customerId ?? null,
    notes: "Tạo từ module cấp thẻ.",
  }).onConflictDoNothing().returning();
  if (vehicle) {
    created.push(`vehicle:${vehicle.id}`);
    return vehicle;
  }
  const [raced] = await ex.select().from(vehiclesTable).where(eq(vehiclesTable.plateNumber, plate)).limit(1);
  if (!raced) fail(409, "Không tạo được hồ sơ xe.", "VEHICLE_CREATE_FAILED");
  return raced;
}

async function findOrCreateCustomer(ex: Executor, input: SubjectInput, created: string[]) {
  const name = input.holderName?.trim() || null;
  const phone = digitsOnly(input.holderPhone);
  if (phone) {
    const [existing] = await ex.select().from(customersTable)
      .where(sql`regexp_replace(coalesce(${customersTable.phone}, ''), '\\D', '', 'g') = ${phone}`).limit(1);
    if (existing) {
      if (!existing.name && name) await ex.update(customersTable).set({ name }).where(eq(customersTable.id, existing.id));
      return existing;
    }
  }
  if (!name || name.length < 2) fail(400, "Nhập họ tên người sử dụng thẻ (ít nhất 2 ký tự) hoặc chọn khách hàng có sẵn.", "HOLDER_NAME_REQUIRED");
  if (input.targetType !== "VISITOR" && phone.length < 8) fail(400, "Nhập số điện thoại hợp lệ của người sử dụng thẻ.", "HOLDER_PHONE_REQUIRED");
  const sourceKey = phone ? `card-holder:phone:${phone}` : `card-holder:${randomUUID()}`;
  const [customer] = await ex.insert(customersTable).values({
    customerKind: phone ? "identified" : "anonymous",
    name, phone: input.holderPhone?.trim() || null, email: input.holderEmail?.trim() || null, sourceKey,
  }).onConflictDoNothing().returning();
  if (customer) {
    created.push(`customer:${customer.id}`);
    return customer;
  }
  const [raced] = await ex.select().from(customersTable).where(eq(customersTable.sourceKey, sourceKey)).limit(1);
  if (!raced) fail(409, "Không tạo được hồ sơ khách hàng.", "CUSTOMER_CREATE_FAILED");
  return raced;
}

/** Resolves the subject of an issuance/assignment/entitlement, creating customer/vehicle master data only when missing. */
export async function resolveSubject(ex: Executor, input: SubjectInput, lot: { id: number; partnerId: number }): Promise<ResolvedSubject> {
  const created: string[] = [];
  const base: ResolvedSubject = {
    targetType: input.targetType, customerId: null, vehicleId: null, organizationId: null, staffId: null,
    holderName: input.holderName?.trim() || null, holderPhone: input.holderPhone?.trim() || null,
    plateNumber: input.plateNumber ? normalizePlate(input.plateNumber) : null, vehicleType: input.vehicleType ?? null,
    apartmentCode: input.apartmentCode?.trim() || null, employeeCode: input.employeeCode?.trim() || null,
    employerOrganizationId: input.employerOrganizationId ?? null, created,
  };
  if (PERSON_TARGETS.includes(input.targetType)) {
    if (input.targetType === "RESIDENT" && !base.apartmentCode) fail(400, "Thẻ cư dân cần mã căn hộ.", "APARTMENT_REQUIRED");
    if (input.targetType === "EMPLOYEE" && !base.employeeCode && !base.employerOrganizationId) {
      fail(400, "Thẻ nhân viên cần mã nhân viên hoặc doanh nghiệp chủ quản.", "EMPLOYEE_REQUIRED");
    }
    let customer;
    if (input.customerId) {
      [customer] = await ex.select().from(customersTable).where(eq(customersTable.id, input.customerId)).limit(1);
      if (!customer) fail(404, "Không tìm thấy khách hàng.", "CUSTOMER_NOT_FOUND");
    } else {
      customer = await findOrCreateCustomer(ex, input, created);
    }
    base.customerId = customer.id;
    base.holderName = customer.name ?? base.holderName;
    base.holderPhone = customer.phone ?? base.holderPhone;
    if (base.employerOrganizationId) {
      const [organization] = await ex.select({ id: organizationsTable.id }).from(organizationsTable).where(eq(organizationsTable.id, base.employerOrganizationId)).limit(1);
      if (!organization) fail(404, "Không tìm thấy doanh nghiệp chủ quản.", "ORGANIZATION_NOT_FOUND");
    }
    if (base.plateNumber) {
      const blocked = await plateBlacklisted(ex, base.plateNumber, lot.id, lot.partnerId);
      if (blocked) fail(409, blocked, "VEHICLE_BLACKLISTED");
      await findOrCreateVehicle(ex, { plateNumber: base.plateNumber, vehicleType: base.vehicleType ?? undefined, partnerId: lot.partnerId, ownerName: base.holderName, ownerPhone: base.holderPhone, customerId: customer.id }, created);
    }
    return base;
  }
  if (input.targetType === "VEHICLE") {
    let vehicle;
    if (input.vehicleId) {
      [vehicle] = await ex.select().from(vehiclesTable).where(eq(vehiclesTable.id, input.vehicleId)).limit(1);
      if (!vehicle) fail(404, "Không tìm thấy xe.", "VEHICLE_NOT_FOUND");
    } else {
      if (!input.plateNumber) fail(400, "Thẻ xe cần biển số.", "PLATE_REQUIRED");
      vehicle = await findOrCreateVehicle(ex, { plateNumber: input.plateNumber, vehicleType: input.vehicleType, partnerId: lot.partnerId, ownerName: base.holderName, ownerPhone: base.holderPhone }, created);
    }
    // TQ-44: a card may only point at a real vehicle that is not blacklisted.
    const blocked = vehicle.isBlacklisted ? "Xe nằm trong danh sách cấm của hệ thống." : await plateBlacklisted(ex, vehicle.plateNumber, lot.id, lot.partnerId);
    if (blocked) fail(409, blocked, "VEHICLE_BLACKLISTED");
    return { ...base, vehicleId: vehicle.id, plateNumber: vehicle.plateNumber, vehicleType: vehicle.vehicleType, holderName: base.holderName ?? vehicle.ownerName };
  }
  if (input.targetType === "BUSINESS") {
    if (!input.organizationId) fail(400, "Chọn doanh nghiệp.", "ORGANIZATION_REQUIRED");
    const [organization] = await ex.select().from(organizationsTable).where(eq(organizationsTable.id, input.organizationId)).limit(1);
    if (!organization) fail(404, "Không tìm thấy doanh nghiệp.", "ORGANIZATION_NOT_FOUND");
    if (organization.status !== "active") fail(409, "Doanh nghiệp chưa ở trạng thái hoạt động.", "ORGANIZATION_INACTIVE");
    if (base.plateNumber) {
      const blocked = await plateBlacklisted(ex, base.plateNumber, lot.id, lot.partnerId);
      if (blocked) fail(409, blocked, "VEHICLE_BLACKLISTED");
    }
    return { ...base, organizationId: organization.id, holderName: organization.organizationName, holderPhone: organization.contactPhone };
  }
  if (!input.staffId) fail(400, "Chọn nhân sự bãi.", "STAFF_REQUIRED");
  const [member] = await ex.select().from(staffTable).where(eq(staffTable.id, input.staffId)).limit(1);
  if (!member) fail(404, "Không tìm thấy nhân sự.", "STAFF_NOT_FOUND");
  if (member.status !== "active") fail(409, "Nhân sự không còn hoạt động.", "STAFF_INACTIVE");
  if (member.partnerId && member.partnerId !== lot.partnerId) fail(403, "Nhân sự thuộc đối tác khác.", "SCOPE_DENIED");
  return { ...base, staffId: member.id, holderName: member.name, holderPhone: member.phone, employeeCode: member.employeeId };
}

export function subjectColumns(subject: Pick<ResolvedSubject, "targetType" | "customerId" | "vehicleId" | "organizationId" | "staffId">) {
  return {
    targetType: subject.targetType,
    customerId: subject.customerId,
    vehicleId: subject.vehicleId,
    organizationId: subject.organizationId,
    staffId: subject.staffId,
  };
}

/** Readable holder names for a list of rows that carry subject ids. */
export async function holderNames(ex: Executor, rows: Array<{ customerId: number | null; vehicleId: number | null; organizationId: number | null; staffId: number | null }>) {
  const ids = (key: "customerId" | "vehicleId" | "organizationId" | "staffId") => [...new Set(rows.map((row) => row[key]).filter((id): id is number => id !== null))];
  const [customers, vehicles, organizations, staff] = await Promise.all([
    when(ids("customerId").length > 0, () => ex.select({ id: customersTable.id, name: customersTable.name, phone: customersTable.phone }).from(customersTable).where(inArray(customersTable.id, ids("customerId")))),
    when(ids("vehicleId").length > 0, () => ex.select({ id: vehiclesTable.id, plateNumber: vehiclesTable.plateNumber, ownerName: vehiclesTable.ownerName, vehicleType: vehiclesTable.vehicleType }).from(vehiclesTable).where(inArray(vehiclesTable.id, ids("vehicleId")))),
    when(ids("organizationId").length > 0, () => ex.select({ id: organizationsTable.id, name: organizationsTable.organizationName }).from(organizationsTable).where(inArray(organizationsTable.id, ids("organizationId")))),
    when(ids("staffId").length > 0, () => ex.select({ id: staffTable.id, name: staffTable.name, employeeId: staffTable.employeeId }).from(staffTable).where(inArray(staffTable.id, ids("staffId")))),
  ]);
  return (row: { customerId: number | null; vehicleId: number | null; organizationId: number | null; staffId: number | null }) => {
    if (row.customerId) {
      const customer = customers.find((item) => item.id === row.customerId);
      return { name: customer?.name ?? `Khách hàng #${row.customerId}`, phone: customer?.phone ?? null, plateNumber: null as string | null };
    }
    if (row.vehicleId) {
      const vehicle = vehicles.find((item) => item.id === row.vehicleId);
      return { name: vehicle ? `${vehicle.plateNumber}${vehicle.ownerName ? ` · ${vehicle.ownerName}` : ""}` : `Xe #${row.vehicleId}`, phone: null as string | null, plateNumber: vehicle?.plateNumber ?? null };
    }
    if (row.organizationId) {
      const organization = organizations.find((item) => item.id === row.organizationId);
      return { name: organization?.name ?? `Doanh nghiệp #${row.organizationId}`, phone: null as string | null, plateNumber: null as string | null };
    }
    if (row.staffId) {
      const member = staff.find((item) => item.id === row.staffId);
      return { name: member ? `${member.name} (${member.employeeId})` : `Nhân sự #${row.staffId}`, phone: null as string | null, plateNumber: null as string | null };
    }
    return { name: "—", phone: null as string | null, plateNumber: null as string | null };
  };
}
