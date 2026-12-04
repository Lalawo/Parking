---
name: Alert live notifications
description: Cross-instance delivery design for the Super Admin alert stream.
---

Use PostgreSQL `LISTEN/NOTIFY` for alert live updates rather than polling aggregate counts per open browser connection. Database triggers on alert inserts and status changes cover writes from every route and transaction; each API process keeps one listener connection and broadcasts locally to its SSE subscribers.

**Why:** Per-connection aggregate polling repeatedly scans growing alert history and multiplies database work by the number of admins. Application-level notifications in individual routes are easy to miss when new alert producers are added and do not reach other API instances.

**How to apply:** Keep the trigger setup idempotent and serialized across API startup, use small non-sensitive notification payloads, reconnect the listener with backoff, and broadcast a refresh after reconnect so clients recover changes missed while disconnected.
