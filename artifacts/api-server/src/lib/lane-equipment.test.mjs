import test from "node:test";
import assert from "node:assert/strict";
import { cameraPushKey, cameraPushKeyMatches, extractPlateEvent, maskCameraUrl, parseCameraAddress } from "./lane-equipment.ts";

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
