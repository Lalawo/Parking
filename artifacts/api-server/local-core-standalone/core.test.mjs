import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { createLocalCore } from "./core.mjs";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "parkos-local-core-"));
  const config = { lotId: "TEST-LOT", lotName: "Test lot", mode: "MODE_01_SINGLE_LOCAL", demo: true, hourlyRateVnd: { motorbike: 1000, car: 5000, truck: 8000 }, apiToken: "token" };
  return { dir, config, core: createLocalCore({ dbPath: join(dir, "test.sqlite"), config }) };
}

test("records entry locally, blocks duplicate active plate and preserves outbox", () => {
  const { dir, core } = setup();
  try {
    const requestId = "ec0b6114-b3c4-4d5a-8a22-bcc73844a18c";
    const first = core.entry({ requestId, plate: "51A 12345", vehicleType: "car", laneKey: "ENTRY-01", operator: "Tester" });
    assert.equal(first.plate, "51A12345");
    assert.equal(core.dashboard().activeSessions, 1);
    assert.equal(core.dashboard().pendingSyncEvents, 1);
    assert.throws(() => core.entry({ requestId: "ec0b6114-b3c4-4d5a-8a22-bcc73844a18d", plate: "51A12345", vehicleType: "car", laneKey: "ENTRY-01", operator: "Tester" }), /đang mở/);
    assert.equal(core.entry({ requestId, plate: "51A 12345", vehicleType: "car", laneKey: "ENTRY-01", operator: "Tester" }).duplicate, true);
  } finally {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("requires a configured lot before real operational records", () => {
  const dir = mkdtempSync(join(tmpdir(), "parkos-local-core-"));
  const config = { lotId: "UNCONFIGURED", lotName: "Chưa cấu hình", mode: "MODE_01_SINGLE_LOCAL", demo: false, hourlyRateVnd: {} };
  const core = createLocalCore({ dbPath: join(dir, "test.sqlite"), config });
  try {
    assert.throws(() => core.entry({ plate: "51A12345", vehicleType: "car", laneKey: "ENTRY-01", operator: "Tester" }), /Chưa cấu hình mã bãi/);
  } finally {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cash exit is audited; card/QR need provider confirmation; physical barrier stays manual", () => {
  const { dir, core } = setup();
  try {
    const entry = core.entry({ plate: "59A12345", vehicleType: "motorbike", laneKey: "ENTRY-01", operator: "Thu ngân" });
    assert.throws(() => core.closeSession(entry.sessionId, { operator: "Thu ngân", method: "qr", amountVnd: 1000, paymentReference: "TX-1" }), /xác nhận thành công/);
    const exited = core.closeSession(entry.sessionId, { operator: "Thu ngân", method: "cash", amountVnd: 1000 });
    assert.equal(exited.barrier, "manual_operator_action_required");
    assert.equal(core.dashboard().activeSessions, 0);
    assert.equal(core.recentEvents()[0].eventType, "vehicle_exit_paid");
  } finally {
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("health is responsive and LAN tokens are compared exactly", async () => {
  const { dir, config, core } = setup();
  config.bindHost = "127.0.0.1";
  const server = createServer(async (req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(core.health()));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).database, "healthy");
    assert.equal(core.verifyToken("wrong"), false);
    assert.equal(core.verifyToken("token"), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
