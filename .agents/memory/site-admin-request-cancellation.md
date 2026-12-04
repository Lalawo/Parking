---
name: Site Admin request cancellation tests
description: Browser-test boundaries between shared Site Admin workspace requests and specialized audit-panel requests.
---

When testing query cancellation, confirm the target screen actually rendered and observe its specific request; a matching pathname alone is insufficient. If route-level rendering is unavailable, a QueryObserver test can verify that unsubscription aborts a pending query, while source assertions confirm the page passes the signal into fetch.

When testing Site Admin workspace cancellation, observe the shared workspace fetch itself. The audit screen also issues independent requests for its actor/reason filters, and those requests do not establish whether the shared loader's sequential audit fetch ran.

**Why:** Different screens and nested panels can issue independent requests; page path or title alone can lead to false conclusions about which loader started or whether a request was cancelled.

**How to apply:** Track request URLs and signals in browser tests, and assert only after the intended loader request is observed; use a separate test for specialized queries. Use QueryObserver only for the React Query cancellation contract, not as a replacement for page-specific interaction tests.
