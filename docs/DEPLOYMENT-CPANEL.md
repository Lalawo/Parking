# cPanel deployment requirements

This project has a static React/Vite frontend and a separate Node.js/Express API
that uses PostgreSQL. cPanel must support both static Apache hosting and a
continuously running Node.js application (Node 24 or compatible). PostgreSQL
must be reachable from the API host. A cPanel account that only supports PHP
and MySQL cannot run this application as-is.

## Domain layout

The simplest arrangement is one HTTPS domain with `/api` reverse-proxied to
the Node API. If cPanel cannot proxy `/api`, use a separate HTTPS API subdomain
and build the frontend with `VITE_API_BASE_URL=https://api.example.com`.
`VITE_API_BASE_URL` is a build-time setting; rebuild the frontend when it
changes. It must be the API origin, without a trailing `/api`.

The included `.htaccess` file provides SPA fallback for deep links such as
`/super-admin/dashboard`. It does not proxy `/api` to Node.

## Build and run

- Build the frontend with `BASE_PATH=/` and the selected
  `VITE_API_BASE_URL`; copy `artifacts/parking-platform/dist/public/*` to the
  domain's document root.
- Build the API with `pnpm --filter @workspace/api-server run build`.
- Run `node --enable-source-maps artifacts/api-server/dist/index.mjs` as the
  cPanel Node application, with `NODE_ENV=production` and cPanel's `PORT`.
- Configure `DATABASE_URL` and a strong `SESSION_SECRET` in the Node
  application's environment. Never put these values in frontend build
  variables or committed files.
- Set `PUBLIC_APP_URL=https://example.com` for the browser return destination
  and MoMo callbacks when the frontend and API share one origin. If the API has
  a separate HTTPS subdomain, also set `PUBLIC_API_URL=https://api.example.com`;
  MoMo redirects back to `PUBLIC_APP_URL` and sends its IPN to `PUBLIC_API_URL`.
- Configure provider credentials only after provider sandbox callbacks and
  payment reconciliation are tested.

## Before go-live

- Import the intended Production PostgreSQL dump into a new, empty cPanel
  database; do not merge Development data into Production.
- Confirm that cPanel permits the Node version, long-running app process,
  environment variables, HTTPS and PostgreSQL network access. These depend on
  the hosting plan and are not verified from this repository.
- The repo currently has Drizzle schema-push commands but no versioned
  migration workflow for an external database. Importing a matching full
  schema/data dump is required until that migration workflow is established.
- VNPay and SePay are not implemented; MoMo is implemented but requires
  external-domain and sandbox verification. Hardware adapters, offline Local
  Core, production backup/restore, and mock-backed legacy pages also need
  separate acceptance checks before representing the full platform as live.
