import test from "node:test";
import assert from "node:assert/strict";
import { cameraPushKey, cameraPushKeyMatches, cameraSignal, extractPlateEvent, laneSettingsOf, maskCameraUrl, parseCameraAddress, parseLaneSettingsUpdate } from "./lane-equipment.ts";

test("a bare IP with password becomes common RTSP links", () => {
  const parsed = parseCameraAddress("admin:Abc@123@192.168.1.64");
  assert.equal(parsed.host, "192.168.1.64");
  assert.equal(parsed.explicit, false);
  assert.equal(parsed.candidates[0], "rtsp://admin:Abc%40123@192.168.1.64/Streaming/Channels/101");
  assert.ok(parsed.candidates.some((url) => url.includes("/cam/realmonitor")));
});

test("a full link is used as is, bad input is refused", () => {
  assert.deepEqual(parseCameraAddress("rtsp://u:p@cam.example.vn:8554/live").candidates, ["rtsp://u:p@cam.example.vn:8554/live"]);
  assert.equal(parseCameraAddress("file:///etc/passwd"), null);
  assert.equal(parseCameraAddress("192.168.1.64 ; rm"), null);
  assert.equal(parseCameraAddress(""), null);
});

test("passwords are hidden", () => {
  assert.equal(maskCameraUrl("rtsp://admin:secret@10.0.0.2/x"), "rtsp://admin:***@10.0.0.2/x");
});

test("push key is tied to the camera", () => {
  const key = cameraPushKey(5, "s3cret");
  assert.ok(cameraPushKeyMatches(5, key, "s3cret"));
  assert.ok(!cameraPushKeyMatches(6, key, "s3cret"));
  assert.ok(!cameraPushKeyMatches(5, "x", "s3cret"));
});

test("plates are read from JSON, XML, form text and multipart", () => {
  assert.deepEqual(extractPlateEvent({ plateNumber: "51a-123.45", confidence: 0.93 }), { plateNumber: "51A-123.45", confidence: 93 });
  assert.equal(extractPlateEvent({ Events: [{ Data: { Object: { PlateNumber: "30G12345" } } }] }).plateNumber, "30G12345");
  const xml = Buffer.from('--b\r\nContent-Disposition: form-data; name="anpr.xml"\r\n\r\n<EventNotificationAlert><ANPR><licensePlate>29A12345</licensePlate><confidenceLevel>88</confidenceLevel></ANPR></EventNotificationAlert>\r\n--b--');
  assert.deepEqual(extractPlateEvent(xml), { plateNumber: "29A12345", confidence: 88 });
  assert.deepEqual(extractPlateEvent(Buffer.from("<ANPR><licensePlate>51G67890</licensePlate></ANPR>")), { plateNumber: "51G67890", confidence: 90 });
  assert.equal(extractPlateEvent(Buffer.from("plate=43B67890&score=70")).plateNumber, "43B67890");
  assert.equal(extractPlateEvent({ plateNumber: "unknown" }), null);
  assert.equal(extractPlateEvent(Buffer.from("heartbeat")), null);
});

test("lane settings fall back to defaults and clamp to their limits", () => {
  assert.deepEqual(laneSettingsOf(null), { anprMinConfidence: 80, lanePlateHoldSeconds: 90, cameraOfflineMinutes: 10 });
  assert.deepEqual(laneSettingsOf({ anprMinConfidence: 150, lanePlateHoldSeconds: 5, cameraOfflineMinutes: "30" }),
    { anprMinConfidence: 100, lanePlateHoldSeconds: 15, cameraOfflineMinutes: 30 });
});

test("lane settings updates accept only known whole numbers inside the limits", () => {
  assert.deepEqual(parseLaneSettingsUpdate({ anprMinConfidence: 70 }), { values: { anprMinConfidence: 70 } });
  assert.deepEqual(parseLaneSettingsUpdate({ lanePlateHoldSeconds: "120", cameraOfflineMinutes: 5 }), { values: { lanePlateHoldSeconds: 120, cameraOfflineMinutes: 5 } });
  assert.ok("error" in parseLaneSettingsUpdate({ anprMinConfidence: 101 }));
  assert.ok("error" in parseLaneSettingsUpdate({ anprMinConfidence: 79.5 }));
  assert.ok("error" in parseLaneSettingsUpdate({ lanePlateHoldSeconds: 10 }));
  assert.ok("error" in parseLaneSettingsUpdate({ somethingElse: 1 }));
  assert.ok("error" in parseLaneSettingsUpdate({}));
  assert.ok("error" in parseLaneSettingsUpdate(null));
});

test("a lane camera that stays silent past the lot limit counts as offline", () => {
  const now = new Date("2026-12-11T08:00:00Z");
  const minutesAgo = (minutes) => new Date(now.getTime() - minutes * 60_000);
  assert.equal(cameraSignal({ status: "online", lastOnline: minutesAgo(3) }, 10, now).online, true);
  const silent = cameraSignal({ status: "online", lastOnline: minutesAgo(25) }, 10, now);
  assert.equal(silent.online, false);
  assert.equal(silent.status, "offline");
  assert.equal(silent.silentMinutes, 25);
  assert.equal(cameraSignal({ status: "online", lastOnline: null }, 10, now).status, "offline");
  assert.equal(cameraSignal({ status: "offline", lastOnline: minutesAgo(1) }, 10, now).online, true);
  assert.equal(cameraSignal({ status: "maintenance", lastOnline: minutesAgo(1) }, 10, now).status, "maintenance");
});

test("plates in the AlarmInfoPlate format of common parking LPR cameras are read", () => {
  const body = Buffer.from(JSON.stringify({ AlarmInfoPlate: { channel: 0, deviceName: "IVS", result: { PlateResult: { license: "51G88888", confidence: 95, colorType: 2 } } } }));
  assert.deepEqual(extractPlateEvent(body), { plateNumber: "51G88888", confidence: 95 });
  assert.equal(extractPlateEvent({ carNumber: "30A12345" })?.plateNumber, "30A12345");
});
