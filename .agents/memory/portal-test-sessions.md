---
name: Portal test sessions
description: Development-only no-credential entry to role-scoped portals and how test identities retain valid assignments.
---

Development preview portal access should create or reuse a real, scoped test session rather than bypassing authentication or API authorization. Active reserved test identities may need their partner/site scope refreshed as development data changes; inactive test identities must remain blocked. Technical test users are scoped by explicit Local Installation assignments, not by a parking-lot field. Browser tests that mock `/api/auth/me` do not thereby authenticate their other API requests; those requests still reach the server and can return 401.

**Why:** Preview test identities became stale as partner and site data changed, causing valid portal test entry to return conflicts; technical users were also incorrectly judged by their parkingLotId instead of their installation assignment. UI-only injected identities also produced 401s on non-mocked API requests, which can make a screen look broken or leave a backend interaction unverified.

**How to apply:** Keep test-login endpoints development-only, automatically route direct preview visits through them, reconcile only active reserved test accounts, and expose server-resolved installation assignments to the client guard. For API-backed browser tests, intercept the relevant API contract or use a real scoped test token; assert the server response separately from the UI state.
