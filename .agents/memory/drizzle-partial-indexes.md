---
name: Drizzle partial unique index changes
description: PostgreSQL may retain a partial unique index predicate when Drizzle schema push sees an existing index with the same name.
---

When changing a partial unique index predicate, give the revised index a new name so schema push drops the stale index and creates the new definition. For interval-based exclusivity, a unique index cannot express arbitrary overlaps; serialize writes on the owning row and check for interval overlap inside that transaction.

**Why:** The existing primary-manager index was still unique per lot regardless of end date, although the Drizzle schema intended uniqueness only for open-ended assignments. That stale predicate blocked adjacent scheduled intervals.

**How to apply:** After changing a partial-index predicate, verify the actual PostgreSQL `pg_indexes.indexdef` in development and a fresh integration-test database; do not assume a successful schema push replaced a same-named index.
