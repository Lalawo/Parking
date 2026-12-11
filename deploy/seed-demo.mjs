// Demo data for a deployed ParkOS, on request: DEMO_DATA=1 adds it, DEMO_DATA=remove deletes it again.
// Every record is marked: partners have partner_code DEMO-xx and a "[DEMO]" name, lots have simulation_code DEMO-n,
// plates start with "DM", ticket numbers with "DEMO-", customers' source_key with "demo:". Existing data is never changed.
// Adding twice does nothing; removing only touches marked records and stops (rolls back) if real records point at them.
import { createRequire } from "node:module";

const mode = String(process.env.DEMO_DATA ?? "").trim().toLowerCase();
if (!["1", "true", "remove"].includes(mode)) process.exit(0);

const require = createRequire(process.env.DEMO_DB_PACKAGE ?? "/app/lib/db/package.json");
const pg = require("pg");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
const tag = "==> Dữ liệu demo:";

// Deterministic pseudo-random numbers, so every deploy produces the same demo set.
let seed = 20261212;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (items) => items[Math.floor(rand() * items.length)];

const PARTNERS = [
  { code: "DEMO-01", name: "[DEMO] Công ty Bãi Xe Minh An", city: "Hà Nội", tax: "0109990001", contact: "Nguyễn Minh An", phone: "0909000001", email: "demo-minhan@parkos.demo", commission: "10" },
  { code: "DEMO-02", name: "[DEMO] Saigon Smart Parking", city: "TP. Hồ Chí Minh", tax: "0319990002", contact: "Trần Thu Hà", phone: "0909000002", email: "demo-sgsp@parkos.demo", commission: "12" },
];
const LOTS = [
  { partner: 0, name: "[DEMO] Bãi xe Tòa nhà Minh An Tower", address: "88 Láng Hạ, Đống Đa", lat: "21.0136", lng: "105.8126", capacity: 400, moto: 300, car: 100, payment: "cash_qr", perDay: 22 },
  { partner: 0, name: "[DEMO] Bãi xe TTTM Minh An Plaza", address: "25 Trần Duy Hưng, Cầu Giấy", lat: "21.0069", lng: "105.7985", capacity: 650, moto: 450, car: 200, payment: "cash_qr", perDay: 30 },
  { partner: 1, name: "[DEMO] Bãi xe Bệnh viện Sài Gòn Xanh", address: "120 Nguyễn Văn Cừ, Quận 5", lat: "10.7570", lng: "106.6820", capacity: 300, moto: 250, car: 50, payment: "cash", perDay: 18 },
  { partner: 1, name: "[DEMO] Bãi xe Chung cư Riverside", address: "15 Tôn Đức Thắng, Quận 1", lat: "10.7769", lng: "106.7069", capacity: 250, moto: 180, car: 70, payment: "cash_qr", perDay: 14 },
];
const CUSTOMERS = [
  ["Phạm Văn Hùng", "0988000101", "car"], ["Lê Thị Mai", "0988000102", "motorbike"], ["Hoàng Đức Long", "0988000103", "car"],
  ["Vũ Thị Lan", "0988000104", "motorbike"], ["Đặng Quốc Bảo", "0988000105", "car"], ["Bùi Thanh Tâm", "0988000106", "motorbike"],
  ["Ngô Gia Huy", "0988000107", "car"], ["Đỗ Phương Linh", "0988000108", "motorbike"],
];
const FEES = { motorbike: 5000, car: 30000, truck: 50000 };
const DAYS = 30;

const plate = (type, n) => type === "motorbike" ? `DM${String(10 + (n % 80)).padStart(2, "0")}-${String(10000 + n).slice(-5)}` : `DM${String(30 + (n % 60)).padStart(2, "0")}A-${String(10000 + n).slice(-5)}`;

async function insertRows(table, columns, rows) {
  for (let start = 0; start < rows.length; start += 500) {
    const chunk = rows.slice(start, start + 500);
    const values = [];
    const tuples = chunk.map((row) => `(${row.map((value) => { values.push(value); return `$${values.length}`; }).join(", ")})`);
    await client.query(`INSERT INTO ${table} (${columns.join(", ")}) VALUES ${tuples.join(", ")}`, values);
  }
}

async function add() {
  const existing = await client.query("SELECT count(*)::int AS n FROM partners WHERE partner_code LIKE 'DEMO-%'");
  if (existing.rows[0].n > 0) {
    console.log(`${tag} đối tác, bãi, lượt xe demo đã có sẵn, không thêm lại.`);
    const { rows } = await client.query("SELECT id, partner_id AS \"partnerId\", simulation_code AS code, name FROM parking_lots WHERE simulation_code LIKE 'DEMO-%' ORDER BY simulation_code");
    await addDevices(rows.map((row) => ({ id: row.id, partnerId: row.partnerId, code: row.code, name: row.name })));
    return false;
  }

  const partnerIds = [];
  for (const partner of PARTNERS) {
    const { rows } = await client.query(
      `INSERT INTO partners (partner_code, company_name, tax_code, address, city, contact_person, phone, email, commission_rate, status, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', 'Dữ liệu demo, xóa bằng DEMO_DATA=remove') RETURNING id`,
      [partner.code, partner.name, partner.tax, `Địa chỉ demo, ${partner.city}`, partner.city, partner.contact, partner.phone, partner.email, partner.commission]);
    partnerIds.push(rows[0].id);
  }
  const lots = [];
  for (const lot of LOTS) {
    const partnerId = partnerIds[lot.partner];
    const { rows } = await client.query(
      `INSERT INTO parking_lots (name, address, city, partner_id, capacity, motorbike_capacity, car_capacity, payment_mode, entry_lane_count, exit_lane_count,
         opening_hour, closing_hour, status, simulation_code, latitude, longitude, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 2, 2, '05:30', '23:30', 'active', $11, $9, $10, 'Dữ liệu demo') RETURNING id`,
      [lot.name, lot.address, PARTNERS[lot.partner].city, partnerId, lot.capacity, lot.moto, lot.car, lot.payment, lot.lat, lot.lng, `DEMO-${lots.length + 1}`]);
    lots.push({ ...lot, id: rows[0].id, partnerId, code: `DEMO-${lots.length + 1}` });
  }

  // Customers with a registered vehicle and a monthly pass.
  const today = new Date();
  const isoDate = (date) => date.toISOString().slice(0, 10);
  for (const [index, [name, phone, type]] of CUSTOMERS.entries()) {
    const lot = lots[index % lots.length];
    const { rows } = await client.query(
      "INSERT INTO customers (customer_kind, name, phone, source_key) VALUES ('identified', $1, $2, $3) RETURNING id", [name, phone, `demo:${phone}`]);
    const customerId = rows[0].id;
    const vehiclePlate = plate(type, 900 + index);
    await client.query(
      "INSERT INTO vehicles (plate_number, vehicle_type, owner_name, owner_phone, customer_id, partner_id, notes) VALUES ($1, $2, $3, $4, $5, $6, 'Dữ liệu demo')",
      [vehiclePlate, type, name, phone, customerId, lot.partnerId]);
    const starts = new Date(today.getTime() - (10 + index * 3) * 86400000);
    const expires = new Date(starts.getTime() + 30 * 86400000);
    await client.query(
      `INSERT INTO tickets (ticket_number, lot_id, partner_id, plate_number, vehicle_type, ticket_type, status, owner_name, owner_phone, customer_id,
         monthly_fee, starts_at, expires_at, membership_status, payment_status, notes)
       VALUES ($1, $2, $3, $4, $5, 'monthly', 'active', $6, $7, $8, $9, $10, $11, 'active', 'paid', 'Vé tháng demo')`,
      [`DEMO-VT-${String(index + 1).padStart(4, "0")}`, lot.id, lot.partnerId, vehiclePlate, type, name, phone, customerId,
        type === "car" ? 1200000 : 150000, isoDate(starts), isoDate(expires)]);
  }

  // Parking sessions and their payments over the last 30 days, plus vehicles still inside.
  let counter = 0;
  let sessionCount = 0;
  let transactionCount = 0;
  const now = Date.now();
  for (const lot of lots) {
    const sessions = [];
    for (let day = DAYS; day >= 0; day -= 1) {
      const visits = day === 0 ? Math.round(lot.perDay * 0.4) : Math.round(lot.perDay * (0.7 + rand() * 0.6));
      for (let visit = 0; visit < visits; visit += 1) {
        const type = rand() < 0.7 ? "motorbike" : rand() < 0.93 ? "car" : "truck";
        const midnight = new Date(now - day * 86400000); midnight.setUTCHours(-7, 0, 0, 0); // 00:00 Vietnam time
        const entry = new Date(midnight.getTime() + (6 * 60 + Math.floor(rand() * 15 * 60)) * 60000);
        const minutes = 15 + Math.floor(rand() * 300);
        const exit = new Date(entry.getTime() + minutes * 60000);
        if (entry.getTime() > now) continue;
        const inside = exit.getTime() > now || (now - entry.getTime() < 24 * 3600000 && rand() < 0.35);
        const blocks = Math.max(1, Math.ceil(minutes / 240));
        const fee = FEES[type] * blocks;
        const method = lot.payment === "cash" ? "cash" : rand() < 0.65 ? "cash" : "qr";
        counter += 1;
        sessions.push({ plate: plate(type, counter), type, entry, exit: inside ? null : exit, minutes, fee, method, inside });
      }
    }
    // Insert sessions one batch at a time and keep their ids in order.
    const ids = [];
    for (let start = 0; start < sessions.length; start += 500) {
      const chunk = sessions.slice(start, start + 500);
      const values = [];
      const tuples = chunk.map((session) => {
        const row = [session.plate, session.type, lot.id, session.entry, session.exit, session.inside ? null : session.minutes,
          session.inside ? null : session.fee, session.inside ? null : session.method, session.inside ? "active" : "completed"];
        return `(${row.map((value) => { values.push(value); return `$${values.length}`; }).join(", ")})`;
      });
      const { rows } = await client.query(
        `INSERT INTO parking_sessions (plate_number, vehicle_type, lot_id, entry_time, exit_time, duration, fee, payment_method, status)
         VALUES ${tuples.join(", ")} RETURNING id`, values);
      ids.push(...rows.map((row) => row.id));
    }
    sessionCount += sessions.length;
    const payments = [];
    sessions.forEach((session, index) => {
      if (session.inside) return;
      const roll = rand();
      const ageHours = (now - session.exit.getTime()) / 3600000;
      const status = roll < 0.015 ? "failed" : roll < 0.025 ? "refunded" : roll < 0.035 && ageHours < 24 ? "pending" : "succeeded";
      payments.push([ids[index], lot.id, lot.partnerId, session.fee.toFixed(2), session.method, status,
        session.method === "qr" && status !== "failed" ? `DEMO-QR-${ids[index]}` : null,
        status === "failed" ? "Khách hủy thanh toán (demo)" : null,
        status === "refunded" ? session.exit : null, session.exit, session.exit]);
    });
    await insertRows("transactions", ["session_id", "lot_id", "partner_id", "amount", "payment_method", "status", "provider_payment_id",
      "failure_reason", "refunded_at", "created_at", "updated_at"], payments);
    transactionCount += payments.length;
  }
  await addDevices(lots);
  console.log(`${tag} ĐÃ THÊM ${PARTNERS.length} đối tác, ${LOTS.length} bãi, ${CUSTOMERS.length} khách vé tháng, `
    + `${sessionCount} lượt xe, ${transactionCount} giao dịch (${DAYS} ngày gần nhất). Tất cả mang nhãn [DEMO] / DEMO-.`);
  return true;
}


// ───────────── 10 · ANPR & Device Management ─────────────
// A consistent sample of how equipment is declared. Naming rules (also in deploy/prebuilt/README.md):
//   device id  {SITE}-{LANE}-{TYPE}      DM1-IN01-CAM, DM1-OUT02-BAR   (SITE = DM1…DM4, LANE = IN01/IN02/OUT01/OUT02)
//   name       {Loại} · {Làn}            "Camera ANPR · Làn vào 01"
//   serial     {HÃNG}-{MODEL}-{yyMM}{nnn} HIK-TCM403-2611001
//   IP         10.{site}.{lane}.{slot}   lane 1–2 vào, 11–12 ra; slot 11 camera, 21 controller/barie, 31 đầu đọc, 41 cảm biến
const BRANDS = [
  { code: "BR-HIKVISION", name: "Hikvision", country: "Trung Quốc", categories: ["Camera", "ANPR engine"], website: "https://www.hikvision.com", support: "1900 xxxx (đại lý)" },
  { code: "BR-DAHUA", name: "Dahua", country: "Trung Quốc", categories: ["Camera"], website: "https://www.dahuasecurity.com", support: "Đại lý khu vực" },
  { code: "BR-ZKTECO", name: "ZKTeco", country: "Trung Quốc", categories: ["Barrier", "Controller", "Card reader"], website: "https://www.zkteco.com", support: "Đại lý khu vực" },
  { code: "BR-NORTECH", name: "Nortech", country: "Anh", categories: ["Loop sensor"], website: "https://www.nortechcontrol.com", support: "Nhà phân phối" },
  { code: "BR-HONEYWELL", name: "Honeywell", country: "Mỹ", categories: ["QR / barcode scanner"], website: "https://www.honeywell.com", support: "Nhà phân phối" },
  { code: "BR-XPRINTER", name: "Xprinter", country: "Trung Quốc", categories: ["QR / barcode scanner"], website: "https://www.xprintertech.com", support: "Đại lý khu vực" },
  { code: "BR-ADVANTECH", name: "Advantech", country: "Đài Loan", categories: ["Gateway", "Edge computer"], website: "https://www.advantech.com", support: "Nhà phân phối" },
];
/** One model per role, as registered in the compatibility catalog. */
const MODELS = {
  anpr: { vendor: "Hikvision", model: "iDS-TCM403-GIR", type: "lpr_camera", short: "HIK-TCM403", connection: "LAN", networked: true, protocol: "ONVIF", protocols: ["ONVIF", "RTSP"], firmware: "5.7.3", fwMin: "5.5.0", category: "Camera", typeCode: "DT-ANPR" },
  // Barriers follow the lane screen (Gắn camera & barie vào làn): model = loại barie, connection = cách mở barie.
  barrier: { vendor: "ZKTeco", model: "boom_straight", type: "barrier", short: "ZK-BG1000", connection: "network_controller", protocol: "network_controller", protocols: ["network_controller"], firmware: "2.1.0", fwMin: "2.0.0", category: "Barrier", typeCode: "DT-BARRIER", networked: true },
  loop: { vendor: "Nortech", model: "PD132", type: "sensor", short: "NT-PD132", connection: "GPIO", protocol: "Digital I-O / tiếp điểm khô", protocols: ["Digital I-O / tiếp điểm khô"], firmware: "1.4.0", fwMin: "1.0.0", category: "Loop sensor", typeCode: "DT-LOOP" },
  ticket: { vendor: "Xprinter", model: "XP-Q838L", type: "ticket_machine", short: "XP-Q838L", connection: "LAN", networked: true, protocol: "TCP/IP socket", protocols: ["TCP/IP socket", "ESC/POS"], firmware: "3.0.2", fwMin: "3.0.0", category: "QR / barcode scanner", typeCode: "DT-TICKET" },
  qr: { vendor: "Honeywell", model: "HF680", type: "qr_scanner", short: "HW-HF680", connection: "USB", protocol: "USB HID", protocols: ["USB HID"], firmware: "1.2.5", fwMin: "1.2.0", category: "QR / barcode scanner", typeCode: "DT-QR" },
};
const LANES = [
  { code: "IN01", label: "Làn vào 01", direction: "entry", index: 1, net: 1 }, { code: "IN02", label: "Làn vào 02", direction: "entry", index: 2, net: 2 },
  { code: "OUT01", label: "Làn ra 01", direction: "exit", index: 1, net: 11 }, { code: "OUT02", label: "Làn ra 02", direction: "exit", index: 2, net: 12 },
];
/** The system's lane key, as shown on the lane screens and used by staff lane assignments. */
const laneKey = (lot, lane) => `${lot.id}:${lane.direction}:${lane.index}`;
const ROLE_LABEL = { anpr: "Camera ANPR", barrier: "Barie", loop: "Cảm biến vòng từ", ticket: "Máy phát vé", qr: "Đầu đọc QR" };
const ROLE_CODE = { anpr: "CAM", barrier: "BAR", loop: "LOOP", ticket: "TKT", qr: "QR" };
/** A few devices that are not online, so the monitoring and alert screens have something to show. */
const ODD_STATUS = {
  "DM1-IN02-CAM": "error", "DM1-OUT01-LOOP": "maintenance", "DM2-OUT02-QR": "offline", "DM2-IN01-TKT": "maintenance",
  "DM3-IN01-BAR": "offline", "DM3-OUT02-CAM": "offline", "DM4-OUT01-BAR": "error", "DM4-IN02-LOOP": "offline",
};
const ROLE_SLOT = { anpr: 11, barrier: 21, loop: 41, ticket: 31, qr: 31 };

async function addDevices(lots) {
  if (!lots.length) return;
  const lotIds = lots.map((lot) => lot.id);
  // Current sample = demo devices already wired to the lanes (lane_code is the system lane key "lotId:entry:1").
  const marker = await client.query("SELECT count(*)::int AS n FROM devices WHERE lot_id = ANY($1) AND device_id LIKE 'DM_-%' AND lane_code LIKE '%:%'", [lotIds]);
  if (marker.rows[0].n > 0) { console.log(`${tag} thiết bị demo đã có sẵn, không thêm lại.`); return; }
  // Earlier demo versions: replace them with the full sample.
  await removeDevices(lotIds, false);
  const now = Date.now();
  const minutesAgo = (minutes) => new Date(now - minutes * 60000);
  const site = (lot) => `DM${lot.code.split("-")[1]}`;
  const siteNo = (lot) => Number(lot.code.split("-")[1]);
  let serialNo = 0;
  const serial = (short) => `${short}-2611${String(++serialNo).padStart(3, "0")}`;

  // Brands (master data) and the compatibility catalog.
  const brandIds = {};
  for (const brand of BRANDS) {
    const { rows } = await client.query(
      `INSERT INTO platform_master_records (module_key, code, name, status, attributes) VALUES ('device-brand', $1, $2, 'active', $3)
       ON CONFLICT (module_key, code) DO UPDATE SET module_key = EXCLUDED.module_key RETURNING id`,
      [brand.code, brand.name, JSON.stringify({ country: brand.country, categories: brand.categories, website: brand.website, supportContact: brand.support, demo: true })]);
    brandIds[brand.name] = rows[0].id;
  }
  for (const model of Object.values(MODELS)) {
    const found = await client.query("SELECT id FROM device_model_catalog WHERE lower(manufacturer) = lower($1) AND lower(model) = lower($2) AND device_type = $3", [model.vendor, model.model, model.type]);
    if (found.rowCount) continue;
    await client.query(
      `INSERT INTO device_model_catalog (manufacturer, model, device_type, connection_types, protocols, firmware_min, documentation_reference, active)
       VALUES ($1, $2, $3, $4, $5, $6, 'Dữ liệu demo · thay bằng tài liệu của hãng', true)`,
      [model.vendor, model.model, model.type, JSON.stringify([model.connection]), JSON.stringify(model.protocols), model.fwMin]);
  }

  // Lane equipment, an overview CCTV, a gateway and a Local Core per lot.
  const devices = [];
  const warranty = [];
  for (const lot of lots) {
    for (const lane of LANES) {
      const roles = ["anpr", "barrier", "loop", lane.direction === "entry" ? "ticket" : "qr"];
      for (const role of roles) {
        const model = MODELS[role];
        const status = ODD_STATUS[`${site(lot)}-${lane.code}-${ROLE_CODE[role]}`] ?? "online";
        const ip = model.networked ? `10.${siteNo(lot)}.${lane.net}.${ROLE_SLOT[role]}` : null;
        const deviceSerial = serial(model.short);
        devices.push({ lot, lane, role, status, row: [`${site(lot)}-${lane.code}-${ROLE_CODE[role]}`, `${ROLE_LABEL[role]} · ${lane.label}`, model.type, lot.id,
          model.vendor, model.model, deviceSerial, ip, model.networked ? ({ anpr: 80, ticket: 9100 }[role] ?? null) : null, model.connection, model.protocol,
          laneKey(lot, lane), lane.direction, model.firmware, status, status === "online" ? minutesAgo(1 + Math.floor(rand() * 5)) : minutesAgo(60 + Math.floor(rand() * 600))] });
        warranty.push({ serial: deviceSerial, name: `${ROLE_LABEL[role]} · ${lane.label} · ${site(lot)}`, model, lot });
      }
    }
  }
  // One gate per lane, the same record the API's lane screens use (it creates the same ones at start-up if missing).
  const gates = new Map();
  for (const lot of lots) {
    for (const lane of LANES) {
      const key = laneKey(lot, lane);
      const found = await client.query("SELECT id FROM parking_gates WHERE lot_id = $1 AND lane_key = $2 LIMIT 1", [lot.id, key]);
      const id = found.rowCount ? found.rows[0].id : (await client.query(
        `INSERT INTO parking_gates (lot_id, name, gate_type, status, lane_key, notes) VALUES ($1, $2, $3, 'open', $4, 'Tự tạo theo cấu hình số làn của bãi.') RETURNING id`,
        [lot.id, lane.direction === "entry" ? `Làn vào ${lane.index}` : `Làn ra ${lane.index}`, lane.direction, key])).rows[0].id;
      gates.set(key, id);
    }
  }
  const inserted = [];
  for (const device of devices) {
    const { rows } = await client.query(
      `INSERT INTO devices (device_id, name, type, lot_id, vendor, model, serial_number, ip_address, port, connection_type, protocol, lane_code, lane_direction,
         firmware_version, status, last_online) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`, device.row);
    inserted.push({ ...device, id: rows[0].id });
  }

  const cameraIds = [];
  for (const lot of lots) {
    for (const device of inserted.filter((item) => item.lot === lot && item.role === "anpr")) {
      const ip = device.row[7];
      const { rows } = await client.query(
        `INSERT INTO cameras (device_id, lot_id, name, rtsp_url, position, resolution, fps, ai_enabled, lpr_enabled, night_vision, status, ip_address, model, manufacturer, last_online)
         VALUES ($1, $2, $3, $4, $5, '1080p', 25, true, true, true, $6, $7, $8, 'Hikvision', $9) RETURNING id`,
        [device.id, lot.id, device.row[1], `rtsp://${ip}:554/Streaming/Channels/101`, device.lane.direction, device.status === "online" ? "online" : device.status === "maintenance" ? "maintenance" : "offline",
          ip, MODELS.anpr.model, device.row[15]]);
      cameraIds.push({ id: rows[0].id, lot, lane: device.lane });
      await client.query("UPDATE cameras SET gate_id = $1 WHERE id = $2", [gates.get(laneKey(lot, device.lane)), rows[0].id]);
      await client.query("UPDATE parking_gates SET camera_id = $1 WHERE id = $2", [rows[0].id, gates.get(laneKey(lot, device.lane))]);
    }
    for (const barrier of inserted.filter((item) => item.lot === lot && item.role === "barrier")) {
      await client.query("UPDATE parking_gates SET device_id = $1 WHERE id = $2", [barrier.id, gates.get(laneKey(lot, barrier.lane))]);
    }
    // The API's placeholder "manual" barriers are no longer needed once a real barrier is on the lane.
    await client.query(
      `DELETE FROM devices d WHERE d.lot_id = $1 AND d.device_id LIKE 'LOT-%-BARRIER-OUT-%'
         AND NOT EXISTS (SELECT 1 FROM parking_gates g WHERE g.device_id = d.id)
         AND NOT EXISTS (SELECT 1 FROM exit_authorizations e WHERE e.controller_device_id = d.id)
         AND NOT EXISTS (SELECT 1 FROM card_readers c WHERE c.device_id = d.id)`, [lot.id]);
    const cctvIp = `10.${siteNo(lot)}.0.11`;
    await client.query(
      `INSERT INTO cameras (lot_id, gate_id, name, rtsp_url, position, resolution, fps, ai_enabled, lpr_enabled, night_vision, status, ip_address, model, manufacturer, last_online)
       VALUES ($1, $2, $3, $4, 'overview', '2K', 15, false, false, true, 'online', $5, 'IPC-HFW2441S', 'Dahua', $6)`,
      [lot.id, gates.get(laneKey(lot, LANES[0])), `Camera toàn cảnh · ${site(lot)}`, `rtsp://${cctvIp}:554/cam/realmonitor?channel=1&subtype=0`, cctvIp, minutesAgo(2)]);
    await client.query(
      `INSERT INTO iot_gateways (lot_id, name, serial_number, ip_address, mac_address, firmware_version, model, manufacturer, mqtt_topic, status, connected_devices,
         cpu_usage, memory_usage, temperature, uptime, last_heartbeat)
       VALUES ($1, $2, $3, $4, $5, '1.8.2', 'ECU-1051', 'Advantech', $6, $7, $8, $9, $10, $11, $12, $13)`,
      [lot.id, `${site(lot)}-GW-01 · Gateway thiết bị`, `ADV-ECU1051-2611${String(900 + siteNo(lot))}`, `10.${siteNo(lot)}.0.2`,
        `00:D0:C9:6${siteNo(lot)}:1A:0${siteNo(lot)}`, `parkos/${site(lot).toLowerCase()}/gw01`, siteNo(lot) === 3 ? "offline" : "online",
        inserted.filter((item) => item.lot === lot).length, 18 + Math.floor(rand() * 40), 35 + Math.floor(rand() * 30), 42 + Math.floor(rand() * 15),
        86400 * (3 + Math.floor(rand() * 20)), siteNo(lot) === 3 ? minutesAgo(180) : minutesAgo(1)]);
    await client.query(
      `INSERT INTO local_installations (lot_id, name, software_version, last_heartbeat_at, last_sync_at, offline_access_mode)
       VALUES ($1, $2, $3, $4, $5, 'cached_valid_passes')`,
      [lot.id, `${site(lot)}-EDGE-01 · Local Core`, siteNo(lot) === 4 ? "2.3.0" : "2.4.1", minutesAgo(siteNo(lot) === 3 ? 180 : 1), minutesAgo(siteNo(lot) === 3 ? 185 : 2)]);
  }

  // Event logs, alerts and recognition events.
  const logs = [];
  for (const device of inserted) {
    const base = 60 * 24 * 3;
    logs.push([device.id, "heartbeat", "Heartbeat OK", "info", minutesAgo(5 + Math.floor(rand() * 30))]);
    logs.push([device.id, "config_changed", `Áp hồ sơ cấu hình mặc định cho ${device.row[1]}`, "info", minutesAgo(base + Math.floor(rand() * 600))]);
    if (device.role === "barrier") {
      for (let i = 0; i < 4; i += 1) logs.push([device.id, "barrier_open", `Mở barie cho xe qua ${device.lane.label}`, "info", minutesAgo(Math.floor(rand() * 600))]);
    }
    if (device.status !== "online") {
      logs.push([device.id, "offline", `${device.row[1]} mất kết nối (timeout heartbeat)`, "error", minutesAgo(60 + Math.floor(rand() * 300))]);
    } else if (rand() < 0.2) {
      logs.push([device.id, "offline", `${device.row[1]} mất kết nối ngắn`, "warning", minutesAgo(600 + Math.floor(rand() * 600))]);
      logs.push([device.id, "online", `${device.row[1]} kết nối lại`, "info", minutesAgo(590 + Math.floor(rand() * 5))]);
    }
  }
  await insertRows("device_logs", ["device_id", "event_type", "message", "level", "created_at"], logs);
  for (const device of inserted.filter((item) => item.status !== "online")) {
    await client.query(
      `INSERT INTO alerts (lot_id, device_id, partner_id, alert_type, severity, message, status, created_at)
       VALUES ($1, $2, $3, 'device_offline', $4, $5, $6, $7)`,
      [device.lot.id, device.id, device.lot.partnerId, device.role === "anpr" || device.role === "barrier" ? "high" : "medium",
        `${device.row[1]} (${device.row[0]}) ${device.status === "maintenance" ? "đang bảo trì" : "mất kết nối"}`,
        device.status === "maintenance" ? "acknowledged" : "open", minutesAgo(60 + Math.floor(rand() * 300))]);
  }
  const { rows: recentSessions } = await client.query(
    "SELECT id, lot_id, plate_number, entry_time, exit_time FROM parking_sessions WHERE lot_id = ANY($1) ORDER BY entry_time DESC LIMIT 400", [lotIds]);
  const lpr = [];
  for (const session of recentSessions) {
    const cams = cameraIds.filter((camera) => camera.lot.id === session.lot_id);
    const entryCam = cams.find((camera) => camera.lane.direction === "entry");
    const exitCam = cams.find((camera) => camera.lane.direction === "exit");
    const confidence = () => rand() < 0.08 ? 60 + Math.floor(rand() * 20) : 86 + Math.floor(rand() * 14);
    if (entryCam) lpr.push([entryCam.id, session.lot_id, session.plate_number, confidence(), "entry", session.id, session.entry_time]);
    if (exitCam && session.exit_time) lpr.push([exitCam.id, session.lot_id, session.plate_number, confidence(), "exit", session.id, session.exit_time]);
  }
  await insertRows("lpr_logs", ["camera_id", "lot_id", "plate_number", "confidence", "event_type", "session_id", "processed_at"], lpr);

  // Spare equipment in the warehouse, ownership & warranty records and one transfer slip.
  const { rows: types } = await client.query("SELECT id, code, name FROM platform_master_records WHERE module_key = 'device-type'");
  const typeOf = (code) => types.find((type) => type.code === code);
  const stock = [];
  for (const [role, count] of [["anpr", 3], ["barrier", 2], ["loop", 2], ["qr", 2], ["ticket", 1]]) {
    const model = MODELS[role];
    for (let i = 0; i < count; i += 1) {
      const type = typeOf(model.typeCode);
      stock.push([type?.id ?? null, model.typeCode, type?.name ?? ROLE_LABEL[role], model.category, `${ROLE_LABEL[role]} dự phòng ${String(i + 1).padStart(2, "0")}`,
        model.vendor, model.model, serial(model.short), model.protocol, model.firmware, "Hàng dự phòng trong kho tổng (demo)", "in_stock"]);
    }
  }
  await insertRows("device_stock", ["device_type_record_id", "device_type_code", "device_type_name", "device_category", "name", "vendor", "model", "serial_number",
    "protocol", "firmware_version", "note", "status"], stock);
  for (const item of warranty.filter((_, index) => index % 4 === 0)) {
    const purchased = new Date(now - (200 + Math.floor(rand() * 300)) * 86400000);
    const until = new Date(purchased.getTime() + (item.model.category === "Camera" ? 3 : 2) * 365 * 86400000);
    await client.query(
      `INSERT INTO platform_master_records (module_key, code, name, status, attributes) VALUES ('device-warranty', $1, $2, 'active', $3)
       ON CONFLICT (module_key, code) DO NOTHING`,
      [item.serial, item.name, JSON.stringify({ deviceCategory: item.model.category, brandId: brandIds[item.model.vendor], ownerType: "Đối tác", partnerId: item.lot.partnerId,
        lotId: item.lot.id, vendor: `Nhà phân phối ${item.model.vendor} (demo)`, contractNo: `HD-${site(item.lot)}-2025`, purchaseDate: purchased.toISOString().slice(0, 10),
        warrantyUntil: until.toISOString().slice(0, 10), demo: true })]);
  }
  if (lots.length > 1) {
    await client.query(
      `INSERT INTO platform_master_records (module_key, code, name, status, attributes) VALUES ('device-transfer', 'DEMO-DC-001', $1, 'open', $2)
       ON CONFLICT (module_key, code) DO NOTHING`,
      ["Điều chuyển camera dự phòng sang làn ra 02", JSON.stringify({ deviceSerial: stock[0][7], deviceCategory: "Camera", toLotId: lots[1].id,
        reason: "Thay thế thiết bị hỏng", transferDate: new Date(now + 2 * 86400000).toISOString().slice(0, 10), handledBy: "Kỹ thuật demo", demo: true })]);
  }
  console.log(`${tag} ĐÃ THÊM thiết bị: ${inserted.length} thiết bị làn, ${cameraIds.length + lots.length} camera, ${lots.length} gateway, ${lots.length} Local Core, `
    + `${stock.length} thiết bị trong kho, ${logs.length} nhật ký, ${lpr.length} lượt nhận diện biển số.`);
}

/** Demo equipment of the demo lots (menu 10). With all=true also every device of those lots and the shared demo catalog/master rows. */
async function removeDevices(lotIds, all) {
  const demoDevices = all ? "SELECT id FROM devices WHERE lot_id = ANY($1)" : "SELECT id FROM devices WHERE lot_id = ANY($1) AND (device_id LIKE 'DM_-%' OR device_id LIKE 'DEMO-%')";
  await client.query("DELETE FROM lpr_logs WHERE lot_id = ANY($1)", [lotIds]);
  await client.query(all ? "DELETE FROM alerts WHERE lot_id = ANY($1)"
    : "DELETE FROM alerts WHERE lot_id = ANY($1) AND (device_id IS NOT NULL OR local_installation_id IS NOT NULL OR alert_type = 'device_offline')", [lotIds]);
  await client.query(`DELETE FROM device_logs WHERE device_id IN (${demoDevices})`, [lotIds]);
  await client.query(`UPDATE parking_gates SET device_id = NULL WHERE device_id IN (${demoDevices})`, [lotIds]);
  await client.query("UPDATE parking_gates SET camera_id = NULL WHERE lot_id = ANY($1)", [lotIds]);
  await client.query("DELETE FROM cameras WHERE lot_id = ANY($1)", [lotIds]);
  await client.query("DELETE FROM iot_gateways WHERE lot_id = ANY($1)", [lotIds]);
  await client.query("DELETE FROM local_installations WHERE lot_id = ANY($1)", [lotIds]);
  await client.query(`DELETE FROM devices WHERE id IN (${demoDevices})`, [lotIds]);
  await client.query("DELETE FROM device_stock WHERE note = 'Hàng dự phòng trong kho tổng (demo)'");
  if (all) {
    await client.query("DELETE FROM device_model_catalog WHERE documentation_reference = 'Dữ liệu demo · thay bằng tài liệu của hãng'");
    await client.query("DELETE FROM platform_master_records WHERE module_key IN ('device-brand', 'device-warranty', 'device-transfer') AND attributes->>'demo' = 'true'");
  } else {
    await client.query("DELETE FROM platform_master_records WHERE module_key IN ('device-warranty', 'device-transfer') AND attributes->>'demo' = 'true'");
  }
}

async function remove() {
  const { rows: lots } = await client.query("SELECT id FROM parking_lots WHERE simulation_code LIKE 'DEMO-%'");
  const { rows: partners } = await client.query("SELECT id FROM partners WHERE partner_code LIKE 'DEMO-%'");
  if (!lots.length && !partners.length) { console.log(`${tag} không có gì để xóa.`); return; }
  const lotIds = lots.map((row) => row.id);
  const partnerIds = partners.map((row) => row.id);
  await removeDevices(lotIds, true);
  await client.query("DELETE FROM transactions WHERE lot_id = ANY($1)", [lotIds]);
  await client.query("DELETE FROM tickets WHERE lot_id = ANY($1) AND ticket_number LIKE 'DEMO-%'", [lotIds]);
  await client.query("DELETE FROM parking_sessions WHERE lot_id = ANY($1)", [lotIds]);
  // Demo lots' devices and gates, including the manual barriers and gates the API creates for every lot's lanes.
  await client.query("DELETE FROM devices WHERE lot_id = ANY($1)", [lotIds]);
  await client.query("DELETE FROM parking_gates WHERE lot_id = ANY($1)", [lotIds]);
  await client.query("DELETE FROM vehicles WHERE plate_number LIKE 'DM%' AND notes = 'Dữ liệu demo'");
  await client.query("DELETE FROM customers WHERE source_key LIKE 'demo:%'");
  await client.query("DELETE FROM parking_lots WHERE id = ANY($1)", [lotIds]);
  await client.query("DELETE FROM partners WHERE id = ANY($1)", [partnerIds]);
  console.log(`${tag} ĐÃ XÓA ${partnerIds.length} đối tác demo, ${lotIds.length} bãi demo và toàn bộ lượt xe, giao dịch, thiết bị, vé tháng demo.`);
}

try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(824761904)");
  if (mode === "remove") await remove(); else await add();
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`${tag} KHÔNG ${mode === "remove" ? "xóa" : "thêm"} được, database giữ nguyên: ${error?.message ?? error}`);
  if (mode === "remove") console.error("  Thường là do có bản ghi thật (ca thu ngân, yêu cầu hoàn phí, thẻ…) đang trỏ tới bãi demo.");
} finally {
  await client.end().catch(() => {});
}
