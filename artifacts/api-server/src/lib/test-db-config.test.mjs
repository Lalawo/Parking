import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

const prepareScript = new URL("./prepare-api-access-test-db.mjs", import.meta.url);
function runPrepare({ testDatabaseName, adminDatabaseName }) {
  const env = {
    ...process.env,
    NODE_ENV: "test",
    DATABASE_URL: `postgres://test:test@127.0.0.1:1/${adminDatabaseName ?? "parking_admin"}`,
  };

  if (testDatabaseName === undefined) {
    delete env.API_TEST_DATABASE_NAME;
  } else {
    env.API_TEST_DATABASE_NAME = testDatabaseName;
  }

  return spawnSync(process.execPath, [prepareScript.pathname], {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
    timeout: 5000,
  });
}

const invalidConfigurations = [
  {
    name: "rejects a missing API_TEST_DATABASE_NAME before contacting PostgreSQL",
    testDatabaseName: undefined,
    expectedMessage: "Set API_TEST_DATABASE_NAME to a dedicated database name ending in _test.",
  },
  {
    name: "rejects a production-like test database name before contacting PostgreSQL",
    testDatabaseName: "prod_test",
    expectedMessage: "Set API_TEST_DATABASE_NAME to a dedicated database name ending in _test.",
  },
  {
    name: "rejects a test database matching DATABASE_URL before contacting PostgreSQL",
    testDatabaseName: "parking_admin",
    expectedMessage: "Set API_TEST_DATABASE_NAME to a dedicated database name ending in _test.",
  },
  {
    name: "rejects using the configured admin database even if it ends in _test",
    testDatabaseName: "parking_admin_test",
    adminDatabaseName: "parking_admin_test",
    expectedMessage: "Refusing to use the configured development/production database for HTTP access tests.",
  },
];

for (const scenario of invalidConfigurations) {
  test(scenario.name, () => {
    const result = runPrepare({
      testDatabaseName: scenario.testDatabaseName,
      adminDatabaseName: scenario.adminDatabaseName,
    });
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;

    assert.equal(result.error, undefined, result.error?.message);
    assert.notEqual(result.status, 0, output);
    assert.match(output, new RegExp(scenario.expectedMessage.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.doesNotMatch(output, /ECONNREFUSED|connect ECONN|Connection terminated/i);
  });
}
