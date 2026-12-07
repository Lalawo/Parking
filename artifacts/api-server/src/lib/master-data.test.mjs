import test from "node:test";
import assert from "node:assert/strict";
import { statusAfterEdit, transitionAllowed, validateAttributes, validateCreate } from "./master-data.ts";

test("create checks module, code, name, status and attributes", () => {
  const ok = validateCreate("parking-lot-type", { code: " indoor-1 ", name: "  Bãi   trong nhà ", attributes: { indoor: true } });
  assert.deepEqual(ok, { ok: true, value: { code: "INDOOR-1", name: "Bãi trong nhà", status: "active", attributes: { indoor: true } } });
  assert.equal(validateCreate("Bad Module", { code: "A", name: "A" }).ok, false);
  assert.equal(validateCreate("site", { code: "has space", name: "A" }).ok, false);
  assert.equal(validateCreate("site", { code: "A", name: "" }).ok, false);
  assert.equal(validateCreate("site", { code: "A", name: "A", status: "published" }).ok, false);
  assert.equal(validateCreate("parking-model", { code: "M1", name: "M", status: "published" }).ok, false, "a model starts as a draft");
  assert.equal(validateCreate("parking-model", { code: "M1", name: "M" }).value.status, "draft");
});

test("attributes must be a bounded plain object", () => {
  assert.equal(validateAttributes([1]).ok, false);
  assert.equal(validateAttributes("x").ok, false);
  assert.equal(validateAttributes(JSON.parse('{"__proto__":{"admin":true}}')).ok, false);
  assert.equal(validateAttributes({ big: "x".repeat(70_000) }).ok, false);
  assert.deepEqual(validateAttributes(undefined), { ok: true, attributes: {} });
});

test("parking model review and publishing follow the workflow", () => {
  assert.ok(transitionAllowed("parking-model", "draft", "in_review"));
  assert.ok(transitionAllowed("parking-model", "in_review", "approved"));
  assert.ok(transitionAllowed("parking-model", "approved", "published"));
  assert.equal(transitionAllowed("parking-model", "draft", "published"), false);
  assert.equal(statusAfterEdit("parking-model", "published"), "draft", "editing a published model starts a new draft");
  assert.equal(statusAfterEdit("site", "inactive"), "inactive");
  assert.ok(transitionAllowed("site", "active", "inactive"));
  assert.equal(transitionAllowed("site", "active", "published"), false);
});
