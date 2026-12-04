import assert from "node:assert/strict";
import test from "node:test";
import { customFetch } from "./custom-fetch.ts";

const endpoint = "/api/local-core/sync/diagnostics";
const batchEndpoint = "/api/local-core/sync/batch";

function makeReport(clock) {
  return {
    lotId: 1,
    agentReportedAt: "2026-10-21T00:00:00.000Z",
    checks: { clock },
  };
}

function makeClock(status, extra = {}) {
  return {
    status,
    checkedAt: "2026-10-21T00:00:00.000Z",
    durationMs: 10,
    ...extra,
  };
}

async function submitReport(report) {
  return customFetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(report),
  });
}

test("blocks contradictory clock reasons before making a request", async (t) => {
  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return new Response(null, { status: 204 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  for (const status of ["ok", "error"]) {
    await assert.rejects(
      submitReport(
        makeReport(
          makeClock(status, {
            unavailableReason: "cloud_time_unavailable",
          }),
        ),
      ),
      {
        name: "TypeError",
        message: /unavailableReason.*only allowed.*unavailable/,
      },
    );
  }

  assert.equal(fetchCalls, 0);
});

test("allows unavailable clock reports with or without a reason", async (t) => {
  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return new Response(null, { status: 204 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await submitReport(makeReport(makeClock("unavailable")));
  await submitReport(
    makeReport(
      makeClock("unavailable", {
        unavailableReason: "cloud_health_failed",
      }),
    ),
  );

  assert.equal(fetchCalls, 2);
});

test("surfaces safe diagnostic field details from the API response", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: "Invalid diagnostic payload.",
    details: [{ field: "checks.resources.durationMs", reason: "is below the allowed minimum" }],
  }), { status: 400, statusText: "Bad Request", headers: { "content-type": "application/json" } });
  t.after(() => { globalThis.fetch = originalFetch; });

  await assert.rejects(
    submitReport(makeReport(makeClock("ok"))),
    (error) => {
      assert.match(error.message, /checks\.resources\.durationMs: is below the allowed minimum/);
      return true;
    },
  );
});

test("surfaces the fixed safe response for malformed Local Core JSON", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: "Invalid JSON request body.",
    code: "INVALID_JSON",
  }), { status: 400, statusText: "Bad Request", headers: { "content-type": "application/json" } });
  t.after(() => { globalThis.fetch = originalFetch; });

  const submittedFragment = '{"lotId":1,"privateFragment":"must-not-leak",';
  await assert.rejects(
    customFetch(endpoint, { method: "POST", body: submittedFragment }),
    (error) => {
      assert.match(error.message, /Invalid JSON request body/);
      assert.equal(error.message.includes("must-not-leak"), false);
      return true;
    },
  );
});

test("keeps Local Core batch errors stable even if the server includes unsafe details", async (t) => {
  const originalFetch = globalThis.fetch;
  const submittedValue = "batch-private-value";
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: `Invalid batch field ${submittedValue}`,
    details: [{ field: `events[0].${submittedValue}`, value: submittedValue }],
  }), { status: 400, statusText: "Bad Request", headers: { "content-type": "application/json" } });
  t.after(() => { globalThis.fetch = originalFetch; });

  await assert.rejects(
    customFetch(batchEndpoint, { method: "POST", body: JSON.stringify({ events: [{ [submittedValue]: submittedValue }] }) }),
    (error) => {
      assert.match(error.message, /Invalid Local Core sync batch\./);
      assert.equal(error.message.includes(submittedValue), false);
      return true;
    },
  );
});

test("does not surface hostile diagnostic field names or values in client errors", async (t) => {
  const hostileField = "checks.adapters.items[0].attacker-controlled-name";
  const hostileValue = "submitted-sensitive-adapter-value";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: hostileValue,
    details: [{ field: hostileField, reason: hostileValue }],
  }), { status: 400, statusText: "Bad Request", headers: { "content-type": "application/json" } });
  t.after(() => { globalThis.fetch = originalFetch; });

  await assert.rejects(
    submitReport(makeReport(makeClock("ok"))),
    (error) => {
      assert.match(error.message, /Invalid diagnostic payload\./);
      assert.equal(error.message.includes(hostileField), false);
      assert.equal(error.message.includes(hostileValue), false);
      return true;
    },
  );

  globalThis.fetch = async () => new Response(hostileValue, {
    status: 400,
    statusText: "Bad Request",
    headers: { "content-type": "text/plain" },
  });
  await assert.rejects(
    submitReport(makeReport(makeClock("ok"))),
    (error) => {
      assert.match(error.message, /Invalid diagnostic payload\./);
      assert.equal(error.message.includes(hostileValue), false);
      return true;
    },
  );
});
