/**
 * Field definitions of the Super Admin master data modules, and which view each menu entry opens.
 * Records live in /api/platform-admin/master-data; a module's fields are stored in the record's `attributes`.
 */

export type FieldType =
  | "text" | "textarea" | "number" | "money" | "percent" | "select" | "multiselect" | "boolean" | "date" | "time"
  | "email" | "phone" | "map" | "ref" | "refs" | "partner" | "lot" | "province" | "rows";

export type FieldSpec = {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
  /** For ref / refs: the master module the value points to. */
  module?: string;
  required?: boolean;
  hint?: string;
  /** Tab of a tabbed form (Parking Model). */
  tab?: string;
  /** Shown as a column in the list. */
  list?: boolean;
  /** For lot: only lots of the partner of the Site chosen in this field (Site, Parking Lot and Partner stay consistent). */
  partnerFrom?: string;
  /** For rows: the fields of one row. */
  columns?: FieldSpec[];
  /** For refs in the list: shown as "11/11 <compact>" with the names on hover. */
  compact?: string;
  /** Read-only in the form: the module's `derive` fills it. */
  computed?: boolean;
};

export type ModuleSpec = {
  module: string;
  /** What one record is called, e.g. "Site", "loại làn". */
  noun: string;
  codeLabel?: string;
  nameLabel?: string;
  fields: FieldSpec[];
  tabs?: Array<{ key: string; label: string; description: string }>;
  /** Records of other modules that point at this one, shown on its 360 page. */
  backrefs?: Array<{ module: string; field: string; title: string }>;
  /** Reviewed, versioned and published (Parking Model). */
  workflow?: boolean;
  /** A case worked to an outcome: Mở → Đang xử lý → Đã xử lý / Từ chối → Đóng. The server lists these modules too. */
  case?: boolean;
  /** The list is grouped by this ref field (chips per referenced record), e.g. Parking Models by Parking Lot Type. */
  groupBy?: string;
  /** Ref fields offered as filters above the list. */
  filters?: string[];
  /** New records start from the Parking Model generator (Parking Lot Type + Lane Type, optionally an Operation Model). */
  generator?: boolean;
  /** Recomputes dependent fields after `changed` was edited in the form; returns only the fields it sets. */
  derive?: (attributes: Record<string, any>, changed: string) => Record<string, any>;
};

/** A menu entry's view of a module. `preset` fixes one attribute (e.g. the pricing type of "Hourly Pricing"). */
export type ModuleView =
  | { kind: "list"; spec: ModuleSpec; preset?: { key: string; value: string }; create?: boolean; intro?: string }
  | { kind: "detail"; spec: ModuleSpec }
  | { kind: "history"; spec: ModuleSpec }
  | { kind: "approval"; spec: ModuleSpec }
  | { kind: "dashboard"; spec: ModuleSpec; modules: ModuleSpec[]; national?: boolean };

import { PROVINCES } from "@/lib/provinces";

const DEVICE_CATEGORIES = ["Camera", "ANPR engine", "Barrier", "Controller", "Gateway", "Edge computer", "Card reader", "QR / barcode scanner", "Display / LED", "Loop sensor", "Khác"];
const POSITIONS = ["Làn vào", "Làn ra", "Làn vào/ra", "Quầy", "Phòng máy", "Khu vực đỗ"];
const LANE_LAYOUTS = ["Làn vào và làn ra riêng", "Một làn dùng chung hai chiều", "Phân làn theo loại xe", "Đảo chiều theo giờ", "Free-flow, không dừng xe"];
const ACCESS_CONTROL_MODES = ["Tự động hoàn toàn", "Bán tự động (nhân viên xác nhận)", "Thủ công", "Free-flow (không barie)"];
const PROTOCOLS = ["RTSP", "ONVIF", "HTTP/REST", "TCP", "RS485", "Wiegand", "MQTT", "Modbus", "Khác"];

export const SITE: ModuleSpec = {
  module: "site", noun: "Site", codeLabel: "Mã Site", nameLabel: "Tên địa điểm",
  fields: [
    { key: "partnerId", label: "Đối tác", type: "partner", required: true, list: true },
    { key: "parkingLotTypeId", label: "Parking Lot Type · Loại bãi", type: "ref", module: "parking-lot-type", required: true, list: true, hint: "Khi tạo bãi trong Site này chỉ hiện Parking Model của loại bãi này." },
    { key: "province", label: "Tỉnh / thành", type: "province", required: true, list: true },
    { key: "address", label: "Địa chỉ", type: "text", required: true, list: true },
    { key: "siteKind", label: "Loại địa điểm", type: "select", options: ["Tòa nhà văn phòng", "Trung tâm thương mại", "Chung cư", "Bệnh viện", "Sân bay / nhà ga", "Bãi công cộng", "Khu công nghiệp", "Khác"] },
    { key: "managerName", label: "Người quản lý", type: "text", required: true, list: true },
    { key: "managerPhone", label: "Điện thoại người quản lý", type: "phone" },
    { key: "managerEmail", label: "Email người quản lý", type: "email" },
    { key: "googleMapsUrl", label: "Vị trí Google Maps", type: "map", hint: "Mở Google Maps, chọn đúng địa điểm, bấm Chia sẻ rồi dán link vào đây." },
    { key: "description", label: "Ghi chú", type: "textarea" },
  ],
  backrefs: [
    { module: "site-lot-assignment", field: "siteId", title: "Bãi xe thuộc Site" },
    { module: "site-commissioning", field: "siteId", title: "Hồ sơ nghiệm thu" },
  ],
};

export const SITE_LOT_ASSIGNMENT: ModuleSpec = {
  module: "site-lot-assignment", noun: "phân bổ bãi", codeLabel: "Mã phân bổ", nameLabel: "Diễn giải",
  fields: [
    { key: "siteId", label: "Site", type: "ref", module: "site", required: true, list: true },
    { key: "lotId", label: "Bãi xe", type: "lot", required: true, list: true, partnerFrom: "siteId", hint: "Chỉ bãi của đối tác sở hữu Site; mỗi bãi thuộc một Site." },
    { key: "effectiveFrom", label: "Hiệu lực từ", type: "date", list: true },
    { key: "note", label: "Ghi chú", type: "textarea" },
  ],
};

/** Wheel groups 2W, 4W, 6W, 10W: what Parking Models, lane types and parking lot types pick, each with its own settings. */
export const VEHICLE_CATEGORY: ModuleSpec = {
  module: "vehicle-category", noun: "nhóm xe", codeLabel: "Mã nhóm", nameLabel: "Tên nhóm (2W, 4W, 6W, 10W…)",
  fields: [
    { key: "wheels", label: "Số bánh", type: "number", required: true, list: true },
    { key: "capacityClass", label: "Tính sức chứa là", type: "select", options: ["Xe máy", "Ô tô"], required: true, list: true, hint: "Chỗ của nhóm cộng vào sức chứa xe máy hay ô tô của bãi." },
    { key: "slotUnits", label: "Số chỗ quy đổi", type: "number", list: true, hint: "Một xe của nhóm chiếm bao nhiêu chỗ ô tô chuẩn, ví dụ 2W là 0,2." },
    { key: "plateFormat", label: "Định dạng biển số", type: "select", options: ["Ô tô Việt Nam", "Xe máy Việt Nam", "Ngoại giao / nước ngoài", "Không có biển"] },
    { key: "maxLengthM", label: "Chiều dài tối đa (m)", type: "number" },
    { key: "maxHeightM", label: "Chiều cao tối đa (m)", type: "number" },
    { key: "description", label: "Gồm các loại xe", type: "textarea", list: true },
  ],
  backrefs: [
    { module: "vehicle-type", field: "categoryId", title: "Loại xe trong nhóm" },
  ],
};

const VEHICLE_GROUPS_FIELD = (key: string, label: string, extra: Partial<FieldSpec> = {}): FieldSpec =>
  ({ key, label, type: "refs", module: "vehicle-category", hint: "Chọn nhóm 2W, 4W, 6W, 10W; cấu hình từng nhóm ở Vehicle Type Master." , ...extra });

export const VEHICLE_TYPE: ModuleSpec = {
  module: "vehicle-type", noun: "loại xe", codeLabel: "Mã (VT…)", nameLabel: "Vehicle Type",
  fields: [
    { key: "nameVi", label: "Tên tiếng Việt", type: "text", list: true },
    { key: "categoryId", label: "Nhóm xe (2W, 4W, 6W, 10W)", type: "ref", module: "vehicle-category", required: true, list: true },
    { key: "plateRequired", label: "Bắt buộc biển số", type: "boolean", list: true },
    { key: "plateFormat", label: "Định dạng biển số", type: "select", options: ["Ô tô Việt Nam", "Xe máy Việt Nam", "Ngoại giao / nước ngoài", "Không có biển"] },
    { key: "maxLengthM", label: "Chiều dài tối đa (m)", type: "number" },
    { key: "maxHeightM", label: "Chiều cao tối đa (m)", type: "number" },
    { key: "slotUnits", label: "Số chỗ quy đổi", type: "number", hint: "Ví dụ: xe máy 0,2 chỗ; ô tô 1 chỗ", list: true },
    { key: "description", label: "Ghi chú", type: "textarea" },
  ],
};

export const DEVICE_TYPE: ModuleSpec = {
  module: "device-type", noun: "loại thiết bị",
  fields: [
    { key: "category", label: "Nhóm thiết bị", type: "select", options: DEVICE_CATEGORIES, required: true, list: true },
    { key: "networked", label: "Kết nối mạng", type: "boolean", list: true },
    { key: "description", label: "Mô tả", type: "textarea", list: true },
  ],
};

export const DEVICE_BRAND: ModuleSpec = {
  module: "device-brand", noun: "hãng thiết bị",
  fields: [
    { key: "country", label: "Quốc gia", type: "text", list: true },
    { key: "categories", label: "Nhóm thiết bị cung cấp", type: "multiselect", options: DEVICE_CATEGORIES, list: true },
    { key: "website", label: "Website", type: "text" },
    { key: "supportContact", label: "Liên hệ hỗ trợ", type: "text", list: true },
  ],
};

export const ACCESS_METHOD: ModuleSpec = {
  module: "access-method", noun: "phương thức ra vào",
  fields: [
    { key: "methodType", label: "Loại", type: "select", options: ["ANPR", "RFID", "BARCODE", "QR", "MANUAL"], required: true, list: true },
    { key: "deviceTypeIds", label: "Thiết bị cần có", type: "refs", module: "device-type", list: true },
    { key: "validation", label: "Cách kiểm tra quyền", type: "select", options: ["Không kiểm tra", "Theo quyền gửi xe (entitlement)", "Danh sách biển số", "Thẻ + biển số", "Mã vé / QR một lần"], list: true },
    { key: "fallback", label: "Phương án dự phòng", type: "select", options: ["Không", "Nhập tay biển số", "Quẹt thẻ", "Phát vé giấy", "Nhân viên mở barie"] },
    { key: "description", label: "Mô tả", type: "textarea" },
  ],
};

export const PRICING_PLAN: ModuleSpec = {
  module: "pricing-plan", noun: "biểu giá",
  fields: [
    { key: "pricingType", label: "Kiểu giá", type: "select", options: ["HOURLY", "DAILY", "MONTHLY", "FLAT", "SPECIAL"], required: true, list: true },
    { key: "vehicleTypeId", label: "Loại xe", type: "ref", module: "vehicle-type", list: true },
    { key: "lotId", label: "Áp dụng riêng cho bãi", type: "lot", hint: "Bỏ trống: áp dụng cho mọi bãi dùng biểu giá này" },
    { key: "amount", label: "Đơn giá (VNĐ)", type: "money", required: true, list: true },
    { key: "blockMinutes", label: "Block tính tiền (phút)", type: "number" },
    { key: "firstBlockAmount", label: "Giá block đầu (VNĐ)", type: "money" },
    { key: "maxPerDay", label: "Trần mỗi ngày (VNĐ)", type: "money" },
    { key: "validFrom", label: "Hiệu lực từ", type: "date", list: true },
    { key: "validTo", label: "Hiệu lực đến", type: "date" },
    { key: "conditions", label: "Điều kiện áp dụng", type: "textarea", hint: "Khung giờ, ngày trong tuần, đối tượng…" },
  ],
};

export const PARKING_RULE: ModuleSpec = {
  module: "parking-rule", noun: "quy tắc",
  fields: [
    { key: "ruleType", label: "Nhóm quy tắc", type: "select", options: ["ENTRY", "EXIT", "ACCESS_RESTRICTION", "GRACE_PERIOD", "OVERSTAY", "LOST_TICKET_CARD"], required: true, list: true },
    { key: "vehicleTypeId", label: "Loại xe", type: "ref", module: "vehicle-type", list: true },
    { key: "lotId", label: "Bãi xe", type: "lot", hint: "Bỏ trống: áp dụng chung" },
    { key: "minutes", label: "Số phút", type: "number", hint: "Thời gian miễn phí, ngưỡng quá giờ…", list: true },
    { key: "amount", label: "Mức phí / phạt (VNĐ)", type: "money", list: true },
    { key: "action", label: "Xử lý", type: "select", options: ["Cho qua", "Cảnh báo nhân viên", "Chặn, cần duyệt", "Thu phí bổ sung", "Lập biên bản"] },
    { key: "conditions", label: "Nội dung quy tắc", type: "textarea", required: true },
  ],
};

export const LANE_TYPE: ModuleSpec = {
  module: "lane-type", noun: "loại làn",
  fields: [
    { key: "direction", label: "Chiều", type: "select", options: ["Vào", "Ra", "Vào/ra"], required: true, list: true },
    VEHICLE_GROUPS_FIELD("vehicleGroupIds", "Nhóm xe đi được", { list: true }),
    { key: "description", label: "Mô tả", type: "textarea" },
  ],
};

export const LANE_MODE: ModuleSpec = {
  module: "lane-mode", noun: "Lane Type (bố trí làn)", codeLabel: "Mã (LM…)", nameLabel: "Lane Type · 1 IN + 1 OUT, 2 IN + 2 OUT…",
  fields: [
    { key: "matrixNo", label: "Số thứ tự trong ma trận Parking Model", type: "number", list: true, hint: "1–11: model của loại bãi có mã TIỀN TỐ-01 … TIỀN TỐ-11 theo số này. Bỏ trống: Lane Type ngoài ma trận." },
    { key: "codeSuffix", label: "Đuôi mã Parking Model (ngoài ma trận)", type: "text", hint: "Chỉ dùng khi Lane Type không có số thứ tự ma trận, ví dụ 1BIDIR." },
    { key: "description", label: "Mô tả", type: "textarea", list: true },
    { key: "entryLanes", label: "Số làn vào", type: "number", list: true, hint: "Bỏ trống khi số làn linh hoạt (chọn khi tạo bãi)." },
    { key: "exitLanes", label: "Số làn ra", type: "number", list: true },
    { key: "layout", label: "Bố trí làn", type: "select", options: LANE_LAYOUTS, list: true },
    { key: "barrier", label: "Barie", type: "select", options: ["Có barie", "Không barie (free-flow)"] },
    { key: "flexibleLanes", label: "Số làn linh hoạt", type: "boolean" },
    { key: "vehicleDedicated", label: "Phân làn theo loại xe", type: "boolean" },
    { key: "automation", label: "Mức tự động", type: "select", options: ACCESS_CONTROL_MODES },
    { key: "accessMethodIds", label: "Phương thức ra vào", type: "refs", module: "access-method" },
    { key: "attended", label: "Có nhân viên trực", type: "boolean" },
  ],
  backrefs: [{ module: "parking-model", field: "laneModeId", title: "Parking Model dùng Lane Type này" }],
};

const DEVICE_ROWS: FieldSpec = {
  key: "deviceRequirements", label: "Thiết bị", type: "rows", columns: [
    { key: "deviceTypeId", label: "Loại thiết bị", type: "ref", module: "device-type", required: true },
    { key: "mandatory", label: "Bắt buộc", type: "boolean" },
    { key: "quantity", label: "Số lượng", type: "number", required: true },
    { key: "position", label: "Vị trí", type: "select", options: POSITIONS },
  ],
};

export const LANE_TEMPLATE: ModuleSpec = {
  module: "lane-template", noun: "mẫu làn",
  fields: [
    { key: "direction", label: "Chiều", type: "select", options: ["ENTRY", "EXIT"], required: true, list: true },
    { key: "laneTypeId", label: "Loại làn", type: "ref", module: "lane-type", list: true },
    { key: "laneModeId", label: "Chế độ làn", type: "ref", module: "lane-mode", list: true },
    { key: "accessMethodIds", label: "Phương thức ra vào", type: "refs", module: "access-method" },
    DEVICE_ROWS,
    { key: "description", label: "Ghi chú", type: "textarea" },
  ],
};

export const LANE_SETTING: ModuleSpec = {
  module: "lane-setting", noun: "thiết lập làn",
  fields: [
    { key: "settingType", label: "Loại thiết lập", type: "select", options: ["DIRECTION", "CAPACITY"], required: true, list: true },
    { key: "lotId", label: "Bãi xe", type: "lot", required: true, list: true },
    { key: "laneName", label: "Làn", type: "text", required: true, list: true },
    { key: "direction", label: "Chiều", type: "select", options: ["Vào", "Ra", "Đảo chiều theo giờ"], list: true },
    { key: "vehiclesPerHour", label: "Công suất (xe/giờ)", type: "number", list: true },
    { key: "schedule", label: "Lịch đảo chiều / ghi chú", type: "textarea" },
  ],
};

export const ENTRY_EXIT_CONFIG: ModuleSpec = {
  module: "entry-exit-config", noun: "cấu hình vào/ra",
  fields: [
    { key: "configType", label: "Nhóm", type: "select", options: ["ENTRY", "EXIT", "VALIDATION", "BARRIER"], required: true, list: true },
    { key: "parkingModelId", label: "Parking Model", type: "ref", module: "parking-model", list: true },
    { key: "lotId", label: "Bãi xe", type: "lot", hint: "Bỏ trống: theo Parking Model" },
    { key: "accessMethodIds", label: "Phương thức ra vào", type: "refs", module: "access-method" },
    { key: "barrierOpen", label: "Mở barie", type: "select", options: ["Tự động sau khi hợp lệ", "Nhân viên xác nhận", "Mở tay", "Không có barie"], list: true },
    { key: "timeoutSeconds", label: "Thời gian chờ (giây)", type: "number" },
    { key: "rule", label: "Nội dung", type: "textarea", required: true },
  ],
};

export const CAPACITY_RULE: ModuleSpec = {
  module: "capacity-rule", noun: "quy tắc sức chứa",
  fields: [
    { key: "ruleType", label: "Nhóm", type: "select", options: ["RULE", "ALLOCATION", "THRESHOLD", "MONITORING"], required: true, list: true },
    { key: "lotId", label: "Bãi xe", type: "lot", list: true },
    { key: "vehicleTypeId", label: "Loại xe", type: "ref", module: "vehicle-type", list: true },
    { key: "capacity", label: "Số chỗ", type: "number", list: true },
    { key: "thresholdPercent", label: "Ngưỡng (%)", type: "percent", list: true },
    { key: "action", label: "Khi vượt ngưỡng", type: "select", options: ["Cảnh báo", "Hiện 'Hết chỗ' trên bảng LED", "Ngừng nhận xe vào", "Chuyển sang khu khác"] },
    { key: "note", label: "Ghi chú", type: "textarea" },
  ],
};

export const OPERATING_SCHEDULE: ModuleSpec = {
  module: "operating-schedule", noun: "lịch",
  fields: [
    { key: "scheduleType", label: "Loại lịch", type: "select", options: ["HOLIDAY", "SPECIAL"], required: true, list: true },
    { key: "dateFrom", label: "Từ ngày", type: "date", required: true, list: true },
    { key: "dateTo", label: "Đến ngày", type: "date", list: true },
    { key: "closed", label: "Đóng cửa", type: "boolean", list: true },
    { key: "openTime", label: "Giờ mở", type: "time", list: true },
    { key: "closeTime", label: "Giờ đóng", type: "time", list: true },
    { key: "lotId", label: "Bãi xe", type: "lot", hint: "Bỏ trống: áp dụng toàn hệ thống" },
    { key: "note", label: "Ghi chú", type: "textarea" },
  ],
};

export const MONTHLY_PLAN: ModuleSpec = {
  module: "monthly-plan", noun: "gói tháng",
  fields: [
    { key: "vehicleTypeId", label: "Loại xe", type: "ref", module: "vehicle-type", required: true, list: true },
    { key: "durationMonths", label: "Thời hạn (tháng)", type: "number", required: true, list: true },
    { key: "price", label: "Giá (VNĐ)", type: "money", required: true, list: true },
    { key: "lotId", label: "Bãi xe", type: "lot", hint: "Bỏ trống: mọi bãi có bán vé tháng" },
    { key: "reservedSlot", label: "Giữ chỗ cố định", type: "boolean", list: true },
    { key: "description", label: "Mô tả", type: "textarea" },
  ],
};

export const MONTHLY_RULE: ModuleSpec = {
  module: "monthly-rule", noun: "quy tắc vé tháng",
  fields: [
    { key: "ruleType", label: "Nhóm", type: "select", options: ["SUBSCRIPTION", "RENEWAL", "EXPIRATION"], required: true, list: true },
    { key: "days", label: "Số ngày", type: "number", hint: "Nhắc gia hạn trước, ân hạn sau hết hạn…", list: true },
    { key: "autoRenew", label: "Tự động gia hạn", type: "boolean", list: true },
    { key: "rule", label: "Nội dung", type: "textarea", required: true },
  ],
};

export const PARKING_LOT_TYPE: ModuleSpec = {
  module: "parking-lot-type", noun: "loại bãi", codeLabel: "Mã (PLT…)", nameLabel: "Parking Lot Type",
  fields: [
    { key: "nameVi", label: "Tên tiếng Việt", type: "text", list: true },
    { key: "modelPrefix", label: "Code Prefix · Tiền tố mã Parking Model", type: "text", list: true, hint: "Ví dụ RES: model của loại bãi có mã RES-01 … RES-11." },
    { key: "modelLabel", label: "Tên ngắn trong tên model", type: "text", hint: "Ví dụ Residential: model tên “Residential – 1 IN + 1 OUT”." },
    { key: "laneModeIds", label: "Lane Type kích hoạt", type: "refs", module: "lane-mode", list: true, compact: "Lane Type",
      hint: "Mỗi Lane Type bật có một Parking Model (TIỀN TỐ-01…), tạo tự động khi lưu. Tắt: model đó không hiện khi tạo bãi." },
    { key: "sortOrder", label: "Thứ tự hiển thị", type: "number" },
    { key: "characteristics", label: "Đặc điểm", type: "text", list: true, hint: "Nhóm khách hàng, đặc thù lưu lượng." },
    { key: "structure", label: "Kết cấu", type: "select", options: ["Ngoài trời", "Trong nhà / hầm", "Nhà xe nhiều tầng", "Bãi cơ khí / tự động"] },
    { key: "defaultParkingModelId", label: "Parking Model mặc định", type: "ref", module: "parking-model" },
    VEHICLE_GROUPS_FIELD("vehicleGroupIds", "Nhóm xe phục vụ", { hint: "Parking Model sinh cho loại bãi này nhận sẵn các nhóm xe này." }),
    { key: "requiresLanes", label: "Có làn vào/ra kiểm soát", type: "boolean" },
    { key: "description", label: "Mô tả", type: "textarea" },
  ],
  backrefs: [{ module: "parking-model", field: "parkingLotTypeId", title: "Parking Model của loại bãi" }],
};

export const PARKING_AREA_TYPE: ModuleSpec = {
  module: "parking-area-type", noun: "loại khu vực",
  fields: [
    { key: "countsTowardCapacity", label: "Tính vào sức chứa", type: "boolean", list: true },
    { key: "reserved", label: "Khu dành riêng (VIP, vé tháng…)", type: "boolean", list: true },
    { key: "description", label: "Mô tả", type: "textarea", list: true },
  ],
};

export const AREA_LAYOUT: ModuleSpec = {
  module: "area-layout", noun: "khu vực",
  fields: [
    { key: "lotId", label: "Bãi xe", type: "lot", required: true, list: true },
    { key: "areaTypeId", label: "Loại khu vực", type: "ref", module: "parking-area-type", list: true },
    { key: "floor", label: "Tầng / khu", type: "text", list: true },
    { key: "capacity", label: "Sức chứa (chỗ)", type: "number", required: true, list: true },
    { key: "layoutNote", label: "Sơ đồ / mô tả bố trí", type: "textarea" },
  ],
  backrefs: [{ module: "area-vehicle-type", field: "areaId", title: "Loại xe trong khu vực" }],
};

export const AREA_VEHICLE_TYPE: ModuleSpec = {
  module: "area-vehicle-type", noun: "gán loại xe",
  fields: [
    { key: "areaId", label: "Khu vực", type: "ref", module: "area-layout", required: true, list: true },
    { key: "vehicleTypeId", label: "Loại xe", type: "ref", module: "vehicle-type", required: true, list: true },
    { key: "slots", label: "Số chỗ dành cho loại xe", type: "number", list: true },
  ],
};

export const DEVICE_PROFILE: ModuleSpec = {
  module: "device-profile", noun: "hồ sơ cấu hình",
  fields: [
    { key: "profileType", label: "Loại hồ sơ", type: "select", options: ["CAMERA", "ANPR", "BARRIER", "CONTROLLER", "GATEWAY", "EDGE"], required: true, list: true },
    { key: "deviceTypeId", label: "Loại thiết bị", type: "ref", module: "device-type", list: true },
    { key: "brandId", label: "Hãng", type: "ref", module: "device-brand", list: true },
    { key: "protocol", label: "Giao thức", type: "select", options: PROTOCOLS, list: true },
    { key: "port", label: "Cổng", type: "number" },
    { key: "firmwareMin", label: "Firmware tối thiểu", type: "text" },
    { key: "parameters", label: "Tham số", type: "textarea", hint: "Mỗi dòng một tham số, dạng tên=giá trị (độ phân giải, FPS, ngưỡng tin cậy, thời gian đóng barie…)" },
  ],
};

const DEVICE_RULE_COLUMNS: FieldSpec[] = [
  { key: "deviceTypeId", label: "Loại thiết bị", type: "ref", module: "device-type", required: true },
  { key: "mandatory", label: "Bắt buộc", type: "boolean" },
  { key: "quantityRule", label: "Quy tắc số lượng", type: "select", options: ["Mỗi làn", "Mỗi làn vào", "Mỗi làn ra", "Mỗi bãi", "Mỗi Site", "Cố định"], required: true },
  { key: "quantity", label: "Số lượng", type: "number", required: true },
  { key: "scope", label: "Phạm vi gán", type: "select", options: ["Lane", "Parking Lot", "Site"] },
  { key: "profileId", label: "Hồ sơ cấu hình mặc định", type: "ref", module: "device-profile" },
];

/**
 * Parking Operation Model: how vehicles are checked at the lanes (Manual, Ticket, RFID, ANPR, ANPR + RFID, QR,
 * Free-flow, Multi-Mode), with its workflow and device template. The Parking Model generator combines it with a
 * Parking Lot Type and a Lane Type.
 */
export const OPERATION_MODEL: ModuleSpec = {
  module: "operation-model", noun: "mô hình vận hành", codeLabel: "Mã (OM-…)", nameLabel: "Parking Operation Model",
  fields: [
    { key: "shortCode", label: "Mã ngắn trong mã Parking Model", type: "text", required: true, list: true, hint: "Ví dụ ANPR: model sinh ra có mã COM-ANPR-1IN1OUT." },
    { key: "description", label: "Mô tả", type: "textarea", list: true },
    { key: "suitableFor", label: "Phù hợp cho", type: "textarea" },
    { key: "accessMethodIds", label: "Phương thức ra vào", type: "refs", module: "access-method", list: true },
    { key: "accessControlMode", label: "Access Control Mode", type: "select", options: ACCESS_CONTROL_MODES },
    { key: "barrierRequirement", label: "Barrier Control Requirement", type: "select", options: ["Bắt buộc mỗi làn", "Chỉ làn vào", "Chỉ làn ra", "Không dùng barie (free-flow)"] },
    { key: "accessValidation", label: "Cách kiểm tra quyền", type: "select", options: ["Không kiểm tra", "Theo quyền gửi xe (entitlement)", "Danh sách biển số", "Thẻ + biển số", "Mã vé / QR một lần"] },
    { key: "feeModel", label: "Fee Model mặc định", type: "select", options: ["Theo giờ", "Theo lượt", "Theo ngày", "Vé tháng", "Hỗn hợp", "Miễn phí"] },
    { key: "paymentFlow", label: "Thanh toán", type: "select", options: ["Trả khi ra", "Trả trước", "Trả sau theo tháng", "Miễn phí"] },
    { key: "entryFlow", label: "Entry Workflow · Quy trình vào", type: "textarea" },
    { key: "exitFlow", label: "Exit Workflow · Quy trình ra", type: "textarea" },
    { key: "exceptionFlow", label: "Xử lý ngoại lệ", type: "textarea" },
    { key: "deviceTemplate", label: "Device Template · thiết bị theo làn và theo bãi", type: "rows", columns: DEVICE_RULE_COLUMNS,
      hint: "Parking Model sinh ra nhận nguyên danh sách này; làn free-flow tự bỏ barie, vòng từ, controller." },
    { key: "compatibilityProtocols", label: "Giao thức thiết bị", type: "multiselect", options: PROTOCOLS },
  ],
  backrefs: [{ module: "parking-model", field: "operationModelId", title: "Parking Model dùng mô hình vận hành này" }],
};

const PARKING_MODEL_DEVICE_ROWS: FieldSpec = {
  key: "deviceRequirements", label: "Required / Optional Device Types · Device Quantity Rules", type: "rows", tab: "devices",
  hint: "Mỗi dòng một loại thiết bị (danh mục Device Type). Khi tạo bãi, hệ thống nhân số lượng theo quy tắc và số làn để sinh danh sách thiết bị cần lắp.",
  columns: DEVICE_RULE_COLUMNS,
};

/**
 * Parking Model Management: A · Parking Operation Configuration, B · Lane & Access Configuration,
 * C · Device Requirements Configuration (linked to the Device Type and Device Profile catalogs).
 * A published model is what "Triển khai Site & Parking Lot" builds a lot from: lanes from B, device list from C.
 */
export const PARKING_MODEL: ModuleSpec = {
  module: "parking-model", noun: "Parking Model", codeLabel: "Parking Model Code", nameLabel: "Parking Model Name", workflow: true,
  generator: true, groupBy: "parkingLotTypeId", filters: ["operationModelId", "laneModeId"],
  tabs: [
    { key: "operation", label: "A · Parking Operation", description: "Parking Lot Type, Vehicle Groups (2W, 4W, 6W, 10W), Lane Mode, Entry / Exit Workflow, Parking Rules, Fee Model, Capacity" },
    { key: "lane", label: "B · Lane & Access", description: "Entry / Exit Lane, Lane Direction, Access Control Mode, ANPR / RFID / Ticket, Barrier, Entry / Exit Validation" },
    { key: "devices", label: "C · Device Requirements", description: "Required / Optional Device Types, Quantity Rules, Assignment Scope, Default Profile, Compatibility" },
    { key: "review", label: "Review & Publish", description: "Kiểm tra, version, phê duyệt, phát hành" },
  ],
  fields: [
    // A · Parking Operation Configuration
    { key: "description", label: "Description", type: "textarea", tab: "operation", list: true },
    { key: "summary", label: "Phù hợp cho", type: "textarea", tab: "operation", hint: "Hiện dưới ô chọn Parking Model khi tạo bãi." },
    { key: "parkingLotTypeId", label: "Parking Lot Type", type: "ref", module: "parking-lot-type", tab: "operation", list: true },
    VEHICLE_GROUPS_FIELD("vehicleGroupIds", "Vehicle Groups · Nhóm xe", { tab: "operation", list: true }),
    { key: "laneModeId", label: "Lane Type", type: "ref", module: "lane-mode", tab: "operation", list: true, hint: "1 IN + 1 OUT … 2 IN + 4 OUT, Custom. Số làn lấy theo Lane Type khi phần B để trống." },
    { key: "operationModelId", label: "Phương thức vận hành · Parking Operation Model", type: "ref", module: "operation-model", tab: "operation", list: true, hint: "Cấu hình riêng của model: Manual, Ticket, RFID, ANPR, ANPR + RFID, QR, Free-flow, Multi-Mode. Bỏ trống: model chỉ có cấu trúc làn." },
    { key: "entryFlow", label: "Entry Workflow · Quy trình vào", type: "textarea", tab: "operation" },
    { key: "exitFlow", label: "Exit Workflow · Quy trình ra", type: "textarea", tab: "operation" },
    { key: "exceptionFlow", label: "Xử lý ngoại lệ", type: "textarea", tab: "operation", hint: "Không đọc được biển, mất thẻ, sai làn, xe quá giờ…" },
    { key: "operatingRuleIds", label: "Parking Rules", type: "refs", module: "parking-rule", tab: "operation" },
    { key: "feeModel", label: "Parking Fee Model", type: "select", options: ["Theo giờ", "Theo lượt", "Theo ngày", "Vé tháng", "Hỗn hợp", "Miễn phí"], tab: "operation", list: true },
    { key: "pricingPlanIds", label: "Biểu phí áp dụng", type: "refs", module: "pricing-plan", tab: "operation" },
    { key: "paymentFlow", label: "Thanh toán", type: "select", options: ["Trả khi ra", "Trả trước", "Trả sau theo tháng", "Miễn phí"], tab: "operation" },
    { key: "offlineMode", label: "Khi mất kết nối", type: "select", options: ["Không cho phép", "Local Core xếp hàng rồi đồng bộ", "Ghi sổ tay"], tab: "operation" },
    { key: "capacity", label: "Capacity · Sức chứa chuẩn (chỗ)", type: "number", tab: "operation" },
    { key: "capacityByVehicle", label: "Capacity Configuration · theo nhóm xe", type: "rows", tab: "operation", columns: [
      { key: "vehicleGroupId", label: "Nhóm xe", type: "ref", module: "vehicle-category", required: true },
      { key: "slots", label: "Số chỗ", type: "number", required: true },
    ] },
    { key: "acceptance", label: "Điều kiện tiếp nhận xe", type: "textarea", tab: "operation", hint: "Chiều cao, tải trọng, giấy tờ, xe cấm…" },
    // B · Lane & Access Configuration
    { key: "entryLanes", label: "Entry Lane · Số làn vào", type: "number", tab: "lane", list: true, hint: "Để trống: theo Lane Mode, hoặc chọn khi tạo bãi nếu Lane Mode linh hoạt." },
    { key: "exitLanes", label: "Exit Lane · Số làn ra", type: "number", tab: "lane", list: true },
    { key: "laneDirection", label: "Lane Direction", type: "select", options: LANE_LAYOUTS, tab: "lane" },
    { key: "accessControlMode", label: "Access Control Mode", type: "select", options: ACCESS_CONTROL_MODES, tab: "lane" },
    { key: "accessMethodIds", label: "ANPR / RFID / Ticket · Phương thức ra vào", type: "refs", module: "access-method", tab: "lane" },
    { key: "barrierRequirement", label: "Barrier Control Requirement", type: "select", options: ["Bắt buộc mỗi làn", "Chỉ làn vào", "Chỉ làn ra", "Không dùng barie (free-flow)"], tab: "lane" },
    { key: "accessValidation", label: "Entry / Exit Validation · Cách kiểm tra quyền", type: "select", options: ["Không kiểm tra", "Theo quyền gửi xe (entitlement)", "Danh sách biển số", "Thẻ + biển số", "Mã vé / QR một lần"], tab: "lane" },
    { key: "validationNote", label: "Điều kiện hợp lệ khi vào / ra", type: "textarea", tab: "lane" },
    { key: "laneTemplateIds", label: "Mẫu làn", type: "refs", module: "lane-template", tab: "lane" },
    // C · Device Requirements Configuration
    PARKING_MODEL_DEVICE_ROWS,
    { key: "compatibilityProtocols", label: "Device Compatibility · Giao thức bắt buộc hỗ trợ", type: "multiselect", options: PROTOCOLS, tab: "devices" },
    { key: "compatibilityNote", label: "Yêu cầu tương thích khác", type: "textarea", tab: "devices", hint: "Firmware tối thiểu, hãng đã kiểm chứng, cách camera trả biển số…" },
    { key: "deploymentMode", label: "Mô hình triển khai", type: "select", tab: "devices", list: true,
      options: ["SINGLE_LOCAL · Một máy tại bãi", "SITE_CORE_EDGE · Máy trung tâm + máy tại làn", "HIGH_AVAILABILITY · Dự phòng (HA)", "MULTI_SITE · Nhiều bãi dùng chung"],
      hint: "Điền sẵn khi tạo bãi theo model này." },
    { key: "connectionSummary", label: "Kết nối", type: "text", tab: "devices" },
    { key: "softwarePlacement", label: "Phần mềm tại bãi", type: "textarea", tab: "devices" },
    { key: "importantNote", label: "Lưu ý triển khai", type: "textarea", tab: "devices" },
    // Review & Publish
    { key: "releaseNote", label: "Ghi chú phát hành", type: "textarea", tab: "review" },
  ],
  backrefs: [
    { module: "parking-lot-type", field: "defaultParkingModelId", title: "Loại bãi dùng model này" },
    { module: "entry-exit-config", field: "parkingModelId", title: "Cấu hình vào/ra" },
  ],
};

export const ALL_SPECS = [
  SITE, SITE_LOT_ASSIGNMENT, PARKING_MODEL, OPERATION_MODEL, PARKING_LOT_TYPE, PARKING_AREA_TYPE, AREA_LAYOUT, AREA_VEHICLE_TYPE, VEHICLE_CATEGORY, VEHICLE_TYPE,
  ACCESS_METHOD, PRICING_PLAN, PARKING_RULE, LANE_TYPE, LANE_MODE, LANE_TEMPLATE, LANE_SETTING, ENTRY_EXIT_CONFIG, CAPACITY_RULE,
  OPERATING_SCHEDULE, MONTHLY_PLAN, MONTHLY_RULE, DEVICE_TYPE, DEVICE_BRAND, DEVICE_PROFILE,
];
export const specOf = (module: string) => ALL_SPECS.find((spec) => spec.module === module);

const list = (spec: ModuleSpec, extra: Partial<Extract<ModuleView, { kind: "list" }>> = {}): ModuleView => ({ kind: "list", spec, ...extra });
const preset = (spec: ModuleSpec, key: string, value: string) => list(spec, { preset: { key, value } });

/** Menu entry slug (?page=) → what it opens. Entries not listed keep the "being built" page. */
// ───────────── Batch 3: territory, customers, cases, device ownership, backup ─────────────

export const TERRITORY: ModuleSpec = {
  module: "territory", noun: "địa bàn", codeLabel: "Mã địa bàn", nameLabel: "Tên địa bàn",
  fields: [
    { key: "region", label: "Vùng", type: "select", options: ["Miền Bắc", "Miền Trung", "Tây Nguyên", "Miền Nam"], required: true, list: true },
    { key: "provinces", label: "Tỉnh / thành thuộc địa bàn", type: "multiselect", options: [...PROVINCES], required: true, list: true },
    { key: "managerName", label: "Người phụ trách", type: "text", required: true, list: true },
    { key: "managerEmail", label: "Email người phụ trách", type: "email" },
    { key: "managerPhone", label: "Điện thoại", type: "phone" },
    { key: "targetLots", label: "Chỉ tiêu số bãi", type: "number" },
    { key: "note", label: "Ghi chú", type: "textarea" },
  ],
};

export const CUSTOMER: ModuleSpec = {
  module: "customer", noun: "khách hàng", codeLabel: "Mã khách hàng", nameLabel: "Tên khách hàng / doanh nghiệp",
  fields: [
    { key: "customerType", label: "Loại khách hàng", type: "select", options: ["INDIVIDUAL", "BUSINESS"], required: true, list: true },
    { key: "phone", label: "Điện thoại", type: "phone", required: true, list: true },
    { key: "email", label: "Email", type: "email" },
    { key: "idNumber", label: "CCCD / Mã số thuế", type: "text" },
    { key: "contactPerson", label: "Người liên hệ (doanh nghiệp)", type: "text" },
    { key: "address", label: "Địa chỉ", type: "text" },
    { key: "province", label: "Tỉnh / thành", type: "province", list: true },
    { key: "partnerId", label: "Đối tác quản lý", type: "partner" },
    { key: "lotId", label: "Bãi xe chính", type: "lot", list: true },
    { key: "plates", label: "Biển số xe", type: "textarea", hint: "Mỗi dòng một biển số.", list: true },
    { key: "vehicleCount", label: "Số xe đăng ký", type: "number" },
    { key: "note", label: "Ghi chú", type: "textarea" },
  ],
};

export const VIOLATION: ModuleSpec = {
  module: "violation", noun: "vi phạm", codeLabel: "Mã vi phạm", nameLabel: "Mô tả ngắn", case: true,
  fields: [
    { key: "lotId", label: "Bãi xe", type: "lot", required: true, list: true },
    { key: "plateNumber", label: "Biển số", type: "text", required: true, list: true },
    { key: "violationType", label: "Loại vi phạm", type: "select", required: true, list: true,
      options: ["Đỗ sai vị trí", "Quá giờ cho phép", "Chiếm chỗ ưu tiên", "Đi ngược chiều", "Không thanh toán", "Gây hư hỏng", "Khác"] },
    { key: "occurredAt", label: "Ngày xảy ra", type: "date", required: true, list: true },
    { key: "fine", label: "Phí phạt", type: "money", list: true },
    { key: "evidence", label: "Bằng chứng (ảnh, camera, mô tả)", type: "textarea" },
    { key: "handledBy", label: "Người xử lý", type: "text" },
    { key: "resolution", label: "Kết quả xử lý", type: "textarea" },
  ],
};

export const MANUAL_GATE: ModuleSpec = {
  module: "manual-gate-event", noun: "lượt mở cổng thủ công", codeLabel: "Mã lượt", nameLabel: "Diễn giải", case: true,
  fields: [
    { key: "lotId", label: "Bãi xe", type: "lot", required: true, list: true },
    { key: "laneName", label: "Làn", type: "text", required: true, list: true },
    { key: "direction", label: "Chiều", type: "select", options: ["Vào", "Ra"], required: true, list: true },
    { key: "plateNumber", label: "Biển số", type: "text", list: true },
    { key: "reason", label: "Lý do", type: "select", required: true, list: true,
      options: ["Camera không nhận biển", "Thẻ / vé lỗi", "Mất điện / mất mạng", "Xe ưu tiên, cứu hỏa, cứu thương", "Sự cố barie", "Khác"] },
    { key: "occurredAt", label: "Ngày", type: "date", required: true, list: true },
    { key: "operator", label: "Nhân viên mở cổng", type: "text", required: true },
    { key: "collectedFee", label: "Phí đã thu", type: "money" },
    { key: "note", label: "Ghi chú", type: "textarea" },
  ],
};

export const SESSION_EXCEPTION: ModuleSpec = {
  module: "session-exception", noun: "ngoại lệ phiên", codeLabel: "Mã ngoại lệ", nameLabel: "Mô tả ngắn", case: true,
  fields: [
    { key: "lotId", label: "Bãi xe", type: "lot", required: true, list: true },
    { key: "sessionRef", label: "Mã phiên / vé", type: "text", list: true },
    { key: "plateNumber", label: "Biển số", type: "text", list: true },
    { key: "exceptionType", label: "Loại ngoại lệ", type: "select", required: true, list: true,
      options: ["Có vào, không có ra", "Có ra, không có vào", "Sai biển số", "Phí bất thường", "Trùng phiên", "Khác"] },
    { key: "detectedAt", label: "Ngày phát hiện", type: "date", required: true, list: true },
    { key: "amountAdjust", label: "Số tiền điều chỉnh", type: "money" },
    { key: "resolution", label: "Cách xử lý", type: "textarea" },
  ],
};

export const DEVICE_WARRANTY: ModuleSpec = {
  module: "device-warranty", noun: "hồ sơ sở hữu thiết bị", codeLabel: "Số serial", nameLabel: "Tên thiết bị",
  fields: [
    { key: "deviceCategory", label: "Nhóm thiết bị", type: "select", options: DEVICE_CATEGORIES, required: true, list: true },
    { key: "brandId", label: "Hãng", type: "ref", module: "device-brand" },
    { key: "ownerType", label: "Chủ sở hữu", type: "select", options: ["Nền tảng ParkOS", "Đối tác", "Thuê / leasing", "Chủ đầu tư tòa nhà"], required: true, list: true },
    { key: "partnerId", label: "Đối tác", type: "partner", list: true },
    { key: "lotId", label: "Đang lắp tại bãi", type: "lot", list: true },
    { key: "vendor", label: "Nhà cung cấp", type: "text" },
    { key: "contractNo", label: "Số hợp đồng / hóa đơn", type: "text" },
    { key: "purchaseDate", label: "Ngày mua", type: "date" },
    { key: "warrantyUntil", label: "Bảo hành đến", type: "date", list: true },
    { key: "note", label: "Ghi chú", type: "textarea" },
  ],
};

export const DEVICE_TRANSFER: ModuleSpec = {
  module: "device-transfer", noun: "phiếu điều chuyển", codeLabel: "Mã phiếu", nameLabel: "Diễn giải", case: true,
  fields: [
    { key: "deviceSerial", label: "Số serial thiết bị", type: "text", required: true, list: true },
    { key: "deviceCategory", label: "Nhóm thiết bị", type: "select", options: DEVICE_CATEGORIES, list: true },
    { key: "fromLotId", label: "Từ bãi", type: "lot", list: true },
    { key: "toLotId", label: "Đến bãi", type: "lot", required: true, list: true },
    { key: "reason", label: "Lý do", type: "select", required: true,
      options: ["Thay thế thiết bị hỏng", "Mở rộng bãi", "Thu hồi về kho", "Điều chuyển theo hợp đồng", "Khác"] },
    { key: "transferDate", label: "Ngày điều chuyển", type: "date", list: true },
    { key: "handledBy", label: "Kỹ thuật phụ trách", type: "text" },
    { key: "note", label: "Ghi chú", type: "textarea" },
  ],
};

const isAmount = (value: unknown) => typeof value === "number" && Number.isFinite(value);

export const RECONCILIATION: ModuleSpec = {
  module: "reconciliation", noun: "kỳ đối soát", codeLabel: "Mã đối soát", nameLabel: "Diễn giải", case: true,
  fields: [
    { key: "lotId", label: "Bãi xe", type: "lot", required: true, list: true },
    { key: "method", label: "Kênh thanh toán", type: "select", options: ["Tiền mặt", "QR", "Thẻ ngân hàng", "Ví điện tử", "Chuyển khoản", "Tất cả"], required: true, list: true },
    { key: "periodFrom", label: "Từ ngày", type: "date", required: true, list: true },
    { key: "periodTo", label: "Đến ngày", type: "date", required: true },
    { key: "systemAmount", label: "Số tiền theo hệ thống", type: "money", required: true, list: true, hint: "Bấm \"Lấy số liệu từ giao dịch\" để cộng các giao dịch thành công của bãi, kênh và kỳ đã chọn." },
    { key: "transactionCount", label: "Số giao dịch theo hệ thống", type: "number" },
    { key: "actualAmount", label: "Số tiền thực nhận", type: "money", required: true, list: true, hint: "Theo sao kê ngân hàng / cổng thanh toán hoặc tiền mặt nộp về." },
    { key: "difference", label: "Chênh lệch", type: "money", hint: "Tự tính: thực nhận trừ hệ thống.", list: true, computed: true },
    { key: "note", label: "Giải trình chênh lệch", type: "textarea" },
  ],
  derive: (attributes) => ({
    difference: isAmount(attributes.actualAmount) && isAmount(attributes.systemAmount) ? attributes.actualAmount - attributes.systemAmount : undefined,
  }),
};

export const PARTNER_SETTLEMENT: ModuleSpec = {
  module: "partner-settlement", noun: "kỳ quyết toán", codeLabel: "Mã quyết toán", nameLabel: "Diễn giải", case: true,
  fields: [
    { key: "partnerId", label: "Đối tác", type: "partner", required: true, list: true },
    { key: "periodFrom", label: "Từ ngày", type: "date", required: true, list: true },
    { key: "periodTo", label: "Đến ngày", type: "date", required: true },
    { key: "grossRevenue", label: "Doanh thu gộp", type: "money", required: true, list: true, hint: "Bấm \"Lấy số liệu từ giao dịch\" để cộng giao dịch thành công của đối tác trong kỳ." },
    { key: "commissionRate", label: "Tỷ lệ hoa hồng", type: "percent", hint: "Phần trăm, ví dụ 10 là 10%." },
    { key: "platformFee", label: "Phí nền tảng", type: "money", list: true, hint: "Tự tính từ doanh thu gộp × tỷ lệ hoa hồng; có thể sửa." },
    { key: "payable", label: "Số phải trả đối tác", type: "money", required: true, list: true, hint: "Tự tính: doanh thu gộp trừ phí nền tảng; có thể sửa." },
    { key: "dueDate", label: "Hạn thanh toán", type: "date" },
    { key: "paymentRef", label: "Mã chứng từ chi", type: "text" },
    { key: "note", label: "Ghi chú", type: "textarea" },
  ],
  derive: (attributes, changed) => {
    const next: Record<string, any> = {};
    if ((changed === "grossRevenue" || changed === "commissionRate") && isAmount(attributes.grossRevenue) && isAmount(attributes.commissionRate)) {
      next.platformFee = Math.round(attributes.grossRevenue * attributes.commissionRate / 100);
    }
    const fee = next.platformFee ?? attributes.platformFee;
    if (["grossRevenue", "commissionRate", "platformFee"].includes(changed) && isAmount(attributes.grossRevenue)) {
      next.payable = attributes.grossRevenue - (isAmount(fee) ? fee : 0);
    }
    return next;
  },
};

export const SITE_COMMISSIONING: ModuleSpec = {
  module: "site-commissioning", noun: "hồ sơ nghiệm thu", codeLabel: "Mã nghiệm thu", nameLabel: "Diễn giải", case: true,
  fields: [
    { key: "siteId", label: "Site", type: "ref", module: "site", required: true, list: true },
    { key: "lotId", label: "Bãi xe", type: "lot", required: true, list: true, partnerFrom: "siteId" },
    { key: "plannedDate", label: "Ngày nghiệm thu dự kiến", type: "date", list: true },
    { key: "ownerName", label: "Người phụ trách triển khai", type: "text", required: true, list: true },
    { key: "devicesInstalled", label: "Đã lắp đủ thiết bị", type: "boolean" },
    { key: "lanesTested", label: "Đã chạy thử từng làn vào / ra", type: "boolean" },
    { key: "anprTested", label: "Đã kiểm tra nhận diện biển số", type: "boolean" },
    { key: "paymentTested", label: "Đã thử thanh toán (tiền mặt, QR)", type: "boolean" },
    { key: "syncTested", label: "Đã kiểm tra đồng bộ Local Core ↔ Cloud", type: "boolean" },
    { key: "staffTrained", label: "Đã đào tạo nhân viên bãi", type: "boolean" },
    { key: "acceptanceSigned", label: "Đã ký biên bản nghiệm thu", type: "boolean", list: true },
    { key: "note", label: "Tồn đọng / ghi chú", type: "textarea" },
  ],
};

export const BACKUP_POLICY: ModuleSpec = {
  module: "backup-policy", noun: "chính sách sao lưu", codeLabel: "Mã chính sách", nameLabel: "Tên chính sách",
  fields: [
    { key: "scope", label: "Phạm vi dữ liệu", type: "select", required: true, list: true,
      options: ["Cơ sở dữ liệu trung tâm", "Local Core tại bãi", "Ảnh ANPR / camera", "Nhật ký hệ thống", "Cấu hình thiết bị"] },
    { key: "schedule", label: "Tần suất", type: "select", options: ["Mỗi giờ", "Hằng ngày", "Hằng tuần", "Hằng tháng"], required: true, list: true },
    { key: "runAt", label: "Giờ chạy", type: "time" },
    { key: "retentionDays", label: "Giữ bản sao (ngày)", type: "number", required: true, list: true },
    { key: "target", label: "Nơi lưu", type: "select", options: ["Lưu trữ đám mây", "Máy chủ dự phòng", "NAS tại bãi"], list: true },
    { key: "encrypted", label: "Mã hóa bản sao", type: "boolean", list: true },
    { key: "note", label: "Ghi chú", type: "textarea" },
  ],
};

export const MODULE_VIEWS: Record<string, ModuleView> = {
  // 04 · Site & Parking Lot
  "site-dashboard": { kind: "dashboard", spec: SITE, modules: [SITE, SITE_LOT_ASSIGNMENT], national: true },
  "site-list": list(SITE),
  "site-360": { kind: "detail", spec: SITE },
  "site-information": list(SITE, { intro: "Sửa thông tin địa điểm: đối tác, địa chỉ, người quản lý, tọa độ." }),
  "parking-lot-assignment": list(SITE_LOT_ASSIGNMENT),
  // 5.1 Parking Model
  "parking-model-dashboard": { kind: "dashboard", spec: PARKING_MODEL, modules: [PARKING_MODEL, PARKING_LOT_TYPE, LANE_TEMPLATE, PRICING_PLAN, PARKING_RULE, ACCESS_METHOD] },
  "parking-model-list": list(PARKING_MODEL),
  "create-edit-parking-model": list(PARKING_MODEL, { create: true }),
  "parking-model-detail-360": { kind: "detail", spec: PARKING_MODEL },
  "parking-model-version-management": { kind: "history", spec: PARKING_MODEL },
  "parking-model-approval-publishing": { kind: "approval", spec: PARKING_MODEL },
  // 5.2
  "parking-lot-type-list": list(PARKING_LOT_TYPE),
  "create-edit-parking-lot-type": list(PARKING_LOT_TYPE, { create: true }),
  "parking-lot-type-configuration": list(PARKING_LOT_TYPE, { intro: "Bật/tắt Lane Type cho từng loại bãi: mỗi Lane Type bật có một Parking Model (RES-01 … RES-11). Khi tạo bãi chỉ hiện model đã bật." }),
  // 5.3
  "parking-area-type-master": list(PARKING_AREA_TYPE),
  "area-layout-capacity": list(AREA_LAYOUT),
  "area-vehicle-type-assignment": list(AREA_VEHICLE_TYPE),
  // 5.4
  "vehicle-category": list(VEHICLE_CATEGORY),
  "operation-model": list(OPERATION_MODEL, { intro: "Mô hình vận hành quyết định phương thức ra vào, quy trình vào/ra và thiết bị cần có ở mỗi làn. Parking Model được sinh từ Parking Lot Type + Lane Type + mô hình vận hành." }),
  "vehicle-type-list": list(VEHICLE_TYPE),
  "vehicle-type-configuration": list(VEHICLE_TYPE, { intro: "Biển số, kích thước tối đa và số chỗ quy đổi của từng loại xe." }),
  // 5.5
  "access-method-list": list(ACCESS_METHOD),
  "anpr": preset(ACCESS_METHOD, "methodType", "ANPR"),
  "rfid-card": preset(ACCESS_METHOD, "methodType", "RFID"),
  "barcode-ticket": preset(ACCESS_METHOD, "methodType", "BARCODE"),
  "qr-code": preset(ACCESS_METHOD, "methodType", "QR"),
  "manual-control": preset(ACCESS_METHOD, "methodType", "MANUAL"),
  "access-method-configuration": list(ACCESS_METHOD, { intro: "Thiết bị cần có, cách kiểm tra quyền và phương án dự phòng của từng phương thức." }),
  // 5.6
  "hourly-pricing": preset(PRICING_PLAN, "pricingType", "HOURLY"),
  "daily-pricing": preset(PRICING_PLAN, "pricingType", "DAILY"),
  "monthly-pricing": preset(PRICING_PLAN, "pricingType", "MONTHLY"),
  "flat-fixed-pricing": preset(PRICING_PLAN, "pricingType", "FLAT"),
  "special-pricing-rules": preset(PRICING_PLAN, "pricingType", "SPECIAL"),
  // 5.7
  "entry-rules": preset(PARKING_RULE, "ruleType", "ENTRY"),
  "exit-rules": preset(PARKING_RULE, "ruleType", "EXIT"),
  "access-restrictions": preset(PARKING_RULE, "ruleType", "ACCESS_RESTRICTION"),
  "grace-period": preset(PARKING_RULE, "ruleType", "GRACE_PERIOD"),
  "overstay-rules": preset(PARKING_RULE, "ruleType", "OVERSTAY"),
  "lost-ticket-card-rules": preset(PARKING_RULE, "ruleType", "LOST_TICKET_CARD"),
  // 5.8
  "lane-type-master": list(LANE_TYPE),
  "lane-mode-configuration": list(LANE_MODE),
  "entry-lane-template": preset(LANE_TEMPLATE, "direction", "ENTRY"),
  "exit-lane-template": preset(LANE_TEMPLATE, "direction", "EXIT"),
  "lane-direction": preset(LANE_SETTING, "settingType", "DIRECTION"),
  "lane-capacity": preset(LANE_SETTING, "settingType", "CAPACITY"),
  // 5.9
  "entry-configuration": preset(ENTRY_EXIT_CONFIG, "configType", "ENTRY"),
  "exit-configuration": preset(ENTRY_EXIT_CONFIG, "configType", "EXIT"),
  "access-validation-rules": preset(ENTRY_EXIT_CONFIG, "configType", "VALIDATION"),
  "barrier-control-requirements": preset(ENTRY_EXIT_CONFIG, "configType", "BARRIER"),
  // 5.10
  "capacity-rules": preset(CAPACITY_RULE, "ruleType", "RULE"),
  "capacity-allocation": preset(CAPACITY_RULE, "ruleType", "ALLOCATION"),
  "occupancy-threshold": preset(CAPACITY_RULE, "ruleType", "THRESHOLD"),
  "capacity-monitoring-rules": preset(CAPACITY_RULE, "ruleType", "MONITORING"),
  // 5.11
  "holiday-calendar": preset(OPERATING_SCHEDULE, "scheduleType", "HOLIDAY"),
  "special-operating-schedules": preset(OPERATING_SCHEDULE, "scheduleType", "SPECIAL"),
  // 5.12
  "monthly-parking-plans": list(MONTHLY_PLAN),
  "subscription-rules": preset(MONTHLY_RULE, "ruleType", "SUBSCRIPTION"),
  "renewal-rules": preset(MONTHLY_RULE, "ruleType", "RENEWAL"),
  "expiration-rules": preset(MONTHLY_RULE, "ruleType", "EXPIRATION"),
  // 10.1
  "device-type-master": list(DEVICE_TYPE),
  "device-brand-master": list(DEVICE_BRAND),
  // 10.11
  "configuration-profile-list": list(DEVICE_PROFILE),
  "camera-profiles": preset(DEVICE_PROFILE, "profileType", "CAMERA"),
  "anpr-profiles": preset(DEVICE_PROFILE, "profileType", "ANPR"),
  "barrier-profiles": preset(DEVICE_PROFILE, "profileType", "BARRIER"),
  "controller-profiles": preset(DEVICE_PROFILE, "profileType", "CONTROLLER"),
  "gateway-profiles": preset(DEVICE_PROFILE, "profileType", "GATEWAY"),
  "edge-profiles": preset(DEVICE_PROFILE, "profileType", "EDGE"),
  "configuration-version-management": { kind: "history", spec: DEVICE_PROFILE },
  // Batch 3
  "territory-management": list(TERRITORY),
  "customer-dashboard": { kind: "dashboard", spec: CUSTOMER, modules: [CUSTOMER] },
  "individual-customer": preset(CUSTOMER, "customerType", "INDIVIDUAL"),
  "business-customer": preset(CUSTOMER, "customerType", "BUSINESS"),
  "customer-360": { kind: "detail", spec: CUSTOMER },
  "manual-entry-exit": list(MANUAL_GATE, { intro: "Ghi lại mỗi lần mở barie thủ công: làn, chiều, lý do, người mở. Đóng hồ sơ sau khi đã đối chiếu phí và hình ảnh." }),
  "violation-management": list(VIOLATION),
  "parking-session-exception-management": list(SESSION_EXCEPTION, { intro: "Phiên gửi xe bất thường cần xử lý tay. Điều chỉnh tiền thực hiện ở Refund Management." }),
  "device-ownership-warranty": list(DEVICE_WARRANTY),
  "device-transfer-reassignment": list(DEVICE_TRANSFER, { intro: "Lập phiếu điều chuyển, xử lý, rồi cập nhật bãi của thiết bị ở Device Inventory List." }),
  "reconciliation": list(RECONCILIATION, { intro: "Đối chiếu tiền theo hệ thống với tiền thực nhận theo bãi, kênh và kỳ. Chênh lệch cần giải trình trước khi đóng." }),
  "partner-settlement": list(PARTNER_SETTLEMENT),
  "finance-partner-settlement": list(PARTNER_SETTLEMENT),
  "site-deployment-commissioning": list(SITE_COMMISSIONING, { intro: "Bước 7: chạy thử và nghiệm thu. Đánh dấu từng hạng mục, đóng hồ sơ khi đã ký biên bản." }),
  "backup-data-synchronization": list(BACKUP_POLICY, { intro: "Chính sách sao lưu theo phạm vi dữ liệu. Tình trạng đồng bộ Local Core xem ở Synchronization Dashboard." }),
};
