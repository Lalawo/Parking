---
name: Session identifiers and migration
description: Safe identifiers and schema updates for inspectable/revocable authentication sessions.
---

Expose a random or sequence-generated public session identifier to administrators; never expose bearer tokens or their hashes. When adding a required serial identifier to an already populated `auth_sessions` table, schema push may classify it as a destructive change and offer to truncate data. Backfill it with PostgreSQL `SERIAL` before applying the rest of the schema. Apply the same safe additive step only to the dedicated `_test` database before running integration tests.

**Why:** Existing session rows must remain valid while the management API receives a safe identifier, and a test database must mirror the development schema without dropping fixtures.

**How to apply:** Before schema push, confirm the target is Development or the isolated `_test` database, check whether the column exists, and add the serial column only when absent. Do not expose token hashes as a substitute.
