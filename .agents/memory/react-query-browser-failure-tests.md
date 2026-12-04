---
name: React Query browser failure tests
description: Simulate persistent API failures in browser tests that use React Query.
---

When a browser test needs a query to remain in an error state, the fixture must fail every attempt through the configured retry policy, not just the first response.

**Why:** React Query may retry a one-off 5xx response and recover before the test can observe the error UI.

**How to apply:** Check the shared or query-specific retry setting, return failures for the corresponding number of attempts, and only then assert the persistent error state.
