import assert from "node:assert/strict";
import test from "node:test";
import { deploymentModeFor, fixedLanes, generateParkingModel, isFreeFlow, modelCodeFor, modelNameFor, uniqueCode } from "./parking-model-generator.ts";
import { expandDeviceRequirements, lanesOf, structurePreview } from "./parking-lot-deployment-rules.ts";
import { EXAMPLE_MODEL_PLAN, LANE_MODES, LOT_TYPE_MODEL_DEFAULTS, OPERATION_MODELS, PARKING_LOT_TYPES } from "./platform-master-catalog.ts";

const commercial = { id: 2, code: "PLT002", name: "Commercial Parking", attributes: { modelPrefix: "COM", vehicleGroupIds: [41, 42], characteristics: "TTTM" } };
const oneOne = { id: 11, code: "LM001", name: "1 Entry / 1 Exit", attributes: { entryLanes: 1, exitLanes: 1, flexibleLanes: false, layout: "Làn vào và làn ra riêng", barrier: "Có barie", codeSuffix: "1IN1OUT" } };
const twoOne = { id: 18, code: "LM008", name: "2 Entry / 1 Exit", attributes: { entryLanes: 2, exitLanes: 1, flexibleLanes: false, barrier: "Có barie" } };
const multi = { id: 14, code: "LM004", name: "Multi-Lane Entry / Exit", attributes: { entryLanes: null, exitLanes: null, flexibleLanes: true, codeSuffix: "MULTI" } };
const freeFlowLanes = { id: 17, code: "LM007", name: "Free-flow Entry / Exit", attributes: { entryLanes: 1, exitLanes: 1, flexibleLanes: true, barrier: "Không barie (free-flow)", codeSuffix: "FREEFLOW" } };
// Device types: 101 ANPR camera, 102 barrier, 103 controller, 104 loop, 105 edge, 106 gateway, 107 CCTV.
const categories = new Map([[101, "Camera"], [102, "Barrier"], [103, "Controller"], [104, "Loop sensor"], [105, "Edge computer"], [106, "Gateway"], [107, "Camera"]]);
const row = (deviceTypeId, mandatory, quantityRule, profileId = null) => ({ deviceTypeId, mandatory, quantityRule, quantity: 1, scope: quantityRule.startsWith("Mỗi làn") ? "Lane" : "Parking Lot", profileId });
const anpr = { id: 31, code: "OM-ANPR", name: "ANPR · Nhận diện biển số", attributes: {
  shortCode: "ANPR", description: "Camera đọc biển số.", suitableFor: "Bãi ô tô.", accessMethodIds: [51], accessControlMode: "Tự động hoàn toàn",
  barrierRequirement: "Bắt buộc mỗi làn", accessValidation: "Danh sách biển số", feeModel: "Theo giờ", paymentFlow: "Trả khi ra",
  entryFlow: "Đọc biển, mở barie.", exitFlow: "Đọc biển, tính phí.", exceptionFlow: "Nhập tay.", compatibilityProtocols: ["ONVIF", "TCP"],
  deviceTemplate: [row(101, true, "Mỗi làn", 201), row(102, true, "Mỗi làn"), row(103, true, "Mỗi làn"), row(104, true, "Mỗi làn"), row(107, false, "Mỗi làn"), row(105, true, "Mỗi bãi"), row(106, false, "Mỗi bãi")],
} };
const input = (laneMode, operationModel = anpr) => ({ lotType: commercial, laneMode, operationModel, deviceCategories: categories });

test("code: lot type prefix, operation short code, lane layout; name proposed; codes kept unique", () => {
  assert.equal(modelCodeFor(commercial, oneOne, anpr), "COM-ANPR-1IN1OUT");
  assert.equal(modelCodeFor(commercial, twoOne, anpr), "COM-ANPR-2IN1OUT", "suffix from the lane counts when the lane mode has none");
  assert.equal(modelCodeFor(commercial, multi, anpr), "COM-ANPR-MULTI");
  const freeFlowOperation = { ...anpr, code: "OM-FREEFLOW", attributes: { ...anpr.attributes, shortCode: "FREEFLOW" } };
  assert.equal(modelCodeFor({ ...commercial, attributes: { modelPrefix: "PUB" } }, freeFlowLanes, freeFlowOperation), "PUB-FREEFLOW-STD", "no FREEFLOW-FREEFLOW");
  assert.equal(modelCodeFor({ ...commercial, attributes: {} }, oneOne, anpr), "PLT002-ANPR-1IN1OUT", "lot type code when it has no prefix");
  assert.equal(modelNameFor(commercial, oneOne, anpr), "Commercial ANPR · 1 Entry / 1 Exit");
  assert.equal(uniqueCode("COM-ANPR-1IN1OUT", ["com-anpr-1in1out", "COM-ANPR-1IN1OUT-2"]), "COM-ANPR-1IN1OUT-3");
  assert.equal(generateParkingModel(input(oneOne), ["COM-ANPR-1IN1OUT"]).code, "COM-ANPR-1IN1OUT-2");
});

test("attributes: workflow and access from the operation model, lanes from the lane mode, groups from the lot type, devices from the template", () => {
  const { attributes } = generateParkingModel(input(oneOne));
  assert.equal(attributes.parkingLotTypeId, 2);
  assert.equal(attributes.laneModeId, 11);
  assert.equal(attributes.operationModelId, 31);
  assert.deepEqual(attributes.vehicleGroupIds, [41, 42]);
  assert.deepEqual(attributes.accessMethodIds, [51]);
  assert.equal(attributes.entryLanes, 1);
  assert.equal(attributes.exitLanes, 1);
  assert.equal(attributes.entryFlow, "Đọc biển, mở barie.");
  assert.equal(attributes.barrierRequirement, "Bắt buộc mỗi làn");
  assert.equal(attributes.deploymentMode, "SINGLE_LOCAL · Một máy tại bãi");
  assert.equal(attributes.deviceRequirements.length, 7);
  assert.deepEqual(attributes.deviceRequirements[0], { deviceTypeId: 101, mandatory: true, quantityRule: "Mỗi làn", quantity: 1, scope: "Lane", profileId: 201 });
  assert.deepEqual(attributes.generatedFrom, { parkingLotTypeId: 2, laneModeId: 11, operationModelId: 31 });
  const flexible = generateParkingModel(input(multi)).attributes;
  assert.equal(flexible.entryLanes, undefined, "flexible lane modes leave the counts to lot creation");
  assert.equal(flexible.deploymentMode, "SITE_CORE_EDGE · Máy trung tâm + máy tại làn");
  assert.equal(deploymentModeFor({ entry: 5, exit: 5 }), "HIGH_AVAILABILITY · Dự phòng (HA)");
  assert.deepEqual(fixedLanes(twoOne), { entry: 2, exit: 1 });
});

test("free-flow lanes drop barrier, loop and controller lines", () => {
  assert.equal(isFreeFlow(freeFlowLanes, anpr), true);
  const { attributes } = generateParkingModel(input(freeFlowLanes));
  assert.deepEqual(attributes.deviceRequirements.map((item) => item.deviceTypeId), [101, 107, 105, 106]);
  assert.equal(attributes.barrierRequirement, "Không dùng barie (free-flow)");
  assert.equal(attributes.accessControlMode, "Free-flow (không barie)");
});

test("preview tree: gates with lanes and their device slots, lot slots for Local Core and Device Gateway", () => {
  const { attributes } = generateParkingModel(input(twoOne));
  const types = new Map([...categories].map(([id, category]) => [id, { id, code: `DT-${id}`, name: `Type ${id}`, category }]));
  const lanes = lanesOf(0, 2, 1);
  const preview = structurePreview(expandDeviceRequirements(attributes.deviceRequirements, lanes, types, new Map(), null), lanes);
  assert.deepEqual(preview.gates.map((gate) => [gate.name, gate.lanes.map((lane) => lane.name)]), [["Cổng vào", ["Làn vào 1", "Làn vào 2"]], ["Cổng ra", ["Làn ra 1"]]]);
  assert.equal(preview.gates[0].lanes[0].slots.length, 5);
  assert.equal(preview.localCore.length, 1);
  assert.equal(preview.deviceGateway.length, 1);
  assert.equal(preview.deviceGateway[0].required, false);
  assert.deepEqual(preview.totals, { lanes: 3, slots: 17, required: 13 });
});

test("catalog: 9 lane modes incl. 2IN/1OUT and 1IN/2OUT, 8 operation models, prefixes for every lot type, example models per lot type", () => {
  assert.equal(LANE_MODES.length, 9);
  assert.deepEqual(LANE_MODES.filter((mode) => ["LM008", "LM009"].includes(mode.code)).map((mode) => [mode.entryLanes, mode.exitLanes]), [[2, 1], [1, 2]]);
  assert.deepEqual(OPERATION_MODELS.map((model) => model.shortCode), ["MANUAL", "TICKET", "RFID", "ANPR", "HYBRID", "QR", "FREEFLOW", "MULTI"]);
  for (const model of OPERATION_MODELS) {
    assert.ok(model.deviceTemplate.some((item) => item.deviceTypeId.ref === "device-type:DT-EDGE"), `${model.code} has a Local Core`);
    assert.ok(model.entryFlow && model.exitFlow && model.exceptionFlow, `${model.code} has a workflow`);
  }
  for (const [code] of PARKING_LOT_TYPES) assert.ok(LOT_TYPE_MODEL_DEFAULTS[code]?.prefix, `${code} has a prefix`);
  assert.equal(new Set(Object.values(LOT_TYPE_MODEL_DEFAULTS).map((item) => item.prefix)).size, 14);
  assert.equal(EXAMPLE_MODEL_PLAN.length, 17);
  const byType = (code) => EXAMPLE_MODEL_PLAN.filter(([type]) => type === code).map(([, operation]) => operation);
  assert.deepEqual(byType("PLT001"), ["OM-MANUAL", "OM-RFID", "OM-ANPR", "OM-HYBRID"]);
  assert.deepEqual(byType("PLT002"), ["OM-TICKET", "OM-QR", "OM-ANPR", "OM-HYBRID"]);
  assert.deepEqual(byType("PLT003"), ["OM-RFID", "OM-ANPR", "OM-HYBRID"]);
  assert.deepEqual(byType("PLT004"), ["OM-TICKET", "OM-QR", "OM-ANPR"]);
  assert.deepEqual(byType("PLT006"), ["OM-RFID", "OM-ANPR", "OM-HYBRID"]);
});
