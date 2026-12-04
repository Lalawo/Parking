import assert from "node:assert/strict";
import test from "node:test";
import { DEVICE_ADAPTER_TARGETS, LOT_CONFIGURATION_TEMPLATES } from "../src/pages/super-admin/lot-configuration-templates-data.ts";

test("each deployment template sizes cameras from configured lanes, not connector type", () => {
  assert.equal(LOT_CONFIGURATION_TEMPLATES.length, 4);
  for (const [index, template] of LOT_CONFIGURATION_TEMPLATES.entries()) {
    const expectedLanesPerDirection = index + 1;
    assert.equal(template.entryLanes, expectedLanesPerDirection);
    assert.equal(template.exitLanes, expectedLanesPerDirection);
    assert.equal(template.entryLanes + template.exitLanes, expectedLanesPerDirection * 2);
    assert.ok(template.softwarePlacement.length > 40);
  }
});

test("multi-vendor adapter targets cover cameras, ANPR, access devices, barrier, and output devices", () => {
  const categories = DEVICE_ADAPTER_TARGETS.map((adapter) => adapter.category);
  assert.deepEqual(categories, [
    "Camera giám sát",
    "Sự kiện ANPR",
    "Barrier & bộ điều khiển",
    "RFID, QR & cảm biến",
    "Bảng LED & máy in",
  ]);
  assert.ok(DEVICE_ADAPTER_TARGETS.every((adapter) => adapter.standards.length > 0 && adapter.note.length > 20));
  assert.match(DEVICE_ADAPTER_TARGETS[0].standards.join(" "), /ONVIF.*RTSP/);
  assert.match(DEVICE_ADAPTER_TARGETS[1].note, /Cần adapter đúng hãng/);
  assert.match(DEVICE_ADAPTER_TARGETS[0].note, /không mặc định có kết quả ANPR/);
});
