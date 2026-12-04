import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const serverPath = fileURLToPath(new URL("./server.mjs", import.meta.url));

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", (error) => error ? reject(error) : resolve()));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

test("first-run setup updates the live station and persists no runtime credentials", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "parkos-local-core-server-"));
  const port = await freePort();
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({
    bindHost: "127.0.0.1",
    port,
    lotId: "UNCONFIGURED",
    lotName: "Chưa cấu hình bãi",
    mode: "MODE_01_SINGLE_LOCAL",
    timeZone: "Asia/Ho_Chi_Minh",
    demo: false,
    cloudUrl: "",
    cloudLotId: null,
    cloudInstallationId: null,
    hourlyRateVnd: { motorbike: 5000, car: 30000, truck: 50000 },
  }));
  const child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      LOCAL_CORE_HOME: dataDir,
      LOCAL_CORE_API_TOKEN: "never-persist-this-value",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (part) => { output += part.toString(); });
  child.stderr.on("data", (part) => { output += part.toString(); });
  const base = `http://127.0.0.1:${port}`;
  const request = async (path, init) => {
    const response = await fetch(`${base}${path}`, init);
    return { status: response.status, body: await response.json() };
  };
  try {
    let healthy = false;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      try {
        const result = await request("/api/health");
        healthy = result.status === 200 && result.body.ok === true;
        if (healthy) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(healthy, true, `Local Core did not start: ${output}`);
    const initial = await request("/api/setup");
    assert.equal(initial.body.configured, false);
    const saved = await request("/api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        lotId: "LOT-102",
        lotName: "Bãi trung tâm",
        mode: "MODE_03_HIGH_AVAILABILITY",
        hourlyRateVnd: { motorbike: 7000, car: 35000, truck: 55000 },
      }),
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.lotId, "LOT-102");
    const current = await request("/api/setup");
    assert.equal(current.body.configured, true);
    assert.equal(current.body.mode, "MODE_03_HIGH_AVAILABILITY");
    assert.equal(current.body.hourlyRateVnd.car, 35000);
    assert.equal(JSON.stringify(current.body).includes("never-persist-this-value"), false);
    const persisted = readFileSync(join(dataDir, "config.json"), "utf8");
    assert.equal(persisted.includes("never-persist-this-value"), false);
    const anprDefaults = await request("/api/anpr/settings");
    assert.deepEqual(anprDefaults.body, {
      mode: "hybrid",
      confidenceThreshold: 0.85,
      localEngineUrl: null,
    });
    const anprSaved = await request("/api/anpr/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "hybrid",
        confidenceThreshold: 0.9,
        localEngineUrl: "http://127.0.0.1:18765",
      }),
    });
    assert.equal(anprSaved.status, 200);
    assert.equal(anprSaved.body.confidenceThreshold, 0.9);
    assert.equal((await request("/api/anpr/settings")).body.localEngineUrl, "http://127.0.0.1:18765");
    assert.equal((await request("/api/anpr/status")).body.cameraRecognition.state, "not_configured");
    assert.equal((await request("/api/anpr/status")).body.localEngine.state, "offline");
    assert.deepEqual((await request("/api/anpr/events")).body, []);
    assert.deepEqual((await request("/api/anpr/cameras")).body, []);
    const rejectedEngineUrl = await request("/api/anpr/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "hybrid",
        confidenceThreshold: 0.9,
        localEngineUrl: "https://anpr.example.com",
      }),
    });
    assert.equal(rejectedEngineUrl.status, 400, "remote engine URLs are not accepted by the local runtime");
    const rejectedThreshold = await request("/api/anpr/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "hybrid",
        confidenceThreshold: 1.1,
        localEngineUrl: "http://127.0.0.1:18765",
      }),
    });
    assert.equal(rejectedThreshold.status, 400, "confidence thresholds outside zero to one must be rejected");
    assert.equal(JSON.parse(readFileSync(join(dataDir, "config.json"), "utf8")).anpr.localEngineUrl, "http://127.0.0.1:18765");
    const dashboard = await request("/api/dashboard");
    assert.equal(dashboard.body.lot.id, "LOT-102");
  } finally {
    child.kill("SIGTERM");
    await Promise.race([
      new Promise((resolve) => child.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
    if (child.exitCode === null) child.kill("SIGKILL");
    rmSync(dataDir, { recursive: true, force: true });
  }
});
