---
name: Site Admin vehicle-owner data
description: Current ParkOS Site Admin policy for presenting vehicle owner information.
---

ParkOS now has a canonical customer master linked to vehicles and tickets by customer ID. Keep unidentified guests as anonymous customers. Never merge people by matching names or contact details alone; preserve each legacy owner record independently unless an explicit, audited identity link is made.

**Why:** The user explicitly requested a canonical customer source for Parking 360, with vehicle/ticket ID links and support for unidentified guests.

**How to apply:** New customer workflows should store identity on the customer record and link vehicles/tickets by ID. Legacy owner fields remain for compatibility and can be migrated per source record without deduplicating by personal details.

Customer Portal sign-in accounts must be explicitly linked by an administrator to an identified customer or active business organization. Never infer the link from matching email, phone, or name; unlinking must revoke access immediately.

**Why:** The user chose manual account linking because there is no existing account-to-customer relationship, and inferred matches could expose someone else's parking and payment history.

**How to apply:** Keep Super Admin account linking as the identity boundary. Check the live link on each customer API request and audit link changes.

Parking sessions do not yet persist vehicle or customer foreign keys. For legacy history views, an exact plate match may expose the registered vehicle ID; only that vehicle's explicit `customerId` can be shown. Never create an identity link from legacy owner text or a session with no matching registered vehicle.

**Why:** This keeps existing history navigable without converting anonymous guests into named customers or silently changing stored relationships.

**How to apply:** Keep legacy joins read-only and exact. Future entry flows should persist an explicit vehicle ID after a deliberate selection if the product needs stronger historical identity.
