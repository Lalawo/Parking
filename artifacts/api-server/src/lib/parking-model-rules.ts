/**
 * Built-in parking models (MODE) and the lane rule, without database access so they can be unit tested.
 * lib/parking-models.ts seeds them as master data and reads Super Admin's published versions.
 */
export type ParkingModelCode = "MODE_1" | "MODE_2" | "MODE_3" | "MODE_4" | "CUSTOM";

type BuiltInModel = {
  value: ParkingModelCode; label: string; description: string; entryLaneCount: number | null; exitLaneCount: number | null;
  deploymentMode: string; summary: string; connectionSummary: string; softwarePlacement: string; importantNote: string;
};

export const BUILT_IN_PARKING_MODELS: readonly BuiltInModel[] = [
  {
    value: "MODE_1", label: "Mode 1 · Bãi nhỏ", description: "1 làn vào · 1 làn ra. Bãi độc lập, một chốt.", entryLaneCount: 1, exitLaneCount: 1,
    deploymentMode: "SINGLE_LOCAL",
    summary: "Phù hợp bãi nhỏ, một máy Local Core điều khiển vận hành và đồng bộ khi có mạng.",
    connectionSummary: "Local Core tại trạm · LAN/HTTP hoặc ONVIF",
    softwarePlacement: "Một máy Windows tại bãi chạy Local Core và Device Gateway. Local Operator mở bằng trình duyệt; ANPR dùng engine trong camera hoặc dịch vụ riêng.",
    importantNote: "Cần có camera ANPR, camera giám sát và barrier cho mỗi làn. Chỉ dùng giao thức mà thiết bị thật hỗ trợ.",
  },
  {
    value: "MODE_2", label: "Mode 2 · Bãi vừa", description: "2 làn vào · 2 làn ra. Tách làn ô tô và xe máy.", entryLaneCount: 2, exitLaneCount: 2,
    deploymentMode: "SITE_CORE_EDGE",
    summary: "Site Core tập trung phiên xe, giá và thanh toán; các Edge xử lý camera, barrier theo nhóm làn.",
    connectionSummary: "Site Core + Edge · LAN/HTTP, ONVIF, TCP",
    softwarePlacement: "Một Site Core trong LAN và các Edge Gateway theo cụm làn. Mỗi Edge giữ sự kiện thiết bị cục bộ nếu đường truyền về Core bị gián đoạn.",
    importantNote: "Đặt địa chỉ và mã làn duy nhất cho từng thiết bị; kiểm tra kết nối Edge về Site Core trước nghiệm thu.",
  },
  {
    value: "MODE_3", label: "Mode 3 · Bãi lớn", description: "3 làn vào · 3 làn ra. Trung tâm thương mại, bệnh viện.", entryLaneCount: 3, exitLaneCount: 3,
    deploymentMode: "HIGH_AVAILABILITY",
    summary: "Dành cho bãi cần giảm thời gian gián đoạn, có nút dự phòng và quy trình chuyển quyền rõ ràng.",
    connectionSummary: "Core chính/dự phòng · LAN/HTTP, ONVIF, TCP",
    softwarePlacement: "Hai máy Core chính/dự phòng, có kiểm soát quyền sở hữu thiết bị và chống xử lý sự kiện/lệnh trùng. Gateway vẫn đặt trong LAN bãi.",
    importantNote: "Mẫu chỉ điền cấu hình bãi; không tự bật failover. Phải cấu hình ownership và kiểm thử chuyển đổi riêng.",
  },
  {
    value: "MODE_4", label: "Mode 4 · Bãi rất lớn", description: "4 làn vào · 4 làn ra. Sân bay, bến xe, khu phức hợp.", entryLaneCount: 4, exitLaneCount: 4,
    deploymentMode: "MULTI_SITE",
    summary: "Dành cho mạng lưới nhiều bãi, từng địa điểm giữ Local Core và đồng bộ dữ liệu lên hệ thống trung tâm.",
    connectionSummary: "Local Core từng bãi · HTTPS/API, LAN/HTTP, ONVIF",
    softwarePlacement: "Mỗi bãi có Local Core và Gateway riêng; Cloud quản lý chính sách/tổng hợp, không điều khiển barrier trực tiếp xuyên bãi.",
    importantNote: "Mỗi thiết bị phải gắn đúng bãi và làn; xác minh đồng bộ và quyền truy cập theo bãi trước khi vận hành.",
  },
  {
    value: "CUSTOM", label: "Tùy chỉnh", description: "Tự chọn số làn vào và số làn ra (1–16).", entryLaneCount: null, exitLaneCount: null,
    deploymentMode: "SINGLE_LOCAL",
    summary: "Số làn và mô hình triển khai chọn theo thực tế của bãi.",
    connectionSummary: "Theo thiết kế của bãi",
    softwarePlacement: "Chọn mô hình triển khai (một máy, Site Core + Edge, dự phòng, đa bãi) trong Cấu hình bãi.",
    importantNote: "Khai báo đủ thiết bị cho từng làn trước khi nghiệm thu.",
  },
];

export const PARKING_MODEL_CODES = BUILT_IN_PARKING_MODELS.map((model) => model.value);

/** Whether the lane counts fit the model: MODE_n needs n entry and n exit lanes, CUSTOM any 1–16. */
export function lanesFitModel(parkingMode: string, entryLaneCount: number, exitLaneCount: number) {
  const model = BUILT_IN_PARKING_MODELS.find((item) => item.value === parkingMode);
  if (!model) return false;
  if (model.entryLaneCount === null) return entryLaneCount >= 1 && entryLaneCount <= 16 && exitLaneCount >= 1 && exitLaneCount <= 16;
  return entryLaneCount === model.entryLaneCount && exitLaneCount === model.exitLaneCount;
}
