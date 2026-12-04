function assertDevelopmentEnvironment() {
  if (process.env.NODE_ENV !== "development") {
    throw new Error("Demo seeding is development-only. Use NODE_ENV=development.");
  }
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required; no database was changed.");
  }
}

async function main() {
  assertDevelopmentEnvironment();
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["parkos-development-demo-v1"]);
    const scope = await client.query<{
      user_id: number;
      lot_id: number;
      partner_id: number;
    }>(`
      SELECT u.id AS user_id, l.id AS lot_id, l.partner_id
      FROM users u
      JOIN parking_lots l ON l.id = u.parking_lot_id
      WHERE u.role = 'lot_admin' AND u.status = 'active'
      ORDER BY u.id
      LIMIT 1
    `);
    const assigned = scope.rows[0];
    if (!assigned) throw new Error("No active Site Admin with an assigned lot exists; no demo rows were inserted.");

    await client.query(`
      INSERT INTO departments (code, name, description, status)
      VALUES ('DEMO-OPS', 'DEMO · Vận hành', 'Dữ liệu mẫu Development', 'active')
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, status = 'active'
    `);

    const requestCode = "DEMO-CPR-REG-0001";
    await client.query(`
      INSERT INTO card_pass_registration_requests
        (request_code, request_type, credential_type, partner_id, lot_id, created_by,
         parking_user_type, employee_code, department,
         plate_number, vehicle_type, owner_name, owner_phone, card_number, rfid,
         zone, starts_at, term_months, monthly_fee, status)
      VALUES ($1, 'issuance', 'RFID', $2, $3, $4, 'employee', 'DEMO-EMP-0001', 'DEMO-OPS', 'DEMO-51A-0001', 'motorbike',
        'DEMO · Nguyễn Minh An', '0900000001', 'DEMO-CARD-0001', 'DEMO-RFID-0001',
        'A', CURRENT_DATE, 1, 200000, 'submitted')
      ON CONFLICT (request_code) DO NOTHING
    `, [requestCode, assigned.partner_id, assigned.lot_id, assigned.user_id]);

    const sessionResult = await client.query<{ id: number }>(`
      SELECT id FROM parking_sessions
      WHERE lot_id = $1 AND plate_number = 'DEMO-51A-0002'
      ORDER BY id LIMIT 1
    `, [assigned.lot_id]);
    let sessionId = sessionResult.rows[0]?.id;
    if (!sessionId) {
      const created = await client.query<{ id: number }>(`
        INSERT INTO parking_sessions (plate_number, vehicle_type, lot_id, zone, fee, status, operator_id)
        VALUES ('DEMO-51A-0002', 'motorbike', $1, 'A', 30000, 'active', $2)
        RETURNING id
      `, [assigned.lot_id, assigned.user_id]);
      sessionId = created.rows[0].id;
    }

    const payment = await client.query<{ id: number }>(`
      INSERT INTO payment_orders
        (order_reference, session_id, lot_id, partner_id, payment_method, provider_id,
         amount, currency, status, expires_at, updated_at)
      VALUES ('DEMO-PAY-001', $1, $2, $3, 'qr', 'DEMO', 30000, 'VND', 'pending',
        NOW() + INTERVAL '1 day', NOW())
      ON CONFLICT (order_reference) DO UPDATE SET
        session_id = EXCLUDED.session_id, lot_id = EXCLUDED.lot_id, partner_id = EXCLUDED.partner_id,
        amount = EXCLUDED.amount, status = 'pending', expires_at = EXCLUDED.expires_at, updated_at = NOW()
      RETURNING id
    `, [sessionId, assigned.lot_id, assigned.partner_id]);
    await client.query(`
      INSERT INTO payment_qr_codes
        (payment_order_id, provider_id, provider_reference, qr_payload, expires_at)
      VALUES ($1, 'DEMO', 'DEMO-QR-001', 'DEMO|VND|30000|DEMO-PAY-001', NOW() + INTERVAL '1 day')
      ON CONFLICT (provider_id, provider_reference) DO UPDATE SET
        payment_order_id = EXCLUDED.payment_order_id, qr_payload = EXCLUDED.qr_payload, expires_at = EXCLUDED.expires_at
    `, [payment.rows[0].id]);

    const exitGateResult = await client.query<{ id: number; device_id: number; lane_key: string | null }>(`
      SELECT id, device_id, lane_key FROM parking_gates
      WHERE lot_id = $1 AND gate_type = 'exit' AND device_id IS NOT NULL
      ORDER BY id LIMIT 1
    `, [assigned.lot_id]);
    if (exitGateResult.rows[0]) {
      const gate = exitGateResult.rows[0];
      let authorizationId = (await client.query<{ id: number }>(`
        SELECT id FROM exit_authorizations WHERE idempotency_key = 'DEMO-EXIT-001' LIMIT 1
      `)).rows[0]?.id;
      if (!authorizationId) {
        const authorization = await client.query<{ id: number }>(`
          INSERT INTO exit_authorizations
            (session_id, lot_id, lane_key, gate_id, controller_device_id, payment_order_id,
             idempotency_key, status, gateway_state, requested_by)
          VALUES ($1, $2, $3, $4, $5, $6, 'DEMO-EXIT-001', 'pending_manual_review',
            'not_configured', $7)
          RETURNING id
        `, [sessionId, assigned.lot_id, gate.lane_key || "DEMO-OUT-01", gate.id, gate.device_id, payment.rows[0].id, assigned.user_id]);
        authorizationId = authorization.rows[0].id;
      }
      await client.query(`
        INSERT INTO exit_authorization_events
          (authorization_id, event_key, event_type, actor_user_id, reason, details)
        VALUES ($1, 'DEMO-EXIT-EVENT-001', 'manual_review_requested', $2,
          'DEMO · Chờ xác nhận thanh toán và duyệt mở barie thủ công',
          '{"demo":true,"gateway":"not_configured"}'::jsonb)
        ON CONFLICT (event_key) DO NOTHING
      `, [authorizationId, assigned.user_id]);
    }

    await client.query(`
      INSERT INTO local_access_events
        (event_id, lot_id, lane_key, credential_fingerprint, decision, reason, occurred_at, synced_at)
      VALUES ('DEMO-EVT-IN-0001', $1, 'DEMO-IN-01', 'DEMO-RFID-0001', 'allow',
        'DEMO sample entry event', NOW() - INTERVAL '15 minutes', NOW())
      ON CONFLICT (event_id) DO NOTHING
    `, [assigned.lot_id]);

    const priorImport = await client.query<{ batch_id: number }>(`
      SELECT b.id AS batch_id
      FROM monthly_pass_import_batches b
      JOIN monthly_pass_import_rows r ON r.batch_id = b.id
      WHERE b.lot_id = $1 AND r.plate_number = 'DEMO-IMPORT-VALID-0001'
      LIMIT 1
    `, [assigned.lot_id]);
    if (!priorImport.rows[0]) {
      const batch = await client.query<{ id: number }>(`
        INSERT INTO monthly_pass_import_batches (lot_id, total_rows, imported_count, rejected_count)
        VALUES ($1, 2, 1, 1)
        RETURNING id
      `, [assigned.lot_id]);
      await client.query(`
        INSERT INTO monthly_pass_import_rows (batch_id, row_number, plate_number, status, rejection_reason)
        VALUES
          ($1, 1, 'DEMO-IMPORT-VALID-0001', 'imported', NULL),
          ($1, 2, 'DEMO-IMPORT-REJECTED-0002', 'rejected', 'DEMO · Thiếu thông tin chủ xe')
      `, [batch.rows[0].id]);
    }

    await client.query("COMMIT");
    console.log("Development demo rows are ready: department, Card & Pass request, parking session, QR payment, exit review, local access event, and monthly-pass import history. All new values are marked DEMO.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Demo seed failed.");
  process.exitCode = 1;
});
