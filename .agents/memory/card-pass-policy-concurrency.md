---
name: Card-pass policy concurrency
description: Prevent capacity limits from being exceeded by concurrent issuances under one card/pass policy.
---

Every issuance path that consumes a policy vehicle slot must serialize on the policy row in the same database transaction before counting active passes and inserting a ticket. Locking only the individual request does not protect two distinct requests governed by the same policy.

When matching an approved request, distinguish “no policy exists for this scope” from “its matching policy was disabled.” Do not let a disabled policy vanish from the enabled-policy query and accidentally route the request through a legacy no-policy path.

The vehicle cap is shared across all lots covered by a policy. Capacity summaries shown to a Site Admin must use the same policy-wide active count as issuance, rather than counting only the current lot.

Replacement-policy submissions must lock the registration-request row and reject a second pending proposal with 409 before writing its audit event. Keep this guard separate from the review path: reviewers must see an existing pending proposal in order to approve or reject it.

**Why:** Concurrent requests can each observe the same remaining capacity and both issue, even though each request itself is correctly locked.

**Why:** Concurrent submissions can race for one request, while accidentally applying the submission-only “no pending proposal” rule to review blocks the valid approval/rejection flow.

**How to apply:** When adding or changing an issuance path or capacity display, lock and re-read the policy for writes; for reads, count active passes across all covered lots. For proposal changes, lock the request and preserve separate submit-versus-review state checks.
