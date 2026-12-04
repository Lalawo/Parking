function assertDevelopmentTarget() {
  if (process.env.NODE_ENV !== "development" || !process.env.DATABASE_URL) {
    throw new Error("Local Operator demo data requires NODE_ENV=development and DATABASE_URL.");
  }
  const url = new URL(process.env.DATABASE_URL);
  if (/prod(uction)?/i.test(url.hostname) || /prod(uction)?/i.test(url.pathname)) {
    throw new Error("Refusing to seed a database whose URL identifies it as production.");
  }
}

assertDevelopmentTarget();
const { Pool } = await import("pg");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const DEMO = "[DEV DEMO]";

function snapshot(label, plate) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="100%" height="100%" fill="#101923"/><text x="32" y="60" fill="#55d6be" font-size="18">${label}</text><rect x="120" y="175" width="400" height="90" rx="12" fill="#f4f4f2"/><text x="320" y="232" text-anchor="middle" fill="#111827" font-size="38" font-family="monospace">${plate}</text><text x="32" y="330" fill="#9ca3af" font-size="14">SYNTHETIC TEST IMAGE · ${DEMO}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

async function run() {
  const client = await pool.connect();
  const counts = { slots: 0, zones: 0, devices: 0, gates: 0, cameras: 0, vehicles: 0, monthlyPasses: 0, completedSessions: 0, activeSessions: 0, transactions: 0, anprEvents: 0 };
  try {
    await client.query("BEGIN");
    const { rows: [staff] } = await client.query(
      `SELECT id,partner_id,parking_lot_id FROM users WHERE role='staff' AND parking_lot_id IS NOT NULL ORDER BY id LIMIT 1`,
    );
    if (!staff) throw new Error("No staff test account has an assigned parking lot.");
    const { rows: [lot] } = await client.query(
      `SELECT id,name,capacity,partner_id,entry_lane_count,exit_lane_count,status
       FROM parking_lots WHERE id=$1 FOR UPDATE`,
      [staff.parking_lot_id],
    );
    if (!lot || Number(lot.partner_id) !== Number(staff.partner_id)) {
      throw new Error("The Local Operator lot assignment is missing or inconsistent with its partner scope.");
    }
    const lotId = lot.id;
    const slotCount = Math.min(Number(lot.capacity), 2000);
    const zoneNames = Array.from({ length: 10 }, (_, i) => `DEV-${String.fromCharCode(65 + i)}`);

    for (let i = 0; i < zoneNames.length; i++) {
      const zone = await client.query(
        `INSERT INTO zones (lot_id,name,floor,zone_type,capacity,motorbike_capacity,car_capacity,description)
         SELECT $1,$2,$3,'outdoor',200,50,150,$4
         WHERE NOT EXISTS (SELECT 1 FROM zones WHERE lot_id=$1 AND name=$2)
         RETURNING id`,
        [lotId, zoneNames[i], `Khu ${i + 1}`, `${DEMO} Khu mẫu để kiểm thử Local Operator.`],
      );
      counts.zones += zone.rowCount ?? 0;
    }
    await client.query(
      `UPDATE zones SET capacity=200,motorbike_capacity=50,car_capacity=150
       WHERE lot_id=$1 AND name=ANY($2::text[]) AND description LIKE '[DEV DEMO]%'`,
      [lotId, zoneNames],
    );

    const deviceSpecs = [
      ["ENTRY-ANPR", "Camera nhận diện biển số · Lối vào", "lpr_camera"],
      ["ENTRY-OVERVIEW", "Camera toàn cảnh · Lối vào", "lpr_camera"],
      ["EXIT-ANPR", "Camera nhận diện biển số · Lối ra", "lpr_camera"],
      ["EXIT-OVERVIEW", "Camera toàn cảnh · Lối ra", "lpr_camera"],
      ["ENTRY-BARRIER", "Barrier · Lối vào", "barrier"],
      ["EXIT-BARRIER", "Barrier · Lối ra", "barrier"],
      ["ENTRY-SENSOR", "Cảm biến · Lối vào", "sensor"],
      ["EXIT-SENSOR", "Cảm biến · Lối ra", "sensor"],
    ];
    const deviceIds = {};
    for (const [key, label, type] of deviceSpecs) {
      await client.query(
        `INSERT INTO devices (device_id,name,type,lot_id,firmware_version,status)
         VALUES ($1,$2,$3,$4,'DEV-DEMO-1.0','offline')
         ON CONFLICT (device_id) DO NOTHING`,
        [`DEV-DEMO-LOCAL-${lotId}-${key}`, `${DEMO} ${label}`, type, lotId],
      );
      const { rows: [device] } = await client.query(
        "SELECT id FROM devices WHERE device_id=$1", [`DEV-DEMO-LOCAL-${lotId}-${key}`],
      );
      deviceIds[key] = device.id;
      counts.devices++;
    }

    const gateIds = {};
    for (const [key, gateType, barrierKey] of [["ENTRY", "entry", "ENTRY-BARRIER"], ["EXIT", "exit", "EXIT-BARRIER"]]) {
      await client.query(
        `INSERT INTO parking_gates (lot_id,name,gate_type,status,device_id,notes)
         SELECT $1,$2,$3,'closed',$4,$5
         WHERE NOT EXISTS (SELECT 1 FROM parking_gates WHERE lot_id=$1 AND name=$2)`,
        [lotId, `${DEMO} Cổng ${key === "ENTRY" ? "vào" : "ra"}`, gateType, deviceIds[barrierKey], `${DEMO} Thiết bị mẫu, chưa điều khiển phần cứng thật.`],
      );
      const { rows: [gate] } = await client.query(
        "SELECT id FROM parking_gates WHERE lot_id=$1 AND name=$2",
        [lotId, `${DEMO} Cổng ${key === "ENTRY" ? "vào" : "ra"}`],
      );
      gateIds[key] = gate.id;
      counts.gates++;
    }

    const cameraSpecs = [
      ["ENTRY-ANPR", "Camera ANPR · Lối vào", "entry", true, "ENTRY"],
      ["ENTRY-OVERVIEW", "Camera toàn cảnh · Lối vào", "entry", false, "ENTRY"],
      ["EXIT-ANPR", "Camera ANPR · Lối ra", "exit", true, "EXIT"],
      ["EXIT-OVERVIEW", "Camera toàn cảnh · Lối ra", "exit", false, "EXIT"],
    ];
    const cameraIds = {};
    for (const [key, label, position, lpr, gateKey] of cameraSpecs) {
      const zone = zoneNames[position === "entry" ? 0 : 1];
      const { rows: [zoneRow] } = await client.query("SELECT id FROM zones WHERE lot_id=$1 AND name=$2", [lotId, zone]);
      await client.query(
        `INSERT INTO cameras
          (device_id,lot_id,zone_id,gate_id,name,position,resolution,fps,ai_enabled,lpr_enabled,status,model,manufacturer,last_snapshot)
         SELECT $1,$2,$3,$4,$5,$6,'1080p',25,true,$7,'offline','DEV-DEMO-CAM','ParkOS demo', $8
         WHERE NOT EXISTS (SELECT 1 FROM cameras WHERE lot_id=$2 AND name=$5)`,
        [deviceIds[key], lotId, zoneRow.id, gateIds[gateKey], `${DEMO} ${label}`, position, lpr, snapshot(label, "DEMO")],
      );
      const { rows: [camera] } = await client.query(
        "SELECT id FROM cameras WHERE lot_id=$1 AND name=$2", [lotId, `${DEMO} ${label}`],
      );
      cameraIds[key] = camera.id;
      counts.cameras++;
    }
    for (const [gateKey, cameraKey] of [["ENTRY", "ENTRY-ANPR"], ["EXIT", "EXIT-ANPR"]]) {
      await client.query(
        "UPDATE parking_gates SET camera_id=$1 WHERE id=$2 AND camera_id IS NULL",
        [cameraIds[cameraKey], gateIds[gateKey]],
      );
    }

    const slotInsert = await client.query(
      `INSERT INTO parking_slots (lot_id,slot_number,zone,vehicle_type,status)
       SELECT $1,'DEV-' || lpad(n::text,4,'0'),($2::text[])[ceil(n/200.0)::int],
              CASE WHEN n%4=0 THEN 'motorbike'::slot_vehicle_type ELSE 'car'::slot_vehicle_type END,
              'empty'::slot_status
       FROM generate_series(1,$3) n
       WHERE NOT EXISTS (
         SELECT 1 FROM parking_slots s
         WHERE s.lot_id=$1 AND s.slot_number='DEV-' || lpad(n::text,4,'0')
       )`,
      [lotId, zoneNames, slotCount],
    );
    counts.slots = slotInsert.rowCount ?? 0;

    for (let i = 1; i <= 20; i++) {
      const plate = `59A-DEV-${String(i).padStart(4, "0")}`;
      const vehicle = await client.query(
        `INSERT INTO vehicles
          (plate_number,vehicle_type,owner_name,owner_email,color,brand,model,partner_id,notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (plate_number) DO NOTHING
         RETURNING id`,
        [plate, i % 4 === 0 ? "motorbike" : "car", `${DEMO} Khách tháng ${String(i).padStart(2, "0")}`,
          `vehicle-${lotId}-${i}@example.invalid`, i % 2 ? "Trắng" : "Đen", i % 2 ? "Toyota" : "Honda",
          i % 2 ? "Demo Sedan" : "Demo City", lot.partner_id, `${DEMO} Hồ sơ phương tiện giả lập; không phải chủ xe thật.`],
      );
      counts.vehicles += vehicle.rowCount ?? 0;
      const now = new Date();
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
      const expires = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
      const ticket = await client.query(
        `INSERT INTO tickets
          (ticket_number,lot_id,partner_id,plate_number,vehicle_type,ticket_type,entry_time,
           payment_status,status,owner_name,card_number,zone,monthly_fee,starts_at,expires_at,
           membership_status,notes)
         SELECT $1,$2,$3,$4,$5,'monthly',now(),'demo','active',$6,$7,$8,500000,$9,$10,'active',$11
         WHERE NOT EXISTS (SELECT 1 FROM tickets WHERE ticket_number=$1)
         RETURNING id`,
        [`DEV-LOCAL-${lotId}-MONTHLY-${String(i).padStart(4, "0")}`, lotId, lot.partner_id, plate,
          i % 4 === 0 ? "motorbike" : "car", `${DEMO} Khách tháng ${String(i).padStart(2, "0")}`,
          `DEV-CARD-${lotId}-${String(i).padStart(4, "0")}`,
          zoneNames[(i - 1) % zoneNames.length], monthStart, expires, `${DEMO} Vé tháng mẫu, không có giá trị thanh toán.`],
      );
      counts.monthlyPasses += ticket.rowCount ?? 0;
    }

    for (let i = 1; i <= 50; i++) {
      const plate = `51D-DEV-${String(i).padStart(4, "0")}`;
      const existing = await client.query(
        "SELECT id FROM parking_sessions WHERE lot_id=$1 AND plate_number=$2 LIMIT 1", [lotId, plate],
      );
      if (existing.rowCount) continue;
      const entryTime = new Date(Date.now() - i * 17 * 60_000);
      const duration = 12 + (i * 7) % 300;
      const exitTime = new Date(entryTime.getTime() + duration * 60_000);
      const session = await client.query(
        `INSERT INTO parking_sessions
          (plate_number,vehicle_type,lot_id,zone,entry_time,exit_time,duration,fee,payment_method,status,operator_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'completed',$10) RETURNING id`,
        [plate, i % 5 === 0 ? "motorbike" : "car", lotId, zoneNames[i % zoneNames.length], entryTime, exitTime,
          duration, 10000 + (i % 9) * 5000, ["qr", "cash", "card", "wallet"][i % 4], staff.id],
      );
      const sessionId = session.rows[0].id;
      counts.completedSessions++;
      const transaction = await client.query(
        `INSERT INTO transactions
          (session_id,lot_id,partner_id,amount,payment_method,status,idempotency_key,provider_payment_id,provider_status,created_at,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)
         ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
        [sessionId, lotId, lot.partner_id, 10000 + (i % 9) * 5000, ["qr", "cash", "card", "wallet"][i % 4],
          i % 17 === 0 ? "failed" : "succeeded", `DEV-DEMO-LOCAL-${lotId}-TX-${String(i).padStart(3, "0")}`,
          `DEV-DEMO-LOCAL-${lotId}-PAY-${String(i).padStart(3, "0")}`, i % 17 === 0 ? "failed" : "succeeded", exitTime],
      );
      counts.transactions += transaction.rowCount ?? 0;
      for (const [eventType, cameraKey, time] of [
        ["entry", "ENTRY-ANPR", entryTime], ["exit", "EXIT-ANPR", exitTime],
      ]) {
        const log = await client.query(
          `INSERT INTO lpr_logs (camera_id,lot_id,plate_number,confidence,event_type,image_url,session_id,processed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [cameraIds[cameraKey], lotId, plate, 90 + (i % 10), eventType, snapshot(eventType.toUpperCase(), plate), sessionId, time],
        );
        counts.anprEvents += log.rowCount ?? 0;
      }
    }

    for (let i = 1; i <= 8; i++) {
      const plate = `51D-DEV-A${String(i).padStart(3, "0")}`;
      const existing = await client.query(
        "SELECT id FROM parking_sessions WHERE lot_id=$1 AND plate_number=$2 LIMIT 1", [lotId, plate],
      );
      if (existing.rowCount) continue;
      const slotNumber = `DEV-${String(i).padStart(4, "0")}`;
      const { rows: [slot] } = await client.query(
        "SELECT id,zone FROM parking_slots WHERE lot_id=$1 AND slot_number=$2", [lotId, slotNumber],
      );
      const session = await client.query(
        `INSERT INTO parking_sessions (plate_number,vehicle_type,lot_id,slot_id,zone,entry_time,status,operator_id)
         VALUES ($1,'car',$2,$3,$4,now()-interval '15 minutes','active',$5) RETURNING id`,
        [plate, lotId, slot.id, slot.zone, staff.id],
      );
      counts.activeSessions++;
      await client.query(
        "UPDATE parking_slots SET status='occupied',current_plate=$1 WHERE id=$2", [plate, slot.id],
      );
      await client.query(
        `INSERT INTO lpr_logs (camera_id,lot_id,plate_number,confidence,event_type,image_url,session_id)
         VALUES ($1,$2,$3,97,'entry',$4,$5)`,
        [cameraIds["ENTRY-ANPR"], lotId, plate, snapshot("ACTIVE ENTRY", plate), session.rows[0].id],
      );
      counts.anprEvents++;
    }

    await client.query("COMMIT");
    console.log(`Local Operator lot ${lotId} seeded (development only): ${JSON.stringify(counts)}`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

await run();
