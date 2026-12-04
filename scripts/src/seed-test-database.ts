const productionMarker = /(^|[._-])(prod(?:uction)?|live)([._-]|$)/i;

export function getSeedTestDatabaseUrl(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.NODE_ENV === "production") {
    throw new Error("Simulated-network seed tests cannot run with NODE_ENV=production.");
  }

  const configuredUrl = environment.PARKOS_SEED_TEST_DATABASE_URL?.trim();
  if (!configuredUrl) {
    throw new Error("Set PARKOS_SEED_TEST_DATABASE_URL to a disposable PostgreSQL database whose name ends in _test, _dev, or _development.");
  }

  let parsed: URL;
  try {
    parsed = new URL(configuredUrl);
  } catch {
    throw new Error("Set PARKOS_SEED_TEST_DATABASE_URL to a valid disposable PostgreSQL test/development database URL.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("PARKOS_SEED_TEST_DATABASE_URL must use PostgreSQL.");
  }

  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  if (!/(?:_test|_dev|_development)$/i.test(databaseName)) {
    throw new Error("Use a disposable/development database whose name ends in _test, _dev, or _development.");
  }

  if (productionMarker.test(parsed.hostname) || productionMarker.test(databaseName)) {
    throw new Error("Refusing a production-targeted seed-test database configuration.");
  }

  return configuredUrl;
}
