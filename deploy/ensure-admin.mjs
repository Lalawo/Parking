// Creates the first Super Admin from ADMIN_EMAIL / ADMIN_PASSWORD (optional ADMIN_NAME)
// when the database has no Super Admin yet. Never changes an existing account.
import { createRequire } from "node:module";
import { randomBytes, scryptSync } from "node:crypto";

const email = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? "";
const name = (process.env.ADMIN_NAME ?? "").trim() || "Quản trị hệ thống";

if (!email && !password) process.exit(0);

const tag = "==> Tài khoản Super Admin:";
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error(`${tag} KHÔNG tạo - ADMIN_EMAIL trống hoặc không đúng định dạng email.`);
  process.exit(0);
}
if (password.length < 12) {
  console.error(`${tag} KHÔNG tạo - ADMIN_PASSWORD phải có ít nhất 12 ký tự (hiện có ${password.length}).`);
  process.exit(0);
}

const require = createRequire("/app/lib/db/package.json");
const pg = require("pg");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });

try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(824761903)");
  const admins = await client.query("SELECT email FROM users WHERE role = 'super_admin' LIMIT 1");
  if (admins.rowCount > 0) {
    await client.query("ROLLBACK");
    console.log(`${tag} đã có sẵn (${admins.rows[0].email}), không thay đổi gì. Có thể xóa ADMIN_PASSWORD khỏi Environment.`);
  } else {
    const existing = await client.query("SELECT role FROM users WHERE email = $1", [email]);
    if (existing.rowCount > 0) {
      await client.query("ROLLBACK");
      console.error(`${tag} KHÔNG tạo - email ${email} đã thuộc một tài khoản khác (vai trò ${existing.rows[0].role}). Hãy dùng email khác.`);
    } else {
      const salt = randomBytes(16).toString("hex");
      const hash = `scrypt:v1:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
      const created = await client.query(
        "INSERT INTO users (name, email, password_hash, role, status) VALUES ($1, $2, $3, 'super_admin', 'active') RETURNING id",
        [name, email, hash],
      );
      await client.query(
        "INSERT INTO api_audit_logs (actor_user_id, action, resource, outcome) VALUES ($1, 'BOOTSTRAP', 'auth', 'success')",
        [created.rows[0].id],
      );
      await client.query("COMMIT");
      console.log(`${tag} ĐÃ TẠO ${email}. Đăng nhập tại /login, để trống ô MFA.`);
    }
  }
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`${tag} lỗi khi tạo tài khoản: ${error?.message ?? error}`);
} finally {
  await client.end().catch(() => {});
}
