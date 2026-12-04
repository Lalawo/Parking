import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const sourceDir = fileURLToPath(new URL(".", import.meta.url));
const checkerSource = readFileSync(
  join(sourceDir, "prepare-compatibility-approvals.mjs"),
  "utf8",
);
const validApproval = {
  id: "COMPAT-1",
  severity: "ERR",
  pattern: "response-property-removed.*GET /example",
  reason: "The old field is retired after client migration.",
  approvedBy: "platform-maintainer",
  approvedAt: "2026-10-21",
  expiresAt: "2999-12-31",
  approvalReference: "PR #42",
};

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function createRepo() {
  const root = mkdtempSync(join(tmpdir(), "oasdiff-approval-test-"));
  const apiDir = join(root, "lib/api-spec");
  const scriptsDir = join(apiDir, "scripts");
  const tempOutput = join(root, "runner-temp");
  mkdirSync(scriptsDir, { recursive: true });
  mkdirSync(tempOutput, { recursive: true });
  writeFileSync(
    join(scriptsDir, "prepare-compatibility-approvals.mjs"),
    checkerSource,
  );
  writeFileSync(join(apiDir, "breaking-change-approvals.json"), "[]\n");
  git(root, "init", "-b", "main");
  git(root, "config", "user.name", "Compatibility test");
  git(root, "config", "user.email", "compatibility-test@example.invalid");
  git(root, "add", ".");
  git(root, "commit", "-m", "base approvals");
  return {
    root,
    apiDir,
    tempOutput,
    script: join(scriptsDir, "prepare-compatibility-approvals.mjs"),
    base: git(root, "rev-parse", "HEAD"),
  };
}

function runChecker(repo, labels = []) {
  return spawnSync(process.execPath, [repo.script], {
    cwd: repo.root,
    encoding: "utf8",
    env: {
      ...process.env,
      GITHUB_BASE_SHA: repo.base,
      GITHUB_HEAD_SHA: git(repo.root, "rev-parse", "HEAD"),
      GITHUB_PR_LABELS: JSON.stringify(labels),
      RUNNER_TEMP: repo.tempOutput,
    },
  });
}

test("empty approvals produce valid empty ignore files", (t) => {
  const repo = createRepo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  const result = runChecker(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    readFileSync(join(repo.tempOutput, "oasdiff-err-ignore.txt"), "utf8"),
    "",
  );
  assert.equal(
    readFileSync(join(repo.tempOutput, "oasdiff-warn-ignore.txt"), "utf8"),
    "",
  );
});

test("new approval records require the maintainer label", (t) => {
  const repo = createRepo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  writeFileSync(
    join(repo.apiDir, "breaking-change-approvals.json"),
    `${JSON.stringify([validApproval], null, 2)}\n`,
  );
  git(repo.root, "add", ".");
  git(repo.root, "commit", "-m", "add approved exception");
  const result = runChecker(repo);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /api-breaking-approved/);
});

test("approved records generate severity-specific ignore patterns", (t) => {
  const repo = createRepo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  const warnApproval = {
    ...validApproval,
    id: "COMPAT-2",
    severity: "WARN",
    pattern: "request-parameter-removed.*GET /example",
  };
  writeFileSync(
    join(repo.apiDir, "breaking-change-approvals.json"),
    `${JSON.stringify([validApproval, warnApproval], null, 2)}\n`,
  );
  git(repo.root, "add", ".");
  git(repo.root, "commit", "-m", "add approved exceptions");
  const result = runChecker(repo, ["api-breaking-approved"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    readFileSync(join(repo.tempOutput, "oasdiff-err-ignore.txt"), "utf8"),
    validApproval.pattern,
  );
  assert.equal(
    readFileSync(join(repo.tempOutput, "oasdiff-warn-ignore.txt"), "utf8"),
    warnApproval.pattern,
  );
});

test("approval records require a valid expiration date", (t) => {
  const repo = createRepo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  const { expiresAt: _expiresAt, ...approvalWithoutExpiration } = validApproval;
  writeFileSync(
    join(repo.apiDir, "breaking-change-approvals.json"),
    `${JSON.stringify([approvalWithoutExpiration], null, 2)}\n`,
  );

  const result = runChecker(repo);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /COMPAT-1.*expiresAt.*YYYY-MM-DD/);
});

test("invalid expiration calendar dates are rejected", (t) => {
  const repo = createRepo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  writeFileSync(
    join(repo.apiDir, "breaking-change-approvals.json"),
    `${JSON.stringify([{ ...validApproval, expiresAt: "2026-02-30" }], null, 2)}\n`,
  );

  const result = runChecker(repo);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /COMPAT-1.*invalid "expiresAt" calendar date/);
});

test("expired approvals are rejected with the exception ID", (t) => {
  const repo = createRepo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  writeFileSync(
    join(repo.apiDir, "breaking-change-approvals.json"),
    `${JSON.stringify([{ ...validApproval, expiresAt: "2000-01-01" }], null, 2)}\n`,
  );

  const result = runChecker(repo);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /approval "COMPAT-1" expired on 2000-01-01/);
});

test("an approval remains valid through its expiration date", (t) => {
  const repo = createRepo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  const expiresToday = new Date().toISOString().slice(0, 10);
  writeFileSync(
    join(repo.apiDir, "breaking-change-approvals.json"),
    `${JSON.stringify([{ ...validApproval, expiresAt: expiresToday }], null, 2)}\n`,
  );
  git(repo.root, "add", ".");
  git(repo.root, "commit", "-m", "add approval expiring today");

  const result = runChecker(repo, ["api-breaking-approved"]);
  assert.equal(result.status, 0, result.stderr);
});
