export type DiscountDefinition = {
  discountType: "percent" | "fixed" | "free";
  discountValue: number;
};

export function isPromotionApplicable(
  promotion: {
    status: string; startsAt: Date; endsAt: Date; lotId: number | null; vehicleType: string;
  },
  lotId: number,
  vehicleType: string,
  now: Date,
): boolean {
  return promotion.status === "approved"
    && promotion.startsAt <= now && promotion.endsAt > now
    && (promotion.lotId === null || promotion.lotId === lotId)
    && (promotion.vehicleType === "all" || promotion.vehicleType === vehicleType);
}

export function hasPromotionCapacity(used: number, maxUses: number | null): boolean {
  return maxUses === null || used < maxUses;
}

export function calculateParkingBaseFee(vehicleType: string, durationMinutes: number): number {
  const billableHours = Math.ceil(Math.max(0, durationMinutes) / 60);
  if (vehicleType === "motorbike") return billableHours * 5_000;
  if (vehicleType === "car") return billableHours * 15_000;
  return billableHours * 25_000;
}

export function calculateDiscount(baseAmount: number, promotion?: DiscountDefinition | null): number {
  if (!promotion || baseAmount <= 0) return 0;
  if (promotion.discountType === "free") return baseAmount;
  if (promotion.discountType === "percent") {
    return Math.min(baseAmount, Math.floor(baseAmount * promotion.discountValue / 100));
  }
  return Math.min(baseAmount, Math.floor(promotion.discountValue));
}

export function createPricingSnapshot(input: {
  baseAmount: number;
  discountAmount: number;
  promotion?: { id: number; code: string; version: number; name?: string; approvedBy?: number | null } | null;
}) {
  return {
    baseAmount: input.baseAmount,
    discountAmount: input.discountAmount,
    totalAmount: Math.max(0, input.baseAmount - input.discountAmount),
    promotionId: input.promotion?.id ?? null,
    promotionCode: input.promotion?.code ?? null,
    promotionVersion: input.promotion?.version ?? null,
    promotionReason: input.promotion?.name ?? null,
    approvedById: input.promotion?.approvedBy ?? null,
  };
}

export type PricingRuleForFee = {
  lotId: number | null;
  vehicleType: string;
  pricingType: string;
  pricePerHour: number | string | null;
  pricePerDay: number | string | null;
  maxDailyPrice: number | string | null;
  isDefault: boolean;
};

const positive = (value: number | string | null) => {
  const amount = value === null ? NaN : Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
};

/**
 * Picks the transient-parking rule that applies to a vehicle at a lot:
 * lot-specific before network-wide, exact vehicle type before "all",
 * default rules first, hourly before daily.
 */
export function selectTransientRule<T extends PricingRuleForFee>(rules: T[], lotId: number, vehicleType: string): T | null {
  const usable = rules.filter((rule) =>
    (rule.lotId === lotId || rule.lotId === null) &&
    (rule.vehicleType === vehicleType || rule.vehicleType === "all") &&
    ((rule.pricingType === "hourly" && positive(rule.pricePerHour) !== null) ||
      (rule.pricingType === "daily" && positive(rule.pricePerDay) !== null)));
  const score = (rule: T) =>
    (rule.lotId === lotId ? 8 : 0) + (rule.vehicleType === vehicleType ? 4 : 0) + (rule.isDefault ? 2 : 0) + (rule.pricingType === "hourly" ? 1 : 0);
  return usable.sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** Fee for a stay under a configured rule; falls back to the built-in tariff when no rule applies. */
export function calculateParkingFee(rule: PricingRuleForFee | null, vehicleType: string, durationMinutes: number): number {
  const minutes = Math.max(0, durationMinutes);
  if (!rule) return calculateParkingBaseFee(vehicleType, minutes);
  if (rule.pricingType === "daily") {
    return Math.max(1, Math.ceil(minutes / 1440)) * positive(rule.pricePerDay)!;
  }
  const perHour = positive(rule.pricePerHour)!;
  const cap = positive(rule.maxDailyPrice);
  const hours = Math.max(1, Math.ceil(minutes / 60));
  if (!cap) return hours * perHour;
  const fullDays = Math.floor(hours / 24);
  const remainingHours = hours - fullDays * 24;
  return fullDays * cap + Math.min(remainingHours * perHour, cap);
}
