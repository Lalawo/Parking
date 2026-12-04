import { lookup as dnsLookup } from "node:dns/promises";
import { execFile as execFileCallback } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);
const CPU_SAMPLE_DELAY_MS = 200;
const CLOCK_WARNING_THRESHOLD_MS = 2 * 60 * 1000;

export type DiagnosticState = "ok" | "error" | "unavailable";
export type AdapterState = "connected" | "disconnected" | "disabled" | "unknown";
export type ClockUnavailableReason = "cloud_health_failed" | "cloud_time_unavailable";

export type LocalCoreDiagnostics = {
  agentReportedAt: string;
  checks: {
    dns: {
      status: DiagnosticState;
      checkedAt: string;
      durationMs: number;
    };
    clock: {
      status: DiagnosticState;
      checkedAt: string;
      durationMs: number;
      offsetMs?: number;
      unavailableReason?: ClockUnavailableReason;
    };
    resources: {
      status: DiagnosticState;
      checkedAt: string;
      durationMs: number;
      cpuPercent?: number;
      memoryPercent?: number;
      diskUsedPercent?: number[];
    };
    adapters: {
      status: DiagnosticState;
      checkedAt: string;
      durationMs: number;
      items: Array<{ name: string; state: AdapterState }>;
    };
  };
};

type CollectorOptions = {
  cloudBase: string | undefined;
  platform?: NodeJS.Platform;
  now?: () => number;
  delay?: (milliseconds: number) => Promise<void>;
  lookup?: (hostname: string) => Promise<unknown>;
  fetchCloud?: (url: string) => Promise<Response>;
  runPowerShell?: (script: string) => Promise<string>;
};

async function runPowerShell(script: string): Promise<string> {
  const { stdout } = await execFile(
    "powershell.exe",
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    { timeout: 8_000, maxBuffer: 64 * 1024, windowsHide: true },
  );
  return stdout.trim();
}

function cpuSnapshot() {
  return os.cpus().map(({ times }) => ({
    idle: times.idle,
    total: times.user + times.nice + times.sys + times.idle + times.irq,
  }));
}

function cpuPercentBetween(before: ReturnType<typeof cpuSnapshot>, after: ReturnType<typeof cpuSnapshot>) {
  const total = Math.min(before.length, after.length);
  let idleDelta = 0;
  let totalDelta = 0;
  for (let index = 0; index < total; index += 1) {
    idleDelta += after[index].idle - before[index].idle;
    totalDelta += after[index].total - before[index].total;
  }
  return totalDelta > 0
    ? Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 100)))
    : 0;
}

function parsePowerShellJson(output: string): unknown {
  return output ? JSON.parse(output) as unknown : [];
}

function normalizedAdapterState(value: unknown): AdapterState {
  if (value === "Up") return "connected";
  if (value === "Disconnected" || value === "LowerLayerDown" || value === "Not Present") return "disconnected";
  if (value === "Disabled") return "disabled";
  return "unknown";
}

export async function collectLocalCoreDiagnostics({
  cloudBase,
  platform = process.platform,
  now = Date.now,
  delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  lookup = (hostname) => dnsLookup(hostname),
  fetchCloud = (url) => fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5_000) }),
  runPowerShell: powershell = runPowerShell,
}: CollectorOptions): Promise<LocalCoreDiagnostics> {
  const checkDns = async (): Promise<LocalCoreDiagnostics["checks"]["dns"]> => {
    const startedAt = now();
    try {
      if (!cloudBase) throw new Error("Cloud API chưa được cấu hình.");
      const hostname = new URL(cloudBase).hostname;
      const records = await lookup(hostname);
      if (!records || (Array.isArray(records) && records.length === 0)) throw new Error("DNS trả về rỗng.");
      return {
        status: "ok",
        checkedAt: new Date(now()).toISOString(),
        durationMs: Math.max(0, now() - startedAt),
      };
    } catch {
      return {
        status: "error",
        checkedAt: new Date(now()).toISOString(),
        durationMs: Math.max(0, now() - startedAt),
      };
    }
  };

  const checkClock = async (): Promise<LocalCoreDiagnostics["checks"]["clock"]> => {
    const startedAt = now();
    let response: Response;
    try {
      if (!cloudBase) throw new Error("Cloud API chưa được cấu hình.");
      const healthUrl = `${cloudBase.replace(/\/+$/, "")}/api/healthz`;
      response = await fetchCloud(healthUrl);
      if (!response.ok) throw new Error("Cloud API không phản hồi thành công.");
    } catch {
      return {
        status: "unavailable",
        checkedAt: new Date(now()).toISOString(),
        durationMs: Math.max(0, now() - startedAt),
        unavailableReason: "cloud_health_failed",
      };
    }

    let serverTime = Number.NaN;
    try {
      const serverDate = response.headers.get("date");
      const isHttpDate = serverDate !== null &&
        /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(serverDate);
      serverTime = isHttpDate ? Date.parse(serverDate) : Number.NaN;
    } catch {
      // A timestamp that cannot be read is not a usable Cloud time measurement.
    }
    if (!Number.isFinite(serverTime)) {
      return {
        status: "unavailable",
        checkedAt: new Date(now()).toISOString(),
        durationMs: Math.max(0, now() - startedAt),
        unavailableReason: "cloud_time_unavailable",
      };
    }

    try {
      const completedAt = now();
      const roundTripMs = Math.max(0, completedAt - startedAt);
      const offsetMs = Math.round(completedAt - serverTime - roundTripMs / 2);
      const inRange = Math.abs(offsetMs) <= CLOCK_WARNING_THRESHOLD_MS;
      return {
        status: inRange ? "ok" : "error",
        checkedAt: new Date(completedAt).toISOString(),
        durationMs: roundTripMs,
        offsetMs,
      };
    } catch {
      return {
        status: "unavailable",
        checkedAt: new Date(now()).toISOString(),
        durationMs: Math.max(0, now() - startedAt),
        unavailableReason: "cloud_health_failed",
      };
    }
  };

  const checkResources = async (): Promise<LocalCoreDiagnostics["checks"]["resources"]> => {
    const startedAt = now();
    if (platform !== "win32") {
      return {
        status: "unavailable",
        checkedAt: new Date(now()).toISOString(),
        durationMs: Math.max(0, now() - startedAt),
      };
    }
    try {
      const before = cpuSnapshot();
      await delay(CPU_SAMPLE_DELAY_MS);
      const cpuPercent = cpuPercentBetween(before, cpuSnapshot());
      const memoryPercent = Math.round((1 - os.freemem() / os.totalmem()) * 100);
      const rawDiskUsage = parsePowerShellJson(await powershell(
        "@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { if ($_.Size -gt 0) { [math]::Round((1 - ($_.FreeSpace / $_.Size)) * 100, 1) } }) | ConvertTo-Json -Compress",
      ));
      const diskUsage = (Array.isArray(rawDiskUsage) ? rawDiskUsage : [rawDiskUsage])
        .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
        .map((value) => Math.max(0, Math.min(100, value)));
      if (diskUsage.length === 0) throw new Error("Không đọc được dung lượng ổ đĩa.");
      return {
        status: "ok",
        checkedAt: new Date(now()).toISOString(),
        durationMs: Math.max(0, now() - startedAt),
        cpuPercent,
        memoryPercent: Math.max(0, Math.min(100, memoryPercent)),
        diskUsedPercent: diskUsage,
      };
    } catch {
      return {
        status: "error",
        checkedAt: new Date(now()).toISOString(),
        durationMs: Math.max(0, now() - startedAt),
      };
    }
  };

  const checkAdapters = async (): Promise<LocalCoreDiagnostics["checks"]["adapters"]> => {
    const startedAt = now();
    if (platform !== "win32") {
      return {
        status: "unavailable",
        checkedAt: new Date(now()).toISOString(),
        durationMs: Math.max(0, now() - startedAt),
        items: [],
      };
    }
    try {
      const rawAdapters = parsePowerShellJson(await powershell(
        "Get-NetAdapter -Physical -ErrorAction Stop | Select-Object Status | ConvertTo-Json -Compress",
      ));
      const adapters = (Array.isArray(rawAdapters) ? rawAdapters : rawAdapters ? [rawAdapters] : [])
        .filter((item): item is { Status?: unknown } => typeof item === "object" && item !== null)
        .map((item, index) => ({
          name: `Adapter ${index + 1}`,
          state: normalizedAdapterState(item.Status),
        }));
      if (adapters.length === 0) throw new Error("Không tìm thấy adapter vật lý.");
      const connectedCount = adapters.filter((adapter) => adapter.state === "connected").length;
      return {
        status: connectedCount > 0 ? "ok" : "error",
        checkedAt: new Date(now()).toISOString(),
        durationMs: Math.max(0, now() - startedAt),
        items: adapters,
      };
    } catch {
      return {
        status: "error",
        checkedAt: new Date(now()).toISOString(),
        durationMs: Math.max(0, now() - startedAt),
        items: [],
      };
    }
  };

  const [dns, clock, resources, adapters] = await Promise.all([
    checkDns(),
    checkClock(),
    checkResources(),
    checkAdapters(),
  ]);

  return {
    agentReportedAt: new Date(now()).toISOString(),
    checks: { dns, clock, resources, adapters },
  };
}
