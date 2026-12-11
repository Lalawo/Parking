# Rà soát menu 08 · Customer & Vehicle Management (12/2026)

Phạm vi: 9 màn hình của Super Admin trong mục 08. Đã mở từng màn hình trên trình duyệt với dữ liệu mẫu và chạy hết quy trình: tạo khách → gắn xe → thẻ / vé tháng → hồ sơ 360°.

## Quy trình

1. **Tạo khách hàng**: cá nhân (khóa chống trùng là số điện thoại) hoặc doanh nghiệp (khóa là mã số thuế).
2. **Gắn xe**: nhập biển số khi tạo hoặc sửa hồ sơ. Biển số chưa có trong Vehicle Master thì hệ thống tạo xe mới. `51A-123.45` và `51A12345` được coi là một xe.
3. **Cấp thẻ / đăng ký vé tháng**: ở Card Assignment và Vé tháng. Khách hàng tạo ở đây được chọn ngay ở các màn hình đó, và ngược lại.
4. **Theo dõi**: Customer 360 và Vehicle 360.

## Lỗi tìm thấy và cách sửa

| Màn hình | Lỗi | Đã sửa |
|---|---|---|
| Customer Dashboard, Individual, Business, Customer 360 | Đọc một danh mục riêng, không nối với khách hàng thật mà thẻ, vé tháng và portal dùng (trái quy tắc spec 11 §1). Dữ liệu nhập ở đây không cấp thẻ được, dữ liệu từ thẻ / vé tháng không hiện ra ở đây. | Cả 4 màn hình đọc bảng `customers` và `organizations` dùng chung. Có nút chuyển các hồ sơ đã nhập ở danh mục cũ sang. |
| Business Customer | Không có chỗ nào tạo được khách doanh nghiệp (chỉ đối tác mới có `organizations`), nên không cấp được thẻ doanh nghiệp. | Tạo, sửa, ngừng khách doanh nghiệp; gắn xe vào đội xe của doanh nghiệp. |
| Customer – Vehicle Relationships | Luôn trống: chỉ đọc chủ xe ghi trên hồ sơ xe, mà Super Admin chưa bật quyền xem dữ liệu chủ xe thì trường này bị ẩn. | Ghép 4 nguồn: hồ sơ xe, thẻ, vé tháng, đội xe doanh nghiệp. Có lọc, cảnh báo xe gắn nhiều chủ, xuất CSV. |
| Registered / Monthly Vehicles | Luôn trống: lọc theo cờ danh sách trắng thay vì vé tháng. | Đọc vé tháng thật, chia trạng thái (hiệu lực, sắp hết hạn trong 7 ngày, hết hạn, chưa bắt đầu, chờ kích hoạt, ngừng). Trạng thái theo đúng quy tắc cho xe vào. |
| Vehicle 360 | Chỉ tính trên 100 phiên gần nhất của cả hệ thống, nên hầu hết xe hiện 0 lượt; tải lịch sử nhận diện nhưng không hiển thị; không có chủ xe, thẻ, vé tháng, danh sách cấm. | API riêng theo biển số: 200 phiên, 200 lượt nhận diện, khách hàng, thẻ, vé tháng, danh sách cấm. |
| Vehicle Master | Đăng ký xe trùng hoặc lỗi thì đóng form như đã lưu, không báo gì. Gỡ một mục danh sách cấm thì xe hết bị chặn dù bãi khác vẫn còn chặn. Chủ xe hiện "—" không giải thích. | Báo lỗi ngay trên form; chống trùng biển số khác cách viết; chỉ bỏ cờ chặn khi không còn mục nào; ghi chú khi dữ liệu chủ xe bị ẩn; biển số mở Vehicle 360. |
| Liên quan (cuối trang) | Hiện đường dẫn thô `/super-admin/cards/assignments`. | Hiện tên menu "Gán thẻ cho khách hàng". |
| License Plate History | Hoạt động đúng. | Biển số mở Vehicle 360. |

## Dữ liệu cá nhân

Tên, điện thoại, email được che (ví dụ `N. V. An`, `••••567`) khi tài khoản Super Admin chưa bật quyền xem dữ liệu chủ xe, giống Vehicle Master. Bật ở Vé và chứng từ gửi xe → Quyền dữ liệu nhạy cảm. Mỗi lần xem khi đã bật quyền, và mỗi lần tạo / sửa khách hàng, đều ghi nhật ký.

## API mới

`/api/customer-portal/admin/directory` (chỉ Super Admin):

- `GET /` danh sách khách cá nhân, doanh nghiệp, quan hệ khách – xe, vé tháng.
- `GET /vehicle?plate=` hồ sơ xe 360°.
- `POST /customers`, `POST /customers/:id` tạo / sửa khách cá nhân, thêm / gỡ xe.
- `POST /businesses`, `POST /businesses/:id` tạo / sửa khách doanh nghiệp, thêm / gỡ xe.
