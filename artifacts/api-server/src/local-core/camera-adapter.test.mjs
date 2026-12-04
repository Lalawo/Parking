import test from "node:test";
import assert from "node:assert/strict";
import {
  cameraMetadataMatches,
  cameraProfileFingerprint,
  isValidPlateEventId,
  normalizePlateNumber,
  probeCameraMetadata,
  validateCameraProfile,
} from "./camera-adapter.ts";

const realCamera = {
  deviceId: "ENTRY-ANPR-01",
  lotId: 12,
  vendor: "Example Camera Co.",
  model: "ANPR-X200",
  serialNumber: "CAM-2026-0001",
  ipAddress: "192.168.10.24",
  port: 80,
  protocol: "ONVIF",
  laneCode: "IN-01",
  laneDirection: "entry",
};

test("certification requires a real model, serial, assigned lane, and private camera address", () => {
  assert.equal(validateCameraProfile(realCamera), null);
  assert.match(validateCameraProfile({ ...realCamera, vendor: null }), /hãng, model và serial/);
  assert.match(validateCameraProfile({ ...realCamera, serialNumber: null }), /hãng, model và serial/);
  assert.match(validateCameraProfile({ ...realCamera, ipAddress: "203.0.113.9" }), /IPv4 riêng/);
  assert.match(validateCameraProfile({ ...realCamera, ipAddress: "camera.example.test" }), /IPv4 riêng/);
});

test("RTSP video transport is not accepted as an ANPR adapter", () => {
  assert.match(validateCameraProfile({ ...realCamera, protocol: "RTSP" }), /RTSP chỉ truyền video/);
});

test("metadata must identify the configured vendor, model, and exact serial", () => {
  assert.equal(cameraMetadataMatches(realCamera, {
    manufacturer: "Example Camera Co.",
    model: "ANPR-X200",
    serialNumber: "CAM-2026-0001",
  }), true);
  assert.equal(cameraMetadataMatches(realCamera, {
    manufacturer: "Example Camera Co.",
    model: "ANPR-X200",
    serialNumber: "CAM-OTHER",
  }), false);
  assert.equal(cameraMetadataMatches(realCamera, {
    manufacturer: "Different vendor",
    model: "ANPR-X200",
    serialNumber: "CAM-2026-0001",
  }), false);
});

test("profile fingerprints invalidate certification after camera or lane configuration changes", () => {
  const fingerprint = cameraProfileFingerprint(realCamera);
  assert.notEqual(cameraProfileFingerprint({ ...realCamera, ipAddress: "192.168.10.25" }), fingerprint);
  assert.notEqual(cameraProfileFingerprint({ ...realCamera, laneCode: "IN-02" }), fingerprint);
  assert.notEqual(cameraProfileFingerprint({ ...realCamera, serialNumber: "CAM-2026-0002" }), fingerprint);
});

test("plate event values must be a real-looking plate and a UUID event identifier", () => {
  assert.equal(normalizePlateNumber("51a-238.41"), "51A-238.41");
  assert.equal(normalizePlateNumber("DEMO"), null);
  assert.equal(normalizePlateNumber(""), null);
  assert.equal(isValidPlateEventId("5a0b1be2-9e54-4a4d-9fc5-2890234a0123"), true);
  assert.equal(isValidPlateEventId("not-an-id"), false);
});

test("ONVIF adapter reads live device information and compares it to the configured serial", async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url: String(url), options };
    return new Response(
      `<s:Envelope xmlns:s="urn:soap"><s:Body><tds:GetDeviceInformationResponse xmlns:tds="urn:onvif">
        <tds:Manufacturer>Example Camera Co.</tds:Manufacturer><tds:Model>ANPR-X200</tds:Model>
        <tds:SerialNumber>CAM-2026-0001</tds:SerialNumber>
      </tds:GetDeviceInformationResponse></s:Body></s:Envelope>`,
      { status: 200, headers: { "Content-Type": "application/soap+xml" } },
    );
  };
  try {
    const result = await probeCameraMetadata(realCamera);
    assert.equal(result.adapterName, "onvif-device-information");
    assert.equal(result.metadata.serialNumber, realCamera.serialNumber);
    assert.equal(request.url, "http://192.168.10.24:80/onvif/device_service");
    assert.equal(request.options.redirect, "manual");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("HTTP camera API adapter reads device identity from the configured metadata endpoint", async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl;
  globalThis.fetch = async (url) => {
    requestUrl = String(url);
    return Response.json({
      manufacturer: "Example Camera Co.",
      model: "ANPR-X200",
      serialNumber: "CAM-2026-0001",
    });
  };
  try {
    const result = await probeCameraMetadata({ ...realCamera, protocol: "HTTP/HTTPS API" });
    assert.equal(result.adapterName, "http-device-metadata-v1");
    assert.equal(result.metadata.model, realCamera.model);
    assert.equal(requestUrl, "http://192.168.10.24:80/api/device/info");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
