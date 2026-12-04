import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const scriptsDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tsx = resolve(scriptsDirectory, "node_modules/tsx/dist/cli.mjs");
const seedEntryPoints = [
  ["parking sample seed", resolve(scriptsDirectory, "src/seed-parking.ts")],
  ["scripts enterprise sample seed", resolve(scriptsDirectory, "src/seed-enterprise.ts")],
  ["simulated-network sample seed", resolve(scriptsDirectory, "src/seed-simulated-network.ts")],
  ["API-server enterprise sample seed", resolve(scriptsDirectory, "../artifacts/api-server/src/seed-enterprise.ts")],
] as const;
const organizationBackfillEntryPoint = resolve(scriptsDirectory, "src/backfill-organizations.ts");

for (const [name, entryPoint] of seedEntryPoints) {
  test(`${name} refuses production before database setup`, () => {
    const result = spawnSync(process.execPath, [tsx, entryPoint], {
      encoding: "utf8",
      timeout: 10_000,
      env: { ...process.env, NODE_ENV: "production", DATABASE_URL: "" },
    });

    assert.equal(result.error, undefined, result.error?.message);
    assert.notEqual(result.status, 0, `${name} unexpectedly exited successfully`);
    assert.match(
      result.stderr,
      /Development\/sample seed commands require NODE_ENV=development/,
    );
  });
}

test("organization backfill refuses production before database setup", () => {
  const result = spawnSync(process.execPath, [tsx, organizationBackfillEntryPoint], {
    encoding: "utf8",
    timeout: 10_000,
    env: { ...process.env, NODE_ENV: "production", DATABASE_URL: "" },
  });

  assert.equal(result.error, undefined, result.error?.message);
  assert.notEqual(result.status, 0, "organization backfill unexpectedly exited successfully");
  assert.match(result.stderr, /Organization backfill requires NODE_ENV=development/);
});
