# 11.08 · Kế hoạch chuyển dữ liệu

Mục tiêu: đưa thẻ đang dùng ở hệ thống cũ vào sổ thẻ dùng chung (`cards`) mà không dừng làn, không tạo bản sao khách hàng, xe, vé tháng và có thể chạy lại nhiều lần.

Code: `artifacts/api-server/src/lib/cards/migration.ts`, endpoint `GET /api/cards/migration/preview`, `POST /api/cards/migration/run` (chỉ Super Admin), màn hình Super Admin "Báo cáo và nhật ký" tab "Chuyển dữ liệu cũ".

## 1. Nguồn dữ liệu

| Nguồn | Điều kiện lấy | Kết quả |
|---|---|---|
| Kho thẻ Card & Pass của PR 1 (`card_pass_cards`) | Dòng chưa có thẻ mới nào trỏ về (`cards.legacy_card_pass_card_id`) | Một thẻ mới, giữ trạng thái tương ứng, nằm ở kho bãi, kho đối tác hoặc kho nền tảng theo dữ liệu cũ |
| Vé tháng có số thẻ hoặc RFID (`tickets`, loại `monthly`, hội viên khác `cancelled`) | `card_number` hoặc `rfid` khác rỗng và UID chưa có trong `cards` | Một thẻ mới ở kho của bãi, được cấp ngay cho chủ vé và liên kết quyền gửi xe kiểu vé tháng |

Không chuyển: vé lượt, lịch sử ra vào cũ (`local_access_events` vẫn giữ nguyên và vẫn xem được ở màn hình cũ), tiền cọc thu ngoài hệ thống.

## 2. Quy tắc chuyển

| Mã | Quy tắc |
|---|---|
| CD-01 | **Chạy lại an toàn**: thẻ PR 1 đã chuyển được nhận ra qua `legacy_card_pass_card_id`; UID đã có trong `cards` (so dấu vân tay SHA-256) không bao giờ bị tạo lần hai. Chạy lại chỉ xử lý phần còn thiếu. |
| CD-02 | UID chuẩn hóa như khi nhập lô (bỏ khoảng trắng, chữ hoa). RFID được ưu tiên làm UID; số in trên thẻ khác RFID được giữ làm `card_serial` nếu chưa trùng thẻ khác. |
| CD-03 | Trạng thái PR 1: `in_stock`, `allocated`, `assigned` → `IN_STOCK`; `locked` → `SUSPENDED` (mở khóa sẽ về `IN_STOCK`); `lost` → `LOST`; `damaged` → `DAMAGED`; `retired` → `DESTROYED`. Trạng thái cũ ghi vào sổ kho (`MIGRATION`, ghi chú "Trạng thái cũ: …"). |
| CD-04 | Sản phẩm thẻ: thẻ PR 1 dùng `SP-RFID-CANHAN`; thẻ từ vé tháng theo đối tượng của vé: cư dân `SP-RFID-CUDAN`, nhân viên `SP-MIFARE-NHANVIEN`, còn lại `SP-RFID-CANHAN`. Sửa được sau ở Card 360. |
| CD-05 | Thẻ từ vé tháng đi đúng quy trình cấp thường ([07](07-quy-trinh.md) mục 6): phiếu cấp, lần gán cho khách của vé (hoặc cho xe theo biển số nếu vé không có khách), quyền `MONTHLY_PASS` trỏ vé (`ticket_id`), miễn phí, không cọc. Khách, xe chưa có hồ sơ thì tạo một lần trong bảng dùng chung. |
| CD-06 | Mỗi vé chạy trong transaction riêng: vé lỗi (ví dụ thẻ đang được cấp cho người khác) được liệt kê trong báo cáo, các vé khác vẫn chuyển. |
| CD-07 | Không sửa, không xóa dòng nào của `card_pass_cards` và `tickets`. Chỉ thêm dòng mới vào bảng của module thẻ và (khi cần) hồ sơ khách, xe dùng chung. |
| CD-08 | Mỗi lần chạy ghi một dòng `card_audit_logs` (`RUN_MIGRATION`) với số liệu tổng; mỗi thẻ có sổ kho `MIGRATION`; các bãi bị ảnh hưởng được lập lại gói đồng bộ. |
| CD-09 | Chỉ một lượt chạy tại một thời điểm (`409 MIGRATION_RUNNING`). |

## 3. Trong lúc chưa chuyển

Cổng vẫn nhận thẻ cũ: nếu UID không có trong `cards` nhưng trùng số thẻ hoặc RFID của một vé tháng còn hiệu lực, engine xét theo vé tháng như trước, trả kèm cảnh báo `LEGACY_PASS_CREDENTIAL` ("chưa đăng ký kho thẻ"). Vì vậy có thể triển khai code trước, chuyển dữ liệu sau, không cần dừng làn.

## 4. Các bước thực hiện

| Bước | Ai | Việc | Kiểm tra |
|---|---|---|---|
| 1 | Kỹ thuật | Sao lưu cơ sở dữ liệu production. | Có bản sao lưu khôi phục được. |
| 2 | Kỹ thuật | Triển khai bản mới. Lược đồ chỉ **thêm** 38 bảng mới (`drizzle-kit push` không cần `--force`), không đổi bảng cũ. | Ứng dụng khởi động, `/api/healthz` trả `ok`; danh mục thẻ mặc định (8 loại thẻ, công nghệ, định dạng, sản phẩm) tự tạo ở lần gọi đầu. |
| 3 | Super Admin | Mở "Báo cáo và nhật ký", tab "Chuyển dữ liệu cũ": số liệu xem trước hiện ngay. | Thẻ trong kho cũ chưa chuyển (và số đã có UID ở kho mới), vé tháng có ghi số thẻ, vé tháng chưa có thẻ ở kho mới. |
| 4 | Super Admin | Bấm **Chạy chuyển dữ liệu**. | Báo cáo: số thẻ PR 1 đã chuyển, danh sách bỏ qua và lý do, số thẻ tạo từ vé tháng, số vé đã liên kết, danh sách vé lỗi, số bãi được lập lại gói đồng bộ, phần còn lại. |
| 5 | Site Admin | Xử lý từng vé lỗi trong báo cáo (thường là thẻ đang gán cho người khác, thẻ bị khóa hoặc chính sách bắt buộc duyệt cấp thẻ), rồi Super Admin chạy lại bước 4. | "Phần còn lại" về 0, hoặc chỉ còn vé được ghi nhận lý do giữ nguyên. |
| 6 | Site Admin | Kiểm tra mẫu: mở Card 360 vài thẻ đã chuyển; dùng "Xác minh thẻ tại làn" với một thẻ vé tháng. | Thẻ `ACTIVE`, có lần gán và quyền vé tháng; xác minh ra `GRANTED`, không còn cảnh báo `LEGACY_PASS_CREDENTIAL`. |
| 7 | Super Admin | Bật công tắc "Card & Pass" cho các portal cần dùng (Quyền module portal). Mặc định công tắc đang **tắt** cho Đối tác, Site Admin, Nhân viên, Kỹ thuật. | Menu thẻ (Card & Access Management, Card Management, Card Operations, Access Operations) hiện ở portal đã bật. Xác thực tại cổng chạy cả khi công tắc tắt. |
| 8 | Kỹ thuật | Theo dõi "Đồng bộ thẻ xuống Local Core". | Bãi có phiên bản gói mới; khi Local Core bản mới được phát hành, gói được xác nhận. |

## 5. Hoàn tác

- Dữ liệu cũ không bị sửa (CD-07), nên màn hình vé tháng và luồng tính phí theo vé tháng vẫn chạy như trước dù có hay không có dữ liệu chuyển.
- Không có lệnh xóa tự động. Nếu cần quay về trạng thái trước khi chuyển, khôi phục bản sao lưu ở bước 1. Nếu chỉ cần gỡ một vài thẻ chuyển sai, dùng thao tác thường trên Card 360 (thu hồi, hủy thẻ) để vẫn giữ được nhật ký.
- Có thể ẩn module khỏi các portal bằng công tắc "Card & Pass" mà không ảnh hưởng dữ liệu.

## 6. Tiêu chí hoàn tất

1. Xem trước sau khi chạy: `legacyStockCards = 0` và `passesNotYetInCards = 0` (hoặc mọi vé còn lại có lý do trong báo cáo).
2. Chạy lại lần nữa không tạo thêm thẻ nào (CD-01).
3. Tổng số thẻ theo bãi trên "Báo cáo" khớp số vé tháng có số thẻ cộng số thẻ kho PR 1 của bãi đó (trừ các dòng bị bỏ qua có lý do).
4. Lượt quẹt thẻ vé tháng tại làn ra `GRANTED` qua engine mới, không còn `LEGACY_PASS_CREDENTIAL`.
