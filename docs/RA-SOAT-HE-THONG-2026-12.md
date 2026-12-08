# Rà soát toàn hệ thống (08/12/2026)

Phạm vi: mã nguồn trên nhánh deploy sau PR 7, toàn bộ menu và màn hình của 7 portal, mô hình bãi (Parking Model), phần mã dư.

## 1. Bấm thử mọi mục menu

Mỗi mục menu được mở trên trình duyệt với tài khoản của từng vai trò (công tắc "Card & Pass" bật cho Đối tác, Site Admin, nhân viên, kỹ thuật). Kiểm tra: không lỗi API (4xx, 5xx), không lỗi JavaScript, không trang "đang xây dựng" hay "không tìm thấy", trang có nội dung và đúng một mục menu được tô sáng.

| Portal | Số mục | Kết quả |
|---|---|---|
| Super Admin | 258 | Đạt sau khi sửa lỗi User Management (mục 3). Bản đồ trong "Partner Coverage" là khung nhúng bản đồ bên ngoài, lỗi chỉ xuất hiện khi chạy trong môi trường thử không có mạng. |
| Đối tác | 28 | Đạt (mục Data Export chỉ hiện khi Super Admin cấp quyền Parking 360) |
| Site Admin | 66 | Đạt |
| Nhân viên làn | 16 | Đạt |
| Kỹ thuật | 19 | Đạt |
| Khách hàng cá nhân | 6 | Đạt |
| Doanh nghiệp | 5 | Đạt |

Một số trang có thanh điều hướng nội bộ (ví dụ các tab của Cấu hình hệ thống, thanh công việc của nhân viên) nên trình kiểm tra thấy hai chỗ được đánh dấu "đang mở"; đây là đúng thiết kế, menu chính chỉ tô một mục.

## 2. Mô hình bãi (Parking Model)

**Vấn đề.** Danh sách MODE được định nghĩa ở sáu nơi tách rời: hằng số ở API (cấu hình bãi), bảng số làn riêng ở API (tạo bãi), form tạo bãi của Super Admin, form đăng ký bãi của Đối tác (luôn gán mô hình triển khai "một máy"), bộ kiểm tra khi nhập CSV, và trang "Mẫu cấu hình theo MODE" với dữ liệu cố định. Trong khi đó màn hình 5.1 Parking Model Management (dữ liệu gốc mới) lại trống và không nối với việc tạo bãi.

**Đã sửa.**

- Một nguồn duy nhất: `artifacts/api-server/src/lib/parking-model-rules.ts` (5 mô hình chuẩn, luật số làn) và `parking-models.ts` (đọc bản đã phát hành).
- Khi API chạy lần đầu, 5 mô hình chuẩn MODE_1 đến MODE_4 và CUSTOM được tạo sẵn ở trạng thái "Đã phát hành" trong 5.1 Parking Model Management, kèm mô tả, mô hình triển khai, kết nối, phần mềm tại bãi, lưu ý, quy trình vào, ra, thanh toán, ngoại lệ. Không ghi đè nếu Super Admin đã sửa.
- Form tạo bãi, sửa bãi (Super Admin), form đăng ký bãi (Đối tác), nhập CSV, bản đồ portfolio và Cấu hình bãi đều lấy danh sách từ API mới `GET /api/parking-lots/parking-models`, nên tên và mô tả Super Admin sửa ở 5.1 hiện ngay ở đó. Số làn của MODE_1 đến MODE_4 cố định theo mã để bãi đang chạy không bị sai cấu hình.
- Parking Model Detail / 360 có nút "Tạo bãi theo mô hình này", mở form tạo bãi đã điền sẵn MODE, số làn và mô hình triển khai.
- Bỏ trang "Mẫu cấu hình theo MODE" (`/super-admin/lot-templates`); đường dẫn cũ chuyển sang Parking Model List.

## 3. Lỗi đã sửa

- **User Management (Super Admin) bị trắng trang** khi trong hệ thống có tài khoản khách hàng cá nhân hoặc doanh nghiệp (khách tự đăng ký là có). Trang chỉ biết 6 vai trò nhân sự. Nay khách hàng hiện với nhãn riêng, có tab lọc, khóa và mở được nhưng không sửa ở đây (sửa trong Customer Management).
- **Đối tác đăng ký bãi** luôn bị gán mô hình triển khai "một máy tại bãi" dù chọn 4 làn. Nay chọn Parking Model, mô hình triển khai đi theo model.

## 4. Phần dư đã bỏ

| Phần | Lý do |
|---|---|
| Trang "Mẫu cấu hình theo MODE" và dữ liệu cố định của nó, kiểm thử đi kèm | Trùng với 5.1 Parking Model Management |
| Trang "Quản lý bãi xe" (`/lot/management`) | Không có trong menu, chỉ lặp lại các mục menu; đường dẫn cũ chuyển về Hồ sơ bãi (Site Admin) hoặc danh sách bãi (Đối tác) |
| `pages/super-admin/partners.tsx`, `pages/super-admin/pricing.tsx` | Bản cũ, đã được thay bằng `partners-directory.tsx` và `pricing-management.tsx` |
| `pages/lot/device-monitoring-panel.tsx`, `components/staff-demo-operations.tsx`, `lib/mock-data.ts`, `hooks/use-mobile.tsx` | Không trang nào dùng |
| 48 thành phần giao diện mẫu trong `components/ui` (gồm StatCard, StatusBadge cũ) | Không trang nào dùng |
| `api-server/src/seed-enterprise.ts` | Bản sao của `scripts/src/seed-enterprise.ts` |

Hàm khai báo menu `soon(...)` đổi tên thành `moduleScreen(...)` vì mọi mục đó đều đã có màn hình chạy thật.

## 5. Kiểm thử sau khi sửa

| Bộ | Kết quả |
|---|---|
| Kiểm tra kiểu toàn bộ workspace | Sạch |
| Build web bản production | Đạt |
| Kịch bản nghiệp vụ trên DB thật (thẻ, cấp, gán, quyền, vòng đời, cổng, đồng bộ, cổng khách hàng, menu thẻ) | 237/237 đạt |
| `test:security` (gồm luật số làn của Parking Model) | 32/32 đạt |
| `test:local-core` | 33/33 đạt |
| Seed không chạy ở production | 4/4 đạt |
| Tạo bãi từ Parking Model 360 trên trình duyệt | MODE_3 điền đúng 3 làn vào, 3 làn ra, mô hình Dự phòng (HA) |
| Đối tác đăng ký bãi theo Mode 2 trên trình duyệt | Bãi lưu MODE_2, 2 vào, 2 ra, Site Core + Edge, chờ duyệt |
| Mở lại toàn bộ menu 7 portal sau khi sửa | Không lỗi API, không lỗi JavaScript |

## 6. Còn lại, chưa đụng tới

- Khoảng 30 thư viện trong `parking-platform/package.json` (React Router, một số gói Radix UI, carousel, lịch, OTP…) không còn được mã nào dùng sau khi bỏ các thành phần mẫu. Chưa gỡ vì gỡ làm pnpm tính lại phiên bản Vite dùng chung với `mockup-sandbox` và làm hỏng kiểm tra kiểu ở đó; nên gỡ cùng lúc với việc quyết định giữ hay bỏ `mockup-sandbox`. Chúng không vào bản build vì không được import.
- `artifacts/mockup-sandbox` là công cụ dựng giao diện của Replit, không chạy trong bản deploy. Giữ lại vì có thể bạn vẫn dùng Replit; bỏ được nếu không cần.
- Bộ `test:security:http` trên GitHub vẫn đỏ ở các ca đã hỏng từ trước trên nhánh deploy (Support/NOC, giao dịch, phiên đăng nhập, thiết bị, dự án lắp đặt). Nên xử lý riêng.
- Parking Model mới (mã khác MODE_1…CUSTOM) tạo ở 5.1 hiện chỉ là hồ sơ thiết kế; muốn dùng làm mô hình cho bãi cần thêm cột liên kết bãi với Parking Model trong cơ sở dữ liệu.
