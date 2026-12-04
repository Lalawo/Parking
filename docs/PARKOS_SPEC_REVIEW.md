# ParkOS — đối chiếu hiện trạng với đặc tả

Ngày rà soát: 2026-10-10  
Phạm vi: mã nguồn hiện có trong `artifacts/parking-platform`, `artifacts/api-server` và `lib/db`.

## Kết luận nhanh

ParkOS hiện là một bản nền tảng Cloud/demo có giao diện cho nhiều vai trò, PostgreSQL, một số API CRUD và luồng gửi xe cơ bản. Đây chưa phải hệ thống vận hành sản xuất theo đặc tả: các portal chưa được cách ly quyền đầy đủ ở backend; một số dashboard và luồng vận hành dùng dữ liệu mô phỏng; Local Core, offline queue và đồng bộ Cloud chưa được triển khai.

Năm portal trong tài liệu được ánh xạ vào các vai trò hiện tại, không phải năm ứng dụng/backend độc lập:

| Portal trong đặc tả | Vai trò hiện tại | Hiện trạng |
|---|---|---|
| Super Admin Portal | `super_admin` | Nhiều màn hình quản trị đã có; dữ liệu và quyền backend chưa đủ tin cậy cho production. |
| Partner Portal | `partner_admin` | Dashboard, bãi, nhân viên, phương tiện và một số trang dùng chung; cách ly dữ liệu đối tác chưa được bảo đảm ở server. |
| Site Admin Portal | `lot_admin` | Có dashboard, sơ đồ/khu vực, xe đang gửi, nhân viên, vé tháng, vào/ra; một phần vẫn là dữ liệu hoặc thao tác mô phỏng. |
| Local Operator | `staff` | Có dashboard và màn hình vào/ra; chưa có Local Core/offline độc lập, một số tương tác chỉ chạy ở trình duyệt. |
| Local Admin & Setup | `technical_admin` | Có trang lắp đặt, thiết bị, bảo trì, giám sát, nâng cấp và log; hiện là portal kỹ thuật trên Cloud, chưa phải công cụ quản trị máy Local. |

## Đã có trong mã nguồn

- Các trang dashboard và CRUD cơ bản cho đối tác, bãi xe, nhân viên, thiết bị, bảng giá, giao dịch.
- Các trang bổ sung cho khu vực, camera, gateway IoT, phương tiện/blacklist, vé gửi xe, gói dịch vụ, cảnh báo và nhật ký.
- API hiện có cho đối tác, bãi xe, phiên gửi xe, nhân viên, giao dịch, giá, thiết bị, dashboard, khu vực, camera, phương tiện, vé, gateway, thuê bao, cảnh báo/log và cổng xe.
- PostgreSQL/Drizzle có các bảng nghiệp vụ tương ứng với nhiều nhóm trên.
- Màn hình đăng nhập demo và kiểm soát vai trò ở giao diện.
- Lần cập nhật giao diện hiện tại tổ chức lại menu theo 5 portal; trang báo cáo mới tổng hợp bản ghi mà API hiện có trả về, kèm bộ lọc và CSV.

## Mới một phần hoặc cần xác minh trước khi dùng thật

- **Số liệu dashboard:** một số giá trị trước đây được sinh ngẫu nhiên hoặc lấy từ dữ liệu mẫu; không được xem là chỉ số vận hành thực.
- **Đối tác và bãi xe:** có danh sách/CRUD, nhưng phạm vi đối tác/người dùng chưa được kiểm tra nhất quán trong backend.
- **Vào/ra và thanh toán:** API có ghi phiên xe; một số màn hình dùng mô phỏng camera/biển số. Không xem xác nhận ở UI là bằng chứng thanh toán điện tử thành công.
- **ANPR và thiết bị:** có trang cấu hình/giám sát và dữ liệu mô phỏng; chưa có adapter/heartbeat xác thực cho camera, barrier hoặc thiết bị vật lý.
- **Phân quyền:** giao diện chặn một số route, nhưng đây không thay thế kiểm tra quyền và tenant scope ở từng API.
- **Báo cáo:** trang mới chỉ tổng hợp các bản ghi gần nhất mà API danh sách hiện cấp; cần phân trang và aggregate ở server để báo cáo lịch sử đầy đủ.
- **Local Admin:** trang kỹ thuật hiện tại chưa cài đặt/quản trị Local Core, database, watchdog hoặc cấu hình pairing tại bãi.

## Còn thiếu so với đặc tả

1. Xác thực production, quản lý phiên và RBAC theo hành động/phạm vi tổ chức–bãi–làn ở backend.
2. Các thực thể và nghiệp vụ customers, memberships, làn xe, ca/bàn giao, sự cố có luồng xử lý, audit log bất biến và báo cáo aggregate.
3. Local Core/API/database, Local Operator chạy trong LAN, hàng đợi outbox, đồng bộ hai chiều, acknowledgement, retry/idempotency và xử lý xung đột.
4. Hệ thống health/heartbeat Local thực; tình trạng dịch vụ, database, lưu trữ và đồng bộ dựa trên probe thực thay vì nhãn giao diện.
5. Tích hợp thiết bị qua adapter có timeout, phản hồi và xác nhận an toàn; simulator phải tách nhãn rõ khỏi thiết bị thật.
6. Hoàn tiền, payment-provider verification, đối soát, chống giao dịch lặp và snapshot phiên bản bảng giá áp dụng cho mỗi phiên.
7. API clients, webhooks có chữ ký/retry, integration logs, giới hạn tốc độ và tài liệu API versioned.
8. Backup/restore, nâng cấp có kiểm soát và bộ cài Local/Windows; chưa được kiểm thử trên môi trường tương đương thực tế.

## Rủi ro ưu tiên xử lý

- **Chặn phát hành production:** kiểm tra vai trò hiện ở client; nhiều API không yêu cầu xác thực hoặc kiểm tra phạm vi dữ liệu. Tài khoản/token demo không phải cơ chế xác thực an toàn.
- **Sai lệch số liệu:** dashboard và trang vận hành có dữ liệu mẫu/giá trị ngẫu nhiên; phải thay bằng aggregate từ database và thể hiện rõ dữ liệu demo ở môi trường mô phỏng.
- **Sai trạng thái thanh toán:** luồng thoát xe cần xác nhận từ nguồn thanh toán tin cậy trước khi phiên được hoàn tất.
- **Offline chưa được đáp ứng:** giao diện hiện tại phụ thuộc Cloud API, không thể cam kết tiếp tục nhận xe khi Internet mất.
- **Bảo vệ dữ liệu cá nhân:** quyền xem biển số, thông tin chủ xe, ảnh và xuất dữ liệu cần kiểm soát ở server và có audit.

## Thứ tự triển khai đề xuất

1. Củng cố xác thực, RBAC backend và tenant isolation; loại bỏ dữ liệu giả khỏi số liệu được trình bày như dữ liệu thật.
2. Hoàn thiện nghiệp vụ Cloud cốt lõi: phiên xe, bảng giá snapshot, thanh toán, ngoại lệ, ca và audit.
3. Xây Local Core/API và simulator tách biệt; sau đó mới triển khai Local outbox/sync/offline.
4. Kết nối thiết bị thật qua adapter theo nhà sản xuất; bổ sung backup/restore và đóng gói Local.
5. Bổ sung đối soát, báo cáo lịch sử đầy đủ, tích hợp API/webhook và module mở rộng.

Không xóa hoặc tạo lại database trong quá trình rà soát này. Không có thay đổi schema hay xóa dữ liệu.
