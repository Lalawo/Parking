# ParkOS — đợt hoàn thiện tháng 12/2026

Phạm vi: rà soát toàn bộ 5 portal (Super Admin, Partner, Site Admin, Operator/Staff, Kỹ thuật), 139 route màn hình, API Express và dữ liệu PostgreSQL. Mỗi màn hình được mở tự động bằng trình duyệt với tài khoản đúng vai trò để ghi lại lỗi API, lỗi JavaScript và dữ liệu giả.

## Chạy thử cục bộ

```sh
DATABASE_URL=postgres://user:pass@localhost:5432/parkos sh scripts/dev-setup.sh
# API
DATABASE_URL=... SESSION_SECRET=<chuỗi ngẫu nhiên ≥32 ký tự> PORT=8080 NODE_ENV=development pnpm --filter @workspace/api-server run dev
# Portal
PORT=5173 BASE_PATH=/ pnpm --filter @workspace/parking-platform run dev
```

Mở `http://localhost:5173/login`, dùng các nút "portal kiểm thử" (chỉ có ở môi trường development).

## Lỗi đã sửa

| Nhóm | Vấn đề | Cách sửa |
|---|---|---|
| Xác thực | Hơn 300 lời gọi `fetch("/api/...")` trong portal không gửi token → nhiều màn hình (danh mục model thiết bị, điều chỉnh giao dịch, ca thu ngân, thiết bị…) trả 401 | `src/lib/authenticated-fetch.ts`: tự gắn `Authorization: Bearer` cho mọi request `/api` cùng origin |
| Phân quyền | Partner Dashboard bị 403 | Cho `partner_admin` đọc `/dashboard/partner` (route đã tự giới hạn theo đối tác) |
| Phân quyền | Màn hình xe vào/ra, sơ đồ làn của Site Admin & nhân viên bị 403 khi tải làn | Cho `lot_admin`, `staff` quyền **đọc** `parking-gates` trong bãi được gán |
| Phân quyền | Nhân viên không xem được trạng thái Local Core trên màn hình vào/ra | Cho `staff` đọc `/local-core/status` |
| Phân quyền | Kỹ thuật viên bị 403 ở `portal-access/me` (18 màn hình) và danh sách bãi ở Xuất dữ liệu | Cho phép GET, lọc bãi theo installation được gán |
| Luồng xe ra | Nhân viên bị chặn khi **báo giá** phiên xe → không hoàn tất được xe ra | Cho `staff` gọi `POST /parking-sessions/:id/quote` |
| Ticket hỗ trợ | Danh sách hiển thị ticket nhưng mở chi tiết lại 403 | Đồng bộ điều kiện xem chi tiết với điều kiện danh sách |
| Super Admin | Tạo/sửa biểu giá luôn lỗi 400 (form gửi `null` cho giá không áp dụng) | API chấp nhận `null`, thông báo lỗi dễ đọc |
| Thiếu API | Màn hình Dự án lắp đặt (Kỹ thuật) gọi API chưa tồn tại (404) | Thêm `routes/installation-projects.ts`: danh sách, tạo, cập nhật, mốc tiến độ, lịch sử, người phụ trách |
| Card & Pass | Super Admin gọi API tùy chọn thông báo chỉ dành cho Site Admin (403) | Chỉ tải tùy chọn này cho Site Admin |

## Lỗ hổng phạm vi dữ liệu đã chặn

- `PUT /parking-lots/:id`: tài khoản đối tác/bãi không được chuyển bãi sang đối tác khác; đối tác không được tạo bãi cho đối tác khác.
- `POST/PUT/DELETE /pricing`: chỉ quản lý biểu giá của bãi thuộc phạm vi; biểu giá toàn mạng lưới chỉ Super Admin.
- `zones`, `vehicles/blacklist`: kiểm tra bãi trước khi sửa/xóa.

## Nghiệp vụ được hoàn thiện

- **Phí gửi xe tính theo biểu giá thật**: trước đây phí cố định trong code (5.000/15.000/25.000 đ/giờ) và bỏ qua mọi biểu giá cấu hình. Nay chọn quy tắc theo thứ tự: riêng của bãi → toàn mạng lưới, đúng loại xe → "mọi loại", mặc định, theo giờ (có trần/ngày) hoặc theo ngày. Không có quy tắc thì dùng biểu giá dự phòng cũ.
- **Chặn xe vào**: xe nằm trong danh sách cảnh báo (toàn mạng hoặc của bãi) hoặc đang có lượt chưa kết thúc tại bãi sẽ bị từ chối với thông báo rõ ràng (áp dụng cho `parking-sessions`, `tickets/entry` và Local Core `events/entry`).

## Màn hình mới / viết lại (thay dữ liệu giả hoặc chỉ-đọc)

| Portal | Menu | Trước | Sau |
|---|---|---|---|
| Site Admin | Biểu giá & quy tắc (Pricing Profiles, Giá giờ/ngày, Giá vé tháng, Nhóm phương tiện) | Bảng chỉ đọc chung | `pages/lot/site-pricing.tsx`: thêm/sửa/gỡ biểu giá của bãi, xem biểu giá toàn mạng để tham chiếu |
| Site Admin | Blacklist & VIP | Bảng chỉ đọc | `pages/lot/site-blacklist.tsx`: thêm/gỡ cảnh báo biển số, tìm kiếm, chống trùng |
| Kỹ thuật | Giám sát | 10 thiết bị cố định, số liệu `Math.random()` | Thiết bị, trạng thái, online lần cuối, sự kiện 24h và heartbeat gateway thật |
| Kỹ thuật | Bảo trì | Phiếu bảo trì cứng trong code | Phiếu lưu qua Support Ticket API, gắn thiết bị, SLA theo ưu tiên |
| Kỹ thuật | Nâng cấp | Đề xuất cứng trong code | Đề xuất nâng cấp lưu thật, chi phí dự kiến, số thiết bị |
| Kỹ thuật | Nhật ký | Log cứng trong code | Sự kiện heartbeat/phiên bản/đồng bộ của Local Core được gán, lọc, xuất CSV |
| Partner | Danh sách xe | Phiên xe giả | Lượt xe thật của các bãi thuộc đối tác, công suất từng bãi, lọc, phân trang, xuất CSV |

## Kiểm thử đã chạy

- `pnpm run typecheck` toàn monorepo: đạt.
- `pnpm --filter @workspace/api-server run test:security`: 20/20 đạt.
- Build production: API (esbuild) và portal (Vite) đạt.
- Rà soát tự động 154 lượt màn hình × vai trò: không còn request API lỗi 4xx/5xx. Lỗi duy nhất còn lại đến từ iframe Google Maps bên thứ ba ở trang bản đồ.
- Kịch bản end-to-end qua API: gán làn → nhân viên cho xe vào → chặn xe trùng và xe bị cảnh báo → báo giá theo biểu giá bãi → xe ra tiền mặt → xác nhận thu tiền.
- Kiểm thử form bằng trình duyệt: tạo biểu giá, thêm blacklist, tạo phiếu bảo trì, mở giám sát và danh sách xe đối tác.

## Còn lại (cần thông tin/thiết bị thật)

- Một số menu Site Admin vẫn là bảng tra cứu chỉ đọc theo thiết kế (khu vực do Super Admin quản lý tập trung; thời gian miễn phí và giá ngày lễ chưa có mô hình dữ liệu).
- Tích hợp thiết bị thật (camera/barrier theo hãng), cổng thanh toán (MoMo cần khóa thật), Local Core offline chạy độc lập: cần thiết bị và thông tin nhà cung cấp.
- Bộ test tích hợp HTTP (`test:security:http`) chạy rất lâu (>15 phút); fixture của test ưu đãi đã cập nhật theo cách tính phí mới.
