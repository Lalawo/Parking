import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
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
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("camera event connector authenticates, deduplicates, reviews and opens a Local Core entry only after approval", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "parkos-anpr-"));
  const connectorPort = await freePort();
  const corePort = await freePort();
  const token = "camera-secret-for-tests";
  const acceptedEntries = [];
  const core = createHttpServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.method === "POST" && req.url === "/api/entry") {
      const entry = JSON.parse(body);
      acceptedEntries.push(entry);
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ sessionId: "session-local-core-1", ...entry }));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((resolve) => core.listen(corePort, "127.0.0.1", resolve));
  const child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      PARKOS_ANPR_HOME: dataDir,
      PARKOS_ANPR_PORT: String(connectorPort),
      PARKOS_ANPR_CAMERA_TOKEN: token,
      PARKOS_LOCAL_CORE_URL: `http://127.0.0.1:${corePort}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (part) => { output += part.toString(); });
  child.stderr.on("data", (part) => { output += part.toString(); });
  const base = `http://127.0.0.1:${connectorPort}`;
  const request = (path, init) => fetch(`${base}${path}`, init);
  const auth = { "content-type": "application/json", "x-camera-token": token };
  try {
    let healthy = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const response = await request("/health");
        healthy = response.ok && (await response.json()).recognitionEngine === "not_installed";
        if (healthy) break;
      } catch {}
      await wait(100);
    }
    assert.equal(healthy, true, `connector did not start: ${output}`);
    assert.equal((await request("/")).status, 200, "local review UI is available");
    assert.equal((await request("/api/events")).status, 401, "event data requires the configured token");
    const event = {
      eventId: "b7e642c2-e7ef-4c05-b547-89d3b6a2c415",
      cameraId: "gate-in-01",
      plateNumber: "51A-123.45",
      laneKey: "ENTRY-01",
      direction: "entry",
      confidence: 0.97,
      occurredAt: new Date().toISOString(),
    };
    const submitted = await request("/api/camera-events", { method: "POST", headers: auth, body: JSON.stringify(event) });
    assert.equal(submitted.status, 201);
    assert.deepEqual(await submitted.json(), { ok: true, duplicate: false, reviewStatus: "needs_review" });
    const duplicate = await request("/api/camera-events", { method: "POST", headers: auth, body: JSON.stringify(event) });
    assert.equal((await duplicate.json()).duplicate, true);
    const listed = await request("/api/events", { headers: { "x-camera-token": token } });
    assert.equal((await listed.json())[0].plate, "51A12345");
    assert.equal(acceptedEntries.length, 0, "camera events are never auto-opened as sessions");
    const accepted = await request(`/api/events/${event.eventId}/review`, {
      method: "POST", headers: auth,
      body: JSON.stringify({ decision: "accept", vehicleType: "motorbike", operator: "Nhân viên kiểm thử" }),
    });
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).sessionId, "session-local-core-1");
    assert.equal(acceptedEntries.length, 1);
    assert.equal(acceptedEntries[0].source, "anpr");
    assert.equal(acceptedEntries[0].plate, "51A12345");
    const secondReview = await request(`/api/events/${event.eventId}/review`, {
      method: "POST", headers: auth,
      body: JSON.stringify({ decision: "accept", vehicleType: "motorbike", operator: "Nhân viên kiểm thử" }),
    });
    assert.equal(secondReview.status, 409, "a review cannot create a second session");
    const exitEvent = {
      ...event,
      eventId: "0bcd6ab6-a734-4c32-93db-d9fb61ad7f84",
      direction: "exit",
      laneKey: "EXIT-01",
      plateNumber: "30F 67890",
    };
    const exitSubmitted = await request("/api/camera-events", { method: "POST", headers: auth, body: JSON.stringify(exitEvent) });
    assert.equal(exitSubmitted.status, 201);
    const ignored = await request(`/api/events/${exitEvent.eventId}/review`, {
      method: "POST", headers: auth,
      body: JSON.stringify({ decision: "ignore", operator: "Nhân viên kiểm thử" }),
    });
    assert.equal(ignored.status, 200);
    assert.equal((await ignored.json()).reviewStatus, "ignored");
    assert.equal(acceptedEntries.length, 1, "reviewing an exit event must not close a Local Core session");
  } finally {
    child.kill("SIGTERM");
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), wait(3_000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
    await new Promise((resolve) => core.close(resolve));
    rmSync(dataDir, { recursive: true, force: true });
  }
});
