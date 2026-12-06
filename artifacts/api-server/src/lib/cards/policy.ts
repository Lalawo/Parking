import { and, eq, inArray, or, sql } from "drizzle-orm";
import { cardFeePoliciesTable, cardPoliciesTable, cardPolicyRulesTable } from "@workspace/db";
import { vnDate, type Executor } from "./common";

export type EffectiveRules = {
  ALLOW_SHARED_CARD: boolean;
  MAX_ACTIVE_ASSIGNMENTS: number;
  MAX_CARDS_PER_HOLDER: number;
  REQUIRE_ISSUANCE_APPROVAL: boolean;
  REQUIRE_PLATE_MATCH: boolean;
  DENY_ON_PLATE_MISMATCH: boolean;
  OFFLINE_GRACE_HOURS: number;
  MAX_CONCURRENT_SESSIONS: number;
  ALLOWED_TARGET_TYPES: string[] | null;
  REQUIRE_DEPOSIT: boolean;
  /** Which policies (code@version) produced these values, recorded on every access decision. */
  version: string;
};

export const DEFAULT_RULES: Omit<EffectiveRules, "version"> = {
  ALLOW_SHARED_CARD: false,
  MAX_ACTIVE_ASSIGNMENTS: 1,
  MAX_CARDS_PER_HOLDER: 5,
  REQUIRE_ISSUANCE_APPROVAL: false,
  REQUIRE_PLATE_MATCH: false,
  DENY_ON_PLATE_MISMATCH: false,
  OFFLINE_GRACE_HOURS: 24,
  MAX_CONCURRENT_SESSIONS: 1,
  ALLOWED_TARGET_TYPES: null,
  REQUIRE_DEPOSIT: false,
};

export const RULE_LABELS: Record<string, string> = {
  ALLOW_SHARED_CARD: "Cho phép một thẻ có nhiều lần gán (gán phụ/tạm thời)",
  MAX_ACTIVE_ASSIGNMENTS: "Số lần gán hiệu lực tối đa của một thẻ",
  MAX_CARDS_PER_HOLDER: "Số thẻ đang dùng tối đa của một chủ thể",
  REQUIRE_ISSUANCE_APPROVAL: "Cấp thẻ phải được Đối tác/Super Admin duyệt",
  REQUIRE_PLATE_MATCH: "Bắt buộc có biển số khớp khi qua cổng",
  DENY_ON_PLATE_MISMATCH: "Biển số không khớp thì từ chối (thay vì chờ xác nhận)",
  OFFLINE_GRACE_HOURS: "Số giờ Local Core được dùng gói đồng bộ khi mất kết nối",
  MAX_CONCURRENT_SESSIONS: "Số xe gửi cùng lúc tối đa (mặc định cho quyền mới)",
  ALLOWED_TARGET_TYPES: "Đối tượng được cấp (danh sách, phân cách dấu phẩy)",
  REQUIRE_DEPOSIT: "Bắt buộc thu tiền cọc khi cấp thẻ",
};

function parseRule(key: keyof typeof DEFAULT_RULES, value: string): unknown {
  const defaults = DEFAULT_RULES[key];
  if (typeof defaults === "boolean") return ["true", "1", "yes", "on"].includes(value.trim().toLowerCase());
  if (typeof defaults === "number") {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? Math.floor(number) : defaults;
  }
  const list = value.split(",").map((item) => item.trim().toUpperCase()).filter(Boolean);
  return list.length ? list : null;
}

const scopeRank = (scopeType: string, cardTypeId: number | null) =>
  ({ GLOBAL: 0, PARTNER: 2, SITE: 4 }[scopeType] ?? 0) + (cardTypeId ? 1 : 0);

/** SITE > PARTNER > GLOBAL; a card-type specific policy beats a generic one at the same scope. */
export async function effectiveRules(ex: Executor, input: { lotId?: number | null; partnerId?: number | null; cardTypeId?: number | null }): Promise<EffectiveRules> {
  const scopes = [eq(cardPoliciesTable.scopeType, "GLOBAL")];
  if (input.partnerId) scopes.push(and(eq(cardPoliciesTable.scopeType, "PARTNER"), eq(cardPoliciesTable.partnerId, input.partnerId))!);
  if (input.lotId) scopes.push(and(eq(cardPoliciesTable.scopeType, "SITE"), eq(cardPoliciesTable.lotId, input.lotId))!);
  const policies = await ex.select().from(cardPoliciesTable).where(and(
    eq(cardPoliciesTable.status, "active"),
    or(...scopes),
    input.cardTypeId ? or(sql`${cardPoliciesTable.cardTypeId} is null`, eq(cardPoliciesTable.cardTypeId, input.cardTypeId)) : sql`${cardPoliciesTable.cardTypeId} is null`,
  ));
  policies.sort((left, right) => scopeRank(left.scopeType, left.cardTypeId) - scopeRank(right.scopeType, right.cardTypeId));
  const rules = policies.length
    ? await ex.select().from(cardPolicyRulesTable).where(inArray(cardPolicyRulesTable.policyId, policies.map((policy) => policy.id)))
    : [];
  const effective: Record<string, unknown> = { ...DEFAULT_RULES };
  for (const policy of policies) {
    for (const rule of rules.filter((item) => item.policyId === policy.id)) {
      if (rule.ruleType in DEFAULT_RULES) effective[rule.ruleType] = parseRule(rule.ruleType as keyof typeof DEFAULT_RULES, rule.ruleValue);
    }
  }
  return {
    ...(effective as Omit<EffectiveRules, "version">),
    version: policies.length ? policies.map((policy) => `${policy.code}@v${policy.version}`).join("+") : "default",
  };
}

export type FeeType = "ISSUE_FEE" | "REPLACEMENT_FEE" | "LOST_CARD_FEE" | "DAMAGED_CARD_FEE" | "DEPOSIT";
export const FEE_TYPE_LABELS: Record<string, string> = {
  ISSUE_FEE: "Phí cấp thẻ", REPLACEMENT_FEE: "Phí đổi thẻ", LOST_CARD_FEE: "Phí mất thẻ", DAMAGED_CARD_FEE: "Phí hỏng thẻ",
  DEPOSIT: "Tiền cọc", DEPOSIT_COLLECT: "Thu tiền cọc", DEPOSIT_REFUND: "Hoàn tiền cọc", DEPOSIT_FORFEIT: "Giữ tiền cọc", FEE_REFUND: "Hoàn phí",
};

/** Configured amount for a fee (TQ-80) or null when nothing is configured. */
export async function effectiveFee(ex: Executor, input: { lotId: number; partnerId: number; cardTypeId?: number | null; feeType: FeeType; onDate?: string }) {
  const today = input.onDate ?? vnDate();
  const rows = await ex.select().from(cardFeePoliciesTable).where(and(
    eq(cardFeePoliciesTable.status, "active"),
    eq(cardFeePoliciesTable.feeType, input.feeType),
    or(
      eq(cardFeePoliciesTable.scopeType, "GLOBAL"),
      and(eq(cardFeePoliciesTable.scopeType, "PARTNER"), eq(cardFeePoliciesTable.partnerId, input.partnerId)),
      and(eq(cardFeePoliciesTable.scopeType, "SITE"), eq(cardFeePoliciesTable.lotId, input.lotId)),
    ),
    input.cardTypeId ? or(sql`${cardFeePoliciesTable.cardTypeId} is null`, eq(cardFeePoliciesTable.cardTypeId, input.cardTypeId)) : sql`${cardFeePoliciesTable.cardTypeId} is null`,
    sql`(${cardFeePoliciesTable.effectiveFrom} is null or ${cardFeePoliciesTable.effectiveFrom} <= ${today})`,
    sql`(${cardFeePoliciesTable.effectiveTo} is null or ${cardFeePoliciesTable.effectiveTo} >= ${today})`,
  ));
  if (!rows.length) return null;
  rows.sort((left, right) => scopeRank(right.scopeType, right.cardTypeId) - scopeRank(left.scopeType, left.cardTypeId) || right.id - left.id);
  return { amount: Number(rows[0].amount), policyId: rows[0].id, scopeType: rows[0].scopeType };
}
