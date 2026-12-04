# API Specification (Current State)

## Base path and status

The current Express API is mounted under `/api`; it is not yet versioned as `/api/v1`. Authentication and role/scope middleware are registered centrally in `artifacts/api-server/src/routes/index.ts`.

## Current route groups

| Route group | Purpose |
|---|---|
| `/api/healthz` | Service health probe. |
| `/api/auth` | Bootstrap/test login, production login, logout and current session. |
| `/api/users` | User administration and Local Installation/account scope. |
| `/api/partners` | Partner master data and related actions. |
| `/api/parking-lots` | Parking sites and site details. |
| `/api/parking-sessions` | Active and completed parking sessions. |
| `/api/staff` | Site/partner staff. |
| `/api/transactions` | Parking transactions. |
| `/api/pricing` | Pricing rules. |
| `/api/devices`, `/api/cameras`, `/api/iot-gateways`, `/api/parking-gates` | Equipment inventory and monitoring. |
| `/api/dashboard` | Super Admin, Partner and site dashboard data. |
| `/api/zones`, `/api/vehicles`, `/api/tickets` | Site areas, vehicles and parking tickets. |
| `/api/subscriptions` | Plans and subscriptions. |
| `/api/system-logs` | System logs, alerts and notifications. |
| `/api/local-core` | Cloud-hosted entry/exit events, status and sync-batch endpoints. |

Exact methods, schemas and response shapes are defined in the route modules and shared API contract packages.

## Known contract gaps

- Paths are not yet consistently versioned under `/api/v1`.
- Error shapes and pagination are not yet uniform across all route groups.
- Not every target domain has a route or persistent model.
- Local Core endpoints do not by themselves establish an independently deployed local service.
- Credentials and payment-provider integrations require secure server-side adapters; no frontend secret storage.

## Change requirements

Add input validation, authentication, authorization, scope checks, bounded pagination, structured logging and tests for every new endpoint. Use idempotency keys for retryable financial and sync operations. Update API contract/code generation when route schemas change.
