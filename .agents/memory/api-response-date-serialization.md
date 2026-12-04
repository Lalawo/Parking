---
name: API response date serialization
description: The authorization middleware projects response objects and must preserve JavaScript Date values as ISO strings.
---

API authorization wraps JSON responses in a recursive scope filter that rebuilds plain objects. JavaScript `Date` instances must be serialized with `toISOString()` before ordinary object projection; otherwise they have no enumerable properties and become `{}`.

**Why:** Ticket deadlines and activity timestamps disappeared from API responses even though the database values were correct.

**How to apply:** Preserve `Date` serialization in the response filter and include HTTP assertions for date fields when changing shared response middleware.
