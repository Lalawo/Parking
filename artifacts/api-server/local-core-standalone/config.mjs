import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { dirname } from "node:path";

export const DEPLOYMENT_MODES = [
  "MODE_01_SINGLE_LOCAL",
  "MODE_02_SITE_CORE_MULTI_EDGE",
  "MODE_03_HIGH_AVAILABILITY",
  "MODE_04_MULTI_SITE_DISTRIBUTED",
];

function requiredText(value, label, maxLength) {
  const text = String(value ?? "").trim();
  if (!text || text.length > maxLength || /[\u0000-\u001f]/.test(text)) {
    throw new Error(`${label} không hợp lệ.`);
  }
  return text;
}

function positiveId(value, label) {
  if (value === "" || value === null || value === undefined) return null;
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`${label} phải là số nguyên dương.`);
  return id;
}

export function validateStationSetup(input, current) {
  const lotId = requiredText(input.lotId, "Mã bãi", 80);
  if (lotId === "UNCONFIGURED") throw new Error("Hãy nhập mã bãi do Super Admin cấp.");
  const lotName = requiredText(input.lotName, "Tên bãi", 120);
  const mode = String(input.mode ?? "");
  if (!DEPLOYMENT_MODES.includes(mode)) throw new Error("Mô hình triển khai không được hỗ trợ.");

  const rates = {};
  for (const type of ["motorbike", "car", "truck"]) {
    const amount = Number(input.hourlyRateVnd?.[type]);
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > 100_000_000) {
      throw new Error(`Đơn giá ${type} phải là số nguyên VND từ 0 đến 100.000.000.`);
    }
    rates[type] = amount;
  }

  const cloudUrl = String(input.cloudUrl ?? "").trim();
  let cloudLotId = positiveId(input.cloudLotId, "Cloud Lot ID");
  let cloudInstallationId = positiveId(input.cloudInstallationId, "Installation ID");
  if (cloudUrl) {
    let parsed;
    try { parsed = new URL(cloudUrl); } catch { throw new Error("Cloud URL không hợp lệ."); }
    const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
    if ((parsed.protocol !== "https:" && !(isLoopback && parsed.protocol === "http:")) ||
        parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error("Cloud URL phải dùng HTTPS, không chứa thông tin đăng nhập, query hoặc fragment; HTTP chỉ dùng cho loopback.");
    }
  }
  const hasAnyCloudSetting = Boolean(cloudUrl || cloudLotId || cloudInstallationId);
  if (hasAnyCloudSetting && (!cloudUrl || !cloudLotId || !cloudInstallationId)) {
    throw new Error("Đồng bộ Cloud cần đủ URL, Cloud Lot ID và Installation ID.");
  }
  if (!hasAnyCloudSetting) {
    cloudLotId = null;
    cloudInstallationId = null;
  }

  return {
    ...current,
    lotId,
    lotName,
    mode,
    timeZone: "Asia/Ho_Chi_Minh",
    hourlyRateVnd: rates,
    cloudUrl,
    cloudLotId,
    cloudInstallationId,
  };
}

export function validateAnprSettings(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Cấu hình ANPR không hợp lệ.");
  }
  if (input.mode !== "hybrid") {
    throw new Error("Phiên bản này chỉ hỗ trợ chế độ hybrid.");
  }
  const confidenceThreshold = Number(input.confidenceThreshold);
  if (!Number.isFinite(confidenceThreshold) || confidenceThreshold < 0 || confidenceThreshold > 1) {
    throw new Error("Ngưỡng tin cậy phải nằm trong khoảng 0 đến 1.");
  }

  const rawUrl = String(input.localEngineUrl ?? "").trim();
  let localEngineUrl = null;
  if (rawUrl) {
    let parsed;
    try { parsed = new URL(rawUrl); } catch { throw new Error("URL engine AI không hợp lệ."); }
    const hostname = parsed.hostname.toLowerCase();
    const isLoopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname);
    if (!isLoopback || !["http:", "https:"].includes(parsed.protocol) ||
        parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error("Engine AI chỉ được kết nối qua HTTP(S) loopback, không chứa thông tin đăng nhập, query hoặc fragment.");
    }
    localEngineUrl = parsed.toString().replace(/\/+$/, "");
  }
  return { mode: "hybrid", confidenceThreshold, localEngineUrl };
}

export function serializableStationConfig(config) {
  const persisted = { ...config };
  delete persisted.apiToken;
  delete persisted.installationToken;
  return persisted;
}

export function writeConfigAtomically(filePath, config) {
  mkdirSync(dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporaryPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    renameSync(temporaryPath, filePath);
  } finally {
    rmSync(temporaryPath, { force: true });
  }
}
