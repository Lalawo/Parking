# Parking Model Management và quy trình triển khai Site 7 bước (12/2026)

## 1. Parking Model: 3 phần A, B, C

Form Parking Model (05 · Parking Configuration › 5.1) có 4 tab:

| Tab | Nội dung |
|---|---|
| A · Parking Operation | Parking Model Code / Name, Parking Lot Type, Vehicle Types, Lane Mode, Entry / Exit Workflow, ngoại lệ, Parking Rules, Parking Fee Model, biểu phí, thanh toán, khi mất kết nối, Capacity (tổng và theo loại xe), điều kiện tiếp nhận |
| B · Lane & Access | Entry Lane, Exit Lane, Lane Direction, Access Control Mode, ANPR / RFID / Ticket (phương thức ra vào), Barrier Control Requirement, Entry / Exit Validation |
| C · Device Requirements | Mỗi dòng: loại thiết bị (danh mục Device Type), bắt buộc / tùy chọn, quy tắc số lượng (Mỗi làn, Mỗi làn vào, Mỗi làn ra, Mỗi bãi, Mỗi Site, Cố định), số lượng, phạm vi gán (Lane / Parking Lot / Site), hồ sơ cấu hình mặc định (Device Profile). Thêm giao thức bắt buộc hỗ trợ và yêu cầu tương thích |
| Review & Publish | Ghi chú phát hành; duyệt và phát hành như trước |

Số làn: nếu phần B ghi số làn thì cố định; để trống thì lấy theo Lane Mode; Lane Mode linh hoạt (LM004, LM006…) cho chọn số làn khi tạo bãi.

## 2. Danh mục nạp sẵn

Lần đầu mở Master Data (hoặc tạo bãi), hệ thống tự thêm các bản ghi còn thiếu, không ghi đè bản ghi đã có:

- Parking Lot Type PLT001–PLT014 (tên tiếng Anh, tên tiếng Việt, đặc điểm).
- Nhóm phương tiện (2 bánh, 3 bánh, Xe chở người, Xe thương mại, Xe tải, Chuyên dụng) và Vehicle Type VT001–VT024.
- Lane Mode LM001–LM007 (số làn, bố trí, barie, linh hoạt, phân làn theo loại xe).
- Device Type: Camera ANPR, Camera giám sát, Barrier, Controller, Máy tính Edge, đầu đọc RFID, máy phát vé, đầu đọc QR, bảng LED, cảm biến vòng từ.
- Access Method: ANPR, RFID, vé / mã vạch, QR, nhân viên.
- Device Profile mặc định: ANPR ONVIF, camera RTSP, barie I/O, controller TCP, Edge HTTP/REST.
- Parking Model mẫu **SMART-ANPR · Smart Parking ANPR** (đã phát hành): bãi thương mại, LM001 1 vào / 1 ra, ANPR + QR, barie mỗi làn, mỗi làn có camera ANPR, barie, controller; Edge cho cả bãi; camera giám sát và LED tùy chọn.
- Các model có sẵn MODE_1…CUSTOM được bổ sung Lane Mode, phương thức ra vào và danh sách thiết bị (chỉ điền ô còn trống).

## 3. Triển khai Site & Parking Lot (7 bước)

Menu 04 · Site & Parking Lot Management › **Site & Parking Lot Deployment** (`/super-admin/site-deployment`). Mỗi bãi có link “Triển khai 7 bước” trong Parking Lot Management.

1. **Tạo Site**: chọn hoặc tạo Site (đối tác, tỉnh, địa chỉ, người quản lý).
2. **Tạo Parking Lot**: nhập thông tin bãi, chọn Parking Model đã phát hành (ví dụ Smart Parking ANPR). Bãi được gắn vào Site, nhận Parking Mode, số làn, mô hình triển khai theo model. Bãi đã có có thể đổi / áp dụng lại model.
3. **Sinh cấu trúc bãi**: tự tạo các làn Entry / Exit (cổng vận hành, mã làn); làn ra có sẵn barie vận hành thủ công.
4. **Sinh yêu cầu thiết bị**: từ phần C nhân theo số làn, ví dụ Smart Parking ANPR 1/1 sinh 10 dòng (7 bắt buộc). Nút “Sinh lại theo model” cập nhật khi model có version mới, giữ thiết bị đã gán.
5. **Gán thiết bị thực tế**: chọn Camera, Barrier, Controller, Edge từ Device Inventory của bãi (Edge / Controller lấy từ Device Gateway), hoặc “Thêm mới” để đăng ký và gán ngay. Thiết bị gán vào làn được cập nhật mã làn, chiều; barie làn ra gắn vào cổng.
6. **Device Configuration**: IP, cổng, giao thức, kiểu kết nối, firmware của từng thiết bị đã gán; gợi ý theo hồ sơ cấu hình mặc định; link sang cấu hình camera & ANPR, kết nối theo làn.
7. **Commissioning**: danh sách kiểm tra (đủ thiết bị, đủ thông số, online, Site, đối tác, duyệt bãi, làn, biểu giá, nhân sự), nút “Lập hồ sơ nghiệm thu” (mở hồ sơ Site Deployment & Commissioning đã điền sẵn) và “Duyệt & kích hoạt bãi”.

Bãi tạo từ form Create Parking Lot hoặc từ Partner portal cũng tự áp dụng model MODE tương ứng, nên luôn có danh sách thiết bị ở bước 4.

## 4. Kỹ thuật

- Bảng mới: `parking_lot_models` (model và version bãi đang theo, kèm snapshot), `parking_lot_device_requirements` (dòng thiết bị, thiết bị hoặc gateway đã gán). Cần `drizzle-kit push` khi triển khai.
- API Super Admin: `/api/platform-admin/site-deployment` (`GET models`, `GET lots`, `GET lots/:id`, `POST lots/:id/site`, `POST lots/:id/model`, `POST lots/:id/regenerate`, `PUT lots/:id/requirements/:lineId`, `POST lots/:id/commissioning`). `POST /api/parking-lots` nhận thêm `parkingModelRecordId`, `siteId` (chỉ Super Admin).
- Đăng ký Device Gateway nay được cho bãi đang triển khai (chờ duyệt), không chỉ bãi đang hoạt động.
- Danh sách `/super-admin/module?page=…` nhận `&id=` để mở thẳng một bản ghi.

## 5. Đã kiểm thử

- Typecheck toàn repo; `test:security` 38/38 (thêm 6 test cho danh mục và quy tắc sinh làn, thiết bị).
- Kịch bản API: tạo Site, tạo bãi theo SMART-ANPR, gán sai loại bị chặn, gán camera / Edge, sinh lại giữ thiết bị, đổi sang MODE_2 (13 dòng, giữ 4), lập hồ sơ nghiệm thu, Partner bị chặn.
- Trình duyệt: chạy trọn 7 bước trên màn hình mới, mở form Parking Model 4 tab, danh mục Lane Mode, Parking Lot Type, Vehicle Type; không có lỗi trang.
- Bộ hồi quy thẻ và portal: 237/237. `test:security:http`: 12 lỗi giống hệt nhánh deploy hiện tại (có từ trước, không liên quan).
