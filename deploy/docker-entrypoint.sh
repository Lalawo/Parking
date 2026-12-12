#!/bin/sh
set -e

if [ -z "$DATABASE_URL" ]; then
  echo "LỖI: Chưa đặt biến môi trường DATABASE_URL (postgres://user:password@host:5432/dbname)." >&2
  exit 1
fi
if [ -z "$SESSION_SECRET" ] || [ "${#SESSION_SECRET}" -lt 32 ]; then
  echo "LỖI: SESSION_SECRET chưa đặt hoặc ngắn hơn 32 ký tự." >&2
  exit 1
fi

echo "==> Kiểm tra kết nối database"
node /app/deploy/check-db.mjs

if [ "$DB_PUSH_ON_START" = "1" ]; then
  echo "==> Áp schema database (drizzle-kit push)"
  # stdin is closed, so drizzle-kit never waits on a prompt: if a change would
  # lose data or needs a rename decision, it aborts instead.
  # drizzle-kit can exit 0 on failure, so its output is checked too.
  set +e
  out=$(cd /app/lib/db && timeout "${DB_PUSH_TIMEOUT:-180}" ./node_modules/.bin/drizzle-kit push --config ./drizzle.config.ts < /dev/null 2>&1)
  status=$?
  set -e
  printf '%s\n' "$out" | grep -v 'Pulling schema from database' || true
  if [ $status -eq 124 ]; then
    echo "LỖI: Áp schema quá ${DB_PUSH_TIMEOUT:-180} giây, ứng dụng dừng lại." >&2
    exit 1
  fi
  if [ $status -ne 0 ] || ! printf '%s' "$out" | grep -qE 'Changes applied|No changes detected'; then
    if printf '%s' "$out" | grep -qiE 'data loss|data-loss|rename|created or renamed'; then
      echo "CẢNH BÁO: Thay đổi schema cần xác nhận (có thể mất dữ liệu hoặc đổi tên cột/bảng), nên chưa áp." >&2
      echo "  Ứng dụng vẫn khởi động với schema hiện tại. Sao lưu database rồi chạy trong container:" >&2
      echo "  cd /app/lib/db && ./node_modules/.bin/drizzle-kit push --force --config ./drizzle.config.ts" >&2
    else
      echo "LỖI: Áp schema database thất bại (xem log phía trên), ứng dụng dừng lại." >&2
      exit 1
    fi
  fi
fi

node /app/deploy/ensure-admin.mjs

# Optional demo data: DEMO_DATA=1 adds it once (marked [DEMO]), DEMO_DATA=remove deletes it.
node /app/deploy/seed-demo.mjs

echo "==> Khởi động ParkOS trên cổng ${PORT:-8080}"
exec node /app/artifacts/api-server/dist/index.mjs
