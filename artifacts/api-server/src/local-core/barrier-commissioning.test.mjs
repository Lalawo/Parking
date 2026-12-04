import test from "node:test";
import assert from "node:assert/strict";
import {
  getBarrierCommissioningBlockReasons,
  runSimulatedBarrierTest,
} from "./barrier-commissioning.mjs";

const readyController = {
  mode: "test",
  gate: { id: 4, lotId: 2, laneKey: "EXIT-01" },
  lotId: 2,
  laneKey: "EXIT-01",
  serialNumber: "CTRL-001",
  vendor: "Acme",
  model: "B-100",
  protocol: "MODBUS-TCP",
  connectionType: "LAN",
  compatibilityStatus: "compatible",
  simulateAck: true,
  timeoutMs: 500,
  deviceStatus: "online",
};

test("a supported, online controller with exact gate/lane binding can enter safe test mode", () => {
  assert.deepEqual(getBarrierCommissioningBlockReasons(readyController), []);
});

test("a physical open command is rejected before any adapter action", () => {
  const reasons = getBarrierCommissioningBlockReasons({ ...readyController, mode: "open" });
  assert.ok(reasons.some((reason) => reason.includes("Chỉ hỗ trợ test mode")));
});

test("unknown, offline, or mismatched lane bindings fail closed", () => {
  for (const input of [
    { ...readyController, compatibilityStatus: "unregistered" },
    { ...readyController, laneKey: "ENTRY-02" },
    { ...readyController, deviceStatus: "offline" },
    { ...readyController, serialNumber: "" },
    { ...readyController, timeoutMs: 6000 },
  ]) {
    assert.notEqual(getBarrierCommissioningBlockReasons(input).length, 0);
  }
});

test("test adapter reports ACK or timeout within the configured test window", async () => {
  const delays = [];
  const delay = async (ms) => { delays.push(ms); };
  assert.equal(await runSimulatedBarrierTest({ simulateAck: true, timeoutMs: 500, delay }), "simulated_ack");
  assert.equal(await runSimulatedBarrierTest({ simulateAck: false, timeoutMs: 500, delay }), "timeout");
  assert.deepEqual(delays, [50, 500]);
});
