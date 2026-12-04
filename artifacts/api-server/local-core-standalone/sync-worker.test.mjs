import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalCore } from "./core.mjs";
import { collectStandaloneDiagnostics } from "./diagnostics.mjs";
import { createSyncWorker } from "./sync-worker.mjs";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "parkos-sync-"));
  const config = {
    lotId: "LOT-LOCAL",
    lotName: "Test",
    mode: "MODE_01_SINGLE_LOCAL",
    demo: true,
    cloudUrl: "https://cloud.example",
    cloudLotId: 41,
    cloudInstallationId: 501,
    hourlyRateVnd: { motorbike: 1000 },
  };
  const core = createLocalCore({ dbPath: join(dir, "local.sqlite"), config });
  const entry = core.entry({ plate: "51A12345", vehicleType: "motorbike", laneKey: "IN-01", operator: "Tester" });
  return { dir, core, config, entry };
}

test("standalone diagnostics reports measured runtime checks with schema-safe values", async () => {
  const report = await collectStandaloneDiagnostics(
    "https://cloud.example.test",
    async () => new Response("{}", {
      status: 200,
      headers: { date: new Date().toUTCString() },
    }),
    async () => [{ address: "192.0.2.1" }],
  );
  assert.ok(Number.isFinite(Date.parse(report.agentReportedAt)));
  assert.deepEqual(Object.keys(report.checks), ["dns", "clock", "resources", "adapters"]);
  assert.equal(report.checks.dns.status, "ok");
  assert.ok(["ok", "error", "unavailable"].includes(report.checks.clock.status));
  assert.ok(report.checks.resources.cpuPercent >= 0 && report.checks.resources.cpuPercent <= 100);
  assert.ok(report.checks.adapters.items.every((item) => /^Adapter (?:[1-9]|[12][0-9]|3[0-2])$/.test(item.name)));
});

test("reports a missing Windows DPAPI credential without exposing any token", () => {
  const { dir, core, config } = setup();
  const worker = createSyncWorker({ core, config });
  try {
    const state = worker.status();
    assert.equal(state.enabled, true);
    assert.equal(state.ready, false);
    assert.equal(state.state, "not_configured");
    assert.match(state.lastError, /Windows DPAPI/);
    assert.equal(JSON.stringify(state).includes("test-sync-token"), false);
  } finally {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sends UUID entry event with bearer auth and records only explicit Cloud ACK", async () => {
  const { dir, core, config, entry } = setup();
  let received;
  const worker = createSyncWorker({
    core, config, token: "test-sync-token",
    fetchImpl: async (url, options) => {
      received = { url, options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ acknowledgements: [{ eventId: entry.eventId, status: "accepted" }] }), { status: 200 });
    },
  });
  try {
    const result = await worker.runOnce();
    assert.equal(received.url, "https://cloud.example/api/local-core/sync/batch");
    assert.equal(received.options.headers["x-local-core-installation-token"], "test-sync-token");
    assert.equal(received.options.headers["x-local-core-installation-id"], "501");
    assert.equal(received.body.events[0].eventType, "vehicle_entry");
    assert.equal(received.body.events[0].lotId, 41);
    assert.equal(result.counts.synced, 1);
    assert.equal(core.recentEvents()[0].syncState, "synced");
  } finally {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sends heartbeat and real diagnostics using the same installation-scoped credential", async () => {
  const { dir, core, config } = setup();
  const requests = [];
  const worker = createSyncWorker({
    core, config, token: "test-sync-token",
    diagnosticsCollector: async () => ({
      agentReportedAt: new Date().toISOString(),
      checks: {
        dns: { status: "ok", checkedAt: new Date().toISOString(), durationMs: 1 },
        clock: { status: "ok", checkedAt: new Date().toISOString(), durationMs: 1 },
        resources: { status: "ok", checkedAt: new Date().toISOString(), durationMs: 1 },
        adapters: { status: "unavailable", checkedAt: new Date().toISOString(), durationMs: 1, items: [] },
      },
    }),
    fetchImpl: async (url, options) => {
      requests.push({ url, options, body: JSON.parse(options.body) });
      return new Response(JSON.stringify({}), { status: 200 });
    },
  });
  try {
    assert.equal((await worker.reportHeartbeat()).ok, true);
    assert.equal((await worker.reportDiagnostics()).ok, true);
    assert.deepEqual(requests.map(({ url }) => url), [
      "https://cloud.example/api/local-core/sync/heartbeat",
      "https://cloud.example/api/local-core/sync/diagnostics",
    ]);
    for (const request of requests) {
      assert.equal(request.options.headers["x-local-core-installation-token"], "test-sync-token");
      assert.equal(request.options.headers["x-local-core-installation-id"], "501");
      assert.equal(request.body.lotId, 41);
    }
  } finally {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("keeps Cloud conflicts visible and does not retry them", async () => {
  const { dir, core, config, entry } = setup();
  const worker = createSyncWorker({
    core, config, token: "token",
    fetchImpl: async () => new Response(JSON.stringify({
      acknowledgements: [{ eventId: entry.eventId, status: "conflict", reason: "Duplicate active plate" }],
    }), { status: 200 }),
  });
  try {
    await worker.runOnce();
    const row = core.recentEvents()[0];
    assert.equal(row.syncState, "conflict");
    assert.equal(row.lastError, "Duplicate active plate");
    assert.equal(core.claimSyncEvents().length, 0);
  } finally {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("backs off network errors, and keeps exits local until Cloud supports payment proof", async () => {
  const { dir, core, config, entry } = setup();
  core.closeSession(entry.sessionId, { operator: "Cashier", method: "cash", amountVnd: 1000 });
  core.close();
  const reopened = createLocalCore({ dbPath: join(dir, "local.sqlite"), config });
  let requestCount = 0;
  const worker = createSyncWorker({
    core: reopened, config, token: "token",
    fetchImpl: async (_url, options) => {
      requestCount += 1;
      const body = JSON.parse(options.body);
      assert.equal(body.events.length, 1);
      assert.equal(body.events[0].eventType, "vehicle_entry");
      throw new Error("network unavailable");
    },
  });
  try {
    const result = await worker.runOnce();
    assert.equal(result.counts.failed, 1);
    assert.equal(result.counts.local_only, 1);
    assert.equal(requestCount, 1);
    const events = reopened.recentEvents();
    assert.ok(events.some((event) => event.eventType === "vehicle_entry" && event.syncState === "failed"));
    assert.ok(events.some((event) => event.eventType === "vehicle_exit_paid" && event.syncState === "local_only"));
    assert.equal(reopened.claimSyncEvents().length, 0);
  } finally {
    reopened.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
