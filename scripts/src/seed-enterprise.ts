export {};

async function seed() {
  assertDevelopmentSeedEnvironment();
  const {
    db, zonesTable, parkingGatesTable, camerasTable, vehiclesTable,
    vehicleBlacklistTable, lprLogsTable, ticketsTable, iotGatewaysTable,
    subscriptionPlansTable, subscriptionsTable, systemLogsTable, alertsTable,
    notificationsTable, deviceLogsTable,
  } = await import("@workspace/db");

  console.log("🚀 Seeding enterprise data for ParkOS...");

  // 1. Subscription Plans
  console.log("📦 Creating subscription plans...");
  const [planStarter, planPro, planEnterprise, planUltimate] = await db.insert(subscriptionPlansTable).values([
    {
      name: "Starter", code: "STARTER", priceMonthly: "990000", priceYearly: "9900000",
      maxLots: 1, maxDevices: 5, maxCameras: 2, maxUsers: 3,
      features: ["Quản lý 1 bãi xe", "5 thiết bị IoT", "2 camera AI", "Báo cáo cơ bản"],
      description: "Gói khởi đầu cho bãi xe nhỏ"
    },
    {
      name: "Professional", code: "PRO", priceMonthly: "2990000", priceYearly: "29900000",
      maxLots: 5, maxDevices: 30, maxCameras: 10, maxUsers: 15,
      features: ["5 bãi xe", "30 thiết bị IoT", "10 camera AI + LPR", "Báo cáo nâng cao", "Hỗ trợ 24/7"],
      description: "Gói chuyên nghiệp cho doanh nghiệp vừa"
    },
    {
      name: "Enterprise", code: "ENTERPRISE", priceMonthly: "7990000", priceYearly: "79900000",
      maxLots: 20, maxDevices: 100, maxCameras: 50, maxUsers: 50,
      features: ["20 bãi xe", "100 thiết bị IoT", "50 camera AI + LPR", "Analytics AI", "API tích hợp", "SLA 99.9%"],
      description: "Gói doanh nghiệp lớn"
    },
    {
      name: "Ultimate", code: "ULTIMATE", priceMonthly: "19990000", priceYearly: "199900000",
      maxLots: 999, maxDevices: 9999, maxCameras: 999, maxUsers: 999,
      features: ["Không giới hạn bãi xe", "Không giới hạn thiết bị", "AI phân tích nâng cao", "White-label", "Dedicated support"],
      description: "Gói không giới hạn cho tập đoàn lớn"
    }
  ]).returning();
  console.log(`  ✓ Created ${4} subscription plans`);

  // 2. Subscriptions for existing partners (IDs 1, 2, 3)
  const threeMonths = new Date(); threeMonths.setMonth(threeMonths.getMonth() + 3);
  const sixMonths = new Date(); sixMonths.setMonth(sixMonths.getMonth() + 6);
  const oneYear = new Date(); oneYear.setFullYear(oneYear.getFullYear() + 1);
  await db.insert(subscriptionsTable).values([
    { partnerId: 1, planId: planPro.id, billingCycle: "monthly", status: "active", startDate: new Date(), endDate: threeMonths, amount: "2990000" },
    { partnerId: 2, planId: planEnterprise.id, billingCycle: "yearly", status: "active", startDate: new Date(), endDate: oneYear, amount: "79900000" },
    { partnerId: 3, planId: planStarter.id, billingCycle: "monthly", status: "active", startDate: new Date(), endDate: sixMonths, amount: "990000" },
  ]);
  console.log("  ✓ Created partner subscriptions");

  // 3. Zones (for lots 1-5)
  console.log("🏗️ Creating parking zones...");
  const [zA1, zA2, zB1, zB2, zC1, zC2, zD1, zD2, zE1] = await db.insert(zonesTable).values([
    { lotId: 1, name: "Khu A - Tầng 1", floor: "1", zoneType: "indoor", capacity: 50, motorbikeCapacity: 0, carCapacity: 50 },
    { lotId: 1, name: "Khu B - Tầng 2", floor: "2", zoneType: "indoor", capacity: 80, motorbikeCapacity: 0, carCapacity: 80 },
    { lotId: 2, name: "Khu A - Tầng Hầm 1", floor: "B1", zoneType: "underground", capacity: 100, motorbikeCapacity: 20, carCapacity: 80 },
    { lotId: 2, name: "Khu B - Tầng Hầm 2", floor: "B2", zoneType: "underground", capacity: 80, motorbikeCapacity: 0, carCapacity: 80 },
    { lotId: 3, name: "Khu A - Ngoài Trời", floor: "1", zoneType: "outdoor", capacity: 60, motorbikeCapacity: 30, carCapacity: 30 },
    { lotId: 3, name: "Khu B - Tầng Hầm", floor: "B1", zoneType: "underground", capacity: 120, motorbikeCapacity: 0, carCapacity: 120 },
    { lotId: 4, name: "Khu A - Rooftop", floor: "R", zoneType: "rooftop", capacity: 45, motorbikeCapacity: 0, carCapacity: 45 },
    { lotId: 4, name: "Khu B - Tầng 1", floor: "1", zoneType: "indoor", capacity: 70, motorbikeCapacity: 10, carCapacity: 60 },
    { lotId: 5, name: "Khu A - Tầng Hầm", floor: "B1", zoneType: "underground", capacity: 200, motorbikeCapacity: 50, carCapacity: 150 },
  ]).returning();
  console.log(`  ✓ Created zones`);

  // 4. Parking Gates
  console.log("🚧 Creating parking gates...");
  const [g1entry, g1exit, g2entry, g2exit, g3entry, g3exit, g4entry, g5entry, g5exit] = await db.insert(parkingGatesTable).values([
    { lotId: 1, name: "Cổng Vào Chính", gateType: "entry", status: "open", ipAddress: "192.168.1.10" },
    { lotId: 1, name: "Cổng Ra Chính", gateType: "exit", status: "open", ipAddress: "192.168.1.11" },
    { lotId: 2, name: "Cổng Vào Tầng Hầm", gateType: "entry", status: "open", ipAddress: "192.168.2.10" },
    { lotId: 2, name: "Cổng Ra Tầng Hầm", gateType: "exit", status: "closed", ipAddress: "192.168.2.11" },
    { lotId: 3, name: "Cổng A", gateType: "both", status: "open", ipAddress: "192.168.3.10" },
    { lotId: 3, name: "Cổng B", gateType: "both", status: "open", ipAddress: "192.168.3.11" },
    { lotId: 4, name: "Cổng Chính", gateType: "both", status: "open", ipAddress: "192.168.4.10" },
    { lotId: 5, name: "Cổng Vào Vinhomes", gateType: "entry", status: "open", ipAddress: "192.168.5.10" },
    { lotId: 5, name: "Cổng Ra Vinhomes", gateType: "exit", status: "open", ipAddress: "192.168.5.11" },
  ]).returning();
  console.log("  ✓ Created gates");

  // 5. IoT Gateways
  console.log("📡 Creating IoT gateways...");
  await db.insert(iotGatewaysTable).values([
    { lotId: 1, name: "Gateway Vincom Đống Đa", serialNumber: "GW-VIN-001", ipAddress: "192.168.1.1", macAddress: "AA:BB:CC:DD:EE:01", firmwareVersion: "2.3.1", model: "ParkOS Edge v2", manufacturer: "ParkOS Technology", mqttTopic: "parkos/lot1/#", status: "online", connectedDevices: 8, cpuUsage: 23, memoryUsage: 45, temperature: 42, uptime: 86400, lastHeartbeat: new Date() },
    { lotId: 2, name: "Gateway Royal City", serialNumber: "GW-ROY-002", ipAddress: "192.168.2.1", macAddress: "AA:BB:CC:DD:EE:02", firmwareVersion: "2.3.1", model: "ParkOS Edge v2", manufacturer: "ParkOS Technology", mqttTopic: "parkos/lot2/#", status: "online", connectedDevices: 12, cpuUsage: 35, memoryUsage: 52, temperature: 45, uptime: 172800, lastHeartbeat: new Date() },
    { lotId: 3, name: "Gateway Lotte Center", serialNumber: "GW-LOT-003", ipAddress: "192.168.3.1", macAddress: "AA:BB:CC:DD:EE:03", firmwareVersion: "2.2.8", model: "ParkOS Edge v1", manufacturer: "ParkOS Technology", mqttTopic: "parkos/lot3/#", status: "error", connectedDevices: 6, cpuUsage: 78, memoryUsage: 85, temperature: 72, uptime: 3600, lastHeartbeat: new Date(Date.now() - 600000) },
    { lotId: 4, name: "Gateway Vinhomes Grand Park", serialNumber: "GW-VHP-004", ipAddress: "192.168.4.1", macAddress: "AA:BB:CC:DD:EE:04", firmwareVersion: "2.3.1", model: "ParkOS Edge v2", manufacturer: "ParkOS Technology", mqttTopic: "parkos/lot4/#", status: "online", connectedDevices: 10, cpuUsage: 18, memoryUsage: 38, temperature: 39, uptime: 604800, lastHeartbeat: new Date() },
    { lotId: 5, name: "Gateway Times City", serialNumber: "GW-TIM-005", ipAddress: "192.168.5.1", macAddress: "AA:BB:CC:DD:EE:05", firmwareVersion: "2.3.0", model: "ParkOS Edge v2", manufacturer: "ParkOS Technology", mqttTopic: "parkos/lot5/#", status: "offline", connectedDevices: 0, cpuUsage: 0, memoryUsage: 0, temperature: 0, uptime: 0, lastHeartbeat: new Date(Date.now() - 7200000) },
  ]);
  console.log("  ✓ Created IoT gateways");

  // 6. Cameras
  console.log("📷 Creating cameras...");
  await db.insert(camerasTable).values([
    { lotId: 1, zoneId: zA1.id, gateId: g1entry.id, name: "Camera Vào Chính - Vincom", streamUrl: "rtsp://192.168.1.20:554/stream1", rtspUrl: "rtsp://192.168.1.20:554/stream1", position: "entry", resolution: "1080p", fps: 25, aiEnabled: true, lprEnabled: true, nightVision: true, status: "online", ipAddress: "192.168.1.20", model: "Hikvision DS-TCG205", manufacturer: "Hikvision", lastOnline: new Date() },
    { lotId: 1, zoneId: zA2.id, gateId: g1exit.id, name: "Camera Ra Chính - Vincom", streamUrl: "rtsp://192.168.1.21:554/stream1", rtspUrl: "rtsp://192.168.1.21:554/stream1", position: "exit", resolution: "1080p", fps: 25, aiEnabled: true, lprEnabled: true, nightVision: true, status: "online", ipAddress: "192.168.1.21", model: "Hikvision DS-TCG205", manufacturer: "Hikvision", lastOnline: new Date() },
    { lotId: 1, zoneId: zA1.id, name: "Camera Giám Sát Khu A", streamUrl: "rtsp://192.168.1.22:554/stream1", position: "monitoring", resolution: "2K", fps: 15, aiEnabled: false, lprEnabled: false, nightVision: true, status: "online", ipAddress: "192.168.1.22", model: "Dahua IPC-HFW2831T", manufacturer: "Dahua", lastOnline: new Date() },
    { lotId: 2, zoneId: zB1.id, gateId: g2entry.id, name: "Camera Vào Tầng Hầm - Royal", streamUrl: "rtsp://192.168.2.20:554/stream1", position: "entry", resolution: "1080p", fps: 25, aiEnabled: true, lprEnabled: true, nightVision: true, status: "online", ipAddress: "192.168.2.20", model: "Hikvision DS-TCG205", manufacturer: "Hikvision", lastOnline: new Date() },
    { lotId: 2, zoneId: zB2.id, gateId: g2exit.id, name: "Camera Ra Tầng Hầm - Royal", streamUrl: "rtsp://192.168.2.21:554/stream1", position: "exit", resolution: "1080p", fps: 25, aiEnabled: true, lprEnabled: true, nightVision: true, status: "offline", ipAddress: "192.168.2.21", model: "Hikvision DS-TCG205", manufacturer: "Hikvision", lastOnline: new Date(Date.now() - 3600000) },
    { lotId: 3, zoneId: zC1.id, gateId: g3entry.id, name: "Camera Cổng A - Lotte", position: "entry", resolution: "4K", fps: 30, aiEnabled: true, lprEnabled: true, nightVision: true, status: "online", ipAddress: "192.168.3.20", model: "Dahua ITC215-PW6M", manufacturer: "Dahua", lastOnline: new Date() },
    { lotId: 3, zoneId: zC2.id, name: "Camera Tầng Hầm - Lotte", position: "monitoring", resolution: "1080p", fps: 15, aiEnabled: false, lprEnabled: false, nightVision: true, status: "error", ipAddress: "192.168.3.21", model: "Dahua IPC-HDW2831T", manufacturer: "Dahua", lastOnline: new Date(Date.now() - 1800000) },
    { lotId: 4, zoneId: zD1.id, gateId: g4entry.id, name: "Camera Cổng Chính - Vinhomes", position: "entry", resolution: "1080p", fps: 25, aiEnabled: true, lprEnabled: true, nightVision: true, status: "online", ipAddress: "192.168.4.20", model: "Hikvision DS-TCG205", manufacturer: "Hikvision", lastOnline: new Date() },
    { lotId: 5, zoneId: zE1.id, gateId: g5entry.id, name: "Camera Vào - Times City", position: "entry", resolution: "2K", fps: 25, aiEnabled: true, lprEnabled: true, nightVision: true, status: "online", ipAddress: "192.168.5.20", model: "Hikvision DS-2CD2T43G2-4I", manufacturer: "Hikvision", lastOnline: new Date() },
    { lotId: 5, zoneId: zE1.id, gateId: g5exit.id, name: "Camera Ra - Times City", position: "exit", resolution: "2K", fps: 25, aiEnabled: true, lprEnabled: true, nightVision: true, status: "online", ipAddress: "192.168.5.21", model: "Hikvision DS-2CD2T43G2-4I", manufacturer: "Hikvision", lastOnline: new Date() },
  ]);
  console.log("  ✓ Created cameras");

  // 7. Vehicles
  console.log("🚗 Creating vehicle registry...");
  const plates = [
    "30A-12345", "51B-67890", "29A-11111", "43C-22222", "92D-33333",
    "30F-44444", "51G-55555", "29H-66666", "36K-77777", "47L-88888",
    "51A-99999", "30B-10101", "29C-20202", "43D-30303", "92E-40404",
    "30G-50505", "51H-60606", "29K-70707", "36L-80808", "47M-90909",
  ];
  const owners = [
    { name: "Nguyễn Văn An", phone: "0901234567" }, { name: "Trần Thị Bình", phone: "0912345678" },
    { name: "Lê Hoàng Cương", phone: "0923456789" }, { name: "Phạm Thị Dung", phone: "0934567890" },
    { name: "Hoàng Văn Em", phone: "0945678901" }, { name: "Đỗ Thị Phương", phone: "0956789012" },
    { name: "Vũ Văn Giang", phone: "0967890123" }, { name: "Bùi Thị Hoa", phone: "0978901234" },
    { name: "Đinh Văn Khải", phone: "0989012345" }, { name: "Mai Thị Lan", phone: "0990123456" },
    { name: "Phan Văn Minh", phone: "0901234568" }, { name: "Ngô Thị Nga", phone: "0912345679" },
    { name: "Dương Văn Oanh", phone: "0923456780" }, { name: "Trịnh Thị Phúc", phone: "0934567891" },
    { name: "Lý Văn Quang", phone: "0945678902" }, { name: "Hồ Thị Rồng", phone: "0956789013" },
    { name: "Cao Văn Sơn", phone: "0967890124" }, { name: "Kiều Thị Thủy", phone: "0978901235" },
    { name: "Tô Văn Uy", phone: "0989012346" }, { name: "Lưu Thị Vân", phone: "0990123457" },
  ];
  const brands = ["Toyota", "Honda", "Mazda", "Ford", "Hyundai", "Kia", "Mercedes", "BMW", "Vinfast", "Mitsubishi"];
  const colors = ["Trắng", "Đen", "Bạc", "Xám", "Đỏ", "Xanh", "Vàng", "Nâu"];
  const types = ["car", "car", "car", "motorbike", "car", "car", "motorbike", "car", "car", "car"];

  await db.insert(vehiclesTable).values(plates.map((plate, i) => ({
    plateNumber: plate, vehicleType: (types[i % types.length] as any) || "car",
    ownerName: owners[i].name, ownerPhone: owners[i].phone,
    brand: brands[i % brands.length], color: colors[i % colors.length],
    isBlacklisted: i === 3 || i === 11,
  })));

  // Blacklist entries
  await db.insert(vehicleBlacklistTable).values([
    { plateNumber: "43C-22222", reason: "Trốn phí bãi xe nhiều lần - nợ 850,000đ", lotId: 2, partnerId: 1 },
    { plateNumber: "30B-10101", reason: "Gây gổ với nhân viên, vi phạm nội quy", lotId: 1, partnerId: 1 },
  ]);
  console.log("  ✓ Created vehicles and blacklist");

  // 8. LPR Logs (recent activity)
  const now = Date.now();
  const eventTypes = ["entry", "exit", "entry", "exit", "entry"];
  const lprPlates = ["30A-12345", "51B-67890", "29A-11111", "92D-33333", "30F-44444", "51G-55555", "30B-10101", "29C-20202"];
  await db.insert(lprLogsTable).values(Array.from({ length: 20 }, (_, i) => ({
    cameraId: (i % 9) + 1, lotId: (i % 5) + 1,
    plateNumber: lprPlates[i % lprPlates.length],
    confidence: 85 + Math.floor(Math.random() * 14),
    eventType: eventTypes[i % eventTypes.length],
    processedAt: new Date(now - i * 300000),
  })));
  console.log("  ✓ Created LPR logs");

  // 9. Tickets (realistic parking tickets)
  const ticketPlates = ["30A-12345", "51B-67890", "29A-11111", "30F-44444", "51G-55555", "29C-20202", "43D-30303", "92E-40404"];
  const ticketData = [];
  for (let i = 0; i < 30; i++) {
    const entryTime = new Date(now - (i + 1) * 1800000);
    const isCompleted = i > 10;
    const exitTime = isCompleted ? new Date(entryTime.getTime() + Math.floor(Math.random() * 14400000) + 1800000) : null;
    const durMin = exitTime ? Math.ceil((exitTime.getTime() - entryTime.getTime()) / 60000) : null;
    const fee = durMin ? String(Math.ceil(durMin / 60) * (i % 3 === 0 ? 5000 : 10000)) : null;
    const date = entryTime.toISOString().slice(0, 10).replace(/-/g, "");
    const rand = (10000 + i).toString();
    ticketData.push({
      ticketNumber: `TK${date}${rand}`, lotId: (i % 5) + 1, partnerId: [1, 1, 2, 3, 2][i % 5],
      plateNumber: ticketPlates[i % ticketPlates.length],
      vehicleType: i % 4 === 0 ? "motorbike" : "car",
      ticketType: (["hourly", "daily", "hourly", "hourly", "monthly"] as const)[i % 5],
      entryGateId: (i % 9) + 1,
      exitGateId: isCompleted ? (i % 9) + 1 : null,
      entryTime, exitTime, durationMinutes: durMin, feeAmount: fee,
      paymentMethod: isCompleted ? (["cash", "qr", "card", "wallet"] as const)[i % 4] : null,
      paymentStatus: isCompleted ? "paid" : "pending",
      status: (isCompleted ? "completed" : "active") as any,
    });
  }
  await db.insert(ticketsTable).values(ticketData);
  console.log("  ✓ Created parking tickets");

  // 10. Alerts
  console.log("🚨 Creating system alerts...");
  await db.insert(alertsTable).values([
    { lotId: 3, cameraId: 7, alertType: "camera_offline", severity: "high", message: "Camera Tầng Hầm - Lotte bị mất kết nối", details: "Không nhận được heartbeat trong 30 phút", status: "open" },
    { lotId: 3, alertType: "gateway_high_cpu", severity: "critical", message: "Gateway Lotte Center - CPU quá tải 78%", details: "CPU: 78%, Memory: 85%, Nhiệt độ: 72°C", status: "acknowledged" },
    { lotId: 5, alertType: "gateway_offline", severity: "critical", message: "Gateway Times City mất kết nối", details: "Offline từ 2 giờ trước, toàn bộ thiết bị không phản hồi", status: "open" },
    { lotId: 2, deviceId: 3, alertType: "barrier_error", severity: "medium", message: "Cổng Ra Tầng Hầm Royal City - lỗi motor", details: "Barrier không mở sau 3 lần thử", status: "open" },
    { lotId: 1, alertType: "capacity_warning", severity: "low", message: "Bãi Vincom Đống Đa đạt 90% công suất", details: "Còn 13/130 chỗ trống", status: "resolved" },
    { lotId: 4, alertType: "lpr_accuracy_low", severity: "medium", message: "Tỷ lệ nhận diện LPR giảm xuống 87%", details: "Camera Vinhomes - độ chính xác thấp hơn ngưỡng 90%", status: "open" },
    { partnerId: 2, alertType: "subscription_expiring", severity: "low", message: "Gói Enterprise Partner Hà Nội Parking sắp hết hạn", details: "Còn 15 ngày nữa hết hạn", status: "open" },
  ]);
  console.log("  ✓ Created alerts");

  // 11. System Logs
  await db.insert(systemLogsTable).values([
    { userId: 1, action: "APPROVE_PARTNER", module: "partners", entityType: "partner", entityId: 1, details: "Duyệt đối tác Hà Nội Parking JSC", level: "info" },
    { userId: 1, action: "APPROVE_LOT", module: "parking-lots", entityType: "lot", entityId: 1, details: "Duyệt bãi xe Vincom Đống Đa", level: "info" },
    { userId: 2, action: "ADD_DEVICE", module: "devices", entityType: "device", entityId: 1, details: "Thêm camera LPR vào bãi Royal City", level: "info" },
    { userId: 1, action: "UPDATE_SUBSCRIPTION", module: "subscriptions", entityType: "subscription", entityId: 2, details: "Nâng cấp gói Enterprise cho Saigon Auto Corp", level: "info" },
    { userId: 3, action: "BLACKLIST_PLATE", module: "vehicles", entityType: "vehicle", details: "Thêm biển 43C-22222 vào danh sách đen", level: "warning" },
    { userId: 1, action: "RESOLVE_ALERT", module: "alerts", entityType: "alert", entityId: 5, details: "Xử lý cảnh báo công suất Vincom", level: "info" },
    { userId: 2, action: "LOGIN", module: "auth", details: "Đăng nhập hệ thống", ipAddress: "192.168.1.100", level: "info" },
    { userId: 1, action: "REJECT_PARTNER", module: "partners", entityType: "partner", details: "Từ chối đăng ký - thiếu giấy tờ pháp lý", level: "warning" },
  ]);
  console.log("  ✓ Created system logs");

  // 12. Device logs
  await db.insert(deviceLogsTable).values([
    { deviceId: 1, eventType: "heartbeat", message: "Device online - CPU: 12%, Mem: 34%", level: "info" },
    { deviceId: 2, eventType: "barrier_open", message: "Barrier mở - xe 30A-12345 vào", level: "info" },
    { deviceId: 3, eventType: "barrier_error", message: "Motor lỗi - không phản hồi lệnh mở", level: "error" },
    { deviceId: 4, eventType: "firmware_update", message: "Đã cập nhật firmware v2.3.1", level: "info" },
    { deviceId: 5, eventType: "offline", message: "Thiết bị mất kết nối đột ngột", level: "error" },
    { deviceId: 6, eventType: "camera_reconnect", message: "Camera kết nối lại sau 2 phút", level: "warning" },
  ]);
  console.log("  ✓ Created device logs");

  // 13. Notifications
  await db.insert(notificationsTable).values([
    { userId: 1, title: "Cảnh báo: Gateway Times City offline", message: "Gateway IoT tại bãi Times City mất kết nối từ 2 giờ trước. Cần kiểm tra ngay.", type: "alert", isRead: 0 },
    { userId: 1, title: "Đối tác mới đăng ký", message: "Có 2 đối tác mới đang chờ duyệt: Tân Bình Parking, Quận 7 Auto Park", type: "info", isRead: 0 },
    { userId: 1, title: "Bãi xe mới chờ duyệt", message: "3 bãi xe mới đang chờ phê duyệt từ các đối tác", type: "info", isRead: 1 },
    { userId: 1, title: "Doanh thu tháng tốt", message: "Doanh thu tháng này tăng 23% so với tháng trước - đạt 2.4 tỷ đồng", type: "success", isRead: 1 },
    { userId: 1, title: "Camera Lotte offline", message: "Camera giám sát tầng hầm Lotte Center mất kết nối cần xử lý", type: "warning", isRead: 0 },
  ]);
  console.log("  ✓ Created notifications");

  console.log("\n✅ Enterprise seed data created successfully!");
  console.log("📊 Summary:");
  console.log("   - 4 subscription plans");
  console.log("   - 3 partner subscriptions");
  console.log("   - 9 parking zones");
  console.log("   - 9 parking gates");
  console.log("   - 5 IoT gateways");
  console.log("   - 10 cameras");
  console.log("   - 20 vehicles (2 blacklisted)");
  console.log("   - 20 LPR logs");
  console.log("   - 30 parking tickets");
  console.log("   - 7 alerts");
  console.log("   - 8 system logs");
  console.log("   - 6 device logs");
  console.log("   - 5 notifications");
  process.exit(0);
}

function assertDevelopmentSeedEnvironment() {
  if (process.env.NODE_ENV !== "development") {
    throw new Error("Development/sample seed commands require NODE_ENV=development.");
  }
}

seed().catch(err => { console.error("❌ Seed failed:", err); process.exit(1); });
