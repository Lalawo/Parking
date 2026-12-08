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

test("a location link must be an https Google Maps link", () => {
  assert.ok(validateAttributes({ googleMapsUrl: "https://maps.app.goo.gl/AbC123" }).ok);
  assert.ok(validateAttributes({ googleMapsUrl: "https://www.google.com/maps/place/@21.0245,105.8412,17z" }).ok);
  assert.ok(validateAttributes({ googleMapsUrl: "" }).ok);
  assert.equal(validateAttributes({ googleMapsUrl: "javascript:alert(1)" }).ok, false);
  assert.equal(validateAttributes({ googleMapsUrl: "http://maps.app.goo.gl/x" }).ok, false);
  assert.equal(validateAttributes({ googleMapsUrl: "https://evil.example/maps.app.goo.gl/" }).ok, false);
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

test("cases are opened, worked and closed in order", () => {
  assert.equal(validateCreate("violation", { code: "V1", name: "Đỗ sai vị trí" }).value.status, "open");
  assert.equal(validateCreate("violation", { code: "V1", name: "Đỗ sai vị trí", status: "closed" }).ok, false, "a case starts open");
  assert.ok(transitionAllowed("violation", "open", "in_progress"));
  assert.ok(transitionAllowed("reconciliation", "in_progress", "resolved"));
  assert.ok(transitionAllowed("partner-settlement", "resolved", "closed"));
  assert.ok(transitionAllowed("violation", "closed", "open"), "a closed case can be reopened");
  assert.equal(transitionAllowed("violation", "open", "closed"), false, "a case is resolved before it closes");
  assert.equal(transitionAllowed("violation", "open", "active"), false);
  assert.equal(statusAfterEdit("violation", "in_progress"), "in_progress", "editing a case keeps its status");
});
