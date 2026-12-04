export const PARKING_SITE_TYPES = [
  "residential",
  "shopping_mall",
  "university",
  "factory",
  "hospital",
  "airport",
  "bus_terminal",
  "hotel",
  "urban_parking",
  "independent_parking_lot",
  "other",
] as const;

export type ParkingSiteType = typeof PARKING_SITE_TYPES[number];

export const REGISTRANT_CATEGORIES = [
  "employee",
  "resident",
  "faculty",
  "student",
  "parent_guardian",
  "airline_staff",
  "mall_tenant",
  "contractor",
  "medical_staff",
  "transport_operator",
  "hotel_staff",
  "tenant",
  "monthly_subscriber",
] as const;

export type RegistrantCategory = typeof REGISTRANT_CATEGORIES[number];
export type RegistrantOption = {
  value: RegistrantCategory;
  label: string;
  codeLabel: string;
  unitLabel: string;
};

export const REGISTRANT_GROUP_LABELS: Record<RegistrantCategory, string> = {
  employee: "Nhân viên",
  resident: "Cư dân",
  faculty: "Giảng viên",
  student: "Học sinh / sinh viên",
  parent_guardian: "Phụ huynh / người giám hộ",
  airline_staff: "Nhân viên hãng hàng không",
  mall_tenant: "Nhân viên đơn vị thuê",
  contractor: "Nhà thầu",
  medical_staff: "Nhân viên y tế",
  transport_operator: "Đơn vị vận tải",
  hotel_staff: "Nhân sự khách sạn",
  tenant: "Đơn vị thuê",
  monthly_subscriber: "Thuê bao tháng theo hợp đồng",
};

const option = (
  value: RegistrantCategory,
  label: string,
  codeLabel: string,
  unitLabel: string,
): RegistrantOption => ({ value, label, codeLabel, unitLabel });
const employee = (label = "Nhân viên", codeLabel = "Mã nhân viên", unitLabel = "Phòng ban / đơn vị") =>
  option("employee", label, codeLabel, unitLabel);
const contractor = () =>
  option("contractor", "Nhà thầu", "Mã hợp đồng / nhà thầu", "Đơn vị / khu vực");
const tenant = (label = "Đơn vị thuê", codeLabel = "Mã đơn vị / hợp đồng", unitLabel = "Khu vực") =>
  option("tenant", label, codeLabel, unitLabel);

export const REGISTRANT_OPTIONS_BY_SITE_TYPE: Record<ParkingSiteType, readonly RegistrantOption[]> = {
  residential: [
    employee(),
    option("resident", "Cư dân", "Mã căn hộ", "Tòa / block"),
    contractor(),
  ],
  shopping_mall: [
    employee("Nhân viên trung tâm", "Mã nhân viên", "Phòng ban"),
    option("mall_tenant", "Nhân viên đơn vị thuê", "Mã cửa hàng / nhân viên", "Thương hiệu / tầng"),
    contractor(),
  ],
  university: [
    employee("Nhân viên", "Mã nhân viên", "Phòng ban"),
    option("faculty", "Giảng viên", "Mã giảng viên", "Khoa / bộ môn"),
    option("student", "Học sinh / sinh viên", "Mã học sinh / sinh viên", "Lớp / khoa"),
    option("parent_guardian", "Phụ huynh / người giám hộ", "Mã học sinh được bảo trợ", "Lớp"),
    contractor(),
  ],
  factory: [
    employee("Nhân viên", "Mã nhân viên", "Phòng ban / chuyền"),
    contractor(),
  ],
  hospital: [
    employee("Nhân viên", "Mã nhân viên", "Phòng ban"),
    option("medical_staff", "Nhân viên y tế", "Mã nhân viên y tế", "Khoa / phòng"),
    contractor(),
  ],
  airport: [
    employee("Nhân sự sân bay", "Mã nhân sự sân bay", "Đơn vị / nhà ga"),
    option("airline_staff", "Nhân viên hãng hàng không", "Mã nhân viên / hãng", "Hãng / nhà ga"),
    tenant("Đơn vị dịch vụ / nhượng quyền", "Mã đơn vị / hợp đồng", "Quầy / nhà ga"),
    contractor(),
  ],
  bus_terminal: [
    employee("Nhân viên bến xe", "Mã nhân viên", "Bộ phận"),
    option("transport_operator", "Đơn vị vận tải", "Mã đơn vị / hợp đồng", "Nhà xe / tuyến"),
    contractor(),
  ],
  hotel: [
    employee("Nhân viên", "Mã nhân viên", "Bộ phận"),
    option("hotel_staff", "Nhân sự khách sạn", "Mã nhân sự", "Bộ phận / tòa"),
    tenant("Đơn vị dịch vụ / thuê mặt bằng", "Mã đơn vị / hợp đồng", "Khu vực"),
    contractor(),
  ],
  urban_parking: [
    employee("Nhân viên bãi xe", "Mã nhân viên", "Bộ phận"),
    option("monthly_subscriber", "Thuê bao tháng theo hợp đồng", "Mã hợp đồng thuê bao", "Vị trí / khu vực"),
    tenant(),
    contractor(),
  ],
  independent_parking_lot: [
    employee("Nhân viên bãi xe", "Mã nhân viên", "Bộ phận"),
    option("monthly_subscriber", "Thuê bao tháng theo hợp đồng", "Mã hợp đồng thuê bao", "Vị trí / khu vực"),
    tenant(),
    contractor(),
  ],
  other: [
    employee(),
    tenant("Đơn vị thuê / đối tác", "Mã đơn vị / hợp đồng", "Đơn vị / khu vực"),
    contractor(),
  ],
};

function normalizeParkingSiteType(siteType?: string | null): ParkingSiteType {
  if (siteType === "mall") return "shopping_mall";
  if (siteType === "street") return "other";
  return PARKING_SITE_TYPES.includes(siteType as ParkingSiteType) ? siteType as ParkingSiteType : "other";
}

export function getRegistrantOptionsForSite(siteType?: string | null): readonly RegistrantOption[] {
  return REGISTRANT_OPTIONS_BY_SITE_TYPE[normalizeParkingSiteType(siteType)];
}

export function isRegistrantCategoryEligible(siteType: string | null | undefined, category: string): boolean {
  return getRegistrantOptionsForSite(siteType).some((option) => option.value === category);
}
