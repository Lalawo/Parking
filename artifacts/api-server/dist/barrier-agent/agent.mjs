#!/usr/bin/env node
/**
 * ParkOS barrier agent: runs on a computer at the car park and opens lane barriers when ParkOS asks.
 *
 * ParkOS (on the Internet) cannot reach devices inside the car park's network. This agent only makes outbound
 * HTTPS requests: it waits for open commands of its lot, then opens the barrier on the local network
 * (relay output of the lane camera, or a network relay controller) and reports the result.
 *
 * Usage:  node agent.mjs "<Link chương trình mở barie>"      (or put the link in link.txt next to this file)
 * Options: --dry-run   log the commands without touching any device
 * No dependencies: Node.js 20 or newer.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const md5 = (value) => createHash("md5").update(value).digest("hex");
const log = (...parts) => console.log(new Date().toLocaleString("vi-VN"), "·", ...parts);

/** Reads the agent link from the command line, PARKOS_BARRIER_AGENT_URL or link.txt. */
export function agentLink(argv = process.argv.slice(2), env = process.env, linkFile = join(HERE, "link.txt")) {
  const raw = argv.find((arg) => !arg.startsWith("--")) ?? env.PARKOS_BARRIER_AGENT_URL ?? (existsSync(linkFile) ? readFileSync(linkFile, "utf8") : "");
  const link = raw.trim().replace(/\/+$/, "");
  if (!link) throw new Error("Chưa có link. Chép \"Link chương trình mở barie\" trong ParkOS rồi chạy: node agent.mjs \"<link>\"");
  const url = new URL(link);
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error("Link phải bắt đầu bằng https://");
  if (!/\/api\/lane-equipment\/barrier-agent\/\d+\/[A-Za-z0-9_-]+$/.test(url.pathname)) throw new Error("Link không đúng dạng link chương trình mở barie của ParkOS.");
  return link;
}

function parseChallenge(header) {
  const fields = {};
  for (const match of header.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)) fields[match[1].toLowerCase()] = match[2] ?? match[3];
  return fields;
}

/** HTTP request with Basic or Digest login, as cameras and relay controllers on a LAN expect. */
export async function deviceRequest(method, url, { body, username = "", password = "", timeoutMs = 5000, contentType } = {}) {
  const target = new URL(url);
  // Logins written in the link (http://user:pass@host/…) are sent as headers instead.
  if (target.username || target.password) {
    username = username || decodeURIComponent(target.username);
    password = password || decodeURIComponent(target.password);
    target.username = ""; target.password = "";
  }
  const send = (authorization) => fetch(target, {
    method,
    body,
    headers: { ...(contentType ? { "content-type": contentType } : {}), ...(authorization ? { authorization } : {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  let response = await send();
  const challenge = response.headers.get("www-authenticate") ?? "";
  if (response.status === 401 && username) {
    await response.arrayBuffer().catch(() => undefined);
    if (/^digest/i.test(challenge)) {
      const c = parseChallenge(challenge);
      const uri = target.pathname + target.search;
      const qop = (c.qop ?? "").split(",").map((v) => v.trim()).includes("auth") ? "auth" : "";
      const nc = "00000001", cnonce = randomBytes(8).toString("hex");
      const ha1 = md5(`${username}:${c.realm}:${password}`), ha2 = md5(`${method}:${uri}`);
      const response_ = qop ? md5(`${ha1}:${c.nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${c.nonce}:${ha2}`);
      const parts = [`username="${username}"`, `realm="${c.realm}"`, `nonce="${c.nonce}"`, `uri="${uri}"`, `response="${response_}"`, "algorithm=MD5"];
      if (qop) parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
      if (c.opaque) parts.push(`opaque="${c.opaque}"`);
      response = await send(`Digest ${parts.join(", ")}`);
    } else {
      response = await send(`Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`);
    }
  }
  const text = await response.text().catch(() => "");
  return { status: response.status, ok: response.ok, text };
}

/** Hikvision answers 200 with <statusCode>1</statusCode>; any other statusCode is a refusal. */
function accepted(result) {
  if (!result.ok) return false;
  const code = /<statusCode>(\d+)<\/statusCode>/i.exec(result.text)?.[1];
  return code === undefined || code === "1";
}

const HIKVISION_STEPS = [
  { method: "PUT", path: "/ISAPI/Parking/channels/1/barrierGate", body: '<?xml version="1.0" encoding="UTF-8"?><BarrierGate><ctrlMode>open</ctrlMode></BarrierGate>', type: "application/xml" },
  { method: "PUT", path: "/ISAPI/System/IO/outputs/1/trigger", body: '<?xml version="1.0" encoding="UTF-8"?><IOPortData><outputState>high</outputState></IOPortData>', type: "application/xml", pulse: '<?xml version="1.0" encoding="UTF-8"?><IOPortData><outputState>low</outputState></IOPortData>' },
];
const DAHUA_STEPS = [
  { method: "GET", path: "/cgi-bin/trafficSnap.cgi?action=openStrobe&channel=1&info.openType=Normal" },
];

/** Opens the barrier wired to the relay output of the lane camera. */
export async function openByCamera(target, { port = Number(process.env.PARKOS_CAMERA_HTTP_PORT || 80), pulseMs = 1000 } = {}) {
  if (!target?.host) throw new Error("Làn chưa có camera biển số có địa chỉ IP.");
  const steps = target.brand === "hikvision" ? HIKVISION_STEPS : target.brand === "dahua" ? DAHUA_STEPS : [...HIKVISION_STEPS, ...DAHUA_STEPS];
  const base = `http://${target.host}${port === 80 ? "" : `:${port}`}`;
  const tried = [];
  for (const step of steps) {
    try {
      const result = await deviceRequest(step.method, base + step.path, { body: step.body, contentType: step.type, username: target.username, password: target.password });
      if (result.status === 401) throw new Error("Camera từ chối tài khoản hoặc mật khẩu.");
      if (accepted(result)) {
        if (step.pulse) {
          await new Promise((resolve) => setTimeout(resolve, pulseMs));
          await deviceRequest(step.method, base + step.path, { body: step.pulse, contentType: step.type, username: target.username, password: target.password }).catch(() => undefined);
        }
        return `camera ${target.host} ${step.path.split("?")[0]}`;
      }
      tried.push(`${step.path.split("?")[0]} → ${result.status}`);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Camera từ chối")) throw error;
      tried.push(`${step.path.split("?")[0]} → ${error instanceof Error ? error.message : "lỗi"}`);
    }
  }
  throw new Error(`Camera ${target.host} không nhận lệnh mở relay (${tried.join("; ")}).`);
}

/** Opens the barrier through a network relay controller: calls the open link written on the lane. */
export async function openByController(target) {
  if (!target?.url) throw new Error("Bộ điều khiển cần link mở đầy đủ (ví dụ http://192.168.1.50/relay/1/on), không chỉ địa chỉ IP.");
  const result = await deviceRequest("GET", target.url);
  if (!result.ok) throw new Error(`Bộ điều khiển trả lời ${result.status}.`);
  return `bộ điều khiển ${new URL(target.url).host}`;
}

export async function openBarrier(command, { dryRun = false } = {}) {
  if (dryRun) return `thử (không mở thật) ${command.openMethod}`;
  if (command.openMethod === "camera_relay") return openByCamera(command.target);
  if (command.openMethod === "network_controller") return openByController(command.target);
  throw new Error(`Cách mở ${command.openMethod} chưa hỗ trợ.`);
}

async function cloud(link, path = "", init = {}) {
  const response = await fetch(link + path, { ...init, signal: AbortSignal.timeout(40_000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `ParkOS trả lời ${response.status}`);
  return body;
}

/** Handles one command: open, then report the result to ParkOS. */
export async function handleCommand(link, command, options = {}) {
  const lane = `làn ${command.laneKey}`;
  let ok = true, error = null;
  try {
    const how = await openBarrier(command, options);
    log(`Đã mở barie ${lane} (${how}).`);
  } catch (err) {
    ok = false; error = err instanceof Error ? err.message : String(err);
    log(`KHÔNG mở được barie ${lane}: ${error}`);
  }
  await cloud(link, `/commands/${command.id}/result`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ok, error }) })
    .catch((err) => log(`Không báo được kết quả về ParkOS: ${err.message}`));
  return { ok, error };
}

export async function run({ link, dryRun = false, once = false, wait = 25 } = {}) {
  const hello = await cloud(link);
  log(`Đã kết nối ParkOS, bãi "${hello.lotName}". Đang chờ lệnh mở barie${dryRun ? " (chế độ thử, không mở thật)" : ""}…`);
  let delay = 2000;
  for (;;) {
    try {
      const { commands = [] } = await cloud(link, `/commands?wait=${wait}`);
      delay = 2000;
      await Promise.all(commands.map((command) => handleCommand(link, command, { dryRun })));
      if (once) return;
    } catch (err) {
      log(`Mất kết nối ParkOS: ${err.message}. Thử lại sau ${Math.round(delay / 1000)} giây.`);
      if (once) throw err;
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(30_000, delay * 2);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await run({ link: agentLink(), dryRun: process.argv.includes("--dry-run") });
  } catch (err) {
    log(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
