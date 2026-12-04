import { createHash } from "node:crypto";

function assertDevelopmentTarget() {
  if (process.env.NODE_ENV !== "development") {
    throw new Error("Portal demo data can only be loaded with NODE_ENV=development.");
  }
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required for the development seed.");
  }
  const databaseUrl = new URL(process.env.DATABASE_URL);
  if (/prod(uction)?/i.test(databaseUrl.pathname) || /prod(uction)?/i.test(databaseUrl.hostname)) {
    throw new Error("Refusing to seed a database whose URL identifies it as production.");
  }
}

assertDevelopmentTarget();
const { Pool } = await import("pg");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const DEMO_PREFIX = "[DEV DEMO]";
const OFFSETS_MS = [60_000, 8 * 60_000, 30 * 60_000, 3 * 60_000];
const HEARTBEAT_STATES = ["online", "delayed", "offline", "online"];
const SYNC_STATES = [
  { suffix: "accepted", type: "vehicle_entry", status: "accepted", reason: `${DEMO_PREFIX} Sample acknowledged event; not a live sync.` },
  { suffix: "conflict", type: "vehicle_exit", status: "conflict", reason: `${DEMO_PREFIX} Sample conflict for portal workflow validation.` },
  { suffix: "failed", type: "vehicle_entry", status: "failed", reason: `${DEMO_PREFIX} Sample failed event for portal workflow validation.` },
];

function demoHash(payload) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

async function seed() {
  const client = await pool.connect();
  const counts = {
    contacts: 0,
    contracts: 0,
    organizationUsers: 0,
    partnerHistory: 0,
    subscriptions: 0,
    installations: 0,
    syncReceipts: 0,
    versionHistory: 0,
    paymentWebhooks: 0,
    supportTickets: 0,
  };
  try {
    await client.query("BEGIN");
    const { rows: partners } = await client.query(
      `SELECT id, company_name, contact_person, email, phone, status
       FROM partners ORDER BY id`,
    );

    for (const partner of partners) {
      if (partner.contact_person?.trim()) {
        const contact = await client.query(
          `INSERT INTO organization_contacts (partner_id, name, title, email, phone, is_primary)
           SELECT $1, $2, $3, $4, $5, true
           WHERE NOT EXISTS (
             SELECT 1 FROM organization_contacts
             WHERE partner_id=$1 AND title=$3
           )
           RETURNING id`,
          [partner.id, partner.contact_person.trim(), `${DEMO_PREFIX} copied from partner master`, partner.email, partner.phone],
        );
        counts.contacts += contact.rowCount ?? 0;
      }

      const contract = await client.query(
        `INSERT INTO partner_contracts
           (partner_id, contract_code, service_package, start_date, end_date, platform_fee, fee_payment_status, status, notes)
         VALUES ($1,$2,$3,now(),now() + interval '30 days',0,'unpaid','draft',$4)
         ON CONFLICT (contract_code) DO NOTHING
         RETURNING id`,
        [partner.id, `DEV-DEMO-CONTRACT-${partner.id}`, `${DEMO_PREFIX} Core`, `${DEMO_PREFIX} Draft example only; no billing or legal effect.`],
      );
      counts.contracts += contract.rowCount ?? 0;
    }

    const { rows: [starterPlan] } = await client.query(
      "SELECT id,price_monthly FROM subscription_plans WHERE code='STARTER' ORDER BY id LIMIT 1",
    );
    if (starterPlan) {
      for (const partner of partners) {
        const subscription = await client.query(
          `INSERT INTO subscriptions
             (partner_id,plan_id,billing_cycle,status,start_date,end_date,amount,notes)
           SELECT $1,$2,'monthly','trial',now(),now()+interval '30 days',$3,$4
           WHERE NOT EXISTS (SELECT 1 FROM subscriptions WHERE partner_id=$1)
           RETURNING id`,
          [partner.id, starterPlan.id, starterPlan.price_monthly, `${DEMO_PREFIX} Trial example only; no billing or service activation.`],
        );
        counts.subscriptions += subscription.rowCount ?? 0;
      }
    }

    const { rows: [superAdmin] } = await client.query(
      "SELECT id FROM users WHERE role='super_admin' ORDER BY id LIMIT 1",
    );
    if (superAdmin) {
      for (const partner of partners) {
        const history = await client.query(
          `INSERT INTO partner_status_history (partner_id,from_status,to_status,changed_by,notes)
           SELECT $1,NULL,$2,$3,$4
           WHERE NOT EXISTS (
             SELECT 1 FROM partner_status_history
             WHERE partner_id=$1 AND notes=$4
           )
           RETURNING id`,
          [partner.id, partner.status, superAdmin.id, `${DEMO_PREFIX} Initial history snapshot; not a real status change.`],
        );
        counts.partnerHistory += history.rowCount ?? 0;
      }
    }

    const { rows: scopedUsers } = await client.query(
      `SELECT id, role, partner_id
       FROM users
       WHERE partner_id IS NOT NULL AND role IN ('partner_admin','lot_admin','staff')
       ORDER BY id`,
    );
    for (const user of scopedUsers) {
      const membership = await client.query(
        `INSERT INTO organization_users (partner_id, user_id, role, data_scope)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (partner_id,user_id) DO NOTHING
         RETURNING id`,
        [user.partner_id, user.id, user.role, user.role === "partner_admin" ? "organization" : "site"],
      );
      counts.organizationUsers += membership.rowCount ?? 0;
    }

    const { rows: users } = await client.query(
      `SELECT id, role, partner_id, parking_lot_id FROM users
       WHERE role IN ('super_admin','partner_admin','lot_admin','staff','technical_admin')
       ORDER BY CASE role
         WHEN 'super_admin' THEN 1 WHEN 'partner_admin' THEN 2 WHEN 'lot_admin' THEN 3
         WHEN 'staff' THEN 4 ELSE 5 END`,
    );
    const targetLotIds = [];
    const addLot = (lotId) => {
      if (Number.isInteger(lotId) && lotId > 0 && !targetLotIds.includes(lotId)) targetLotIds.push(lotId);
    };
    for (const user of users) {
      if (user.role === "lot_admin" || user.role === "staff") addLot(user.parking_lot_id);
      if (user.role === "partner_admin" && user.partner_id) {
        const { rows: [lot] } = await client.query(
          "SELECT id FROM parking_lots WHERE partner_id=$1 ORDER BY id LIMIT 1",
          [user.partner_id],
        );
        addLot(lot?.id);
      }
      if (user.role === "technical_admin") {
        const { rows: [assignment] } = await client.query(
          `SELECT li.lot_id FROM user_local_installations uli
           JOIN local_installations li ON li.id=uli.installation_id
           WHERE uli.user_id=$1 ORDER BY li.id LIMIT 1`,
          [user.id],
        );
        addLot(assignment?.lot_id);
      }
    }
    if (targetLotIds.length < 3) {
      const { rows: [extraLot] } = await client.query(
        "SELECT id FROM parking_lots WHERE NOT (id=ANY($1::integer[])) ORDER BY id LIMIT 1",
        [targetLotIds],
      );
      addLot(extraLot?.id);
    }
    if (targetLotIds.length === 0) {
      const { rows: fallbackLots } = await client.query("SELECT id FROM parking_lots ORDER BY id LIMIT 3");
      for (const lot of fallbackLots) addLot(lot.id);
    }

    for (const [index, lotId] of targetLotIds.slice(0, 4).entries()) {
      const { rows: [installation] } = await client.query(
        "SELECT id, name FROM local_installations WHERE lot_id=$1",
        [lotId],
      );
      if (!installation) continue;
      const wasDemo = installation.name.startsWith(DEMO_PREFIX);
      const now = Date.now();
      await client.query(
        `UPDATE local_installations
         SET name=CASE WHEN name LIKE '[DEV DEMO]%' THEN name ELSE $1 || ' (' || $2 || ') ' || name END,
             last_heartbeat_at=CASE WHEN $3 THEN NULL ELSE last_heartbeat_at END,
             last_sync_at=CASE WHEN $3 THEN NULL ELSE last_sync_at END,
             software_version=CASE WHEN $3 THEN NULL ELSE software_version END
         WHERE id=$4`,
        [DEMO_PREFIX, HEARTBEAT_STATES[index % HEARTBEAT_STATES.length], wasDemo, installation.id],
      );
      counts.installations += 1;
      const versionHistory = await client.query(
        `INSERT INTO local_core_version_history (installation_id,old_version,new_version,reported_at)
         SELECT $1,NULL,'1.0.0',now()
         WHERE NOT EXISTS (
           SELECT 1 FROM local_core_version_history
           WHERE installation_id=$1 AND old_version IS NULL AND new_version='1.0.0'
         )
         RETURNING id`,
        [installation.id],
      );
      counts.versionHistory += versionHistory.rowCount ?? 0;

      const { rows: [session] } = await client.query(
        "SELECT id FROM parking_sessions WHERE lot_id=$1 ORDER BY entry_time DESC LIMIT 1",
        [lotId],
      );
      for (const [eventIndex, sample] of SYNC_STATES.entries()) {
        const eventId = `DEV-DEMO-SYNC-${installation.id}-${sample.suffix}`;
        const localSessionId = `DEV-DEMO-LOCAL-${installation.id}-${sample.suffix}`;
        const payload = { eventId, eventType: sample.type, localSessionId, lotId, demo: true };
        const receipt = await client.query(
          `INSERT INTO local_sync_receipts
             (event_id,event_type,local_session_id,payload_hash,lot_id,status,cloud_session_id,reason,received_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (event_id) DO NOTHING
           RETURNING event_id`,
          [
            eventId, sample.type, localSessionId, demoHash(payload), lotId, sample.status,
            sample.status === "accepted" ? session?.id ?? null : null,
            sample.reason, new Date(now - (eventIndex + 1) * 5 * 60_000),
          ],
        );
        counts.syncReceipts += receipt.rowCount ?? 0;
      }
    }

    const policy = await client.query(
      `INSERT INTO local_core_version_policy (id,minimum_supported_version)
       VALUES (1,'1.0.0')
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
    );
    if (policy.rowCount && superAdmin) {
      await client.query(
        `INSERT INTO local_core_version_policy_history
           (previous_minimum_version,new_minimum_version,changed_by_user_id,changed_by_name)
         VALUES (NULL,'1.0.0',$1,$2)`,
        [superAdmin.id, `${DEMO_PREFIX} Seed`],
      );
    }

    const webhookEvents = await client.query(
      `INSERT INTO payment_webhook_events
         (provider_event_id,transaction_id,event_type,provider_payment_id,amount,received_at)
       SELECT 'DEV-DEMO-PAYMENT-EVENT-' || t.id,t.id,'payment.succeeded',
              COALESCE(t.provider_payment_id,'DEV-DEMO-PAYMENT-' || t.id),t.amount,t.created_at
       FROM transactions t
       WHERE t.idempotency_key LIKE 'sim-anpr-session-v1:%'
       ON CONFLICT (provider_event_id) DO NOTHING
       RETURNING id`,
    );
    counts.paymentWebhooks = webhookEvents.rowCount ?? 0;

    const ticketStatuses = ["open", "in_progress", "waiting", "resolved", "closed"];
    for (const [index, user] of users.entries()) {
      const ticketNumber = `DEV-DEMO-SUPPORT-${user.id}`;
      const lotId = user.parking_lot_id ?? targetLotIds[index % Math.max(targetLotIds.length, 1)] ?? null;
      const createdAt = new Date(Date.now() - (index + 1) * 3 * 60 * 60_000);
      const status = ticketStatuses[index % ticketStatuses.length];
      const dueAt = new Date(createdAt.getTime() + 24 * 60 * 60_000);
      const ticket = await client.query(
        `INSERT INTO support_tickets
           (ticket_number,subject,description,category,priority,status,requester_id,source_lot_id,source_label,sla_due_at,created_at,updated_at,resolved_at)
         VALUES ($1,$2,$3,'development_demo','normal',$4,$5,$6,$7,$8,$9,$9,$10)
         ON CONFLICT (ticket_number) DO NOTHING
         RETURNING id`,
        [
          ticketNumber, `${DEMO_PREFIX} Yêu cầu kiểm tra portal ${user.role}`,
          `${DEMO_PREFIX} Bản ghi kiểm thử có nhãn; không đại diện cho sự cố thật.`,
          status, user.id, lotId, `${DEMO_PREFIX} portal development sample`, dueAt, createdAt,
          status === "resolved" || status === "closed" ? createdAt : null,
        ],
      );
      if (ticket.rowCount) {
        counts.supportTickets += 1;
        await client.query(
          `INSERT INTO support_ticket_events (ticket_id,actor_id,action,to_value,note,created_at)
           VALUES ($1,$2,'created',$3,$4,$5)`,
          [ticket.rows[0].id, user.id, status, `${DEMO_PREFIX} workflow seed`, createdAt],
        );
      }
    }

    await client.query("COMMIT");
    console.log(`Development-only portal data seeded idempotently: ${JSON.stringify(counts)}`);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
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
