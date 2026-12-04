import { lookup } from "node:dns/promises";
import os from "node:os";

const now = () => new Date().toISOString();

async function timedCheck(run) {
  const started = Date.now();
  const checkedAt = now();
  try {
    const result = await run();
    return { ...result, checkedAt, durationMs: Math.min(30_000, Math.max(0, Date.now() - started)) };
  } catch {
    return { status: "error", checkedAt, durationMs: Math.min(30_000, Math.max(0, Date.now() - started)) };
  }
}

function cpuSnapshot() {
  return os.cpus().map(({ times }) => ({
    idle: times.idle,
    total: times.user + times.nice + times.sys + times.idle + times.irq,
  }));
}

async function collectResources() {
  const before = cpuSnapshot();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const after = cpuSnapshot();
  const count = Math.min(before.length, after.length);
  let idle = 0;
  let total = 0;
  for (let index = 0; index < count; index += 1) {
    idle += after[index].idle - before[index].idle;
    total += after[index].total - before[index].total;
  }
  const cpuPercent = total > 0 ? Math.max(0, Math.min(100, Math.round((1 - idle / total) * 100))) : 0;
  const memoryPercent = os.totalmem() > 0
    ? Math.round((1 - os.freemem() / os.totalmem()) * 100)
    : undefined;
  return { status: "ok", cpuPercent, ...(memoryPercent === undefined ? {} : { memoryPercent }) };
}

export async function collectStandaloneDiagnostics(cloudUrl, fetchImpl = fetch, lookupImpl = lookup) {
  const agentReportedAt = now();
  const hostname = cloudUrl ? new URL(cloudUrl).hostname : "";
  const dns = await timedCheck(async () => {
    if (!hostname) throw new Error("Cloud URL missing");
    await lookupImpl(hostname);
    return { status: "ok" };
  });

  const clockStarted = Date.now();
  const clockCheckedAt = now();
  let clock;
  try {
    if (!cloudUrl) throw new Error("Cloud URL missing");
    const response = await fetchImpl(`${cloudUrl.replace(/\/+$/, "")}/api/healthz`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    const serverTime = Date.parse(response.headers.get("date") ?? "");
    if (!response.ok || !Number.isFinite(serverTime)) {
      clock = {
        status: "unavailable",
        unavailableReason: response.ok ? "cloud_time_unavailable" : "cloud_health_failed",
      };
    } else {
      const offsetMs = Date.now() - serverTime;
      clock = { status: Math.abs(offsetMs) <= 120_000 ? "ok" : "error", offsetMs };
    }
  } catch {
    clock = { status: "unavailable", unavailableReason: "cloud_health_failed" };
  }
  clock = {
    ...clock,
    checkedAt: clockCheckedAt,
    durationMs: Math.min(30_000, Math.max(0, Date.now() - clockStarted)),
  };

  const resourceStarted = Date.now();
  let resources;
  try {
    resources = await collectResources();
  } catch {
    resources = { status: "unavailable" };
  }
  resources = {
    ...resources,
    checkedAt: now(),
    durationMs: Math.min(30_000, Math.max(0, Date.now() - resourceStarted)),
  };

  const adapters = Object.values(os.networkInterfaces()).flatMap((items) => items ?? []);
  const connectedCount = adapters.filter((item) => !item.internal).length;
  const adapterItems = adapters.slice(0, 32).map((item, index) => ({
    name: `Adapter ${index + 1}`,
    state: item.internal ? "disconnected" : "connected",
  }));
  const adapterCheck = {
    status: adapters.length ? (connectedCount ? "ok" : "error") : "unavailable",
    checkedAt: now(),
    durationMs: 0,
    items: adapterItems,
  };
  return {
    agentReportedAt,
    checks: { dns, clock, resources, adapters: adapterCheck },
  };
}
