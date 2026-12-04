export type PublicDemoMetric = {
  label: string;
  value: string;
  note: string;
};

export type PublicDemoRecord = {
  code: string;
  summary: string;
  status: string;
  time: string;
};

export type PublicPortalDemoFixture = {
  slug: string;
  title: string;
  role: string;
  description: string;
  metrics: PublicDemoMetric[];
  records: PublicDemoRecord[];
};

export const PUBLIC_PORTAL_DEMO_FIXTURES: PublicPortalDemoFixture[] = [
  {
    slug: "super-admin",
    title: "Super Admin",
    role: "Quản trị nền tảng",
    description: "Tổng quan mạng lưới, đối tác và các bãi xe.",
    metrics: [
      { label: "Bãi minh họa", value: "128", note: "Dữ liệu mẫu" },
      { label: "Đang hoạt động", value: "109", note: "Trạng thái mẫu" },
      { label: "Cần theo dõi", value: "04", note: "Cảnh báo mẫu" },
    ],
    records: [
      { code: "DEMO-LOT-001", summary: "Bãi minh họa Hồ Tây · Hà Nội", status: "Hoạt động", time: "09:30 hôm nay" },
      { code: "DEMO-LOT-002", summary: "Bãi minh họa Sông Hàn · Đà Nẵng", status: "Đang thiết lập", time: "09:12 hôm nay" },
    ],
  },
  {
    slug: "partner",
    title: "Partner",
    role: "Đối tác",
    description: "Theo dõi danh mục bãi và kết quả vận hành của đối tác.",
    metrics: [
      { label: "Bãi minh họa", value: "08", note: "Danh mục mẫu" },
      { label: "Phiên gửi xe", value: "1.284", note: "Lượt mẫu hôm nay" },
      { label: "Doanh thu", value: "42,8 triệu ₫", note: "Số liệu minh họa" },
    ],
    records: [
      { code: "DEMO-PRT-001", summary: "Bãi minh họa Trung tâm · Hà Nội", status: "Hoạt động", time: "09:30 hôm nay" },
      { code: "DEMO-PRT-002", summary: "Bãi minh họa Bờ Sông · Cần Thơ", status: "Hoạt động", time: "09:18 hôm nay" },
    ],
  },
  {
    slug: "site-admin",
    title: "Site Admin",
    role: "Quản trị bãi",
    description: "Xem nhanh hoạt động của một bãi xe mẫu.",
    metrics: [
      { label: "Xe đang gửi", value: "86", note: "Số liệu mẫu" },
      { label: "Chỗ còn trống", value: "34", note: "Sức chứa minh họa" },
      { label: "Làn đang hoạt động", value: "04", note: "Trạng thái mẫu" },
    ],
    records: [
      { code: "DEMO-SES-001", summary: "Xe máy · làn IN-01 · khu A", status: "Đang gửi", time: "09:18 hôm nay" },
      { code: "DEMO-SES-002", summary: "Ô tô · làn IN-02 · khu B", status: "Chờ thanh toán", time: "09:26 hôm nay" },
    ],
  },
  {
    slug: "local-operator",
    title: "Local Operator",
    role: "Nhân viên vận hành",
    description: "Minh họa quy trình vào/ra tại làn xe.",
    metrics: [
      { label: "Lượt vào", value: "42", note: "Lượt mẫu hôm nay" },
      { label: "Lượt ra", value: "37", note: "Lượt mẫu hôm nay" },
      { label: "Thiết bị", value: "03", note: "Thiết bị mô phỏng" },
    ],
    records: [
      { code: "DEMO-LANE-001", summary: "Làn vào IN-01 · nhận diện biển số mẫu", status: "Đã ghi nhận", time: "09:32 hôm nay" },
      { code: "DEMO-LANE-002", summary: "Làn ra OUT-01 · kiểm tra lượt mẫu", status: "Chờ xác nhận", time: "09:34 hôm nay" },
    ],
  },
  {
    slug: "local-admin",
    title: "Local Admin & Setup",
    role: "Kỹ thuật và thiết lập",
    description: "Minh họa trạng thái kết nối và cấu hình thiết bị tại bãi.",
    metrics: [
      { label: "Local Core", value: "01", note: "Thiết bị mẫu" },
      { label: "Camera ANPR", value: "02", note: "Cấu hình minh họa" },
      { label: "Đồng bộ chờ", value: "12", note: "Sự kiện mô phỏng" },
    ],
    records: [
      { code: "DEMO-CORE-001", summary: "Local Core · phiên bản mẫu 1.0.0", status: "Demo · chưa kết nối", time: "09:30 hôm nay" },
      { code: "DEMO-CAM-002", summary: "Camera ANPR · làn IN-01", status: "Cấu hình mẫu", time: "09:28 hôm nay" },
    ],
  },
];
