import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateDiscount,
  createPricingSnapshot,
  hasPromotionCapacity,
  isPromotionApplicable,
} from "./pricing-calculator.ts";

test("discount calculation caps fixed and percentage discounts at the session fee", () => {
  assert.equal(calculateDiscount(10_000, { discountType: "percent", discountValue: 20 }), 2_000);
  assert.equal(calculateDiscount(10_000, { discountType: "fixed", discountValue: 15_000 }), 10_000);
  assert.equal(calculateDiscount(10_000, { discountType: "free", discountValue: 0 }), 10_000);
});

test("expired, unapproved, wrong-lot and wrong-vehicle promotions are rejected", () => {
  const now = new Date("2026-10-21T12:00:00Z");
  const promotion = {
    status: "approved",
    startsAt: new Date("2026-10-20T00:00:00Z"),
    endsAt: new Date("2026-10-22T00:00:00Z"),
    lotId: 8,
    vehicleType: "car",
  };
  assert.equal(isPromotionApplicable(promotion, 8, "car", now), true);
  assert.equal(isPromotionApplicable({ ...promotion, endsAt: now }, 8, "car", now), false);
  assert.equal(isPromotionApplicable({ ...promotion, status: "pending_approval" }, 8, "car", now), false);
  assert.equal(isPromotionApplicable(promotion, 9, "car", now), false);
  assert.equal(isPromotionApplicable(promotion, 8, "motorbike", now), false);
});

test("usage limit is strict and unlimited policies remain available", () => {
  assert.equal(hasPromotionCapacity(4, 5), true);
  assert.equal(hasPromotionCapacity(5, 5), false);
  assert.equal(hasPromotionCapacity(100, null), true);
});

test("redeemed pricing snapshots retain the promotion reason and approving account", () => {
  assert.deepEqual(createPricingSnapshot({
    baseAmount: 30_000,
    discountAmount: 10_000,
    promotion: { id: 14, code: "SITE10", version: 2, name: "Ưu đãi khách hàng thân thiết", approvedBy: 7 },
  }), {
    baseAmount: 30_000,
    discountAmount: 10_000,
    totalAmount: 20_000,
    promotionId: 14,
    promotionCode: "SITE10",
    promotionVersion: 2,
    promotionReason: "Ưu đãi khách hàng thân thiết",
    approvedById: 7,
  });
});
