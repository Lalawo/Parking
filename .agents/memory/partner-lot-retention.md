---
name: Partner and lot retention
description: Project policy for deleting or retaining partner and parking-lot records.
---

Partner and parking-lot records must not be hard-deleted while operational, financial, account, or equipment records refer to them. Use `RESTRICT` foreign keys as the database boundary; retain records by changing their existing status when deletion is blocked.

**Why:** Deleting a partner or site must not erase or orphan financial and operational history, and dependent equipment/account records still need a valid scope.

**How to apply:** Preserve restrictive delete behavior for new references. Add a deliberate reassignment/archive flow before allowing deletion of a referenced record; do not use cascading deletes for history-bearing records.

Cleanup confirmation must recalculate the preview and perform the resulting delete or status change in one transaction while locking the target and, for partners, their parking lots. This makes new FK-backed links either visible to the fresh token check or unable to race through a destructive delete.

**Why:** Preview counts can become stale between review and confirmation; locking the affected rows makes that change visible or prevents it from racing the operation.

**How to apply:** Recheck counts under row locks when confirming cleanup; return fresh counts when a stale preview is rejected.

Transfer audit events should store the actor, source and destination IDs/names, and moved-record counts in the same transaction as reassignment. Keep the details free of credentials and personal record contents.

**Why:** A source lot may later be archived or removed, but administrators still need a reliable account of where its linked accounts, staff, and equipment went.

**How to apply:** Write the audit entry before committing a transfer, and snapshot the lot names and resource counts so the journal remains understandable after status changes.
