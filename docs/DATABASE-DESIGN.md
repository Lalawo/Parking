# ParkOS Data & Portal Design

This document separates the **current database implementation** from the **target domain model** described by the ParkOS master specification. It is an architecture guide, not a claim that every target workflow has shipped.

## 1. Architecture rules

- Keep one shared operational data model across portals. Do not create a separate transaction/session/device dataset per portal.
- Enforce access in the API using role **and** assigned organization/site/installation scope. Hiding a menu item is not an authorization check.
- Keep event evidence, parking sessions, fee calculations, payments, refunds, and accounting/reconciliation as distinct records. A payment is not the parking session, and a computed fee is not a received payment.
- Preserve source events and financial history. Correct records with linked adjustments/reviews rather than overwriting successful payments or deleting referenced history.
- Local-originated events need a stable event ID, source node, occurrence/receipt times, and idempotent synchronization.
- Keep image/video bytes in object storage; store references and searchable metadata in PostgreSQL.
- Use UTC for stored instants, site timezone for display, and precise decimal/integer-minor-unit representation for currency.
- Use additive migrations and backfills; never replace existing partner/site/session identifiers as part of a model expansion.

## 2. Current implementation

PostgreSQL and Drizzle are used. Schema source is `lib/db/src/schema`; the existing core is:

| Domain | Current tables / foundation |
|---|---|
| Identity and security | `users`, `auth_sessions`, `api_audit_logs`, `user_local_installations` |
| Organizations and access | `organizations`, `organization_relationships`, `roles`, `permissions`, `role_permissions`, `user_role_assignments` |
| Partners and sites | `partners`, `organization_contacts`, `partner_contracts`, `organization_site_roles`, `organization_users`, `partner_documents`, `partner_status_history`, `parking_lots`, `zones` |
| Devices and Local | `devices`, `cameras`, `iot_gateways`, `parking_gates`, `local_installations`, `local_sync_receipts` |
| Parking operations | `parking_sessions`, `parking_slots`, `vehicles`, `vehicle_blacklist`, `lpr_logs`, `tickets`, `staff` |
| Payments and commercial | `transactions`, `payment_webhook_events`, `pricing_rules`, `subscription_plans`, `subscriptions` |
| Monitoring and support | `system_logs`, `alerts`, `notifications`, `device_logs`, `support_tickets`, `support_ticket_events` |

`parking_sessions` and `transactions` are the existing operational records. The target model below must be introduced by extending these records or migrating them additively where appropriate—not by creating a competing session/payment system.

Organization records are the canonical legal/business identity; existing `partners` remain the operational partner account and link to one organization. Existing user authorization is still partly based on `users.role` and legacy partner/site/lane assignments. The organization-role tables are a foundation, not yet the universal authorization source of truth.

## 3. Target domain modules and implementation status

These are logical modules in one modular application/database, not 20 separate physical databases.

| ID | Domain | Reuse or target entities | Status |
|---|---|---|---|
| G01 | Tenant, organization | `organizations`, `organization_relationships`, `partners`; tenant scoping as architecture evolves | Partial |
| G02 | Partner, contract | `partners`, `partner_contracts`, `organization_contacts`, `partner_documents`, `partner_status_history` | Partial |
| G03 | Geography, site | `parking_lots`, `zones`, current region/province data; stable administrative codes and effective dates | Partial |
| G04 | Lanes and layout | lane records, lane assignments, layout versions | Target; inspect Local Core before adding |
| G05 | Devices and hardware | `devices`, `cameras`, `iot_gateways`, `parking_gates`, device logs | Partial |
| G06 | Local runtime and sync | `local_installations`, `local_sync_receipts`, Local Core services and version history | Partial |
| G07 | Vehicle and plate identity | `vehicles`, `vehicle_blacklist`; plate history and normalized plate records | Partial |
| G08 | Customer accounts and consent | customer/contact/account/consent records | Target |
| G09 | Parking operations | `parking_sessions`, `tickets`; immutable entry/exit events, match history, occupancy snapshots | Partial |
| G10 | ANPR and evidence | `lpr_logs`, `cameras`; detection candidates, review history, media metadata and access log | Partial |
| G11 | Pricing rules | `pricing_rules`; versioned effective periods and explicit assignments | Partial |
| G12 | Fees and payments | `transactions`, `payment_webhook_events`; fee calculation snapshots, attempts and linked refunds | Partial |
| G13 | Membership and recurring permits | `subscriptions`, `subscription_plans`, `tickets`; vehicle entitlement and usage history | Partial |
| G14 | Staff and workforce | `staff`; site assignments, shifts, shift sessions and handovers | Partial |
| G15 | Incidents and maintenance | `alerts`, `support_tickets`, device logs; incident assignment, updates and work orders | Partial |
| G16 | Finance and settlement | transactions and contract fee fields; ledger, reconciliation, settlement batches/lines | Target |
| G17 | Analytics and reporting | derive from source records; report definitions/exports and materialized aggregates as needed | Partial |
| G18 | Identity and access control | `users`, `roles`, `permissions`, `user_role_assignments`, organization/site assignment tables | Partial |
| G19 | Audit and compliance | `api_audit_logs`, `system_logs`; field-change/access history and retention policy | Partial |
| G20 | Integration and monitoring | payment webhooks, Local sync receipts, alerts, logs; endpoint/client/delivery records | Partial |

**Partial** means some persistent data exists, but the full target workflow and/or authorization contract is not complete. **Target** means the specified entity or workflow is not yet represented as a complete persistent feature. Confirm actual schema, migrations, and data references before adding any table.

## 4. Core relationships

```text
Organization ──< Partner ──< Partner Contract ──< Contract/Site assignment
      │                               │
      └──< organization/site roles >──┴── Parking Site
                                            ├── Zones ──< Parking Spaces
                                            ├── Lanes ──< time-bounded device assignments
                                            └── Local Installation ──< sync records/services

Device ──< ANPR detections ──< Parking event ──< entry/exit match
                                            └── Parking session
                                                  ├── fee calculation/version/line items
                                                  ├── payment transactions ──< attempts/refunds
                                                  ├── tickets/membership usage
                                                  └── status history/evidence/audit

Payment/reversal ──> reconciliation ──> ledger ──> settlement batch/lines ──> partner payout
```

One site can have multiple related organizations (owner, investor, operator, franchise, service provider), but at most one primary managing operator at a time. Keep those relationships time-bounded; do not overwrite ownership to express operational responsibility.

## 5. Portal menus mapped to shared data and permissions

Menus expose only working routes. Each route still needs API authorization using role plus data scope.

| Portal / role | Menu sections | Main data scope and permitted work |
|---|---|---|
| **Super Admin** (`super_admin`) | Tổng quan; Đối tác & Bãi Giữ xe; Operations Center; Nghiệp vụ bãi xe; Thiết bị, Local & đồng bộ; Tài chính & báo cáo; Người dùng & phân quyền; Hỗ trợ, giám sát & nhật ký | All tenants/partners/sites by platform policy; approve, configure and audit. Sensitive actions should have approval/audit controls. |
| **Partner Portal** (`partner_admin`) | Tổng quan đối tác; Mạng lưới bãi xe; Khách hàng & dịch vụ bãi; Nhân sự & phạm vi truy cập; Báo cáo; Hỗ trợ | Only partner and sites explicitly assigned to that partner. Partner-level contracts/settlements belong here when their workflows are implemented. |
| **Site Admin Portal** (`lot_admin`) | Điều hành bãi xe; Làn xe & phiên gửi; Khách hàng & vé; Nhân sự & cấu hình bãi; Báo cáo; Hỗ trợ | Only assigned sites. Manage site operations, lane/device/rate setup, staff and approved operational corrections. |
| **Local Operator / Staff** (`staff`) | Theo dõi vận hành; Tác nghiệp theo ca; Hỗ trợ | Assigned site, lanes and active shift. Process entry/exit and exceptions; no partner contract or platform settings. |
| **Technical Admin** (`technical_admin`) | Kỹ thuật & triển khai; Thiết bị & chẩn đoán; Bảo trì & hỗ trợ kỹ thuật | Assigned installations/sites and technical records. Does not inherit partner financial or customer access from technical assignment. |

Technical Admin is an operational support portal alongside the four business layers, not a fifth owner of parking data. Local operation is represented by Site Admin and Staff permissions against the shared site records.

### Menu design constraints

- Keep each page in the portal where its workflow belongs; avoid adding another menu entry for the same task under another name.
- Avoid routes in the menu that are not routable or are not authorized for that role.
- Do not show decorative or disabled placeholder actions as implemented features.
- Keep operational pages separate from analytics/reporting, and separate payments from partner settlement.
- When a target workflow is not built, document it as target scope rather than presenting an inert menu link.

## 6. Cross-cutting fields and integrity

Add fields only where they fit the entity:

- Stable primary key; foreign keys for tenant/organization/partner/site/lane/node/user as applicable.
- `created_at`, `created_by`, `updated_at`, `updated_by` for mutable records; `version` where concurrent edits matter.
- Events: source system, source event ID, site/lane/node, `occurred_at`, `received_at`, and `correlation_id`.
- Time-bounded configuration and access: effective-from/effective-to plus actor/reason history.
- Money: currency and exact decimal or integer minor units. Keep gross, collected, refunded, unsettled, recognized and payable amounts distinct.
- Use foreign keys, unique/check constraints, idempotency keys and indexes driven by real list/search patterns.
- Financial records and audit history are not hard-deleted; retention and privacy policies govern media and personal data.

## 7. End-to-end vehicle transaction

1. A device or Local gateway records an entry/exit source event with a stable ID and timestamps.
2. ANPR creates a detection result separately from any human correction; evidence is stored as an object reference.
3. Entry creates/links a parking session; exit is matched to the active session. Low-confidence or conflicting matches go to review.
4. Fee calculation records the exact pricing version and line items used at that time.
5. Each payment attempt is recorded independently. Refunds/reversals reference the original payment; successful payments are not overwritten.
6. Gate movement and manual overrides link to the event/session, operator, reason and approval where required.
7. Session history, audit, reconciliation and partner settlement link back to the source transaction.
8. Local queues data durably and retries idempotently when offline; cloud views aggregate the same source records under their authorized scope.

## 8. Delivery and migration sequence

1. **Foundation:** validate organization/partner/site relationships, geographic codes, user assignments, site roles and audit behavior.
2. **Operations:** extend the existing session/Local event flow with event IDs, lanes, ANPR evidence references, matching and status history.
3. **Pricing and payments:** version rate rules; persist fee snapshots, attempts, refunds and reconciliation links.
4. **Workforce and incidents:** add shift/hand-over and incident/maintenance workflows on existing staff, alert and support foundations.
5. **Partner finance and analytics:** settlement/ledger records and role-scoped reports derived from persisted source records.
6. **Integrations and compliance:** endpoint credentials by secret reference, webhook delivery/retry, data access and retention policies.

For every stage, inspect Development and Production separately, write an additive migration, backfill with a dry-run/validation, verify row counts and references, and document rollback. Never populate production dashboards with fabricated operational records.
