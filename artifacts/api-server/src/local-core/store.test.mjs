import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalCoreStore } from "./store.ts";

test("local entries survive restart; exit is blocked without verified payment authorization", () => {
  const dir = mkdtempSync(join(tmpdir(), "parkos-local-core-"));
  const file = join(dir, "site.sqlite");
  const entryId = "5f356443-f3cc-4217-b8dd-1cfd3b4f27a7";
  const otherLaneEntryId = "d4df34a7-7541-43ad-a631-623ac9b1c2b4";
  const exitId = "6a1f2ef7-04bb-4c2d-b17d-ea42cbb878c3";
  try {
    let store = createLocalCoreStore(file);
    const entry = store.recordEntry({ eventId: entryId, lotId: 7, plateNumber: "29A-12345", vehicleType: "car", laneKey: "7:entry:1", occurredAt: "2026-10-10T08:00:00.000Z" });
    store.recordEntry({ eventId: otherLaneEntryId, lotId: 7, plateNumber: "30B-12345", vehicleType: "car", laneKey: "7:entry:2", occurredAt: "2026-10-10T08:01:00.000Z" });
    assert.equal(entry.syncState, "pending_sync");
    assert.deepEqual(store.lotIds(), [7]);
    store.close();

    store = createLocalCoreStore(file);
    assert.equal(store.pending().length, 2);
    store.cacheAccessRules({ lotId: 9, rules: [{ passId: 42, credentialFingerprints: ["a".repeat(64)], startsAt: "2026-10-01", expiresAt: "2026-10-31" }] });
    assert.equal(store.cachedAccessRuleCount(9), 1);
    assert.equal(store.recordEntry({ eventId: entryId, lotId: 7, plateNumber: "29A-12345", vehicleType: "car", laneKey: "7:entry:1", occurredAt: "2026-10-10T08:00:00.000Z" }).localSessionId, entry.localSessionId);
    store.fail(entryId, "Cloud unavailable");
    assert.equal(store.getEvent(entryId).syncState, "sync_error");
    assert.equal(store.status("offline").pendingCount, 2);
    assert.throws(
      () => store.recordExit({ eventId: exitId, lotId: 7, plateNumber: "29A-12345", paymentMethod: "cash", occurredAt: "2026-10-10T09:00:00.000Z" }),
      /chưa có xác nhận thanh toán/,
    );
    assert.equal(store.activeSessions(7).length, 2);
    assert.equal(store.activeSessions(7, "7:entry:1").length, 1);
    assert.equal(store.activeSessions(7, "7:entry:2").length, 1);
    store.acknowledge(entryId);
    assert.equal(store.getEvent(entryId).syncState, "cloud_confirmed");
    assert.equal(store.status("online").acknowledgedCount, 1);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("rejected local event is not silently discarded and duplicate active plate conflicts", () => {
  const dir = mkdtempSync(join(tmpdir(), "parkos-local-core-"));
  const store = createLocalCoreStore(join(dir, "site.sqlite"));
  try {
    store.recordEntry({ eventId: "5f356443-f3cc-4217-b8dd-1cfd3b4f27a7", lotId: 3, plateNumber: "51B-7788", vehicleType: "motorbike" });
    assert.throws(() => store.recordEntry({ eventId: "6a1f2ef7-04bb-4c2d-b17d-ea42cbb878c3", lotId: 3, plateNumber: "51B-7788", vehicleType: "motorbike" }), /đang mở/);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("credential decisions are durably queued once and changed payloads conflict", () => {
  const dir = mkdtempSync(join(tmpdir(), "parkos-local-core-"));
  const store = createLocalCoreStore(join(dir, "site.sqlite"));
  const input = {
    eventId: "c1e40672-55c9-4e92-a17e-8641de620cd0", lotId: 9,
    laneKey: "9:entry:lane-1", credentialFingerprint: "a".repeat(64), passId: 42,
    decision: "allow", decisionReason: "Pass active", occurredAt: "2026-10-16T08:00:00.000Z",
  };
  try {
    assert.equal(store.recordAccessDecision(input).syncState, "pending_sync");
    assert.equal(store.recordAccessDecision(input).eventId, input.eventId);
    assert.deepEqual(store.lotIds(), [9]);
    assert.equal(store.pending().length, 1);
    assert.throws(() => store.recordAccessDecision({ ...input, decision: "deny" }), /Idempotency key/);
    store.markSyncing([input.eventId]);
    assert.equal(store.status("online").syncingCount, 1);
    store.markConflict(input.eventId, "Cloud conflict");
    assert.equal(store.status("online").conflictCount, 1);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a vehicle can enter again once its previous local session is closed (spec XV-04, GAP-01)", () => {
  const dir = mkdtempSync(join(tmpdir(), "parkos-local-core-"));
  const store = createLocalCoreStore(join(dir, "site.sqlite"));
  try {
    const first = store.recordEntry({ eventId: "11111111-1111-4111-8111-111111111111", lotId: 3, plateNumber: "51A12345", vehicleType: "car", laneKey: "3:entry:1" });
    assert.throws(() => store.recordEntry({ eventId: "22222222-2222-4222-8222-222222222222", lotId: 3, plateNumber: "51A12345", vehicleType: "car", laneKey: "3:entry:1" }), /phiên gửi đang mở/);
    assert.deepEqual(store.activeSessionIdsForPlate(3, "51A12345"), [first.localSessionId]);
    assert.equal(store.closeSessions([first.localSessionId]), 1);
    assert.equal(store.closeSessions([first.localSessionId]), 0);
    assert.equal(store.activeSessions(3).length, 0);
    const again = store.recordEntry({ eventId: "33333333-3333-4333-8333-333333333333", lotId: 3, plateNumber: "51A12345", vehicleType: "car", laneKey: "3:entry:1" });
    assert.notEqual(again.localSessionId, first.localSessionId);
    assert.equal(store.closeSessions([again.localSessionId], "rejected"), 1);
    assert.equal(store.activeSessions(3).length, 0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
