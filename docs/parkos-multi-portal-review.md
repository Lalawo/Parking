# ParkOS multi-portal review

Reviewed against `ParkOS_Full_Multi_Portal_System_Design_Package` on 18 October 2026.

## Inventory

| Area | Existing | Partial or missing |
| --- | --- | --- |
| Portal roles | Super Admin, Partner, Site Admin, Local Operator, Technical Admin | No separate Support/NOC or Corporate/Subscriber role. Driver payment has no public, token-scoped page in the web portal. |
| Navigation | Central role-aware route map; authenticated routes are guarded; module access can hide menu entries and reject pages/APIs | Grouping was inconsistent with business responsibilities; Partner navigation linked into Site Admin screens; Local Operator showed only entry/exit and card history; several routes appeared more than once. |
| Local setup | Technical Admin pages cover installations, site setup, devices, monitoring, sync, offline policy, upgrades and logs | Adapter capability catalog, connection-test flow, node lifecycle acknowledgements, and secret-safe diagnostics are not represented as complete menu destinations. |
| Shared business data | Existing site, organization/partner, lane/zone, device, session, payment-order, exit-authorization, credential and audit entities are reused across portals | `parking_lots` has a required `partner_id` but no `tenant_id`; the database has organization records/assignments but no canonical Tenant entity. Tenant isolation and owner/operator relationships need a separate additive architecture phase. |
| Operations and payments | Existing session, transaction, payment-order, exit authorization and device routes support parts of the flow | A menu does not prove that a provider, gateway or physical controller is live. Payment verification, barrier command, physical state and confirmed passage must remain distinct. |

## Navigation changes in this pass

- Reorganized the existing five role menus around the design's domain boundaries.
- Super Admin now has the 14 design groups; links go only to existing pages. Missing catalog, policy, release and governance destinations are visible but disabled as “Chưa có trang.”
- Partner navigation now centers on its portfolio, sites, organization users, reports and support; it no longer places Site Admin setup/staff pages in the Partner menu.
- Site Admin groups now follow dashboard, parking operations, customers/vehicles, passes, pricing, cashier, setup, infrastructure, reports, permissions, sync, audit/support.
- Local Operator navigation is operations-first and separates live operations, entry, exit, sessions/tickets, cashier, exceptions, lookup and handover. Destinations without a matching staff page remain disabled.
- Technical Admin is grouped as Local Admin & Setup work: node/site setup, service health, devices, sync/offline, maintenance and diagnostics. It no longer routes a technical task through the Card & Pass registry.

## Scope and safe next phases

This pass changes navigation only; it does not add roles, change database schemas, or grant new API permissions. Disabled menu entries are not routes. The current route-role map still permits Partner access to some `/lot/*` pages even though those links are removed from the Partner menu; route/API scope must be audited separately before claiming that access has been revoked.

1. Add tenant identity and site ownership/operator relationships additively; migrate existing sites without dropping partner history.
2. Complete configuration inheritance and release acknowledgements (`desired`, `deployed`, `runtime`) for Local Core/Edge.
3. Complete missing Local Operator workflows and verify payment → exit authorization → gateway command → passage as separate states.
4. Add purpose-bound Support/NOC access and a token-scoped public driver payment experience. Keep Corporate/Subscriber optional until its account and entitlement scope is defined.

No database migration was required for the navigation-only change.
