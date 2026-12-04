#!/bin/sh
set -e

: "${DATABASE_URL:?DATABASE_URL is required (postgres://user:password@host:5432/dbname)}"
if [ -z "$SESSION_SECRET" ] || [ "${#SESSION_SECRET}" -lt 32 ]; then
  echo "SESSION_SECRET is required and must be at least 32 characters." >&2
  exit 1
fi

if [ "$DB_PUSH_ON_START" = "1" ]; then
  echo "==> Applying database schema (drizzle-kit push)"
  # Non-interactive: if a change would lose data, drizzle-kit stops instead of asking.
  # Review such changes and run `pnpm --filter @workspace/db run push-force` manually.
  (cd /app && pnpm --filter @workspace/db run push < /dev/null)
fi

echo "==> Starting ParkOS on port ${PORT:-8080}"
exec node --enable-source-maps /app/artifacts/api-server/dist/index.mjs
