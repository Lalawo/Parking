import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, DataTable, downloadCsv, Hint, LoadState, Panel, SelectInput, Stat, TextInput, useQueryParam } from "@/pages/cards/shared";
import { PROVINCES } from "@/lib/provinces";
import { PORTAL_NAV_GROUPS, PORTAL_ROUTE_ACCESS } from "@/store/portal-routes";
import { vehicle360Href } from "@/pages/super-admin/customer-vehicle";

/**
 * Read views for Super Admin menu entries whose data already exists elsewhere on the platform (parking lots,
 * partners, sessions, payments, devices, cameras, gateways, Local Core, alerts and logs). Each view states its sources,
 * then derives a table, headline numbers and breakdowns from them. Nothing here writes.
 */

type Row = Record<string, any>;
type Data = Record<string, any>;
type Col = { label: string; value: (row: Row, data: Data) => ReactNode; csv?: (row: Row, data: Data) => string | number | null };
/** Grouped from the rows by `key`, or read ready-made from the sources by `items` (e.g. server totals over every record). */
type Breakdown = { title: string; key?: (row: Row, data: Data) => string; amount?: (row: Row) => number; money?: boolean; items?: (data: Data) => Array<[string, number]> };
type Pick = { label: string; options: (data: Data) => Array<{ value: string; label: string }>; render: (id: string, data: Data) => ReactNode };

export type DataViewSpec = {
  /** name → API path (without /api). */
  sources: Record<string, string>;
  rows?: (data: Data) => Row[];
  columns?: Col[];
  stats?: (rows: Row[], data: Data) => Array<{ label: string; value: ReactNode; tone?: "good" | "warn" | "bad"; hint?: string }>;
  breakdowns?: Breakdown[];
  pick?: Pick;
  note?: string;
  links?: Array<{ href: string; label: string }>;
};

// ───────────── helpers ─────────────

const money = (value: number) => `${Math.round(value).toLocaleString("vi-VN")} ₫`;
const num = (value: unknown) => Number(value) || 0;
const when = (value: unknown) => value ? new Date(String(value)).toLocaleString("vi-VN") : "—";
const arr = (body: any): Row[] => Array.isArray(body) ? body : Array.isArray(body?.items) ? body.items : [];
const sum = (rows: Row[], pick: (row: Row) => number) => rows.reduce((total, row) => total + pick(row), 0);
const okTx = (row: Row) => row.status === "succeeded";
const hoursSince = (value: unknown) => value ? (Date.now() - new Date(String(value)).getTime()) / 3_600_000 : 0;
/** 75 → "1 giờ 15 phút", 0.5 → "30 phút", 72 → "3 ngày". */
const duration = (hours: number) => {
  const minutes = Math.max(0, Math.round(hours * 60));
  if (minutes >= 48 * 60) return `${Math.floor(minutes / 1440)} ngày ${Math.floor((minutes % 1440) / 60) ? `${Math.floor((minutes % 1440) / 60)} giờ` : ""}`.trim();
  if (minutes >= 60) return `${Math.floor(minutes / 60)} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ""}`;
  return `${minutes} phút`;
};

const LABELS: Record<string, string> = {
  active: "Đang hoạt động", completed: "Đã ra", pending: "Chờ", succeeded: "Thành công", failed: "Thất bại", refunded: "Đã hoàn",
  cash: "Tiền mặt", qr: "QR", card: "Thẻ", wallet: "Ví điện tử", motorbike: "Xe máy", car: "Ô tô", truck: "Xe tải",
  online: "Trực tuyến", offline: "Mất kết nối", error: "Lỗi", maintenance: "Bảo trì", inactive: "Ngừng", suspended: "Tạm ngừng", rejected: "Từ chối",
  lpr_camera: "Camera ANPR", barrier: "Barie", ticket_machine: "Máy phát vé", qr_scanner: "Đầu đọc QR", sensor: "Cảm biến",
  entry: "Vào", exit: "Ra", open: "Đang mở", acknowledged: "Đã nhận", resolved: "Đã xử lý", critical: "Nghiêm trọng", high: "Cao", medium: "Trung bình", low: "Thấp",
  info: "Thông tin", warning: "Cảnh báo", warn: "Cảnh báo", approved: "Đã duyệt", lost: "Mất vé / thẻ", damaged: "Vé / thẻ hỏng",
};
const label = (value: unknown) => value === null || value === undefined || value === "" ? "—" : LABELS[String(value)] ?? String(value);
const TONE: Record<string, string> = {
  online: "bg-emerald-100 text-emerald-800", active: "bg-emerald-100 text-emerald-800", succeeded: "bg-emerald-100 text-emerald-800", resolved: "bg-emerald-100 text-emerald-800",
  offline: "bg-red-100 text-red-700", error: "bg-red-100 text-red-700", failed: "bg-red-100 text-red-700", critical: "bg-red-100 text-red-700", open: "bg-amber-100 text-amber-800",
  maintenance: "bg-amber-100 text-amber-800", pending: "bg-amber-100 text-amber-800", high: "bg-amber-100 text-amber-800",
};
const pill = (value: unknown) => <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[String(value)] ?? "bg-slate-100 text-slate-700"}`}>{label(value)}</span>;

const lotOf = (data: Data, id: unknown) => arr(data.lots).find((lot) => lot.id === Number(id));
const partnerOf = (data: Data, id: unknown) => arr(data.partners).find((partner) => partner.id === Number(id));
const lotName = (row: Row, data: Data) => row.lotName ?? lotOf(data, row.lotId)?.name ?? (row.lotId ? `Bãi #${row.lotId}` : "—");
const lotCity = (row: Row, data: Data) => lotOf(data, row.lotId)?.city ?? "—";
const partnerName = (row: Row, data: Data) => partnerOf(data, row.partnerId ?? lotOf(data, row.lotId)?.partnerId)?.companyName ?? "—";
const activeCount = (data: Data, lotId: number) => {
  const lot = lotOf(data, lotId);
  if (lot && typeof lot.vehiclesInside === "number") return lot.vehiclesInside;
  return arr(data.sessions).filter((session) => session.lotId === lotId && session.status === "active").length;
};
/**
 * Overstay threshold in hours for a lot: the lot's own active OVERSTAY rule, else the general one (no lot), else 24 hours.
 * A rule without a vehicle type wins over one made for a single type.
 */
const overstayHours = (data: Data, row: Row) => {
  const rules = arr(data.parkingRules).filter((rule) => rule.status === "active" && rule.attributes?.ruleType === "OVERSTAY" && num(rule.attributes?.minutes) > 0);
  const pick = (list: Row[]) => list.find((rule) => !rule.attributes?.vehicleTypeId) ?? list[0];
  const rule = pick(rules.filter((rule) => Number(rule.attributes?.lotId) === row.lotId)) ?? pick(rules.filter((rule) => !rule.attributes?.lotId));
  return rule ? num(rule.attributes.minutes) / 60 : 24;
};
const monthKey = (value: unknown) => value ? new Date(String(value)).toISOString().slice(0, 7) : "—";
const dayKey = (value: unknown) => value ? new Date(String(value)).toISOString().slice(0, 10) : "—";

const c = (label: string, value: Col["value"], csv?: Col["csv"]): Col => ({ label, value, csv });
const text = (label: string, key: string): Col => c(label, (row) => row[key] ?? "—", (row) => row[key] ?? "");
const status = (label: string, key: string): Col => c(label, (row) => pill(row[key]), (row) => LABELS[row[key]] ?? row[key] ?? "");
const at = (label: string, key: string): Col => c(label, (row) => when(row[key]), (row) => row[key] ?? "");
const lotCol = c("Bãi xe", lotName, lotName);
const moneyCol = (label: string, key: string): Col => c(label, (row) => row[key] === null || row[key] === undefined ? "—" : money(num(row[key])), (row) => row[key] ?? "");

// Sources
const S = {
  lots: "/parking-lots", partners: "/partners", sessions: "/parking-sessions", tx: "/transactions?limit=500", txSummary: "/transactions/summary", devices: "/devices", cameras: "/cameras",
  gateways: "/iot-gateways", installations: "/local-core/installations", alerts: "/system-logs/alerts", deviceLogs: "/system-logs/device-logs",
  logs: "/system-logs", lpr: "/vehicles/lpr-logs", vehicles: "/vehicles", dashboard: "/dashboard/super-admin", cards: "/cards/dashboard",
  anpr: "/cameras/anpr-events?pageSize=100", deployment: "/platform-admin/site-deployment/lots",
  /** Every vehicle still inside, however long ago it entered (the plain list stops at the newest sessions). */
  activeSessions: "/parking-sessions?status=active&limit=1000", recentSessions: "/parking-sessions?limit=500",
  parkingRules: "/platform-admin/master-data/modules/parking-rule",
};
/** Site and Parking Model of a lot (Site & Parking Lot Deployment). */
const deploymentOf = (data: Data, lotId: unknown) => arr(data.deployment).find((row) => row.id === Number(lotId));

// ───────────── shared view builders ─────────────

const SESSION_COLS: Col[] = [text("Biển số", "plateNumber"), c("Loại xe", (row) => label(row.vehicleType), (row) => label(row.vehicleType)), lotCol,
  at("Giờ vào", "entryTime"), at("Giờ ra", "exitTime"), moneyCol("Phí", "fee"), c("Thanh toán", (row) => label(row.paymentMethod), (row) => label(row.paymentMethod)), status("Trạng thái", "status")];
const sessions = (filter: (row: Row) => boolean, extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: { sessions: S.recentSessions, lots: S.lots }, rows: (data) => arr(data.sessions).filter(filter), columns: SESSION_COLS,
  stats: (rows) => [
    { label: "Lượt", value: rows.length },
    { label: "Đang trong bãi", value: rows.filter((row) => row.status === "active").length },
    { label: "Đã ra", value: rows.filter((row) => row.status === "completed").length },
    { label: "Phí đã thu", value: money(sum(rows, (row) => num(row.fee))), tone: "good" },
  ],
  breakdowns: [{ title: "Theo bãi", key: lotName }, { title: "Theo loại xe", key: (row) => label(row.vehicleType) }],
  note: "Lấy 500 phiên gửi xe gần nhất từ hệ thống.", ...extra,
});

const TX_COLS: Col[] = [at("Thời điểm", "createdAt"), text("Biển số", "plateNumber"), lotCol, c("Đối tác", partnerName, partnerName), moneyCol("Số tiền", "amount"),
  c("Phương thức", (row) => label(row.paymentMethod), (row) => label(row.paymentMethod)), status("Trạng thái", "status")];
/** One group of /transactions/summary (by lot, partner, method or day). */
type TxGroup = { count: number; succeededCount: number; succeededAmount: number; pendingCount: number; failedCount: number; refundedCount: number; refundedAmount: number };
const txSummary = (data: Data) => (data.txSummary ?? {}) as { totals?: TxGroup; byLot?: Array<TxGroup & { lotId: number; lotName: string }>;
  byPartner?: Array<TxGroup & { partnerId: number; partnerName: string }>; byMethod?: Array<TxGroup & { paymentMethod: string }>; byDay?: Array<TxGroup & { day: string }> };
/** Sums summary groups under a display name (e.g. lots under their province). */
const regroup = <T extends TxGroup>(groups: T[] | undefined, name: (group: T) => string, measure: (group: TxGroup) => number = (group) => group.succeededAmount): Array<[string, number]> => {
  const totals = new globalThis.Map<string, number>();
  for (const group of groups ?? []) totals.set(name(group), (totals.get(name(group)) ?? 0) + measure(group));
  return [...totals.entries()].filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]).slice(0, 20);
};
const txCount = (group: TxGroup) => group.count;
const TX_NOTE = "Số tổng và biểu đồ tính trên toàn bộ giao dịch trong phạm vi; bảng bên dưới hiện tối đa 500 giao dịch gần nhất. Doanh thu chỉ cộng giao dịch thành công.";
/**
 * Payment views. Headline numbers and breakdowns come from /transactions/summary (every transaction, grouped on the
 * server); the table lists the latest 500. `method` narrows both to one payment method.
 */
const payments = (method?: "cash" | "qr", extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: {
    tx: method ? `${S.tx}&paymentMethod=${method}` : S.tx,
    txSummary: method ? `${S.txSummary}?paymentMethod=${method}` : S.txSummary,
    lots: S.lots, partners: S.partners,
  },
  rows: (data) => arr(data.tx), columns: TX_COLS,
  stats: (_rows, data) => {
    const totals = txSummary(data).totals;
    return [
      { label: "Giao dịch", value: num(totals?.count).toLocaleString("vi-VN") },
      { label: "Doanh thu đã xác nhận", value: money(num(totals?.succeededAmount)), tone: "good", hint: `${num(totals?.succeededCount).toLocaleString("vi-VN")} giao dịch thành công` },
      { label: "Đang chờ / thất bại", value: `${num(totals?.pendingCount)} / ${num(totals?.failedCount)}`, tone: num(totals?.pendingCount) + num(totals?.failedCount) ? "warn" : undefined },
      { label: "Đã hoàn", value: money(num(totals?.refundedAmount)), hint: `${num(totals?.refundedCount)} giao dịch` },
    ];
  },
  breakdowns: [{ title: "Doanh thu theo phương thức", money: true, items: (data) => regroup(txSummary(data).byMethod, (group) => label(group.paymentMethod)) }],
  note: TX_NOTE, ...extra,
});
const byLotName = (data: Data) => regroup(txSummary(data).byLot, (group) => group.lotName);
const byPartnerName = (data: Data) => regroup(txSummary(data).byPartner, (group) => group.partnerName);
const revenueBy = (title: string, groups: (data: Data, measure?: (group: TxGroup) => number) => Array<[string, number]>, extra: Partial<DataViewSpec> = {}): DataViewSpec => payments(undefined, {
  breakdowns: [{ title, money: true, items: (data) => groups(data) },
    { title: `Số giao dịch ${title.toLowerCase().replace("doanh thu ", "")}`, items: (data) => groups(data, txCount) }], ...extra,
});
const groupsByLot = (data: Data, measure?: (group: TxGroup) => number) => regroup(txSummary(data).byLot, (group) => group.lotName, measure);
const groupsByPartner = (data: Data, measure?: (group: TxGroup) => number) => regroup(txSummary(data).byPartner, (group) => group.partnerName, measure);
const groupsByCity = (data: Data, measure?: (group: TxGroup) => number) => regroup(txSummary(data).byLot, (group) => lotOf(data, group.lotId)?.city ?? "—", measure);
const groupsByDay = (data: Data, measure?: (group: TxGroup) => number) => (txSummary(data).byDay ?? []).slice(-31).reverse()
  .map((group): [string, number] => [group.day, (measure ?? ((item: TxGroup) => item.succeededAmount))(group)]);
const groupsByMonth = (data: Data, measure?: (group: TxGroup) => number) => {
  const totals = new globalThis.Map<string, number>();
  for (const group of txSummary(data).byDay ?? []) totals.set(group.day.slice(0, 7), (totals.get(group.day.slice(0, 7)) ?? 0) + (measure ?? ((item: TxGroup) => item.succeededAmount))(group));
  return [...totals.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 24);
};

/** Which payment methods each lot accepts at the exit (lot.paymentMode), and whether QR can actually be collected. */
const PAYMENT_MODE_LABELS: Record<string, string> = { cash_qr: "Tiền mặt + QR", cash: "Chỉ tiền mặt", qr: "Chỉ QR" };
const momoReady = (data: Data) => arr(data.providers?.providers).some((provider) => provider.id === "momo" && provider.configurationStatus === "complete");
const qrBlocked = (row: Row, data: Data) => (row.paymentMode === "qr" || row.paymentMode === "cash_qr") && !momoReady(data);
const paymentMethods: DataViewSpec = {
  sources: { lots: S.lots, providers: "/transactions/providers/configuration", txSummary: S.txSummary },
  rows: (data) => arr(data.lots),
  columns: [text("Bãi xe", "name"), text("Đối tác", "partnerName"), c("Thu phí khi ra", (row) => PAYMENT_MODE_LABELS[row.paymentMode] ?? row.paymentMode ?? "—", (row) => PAYMENT_MODE_LABELS[row.paymentMode] ?? row.paymentMode ?? ""),
    c("QR", (row, data) => row.paymentMode === "cash" ? "Không dùng" : qrBlocked(row, data)
      ? <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Cổng QR chưa sẵn sàng</span>
      : <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">Thu được</span>,
      (row, data) => row.paymentMode === "cash" ? "Không dùng" : qrBlocked(row, data) ? "Cổng QR chưa sẵn sàng" : "Thu được"),
    status("Trạng thái bãi", "status")],
  stats: (rows, data) => [
    { label: "Bãi nhận tiền mặt", value: rows.filter((row) => row.paymentMode === "cash" || row.paymentMode === "cash_qr").length },
    { label: "Bãi nhận QR", value: rows.filter((row) => row.paymentMode === "qr" || row.paymentMode === "cash_qr").length },
    { label: "Bãi bật QR nhưng chưa thu được", value: rows.filter((row) => qrBlocked(row, data)).length, tone: rows.some((row) => qrBlocked(row, data)) ? "bad" : "good",
      hint: momoReady(data) ? "Cổng MoMo đã đủ cấu hình" : "Cổng MoMo chưa đủ cấu hình" },
    { label: "Doanh thu đã xác nhận", value: money(num(txSummary(data).totals?.succeededAmount)), tone: "good" },
  ],
  breakdowns: [
    { title: "Số bãi theo hình thức thu phí", key: (row) => PAYMENT_MODE_LABELS[row.paymentMode] ?? "—" },
    { title: "Doanh thu theo phương thức", money: true, items: (data) => regroup(txSummary(data).byMethod, (group) => label(group.paymentMethod)) },
  ],
  note: "Nhân viên chỉ thu được các phương thức bãi đang bật. QR chỉ thu được khi cổng MoMo đã đủ cấu hình; nếu chưa, nhân viên chọn QR sẽ bị từ chối.",
  links: [{ href: "/super-admin/site-configuration", label: "Đổi hình thức thu phí của bãi" }, { href: "/super-admin/payment-providers", label: "Cấu hình cổng thanh toán" }],
};

const DEVICE_COLS: Col[] = [text("Mã", "deviceId"), text("Tên", "name"), c("Loại", (row) => label(row.type), (row) => label(row.type)), lotCol,
  c("Làn", (row) => row.laneCode ? `${row.laneCode} · ${label(row.laneDirection)}` : "—", (row) => row.laneCode ?? ""), text("Hãng", "vendor"), text("Model", "model"),
  text("IP", "ipAddress"), status("Trạng thái", "status"), at("Trực tuyến lần cuối", "lastOnline")];
const devices = (filter: (row: Row) => boolean, extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: { devices: S.devices, lots: S.lots }, rows: (data) => arr(data.devices).filter(filter), columns: DEVICE_COLS,
  stats: (rows) => [
    { label: "Thiết bị", value: rows.length },
    { label: "Trực tuyến", value: rows.filter((row) => row.status === "online").length, tone: "good" },
    { label: "Mất kết nối / lỗi", value: rows.filter((row) => row.status === "offline" || row.status === "error").length, tone: "bad" },
    { label: "Bảo trì", value: rows.filter((row) => row.status === "maintenance").length, tone: "warn" },
  ],
  breakdowns: [{ title: "Theo bãi", key: lotName }, { title: "Theo trạng thái", key: (row) => label(row.status) }],
  links: [{ href: "/super-admin/devices", label: "Sửa thiết bị ở Device Inventory List" }], ...extra,
});

const CAMERA_COLS: Col[] = [text("Tên", "name"), lotCol, c("Vị trí", (row) => label(row.position), (row) => row.position ?? ""), text("Hãng", "manufacturer"), text("Model", "model"),
  text("IP", "ipAddress"), text("Độ phân giải", "resolution"), text("FPS", "fps"), c("ANPR", (row) => row.lprEnabled ? "Bật" : "Tắt", (row) => row.lprEnabled ? "Bật" : "Tắt"),
  status("Trạng thái", "status"), at("Trực tuyến lần cuối", "lastOnline")];
const cameras = (filter: (row: Row) => boolean, extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: { cameras: S.cameras, lots: S.lots }, rows: (data) => arr(data.cameras).filter(filter), columns: CAMERA_COLS,
  stats: (rows) => [
    { label: "Camera", value: rows.length }, { label: "Bật ANPR", value: rows.filter((row) => row.lprEnabled).length },
    { label: "Trực tuyến", value: rows.filter((row) => row.status === "online").length, tone: "good" },
    { label: "Mất kết nối", value: rows.filter((row) => row.status !== "online").length, tone: "bad" },
  ],
  breakdowns: [{ title: "Theo bãi", key: lotName }],
  links: [{ href: "/super-admin/camera-config", label: "Sửa cấu hình camera & ANPR" }, { href: "/super-admin/lane-equipment", label: "Gắn camera & barie vào làn" }], ...extra,
});

const INSTALL_COLS: Col[] = [text("Local Core", "name"), c("Bãi", (row) => row.lotName ?? "—", (row) => row.lotName ?? ""), text("Tỉnh/thành", "city"), text("Phiên bản", "softwareVersion"),
  status("Trạng thái", "status"), at("Heartbeat", "lastHeartbeatAt"), at("Đồng bộ lần cuối", "lastSyncAt"), text("Đang đồng bộ", "syncingCount"), text("Xung đột", "conflictCount"),
  c("Cảnh báo", (row) => [row.heartbeatAlertStatus, row.versionAlertStatus].filter((value) => value && value !== "ok").map(label).join(", ") || "—")];
const installations = (extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: { installations: S.installations }, rows: (data) => arr(data.installations), columns: INSTALL_COLS,
  stats: (rows) => [
    { label: "Local Core", value: rows.length },
    { label: "Heartbeat > 10 phút", value: rows.filter((row) => hoursSince(row.lastHeartbeatAt) > 1 / 6).length, tone: "bad" },
    { label: "Đang đồng bộ", value: sum(rows, (row) => num(row.syncingCount)) },
    { label: "Xung đột đồng bộ", value: sum(rows, (row) => num(row.conflictCount)), tone: "warn" },
  ],
  breakdowns: [{ title: "Theo phiên bản", key: (row) => row.softwareVersion ?? "—" }],
  links: [{ href: "/super-admin/local-installations", label: "Quản lý Local Core" }], ...extra,
});

const ALERT_COLS: Col[] = [at("Thời điểm", "createdAt"), text("Loại", "alertType"), status("Mức", "severity"), text("Nội dung", "message"), lotCol, status("Trạng thái", "status")];
const alerts = (filter: (row: Row) => boolean, extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: { alerts: S.alerts, lots: S.lots }, rows: (data) => arr(data.alerts).filter(filter), columns: ALERT_COLS,
  stats: (rows) => [{ label: "Cảnh báo", value: rows.length }, { label: "Chưa xử lý", value: rows.filter((row) => row.status !== "resolved").length, tone: "warn" },
    { label: "Nghiêm trọng", value: rows.filter((row) => row.severity === "critical").length, tone: "bad" }],
  breakdowns: [{ title: "Theo loại", key: (row) => row.alertType ?? "—" }],
  links: [{ href: "/super-admin/monitoring", label: "Xử lý cảnh báo ở System Health Overview" }], ...extra,
});
const deviceLogs = (filter: (row: Row) => boolean, extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: { logs: S.deviceLogs }, rows: (data) => arr(data.logs).filter(filter),
  columns: [at("Thời điểm", "createdAt"), text("Thiết bị", "deviceId"), text("Gateway", "gatewayId"), text("Sự kiện", "eventType"), text("Nội dung", "message"), status("Mức", "level")],
  breakdowns: [{ title: "Theo sự kiện", key: (row) => row.eventType ?? "—" }], ...extra,
});
const systemLogs = (filter: (row: Row) => boolean, extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: { logs: S.logs }, rows: (data) => arr(data.logs).filter(filter),
  columns: [at("Thời điểm", "createdAt"), text("Thao tác", "action"), text("Module", "module"), text("Đối tượng", "entityType"), text("Mã", "entityId"), text("Người dùng", "userId"), text("Chi tiết", "details")],
  breakdowns: [{ title: "Theo thao tác", key: (row) => row.action ?? "—" }], links: [{ href: "/super-admin/system-logs", label: "Toàn bộ nhật ký hệ thống" }], ...extra,
});

const PROVINCE_ROWS = (data: Data): Row[] => PROVINCES.map((province) => {
  const lots = arr(data.lots).filter((lot) => lot.city === province);
  const lotIds = new Set(lots.map((lot) => lot.id));
  const tx = arr(data.tx).filter((row) => lotIds.has(row.lotId) && okTx(row));
  return {
    province, lots: lots.length, activeLots: lots.filter((lot) => lot.status === "active").length,
    partners: new Set(lots.map((lot) => lot.partnerId)).size, capacity: sum(lots, (lot) => num(lot.capacity)),
    occupied: arr(data.sessions).filter((session) => lotIds.has(session.lotId) && session.status === "active").length,
    revenue: sum(tx, (row) => num(row.amount)),
  };
});
const PROVINCE_COLS: Col[] = [text("Tỉnh/thành", "province"), text("Bãi xe", "lots"), text("Đang hoạt động", "activeLots"), text("Đối tác", "partners"),
  text("Sức chứa", "capacity"), text("Xe đang gửi", "occupied"), c("Lấp đầy", (row) => row.capacity ? `${Math.round((row.occupied / row.capacity) * 100)}%` : "—"),
  c("Doanh thu", (row) => money(row.revenue), (row) => row.revenue)];
const provinceView = (filter: (row: Row) => boolean, extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: { lots: S.lots, tx: S.tx, sessions: S.sessions }, rows: (data) => PROVINCE_ROWS(data).filter(filter), columns: PROVINCE_COLS,
  stats: (rows) => [{ label: "Tỉnh/thành có bãi", value: rows.filter((row) => row.lots).length, hint: `trên ${PROVINCES.length}` },
    { label: "Bãi xe", value: sum(rows, (row) => row.lots) }, { label: "Sức chứa", value: sum(rows, (row) => row.capacity).toLocaleString("vi-VN") },
    { label: "Doanh thu", value: money(sum(rows, (row) => row.revenue)), tone: "good" }], ...extra,
});

const LOT_COLS: Col[] = [text("Bãi xe", "name"), c("Đối tác", (row, data) => partnerOf(data, row.partnerId)?.companyName ?? "—"), text("Tỉnh/thành", "city"), text("Địa chỉ", "address"),
  text("Sức chứa", "capacity"), c("Đang gửi", (row, data) => activeCount(data, row.id)), c("Lấp đầy", (row, data) => row.capacity ? `${Math.round((activeCount(data, row.id) / row.capacity) * 100)}%` : "—"),
  text("Làn vào/ra", "entryLaneCount"), status("Trạng thái", "status"), at("Tạo lúc", "createdAt")];
const lotsView = (extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: { lots: S.lots, partners: S.partners, sessions: S.activeSessions }, rows: (data) => arr(data.lots), columns: LOT_COLS,
  stats: (rows, data) => [{ label: "Bãi xe", value: rows.length }, { label: "Đang hoạt động", value: rows.filter((row) => row.status === "active").length, tone: "good" },
    { label: "Sức chứa", value: sum(rows, (row) => num(row.capacity)).toLocaleString("vi-VN") },
    { label: "Xe đang gửi", value: sum(rows, (row) => activeCount(data, row.id)) }],
  breakdowns: [{ title: "Theo đối tác", key: (row, data) => partnerOf(data, row.partnerId)?.companyName ?? "—" }, { title: "Theo tỉnh/thành", key: (row) => row.city ?? "—" }],
  links: [{ href: "/super-admin/parking-lots", label: "Tạo / sửa bãi ở Parking Lot Management" }], ...extra,
});

const PARTNER_COLS: Col[] = [text("Mã", "partnerCode"), text("Đối tác", "companyName"), text("Mã số thuế", "taxCode"), text("Địa chỉ", "address"), text("Tỉnh/thành", "city"),
  text("Người liên hệ", "contactPerson"), text("Điện thoại", "phone"), text("Email", "email"), c("Bãi xe", (row, data) => arr(data.lots).filter((lot) => lot.partnerId === row.id).length),
  c("Doanh thu", (row, data) => money(sum(arr(data.tx).filter((tx) => tx.partnerId === row.id && okTx(tx)), (tx) => num(tx.amount))), (row, data) => sum(arr(data.tx).filter((tx) => tx.partnerId === row.id && okTx(tx)), (tx) => num(tx.amount))),
  status("Trạng thái", "status")];
const partnersView = (extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: { partners: S.partners, lots: S.lots, tx: S.tx }, rows: (data) => arr(data.partners), columns: PARTNER_COLS,
  stats: (rows, data) => [{ label: "Đối tác", value: rows.length }, { label: "Đang hoạt động", value: rows.filter((row) => row.status === "active").length, tone: "good" },
    { label: "Chờ duyệt", value: rows.filter((row) => row.status === "pending").length, tone: "warn" }, { label: "Bãi xe", value: arr(data.lots).length }],
  breakdowns: [{ title: "Theo trạng thái", key: (row) => label(row.status) }, { title: "Theo tỉnh/thành", key: (row) => row.city ?? "—" }],
  links: [{ href: "/super-admin/partners", label: "Tạo / sửa đối tác ở Partner List" }], ...extra,
});

function KeyValues({ entries }: { entries: Array<[string, ReactNode]> }) {
  return <dl className="space-y-1.5 text-sm">{entries.map(([key, value]) => <div key={key} className="grid grid-cols-[160px_1fr] gap-2"><dt className="text-muted-foreground">{key}</dt><dd>{value ?? "—"}</dd></div>)}</dl>;
}

// ───────────── slug → view ─────────────

// Permissions: the portal's own route access map, so the matrix shows exactly what is enforced on page entry.
const ROLE_COLUMNS: Array<{ role: string; label: string }> = [
  { role: "super_admin", label: "Super Admin" }, { role: "partner_admin", label: "Đối tác" }, { role: "lot_admin", label: "Site Admin" },
  { role: "technical_admin", label: "Kỹ thuật" }, { role: "staff", label: "Nhân viên" }, { role: "support_noc", label: "NOC" },
  { role: "individual_customer", label: "KH cá nhân" }, { role: "business_customer_admin", label: "KH doanh nghiệp" },
];
const PAGE_NAMES: Record<string, string> = (() => {
  const names: Record<string, string> = { "/super-admin/lot-templates": "Mẫu cấu hình theo MODE", "/super-admin/module": "Màn hình chức năng trong menu Super Admin" };
  for (const groups of Object.values(PORTAL_NAV_GROUPS)) for (const navGroup of groups) for (const item of navGroup.items) {
    if (item.path && !item.query && !names[item.path]) names[item.path] = item.name;
  }
  return names;
})();
const ACCESS_ROWS: Row[] = Object.entries(PORTAL_ROUTE_ACCESS as Record<string, readonly string[]>).map(([path, roles]) => ({
  id: path, path, page: PAGE_NAMES[path] ?? path, portal: path.split("/")[1] ?? "", roles: [...roles],
}));
const roleCol = (role: string, title: string): Col => c(title, (row) => row.roles.includes(role) ? <span className="font-bold text-emerald-700">✓</span> : <span className="text-muted-foreground">·</span>,
  (row) => row.roles.includes(role) ? "x" : "");
const rbac = (roles: typeof ROLE_COLUMNS, filter: (row: Row) => boolean, extra: Partial<DataViewSpec> = {}): DataViewSpec => ({
  sources: {}, rows: () => ACCESS_ROWS.filter(filter),
  columns: [text("Trang", "page"), c("Đường dẫn", (row) => <span className="font-mono text-[11px]">{row.path}</span>, (row) => row.path), ...roles.map((role) => roleCol(role.role, role.label))],
  stats: (rows) => roles.slice(0, 4).map((role) => ({ label: `${role.label} vào được`, value: rows.filter((row) => row.roles.includes(role.role)).length, hint: `trên ${rows.length} trang` })),
  ...extra,
});

const lostCases: DataViewSpec = {
  sources: { cases: "/platform-admin/master-data/lost-damaged-cases" }, rows: (data) => arr(data.cases),
  columns: [at("Mở lúc", "createdAt"), text("Bãi xe", "lotName"), text("Biển số", "plateNumber"), status("Loại", "type"), text("Lý do", "reason"),
    status("Trạng thái", "status"), text("Kết quả duyệt", "reviewReason"), at("Duyệt lúc", "reviewedAt")],
  stats: (rows) => [{ label: "Hồ sơ", value: rows.length }, { label: "Chờ duyệt", value: rows.filter((row) => row.status === "pending").length, tone: "warn" },
    { label: "Quá 24 giờ chưa duyệt", value: rows.filter((row) => row.status === "pending" && hoursSince(row.createdAt) > 24).length, tone: "bad" },
    { label: "Đã duyệt", value: rows.filter((row) => row.status === "approved").length, tone: "good" }],
  breakdowns: [{ title: "Theo bãi", key: (row) => row.lotName ?? "—" }, { title: "Theo loại", key: (row) => label(row.type) }],
  note: "Site Admin mở và duyệt hồ sơ mất / hỏng vé tại bãi của mình. Trang này cho nền tảng theo dõi mọi bãi, nhất là hồ sơ chờ lâu. Mức phí mất vé đặt ở Lost Ticket / Card Rules.",
  links: [{ href: "/super-admin/module?page=lost-ticket-card-rules", label: "Lost Ticket / Card Rules" }, { href: "/super-admin/cards/lifecycle", label: "Vòng đời thẻ" }],
};

export const DATA_VIEWS: Record<string, DataViewSpec> = {
  // 01 · Dashboard
  "business-performance": revenueBy("Doanh thu theo tháng", groupsByMonth, {
    breakdowns: [{ title: "Doanh thu theo tháng", money: true, items: (data) => groupsByMonth(data) },
      { title: "Doanh thu theo đối tác", money: true, items: byPartnerName }],
  }),
  "parking-operations-overview": sessions(() => true, { links: [{ href: "/super-admin/operations-center", label: "Giám sát trực tiếp" }] }),
  "revenue-overview": revenueBy("Doanh thu theo ngày", groupsByDay),
  "partner-parking-lot-statistics": lotsView(),
  // 02 · Province & Territory
  "province-city-dashboard": provinceView((row) => row.lots > 0, { breakdowns: [{ title: "Bãi xe theo tỉnh/thành", key: (row) => row.province, amount: (row) => row.lots }] }),
  "province-city-list": provinceView(() => true),
  "province-city-detail": {
    sources: { lots: S.lots, partners: S.partners, sessions: S.sessions, tx: S.tx },
    pick: {
      label: "Tỉnh/thành", options: () => PROVINCES.map((province) => ({ value: province, label: province })),
      render: (province, data) => {
        const row = PROVINCE_ROWS(data).find((item) => item.province === province)!;
        const lots = arr(data.lots).filter((lot) => lot.city === province);
        return <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat label="Bãi xe" value={row.lots} /><Stat label="Đối tác" value={row.partners} /><Stat label="Sức chứa" value={row.capacity} /><Stat label="Doanh thu" value={money(row.revenue)} tone="good" />
          </div>
          <SimpleTable columns={LOT_COLS} rows={lots} data={data} empty="Tỉnh/thành này chưa có bãi xe." />
        </div>;
      },
    },
  },
  "parking-lot-coverage": provinceView(() => true, {
    stats: (rows) => [{ label: "Có bãi", value: rows.filter((row) => row.lots).length, tone: "good" }, { label: "Chưa có bãi", value: rows.filter((row) => !row.lots).length, tone: "warn" },
      { label: "Bãi xe", value: sum(rows, (row) => row.lots) }, { label: "Sức chứa", value: sum(rows, (row) => row.capacity).toLocaleString("vi-VN") }],
    breakdowns: [{ title: "Sức chứa theo tỉnh/thành", key: (row) => row.province, amount: (row) => row.capacity }],
  }),
  "regional-performance": provinceView((row) => row.lots > 0, { breakdowns: [{ title: "Doanh thu theo tỉnh/thành", key: (row) => row.province, amount: (row) => row.revenue, money: true }] }),
  // 03 · Partner
  "partner-dashboard": partnersView(),
  "partner-business-information": partnersView({ stats: undefined, breakdowns: [] }),
  "partner-360": {
    sources: { partners: S.partners, lots: S.lots, tx: S.tx, sessions: S.sessions },
    pick: {
      label: "Đối tác", options: (data) => arr(data.partners).map((partner) => ({ value: String(partner.id), label: `${partner.partnerCode ?? ""} · ${partner.companyName}` })),
      render: (id, data) => {
        const partner = partnerOf(data, id);
        if (!partner) return null;
        const lots = arr(data.lots).filter((lot) => lot.partnerId === partner.id);
        const tx = arr(data.tx).filter((row) => row.partnerId === partner.id);
        return <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat label="Bãi xe" value={lots.length} /><Stat label="Sức chứa" value={sum(lots, (lot) => num(lot.capacity))} />
            <Stat label="Doanh thu" value={money(sum(tx.filter(okTx), (row) => num(row.amount)))} tone="good" /><Stat label="Giao dịch" value={tx.length} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Thông tin doanh nghiệp"><KeyValues entries={[["Mã", partner.partnerCode], ["Tên", partner.companyName], ["Mã số thuế", partner.taxCode], ["Địa chỉ", partner.address],
              ["Tỉnh/thành", partner.city], ["Người liên hệ", partner.contactPerson], ["Điện thoại", partner.phone], ["Email", partner.email], ["Trạng thái", pill(partner.status)],
              ["Hoa hồng", partner.commissionRate !== undefined ? `${partner.commissionRate}%` : "—"]]} /></Panel>
            <Panel title="Doanh thu theo bãi"><Bars items={group(tx.filter(okTx), (row) => lotName(row, data), (row) => num(row.amount))} money /></Panel>
          </div>
          <Panel title={`Bãi xe (${lots.length})`}><SimpleTable columns={LOT_COLS} rows={lots} data={data} /></Panel>
        </div>;
      },
    },
  },
  "partner-parking-lot-portfolio": lotsView({ breakdowns: [{ title: "Bãi xe theo đối tác", key: (row, data) => partnerOf(data, row.partnerId)?.companyName ?? "—" },
    { title: "Sức chứa theo đối tác", key: (row, data) => partnerOf(data, row.partnerId)?.companyName ?? "—", amount: (row) => num(row.capacity) }] }),
  "partner-performance": revenueBy("Doanh thu theo đối tác", groupsByPartner),
  // 04 · Site & Parking Lot
  "parking-lot-detail-360": {
    sources: { lots: S.lots, partners: S.partners, sessions: S.sessions, tx: S.tx, devices: S.devices, deployment: S.deployment },
    pick: {
      label: "Bãi xe", options: (data) => arr(data.lots).map((lot) => ({ value: String(lot.id), label: `${lot.name} · ${lot.city}` })),
      render: (id, data) => {
        const lot = lotOf(data, id);
        if (!lot) return null;
        const lotSessions = arr(data.sessions).filter((row) => row.lotId === lot.id);
        const tx = arr(data.tx).filter((row) => row.lotId === lot.id);
        const lotDevices = arr(data.devices).filter((row) => row.lotId === lot.id);
        return <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat label="Xe đang gửi" value={`${activeCount(data, lot.id)} / ${lot.capacity}`} /><Stat label="Lượt gần đây" value={lotSessions.length} />
            <Stat label="Doanh thu" value={money(sum(tx.filter(okTx), (row) => num(row.amount)))} tone="good" />
            <Stat label="Thiết bị lỗi" value={lotDevices.filter((row) => row.status !== "online").length} tone="bad" hint={`trên ${lotDevices.length} thiết bị`} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Thông tin bãi" actions={<a href={`${import.meta.env.BASE_URL}super-admin/site-deployment?lotId=${lot.id}`} className="text-xs font-semibold text-emerald-700 hover:underline">Triển khai 7 bước</a>}><KeyValues entries={[["Tên", lot.name], ["Đối tác", partnerOf(data, lot.partnerId)?.companyName],
              ...((info) => [
                ["Site", info?.siteName ?? "Chưa gắn"],
                ["Parking Model", info?.modelCode ? `${info.modelName} (${info.modelCode} v${info.modelVersion})` : "Chưa áp dụng"],
                ["Thiết bị bắt buộc đã gán", info ? `${info.requirements.assigned}/${info.requirements.required}` : "—"],
              ] as Array<[string, ReactNode]>)(deploymentOf(data, lot.id)),
              ["Địa chỉ", `${lot.address}, ${lot.city}`],
              ["Sức chứa", `${lot.capacity} (xe máy ${lot.motorbikeCapacity}, ô tô ${lot.carCapacity})`], ["Làn", `${lot.entryLaneCount} vào · ${lot.exitLaneCount} ra`],
              ["Giờ mở cửa", `${lot.openingHour} – ${lot.closingHour}`], ["Mô hình", `${lot.parkingMode} · ${lot.deploymentMode}`], ["Thanh toán", lot.paymentMode], ["Trạng thái", pill(lot.status)]]} /></Panel>
            <Panel title="Thiết bị"><SimpleTable columns={DEVICE_COLS.filter((col) => ["Tên", "Loại", "Làn", "Trạng thái"].includes(col.label))} rows={lotDevices} data={data} /></Panel>
          </div>
          <Panel title="Phiên gửi xe gần nhất"><SimpleTable columns={SESSION_COLS.filter((col) => col.label !== "Bãi xe")} rows={lotSessions.slice(0, 20)} data={data} /></Panel>
        </div>;
      },
    },
  },
  "parking-lot-status-history": lotsView({ breakdowns: [{ title: "Theo trạng thái", key: (row) => label(row.status) }, { title: "Theo tháng tạo", key: (row) => monthKey(row.createdAt) }] }),
  // 08 · Customer & Vehicle: Vehicle 360, relationships and monthly vehicles live in pages/super-admin/customer-vehicle.tsx.
  "license-plate-history": {
    sources: { lpr: S.lpr, lots: S.lots }, rows: (data) => arr(data.lpr),
    columns: [at("Thời điểm", "processedAt"), c("Biển số", (row) => <Link href={vehicle360Href(row.plateNumber)} className="font-mono font-semibold hover:underline">{row.plateNumber}</Link>, (row) => row.plateNumber), lotCol, c("Chiều", (row) => label(row.eventType)), text("Độ tin cậy", "confidence"), text("Camera", "cameraId"), text("Phiên", "sessionId")],
    breakdowns: [{ title: "Theo bãi", key: lotName }],
  },
  // 09 · Parking Operations
  "parking-sessions": sessions(() => true),
  "active-parking": sessions((row) => row.status === "active", { sources: { sessions: S.activeSessions, lots: S.lots }, note: "Mọi xe đang trong bãi, kể cả xe vào từ nhiều ngày trước." }),
  "parking-history": sessions((row) => row.status === "completed"),
  "vehicle-entry-management": sessions(() => true, { breakdowns: [{ title: "Lượt vào theo giờ", key: (row) => row.entryTime ? `${new Date(row.entryTime).getHours()}h` : "—" }, { title: "Theo bãi", key: lotName }] }),
  "vehicle-exit-management": sessions((row) => row.status === "completed", { breakdowns: [{ title: "Lượt ra theo giờ", key: (row) => row.exitTime ? `${new Date(row.exitTime).getHours()}h` : "—" }, { title: "Theo phương thức", key: (row) => label(row.paymentMethod) }] }),
  "overstay-management": {
    ...sessions(() => true, { note: "Xe đang trong bãi lâu hơn ngưỡng quá giờ. Ngưỡng lấy theo quy tắc OVERSTAY (Số phút) của bãi ở Overstay Rules, không có thì theo quy tắc chung, chưa có quy tắc nào thì 24 giờ." }),
    sources: { sessions: S.activeSessions, lots: S.lots, parkingRules: S.parkingRules },
    rows: (data) => arr(data.sessions).filter((row) => row.status === "active" && hoursSince(row.entryTime) > overstayHours(data, row)),
    columns: [...SESSION_COLS.slice(0, 4), c("Đã gửi", (row) => duration(hoursSince(row.entryTime)), (row) => Math.round(hoursSince(row.entryTime) * 60)),
      c("Ngưỡng", (row, data) => duration(overstayHours(data, row)), (row, data) => Math.round(overstayHours(data, row) * 60)), status("Trạng thái", "status")],
    links: [{ href: "/super-admin/module?page=overstay-rules", label: "Sửa ngưỡng ở Overstay Rules" }],
  },
  "parking-capacity-monitoring": lotsView({ breakdowns: [{ title: "Xe đang gửi theo bãi", key: (row) => row.name, amount: (row) => num(row.__active) }],
    rows: (data) => arr(data.lots).map((lot) => ({ ...lot, __active: activeCount(data, lot.id) })) }),
  // 10 · ANPR & Device
  "device-inventory-dashboard": devices(() => true, { breakdowns: [{ title: "Theo loại", key: (row) => label(row.type) }, { title: "Theo hãng", key: (row) => row.vendor ?? "—" }, { title: "Theo bãi", key: lotName }] }),
  "device-detail-360": {
    sources: { devices: S.devices, lots: S.lots, logs: S.deviceLogs },
    pick: {
      label: "Thiết bị", options: (data) => arr(data.devices).map((row) => ({ value: String(row.id), label: `${row.deviceId} · ${row.name}` })),
      render: (id, data) => {
        const device = arr(data.devices).find((row) => row.id === Number(id));
        if (!device) return null;
        const logs = arr(data.logs).filter((row) => row.deviceId === device.id);
        return <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="Thông tin thiết bị"><KeyValues entries={DEVICE_COLS.map((col) => [col.label, col.value(device, data)])} /></Panel>
          <Panel title={`Nhật ký thiết bị (${logs.length})`}><SimpleTable columns={[at("Thời điểm", "createdAt"), text("Sự kiện", "eventType"), text("Nội dung", "message")]} rows={logs} data={data} empty="Chưa có nhật ký." /></Panel>
        </div>;
      },
    },
  },
  "device-status-history": devices(() => true),
  "device-online-offline": devices(() => true, { breakdowns: [{ title: "Theo trạng thái", key: (row) => label(row.status) }, { title: "Mất kết nối theo bãi", key: (row, data) => row.status === "online" ? "" : lotName(row, data) }] }),
  "connection-monitoring": devices(() => true, { columns: [text("Mã", "deviceId"), text("Tên", "name"), lotCol, text("IP", "ipAddress"), text("Cổng", "port"), text("Kết nối", "connectionType"), text("Giao thức", "protocol"), status("Trạng thái", "status"), at("Trực tuyến lần cuối", "lastOnline")] }),
  "device-health-monitoring": devices(() => true, { breakdowns: [{ title: "Theo trạng thái", key: (row) => label(row.status) }, { title: "Theo firmware", key: (row) => row.firmwareVersion ?? "—" }] }),
  "barrier-list": devices((row) => row.type === "barrier"),
  "barrier-configuration": devices((row) => row.type === "barrier", { columns: [text("Mã", "deviceId"), text("Tên", "name"), lotCol, c("Làn", (row) => row.laneCode ? `${row.laneCode} · ${label(row.laneDirection)}` : "—"), text("IP", "ipAddress"), text("Cổng", "port"), text("Giao thức", "protocol"), text("Kết nối", "connectionType"), text("Firmware", "firmwareVersion")] }),
  "barrier-status": devices((row) => row.type === "barrier", { breakdowns: [{ title: "Theo trạng thái", key: (row) => label(row.status) }] }),
  "barrier-event-logs": deviceLogs((row) => /barrier|barie/i.test(`${row.eventType} ${row.message}`)),
  "controller-list": devices((row) => ["ticket_machine", "qr_scanner", "sensor"].includes(row.type), { note: "Bộ điều khiển và thiết bị ngoại vi tại làn: máy phát vé, đầu đọc QR, cảm biến." }),
  "controller-configuration": devices((row) => ["ticket_machine", "qr_scanner", "sensor"].includes(row.type), { columns: [text("Mã", "deviceId"), text("Tên", "name"), c("Loại", (row) => label(row.type)), lotCol, text("IP", "ipAddress"), text("Cổng", "port"), text("Giao thức", "protocol"), text("Firmware", "firmwareVersion")] }),
  "controller-communication": deviceLogs(() => true),
  "camera-detail": {
    sources: { cameras: S.cameras, lots: S.lots },
    pick: { label: "Camera", options: (data) => arr(data.cameras).map((row) => ({ value: String(row.id), label: `${row.name} · ${lotName(row, data)}` })),
      render: (id, data) => { const camera = arr(data.cameras).find((row) => row.id === Number(id)); return camera ? <Panel title={camera.name}><KeyValues entries={CAMERA_COLS.map((col) => [col.label, col.value(camera, data)])} /></Panel> : null; } },
  },
  "camera-connection-settings": cameras(() => true, { columns: [text("Tên", "name"), lotCol, text("IP", "ipAddress"), c("Luồng hình", (row) => row.rtspUrl || row.streamUrl ? String(row.rtspUrl || row.streamUrl).replace(/\/\/[^@/]*@/, "//***@") : "—"), status("Trạng thái", "status"), at("Trực tuyến lần cuối", "lastOnline")] }),
  "anpr-engine-list": installations({ note: "Engine ANPR chạy trên Local Core / Edge tại bãi." }),
  "anpr-configuration": cameras((row) => row.lprEnabled),
  "recognition-settings": cameras((row) => row.lprEnabled, { columns: [text("Camera", "name"), lotCol, c("Vị trí", (row) => label(row.position)), text("Độ phân giải", "resolution"), text("FPS", "fps"), c("AI", (row) => row.aiEnabled ? "Bật" : "Tắt"), c("Ban đêm", (row) => row.nightVision ? "Có" : "Không"), status("Trạng thái", "status")] }),
  "recognition-event-logs": {
    sources: { anpr: S.anpr, lots: S.lots }, rows: (data) => arr(data.anpr),
    columns: [at("Thời điểm", "processedAt"), text("Biển số", "plateNumber"), lotCol, c("Camera", (row) => row.cameraName ?? row.cameraId ?? "—"), text("Độ tin cậy", "confidence"), c("Chiều", (row) => label(row.eventType))],
    breakdowns: [{ title: "Theo bãi", key: lotName }],
  },
  "gateway-configuration": {
    sources: { gateways: S.gateways, lots: S.lots }, rows: (data) => arr(data.gateways),
    columns: [text("Gateway", "name"), lotCol, text("Serial", "serialNumber"), text("IP", "ipAddress"), text("MAC", "macAddress"), text("MQTT topic", "mqttTopic"), text("Firmware", "firmwareVersion"), status("Trạng thái", "status")],
    links: [{ href: "/super-admin/iot-gateways", label: "Sửa gateway ở Gateway List" }],
  },
  "gateway-communication": {
    sources: { gateways: S.gateways, lots: S.lots }, rows: (data) => arr(data.gateways),
    columns: [text("Gateway", "name"), lotCol, text("Thiết bị kết nối", "connectedDevices"), text("CPU %", "cpuUsage"), text("RAM %", "memoryUsage"), text("Nhiệt độ", "temperature"), text("Uptime", "uptime"), at("Heartbeat", "lastHeartbeat"), status("Trạng thái", "status")],
    stats: (rows) => [{ label: "Gateway", value: rows.length }, { label: "Trực tuyến", value: rows.filter((row) => row.status === "online").length, tone: "good" }, { label: "Thiết bị kết nối", value: sum(rows, (row) => num(row.connectedDevices)) }],
  },
  "parking-core-configuration": installations({ columns: [text("Local Core", "name"), c("Bãi", (row) => row.lotName ?? "—"), text("Phiên bản", "softwareVersion"), text("Chế độ khi mất mạng", "offlineAccessMode"), status("Trạng thái", "status")] }),
  "parking-core-monitoring": installations(),
  "edge-computer-list": installations({ note: "Máy Edge / Local Core đã đăng ký." }),
  "edge-configuration": installations({ columns: [text("Máy", "name"), c("Bãi", (row) => row.lotName ?? "—"), text("Phiên bản", "softwareVersion"), text("Chế độ khi mất mạng", "offlineAccessMode")] }),
  "edge-application-deployment": installations({ breakdowns: [{ title: "Theo phiên bản ứng dụng", key: (row) => row.softwareVersion ?? "—" }], links: [{ href: "/super-admin/system-config/releases", label: "Phát hành phiên bản mới" }] }),
  "edge-health-monitoring": installations(),
  "device-assignment-overview": devices(() => true, { breakdowns: [{ title: "Theo bãi", key: lotName }, { title: "Theo làn", key: (row, data) => row.laneCode ? `${lotName(row, data)} · ${row.laneCode}` : "Chưa gán làn" }],
    links: [{ href: "/super-admin/lane-equipment", label: "Gắn camera & barie vào làn" }, { href: "/super-admin/devices", label: "Đổi bãi của thiết bị" }] }),
  "site-assignment": devices(() => true, { breakdowns: [{ title: "Thiết bị theo tỉnh/thành", key: lotCity }] }),
  "device-parking-lot-assignment": devices(() => true, { breakdowns: [{ title: "Thiết bị theo bãi", key: lotName }] }),
  "device-unassignment": devices((row) => !row.laneCode, { note: "Thiết bị chưa gán vào làn nào." }),
  "device-alerts": alerts(() => true),
  "device-event-logs": deviceLogs(() => true),
  "communication-logs": deviceLogs((row) => /connect|kết nối|heartbeat|timeout|offline|online/i.test(`${row.eventType} ${row.message}`)),
  "configuration-logs": systemLogs((row) => /config|cấu hình|master_data|device/i.test(`${row.action} ${row.module} ${row.entityType}`)),
  "synchronization-logs": installations({ columns: [text("Local Core", "name"), c("Bãi", (row) => row.lotName ?? "—"), at("Đồng bộ lần cuối", "lastSyncAt"), text("Đang đồng bộ", "syncingCount"), text("Xung đột", "conflictCount")] }),
  "synchronization-dashboard": installations(),
  "offline-queue-monitoring": installations({ rows: (data) => arr(data.installations).filter((row) => num(row.syncingCount) > 0 || hoursSince(row.lastSyncAt) > 1) }),
  "synchronization-error-management": installations({ rows: (data) => arr(data.installations).filter((row) => num(row.conflictCount) > 0) }),
  // 11 · Payment & Finance
  "payment-history": payments(),
  "payment-method-management": paymentMethods,
  "cash-management": payments("cash", { breakdowns: [{ title: "Tiền mặt theo bãi", money: true, items: byLotName }],
    links: [{ href: "/super-admin/financial/adjustments", label: "Duyệt xác nhận tiền mặt & hoàn phí" }] }),
  "qr-payment-management": payments("qr", { breakdowns: [{ title: "QR theo bãi", money: true, items: byLotName }],
    links: [{ href: "/super-admin/payment-providers", label: "Cấu hình cổng QR" }] }),
  "partner-revenue": revenueBy("Doanh thu theo đối tác", groupsByPartner),
  "site-revenue": revenueBy("Doanh thu theo bãi", groupsByLot),
  // 12 · Reports
  "province-city-reports": revenueBy("Doanh thu theo tỉnh/thành", groupsByCity),
  "partner-reports": revenueBy("Doanh thu theo đối tác", groupsByPartner),
  "vehicle-statistics": sessions(() => true, { breakdowns: [{ title: "Lượt theo loại xe", key: (row) => label(row.vehicleType) }, { title: "Phí theo loại xe", key: (row) => label(row.vehicleType), amount: (row) => num(row.fee), money: true }] }),
  "parking-occupancy-reports": lotsView({ rows: (data) => arr(data.lots).map((lot) => ({ ...lot, __rate: lot.capacity ? Math.round((activeCount(data, lot.id) / lot.capacity) * 100) : 0 })),
    breakdowns: [{ title: "Tỷ lệ lấp đầy (%) theo bãi", key: (row) => row.name, amount: (row) => num(row.__rate) }] }),
  "revenue-reports": revenueBy("Doanh thu theo ngày", groupsByDay, {
    breakdowns: [{ title: "Doanh thu theo ngày (31 ngày gần nhất)", money: true, items: (data) => groupsByDay(data) },
      { title: "Doanh thu theo bãi", money: true, items: byLotName }] }),
  "device-performance-reports": devices(() => true, { breakdowns: [{ title: "Thiết bị lỗi theo bãi", key: (row, data) => row.status === "online" ? "" : lotName(row, data) }, { title: "Theo hãng", key: (row) => row.vendor ?? "—" }] }),
  "operational-reports": sessions(() => true, { breakdowns: [{ title: "Lượt theo ngày", key: (row) => dayKey(row.entryTime) }, { title: "Lượt theo bãi", key: lotName }] }),
  "card-issuance-reports": cardReport("Cấp thẻ"),
  "card-usage-reports": cardReport("Sử dụng thẻ"),
  // Batch 3
  "permission-management-rbac": rbac(ROLE_COLUMNS, () => true, {
    note: "Ma trận quyền vào trang theo vai trò, đọc từ cấu hình đang áp dụng. Phạm vi dữ liệu (đối tác, bãi, làn) do API kiểm tra thêm. Gán người vào vai trò ở Role Management.",
    links: [{ href: "/super-admin/roles", label: "Role Management" }, { href: "/super-admin/organization-site-roles", label: "Partner Users & Roles" }],
  }),
  "partner-permissions": rbac(ROLE_COLUMNS.filter((role) => role.role === "partner_admin" || role.role === "lot_admin" || role.role === "staff"),
    (row) => ["partner_admin", "lot_admin", "staff"].some((role) => row.roles.includes(role)), {
      note: "Các trang mà đối tác và nhân sự của đối tác (Site Admin, nhân viên bãi) được vào. Mỗi đối tác chỉ thấy dữ liệu của chính mình.",
      links: [{ href: "/super-admin/organization-site-roles", label: "Gán người dùng đối tác vào bãi" }, { href: "/super-admin/system-config/portal-modules", label: "Bật / tắt module theo portal" }],
    }),
  "lost-card-lost-ticket-management": lostCases,
};

function cardReport(title: string): DataViewSpec {
  return {
    sources: { cards: S.cards },
    rows: (data) => Object.entries(data.cards?.cards?.byStatus ?? {}).map(([key, value]) => ({ status: data.cards?.cards?.labels?.[key] ?? key, total: value })),
    columns: [text("Trạng thái thẻ", "status"), text("Số thẻ", "total")],
    stats: (_rows, data) => [{ label: "Tổng số thẻ", value: data.cards?.cards?.total ?? 0 }, { label: "Đang gán", value: data.cards?.activeAssignments ?? 0 },
      { label: "Yêu cầu đang mở", value: data.cards?.openRequests ?? 0, tone: "warn" }, { label: "Sự cố đang mở", value: data.cards?.openIncidents ?? 0, tone: "bad" }],
    links: [{ href: "/super-admin/cards/audit", label: `Báo cáo ${title.toLowerCase()} chi tiết ở Card Reports & Audit Logs` }],
  };
}

// ───────────── rendering ─────────────

function group(rows: Row[], key: (row: Row) => string, amount: (row: Row) => number = () => 1) {
  const totals = new globalThis.Map<string, number>();
  for (const row of rows) {
    const name = key(row);
    if (!name) continue;
    totals.set(name, (totals.get(name) ?? 0) + amount(row));
  }
  return [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
}

function Bars({ items, money: isMoney }: { items: Array<[string, number]>; money?: boolean }) {
  if (!items.length) return <p className="text-sm text-muted-foreground">Chưa có dữ liệu.</p>;
  const max = Math.max(...items.map((item) => item[1]), 1);
  return <ul className="space-y-1.5">{items.map(([name, value]) => <li key={name} className="grid grid-cols-[minmax(0,1fr)_120px_auto] items-center gap-2 text-sm">
    <span className="truncate" title={name}>{name}</span>
    <span className="h-2 rounded-full bg-muted"><span className="block h-2 rounded-full bg-emerald-500" style={{ width: `${Math.max(4, (value / max) * 100)}%` }} /></span>
    <span className="text-right font-semibold tabular-nums">{isMoney ? money(value) : value.toLocaleString("vi-VN")}</span>
  </li>)}</ul>;
}

function SimpleTable({ columns, rows, data, empty }: { columns: Col[]; rows: Row[]; data: Data; empty?: string }) {
  return <DataTable rows={rows} rowKey={(row) => row.id ?? row.province ?? row.plateNumber ?? JSON.stringify(row).slice(0, 80)} minWidth={640} empty={empty}
    columns={columns.map((col) => ({ header: col.label, cell: (row: Row) => col.value(row, data) }))} />;
}

function useSources(sources: Record<string, string>) {
  const key = JSON.stringify(sources);
  const [state, setState] = useState<{ data: Data; loading: boolean; errors: string[] }>({ data: {}, loading: true, errors: [] });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let active = true;
    setState((previous) => ({ ...previous, loading: true }));
    const entries = Object.entries(JSON.parse(key) as Record<string, string>);
    Promise.all(entries.map(([name, path]) => api(path).then((body) => [name, body, ""] as const).catch((error: Error) => [name, null, `${path}: ${error.message}`] as const)))
      .then((results) => {
        if (!active) return;
        setState({ data: Object.fromEntries(results.map(([name, body]) => [name, body])), loading: false, errors: results.map((result) => result[2]).filter(Boolean) });
      });
    return () => { active = false; };
  }, [key, tick]);
  return { ...state, reload: useCallback(() => setTick((value) => value + 1), []) };
}

export function DataView({ spec }: { spec: DataViewSpec }) {
  const { data, loading, errors, reload } = useSources(spec.sources);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useQueryParam("id");
  const rows = useMemo(() => {
    if (!spec.rows) return [];
    const all = spec.rows(data);
    const needle = q.trim().toLocaleLowerCase("vi");
    if (!needle || !spec.columns) return all;
    return all.filter((row) => spec.columns!.map((col) => col.csv ? col.csv(row, data) : col.value(row, data)).filter((value) => typeof value === "string" || typeof value === "number").join(" ").toLocaleLowerCase("vi").includes(needle));
  }, [spec, data, q]);
  const options = spec.pick ? spec.pick.options(data) : [];
  useEffect(() => { if (spec.pick && !picked && options.length && !loading) setPicked(options[0].value); }, [spec.pick, picked, options, loading, setPicked]);
  const exportCsv = () => spec.columns && downloadCsv("parkos-export.csv", spec.columns.map((col) => col.label),
    rows.map((row) => spec.columns!.map((col) => { const value = col.csv ? col.csv(row, data) : col.value(row, data); return typeof value === "string" || typeof value === "number" ? value : ""; })));
  return <div className="space-y-4" data-testid="data-view">
    {spec.note && <Hint>{spec.note}</Hint>}
    <LoadState loading={loading} error={errors.join(" · ")} onRetry={reload} />
    {spec.pick && <SelectInput className="max-w-md" value={picked} onChange={setPicked} ariaLabel={spec.pick.label} testId="select-data-view-pick"
      placeholder={options.length ? `— Chọn ${spec.pick.label.toLowerCase()} —` : `Chưa có ${spec.pick.label.toLowerCase()} nào`} options={options} />}
    {spec.pick && picked && !loading && spec.pick.render(picked, data)}
    {spec.stats && !loading && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{spec.stats(rows, data).map((stat) => <Stat key={stat.label} label={stat.label} value={stat.value} tone={stat.tone} hint={stat.hint} />)}</div>}
    {spec.breakdowns?.length ? <div className="grid gap-4 lg:grid-cols-2">{spec.breakdowns.map((breakdown) => <Panel key={breakdown.title} title={breakdown.title}>
      <Bars items={breakdown.items ? breakdown.items(data) : breakdown.key ? group(rows, (row) => breakdown.key!(row, data), breakdown.amount) : []} money={breakdown.money} />
    </Panel>)}</div> : null}
    {spec.columns && <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <TextInput className="pl-9" placeholder="Tìm trong bảng…" value={q} onChange={(event) => setQ(event.target.value)} />
        </div>
        <Button type="button" variant="outline" onClick={exportCsv} disabled={!rows.length}>Xuất CSV</Button>
        <Button type="button" variant="outline" onClick={reload}>Tải lại</Button>
      </div>
      <SimpleTable columns={spec.columns} rows={rows} data={data} empty={loading ? "Đang tải…" : "Chưa có dữ liệu."} />
      <p className="text-xs text-muted-foreground">{rows.length} dòng</p>
    </>}
    {spec.links?.length ? <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">{spec.links.map((link) => <Link key={link.href} href={link.href} className="font-semibold text-emerald-700 hover:underline">{link.label} →</Link>)}</p> : null}
  </div>;
}
