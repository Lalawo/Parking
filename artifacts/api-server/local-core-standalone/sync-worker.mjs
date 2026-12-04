import { collectStandaloneDiagnostics } from "./diagnostics.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cloudEndpoint(rawUrl, route = "/api/local-core/sync/batch") {
  const url = new URL(rawUrl);
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) {
    throw new Error("Cloud URL phải dùng HTTPS; chỉ cho phép HTTP khi kiểm thử trên loopback.");
  }
  if (url.username || url.password) throw new Error("Không nhúng thông tin đăng nhập trong Cloud URL.");
  url.pathname = `${url.pathname.replace(/\/+$/, "")}${route}`;
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function createSyncWorker({
  core, config, token, fetchImpl = fetch, diagnosticsCollector = collectStandaloneDiagnostics,
  serviceStartedAt = new Date(),
}) {
  let running = false;
  let lastAttemptAt = null;
  let lastSuccessAt = null;
  let lastError = null;
  let lastHeartbeatAt = null;
  let heartbeatError = null;
  let lastDiagnosticsAt = null;
  let diagnosticsError = null;

  function status() {
    const enabled = Boolean(
      config.cloudUrl &&
      Number.isSafeInteger(Number(config.cloudLotId)) && Number(config.cloudLotId) > 0 &&
      Number.isSafeInteger(Number(config.cloudInstallationId)) && Number(config.cloudInstallationId) > 0,
    );
    const credentialMissing = enabled && !token;
    return {
      enabled,
      ready: enabled && Boolean(token),
      state: !enabled || credentialMissing ? "not_configured" : lastError ? "error" : lastSuccessAt ? "connected" : "waiting",
      cloudLotId: enabled ? Number(config.cloudLotId) : null,
      cloudInstallationId: enabled ? Number(config.cloudInstallationId) : null,
      lastAttemptAt,
      lastSuccessAt,
      lastError: credentialMissing ? "Chưa cài credential đồng bộ bằng Windows DPAPI." : lastError,
      lastHeartbeatAt,
      heartbeatError,
      lastDiagnosticsAt,
      diagnosticsError,
      counts: core.syncSummary(),
    };
  }

  function headers() {
    return {
      "content-type": "application/json",
      "x-local-core-installation-token": token,
      "x-local-core-installation-id": String(config.cloudInstallationId),
    };
  }

  async function reportHeartbeat() {
    if (!status().ready) return { skipped: "cloud_sync_not_configured" };
    try {
      const response = await fetchImpl(cloudEndpoint(config.cloudUrl, "/api/local-core/sync/heartbeat"), {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          lotId: Number(config.cloudLotId),
          softwareVersion: "0.1.0",
          serviceStartedAt: serviceStartedAt.toISOString(),
        }),
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Cloud trả HTTP ${response.status}.`);
      lastHeartbeatAt = new Date().toISOString();
      heartbeatError = null;
      return { ok: true, ...status() };
    } catch (error) {
      heartbeatError = error instanceof Error ? error.message : "Heartbeat thất bại.";
      return { ok: false, ...status() };
    }
  }

  async function reportDiagnostics() {
    if (!status().ready) return { skipped: "cloud_sync_not_configured" };
    try {
      const diagnostics = await diagnosticsCollector(config.cloudUrl, fetchImpl);
      const response = await fetchImpl(cloudEndpoint(config.cloudUrl, "/api/local-core/sync/diagnostics"), {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ lotId: Number(config.cloudLotId), ...diagnostics }),
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`Cloud trả HTTP ${response.status}.`);
      lastDiagnosticsAt = new Date().toISOString();
      diagnosticsError = null;
      return { ok: true, ...status() };
    } catch (error) {
      diagnosticsError = error instanceof Error ? error.message : "Báo cáo diagnostics thất bại.";
      return { ok: false, ...status() };
    }
  }

  async function runOnce() {
    if (running) return { skipped: "sync_already_running", ...status() };
    if (!status().ready) {
      return { skipped: "cloud_sync_not_configured", ...status() };
    }
    running = true;
    lastAttemptAt = new Date().toISOString();
    lastError = null;
    try {
      const pending = core.claimSyncEvents(100);
      const eligible = [];
      for (const row of pending) {
        if (row.eventType !== "vehicle_entry") {
          core.markLocalOnly(row.eventId, "Cloud hiện chỉ nhận vehicle_entry; lối ra/thu tiền vẫn là nhật ký cục bộ.");
          continue;
        }
        const event = JSON.parse(row.payload);
        if (!UUID_PATTERN.test(event.sessionId ?? "") || !UUID_PATTERN.test(row.eventId)) {
          core.conflictSync(row.eventId, "Mã phiên hoặc mã sự kiện không phải UUID.");
          continue;
        }
        eligible.push({
          row,
          event: {
            eventId: row.eventId,
            eventType: "vehicle_entry",
            localSessionId: event.sessionId,
            lotId: Number(config.cloudLotId),
            plateNumber: event.plate,
            vehicleType: event.vehicleType,
            laneKey: event.laneKey,
            occurredAt: event.entryAt,
          },
        });
      }
      if (!eligible.length) {
        return { sent: 0, ...status() };
      }
      const ids = eligible.map(({ row }) => row.eventId);
      core.setSyncing(ids);
      let endpoint;
      try {
        endpoint = cloudEndpoint(config.cloudUrl);
      } catch (error) {
        for (const id of ids) core.failSync(id, error instanceof Error ? error.message : "Invalid Cloud URL");
        throw error;
      }
      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({ events: eligible.map(({ event }) => event), softwareVersion: "0.1.0" }),
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Cloud is unreachable";
        for (const id of ids) core.failSync(id, message);
        throw error;
      }
      if (!response.ok) {
        const message = `Cloud trả HTTP ${response.status}.`;
        if (response.status === 400 || response.status === 403) {
          for (const id of ids) core.conflictSync(id, message);
        } else {
          const retryAfter = Number(response.headers.get("retry-after")) || 0;
          for (const id of ids) core.failSync(id, message, retryAfter);
        }
        throw new Error(message);
      }
      let body;
      try {
        body = await response.json();
      } catch {
        for (const id of ids) core.failSync(id, "Cloud trả về JSON ACK không hợp lệ.");
        throw new Error("Cloud trả ACK không hợp lệ.");
      }
      if (!Array.isArray(body?.acknowledgements)) throw new Error("Cloud trả ACK không hợp lệ.");
      const acknowledgements = new Map(body.acknowledgements.map((ack) => [ack.eventId, ack]));
      for (const id of ids) {
        const ack = acknowledgements.get(id);
        if (!ack) {
          core.failSync(id, "Cloud không trả ACK cho sự kiện.");
        } else if (ack.status === "accepted" || ack.status === "duplicate") {
          core.ackSync(id, ack.status);
        } else if (ack.status === "conflict") {
          core.conflictSync(id, ack.reason ?? "Cloud từ chối do xung đột.");
        } else {
          core.failSync(id, `Trạng thái ACK không hỗ trợ: ${String(ack.status)}`);
        }
      }
      lastSuccessAt = new Date().toISOString();
      return { sent: eligible.length, ...status() };
    } catch (error) {
      lastError = error instanceof Error ? error.message : "Cloud sync failed";
      return { sent: 0, ...status() };
    } finally {
      running = false;
    }
  }

  return { status, runOnce, reportHeartbeat, reportDiagnostics };
}
