import assert from "node:assert/strict";
import test from "node:test";
import { BUILT_IN_PARKING_MODELS, PARKING_MODEL_CODES, lanesFitModel } from "./parking-model-rules.ts";

test("built-in parking models: MODE_1..MODE_4 have n lanes each way, CUSTOM leaves lanes open", () => {
  assert.deepEqual(PARKING_MODEL_CODES, ["MODE_1", "MODE_2", "MODE_3", "MODE_4", "CUSTOM"]);
  for (const [index, model] of BUILT_IN_PARKING_MODELS.slice(0, 4).entries()) {
    assert.equal(model.entryLaneCount, index + 1);
    assert.equal(model.exitLaneCount, index + 1);
    assert.ok(model.softwarePlacement.length > 40, `${model.value} explains where the software runs`);
  }
  const custom = BUILT_IN_PARKING_MODELS.at(-1);
  assert.equal(custom.entryLaneCount, null);
  assert.equal(custom.exitLaneCount, null);
});

test("lane counts must fit the parking model", () => {
  assert.equal(lanesFitModel("MODE_2", 2, 2), true);
  assert.equal(lanesFitModel("MODE_2", 2, 3), false);
  assert.equal(lanesFitModel("MODE_4", 4, 4), true);
  assert.equal(lanesFitModel("CUSTOM", 1, 16), true);
  assert.equal(lanesFitModel("CUSTOM", 0, 2), false);
  assert.equal(lanesFitModel("CUSTOM", 2, 17), false);
  assert.equal(lanesFitModel("MODE_9", 1, 1), false);
});
