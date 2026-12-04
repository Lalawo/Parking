---
name: Publish enum staging
description: How to handle Replit Publish migrations that add an enum label and use it immediately.
---

When a Publish migration adds a value to an existing PostgreSQL enum, do not also set a column default to that new value in the same publish batch. PostgreSQL rejects using a newly added enum label before the transaction commits.

**Why:** Publish may apply the schema diff in a transaction; `ALTER TYPE ... ADD VALUE` does not make the new label usable until commit.

**How to apply:** Stage the development schema with an already-production-supported default, publish the enum label, then restore the intended default in the schema source and Development and publish that change separately. Check for other same-batch uses of the new label, not only column defaults.
