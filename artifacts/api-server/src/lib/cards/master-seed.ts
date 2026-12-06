import { eq } from "drizzle-orm";
import {
  cardFormatsTable, cardPoliciesTable, cardPolicyRulesTable, cardProductsTable, cardProvidersTable, cardTechnologiesTable, cardTypesTable, db,
} from "@workspace/db";
import { ensurePlatformWarehouse } from "./warehouses";

/** Default catalogue (TQ-10). "Thẻ tháng" is deliberately not a card type: it is an entitlement. */
const CARD_TYPES = [
  { code: "INDIVIDUAL", name: "Thẻ cá nhân", defaultTargetType: "CUSTOMER", description: "Khách hàng cá nhân gửi xe thường xuyên." },
  { code: "VEHICLE", name: "Thẻ xe", defaultTargetType: "VEHICLE", description: "Gắn với một xe cụ thể (thẻ dán kính, UHF)." },
  { code: "CORPORATE", name: "Thẻ doanh nghiệp", defaultTargetType: "BUSINESS", description: "Doanh nghiệp quản lý, dùng cho xe/nhân viên được chỉ định." },
  { code: "RESIDENT", name: "Thẻ cư dân", defaultTargetType: "RESIDENT", description: "Cư dân tòa nhà, gắn căn hộ." },
  { code: "EMPLOYEE", name: "Thẻ nhân viên", defaultTargetType: "EMPLOYEE", description: "Nhân viên của doanh nghiệp thuê chỗ." },
  { code: "VISITOR", name: "Thẻ khách", defaultTargetType: "VISITOR", description: "Khách vãng lai, thời hạn ngắn." },
  { code: "VIP", name: "Thẻ VIP", defaultTargetType: "CUSTOMER", description: "Khách ưu tiên theo chính sách riêng." },
  { code: "MANAGEMENT", name: "Thẻ quản lý", defaultTargetType: "STAFF", description: "Nhân sự vận hành, quản lý bãi." },
];
const TECHNOLOGIES = [
  { code: "RFID_125K", name: "RFID 125kHz (EM/Proximity)", credentialKind: "RFID" },
  { code: "MIFARE", name: "MIFARE / NFC 13.56MHz", credentialKind: "NFC" },
  { code: "QR", name: "Mã QR", credentialKind: "QR" },
  { code: "UHF", name: "UHF tầm xa (dán kính)", credentialKind: "UHF" },
];
const FORMATS = [
  { code: "HEX_UID", name: "UID dạng HEX (8–20 ký tự)", technology: "MIFARE", uidPattern: "^[0-9A-F]{8,20}$", example: "04A1B2C3D4" },
  { code: "DEC_10", name: "Số thẻ 10 chữ số", technology: "RFID_125K", uidPattern: "^[0-9]{8,12}$", example: "0012345678" },
  { code: "ALNUM", name: "Chữ và số tự do (4–32 ký tự)", technology: null, uidPattern: "^[0-9A-Z._-]{4,32}$", example: "THE-000123" },
  { code: "QR_TOKEN", name: "Mã QR (8–64 ký tự)", technology: "QR", uidPattern: "^[0-9A-Z._:-]{8,64}$", example: "PKQR-9F2C1A7B" },
  { code: "EPC_HEX", name: "Mã EPC UHF (HEX 16–32 ký tự)", technology: "UHF", uidPattern: "^[0-9A-F]{16,32}$", example: "E2801160600002086F9A1C21" },
];
const PRODUCTS = [
  { productCode: "SP-RFID-CANHAN", name: "Thẻ cá nhân RFID", type: "INDIVIDUAL", technology: "RFID_125K", format: "ALNUM" },
  { productCode: "SP-RFID-CUDAN", name: "Thẻ cư dân RFID", type: "RESIDENT", technology: "RFID_125K", format: "ALNUM" },
  { productCode: "SP-MIFARE-NHANVIEN", name: "Thẻ nhân viên MIFARE", type: "EMPLOYEE", technology: "MIFARE", format: "ALNUM" },
  { productCode: "SP-MIFARE-DOANHNGHIEP", name: "Thẻ doanh nghiệp MIFARE", type: "CORPORATE", technology: "MIFARE", format: "ALNUM" },
  { productCode: "SP-UHF-XE", name: "Thẻ xe UHF dán kính", type: "VEHICLE", technology: "UHF", format: "ALNUM" },
  { productCode: "SP-QR-KHACH", name: "Thẻ khách QR", type: "VISITOR", technology: "QR", format: "ALNUM" },
  { productCode: "SP-MIFARE-VIP", name: "Thẻ VIP MIFARE", type: "VIP", technology: "MIFARE", format: "ALNUM" },
  { productCode: "SP-RFID-QUANLY", name: "Thẻ quản lý RFID", type: "MANAGEMENT", technology: "RFID_125K", format: "ALNUM" },
];
const GLOBAL_RULES: Record<string, string> = {
  ALLOW_SHARED_CARD: "false",
  MAX_ACTIVE_ASSIGNMENTS: "1",
  MAX_CARDS_PER_HOLDER: "5",
  REQUIRE_ISSUANCE_APPROVAL: "false",
  REQUIRE_PLATE_MATCH: "false",
  DENY_ON_PLATE_MISMATCH: "false",
  OFFLINE_GRACE_HOURS: "24",
  MAX_CONCURRENT_SESSIONS: "1",
  REQUIRE_DEPOSIT: "false",
};

let ready: Promise<void> | null = null;

/** Idempotent: inserts only what is missing, never overwrites edits made by Super Admin. */
export function ensureCardMasterData(): Promise<void> {
  if (!ready) {
    ready = seed().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

async function seed() {
  await db.transaction(async (tx) => {
    await tx.insert(cardTypesTable).values(CARD_TYPES.map((type, index) => ({ ...type, sortOrder: index + 1 }))).onConflictDoNothing();
    await tx.insert(cardTechnologiesTable).values(TECHNOLOGIES).onConflictDoNothing();
    const technologies = await tx.select().from(cardTechnologiesTable);
    const techId = (code: string | null) => technologies.find((item) => item.code === code)?.id ?? null;
    await tx.insert(cardFormatsTable).values(FORMATS.map(({ technology, ...format }) => ({ ...format, technologyId: techId(technology) }))).onConflictDoNothing();
    await tx.insert(cardProvidersTable).values({ code: "NCC-CHUNG", name: "Nhà cung cấp chung", notes: "Dùng khi chưa khai báo nhà cung cấp thẻ cụ thể." }).onConflictDoNothing();
    const [types, formats, [provider]] = await Promise.all([
      tx.select().from(cardTypesTable),
      tx.select().from(cardFormatsTable),
      tx.select().from(cardProvidersTable).where(eq(cardProvidersTable.code, "NCC-CHUNG")).limit(1),
    ]);
    await tx.insert(cardProductsTable).values(PRODUCTS.map((product) => ({
      productCode: product.productCode,
      name: product.name,
      cardTypeId: types.find((item) => item.code === product.type)!.id,
      technologyId: techId(product.technology)!,
      formatId: formats.find((item) => item.code === product.format)?.id ?? null,
      providerId: provider?.id ?? null,
    }))).onConflictDoNothing();
    const [policy] = await tx.insert(cardPoliciesTable).values({
      code: "CS-TOAN-QUOC", name: "Chính sách thẻ toàn quốc", scopeType: "GLOBAL",
      description: "Mặc định cho mọi đối tác và bãi; đối tác/bãi có thể có chính sách riêng ghi đè từng quy tắc.",
    }).onConflictDoNothing().returning();
    // Rules are seeded only together with a brand-new policy, so rules removed later by Super Admin stay removed.
    if (policy) {
      await tx.insert(cardPolicyRulesTable).values(Object.entries(GLOBAL_RULES).map(([ruleType, ruleValue]) => ({ policyId: policy.id, ruleType, ruleValue })))
        .onConflictDoNothing();
    }
    await ensurePlatformWarehouse(tx);
  });
}
