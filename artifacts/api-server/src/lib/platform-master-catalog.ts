/**
 * Standard master data shipped with ParkOS: parking lot types, vehicle categories and types, lane modes, device types,
 * access methods, default device configuration profiles and the sample Parking Model "Smart Parking ANPR".
 * Pure data (no database access) so it can be unit tested; lib/platform-master-seed.ts inserts what is missing.
 *
 * References between records are written as `{ ref: "<module>:<code>" }` and resolved to record ids when seeded.
 */
export type SeedRef = { ref: string };
export type SeedValue = string | number | boolean | null | SeedRef | SeedValue[] | { [key: string]: SeedValue };
export type SeedRecord = { module: string; code: string; name: string; status?: string; attributes: Record<string, SeedValue> };

const ref = (module: string, code: string): SeedRef => ({ ref: `${module}:${code}` });

/**
 * The 20 parking lot types of the Parking Model matrix, in display order: code prefix of their models (RES-01…),
 * the short label used in model names ("Residential – 1 IN + 1 OUT") and the wheel groups they serve.
 */
export const LOT_TYPE_MODEL_DEFAULTS: Record<string, { prefix: string; label: string; order: number; groups: string[] }> = {
  PLT001: { prefix: "RES", label: "Residential", order: 1, groups: ["VC-2W", "VC-4W"] },
  PLT015: { prefix: "APT", label: "Apartment", order: 2, groups: ["VC-2W", "VC-4W"] },
  PLT003: { prefix: "OFF", label: "Office", order: 3, groups: ["VC-2W", "VC-4W"] },
  PLT002: { prefix: "COM", label: "Commercial", order: 4, groups: ["VC-2W", "VC-4W"] },
  PLT016: { prefix: "SUP", label: "Supermarket", order: 5, groups: ["VC-2W", "VC-4W"] },
  PLT004: { prefix: "HOS", label: "Hospital", order: 6, groups: ["VC-2W", "VC-4W"] },
  PLT005: { prefix: "EDU", label: "School", order: 7, groups: ["VC-2W", "VC-4W"] },
  PLT006: { prefix: "IND", label: "Industrial", order: 8, groups: ["VC-2W", "VC-4W", "VC-6W", "VC-10W"] },
  PLT007: { prefix: "PUB", label: "Public", order: 9, groups: ["VC-2W", "VC-4W"] },
  PLT017: { prefix: "STR", label: "Street", order: 10, groups: ["VC-2W", "VC-4W"] },
  PLT008: { prefix: "AIR", label: "Airport", order: 11, groups: ["VC-4W", "VC-6W"] },
  PLT011: { prefix: "BUS", label: "Bus Station", order: 12, groups: ["VC-2W", "VC-4W", "VC-6W"] },
  PLT018: { prefix: "RAI", label: "Railway Station", order: 13, groups: ["VC-2W", "VC-4W", "VC-6W"] },
  PLT009: { prefix: "HOT", label: "Hotel", order: 14, groups: ["VC-2W", "VC-4W", "VC-6W"] },
  PLT019: { prefix: "ENT", label: "Entertainment", order: 15, groups: ["VC-2W", "VC-4W"] },
  PLT010: { prefix: "EVT", label: "Event", order: 16, groups: ["VC-2W", "VC-4W", "VC-6W"] },
  PLT012: { prefix: "LOG", label: "Logistics", order: 17, groups: ["VC-4W", "VC-6W", "VC-10W"] },
  PLT020: { prefix: "POR", label: "Port", order: 18, groups: ["VC-4W", "VC-6W", "VC-10W"] },
  PLT021: { prefix: "GOV", label: "Government", order: 19, groups: ["VC-2W", "VC-4W"] },
  PLT013: { prefix: "MIX", label: "Mixed-use", order: 20, groups: ["VC-2W", "VC-4W", "VC-6W"] },
};

export const PARKING_LOT_TYPES: Array<[code: string, name: string, nameVi: string, characteristics: string]> = [
  ["PLT001", "Residential Parking", "Bãi xe khu dân cư", "Cư dân, khách"],
  ["PLT015", "Apartment / Condominium Parking", "Bãi xe chung cư", "Cư dân chung cư, khách"],
  ["PLT003", "Office Building Parking", "Bãi xe tòa nhà văn phòng", "Nhân viên, khách"],
  ["PLT002", "Commercial / Shopping Mall Parking", "Bãi xe trung tâm thương mại", "Khách mua sắm, khách vãng lai"],
  ["PLT016", "Supermarket Parking", "Bãi xe siêu thị", "Khách mua sắm, lượt ngắn"],
  ["PLT004", "Hospital / Healthcare Parking", "Bãi xe bệnh viện", "Bệnh nhân, nhân viên, khách"],
  ["PLT005", "School / University Parking", "Bãi xe trường học", "Học sinh, sinh viên, giáo viên"],
  ["PLT006", "Industrial / Factory Parking", "Bãi xe nhà máy, khu công nghiệp", "Công nhân, nhân viên, xe tải"],
  ["PLT007", "Public Parking", "Bãi xe công cộng", "Khách vãng lai"],
  ["PLT017", "Street Parking", "Bãi đỗ xe trên đường", "Đỗ ven đường, thu phí theo lượt hoặc giờ"],
  ["PLT008", "Airport Parking", "Bãi xe sân bay", "Xe ngắn hạn, dài hạn"],
  ["PLT011", "Bus Station Parking", "Bãi xe bến xe", "Xe khách, xe cá nhân"],
  ["PLT018", "Railway Station Parking", "Bãi xe nhà ga", "Hành khách, xe đưa đón"],
  ["PLT009", "Hotel / Resort Parking", "Bãi xe khách sạn, resort", "Khách lưu trú, khách vãng lai"],
  ["PLT019", "Restaurant / Entertainment Parking", "Bãi xe nhà hàng, khu vui chơi", "Khách theo giờ cao điểm tối, cuối tuần"],
  ["PLT010", "Event / Stadium Parking", "Bãi xe sự kiện, sân vận động", "Lượng xe biến động theo sự kiện"],
  ["PLT012", "Logistics / Warehouse Parking", "Bãi xe kho vận, logistics", "Xe tải, xe container"],
  ["PLT020", "Port / Seaport Parking", "Bãi xe cảng biển", "Xe container, xe tải, xe nhân viên cảng"],
  ["PLT021", "Government Building Parking", "Bãi xe cơ quan nhà nước", "Cán bộ, khách đến làm việc"],
  ["PLT013", "Mixed-use Development Parking", "Bãi xe khu phức hợp", "Nhiều nhóm khách hàng"],
];

/** Names the standard lot types were seeded with before the matrix: renamed only while they still have them. */
export const LEGACY_LOT_TYPE_NAMES: Record<string, string> = {
  PLT001: "Residential Parking", PLT002: "Commercial Parking", PLT003: "Office Parking", PLT004: "Hospital Parking",
  PLT005: "Educational Parking", PLT006: "Industrial Parking", PLT007: "Public Parking", PLT008: "Airport Parking",
  PLT009: "Hotel & Resort Parking", PLT010: "Event Parking", PLT011: "Transport Hub Parking", PLT012: "Logistics Parking",
  PLT013: "Mixed-use Parking",
};
/** Former model code prefixes, replaced while untouched. */
export const LEGACY_LOT_TYPE_PREFIXES: Record<string, string> = { PLT011: "HUB" };
/** Standard lot type no longer in the list: archived when nothing uses it. */
export const RETIRED_LOT_TYPES = ["PLT014"];

/**
 * Vehicle groups by wheel count (module "vehicle-category"): the level Parking Models, lane types and parking lot
 * types pick. Each group carries its own configuration; `capacityClass` says whether its slots count as motorbike or
 * car slots of a lot.
 */
export type VehicleGroupSeed = {
  code: string; name: string; wheels: number; capacityClass: "Xe máy" | "Ô tô"; slotUnits: number;
  plateFormat: string; maxLengthM: number; maxHeightM: number; description: string;
};
export const VEHICLE_GROUPS: VehicleGroupSeed[] = [
  { code: "VC-2W", name: "2W · Xe 2 bánh", wheels: 2, capacityClass: "Xe máy", slotUnits: 0.2, plateFormat: "Xe máy Việt Nam", maxLengthM: 2.5, maxHeightM: 1.6,
    description: "Xe đạp, xe máy, xe tay ga, xe điện; tính cả xe 3 bánh nhỏ." },
  { code: "VC-4W", name: "4W · Xe 4 bánh", wheels: 4, capacityClass: "Ô tô", slotUnits: 1, plateFormat: "Ô tô Việt Nam", maxLengthM: 5.5, maxHeightM: 2.2,
    description: "Ô tô con, SUV, MPV, bán tải, xe van, xe khách nhỏ, xe công vụ." },
  { code: "VC-6W", name: "6W · Xe 6 bánh", wheels: 6, capacityClass: "Ô tô", slotUnits: 2, plateFormat: "Ô tô Việt Nam", maxLengthM: 12, maxHeightM: 4,
    description: "Xe buýt, xe khách, xe tải nhẹ và trung, xe chuyên dụng cỡ vừa." },
  { code: "VC-10W", name: "10W · Xe 10 bánh trở lên", wheels: 10, capacityClass: "Ô tô", slotUnits: 3, plateFormat: "Ô tô Việt Nam", maxLengthM: 20, maxHeightM: 4.5,
    description: "Xe tải nặng, đầu kéo, container." },
];

/** Former vehicle categories (before wheel groups) and the group their vehicle types move to. */
export const LEGACY_VEHICLE_CATEGORIES: Record<string, string> = {
  "VC-3W": "VC-2W", "VC-PAX": "VC-4W", "VC-COM": "VC-4W", "VC-TRK": "VC-6W", "VC-SPC": "VC-4W",
};
/** Default name of VC-2W before wheel groups; renamed only while it still has this name. */
export const LEGACY_VC2W_NAME = "2 bánh";

/** Modules whose records pick vehicles: they now pick wheel groups (2W, 4W, 6W, 10W) instead of vehicle types. */
export const VEHICLE_GROUP_MODULES = ["parking-model", "lane-type", "parking-lot-type"];

/**
 * Moves an attribute object from vehicle types to wheel groups: `vehicleTypeIds` becomes `vehicleGroupIds` (the
 * groups of those types) and capacity rows by vehicle type become rows by group (slots added up). Null when there is
 * nothing to move. Pure, for unit tests.
 */
export function toVehicleGroups(attributes: Record<string, unknown>, groupOfType: Map<number, number>): Record<string, unknown> | null {
  const typeIds = Array.isArray(attributes.vehicleTypeIds) ? attributes.vehicleTypeIds.map(Number) : [];
  const rows = Array.isArray(attributes.capacityByVehicle) ? attributes.capacityByVehicle as Array<Record<string, unknown>> : [];
  const legacyRows = rows.some((row) => row && row.vehicleTypeId != null && row.vehicleGroupId == null);
  if (!("vehicleTypeIds" in attributes) && !legacyRows) return null;
  const next: Record<string, unknown> = { ...attributes };
  delete next.vehicleTypeIds;
  const current = Array.isArray(attributes.vehicleGroupIds) ? attributes.vehicleGroupIds.map(Number) : [];
  const groups = [...new Set([...current, ...typeIds.map((id) => groupOfType.get(id)).filter((id): id is number => Boolean(id))])];
  if (groups.length) next.vehicleGroupIds = groups;
  if (legacyRows) {
    const slots = new Map<number, number>();
    const kept: Array<Record<string, unknown>> = [];
    for (const row of rows) {
      if (row?.vehicleGroupId != null) { kept.push(row); continue; }
      const group = groupOfType.get(Number(row?.vehicleTypeId));
      if (group) slots.set(group, (slots.get(group) ?? 0) + (Number(row.slots) || 0));
    }
    next.capacityByVehicle = [...kept, ...[...slots].map(([vehicleGroupId, total]) => ({ vehicleGroupId, slots: total }))];
  }
  return next;
}

export const VEHICLE_TYPES: Array<[code: string, name: string, nameVi: string, group: string]> = [
  ["VT001", "Bicycle", "Xe đạp", "VC-2W"],
  ["VT002", "Electric Bicycle", "Xe đạp điện", "VC-2W"],
  ["VT003", "Motorcycle", "Xe máy", "VC-2W"],
  ["VT004", "Electric Motorcycle", "Xe máy điện", "VC-2W"],
  ["VT005", "Scooter", "Xe tay ga", "VC-2W"],
  ["VT006", "Three-Wheel Motorcycle", "Xe 3 bánh", "VC-2W"],
  ["VT007", "Sedan", "Sedan", "VC-4W"],
  ["VT008", "Hatchback", "Hatchback", "VC-4W"],
  ["VT009", "SUV", "SUV", "VC-4W"],
  ["VT010", "MPV", "MPV", "VC-4W"],
  ["VT011", "Pickup", "Xe bán tải", "VC-4W"],
  ["VT012", "Van", "Xe van", "VC-4W"],
  ["VT013", "Minibus", "Xe khách nhỏ", "VC-4W"],
  ["VT014", "Bus", "Xe buýt", "VC-6W"],
  ["VT015", "Coach", "Xe khách", "VC-6W"],
  ["VT016", "Light Truck", "Xe tải nhẹ", "VC-6W"],
  ["VT017", "Medium Truck", "Xe tải trung", "VC-6W"],
  ["VT018", "Heavy Truck", "Xe tải nặng", "VC-10W"],
  ["VT019", "Tractor Truck", "Xe đầu kéo", "VC-10W"],
  ["VT020", "Container Truck", "Xe container", "VC-10W"],
  ["VT021", "Ambulance", "Xe cứu thương", "VC-4W"],
  ["VT022", "Fire Truck", "Xe cứu hỏa", "VC-6W"],
  ["VT023", "Police Vehicle", "Xe công an", "VC-4W"],
  ["VT024", "Special Equipment Vehicle", "Xe thiết bị chuyên dụng", "VC-6W"],
];


export type LaneModeSeed = {
  code: string; name: string; description: string; entryLanes: number | null; exitLanes: number | null;
  layout: string; barrier: string; flexibleLanes: boolean; vehicleDedicated: boolean;
  /** Last part of Parking Model codes generated for lane modes outside the matrix (COM-ANPR-1BIDIR). */
  codeSuffix: string;
  /** Position in the 11 Lane Types of the Parking Model matrix: model code PREFIX-01…PREFIX-11. Null: outside the matrix. */
  matrixNo: number | null;
  /** Lane modes outside the matrix are seeded and kept "inactive" (Super Admin can reactivate them). */
  inactive?: boolean;
};

const lanes = (entry: number, exit: number, matrixNo: number, description: string): LaneModeSeed => ({
  code: "", name: `${entry} IN + ${exit} OUT`, description, entryLanes: entry, exitLanes: exit, layout: "Làn vào và làn ra riêng", barrier: "Có barie",
  flexibleLanes: false, vehicleDedicated: false, codeSuffix: `${entry}IN${exit}OUT`, matrixNo,
});

/** The 11 Lane Types of the matrix (matrixNo 1–11) and the former lane modes kept inactive for models that still use them. */
export const LANE_MODES: LaneModeSeed[] = [
  { ...lanes(1, 1, 1, "Một làn vào và một làn ra riêng biệt. Phù hợp bãi nhỏ, chung cư, văn phòng."), code: "LM001" },
  { ...lanes(2, 2, 2, "Hai làn vào và hai làn ra. Phù hợp bãi có lưu lượng xe lớn."), code: "LM002" },
  { ...lanes(2, 1, 3, "Hai làn vào và một làn ra. Phù hợp bãi đông xe vào giờ cao điểm sáng (văn phòng, trường học)."), code: "LM008" },
  { ...lanes(1, 2, 4, "Một làn vào và hai làn ra. Phù hợp bãi xe ra dồn sau sự kiện, tan ca, tan học."), code: "LM009" },
  { ...lanes(3, 3, 5, "Ba làn vào và ba làn ra. Bãi lớn, lưu lượng cao cả hai chiều."), code: "LM010" },
  { ...lanes(3, 2, 6, "Ba làn vào và hai làn ra. Bãi lớn đông xe vào giờ cao điểm."), code: "LM011" },
  { ...lanes(2, 3, 7, "Hai làn vào và ba làn ra. Bãi lớn xe ra dồn sau giờ cao điểm."), code: "LM012" },
  { ...lanes(4, 4, 8, "Bốn làn vào và bốn làn ra. Bãi rất lớn: sân bay, trung tâm thương mại, sân vận động."), code: "LM013" },
  { ...lanes(4, 2, 9, "Bốn làn vào và hai làn ra. Bãi rất lớn đông xe vào tập trung."), code: "LM014" },
  { ...lanes(2, 4, 10, "Hai làn vào và bốn làn ra. Bãi rất lớn xe ra tập trung (sự kiện, tan ca)."), code: "LM015" },
  { code: "LM006", name: "Custom Lane Configuration", description: "Số làn vào và làn ra tự khai báo khi tạo bãi (1–16 mỗi chiều).", entryLanes: null, exitLanes: null, layout: "Làn vào và làn ra riêng", barrier: "Có barie", flexibleLanes: true, vehicleDedicated: false, codeSuffix: "CUSTOM", matrixNo: 11 },
  { code: "LM003", name: "Single Bidirectional Lane", description: "Một làn sử dụng chung hai chiều vào/ra, cần kiểm soát hướng và tránh xung đột lưu thông.", entryLanes: 1, exitLanes: 1, layout: "Một làn dùng chung hai chiều", barrier: "Có barie", flexibleLanes: false, vehicleDedicated: false, codeSuffix: "1BIDIR", matrixNo: null, inactive: true },
  { code: "LM004", name: "Multi-Lane Entry / Exit", description: "Nhiều làn vào và nhiều làn ra, số lượng cấu hình linh hoạt.", entryLanes: null, exitLanes: null, layout: "Làn vào và làn ra riêng", barrier: "Có barie", flexibleLanes: true, vehicleDedicated: false, codeSuffix: "MULTI", matrixNo: null, inactive: true },
  { code: "LM005", name: "Vehicle-Type Dedicated Lanes", description: "Phân làn theo phương tiện: xe máy, ô tô, xe tải, xe buýt...", entryLanes: 2, exitLanes: 2, layout: "Phân làn theo loại xe", barrier: "Có barie", flexibleLanes: true, vehicleDedicated: true, codeSuffix: "DEDICATED", matrixNo: null, inactive: true },
  { code: "LM007", name: "Free-flow Entry / Exit", description: "Lưu thông không phụ thuộc barrier tại cổng. Có thể sử dụng ANPR hoặc phương thức ghi nhận khác.", entryLanes: 1, exitLanes: 1, layout: "Free-flow, không dừng xe", barrier: "Không barie (free-flow)", flexibleLanes: true, vehicleDedicated: false, codeSuffix: "FREEFLOW", matrixNo: null, inactive: true },
];

/** Names the standard lane modes had before the matrix: renamed only while they still have them. */
export const LEGACY_LANE_MODE_NAMES: Record<string, string> = {
  LM001: "1 Entry / 1 Exit", LM002: "2 Entry / 2 Exit", LM006: "Dedicated Entry / Exit Lanes", LM008: "2 Entry / 1 Exit", LM009: "1 Entry / 2 Exit",
};

export const DEVICE_TYPES: Array<[code: string, name: string, category: string, networked: boolean, description: string]> = [
  ["DT-ANPR", "Camera ANPR", "Camera", true, "Camera nhận diện biển số tại làn."],
  ["DT-CCTV", "Camera giám sát", "Camera", true, "Camera toàn cảnh làn, lưu ảnh và video đối chứng."],
  ["DT-BARRIER", "Barrier", "Barrier", false, "Thanh chắn mở/đóng theo lệnh của controller."],
  ["DT-CONTROLLER", "Bộ điều khiển (Controller)", "Controller", true, "Bộ I/O điều khiển barie, đọc vòng từ, nút bấm."],
  ["DT-EDGE", "Máy tính Edge", "Edge computer", true, "Máy chạy Local Core / Edge tại bãi."],
  ["DT-RFID", "Đầu đọc thẻ RFID", "Card reader", true, "Đầu đọc thẻ gửi xe tại làn."],
  ["DT-TICKET", "Máy phát / đọc vé", "QR / barcode scanner", true, "Phát vé giấy hoặc đọc mã vé khi ra."],
  ["DT-QR", "Đầu đọc QR", "QR / barcode scanner", true, "Đọc mã QR vé, thẻ điện tử, thanh toán."],
  ["DT-LED", "Bảng LED", "Display / LED", true, "Hiện biển số, phí, số chỗ trống."],
  ["DT-LOOP", "Cảm biến vòng từ", "Loop sensor", false, "Phát hiện xe dưới barie, chống đóng vào xe."],
  ["DT-GATEWAY", "Device Gateway", "Gateway", true, "Gom kết nối thiết bị tại bãi (camera, controller, đầu đọc) và chuyển sự kiện về Local Core."],
];

export const ACCESS_METHODS: Array<[code: string, name: string, methodType: string, deviceTypes: string[], validation: string, fallback: string]> = [
  ["AM-ANPR", "ANPR (nhận diện biển số)", "ANPR", ["DT-ANPR"], "Danh sách biển số", "Nhập tay biển số"],
  ["AM-RFID", "Thẻ RFID", "RFID", ["DT-RFID"], "Theo quyền gửi xe (entitlement)", "Nhân viên mở barie"],
  ["AM-TICKET", "Vé giấy / mã vạch", "BARCODE", ["DT-TICKET"], "Mã vé / QR một lần", "Phát vé giấy"],
  ["AM-QR", "Mã QR", "QR", ["DT-QR"], "Mã vé / QR một lần", "Nhân viên mở barie"],
  ["AM-MANUAL", "Nhân viên kiểm soát", "MANUAL", [], "Không kiểm tra", "Nhân viên mở barie"],
];

export const DEVICE_PROFILES: Array<[code: string, name: string, profileType: string, deviceType: string, protocol: string, port: number | null, parameters: string]> = [
  ["DP-ANPR-ONVIF", "Camera ANPR · ONVIF/RTSP", "ANPR", "DT-ANPR", "ONVIF", 80, "resolution=1920x1080\nfps=25\nconfidence_min=0.85\nstream=rtsp"],
  ["DP-CCTV-RTSP", "Camera giám sát · RTSP", "CAMERA", "DT-CCTV", "RTSP", 554, "resolution=1920x1080\nfps=15\nretention_days=30"],
  ["DP-BARRIER-IO", "Barrier · I/O qua controller", "BARRIER", "DT-BARRIER", "TCP", null, "open_pulse_ms=500\nauto_close_s=10\nloop_safety=true"],
  ["DP-CONTROLLER-TCP", "Controller · TCP/RS485", "CONTROLLER", "DT-CONTROLLER", "TCP", 4370, "relay_count=4\ninput_count=4\nheartbeat_s=30"],
  ["DP-EDGE-REST", "Máy tính Edge · HTTP/REST", "EDGE", "DT-EDGE", "HTTP/REST", 8080, "local_core=true\noffline_queue=true\nsync_interval_s=30"],
  ["DP-RFID-TCP", "Đầu đọc RFID · TCP/Wiegand", "RFID", "DT-RFID", "TCP", 6000, "frequency=UHF\nread_range_m=8\noutput=wiegand26"],
  ["DP-QR-HTTP", "Đầu đọc QR · HTTP", "QR", "DT-QR", "HTTP/REST", 80, "scan_mode=continuous\nbeep=true"],
  ["DP-TICKET-TCP", "Máy phát / đọc vé · TCP", "TICKET", "DT-TICKET", "TCP", 9100, "paper=thermal_80mm\nbarcode=code128"],
  ["DP-GATEWAY-MQTT", "Device Gateway · MQTT", "GATEWAY", "DT-GATEWAY", "MQTT", 1883, "keepalive_s=30\nqos=1"],
];

/** One device line of a template: same shape as a Parking Model's deviceRequirements rows. */
const device = (type: string, mandatory: boolean, quantityRule: string, profile: string | null = null): Record<string, SeedValue> => ({
  deviceTypeId: ref("device-type", type), mandatory, quantityRule, quantity: 1,
  scope: quantityRule.startsWith("Mỗi làn") ? "Lane" : quantityRule === "Mỗi Site" ? "Site" : "Parking Lot",
  profileId: profile ? ref("device-profile", profile) : null,
});
const LOCAL_CORE = device("DT-EDGE", true, "Mỗi bãi", "DP-EDGE-REST");
const GATEWAY = (mandatory: boolean) => device("DT-GATEWAY", mandatory, "Mỗi bãi", "DP-GATEWAY-MQTT");
const BARRIER_SET = [
  device("DT-BARRIER", true, "Mỗi làn", "DP-BARRIER-IO"),
  device("DT-CONTROLLER", true, "Mỗi làn", "DP-CONTROLLER-TCP"),
  device("DT-LOOP", true, "Mỗi làn"),
];
const OVERVIEW = (mandatory: boolean) => device("DT-CCTV", mandatory, "Mỗi làn", "DP-CCTV-RTSP");
const EXIT_LED = device("DT-LED", false, "Mỗi làn ra");

export type OperationModelSeed = {
  code: string; name: string; shortCode: string; description: string; suitableFor: string; accessMethods: string[];
  accessControlMode: string; barrierRequirement: string; accessValidation: string; feeModel: string; paymentFlow: string;
  entryFlow: string; exitFlow: string; exceptionFlow: string; deviceTemplate: Array<Record<string, SeedValue>>; protocols: string[];
};

/**
 * Parking Operation Models (module "operation-model"): how vehicles are checked at the lanes. Each carries the access
 * methods, the entry / exit / exception workflow and a device template; a Parking Model is generated from
 * Parking Lot Type + Lane Type (lane mode) + Operation Model.
 */
export const OPERATION_MODELS: OperationModelSeed[] = [
  {
    code: "OM-MANUAL", name: "Manual · Nhân viên kiểm soát", shortCode: "MANUAL", suitableFor: "Bãi nhỏ, chung cư, lưu lượng thấp, có bảo vệ trực.",
    description: "Nhân viên ghi nhận xe và mở barie bằng tay trên màn hình Local Operator.",
    accessMethods: ["AM-MANUAL"], accessControlMode: "Thủ công", barrierRequirement: "Bắt buộc mỗi làn", accessValidation: "Không kiểm tra",
    feeModel: "Theo lượt", paymentFlow: "Trả khi ra",
    entryFlow: "Nhân viên nhập hoặc chụp biển số trên màn hình làn vào, tạo phiên gửi xe, bấm mở barie.",
    exitFlow: "Nhân viên tìm phiên theo biển số, thu phí, đóng phiên, bấm mở barie.",
    exceptionFlow: "Không tìm thấy phiên: lập phiên thủ công có ghi chú. Mất kết nối: Local Core lưu và đồng bộ sau.",
    deviceTemplate: [device("DT-BARRIER", true, "Mỗi làn", "DP-BARRIER-IO"), device("DT-CONTROLLER", false, "Mỗi làn", "DP-CONTROLLER-TCP"), OVERVIEW(false), LOCAL_CORE],
    protocols: ["TCP", "RTSP", "HTTP/REST"],
  },
  {
    code: "OM-TICKET", name: "Ticket / Barcode · Vé giấy", shortCode: "TICKET", suitableFor: "Trung tâm thương mại, bệnh viện, khách vãng lai đông.",
    description: "Máy phát vé có mã vạch ở làn vào, đầu đọc vé ở làn ra; tính phí theo thời gian trên vé.",
    accessMethods: ["AM-TICKET"], accessControlMode: "Tự động hoàn toàn", barrierRequirement: "Bắt buộc mỗi làn", accessValidation: "Mã vé / QR một lần",
    feeModel: "Theo giờ", paymentFlow: "Trả khi ra",
    entryFlow: "Xe vào vòng từ, máy phát vé in vé có mã vạch, tạo phiên gửi xe theo mã vé, controller mở barie.",
    exitFlow: "Đầu đọc quét vé, tính phí theo thời gian gửi, thu tiền mặt hoặc QR, controller mở barie, vé bị vô hiệu.",
    exceptionFlow: "Mất vé: lập hồ sơ mất vé và thu phí theo quy định. Vé không đọc được: nhân viên nhập mã vé.",
    deviceTemplate: [device("DT-TICKET", true, "Mỗi làn vào", "DP-TICKET-TCP"), device("DT-TICKET", true, "Mỗi làn ra", "DP-TICKET-TCP"), ...BARRIER_SET, OVERVIEW(false), EXIT_LED, LOCAL_CORE, GATEWAY(false)],
    protocols: ["TCP", "RTSP", "HTTP/REST"],
  },
  {
    code: "OM-RFID", name: "RFID · Thẻ từ", shortCode: "RFID", suitableFor: "Chung cư, văn phòng, nhà máy: khách quen có thẻ.",
    description: "Đầu đọc thẻ RFID ở mỗi làn; xe có thẻ hợp lệ được mở barie tự động.",
    accessMethods: ["AM-RFID"], accessControlMode: "Tự động hoàn toàn", barrierRequirement: "Bắt buộc mỗi làn", accessValidation: "Theo quyền gửi xe (entitlement)",
    feeModel: "Vé tháng", paymentFlow: "Trả sau theo tháng",
    entryFlow: "Đầu đọc đọc thẻ khi xe vào vòng từ, kiểm tra thẻ còn hạn và đúng bãi, tạo phiên gửi xe, controller mở barie.",
    exitFlow: "Đầu đọc đọc thẻ, khớp phiên đang gửi, đóng phiên (thẻ tháng không thu phí), controller mở barie.",
    exceptionFlow: "Thẻ hết hạn hoặc bị khóa: chặn và gọi nhân viên. Quên thẻ: nhân viên tra biển số và mở tay có ghi chú.",
    deviceTemplate: [device("DT-RFID", true, "Mỗi làn", "DP-RFID-TCP"), ...BARRIER_SET, OVERVIEW(false), LOCAL_CORE, GATEWAY(false)],
    protocols: ["TCP", "Wiegand", "RTSP", "HTTP/REST"],
  },
  {
    code: "OM-ANPR", name: "ANPR · Nhận diện biển số", shortCode: "ANPR", suitableFor: "Bãi ô tô cần vào ra nhanh, không phát vé giấy.",
    description: "Camera ANPR đọc biển số ở mỗi làn; xe hợp lệ được mở barie tự động.",
    accessMethods: ["AM-ANPR"], accessControlMode: "Tự động hoàn toàn", barrierRequirement: "Bắt buộc mỗi làn", accessValidation: "Danh sách biển số",
    feeModel: "Theo giờ", paymentFlow: "Trả khi ra",
    entryFlow: "Camera ANPR đọc biển số khi xe vào vòng từ, kiểm tra danh sách cấm và quyền gửi xe, tạo phiên gửi xe, controller mở barie. Biển số độ tin cậy thấp chờ nhân viên xác nhận.",
    exitFlow: "Camera ANPR đọc biển số, khớp phiên đang gửi, tính phí, thu tiền mặt hoặc QR, controller mở barie.",
    exceptionFlow: "Không đọc được biển: nhân viên nhập tay. Biển không khớp phiên: chặn và gọi nhân viên. Mất kết nối: Local Core xử lý và đồng bộ sau.",
    deviceTemplate: [device("DT-ANPR", true, "Mỗi làn", "DP-ANPR-ONVIF"), ...BARRIER_SET, OVERVIEW(false), EXIT_LED, LOCAL_CORE, GATEWAY(false)],
    protocols: ["ONVIF", "RTSP", "TCP", "HTTP/REST"],
  },
  {
    code: "OM-HYBRID", name: "ANPR + RFID Hybrid", shortCode: "HYBRID", suitableFor: "Chung cư, văn phòng, nhà máy cần đối chiếu thẻ và biển số.",
    description: "Mỗi làn có camera ANPR và đầu đọc RFID; xe hợp lệ khi thẻ và biển số khớp nhau.",
    accessMethods: ["AM-ANPR", "AM-RFID"], accessControlMode: "Tự động hoàn toàn", barrierRequirement: "Bắt buộc mỗi làn", accessValidation: "Thẻ + biển số",
    feeModel: "Hỗn hợp", paymentFlow: "Trả khi ra",
    entryFlow: "Đầu đọc đọc thẻ và camera đọc biển số, đối chiếu thẻ với biển đã đăng ký, tạo phiên gửi xe, controller mở barie. Khách vãng lai không thẻ đi theo biển số.",
    exitFlow: "Đọc thẻ và biển số, khớp phiên đang gửi, thẻ tháng không thu phí, khách vãng lai trả phí, controller mở barie.",
    exceptionFlow: "Thẻ và biển không khớp: chặn và gọi nhân viên. Không đọc được biển: nhân viên nhập tay. Mất thẻ: lập hồ sơ mất thẻ.",
    deviceTemplate: [device("DT-ANPR", true, "Mỗi làn", "DP-ANPR-ONVIF"), device("DT-RFID", true, "Mỗi làn", "DP-RFID-TCP"), ...BARRIER_SET, OVERVIEW(false), EXIT_LED, LOCAL_CORE, GATEWAY(true)],
    protocols: ["ONVIF", "RTSP", "TCP", "Wiegand", "HTTP/REST", "MQTT"],
  },
  {
    code: "OM-QR", name: "QR · Mã QR", shortCode: "QR", suitableFor: "Bãi thương mại, bệnh viện dùng vé điện tử hoặc đặt chỗ trước.",
    description: "Đầu đọc QR ở mỗi làn; khách quét mã QR (vé điện tử, đặt chỗ, thanh toán) để vào ra.",
    accessMethods: ["AM-QR"], accessControlMode: "Tự động hoàn toàn", barrierRequirement: "Bắt buộc mỗi làn", accessValidation: "Mã vé / QR một lần",
    feeModel: "Theo giờ", paymentFlow: "Trả khi ra",
    entryFlow: "Khách quét mã QR ở làn vào, kiểm tra mã còn hiệu lực, tạo phiên gửi xe, controller mở barie.",
    exitFlow: "Khách quét lại mã QR, tính phí, thanh toán QR, controller mở barie.",
    exceptionFlow: "Mã hết hạn hoặc đã dùng: chặn và gọi nhân viên. Khách không có mã: nhân viên cấp mã tạm.",
    deviceTemplate: [device("DT-QR", true, "Mỗi làn", "DP-QR-HTTP"), ...BARRIER_SET, OVERVIEW(false), EXIT_LED, LOCAL_CORE, GATEWAY(false)],
    protocols: ["HTTP/REST", "TCP", "RTSP"],
  },
  {
    code: "OM-FREEFLOW", name: "Free-flow · Không dừng xe", shortCode: "FREEFLOW", suitableFor: "Bãi công cộng, sự kiện, lối vào cần lưu thông liên tục.",
    description: "Không có barie: camera ANPR ghi nhận biển số khi xe đi qua; thu phí sau hoặc qua tài khoản.",
    accessMethods: ["AM-ANPR"], accessControlMode: "Free-flow (không barie)", barrierRequirement: "Không dùng barie (free-flow)", accessValidation: "Danh sách biển số",
    feeModel: "Theo giờ", paymentFlow: "Trả sau theo tháng",
    entryFlow: "Camera ANPR đọc biển số khi xe đi qua, tạo phiên gửi xe, không dừng xe.",
    exitFlow: "Camera ANPR đọc biển số, đóng phiên, tính phí và ghi nợ vào tài khoản hoặc gửi yêu cầu thanh toán.",
    exceptionFlow: "Không đọc được biển: lưu ảnh để nhân viên xử lý sau. Không thanh toán: đưa biển số vào danh sách cần thu.",
    deviceTemplate: [device("DT-ANPR", true, "Mỗi làn", "DP-ANPR-ONVIF"), OVERVIEW(true), device("DT-LED", false, "Mỗi làn"), LOCAL_CORE, GATEWAY(true)],
    protocols: ["ONVIF", "RTSP", "HTTP/REST", "MQTT"],
  },
  {
    code: "OM-MULTI", name: "Multi-Mode · Đa phương thức", shortCode: "MULTI", suitableFor: "Khu phức hợp, bãi lớn có cả khách quen, khách vãng lai và vé điện tử.",
    description: "Mỗi làn nhận ANPR, RFID và QR; làn vào có thêm máy phát vé cho khách không có phương thức nào.",
    accessMethods: ["AM-ANPR", "AM-RFID", "AM-QR", "AM-TICKET"], accessControlMode: "Tự động hoàn toàn", barrierRequirement: "Bắt buộc mỗi làn", accessValidation: "Theo quyền gửi xe (entitlement)",
    feeModel: "Hỗn hợp", paymentFlow: "Trả khi ra",
    entryFlow: "Xe được nhận diện bằng biển số, thẻ hoặc mã QR; khách không có thì lấy vé giấy. Tạo phiên gửi xe theo phương thức nhận diện được, controller mở barie.",
    exitFlow: "Khớp phiên theo biển số, thẻ, QR hoặc vé; tính phí theo loại khách, thu tiền mặt hoặc QR, controller mở barie.",
    exceptionFlow: "Các phương thức cho kết quả khác nhau: chặn và gọi nhân viên. Mất vé hoặc thẻ: lập hồ sơ. Mất kết nối: Local Core xử lý và đồng bộ sau.",
    deviceTemplate: [device("DT-ANPR", true, "Mỗi làn", "DP-ANPR-ONVIF"), device("DT-RFID", true, "Mỗi làn", "DP-RFID-TCP"), device("DT-QR", true, "Mỗi làn", "DP-QR-HTTP"),
      device("DT-TICKET", false, "Mỗi làn vào", "DP-TICKET-TCP"), ...BARRIER_SET, OVERVIEW(true), EXIT_LED, LOCAL_CORE, GATEWAY(true)],
    protocols: ["ONVIF", "RTSP", "TCP", "Wiegand", "HTTP/REST", "MQTT"],
  },
];

/**
 * Devices of a matrix Parking Model before an operation method (ANPR, RFID, QR, Ticket…) is configured in it: the
 * lane structure itself. Barrier, controller and loop per lane, overview camera optional, Local Core per lot, Device
 * Gateway optional. Choosing an operation model in the Parking Model adds its own devices.
 */
export const BASE_DEVICE_TEMPLATE: Array<Record<string, SeedValue>> = [...BARRIER_SET, OVERVIEW(false), LOCAL_CORE, GATEWAY(false)];

/** Lane modes of the matrix, by matrix number (1–11). */
export const MATRIX_LANE_MODES = LANE_MODES.filter((mode) => mode.matrixNo !== null).sort((a, b) => a.matrixNo! - b.matrixNo!);

export const SMART_PARKING_ANPR_CODE = "SMART-ANPR";

/** The worked example of the deployment workflow: an ANPR lot with one entry and one exit lane. */
export const SAMPLE_PARKING_MODELS: SeedRecord[] = [{
  module: "parking-model", code: SMART_PARKING_ANPR_CODE, name: "Smart Parking ANPR", status: "published",
  attributes: {
    description: "Bãi xe thông minh nhận diện biển số: 1 làn vào, 1 làn ra, barie tự động, máy tính Edge tại bãi.",
    summary: "Bãi ô tô và xe máy cỡ vừa cần vào/ra không dừng lâu, không phát vé giấy.",
    parkingLotTypeId: ref("parking-lot-type", "PLT002"),
    vehicleGroupIds: [ref("vehicle-category", "VC-2W"), ref("vehicle-category", "VC-4W")],
    laneModeId: ref("lane-mode", "LM001"),
    entryFlow: "Camera ANPR đọc biển số khi xe vào vòng từ, kiểm tra quyền gửi xe và danh sách cấm, controller mở barie, tạo phiên gửi xe. Biển số độ tin cậy thấp chờ nhân viên xác nhận.",
    exitFlow: "Camera ANPR đọc biển số, khớp phiên đang gửi, tính phí theo biểu phí, thu tiền mặt hoặc QR, controller mở barie.",
    exceptionFlow: "Không đọc được biển: nhân viên nhập tay. Biển không khớp phiên: chặn và gọi nhân viên. Mất kết nối: Edge xử lý và đồng bộ sau.",
    feeModel: "Theo giờ", paymentFlow: "Trả khi ra", offlineMode: "Local Core xếp hàng rồi đồng bộ",
    capacity: 200,
    capacityByVehicle: [{ vehicleGroupId: ref("vehicle-category", "VC-4W"), slots: 120 }, { vehicleGroupId: ref("vehicle-category", "VC-2W"), slots: 80 }],
    entryLanes: 1, exitLanes: 1, laneDirection: "Làn vào và làn ra riêng",
    accessControlMode: "Tự động hoàn toàn",
    accessMethodIds: [ref("access-method", "AM-ANPR"), ref("access-method", "AM-QR")],
    barrierRequirement: "Bắt buộc mỗi làn",
    accessValidation: "Danh sách biển số",
    validationNote: "Vào: biển số đọc được và không nằm trong danh sách cấm. Ra: biển số khớp phiên đang gửi và đã thanh toán.",
    deploymentMode: "SINGLE_LOCAL · Một máy tại bãi",
    deviceRequirements: [
      { deviceTypeId: ref("device-type", "DT-ANPR"), mandatory: true, quantityRule: "Mỗi làn", quantity: 1, scope: "Lane", profileId: ref("device-profile", "DP-ANPR-ONVIF") },
      { deviceTypeId: ref("device-type", "DT-BARRIER"), mandatory: true, quantityRule: "Mỗi làn", quantity: 1, scope: "Lane", profileId: ref("device-profile", "DP-BARRIER-IO") },
      { deviceTypeId: ref("device-type", "DT-CONTROLLER"), mandatory: true, quantityRule: "Mỗi làn", quantity: 1, scope: "Lane", profileId: ref("device-profile", "DP-CONTROLLER-TCP") },
      { deviceTypeId: ref("device-type", "DT-EDGE"), mandatory: true, quantityRule: "Mỗi bãi", quantity: 1, scope: "Parking Lot", profileId: ref("device-profile", "DP-EDGE-REST") },
      { deviceTypeId: ref("device-type", "DT-CCTV"), mandatory: false, quantityRule: "Mỗi làn", quantity: 1, scope: "Lane", profileId: ref("device-profile", "DP-CCTV-RTSP") },
      { deviceTypeId: ref("device-type", "DT-LED"), mandatory: false, quantityRule: "Mỗi làn ra", quantity: 1, scope: "Lane", profileId: null },
    ],
    compatibilityProtocols: ["ONVIF", "RTSP", "TCP", "HTTP/REST"],
    compatibilityNote: "Camera ANPR trả biển số qua ONVIF event hoặc HTTP; controller nhận lệnh mở barie qua TCP; Edge chạy Local Core.",
    releaseNote: "Mẫu chuẩn của quy trình triển khai Site và Parking Lot.",
  },
}];

/** Every standard record in dependency order (records a later one refers to come first). */
export function standardMasterRecords(): SeedRecord[] {
  return [
    ...VEHICLE_GROUPS.map(({ code, name, ...attributes }) => ({ module: "vehicle-category", code, name, attributes })),
    ...VEHICLE_TYPES.map(([code, name, nameVi, group]) => {
      const groupSeed = VEHICLE_GROUPS.find((item) => item.code === group)!;
      return {
        module: "vehicle-type", code, name, attributes: {
          nameVi, categoryId: ref("vehicle-category", group), plateRequired: !["VT001", "VT002"].includes(code),
          plateFormat: ["VT001", "VT002"].includes(code) ? "Không có biển" : groupSeed.plateFormat,
          slotUnits: code === "VT006" ? 0.5 : groupSeed.slotUnits,
        },
      };
    }),
    ...PARKING_LOT_TYPES.map(([code, name, nameVi, characteristics]) => ({
      module: "parking-lot-type", code, name, attributes: {
        nameVi, characteristics, requiresLanes: true, modelPrefix: LOT_TYPE_MODEL_DEFAULTS[code].prefix, modelLabel: LOT_TYPE_MODEL_DEFAULTS[code].label,
        sortOrder: LOT_TYPE_MODEL_DEFAULTS[code].order, catalogSeed: 3,
        vehicleGroupIds: LOT_TYPE_MODEL_DEFAULTS[code].groups.map((group) => ref("vehicle-category", group)),
      },
    })),
    ...DEVICE_TYPES.map(([code, name, category, networked, description]) => ({ module: "device-type", code, name, attributes: { category, networked, description } })),
    ...ACCESS_METHODS.map(([code, name, methodType, deviceTypes, validation, fallback]) => ({
      module: "access-method", code, name, attributes: { methodType, deviceTypeIds: deviceTypes.map((type) => ref("device-type", type)), validation, fallback },
    })),
    ...LANE_MODES.map((mode) => ({
      module: "lane-mode", code: mode.code, name: mode.name, status: mode.inactive ? "inactive" : "active", attributes: {
        description: mode.description, entryLanes: mode.entryLanes, exitLanes: mode.exitLanes, layout: mode.layout, barrier: mode.barrier,
        flexibleLanes: mode.flexibleLanes, vehicleDedicated: mode.vehicleDedicated, codeSuffix: mode.codeSuffix, catalogSeed: 3,
        ...(mode.matrixNo !== null ? { matrixNo: mode.matrixNo } : {}),
        automation: mode.code === "LM007" ? "Tự động hoàn toàn" : "Bán tự động (nhân viên xác nhận)", attended: mode.code !== "LM007",
      },
    })),
    ...DEVICE_PROFILES.map(([code, name, profileType, deviceType, protocol, port, parameters]) => ({
      module: "device-profile", code, name, attributes: { profileType, deviceTypeId: ref("device-type", deviceType), protocol, port, parameters },
    })),
    ...OPERATION_MODELS.map((model) => ({
      module: "operation-model", code: model.code, name: model.name, attributes: {
        shortCode: model.shortCode, description: model.description, suitableFor: model.suitableFor,
        accessMethodIds: model.accessMethods.map((code) => ref("access-method", code)), accessControlMode: model.accessControlMode,
        barrierRequirement: model.barrierRequirement, accessValidation: model.accessValidation, feeModel: model.feeModel, paymentFlow: model.paymentFlow,
        entryFlow: model.entryFlow, exitFlow: model.exitFlow, exceptionFlow: model.exceptionFlow, deviceTemplate: model.deviceTemplate,
        compatibilityProtocols: model.protocols,
      },
    })),
    ...SAMPLE_PARKING_MODELS,
  ];
}
