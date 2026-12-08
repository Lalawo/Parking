/**
 * Catalog of selectable site-configuration options. Every configurable item of a parking site is a
 * choice from one of these lists, so the portal can render the whole configuration as dropdowns and
 * the server can validate each choice. Parking models come from lib/parking-models.ts (master data backed).
 */
const time = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const vnd = (value: number) => `${value.toLocaleString("vi-VN")} đ`;

export const SITE_CONFIGURATION_CATALOG = {
  siteTypes: [
    { value: "independent_parking_lot", label: "Bãi giữ xe độc lập" }, { value: "urban_parking", label: "Bãi đô thị" },
    { value: "residential", label: "Khu dân cư / chung cư" }, { value: "shopping_mall", label: "Trung tâm thương mại" },
    { value: "university", label: "Trường học" }, { value: "factory", label: "Nhà máy / khu công nghiệp" },
    { value: "hospital", label: "Bệnh viện" }, { value: "airport", label: "Sân bay" }, { value: "bus_terminal", label: "Bến xe" },
    { value: "hotel", label: "Khách sạn" }, { value: "other", label: "Khác" },
  ],
  laneCounts: Array.from({ length: 16 }, (_, index) => ({ value: index + 1, label: `${index + 1} làn` })),
  deploymentModes: [
    { value: "SINGLE_LOCAL", label: "Một máy tại bãi", description: "Một Local Core phục vụ toàn bãi." },
    { value: "SITE_CORE_EDGE", label: "Máy trung tâm + máy tại làn", description: "Local Core trung tâm và Edge Node ở từng làn." },
    { value: "HIGH_AVAILABILITY", label: "Dự phòng (HA)", description: "Hai Local Core chạy dự phòng cho nhau." },
    { value: "MULTI_SITE", label: "Nhiều bãi dùng chung", description: "Một cụm phục vụ nhiều bãi của đối tác." },
  ],
  paymentModes: [
    { value: "cash_qr", label: "Tiền mặt & QR" }, { value: "cash", label: "Chỉ tiền mặt" }, { value: "qr", label: "Chỉ QR" },
  ],
  capacities: [0, 10, 20, 30, 50, 80, 100, 150, 200, 300, 400, 500, 700, 1000, 1500, 2000, 3000, 5000]
    .map((value) => ({ value, label: value === 0 ? "Không nhận" : `${value.toLocaleString("vi-VN")} chỗ` })),
  hourPresets: [
    { value: "06:00-22:00", label: "06:00 – 22:00 (thông thường)" }, { value: "05:00-23:00", label: "05:00 – 23:00 (mở rộng)" },
    { value: "06:00-18:00", label: "06:00 – 18:00 (giờ hành chính)" }, { value: "07:00-21:00", label: "07:00 – 21:00" },
    { value: "00:00-23:59", label: "24/7 (cả ngày)" }, { value: "custom", label: "Tự chọn giờ mở / đóng" },
  ],
  times: [...Array.from({ length: 48 }, (_, index) => time(index * 30)), "23:59"].map((value) => ({ value, label: value })),
  pricing: {
    motorbike: {
      hourly: [1000, 2000, 3000, 4000, 5000, 10000].map((value) => ({ value, label: `${vnd(value)} / giờ` })),
      dailyCap: [5000, 10000, 15000, 20000, 30000, 50000].map((value) => ({ value, label: `Tối đa ${vnd(value)} / ngày` })),
      monthly: [80000, 100000, 120000, 150000, 200000, 300000].map((value) => ({ value, label: `${vnd(value)} / tháng` })),
    },
    car: {
      hourly: [10000, 15000, 20000, 25000, 30000, 40000, 50000].map((value) => ({ value, label: `${vnd(value)} / giờ` })),
      dailyCap: [100000, 150000, 200000, 250000, 300000, 500000].map((value) => ({ value, label: `Tối đa ${vnd(value)} / ngày` })),
      monthly: [1000000, 1200000, 1500000, 2000000, 2500000, 3000000, 5000000].map((value) => ({ value, label: `${vnd(value)} / tháng` })),
    },
  },
} as const;

export const CONFIG_VEHICLES = ["motorbike", "car"] as const;
export type ConfigVehicle = (typeof CONFIG_VEHICLES)[number];
export const CONFIG_VEHICLE_LABEL: Record<ConfigVehicle, string> = { motorbike: "Xe máy", car: "Ô tô" };
