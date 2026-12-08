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

export const PARKING_LOT_TYPES: Array<[code: string, name: string, nameVi: string, characteristics: string]> = [
  ["PLT001", "Residential Parking", "Bãi xe chung cư, khu dân cư", "Cư dân, khách"],
  ["PLT002", "Commercial Parking", "Bãi xe thương mại", "Trung tâm thương mại, siêu thị"],
  ["PLT003", "Office Parking", "Bãi xe văn phòng", "Nhân viên, khách"],
  ["PLT004", "Hospital Parking", "Bãi xe bệnh viện", "Bệnh nhân, nhân viên, khách"],
  ["PLT005", "Educational Parking", "Bãi xe trường học", "Học sinh, sinh viên, giáo viên"],
  ["PLT006", "Industrial Parking", "Bãi xe nhà máy, KCN", "Công nhân, nhân viên, xe tải"],
  ["PLT007", "Public Parking", "Bãi xe công cộng", "Khách vãng lai"],
  ["PLT008", "Airport Parking", "Bãi xe sân bay", "Xe ngắn hạn, dài hạn"],
  ["PLT009", "Hotel & Resort Parking", "Bãi xe khách sạn, resort", "Khách lưu trú, khách vãng lai"],
  ["PLT010", "Event Parking", "Bãi xe sự kiện", "Lượng xe biến động theo sự kiện"],
  ["PLT011", "Transport Hub Parking", "Bãi xe bến xe, nhà ga", "Xe khách, xe cá nhân"],
  ["PLT012", "Logistics Parking", "Bãi xe logistics, kho vận", "Xe tải, xe container"],
  ["PLT013", "Mixed-use Parking", "Bãi xe đa mục đích", "Nhiều nhóm khách hàng"],
  ["PLT014", "Other Parking", "Bãi xe khác", "Tự khai báo"],
];

export const VEHICLE_CATEGORIES: Array<[code: string, name: string]> = [
  ["VC-2W", "2 bánh"], ["VC-3W", "3 bánh"], ["VC-PAX", "Xe chở người"], ["VC-COM", "Xe thương mại"], ["VC-TRK", "Xe tải"], ["VC-SPC", "Chuyên dụng"],
];

const CATEGORY_CODE: Record<string, string> = {
  "2 bánh": "VC-2W", "3 bánh": "VC-3W", "Xe chở người": "VC-PAX", "Xe thương mại": "VC-COM", "Xe tải": "VC-TRK", "Chuyên dụng": "VC-SPC",
};

export const VEHICLE_TYPES: Array<[code: string, name: string, nameVi: string, category: string]> = [
  ["VT001", "Bicycle", "Xe đạp", "2 bánh"],
  ["VT002", "Electric Bicycle", "Xe đạp điện", "2 bánh"],
  ["VT003", "Motorcycle", "Xe máy", "2 bánh"],
  ["VT004", "Electric Motorcycle", "Xe máy điện", "2 bánh"],
  ["VT005", "Scooter", "Xe tay ga", "2 bánh"],
  ["VT006", "Three-Wheel Motorcycle", "Xe 3 bánh", "3 bánh"],
  ["VT007", "Sedan", "Sedan", "Xe chở người"],
  ["VT008", "Hatchback", "Hatchback", "Xe chở người"],
  ["VT009", "SUV", "SUV", "Xe chở người"],
  ["VT010", "MPV", "MPV", "Xe chở người"],
  ["VT011", "Pickup", "Xe bán tải", "Xe thương mại"],
  ["VT012", "Van", "Xe van", "Xe thương mại"],
  ["VT013", "Minibus", "Xe khách nhỏ", "Xe thương mại"],
  ["VT014", "Bus", "Xe buýt", "Xe thương mại"],
  ["VT015", "Coach", "Xe khách", "Xe thương mại"],
  ["VT016", "Light Truck", "Xe tải nhẹ", "Xe tải"],
  ["VT017", "Medium Truck", "Xe tải trung", "Xe tải"],
  ["VT018", "Heavy Truck", "Xe tải nặng", "Xe tải"],
  ["VT019", "Tractor Truck", "Xe đầu kéo", "Xe tải"],
  ["VT020", "Container Truck", "Xe container", "Xe tải"],
  ["VT021", "Ambulance", "Xe cứu thương", "Chuyên dụng"],
  ["VT022", "Fire Truck", "Xe cứu hỏa", "Chuyên dụng"],
  ["VT023", "Police Vehicle", "Xe công an", "Chuyên dụng"],
  ["VT024", "Special Equipment Vehicle", "Xe thiết bị chuyên dụng", "Chuyên dụng"],
];

/** Slot units by category: two-wheelers share a car slot, trucks and buses take more. */
const SLOT_UNITS: Record<string, number> = { "2 bánh": 0.2, "3 bánh": 0.5, "Xe chở người": 1, "Xe thương mại": 1.5, "Xe tải": 2, "Chuyên dụng": 1.5 };

export type LaneModeSeed = {
  code: string; name: string; description: string; entryLanes: number | null; exitLanes: number | null;
  layout: string; barrier: string; flexibleLanes: boolean; vehicleDedicated: boolean;
};

export const LANE_MODES: LaneModeSeed[] = [
  { code: "LM001", name: "1 Entry / 1 Exit", description: "Một làn vào và một làn ra riêng biệt. Phù hợp bãi nhỏ, chung cư, văn phòng.", entryLanes: 1, exitLanes: 1, layout: "Làn vào và làn ra riêng", barrier: "Có barie", flexibleLanes: false, vehicleDedicated: false },
  { code: "LM002", name: "2 Entry / 2 Exit", description: "Hai làn vào và hai làn ra. Phù hợp bãi có lưu lượng xe lớn.", entryLanes: 2, exitLanes: 2, layout: "Làn vào và làn ra riêng", barrier: "Có barie", flexibleLanes: false, vehicleDedicated: false },
  { code: "LM003", name: "Single Bidirectional Lane", description: "Một làn sử dụng chung hai chiều vào/ra, cần kiểm soát hướng và tránh xung đột lưu thông.", entryLanes: 1, exitLanes: 1, layout: "Một làn dùng chung hai chiều", barrier: "Có barie", flexibleLanes: false, vehicleDedicated: false },
  { code: "LM004", name: "Multi-Lane Entry / Exit", description: "Nhiều làn vào và nhiều làn ra, số lượng cấu hình linh hoạt.", entryLanes: null, exitLanes: null, layout: "Làn vào và làn ra riêng", barrier: "Có barie", flexibleLanes: true, vehicleDedicated: false },
  { code: "LM005", name: "Vehicle-Type Dedicated Lanes", description: "Phân làn theo phương tiện: xe máy, ô tô, xe tải, xe buýt...", entryLanes: 2, exitLanes: 2, layout: "Phân làn theo loại xe", barrier: "Có barie", flexibleLanes: true, vehicleDedicated: true },
  { code: "LM006", name: "Dedicated Entry / Exit Lanes", description: "Mỗi làn có chức năng riêng, có thể bố trí nhiều làn vào và ra theo quy mô.", entryLanes: null, exitLanes: null, layout: "Làn vào và làn ra riêng", barrier: "Có barie", flexibleLanes: true, vehicleDedicated: false },
  { code: "LM007", name: "Free-flow Entry / Exit", description: "Lưu thông không phụ thuộc barrier tại cổng. Có thể sử dụng ANPR hoặc phương thức ghi nhận khác.", entryLanes: 1, exitLanes: 1, layout: "Free-flow, không dừng xe", barrier: "Không barie (free-flow)", flexibleLanes: true, vehicleDedicated: false },
];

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
];

export const SMART_PARKING_ANPR_CODE = "SMART-ANPR";

/** The worked example of the deployment workflow: an ANPR lot with one entry and one exit lane. */
export const SAMPLE_PARKING_MODELS: SeedRecord[] = [{
  module: "parking-model", code: SMART_PARKING_ANPR_CODE, name: "Smart Parking ANPR", status: "published",
  attributes: {
    description: "Bãi xe thông minh nhận diện biển số: 1 làn vào, 1 làn ra, barie tự động, máy tính Edge tại bãi.",
    summary: "Bãi ô tô và xe máy cỡ vừa cần vào/ra không dừng lâu, không phát vé giấy.",
    parkingLotTypeId: ref("parking-lot-type", "PLT002"),
    vehicleTypeIds: ["VT003", "VT005", "VT007", "VT008", "VT009", "VT010"].map((code) => ref("vehicle-type", code)),
    laneModeId: ref("lane-mode", "LM001"),
    entryFlow: "Camera ANPR đọc biển số khi xe vào vòng từ, kiểm tra quyền gửi xe và danh sách cấm, controller mở barie, tạo phiên gửi xe. Biển số độ tin cậy thấp chờ nhân viên xác nhận.",
    exitFlow: "Camera ANPR đọc biển số, khớp phiên đang gửi, tính phí theo biểu phí, thu tiền mặt hoặc QR, controller mở barie.",
    exceptionFlow: "Không đọc được biển: nhân viên nhập tay. Biển không khớp phiên: chặn và gọi nhân viên. Mất kết nối: Edge xử lý và đồng bộ sau.",
    feeModel: "Theo giờ", paymentFlow: "Trả khi ra", offlineMode: "Local Core xếp hàng rồi đồng bộ",
    capacity: 200,
    capacityByVehicle: [{ vehicleTypeId: ref("vehicle-type", "VT007"), slots: 120 }, { vehicleTypeId: ref("vehicle-type", "VT003"), slots: 400 }],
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
    ...VEHICLE_CATEGORIES.map(([code, name]) => ({ module: "vehicle-category", code, name, attributes: { description: `Nhóm phương tiện ${name}.` } })),
    ...VEHICLE_TYPES.map(([code, name, nameVi, category]) => ({
      module: "vehicle-type", code, name, attributes: {
        nameVi, categoryId: ref("vehicle-category", CATEGORY_CODE[category]), plateRequired: !["VT001", "VT002"].includes(code),
        plateFormat: ["2 bánh", "3 bánh"].includes(category) ? (["VT001", "VT002"].includes(code) ? "Không có biển" : "Xe máy Việt Nam") : "Ô tô Việt Nam",
        slotUnits: SLOT_UNITS[category],
      },
    })),
    ...PARKING_LOT_TYPES.map(([code, name, nameVi, characteristics]) => ({
      module: "parking-lot-type", code, name, attributes: { nameVi, characteristics, requiresLanes: true },
    })),
    ...DEVICE_TYPES.map(([code, name, category, networked, description]) => ({ module: "device-type", code, name, attributes: { category, networked, description } })),
    ...ACCESS_METHODS.map(([code, name, methodType, deviceTypes, validation, fallback]) => ({
      module: "access-method", code, name, attributes: { methodType, deviceTypeIds: deviceTypes.map((type) => ref("device-type", type)), validation, fallback },
    })),
    ...LANE_MODES.map((mode) => ({
      module: "lane-mode", code: mode.code, name: mode.name, attributes: {
        description: mode.description, entryLanes: mode.entryLanes, exitLanes: mode.exitLanes, layout: mode.layout, barrier: mode.barrier,
        flexibleLanes: mode.flexibleLanes, vehicleDedicated: mode.vehicleDedicated,
        automation: mode.code === "LM007" ? "Tự động hoàn toàn" : "Bán tự động (nhân viên xác nhận)", attended: mode.code !== "LM007",
      },
    })),
    ...DEVICE_PROFILES.map(([code, name, profileType, deviceType, protocol, port, parameters]) => ({
      module: "device-profile", code, name, attributes: { profileType, deviceTypeId: ref("device-type", deviceType), protocol, port, parameters },
    })),
    ...SAMPLE_PARKING_MODELS,
  ];
}
