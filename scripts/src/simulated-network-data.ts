export const EXPECTED_PARTNERS = 10;
export const EXPECTED_LOTS = 200;
export const SITES_PER_PARTNER = 20;
export const SIMULATED_LOT_NOTE =
  "Bản ghi mô phỏng ParkOS để kiểm thử; không phải dữ liệu bãi xe kinh doanh thật.";

export const BASE_PARTNER_SAMPLE_LOTS = [2, 2, 1, 0, 0] as const;

export const PROVINCES = [
  "An Giang", "Bắc Ninh", "Cà Mau", "Cao Bằng", "Đắk Lắk", "Điện Biên",
  "Đồng Nai", "Đồng Tháp", "Gia Lai", "Hà Tĩnh", "Hưng Yên", "Khánh Hòa",
  "Lai Châu", "Lâm Đồng", "Lạng Sơn", "Lào Cai", "Nghệ An", "Ninh Bình",
  "Phú Thọ", "Quảng Ngãi", "Quảng Ninh", "Quảng Trị", "Sơn La", "Tây Ninh",
  "Thái Nguyên", "Thanh Hóa", "Tuyên Quang", "Vĩnh Long", "Hà Nội", "Hải Phòng",
  "Huế", "Đà Nẵng", "Cần Thơ", "Hồ Chí Minh",
] as const;

export const SITE_TYPES = [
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

const PARKING_MODES = ["MODE_1", "MODE_2", "MODE_3", "MODE_4", "CUSTOM"] as const;

export function simulationPartnerCode(partnerNumber: number) {
  return `PARKOS-SIM-P-${String(partnerNumber).padStart(3, "0")}`;
}

export function simulationLotCode(partnerNumber: number, simulatedLotNumber: number) {
  return `PARKOS-SIM-L-P${String(partnerNumber).padStart(2, "0")}-${String(simulatedLotNumber).padStart(2, "0")}`;
}

export function simulatedPartnerValues(partnerNumber: number) {
  const suffix = String(partnerNumber).padStart(3, "0");
  return {
    partnerCode: simulationPartnerCode(partnerNumber),
    partnerType: "operator",
    companyName: `Đối tác mô phỏng ${String(partnerNumber).padStart(2, "0")}`,
    taxCode: `SIM-PARKOS-${suffix}`,
    address: `Địa chỉ dữ liệu mô phỏng ${suffix}`,
    city: "Hà Nội",
    contactPerson: `Đại diện mô phỏng ${String(partnerNumber).padStart(2, "0")}`,
    phone: `0900000${String(partnerNumber).padStart(3, "0")}`,
    email: `simulation-${suffix}@example.test`,
    commissionRate: "10",
    status: "active",
    notes: `Đối tác mô phỏng ParkOS; mã ổn định ${simulationPartnerCode(partnerNumber)}.`,
  };
}

export function simulatedLotValues(partnerNumber: number, simulatedLotNumber: number) {
  const provinceIndex = ((partnerNumber - 1) * SITES_PER_PARTNER + simulatedLotNumber - 1) % PROVINCES.length;
  const province = PROVINCES[provinceIndex];
  const siteType = SITE_TYPES[(simulatedLotNumber - 1) % SITE_TYPES.length];
  const motorbikeCapacity = 60 + ((partnerNumber * 13 + simulatedLotNumber * 17) % 240);
  const carCapacity = 40 + ((partnerNumber * 29 + simulatedLotNumber * 11) % 260);

  return {
    simulationCode: simulationLotCode(partnerNumber, simulatedLotNumber),
    name: `Bãi mô phỏng ${String(partnerNumber).padStart(2, "0")}-${String(simulatedLotNumber).padStart(2, "0")} · ${siteType} · ${province}`,
    address: `Khu vực mô phỏng ${simulatedLotNumber}, ${province}`,
    city: province,
    capacity: motorbikeCapacity + carCapacity,
    motorbikeCapacity,
    carCapacity,
    siteType,
    parkingMode: PARKING_MODES[(partnerNumber * SITES_PER_PARTNER + simulatedLotNumber - 1) % PARKING_MODES.length],
    entryLaneCount: 1 + ((partnerNumber + simulatedLotNumber) % 3),
    exitLaneCount: 1 + ((partnerNumber * 2 + simulatedLotNumber) % 3),
    openingHour: "06:00",
    closingHour: "22:00",
    status: "active",
    notes: `${SIMULATED_LOT_NOTE} Mã: ${simulationLotCode(partnerNumber, simulatedLotNumber)}.`,
    latitude: null,
    longitude: null,
  };
}
