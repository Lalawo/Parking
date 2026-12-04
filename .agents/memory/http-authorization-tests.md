---
name: HTTP authorization tests
description: How API integration tests authenticate real requests and isolate development fixtures.
---

Use HTTP tests against a locally spawned API process, create isolated test users/partners/sites directly with `pg`, log in through the real login endpoint, and clean up fixtures in test teardown. The test command must target a separate PostgreSQL database whose name ends in `_test`, never the app's configured database.

**Why:** Node's native TypeScript stripping cannot resolve the DB package's extensionless schema-directory import (`./schema`), so importing `@workspace/db` from a `.mjs` test fails at runtime. Direct `pg` queries avoid bypassing the HTTP authentication and authorization stack. A child API process gives each test run a fresh in-memory login rate limiter. A separate database prevents test fixtures from contaminating development or production data.

**How to apply:** For new API access-control integration tests, keep credentials ephemeral, target only localhost, require a dedicated `_test` database, start/stop a child API process with that database URL, and verify audit rows after denied requests. When an `.mjs` test imports local TypeScript utilities under native type stripping, include the `.ts` extension on relative imports.

Do not use `--test-name-pattern` to isolate one nested case in the HTTP integration suite. Matching the parent test runs its nested cases as a group, while filtering out the parent can leave the module-started API child process running because cleanup is registered in the parent's teardown.

**Why:** The HTTP test module starts its API child before the test tree is evaluated. Node's parent/child name filtering does not isolate a nested case while preserving the required parent lifecycle.

**How to apply:** Run the integration suite with its dedicated test-database preparation, or move a case needing independent execution into a separate top-level test/module with its own child-process lifecycle.
