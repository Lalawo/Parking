import type { Pool } from "pg";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  BASE_PARTNER_SAMPLE_LOTS,
  EXPECTED_LOTS,
  EXPECTED_PARTNERS,
  SIMULATED_LOT_NOTE,
  SITES_PER_PARTNER,
  simulationLotCode,
  simulatedLotValues,
  simulatedPartnerValues,
} from "./simulated-network-data";

const EXPECTED_SIMULATED_LOTS = EXPECTED_LOTS - BASE_PARTNER_SAMPLE_LOTS.reduce((sum, count) => sum + count, 0);
const SIMULATED_PARTNER_NUMBERS = [6, 7, 8, 9, 10] as const;

type PartnerRow = {
  id: number;
  partner_code: string | null;
  company_name: string;
  organization_id: number | null;
};

type LotRow = {
  id: number;
  partner_id: number;
  name: string;
  notes: string | null;
  simulation_code: string | null;
};

function fail(message: string): never {
  throw new Error(`Development seed precondition failed: ${message}`);
}

function assertDevelopmentEnvironment() {
  if (process.env.NODE_ENV !== "development") {
    throw new Error(
      "Development/sample seed commands require NODE_ENV=development. Run: NODE_ENV=development pnpm --filter @workspace/scripts run seed-simulated-network",
    );
  }
}

export async function seedSimulatedNetwork(database: Pick<Pool, "connect">) {
  assertDevelopmentEnvironment();
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      "parkos-development-simulated-network-v1",
    ]);

    const partnersResult = await client.query<PartnerRow>(`
      SELECT id, partner_code, company_name, organization_id
      FROM partners
      ORDER BY id
      FOR UPDATE
    `);
    const basePartners = partnersResult.rows.filter((partner) => partner.partner_code === null);
    if (basePartners.length !== BASE_PARTNER_SAMPLE_LOTS.length) {
      fail(`expected exactly five existing sample partners without a simulation code; found ${basePartners.length}. No data was changed.`);
    }

    const partnerByNumber = new Map<number, PartnerRow>();
    for (const [index, partner] of basePartners.entries()) {
      partnerByNumber.set(index + 1, partner);
    }

    for (const partner of partnersResult.rows.filter((row) => row.partner_code !== null)) {
      const match = /^PARKOS-SIM-P-(00[6-9]|010)$/.exec(partner.partner_code!);
      if (!match) {
        fail(`unexpected coded partner #${partner.id} (${partner.partner_code}); expected only PARKOS-SIM-P-006 through PARKOS-SIM-P-010.`);
      }
      const partnerNumber = Number(match[1]);
      const expected = simulatedPartnerValues(partnerNumber);
      if (partner.company_name !== expected.companyName) {
        fail(`partner code ${partner.partner_code} belongs to an unexpected partner record.`);
      }
      partnerByNumber.set(partnerNumber, partner);
    }

    const lotResult = await client.query<LotRow>(`
      SELECT id, partner_id, name, notes, simulation_code
      FROM parking_lots
      ORDER BY id
      FOR UPDATE
    `);
    const existingLotsByPartner = new Map<number, LotRow[]>();
    const originalLotsByPartner = new Map<number, LotRow[]>();
    const existingLotCodes = new Map<string, LotRow>();
    for (const lot of lotResult.rows) {
      const simulatedByCode = lot.simulation_code !== null;
      const simulatedByProvenance = lot.notes?.startsWith(SIMULATED_LOT_NOTE) ?? false;
      if (simulatedByCode || simulatedByProvenance) {
        const partnerNumber = [...partnerByNumber.entries()].find(([, partner]) => partner.id === lot.partner_id)?.[0];
        if (partnerNumber === undefined) {
          fail(`simulated lot #${lot.id} is linked to an unrecognized partner #${lot.partner_id}.`);
        }
        const partnerLots = existingLotsByPartner.get(partnerNumber) ?? [];
        partnerLots.push(lot);
        existingLotsByPartner.set(partnerNumber, partnerLots);
        if (lot.simulation_code !== null) {
          if (existingLotCodes.has(lot.simulation_code)) {
            fail(`duplicate simulated lot code ${lot.simulation_code}.`);
          }
          existingLotCodes.set(lot.simulation_code, lot);
        }
      } else {
        const partnerNumber = [...partnerByNumber.entries()].find(([, partner]) => partner.id === lot.partner_id)?.[0];
        if (partnerNumber === undefined || partnerNumber > BASE_PARTNER_SAMPLE_LOTS.length) {
          fail(`unmarked lot #${lot.id} is not one of the five expected sample sites.`);
        }
        const partnerLots = originalLotsByPartner.get(partnerNumber) ?? [];
        partnerLots.push(lot);
        originalLotsByPartner.set(partnerNumber, partnerLots);
      }
    }

    const originalCount = [...originalLotsByPartner.values()].reduce((sum, lots) => sum + lots.length, 0);
    if (originalCount !== BASE_PARTNER_SAMPLE_LOTS.reduce((sum, count) => sum + count, 0)) {
      fail(`expected exactly five unmarked original sample sites; found ${originalCount}.`);
    }
    for (const [index, expectedCount] of BASE_PARTNER_SAMPLE_LOTS.entries()) {
      const partnerNumber = index + 1;
      const actualCount = originalLotsByPartner.get(partnerNumber)?.length ?? 0;
      if (actualCount !== expectedCount) {
        fail(`sample partner #${partnerNumber} should retain ${expectedCount} original site(s); found ${actualCount}.`);
      }
    }

    const originalLotIds = [...originalLotsByPartner.values()].flat().map((lot) => lot.id);
    const originalManagerRows = await client.query(`
      SELECT id, partner_id, organization_id, parking_lot_id, relationship_role,
             is_primary_manager, valid_from, valid_to, status, changed_by, created_at
      FROM organization_site_roles
      WHERE parking_lot_id = ANY($1::int[])
      ORDER BY id
      FOR UPDATE
    `, [originalLotIds]);
    const originalManagerSnapshot = JSON.stringify(originalManagerRows.rows);
    const sampleManagerCheck = await client.query<{
      parking_lot_id: number;
      partner_id: number;
      manager_count: number;
      matching_manager_count: number;
    }>(`
      SELECT l.id AS parking_lot_id, l.partner_id,
             count(r.id) FILTER (
               WHERE r.status = 'active' AND r.is_primary_manager
             )::int AS manager_count,
             count(r.id) FILTER (
               WHERE r.status = 'active' AND r.is_primary_manager
                 AND r.relationship_role = 'operator'
                 AND r.partner_id = l.partner_id
                 AND (r.organization_id IS NULL OR r.organization_id = p.organization_id)
             )::int AS matching_manager_count
      FROM parking_lots l
      JOIN partners p ON p.id = l.partner_id
      LEFT JOIN organization_site_roles r ON r.parking_lot_id = l.id
      WHERE l.id = ANY($1::int[])
      GROUP BY l.id, l.partner_id, p.organization_id
      ORDER BY l.id
    `, [originalLotIds]);
    if (sampleManagerCheck.rows.length !== originalLotIds.length || sampleManagerCheck.rows.some(
      (row) => row.manager_count !== 1 || row.matching_manager_count !== 1,
    )) {
      fail("one or more original sample sites do not have exactly one matching active primary operator. Existing manager links were left untouched.");
    }

    for (const partnerNumber of SIMULATED_PARTNER_NUMBERS) {
      if (partnerByNumber.has(partnerNumber)) continue;
      const values = simulatedPartnerValues(partnerNumber);
      const inserted = await client.query<PartnerRow>(`
        INSERT INTO partners (
          partner_code, partner_type, company_name, tax_code, address, city,
          contact_person, phone, email, commission_rate, status, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        RETURNING id, partner_code, company_name, organization_id
      `, [
        values.partnerCode, values.partnerType, values.companyName, values.taxCode, values.address,
        values.city, values.contactPerson, values.phone, values.email, values.commissionRate,
        values.status, values.notes,
      ]);
      partnerByNumber.set(partnerNumber, inserted.rows[0]);
    }

    if (partnerByNumber.size !== EXPECTED_PARTNERS) {
      fail(`partner registry would contain ${partnerByNumber.size} recognized partners, expected ${EXPECTED_PARTNERS}.`);
    }

    for (let partnerNumber = 1; partnerNumber <= EXPECTED_PARTNERS; partnerNumber++) {
      const partner = partnerByNumber.get(partnerNumber);
      if (!partner) fail(`missing partner sequence ${partnerNumber}.`);

      const originalCountForPartner = BASE_PARTNER_SAMPLE_LOTS[partnerNumber - 1] ?? 0;
      const expectedSimulatedCount = SITES_PER_PARTNER - originalCountForPartner;
      const simulatedLots = (existingLotsByPartner.get(partnerNumber) ?? []).sort((a, b) => a.id - b.id);
      if (simulatedLots.length > expectedSimulatedCount) {
        fail(`partner sequence ${partnerNumber} has ${simulatedLots.length} simulated sites; expected at most ${expectedSimulatedCount}.`);
      }

      for (const [index, lot] of simulatedLots.entries()) {
        const expectedCode = simulationLotCode(partnerNumber, index + 1);
        if (lot.simulation_code !== null && lot.simulation_code !== expectedCode) {
          fail(`simulated lot #${lot.id} has code ${lot.simulation_code}, expected ${expectedCode}.`);
        }
        if (lot.simulation_code === null) {
          await client.query("UPDATE parking_lots SET simulation_code = $1 WHERE id = $2", [expectedCode, lot.id]);
          lot.simulation_code = expectedCode;
        }
      }

      for (let simulatedNumber = simulatedLots.length + 1; simulatedNumber <= expectedSimulatedCount; simulatedNumber++) {
        const values = simulatedLotValues(partnerNumber, simulatedNumber);
        if (existingLotCodes.has(values.simulationCode)) {
          fail(`simulation code ${values.simulationCode} already belongs to another site.`);
        }
        const inserted = await client.query<LotRow>(`
          INSERT INTO parking_lots (
            name, address, city, partner_id, capacity, motorbike_capacity,
            car_capacity, site_type, parking_mode, entry_lane_count, exit_lane_count,
            opening_hour, closing_hour, status, notes, simulation_code, latitude, longitude
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18
          )
          RETURNING id, partner_id, name, notes, simulation_code
        `, [
          values.name, values.address, values.city, partner.id, values.capacity,
          values.motorbikeCapacity, values.carCapacity, values.siteType, values.parkingMode,
          values.entryLaneCount, values.exitLaneCount, values.openingHour, values.closingHour,
          values.status, values.notes, values.simulationCode, values.latitude, values.longitude,
        ]);
        const lot = inserted.rows[0];
        existingLotCodes.set(values.simulationCode, lot);
        const manager = await client.query(`
          INSERT INTO organization_site_roles (
            partner_id, organization_id, parking_lot_id, relationship_role, is_primary_manager, status
          ) VALUES ($1, $2, $3, 'operator', true, 'active')
          RETURNING id
        `, [partner.id, partner.organization_id, lot.id]);
        if (manager.rowCount !== 1) {
          fail(`could not create exactly one primary manager for simulated site ${values.simulationCode}.`);
        }
      }
    }

    const [counts] = (await client.query<{
      partners: number;
      lots: number;
      simulated_lots: number;
      partner_count: number;
    }>(`
      SELECT (SELECT count(*)::int FROM partners) AS partners,
             (SELECT count(*)::int FROM parking_lots) AS lots,
             (SELECT count(*)::int FROM parking_lots WHERE simulation_code IS NOT NULL) AS simulated_lots,
             (SELECT count(DISTINCT partner_id)::int FROM parking_lots) AS partner_count
    `)).rows;
    if (
      counts.partners !== EXPECTED_PARTNERS
      || counts.lots !== EXPECTED_LOTS
      || counts.simulated_lots !== EXPECTED_SIMULATED_LOTS
      || counts.partner_count !== EXPECTED_PARTNERS
    ) {
      fail(
        `post-seed totals are ${counts.partners} partners, ${counts.lots} sites, ${counts.simulated_lots} simulated sites across ${counts.partner_count} partners; expected 10, 200, 195, and 10.`,
      );
    }

    const invalidSiteAssignments = await client.query(`
      SELECT l.id
      FROM parking_lots l
      JOIN partners p ON p.id = l.partner_id
      LEFT JOIN organization_site_roles r
        ON r.parking_lot_id = l.id
       AND r.status = 'active'
       AND r.is_primary_manager = true
      GROUP BY l.id, l.partner_id, p.organization_id
      HAVING count(r.id) <> 1
         OR count(r.id) FILTER (
           WHERE r.relationship_role = 'operator'
             AND r.partner_id = l.partner_id
             AND (r.organization_id IS NULL OR r.organization_id = p.organization_id)
         ) <> 1
    `);
    if (invalidSiteAssignments.rowCount) {
      fail(`${invalidSiteAssignments.rowCount} site(s) do not have exactly one matching active primary manager.`);
    }

    const afterOriginalManagerRows = await client.query(`
      SELECT id, partner_id, organization_id, parking_lot_id, relationship_role,
             is_primary_manager, valid_from, valid_to, status, changed_by, created_at
      FROM organization_site_roles
      WHERE parking_lot_id = ANY($1::int[])
      ORDER BY id
    `, [originalLotIds]);
    if (JSON.stringify(afterOriginalManagerRows.rows) !== originalManagerSnapshot) {
      fail("an original sample site's manager relationships changed during seeding.");
    }

    await client.query("COMMIT");
    console.log(
      `Verified development parking network: ${counts.partners} partners, ${counts.lots} sites, ${counts.simulated_lots} simulated sites. Original sample sites and manager links were preserved.`,
    );
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function seed() {
  let database: Pool | undefined;
  try {
    assertDevelopmentEnvironment();
    const workspaceDatabase = await import("@workspace/db");
    database = workspaceDatabase.pool;
    await seedSimulatedNetwork(database);
  } catch (error) {
    console.error("Simulated parking network seed failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await database?.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void seed();
}
