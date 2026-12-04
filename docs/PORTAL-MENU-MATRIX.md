# Portal and Menu Matrix

The current application uses one web frontend and role-based routes. It does not yet ship five separately packaged applications.

| Target portal | Current role | Current route family | Current state |
|---|---|---|---|
| Super Admin | `super_admin` | `/super-admin/*` | Broad master-data and operations navigation; some pages still use mock data. |
| Partner Portal | `partner_admin` | `/partner/*` | Dashboard, parking lots, staff and vehicles; complete organization isolation must be verified per endpoint. |
| Site Admin | `lot_admin` | `/lot/*` | Site dashboard, parking operations, vehicles/tickets, staff, maps and Parking Core. |
| Local Operator | `staff` | `/staff/*` | Operator dashboard and entry/exit routes; currently depends on cloud API, not an offline Local Core. |
| Local Admin & Setup | `technical_admin` | `/tech/*` | Technical portal for installations, devices, logs, upgrades and maintenance; not a local-machine installer. |

## Super Admin target menu

Keep the 16 target groups defined in the master specification:

1. Dashboard
2. Geographic Management
3. Organizations & Partners
4. Parking Network
5. Devices & Infrastructure
6. Operations Center
7. Customers & Membership
8. Pricing & Policies
9. Finance & Settlement
10. Reports & Analytics
11. Local Systems & Sync
12. Franchise & Investment
13. Users & Access Control
14. Integrations & API
15. Support & Notifications
16. Security, Audit & Settings

The current navigation also retains explicit approval actions and the `Parking Core · Trung tâm chức năng` entry requested for this product. Menu visibility is not authorization: every API must independently check identity, role and data scope.

## Current route inventory

The full route list is defined in `artifacts/parking-platform/src/App.tsx`; the role navigation is in `artifacts/parking-platform/src/components/layout/DashboardLayout.tsx`. Routes include login, reports, super-admin master/operations pages, partner pages, site pages, staff entry/exit and technical setup pages.

## Gaps to close

- Map each target submenu to a real page, API, permission and data owner.
- Remove duplicate or legacy links only after confirming their route and user workflow.
- Do not expose settings, financial adjustments, device control or export actions solely by hiding a menu item.
- Keep account, organization, province, site, lane and Local Installation context visible where relevant.
