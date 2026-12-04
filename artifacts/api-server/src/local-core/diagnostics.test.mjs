import assert from "node:assert/strict";
import test from "node:test";
import { collectLocalCoreDiagnostics } from "./diagnostics.ts";

const now = Date.parse("2026-10-20T10:00:00.000Z");
const goodCloudResponse = () => ({
  ok: true,
  headers: new Headers({ date: new Date(now).toUTCString() }),
});

async function collectClockDiagnostic({
  workstationTime,
  cloudTime,
  dateHeader = new Date(cloudTime).toUTCString(),
  responseOk = true,
}) {
  return collectLocalCoreDiagnostics({
    cloudBase: "https://cloud.example.test",
    platform: "linux",
    now: () => workstationTime,
    lookup: async () => [{ address: "192.0.2.10", family: 4 }],
    fetchCloud: async () => ({
      ok: responseOk,
      headers: dateHeader === null ? new Headers() : new Headers({ date: dateHeader }),
    }),
  });
}

async function collectSlowClockDiagnostic({ workstationTime, cloudTime, requestDurationMs }) {
  let currentWorkstationTime = workstationTime;
  return collectLocalCoreDiagnostics({
    cloudBase: "https://cloud.example.test",
    platform: "linux",
    now: () => currentWorkstationTime,
    lookup: async () => [{ address: "192.0.2.10", family: 4 }],
    fetchCloud: async () => {
      currentWorkstationTime += requestDurationMs;
      return {
        ok: true,
        headers: new Headers({ date: new Date(cloudTime).toUTCString() }),
      };
    },
  });
}

test("Windows diagnostics report real check outcomes without interface names or addresses", async () => {
  const result = await collectLocalCoreDiagnostics({
    cloudBase: "https://cloud.example.test",
    platform: "win32",
    now: () => now,
    delay: async () => {},
    lookup: async (hostname) => {
      assert.equal(hostname, "cloud.example.test");
      return [{ address: "192.0.2.10", family: 4 }];
    },
    fetchCloud: async () => goodCloudResponse(),
    runPowerShell: async (script) => script.includes("Get-NetAdapter")
      ? JSON.stringify([
        {
          Status: "Up",
          Name: "Secret interface label",
          InterfaceDescription: "Secret adapter description",
          MacAddress: "02-00-00-00-00-01",
        },
        {
          Status: "Disconnected",
          Name: "Secret disconnected interface",
          InterfaceDescription: "Secret disconnected description",
          MacAddress: "02-00-00-00-00-02",
        },
        {
          Status: "Disabled",
          Name: "Secret disabled interface",
          InterfaceDescription: "Secret disabled description",
          MacAddress: "02-00-00-00-00-03",
        },
        {
          Status: "UnexpectedPowerShellStatus",
          Name: "Secret unknown interface",
          InterfaceDescription: "Secret unknown description",
          MacAddress: "02-00-00-00-00-04",
        },
      ])
      : JSON.stringify([42.5, 68]),
  });

  assert.equal(result.checks.dns.status, "ok");
  assert.equal(result.checks.dns.checkedAt, new Date(now).toISOString());
  assert.equal(result.checks.clock.status, "ok");
  assert.equal(result.checks.clock.checkedAt, new Date(now).toISOString());
  assert.equal(result.checks.clock.offsetMs, 0);
  assert.equal(result.checks.resources.status, "ok");
  assert.equal(result.checks.resources.checkedAt, new Date(now).toISOString());
  assert.ok(result.checks.resources.cpuPercent >= 0 && result.checks.resources.cpuPercent <= 100);
  assert.ok(result.checks.resources.memoryPercent >= 0 && result.checks.resources.memoryPercent <= 100);
  assert.deepEqual(result.checks.resources.diskUsedPercent, [42.5, 68]);
  assert.equal(result.checks.adapters.status, "ok");
  assert.equal(result.checks.adapters.checkedAt, new Date(now).toISOString());
  assert.deepEqual(result.checks.adapters.items, [
    { name: "Adapter 1", state: "connected" },
    { name: "Adapter 2", state: "disconnected" },
    { name: "Adapter 3", state: "disabled" },
    { name: "Adapter 4", state: "unknown" },
  ]);
  const report = JSON.stringify(result);
  for (const privateAdapterValue of [
    "192.0.2.10",
    "Secret interface label",
    "Secret disconnected interface",
    "Secret disabled interface",
    "Secret unknown interface",
    "Secret adapter description",
    "Secret disconnected description",
    "Secret disabled description",
    "Secret unknown description",
    "02-00-00-00-00-01",
    "02-00-00-00-00-02",
    "02-00-00-00-00-03",
    "02-00-00-00-00-04",
  ]) {
    assert.equal(report.includes(privateAdapterValue), false, `${privateAdapterValue} is not retained`);
  }
  assert.equal(result.agentReportedAt, new Date(now).toISOString(), "the report has a timestamp for the whole diagnostic run");
});

test("disabled and unrecognized adapters are not reported as connected", async () => {
  const result = await collectLocalCoreDiagnostics({
    cloudBase: "https://cloud.example.test",
    platform: "win32",
    now: () => now,
    delay: async () => {},
    lookup: async () => [{ address: "192.0.2.10", family: 4 }],
    fetchCloud: async () => goodCloudResponse(),
    runPowerShell: async (script) => script.includes("Get-NetAdapter")
      ? JSON.stringify([{ Status: "Disabled" }, { Status: "UnexpectedPowerShellStatus" }])
      : JSON.stringify([42.5, 68]),
  });

  assert.equal(result.checks.adapters.status, "error");
  assert.deepEqual(result.checks.adapters.items, [
    { name: "Adapter 1", state: "disabled" },
    { name: "Adapter 2", state: "unknown" },
  ]);
});

test("DNS, clock, resource, and adapter failures remain explicit", async () => {
  const result = await collectLocalCoreDiagnostics({
    cloudBase: "https://cloud.example.test",
    platform: "win32",
    now: () => now,
    delay: async () => {},
    lookup: async () => { throw new Error("credential=must-not-be-reported"); },
    fetchCloud: async () => { throw new Error("network failure"); },
    runPowerShell: async () => { throw new Error("password=must-not-be-reported"); },
  });

  assert.equal(result.checks.dns.status, "error");
  assert.equal(result.checks.clock.status, "unavailable");
  assert.equal(result.checks.clock.offsetMs, undefined, "a failed Cloud check has no zero-offset reading");
  assert.equal(result.checks.clock.unavailableReason, "cloud_health_failed");
  assert.equal(result.checks.resources.status, "error");
  assert.equal(result.checks.adapters.status, "error");
  assert.equal(JSON.stringify(result).includes("must-not-be-reported"), false, "raw system errors are not reported");
  assert.equal(JSON.stringify(result).includes("network failure"), false, "Cloud exception text is not reported");
});

test("clock offsets identify workstations ahead of and behind Cloud", async () => {
  const workstationTime = Date.parse("2026-10-20T10:00:00.000Z");

  const ahead = await collectClockDiagnostic({
    workstationTime,
    cloudTime: workstationTime - 30_000,
  });
  assert.equal(ahead.checks.clock.status, "ok");
  assert.equal(ahead.checks.clock.offsetMs, 30_000, "positive means the workstation is ahead");

  const behind = await collectClockDiagnostic({
    workstationTime,
    cloudTime: workstationTime + 30_000,
  });
  assert.equal(behind.checks.clock.status, "ok");
  assert.equal(behind.checks.clock.offsetMs, -30_000, "negative means the workstation is behind");
});

test("clock warning threshold is inclusive and the next second is an error", async () => {
  const workstationTime = Date.parse("2026-10-20T10:00:00.000Z");

  const atThreshold = await collectClockDiagnostic({
    workstationTime,
    cloudTime: workstationTime - 2 * 60 * 1000,
  });
  assert.equal(atThreshold.checks.clock.offsetMs, 2 * 60 * 1000);
  assert.equal(atThreshold.checks.clock.status, "ok");

  const beyondThreshold = await collectClockDiagnostic({
    workstationTime,
    cloudTime: workstationTime - 121_000,
  });
  assert.equal(beyondThreshold.checks.clock.offsetMs, 121_000);
  assert.equal(beyondThreshold.checks.clock.status, "error");
});

test("slow Cloud responses compensate for half the request duration at the warning threshold", async (context) => {
  const workstationTime = Date.parse("2026-10-20T10:00:00.000Z");

  for (const { name, requestDurationMs, expectedOffsetMs, expectedStatus } of [
    {
      name: "at the threshold",
      requestDurationMs: 4 * 60 * 1000,
      expectedOffsetMs: 2 * 60 * 1000,
      expectedStatus: "ok",
    },
    {
      name: "beyond the threshold",
      requestDurationMs: 4 * 60 * 1000 + 2_000,
      expectedOffsetMs: 2 * 60 * 1000 + 1_000,
      expectedStatus: "error",
    },
  ]) {
    await context.test(name, async () => {
      const result = await collectSlowClockDiagnostic({
        workstationTime,
        cloudTime: workstationTime,
        requestDurationMs,
      });

      assert.equal(result.checks.clock.durationMs, requestDurationMs);
      assert.equal(result.checks.clock.offsetMs, expectedOffsetMs);
      assert.equal(result.checks.clock.status, expectedStatus);
    });
  }
});

test("missing or malformed Cloud Date headers leave the clock measurement unavailable", async (context) => {
  for (const [caseName, dateHeader] of [
    ["missing", null],
    ["malformed", "not-a-valid-http-date"],
    ["non-HTTP date accepted by permissive parsers", "1"],
  ]) {
    await context.test(caseName, async () => {
      const result = await collectClockDiagnostic({
        workstationTime: now,
        cloudTime: now,
        dateHeader,
      });

      assert.equal(result.checks.clock.status, "unavailable");
      assert.equal("offsetMs" in result.checks.clock, false, "an invalid Cloud timestamp must not produce an offset");
      assert.equal(result.checks.clock.unavailableReason, "cloud_time_unavailable");
    });
  }
});

test("an unsuccessful Cloud health response cannot produce a clock offset", async () => {
  const result = await collectClockDiagnostic({
    workstationTime: now,
    cloudTime: now - 60_000,
    responseOk: false,
  });

  assert.equal(result.checks.clock.status, "unavailable");
  assert.equal("offsetMs" in result.checks.clock, false, "a Date header on an unsuccessful response is not a valid clock reading");
  assert.equal(result.checks.clock.unavailableReason, "cloud_health_failed");
});

test("an aborted Cloud health check leaves the clock measurement unavailable", async () => {
  const abortError = new Error("The operation was aborted.");
  abortError.name = "AbortError";
  const result = await collectLocalCoreDiagnostics({
    cloudBase: "https://cloud.example.test",
    platform: "linux",
    now: () => now,
    lookup: async () => [{ address: "192.0.2.10", family: 4 }],
    fetchCloud: async () => { throw abortError; },
  });

  assert.equal(result.checks.clock.status, "unavailable");
  assert.equal("offsetMs" in result.checks.clock, false, "an aborted Cloud check must not produce an offset");
  assert.equal(result.checks.clock.unavailableReason, "cloud_health_failed");
});

test("non-Windows hosts explicitly mark Windows-only checks unavailable", async () => {
  let powershellCalled = false;
  const result = await collectLocalCoreDiagnostics({
    cloudBase: undefined,
    platform: "linux",
    now: () => now,
    runPowerShell: async () => { powershellCalled = true; return "[]"; },
  });

  assert.equal(result.checks.dns.status, "error");
  assert.equal(result.checks.clock.status, "unavailable");
  assert.equal(result.checks.clock.unavailableReason, "cloud_health_failed");
  assert.equal(result.checks.resources.status, "unavailable");
  assert.equal(result.checks.adapters.status, "unavailable");
  assert.equal(powershellCalled, false);
});
