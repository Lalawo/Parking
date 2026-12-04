# Test Plan

## Suites

| Area | Verification |
|---|---|
| Frontend types | `pnpm --filter @workspace/parking-platform run typecheck` |
| API HTTP authorization | `pnpm --filter @workspace/api-server run test:security:http` |
| Workspace types/build | `pnpm run typecheck` and `pnpm run build` when a full release check is required. |
| API health | `GET /api/healthz` after the managed API workflow starts. |
| RBAC | Cross-partner, cross-site, province/lane, installation assignment, expired/revoked session and mutation denial tests. |
| CRUD | Create/read/update/delete, validation, duplicates, foreign keys, pagination and audit behavior. |
| Parking operations | Entry/exit, fee calculation, monthly pass, missing ticket, exception and shifts. |
| Finance | Decimal accuracy, payment idempotency, approval, refund and settlement reconciliation. |
| Local sync | Offline persistence, retry, duplicate event, conflict and reconciliation. |
| UI | Routes, loading/error/empty states, form errors, responsive layout and no inert actions. |

## Current execution status (2026-10-11)

- API HTTP authorization integration suite: **passed 9/9**, including cross-tenant/site checks, cleanup safety, pricing CRUD and session-scope cases.
- API security unit suite: **passed 4/4**.
- Local Core unit suite: **passed 2/2**; this verifies current module behavior, not an independently deployed offline service.
- Parking portal TypeScript check: **passed**.
- API health probe: **200 / `{"status":"ok"}`**; managed API workflow restarted and is running after clearing the stale port owner.
- API bundle build: **passed** as part of the managed workflow and HTTP authorization suite.
- API TypeScript check: **blocked by 40 existing `TS7030` return-path diagnostics** across Express route modules; seed fixture type errors found during the same check were corrected.
- Full workspace build, device-vendor tests, durable offline/sync tests and production backup/restore tests: not yet confirmed.
- The HTTP authorization test setup invoked `drizzle-kit push` against the development database to align its schema with the current Drizzle definitions. No seed or cleanup operation was run.

Record exact commands, date and result here after each implementation milestone; do not infer test success from a successful server start.
