import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

function assertDevelopmentSeedEnvironment() {
  if (process.env.NODE_ENV !== "development") {
    throw new Error("Simulated transaction data can only be loaded with NODE_ENV=development.");
  }
}

assertDevelopmentSeedEnvironment();

const { Pool } = await import("pg");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const SESSION_COUNT = 50;
const IDEMPOTENCY_PREFIX = "sim-anpr-session-v1";
const PAYMENT_METHODS = ["qr", "card", "cash", "wallet"];
const VEHICLE_TYPES = ["car", "motorbike", "car", "truck"];
const PLATE_PREFIXES = ["51A", "30F", "29C", "43H", "92B"];
const assetDirectory = fileURLToPath(new URL("../../parking-platform/public/simulated-anpr/", import.meta.url));

function plateFor(index) {
  return `${PLATE_PREFIXES[index % PLATE_PREFIXES.length]}-${String(72000 + index)}`;
}

function imageFor(plate, index, eventType, lotName) {
  const accent = eventType === "entry" ? "#41d39b" : "#72a7ff";
  const laneLabel = eventType === "entry" ? "VEHICLE ENTRY" : "VEHICLE EXIT";
  const safeLotName = lotName.replace(/[<>&"']/g, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
  <defs>
    <linearGradient id="bg" x2="0" y2="1"><stop stop-color="#17242c"/><stop offset="1" stop-color="#080d12"/></linearGradient>
    <linearGradient id="lane" x2="0" y2="1"><stop stop-color="#34454c"/><stop offset="1" stop-color="#171f23"/></linearGradient>
    <filter id="glow"><feGaussianBlur stdDeviation="10"/></filter>
  </defs>
  <rect width="960" height="540" fill="url(#bg)"/>
  <path d="M0 80h960M0 120h960M0 160h960" stroke="#91a8a8" stroke-opacity=".08" stroke-width="2"/>
  <rect x="55" y="145" width="850" height="330" rx="18" fill="url(#lane)" stroke="#71858a" stroke-opacity=".38"/>
  <path d="M110 310h740" stroke="#e1c764" stroke-opacity=".8" stroke-width="5" stroke-dasharray="30 25"/>
  <path d="M480 175v270" stroke="#d9e1dc" stroke-opacity=".35" stroke-width="3" stroke-dasharray="18 20"/>
  <rect x="70" y="28" width="230" height="40" rx="8" fill="#07110e" stroke="${accent}" stroke-opacity=".55"/>
  <circle cx="94" cy="48" r="7" fill="${accent}"/><text x="112" y="54" fill="#d8e8e2" font-family="monospace" font-size="17">ANPR SIMULATION</text>
  <text x="890" y="55" text-anchor="end" fill="#d4dfdf" font-family="monospace" font-size="16">CAM ${String(index + 1).padStart(2, "0")} · ${laneLabel}</text>
  <ellipse cx="485" cy="322" rx="225" ry="94" fill="${accent}" opacity=".18" filter="url(#glow)"/>
  <path d="M280 324l41-69q17-28 50-31l190-2q35 2 58 31l51 71v87q-2 23-26 24H307q-25-2-27-25z" fill="#263a44" stroke="#a7bec0" stroke-width="4"/>
  <path d="M342 270q11-24 39-26l178-1q25 2 43 28l25 39H319z" fill="#769099" stroke="#b5c6c6" stroke-width="3"/>
  <path d="M376 267v42m113-43v43" stroke="#c2d3d2" stroke-opacity=".62" stroke-width="3"/>
  <circle cx="354" cy="414" r="35" fill="#11181d" stroke="#a1abad" stroke-width="7"/><circle cx="354" cy="414" r="14" fill="#627178"/>
  <circle cx="609" cy="414" r="35" fill="#11181d" stroke="#a1abad" stroke-width="7"/><circle cx="609" cy="414" r="14" fill="#627178"/>
  <rect x="394" y="344" width="180" height="54" rx="5" fill="#eff2dc" stroke="${accent}" stroke-width="4"/>
  <text x="484" y="381" text-anchor="middle" fill="#152019" font-family="monospace" font-weight="700" font-size="32">${plate}</text>
  <rect x="62" y="490" width="836" height="32" rx="6" fill="#05090d" fill-opacity=".85"/>
  <text x="78" y="512" fill="#b8c9c7" font-family="monospace" font-size="15">${safeLotName} · ${laneLabel} · MÔ PHỎNG</text>
  <text x="883" y="512" text-anchor="end" fill="${accent}" font-family="monospace" font-size="15">PLATE MATCH · ${(92 + (index % 8))}%</text>
</svg>`;
}

async function seed() {
  const transactionKeys = Array.from({ length: SESSION_COUNT }, (_, i) => `${IDEMPOTENCY_PREFIX}:${i + 1}`);
  const client = await pool.connect();
  const existing = await client.query(
    "SELECT id FROM transactions WHERE idempotency_key = ANY($1::text[])",
    [transactionKeys],
  );
  try {
    if (existing.rowCount === SESSION_COUNT) {
      console.log("The 50 simulated transactions are already loaded; no duplicates were added.");
      return;
    }
    if ((existing.rowCount ?? 0) > 0) {
      throw new Error(`Found ${existing.rowCount} records from a partial simulated batch. No additional records were written.`);
    }

    const lotResult = await client.query(
      `SELECT pl.id AS "lotId", pl.name AS "lotName", pl.partner_id AS "partnerId",
              c.id AS "cameraId", c.position AS "cameraPosition"
       FROM parking_lots pl
       INNER JOIN cameras c ON c.lot_id = pl.id
       WHERE pl.status = 'active' AND c.status = 'online'
       ORDER BY pl.id, c.id`,
    );
    const lots = new Map();
    for (const row of lotResult.rows) {
      const lot = lots.get(row.lotId) ?? { lotId: row.lotId, lotName: row.lotName, partnerId: row.partnerId };
      if (row.cameraPosition === "entry" && lot.entryCameraId === undefined) lot.entryCameraId = row.cameraId;
      if (row.cameraPosition === "exit" && lot.exitCameraId === undefined) lot.exitCameraId = row.cameraId;
      lots.set(row.lotId, lot);
    }
    const eligibleLots = [...lots.values()].filter((lot) => lot.entryCameraId && lot.exitCameraId);
    if (eligibleLots.length === 0) {
      throw new Error("No active parking lot has both online entry and exit ANPR cameras.");
    }

    await mkdir(assetDirectory, { recursive: true });
    const records = Array.from({ length: SESSION_COUNT }, (_, index) => {
      const lot = eligibleLots[index % eligibleLots.length];
      const plateNumber = plateFor(index);
      const entryImageUrl = `simulated-anpr/session-${String(index + 1).padStart(2, "0")}-entry.svg`;
      const exitImageUrl = `simulated-anpr/session-${String(index + 1).padStart(2, "0")}-exit.svg`;
      return { index, lot, plateNumber, entryImageUrl, exitImageUrl };
    });

    for (const record of records) {
      await writeFile(
        path.join(assetDirectory, path.basename(record.entryImageUrl)),
        imageFor(record.plateNumber, record.index, "entry", record.lot.lotName),
        "utf8",
      );
      await writeFile(
        path.join(assetDirectory, path.basename(record.exitImageUrl)),
        imageFor(record.plateNumber, record.index, "exit", record.lot.lotName),
        "utf8",
      );
    }

    const now = Date.now();
    await client.query("BEGIN");
    for (const record of records) {
      const vehicleType = VEHICLE_TYPES[record.index % VEHICLE_TYPES.length];
      const duration = 18 + ((record.index * 13) % 103);
      const billableHours = Math.max(1, Math.ceil(duration / 60));
      const hourlyRate = vehicleType === "motorbike" ? 5000 : vehicleType === "car" ? 15000 : 25000;
      const amount = billableHours * hourlyRate;
      const exitTime = new Date(now - record.index * 20 * 60_000 - 3 * 60_000);
      const entryTime = new Date(exitTime.getTime() - duration * 60_000);
      const method = PAYMENT_METHODS[record.index % PAYMENT_METHODS.length];

      const sessionResult = await client.query(
        `INSERT INTO parking_sessions
           (plate_number, vehicle_type, lot_id, zone, entry_time, exit_time, duration, fee, payment_method, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'completed')
         RETURNING id`,
        [record.plateNumber, vehicleType, record.lot.lotId, `Demo-${(record.index % 4) + 1}`, entryTime, exitTime, duration, amount.toFixed(2), method],
      );
      const sessionId = sessionResult.rows[0].id;

      await client.query(
        `INSERT INTO transactions
           (session_id, lot_id, partner_id, amount, payment_method, status, idempotency_key, provider_payment_id)
         VALUES ($1, $2, $3, $4, $5, 'succeeded', $6, $7)`,
        [sessionId, record.lot.lotId, record.lot.partnerId, amount.toFixed(2), method,
          `${IDEMPOTENCY_PREFIX}:${record.index + 1}`, `${IDEMPOTENCY_PREFIX}-PAY-${String(record.index + 1).padStart(3, "0")}`],
      );

      await client.query(
        `INSERT INTO lpr_logs (camera_id, lot_id, plate_number, confidence, event_type, image_url, session_id, processed_at)
         VALUES ($1, $2, $3, $4, 'entry', $5, $6, $7), ($8, $2, $3, $9, 'exit', $10, $6, $11)`,
        [record.lot.entryCameraId, record.lot.lotId, record.plateNumber, 92 + (record.index % 8), record.entryImageUrl, sessionId, entryTime,
          record.lot.exitCameraId, 92 + ((record.index + 3) % 8), record.exitImageUrl, exitTime],
      );
    }
    await client.query("COMMIT");

    console.log(`Loaded ${SESSION_COUNT} simulated completed sessions and succeeded payments, with ${SESSION_COUNT * 2} linked ANPR events and image captures.`);
    console.log("All records are marked in development by their simulated image paths and idempotency keys.");
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

try {
  await seed();
} finally {
  await pool.end();
}
