import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = fileURLToPath(new URL(".", import.meta.url));
const apiSpecDir = resolve(scriptDir, "..");
const approvalsPath = resolve(apiSpecDir, "breaking-change-approvals.json");
const approvalsRelativePath = "lib/api-spec/breaking-change-approvals.json";
const approvalLabel = "api-breaking-approved";

function fail(message) {
  console.error(`OpenAPI compatibility approvals: ${message}`);
  process.exit(1);
}

let approvals;
try {
  approvals = JSON.parse(readFileSync(approvalsPath, "utf8"));
} catch (error) {
  fail(
    `cannot read valid JSON from ${approvalsRelativePath}: ${error.message}`,
  );
}

if (!Array.isArray(approvals)) {
  fail("the approval file must contain a JSON array.");
}

const ids = new Set();
const today = new Date().toISOString().slice(0, 10);
for (const approval of approvals) {
  if (!approval || typeof approval !== "object" || Array.isArray(approval)) {
    fail("each approval must be a JSON object.");
  }
  const requiredStrings = [
    "id",
    "pattern",
    "reason",
    "approvedBy",
    "approvedAt",
    "approvalReference",
  ];
  for (const field of requiredStrings) {
    if (typeof approval[field] !== "string" || !approval[field].trim()) {
      fail(`approval entries require a non-empty "${field}".`);
    }
  }
  if (ids.has(approval.id)) fail(`duplicate approval id "${approval.id}".`);
  ids.add(approval.id);
  if (!["ERR", "WARN"].includes(approval.severity)) {
    fail(`approval "${approval.id}" must set severity to ERR or WARN.`);
  }
  if (
    typeof approval.expiresAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(approval.expiresAt)
  ) {
    fail(
      `approval "${approval.id}" requires an "expiresAt" date in YYYY-MM-DD format.`,
    );
  }
  const expirationDate = new Date(`${approval.expiresAt}T00:00:00.000Z`);
  if (
    Number.isNaN(expirationDate.getTime()) ||
    expirationDate.toISOString().slice(0, 10) !== approval.expiresAt
  ) {
    fail(
      `approval "${approval.id}" has an invalid "expiresAt" calendar date.`,
    );
  }
  if (approval.expiresAt < today) {
    fail(
      `approval "${approval.id}" expired on ${approval.expiresAt}; renew or remove the exception.`,
    );
  }
  try {
    new RegExp(approval.pattern);
  } catch {
    fail(`approval "${approval.id}" has an invalid regular expression.`);
  }
}

const baseSha = process.env.GITHUB_BASE_SHA;
if (baseSha) {
  const headSha = process.env.GITHUB_HEAD_SHA || "HEAD";
  const diff = spawnSync(
    "git",
    ["diff", "--quiet", baseSha, headSha, "--", approvalsRelativePath],
    { encoding: "utf8" },
  );
  if (diff.status === 1) {
    let labels = [];
    try {
      labels = JSON.parse(process.env.GITHUB_PR_LABELS || "[]");
    } catch {
      fail("GITHUB_PR_LABELS must be a JSON array.");
    }
    if (!Array.isArray(labels) || !labels.includes(approvalLabel)) {
      fail(
        `the approval file changed; an authorized maintainer must add the "${approvalLabel}" PR label.`,
      );
    }
  } else if (diff.status !== 0) {
    fail(
      `could not compare the approval file with target commit ${baseSha}: ${diff.stderr || diff.error}`,
    );
  }
}

const outputDir = process.env.RUNNER_TEMP || tmpdir();
const errIgnorePath = join(outputDir, "oasdiff-err-ignore.txt");
const warnIgnorePath = join(outputDir, "oasdiff-warn-ignore.txt");
const patternsFor = (severity) =>
  approvals
    .filter((approval) => approval.severity === severity)
    .map((approval) => approval.pattern)
    .join("\n");

writeFileSync(errIgnorePath, patternsFor("ERR"));
writeFileSync(warnIgnorePath, patternsFor("WARN"));
console.log(
  `Validated ${approvals.length} approved compatibility exception(s).`,
);
