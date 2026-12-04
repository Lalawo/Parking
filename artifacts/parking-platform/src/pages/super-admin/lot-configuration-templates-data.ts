export const LOT_CONFIGURATION_TEMPLATES = [
  {
    id: "mode-01",
    modeLabel: "MODE 01",
    name: "Single Local",
    parkingMode: "MODE_1",
    deploymentMode: "SINGLE_LOCAL",
    deploymentLabel: "Một Site Core tại bãi",
    entryLanes: 1,
    exitLanes: 1,
    summary: "Phù hợp bãi nhỏ, một máy Local Core điều khiển vận hành và đồng bộ khi có mạng.",
    connectionSummary: "Local Core tại trạm · LAN/HTTP hoặc ONVIF",
    softwarePlacement: "Một máy Windows tại bãi chạy Local Core và Device Gateway. Local Operator mở bằng trình duyệt; ANPR dùng engine trong camera hoặc dịch vụ riêng.",
    importantNote: "Cần có camera ANPR, camera giám sát và barrier cho mỗi làn. Chỉ dùng giao thức mà thiết bị thật hỗ trợ.",
  },
  {
    id: "mode-02",
    modeLabel: "MODE 02",
    name: "Site Core + Multi-Edge",
    parkingMode: "MODE_2",
    deploymentMode: "SITE_CORE_EDGE",
    deploymentLabel: "Site Core và nhiều Edge",
    entryLanes: 2,
    exitLanes: 2,
    summary: "Site Core tập trung phiên xe, giá và thanh toán; các Edge xử lý camera, barrier theo nhóm làn.",
    connectionSummary: "Site Core + Edge · LAN/HTTP, ONVIF, TCP",
    softwarePlacement: "Một Site Core trong LAN và các Edge Gateway theo cụm làn. Mỗi Edge giữ sự kiện thiết bị cục bộ nếu đường truyền về Core bị gián đoạn.",
    importantNote: "Đặt địa chỉ và mã làn duy nhất cho từng thiết bị; kiểm tra kết nối Edge về Site Core trước nghiệm thu.",
  },
  {
    id: "mode-03",
    modeLabel: "MODE 03",
    name: "High Availability",
    parkingMode: "MODE_3",
    deploymentMode: "HIGH_AVAILABILITY",
    deploymentLabel: "Dự phòng sẵn sàng cao",
    entryLanes: 3,
    exitLanes: 3,
    summary: "Dành cho bãi cần giảm thời gian gián đoạn, có nút dự phòng và quy trình chuyển quyền rõ ràng.",
    connectionSummary: "Core chính/dự phòng · LAN/HTTP, ONVIF, TCP",
    softwarePlacement: "Hai máy Core chính/dự phòng, có kiểm soát quyền sở hữu thiết bị và chống xử lý sự kiện/lệnh trùng. Gateway vẫn đặt trong LAN bãi.",
    importantNote: "Mẫu chỉ điền cấu hình bãi; không tự bật failover. Phải cấu hình ownership và kiểm thử chuyển đổi riêng.",
  },
  {
    id: "mode-04",
    modeLabel: "MODE 04",
    name: "Multi-Site / Distributed",
    parkingMode: "MODE_4",
    deploymentMode: "MULTI_SITE",
    deploymentLabel: "Quản trị đa bãi",
    entryLanes: 4,
    exitLanes: 4,
    summary: "Dành cho mạng lưới nhiều bãi, từng địa điểm giữ Local Core và đồng bộ dữ liệu lên hệ thống trung tâm.",
    connectionSummary: "Local Core từng bãi · HTTPS/API, LAN/HTTP, ONVIF",
    softwarePlacement: "Mỗi bãi có Local Core và Gateway riêng; Cloud quản lý chính sách/tổng hợp, không điều khiển barrier trực tiếp xuyên bãi.",
    importantNote: "Mỗi thiết bị phải gắn đúng bãi và làn; xác minh đồng bộ và quyền truy cập theo bãi trước khi vận hành.",
  },
] as const;

export const DEVICE_ADAPTER_TARGETS = [
  {
    category: "Camera giám sát",
    standards: ["ONVIF discovery/profile", "RTSP video stream"],
    note: "ONVIF/RTSP lấy thông tin và hình ảnh; không mặc định có kết quả ANPR.",
  },
  {
    category: "Sự kiện ANPR",
    standards: ["API/webhook/SDK của camera", "Engine ANPR cài riêng"],
    note: "Cần adapter đúng hãng hoặc engine đã được kiểm thử; ảnh/biển số độ tin cậy thấp phải chờ xác nhận.",
  },
  {
    category: "Barrier & bộ điều khiển",
    standards: ["API/SDK nhà sản xuất", "TCP/serial qua gateway I/O"],
    note: "Chỉ gửi lệnh khi đã xác minh thiết bị, làn, quyền và phản hồi ACK.",
  },
  {
    category: "RFID, QR & cảm biến",
    standards: ["OSDP/Wiegand qua gateway", "Modbus TCP/RTU", "TCP/serial nhà sản xuất"],
    note: "Giao thức thực tế phụ thuộc đầu đọc, bộ điều khiển và firmware.",
  },
  {
    category: "Bảng LED & máy in",
    standards: ["TCP/serial theo hãng", "Windows Print Spooler"],
    note: "Cần profile lệnh, khổ giấy và driver tương ứng model.",
  },
] as const;

export function getLotConfigurationTemplate(id: string | null) {
  return LOT_CONFIGURATION_TEMPLATES.find((template) => template.id === id) ?? null;
}
