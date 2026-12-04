---
name: Super Admin navigation and module access
description: Keep sidebar consolidation independent from portal module toggles and their API scopes.
---

Treat sidebar navigation groups and portal module-access groups as separate contracts. A sidebar section may combine related destinations for easier browsing, but it must not silently combine, rename, or remove persisted module toggles.

**Why:** Existing module-access records derive stable keys and API scopes from group labels and route lists. Reusing a changed sidebar label can make configured toggles appear missing or alter which routes and APIs they protect.

**How to apply:** Before reorganizing `PORTAL_NAV_GROUPS`, inspect how module keys and API prefixes are derived. Keep a stable module-access mapping, filter individual sidebar destinations using their existing access state, and update browser tests for the intended visible group count without weakening route checks.
