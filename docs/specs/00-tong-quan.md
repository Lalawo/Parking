# 00 · Tổng quan & nguyên tắc chung

## 1. ParkOS là gì

Nền tảng quản lý mạng lưới bãi giữ xe: một đơn vị vận hành nền tảng (Super Admin) ký hợp đồng với nhiều **đối tác**; mỗi đối tác có nhiều **bãi**; mỗi bãi có các **làn vào/ra**, nhân viên trực làn thu tiền và cho xe ra.

Một ứng dụng web (`artifacts/parking-platform`) + một API (`artifacts/api-server`) + PostgreSQL (`lib/db`). Một số chức năng Local Core (chạy tại bãi khi mất mạng) hiện chạy **nhúng** trong cùng máy chủ Cloud (xem [10](10-trien-khai.md)).

## 2. Vai trò và portal

| Vai trò (`users.role`) | Portal | Đường dẫn | Phạm vi dữ liệu |
|---|---|---|---|
| `super_admin` | Super Admin | `/super-admin/*` | Toàn mạng lưới |
| `partner_admin` | Partner Admin | `/partner/*` | Các bãi của đối tác mình |
| `lot_admin` | Site Admin (quản lý bãi) | `/lot/*` | Một bãi được gán |
| `staff` | Local Operator (nhân viên làn) | `/staff/*` | Một bãi, các làn được gán |
| `technical_admin` | Kỹ thuật (Local Admin & Setup) | `/tech/*` | Các Local Installation được gán |
| `support_noc` | Hỗ trợ / NOC | `/support-noc` | Các tỉnh được gán; xem giao dịch cần quyền tạm thời |
| `individual_customer`, `business_customer_admin` | Khách hàng | `/customer/*` | Xe và vé của chính mình |

## 3. Thuật ngữ

| Thuật ngữ | Nghĩa trong hệ thống | Bảng |
|---|---|---|
| Phiên gửi xe (lượt) | Một lần xe vào → ra tại một bãi | `parking_sessions` |
| Làn (lane) | Một làn vào hoặc ra, mã `<lotId>:entry:<n>` / `<lotId>:exit:<n>` | sinh từ `parking_lots.entry/exit_lane_count` |
| Cổng (gate) | Bản ghi gắn một làn với thiết bị barie | `parking_gates` |
| Lệnh thanh toán | Một lần yêu cầu trả tiền cho phiên (tiền mặt hoặc QR) | `payment_orders` + `transactions` |
| Quyền ra | Bản ghi cho phép xe ra qua một cổng, có các bước duyệt → barie mở → xe đã qua | `exit_authorizations` |
| Vé tháng | Vé `ticket_type = monthly` gắn biển số, thẻ/RFID, có ngày hiệu lực | `tickets` |
| Thẻ | Thẻ vật lý trong kho, phân bổ về bãi, gán cho vé tháng | `card_pass_cards` (PR 1) |
| Ca thu ngân | Khoảng thời gian một nhân viên giữ tiền mặt | `cashier_shifts` |

## 4. Nguyên tắc chung (áp dụng cho mọi phân hệ)

| Mã | Nguyên tắc |
|---|---|
| CHUNG-01 | **Máy chủ quyết định quyền.** Ẩn menu/nút ở giao diện chỉ để tiện dùng; mọi API phải tự kiểm tra vai trò và phạm vi dữ liệu. |
| CHUNG-02 | **Phạm vi được lọc trong câu truy vấn**, không lọc sau khi đã giới hạn số dòng. Danh sách phải phân trang ở máy chủ và trả tổng số đúng theo phạm vi. |
| CHUNG-03 | **Tiền chỉ được coi là đã thu khi có bằng chứng**: tiền mặt do nhân viên đang mở ca xác nhận; QR do webhook đã xác minh chữ ký. Không có API nào được đánh dấu "đã thanh toán" mà không qua một trong hai đường này. |
| CHUNG-04 | **Mỗi nghiệp vụ chỉ có một đường đi chính thức** (một API cho xe vào, một luồng cho xe ra). Đường cũ phải bị tắt hoặc chuyển về đường chính. |
| CHUNG-05 | **Thao tác nhạy cảm có lý do và nhật ký**: duyệt/từ chối, ngoại lệ thanh toán, mở barie thủ công, sửa giao dịch, đổi trạng thái đối tác/bãi. |
| CHUNG-06 | **Thao tác có thể bị bấm lặp phải idempotent** (`Idempotency-Key` hoặc `eventId`): xe vào, tạo thanh toán, yêu cầu quyền ra. |
| CHUNG-07 | **Tự tải lại dữ liệu**: chỉ portal Local Operator (`/staff/*`) tự làm mới theo chu kỳ. Các portal khác chỉ tải khi mở màn hình, sau thao tác của chính người dùng, và khi bấm nút **Làm mới**. (Yêu cầu của chủ dự án, 12/2026.) |
| CHUNG-08 | **Giao diện tiếng Việt**; thông báo lỗi nói rõ người dùng cần làm gì. Không dùng hộp thoại `prompt/alert` của trình duyệt. |
| CHUNG-09 | **Dữ liệu demo/mô phỏng phải gắn nhãn rõ** và không được hiển thị như số liệu thật. |
| CHUNG-10 | **Chạy được trên máy nhỏ** (1 vCPU, 2 GB RAM, 3 GB ổ đĩa, Node heap 384 MB): không API nào được đọc toàn bộ một bảng nghiệp vụ lớn (phiên xe, giao dịch, vé) vào bộ nhớ. |
| CHUNG-11 | **Không mất dữ liệu vận hành khi Deploy lại**: mọi trạng thái cần cho nghiệp vụ (xe đang trong bãi, hàng đợi đồng bộ) phải nằm trong PostgreSQL hoặc ổ đĩa được gắn volume. |
| CHUNG-12 | **Giờ nghiệp vụ theo `Asia/Ho_Chi_Minh`** (ngày hiệu lực vé tháng, ca, báo cáo theo ngày). |
