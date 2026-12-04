---
name: Permission-history filter races
description: UI behavior to preserve when a history request is still pending and the user changes filters.
---

Keep permission-history filters usable while a request is pending. When filters change, reset the visible history and let the newest request own the result; late responses from prior filters must not merge into it.

**Why:** Hiding filters during loading prevents a user from correcting or replacing a slow query, while accepting late results can show records that do not match the selected filter.

**How to apply:** Preserve this interaction and the request-generation guard when changing permission-history loading or refresh behavior.
