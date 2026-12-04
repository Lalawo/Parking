import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { Pool } from "pg";
import { seedSimulatedNetwork } from "./seed-simulated-network";
import { SIMULATED_LOT_NOTE } from "./simulated-network-data";
import { getSeedTestDatabaseUrl } from "./seed-test-database";

const databaseUrl = getSeedTestDatabaseUrl();
const adminPool = new Pool({ connectionString: databaseUrl });
const createdSchemas: string[] = [];

after(async () => {
  if (!adminPool) return;
  for (const schema of createdSchemas) {
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  }
  await adminPool.end();
});

type SeedCounts = {
  partners: number;
  sites: number;
  managerLinks: number;
};

async function withSeedDatabase(
  baseSiteCount: number,
  callback: (database: Pool) => Promise<void>,
) {
  assert.ok(adminPool, "PARKOS_SEED_TEST_DATABASE_URL is required for these integration tests.");
  const schema = `seed_test_${randomUUID().replaceAll("-", "")}`;
  createdSchemas.push(schema);
  await adminPool.query(`CREATE SCHEMA "${schema}"`);

  const database = new Pool({
    connectionString: databaseUrl,
    options: `-c search_path=${schema}`,
  });

  try {
    await createFixtureSchema(database);
    await insertBaseRecords(database, baseSiteCount);
    await callback(database);
  } finally {
    await database.end();
  }
}

async function createFixtureSchema(database: Pool) {
  await database.query(`
    CREATE TABLE partners (
      id serial PRIMARY KEY,
      partner_code text UNIQUE,
      partner_type text,
      company_name text NOT NULL,
      tax_code text,
      address text,
      city text,
      contact_person text,
      phone text,
      email text,
      commission_rate numeric,
      status text,
      notes text,
      organization_id integer
    );
    CREATE TABLE parking_lots (
      id serial PRIMARY KEY,
      name text NOT NULL,
      address text,
      city text,
      partner_id integer NOT NULL,
      capacity integer,
      motorbike_capacity integer,
      car_capacity integer,
      site_type text,
      parking_mode text,
      entry_lane_count integer,
      exit_lane_count integer,
      opening_hour text,
      closing_hour text,
      status text,
      notes text,
      simulation_code text UNIQUE,
      latitude numeric,
      longitude numeric
    );
    CREATE TABLE organization_site_roles (
      id serial PRIMARY KEY,
      partner_id integer NOT NULL,
      organization_id integer,
      parking_lot_id integer NOT NULL,
      relationship_role text NOT NULL,
      is_primary_manager boolean NOT NULL,
      valid_from date DEFAULT current_date,
      valid_to date,
      status text DEFAULT 'active',
      changed_by integer,
      created_at timestamptz DEFAULT now()
    );
  `);
}

async function insertBaseRecords(database: Pool, baseSiteCount: number) {
  for (let partnerNumber = 1; partnerNumber <= 5; partnerNumber++) {
    await database.query(
      "INSERT INTO partners (partner_code, company_name, organization_id) VALUES (NULL, $1, NULL)",
      [`Sample partner ${partnerNumber}`],
    );
  }

  const siteCounts = [2, 2, 1, 0, 0];
  let insertedSites = 0;
  for (const [index, expectedCount] of siteCounts.entries()) {
    const count = Math.min(expectedCount, Math.max(baseSiteCount - insertedSites, 0));
    for (let siteNumber = 1; siteNumber <= count; siteNumber++) {
      const lot = await database.query<{ id: number }>(
        "INSERT INTO parking_lots (name, partner_id) VALUES ($1, $2) RETURNING id",
        [`Sample site ${index + 1}-${siteNumber}`, index + 1],
      );
      await database.query(`
        INSERT INTO organization_site_roles (
          partner_id, organization_id, parking_lot_id, relationship_role,
          is_primary_manager, status
        ) VALUES ($1, NULL, $2, 'operator', true, 'active')
      `, [index + 1, lot.rows[0].id]);
      insertedSites += 1;
    }
  }
  assert.equal(insertedSites, baseSiteCount, "fixture helper should create the requested sample site count");
}

async function readCounts(database: Pool): Promise<SeedCounts> {
  const result = await database.query<SeedCounts>(`
    SELECT
      (SELECT count(*)::int FROM partners) AS partners,
      (SELECT count(*)::int FROM parking_lots) AS sites,
      (SELECT count(*)::int FROM organization_site_roles) AS "managerLinks"
  `);
  return result.rows[0];
}

async function readSequenceValues(database: Pool) {
  const result = await database.query<{ partners: number; sites: number }>(`
    SELECT
      (SELECT last_value::int FROM partners_id_seq) AS partners,
      (SELECT last_value::int FROM parking_lots_id_seq) AS sites
  `);
  return result.rows[0];
}

async function readSiteManagerSnapshot(database: Pool, siteId: number) {
  const site = await database.query(
    "SELECT id, partner_id, notes, simulation_code FROM parking_lots WHERE id = $1",
    [siteId],
  );
  const managerLinks = await database.query(`
    SELECT id, partner_id, organization_id, parking_lot_id, relationship_role,
           is_primary_manager, valid_from, valid_to, status, changed_by, created_at
    FROM organization_site_roles
    WHERE parking_lot_id = $1
    ORDER BY id
  `, [siteId]);
  return { site: site.rows, managerLinks: managerLinks.rows };
}

test("a mismatched starting site count leaves all seed records unchanged", async () => {
  await withSeedDatabase(4, async (database) => {
    const before = await readCounts(database);
    await assert.rejects(
      seedSimulatedNetwork(database),
      /expected exactly five unmarked original sample sites; found 4/,
    );
    assert.deepEqual(await readCounts(database), before);
  });
});

test("a failed retry restores an existing simulated site's missing code and manager links", async () => {
  await withSeedDatabase(5, async (database) => {
    const uncodedSite = await database.query<{ id: number }>(`
      INSERT INTO parking_lots (name, partner_id, notes)
      VALUES ('Previously seeded simulated site', 1, $1)
      RETURNING id
    `, [`${SIMULATED_LOT_NOTE} Retry fixture.`]);
    const siteId = uncodedSite.rows[0].id;
    await database.query(`
      INSERT INTO organization_site_roles (
        partner_id, organization_id, parking_lot_id, relationship_role,
        is_primary_manager, status
      ) VALUES (1, NULL, $1, 'operator', true, 'active')
    `, [siteId]);

    const beforeCounts = await readCounts(database);
    const beforeSiteAndManagers = await readSiteManagerSnapshot(database, siteId);
    assert.equal(beforeSiteAndManagers.site[0]?.simulation_code, null);
    assert.equal(beforeSiteAndManagers.managerLinks.length, 1);

    await database.query(`
      CREATE FUNCTION reject_seed_site() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.simulation_code = 'PARKOS-SIM-L-P02-02' THEN
          IF NOT EXISTS (
            SELECT 1 FROM parking_lots
            WHERE id = ${siteId} AND simulation_code = 'PARKOS-SIM-L-P01-01'
          ) THEN
            RAISE EXCEPTION 'existing simulated site code was not assigned before failure';
          END IF;
          RAISE EXCEPTION 'intentional retry failure after assigning an existing site code';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER reject_seed_site
        BEFORE INSERT ON parking_lots
        FOR EACH ROW EXECUTE FUNCTION reject_seed_site();
    `);

    await assert.rejects(
      seedSimulatedNetwork(database),
      /intentional retry failure after assigning an existing site code/,
    );

    assert.deepEqual(await readCounts(database), beforeCounts);
    const afterSiteAndManagers = await readSiteManagerSnapshot(database, siteId);
    assert.deepEqual(afterSiteAndManagers, beforeSiteAndManagers);
    assert.equal(afterSiteAndManagers.site[0]?.simulation_code, null);

    await database.query("DROP TRIGGER reject_seed_site ON parking_lots");
    await database.query("DROP FUNCTION reject_seed_site()");
  });
});

test("a failure after writes rolls back and a later run remains idempotent", async () => {
  await withSeedDatabase(5, async (database) => {
    const before = await readCounts(database);
    const sequencesBefore = await readSequenceValues(database);
    await database.query(`
      CREATE FUNCTION reject_seed_site() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.simulation_code = 'PARKOS-SIM-L-P02-02' THEN
          RAISE EXCEPTION 'intentional simulated-network seed failure';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER reject_seed_site
        BEFORE INSERT ON parking_lots
        FOR EACH ROW EXECUTE FUNCTION reject_seed_site();
    `);

    await assert.rejects(seedSimulatedNetwork(database), /intentional simulated-network seed failure/);
    assert.deepEqual(await readCounts(database), before);
    const sequencesAfter = await readSequenceValues(database);
    assert.ok(sequencesAfter.partners > sequencesBefore.partners, "simulated partner inserts ran before the failure");
    assert.ok(sequencesAfter.sites > sequencesBefore.sites, "simulated site inserts ran before the failure");

    await database.query("DROP TRIGGER reject_seed_site ON parking_lots");
    await database.query("DROP FUNCTION reject_seed_site()");
    await seedSimulatedNetwork(database);

    const seededCounts = await readCounts(database);
    assert.deepEqual(seededCounts, { partners: 10, sites: 200, managerLinks: 200 });

    await seedSimulatedNetwork(database);
    assert.deepEqual(await readCounts(database), seededCounts);
  });
});
