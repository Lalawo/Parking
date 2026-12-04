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

**Cách dễ nhất (không cần terminal):** trong Dokploy > Environment thêm

```
ADMIN_EMAIL=email-cua-ban@vidu.vn
ADMIN_PASSWORD=<mật khẩu ≥ 12 ký tự>
ADMIN_NAME=Tên hiển thị        # không bắt buộc
```

rồi Deploy lại. Khi khởi động, nếu chưa có Super Admin nào, container tạo tài khoản này và in
`==> Tài khoản Super Admin: ĐÃ TẠO ...`. Nếu đã có Super Admin, nó không thay đổi gì.
Đăng nhập tại `/login`, để trống ô MFA. Sau đó có thể xóa `ADMIN_PASSWORD` khỏi Environment.

**Cách khác (terminal):** khi cơ sở dữ liệu còn trống, gọi một lần:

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
Khi đó sao lưu DB, rồi chạy trong container: `cd /app/lib/db && ./node_modules/.bin/drizzle-kit push --force --config ./drizzle.config.ts`.

## Container dừng hoặc không lên

Khi khởi động, container in `==> Kiểm tra kết nối database` và thử kết nối 12 lần (mỗi lần tối đa 8 giây, cách nhau 5 giây).
Nếu không được, nó dừng với dòng `LỖI: ...` giải thích nguyên nhân (sai host, sai mật khẩu, sai tên database, hết thời gian chờ).
Thường gặp nhất: dùng External URL thay vì **Internal Connection URL**, hoặc copy thiếu mật khẩu.

## Gói hosting nhỏ (1 vCPU, 2 GB RAM, 3 GB ổ)

Image đã được tối ưu: build nhiều tầng, chỉ giữ API đã bundle, portal tĩnh và công cụ áp schema (khoảng 350 MB thay vì 1 GB).
App chạy rảnh dùng khoảng 65 MB RAM. Các biến có thể chỉnh:

| Biến | Mặc định trong image | Ý nghĩa |
|---|---|---|
| `NODE_OPTIONS` | `--max-old-space-size=384` | Giới hạn bộ nhớ heap của Node (MB) |
| `DB_POOL_MAX` | `8` | Số kết nối PostgreSQL tối đa của app |
| `WEBHOOK_POLL_INTERVAL_MS` | `15000` | Chu kỳ quét hàng đợi webhook |
| `LOG_LEVEL` | `info` | Đặt `warn` để giảm log |

Trong Dokploy: Advanced > Resources đặt Memory Limit cho app khoảng 512 MB; thường xuyên dọn image cũ
(Settings > Server > Clean unused images / Docker cleanup) để không đầy 3 GB.
