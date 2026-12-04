---
name: Multi-site authorization scope
description: Roles with nonstandard multi-site assignments must use one explicit allowed-lot set throughout authorization.
---

Technical accounts must have one or more explicit Local Installation assignments. Support/NOC accounts must have one or more explicit province assignments. Both derive their allowed parking lots from those assignments; missing assignments deny access rather than falling back to `parkingLotId`.

**Why:** Nonstandard roles can derive scope across multiple sites, so every lot-scoped query and centralized request-body `lotId` check must use the derived `allowedLotIds`; a single-site helper can reject valid scope or encourage unsafe bypasses.

**How to apply:** Keep assignments explicit in account management, resolve scope for each authenticated request, and test both an allowed site and a cross-site denial through HTTP for every new multi-site role. A list may omit a lot filter only when its results are still limited to the account's explicit installation assignments.
