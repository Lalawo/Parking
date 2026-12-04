---
name: Filtered list totals
description: Compatibility convention for exposing totals from paginated list endpoints.
---

When adding a matching total to an existing list endpoint with legacy consumers, keep the bare array response as the default and make the counted response explicitly opt-in. Reuse the same filters for the item and count queries.

When a counted list also returns facet totals that intentionally omit their own selected facet filter, compute the exact result count and all facets in one aggregate scan using conditional aggregates and grouping sets. Keep each metric's applicable predicates explicit so a chosen status narrows severity totals, and a chosen severity narrows status totals.

For direct navigation into older alert history, constrain `created_at` with a validated local-date range and then use cursor pagination. The existing `(created_at DESC, id DESC)` index can anchor that date range without scanning all newer pages.

**Why:** Adding pagination metadata should not silently change the response shape for existing callers, and callers that do not need totals should not pay for a count query. Separate count and facet queries can scan a large matching alert history repeatedly even though their differences are only which facet filter is omitted. Date-based navigation should not reintroduce deep offset scans.

**How to apply:** Check current consumers, add an explicit opt-in query parameter or equivalent, preserve the default response, and test both compatibility and filtered totals across pages. For multiple facets, test the selected-filter semantics and empty-result combinations against one grouped aggregate. For historical jumps, test local-day boundaries, reversed ranges, exact totals, and the first cursor page.
