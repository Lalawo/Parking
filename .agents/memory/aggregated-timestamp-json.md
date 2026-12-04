---
name: PostgreSQL timestamp serialization and cursors
description: Preserve JSON-safe timestamps and full precision in PostgreSQL keyset cursors.
---

For timestamp aggregates in Drizzle-backed API responses, explicitly normalize the aggregate to an ISO-formatted SQL text value instead of assuming the driver's aggregate decoder will return a JSON-safe `Date`. For keyset cursors, do not round-trip a PostgreSQL timestamp through JavaScript `Date`: select a full-precision timestamp string from SQL and compare against that exact timestamp, alongside the ID tie-breaker.

**Why:** A grouped PostgreSQL `MAX(timestamp)` query surfaced as an empty object in the HTTP JSON response rather than the ISO timestamp previously produced by selected `Date` values. PostgreSQL timestamps can retain microseconds that JavaScript `Date` truncates to milliseconds, which can make keyset equality/comparison omit same-time rows.

**How to apply:** Format aggregate timestamps as UTC ISO-8601 text. For cursors, preserve the database timestamp precision in the token, validate the timestamp and ID, and test rows sharing a timestamp plus an insert between pages.
