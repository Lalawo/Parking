import assert from "node:assert/strict";
import { test } from "node:test";
import { compareVersions, getCompatibility, isSafeDocumentationUrl } from "./device-compatibility.ts";
import { checkDocumentationUrl, isPublicDocumentationAddress } from "../lib/device-documentation-checker.ts";

const profile = Object.freeze({
  id: 41,
  manufacturer: "Acme",
  model: "GateCam X",
  deviceType: "lpr_camera",
  connectionTypes: Object.freeze(["LAN"]),
  protocols: Object.freeze(["ONVIF"]),
  firmwareMin: "1.10.0",
  firmwareMax: "1.12.4",
  active: true,
});
const device = (overrides = {}) => Object.freeze({
  type: "lpr_camera",
  vendor: "Acme",
  model: "GateCam X",
  connectionType: "LAN",
  protocol: "ONVIF",
  firmwareVersion: "1.11.0",
  ...overrides,
});

test("compares every numeric version segment, including two-digit components", () => {
  assert.equal(compareVersions("1.9.9", "1.10.0"), -1);
  assert.equal(compareVersions("v1.10.0", "1.9.9"), 1);
  assert.equal(compareVersions("1.10.0", "1.10"), 0);
  assert.equal(compareVersions("1.10.0-rc.2", "1.10.0"), -1);
  assert.equal(compareVersions("1.10.0", "1.10.0-rc.2"), 1);
  assert.equal(compareVersions("1.10.0+build.8", "1.10.0"), 0);
  assert.equal(compareVersions("unknown", "1.10.0"), null);
  assert.equal(compareVersions("1.x.0", "1.10.0"), null);
});

test("accepts firmware below, at, inside, at, and above compatibility bounds correctly", () => {
  assert.equal(getCompatibility(device({ firmwareVersion: "1.9.9" }), [profile]).status, "mismatch");
  assert.equal(getCompatibility(device({ firmwareVersion: "1.10.0" }), [profile]).status, "compatible");
  assert.equal(getCompatibility(device({ firmwareVersion: "1.11.10" }), [profile]).status, "compatible");
  assert.equal(getCompatibility(device({ firmwareVersion: "1.12.4" }), [profile]).status, "compatible");
  const above = getCompatibility(device({ firmwareVersion: "1.12.5" }), [profile]);
  assert.equal(above.status, "mismatch");
  assert.match(above.issues.join(" "), /cao hơn mức tối đa/);
});

test("flags missing and unparsable firmware instead of silently treating it as compatible", () => {
  const missing = getCompatibility(device({ firmwareVersion: null }), [profile]);
  assert.equal(missing.status, "mismatch");
  assert.match(missing.issues.join(" "), /Thiếu firmware/);
  const invalid = getCompatibility(device({ firmwareVersion: "firmware-unknown" }), [profile]);
  assert.equal(invalid.status, "mismatch");
  assert.match(invalid.issues.join(" "), /Không thể đọc phiên bản/);
});

test("detects model, device type, connection, protocol, and inactive-profile mismatches", () => {
  assert.equal(getCompatibility(device({ type: "barrier" }), [profile]).status, "unregistered");
  assert.equal(getCompatibility(device({ model: "Other Model" }), [profile]).status, "unregistered");
  assert.equal(getCompatibility(device({ vendor: null }), [profile]).status, "incomplete");
  const connection = getCompatibility(device({ connectionType: "SERIAL" }), [profile]);
  assert.equal(connection.status, "mismatch");
  assert.match(connection.issues.join(" "), /Phương thức kết nối/);
  const protocol = getCompatibility(device({ protocol: "RTSP" }), [profile]);
  assert.equal(protocol.status, "mismatch");
  assert.match(protocol.issues.join(" "), /Giao thức/);
  assert.equal(getCompatibility(device(), [{ ...profile, active: false }]).status, "unregistered");
});

test("compatibility evaluation only returns warnings and does not mutate device or model settings", () => {
  const originalDevice = device({ firmwareVersion: "1.9.9" });
  const originalProfile = Object.freeze({ ...profile });
  const deviceBefore = structuredClone(originalDevice);
  const profileBefore = structuredClone(originalProfile);
  const result = getCompatibility(originalDevice, [originalProfile]);
  assert.equal(result.status, "mismatch");
  assert.deepEqual(originalDevice, deviceBefore);
  assert.deepEqual(originalProfile, profileBefore);
});

test("returns the source documentation associated with a matched model for a warning view", () => {
  const documentedProfile = {
    ...profile,
    documentationName: "Acme GateCam X Installation Guide",
    documentationUrl: "https://vendor.example/gatecam-x.pdf",
    documentationReference: "Page 24 · Firmware 1.10+",
  };
  const result = getCompatibility(device({ connectionType: "SERIAL" }), [documentedProfile]);
  assert.equal(result.status, "mismatch");
  assert.equal(result.documentationName, documentedProfile.documentationName);
  assert.equal(result.documentationUrl, documentedProfile.documentationUrl);
  assert.equal(result.documentationReference, documentedProfile.documentationReference);
});

test("selects exactly one manufacturer manual for the installed firmware", () => {
  const catalogEntry = {
    ...profile,
    documentationSources: [
      { name: "Guide v1", url: "https://vendor.example/v1", reference: "p. 8", firmwareMin: "1.0", firmwareMax: "1.9.9" },
      { name: "Guide v2", url: "https://vendor.example/v2", reference: "p. 12", firmwareMin: "2.0", firmwareMax: "2.9.9" },
    ],
  };
  const oldFirmware = getCompatibility(device({ firmwareVersion: "1.9.9" }), [catalogEntry]);
  assert.equal(oldFirmware.documentationStatus, "matched");
  assert.equal(oldFirmware.documentationName, "Guide v1");
  assert.equal(oldFirmware.documentationFirmwareMax, "1.9.9");
  const newFirmware = getCompatibility(device({ firmwareVersion: "2.1" }), [catalogEntry]);
  assert.equal(newFirmware.documentationStatus, "matched");
  assert.equal(newFirmware.documentationName, "Guide v2");
});

test("reports unknown documentation when firmware is missing, unmatched, invalid, or ambiguous", () => {
  const catalogEntry = {
    ...profile,
    documentationSources: [
      { name: "Guide A", url: "https://vendor.example/a", reference: null, firmwareMin: "1.0", firmwareMax: "2.0" },
      { name: "Guide B", url: "https://vendor.example/b", reference: null, firmwareMin: "2.0", firmwareMax: "3.0" },
    ],
  };
  for (const firmwareVersion of [null, "unknown", "4.0", "2.0"]) {
    const result = getCompatibility(device({ firmwareVersion }), [catalogEntry]);
    assert.equal(result.documentationStatus, "unknown", `firmware ${firmwareVersion} must not pick an uncertain manual`);
    assert.equal(result.documentationUrl, null);
    assert.match(result.documentationMessage, /tài liệu|firmware|nhiều/i);
  }
});

test("accepts only HTTP(S) documentation links", () => {
  assert.equal(isSafeDocumentationUrl("https://vendor.example/manual.pdf"), true);
  assert.equal(isSafeDocumentationUrl("http://vendor.example/manual.pdf"), true);
  assert.equal(isSafeDocumentationUrl("http://user:secret@vendor.example/manual.pdf"), false);
  assert.equal(isSafeDocumentationUrl("http://127.0.0.1/manual.pdf"), false);
  assert.equal(isSafeDocumentationUrl("javascript:alert(1)"), false);
  assert.equal(isSafeDocumentationUrl("ftp://vendor.example/manual.pdf"), false);
  assert.equal(isSafeDocumentationUrl("not a URL"), false);
});

test("blocks private, reserved, and malformed IP answers while permitting public vendor hosts", () => {
  for (const address of ["10.0.0.1", "127.0.0.1", "169.254.10.2", "192.168.1.5", "224.0.0.1", "not-an-ip"]) {
    assert.equal(isPublicDocumentationAddress(address), false, `${address} should not be reachable by the checker`);
  }
  assert.equal(isPublicDocumentationAddress("8.8.8.8"), true);
  assert.equal(isPublicDocumentationAddress("2606:4700:4700::1111"), true);
  assert.equal(isPublicDocumentationAddress("fc00::1"), false);
  assert.equal(isPublicDocumentationAddress("2001:db8::1"), false);
});

test("refuses private-address URLs before making network requests", async () => {
  const result = await checkDocumentationUrl("http://127.0.0.1:8080/private");
  assert.equal(result.status, "blocked");
});
