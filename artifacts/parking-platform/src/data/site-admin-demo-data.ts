import { SITE_ADMIN_WORKSPACE_PATHS } from "@/store/portal-routes";

export type SiteAdminDemoRow = {
  code: string;
  values: [string, string, string];
};

export type SiteAdminDemoSet = {
  columns: [string, string, string, string];
  rows: SiteAdminDemoRow[];
};

const sets = {
  operations: {
    columns: ["Mã nghiệp vụ", "Xe / nội dung", "Trạng thái", "Thời điểm"],
    rows: [
      { code: "DEMO-SES-0101", values: ["51A-123.45 · xe máy · vào làn IN-01 · khu A", "Đang gửi", "09:18 hôm nay"] },
      { code: "DEMO-SES-0102", values: ["51B-678.90 · ô tô · phí dự kiến 30.000 ₫ · QR", "Chờ thanh toán", "09:26 hôm nay"] },
      { code: "DEMO-OPS-0031", values: ["Làn OUT-01 · đối chiếu ANPR · nhân viên Nguyễn An", "Đã ghi nhận", "09:32 hôm nay"] },
    ],
  },
  customers: {
    columns: ["Mã hồ sơ", "Khách hàng / phương tiện", "Trạng thái", "Liên kết"],
    rows: [
      { code: "DEMO-CUS-001", values: ["Nguyễn Minh An · 0901 000 001 · 51A-123.45 · Honda Vision", "Đã định danh", "2 phương tiện"] },
      { code: "DEMO-CUS-002", values: ["Trần Gia Hân · 0902 000 002 · 51B-678.90 · Toyota Vios", "Vé tháng", "Hết hạn 30/11"] },
      { code: "DEMO-GUEST-003", values: ["Khách vãng lai · 59C-456.78 · chưa có hồ sơ định danh", "Ẩn danh", "3 lượt gửi"] },
    ],
  },
  passes: {
    columns: ["Mã credential", "Chủ thẻ / xe", "Hiệu lực", "Trạng thái"],
    rows: [
      { code: "DEMO-RFID-0001", values: ["RFID · Nguyễn Minh An · 51A-123.45 · khu A", "Đến 30/11/2026", "Đang hoạt động"] },
      { code: "DEMO-QR-0002", values: ["QR · Trần Gia Hân · 51B-678.90 · xe ô tô", "Còn 5 ngày", "Sắp hết hạn"] },
      { code: "DEMO-PASS-0003", values: ["Vé tháng · xe máy · áp dụng bãi hiện tại", "Tạo 18/10/2026", "Chờ kích hoạt"] },
    ],
  },
  finance: {
    columns: ["Mã giao dịch", "Nội dung", "Số tiền", "Trạng thái"],
    rows: [
      { code: "DEMO-TXN-20261018-01", values: ["51A-123.45 · QR · phiên DEMO-SES-0098", "30.000 ₫", "Đã thu"] },
      { code: "DEMO-TXN-20261018-02", values: ["51B-678.90 · tiền mặt · thu ngân Ca sáng", "45.000 ₫", "Chờ đối soát"] },
      { code: "DEMO-REF-0003", values: ["Hoàn phí vé lượt · yêu cầu của khách · chờ duyệt", "20.000 ₫", "Chờ xử lý"] },
    ],
  },
  pricing: {
    columns: ["Mã quy tắc", "Đối tượng / điều kiện", "Mức phí", "Trạng thái"],
    rows: [
      { code: "DEMO-RATE-MB-01", values: ["Xe máy · 0–2 giờ · tính theo lượt", "5.000 ₫", "Đang áp dụng"] },
      { code: "DEMO-RATE-CAR-01", values: ["Ô tô · 0–2 giờ · tối đa trong ngày 150.000 ₫", "20.000 ₫", "Đang áp dụng"] },
      { code: "DEMO-MONTHLY-01", values: ["Vé tháng xe máy · gia hạn theo tháng dương lịch", "200.000 ₫/tháng", "Đang áp dụng"] },
    ],
  },
  site: {
    columns: ["Mã cấu hình", "Thông tin", "Giá trị mẫu", "Trạng thái"],
    rows: [
      { code: "DEMO-SITE-001", values: ["Bãi xe · MODE 02 — Site Core + Multi-Edge · hoạt động 06:00–23:00", "Cấu hình bãi", "Đang vận hành"] },
      { code: "DEMO-ZONE-A", values: ["Khu A · tầng G · xe máy · sức chứa 120 chỗ", "86/120", "Còn 34 chỗ"] },
      { code: "DEMO-LANE-IN-01", values: ["Làn vào · ANPR + camera giám sát + barie · node EDGE-01", "18/10/2026 09:30", "Sẵn sàng"] },
    ],
  },
  infrastructure: {
    columns: ["Mã thiết bị / node", "Vị trí & cấu hình", "Kết nối", "Kiểm tra gần nhất"],
    rows: [
      { code: "DEMO-CORE-01", values: ["Local Core · phiên bản 1.0.0 · cài tại phòng máy bãi", "DEMO · không phải heartbeat thật", "Mẫu 09:30"] },
      { code: "DEMO-ANPR-IN-01", values: ["Camera ANPR · làn IN-01 · RTSP · 1920×1080", "Đã cấu hình mẫu", "Mẫu 09:28"] },
      { code: "DEMO-GATE-OUT-01", values: ["Bộ điều khiển barie · làn OUT-01 · gateway chưa điều khiển phần cứng", "Chờ kết nối thật", "Mẫu 09:20"] },
    ],
  },
  access: {
    columns: ["Mã bản ghi", "Người / quyền / hoạt động", "Kết quả", "Thời điểm"],
    rows: [
      { code: "DEMO-AUD-001", values: ["Nguyễn Minh An · Site Admin · xem hồ sơ xe", "Thành công", "09:25 hôm nay"] },
      { code: "DEMO-SHIFT-002", values: ["Lê Hoàng Nam · nhân viên làn IN-01 · ca sáng 06:00–14:00", "Đang trực", "Đã bàn giao"] },
      { code: "DEMO-ACL-003", values: ["Nhân viên thu ngân · xem giao dịch · không có quyền hoàn tiền", "Đúng vai trò", "Chính sách mẫu"] },
    ],
  },
  system: {
    columns: ["Mã sự kiện", "Node / nội dung", "Trạng thái", "Thời điểm"],
    rows: [
      { code: "DEMO-SYNC-001", values: ["EDGE-01 · 12 sự kiện chờ đồng bộ · dữ liệu mô phỏng", "Chờ đồng bộ", "09:31 hôm nay"] },
      { code: "DEMO-FAILOVER-002", values: ["Node dự phòng CORE-B · kịch bản kiểm thử chuyển đổi", "Chưa kích hoạt", "Mẫu kiểm thử"] },
      { code: "DEMO-LOG-003", values: ["Thiết bị ANPR · mất kết nối ngắn · hướng dẫn kiểm tra cáp mạng", "Đã xử lý", "08:55 hôm nay"] },
    ],
  },
} satisfies Record<string, SiteAdminDemoSet>;

type WorkspacePath = (typeof SITE_ADMIN_WORKSPACE_PATHS)[number];

const setByPath: Record<WorkspacePath, keyof typeof sets> = {
  "/lot/tickets": "operations",
  "/lot/tickets/lost-damaged": "operations",
  "/lot/operations/manual": "operations",
  "/lot/customers": "customers",
  "/lot/vehicles": "customers",
  "/lot/vehicle-history": "operations",
  "/lot/membership": "passes",
  "/lot/vehicles/registered": "customers",
  "/lot/blacklist": "customers",
  "/lot/card-pass/catalog": "passes",
  "/lot/cashier-shifts": "finance",
  "/lot/refunds": "finance",
  "/lot/discounts": "finance",
  "/lot/reconciliation": "finance",
  "/lot/rate-plans": "pricing",
  "/lot/vehicle-categories": "pricing",
  "/lot/pricing/hourly-daily": "pricing",
  "/lot/pricing/monthly": "pricing",
  "/lot/pricing/grace-period": "pricing",
  "/lot/pricing/holidays": "pricing",
  "/lot/site-information": "site",
  "/lot/zones": "site",
  "/lot/lane-topology": "site",
  "/lot/operating-hours": "site",
  "/lot/local/nodes": "infrastructure",
  "/lot/local/node-assignments": "infrastructure",
  "/lot/local/devices": "infrastructure",
  "/lot/local/device-connections": "infrastructure",
  "/lot/local/lane-mapping": "infrastructure",
  "/lot/shifts": "access",
  "/lot/permissions": "access",
  "/lot/audit-logs": "access",
  "/lot/local-mode": "system",
  "/lot/synchronization": "system",
  "/lot/offline-policies": "system",
  "/lot/failover": "system",
  "/lot/system-logs": "system",
};

export function getSiteAdminDemoData(path: string): SiteAdminDemoSet | undefined {
  if (!import.meta.env.DEV) return undefined;
  if (!SITE_ADMIN_WORKSPACE_PATHS.includes(path as WorkspacePath)) return undefined;
  return sets[setByPath[path as WorkspacePath]];
}
