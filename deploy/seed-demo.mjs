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
  if (existing.rows[0].n > 0) { console.log(`${tag} đã có sẵn, không thêm lại.`); return false; }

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
    lots.push({ ...lot, id: rows[0].id, partnerId });
  }

  // Devices: an ANPR camera and a barrier on each entry and exit lane.
  const devices = [];
  for (const lot of lots) {
    for (const [direction, code] of [["entry", "IN-01"], ["exit", "OUT-01"]]) {
      devices.push([`DEMO-${lot.id}-CAM-${code}`, `Camera ANPR ${code}`, "lpr_camera", lot.id, "Hikvision", "iDS-TCM403", code, direction, rand() < 0.85 ? "online" : "offline"]);
      devices.push([`DEMO-${lot.id}-BAR-${code}`, `Barie ${code}`, "barrier", lot.id, "ZKTeco", "PB4000", code, direction, rand() < 0.9 ? "online" : "maintenance"]);
    }
  }
  await insertRows("devices", ["device_id", "name", "type", "lot_id", "vendor", "model", "lane_code", "lane_direction", "status"], devices);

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
  console.log(`${tag} ĐÃ THÊM ${PARTNERS.length} đối tác, ${LOTS.length} bãi, ${devices.length} thiết bị, ${CUSTOMERS.length} khách vé tháng, `
    + `${sessionCount} lượt xe, ${transactionCount} giao dịch (${DAYS} ngày gần nhất). Tất cả mang nhãn [DEMO] / DEMO-.`);
  return true;
}

async function remove() {
  const { rows: lots } = await client.query("SELECT id FROM parking_lots WHERE simulation_code LIKE 'DEMO-%'");
  const { rows: partners } = await client.query("SELECT id FROM partners WHERE partner_code LIKE 'DEMO-%'");
  if (!lots.length && !partners.length) { console.log(`${tag} không có gì để xóa.`); return; }
  const lotIds = lots.map((row) => row.id);
  const partnerIds = partners.map((row) => row.id);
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
