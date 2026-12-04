---
name: Portal browser test harness
description: Reliable patterns for testing portal interactions through the custom Chrome DevTools browser harness.
---

The portal browser test helper's page snapshot reads `document.body.innerText`; it does not include controlled input values. Inspect select/textarea values with a separate Runtime evaluation. Wait until asynchronously fetched options exist before setting a controlled select.

**Why:** Tests can time out despite a visible modal when their predicate expects a textarea value in visible text, or can read an empty select before its option list arrives.

**How to apply:** Use page text to wait for visible state, then query `.value` and `disabled` directly for form assertions. In mocked Fetch responses, set non-200 status codes explicitly and keep mock data/state transitions consistent across subsequent GETs. If a form's default depends on fetched records, apply it when those records arrive only while the field is still unset.

Keep navigation assertions synchronized with the current portal route registry. Combined menu entries and their live destinations can replace legacy separate links; assert the displayed label and current destination, not obsolete aliases or a historical group count.

For initial-fetch failure tests, keep the mocked failure active until the visible error state appears; a one-shot failure may be followed by another mount-time request that succeeds and clears the warning.

**Why:** Development browser runs can issue repeated initial requests, so a single simulated failure is not always enough to exercise the persistent error and recovery path.

**How to apply:** Wait for the user-visible error before capturing request counters, then dispatch reconnect/retry events and assert only the targeted endpoint changes.

Authenticated route guards request runtime feature availability separately from the feature-flag configuration records used by module settings. Mock both endpoints in isolated module-page tests.

**Why:** If the guard request reaches an unavailable API, it fails closed and replaces the page with an access-verification error even when the module configuration request is mocked correctly.

**How to apply:** Keep synthetic module records on the intercepted feature-flag configuration response, and separately return an allow result for the route guard's runtime-feature request.

`waitForPage` predicates are synchronous, and its link snapshot only includes anchors currently rendered in the DOM. For async state or items hidden inside collapsed navigation groups, poll through a separate CDP evaluation or expose the item with menu search/expand the group first.

**Why:** Passing an async predicate returns a truthy Promise immediately, while collapsed groups can make an authorized route appear absent from the link snapshot.

**How to apply:** Keep `waitForPage` predicates synchronous; use a small explicit polling loop for controlled input state and search or expand navigation before asserting a route link.

For controlled text inputs, CDP `Input.insertText` can leave React state unchanged under timing-sensitive browser tests. Set the native input value, dispatch bubbling `input` and `change` events, and assert the resulting `.value` before submitting. After a full page reload, wait for expected controlled input values directly; visible text can be observed before the new page has restored its form state.

**Why:** A visible field value does not guarantee the controlled component has received the change; the form may submit the previous value. After reload, a visible text snapshot may not mean the new form state has been restored.

**How to apply:** Use the native setter pattern for deterministic test setup when keyboard input proves flaky, wait for expected values after reloads before asserting restoration, and continue to wait for async select options before choosing an item. When option labels also appear in result rows, assert the actual row cells through the DOM rather than their presence or absence in page text.

**Why:** Page text includes all visible select-option labels, so a cashier name can remain present after its row has been filtered out.

When asserting that an outage did not sign out the user, compare the token and stable identity fields (`id`, `role`, `email`), not the full serialized profile.

**Why:** An `/auth/me` refresh can update fields such as `createdAt` while the same signed-in identity remains active.

**How to apply:** Use the authenticated session values for continuity assertions and separately verify that protected page data disappears and returns only after access is confirmed.

For portal-module settings tests, explicitly use the page's “Tải lại” action after navigation and after a document reload before asserting configuration reads or saved switches.

**Why:** The module-settings route can render before its initial configuration fetch completes or runs; a visible heading alone does not guarantee the feature-flag records have loaded.

**How to apply:** Wait for the page, click its refresh action, then wait for the intercepted feature-flag response before changing roles or checking persisted state.
