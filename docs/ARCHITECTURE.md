# ParkOS Architecture

## Current implementation (2026-10-11)

This repository is a pnpm TypeScript monorepo. It is currently a cloud-hosted web application with a modular Express API, a React/Vite portal, generated API/Zod types, and a PostgreSQL database accessed through Drizzle.

```text
React/Vite portals
  -> Express API (/api)
  -> authentication, role/scope checks, audit middleware
  -> domain route modules
  -> PostgreSQL (Drizzle)

Local Core endpoints currently exist inside the cloud API. They are not a separately deployed
local service and do not demonstrate durable offline operation.
```

## Current components

- `artifacts/parking-platform`: React/Vite UI for Super Admin, Partner, Site Admin, staff/operator, and technical users.
- `artifacts/api-server`: Express API artifact; its service binds the injected `PORT` and currently exposes `/api`.
- `lib/db`: PostgreSQL schema and Drizzle database access.
- `lib/api-spec`, `lib/api-zod`, `lib/api-client-react`: shared API contract/client packages.
- `artifacts/mockup-sandbox`: isolated UI preview service; not part of production parking operations.

The deployment is currently a modular monolith. Keep domain modules separated in the existing API rather than introducing microservices without a measured need.

## Target boundaries

- **Cloud Core:** organizations, sites, users, cloud records, reporting, finance operations, audit and integrations.
- **Local Core:** independently deployed local API/database, offline operation, device gateway and durable synchronization queue.
- **Operator UI:** low-latency entry/exit workflow on the site LAN.
- **Local Setup UI:** installation configuration, diagnostics, backup/restore and software lifecycle.
- **Adapters:** explicit interfaces for ANPR, barriers, payment and ERP providers.

The Local Core, offline queue, production device adapters and desktop packaging are target architecture, not verified current capabilities.

## Data and rollout constraints

- Preserve the existing PostgreSQL data and public routes during incremental changes.
- No database migration is part of the Phase 1 audit.
- Introduce schema changes as reviewed, versioned migrations with a rollback/backup plan.
- Parking Core and operational summaries must use authorized persisted records; an empty result remains empty.
- Label simulators as DEMO and never present simulator events as real equipment or financial records.

## Scaling

The design target is multi-tenant and multi-site. It is not a performance guarantee. Validate query plans, pagination, indexes, and aggregate workloads with representative data before making capacity claims.
