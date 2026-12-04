# Triển khai ParkOS lên Dokploy (Docker)

Một container duy nhất chạy API Express và phục vụ luôn giao diện portal (React) đã build.
Cổng mặc định: **8080**. Kiểm tra sức khỏe: `GET /api/healthz`.

## Cách 1: Build Type = Dockerfile (khuyến nghị)

1. Trong Dokploy tạo **Database → PostgreSQL** (bản 16). Ghi lại *Internal Connection URL*.
2. Tạo **Application**, nguồn GitHub `Lalawo/Parking`, nhánh mặc định.
3. **Build Type**: `Dockerfile`, Docker File: `Dockerfile`, Docker Context Path: `.`
4. **Environment**:

   | Biến | Giá trị |
   |---|---|
   | `DATABASE_URL` | Internal Connection URL của PostgreSQL ở bước 1 |
   | `SESSION_SECRET` | chuỗi ngẫu nhiên ≥ 32 ký tự (vd. `openssl rand -base64 48`) |
   | `PORT` | `8080` (có sẵn trong image, có thể bỏ qua) |

5. **Domains**: thêm tên miền, Container Port = `8080`, bật HTTPS nếu muốn.
6. Deploy. Khi khởi động, container tự áp schema cơ sở dữ liệu (`drizzle-kit push`).
   Đặt `DB_PUSH_ON_START=0` nếu muốn tự quản lý schema.

## Cách 2: Build Type = Docker Compose

Dùng `docker-compose.yml` ở thư mục gốc (app + PostgreSQL). Cần đặt `POSTGRES_PASSWORD` và `SESSION_SECRET`.

## Tạo tài khoản quản trị đầu tiên

Bản production không có nút "portal kiểm thử". Khi cơ sở dữ liệu còn trống, gọi một lần:

```sh
curl -X POST https://<ten-mien>/api/auth/bootstrap \
  -H "x-bootstrap-secret: <SESSION_SECRET>" \
  -H "content-type: application/json" \
  -d '{"name":"Quản trị","email":"admin@vidu.vn","password":"<mật khẩu ≥ 12 ký tự>"}'
```

Kết quả `{"created":true,...}` → đăng nhập tại `/login` bằng email và mật khẩu đó (vai trò Super Admin).
Lệnh chỉ chạy được khi chưa có người dùng nào; lần sau trả về 409.

## Thay đổi schema có thể mất dữ liệu

`drizzle-kit push` khi khởi động sẽ dừng lại (container không lên) nếu thay đổi schema có nguy cơ mất dữ liệu.
Khi đó sao lưu DB, rồi chạy trong container: `pnpm --filter @workspace/db run push-force`.

## Container dừng hoặc không lên

Khi khởi động, container in `==> Kiểm tra kết nối database` và thử kết nối 12 lần (mỗi lần tối đa 8 giây, cách nhau 5 giây).
Nếu không được, nó dừng với dòng `LỖI: ...` giải thích nguyên nhân (sai host, sai mật khẩu, sai tên database, hết thời gian chờ).
Thường gặp nhất: dùng External URL thay vì **Internal Connection URL**, hoặc copy thiếu mật khẩu.
