# RBAC and Data Scope

## Current roles

The frontend/API currently use the roles `super_admin`, `partner_admin`, `lot_admin`, `staff`, and `technical_admin`. The current database stores users, sessions, installation assignments, province/lane assignments and audit events.

## Current scope model

| Role | Intended scope | Current enforcement direction |
|---|---|---|
| `super_admin` | Platform | Platform-wide access to authorized platform functions. |
| `partner_admin` | Organization and assigned sites | Partner identity is derived from the authenticated user; cross-partner requests must be rejected. |
| `lot_admin` | Assigned parking lot, province/lane restrictions where configured | Site and lane scope must be checked on each request. |
| `staff` | Assigned site and explicitly assigned operation lanes | Entry/exit mutations must use an assigned lane. |
| `technical_admin` | Explicit Local Installations and their derived sites/equipment | Missing installation assignment denies access; do not fall back to a parking-lot field. |

Province/lane consistency across portals has been implemented and is covered by the current account-scope work. Continue to verify both reads and mutations after changes to assignments.

## Target model

The specification names `PLATFORM`, `ORGANIZATION`, `PROVINCE`, `SITE`, and `LOCAL_INSTALLATION` scopes and configurable permissions. Current implementation is role-oriented; do not claim a fully configurable permission catalog until role/permission assignments are persisted and enforced.

## Required authorization checks

- Authenticate the request and resolve current user/session state.
- Check role/permission for the action.
- Resolve record ownership and compare against organization/site/lane/installation scope.
- Ignore or reject caller-supplied tenant identifiers that would widen access.
- Audit sensitive actions and denied mutations without logging credentials or secrets.
- Keep frontend route guards as usability controls only; backend authorization is mandatory.

## Verification

Use HTTP integration tests with distinct organizations, sites, roles and installation assignments. Cover cross-tenant reads, direct-ID access, query/body scope tampering, lane direction, revoked sessions and unauthorized mutations.
