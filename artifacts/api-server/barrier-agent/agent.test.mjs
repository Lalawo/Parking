import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { agentLink, deviceRequest, handleCommand, openByCamera, openByController } from "./agent.mjs";

const md5 = (value) => createHash("md5").update(value).digest("hex");

/** A camera that wants Digest login, like Hikvision and Dahua cameras. */
function fakeCamera({ user = "admin", pass = "Abc12345", supports = ["/ISAPI/Parking/channels/1/barrierGate"] } = {}) {
  const calls = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const auth = req.headers.authorization ?? "";
      if (!auth.startsWith("Digest ")) {
        res.writeHead(401, { "www-authenticate": 'Digest realm="cam", qop="auth", nonce="n123", opaque="op"' }).end();
        return;
      }
      const f = Object.fromEntries([...auth.matchAll(/(\w+)="?([^",]*)"?/g)].map((m) => [m[1], m[2]]));
      const expected = md5(`${md5(`${user}:cam:${pass}`)}:n123:${f.nc}:${f.cnonce}:auth:${md5(`${req.method}:${f.uri}`)}`);
      if (f.username !== user || f.response !== expected) { res.writeHead(401, { "www-authenticate": 'Digest realm="cam", qop="auth", nonce="n123"' }).end(); return; }
      const path = req.url.split("?")[0];
      calls.push({ method: req.method, path, body });
      if (!supports.includes(path)) { res.writeHead(404).end(); return; }
      res.writeHead(200, { "content-type": "application/xml" }).end("<ResponseStatus><statusCode>1</statusCode></ResponseStatus>");
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, calls })));
}

test("agent link must be the ParkOS barrier agent link over https", () => {
  assert.equal(agentLink(["https://park.example/api/lane-equipment/barrier-agent/7/abcDEF_-123/"], {}, "/nope"), "https://park.example/api/lane-equipment/barrier-agent/7/abcDEF_-123");
  assert.throws(() => agentLink(["http://park.example/api/lane-equipment/barrier-agent/7/abc"], {}, "/nope"), /https/);
  assert.throws(() => agentLink(["https://park.example/other"], {}, "/nope"), /không đúng dạng/);
  assert.throws(() => agentLink([], {}, "/nope"), /Chưa có link/);
});

test("digest login succeeds and a wrong password is refused", async () => {
  const cam = await fakeCamera();
  try {
    const ok = await deviceRequest("PUT", `http://127.0.0.1:${cam.port}/ISAPI/Parking/channels/1/barrierGate`, { username: "admin", password: "Abc12345", body: "<x/>" });
    assert.equal(ok.status, 200);
    const bad = await deviceRequest("PUT", `http://127.0.0.1:${cam.port}/ISAPI/Parking/channels/1/barrierGate`, { username: "admin", password: "wrong", body: "<x/>" });
    assert.equal(bad.status, 401);
  } finally { cam.server.close(); }
});

test("Hikvision camera opens with the barrierGate command", async () => {
  const cam = await fakeCamera();
  try {
    const how = await openByCamera({ host: "127.0.0.1", username: "admin", password: "Abc12345", brand: "hikvision" }, { port: cam.port });
    assert.match(how, /barrierGate/);
    assert.equal(cam.calls.length, 1);
    assert.match(cam.calls[0].body, /<ctrlMode>open<\/ctrlMode>/);
  } finally { cam.server.close(); }
});

test("camera without barrierGate falls back to a relay pulse (high then low)", async () => {
  const cam = await fakeCamera({ supports: ["/ISAPI/System/IO/outputs/1/trigger"] });
  try {
    await openByCamera({ host: "127.0.0.1", username: "admin", password: "Abc12345", brand: "hikvision" }, { port: cam.port, pulseMs: 10 });
    const relay = cam.calls.filter((call) => call.path === "/ISAPI/System/IO/outputs/1/trigger");
    assert.deepEqual(relay.map((call) => /high/.test(call.body) ? "high" : "low"), ["high", "low"]);
  } finally { cam.server.close(); }
});

test("Dahua camera opens with openStrobe; unknown brand tries both", async () => {
  const cam = await fakeCamera({ supports: ["/cgi-bin/trafficSnap.cgi"] });
  try {
    await openByCamera({ host: "127.0.0.1", username: "admin", password: "Abc12345", brand: "dahua" }, { port: cam.port });
    await openByCamera({ host: "127.0.0.1", username: "admin", password: "Abc12345", brand: "unknown" }, { port: cam.port, pulseMs: 10 });
    assert.equal(cam.calls.filter((call) => call.path === "/cgi-bin/trafficSnap.cgi").length, 2);
  } finally { cam.server.close(); }
});

test("wrong camera password is reported, not retried on other commands", async () => {
  const cam = await fakeCamera();
  try {
    await assert.rejects(openByCamera({ host: "127.0.0.1", username: "admin", password: "nope", brand: "unknown" }, { port: cam.port }), /từ chối/);
  } finally { cam.server.close(); }
});

test("network controller is opened through its link; an IP alone is refused", async () => {
  const hits = [];
  const server = createServer((req, res) => { hits.push(req.url); res.end("OK"); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await openByController({ url: `http://127.0.0.1:${server.address().port}/relay/1/on` });
    assert.deepEqual(hits, ["/relay/1/on"]);
    await assert.rejects(openByController({ host: "192.168.1.50" }), /link mở đầy đủ/);
  } finally { server.close(); }
});

test("each command result is reported back to ParkOS", async () => {
  const reports = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { reports.push({ url: req.url, body: JSON.parse(body) }); res.setHeader("content-type", "application/json"); res.end("{\"ok\":true}"); });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const link = `http://127.0.0.1:${server.address().port}/api/lane-equipment/barrier-agent/3/key`;
  try {
    assert.deepEqual(await handleCommand(link, { id: 5, laneKey: "3:in-1", openMethod: "camera_relay", target: {} }, { dryRun: true }), { ok: true, error: null });
    const failed = await handleCommand(link, { id: 6, laneKey: "3:in-1", openMethod: "network_controller", target: { host: "10.0.0.9" } });
    assert.equal(failed.ok, false);
    assert.deepEqual(reports.map((r) => [r.url, r.body.ok]), [["/api/lane-equipment/barrier-agent/3/key/commands/5/result", true], ["/api/lane-equipment/barrier-agent/3/key/commands/6/result", false]]);
  } finally { server.close(); }
});
