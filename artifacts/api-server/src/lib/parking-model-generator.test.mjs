import assert from "node:assert/strict";
import test from "node:test";
import {
  deploymentModeFor, fixedLanes, generateParkingModel, isFreeFlow, lotTypeLabel, matrixPairsToCreate, modelCodeFor, modelEnabled, modelNameFor, uniqueCode,
} from "./parking-model-generator.ts";
import { expandDeviceRequirements, lanesOf, structurePreview } from "./parking-lot-deployment-rules.ts";
import { BASE_DEVICE_TEMPLATE, LANE_MODES, LOT_TYPE_MODEL_DEFAULTS, MATRIX_LANE_MODES, OPERATION_MODELS, PARKING_LOT_TYPES } from "./platform-master-catalog.ts";

const commercial = { id: 2, code: "PLT002", name: "Commercial / Shopping Mall Parking", attributes: { modelPrefix: "COM", vehicleGroupIds: [41, 42], characteristics: "TTTM" } };
const oneOne = { id: 11, code: "LM001", name: "1 IN + 1 OUT", attributes: { entryLanes: 1, exitLanes: 1, flexibleLanes: false, layout: "Làn vào và làn ra riêng", barrier: "Có barie", codeSuffix: "1IN1OUT", matrixNo: 1 } };
const twoOne = { id: 18, code: "LM008", name: "2 IN + 1 OUT", attributes: { entryLanes: 2, exitLanes: 1, flexibleLanes: false, barrier: "Có barie" } };
const custom = { id: 16, code: "LM006", name: "Custom Lane Configuration", attributes: { entryLanes: null, exitLanes: null, flexibleLanes: true, codeSuffix: "CUSTOM", matrixNo: 11 } };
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

test("code: lot type prefix and matrix number, operation short code for a variant; name proposed; codes kept unique", () => {
  assert.equal(modelCodeFor(commercial, oneOne), "COM-01");
  assert.equal(modelCodeFor(commercial, custom), "COM-11");
  assert.equal(modelCodeFor(commercial, oneOne, anpr), "COM-01-ANPR");
  assert.equal(modelCodeFor(commercial, twoOne, anpr), "COM-ANPR-2IN1OUT", "outside the matrix: suffix from the lane counts when the lane mode has none");
  assert.equal(modelCodeFor(commercial, multi, anpr), "COM-ANPR-MULTI");
  assert.equal(modelCodeFor(commercial, multi), "COM-MULTI");
  const freeFlowOperation = { ...anpr, code: "OM-FREEFLOW", attributes: { ...anpr.attributes, shortCode: "FREEFLOW" } };
  assert.equal(modelCodeFor({ ...commercial, attributes: { modelPrefix: "PUB" } }, freeFlowLanes, freeFlowOperation), "PUB-FREEFLOW-STD", "no FREEFLOW-FREEFLOW");
  assert.equal(modelCodeFor({ ...commercial, attributes: {} }, oneOne), "PLT002-01", "lot type code when it has no prefix");
  assert.equal(modelNameFor(commercial, oneOne), "Commercial – 1 IN + 1 OUT");
  assert.equal(modelNameFor({ ...commercial, attributes: { modelLabel: "Mall" } }, custom), "Mall – Custom Lane Configuration");
  assert.equal(modelNameFor(commercial, oneOne, anpr), "Commercial – 1 IN + 1 OUT · ANPR");
  assert.equal(lotTypeLabel({ code: "X", name: "Apartment / Condominium Parking", attributes: {} }), "Apartment");
  assert.equal(uniqueCode("COM-01", ["com-01", "COM-01-2"]), "COM-01-3");
  assert.equal(generateParkingModel(input(oneOne), ["COM-01-ANPR"]).code, "COM-01-ANPR-2");
});

test("matrix model without operation method: lane structure devices, no access settings", () => {
  const baseTemplate = [row(102, true, "Mỗi làn"), row(103, true, "Mỗi làn"), row(104, true, "Mỗi làn"), row(107, false, "Mỗi làn"), row(105, true, "Mỗi bãi"), row(106, false, "Mỗi bãi")];
  const model = generateParkingModel({ lotType: commercial, laneMode: oneOne, operationModel: null, deviceCategories: categories, baseTemplate });
  assert.equal(model.code, "COM-01");
  assert.equal(model.name, "Commercial – 1 IN + 1 OUT");
  assert.equal(model.attributes.operationModelId, undefined);
  assert.equal(model.attributes.accessMethodIds.length, 0);
  assert.equal(model.attributes.barrierRequirement, "Bắt buộc mỗi làn");
  assert.deepEqual(model.attributes.deviceRequirements.map((item) => item.deviceTypeId), [102, 103, 104, 107, 105, 106]);
  assert.deepEqual(model.attributes.generatedFrom, { parkingLotTypeId: 2, laneModeId: 11, operationModelId: null });
  const flexible = generateParkingModel({ lotType: commercial, laneMode: custom, operationModel: null, deviceCategories: categories, baseTemplate });
  assert.equal(flexible.code, "COM-11");
  assert.equal(flexible.attributes.entryLanes, undefined);
});

test("matrix: pairs still missing their model; models offered only for enabled Lane Types", () => {
  const lotTypes = [{ ...commercial, attributes: { ...commercial.attributes, laneModeIds: [11, 16] } }, { id: 3, code: "PLT003", name: "Office", attributes: {} }];
  const pairs = matrixPairsToCreate(lotTypes, [oneOne, custom, twoOne], [{ attributes: { matrix: true, parkingLotTypeId: 2, laneModeId: 11 } }, { attributes: { parkingLotTypeId: 2, laneModeId: 16 } }]);
  assert.deepEqual(pairs.map((pair) => `${pair.lotType.code}:${pair.laneMode.code}`), ["PLT002:LM006"], "an existing matrix model is kept; a non-matrix model does not count; lot types without the setting get none");
  const settings = new Map([[2, { laneModeIds: [11] }], [3, {}]]);
  assert.equal(modelEnabled({ parkingLotTypeId: 2, laneModeId: 11 }, settings), true);
  assert.equal(modelEnabled({ parkingLotTypeId: 2, laneModeId: 16 }, settings), false, "Lane Type turned off");
  assert.equal(modelEnabled({ parkingLotTypeId: 3, laneModeId: 16 }, settings), true, "lot type without the setting");
  assert.equal(modelEnabled({ laneModeId: 16 }, settings), true, "model without lot type");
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
  assert.equal(attributes.matrix, undefined, "the matrix flag is set by the matrix sync only");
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

test("catalog: 20 lot types with unique prefixes in the listed order, 11 Lane Types in the matrix (220 models), 8 operation models", () => {
  assert.equal(PARKING_LOT_TYPES.length, 20);
  for (const [code] of PARKING_LOT_TYPES) assert.ok(LOT_TYPE_MODEL_DEFAULTS[code]?.prefix, `${code} has a prefix`);
  const ordered = PARKING_LOT_TYPES.map(([code]) => LOT_TYPE_MODEL_DEFAULTS[code]);
  assert.deepEqual(ordered.map((item) => item.prefix), ["RES", "APT", "OFF", "COM", "SUP", "HOS", "EDU", "IND", "PUB", "STR", "AIR", "BUS", "RAI", "HOT", "ENT", "EVT", "LOG", "POR", "GOV", "MIX"]);
  assert.deepEqual(ordered.map((item) => item.order), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.equal(MATRIX_LANE_MODES.length, 11);
  assert.deepEqual(MATRIX_LANE_MODES.map((mode) => mode.name), [
    "1 IN + 1 OUT", "2 IN + 2 OUT", "2 IN + 1 OUT", "1 IN + 2 OUT", "3 IN + 3 OUT", "3 IN + 2 OUT", "2 IN + 3 OUT", "4 IN + 4 OUT", "4 IN + 2 OUT", "2 IN + 4 OUT", "Custom Lane Configuration",
  ]);
  assert.ok(MATRIX_LANE_MODES.at(-1).flexibleLanes);
  assert.ok(LANE_MODES.filter((mode) => mode.matrixNo === null).every((mode) => mode.inactive), "lane modes outside the matrix are inactive");
  assert.equal(PARKING_LOT_TYPES.length * MATRIX_LANE_MODES.length, 220);
  const apt = { id: 1, code: "PLT015", name: "Apartment / Condominium Parking", attributes: { modelPrefix: "APT", modelLabel: "Apartment" } };
  const codes = MATRIX_LANE_MODES.map((mode, i) => modelCodeFor(apt, { id: 100 + i, code: mode.code, name: mode.name, attributes: { matrixNo: mode.matrixNo } }));
  assert.deepEqual(codes, Array.from({ length: 11 }, (_, i) => `APT-${String(i + 1).padStart(2, "0")}`));
  assert.equal(modelNameFor(apt, { id: 1, code: "LM010", name: MATRIX_LANE_MODES[4].name, attributes: {} }), "Apartment – 3 IN + 3 OUT");
  assert.ok(BASE_DEVICE_TEMPLATE.some((item) => item.deviceTypeId.ref === "device-type:DT-EDGE"), "matrix models get a Local Core");
  assert.ok(!BASE_DEVICE_TEMPLATE.some((item) => ["device-type:DT-ANPR", "device-type:DT-RFID", "device-type:DT-QR", "device-type:DT-TICKET"].includes(item.deviceTypeId.ref)), "no operation devices");
  assert.deepEqual(OPERATION_MODELS.map((model) => model.shortCode), ["MANUAL", "TICKET", "RFID", "ANPR", "HYBRID", "QR", "FREEFLOW", "MULTI"]);
  for (const model of OPERATION_MODELS) {
    assert.ok(model.deviceTemplate.some((item) => item.deviceTypeId.ref === "device-type:DT-EDGE"), `${model.code} has a Local Core`);
    assert.ok(model.entryFlow && model.exitFlow && model.exceptionFlow, `${model.code} has a workflow`);
  }
});
