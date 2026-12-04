---
name: Permission-history page stability
description: Preserve history page boundaries when live audit events arrive at the newest end.
---

Anchor history page starts to stable event keys, not only numeric offsets. When new events arrive at the head, keep later page anchors unchanged; let the first page expand as needed so navigation remains contiguous without duplicates or omissions. Reset anchors when the account or applied filters change.

**Why:** Prepending an audit event shifts every numeric page boundary, which can move records between pages while an administrator is reviewing an older page.

**How to apply:** Preserve event-key anchors during refresh and cursor-page merges. Keep the page range and loaded-item count based on the actual rows shown; do not rebuild all anchors from fixed offsets after a live refresh.
