import assert from "node:assert/strict";
import test from "node:test";
import { compareLocalCoreVersions, requiresLocalCoreUpgrade } from "./version.ts";

test("compares numeric version components instead of lexicographic text", () => {
  assert.equal(compareLocalCoreVersions("1.10.0", "1.9.9"), 1);
  assert.equal(compareLocalCoreVersions("v1.2", "1.2.0"), 0);
  assert.equal(compareLocalCoreVersions("1.2.3", "1.2.4"), -1);
});

test("compares prerelease versions before the corresponding stable release", () => {
  assert.equal(compareLocalCoreVersions("2.0.0-rc.2", "2.0.0-rc.10"), -1);
  assert.equal(compareLocalCoreVersions("2.0.0-rc.10", "2.0.0"), -1);
  assert.equal(compareLocalCoreVersions("2.0.0", "2.0.0-rc.10"), 1);
});

test("flags only known installed versions below a configured minimum", () => {
  assert.equal(requiresLocalCoreUpgrade("1.4.0", "1.5.0"), true);
  assert.equal(requiresLocalCoreUpgrade("1.5.0", "1.5.0"), false);
  assert.equal(requiresLocalCoreUpgrade("1.6.0", "1.5.0"), false);
  assert.equal(requiresLocalCoreUpgrade(null, "1.5.0"), false);
  assert.equal(requiresLocalCoreUpgrade("unknown", "1.5.0"), false);
});
