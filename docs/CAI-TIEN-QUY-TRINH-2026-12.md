# Cải tiến quy trình: tạo đối tác, tạo bãi giữ xe, vận hành giữ xe tại bãi (đợt 2, 12/2026)

Tài liệu này mô tả các thay đổi của đợt 2, tiếp nối `docs/HOAN-THIEN-2026-12.md`.
Mục tiêu: một đối tác mới có thể đi trọn chuỗi **tạo đối tác → đăng ký bãi → duyệt bãi → nhận xe vào → thu tiền → cho xe ra** mà không bị kẹt ở bước nào.

## 1. Quy trình chuẩn sau cải tiến

| Bước | Ai làm | Màn hình | Kết quả |
|---|---|---|---|
| 1. Tạo đối tác | Super Admin | Đối tác → **Thêm đối tác** (wizard 5 bước) | Hồ sơ + liên hệ chính + tài khoản Partner Admin + hợp đồng, có thể kích hoạt ngay |
| 2. Đăng ký bãi | Partner Admin (hoặc Super Admin) | Bãi xe của đối tác → **Đăng ký bãi mới** | Bãi ở trạng thái chờ duyệt, đã có sẵn cổng cho từng làn vào/ra |
| 3. Duyệt bãi | Super Admin | Phê duyệt bãi | Cấp mã bãi `LOT-000123` (lưu vào hệ thống), bãi chuyển sang hoạt động |
| 4. Chuẩn bị vận hành | Partner Admin / Site Admin | Bảng **Sẵn sàng vận hành** | Thấy ngay còn thiếu gì: biểu giá, quản lý bãi, nhân viên làn |
| 5. Xe vào | Nhân viên / Site Admin | Xe vào | Ghi nhận xe, tạo phiên gửi xe ngay |
| 6. Xe ra | Nhân viên / Site Admin | Xe ra | Tìm biển số → báo giá theo biểu giá → thu tiền → cấp quyền ra → xác nhận barie mở → xác nhận xe đã qua |

## 2. Tạo đối tác

Trước đây: một form chỉ có placeholder, không kiểm tra dữ liệu, không tạo tài khoản cho đối tác, phải tự đi nhiều màn hình khác để bổ sung.

Bây giờ (`pages/super-admin/partner-onboarding-wizard.tsx`, API `POST /api/partners/onboard`):

- Wizard 5 bước: Hồ sơ pháp lý → Liên hệ chính → Tài khoản quản trị → Hợp đồng → Xác nhận.
- Mọi trường có nhãn, dấu bắt buộc, gợi ý và thông báo lỗi tiếng Việt ngay dưới trường (mã số thuế 10/13 số, số điện thoại, email, hoa hồng 0–100%, ngày hợp đồng).
- Kiểm tra trùng mã số thuế, mã đối tác, email đăng nhập, mã hợp đồng trước khi lưu; lỗi được đưa về đúng bước chứa trường sai.
- Tất cả được lưu trong **một giao dịch**: không còn tình trạng tạo dở dang (có đối tác nhưng thiếu liên hệ/tài khoản).
- Tùy chọn tạo tài khoản Partner Admin (có nút tạo mật khẩu ngẫu nhiên), tùy chọn ghi hợp đồng đầu tiên, tùy chọn **kích hoạt ngay**.
- Màn hình hoàn tất liệt kê các bước tiếp theo (kích hoạt, gửi thông tin đăng nhập, tạo bãi, duyệt bãi).

## 3. Tạo và duyệt bãi giữ xe

- **Tự tạo cổng theo số làn** (`lib/lot-lanes.ts`): khi tạo bãi, sửa số làn hoặc duyệt bãi, hệ thống tự tạo cổng `Làn vào n` / `Làn ra n` với mã làn `<bãi>:entry:n`, `<bãi>:exit:n`, và gắn bộ điều khiển barie (vận hành thủ công) cho mỗi làn ra. Trước đây bãi mới không có cổng nên nhân viên không thể nhận xe. Bãi cũ được bổ sung tự động khi khởi động máy chủ.
- **Mã bãi thật**: trước đây màn hình duyệt hiển thị mã `LOT-xxxxxx` ngẫu nhiên, không lưu. Nay mã `LOT-000123` được lưu ở cột `site_code` khi duyệt và hiển thị ở mọi nơi.
- **Điều kiện duyệt**: chỉ Super Admin được đổi trạng thái bãi; không duyệt được bãi khi đối tác chưa kích hoạt (báo lỗi rõ ràng); từ chối phải ghi lý do ≥ 8 ký tự và đối tác nhìn thấy lý do này.
- **Lỗi hiển thị cho người dùng**: trước đây duyệt/từ chối lỗi thì im lặng; nay có thông báo lỗi.
- **Bảng "Sẵn sàng vận hành"** (`components/lot-readiness.tsx`, API `GET /api/parking-lots/:id/readiness`): đối tác đã kích hoạt, bãi đã duyệt, làn đã có cổng, có biểu giá, có quản lý bãi, có nhân viên làn. Hiển thị ở màn hình duyệt bãi, danh sách bãi của Super Admin và của đối tác.
- **Partner Admin tự đăng ký bãi** (`pages/partner/parking-lots-live.tsx`): form có kiểm tra dữ liệu, theo dõi trạng thái duyệt, xem lý do từ chối.
- Sửa lỗi: tạo bãi trả về phản hồi rỗng (do bộ lọc phạm vi bãi), khiến giao diện báo lỗi dù bãi đã được tạo.
- Sửa lỗi: Partner Admin chưa có bãi nào thì không thể đăng ký bãi đầu tiên (bị chặn theo tỉnh/thành).

## 4. Vận hành giữ xe tại bãi

Các lỗi làm kẹt quy trình đã được sửa:

| Lỗi | Sửa |
|---|---|
| Nhân viên bấm ghi nhận xe vào bị 403 | Cho phép nhân viên và Site Admin ghi sự kiện làn của bãi mình (vẫn kiểm tra làn được giao) |
| Xe vào xong nhưng cổng ra báo "phiên xe chưa đồng bộ", không báo giá/thu tiền được | Khi máy chủ chạy một khối (không cấu hình `PARKOS_CLOUD_BASE_URL`), sự kiện xe vào tạo phiên gửi xe ngay trong cùng yêu cầu |
| Cổng ra không thấy xe đã vào từ làn vào | Làn ra liệt kê mọi xe đang gửi của bãi |
| Thu tiền bị 403 "Select an assigned lane" | Màn hình xe ra gửi kèm mã làn đang chọn |
| Không có cổng ra để cấp quyền ra | Tự tạo cổng + barie cho từng làn ra (mục 3) |
| Mỗi xe ra đều phải chờ quản lý bãi duyệt, kể cả đã trả đủ tiền | Phiên **đã thanh toán đủ và được hệ thống xác minh** thì quyền ra được duyệt tự động; xe chưa trả đủ/ngoại lệ vẫn cần quản lý duyệt. Tắt bằng biến môi trường `EXIT_AUTO_APPROVE_PAID=false` |
| Xe đã ra vẫn nằm trong danh sách ở cổng ra | Ẩn xe có phiên đã kết thúc |
| Site Admin vào màn hình Xe vào/Xe ra thấy "Chưa có làn được phân công" | Tài khoản không giới hạn làn được làm việc ở mọi làn của bãi (đúng quy tắc của máy chủ) |
| Nhân viên được giao làn nhưng menu trống, "Không có quyền truy cập" | Phân quyền làn chỉ thu hẹp màn hình làn, không khóa cả cổng thông tin |
| Hộp thoại `prompt` của trình duyệt để nhập lý do | Thay bằng hộp thoại trong ứng dụng có kiểm tra độ dài (áp dụng cho thu tiền mặt, cấp quyền ra, duyệt thẻ, duyệt khuyến mãi, tài khoản, nhật ký hệ thống) và có sẵn nội dung mặc định cho thao tác thường ngày |

Nhãn trạng thái quyền ra hiển thị bằng tiếng Việt (chờ duyệt, đã duyệt, barie đã mở, hoàn tất…).

## 5. Đã kiểm thử

- Chạy thật trên trình duyệt: tạo đối tác bằng wizard; Partner Admin đăng ký bãi; duyệt bãi (cả trường hợp bị chặn vì đối tác chưa kích hoạt); xe vào → báo giá 20.000 đ theo biểu giá → thu tiền mặt → cấp quyền ra → barie mở → xe đã qua, cho cả vai trò nhân viên và Site Admin.
- Quét lại 154 màn hình của 5 vai trò: không còn lỗi API hay lỗi trang (ngoại trừ cảnh báo từ khung Google Maps bên thứ ba).
- `tsc --noEmit` cho API và web: sạch. Build production web: thành công.
- `test:security` 20/20, `test:local-core` 32/32, bộ kiểm thử tích hợp HTTP `api-access.integration.test.mjs`: đạt.
- Chưa chạy: bộ kiểm thử trình duyệt `tests/portal-access.browser.test.mjs`.

## 6. Lưu ý khi triển khai

- Chạy `pnpm --filter @workspace/db run push` (hoặc `scripts/dev-setup.sh`) để thêm cột `parking_lots.site_code`.
- Thư mục `artifacts/api-server/data/` (SQLite của Local Core) không còn nằm trong gói: bản cũ chứa hàng trăm sự kiện thử nghiệm tồn đọng. Hệ thống tự tạo lại file khi chạy.
- Tài khoản đăng nhập giữ danh sách làn từ lúc đăng nhập; sau khi đổi phân quyền làn, nhân viên cần đăng nhập lại.
- Barie tự tạo ở trạng thái "vận hành thủ công, ngoại tuyến" cho tới khi kết nối Device Gateway; khi có thiết bị thật, gắn thiết bị vào cổng ở màn hình thiết bị.
