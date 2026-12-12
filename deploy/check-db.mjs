// Checks that DATABASE_URL is reachable before the app starts.
// Retries for a while (the database container may still be starting), with a
// connection timeout so a wrong host never hangs the container silently.
import { createRequire } from "node:module";

const require = createRequire("/app/lib/db/package.json");
const pg = require("pg");

const url = process.env.DATABASE_URL;
const attempts = Number(process.env.DB_WAIT_ATTEMPTS ?? 12);
const delayMs = 5000;

function describe(error) {
  const code = error?.code ?? "";
  switch (code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "Không tìm thấy máy chủ cơ sở dữ liệu (sai tên host trong DATABASE_URL, hoặc app và database không cùng mạng Docker). Trên Dokploy hãy dùng 'Internal Connection URL' của database.";
    case "ECONNREFUSED":
      return "Máy chủ database từ chối kết nối (sai cổng, hoặc database chưa chạy).";
    case "ETIMEDOUT":
    case "CONNECT_TIMEOUT":
      return "Hết thời gian chờ kết nối database (host/cổng không truy cập được từ container, hoặc bị tường lửa chặn).";
    case "28P01":
    case "28000":
      return "Sai tên đăng nhập hoặc mật khẩu database trong DATABASE_URL.";
    case "3D000":
      return "Tên database trong DATABASE_URL không tồn tại.";
    default:
      if (/ssl/i.test(String(error?.message))) return "Lỗi SSL khi kết nối database (thử thêm hoặc bỏ '?sslmode=require' trong DATABASE_URL).";
      return "Không kết nối được database.";
  }
}

function redact(value) {
  try {
    const u = new URL(value);
    if (u.password) u.password = "****";
    return u.toString();
  } catch {
    return "(DATABASE_URL không đúng định dạng postgres://user:password@host:5432/dbname)";
  }
}

let lastError;
for (let i = 1; i <= attempts; i++) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 8000 });
  const timer = setTimeout(() => client.end().catch(() => {}), 15000);
  try {
    await client.connect();
    await client.query("select 1");
    clearTimeout(timer);
    await client.end();
    console.log(`==> Đã kết nối database: ${redact(url)}`);
    process.exit(0);
  } catch (error) {
    clearTimeout(timer);
    await client.end().catch(() => {});
    if (String(error?.message).includes("timeout")) error.code ??= "CONNECT_TIMEOUT";
    lastError = error;
    console.error(`[${i}/${attempts}] ${describe(error)} (${error?.code ?? ""} ${error?.message ?? error})`);
    if (["28P01", "28000", "3D000"].includes(error?.code)) break;
    if (i < attempts) await new Promise((r) => setTimeout(r, delayMs));
  }
}

console.error("");
console.error("LỖI: Không kết nối được cơ sở dữ liệu, ứng dụng dừng lại.");
console.error(`  ${describe(lastError)}`);
console.error(`  DATABASE_URL đang dùng: ${redact(url)}`);
process.exit(1);
