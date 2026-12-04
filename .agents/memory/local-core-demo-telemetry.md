---
name: Local Core demo telemetry
description: Rules for distinguishing development sample installations from verified Local Core heartbeat and sync data.
---

A Local Installation marked `[DEV DEMO]` is not live until a real authenticated heartbeat or sync batch is received. Do not show its seeded timestamps, version, receipt counts, or alert states as operational telemetry. Remove the marker only after genuine contact; re-seeding must not overwrite telemetry on real installations.

**Why:** Development seeds previously assigned fabricated heartbeat and sync timestamps, which made sample installations look connected and could generate false health alerts.

**How to apply:** Preserve the marker through API serialization and stale-alert calculations. Test both the demo projection and repeat-seed behavior when changing Local Core seed or health code.
