---
name: Cashier summary name fallback
description: Source of cashier labels for filtered empty shift summaries when the cashier-options query is unavailable.
---

When the cashier-options query has failed, do not use any cached cashier labels it retains. Resolve the selected cashier from the current shift-summary response; if that response has no matching name, display the selected cashier ID. Keep the empty summary and export notices tied to the applied filter, not unsubmitted draft edits.

**Why:** A stale or unrelated cashier name can make an empty result appear to belong to a different cashier.

**How to apply:** Preserve this source precedence when changing cashier summary labels, failed-query handling, or Back/Forward restoration. Verify the rendered name or ID against the actual summary request.
