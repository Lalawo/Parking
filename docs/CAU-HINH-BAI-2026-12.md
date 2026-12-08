# Tối ưu menu cấu hình và quy trình cấu hình bãi (đợt 3, 12/2026)

Tiếp nối `docs/CAI-TIEN-QUY-TRINH-2026-12.md`. Mục tiêu: cấu hình một bãi (site) chỉ bằng cách **chọn danh mục cấu hình rồi chọn giá trị trong danh sách xổ xuống**, không phải gõ tay.

## 1. Màn hình mới: Cấu hình bãi

| Vai trò | Đường dẫn | Vị trí trong menu |
|---|---|---|
| Quản lý bãi (Site Admin) | `/lot/site-configuration` | 07 · Bãi xe, làn & thiết bị → **Cấu hình bãi (chọn nhanh)** (mục đầu tiên) |
| Đối tác (Partner Admin) | `/partner/site-configuration` | 02 · My Sites → **Cấu hình bãi**; có nút mở từ từng bãi trong danh sách |
| Super Admin | `/super-admin/site-configuration` | 03 · Bãi xe, địa bàn & quy hoạch → **Cấu hình bãi (chọn nhanh)**; có nút “Cấu hình nhanh” trong chi tiết bãi |

Quy trình trên màn hình:

1. Chọn bãi trong danh sách xổ xuống (Quản lý bãi dùng luôn bãi của mình).
2. Mở từng danh mục cấu hình (6 danh mục, có số thứ tự và tóm tắt giá trị đang dùng).
3. Chọn giá trị trong danh sách xổ xuống của từng mục.
4. Bấm **Lưu cấu hình**. Thanh dưới cùng luôn cho biết còn bao nhiêu thay đổi chưa lưu và có nút **Hoàn tác**.

| # | Danh mục | Mục chọn từ danh sách |
|---|---|---|
| 1 | Loại hình bãi | 11 loại hình (bãi độc lập, TTTM, bệnh viện, sân bay…) |
| 2 | Mô hình gửi xe | Parking model (Mode 1–4 hoặc Tùy chỉnh), số làn vào, số làn ra, mô hình triển khai tại bãi |
| 3 | Sức chứa | Sức chứa ô tô, sức chứa xe máy (tổng sức chứa tự tính) |
| 4 | Giờ hoạt động | Khung giờ có sẵn (06–22, 05–23, 24/7…) hoặc tự chọn giờ mở / giờ đóng |
| 5 | Thanh toán | Tiền mặt & QR, chỉ tiền mặt, chỉ QR |
| 6 | Biểu giá | Cho xe máy và ô tô: giá theo giờ, mức thu tối đa trong ngày, giá vé tháng |

Chi tiết xử lý:

- **Parking model quyết định số làn**: chọn Mode 1–4 thì số làn vào/ra tự điền và khóa lại; chọn “Tùy chỉnh” mới chọn số làn riêng (1–16). Sau khi lưu, hệ thống tự tạo cổng cho làn mới; làn bị bỏ được chuyển sang trạng thái bảo trì.
- **Danh sách Parking model là dữ liệu gốc**: 5 mô hình chuẩn (MODE_1 đến MODE_4, CUSTOM) được tạo sẵn và phát hành trong Super Admin › 05 · Parking Configuration › 5.1 Parking Model Management. Tên, mô tả, mô hình triển khai và ghi chú của bản đã phát hành là thứ hiện ở form tạo bãi và ở đây; số làn của MODE_1 đến MODE_4 cố định theo mã (nguồn: `artifacts/api-server/src/lib/parking-models.ts`, API `GET /api/parking-lots/parking-models`). Trang "Mẫu cấu hình theo MODE" cũ đã bỏ; nút "Tạo bãi theo mô hình này" trên Parking Model Detail / 360 mở form tạo bãi điền sẵn.
- Giảm số làn mà còn tài khoản đang được giao làn đó thì bị chặn, kèm tên tài khoản bị ảnh hưởng.
- **Giờ hoạt động** được ghi đồng thời vào lịch tuần chi tiết (có lịch sử phiên bản); ngày nghỉ ngoại lệ được giữ nguyên.
- **Biểu giá**: chọn giá là hệ thống tạo hoặc cập nhật biểu giá mặc định của bãi cho loại xe đó; chọn “Chưa áp dụng” thì gỡ biểu giá và quay về giá mặc định của hệ thống. Phí xe ra dùng ngay giá mới.
- Giá trị đang dùng mà không có trong danh sách (ví dụ sức chứa 137) vẫn hiển thị kèm ghi chú “đang dùng”, không bị mất.
- Chỉ những mục thay đổi mới được gửi lên; tất cả lưu trong một giao dịch. Lỗi được hiển thị ngay dưới mục sai và tự mở đúng danh mục.
- Bên phải có bảng **Sẵn sàng vận hành** cập nhật sau mỗi lần lưu.

API: `GET /api/parking-lots/:id/configuration` trả về giá trị hiện tại và toàn bộ danh sách lựa chọn (`src/lib/site-configuration-catalog.ts`); `PUT /api/parking-lots/:id/configuration` kiểm tra từng lựa chọn rồi áp dụng. Quyền: Super Admin (mọi bãi), Partner Admin (bãi của đối tác), Quản lý bãi (bãi của mình); nhân viên bị từ chối.

## 2. Menu cấu hình

- Nhóm cấu hình của Quản lý bãi (06 · Biểu giá, 07 · Bãi xe, làn & thiết bị, 10 · Hệ thống, đồng bộ & hỗ trợ) được **Việt hóa tên mục** và **sắp theo thứ tự cấu hình**: cấu hình nhanh → hồ sơ bãi → giờ hoạt động → khu vực → sơ đồ chỗ → sơ đồ làn → thiết bị → kết nối → gán thiết bị vào làn.
- Super Admin: “Mẫu cấu hình bãi” đổi tên thành **Mẫu cấu hình theo Parking Mode** và đứng ngay sau “Cấu hình bãi (chọn nhanh)”.
- Đối tác: “Parking Sites & Territory” đổi thành **Bãi xe & đăng ký bãi mới**.

## 3. Sửa lỗi kèm theo

- Đăng nhập thử (dev test-login) chọn bãi không ổn định nên tài khoản thử của nhân viên có thể bị gán sang bãi khác với làn được giao, gây lỗi 403 ở màn hình nhân viên. Nay luôn chọn bãi đầu tiên theo mã và bỏ các làn không thuộc bãi mới.

## 4. Đã kiểm thử

- Trình duyệt: lưu cấu hình bằng 3 vai trò (Quản lý bãi, Super Admin, Đối tác): đổi parking model, giờ hoạt động, biểu giá; kiểm tra dữ liệu trong cơ sở dữ liệu (số làn, cổng mới, lịch giờ, biểu giá).
- API: lựa chọn ngoài danh sách bị từ chối; giờ đóng trước giờ mở bị từ chối; nhân viên và quản lý bãi khác bị 403.
- Quét lại 157 màn hình của 5 vai trò: không còn lỗi API hay lỗi trang.
- `tsc --noEmit` API và web sạch; build production web thành công; `test:security` 20/20.
- Chưa chạy lại: bộ kiểm thử tích hợp HTTP và bộ kiểm thử trình duyệt `portal-access.browser.test.mjs` (bộ sau có thể đang kiểm tra tên mục menu tiếng Anh cũ).
