import assert from "node:assert/strict";
import test from "node:test";
import { buildOrganizationBackfillPlan } from "./organization-backfill-plan";

test("plans a link to an organization that already exists by code", () => {
  const plan = buildOrganizationBackfillPlan(
    [{ id: 12, partnerCode: "PARTNER-12", companyName: "Partner Twelve", organizationId: null }],
    [{ id: 7, organizationCode: "PARTNER-12" }],
  );

  assert.deepEqual(plan, [{
    partnerId: 12,
    partnerName: "Partner Twelve",
    organizationCode: "PARTNER-12",
    organizationId: 7,
    action: "link_existing",
    status: "ready",
  }]);
});

test("plans organization creation for an unlinked partner without an organization match", () => {
  const plan = buildOrganizationBackfillPlan(
    [{ id: 12, partnerCode: null, companyName: "Partner Twelve", organizationId: null }],
    [],
  );

  assert.deepEqual(plan, [{
    partnerId: 12,
    partnerName: "Partner Twelve",
    organizationCode: "PARTNER-12",
    organizationId: null,
    action: "create_and_link",
    status: "ready",
  }]);
});

test("marks duplicate partner codes as conflicts instead of mapping both to one organization", () => {
  const plan = buildOrganizationBackfillPlan(
    [
      { id: 12, partnerCode: "SHARED", companyName: "Partner Twelve", organizationId: null },
      { id: 13, partnerCode: "SHARED", companyName: "Partner Thirteen", organizationId: null },
    ],
    [{ id: 7, organizationCode: "SHARED" }],
  );

  assert.equal(plan.length, 2);
  assert.ok(plan.every((entry) => entry.status === "conflict"));
  assert.ok(plan.every((entry) => entry.reason === "Mã đối tác bị trùng giữa nhiều hồ sơ."));
});

test("marks a code match that conflicts with an existing partner link", () => {
  const plan = buildOrganizationBackfillPlan(
    [
      { id: 12, partnerCode: "PARTNER-12", companyName: "Partner Twelve", organizationId: null },
      { id: 13, partnerCode: "OTHER", companyName: "Partner Thirteen", organizationId: 7 },
    ],
    [
      { id: 7, organizationCode: "PARTNER-12" },
      { id: 8, organizationCode: "OTHER" },
    ],
  );

  assert.equal(plan[0].status, "conflict");
  assert.match(plan[0].reason ?? "", /đã được liên kết với đối tác #13/i);
  assert.equal(plan[1].status, "conflict");
});
