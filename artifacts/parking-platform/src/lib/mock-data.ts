import { SuperAdminDashboard, Partner, ParkingLot, ParkingSession, PartnerDashboard, Transaction, StaffMember } from "@workspace/api-client-react";

export const MOCK_SESSIONS: ParkingSession[] = [
  { id: 101, businessType: "transient", plateNumber: "29A-12345", vehicleType: "car", lotId: 1, lotName: "Vincom Đống Đa", zone: "A", entryTime: new Date(Date.now() - 3600000 * 2).toISOString(), status: "active" },
  { id: 102, businessType: "transient", plateNumber: "51F-98765", vehicleType: "car", lotId: 1, lotName: "Vincom Đống Đa", zone: "B", entryTime: new Date(Date.now() - 3600000 * 4).toISOString(), status: "active" },
  { id: 103, businessType: "transient", plateNumber: "30K-11223", vehicleType: "motorbike", lotId: 1, lotName: "Vincom Đống Đa", zone: "MB", entryTime: new Date(Date.now() - 1800000).toISOString(), status: "active" },
  { id: 104, businessType: "transient", plateNumber: "29C-55555", vehicleType: "truck", lotId: 2, lotName: "Royal City", zone: "C", entryTime: new Date(Date.now() - 7200000).toISOString(), status: "active" },
  { id: 105, businessType: "transient", plateNumber: "29H-99999", vehicleType: "car", lotId: 1, lotName: "Vincom Đống Đa", zone: "VIP", entryTime: new Date(Date.now() - 86400000).toISOString(), status: "completed", exitTime: new Date().toISOString(), fee: 50000, paymentMethod: "qr" },
];

export const MOCK_PARKING_LOTS: ParkingLot[] = [
  { id: 1, name: "Vincom Đống Đa", address: "54A Nguyễn Chí Thanh", city: "Hà Nội", partnerId: 1, partnerName: "VinParking JSC", capacity: 500, motorbikeCapacity: 300, carCapacity: 200, siteType: "shopping_mall", parkingMode: "MODE_1", paymentMode: "cash_qr", entryLaneCount: 2, exitLaneCount: 2, vehiclesInside: 342, occupancyRate: 68.4, revenueToday: 12500000, openingHour: "06:00", closingHour: "23:59", status: "active", createdAt: new Date().toISOString() },
  { id: 2, name: "Royal City", address: "72A Nguyễn Trãi", city: "Hà Nội", partnerId: 1, partnerName: "VinParking JSC", capacity: 1200, motorbikeCapacity: 800, carCapacity: 400, siteType: "shopping_mall", parkingMode: "MODE_1", paymentMode: "cash_qr", entryLaneCount: 3, exitLaneCount: 3, vehiclesInside: 980, occupancyRate: 81.6, revenueToday: 45000000, openingHour: "00:00", closingHour: "23:59", status: "active", createdAt: new Date().toISOString() },
  { id: 3, name: "Bitexco Financial", address: "2 Hải Triều", city: "Hồ Chí Minh", partnerId: 2, partnerName: "Smart Park VN", capacity: 300, motorbikeCapacity: 150, carCapacity: 150, siteType: "urban_parking", parkingMode: "MODE_1", paymentMode: "cash_qr", entryLaneCount: 1, exitLaneCount: 1, vehiclesInside: 290, occupancyRate: 96.6, revenueToday: 18000000, openingHour: "00:00", closingHour: "23:59", status: "active", createdAt: new Date().toISOString() },
];

export const MOCK_PARTNERS: Partner[] = [
  { id: 1, companyName: "VinParking JSC", taxCode: "0101234567", address: "123 Minh Khai", city: "Hà Nội", contactPerson: "Nguyễn Văn A", phone: "0901234567", email: "contact@vinparking.vn", commissionRate: 15.0, status: "active", totalParkingLots: 12, totalStaff: 145, revenueThisMonth: 1250000000, createdAt: new Date().toISOString() },
  { id: 2, companyName: "Smart Park VN", taxCode: "0307654321", address: "45 Lê Lợi", city: "Hồ Chí Minh", contactPerson: "Trần Thị B", phone: "0912345678", email: "admin@smartpark.vn", commissionRate: 10.0, status: "active", totalParkingLots: 5, totalStaff: 42, revenueThisMonth: 450000000, createdAt: new Date().toISOString() },
  { id: 3, companyName: "Hà Nội Auto", taxCode: "0109998887", address: "88 Láng Hạ", city: "Hà Nội", contactPerson: "Lê Văn C", phone: "0987654321", email: "info@hanoiauto.vn", commissionRate: 12.5, status: "pending", totalParkingLots: 2, totalStaff: 15, revenueThisMonth: 0, createdAt: new Date().toISOString() },
];

export const MOCK_STAFF: StaffMember[] = [
  { id: 1, name: "Trần Văn Điều", employeeId: "EMP-001", phone: "0988112233", email: "dieu.tv@parkos.vn", role: "operator", lotId: 1, lotName: "Vincom Đống Đa", partnerId: 1, shift: "morning", status: "active", createdAt: new Date().toISOString() },
  { id: 2, name: "Lê Thị Lan", employeeId: "EMP-002", phone: "0977445566", email: "lan.lt@parkos.vn", role: "cashier", lotId: 1, lotName: "Vincom Đống Đa", partnerId: 1, shift: "afternoon", status: "active", createdAt: new Date().toISOString() },
  { id: 3, name: "Phạm Văn Bảo", employeeId: "EMP-003", phone: "0966778899", email: "bao.pv@parkos.vn", role: "security", lotId: 1, lotName: "Vincom Đống Đa", partnerId: 1, shift: "night", status: "active", createdAt: new Date().toISOString() },
];

export const MOCK_TRANSACTIONS: Transaction[] = [
  { id: 1001, sessionId: 105, plateNumber: "29H-99999", lotId: 1, lotName: "Vincom Đống Đa", partnerId: 1, amount: 50000, paymentMethod: "qr", status: "pending", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  { id: 1002, sessionId: 98, plateNumber: "30A-11111", lotId: 1, lotName: "Vincom Đống Đa", partnerId: 1, amount: 15000, paymentMethod: "cash", status: "pending", createdAt: new Date(Date.now() - 3600000).toISOString(), updatedAt: new Date().toISOString() },
  { id: 1003, sessionId: 97, plateNumber: "51G-22222", lotId: 2, lotName: "Royal City", partnerId: 1, amount: 120000, paymentMethod: "card", status: "pending", createdAt: new Date(Date.now() - 7200000).toISOString(), updatedAt: new Date().toISOString() },
];

export const MOCK_SUPER_ADMIN_DASHBOARD: Pick<SuperAdminDashboard,
  "totalPartners" | "totalParkingLots" | "totalStaff" | "vehiclesToday" | "activeSessions" |
  "revenueToday" | "revenueThisMonth" | "recentSessions" | "topParkingLots"
> = {
  totalPartners: 45,
  totalParkingLots: 128,
  totalStaff: 1450,
  vehiclesToday: 45200,
  activeSessions: 12450,
  revenueToday: 850000000,
  revenueThisMonth: 24500000000,
  recentSessions: MOCK_SESSIONS.slice(0, 5),
  topParkingLots: MOCK_PARKING_LOTS.slice(0, 3)
};

export const MOCK_PARTNER_DASHBOARD: PartnerDashboard = {
  totalParkingLots: 12,
  totalStaff: 145,
  vehiclesToday: 8400,
  activeSessions: 3200,
  revenueToday: 145000000,
  revenueThisMonth: 4200000000,
  occupancyRate: 76.5,
  parkingLots: MOCK_PARKING_LOTS.filter(l => l.partnerId === 1)
};

