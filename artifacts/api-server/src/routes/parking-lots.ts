import { Router, type Request } from "express";
import { enqueueWebhookEvent } from "../lib/webhook-delivery";
import { createHash } from "node:crypto";
import { db, parkingLotsTable, partnersTable, parkingSlotsTable, parkingSessionsTable, transactionsTable, staffTable, usersTable, organizationUsersTable, devicesTable, camerasTable, parkingGatesTable, iotGatewaysTable, deviceLogsTable, alertsTable, systemLogsTable, ticketsTable, organizationSiteRolesTable, pricingRulesTable, zonesTable, vehicleBlacklistTable, lprLogsTable, localSyncReceiptsTable, parkingLotOperatingHoursTable, parkingLotOperatingHoursHistoryTable } from "@workspace/db";
import { eq, and, count, gte, sum, inArray, or, desc, sql } from "drizzle-orm";
import { CreateParkingLotBody, ListParkingLotsQueryParams, GetParkingLotOperatingHoursParams, GetParkingLotOperatingHoursResponse, UpdateParkingLotOperatingHoursParams, UpdateParkingLotOperatingHoursBody, UpdateParkingLotOperatingHoursResponse, ListParkingLotOperatingHoursHistoryParams, ListParkingLotOperatingHoursHistoryResponse, CreateParkingLotOperatingHoursSnapshotBody, CreateParkingLotOperatingHoursSnapshotResponse } from "@workspace/api-zod";
import { getDatabaseErrorCode } from "../lib/database-errors";
import { getMomoCredentials, publicMomoCallbackUrl } from "../lib/momo";
import { resolveOperatingStatus } from "../lib/operating-hours";
import { ensureLotLanes, lotSiteCode } from "../lib/lot-lanes";
import { SITE_CONFIGURATION_CATALOG, CONFIG_VEHICLES, CONFIG_VEHICLE_LABEL, type ConfigVehicle } from "../lib/site-configuration-catalog";
import { lanesFitModel, loadParkingModels } from "../lib/parking-models";
import { applyBuiltInModel, applyParkingModel, assertModelFitsSite, DeploymentError, linkLotToSite, syncLotDeployment, detachSiteOfOtherPartner } from "../lib/parking-lot-deployment";
import { ensurePlatformMasterSeed } from "../lib/platform-master-seed";
import { z } from "zod";

const router = Router();
export const publicParkingLotRouter = Router();

function safePublicMapUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const supportedHosts = new Set(["google.com", "www.google.com", "maps.google.com", "maps.app.goo.gl"]);
    return url.protocol === "https:" && supportedHosts.has(url.hostname.toLowerCase()) ? url.toString() : null;
  } catch {
    return null;
  }
}

publicParkingLotRouter.get("/public", async (req, res): Promise<void> => {
  try {
    const rows = await db.select({
      id: parkingLotsTable.id,
      name: parkingLotsTable.name,
      address: parkingLotsTable.address,
      city: parkingLotsTable.city,
      capacity: parkingLotsTable.capacity,
      motorbikeCapacity: parkingLotsTable.motorbikeCapacity,
      carCapacity: parkingLotsTable.carCapacity,
      siteType: parkingLotsTable.siteType,
      openingHour: parkingLotsTable.openingHour,
      closingHour: parkingLotsTable.closingHour,
      latitude: parkingLotsTable.latitude,
      longitude: parkingLotsTable.longitude,
      googleMapsUrl: parkingLotsTable.googleMapsUrl,
    }).from(parkingLotsTable)
      .innerJoin(partnersTable, eq(partnersTable.id, parkingLotsTable.partnerId))
      .where(and(eq(parkingLotsTable.status, "active"), eq(partnersTable.status, "active")))
      .orderBy(parkingLotsTable.city, parkingLotsTable.name);
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    res.json(rows.map((row) => ({
      ...row,
      latitude: row.latitude === null ? null : Number(row.latitude),
      longitude: row.longitude === null ? null : Number(row.longitude),
      googleMapsUrl: safePublicMapUrl(row.googleMapsUrl),
    })));
  } catch (error) {
    req.log.error({ error }, "list public parking sites failed");
    res.status(500).json({ error: "Không thể tải danh sách bãi xe công khai." });
  }
});

async function countRows(table: any, condition: any, queryDb: any = db) {
  const [row] = await queryDb.select({ value: count() }).from(table).where(condition);
  return Number(row?.value ?? 0);
}

function unavailableAssignedLanes(assignedLanes: string[], lotId: number, entryLaneCount: number, exitLaneCount: number) {
  return assignedLanes.filter((lane) => {
    const match = lane.match(/^(\d+):(entry|exit):([1-9]\d*)$/);
    if (!match || Number(match[1]) !== lotId) return false;
    const limit = match[2] === "entry" ? entryLaneCount : exitLaneCount;
    return Number(match[3]) > limit;
  });
}

export async function laneAssignmentImpact(lotId: number, entryLaneCount: number, exitLaneCount: number, queryDb: any = db) {
  const accounts = await queryDb.select({
    id: usersTable.id,
    name: usersTable.name,
    email: usersTable.email,
    assignedLanes: usersTable.assignedLanes,
  }).from(usersTable);
  return accounts.flatMap((account: { id: number; name: string; email: string; assignedLanes: string[] }) => {
    const lanes = unavailableAssignedLanes(account.assignedLanes, lotId, entryLaneCount, exitLaneCount);
    return lanes.length ? [{ id: account.id, name: account.name, email: account.email, lanes }] : [];
  });
}

async function parkingLotCleanupPreview(id: number, targetLotId?: number, queryDb: any = db) {
  const count = (table: any, condition: any) => countRows(table, condition, queryDb);
  const [lot] = await queryDb.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, id)).limit(1);
  if (!lot) return null;
  let transferTarget: {
    id: number; name: string; partnerId: number; partnerName: string;
    capacity: number; entryLaneCount: number; exitLaneCount: number; parkingMode: string;
  } | null = null;
  if (targetLotId !== undefined) {
    const [candidate] = await queryDb.select({
      id: parkingLotsTable.id, name: parkingLotsTable.name, status: parkingLotsTable.status,
      partnerId: partnersTable.id, partnerName: partnersTable.companyName, partnerStatus: partnersTable.status,
      capacity: parkingLotsTable.capacity, entryLaneCount: parkingLotsTable.entryLaneCount,
      exitLaneCount: parkingLotsTable.exitLaneCount, parkingMode: parkingLotsTable.parkingMode,
    }).from(parkingLotsTable).innerJoin(partnersTable, eq(partnersTable.id, parkingLotsTable.partnerId))
      .where(eq(parkingLotsTable.id, targetLotId)).limit(1);
    if (!candidate || candidate.id === id || candidate.status !== "active" || candidate.partnerStatus !== "active") {
      return { invalidTransferTarget: true as const };
    }
    transferTarget = {
      id: candidate.id, name: candidate.name, partnerId: candidate.partnerId, partnerName: candidate.partnerName,
      capacity: candidate.capacity, entryLaneCount: candidate.entryLaneCount, exitLaneCount: candidate.exitLaneCount,
      parkingMode: candidate.parkingMode,
    };
  }
  const devices = await queryDb.select({ id: devicesTable.id, type: devicesTable.type }).from(devicesTable).where(eq(devicesTable.lotId, id));
  const destinationDevices = transferTarget
    ? await queryDb.select({ id: devicesTable.id, type: devicesTable.type }).from(devicesTable).where(eq(devicesTable.lotId, transferTarget.id))
    : [];
  const gateways = await queryDb.select({ id: iotGatewaysTable.id }).from(iotGatewaysTable).where(eq(iotGatewaysTable.lotId, id));
  const lotUsers = await queryDb.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.parkingLotId, id));
  const lotUserIds = lotUsers.map((user: { id: number }) => user.id);
  const deviceIds = devices.map((row: { id: number }) => row.id);
  const gatewayIds = gateways.map((row: { id: number }) => row.id);
  const equipmentTypes = ["lpr_camera", "barrier", "sensor"] as const;
  const sourceEquipment = Object.fromEntries(equipmentTypes.map((type) => [type, devices.filter((device: { type: string }) => device.type === type).length])) as Record<(typeof equipmentTypes)[number], number>;
  const destinationEquipment = Object.fromEntries(equipmentTypes.map((type) => [type, destinationDevices.filter((device: { type: string }) => device.type === type).length])) as Record<(typeof equipmentTypes)[number], number>;
  const transferAssessment = transferTarget ? (() => {
    const sourceLanes = { entry: lot.entryLaneCount, exit: lot.exitLaneCount, total: lot.entryLaneCount + lot.exitLaneCount };
    const destinationLanes = {
      entry: transferTarget.entryLaneCount, exit: transferTarget.exitLaneCount,
      total: transferTarget.entryLaneCount + transferTarget.exitLaneCount,
    };
    const equipmentAfter = Object.fromEntries(equipmentTypes.map((type) => [
      type, sourceEquipment[type] + destinationEquipment[type],
    ])) as Record<(typeof equipmentTypes)[number], number>;
    const warnings: string[] = [];
    if (transferTarget.capacity < lot.capacity) {
      warnings.push(`Sức chứa bãi đích (${transferTarget.capacity.toLocaleString("vi-VN")} chỗ) thấp hơn bãi nguồn (${lot.capacity.toLocaleString("vi-VN")} chỗ).`);
    }
    if (destinationLanes.entry < sourceLanes.entry || destinationLanes.exit < sourceLanes.exit) {
      warnings.push(`Cấu hình làn bãi đích (${destinationLanes.entry} vào / ${destinationLanes.exit} ra) ít hơn bãi nguồn (${sourceLanes.entry} vào / ${sourceLanes.exit} ra).`);
    }
    const equipmentLabels = { lpr_camera: "ANPR", barrier: "barrier", sensor: "sensor" };
    for (const type of equipmentTypes) {
      const total = equipmentAfter[type];
      if (total < destinationLanes.total) {
        warnings.push(`Sau khi chuyển sẽ có ${total} ${equipmentLabels[type]} cho ${destinationLanes.total} làn; hãy kiểm tra nhu cầu phần cứng.`);
      } else if (total > destinationLanes.total) {
        warnings.push(`Sau khi chuyển sẽ có ${total} ${equipmentLabels[type]} cho ${destinationLanes.total} làn; có thể dư thiết bị.`);
      }
    }
    return {
      source: { capacity: lot.capacity, ...sourceLanes, parkingMode: lot.parkingMode },
      destination: { capacity: transferTarget.capacity, ...destinationLanes, parkingMode: transferTarget.parkingMode },
      equipment: { source: sourceEquipment, destinationBefore: destinationEquipment, afterTransfer: equipmentAfter },
      warnings,
    };
  })() : null;
  const counts = {
    sessions: await count(parkingSessionsTable, eq(parkingSessionsTable.lotId, id)),
    activeSessions: await count(parkingSessionsTable, and(eq(parkingSessionsTable.lotId, id), eq(parkingSessionsTable.status, "active"))),
    parkingSlots: await count(parkingSlotsTable, eq(parkingSlotsTable.lotId, id)),
    zones: await count(zonesTable, eq(zonesTable.lotId, id)),
    pricingRules: await count(pricingRulesTable, eq(pricingRulesTable.lotId, id)),
    lprLogs: await count(lprLogsTable, eq(lprLogsTable.lotId, id)),
    syncReceipts: await count(localSyncReceiptsTable, eq(localSyncReceiptsTable.lotId, id)),
    devices: deviceIds.length,
    cameras: await count(camerasTable, eq(camerasTable.lotId, id)),
    gates: await count(parkingGatesTable, eq(parkingGatesTable.lotId, id)),
    gateways: gatewayIds.length,
    logs: await count(alertsTable, eq(alertsTable.lotId, id))
      + await count(systemLogsTable, and(inArray(systemLogsTable.entityType, ["lot", "parking_lot"]), eq(systemLogsTable.entityId, id)))
      + (deviceIds.length || gatewayIds.length
        ? await count(deviceLogsTable, deviceIds.length && gatewayIds.length
          ? or(inArray(deviceLogsTable.deviceId, deviceIds), inArray(deviceLogsTable.gatewayId, gatewayIds))
          : deviceIds.length ? inArray(deviceLogsTable.deviceId, deviceIds) : inArray(deviceLogsTable.gatewayId, gatewayIds))
        : 0),
    accounts: await count(usersTable, eq(usersTable.parkingLotId, id)),
    organizationUserLinks: transferTarget && transferTarget.partnerId !== lot.partnerId && lotUserIds.length
      ? await count(organizationUsersTable, and(eq(organizationUsersTable.partnerId, lot.partnerId), inArray(organizationUsersTable.userId, lotUserIds))) : 0,
    staff: await count(staffTable, eq(staffTable.lotId, id)),
    blacklistEntries: await count(vehicleBlacklistTable, eq(vehicleBlacklistTable.lotId, id)),
    siteRelationships: await count(organizationSiteRolesTable, eq(organizationSiteRolesTable.parkingLotId, id)),
    tickets: await count(ticketsTable, eq(ticketsTable.lotId, id)),
    transactions: await count(transactionsTable, eq(transactionsTable.lotId, id)),
  };
  const blockers: string[] = [];
  if (process.env.NODE_ENV === "production") blockers.push("Dọn dữ liệu bị khóa trong môi trường production.");
  if (counts.transactions > 0) blockers.push(`Có ${counts.transactions} giao dịch tài chính trong phạm vi.`);
  if (counts.activeSessions > 0) blockers.push(`Có ${counts.activeSessions} phiên gửi xe đang hoạt động.`);
  const relatedCount = Object.values(counts).reduce((total, value) => total + value, 0);
  const action = blockers.length ? "blocked" : transferTarget || relatedCount ? "deactivate" : "delete";
  const labels: Record<string, string> = {
    sessions: "Phiên gửi xe", activeSessions: "Phiên đang hoạt động", parkingSlots: "Ô đỗ xe", zones: "Khu vực", pricingRules: "Bảng giá", lprLogs: "Log nhận diện biển số", syncReceipts: "Biên nhận đồng bộ", devices: "Thiết bị",
    cameras: "Camera", gates: "Cổng", gateways: "Gateway IoT", logs: "Log và cảnh báo",
    accounts: "Tài khoản", organizationUserLinks: "Phạm vi tài khoản đối tác", staff: "Nhân viên", blacklistEntries: "Biển số trong danh sách hạn chế", siteRelationships: "Quan hệ đối tác–bãi",
    tickets: "Vé", transactions: "Giao dịch",
  };
  const afterCounts: Record<string, number> = { record: action === "delete" ? 0 : 1, ...counts };
  if (transferTarget) {
    afterCounts.accounts = 0;
    if (transferTarget.partnerId !== lot.partnerId) afterCounts.organizationUserLinks = 0;
    afterCounts.staff = 0;
    afterCounts.devices = 0;
    afterCounts.cameras = 0;
    afterCounts.gates = 0;
    afterCounts.gateways = 0;
  }
  const result = {
    target: { id, type: "parkingLot" as const, name: lot.name, status: lot.status },
    transferTarget,
    transferAssessment,
    action,
    actionLabel: transferTarget ? "Chuyển liên kết và lưu trữ bãi xe" : action === "delete" ? "Xóa hồ sơ bãi xe" : action === "deactivate" ? "Vô hiệu hóa, giữ nguyên hồ sơ liên kết" : "Bị chặn",
    beforeCounts: { record: 1, ...counts },
    afterCounts,
    linkedRecords: Object.entries(counts).filter(([, value]) => value > 0).map(([key, value]) => ({
      category: labels[key] ?? key,
      count: value,
      handling: transferTarget && ["accounts", "organizationUserLinks", "staff", "devices", "cameras", "gates", "gateways"].includes(key)
        ? `Chuyển sang ${transferTarget.name} · ${transferTarget.partnerName}.`
        : action === "deactivate" ? "Giữ nguyên; bãi xe sẽ chuyển sang inactive." : "Không bị thay đổi.",
    })),
    blockers,
  };
  const previewToken = createHash("sha256").update(JSON.stringify({
    target: result.target, transferTarget, transferAssessment, action: result.action,
    beforeCounts: result.beforeCounts, blockers: result.blockers,
  })).digest("hex");
  return { ...result, previewToken };
}

router.get("/:id/cleanup-preview", async (req, res) => {
  if (req.auth?.role !== "super_admin") return res.status(403).json({ error: "Chỉ Super Admin được xem trước thao tác dọn." });
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Parking lot ID không hợp lệ." });
  const targetLotId = req.query.targetLotId === undefined ? undefined : Number(req.query.targetLotId);
  if (targetLotId !== undefined && (!Number.isInteger(targetLotId) || targetLotId < 1)) return res.status(400).json({ error: "Bãi xe thay thế không hợp lệ." });
  try {
    const preview = await parkingLotCleanupPreview(id, targetLotId);
    if (!preview) return res.status(404).json({ error: "Không tìm thấy bãi xe." });
    if ("invalidTransferTarget" in preview) return res.status(400).json({ error: "Bãi thay thế phải khác bãi hiện tại, đang hoạt động và thuộc đối tác đang hoạt động." });
    return res.json(preview);
  } catch (err) {
    req.log.error({ err }, "parking lot cleanup preview failed");
    return res.status(500).json({ error: "Không thể tạo bản xem trước dọn bãi xe." });
  }
});

router.post("/:id/cleanup", async (req, res) => {
  if (req.auth?.role !== "super_admin") return res.status(403).json({ error: "Chỉ Super Admin được xác nhận thao tác dọn." });
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Parking lot ID không hợp lệ." });
  const targetLotId = req.body?.targetLotId === undefined ? undefined : Number(req.body.targetLotId);
  if (targetLotId !== undefined && (!Number.isInteger(targetLotId) || targetLotId < 1)) return res.status(400).json({ error: "Bãi xe thay thế không hợp lệ." });
  try {
    const outcome = await db.transaction(async (tx) => {
      const [lockedLot] = await tx.select({
        id: parkingLotsTable.id,
        name: parkingLotsTable.name,
        partnerId: parkingLotsTable.partnerId,
      }).from(parkingLotsTable).where(eq(parkingLotsTable.id, id)).for("update");
      if (!lockedLot) return { status: 404, body: { error: "Không tìm thấy bãi xe." } };

      if (targetLotId !== undefined && targetLotId !== id) {
        const [target] = await tx.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable)
          .where(eq(parkingLotsTable.id, targetLotId)).for("update");
        if (target) {
          await tx.select({ id: partnersTable.id }).from(partnersTable)
            .where(eq(partnersTable.id, target.partnerId)).for("update");
        }
      }

      const preview = await parkingLotCleanupPreview(id, targetLotId, tx);
      if (!preview) return { status: 404, body: { error: "Không tìm thấy bãi xe." } };
      if ("invalidTransferTarget" in preview) {
        return { status: 400, body: { error: "Bãi thay thế phải khác bãi hiện tại, đang hoạt động và thuộc đối tác đang hoạt động." } };
      }
      if (req.body?.confirmation !== preview.target.name) {
        return { status: 400, body: { error: "Vui lòng nhập chính xác tên bãi xe để xác nhận.", preview } };
      }
      if (req.body?.previewToken !== preview.previewToken) {
        return { status: 409, body: { error: "Dữ liệu đã thay đổi từ lúc xem trước. Hãy kiểm tra bản xem trước mới trước khi xác nhận.", preview } };
      }
      if (preview.action === "blocked") return { status: 409, body: { error: preview.blockers.join(" "), preview } };

      let afterCounts: Record<string, number>;
      if (preview.action === "delete") {
        await tx.delete(parkingLotsTable).where(eq(parkingLotsTable.id, id));
        afterCounts = { record: 0, ...Object.fromEntries(Object.keys(preview.beforeCounts).filter((key) => key !== "record").map((key) => [key, 0])) };
      } else {
        if (preview.transferTarget) {
          if (targetLotId === undefined) throw new Error("Transfer target was not provided for a transfer preview.");
          const attachedUsers = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.parkingLotId, id));
          const attachedUserIds = attachedUsers.map((user) => user.id);
          if (attachedUserIds.length && lockedLot.partnerId !== preview.transferTarget.partnerId) {
            const memberships = await tx.select({
              role: organizationUsersTable.role,
              dataScope: organizationUsersTable.dataScope,
              userId: organizationUsersTable.userId,
            }).from(organizationUsersTable)
              .where(and(eq(organizationUsersTable.partnerId, lockedLot.partnerId), inArray(organizationUsersTable.userId, attachedUserIds)));
            for (const membership of memberships) {
              await tx.insert(organizationUsersTable).values({
                partnerId: preview.transferTarget.partnerId,
                userId: membership.userId,
                role: membership.role,
                dataScope: membership.dataScope,
              }).onConflictDoNothing();
            }
            await tx.delete(organizationUsersTable).where(and(
              eq(organizationUsersTable.partnerId, lockedLot.partnerId),
              inArray(organizationUsersTable.userId, attachedUserIds),
            ));
          }
          await tx.update(usersTable).set({ parkingLotId: preview.transferTarget.id, partnerId: preview.transferTarget.partnerId })
            .where(eq(usersTable.parkingLotId, id));
          await tx.update(staffTable).set({ lotId: preview.transferTarget.id, partnerId: preview.transferTarget.partnerId })
            .where(eq(staffTable.lotId, id));
          await tx.update(devicesTable).set({ lotId: preview.transferTarget.id }).where(eq(devicesTable.lotId, id));
          await tx.update(camerasTable).set({ lotId: preview.transferTarget.id }).where(eq(camerasTable.lotId, id));
          await tx.update(parkingGatesTable).set({ lotId: preview.transferTarget.id }).where(eq(parkingGatesTable.lotId, id));
          await tx.update(iotGatewaysTable).set({ lotId: preview.transferTarget.id }).where(eq(iotGatewaysTable.lotId, id));
          const actorId = req.auth?.userId ?? null;
          const [actor] = actorId
            ? await tx.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, actorId)).limit(1)
            : [];
          await tx.insert(systemLogsTable).values({
            userId: actorId,
            action: "Đã chuyển liên kết giữa các bãi xe",
            module: "parking-lot-transfer",
            entityType: "parking_lot_transfer",
            entityId: id,
            details: JSON.stringify({
              sourceLotId: id,
              sourceLotName: lockedLot.name,
              targetLotId: preview.transferTarget.id,
              targetLotName: preview.transferTarget.name,
              actorName: actor?.name ?? null,
              resourceCounts: {
                accounts: preview.beforeCounts.accounts,
                organizationUserLinks: preview.beforeCounts.organizationUserLinks,
                staff: preview.beforeCounts.staff,
                devices: preview.beforeCounts.devices,
                cameras: preview.beforeCounts.cameras,
                gates: preview.beforeCounts.gates,
                gateways: preview.beforeCounts.gateways,
              },
            }),
            ipAddress: req.ip,
            level: "info",
          });
        }
        await tx.update(parkingLotsTable).set({ status: "inactive" }).where(eq(parkingLotsTable.id, id));
        const refreshed = await parkingLotCleanupPreview(id, targetLotId, tx);
        if (!refreshed || "invalidTransferTarget" in refreshed) {
          return { status: 409, body: { error: "Bãi xe không còn tồn tại sau thao tác." } };
        }
        afterCounts = refreshed.beforeCounts;
      }
      return { status: 200, body: { ...preview, afterCounts, completed: true } };
    });
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    if (getDatabaseErrorCode(err) === "23503") {
      const preview = await parkingLotCleanupPreview(id, targetLotId);
      return res.status(409).json({
        error: "Có bản ghi liên kết mới phát sinh. Không có dữ liệu nào bị xóa; hãy tạo lại bản xem trước.",
        ...(preview && !("invalidTransferTarget" in preview) ? { preview } : {}),
      });
    }
    req.log.error({ err }, "parking lot cleanup failed");
    return res.status(500).json({ error: "Không thể hoàn tất thao tác dọn bãi xe." });
  }
});

function validLaneConfiguration(config: {
  parkingMode: string;
  entryLaneCount: number;
  exitLaneCount: number;
}) {
  const { parkingMode, entryLaneCount, exitLaneCount } = config;
  if (!Number.isInteger(entryLaneCount) || !Number.isInteger(exitLaneCount)) return false;
  return lanesFitModel(parkingMode, entryLaneCount, exitLaneCount);
}

function startOfVietnamDay() {
  const offsetMs = 7 * 60 * 60 * 1000;
  const vietnamNow = new Date(Date.now() + offsetMs);
  return new Date(Date.UTC(vietnamNow.getUTCFullYear(), vietnamNow.getUTCMonth(), vietnamNow.getUTCDate()) - offsetMs);
}

async function partnerExists(partnerId: number) {
  const [partner] = await db.select({ id: partnersTable.id }).from(partnersTable)
    .where(eq(partnersTable.id, partnerId)).limit(1);
  return Boolean(partner);
}

/** Parking Lot Code chosen at creation: letters, digits and dashes, 3–40, upper case. Absent → null, malformed → false. */
export function parkingLotCodeOf(value: unknown): string | null | false {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return false;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{2,39}$/.test(code) ? code : false;
}

/**
 * After a lot is created: Super Admin may name the published Parking Model ({ parkingModelRecordId }) and Site
 * ({ siteId }) it is built for; otherwise the master record of its built-in mode is applied. This creates the
 * device list of the deployment workflow. Never fails the creation: problems are returned as `deployment.error`.
 */
async function deployNewLot(req: Request, lotId: number, parkingMode: string) {
  const superAdmin = req.auth?.role === "super_admin";
  const modelRecordId = superAdmin ? Number(req.body?.parkingModelRecordId) : NaN;
  const siteId = superAdmin ? Number(req.body?.siteId) : NaN;
  const actor = req.auth?.userId ?? null;
  const result: { model?: unknown; site?: unknown; error?: string } = {};
  let lotChanges: Record<string, unknown> = {};
  try {
    const applied = Number.isSafeInteger(modelRecordId) && modelRecordId > 0
      ? await applyParkingModel({ lotId, modelRecordId, entryLanes: req.body?.entryLaneCount, exitLanes: req.body?.exitLaneCount, actorUserId: actor })
      : await applyBuiltInModel(lotId, parkingMode, actor);
    if (applied) {
      result.model = applied;
      lotChanges = { parkingMode: applied.parkingMode, entryLaneCount: applied.entryLanes, exitLaneCount: applied.exitLanes, deploymentMode: applied.deploymentMode };
    }
  } catch (error) {
    req.log.warn({ error, lotId }, "parking model could not be applied to the new lot");
    result.error = error instanceof Error ? error.message : "Không áp dụng được Parking Model.";
  }
  if (Number.isSafeInteger(siteId) && siteId > 0) {
    try {
      result.site = await linkLotToSite(lotId, siteId, actor);
    } catch (error) {
      result.error = error instanceof Error ? error.message : "Không gắn được Site.";
    }
  }
  return { result, lotChanges };
}

/** Parking models (MODE) a lot can use, as published in Super Admin master data (5.1 Parking Model Management). */
router.get("/parking-models", async (req, res): Promise<void> => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await loadParkingModels());
  } catch (err) {
    req.log.error({ err }, "parking models load failed");
    res.status(500).json({ error: "Không tải được danh sách mô hình gửi xe." });
  }
});

router.get("/", async (req, res) => {
  try {
    const query = ListParkingLotsQueryParams.safeParse(req.query);
    const statusFilter = req.query.status as string | undefined;
    let lots = await db.select().from(parkingLotsTable).orderBy(parkingLotsTable.name);
    if (req.auth?.role === "partner_admin") lots = lots.filter((l) => l.partnerId === req.auth?.partnerId);
    if (req.auth?.role === "lot_admin" || req.auth?.role === "staff") lots = lots.filter((l) => l.id === req.auth?.parkingLotId);
    if (req.auth?.role === "technical_admin") lots = lots.filter((l) => req.auth?.allowedLotIds.includes(l.id));
    if (statusFilter && statusFilter !== "all") {
      const statuses = statusFilter.split(",");
      lots = lots.filter(l => statuses.includes(l.status));
    }
    const partners = await db.select().from(partnersTable);
    const partnerMap = Object.fromEntries(partners.map(p => [p.id, p.companyName]));
    const revenueRows = await db.select({
      lotId: transactionsTable.lotId,
      revenue: sum(transactionsTable.amount),
    }).from(transactionsTable).where(gte(transactionsTable.createdAt, startOfVietnamDay())).groupBy(transactionsTable.lotId);
    const revenueByLot = new Map(revenueRows.map(row => [row.lotId, Number(row.revenue ?? 0)]));

    // One grouped query for vehicles inside instead of one query per lot.
    const activeRows = await db.select({ lotId: parkingSessionsTable.lotId, n: count() }).from(parkingSessionsTable)
      .where(eq(parkingSessionsTable.status, "active")).groupBy(parkingSessionsTable.lotId);
    const insideByLot = new Map(activeRows.map((row) => [row.lotId, Number(row.n)]));

    const result = lots
      .filter(l => !query.data?.partnerId || l.partnerId === query.data.partnerId)
      .map((lot) => {
        const vehiclesInside = insideByLot.get(lot.id) ?? 0;
        const occupancyRate = lot.capacity > 0 ? Math.round((vehiclesInside / lot.capacity) * 100) : 0;
        return {
          ...lot,
          latitude: lot.latitude ? parseFloat(lot.latitude) : null,
          longitude: lot.longitude ? parseFloat(lot.longitude) : null,
          partnerName: partnerMap[lot.partnerId] ?? "Unknown",
          vehiclesInside,
          occupancyRate,
          revenueToday: revenueByLot.get(lot.id) ?? 0,
        };
      });
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "listParkingLots error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const parsed = CreateParkingLotBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    if (!validLaneConfiguration(parsed.data)) {
      res.status(400).json({ error: "Số làn vào/ra không khớp với Parking Mode đã chọn." });
      return;
    }
    if (!(await partnerExists(parsed.data.partnerId))) {
      res.status(400).json({ error: "Đối tác được chọn không tồn tại." });
      return;
    }
    if (req.auth?.role === "partner_admin" && parsed.data.partnerId !== req.auth.partnerId) {
      res.status(403).json({ error: "Đối tác chỉ được đăng ký bãi cho chính tổ chức của mình." });
      return;
    }
    // Super Admin building a lot from a Parking Model: the lot, its code, lanes, device slots and Site link are created
    // in one transaction, so a failure leaves nothing half made.
    const superAdmin = req.auth?.role === "super_admin";
    const modelRecordId = superAdmin ? Number(req.body?.parkingModelRecordId) : NaN;
    const fromModel = Number.isSafeInteger(modelRecordId) && modelRecordId > 0;
    const siteId = superAdmin ? Number(req.body?.siteId) : NaN;
    const lotCode = superAdmin ? parkingLotCodeOf(req.body?.parkingLotCode) : null;
    if (lotCode === false) {
      res.status(400).json({ error: "Mã bãi chỉ gồm chữ, số và dấu gạch ngang, 3–40 ký tự." });
      return;
    }
    if (lotCode) {
      const [taken] = await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable).where(eq(parkingLotsTable.siteCode, lotCode)).limit(1);
      if (taken) {
        res.status(409).json({ error: `Mã bãi ${lotCode} đã được dùng.` });
        return;
      }
    }
    if (fromModel) await ensurePlatformMasterSeed();
    if (fromModel && Number.isSafeInteger(siteId) && siteId > 0) await assertModelFitsSite(modelRecordId, siteId);
    const { initialDevices = [], ...lotInput } = parsed.data;
    const serialNumbers = initialDevices.map((device) => device.serialNumber.trim().toLowerCase());
    if (new Set(serialNumbers).size !== serialNumbers.length) {
      res.status(400).json({ error: "Số serial của thiết bị không được trùng nhau." });
      return;
    }
    const created = await db.transaction(async (tx) => {
      const [createdLot] = await tx.insert(parkingLotsTable).values({
        ...lotInput,
        status: "pending" as any,
        latitude: lotInput.latitude?.toString(),
        longitude: lotInput.longitude?.toString(),
        googleMapsUrl: lotInput.googleMapsUrl ?? null,
        ...(lotCode ? { siteCode: lotCode } : {}),
      }).returning();
      if (initialDevices.length) {
        await tx.insert(devicesTable).values(initialDevices.map((device, index) => ({
          deviceId: `LOT-${createdLot.id}-DEVICE-${String(index + 1).padStart(3, "0")}`,
          name: device.name.trim(),
          type: device.type,
          lotId: createdLot.id,
          vendor: device.vendor.trim(),
          model: device.model.trim(),
          serialNumber: device.serialNumber.trim(),
          laneCode: device.laneCode,
          laneDirection: device.laneDirection,
          connectionType: device.connectionType,
          protocol: device.protocol.trim(),
          ipAddress: device.ipAddress?.trim() || null,
          port: device.port ?? null,
          firmwareVersion: device.firmwareVersion?.trim() || null,
          status: "offline" as const,
        })));
      }
      await ensureLotLanes(tx, createdLot.id);
      if (!fromModel) return { lot: createdLot, deployment: null };
      const actor = req.auth?.userId ?? null;
      const applied = await applyParkingModel({
        lotId: createdLot.id, modelRecordId, entryLanes: req.body?.entryLaneCount, exitLanes: req.body?.exitLaneCount, actorUserId: actor, tx,
      });
      const site = Number.isSafeInteger(siteId) && siteId > 0 ? await linkLotToSite(createdLot.id, siteId, actor, tx) : undefined;
      return { lot: createdLot, deployment: {
        result: { model: applied, ...(site ? { site } : {}) },
        lotChanges: { parkingMode: applied.parkingMode, entryLaneCount: applied.entryLanes, exitLaneCount: applied.exitLanes, deploymentMode: applied.deploymentMode },
      } };
    });
    const lot = created.lot;
    res.locals.grantLotScope?.(lot.id);
    const deployment = created.deployment ?? await deployNewLot(req, lot.id, lot.parkingMode);
    const [partner] = await db.select().from(partnersTable).where(eq(partnersTable.id, lot.partnerId));
    await enqueueWebhookEvent("parking_lot.created", { parkingLotId: lot.id, partnerId: lot.partnerId, status: lot.status }, `parking_lot.created:${lot.id}`)
      .catch((error) => req.log.error({ error, eventType: "parking_lot.created" }, "could not enqueue webhook event"));
    res.status(201).json({ ...lot, ...deployment.lotChanges, deployment: deployment.result, partnerName: partner?.companyName ?? "", vehiclesInside: 0, occupancyRate: 0, revenueToday: 0, latitude: lot.latitude ? Number(lot.latitude) : null, longitude: lot.longitude ? Number(lot.longitude) : null });
  } catch (err) {
    if (err instanceof DeploymentError) {
      res.status(err.status).json({ error: err.message, details: err.details });
      return;
    }
    if (getDatabaseErrorCode(err) === "23503") {
      res.status(400).json({ error: "Đối tác được chọn không tồn tại." });
      return;
    }
    if (getDatabaseErrorCode(err) === "23505") {
      res.status(409).json({ error: req.body?.parkingLotCode ? "Mã bãi hoặc serial thiết bị đã được dùng." : "Serial thiết bị đã được đăng ký trong ParkOS." });
      return;
    }
    req.log.error({ err }, "createParkingLot error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:id/lane-assignment-impact/:entryLaneCount/:exitLaneCount", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Only a super administrator can view lane assignment details." });
    return;
  }
  const id = Number(req.params.id);
  const entryLaneCount = Number(req.params.entryLaneCount);
  const exitLaneCount = Number(req.params.exitLaneCount);
  if (!Number.isSafeInteger(id) || id < 1 ||
      !Number.isInteger(entryLaneCount) || entryLaneCount < 1 || entryLaneCount > 16 ||
      !Number.isInteger(exitLaneCount) || exitLaneCount < 1 || exitLaneCount > 16) {
    res.status(400).json({ error: "Provide a valid parking lot and lane count." });
    return;
  }
  try {
    const [lot] = await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable)
      .where(eq(parkingLotsTable.id, id)).limit(1);
    if (!lot) {
      res.status(404).json({ error: "Parking lot not found." });
      return;
    }
    res.json({ affectedAccounts: await laneAssignmentImpact(id, entryLaneCount, exitLaneCount) });
  } catch (err) {
    req.log.error({ err }, "getLaneAssignmentImpact error");
    res.status(500).json({ error: "Unable to check lane assignments." });
  }
});

function canManageLotHours(req: Request, lotId: number): boolean {
  return req.auth?.role === "super_admin" ||
    (req.auth?.role === "lot_admin" && req.auth.allowedLotIds.includes(lotId));
}

function defaultWeeklySchedule(openingHour: string, closingHour: string) {
  return Array.from({ length: 7 }, (_, dayOfWeek) => ({
    dayOfWeek, isOpen: true, openTime: openingHour, closeTime: closingHour,
  }));
}

router.post("/operating-hours/snapshot", async (req, res): Promise<void> => {
  if (req.auth?.role !== "super_admin") {
    res.status(403).json({ error: "Chỉ Super Admin được xuất lịch hoạt động toàn mạng lưới." });
    return;
  }
  const parsed = CreateParkingLotOperatingHoursSnapshotBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { lotIds } = parsed.data;
  if (lotIds.some((id) => !Number.isSafeInteger(id) || id < 1) || new Set(lotIds).size !== lotIds.length) {
    res.status(400).json({ error: "Danh sách mã bãi phải là số nguyên dương và không trùng." });
    return;
  }

  try {
    // One SQL statement uses one PostgreSQL MVCC snapshot for every requested lot.
    const rows = await db.select({
      snapshotAt: sql<Date>`statement_timestamp()`,
      id: parkingLotsTable.id,
      openingHour: parkingLotsTable.openingHour,
      closingHour: parkingLotsTable.closingHour,
      scheduleId: parkingLotOperatingHoursTable.id,
      weeklySchedule: parkingLotOperatingHoursTable.weeklySchedule,
      exceptions: parkingLotOperatingHoursTable.exceptions,
      version: parkingLotOperatingHoursTable.version,
      updatedBy: parkingLotOperatingHoursTable.updatedBy,
      updatedAt: parkingLotOperatingHoursTable.updatedAt,
    }).from(parkingLotsTable)
      .leftJoin(parkingLotOperatingHoursTable, eq(parkingLotOperatingHoursTable.lotId, parkingLotsTable.id))
      .where(inArray(parkingLotsTable.id, lotIds));

    if (rows.length !== lotIds.length) {
      res.status(404).json({ error: "Một hoặc nhiều bãi xe không còn tồn tại. Hãy tải lại danh sách trước khi xuất." });
      return;
    }
    const rowsById = new Map(rows.map((row) => [row.id, row]));
    const response = {
      snapshotAt: rows[0].snapshotAt,
      schedules: lotIds.map((lotId) => {
        const row = rowsById.get(lotId)!;
        return row.scheduleId ? {
          id: row.scheduleId, lotId, weeklySchedule: row.weeklySchedule, exceptions: row.exceptions,
          version: row.version, updatedBy: row.updatedBy, updatedAt: row.updatedAt, legacyDefaults: false,
        } : {
          id: null, lotId, weeklySchedule: defaultWeeklySchedule(row.openingHour, row.closingHour),
          exceptions: [], version: 0, updatedBy: null, updatedAt: null, legacyDefaults: true,
        };
      }),
    };
    res.setHeader("Cache-Control", "no-store");
    res.json(CreateParkingLotOperatingHoursSnapshotResponse.parse(response));
  } catch (error) {
    req.log.error({ error, lotCount: lotIds.length }, "snapshot parking lot operating hours failed");
    res.status(500).json({ error: "Không thể đọc lịch hoạt động nhất quán." });
  }
});

publicParkingLotRouter.get("/:id/public-operating-status", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Mã bãi không hợp lệ." }); return; }
  const [lot] = await db.select({
    id: parkingLotsTable.id, status: parkingLotsTable.status,
    openingHour: parkingLotsTable.openingHour, closingHour: parkingLotsTable.closingHour,
  }).from(parkingLotsTable).innerJoin(partnersTable, eq(partnersTable.id, parkingLotsTable.partnerId))
    .where(and(eq(parkingLotsTable.id, id), eq(parkingLotsTable.status, "active"), eq(partnersTable.status, "active"))).limit(1);
  if (!lot) { res.status(404).json({ error: "Không tìm thấy bãi đang hoạt động." }); return; }
  const [configured] = await db.select().from(parkingLotOperatingHoursTable)
    .where(eq(parkingLotOperatingHoursTable.lotId, id)).limit(1);
  const weeklySchedule = configured?.weeklySchedule ?? defaultWeeklySchedule(lot.openingHour, lot.closingHour);
  const status = resolveOperatingStatus({
    now: new Date(), weeklySchedule, exceptions: configured?.exceptions ?? [], legacyDefaults: !configured,
  });
  if (!status) { res.status(500).json({ error: "Lịch hoạt động của bãi không hợp lệ." }); return; }
  res.setHeader("Cache-Control", "no-store");
  res.json({ lotId: id, ...status });
});

router.get("/:id/operating-hours", async (req, res): Promise<void> => {
  const params = GetParkingLotOperatingHoursParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const lotId = params.data.id;
  if (!canManageLotHours(req, lotId)) { res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi được cấp." }); return; }
  const [lot] = await db.select({
    id: parkingLotsTable.id, openingHour: parkingLotsTable.openingHour, closingHour: parkingLotsTable.closingHour,
  }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  if (!lot) { res.status(404).json({ error: "Không tìm thấy bãi xe." }); return; }
  const [schedule] = await db.select().from(parkingLotOperatingHoursTable)
    .where(eq(parkingLotOperatingHoursTable.lotId, lotId)).limit(1);
  res.setHeader("Cache-Control", "no-store");
  res.json(GetParkingLotOperatingHoursResponse.parse(schedule ? {
    id: schedule.id, lotId, weeklySchedule: schedule.weeklySchedule, exceptions: schedule.exceptions,
    version: schedule.version, updatedBy: schedule.updatedBy, updatedAt: schedule.updatedAt, legacyDefaults: false,
  } : {
    id: null, lotId, weeklySchedule: defaultWeeklySchedule(lot.openingHour, lot.closingHour), exceptions: [],
    version: 0, updatedBy: null, updatedAt: null, legacyDefaults: true,
  }));
});

router.get("/:id/operating-hours/history", async (req, res): Promise<void> => {
  const params = ListParkingLotOperatingHoursHistoryParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const lotId = params.data.id;
  if (!canManageLotHours(req, lotId)) { res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi được cấp." }); return; }
  const [lot] = await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  if (!lot) { res.status(404).json({ error: "Không tìm thấy bãi xe." }); return; }
  const rows = await db.select({
    id: parkingLotOperatingHoursHistoryTable.id, lotId: parkingLotOperatingHoursHistoryTable.lotId,
    version: parkingLotOperatingHoursHistoryTable.version, weeklySchedule: parkingLotOperatingHoursHistoryTable.weeklySchedule,
    exceptions: parkingLotOperatingHoursHistoryTable.exceptions, actorUserId: parkingLotOperatingHoursHistoryTable.actorUserId,
    actorName: usersTable.name, createdAt: parkingLotOperatingHoursHistoryTable.createdAt,
  }).from(parkingLotOperatingHoursHistoryTable)
    .leftJoin(usersTable, eq(usersTable.id, parkingLotOperatingHoursHistoryTable.actorUserId))
    .where(eq(parkingLotOperatingHoursHistoryTable.lotId, lotId))
    .orderBy(desc(parkingLotOperatingHoursHistoryTable.version)).limit(100);
  res.setHeader("Cache-Control", "no-store");
  res.json(ListParkingLotOperatingHoursHistoryResponse.parse(rows.map((row) => ({ ...row, actorName: row.actorName ?? "Tài khoản đã ngưng hoạt động" }))));
});

router.put("/:id/operating-hours", async (req, res): Promise<void> => {
  const params = UpdateParkingLotOperatingHoursParams.safeParse(req.params);
  const body = UpdateParkingLotOperatingHoursBody.safeParse(req.body);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  const lotId = params.data.id;
  if (!canManageLotHours(req, lotId)) { res.status(403).json({ error: "Bãi xe nằm ngoài phạm vi được cấp." }); return; }
  const { weeklySchedule, exceptions, expectedVersion } = body.data;
  if (new Set(weeklySchedule.map((day) => day.dayOfWeek)).size !== 7 ||
      weeklySchedule.some((day) => day.isOpen ? !day.openTime || !day.closeTime || day.closeTime <= day.openTime : day.openTime !== null || day.closeTime !== null) ||
      new Set(exceptions.map((item) => item.date)).size !== exceptions.length ||
      exceptions.some((item) => {
        const date = new Date(`${item.date}T00:00:00.000Z`);
        return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== item.date ||
          (item.isOpen ? !item.openTime || !item.closeTime || item.closeTime <= item.openTime : item.openTime !== null || item.closeTime !== null);
      })) {
    res.status(400).json({ error: "Lịch tuần phải đủ 7 ngày; giờ mở/đóng hợp lệ và ngày ngoại lệ không được trùng." }); return;
  }
  const [lot] = await db.select({ id: parkingLotsTable.id }).from(parkingLotsTable).where(eq(parkingLotsTable.id, lotId)).limit(1);
  if (!lot) { res.status(404).json({ error: "Không tìm thấy bãi xe." }); return; }
  try {
    const result = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(parkingLotOperatingHoursTable)
        .where(eq(parkingLotOperatingHoursTable.lotId, lotId)).for("update").limit(1);
      if ((current?.version ?? 0) !== expectedVersion) return null;
      const nextVersion = expectedVersion + 1;
      const [saved] = current
        ? await tx.update(parkingLotOperatingHoursTable).set({
            weeklySchedule, exceptions, version: nextVersion, updatedBy: req.auth!.userId, updatedAt: new Date(),
          }).where(eq(parkingLotOperatingHoursTable.id, current.id)).returning()
        : await tx.insert(parkingLotOperatingHoursTable).values({
            lotId, weeklySchedule, exceptions, version: nextVersion, updatedBy: req.auth!.userId,
          }).returning();
      await tx.insert(parkingLotOperatingHoursHistoryTable).values({
        lotId, version: nextVersion, weeklySchedule, exceptions, actorUserId: req.auth!.userId,
      });
      return saved;
    });
    if (!result) { res.status(409).json({ error: "Lịch đã được cập nhật bởi người khác. Hãy tải lại trước khi lưu." }); return; }
    res.setHeader("Cache-Control", "no-store");
    res.json(UpdateParkingLotOperatingHoursResponse.parse({
      id: result.id, lotId, weeklySchedule: result.weeklySchedule, exceptions: result.exceptions,
      version: result.version, updatedBy: result.updatedBy, updatedAt: result.updatedAt, legacyDefaults: false,
    }));
  } catch (error) {
    if (getDatabaseErrorCode(error) === "23505") { res.status(409).json({ error: "Lịch vừa được cập nhật bởi người khác. Hãy tải lại." }); return; }
    req.log.error({ error, lotId }, "update parking lot operating hours failed");
    res.status(500).json({ error: "Không thể lưu giờ hoạt động." });
  }
});

router.patch("/:id/status", async (req, res): Promise<void> => {
  try {
    const id = parseInt(req.params.id);
    const { status, notes } = req.body as { status: string; notes?: string };
    if (!["active", "inactive", "maintenance", "pending", "rejected"].includes(status)) {
      res.status(400).json({ error: "Invalid status" });
      return;
    }
    if (req.auth?.role !== "super_admin") {
      res.status(403).json({ error: "Chỉ Super Admin được duyệt hoặc đổi trạng thái vận hành của bãi." });
      return;
    }
    const [existing] = await db.select({ id: parkingLotsTable.id, siteCode: parkingLotsTable.siteCode, partnerStatus: partnersTable.status })
      .from(parkingLotsTable).innerJoin(partnersTable, eq(parkingLotsTable.partnerId, partnersTable.id))
      .where(eq(parkingLotsTable.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: "Lot not found" });
      return;
    }
    if (status === "active" && existing.partnerStatus !== "active") {
      res.status(409).json({ error: "Đối tác sở hữu bãi chưa được kích hoạt. Hãy kích hoạt đối tác trước khi đưa bãi vào vận hành.", code: "PARTNER_NOT_ACTIVE" });
      return;
    }
    if (status === "rejected" && (typeof notes !== "string" || notes.trim().length < 8)) {
      res.status(400).json({ error: "Cần ghi lý do từ chối (tối thiểu 8 ký tự)." });
      return;
    }
    const updateData: Record<string, any> = { status };
    if (notes !== undefined) updateData.notes = notes;
    if (status === "active" && !existing.siteCode) updateData.siteCode = lotSiteCode(id);
    const lot = await db.transaction(async (tx) => {
      const [updated] = await tx.update(parkingLotsTable).set(updateData as any).where(eq(parkingLotsTable.id, id)).returning();
      if (updated && status === "active") await ensureLotLanes(tx, id);
      return updated;
    });
    if (!lot) {
      res.status(404).json({ error: "Lot not found" });
      return;
    }
    res.json({ ...lot, latitude: lot.latitude ? parseFloat(lot.latitude) : null, longitude: lot.longitude ? parseFloat(lot.longitude) : null });
  } catch (err) {
    req.log.error({ err }, "updateLotStatus error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ───────────────────────── Site configuration (dropdown-driven) ─────────────────────────
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const vehiclePricingBody = z.object({
  hourly: z.number().positive().nullable().optional(),
  dailyCap: z.number().positive().nullable().optional(),
  monthly: z.number().positive().nullable().optional(),
}).strict();
const SiteConfigurationBody = z.object({
  siteType: z.string().optional(),
  parkingMode: z.string().optional(),
  entryLaneCount: z.number().int().optional(),
  exitLaneCount: z.number().int().optional(),
  deploymentMode: z.string().optional(),
  paymentMode: z.string().optional(),
  carCapacity: z.number().int().min(0).max(100000).optional(),
  motorbikeCapacity: z.number().int().min(0).max(100000).optional(),
  openingHour: z.string().regex(TIME).optional(),
  closingHour: z.string().regex(TIME).optional(),
  pricing: z.object({ motorbike: vehiclePricingBody.optional(), car: vehiclePricingBody.optional() }).strict().optional(),
  lotId: z.number().optional(), partnerId: z.number().optional(), // injected by the scope middleware
}).strict();

async function siteConfigurationScope(req: Request, id: number) {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const [lot] = await db.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, id)).limit(1);
  if (!lot) return null;
  const role = req.auth?.role;
  const allowed = role === "super_admin" || (role === "partner_admin" && lot.partnerId === req.auth?.partnerId)
    || (role === "lot_admin" && req.auth?.parkingLotId === id);
  return allowed ? lot : null;
}

async function readSiteConfiguration(id: number) {
  const [lot] = await db.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, id)).limit(1);
  const rules = await db.select().from(pricingRulesTable).where(eq(pricingRulesTable.lotId, id));
  const gates = await db.select({ laneKey: parkingGatesTable.laneKey, status: parkingGatesTable.status }).from(parkingGatesTable).where(eq(parkingGatesTable.lotId, id));
  const price = (value: string | null) => (value === null ? null : Number(value));
  const pricing = Object.fromEntries(CONFIG_VEHICLES.map((vehicle) => {
    const pick = (type: string) => rules.filter((rule) => rule.vehicleType === vehicle && rule.pricingType === type)
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.id - a.id)[0];
    const hourly = pick("hourly");
    const monthly = pick("monthly");
    return [vehicle, { hourly: price(hourly?.pricePerHour ?? null), dailyCap: price(hourly?.maxDailyPrice ?? null), monthly: price(monthly?.pricePerMonth ?? null) }];
  }));
  const liveGates = gates.filter((gate) => gate.laneKey && gate.status !== "maintenance");
  return {
    lot: { id: lot.id, name: lot.name, siteCode: lot.siteCode, status: lot.status, address: lot.address, city: lot.city },
    values: {
      siteType: lot.siteType, parkingMode: lot.parkingMode, entryLaneCount: lot.entryLaneCount, exitLaneCount: lot.exitLaneCount,
      deploymentMode: lot.deploymentMode, paymentMode: lot.paymentMode, carCapacity: lot.carCapacity, motorbikeCapacity: lot.motorbikeCapacity,
      openingHour: lot.openingHour, closingHour: lot.closingHour, pricing,
    },
    summary: {
      capacity: lot.capacity,
      entryGates: liveGates.filter((gate) => /:entry:\d+$/.test(gate.laneKey!)).length,
      exitGates: liveGates.filter((gate) => /:exit:\d+$/.test(gate.laneKey!)).length,
    },
    catalog: { ...SITE_CONFIGURATION_CATALOG, parkingModels: await loadParkingModels() },
  };
}

/** Current configuration of a site plus the option lists for every configurable item. */
router.get("/:id/configuration", async (req, res): Promise<void> => {
  try {
    const id = Number(req.params.id);
    if (!(await siteConfigurationScope(req, id))) { res.status(404).json({ error: "Không tìm thấy bãi trong phạm vi được cấp." }); return; }
    res.setHeader("Cache-Control", "no-store");
    res.json(await readSiteConfiguration(id));
  } catch (err) {
    req.log.error({ err }, "getSiteConfiguration error");
    res.status(500).json({ error: "Không tải được cấu hình bãi." });
  }
});

/** Apply the chosen options. Only the items present in the body change; everything is saved in one transaction. */
router.put("/:id/configuration", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  const parsed = SiteConfigurationBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Lựa chọn cấu hình không hợp lệ.", fieldErrors: Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join("."), issue.message])) }); return; }
  try {
    const lot = await siteConfigurationScope(req, id);
    if (!lot) { res.status(404).json({ error: "Không tìm thấy bãi trong phạm vi được cấp." }); return; }
    const data = parsed.data;
    const catalog = SITE_CONFIGURATION_CATALOG;
    const parkingModels = await loadParkingModels();
    const fieldErrors: Record<string, string> = {};
    const oneOf = (field: "siteType" | "deploymentMode" | "paymentMode", options: ReadonlyArray<{ value: string }>) => {
      if (data[field] !== undefined && !options.some((option) => option.value === data[field])) fieldErrors[field] = "Hãy chọn một mục trong danh sách.";
    };
    oneOf("siteType", catalog.siteTypes); oneOf("deploymentMode", catalog.deploymentModes); oneOf("paymentMode", catalog.paymentModes);

    // Parking model drives the lane counts; only "Tùy chỉnh" lets the lanes be chosen freely.
    const parkingMode = data.parkingMode ?? lot.parkingMode;
    const model = parkingModels.find((item) => item.value === parkingMode);
    let entryLaneCount = data.entryLaneCount ?? lot.entryLaneCount;
    let exitLaneCount = data.exitLaneCount ?? lot.exitLaneCount;
    if (!model) fieldErrors.parkingMode = "Hãy chọn một mô hình gửi xe trong danh sách.";
    else if (model.entryLaneCount !== null) { entryLaneCount = model.entryLaneCount; exitLaneCount = model.exitLaneCount ?? model.entryLaneCount; }
    if (entryLaneCount < 1 || entryLaneCount > 16) fieldErrors.entryLaneCount = "Số làn vào từ 1 đến 16.";
    if (exitLaneCount < 1 || exitLaneCount > 16) fieldErrors.exitLaneCount = "Số làn ra từ 1 đến 16.";

    const carCapacity = data.carCapacity ?? lot.carCapacity;
    const motorbikeCapacity = data.motorbikeCapacity ?? lot.motorbikeCapacity;
    if (carCapacity + motorbikeCapacity < 1) fieldErrors.carCapacity = "Tổng sức chứa phải lớn hơn 0.";
    const openingHour = data.openingHour ?? lot.openingHour;
    const closingHour = data.closingHour ?? lot.closingHour;
    if (closingHour <= openingHour) fieldErrors.closingHour = "Giờ đóng cửa phải sau giờ mở cửa.";
    for (const vehicle of CONFIG_VEHICLES) {
      const choice = data.pricing?.[vehicle];
      if (choice?.dailyCap && choice.hourly && choice.dailyCap < choice.hourly) fieldErrors[`pricing.${vehicle}.dailyCap`] = "Mức tối đa/ngày phải lớn hơn hoặc bằng giá theo giờ.";
      if (choice?.dailyCap && choice.hourly === null) fieldErrors[`pricing.${vehicle}.dailyCap`] = "Chọn giá theo giờ trước khi đặt mức tối đa/ngày.";
    }
    if (Object.keys(fieldErrors).length) { res.status(400).json({ error: Object.values(fieldErrors)[0], fieldErrors }); return; }

    const hoursChanged = openingHour !== lot.openingHour || closingHour !== lot.closingHour;
    const outcome = await db.transaction(async (tx) => {
      await tx.select({ id: parkingLotsTable.id }).from(parkingLotsTable).where(eq(parkingLotsTable.id, id)).for("update");
      if (entryLaneCount < lot.entryLaneCount || exitLaneCount < lot.exitLaneCount) {
        const affectedAccounts = await laneAssignmentImpact(id, entryLaneCount, exitLaneCount, tx);
        if (affectedAccounts.length) return { blocked: affectedAccounts };
      }
      await tx.update(parkingLotsTable).set({
        siteType: data.siteType ?? lot.siteType, parkingMode, entryLaneCount, exitLaneCount,
        deploymentMode: data.deploymentMode ?? lot.deploymentMode, paymentMode: data.paymentMode ?? lot.paymentMode,
        carCapacity, motorbikeCapacity, capacity: carCapacity + motorbikeCapacity, openingHour, closingHour,
      }).where(eq(parkingLotsTable.id, id));
      await ensureLotLanes(tx, id);

      if (hoursChanged) {
        // Keep the detailed weekly schedule in step with the chosen opening hours (exceptions are preserved).
        const weeklySchedule = Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, isOpen: true, openTime: openingHour, closeTime: closingHour }));
        const [current] = await tx.select().from(parkingLotOperatingHoursTable).where(eq(parkingLotOperatingHoursTable.lotId, id)).for("update").limit(1);
        const version = (current?.version ?? 0) + 1;
        const exceptions = current?.exceptions ?? [];
        if (current) await tx.update(parkingLotOperatingHoursTable).set({ weeklySchedule, version, updatedBy: req.auth!.userId, updatedAt: new Date() }).where(eq(parkingLotOperatingHoursTable.id, current.id));
        else await tx.insert(parkingLotOperatingHoursTable).values({ lotId: id, weeklySchedule, exceptions, version, updatedBy: req.auth!.userId });
        await tx.insert(parkingLotOperatingHoursHistoryTable).values({ lotId: id, version, weeklySchedule, exceptions, actorUserId: req.auth!.userId });
      }

      for (const vehicle of CONFIG_VEHICLES) {
        const choice = data.pricing?.[vehicle];
        if (!choice) continue;
        const rules = await tx.select().from(pricingRulesTable).where(and(eq(pricingRulesTable.lotId, id), eq(pricingRulesTable.vehicleType, vehicle)));
        const current = (type: "hourly" | "monthly") => rules.filter((rule) => rule.pricingType === type).sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.id - a.id)[0];
        const apply = async (type: "hourly" | "monthly", active: boolean, values: Record<string, string | null>) => {
          const existing = current(type);
          if (!active) { if (existing) await tx.delete(pricingRulesTable).where(eq(pricingRulesTable.id, existing.id)); return; }
          if (existing) await tx.update(pricingRulesTable).set(values).where(eq(pricingRulesTable.id, existing.id));
          else await tx.insert(pricingRulesTable).values({
            lotId: id, vehicleType: vehicle, pricingType: type, isDefault: true,
            name: `${CONFIG_VEHICLE_LABEL[vehicle as ConfigVehicle]} · ${type === "hourly" ? "theo giờ" : "vé tháng"}`, ...values,
          });
        };
        if (choice.hourly !== undefined || choice.dailyCap !== undefined) {
          const existing = current("hourly");
          const hourly = choice.hourly !== undefined ? choice.hourly : existing?.pricePerHour ? Number(existing.pricePerHour) : null;
          const dailyCap = choice.dailyCap !== undefined ? choice.dailyCap : existing?.maxDailyPrice ? Number(existing.maxDailyPrice) : null;
          await apply("hourly", hourly !== null, { pricePerHour: hourly === null ? null : String(hourly), maxDailyPrice: dailyCap === null ? null : String(dailyCap) });
        }
        if (choice.monthly !== undefined) await apply("monthly", choice.monthly !== null, { pricePerMonth: choice.monthly === null ? null : String(choice.monthly) });
      }
      return { blocked: null };
    });
    if (outcome.blocked) {
      res.status(409).json({
        error: "Giảm số làn sẽ làm mất quyền truy cập làn của một số tài khoản. Hãy chỉnh lại làn được phép trong Quản lý tài khoản trước khi lưu.",
        fieldErrors: { parkingMode: "Một số tài khoản đang được giao làn sẽ bị bỏ." }, affectedAccounts: outcome.blocked,
      });
      return;
    }
    await syncLotDeployment(id, { parkingMode: lot.parkingMode, entryLaneCount: lot.entryLaneCount, exitLaneCount: lot.exitLaneCount }, req.auth?.userId ?? null);
    res.json(await readSiteConfiguration(id));
  } catch (err) {
    req.log.error({ err }, "updateSiteConfiguration error");
    res.status(500).json({ error: "Không lưu được cấu hình bãi." });
  }
});

/** Operational readiness of a lot: what is still missing before vehicles can be handled on site. */
router.get("/:id/readiness", async (req, res): Promise<void> => {
  try {
    const id = parseInt(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Mã bãi không hợp lệ." }); return; }
    const [lot] = await db.select({
      id: parkingLotsTable.id, status: parkingLotsTable.status, siteCode: parkingLotsTable.siteCode, partnerId: parkingLotsTable.partnerId,
      entryLaneCount: parkingLotsTable.entryLaneCount, exitLaneCount: parkingLotsTable.exitLaneCount,
      partnerStatus: partnersTable.status, partnerName: partnersTable.companyName,
    }).from(parkingLotsTable).innerJoin(partnersTable, eq(parkingLotsTable.partnerId, partnersTable.id)).where(eq(parkingLotsTable.id, id)).limit(1);
    const scoped = req.auth?.role === "super_admin" || (req.auth?.role === "partner_admin" && lot?.partnerId === req.auth.partnerId)
      || (req.auth?.allowedLotIds ?? []).includes(id);
    if (!lot || !scoped) { res.status(404).json({ error: "Not found" }); return; }
    const gates = await db.select({ gateType: parkingGatesTable.gateType, laneKey: parkingGatesTable.laneKey, deviceId: parkingGatesTable.deviceId, status: parkingGatesTable.status })
      .from(parkingGatesTable).where(eq(parkingGatesTable.lotId, id));
    const liveGates = gates.filter((gate) => gate.laneKey && gate.status !== "maintenance");
    const entryGates = liveGates.filter((gate) => /:entry:\d+$/.test(gate.laneKey!)).length;
    const exitGates = liveGates.filter((gate) => /:exit:\d+$/.test(gate.laneKey!) && gate.deviceId).length;
    const [pricing] = await db.select({ total: count() }).from(pricingRulesTable).where(eq(pricingRulesTable.lotId, id));
    const accounts = await db.select({ role: usersTable.role, assignedLanes: usersTable.assignedLanes })
      .from(usersTable).where(and(eq(usersTable.parkingLotId, id), eq(usersTable.status, "active")));
    const lotAdmins = accounts.filter((account) => account.role === "lot_admin").length;
    const operators = accounts.filter((account) => ["staff", "lot_admin"].includes(account.role));
    // An account without explicit lane assignments may work every lane of its lot.
    const coversDirection = (direction: "entry" | "exit") => operators.some((account) => !account.assignedLanes.length || account.assignedLanes.some((lane) => lane.startsWith(`${id}:${direction}:`)));
    const checks = [
      { key: "partner", label: "Đối tác sở hữu đã kích hoạt", ok: lot.partnerStatus === "active", detail: `${lot.partnerName} · ${({ active: "đang hoạt động", pending: "chờ kích hoạt", suspended: "đang bị khóa", rejected: "bị từ chối" } as Record<string, string>)[lot.partnerStatus] ?? lot.partnerStatus}`, blocking: true },
      { key: "approved", label: "Bãi đã được duyệt và cấp mã", ok: lot.status === "active" && Boolean(lot.siteCode), detail: lot.siteCode ?? "Chưa cấp mã bãi", blocking: true },
      { key: "lanes", label: "Làn vào/ra đã có cổng vận hành", ok: entryGates >= lot.entryLaneCount && exitGates >= lot.exitLaneCount, detail: `Vào ${entryGates}/${lot.entryLaneCount} · Ra ${exitGates}/${lot.exitLaneCount}`, blocking: true },
      { key: "pricing", label: "Đã có biểu giá cho bãi", ok: Number(pricing?.total ?? 0) > 0, detail: `${Number(pricing?.total ?? 0)} biểu giá`, blocking: false },
      { key: "lotAdmin", label: "Đã có quản lý bãi (Site Admin)", ok: lotAdmins > 0, detail: `${lotAdmins} tài khoản`, blocking: false },
      { key: "operators", label: "Đã có nhân viên vận hành làn vào và làn ra", ok: coversDirection("entry") && coversDirection("exit"), detail: `${operators.length} tài khoản vận hành (Site Admin / nhân viên)`, blocking: true },
    ];
    res.json({ lotId: id, siteCode: lot.siteCode, status: lot.status, ready: checks.every((check) => check.ok || !check.blocking), checks });
  } catch (err) {
    req.log.error({ err }, "lotReadiness error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const id = parseInt(req.params.id);
    const [lot] = await db.select().from(parkingLotsTable).where(eq(parkingLotsTable.id, id));
    if (!lot) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const [partner] = await db.select().from(partnersTable).where(eq(partnersTable.id, lot.partnerId));
    const activeSessions = await db.select({ count: count() }).from(parkingSessionsTable)
      .where(and(eq(parkingSessionsTable.lotId, id), eq(parkingSessionsTable.status, "active")));
    const vehiclesInside = activeSessions[0]?.count ?? 0;
    const revenueRows = await db.select({ revenue: sum(transactionsTable.amount) }).from(transactionsTable)
      .where(and(eq(transactionsTable.lotId, id), gte(transactionsTable.createdAt, startOfVietnamDay())));
    res.json({ ...lot, partnerName: partner?.companyName ?? "", vehiclesInside, occupancyRate: lot.capacity > 0 ? Math.round((vehiclesInside / lot.capacity) * 100) : 0, revenueToday: Number(revenueRows[0]?.revenue ?? 0), latitude: lot.latitude ? parseFloat(lot.latitude) : null, longitude: lot.longitude ? parseFloat(lot.longitude) : null, qrProviderReady: Boolean(getMomoCredentials() && publicMomoCallbackUrl()) });
  } catch (err) {
    req.log.error({ err }, "getParkingLot error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/:id", async (req, res): Promise<void> => {
  try {
    const id = parseInt(req.params.id);
    const parsed = CreateParkingLotBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    if (!validLaneConfiguration(parsed.data)) {
      res.status(400).json({ error: "Số làn vào/ra không khớp với Parking Mode đã chọn." });
      return;
    }
    if (!(await partnerExists(parsed.data.partnerId))) {
      res.status(400).json({ error: "Đối tác được chọn không tồn tại." });
      return;
    }
    if (req.auth?.role !== "super_admin") {
      // Scoped roles may only edit a lot they manage, and may never move it to another partner.
      const [owned] = await db.select({ partnerId: parkingLotsTable.partnerId }).from(parkingLotsTable).where(eq(parkingLotsTable.id, id)).limit(1);
      const allowed = owned && (
        (req.auth?.role === "lot_admin" && id === req.auth.parkingLotId) ||
        (req.auth?.role === "partner_admin" && owned.partnerId === req.auth.partnerId)
      );
      if (!allowed) { res.status(404).json({ error: "Not found" }); return; }
      if (parsed.data.partnerId !== owned.partnerId) {
        res.status(403).json({ error: "Chỉ Super Admin được chuyển bãi sang đối tác khác." });
        return;
      }
    }
    const result = await db.transaction(async (tx) => {
      const [current] = await tx.select({
        id: parkingLotsTable.id,
        parkingMode: parkingLotsTable.parkingMode,
        partnerId: parkingLotsTable.partnerId,
        entryLaneCount: parkingLotsTable.entryLaneCount,
        exitLaneCount: parkingLotsTable.exitLaneCount,
      }).from(parkingLotsTable).where(eq(parkingLotsTable.id, id)).for("update").limit(1);
      if (!current) return { kind: "missing" as const };
      const reducingLanes =
        parsed.data.entryLaneCount < current.entryLaneCount ||
        parsed.data.exitLaneCount < current.exitLaneCount;
      const affectedAccounts = reducingLanes
        ? await laneAssignmentImpact(id, parsed.data.entryLaneCount, parsed.data.exitLaneCount, tx)
        : [];
      if (affectedAccounts.length) return { kind: "blocked" as const, affectedAccounts };
      const { initialDevices, ...lotUpdate } = parsed.data;
      void initialDevices;
      const [lot] = await tx.update(parkingLotsTable).set({
        ...lotUpdate,
        latitude: lotUpdate.latitude?.toString(),
        longitude: lotUpdate.longitude?.toString(),
      }).where(eq(parkingLotsTable.id, id)).returning();
      await ensureLotLanes(tx, id);
      return { kind: "updated" as const, lot, previous: { parkingMode: current.parkingMode, partnerId: current.partnerId, entryLaneCount: current.entryLaneCount, exitLaneCount: current.exitLaneCount } };
    });
    if (result.kind === "missing") {
      res.status(404).json({ error: "Not found" });
      return;
    }
    if (result.kind === "blocked") {
      res.status(409).json({
        error: "Giảm số làn sẽ làm mất quyền truy cập làn của một số tài khoản. Hãy chỉnh lại làn được phép trong Quản lý tài khoản trước khi lưu.",
        affectedAccounts: result.affectedAccounts,
      });
      return;
    }
    const { lot } = result;
    await syncLotDeployment(id, result.previous, req.auth?.userId ?? null);
    if (lot.partnerId !== result.previous.partnerId) await detachSiteOfOtherPartner(id, req.auth?.userId ?? null);
    res.json({
      ...lot,
      partnerName: "",
      vehiclesInside: 0,
      occupancyRate: 0,
      revenueToday: 0,
      latitude: lot.latitude == null ? null : Number(lot.latitude),
      longitude: lot.longitude == null ? null : Number(lot.longitude),
    });
  } catch (err) {
    if (getDatabaseErrorCode(err) === "23503") {
      res.status(400).json({ error: "Đối tác được chọn không tồn tại." });
      return;
    }
    req.log.error({ err }, "updateParkingLot error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/:id", async (req, res) => {
  return res.status(409).json({ error: "Hãy xem trước và xác nhận dọn tại POST /parking-lots/:id/cleanup." });
});

router.get("/:lotId/slots", async (req, res) => {
  try {
    const lotId = parseInt(req.params.lotId);
    const slots = await db.select().from(parkingSlotsTable).where(eq(parkingSlotsTable.lotId, lotId));
    res.json(slots);
  } catch (err) {
    req.log.error({ err }, "listParkingSlots error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;

// Backfill: every lot gets an operable gate per configured lane (idempotent).
if (process.env.NODE_ENV !== "test") {
  setTimeout(() => {
    void (async () => {
      const lots = await db.select({ id: parkingLotsTable.id, status: parkingLotsTable.status, siteCode: parkingLotsTable.siteCode }).from(parkingLotsTable);
      for (const lot of lots) {
        await ensureLotLanes(db, lot.id).catch(() => undefined);
        if (lot.status === "active" && !lot.siteCode) {
          await db.update(parkingLotsTable).set({ siteCode: lotSiteCode(lot.id) }).where(eq(parkingLotsTable.id, lot.id)).catch(() => undefined);
        }
      }
    })().catch(() => undefined);
  }, 3000).unref();
}
