---
name: Organization identity model
description: Distinguishes the canonical organization record from the legacy partner record in ParkOS.
---

Keep `organizations` as the canonical legal/business identity and retain `partners` as the existing operational account entity. Link a partner to one organization; keep the records transactionally synchronized for shared legal profile and status fields. Backfill existing partners additively and preserve their IDs and references.

**Why:** The user chose a separate organizations table rather than redefining partner records, so the new organization/access model can grow without breaking existing partner-facing operations or history.

**How to apply:** Extend the organization model and its relationship/access tables without replacing partner references. Keep organization link uniqueness, preserve existing data, and migrate authorization separately before changing the current `users.role`-based authorization flow.
