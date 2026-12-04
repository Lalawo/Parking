export function getApiAccessTestDatabaseUrl() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("HTTP access tests cannot run in production.");
  }
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required to derive the dedicated HTTP access test database.");
  }

  const testDatabaseName = process.env.API_TEST_DATABASE_NAME;
  if (!testDatabaseName || !/^[a-z0-9_]+_test$/.test(testDatabaseName) || /prod/i.test(testDatabaseName)) {
    throw new Error("Set API_TEST_DATABASE_NAME to a dedicated database name ending in _test.");
  }

  const url = new URL(process.env.DATABASE_URL);
  const currentDatabaseName = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (!currentDatabaseName || currentDatabaseName === testDatabaseName || /prod/i.test(currentDatabaseName)) {
    throw new Error("Refusing to use the configured development/production database for HTTP access tests.");
  }
  url.pathname = `/${encodeURIComponent(testDatabaseName)}`;
  return url.toString();
}
