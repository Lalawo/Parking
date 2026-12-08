import assert from "node:assert/strict";
import test from "node:test";
import {
  barrierOpenMethod, laneRoleOf, stockFitsLine, stockInstallKind,
  carryAssignments, expandDeviceRequirements, inventorySourceFor, laneCountsFor, laneName, lanesOf, parkingModeFor,
} from "./parking-lot-deployment-rules.ts";
import {
  LANE_MODES, LEGACY_VEHICLE_CATEGORIES, PARKING_LOT_TYPES, SAMPLE_PARKING_MODELS, VEHICLE_GROUPS, VEHICLE_TYPES, standardMasterRecords, toVehicleGroups,
} from "./platform-master-catalog.ts";

test("standard catalogs: 20 parking lot types, 24 vehicle types, 15 lane modes, unique codes, references point backwards", () => {
  assert.equal(PARKING_LOT_TYPES.length, 20);
  assert.deepEqual(PARKING_LOT_TYPES.map(([code]) => code).sort(), [...Array.from({ length: 13 }, (_, i) => `PLT${String(i + 1).padStart(3, "0")}`), "PLT015", "PLT016", "PLT017", "PLT018", "PLT019", "PLT020", "PLT021"]);
  assert.equal(VEHICLE_TYPES.length, 24);
  assert.equal(VEHICLE_TYPES.at(-1)[1], "Special Equipment Vehicle");
  assert.equal(LANE_MODES.length, 15);
  assert.equal(LANE_MODES.find((mode) => mode.code === "LM007").barrier, "Không barie (free-flow)");
  const records = standardMasterRecords();
  const seen = new Set();
  const refs = (value) => value && typeof value === "object"
    ? ("ref" in value && Object.keys(value).length === 1 ? [value.ref] : Object.values(value).flatMap(refs)) : [];
  for (const record of records) {
    const key = `${record.module}:${record.code}`;
    assert.ok(!seen.has(key), `${key} is unique`);
    for (const target of refs(record.attributes)) assert.ok(seen.has(target), `${key} refers to ${target}, seeded before it`);
    seen.add(key);
  }
  assert.equal(SAMPLE_PARKING_MODELS[0].name, "Smart Parking ANPR");
});

test("vehicles are grouped by wheels: 2W, 4W, 6W, 10W; every type and every former category maps to one", () => {
  assert.deepEqual(VEHICLE_GROUPS.map((group) => group.code), ["VC-2W", "VC-4W", "VC-6W", "VC-10W"]);
  assert.deepEqual(VEHICLE_GROUPS.map((group) => group.wheels), [2, 4, 6, 10]);
  assert.equal(VEHICLE_GROUPS.find((group) => group.code === "VC-2W").capacityClass, "Xe máy");
  const codes = new Set(VEHICLE_GROUPS.map((group) => group.code));
  for (const [code, , , group] of VEHICLE_TYPES) assert.ok(codes.has(group), `${code} is in a wheel group`);
  for (const target of Object.values(LEGACY_VEHICLE_CATEGORIES)) assert.ok(codes.has(target));
  assert.equal(VEHICLE_TYPES.find(([code]) => code === "VT003")[3], "VC-2W");
  assert.equal(VEHICLE_TYPES.find(([code]) => code === "VT020")[3], "VC-10W");
  const smart = SAMPLE_PARKING_MODELS[0].attributes;
  assert.equal(smart.vehicleTypeIds, undefined, "the sample model picks groups, not types");
  assert.deepEqual(smart.vehicleGroupIds, [{ ref: "vehicle-category:VC-2W" }, { ref: "vehicle-category:VC-4W" }]);
});

test("a record that picked vehicle types moves to their groups; capacity rows add up by group", () => {
  const groupOfType = new Map([[11, 2], [12, 2], [21, 4]]);
  assert.deepEqual(toVehicleGroups({ vehicleTypeIds: [11, 12, 21], capacityByVehicle: [{ vehicleTypeId: 11, slots: 50 }, { vehicleTypeId: 12, slots: 30 }, { vehicleTypeId: 21, slots: 120 }], capacity: 200 }, groupOfType),
    { vehicleGroupIds: [2, 4], capacityByVehicle: [{ vehicleGroupId: 2, slots: 80 }, { vehicleGroupId: 4, slots: 120 }], capacity: 200 });
  assert.deepEqual(toVehicleGroups({ vehicleGroupIds: [4], vehicleTypeIds: [11] }, groupOfType), { vehicleGroupIds: [4, 2] });
  assert.equal(toVehicleGroups({ vehicleGroupIds: [2], capacityByVehicle: [{ vehicleGroupId: 2, slots: 10 }] }, groupOfType), null, "already moved");
});

test("lane counts: fixed by the model, else by the Lane Mode, flexible modes take the requested count", () => {
  assert.deepEqual(laneCountsFor({ entryLanes: 2, exitLanes: 2 }, { flexibleLanes: true }, { entry: 5, exit: 5 }, null), { entry: 2, exit: 2, flexible: false });
  assert.deepEqual(laneCountsFor({}, { entryLanes: 1, exitLanes: 1, flexibleLanes: false }, { entry: 3 }, null), { entry: 1, exit: 1, flexible: false });
  assert.deepEqual(laneCountsFor({}, { entryLanes: null, exitLanes: null, flexibleLanes: true }, { entry: "3", exit: 2 }, null), { entry: 3, exit: 2, flexible: true });
  assert.deepEqual(laneCountsFor({}, { flexibleLanes: true }, {}, { entry: 4, exit: 3 }), { entry: 4, exit: 3, flexible: true });
  assert.deepEqual(laneCountsFor({}, null, { entry: 99, exit: 1 }, null), { entry: 16, exit: 1, flexible: true });
});

test("parking mode of a lot built from a model", () => {
  assert.equal(parkingModeFor("MODE_3", 3, 3), "MODE_3");
  assert.equal(parkingModeFor("SMART-ANPR", 1, 1), "MODE_1");
  assert.equal(parkingModeFor("SMART-ANPR", 2, 1), "CUSTOM");
  assert.equal(parkingModeFor("BIG", 6, 6), "CUSTOM");
  assert.equal(parkingModeFor("CUSTOM", 2, 2), "CUSTOM");
});

test("device requirements expand per lane, per direction and per lot; unknown types are skipped", () => {
  const types = new Map([[1, { id: 1, code: "DT-ANPR", name: "Camera ANPR", category: "Camera" }], [2, { id: 2, code: "DT-EDGE", name: "Edge", category: "Edge computer" }], [3, { id: 3, code: "DT-LED", name: "LED", category: "Display / LED" }]]);
  const profiles = new Map([[9, { id: 9, code: "DP", name: "ONVIF" }]]);
  const lanes = lanesOf(7, 2, 1);
  assert.deepEqual(lanes.map((lane) => lane.laneKey), ["7:entry:1", "7:entry:2", "7:exit:1"]);
  assert.equal(laneName("7:exit:1"), "Làn ra 1");
  const lines = expandDeviceRequirements([
    { deviceTypeId: 1, mandatory: true, quantityRule: "Mỗi làn", quantity: 1, scope: "Lane", profileId: 9 },
    { deviceTypeId: 2, mandatory: true, quantityRule: "Mỗi bãi", quantity: 1, scope: "Parking Lot" },
    { deviceTypeId: 3, mandatory: false, quantityRule: "Mỗi làn ra", quantity: 2, scope: "Lane" },
    { deviceTypeId: 404, quantityRule: "Mỗi làn", quantity: 1 },
  ], lanes, types, profiles, "ONVIF");
  assert.equal(lines.length, 3 + 1 + 2);
  assert.deepEqual(lines.map((line) => line.lineNo), [1, 2, 3, 4, 5, 6]);
  assert.equal(lines[0].profileName, "ONVIF");
  assert.equal(lines[3].scope, "lot");
  assert.equal(lines[3].laneKey, null);
  assert.ok(lines.slice(4).every((line) => line.laneKey === "7:exit:1" && line.required === false));
});

test("re-generating keeps assigned devices on the same type and lane", () => {
  const line = (lineNo, typeId, laneKey) => ({ lineNo, deviceTypeRecordId: typeId, deviceTypeName: "x", laneKey });
  const kept = carryAssignments([line(1, 1, "1:entry:1"), line(2, 1, "1:entry:2"), line(3, 2, null)], [
    { deviceTypeRecordId: 1, deviceTypeName: "x", laneKey: "1:entry:2", assignedDeviceId: 50, assignedGatewayId: null, assignedBy: 1, assignedAt: null },
    { deviceTypeRecordId: 2, deviceTypeName: "x", laneKey: null, assignedDeviceId: null, assignedGatewayId: 8, assignedBy: 1, assignedAt: null },
    { deviceTypeRecordId: 1, deviceTypeName: "x", laneKey: "1:exit:3", assignedDeviceId: 51, assignedGatewayId: null, assignedBy: 1, assignedAt: null },
  ]);
  assert.deepEqual(kept.map((row) => [row.assignedDeviceId, row.assignedGatewayId]), [[null, null], [50, null], [null, 8]]);
});

test("inventory source per device category", () => {
  assert.deepEqual(inventorySourceFor("Camera"), { deviceTypes: ["lpr_camera"], gateways: false });
  assert.deepEqual(inventorySourceFor("Edge computer"), { deviceTypes: [], gateways: true });
  assert.equal(inventorySourceFor("Controller").gateways, true);
});

test("device stock: what an item becomes, which lines it fits, how it is wired to the lane", () => {
  assert.deepEqual(stockInstallKind("DT-ANPR", "Camera"), { kind: "device", type: "lpr_camera" });
  assert.deepEqual(stockInstallKind("DT-BARRIER", "Barrier"), { kind: "device", type: "barrier" });
  assert.deepEqual(stockInstallKind("DT-EDGE", "Edge computer"), { kind: "gateway" });
  assert.deepEqual(stockInstallKind("DT-TICKET", "QR / barcode scanner"), { kind: "device", type: "ticket_machine" });
  assert.deepEqual(stockInstallKind("DT-CONTROLLER", "Controller"), { kind: "device", type: "sensor" });
  assert.ok(stockFitsLine({ deviceTypeRecordId: 5, deviceTypeCode: "DT-ANPR" }, { deviceTypeRecordId: 5, deviceTypeCode: "DT-ANPR" }));
  assert.equal(stockFitsLine({ deviceTypeRecordId: 6, deviceTypeCode: "DT-CCTV" }, { deviceTypeRecordId: 5, deviceTypeCode: "DT-ANPR" }), false);
  assert.ok(stockFitsLine({ deviceTypeRecordId: null, deviceTypeCode: "DT-ANPR" }, { deviceTypeRecordId: 5, deviceTypeCode: "DT-ANPR" }));
  assert.equal(laneRoleOf("DT-ANPR", "Camera"), "anpr");
  assert.equal(laneRoleOf("DT-CCTV", "Camera"), "overview");
  assert.equal(laneRoleOf("DT-BARRIER", "Barrier"), "barrier");
  assert.equal(laneRoleOf("DT-LED", "Display / LED"), null);
  assert.deepEqual(barrierOpenMethod({ controllerAddress: "10.0.0.21", hasPlateCamera: true }), { connectionType: "network_controller", ipAddress: "10.0.0.21" });
  assert.deepEqual(barrierOpenMethod({ controllerAddress: null, hasPlateCamera: true }), { connectionType: "camera_relay", ipAddress: null });
  assert.deepEqual(barrierOpenMethod({ controllerAddress: null, hasPlateCamera: false }), { connectionType: "manual", ipAddress: null });
});
