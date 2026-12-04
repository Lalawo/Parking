export {};

async function seed() {
  assertDevelopmentSeedEnvironment();
  const {
    db, partnersTable, parkingLotsTable, staffTable, parkingSlotsTable,
    pricingRulesTable, devicesTable, parkingSessionsTable,
  } = await import("@workspace/db");

  console.log("Seeding parking platform data...");

  const [partner1] = await db.insert(partnersTable).values({
    companyName: "Công ty CP Bãi Xe Việt Nam",
    taxCode: "0123456789",
    address: "12 Nguyễn Chí Thanh, Đống Đa",
    city: "Hà Nội",
    contactPerson: "Nguyễn Văn Thắng",
    phone: "0901234567",
    email: "partner@vietparking.vn",
    commissionRate: "10",
    status: "active",
  }).returning();

  const [partner2] = await db.insert(partnersTable).values({
    companyName: "VinParking JSC",
    taxCode: "9876543210",
    address: "72A Nguyễn Trãi, Thanh Xuân",
    city: "Hà Nội",
    contactPerson: "Trần Minh Tuấn",
    phone: "0912345678",
    email: "info@vinparking.vn",
    commissionRate: "8",
    status: "active",
  }).returning();

  const [partner3] = await db.insert(partnersTable).values({
    companyName: "Hà Nội Smart Park",
    taxCode: "1122334455",
    address: "15 Nguyễn Đình Chiểu, Q.3",
    city: "TP. Hồ Chí Minh",
    contactPerson: "Lê Văn Nam",
    phone: "0923456789",
    email: "contact@smartpark.vn",
    commissionRate: "12",
    status: "active",
  }).returning();

  const [lot1] = await db.insert(parkingLotsTable).values({
    name: "Bãi Xe Vincom Đống Đa",
    address: "191 Bà Triệu, Hai Bà Trưng",
    city: "Hà Nội",
    partnerId: partner1.id,
    capacity: 500,
    motorbikeCapacity: 300,
    carCapacity: 200,
    openingHour: "06:00",
    closingHour: "23:00",
    status: "active",
    latitude: "21.028511",
    longitude: "105.852745",
  }).returning();

  const [lot2] = await db.insert(parkingLotsTable).values({
    name: "Bãi Xe Royal City",
    address: "72A Nguyễn Trãi, Thanh Xuân",
    city: "Hà Nội",
    partnerId: partner1.id,
    capacity: 800,
    motorbikeCapacity: 400,
    carCapacity: 400,
    openingHour: "00:00",
    closingHour: "23:59",
    status: "active",
    latitude: "20.995855",
    longitude: "105.814140",
  }).returning();

  const [lot3] = await db.insert(parkingLotsTable).values({
    name: "Bãi Xe Lotte Center Hà Nội",
    address: "54 Liễu Giai, Ba Đình",
    city: "Hà Nội",
    partnerId: partner2.id,
    capacity: 600,
    motorbikeCapacity: 200,
    carCapacity: 400,
    openingHour: "07:00",
    closingHour: "22:00",
    status: "active",
    latitude: "21.029200",
    longitude: "105.814000",
  }).returning();

  const [lot4] = await db.insert(parkingLotsTable).values({
    name: "Bãi Xe Vinhomes Grand Park",
    address: "Đường Nguyễn Xiển, Long Bình",
    city: "TP. Hồ Chí Minh",
    partnerId: partner3.id,
    capacity: 1200,
    motorbikeCapacity: 700,
    carCapacity: 500,
    openingHour: "00:00",
    closingHour: "23:59",
    status: "active",
    latitude: "10.845750",
    longitude: "106.841200",
  }).returning();

  const [lot5] = await db.insert(parkingLotsTable).values({
    name: "Bãi Xe Times City",
    address: "458 Minh Khai, Hai Bà Trưng",
    city: "Hà Nội",
    partnerId: partner2.id,
    capacity: 700,
    motorbikeCapacity: 400,
    carCapacity: 300,
    openingHour: "06:00",
    closingHour: "23:00",
    status: "active",
    latitude: "20.998000",
    longitude: "105.867000",
  }).returning();

  const zones = ["A", "B", "C", "VIP"];
  for (const lot of [lot1, lot2, lot3]) {
    let slotNum = 1;
    for (const zone of zones) {
      const count = zone === "VIP" ? 10 : 20;
      for (let i = 1; i <= count; i++) {
        const isOccupied = Math.random() > 0.4;
        await db.insert(parkingSlotsTable).values({
          lotId: lot.id,
          slotNumber: `${zone}${String(slotNum).padStart(3, "0")}`,
          zone,
          vehicleType: zone === "VIP" ? "car" : (i % 3 === 0 ? "car" : "motorbike"),
          status: isOccupied ? "occupied" : "empty",
          currentPlate: isOccupied ? `${29 + Math.floor(Math.random()*10)}${String.fromCharCode(65+Math.floor(Math.random()*26))}-${Math.floor(10000+Math.random()*89999)}` : null,
        });
        slotNum++;
      }
    }
  }

  await db.insert(staffTable).values([
    { name: "Nguyễn Văn An", employeeId: "EMP001", phone: "0901111111", email: "an.nv@vincom.vn", role: "parking_manager", lotId: lot1.id, partnerId: partner1.id, shift: "morning", status: "active", passwordHash: "pass123" },
    { name: "Trần Thị Bình", employeeId: "EMP002", phone: "0902222222", email: "binh.tt@vincom.vn", role: "operator", lotId: lot1.id, partnerId: partner1.id, shift: "afternoon", status: "active", passwordHash: "pass123" },
    { name: "Lê Văn Cường", employeeId: "EMP003", phone: "0903333333", email: "cuong.lv@vincom.vn", role: "security", lotId: lot1.id, partnerId: partner1.id, shift: "night", status: "active", passwordHash: "pass123" },
    { name: "Phạm Thị Dung", employeeId: "EMP004", phone: "0904444444", email: "dung.pt@royalcity.vn", role: "supervisor", lotId: lot2.id, partnerId: partner1.id, shift: "morning", status: "active", passwordHash: "pass123" },
    { name: "Hoàng Văn Em", employeeId: "EMP005", phone: "0905555555", email: "em.hv@lotte.vn", role: "cashier", lotId: lot3.id, partnerId: partner2.id, shift: "afternoon", status: "active", passwordHash: "pass123" },
    { name: "Vũ Thị Phương", employeeId: "EMP006", phone: "0906666666", email: "phuong.vt@lotte.vn", role: "technician", lotId: lot3.id, partnerId: partner2.id, shift: "morning", status: "active", passwordHash: "pass123" },
    { name: "Đỗ Văn Giang", employeeId: "EMP007", phone: "0907777777", email: "giang.dv@vincom.vn", role: "operator", lotId: lot1.id, partnerId: partner1.id, shift: "morning", status: "on_leave", passwordHash: "pass123" },
    { name: "Bùi Thị Hà", employeeId: "EMP008", phone: "0908888888", email: "ha.bt@smartpark.vn", role: "parking_manager", lotId: lot4.id, partnerId: partner3.id, shift: "morning", status: "active", passwordHash: "pass123" },
  ]);

  await db.insert(pricingRulesTable).values([
    { name: "Xe máy - Theo giờ", vehicleType: "motorbike", pricingType: "hourly", pricePerHour: "5000", pricePerDay: "50000", isDefault: true },
    { name: "Ô tô - Theo giờ", vehicleType: "car", pricingType: "hourly", pricePerHour: "15000", pricePerDay: "150000", isDefault: true },
    { name: "Xe tải - Theo giờ", vehicleType: "truck", pricingType: "hourly", pricePerHour: "25000", pricePerDay: "250000", isDefault: false },
    { lotId: lot1.id, name: "Xe máy VIP - Vincom", vehicleType: "motorbike", pricingType: "monthly", pricePerMonth: "500000", isDefault: false },
    { lotId: lot1.id, name: "Ô tô VIP - Vincom", vehicleType: "car", pricingType: "monthly", pricePerMonth: "2000000", isDefault: false },
    { lotId: lot2.id, name: "Xe máy - Royal City", vehicleType: "motorbike", pricingType: "hourly", pricePerHour: "6000", isDefault: false },
  ]);

  await db.insert(devicesTable).values([
    { deviceId: "CAM-VC-001", name: "Camera LPR Cổng Vào 1", type: "lpr_camera", lotId: lot1.id, ipAddress: "192.168.1.101", firmwareVersion: "v2.3.1", status: "online", lastOnline: new Date() },
    { deviceId: "CAM-VC-002", name: "Camera LPR Cổng Ra 1", type: "lpr_camera", lotId: lot1.id, ipAddress: "192.168.1.102", firmwareVersion: "v2.3.1", status: "online", lastOnline: new Date() },
    { deviceId: "BAR-VC-001", name: "Barrier Cổng Vào 1", type: "barrier", lotId: lot1.id, ipAddress: "192.168.1.111", firmwareVersion: "v1.5.0", status: "online", lastOnline: new Date() },
    { deviceId: "BAR-VC-002", name: "Barrier Cổng Ra 1", type: "barrier", lotId: lot1.id, ipAddress: "192.168.1.112", firmwareVersion: "v1.5.0", status: "offline", lastOnline: new Date(Date.now() - 3600000) },
    { deviceId: "QR-VC-001", name: "Máy Quét QR Thanh Toán", type: "qr_scanner", lotId: lot1.id, ipAddress: "192.168.1.121", firmwareVersion: "v3.0.0", status: "online", lastOnline: new Date() },
    { deviceId: "TKT-VC-001", name: "Máy In Vé Cổng Vào", type: "ticket_machine", lotId: lot1.id, ipAddress: "192.168.1.131", firmwareVersion: "v2.1.0", status: "online", lastOnline: new Date() },
    { deviceId: "CAM-RC-001", name: "Camera LPR Cổng Vào - Royal City", type: "lpr_camera", lotId: lot2.id, ipAddress: "192.168.2.101", firmwareVersion: "v2.3.1", status: "online", lastOnline: new Date() },
    { deviceId: "CAM-RC-002", name: "Camera LPR Cổng Ra - Royal City", type: "lpr_camera", lotId: lot2.id, ipAddress: "192.168.2.102", firmwareVersion: "v2.2.0", status: "error", lastOnline: new Date(Date.now() - 1800000) },
    { deviceId: "CAM-LT-001", name: "Camera LPR - Lotte B1", type: "lpr_camera", lotId: lot3.id, ipAddress: "192.168.3.101", firmwareVersion: "v2.3.2", status: "online", lastOnline: new Date() },
    { deviceId: "SEN-LT-001", name: "Cảm Biến Chỗ Đỗ - Lotte", type: "sensor", lotId: lot3.id, ipAddress: "192.168.3.201", firmwareVersion: "v1.0.5", status: "online", lastOnline: new Date() },
  ]);

  const plates = ["29A-12345", "30K-88888", "51F2-98765", "29B-54321", "43A-77777", "51H-11111", "29C-33333", "72A-99999"];
  const vehicleTypes = ["motorbike", "car", "motorbike", "motorbike", "car", "motorbike", "car", "motorbike"] as const;
  const now = new Date();
  for (let i = 0; i < plates.length; i++) {
    const entryTime = new Date(now.getTime() - (i + 1) * 45 * 60000);
    await db.insert(parkingSessionsTable).values({
      plateNumber: plates[i],
      vehicleType: vehicleTypes[i],
      lotId: i < 4 ? lot1.id : (i < 6 ? lot2.id : lot3.id),
      zone: ["A", "B", "C", "VIP"][i % 4],
      status: "active",
    });
  }

  console.log("Seed completed successfully!");
  process.exit(0);
}

function assertDevelopmentSeedEnvironment() {
  if (process.env.NODE_ENV !== "development") {
    throw new Error("Development/sample seed commands require NODE_ENV=development.");
  }
}

seed().catch(err => {
  console.error("Seed failed:", err);
  process.exit(1);
});
