---
name: Card & pass portal boundaries
description: ParkOS card and pass workflows use shared records with distinct portal responsibilities and privacy boundaries.
---

Use one shared card/pass service and database across Super Admin, Partner, Site Admin, Local Operator, and Local Admin & Setup. Do not copy the whole module into each portal. Super Admin governs network-wide types, policy, access rules, exceptions, audit, and reporting; Partner manages only its assigned lots; Site Admin performs issuance and lifecycle operations for its lot; Local Operator performs restricted lookup and gate validation; Local Admin & Setup configures devices and sync without automatic access to personal or payment data. Super Admin owner and payment-data viewing requires separate, per-account grants that default to denied and do not imply ticket-edit permissions. Audit history may show masked credential snapshots to compare old and new values, but must not persist or expose the full credential.

**Why:** The user supplied this separation in the ParkOS Card & Parking Pass Management design and asked the module to follow it. They also require owner and payment data to stay hidden from Super Admin accounts unless each account is approved separately.

**How to apply:** Enforce both role and tenant/lot scope in APIs. Keep Local Operator views limited to access validation data and keep technical device setup separate from customer, credential, and payment administration. Preserve shared records rather than creating portal-specific copies. Audit sensitive reads and grant changes without recording the actual personal or payment values; mask card/RFID identifiers in lifecycle history.
