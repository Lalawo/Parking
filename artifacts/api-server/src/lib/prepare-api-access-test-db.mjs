import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { getApiAccessTestDatabaseUrl } from "./test-db-config.mjs";

const testUrl = new URL(getApiAccessTestDatabaseUrl());
const testDatabaseName = decodeURIComponent(testUrl.pathname.replace(/^\/+/, ""));
const adminPool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

try {
  const { rows } = await adminPool.query("SELECT 1 FROM pg_database WHERE datname = $1", [testDatabaseName]);
  if (!rows.length) {
    await adminPool.query(`CREATE DATABASE "${testDatabaseName}"`);
  }
} finally {
  await adminPool.end();
}

// Preserve existing isolated test fixtures when the schema adds the public
// session identifier. PostgreSQL's SERIAL assigns unique values to old rows.
const migrationPool = new pg.Pool({ connectionString: testUrl.toString() });
try {
  const { rows: [table] } = await migrationPool.query("SELECT to_regclass('public.auth_sessions') AS name");
  if (table?.name) {
    const { rows: columns } = await migrationPool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='auth_sessions' AND column_name='id'",
    );
    if (!columns.length) await migrationPool.query("ALTER TABLE auth_sessions ADD COLUMN id SERIAL");
  }
} finally {
  await migrationPool.end();
}

const push = spawnSync("pnpm", ["--filter", "@workspace/db", "run", "push"], {
  cwd: fileURLToPath(new URL("../../../..", import.meta.url)),
  env: { ...process.env, DATABASE_URL: testUrl.toString() },
  stdio: "inherit",
});
if (push.error) throw push.error;
if (push.status !== 0) process.exit(push.status ?? 1);

const testPool = new pg.Pool({ connectionString: testUrl.toString() });
const client = await testPool.connect();
try {
  await client.query("BEGIN");
  await client.query("DELETE FROM local_core_version_policy_history");
  await client.query("DELETE FROM local_core_version_policy");
  await client.query(
    `DELETE FROM auth_sessions WHERE user_id IN
     (SELECT id FROM users WHERE email LIKE 'http-access-%@example.invalid')`,
  );
  await client.query(
    `DELETE FROM auth_sessions WHERE user_id IN
     (SELECT id FROM users WHERE email LIKE 'http-portal-pref-%@example.invalid')`,
  );
  await client.query(
    `DELETE FROM auth_sessions WHERE user_id IN
     (SELECT id FROM users WHERE email LIKE 'http-lost-ticket-foreign-%@example.invalid')`,
  );
  await client.query(
    `DELETE FROM api_audit_logs WHERE actor_user_id IN
     (SELECT id FROM users WHERE email LIKE 'http-access-%@example.invalid')`,
  );
  await client.query(
    `DELETE FROM api_audit_logs WHERE actor_user_id IN
     (SELECT id FROM users WHERE email LIKE 'http-portal-pref-%@example.invalid')`,
  );
  await client.query(
    `DELETE FROM api_audit_logs WHERE actor_user_id IN
     (SELECT id FROM users WHERE email LIKE 'http-lost-ticket-foreign-%@example.invalid')`,
  );
  await client.query(
    `DELETE FROM auth_sessions WHERE user_id IN
     (SELECT id FROM users WHERE email LIKE 'http-promotion-foreign-%@example.invalid')`,
  );
  await client.query(
    `DELETE FROM api_audit_logs WHERE actor_user_id IN
     (SELECT id FROM users WHERE email LIKE 'http-promotion-foreign-%@example.invalid')`,
  );
  await client.query("DELETE FROM api_audit_logs WHERE actor_user_id IS NULL AND action='GET' AND resource='partners'");
  await client.query("DELETE FROM support_tickets WHERE requester_id IN (SELECT id FROM users WHERE email LIKE 'http-access-%@example.invalid')");
  await client.query("DELETE FROM transaction_adjustment_requests WHERE transaction_id IN (SELECT id FROM transactions WHERE partner_id IN (SELECT id FROM partners WHERE partner_code LIKE 'HTTP-%'))");
  await client.query("DELETE FROM payment_reconciliations WHERE transaction_id IN (SELECT id FROM transactions WHERE partner_id IN (SELECT id FROM partners WHERE partner_code LIKE 'HTTP-%'))");
  await client.query("DELETE FROM transactions WHERE partner_id IN (SELECT id FROM partners WHERE partner_code LIKE 'HTTP-%')");
  await client.query("DELETE FROM pricing_promotion_redemptions WHERE promotion_id IN (SELECT id FROM pricing_promotions WHERE code LIKE 'HTTP-%')");
  await client.query("DELETE FROM pricing_promotions WHERE code LIKE 'HTTP-%'");
  await client.query("DELETE FROM payment_orders WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM cashier_shifts WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM tickets WHERE ticket_number LIKE 'HTTP-%'");
  await client.query("DELETE FROM tickets WHERE owner_name='Integration Pass' AND plate_number LIKE 'HP%'");
  await client.query("DELETE FROM lost_damaged_ticket_cases WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM card_pass_registration_requests WHERE ticket_id IN (SELECT id FROM tickets WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %'))");
  await client.query("DELETE FROM local_access_events WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM vehicles WHERE plate_number LIKE 'PRIVATE-%'");
  await client.query("DELETE FROM tickets WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query(
    `DELETE FROM card_pass_policies AS policy
     WHERE policy.code LIKE 'DIRECT-%'
       AND EXISTS (
         SELECT 1 FROM parking_lots AS lot
         WHERE lot.name LIKE 'API lot %'
           AND policy.allowed_lot_ids @> to_jsonb(ARRAY[lot.id])
       )`,
  );
  await client.query(
    `DELETE FROM card_pass_policies AS policy
     WHERE policy.code LIKE 'CHANGE-%'
       AND EXISTS (
         SELECT 1 FROM parking_lots AS lot
         WHERE lot.name LIKE 'API lot %'
           AND policy.allowed_lot_ids @> to_jsonb(ARRAY[lot.id])
       )`,
  );
  await client.query("DELETE FROM staff WHERE employee_id LIKE 'HTTP-%'");
  await client.query("DELETE FROM subscriptions WHERE partner_id IN (SELECT id FROM partners WHERE partner_code LIKE 'HTTP-%')");
  await client.query("DELETE FROM pricing_rules WHERE name LIKE 'HTTP pricing %'");
  await client.query("DELETE FROM parking_gates WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM cameras WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM devices WHERE device_id LIKE 'HTTP-%'");
  await client.query("DELETE FROM alerts WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM lpr_logs WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM exit_authorizations WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM parking_sessions WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM local_sync_receipts WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM local_installations WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM iot_gateways WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM parking_slots WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM vehicle_blacklist WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM zones WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM user_role_assignments WHERE site_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM card_pass_registration_requests WHERE created_by IN (SELECT id FROM users WHERE email LIKE 'http-access-%@example.invalid')");
  await client.query("DELETE FROM support_access_grants WHERE requester_id IN (SELECT id FROM users WHERE email LIKE 'http-access-%@example.invalid')");
  await client.query("DELETE FROM users WHERE parking_lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM support_access_grants WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM support_tickets WHERE source_lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM subscription_plans WHERE code LIKE 'HTTP-%'");
  await client.query("DELETE FROM users WHERE email LIKE 'http-access-%@example.invalid'");
  await client.query("DELETE FROM users WHERE email LIKE 'http-portal-pref-%@example.invalid'");
  await client.query("DELETE FROM users WHERE email LIKE 'http-lost-ticket-foreign-%@example.invalid'");
  await client.query("DELETE FROM users WHERE email LIKE 'http-promotion-foreign-%@example.invalid'");
  await client.query(
    `DELETE FROM organization_site_roles
     WHERE organization_id IN (SELECT id FROM organizations WHERE organization_code LIKE 'HTTP-%')
        OR parking_lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')`,
  );
  await client.query("DELETE FROM monthly_pass_import_batches WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM capacity_snapshots WHERE lot_id IN (SELECT id FROM parking_lots WHERE name LIKE 'API lot %')");
  await client.query("DELETE FROM parking_lots WHERE name LIKE 'API lot %'");
  await client.query("DELETE FROM partners WHERE partner_code LIKE 'HTTP-%'");
  await client.query("DELETE FROM organizations WHERE organization_code LIKE 'HTTP-%'");
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await testPool.end();
}
