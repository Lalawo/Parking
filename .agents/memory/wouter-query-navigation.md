---
name: Wouter query-only navigation
description: Keep page state synchronized for same-path URL search parameter changes in Wouter.
---

For same-path query changes, do not rely on `useLocation()` alone to refresh page state. Initialize search state from `window.location.search`, update local state alongside same-path navigation, and resync on browser `popstate`.

**Why:** Browser testing showed that `?q=` can change in the URL while the page remains in its no-query state, leaving query-driven data hooks idle.

**How to apply:** For search and filter pages whose pathname stays constant, explicitly synchronize query state on submit and link transitions, handle browser back/forward, and test an actual query submission rather than only route loading.

When browser history returns to a previously visited filter, a query cache may restore its matching rows and totals without sending another request.

**Why:** Requiring a network request for each `popstate` made browser tests fail even though the URL, controls, rows, and totals were correctly restored from the matching cached query.

**How to apply:** Assert that the restored URL, controls, and displayed data agree; require a request only when the behavior specifically depends on revalidation.
