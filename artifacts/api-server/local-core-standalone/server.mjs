import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { createLocalCore } from "./core.mjs";
import { createSyncWorker } from "./sync-worker.mjs";
import { serializableStationConfig, validateAnprSettings, validateStationSetup, writeConfigAtomically } from "./config.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const dataDir = resolve(process.env.LOCAL_CORE_HOME ?? (process.platform === "win32"
  ? join(process.env.ProgramData ?? "C:\\ProgramData", "ParkOS", "LocalCore")
  : join(homedir(), ".local", "share", "parkos-local-core")));
mkdirSync(dataDir, { recursive: true });
const configPath = join(dataDir, "config.json");
const defaults = {
  bindHost: "127.0.0.1",
  port: 8765,
  lotId: "UNCONFIGURED",
  lotName: "Chưa cấu hình bãi",
  mode: "MODE_01_SINGLE_LOCAL",
  timeZone: "Asia/Ho_Chi_Minh",
  demo: false,
  cloudUrl: "",
  cloudLotId: null,
  cloudInstallationId: null,
  hourlyRateVnd: { motorbike: 5000, car: 30000, truck: 50000 },
  anpr: { mode: "hybrid", confidenceThreshold: 0.85, localEngineUrl: null },
};
let config;
if (existsSync(configPath)) {
  const persisted = JSON.parse(readFileSync(configPath, "utf8"));
  if (Object.hasOwn(persisted, "apiToken")) {
    delete persisted.apiToken;
    writeFileSync(configPath, JSON.stringify({ ...defaults, ...persisted }, null, 2), { mode: 0o600 });
  }
  config = { ...defaults, ...persisted };
}
else {
  config = defaults;
  writeFileSync(configPath, JSON.stringify(config, null, 2), { mode: 0o600 });
  console.log(`Local Core config created at ${configPath}`);
}
config.apiToken = process.env.LOCAL_CORE_API_TOKEN ?? "";
if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) throw new Error("port must be between 1024 and 65535");
if (!config.lotId || config.lotId === "UNCONFIGURED") {
  console.warn("Lot is not configured. Set lotId/lotName in config.json before recording real operations.");
}
if (config.bindHost !== "127.0.0.1" && !config.apiToken) {
  throw new Error("Set LOCAL_CORE_API_TOKEN in the Local Core process before enabling LAN access.");
}

const core = createLocalCore({ dbPath: join(dataDir, "local-core.sqlite"), config });
const syncWorker = createSyncWorker({ core, config, token: process.env.LOCAL_CORE_INSTALLATION_TOKEN });
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("content-security-policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'");
  const json = (status, value) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(value));
  };
  if (req.method === "OPTIONS") {
    res.writeHead(204, { allow: "GET,POST,OPTIONS", "access-control-allow-headers": "content-type,x-local-core-token", "access-control-allow-methods": "GET,POST,OPTIONS" });
    return res.end();
  }
  if (url.pathname.startsWith("/api/") && config.bindHost !== "127.0.0.1" && !core.verifyToken(req.headers["x-local-core-token"])) {
    return json(401, { error: "Local Core token không hợp lệ." });
  }
  if (req.method === "GET" && url.pathname === "/api/health") return json(200, core.health());
  if (req.method === "GET" && url.pathname === "/api/setup") {
    return json(200, {
      configured: config.lotId !== "UNCONFIGURED",
      lotId: config.lotId,
      lotName: config.lotName,
      mode: config.mode,
      timeZone: config.timeZone,
      hourlyRateVnd: config.hourlyRateVnd,
      cloudUrl: config.cloudUrl,
      cloudLotId: config.cloudLotId,
      cloudInstallationId: config.cloudInstallationId,
      bindHost: config.bindHost,
      port: config.port,
    });
  }
  if (req.method === "POST" && url.pathname === "/api/setup") {
    try {
      const input = await readJson(req);
      const updated = validateStationSetup(input, config);
      writeConfigAtomically(configPath, serializableStationConfig(updated));
      Object.assign(config, updated);
      return json(200, { ok: true, configured: true, lotId: config.lotId, lotName: config.lotName, mode: config.mode });
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : "Không thể lưu cấu hình trạm." });
    }
  }
  if (req.method === "GET" && url.pathname === "/api/anpr/settings") {
    return json(200, config.anpr);
  }
  if (req.method === "POST" && url.pathname === "/api/anpr/settings") {
    try {
      const input = await readJson(req);
      config.anpr = validateAnprSettings(input);
      writeConfigAtomically(configPath, serializableStationConfig(config));
      return json(200, config.anpr);
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : "Không thể lưu cấu hình ANPR." });
    }
  }
  if (req.method === "GET" && url.pathname === "/api/anpr/status") {
    let localEngine = { state: "not_installed", version: null };
    if (config.anpr?.localEngineUrl) {
      localEngine = { state: "offline", version: null };
      try {
        const response = await fetch(`${config.anpr.localEngineUrl}/health`, {
          redirect: "error",
          signal: AbortSignal.timeout(1_200),
        });
        const health = response.ok ? await response.json() : null;
        if (health?.service === "parkos-anpr" && health?.ready === true) {
          localEngine = {
            state: "ready",
            version: typeof health.version === "string" ? health.version.slice(0, 64) : null,
          };
        }
      } catch {}
    }
    return json(200, {
      mode: "hybrid",
      cameraRecognition: { state: "not_configured", readyCameraCount: 0 },
      localEngine,
      confidenceThreshold: config.anpr?.confidenceThreshold ?? 0.85,
      lastEventAt: null,
    });
  }
  if (req.method === "GET" && url.pathname === "/api/anpr/events") return json(200, []);
  if (req.method === "GET" && url.pathname === "/api/anpr/cameras") return json(200, []);
  if (req.method === "GET" && url.pathname === "/api/dashboard") return json(200, core.dashboard());
  if (req.method === "GET" && url.pathname === "/api/sessions") return json(200, core.listSessions());
  if (req.method === "GET" && url.pathname === "/api/events") return json(200, core.recentEvents());
  if (req.method === "GET" && url.pathname === "/api/sync/status") return json(200, syncWorker.status());
  if (req.method === "POST" && url.pathname === "/api/sync/run") return json(200, await syncWorker.runOnce());
  if (req.method === "POST" && ["/api/entry",].includes(url.pathname)) {
    try {
      const body = await readJson(req);
      return json(201, core.entry(body));
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : "Không thể ghi nhận xe vào." });
    }
  }
  const exitMatch = req.method === "POST" && url.pathname.match(/^\/api\/sessions\/([^/]+)\/exit$/);
  if (exitMatch) {
    try {
      const body = await readJson(req);
      return json(200, core.closeSession(decodeURIComponent(exitMatch[1]), body));
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : "Không thể hoàn tất thanh toán/lượt xe." });
    }
  }
  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(200, { "content-type": mime[".html"], "cache-control": "no-store" });
    return res.end(readFileSync(join(root, "public", "index.html")));
  }
  return json(404, { error: "Không tìm thấy chức năng." });
});

function readJson(req) {
  return new Promise((resolveBody, reject) => {
    let data = "";
    req.on("data", (part) => {
      data += part;
      if (data.length > 64 * 1024) {
        reject(new Error("Nội dung yêu cầu vượt quá 64 KB."));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolveBody(JSON.parse(data || "{}")); } catch { reject(new Error("JSON không hợp lệ.")); }
    });
    req.on("error", reject);
  });
}

server.listen(config.port, config.bindHost, () => {
  console.log(`ParkOS Local Core listening at http://${config.bindHost}:${config.port}`);
  console.log(`Data directory: ${dataDir}`);
});
const syncTimer = setInterval(() => { void syncWorker.runOnce(); }, 15_000);
syncTimer.unref();
const reportingTimer = setInterval(() => {
  void syncWorker.reportHeartbeat();
  void syncWorker.reportDiagnostics();
}, 60_000);
reportingTimer.unref();
void syncWorker.reportHeartbeat();
void syncWorker.reportDiagnostics();

function shutdown() {
  clearInterval(syncTimer);
  clearInterval(reportingTimer);
  server.close(() => {
    core.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
