import { and, desc, eq, or, sql } from "drizzle-orm";
import { db, cardPassCardsTable, cardPassPoliciesTable, ticketsTable } from "@workspace/db";

type Executor = Pick<typeof db, "select">;

export function vietnamToday(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Card statuses that make a physical card unusable at the gate. */
export const BLOCKED_CARD_STATUSES = ["locked", "lost", "damaged", "retired"] as const;
export const CARD_STATUS_LABELS: Record<string, string> = {
  in_stock: "Trong kho",
  allocated: "Đã phân bổ về bãi",
  assigned: "Đang gán cho vé",
  locked: "Tạm khóa",
  lost: "Báo mất",
  damaged: "Hỏng",
  retired: "Đã thu hồi",
};

export type MonthlyPassCheck = {
  found: boolean;
  allowed: boolean;
  /** Short code for UI badges. */
  code: "valid" | "not_found" | "scheduled" | "expired" | "suspended" | "cancelled" | "relationship_ended" | "scope_denied" | "card_blocked";
  message: string;
  paymentWarning: string | null;
  pass: null | {
    id: number;
    ticketNumber: string;
    plateNumber: string;
    vehicleType: string;
    ownerName: string | null;
    cardNumber: string | null;
    rfid: string | null;
    zone: string | null;
    startsAt: string | null;
    expiresAt: string | null;
    membershipStatus: string | null;
    paymentStatus: string;
    policyName: string | null;
    daysLeft: number | null;
  };
};

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const statusRank: Record<MonthlyPassCheck["code"], number> = {
  valid: 0, card_blocked: 1, scope_denied: 2, scheduled: 3, expired: 4, relationship_ended: 5, suspended: 6, cancelled: 7, not_found: 8,
};

/**
 * Finds the monthly pass for a plate or a card/RFID at a parking lot and says whether it
 * lets the vehicle in/out free of charge today. Used by entry, exit pricing and gate lookups.
 */
export async function checkMonthlyPass(
  executor: Executor,
  lotId: number,
  input: { plate?: string | null; credential?: string | null },
): Promise<MonthlyPassCheck> {
  const plate = input.plate?.trim().toUpperCase() || null;
  const credential = input.credential?.trim().toUpperCase() || null;
  const notFound: MonthlyPassCheck = {
    found: false, allowed: false, code: "not_found", paymentWarning: null, pass: null,
    message: credential && !plate ? "Không tìm thấy vé tháng gắn với thẻ này tại bãi." : "Xe không có vé tháng tại bãi này.",
  };
  if (!plate && !credential) return notFound;
  const matches = [] as ReturnType<typeof sql>[];
  if (plate) matches.push(sql`upper(trim(${ticketsTable.plateNumber})) = ${plate}`);
  if (credential) {
    matches.push(sql`upper(trim(coalesce(${ticketsTable.cardNumber}, ''))) = ${credential}`);
    matches.push(sql`upper(trim(coalesce(${ticketsTable.rfid}, ''))) = ${credential}`);
  }
  const candidates = await executor.select().from(ticketsTable).where(and(
    eq(ticketsTable.lotId, lotId),
    eq(ticketsTable.ticketType, "monthly"),
    sql`${ticketsTable.membershipStatus} is not null`,
    or(...matches),
  )).orderBy(desc(ticketsTable.createdAt)).limit(20);
  if (!candidates.length) {
    if (credential) {
      const [card] = await executor.select().from(cardPassCardsTable).where(or(
        sql`upper(${cardPassCardsTable.cardNumber}) = ${credential}`,
        sql`upper(coalesce(${cardPassCardsTable.rfid}, '')) = ${credential}`,
      )).limit(1);
      if (card && (BLOCKED_CARD_STATUSES as readonly string[]).includes(card.status)) {
        return { ...notFound, code: "card_blocked", message: `Thẻ ${card.cardNumber} đang ở trạng thái "${CARD_STATUS_LABELS[card.status]}", không dùng được.` };
      }
    }
    return notFound;
  }
  const today = vietnamToday();
  const policyIds = [...new Set(candidates.map((pass) => pass.cardPassPolicyId).filter((id): id is number => id !== null))];
  const policies = policyIds.length
    ? await executor.select().from(cardPassPoliciesTable).where(sql`${cardPassPoliciesTable.id} in (${sql.join(policyIds.map((id) => sql`${id}`), sql`, `)})`)
    : [];
  const policyById = new Map(policies.map((policy) => [policy.id, policy]));
  const cardNumbers = candidates.flatMap((pass) => [pass.cardNumber, pass.rfid]).filter((value): value is string => Boolean(value?.trim()))
    .map((value) => value.trim().toUpperCase());
  const cards = cardNumbers.length
    ? await executor.select().from(cardPassCardsTable).where(or(
      sql`upper(${cardPassCardsTable.cardNumber}) in (${sql.join(cardNumbers.map((value) => sql`${value}`), sql`, `)})`,
      sql`upper(coalesce(${cardPassCardsTable.rfid}, '')) in (${sql.join(cardNumbers.map((value) => sql`${value}`), sql`, `)})`,
    ))
    : [];

  const evaluated = candidates.map((pass) => {
    const policy = pass.cardPassPolicyId ? policyById.get(pass.cardPassPolicyId) : undefined;
    let code: MonthlyPassCheck["code"] = "valid";
    let message = "Vé tháng còn hiệu lực, xe ra vào miễn phí.";
    if (pass.membershipStatus === "cancelled" || pass.status === "cancelled") {
      code = "cancelled"; message = "Vé tháng đã bị hủy.";
    } else if (pass.membershipStatus === "suspended") {
      code = "suspended"; message = "Vé tháng đang bị tạm khóa.";
    } else if (pass.relationshipValidUntil && pass.relationshipValidUntil < today) {
      code = "relationship_ended"; message = "Quan hệ nhân viên/cư dân đã hết hiệu lực.";
    } else if (pass.expiresAt && pass.expiresAt < today) {
      code = "expired"; message = `Vé tháng đã hết hạn ngày ${pass.expiresAt.split("-").reverse().join("/")}.`;
    } else if (pass.startsAt && pass.startsAt > today) {
      code = "scheduled"; message = `Vé tháng chưa đến ngày hiệu lực (${pass.startsAt.split("-").reverse().join("/")}).`;
    } else if (policy && (!policy.enabled
      || (policy.allowedLotIds.length > 0 && !policy.allowedLotIds.includes(lotId))
      || (policy.allowedZones.length > 0 && pass.zone && !policy.allowedZones.includes(pass.zone)))) {
      code = "scope_denied"; message = policy.enabled ? "Chính sách vé không cho phép bãi/khu vực này." : "Loại vé đã bị Super Admin tạm ngưng.";
    }
    if (code === "valid" && credential) {
      const card = cards.find((item) => item.cardNumber.toUpperCase() === credential || item.rfid?.toUpperCase() === credential);
      if (card && (BLOCKED_CARD_STATUSES as readonly string[]).includes(card.status)) {
        code = "card_blocked"; message = `Thẻ ${card.cardNumber} đang ở trạng thái "${CARD_STATUS_LABELS[card.status]}", không dùng được.`;
      }
    }
    return { pass, policy, code, message };
  }).sort((left, right) => statusRank[left.code] - statusRank[right.code]);

  const best = evaluated[0];
  const pass = best.pass;
  return {
    found: true,
    allowed: best.code === "valid",
    code: best.code,
    message: best.message,
    paymentWarning: best.code === "valid" && pass.paymentStatus !== "paid" ? "Phí tháng chưa được ghi nhận thanh toán." : null,
    pass: {
      id: pass.id,
      ticketNumber: pass.ticketNumber,
      plateNumber: pass.plateNumber,
      vehicleType: pass.vehicleType,
      ownerName: pass.ownerName,
      cardNumber: pass.cardNumber,
      rfid: pass.rfid,
      zone: pass.zone,
      startsAt: pass.startsAt,
      expiresAt: pass.expiresAt,
      membershipStatus: pass.membershipStatus,
      paymentStatus: pass.paymentStatus,
      policyName: best.policy?.name ?? null,
      daysLeft: pass.expiresAt ? daysBetween(today, pass.expiresAt) : null,
    },
  };
}
