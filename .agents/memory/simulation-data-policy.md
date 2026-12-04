---
name: Simulation data policy
description: The user's boundary for mock records and transaction data in ParkOS.
---

When the user explicitly requests sample data and chooses Development, the Development dataset may contain DEMO records across portals. Keep it visibly labeled as demo and never seed or copy those records into Production. Production Parking Core continues to use real ParkOS data only.

**Why:** the user explicitly chose to label all existing Development data as DEMO and add missing examples, while Development and Production must remain separate.

**How to apply:** For an explicit Development demo-data request, seed idempotently behind a development-only guard and show a persistent DEMO label in every portal. Otherwise keep Production data real and show empty states rather than samples.

Public portal previews are a separate, static experience: they must work without authentication, use synthetic fixtures only, expose no write controls, and make no API calls even when a user is signed in.

**Why:** anonymous prospects must be able to inspect the interface without any chance of exposing or changing production parking records.

**How to apply:** Keep public demo routes outside authenticated portal layouts, load bundled fixtures only, label every preview as read-only DEMO data, and block/assert against API requests in browser tests.
