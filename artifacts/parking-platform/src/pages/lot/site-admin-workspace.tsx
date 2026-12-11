import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, ClipboardCheck, RefreshCw, Search, X } from "lucide-react";
import { PORTAL_NAV_GROUPS } from "@/store/portal-routes";
import { getSiteAdminDemoData } from "@/data/site-admin-demo-data";
import { useAuthStore } from "@/store/auth-store";
import { rememberSiteAdminReturnTo } from "@/lib/site-admin-return-to";
import SiteAdminLostDamagedTickets from "./site-admin-lost-damaged-tickets";
import { askText } from "@/components/prompt-dialog";

type PageDetails = { purpose: string; workflow: string; required: string[]; checks: string[] };
type SiteRow = { code: string; values: [string, string, string]; href?: string; permissionEdit?: { userId: number; lanes: string[]; options: string[] } };
type SiteData = {
  columns: [string, string, string, string];
  rows: SiteRow[];
  source: string;
  connected: boolean;
  totalRows?: number;
  needsReviewTotal?: number;
  unavailableMessage?: string;
  nextPath?: string;
  nextLabel?: string;
};
type SiteDataResult = { path: string; data: SiteData };
type ApiRecord = Record<string, unknown>;

function readWorkspaceFilters() {
  const params = new URLSearchParams(window.location.search);
  return { search: params.get("q") ?? "", status: params.get("status") ?? "" };
}

function writeWorkspaceFilters(search: string, status: string, historyMode: "push" | "replace") {
  const url = new URL(window.location.href);
  if (search.trim()) url.searchParams.set("q", search);
  else url.searchParams.delete("q");
  if (status) url.searchParams.set("status", status);
  else url.searchParams.delete("status");
  const next = `${url.pathname}${url.search}${url.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next === current) return;
  window.history[historyMode === "push" ? "pushState" : "replaceState"](window.history.state, "", next);
}

class SiteDataLoadError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "SiteDataLoadError";
  }
}

async function getApi<T>(path: string, token: string | null, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    credentials: "include",
    cache: "no-store",
    signal,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new SiteDataLoadError(
      typeof body.error === "string" ? body.error : `Không thể tải dữ liệu (${response.status}).`,
      response.status,
    );
  }
  return body as T;
}

const text = (value: unknown, fallback = "—") => value === null || value === undefined || value === "" ? fallback : String(value);
const dateText = (value: unknown) => {
  if (!value) return "—";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" }).format(date);
};
const moneyText = (value: unknown) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(amount) : "—";
};
function apiRows(rows: ApiRecord[], columns: SiteData["columns"], source: string, row: (item: ApiRecord) => SiteRow): SiteData {
  return { columns, rows: rows.map(row), source, connected: true };
}
const genericColumns: SiteData["columns"] = ["Mã bản ghi", "Thông tin nghiệp vụ", "Trạng thái", "Cập nhật"];
const UNAVAILABLE_SITE_DATA: Record<string, Pick<SiteData, "unavailableMessage" | "nextPath" | "nextLabel">> = {
  "/lot/discounts": {
    unavailableMessage: "API hiện chưa cung cấp lịch sử giảm giá và người phê duyệt; không thể suy ra từ giao dịch tổng.",
  },
  "/lot/operating-hours": {
    unavailableMessage: "API chưa lưu giờ vận hành và ngoại lệ ngày nghỉ của bãi.",
    nextPath: "/lot/site-information",
    nextLabel: "Xem hồ sơ bãi",
  },
  "/lot/system-logs": {
    unavailableMessage: "Nhật ký hệ thống toàn mạng chỉ dành cho Super Admin. Site Admin có thể xem nhật ký xác nhận tiền mặt của bãi.",
    nextPath: "/lot/audit-logs",
    nextLabel: "Mở nhật ký xác nhận tiền mặt",
  },
};

type SitePageFamily = "sessions" | "finance" | "pricing" | "site" | "local" | "people" | "cards" | "audit";
function pageFamily(path: string): SitePageFamily {
  if (path.includes("ticket") || path === "/lot/membership" || path === "/lot/operations/manual") return "sessions";
  if (["/lot/refunds", "/lot/discounts", "/lot/reconciliation"].includes(path)) return "finance";
  if (path.includes("pricing") || ["/lot/rate-plans", "/lot/vehicle-categories"].includes(path)) return "pricing";
  if (["/lot/site-information", "/lot/zones", "/lot/lane-topology", "/lot/operating-hours"].includes(path)) return "site";
  if (path.startsWith("/lot/local/") || ["/lot/local-mode", "/lot/synchronization", "/lot/offline-policies", "/lot/failover"].includes(path)) return "local";
  if (["/lot/shifts", "/lot/permissions"].includes(path)) return "people";
  if (path === "/lot/card-pass/catalog") return "cards";
  return "audit";
}

const FAMILY_LABELS: Record<SitePageFamily, { eyebrow: string; table: string; search: string }> = {
  sessions: { eyebrow: "Điều hành lượt gửi", table: "Vé và phiên xe trong phạm vi bãi", search: "Tìm biển số, mã vé hoặc mã lượt" },
  finance: { eyebrow: "Tài chính bãi xe", table: "Giao dịch và khoản cần đối chiếu", search: "Tìm mã giao dịch, phiên hoặc biển số" },
  pricing: { eyebrow: "Giá và quy tắc áp dụng", table: "Cấu hình giá đang được cấp cho bãi", search: "Tìm biểu giá, nhóm xe hoặc quy tắc" },
  site: { eyebrow: "Cấu hình mặt bằng", table: "Thông tin bãi, khu vực và làn", search: "Tìm mã khu, làn hoặc thiết bị" },
  local: { eyebrow: "Hạ tầng tại bãi", table: "Local Core, thiết bị và trạng thái kết nối", search: "Tìm node, thiết bị hoặc trạng thái" },
  people: { eyebrow: "Nhân sự và quyền", table: "Nhân viên và phân công được cấp", search: "Tìm nhân viên, vai trò hoặc ca" },
  cards: { eyebrow: "Thẻ và vé", table: "Danh mục chính sách được cấp cho bãi", search: "Tìm mã hoặc tên chính sách" },
  audit: { eyebrow: "Kiểm soát và nhật ký", table: "Sự kiện được ghi nhận trong phạm vi bãi", search: "Tìm mã sự kiện, người thực hiện hoặc nội dung" },
};

async function loadSiteData(path: string, token: string | null, signal: AbortSignal): Promise<SiteData> {
  const unavailable = UNAVAILABLE_SITE_DATA[path];
  if (unavailable) {
    return {
      columns: genericColumns,
      rows: [],
      source: "Chức năng chưa có API dữ liệu phù hợp với quyền Site Admin",
      connected: false,
      ...unavailable,
    };
  }
  if (path === "/lot/card-pass/catalog") {
    const policies = await getApi<ApiRecord[]>("/api/tickets/card-pass/policies", token, signal);
    return apiRows(policies, ["Mã chính sách", "Tên · mô tả", "Phí / giới hạn", "Trạng thái"], "/api/tickets/card-pass/policies (chính sách được cấp cho bãi)", (item) => ({
      code: text(item.code ?? item.id), values: [`${text(item.name)} · ${({ car: "Ô tô", motorbike: "Xe máy", truck: "Xe tải" } as Record<string, string>)[String(item.vehicleType)] ?? text(item.vehicleType)} · ${text(item.termMonths)} tháng/kỳ`, `${moneyText(item.monthlyFee)}/tháng · còn ${text(item.remainingVehicles)}/${text(item.maxVehicles)} suất`, item.enabled === true ? "Đang bật" : "Đang tắt"],
    }));
  }
  if (["/lot/tickets", "/lot/tickets/lost-damaged", "/lot/membership"].includes(path)) {
    const tickets = await getApi<ApiRecord[]>("/api/tickets?limit=500", token, signal);
    const selected = path === "/lot/membership" ? tickets.filter((item) => item.ticketType === "monthly") : tickets;
    return apiRows(selected, ["Mã vé", "Biển số · loại · chủ thể", "Thời điểm", "Trạng thái / thanh toán"], "/api/tickets", (item) => ({
      code: text(item.ticketNumber, `TICKET-${item.id}`),
      values: [`${text(item.plateNumber)} · ${text(item.ticketType)} · ${text(item.ownerName)}`, dateText(item.createdAt ?? item.entryTime), `${text(item.status)} · ${text(item.paymentStatus)}`],
    }));
  }
  if (["/lot/operations/manual", "/lot/vehicle-history"].includes(path) || path === "/lot/operations/manual") {
    const sessions = await getApi<ApiRecord[]>("/api/parking-sessions", token, signal);
    return apiRows(sessions, ["Mã lượt", "Biển số · loại xe · khu", "Thời điểm", "Trạng thái · phí"], "/api/parking-sessions", (item) => ({
      code: text(item.id, "—"), values: [`${text(item.plateNumber)} · ${text(item.vehicleType)} · ${text(item.zone)}`, dateText(item.entryTime), `${text(item.status)} · ${moneyText(item.fee)}`],
    }));
  }
  if (["/lot/customers", "/lot/vehicles", "/lot/vehicles/registered", "/lot/blacklist"].includes(path)) {
    const ledger = await getApi<{ customers: ApiRecord[]; vehicles: ApiRecord[]; sessions: ApiRecord[] }>("/api/vehicles/customer-ledger", token, signal);
    if (path === "/lot/customers") return apiRows(ledger.customers, ["Mã khách", "Tên · loại hồ sơ", "Phương tiện · vé liên kết", "Định danh"], "/api/vehicles/customer-ledger", (item) => ({
      code: text(item.id), values: [`${text(item.name)} · ${text(item.customerKind)}`, `${Array.isArray(item.vehicleIds) ? item.vehicleIds.length : 0} xe · ${Array.isArray(item.ticketIds) ? item.ticketIds.length : 0} vé`, text(item.customerKind)],
    }));
    const vehicles = path === "/lot/blacklist" ? ledger.vehicles.filter((item) => item.isBlacklisted === true) : ledger.vehicles;
    return apiRows(vehicles, ["Mã xe", "Biển số · loại · hãng/model", "Chủ hồ sơ", "Trạng thái"], "/api/vehicles/customer-ledger", (item) => ({
      code: text(item.id), values: [`${text(item.plateNumber)} · ${text(item.vehicleType)} · ${text(item.brand)} ${text(item.model, "")}`.trim(), text(item.customerId, "Chưa liên kết"), item.isBlacklisted ? "Cảnh báo" : "Bình thường"],
    }));
  }
  if (path === "/lot/reconciliation") {
    const report = await getApi<{
      items: ApiRecord[];
      total: number;
      needsReviewTotal: number;
    }>("/api/transactions/search?page=1&pageSize=100", token, signal);
    const statusLabels: Record<string, string> = {
      matched: "Khớp nội bộ",
      mismatch: "Lệch cần kiểm tra",
      paid_not_exited: "Đã thu · phiên chưa kết thúc",
      refunded: "Đã hoàn",
      failed: "Thất bại",
      pending: "Chờ xử lý",
    };
    return {
      ...apiRows(
        report.items ?? [],
        ["Mã giao dịch", "Phiên · biển số · phương thức", "Số tiền · thời điểm", "Đối chiếu nội bộ"],
        "/api/transactions/search (giao dịch thuộc phạm vi bãi; không phải sao kê quyết toán của cổng)",
        (item) => {
          const status = text(item.reconciliationStatus, text(item.status));
          const reason = text(item.reconciliationReason
            ?? (["failed", "paid_not_exited"].includes(status) ? item.reviewReason : ""), "");
          return {
            code: text(item.id),
            values: [
              `${text(item.sessionId)} · ${text(item.plateNumber)} · ${text(item.paymentMethod)}`,
              `${moneyText(item.amount)} · ${dateText(item.createdAt)}`,
              `${statusLabels[status] ?? status}${reason ? ` · ${reason}` : ""}`,
            ],
          };
        },
      ),
      totalRows: report.total,
      needsReviewTotal: report.needsReviewTotal,
    };
  }
  if (["/lot/refunds", "/lot/discounts"].includes(path)) {
    const transactions = await getApi<ApiRecord[]>("/api/transactions", token, signal);
    const selected = path === "/lot/refunds" ? transactions.filter((item) => item.status === "refunded" || item.status === "refund_pending") : transactions;
    const reconciliationStatus = (status: unknown) => ({
      succeeded: "Đã thu",
      pending: "Chờ đối soát",
      refund_pending: "Chờ xử lý",
      refunded: "Đã hoàn",
      failed: "Thất bại",
    }[text(status)] ?? text(status));
    return apiRows(selected, ["Mã giao dịch", "Phiên · biển số · phương thức", "Số tiền · thời điểm", "Trạng thái"], "/api/transactions", (item) => ({
      code: text(item.id), values: [`${text(item.sessionId)} · ${text(item.plateNumber)} · ${text(item.paymentMethod)}`, `${moneyText(item.amount)} · ${dateText(item.createdAt)}`, reconciliationStatus(item.status)],
    }));
  }
  if (path === "/lot/cashier-shifts") {
    const summary = await getApi<{ items: ApiRecord[] }>("/api/cashier-shifts/summary?limit=50", token, signal);
    return apiRows(summary.items ?? [], ["Mã ca", "Nhân viên", "Mở ca", "Trạng thái · giao dịch tiền mặt"], "/api/cashier-shifts/summary", (item) => ({
      code: text(item.id), values: [text(item.operatorName), dateText(item.openedAt), `${text(item.status)} · ${moneyText(item.cashAmount)}`],
    }));
  }
  if (path === "/lot/shifts") {
    const summary = await getApi<{ items: ApiRecord[] }>("/api/cashier-shifts/summary?limit=100", token, signal);
    return apiRows(summary.items ?? [], ["Mã ca", "Nhân viên · bắt đầu", "Kết thúc", "Trạng thái"], "/api/cashier-shifts/summary (ca thực tế)", (item) => ({
      code: text(item.id), values: [text(item.operatorName), dateText(item.openedAt), `${dateText(item.closedAt)} · ${text(item.status)}`],
    }));
  }
  if (path === "/lot/permissions") {
    const access = await getApi<{ accounts: ApiRecord[]; lanes: string[] }>("/api/staff/site-access", token, signal);
    return apiRows(access.accounts ?? [], ["Tài khoản", "Quyền hiệu lực theo vai trò", "Làn được gán", "Trạng thái"], "/api/staff/site-access (bãi hiện tại)", (item) => ({
      code: text(item.name), values: [text(item.role), Array.isArray(item.effectivePermissions) ? item.effectivePermissions.join(" · ") : "—", Array.isArray(item.assignedLanes) && item.assignedLanes.length ? item.assignedLanes.join(", ") : "Toàn bộ làn của bãi"],
      permissionEdit: { userId: Number(item.id), lanes: Array.isArray(item.assignedLanes) ? item.assignedLanes as string[] : [], options: access.lanes ?? [] },
    }));
  }
  if (path.includes("pricing") || path === "/lot/rate-plans" || path === "/lot/vehicle-categories") {
    const rules = await getApi<ApiRecord[]>("/api/pricing", token, signal);
    return apiRows(rules, ["Mã biểu giá", "Tên · loại áp dụng", "Giá", "Hiệu lực"], "/api/pricing", (item) => ({
      code: text(item.id), values: [`${text(item.name)} · ${text(item.vehicleType)}`, [item.pricePerHour, item.pricePerDay, item.pricePerMonth].filter((value) => value != null).map(moneyText).join(" · ") || "—", text(item.active === false ? "Ngừng áp dụng" : "Đang cấu hình")],
    }));
  }
  if (path === "/lot/site-information") {
    const lots = await getApi<ApiRecord[]>("/api/parking-lots", token, signal);
    return apiRows(lots, ["Mã bãi", "Bãi · địa chỉ", "Sức chứa / cập nhật", "Trạng thái · mô hình"], "/api/parking-lots (bãi được phân quyền)", (item) => ({
      code: text(item.id), values: [`${text(item.name)} · ${text(item.address)}`, `${text(item.capacity)} chỗ · ${dateText(item.updatedAt)}`, `${text(item.status)} · ${text(item.deploymentMode)}`],
    }));
  }
  if (path === "/lot/zones") {
    const zones = await getApi<ApiRecord[]>("/api/zones", token, signal);
    return apiRows(zones, ["Mã khu", "Tên · tầng · loại", "Sức chứa", "Mô tả"], "/api/zones (đã giới hạn theo bãi)", (item) => ({
      code: text(item.id), values: [`${text(item.name)} · tầng ${text(item.floor)} · ${text(item.zoneType)}`, `${text(item.capacity)} chỗ`, text(item.status ?? item.description)],
    }));
  }
  if (["/lot/lane-topology", "/lot/local/lane-mapping"].includes(path)) {
    const gates = await getApi<ApiRecord[]>("/api/parking-gates", token, signal);
    return apiRows(gates, ["Mã làn", "Tên · hướng · thiết bị", "Ghi chú", "Trạng thái"], "/api/parking-gates (đã giới hạn theo bãi)", (item) => ({
      code: text(item.laneKey ?? item.id), values: [`${text(item.name)} · ${text(item.gateType)} · thiết bị ${text(item.deviceId)}`, text(item.notes), text(item.status)],
    }));
  }
  if (["/lot/local/devices", "/lot/local/device-connections"].includes(path)) {
    const devices = await getApi<ApiRecord[]>("/api/devices", token, signal);
    return apiRows(devices, ["Mã thiết bị", "Tên · loại · model", "Làn", "Kết nối · trạng thái"], "/api/devices (đã giới hạn theo bãi)", (item) => ({
      code: text(item.id), values: [`${text(item.name)} · ${text(item.type)} · ${text(item.model)}`, text(item.laneCode), `${text(item.connectionType)} · ${text(item.status)}`],
    }));
  }
  if (["/lot/local/nodes", "/lot/local/node-assignments", "/lot/local-mode", "/lot/synchronization", "/lot/offline-policies", "/lot/failover"].includes(path)) {
    const operations = await getApi<ApiRecord>("/api/local-core/site-admin/operations", token, signal);
    const installation = operations.installation && typeof operations.installation === "object"
      ? operations.installation as ApiRecord
      : null;
    if (path === "/lot/local/node-assignments") {
      return apiRows(installation ? [installation] : [], ["Mã Local Core", "Node được gán cho bãi", "Phiên bản", "Trạng thái"], "/api/local-core/site-admin/operations (Local Core thuộc bãi hiện tại)", (item) => ({
        code: text(item.id),
        values: [
          `${text(item.name)} · bãi #${text(operations.lotId)}`,
          text(item.softwareVersion),
          text(item.status),
        ],
        href: "/lot/local/lane-mapping",
      }));
    }
    if (path === "/lot/local/nodes") {
      const rows = installation ? [installation] : [];
      return apiRows(rows, ["Mã Local Core", "Tên · phiên bản", "Heartbeat / sync", "Trạng thái"], "/api/local-core/site-admin/operations", (item) => ({
        code: text(item.id),
        values: [`${text(item.name)} · ${text(item.softwareVersion)}`, `${dateText(item.lastHeartbeatAt)} · ${dateText(item.lastSyncAt)}`, text(item.status)],
        href: `/lot/local-mode?q=${encodeURIComponent(text(item.id))}`,
      }));
    }
    if (path === "/lot/local-mode") {
      return apiRows(installation ? [installation] : [], ["Mã Local Core", "Chế độ ngoại tuyến", "Heartbeat · đồng bộ", "Trạng thái"], "/api/local-core/site-admin/operations", (item) => ({
        code: text(item.id), values: [text(item.offlineAccessMode), `${dateText(item.lastHeartbeatAt)} · ${dateText(item.lastSyncAt)}`, text(item.status)],
        href: `/lot/local/nodes?q=${encodeURIComponent(text(item.id))}`,
      }));
    }
    if (path === "/lot/synchronization") {
      const errors = Array.isArray(operations.syncErrors) ? operations.syncErrors as ApiRecord[] : [];
      return apiRows(errors, ["Mã sự kiện", "Loại · phiên liên quan", "Nhận lúc", "Trạng thái / lỗi"], "/api/local-core/site-admin/operations (lỗi chờ đồng bộ)", (item) => ({
        code: text(item.eventId),
        values: [`${text(item.eventType)} · phiên ${text(item.localSessionId)}`, dateText(item.receivedAt), `${text(item.status)} · ${text(item.reason)}`],
        href: typeof item.relatedPath === "string" ? item.relatedPath : undefined,
      }));
    }
    if (path === "/lot/offline-policies") {
      return apiRows(installation ? [installation] : [], ["Mã Local Core", "Chính sách ngoại tuyến", "Heartbeat · đồng bộ", "Trạng thái"], "/api/local-core/site-admin/operations", (item) => ({
        code: text(item.id), values: [`${text(item.offlineAccessMode)} · ${text(item.eligiblePassCount, "0")} vé tháng hợp lệ`, `${dateText(item.lastHeartbeatAt)} · ${dateText(item.lastSyncAt)}`, text(item.status)],
        href: `/lot/local/nodes?q=${encodeURIComponent(text(item.id))}`,
      }));
    }
    const events = Array.isArray(operations.transitionEvents) ? operations.transitionEvents as ApiRecord[] : [];
    return apiRows(events, ["Mã sự kiện", "Chuyển trạng thái", "Thời điểm", "Trạng thái · nội dung"], "/api/local-core/site-admin/operations (heartbeat thật)", (item) => ({
      code: text(item.id), values: [`${text(item.eventType)}`, dateText(item.occurredAt), `${text(item.status)} · ${text(item.message)}`],
      href: typeof item.relatedPath === "string" ? item.relatedPath : undefined,
    }));
  }
  if (path === "/lot/audit-logs") {
    const lots = await getApi<ApiRecord[]>("/api/parking-lots", token, signal);
    const lotId = Number(lots[0]?.id);
    if (!Number.isSafeInteger(lotId) || lotId < 1) {
      return { columns: ["Mã sự kiện", "Người thực hiện", "Kết quả", "Thời điểm"], rows: [], source: "/api/audit-logs/cash-payment-confirmations", connected: true };
    }
    const result = await getApi<{ items: ApiRecord[] }>(`/api/audit-logs/cash-payment-confirmations?lotId=${lotId}&limit=100`, token, signal);
    return apiRows(result.items ?? [], ["Mã lượt", "Người xác nhận · lý do", "Thời điểm", "Giao dịch"], "/api/audit-logs/cash-payment-confirmations (bãi được phân quyền)", (item) => ({
      code: text(item.sessionId), values: [`${text(item.actorName)} · ${text(item.reasonCode)}`, dateText(item.occurredAt), `Giao dịch #${text(item.transactionId)}`],
    }));
  }
  return {
    columns: genericColumns,
    rows: [],
    source: "Chức năng chưa có API đọc an toàn cho nghiệp vụ này",
    connected: false,
    unavailableMessage: "Chưa có API nghiệp vụ để tải danh sách này.",
  };
}

const DEFAULT_DETAILS: PageDetails = {
  purpose: "Theo dõi đúng nghiệp vụ trong phạm vi bãi được phân quyền.",
  workflow: "Tra cứu bản ghi → kiểm tra thông tin → lưu thao tác và người thực hiện.",
  required: ["Mã bản ghi", "Thời điểm", "Trạng thái", "Người xử lý"],
  checks: ["Xác nhận đúng bãi và đối tượng", "Lưu dấu vết thay đổi"],
};

const PAGE_DETAILS: Record<string, PageDetails> = {
  "/lot/tickets": { purpose: "Tra cứu vé lượt đang hoạt động và trạng thái thanh toán.", workflow: "Ghi nhận lượt vào → tính phí → xác nhận thanh toán → hoàn tất lượt ra.", required: ["Mã vé / lượt", "Biển số", "Giờ vào", "Phí và phương thức thanh toán"], checks: ["Đối chiếu biển số với lượt xe", "Không cho hoàn tất khi chưa xác nhận thanh toán"] },
  "/lot/tickets/lost-damaged": { purpose: "Xử lý vé mất hoặc hỏng mà vẫn giữ liên kết với lượt xe gốc.", workflow: "Tra cứu lượt → xác minh chủ xe và bằng chứng → ghi nhận quyết định.", required: ["Mã lượt", "Biển số", "Người báo", "Lý do và bằng chứng"], checks: ["Không tạo lượt thay thế trùng", "Ghi người duyệt và thời điểm"] },
  "/lot/operations/manual": { purpose: "Ghi nhận vào/ra thủ công khi thiết bị hoặc kết nối gặp sự cố.", workflow: "Chọn làn → xác minh xe → nhập lý do → gửi duyệt hoặc ghi nhận theo quyền.", required: ["Hướng vào/ra", "Biển số", "Thời điểm", "Lý do", "Người thao tác"], checks: ["Bắt buộc có lý do", "Gắn nhãn thao tác thủ công trong lịch sử"] },
  "/lot/customers": { purpose: "Tra cứu thông tin khách hàng đã có liên kết với hoạt động tại bãi.", workflow: "Tìm khách → xem phương tiện và lịch sử → cập nhật thông tin được phép.", required: ["Mã khách", "Tên", "Điện thoại", "Phương tiện liên quan"], checks: ["Không gộp khách chỉ dựa trên biển số", "Ẩn dữ liệu nhạy cảm theo quyền"] },
  "/lot/vehicles": { purpose: "Quản lý hồ sơ phương tiện và các lượt đỗ liên quan.", workflow: "Tra cứu biển số → đối chiếu loại xe và chủ xe → xem trạng thái.", required: ["Biển số chuẩn hóa", "Loại xe", "Khách hàng", "Trạng thái"], checks: ["Không tạo trùng biển số", "Giữ khách vãng lai ở trạng thái chưa định danh"] },
  "/lot/vehicle-history": { purpose: "Xem dòng thời gian vào/ra, vé và thanh toán của phương tiện.", workflow: "Tìm biển số hoặc mã lượt → lọc thời gian → mở từng sự kiện.", required: ["Biển số / mã lượt", "Giờ vào và ra", "Làn", "Phí"], checks: ["Hiển thị theo thời gian", "Đối chiếu cùng một lượt xe"] },
  "/lot/membership": { purpose: "Tra cứu quyền thành viên và hiệu lực sử dụng bãi.", workflow: "Tìm thành viên → kiểm tra gói và thời hạn → xem xe được phép sử dụng.", required: ["Mã thành viên", "Chủ thẻ", "Gói", "Ngày hết hạn", "Trạng thái"], checks: ["Không cho dùng quyền hết hạn hoặc bị khóa"] },
  "/lot/vehicles/registered": { purpose: "Quản lý xe đã đăng ký theo khách hàng hoặc vé tháng.", workflow: "Tra cứu hồ sơ → xác minh biển số → kiểm tra vé và bãi được phép.", required: ["Biển số", "Chủ xe", "Mã vé", "Thời hạn", "Bãi áp dụng"], checks: ["Không suy đoán chủ xe khi thiếu dữ liệu"] },
  "/lot/blacklist": { purpose: "Theo dõi xe cần cảnh báo hoặc kiểm tra bổ sung khi vào/ra.", workflow: "Tìm biển số → xem lý do và hạn hiệu lực → ghi nhận kết quả xử lý.", required: ["Biển số", "Lý do", "Mức cảnh báo", "Ngày hiệu lực", "Người tạo"], checks: ["Cảnh báo không tự thay thế quyết định của người có quyền", "Lưu lịch sử gỡ cảnh báo"] },
  "/lot/card-pass/catalog": { purpose: "Xem loại thẻ, loại vé và chính sách được Super Admin cấp cho bãi.", workflow: "Chọn danh mục → xem điều kiện áp dụng → kiểm tra trạng thái được bật.", required: ["Mã và tên loại", "Đối tượng", "Thời hạn", "Phí", "Trạng thái"], checks: ["Bãi chỉ dùng cấu hình được cấp", "Không sửa chính sách cấp mạng lưới"] },
  "/lot/cashier-shifts": { purpose: "Đối chiếu ca thu ngân với giao dịch tiền mặt và số dư bàn giao.", workflow: "Mở ca → ghi giao dịch → kiểm đếm → bàn giao và khóa ca.", required: ["Người thu ngân", "Giờ mở/đóng", "Tiền đầu ca", "Tổng thu", "Chênh lệch"], checks: ["Không sửa ca đã khóa nếu thiếu quyền", "Ghi nhận chênh lệch và lý do"] },
  "/lot/refunds": { purpose: "Tra cứu và xử lý yêu cầu hoàn tiền theo giao dịch gốc.", workflow: "Mở giao dịch → xác minh trạng thái → duyệt hoặc từ chối hoàn.", required: ["Mã giao dịch", "Số tiền", "Lý do", "Người đề nghị", "Quyết định"], checks: ["Không hoàn vượt số tiền đã thu", "Tránh hoàn trùng giao dịch"] },
  "/lot/discounts": { purpose: "Theo dõi miễn phí, giảm giá và người phê duyệt.", workflow: "Chọn lượt → áp dụng quy tắc được cấp → ghi nhận lý do và người duyệt.", required: ["Lượt xe", "Mức giảm", "Lý do", "Người duyệt", "Thời điểm"], checks: ["Không giảm ngoài giới hạn", "Ghi rõ giá trước và sau giảm"] },
  "/lot/reconciliation": { purpose: "Rà soát tính nhất quán của giao dịch nội bộ trong phạm vi bãi.", workflow: "Tìm giao dịch → xem trạng thái đối chiếu nội bộ → mở hồ sơ liên quan nếu cần.", required: ["Mã giao dịch", "Phiên xe", "Số tiền đã ghi nhận", "Trạng thái đối chiếu"], checks: ["Không trình bày báo cáo nội bộ như sao kê quyết toán của cổng", "Giữ nguyên giao dịch gốc"] },
  "/lot/rate-plans": { purpose: "Xem các biểu giá đang áp dụng cho bãi.", workflow: "Chọn biểu giá → kiểm tra nhóm xe và thời gian → xem hiệu lực.", required: ["Mã biểu giá", "Nhóm xe", "Đơn vị tính", "Mức phí", "Hiệu lực"], checks: ["Không có hai biểu giá xung đột cùng phạm vi"] },
  "/lot/vehicle-categories": { purpose: "Quản lý nhóm phương tiện được dùng khi tính phí.", workflow: "Chọn nhóm → kiểm tra thuộc tính xe → xác nhận liên kết biểu giá.", required: ["Mã nhóm", "Tên nhóm", "Loại xe", "Quy tắc tính phí"], checks: ["Giữ tên nhóm nhất quán với biểu giá và vé"] },
  "/lot/pricing/hourly-daily": { purpose: "Xem phí gửi theo giờ/ngày và các mốc tính phí.", workflow: "Chọn nhóm xe → xem đơn vị thời gian → kiểm tra phí tối đa.", required: ["Loại xe", "Đơn vị tính", "Mức phí", "Mức trần", "Hiệu lực"], checks: ["Hiển thị rõ cách làm tròn thời gian"] },
  "/lot/pricing/monthly": { purpose: "Xem phí vé tháng theo loại xe và kỳ hạn.", workflow: "Chọn loại vé → xem phí và thời hạn → kiểm tra bãi được áp dụng.", required: ["Loại xe", "Phí tháng", "Thời hạn", "Ngày hiệu lực"], checks: ["Không cấp vé ngoài chính sách được phép"] },
  "/lot/pricing/grace-period": { purpose: "Xem thời gian miễn phí trước/sau thời điểm tính phí.", workflow: "Kiểm tra chiều vào/ra → xem số phút miễn phí → xác nhận phạm vi.", required: ["Số phút", "Hướng áp dụng", "Điều kiện", "Thời gian hiệu lực"], checks: ["Nêu rõ áp dụng một lần hay mỗi lượt"] },
  "/lot/pricing/holidays": { purpose: "Theo dõi giá đặc biệt theo ngày lễ hoặc khung thời gian.", workflow: "Chọn ngày/khung giờ → xem mức giá → phát hiện trùng quy tắc.", required: ["Tên dịp", "Ngày bắt đầu/kết thúc", "Nhóm xe", "Mức phí"], checks: ["Không để quy tắc ngày lễ chồng lấn ngoài dự kiến"] },
  "/lot/site-information": { purpose: "Xem hồ sơ định danh và thông tin vận hành của bãi.", workflow: "Kiểm tra tên, địa chỉ, mô hình triển khai và trạng thái.", required: ["Mã bãi", "Tên", "Địa chỉ / link bản đồ", "Mô hình", "Giờ hoạt động"], checks: ["Không hiển thị tọa độ rời nếu vị trí dùng link bản đồ"] },
  "/lot/zones": { purpose: "Xem tầng, khu vực và sức chứa theo khu.", workflow: "Chọn khu → xem vị trí và giới hạn → đối chiếu xe đang có.", required: ["Mã khu", "Tên/tầng", "Sức chứa", "Loại xe", "Trạng thái"], checks: ["Tổng sức chứa khu không vượt sức chứa bãi"] },
  "/lot/lane-topology": { purpose: "Xem các làn vào/ra và thiết bị gắn với từng làn.", workflow: "Chọn làn → kiểm tra hướng → đối chiếu ANPR, camera giám sát và barie.", required: ["Mã làn", "Hướng", "Node", "Thiết bị", "Trạng thái kết nối"], checks: ["Không gán nhầm làn vào/ra", "Một barie không phục vụ hai hướng xung đột"] },
  "/lot/operating-hours": { purpose: "Xem giờ mở cửa và ngoại lệ ngày nghỉ của bãi.", workflow: "Chọn ngày trong tuần → kiểm tra giờ → xem ngoại lệ.", required: ["Ngày", "Giờ mở/đóng", "Ngày nghỉ", "Quy tắc nhận xe"], checks: ["Không có khoảng giờ đóng/mở chồng lấn"] },
  "/lot/local/nodes": { purpose: "Theo dõi Local Core và Edge Node được gán cho bãi.", workflow: "Kiểm tra phiên bản, heartbeat và lần đồng bộ gần nhất.", required: ["Mã node", "Vai trò", "Phiên bản", "Heartbeat", "Trạng thái"], checks: ["Telemetry demo phải phân biệt với heartbeat thật"] },
  "/lot/local/node-assignments": { purpose: "Xem Local Core đang được gán cho bãi hiện tại và mở sơ đồ làn để kiểm tra thiết bị liên quan.", workflow: "Xác nhận node thuộc bãi → mở sơ đồ làn → kiểm tra thiết bị theo cấu hình hiện tại.", required: ["Local Core", "Bãi được gán", "Phiên bản", "Trạng thái"], checks: ["Chỉ hiển thị node thuộc bãi đang đăng nhập", "Không tạo phân công thiết bị giả khi API chưa cung cấp dữ liệu đó"] },
  "/lot/local/devices": { purpose: "Xem danh mục thiết bị tại bãi; cấu hình thiết bị trung tâm thuộc Super Admin.", workflow: "Lọc theo node/làn → xem model, serial, giao thức và trạng thái.", required: ["Loại", "Model", "Serial", "Kết nối", "Node/làn"], checks: ["Site Admin chỉ xem; không thay cấu hình mạng lưới"] },
  "/lot/local/device-connections": { purpose: "Theo dõi trạng thái kết nối và lỗi truyền thông của thiết bị.", workflow: "Chọn thiết bị → kiểm tra giao thức/cổng → xem lần kiểm tra gần nhất.", required: ["Thiết bị", "Giao thức", "Cổng", "Trạng thái", "Thời điểm"], checks: ["Không công khai thông tin xác thực kết nối"] },
  "/lot/local/lane-mapping": { purpose: "Đối chiếu từng camera, đầu đọc và barie với hướng làn.", workflow: "Chọn làn → xem thiết bị đầu vào/ra → xác nhận gán đúng hướng.", required: ["Làn", "Hướng", "ANPR", "Camera giám sát", "Barie"], checks: ["Thiết bị giám sát và ANPR phải tách đúng vai trò"] },
  "/lot/shifts": { purpose: "Xem các ca thu ngân đã ghi nhận với nhân viên, giờ mở/đóng và trạng thái.", workflow: "Đối chiếu người mở ca, thời điểm bắt đầu/kết thúc và trạng thái đóng ca trước khi rà soát bàn giao.", required: ["Mã ca", "Nhân viên", "Giờ mở/đóng", "Trạng thái"], checks: ["Không suy diễn lịch phân công tương lai từ các ca đã ghi nhận"] },
  "/lot/permissions": { purpose: "Xem quyền theo vai trò trong phạm vi bãi.", workflow: "Chọn người dùng → đối chiếu vai trò → xác nhận phạm vi thao tác.", required: ["Tài khoản", "Vai trò", "Bãi/làn", "Quyền nhạy cảm"], checks: ["Mặc định từ chối quyền dữ liệu chủ xe và thanh toán"] },
  "/lot/audit-logs": { purpose: "Tra cứu ai đã xem hoặc thay đổi dữ liệu và cấu hình.", workflow: "Lọc người dùng/thời gian → xem sự kiện → mở chi tiết.", required: ["Người thực hiện", "Hành động", "Đối tượng", "Thời điểm", "Kết quả"], checks: ["Không ghi lộ số thẻ/RFID đầy đủ hoặc dữ liệu thanh toán"] },
  "/lot/local-mode": { purpose: "Xem chế độ hoạt động Local hiện tại và trạng thái kết nối Cloud.", workflow: "Kiểm tra trạng thái → xem giới hạn chức năng → chỉ chuyển chế độ theo quyền.", required: ["Chế độ", "Lý do", "Người thay đổi", "Thời điểm"], checks: ["Không giả lập trạng thái thiết bị như telemetry thật"] },
  "/lot/synchronization": { purpose: "Theo dõi hàng đợi đồng bộ và lần đồng bộ gần nhất.", workflow: "Chọn trạng thái → xem số bản ghi chờ/lỗi → thử lại theo quyền.", required: ["Node", "Thời điểm", "Số lượng", "Trạng thái", "Lỗi"], checks: ["Giữ nguyên bản ghi gốc khi đồng bộ thất bại"] },
  "/lot/offline-policies": { purpose: "Xem quy tắc ra/vào khi Local mất kết nối.", workflow: "Kiểm tra hành động mặc định → xem loại credential → đối chiếu thời hạn.", required: ["Chế độ ngoại tuyến", "Credential", "Thời hạn cache", "Người duyệt"], checks: ["Mặc định từ chối nếu thiếu policy hợp lệ"] },
  "/lot/failover": { purpose: "Theo dõi các lần Local Core mất heartbeat và thời điểm phục hồi đã được ghi nhận.", workflow: "Kiểm tra sự kiện ngoại tuyến → xem thời điểm phục hồi → mở node liên quan.", required: ["Mã sự kiện", "Trạng thái", "Lý do", "Thời điểm"], checks: ["Chỉ hiển thị sự kiện có heartbeat/alert lưu thật; không giả định có node dự phòng"] },
  "/lot/system-logs": { purpose: "Tra cứu lỗi hệ thống và cảnh báo có ảnh hưởng đến bãi.", workflow: "Lọc mức độ/thời gian → xem nguồn → theo dõi khắc phục.", required: ["Mức độ", "Nguồn", "Thông điệp", "Thời điểm", "Trạng thái xử lý"], checks: ["Phân biệt cảnh báo vận hành với sự kiện telemetry"] },
};

export default function SiteAdminWorkspace() {
  const [path, setLocation] = useLocation();
  const token = useAuthStore((state) => state.token);
  const logout = useAuthStore((state) => state.logout);
  const menu = useMemo(() => PORTAL_NAV_GROUPS.lot_admin
    .flatMap((group) => group.items.map((item) => ({ ...item, group: group.label })))
    .find((item) => item.path === path), [path]);
  const title = menu?.name ?? "Nghiệp vụ bãi xe";
  const details = PAGE_DETAILS[path] ?? DEFAULT_DETAILS;
  const family = pageFamily(path);
  const familyLabels = FAMILY_LABELS[family];
  const sampleData = import.meta.env.DEV ? getSiteAdminDemoData(path) : undefined;
  const dataQuery = useQuery({
    queryKey: ["site-admin-workspace", path, token],
    queryFn: async ({ signal }): Promise<SiteDataResult> => ({
      path,
      data: await loadSiteData(path, token, signal),
    }),
    staleTime: 20_000,
    refetchOnWindowFocus: true,
    enabled: path !== "/lot/tickets/lost-damaged",
  });
  const liveData = !dataQuery.isError && dataQuery.data?.path === path ? dataQuery.data.data : undefined;
  const loadErrorStatus = dataQuery.error instanceof SiteDataLoadError ? dataQuery.error.status : null;
  const isSessionExpired = loadErrorStatus === 401;
  const isAccessDenied = loadErrorStatus === 403;
  const [search, setSearch] = useState("");
  const [columnFilter, setColumnFilter] = useState("");
  const [selectedRowCode, setSelectedRowCode] = useState<string | null>(null);
  const selectedRow = liveData?.rows.find((row) => row.code === selectedRowCode) ?? null;
  const searchHistoryEntryCreated = useRef(false);
  useEffect(() => {
    const syncFromUrl = () => {
      const filters = readWorkspaceFilters();
      setSearch(filters.search);
      setColumnFilter(filters.status);
      setSelectedRowCode(null);
      searchHistoryEntryCreated.current = false;
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, [path]);
  const updateSearch = (value: string) => {
    setSearch(value);
    const historyMode = searchHistoryEntryCreated.current ? "replace" : "push";
    searchHistoryEntryCreated.current = true;
    writeWorkspaceFilters(value, columnFilter, historyMode);
  };
  const updateColumnFilter = (value: string) => {
    setColumnFilter(value);
    searchHistoryEntryCreated.current = false;
    writeWorkspaceFilters(search, value, "push");
  };
  const removeSearchFilter = () => {
    setSearch("");
    setSelectedRowCode(null);
    searchHistoryEntryCreated.current = false;
    writeWorkspaceFilters("", columnFilter, "push");
  };
  const removeColumnFilter = () => {
    setColumnFilter("");
    setSelectedRowCode(null);
    searchHistoryEntryCreated.current = false;
    writeWorkspaceFilters(search, "", "push");
  };
  const resetFilters = () => {
    setSearch("");
    setColumnFilter("");
    setSelectedRowCode(null);
    searchHistoryEntryCreated.current = false;
    writeWorkspaceFilters("", "", "push");
  };
  const filteredRows = useMemo(() => {
    if (!liveData) return [];
    const normalizedSearch = search.trim().toLocaleLowerCase("vi");
    return liveData.rows.filter((row) => {
      const matchesSearch = !normalizedSearch || [row.code, ...row.values]
        .some((value) => value.toLocaleLowerCase("vi").includes(normalizedSearch));
      return matchesSearch && (!columnFilter || row.values[2] === columnFilter);
    });
  }, [columnFilter, liveData, search]);
  const columnFilterOptions = useMemo(
    () => [...new Set(liveData?.rows.map((row) => row.values[2]) ?? [])],
    [liveData],
  );
  const summary = useMemo(() => {
    const rows = liveData?.rows ?? [];
    const needsReview = rows.filter((row) => /pending|chờ|error|lỗi|fail|offline|từ chối|degraded|critical|cảnh báo/i.test(row.values[2]));
    return {
      total: liveData?.totalRows ?? rows.length,
      needsReview: liveData?.needsReviewTotal ?? needsReview.length,
    };
  }, [liveData]);
  const relatedItems = useMemo(() => {
    if (!menu?.group) return [];
    return PORTAL_NAV_GROUPS.lot_admin
      .flatMap((group) => group.items.map((item) => ({ ...item, group: group.label })))
      .filter((item) => item.group === menu.group && item.path && item.path !== path)
      .slice(0, 3);
  }, [menu?.group, path]);

  if (path === "/lot/tickets/lost-damaged") {
    return <SiteAdminLostDamagedTickets />;
  }

  return (
    <main className="space-y-5" data-testid="site-admin-workspace">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">{familyLabels.eyebrow} · {menu?.group ?? "Site Admin"}</p>
          <h1 className="mt-1 text-2xl font-bold text-foreground">{title}</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{details.purpose}</p>
        </div>
        <button type="button" onClick={() => void dataQuery.refetch()} disabled={dataQuery.isFetching}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-semibold disabled:opacity-60"
          data-testid="site-admin-refresh">
          <RefreshCw className={`h-4 w-4 ${dataQuery.isFetching ? "animate-spin" : ""}`} /> Làm mới
        </button>
      </header>

      <section className="grid gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(280px,0.8fr)]">
        <article className="rounded-xl border border-border bg-card p-4 sm:p-5">
          <div className="flex items-center gap-2"><ClipboardCheck className="h-4 w-4 text-primary" /><h2 className="text-sm font-bold">Quy trình và điểm cần kiểm tra</h2></div>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{details.workflow}</p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {details.checks.map((item) => <li key={item} className="rounded-full border border-amber-500/25 bg-amber-500/5 px-3 py-1.5 text-xs leading-5 text-foreground">{item}</li>)}
          </ul>
          <p className="mt-3 border-t border-border pt-3 text-xs leading-5 text-muted-foreground">
            <span className="font-semibold text-foreground">Thông tin cần đối chiếu:</span> {details.required.join(" · ")}
          </p>
        </article>
        {relatedItems.length > 0 && <nav aria-label="Liên kết nghiệp vụ liên quan" className="rounded-xl border border-border bg-card p-4 sm:p-5">
          <h2 className="text-sm font-bold">Liên kết liên quan</h2>
          <ul className="mt-2 divide-y divide-border">
            {relatedItems.map((item) => item.path && <li key={item.path}>
              <Link href={item.path} data-testid={`link-related-site-admin-${item.path.replaceAll("/", "-").replace(/^-/, "")}`} className="group flex min-h-11 items-center justify-between gap-3 py-2 text-sm text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span>{item.name}</span><ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
            </li>)}
          </ul>
        </nav>}
      </section>

      {liveData?.connected && <section aria-label="Tóm tắt dữ liệu nghiệp vụ" className="grid gap-3 sm:grid-cols-2" data-testid={`site-admin-summary-${family}`}>
        <article className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-semibold text-muted-foreground">Bản ghi trong phạm vi hiện tại</p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums">{summary.total}</p>
          <p className="mt-1 text-xs text-muted-foreground">Nguồn dữ liệu API được phân quyền theo bãi</p>
        </article>
        <article className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-semibold text-muted-foreground">Bản ghi có trạng thái cần rà soát</p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums">{summary.needsReview}</p>
          <p className="mt-1 text-xs text-muted-foreground">Tìm theo trạng thái đang chờ, lỗi, ngoại tuyến hoặc bị từ chối</p>
        </article>
      </section>}

      {dataQuery.isError ? (
        <section
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
          data-testid={isSessionExpired
            ? "site-admin-session-expired-error"
            : isAccessDenied
              ? "site-admin-permission-error"
              : "site-admin-load-error"}
        >
          <p className="font-semibold">
            {isSessionExpired
              ? "Phiên đăng nhập đã hết hạn."
              : isAccessDenied
                ? "Không có quyền xem dữ liệu nghiệp vụ."
                : "Không tải được dữ liệu nghiệp vụ."}
          </p>
          <p className="mt-1">
            {isSessionExpired
              ? "Phiên làm việc không còn hợp lệ. Hãy đăng nhập lại để tiếp tục."
              : isAccessDenied
                ? `Máy chủ từ chối quyền truy cập (${loadErrorStatus}). Tài khoản hiện tại không có quyền xem dữ liệu này trong phạm vi bãi được phân công.`
              : dataQuery.error instanceof Error ? dataQuery.error.message : "Lỗi kết nối API."}
          </p>
          {isSessionExpired && (
            <button
              type="button"
              onClick={() => {
                rememberSiteAdminReturnTo(`${window.location.pathname}${window.location.search}${window.location.hash}`);
                logout();
                setLocation("/login");
              }}
              className="mt-3 rounded-md border border-destructive/30 px-3 py-1.5 font-semibold"
              data-testid="site-admin-sign-in-again"
            >
              Đăng nhập lại
            </button>
          )}
          <button type="button" onClick={() => void dataQuery.refetch()} className="mt-3 rounded-md border border-destructive/30 px-3 py-1.5 font-semibold">Thử tải lại</button>
        </section>
      ) : dataQuery.isPending ? (
        <section role="status" className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground" data-testid="site-admin-loading">Đang tải dữ liệu từ bãi được phân quyền…</section>
      ) : liveData?.connected ? (
        <section className="overflow-hidden rounded-xl border border-border bg-card" data-testid="site-admin-live-data">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-foreground">{familyLabels.table}</h2>
                <span className="rounded-full border border-primary/25 bg-primary/5 px-2 py-0.5 text-[10px] font-bold text-primary">DỮ LIỆU API</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Nguồn: {liveData.source}. Máy chủ giới hạn dữ liệu theo bãi được phân quyền.</p>
            </div>
          </div>
          <div className="grid gap-3 border-b border-border px-5 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(190px,0.45fr)_auto]">
            <label className="block text-xs font-semibold text-foreground">
              Tìm trong dữ liệu nghiệp vụ
              <span className="relative mt-1.5 block">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onFocus={() => { searchHistoryEntryCreated.current = false; }}
                  onChange={(event) => updateSearch(event.target.value)}
                  placeholder={familyLabels.search}
                  className="h-10 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="site-admin-demo-search"
                />
              </span>
            </label>
            <label className="block text-xs font-semibold text-foreground">
              {liveData.columns[3]}
              <select
                value={columnFilter}
                onChange={(event) => updateColumnFilter(event.target.value)}
                className="mt-1.5 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring"
                data-testid="site-admin-demo-column-filter"
              >
                <option value="">Tất cả</option>
                {columnFilterOptions.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <button
              type="button"
              onClick={resetFilters}
              disabled={!search && !columnFilter && !selectedRowCode}
              className="inline-flex h-10 items-center justify-center gap-2 self-end rounded-lg border border-border px-3 text-sm font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
              data-testid="site-admin-demo-reset"
            >
              <X className="h-4 w-4" aria-hidden="true" /> Xóa lọc
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs text-muted-foreground">
            <span>Hiển thị <strong className="text-foreground">{filteredRows.length}</strong> / {liveData.rows.length} bản ghi trong trang hiện tại</span>
            <span>Lọc theo trạng thái</span>
          </div>
          {liveData.totalRows !== undefined && liveData.totalRows > liveData.rows.length && (
            <p className="border-b border-border px-5 py-2 text-xs text-muted-foreground">
              Đang xem 100 giao dịch mới nhất trên tổng số {liveData.totalRows}; dùng bộ lọc tìm kiếm trong trang hiện tại.
            </p>
          )}
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>{liveData.columns.map((column) => <th key={column} className="px-4 py-3 font-semibold">{column}</th>)}<th className="px-4 py-3 font-semibold">Chi tiết</th></tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => (
                  <tr key={row.code} className="border-t border-border/70 align-top">
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-semibold text-primary">{row.href
                      ? <Link href={row.href} className="hover:underline">{row.code}</Link>
                      : row.code}</td>
                    {row.values.map((value, index) => (
                      <td key={`${row.code}-${liveData.columns[index + 1]}`} className={`px-4 py-3 ${index === 0 ? "max-w-lg text-foreground" : "text-xs text-muted-foreground"}`}>{value}</td>
                    ))}
                    <td className="px-4 py-3">
                      {row.permissionEdit && <button
                        type="button"
                        className="mr-2 rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10"
                        onClick={async () => {
                          const current = row.permissionEdit!;
                          const value = (await askText(`Nhập các làn được phép, phân cách bằng dấu phẩy. Các lựa chọn: ${current.options.join(", ")}`, current.lanes.join(", ") || current.options.join(", ")));
                          if (value === null) return;
                          const assignedLanes = [...new Set(value.split(",").map((lane) => lane.trim()).filter(Boolean))];
                          if (!window.confirm(`Xác nhận chỉ gán ${assignedLanes.join(", ")} cho tài khoản ${row.code}? Vai trò và quyền toàn hệ thống không thay đổi.`)) return;
                          const response = await fetch(`/api/staff/site-access/${current.userId}`, {
                            method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
                            body: JSON.stringify({ assignedLanes, confirmed: true }),
                          });
                          if (!response.ok) {
                            const body = await response.json().catch(() => ({}));
                            window.alert(typeof body.error === "string" ? body.error : "Không thể cập nhật phạm vi làn.");
                            return;
                          }
                          await dataQuery.refetch();
                        }}
                      >Sửa làn</button>}
                      <button
                        type="button"
                        onClick={() => setSelectedRowCode(selectedRowCode === row.code ? null : row.code)}
                        aria-expanded={selectedRow?.code === row.code}
                        className="rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        data-testid={`site-admin-demo-detail-${row.code}`}
                      >
                        {selectedRow?.code === row.code ? "Đóng" : "Xem"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="grid gap-3 p-4 sm:hidden">
            {filteredRows.map((row) => (
              <li key={row.code} className="rounded-lg border border-border p-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-primary">{row.href
                    ? <Link href={row.href} className="hover:underline">{row.code}</Link>
                    : row.code}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedRowCode(selectedRowCode === row.code ? null : row.code)}
                    aria-expanded={selectedRow?.code === row.code}
                    className="text-xs font-semibold text-primary"
                  >
                    {selectedRow?.code === row.code ? "Đóng" : "Chi tiết"}
                  </button>
                </div>
                {row.values.map((value, index) => (
                  <p key={`${row.code}-mobile-${index}`} className="mt-2 text-sm text-foreground">
                    <span className="mr-1 text-xs text-muted-foreground">{liveData.columns[index + 1]}:</span>{value}
                  </p>
                ))}
              </li>
            ))}
          </ul>
          {filteredRows.length === 0 && (
            <div className="px-5 py-10 text-center" role="status" data-testid={liveData.rows.length === 0 ? "site-admin-empty-state" : "site-admin-filter-empty-state"}>
              <p className="text-sm font-semibold text-foreground">{liveData.rows.length === 0 ? "Chưa có bản ghi nghiệp vụ trong bãi này." : "Không tìm thấy bản ghi phù hợp"}</p>
              <p className="mt-1 text-xs text-muted-foreground">{liveData.rows.length === 0
                ? "API đã tải thành công nhưng danh sách hiện chưa có bản ghi. Đây là trạng thái trống hợp lệ, không phải lỗi tải hoặc lỗi quyền truy cập."
                : "Thử đổi từ khóa hoặc đặt lại bộ lọc."}</p>
              {liveData.rows.length > 0 && (search.trim() || columnFilter) && (
                <div className="mt-4 flex flex-wrap justify-center gap-2" aria-label="Bộ lọc đang áp dụng">
                  {search.trim() && (
                    <button
                      type="button"
                      onClick={removeSearchFilter}
                      aria-label={`Bỏ lọc từ khóa ${search.trim()}`}
                      data-testid="site-admin-remove-search-filter"
                      className="inline-flex min-h-9 items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Từ khóa: “{search.trim()}” <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                  {columnFilter && (
                    <button
                      type="button"
                      onClick={removeColumnFilter}
                      aria-label={`Bỏ lọc ${liveData.columns[3]} ${columnFilter}`}
                      data-testid="site-admin-remove-status-filter"
                      className="inline-flex min-h-9 items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {liveData.columns[3]}: {columnFilter} <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {selectedRow && filteredRows.some((row) => row.code === selectedRow.code) && (
            <section className="border-t border-border bg-muted/20 px-5 py-4" aria-label={`Chi tiết ${selectedRow.code}`} data-testid="site-admin-demo-detail-panel">
              <h3 className="font-mono text-xs font-bold text-primary">{selectedRow.code}</h3>
              {selectedRow.href && <Link href={selectedRow.href} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">Mở bản ghi liên quan <ArrowRight className="h-3 w-3" /></Link>}
              <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {selectedRow.values.map((value, index) => (
                  <div key={`${selectedRow.code}-detail-${index}`}>
                    <dt className="text-xs text-muted-foreground">{liveData.columns[index + 1]}</dt>
                    <dd className="mt-1 text-sm font-medium text-foreground">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          <p className="border-t border-border/70 px-5 py-3 text-xs text-muted-foreground">
            Bản ghi chỉ đọc từ API nghiệp vụ; thanh toán, barie và cấp quyền vẫn xử lý qua màn hình nghiệp vụ chuyên biệt.
          </p>
        </section>
      ) : (
        <section role="status" className="flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="text-sm font-semibold text-foreground">Chức năng này chưa có dữ liệu API phù hợp.</p>
            <p className="mt-1 text-sm text-muted-foreground">{liveData?.unavailableMessage ?? "Không hiển thị dữ liệu giả hoặc dữ liệu của nghiệp vụ khác. Chỉ bản ghi thuộc bãi được phân quyền mới được trình bày."}</p>
            {liveData?.nextPath && (
              <Link href={liveData.nextPath} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-md border border-border bg-card px-3 text-sm font-semibold text-primary hover:bg-muted">
                {liveData.nextLabel ?? "Mở nghiệp vụ liên quan"} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            )}
          </div>
        </section>
      )}
      {sampleData && <details className="rounded-xl border border-emerald-600/25 bg-card p-4" data-testid="site-admin-demo-data">
        <summary className="cursor-pointer text-sm font-semibold text-emerald-700 dark:text-emerald-300">Bản ghi minh họa · DEMO · Development only</summary>
        <p className="mt-2 text-xs text-muted-foreground">Mẫu tĩnh để xem tham khảo, tách khỏi dữ liệu API và không thể ghi vào nghiệp vụ thật.</p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {sampleData.rows.map((row) => <li key={row.code} className="rounded-md border border-border p-3 text-xs">
            <strong className="font-mono text-primary">{row.code}</strong><p className="mt-1">{row.values.join(" · ")}</p>
          </li>)}
        </ul>
      </details>}
    </main>
  );
}
