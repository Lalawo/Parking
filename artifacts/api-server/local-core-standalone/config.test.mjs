import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  serializableStationConfig,
  validateStationSetup,
  writeConfigAtomically,
} from "./config.mjs";

const currentConfig = {
  bindHost: "127.0.0.1",
  port: 8765,
  lotId: "UNCONFIGURED",
  lotName: "Chưa cấu hình bãi",
  mode: "MODE_01_SINGLE_LOCAL",
  timeZone: "Asia/Ho_Chi_Minh",
  demo: false,
  apiToken: "local-only-token",
  hourlyRateVnd: { motorbike: 5000, car: 30000, truck: 50000 },
  cloudUrl: "",
  cloudLotId: null,
  cloudInstallationId: null,
};

test("station setup accepts a complete station configuration without changing loopback security", () => {
  const result = validateStationSetup({
    lotId: "LOT-102",
    lotName: "Bãi trung tâm",
    mode: "MODE_02_SITE_CORE_MULTI_EDGE",
    hourlyRateVnd: { motorbike: 5000, car: 30000, truck: 50000 },
    cloudUrl: "https://api.example.vn",
    cloudLotId: "102",
    cloudInstallationId: "501",
  }, currentConfig);

  assert.equal(result.lotId, "LOT-102");
  assert.equal(result.mode, "MODE_02_SITE_CORE_MULTI_EDGE");
  assert.equal(result.timeZone, "Asia/Ho_Chi_Minh");
  assert.equal(result.bindHost, "127.0.0.1");
  assert.equal(result.apiToken, "local-only-token");
  assert.equal(result.cloudLotId, 102);
  assert.equal(result.cloudInstallationId, 501);
});

test("station setup rejects partial cloud configuration and insecure remote URLs", () => {
  const base = {
    lotId: "LOT-102",
    lotName: "Bãi trung tâm",
    mode: "MODE_01_SINGLE_LOCAL",
    hourlyRateVnd: { motorbike: 5000, car: 30000, truck: 50000 },
  };
  assert.throws(() => validateStationSetup({ ...base, cloudUrl: "https://api.example.vn", cloudLotId: 102 }, currentConfig), /cần đủ/);
  assert.throws(() => validateStationSetup({
    ...base, cloudUrl: "http://api.example.vn", cloudLotId: 102, cloudInstallationId: 501,
  }, currentConfig), /HTTPS/);
  assert.throws(() => validateStationSetup({
    ...base, cloudUrl: "https://user:password@example.vn", cloudLotId: 102, cloudInstallationId: 501,
  }, currentConfig), /HTTPS/);
  assert.throws(() => validateStationSetup({
    ...base, cloudUrl: "https://api.example.vn?token=secret", cloudLotId: 102, cloudInstallationId: 501,
  }, currentConfig), /query/);
});

test("station setup rejects unsupported modes and invalid VND amounts", () => {
  const base = {
    lotId: "LOT-102",
    lotName: "Bãi trung tâm",
    mode: "MODE_99",
    hourlyRateVnd: { motorbike: 5000, car: 30000, truck: 50000 },
  };
  assert.throws(() => validateStationSetup(base, currentConfig), /Mô hình triển khai/);
  assert.throws(() => validateStationSetup({
    ...base,
    mode: "MODE_01_SINGLE_LOCAL",
    hourlyRateVnd: { motorbike: 5000.5, car: 30000, truck: 50000 },
  }, currentConfig), /số nguyên VND/);
  assert.throws(() => validateStationSetup({
    ...base,
    lotId: "UNCONFIGURED",
    mode: "MODE_01_SINGLE_LOCAL",
  }, currentConfig), /Super Admin cấp/);
});

test("persisted station configuration atomically excludes runtime credentials", () => {
  const directory = mkdtempSync(join(tmpdir(), "parkos-local-core-config-"));
  const file = join(directory, "config.json");
  try {
    const result = validateStationSetup({
      lotId: "LOT-102",
      lotName: "Bãi trung tâm",
      mode: "MODE_01_SINGLE_LOCAL",
      hourlyRateVnd: { motorbike: 5000, car: 30000, truck: 50000 },
    }, currentConfig);
    writeConfigAtomically(file, serializableStationConfig(result));
    const saved = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(saved.lotId, "LOT-102");
    assert.equal("apiToken" in saved, false);
    assert.equal("installationToken" in saved, false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
