#!/usr/bin/env bash
set -Eeuo pipefail
set +x
umask 077

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "pg_dump chưa được cài trong Shell." >&2
  exit 1
fi

root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$root_dir/generated-artifacts"
export_dir="$(mktemp -d "$root_dir/generated-artifacts/cpanel-db-export-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")"
chmod 700 "$export_dir"

dump_one() {
  local file_name="$1"
  local label="$2"
  local connection_string
  local partial_file="$export_dir/$file_name.sql.partial"

  read -r -s -p "Connection string — $label (được ẩn): " connection_string
  printf '\n'
  if [[ -z "$connection_string" ]]; then
    echo "Connection string trống; dừng xuất." >&2
    exit 1
  fi

  export DB_EXPORT_URL="$connection_string"
  export DB_EXPORT_FILE="$partial_file"
  unset connection_string

  if node --input-type=module <<'NODE'
import { spawnSync } from "node:child_process";

const raw = process.env.DB_EXPORT_URL;
let url;
try {
  url = new URL(raw);
} catch {
  console.error("Connection string không hợp lệ; cần dạng postgres:// hoặc postgresql://.");
  process.exit(2);
}

if (!["postgres:", "postgresql:"].includes(url.protocol)) {
  console.error("Chỉ hỗ trợ connection string PostgreSQL.");
  process.exit(2);
}

if ((raw.match(/postgres(?:ql)?:\/\//g) ?? []).length !== 1) {
  console.error("Connection string bị dán lặp. Hãy nhập đúng một chuỗi nguyên bản.");
  process.exit(2);
}

const database = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
if (!url.hostname || !database) {
  console.error("Connection string phải có host và tên database.");
  process.exit(2);
}

const sslMode = url.searchParams.get("sslmode");
const validSslModes = ["disable", "allow", "prefer", "require", "verify-ca", "verify-full"];
if (sslMode && !validSslModes.includes(sslMode)) {
  console.error("Connection string có sslmode không hợp lệ hoặc bị dán dính. Nhập nguyên một URL, không tự nối thêm sslmode.");
  process.exit(2);
}

const env = { ...process.env };
delete env.DB_EXPORT_URL;
delete env.DB_EXPORT_FILE;
env.PGHOST = url.hostname;
env.PGPORT = url.port || "5432";
env.PGDATABASE = database;
if (url.username) env.PGUSER = decodeURIComponent(url.username);
if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);

const queryEnvironment = {
  sslmode: "PGSSLMODE",
  sslrootcert: "PGSSLROOTCERT",
  sslcert: "PGSSLCERT",
  sslkey: "PGSSLKEY",
  application_name: "PGAPPNAME",
  connect_timeout: "PGCONNECT_TIMEOUT",
  target_session_attrs: "PGTARGETSESSIONATTRS",
  options: "PGOPTIONS",
};
for (const [queryKey, envKey] of Object.entries(queryEnvironment)) {
  const value = url.searchParams.get(queryKey);
  if (value) env[envKey] = value;
}

const result = spawnSync(
  "pg_dump",
  [
    "--no-owner",
    "--no-privileges",
    "--format=plain",
    `--file=${process.env.DB_EXPORT_FILE}`,
  ],
  { env, stdio: "inherit" },
);
if (result.error) {
  console.error("Không thể chạy pg_dump.");
  process.exit(1);
}
process.exit(result.status ?? 1);
NODE
  then
    mv "$partial_file" "$export_dir/$file_name.sql"
    chmod 600 "$export_dir/$file_name.sql"
    echo "Đã xuất $file_name.sql"
  else
    rm -f "$partial_file"
    unset DB_EXPORT_URL DB_EXPORT_FILE
    echo "Xuất thất bại ở nguồn: $label. Không tạo file hoàn chỉnh." >&2
    exit 1
  fi

  unset DB_EXPORT_URL DB_EXPORT_FILE
}

dump_one "app-development" "DATABASE_URL của ứng dụng — Development"
dump_one "app-production" "DATABASE_URL của ứng dụng — Published/Production"
dump_one "replit-database-development" "Replit Database — Development"
dump_one "replit-database-production" "Replit Database — Published/Production"

echo
echo "Hoàn tất. Các file SQL riêng nằm trong:"
echo "$export_dir"
echo "Chỉ nhập từng file vào database PostgreSQL riêng, trống trên cPanel."
