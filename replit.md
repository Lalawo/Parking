# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Structure

```text
artifacts-monorepo/
├── artifacts/              # Deployable applications
│   └── api-server/         # Express API server
├── lib/                    # Shared libraries
│   ├── api-spec/           # OpenAPI spec + Orval codegen config
│   ├── api-client-react/   # Generated React Query hooks
│   ├── api-zod/            # Generated Zod schemas from OpenAPI
│   └── db/                 # Drizzle ORM schema + DB connection
├── scripts/                # Utility scripts (single workspace package)
│   └── src/                # Individual .ts scripts, run via `pnpm --filter @workspace/scripts run <script>`
├── pnpm-workspace.yaml     # pnpm workspace (artifacts/*, lib/*, lib/integrations/*, scripts)
├── tsconfig.base.json      # Shared TS options (composite, bundler resolution, es2022)
├── tsconfig.json           # Root TS project references
└── package.json            # Root package with hoisted devDeps
```

## TypeScript & Composite Projects

Every package extends `tsconfig.base.json` which sets `composite: true`. The root `tsconfig.json` lists all packages as project references. This means:

- **Always typecheck from the root** — run `pnpm run typecheck` (which runs `tsc --build --emitDeclarationOnly`). This builds the full dependency graph so that cross-package imports resolve correctly. Running `tsc` inside a single package will fail if its dependencies haven't been built yet.
- **`emitDeclarationOnly`** — we only emit `.d.ts` files during typecheck; actual JS bundling is handled by esbuild/tsx/vite...etc, not `tsc`.
- **Project references** — when package A depends on package B, A's `tsconfig.json` must list B in its `references` array. `tsc --build` uses this to determine build order and skip up-to-date packages.

## Root Scripts

- `pnpm run build` — runs `typecheck` first, then recursively runs `build` in all packages that define it
- `pnpm run typecheck` — runs `tsc --build --emitDeclarationOnly` using project references

## Project: ParkOS - Multi-Tenant Parking Management Platform

A comprehensive parking management platform (similar to Grab for parking lots) with 4 role levels and Vietnamese language UI.

### Features
- **5 Role Levels**: Super Admin, Partner Admin, Lot Admin, Staff, Technical Admin
- **Dark Enterprise Theme**: HSL-based dark theme with blue/teal accent colors
- **Vietnamese UI**: All labels, menus, data in Vietnamese (VND currency)
- **Real Auth**: Credentials via POST /api/auth/login, token in localStorage (`parkos_token`)
- **5 Demo Accounts**: superadmin@parkos.vn/Admin@2024, partner@vinparking.vn/Partner@2024, lotadmin@vinparking.vn/Lot@2024, staff@vinparking.vn/Staff@2024, tech@parkos.vn/Tech@2024
- **API-Connected Pages**: Most pages call real API with mock data fallback on error
- **Province Dropdown**: 63 Vietnamese provinces in partner add/edit forms
- **Escape Key**: Modals close on Escape key press
- **Full Page Coverage**: All routes from dashboard to entry/exit operations
- **Technical Admin**: `/tech/` prefix routes for IoT/device setup (not in DB UserRole enum, demo-only role)

### Frontend Pages
- `/` → Login (role selector)
- `/super-admin/dashboard` — KPI overview, revenue chart, live activity
- `/super-admin/partners` — Partners CRUD
- `/super-admin/parking-lots` — All lots with occupancy
- `/super-admin/zones` — Zone management grouped by parking lot (NEW)
- `/super-admin/iot-gateways` — IoT gateway monitoring (CPU/temp gauges, 5 gateways) (NEW)
- `/super-admin/cameras-live` — Camera grid with AI/LPR toggle (10 cameras) (NEW)
- `/super-admin/tickets` — Ticket table with revenue stats (30 tickets) (NEW)
- `/super-admin/subscriptions` — SaaS plans + subscription management (MRR metrics) (NEW)
- `/super-admin/system-logs` — Alerts with acknowledge/resolve workflow + audit log (NEW)
- `/super-admin/vehicles` — Vehicle registry + blacklist + LPR logs (20 vehicles) (NEW)
- `/super-admin/staff` — Global staff management
- `/super-admin/devices` — IoT device monitoring
- `/super-admin/pricing` — Pricing rules management
- `/super-admin/transactions` — Transaction history
- `/super-admin/monitoring` — System monitoring dashboard
- `/super-admin/financial` — Financial control
- `/super-admin/accounts` — Account management
- `/super-admin/partner-approval` — Partner approval workflow
- `/super-admin/lot-approval` — Lot approval workflow
- `/super-admin/camera-config` — Camera configuration
- `/super-admin/departments` — Internal departments
- `/super-admin/roles` — Role management
- `/partner/dashboard` — Partner KPIs + lot table
- `/partner/parking-lots` — Partner's lot cards
- `/partner/staff` — Partner's staff table
- `/lot/dashboard` — Lot KPIs + activity feed
- `/lot/live-parking` — Live vehicle table
- `/lot/parking-map` — Visual slot map
- `/lot/staff` — Lot staff management
- `/lot/entry` — Vehicle entry form (LPR)
- `/lot/exit` — Vehicle exit + payment
- `/lot/monthly-tickets` — Monthly parking tickets
- `/staff/dashboard` — Staff operations overview
- `/staff/entry` — Entry form (same as lot/entry)
- `/staff/exit` — Exit + payment form
- `/tech/*` — 9 Technical Admin pages (installations, devices, monitoring, etc.)

### Tech Choices
- **Routing**: wouter (not react-router-dom)
- **Animations**: framer-motion for page transitions
- **Charts**: recharts (AreaChart)
- **State**: zustand for auth, TanStack Query for API
- **API fallback**: mock data when API calls fail (isError pattern)
- **Money**: `formatCurrency` uses vi-VN locale (VND)
- **Dates**: date-fns

## Packages

### `artifacts/api-server` (`@workspace/api-server`)

Express 5 API server. Routes live in `src/routes/` and use `@workspace/api-zod` for request and response validation and `@workspace/db` for persistence.

- Entry: `src/index.ts` — reads `PORT`, starts Express
- App setup: `src/app.ts` — mounts CORS, JSON/urlencoded parsing, routes at `/api`
- Routes: `src/routes/index.ts` mounts sub-routers; `src/routes/health.ts` exposes `GET /health` (full path: `/api/health`)
- Depends on: `@workspace/db`, `@workspace/api-zod`
- `pnpm --filter @workspace/api-server run dev` — run the dev server
- `pnpm --filter @workspace/api-server run build` — production esbuild bundle (`dist/index.cjs`)
- Build bundles an allowlist of deps (express, cors, pg, drizzle-orm, zod, etc.) and externalizes the rest

### `lib/db` (`@workspace/db`)

Database layer using Drizzle ORM with PostgreSQL. Exports a Drizzle client instance and schema models.

- `src/index.ts` — creates a `Pool` + Drizzle instance, exports schema
- `src/schema/index.ts` — barrel re-export of all models
- `src/schema/<modelname>.ts` — table definitions with `drizzle-zod` insert schemas (no models definitions exist right now)
- `drizzle.config.ts` — Drizzle Kit config (requires `DATABASE_URL`, automatically provided by Replit)
- Exports: `.` (pool, db, schema), `./schema` (schema only)

Production migrations are handled by Replit when publishing. In development, we just use `pnpm --filter @workspace/db run push`, and we fallback to `pnpm --filter @workspace/db run push-force`.

### `lib/api-spec` (`@workspace/api-spec`)

Owns the OpenAPI 3.1 spec (`openapi.yaml`) and the Orval config (`orval.config.ts`). Running codegen produces output into two sibling packages:

1. `lib/api-client-react/src/generated/` — React Query hooks + fetch client
2. `lib/api-zod/src/generated/` — Zod schemas

Run codegen: `pnpm --filter @workspace/api-spec run codegen`

### `lib/api-zod` (`@workspace/api-zod`)

Generated Zod schemas from the OpenAPI spec (e.g. `HealthCheckResponse`). Used by `api-server` for response validation.

### `lib/api-client-react` (`@workspace/api-client-react`)

Generated React Query hooks and fetch client from the OpenAPI spec (e.g. `useHealthCheck`, `healthCheck`).

### `scripts` (`@workspace/scripts`)

Utility scripts package. Each script is a `.ts` file in `src/` with a corresponding npm script in `package.json`. Run scripts via `pnpm --filter @workspace/scripts run <script>`. Scripts can import any workspace package (e.g., `@workspace/db`) by adding it as a dependency in `scripts/package.json`.
