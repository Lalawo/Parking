---
name: API test fixture normalization
description: Keep integration assertions and cleanup aligned with identifiers normalized by API endpoints.
---

Integration tests should assert and clean up using the canonical value persisted by the API, not the raw input. For example, if a route uppercases vehicle plates, fixtures, expected responses, and cleanup filters must use that uppercase value.

Persistent Local Core integration fixtures must also use run-unique event IDs and vehicle plates; cleaning the PostgreSQL test database does not remove its local event store.

When a test table gains restrictive foreign keys, remove its fixture rows before deleting parent tickets, users, or parking lots in both the test database preparation script and per-test cleanup. Prior test runs can leave these rows in the shared test database and block setup before tests start.

**Why:** A test can pass its write path but leave orphan fixture rows when assertions or cleanup use the unnormalized request value. Persistent local records can also make a later run conflict with an otherwise unique event; any surviving restrictive child row can block test setup before the suite begins.

**How to apply:** When adding HTTP integration tests, check route normalization before writing assertions and teardown filters, keep fixture identifiers short enough to satisfy contract validation, randomize identifiers used by persistent Local Core flows, and delete test-owned child records before their parent tickets, users, and lots in preparation and teardown.
