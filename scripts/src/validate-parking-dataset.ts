import { pool } from "@workspace/db";

const EXPECTED_PARTNERS = 10;
const EXPECTED_LOTS = 200;
const LOTS_PER_PARTNER = 20;

// Keep these reference values aligned with Super Admin's lot form and list.
const PROVINCES = [
  "An Giang", "Bắc Ninh", "Cà Mau", "Cao Bằng", "Đắk Lắk", "Điện Biên",
  "Đồng Nai", "Đồng Tháp", "Gia Lai", "Hà Tĩnh", "Hưng Yên", "Khánh Hòa",
  "Lai Châu", "Lâm Đồng", "Lạng Sơn", "Lào Cai", "Nghệ An", "Ninh Bình",
  "Phú Thọ", "Quảng Ngãi", "Quảng Ninh", "Quảng Trị", "Sơn La", "Tây Ninh",
  "Thái Nguyên", "Thanh Hóa", "Tuyên Quang", "Vĩnh Long", "Hà Nội", "Hải Phòng",
  "Huế", "Đà Nẵng", "Cần Thơ", "Hồ Chí Minh",
] as const;

const SITE_TYPES = [
  "residential",
  "shopping_mall",
  "university",
  "factory",
  "hospital",
  "airport",
  "bus_terminal",
  "hotel",
  "urban_parking",
  "independent_parking_lot",
  "other",
] as const;

const PARKING_MODES = ["MODE_1", "MODE_2", "MODE_3", "MODE_4", "CUSTOM"] as const;

function coverageErrors(dimension: string, expected: readonly string[], actual: readonly string[]) {
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual.map(value => value.trim()));
  const missing = expected.filter(value => !actualSet.has(value));
  const unsupported = [...actualSet].filter(value => !expectedSet.has(value));
  const errors: string[] = [];
  if (missing.length) errors.push(`${dimension}: thiếu ${missing.join(", ")}`);
  if (unsupported.length) errors.push(`${dimension}: có giá trị không được hỗ trợ ${unsupported.join(", ")}`);
  return errors;
}

async function validate() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Lệnh này chỉ dành cho dữ liệu development; không chạy với NODE_ENV=production.");
  }

  const errors: string[] = [];
  const [{ rows: partners }, { rows: lots }, { rows: roleRows }] = await Promise.all([
    pool.query<{ id: number; company_name: string; partner_code: string | null; lot_count: number }>(`
      SELECT p.id, p.company_name, p.partner_code, count(l.id)::int AS lot_count
      FROM partners p
      LEFT JOIN parking_lots l ON l.partner_id = p.id
      GROUP BY p.id, p.company_name
      ORDER BY p.id
    `),
    pool.query<{ id: number; partner_id: number; city: string; site_type: string; parking_mode: string; simulation_code: string | null }>(`
      SELECT id, partner_id, city, site_type, parking_mode, simulation_code
      FROM parking_lots
      ORDER BY id
    `),
    pool.query<{
      id: number;
      name: string;
      partner_id: number;
      primary_manager_count: number;
      primary_operator_count: number;
      matching_operator_count: number;
      manager_ids: number[];
    }>(`
      SELECT
        l.id,
        l.name,
        l.partner_id,
        count(r.id) FILTER (WHERE r.is_primary_manager)::int AS primary_manager_count,
        count(r.id) FILTER (
          WHERE r.is_primary_manager AND r.relationship_role = 'operator'
        )::int AS primary_operator_count,
        count(r.id) FILTER (
          WHERE r.is_primary_manager
            AND r.relationship_role = 'operator'
            AND (r.partner_id = l.partner_id OR (r.organization_id IS NOT NULL AND r.organization_id = p.organization_id))
            AND (r.partner_id IS NULL OR r.partner_id = l.partner_id)
            AND (r.organization_id IS NULL OR r.organization_id = p.organization_id)
        )::int AS matching_operator_count,
        coalesce(
          array_agg(r.id) FILTER (WHERE r.is_primary_manager),
          ARRAY[]::integer[]
        ) AS manager_ids
      FROM parking_lots l
      JOIN partners p ON p.id = l.partner_id
      LEFT JOIN organization_site_roles r
        ON r.parking_lot_id = l.id
       AND r.status = 'active'
       AND r.is_primary_manager = true
      GROUP BY l.id, l.name, l.partner_id, p.organization_id
      ORDER BY l.id
    `),
  ]);

  if (partners.length !== EXPECTED_PARTNERS) {
    errors.push(`Đối tác: cần đúng ${EXPECTED_PARTNERS}, hiện có ${partners.length}.`);
  }
  if (lots.length !== EXPECTED_LOTS) {
    errors.push(`Tổng bãi xe: cần đúng ${EXPECTED_LOTS}, hiện có ${lots.length}.`);
  }
  const simulatedPartners = partners.filter(partner => partner.partner_code?.match(/^PARKOS-SIM-P-00[6-9]$|^PARKOS-SIM-P-010$/));
  if (simulatedPartners.length !== 5) {
    errors.push(`Đối tác mô phỏng: cần đúng 5 đối tác có mã provenance, hiện có ${simulatedPartners.length}.`);
  }
  const simulatedLots = lots.filter(lot => lot.simulation_code !== null);
  const simulatedLotCodes = new Set(simulatedLots.map(lot => lot.simulation_code));
  const malformedLotCodes = simulatedLots.filter(lot =>
    !/^PARKOS-SIM-L-P(?:0[1-9]|10)-(?:0[1-9]|1[0-9]|20)$/.test(lot.simulation_code ?? ""),
  );
  if (
    simulatedLots.length !== EXPECTED_LOTS - 5
    || simulatedLotCodes.size !== simulatedLots.length
    || malformedLotCodes.length > 0
  ) {
    errors.push(`Bãi mô phỏng: cần đúng 195 bãi có mã simulation_code duy nhất và hợp lệ, hiện có ${simulatedLots.length}.`);
  }

  const imbalancedPartners = partners.filter(partner => partner.lot_count !== LOTS_PER_PARTNER);
  if (imbalancedPartners.length) {
    errors.push(
      `Phân bổ đối tác: mỗi đối tác cần ${LOTS_PER_PARTNER} bãi; lệch: ${
        imbalancedPartners.map(partner => `${partner.company_name} (#${partner.id}): ${partner.lot_count}`).join("; ")
      }.`,
    );
  }

  errors.push(...coverageErrors("Tỉnh/thành", PROVINCES, lots.map(lot => lot.city)));
  errors.push(...coverageErrors("Site Type", SITE_TYPES, lots.map(lot => lot.site_type)));
  errors.push(...coverageErrors("Parking Mode", PARKING_MODES, lots.map(lot => lot.parking_mode)));

  const roleProblems = roleRows.filter(row =>
    row.primary_manager_count !== 1
    || row.primary_operator_count !== 1
    || row.matching_operator_count !== 1,
  );
  if (roleProblems.length) {
    errors.push(
      `Quan hệ quản lý chính: ${roleProblems.length}/${roleRows.length} bãi không có đúng một quan hệ active primary operator khớp partner_id. ${
        roleProblems.slice(0, 30).map(row =>
          `bãi #${row.id} (${row.name}), partner #${row.partner_id}: ${row.primary_manager_count} primary, ${row.primary_operator_count} operator, ${row.matching_operator_count} khớp, IDs [${row.manager_ids.join(", ")}]`,
        ).join("; ")
      }${roleProblems.length > 30 ? "; còn vấn đề khác chưa hiển thị" : ""}.`,
    );
  }

  console.log(`Kiểm tra dữ liệu development: ${partners.length} đối tác, ${lots.length} bãi xe.`);
  console.log(`Phân bổ: ${imbalancedPartners.length ? "có sai lệch" : `${LOTS_PER_PARTNER} bãi/đối tác`}.`);
  console.log(`Độ phủ: tỉnh/thành ${new Set(lots.map(lot => lot.city.trim())).size}/${PROVINCES.length}, Site Type ${new Set(lots.map(lot => lot.site_type.trim())).size}/${SITE_TYPES.length}, Parking Mode ${new Set(lots.map(lot => lot.parking_mode.trim())).size}/${PARKING_MODES.length}.`);
  console.log(`Quan hệ quản lý chính: ${roleRows.length - roleProblems.length}/${roleRows.length} bãi đạt.`);

  if (errors.length) {
    console.error("Dữ liệu chưa đạt:");
    for (const error of errors) console.error(`- ${error}`);
    process.exitCode = 1;
  } else {
    console.log("PASS: Bộ dữ liệu đủ số lượng, phân bổ, phân loại và quan hệ quản lý chính.");
  }
}

try {
  await validate();
} catch (error) {
  console.error("Không thể kiểm tra bộ dữ liệu development:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
