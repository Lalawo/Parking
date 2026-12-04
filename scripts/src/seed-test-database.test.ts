import assert from "node:assert/strict";
import { test } from "node:test";
import { getSeedTestDatabaseUrl } from "./seed-test-database";

test("seed tests require an explicitly named disposable/development database", () => {
  assert.throws(
    () => getSeedTestDatabaseUrl({ NODE_ENV: "development", DATABASE_URL: "postgres://db/app_prod" }),
    /Set PARKOS_SEED_TEST_DATABASE_URL/,
  );
  assert.equal(
    getSeedTestDatabaseUrl({ PARKOS_SEED_TEST_DATABASE_URL: "postgres://localhost/parkos_test", NODE_ENV: "development" }),
    "postgres://localhost/parkos_test",
  );
  assert.equal(
    getSeedTestDatabaseUrl({ PARKOS_SEED_TEST_DATABASE_URL: "postgres://localhost/parkos_dev", NODE_ENV: "development" }),
    "postgres://localhost/parkos_dev",
  );
});

test("seed tests reject production environment before connecting", () => {
  assert.throws(
    () => getSeedTestDatabaseUrl({ NODE_ENV: "production", PARKOS_SEED_TEST_DATABASE_URL: "postgres://localhost/parkos_test" }),
    /cannot run with NODE_ENV=production/,
  );
});

test("seed tests reject production-targeted database names and hosts", () => {
  for (const url of [
    "postgres://localhost/parkos_prod_test",
    "postgres://db-production.example/parkos_test",
    "postgres://localhost/parkos_live_dev",
  ]) {
    assert.throws(
      () => getSeedTestDatabaseUrl({ NODE_ENV: "development", PARKOS_SEED_TEST_DATABASE_URL: url }),
      /production-targeted/,
      url,
    );
  }
});

test("seed tests explain the required safe database name", () => {
  assert.throws(
    () => getSeedTestDatabaseUrl({ NODE_ENV: "development", PARKOS_SEED_TEST_DATABASE_URL: "postgres://localhost/parkos" }),
    /ends in _test, _dev, or _development/,
  );
});
