#!/usr/bin/env sh
# One-shot local development setup for ParkOS (development database only).
# Usage: DATABASE_URL=postgres://user:pass@localhost:5432/parkos sh scripts/dev-setup.sh
set -e
: "${DATABASE_URL:?Set DATABASE_URL to a development PostgreSQL database}"
export NODE_ENV=development
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
echo "==> Installing dependencies"
pnpm install
echo "==> Applying database schema (drizzle push)"
pnpm --filter @workspace/db run push-force
echo "==> Seeding development data"
pnpm --filter @workspace/scripts run seed-parking
pnpm --filter @workspace/scripts run seed-enterprise
pnpm --filter @workspace/api-server run seed:simulated-transactions
pnpm --filter @workspace/api-server run seed:portal-development-data
pnpm --filter @workspace/api-server run seed:local-operator-lot
echo "==> Done. Start the API and the portal:"
echo "    PORT=8080 SESSION_SECRET=<random-32+chars> pnpm --filter @workspace/api-server run dev"
echo "    PORT=5173 BASE_PATH=/ pnpm --filter @workspace/parking-platform run dev"
echo "Open http://localhost:5173/login and use the test-portal buttons (development only)."
