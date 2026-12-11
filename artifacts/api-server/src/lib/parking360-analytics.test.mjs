import assert from "node:assert/strict";
import test from "node:test";
import { buildParking360, durationBand, shortLotTypeName, monthsBetween, passState, timeBand, vnParts } from "./parking360-analytics.ts";

const lots = [
  { id: 1, name: "Bãi A", siteCode: "LOT-000001", city: "Hà Nội", siteType: "mall", status: "active", partnerId: 10, partnerName: "Đối tác X", capacity: 100, carCapacity: 40, motorbikeCapacity: 60 },
  { id: 2, name: "Bãi B", siteCode: null, city: "TP. Hồ Chí Minh", siteType: "office", status: "active", partnerId: 20, partnerName: "Đối tác Y", capacity: 0, carCapacity: 0, motorbikeCapacity: 0 },
];
const at = (iso) => new Date(iso);
const session = (id, plate, lotId, entry, extra = {}) => ({
  id, plateNumber: plate, vehicleType: "car", lotId, zone: "Khu A", entryTime: at(entry),
  exitTime: at(new Date(at(entry).getTime() + 60 * 60_000).toISOString()), duration: 60, fee: "20000", paymentMethod: "cash", status: "completed", ...extra,
});
const pass = (extra = {}) => ({
  id: 1, ticketNumber: "MP-1", lotId: 1, plateNumber: "30A-123.45", vehicleType: "car", customerId: 7, ownerName: "An", ownerPhone: "090",
  parkingUserType: "resident", apartmentCode: "A1", department: null, cardNumber: "C1", monthlyFee: "1200000",
  startsAt: "2026-10-01", expiresAt: "2026-11-30", membershipStatus: "active", status: "active", paymentStatus: "paid", ...extra,
});

test("vnParts uses Vietnam local calendar (UTC+7, Monday = 0)", () => {
  // 2026-11-30 18:30 UTC is 2026-12-01 01:30 in Vietnam, a Tuesday.
  assert.deepEqual(vnParts(at("2026-11-30T18:30:00Z")), { month: "2026-12", day: "2026-12-01", hour: 1, weekday: 1 });
});

test("monthsBetween lists every month inclusive across a year boundary", () => {
  assert.deepEqual(monthsBetween("2025-11-15", "2026-02-01"), ["2025-11", "2025-12", "2026-01", "2026-02"]);
});

test("passState classifies active, expiring, expired, scheduled and cancelled passes", () => {
  const today = "2026-12-11";
  assert.equal(passState({ startsAt: "2026-12-01", expiresAt: "2027-01-31", membershipStatus: "active", status: "active" }, today), "active");
  assert.equal(passState({ startsAt: "2026-12-01", expiresAt: "2026-12-15", membershipStatus: "active", status: "active" }, today), "expiring");
  assert.equal(passState({ startsAt: "2026-10-01", expiresAt: "2026-11-30", membershipStatus: "active", status: "active" }, today), "expired");
  assert.equal(passState({ startsAt: "2027-01-01", expiresAt: "2027-01-31", membershipStatus: null, status: "active" }, today), "scheduled");
  assert.equal(passState({ startsAt: "2026-12-01", expiresAt: "2027-01-31", membershipStatus: "suspended", status: "active" }, today), "cancelled");
});

test("an entry counts as monthly only when a pass at the same lot covers that day, matching plates in any format", () => {
  const model = buildParking360({
    lots,
    sessions: [
      session(1, "30A12345", 1, "2026-10-05T02:00:00Z"), // covered by MP-1
      session(2, "30A-123.45", 2, "2026-10-06T02:00:00Z"), // other lot → visitor
      session(3, "30a 123 45", 1, "2026-12-02T02:00:00Z"), // after expiry → visitor
      session(4, "51F-999.99", 1, "2026-12-03T02:00:00Z", { exitTime: null, duration: null, fee: null, paymentMethod: null, status: "active" }),
    ],
    payments: [
      { sessionId: 1, amount: "20000", status: "succeeded" },
      { sessionId: 2, amount: "20000", status: "failed" },
      { sessionId: 3, amount: "15000", status: "succeeded" },
    ],
    passes: [pass()],
    vehicles: [{ plateNumber: "30A-123.45", customerId: 7, brand: "Toyota", model: "Vios", color: "Trắng" }],
    fromDay: "2026-10-01", toDay: "2026-12-11", today: "2026-12-11",
  });
  const byId = new Map(model.facts.map((fact) => [fact.sessionId, fact]));
  assert.equal(byId.get(1).segment, "monthly");
  assert.equal(byId.get(1).passTicketNumber, "MP-1");
  assert.equal(byId.get(1).paymentMethod, "monthly_pass");
  assert.equal(byId.get(2).segment, "visitor");
  assert.equal(byId.get(3).segment, "visitor");
  assert.equal(byId.get(4).paymentMethod, "pending");

  assert.equal(model.totals.entries, 4);
  assert.equal(model.totals.exits, 3);
  assert.equal(model.totals.active, 1);
  assert.equal(model.totals.monthlyEntries, 1);
  assert.equal(model.totals.paid, 35000, "failed payments are not revenue");
  assert.equal(model.totals.uniqueVehicles, 2, "plates in different formats are one vehicle");
  // Pass valid in October and November → 2 months × 1,200,000.
  assert.equal(model.totals.passValue, 2_400_000);
  assert.equal(model.totals.passesExpired, 1);

  const lotA = model.lots.find((lot) => lot.id === 1);
  assert.equal(lotA.entries, 3);
  assert.equal(lotA.turnover, 0.03);
  assert.equal(model.lots.find((lot) => lot.id === 2).turnover, null, "no capacity → no turnover");

  const vehicle = model.vehicles.find((row) => row.plateKey === "30A12345");
  assert.equal(vehicle.entries, 3);
  assert.equal(vehicle.lots, 2);
  assert.equal(vehicle.customerId, 7);
  assert.equal(vehicle.brand, "Toyota");

  assert.equal(model.passes[0].entriesInPeriod, 1);
  assert.deepEqual(model.months, ["2026-10", "2026-11", "2026-12"]);
  assert.deepEqual(model.trend.map((row) => row.entries), [2, 0, 2]);

  // The cube adds back up to the totals.
  const cubeEntries = model.cube.reduce((sum, row) => sum + row.entries, 0);
  const cubePaid = model.cube.reduce((sum, row) => sum + row.paid, 0);
  assert.equal(cubeEntries, model.totals.entries);
  assert.equal(cubePaid, model.totals.paid);
  // 2026-10-05 02:00 UTC = 09:00 Monday in Vietnam.
  assert.equal(model.heatmap[0][9], 1);
});

test("an empty scope produces zeroed totals rather than failing", () => {
  const model = buildParking360({ lots: [], sessions: [], payments: [], passes: [], vehicles: [], fromDay: "2026-12-01", toDay: "2026-12-11", today: "2026-12-11" });
  assert.equal(model.totals.entries, 0);
  assert.equal(model.totals.avgMinutes, null);
  assert.equal(model.trend.length, 1);
});

test("time-of-day and duration bands used as Excel analysis fields", () => {
  assert.equal(timeBand(7), "Sáng sớm (6–9h)");
  assert.equal(timeBand(23), "Khuya (20–24h)");
  assert.equal(durationBand(null), "Đang gửi");
  assert.equal(durationBand(45), "30–60 phút");
  assert.equal(durationBand(1500), "> 24 giờ");
});

test("lanes, lot/lane types and raw transactions carry the site dimensions", () => {
  const model = buildParking360({
    lots: [{ ...lots[0], lotTypeName: "Chung cư", laneModeName: null, modelCode: "RES-01", entryLaneCount: 1, exitLaneCount: 1 }],
    sessions: [session(1, "30A12345", 1, "2026-12-05T02:00:00Z", { entryGateId: 5, exitGateId: 6, operatorId: 9 })],
    payments: [{ sessionId: 1, amount: "20000", status: "succeeded" }],
    gates: [
      { id: 5, lotId: 1, name: "Làn vào 1", laneKey: "1:entry:1", gateType: "entry", status: "open" },
      { id: 6, lotId: 1, name: "Làn ra 1", laneKey: "1:exit:1", gateType: "exit", status: "open" },
    ],
    transactions: [{ id: 77, sessionId: 1, lotId: 1, amount: "20000", paymentMethod: "qr", status: "succeeded", createdAt: at("2026-12-05T03:00:00Z"), refundedAt: null, failureReason: null, paymentOrderId: null, operatorShiftId: null, cashierName: null }],
    users: new Map([[9, "Nhân viên A"]]),
    passes: [], vehicles: [], fromDay: "2026-12-01", toDay: "2026-12-11", today: "2026-12-11",
  });
  const fact = model.facts[0];
  assert.equal(fact.lotTypeName, "Chung cư");
  assert.equal(fact.laneModeName, "1 IN + 1 OUT", "lane type falls back to the lot's lane counts");
  assert.equal(fact.parkingModel, "RES-01");
  assert.equal(fact.entryLane, "Làn vào 1 (1:entry:1)");
  assert.equal(fact.exitLaneType, "Làn ra");
  assert.equal(fact.operatorName, "Nhân viên A");
  assert.equal(model.cube[0].lotType, "Chung cư");
  assert.equal(model.transactions[0].fact.sessionId, 1);
  assert.equal(model.transactions[0].parkingModel, "RES-01");
  assert.deepEqual(model.lanes.map((lane) => [lane.name, lane.entries, lane.exits]), [["Làn ra 1", 0, 1], ["Làn vào 1", 1, 0]]);
});

test("Parking Lot Types are reported by their short Vietnamese name", () => {
  assert.equal(shortLotTypeName("Bãi xe bệnh viện"), "Bệnh viện");
  assert.equal(shortLotTypeName("Bãi xe khu dân cư"), "Khu dân cư");
  assert.equal(shortLotTypeName("Bãi đỗ xe trên đường"), "Trên đường");
  assert.equal(shortLotTypeName("Bãi xe trường học"), "Trường học");
});
