# 11 · Thẻ & quyền ra vào (Card & Access Management)

Nguồn yêu cầu: bản thiết kế "PARKOS – Thiết kế chi tiết module cấp thẻ và gán thẻ" của chủ dự án (06/12/2026).
Thay thế phần kho thẻ của PR 1 (`card_pass_cards`, `/tickets/card-pass/cards*`). Vé tháng (`tickets`) vẫn do phân hệ [08 · Thẻ & vé tháng](../08-the-ve-thang.md) quản lý; module này chỉ **liên kết** tới vé tháng, không tạo bản sao.

| Tài liệu | Nội dung |
|---|---|
| [01 · ERD](01-erd.md) | Sơ đồ quan hệ dữ liệu |
| [02 · Từ điển dữ liệu](02-tu-dien-du-lieu.md) | 38 bảng: cột, kiểu, bắt buộc, mặc định, ràng buộc, chỉ mục |
| [03 · Danh sách API](03-api.md) | Endpoint, vai trò được gọi, mô tả |
| [04 · Phân quyền](04-phan-quyen.md) | Ma trận nghiệp vụ × vai trò × phạm vi |
| [05 · Sơ đồ trạng thái](05-trang-thai.md) | Thẻ, phiếu phân bổ, yêu cầu cấp, lần gán, quyền gửi xe, báo mất/hỏng, đặt cọc, gói đồng bộ |
| [06 · Màn hình](06-man-hinh.md) | Sitemap từng portal và đặc tả màn hình, form động |
| [07 · Quy trình](07-quy-trinh.md) | Sơ đồ quy trình: kho → phân bổ → cấp → gán → quyền → cổng; đổi, trả thẻ; đồng bộ offline |
| [08 · Chuyển dữ liệu](08-chuyen-du-lieu.md) | Đưa dữ liệu cũ (vé tháng có số thẻ, kho thẻ PR 1) sang mô hình mới |

Code: `lib/db/src/schema/card-access.ts`, `artifacts/api-server/src/lib/cards/*`, `artifacts/api-server/src/routes/cards/*`, `artifacts/parking-platform/src/pages/cards/*`.

## 1. Mô hình khái niệm

```
Thẻ vật lý (cards) ──nằm ở──▶ Kho (card_warehouses: nền tảng → đối tác → bãi)
      │
      ├─ được cấp qua ──▶ Phiếu cấp thẻ (card_issuances)  ◀── Yêu cầu cấp (card_issuance_requests)
      ├─ được gán theo thời gian ──▶ Lần gán (card_assignments) ──▶ Khách / Cư dân / Nhân viên / Xe / Doanh nghiệp / Nhân sự bãi
      └─ được phép dùng cho ──▶ Quyền gửi xe (parking_entitlements) ──▶ bãi, xe, lịch, giới hạn; vé tháng (tickets) nếu có
Mỗi lần quẹt/quét ──▶ Sự kiện ra vào (card_access_events) ──▶ Quyết định GRANTED / DENIED / PENDING_REVIEW / MANUAL_OVERRIDE
```

Bốn khối tách bạch (khuyến nghị kiến trúc của chủ dự án):

| Khối | Quản lý | Không làm |
|---|---|---|
| Card Management | Thẻ vật lý, kho, phân bổ, cấp, gán, vòng đời | Không giữ thời hạn gửi xe |
| Customer & Vehicle (`customers`, `vehicles`, `organizations`, `staff`) | Người, doanh nghiệp, xe | Không tạo lại ở module thẻ (chỉ tạo mới khi chưa có, rồi dùng chung ID) |
| Ticket & Subscription (`tickets` vé tháng, `card_pass_policies`) | Vé tháng, thời hạn, phí tháng | Không giữ thẻ vật lý |
| Parking Access Engine (`lib/cards/access-engine.ts`) | Quyết định cho vào/ra | Không sửa dữ liệu nghiệp vụ ngoài nhật ký sử dụng |

## 2. Phạm vi theo giai đoạn

| Giai đoạn | Nội dung | Trạng thái |
|---|---|---|
| 1 · Card Core | Danh mục thẻ, kho nhiều cấp, nhập lô, phân bổ, yêu cầu cấp + duyệt, cấp thẻ, gán thẻ, Card 360, khóa/mở/mất/hỏng/đổi/thu hồi/hủy, nhật ký, phân quyền | ✅ |
| 2 · Parking Access | Quyền gửi xe (vé tháng, cư dân, nhân viên, doanh nghiệp, VIP, khách, miễn phí, hợp đồng), xác thực thẻ tại cổng có mã lý do, đối chiếu biển số, giới hạn đồng thời, nhật ký ra vào, ghi đè thủ công | ✅ |
| 3 · National Scale | Gói đồng bộ quyền theo bãi có phiên bản + hạn dùng offline + xác nhận; đầu đọc thẻ; báo cáo toàn quốc | ⚠️ Cloud đã có gói đồng bộ, đầu đọc, báo cáo; Local Core vật lý chưa tải gói tự động (cần bản Local Core mới) |

## 3. Quy tắc nghiệp vụ

### 3.1 Nguyên tắc chung

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TQ-01 | Thẻ vật lý, kho, cấp phát, gán, quyền gửi xe và quyết định ra vào là **6 khái niệm tách bảng**. Thẻ không tự có quyền gửi xe. | ✅ |
| TQ-02 | Không lưu `customer_id`/`vehicle_id` cố định trên bảng `cards`; quan hệ người/xe chỉ nằm trong `card_assignments` có thời hạn. | ✅ |
| TQ-03 | Mọi chứng từ có **mã tham chiếu** tự sinh và người thực hiện: thẻ `CRD-0000001`, lô `LO-…`, phiếu phân bổ `PB-yyyymm-nnnn`, yêu cầu `YC-…`, phiếu cấp `ISS-yyyymm-nnnn`, quyền `QG-…`, báo mất/hỏng `BC-…`, đổi thẻ `DT-…`, thu hồi `TH-…`, phiếu thu `PT-…`. | ✅ |
| TQ-04 | Mọi thao tác quản trị (tạo, sửa, cấp, gán, khóa, mở, đổi, thu hồi, hủy, ghi đè xác thực, đổi chính sách) ghi `card_audit_logs`: người làm, vai trò, phạm vi, đối tượng, giá trị trước/sau, lý do, IP, mã chứng từ. | ✅ |
| TQ-05 | Thao tác làm thẻ **mất khả năng dùng** (khóa, báo mất, báo hỏng, thu hồi, hủy, ghi đè từ chối) bắt buộc nhập lý do ≥ 3 ký tự. | ✅ |
| TQ-06 | Danh sách lọc theo phạm vi **trong SQL** và phân trang ở máy chủ (CHUNG-02, CHUNG-10). | ✅ |

### 3.2 Danh mục & kho thẻ

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TQ-10 | Danh mục: loại thẻ (8 loại mặc định), công nghệ, định dạng mã, nhà cung cấp, sản phẩm thẻ (= loại thẻ + công nghệ + định dạng + nhà cung cấp), chính sách. Chỉ Super Admin tạo/sửa; vai trò khác chỉ xem. "Thẻ tháng" **không** là loại thẻ (là quyền gửi xe). | ✅ |
| TQ-11 | `card_uid` (đã chuẩn hóa: bỏ khoảng trắng, chữ hoa) **duy nhất** trong không gian định danh (`uid_namespace`, mặc định `GLOBAL`); `card_serial` duy nhất nếu có. UID phải khớp mẫu của định dạng thẻ. UID đã từng dùng không bao giờ được cấp cho thẻ khác. | ✅ |
| TQ-12 | Không xóa vật lý thẻ, lần gán, phiếu cấp, sự kiện ra vào. Thẻ bỏ đi chuyển `DESTROYED`. | ✅ |
| TQ-13 | Mỗi thẻ có **đúng một kho quản lý hiện tại** (`current_warehouse_id`). Kho có 3 cấp: `PLATFORM` (một kho), `PARTNER` (một kho/đối tác), `SITE` (một kho/bãi); kho được tạo tự động khi cần. | ✅ |
| TQ-14 | Mọi thay đổi vị trí/trạng thái kho sinh một dòng `card_stock_transactions` (nhập, xuất, nhận, giữ chỗ, cấp, trả, kiểm kê, hủy). Tồn kho = tổng hợp trực tiếp từ `cards` theo kho × sản phẩm × trạng thái (không lưu số dư riêng nên không thể lệch). | ✅ |
| TQ-15 | Nhập lô: theo dải số (tiền tố + số bắt đầu + số lượng, tối đa 500/lần) hoặc dán danh sách UID/serial (mỗi dòng một thẻ, tương đương file Excel/CSV). UID trùng bị bỏ qua và liệt kê lại. Super Admin nhập vào kho nền tảng; Đối tác nhập vào kho đối tác (thẻ tự mua); Site Admin không nhập lô. | ✅ |
| TQ-16 | Kiểm kê: quét/dán danh sách UID của một kho → báo thẻ khớp, thẻ thiếu (có trong sổ, không quét được) và thẻ lạ (không thuộc kho). Kết quả ghi nhật ký, không tự sửa dữ liệu. | ✅ |

### 3.3 Phân bổ thẻ

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TQ-20 | Luồng phiếu: `DRAFT → SUBMITTED → APPROVED → IN_TRANSIT → RECEIVED → COMPLETED`; có thể `REJECTED` (khi chờ duyệt) hoặc `CANCELLED` (trước khi xuất). | ✅ |
| TQ-21 | Chiều phân bổ hợp lệ: nền tảng → đối tác, nền tảng → bãi, đối tác → bãi của chính đối tác, bãi → kho cấp trên (trả về). Không phân bổ ngang giữa hai đối tác. | ✅ |
| TQ-22 | Cấp dưới **yêu cầu cấp phát** (số lượng, sản phẩm); cấp trên duyệt và **chọn thẻ cụ thể** (tự chọn theo sản phẩm hoặc dán UID). Khi duyệt, thẻ chuyển `RESERVED` (giữ chỗ), vẫn ở kho xuất. | ✅ |
| TQ-23 | Chỉ khi kho nhận **xác nhận đã nhận** thì vị trí từng thẻ mới đổi sang kho nhận (`IN_STOCK`). Thẻ thiếu → `LOST` tại kho xuất (lý do: thất lạc khi vận chuyển), thẻ hỏng → `DAMAGED` tại kho nhận; số thực nhận và lý do chênh lệch được lưu trên phiếu. | ✅ |

### 3.4 Cấp thẻ

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TQ-30 | Chỉ cấp thẻ đang `IN_STOCK` **trong kho của bãi cấp** (Super Admin được cấp từ kho bất kỳ của bãi đó). Thẻ chưa nhập kho, đang giữ chỗ, khóa, mất, hỏng, đã cấp → từ chối. | ✅ |
| TQ-31 | Một lần cấp gồm (trong một transaction): phiếu cấp `ISS-…` → lần gán → (tùy chọn) liên kết quyền gửi xe → phí/cọc → thẻ `ACTIVE`. Thẻ cấp cho vé tháng thì quyền gửi xe **dùng chính vé tháng** (`parking_entitlements.ticket_id`), thời hạn đọc từ vé. | ✅ |
| TQ-32 | Yêu cầu cấp (`YC-…`) từ nhân viên bãi, khách hàng hoặc doanh nghiệp. Nếu chính sách `REQUIRE_ISSUANCE_APPROVAL = true` thì phải được Đối tác hoặc Super Admin duyệt mới cấp (Site Admin không tự duyệt, `APPROVER_REQUIRED`); khi không bắt buộc, Site Admin cấp thẳng từ yêu cầu. Yêu cầu nháp tạo qua API được gửi duyệt bằng `/cards/requests/:id/submit`. Khách hàng **không bao giờ** tự kích hoạt thẻ hay tự cấp quyền. | ✅ |
| TQ-33 | Số thẻ đang hoạt động của một chủ thể không vượt `MAX_CARDS_PER_HOLDER`. Loại đối tượng phải nằm trong `ALLOWED_TARGET_TYPES` của chính sách (nếu có). | ✅ |
| TQ-34 | Form cấp thẻ **đổi trường theo đối tượng**: Cá nhân (tìm theo tên/SĐT/mã hoặc tạo mới), Cư dân (+ mã căn hộ), Nhân viên (+ doanh nghiệp, mã NV), Doanh nghiệp (chọn doanh nghiệp, xe của doanh nghiệp), Xe (biển số, tự tạo hồ sơ xe nếu chưa có), Nhân sự bãi (chọn nhân sự), Khách vãng lai (tên, SĐT, hạn ngắn). | ✅ |

### 3.5 Gán thẻ

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TQ-40 | Mỗi lần gán có **đúng một chủ thể** (khách/cư dân/nhân viên/khách vãng lai → `customer_id`; xe → `vehicle_id`; doanh nghiệp → `organization_id`; nhân sự bãi → `staff_id`), được ràng buộc bằng CHECK trong database. | ✅ |
| TQ-41 | Một thẻ chỉ có **một lần gán chính (PRIMARY) đang hiệu lực** (unique index). Gán phụ/tạm thời chỉ được khi chính sách `ALLOW_SHARED_CARD = true` và tổng lần gán hiệu lực ≤ `MAX_ACTIVE_ASSIGNMENTS`. | ✅ |
| TQ-42 | Đổi người/xe sử dụng = **đóng lần gán cũ** (`REVOKED`, lý do, thời điểm) **rồi tạo lần gán mới**; không ghi đè. | ✅ |
| TQ-43 | Lần gán có hiệu lực `valid_from`–`valid_to`; quá hạn được coi là `EXPIRED` khi xác thực (và được cập nhật trạng thái khi xem). | ✅ |
| TQ-44 | Gán thẻ cho **xe** phải trỏ tới xe có thật, không nằm trong danh sách cấm. Gán cho doanh nghiệp **không** cho mọi nhân viên dùng: muốn nhân viên dùng thì gán cho nhân viên/xe cụ thể. | ✅ |

### 3.6 Quyền gửi xe (Entitlement)

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TQ-50 | Quyền gửi xe tách khỏi lần gán. Có thẻ được gán nhưng không có quyền đang hiệu lực → **không** tự mở barie (từ chối `NO_ENTITLEMENT`). | ✅ |
| TQ-51 | Loại quyền: vé lượt, vé tháng, quý, năm, cư dân, nhân viên, doanh nghiệp, VIP, khách vãng lai, miễn phí, theo hợp đồng. Vé tháng/quý/năm **liên kết vé tháng** sẵn có (không tạo bản sao). | ✅ |
| TQ-52 | Quyền gắn với: một bãi chính + các bãi bổ sung, danh sách xe (biển số), danh sách thẻ, lịch (thứ, giờ), hồ sơ truy cập (làn/khu vực/chiều/loại xe), giới hạn số xe, số lượt đồng thời, số lần dùng. | ✅ |
| TQ-53 | Quyền hết hạn, bị thu hồi, tạm ngưng hoặc vé tháng liên kết không còn hiệu lực → không được dùng. | ✅ |
| TQ-54 | Mọi thay đổi quyền ghi `entitlement_history` và làm tăng phiên bản gói đồng bộ của bãi (TQ-90). | ✅ |

### 3.7 Xác thực tại cổng (Parking Access Engine)

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TQ-60 | Không bao giờ chỉ kiểm tra UID rồi mở barie. Thứ tự kiểm tra: thẻ tồn tại → trạng thái thẻ `ACTIVE` → lần gán đang hiệu lực, đúng bãi → quyền gửi xe đang hiệu lực → bãi/làn/chiều/khu vực được phép → lịch → xe trong danh sách cấm → đối chiếu biển số ANPR (nếu bắt buộc) → giới hạn số lượt đồng thời và số lần dùng. | ✅ |
| TQ-61 | Kết quả có cấu trúc: `decision` (`GRANTED`/`DENIED`/`PENDING_REVIEW`), `reasonCode` máy đọc được, thông điệp tiếng Việt, danh sách bước kiểm tra, thẻ, lần gán, quyền, phiên bản chính sách. Mã lý do: `CARD_NOT_FOUND`, `CARD_NOT_ACTIVE`, `CARD_LOST`, `CARD_SUSPENDED`, `CARD_DAMAGED`, `CARD_REPLACED`, `CARD_RETURNED`, `CARD_DESTROYED`, `NO_ACTIVE_ASSIGNMENT`, `NO_ENTITLEMENT`, `ENTITLEMENT_NOT_STARTED`, `ENTITLEMENT_EXPIRED`, `ENTITLEMENT_SUSPENDED`, `ENTITLEMENT_REVOKED`, `SITE_NOT_PERMITTED`, `LANE_NOT_PERMITTED`, `DIRECTION_NOT_PERMITTED`, `OUTSIDE_SCHEDULE`, `VEHICLE_BLACKLISTED`, `PLATE_MISMATCH`, `PLATE_REQUIRED`, `VEHICLE_TYPE_NOT_PERMITTED`, `CONCURRENCY_LIMIT`, `USAGE_LIMIT`, `LEGACY_PASS_CREDENTIAL`, `OFFLINE_DECISION` (quyết định Local Core đưa về khi mất mạng), `OK`. Lần gán ở bãi khác không có mã riêng: quyền gửi xe quyết định bãi được dùng (`SITE_NOT_PERMITTED`). | ✅ |
| TQ-62 | Biển số không khớp: `DENY_ON_PLATE_MISMATCH = true` → `DENIED`; ngược lại → `PENDING_REVIEW` để nhân viên đối chiếu. Thiếu biển số khi quyền yêu cầu khớp biển → `PENDING_REVIEW` (`PLATE_REQUIRED`). | ✅ |
| TQ-63 | Mỗi lần đọc thẻ có `eventId` (UUID) duy nhất; gửi lại cùng `eventId` trả lại quyết định cũ, không ghi trùng (đồng bộ từ Local Core cũng vậy). | ✅ |
| TQ-64 | Nhân viên có thể **ghi đè thủ công** (`MANUAL_OVERRIDE`) một quyết định `DENIED`/`PENDING_REVIEW` với lý do bắt buộc; bản ghi gốc giữ nguyên, quyết định ghi đè được thêm vào và hiện ở mục "Ghi đè thủ công". Thẻ `LOST`/`DESTROYED` không được ghi đè. | ✅ |
| TQ-65 | `GRANTED` ở chiều vào ghi `entitlement_usage` và tăng `used_count`; xe ra bằng quyền còn hiệu lực có `covers_parking_fee = true` được miễn phí gửi xe (thay cho kiểm tra vé tháng cũ). | ✅ |
| TQ-66 | Thẻ chưa có trong kho mới nhưng trùng số thẻ/RFID của một vé tháng cũ vẫn được xử lý như trước (`LEGACY_PASS_CREDENTIAL`, có cảnh báo "chưa đăng ký kho") cho tới khi chạy chuyển dữ liệu. | ✅ |

### 3.8 Vòng đời thẻ

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TQ-70 | Khóa (`SUSPENDED`) giữ trạng thái trước đó để mở khóa trả lại đúng trạng thái; mở khóa chỉ áp dụng cho `SUSPENDED`. | ✅ |
| TQ-71 | Báo mất do quản trị (Site Admin, Đối tác, Super Admin) làm: thẻ chuyển `LOST` **ngay**. Nhân viên làn, khách hàng, doanh nghiệp báo mất: thẻ tạm khóa ngay (`SUSPENDED`, cổng đã chặn), quản trị xác nhận thì `LOST`, bác thì thẻ trở lại trạng thái trước. Báo hỏng chỉ quản trị làm, thẻ `DAMAGED` ngay. | ✅ |
| TQ-72 | Đổi thẻ (một transaction): khóa/đánh dấu thẻ cũ (`LOST`/`DAMAGED`/`REPLACED`) → đóng lần gán cũ → cấp thẻ mới từ kho bãi → tạo lần gán mới cùng chủ thể → chuyển các quyền gửi xe còn hiệu lực sang thẻ mới → thu phí đổi thẻ (nếu có) → ghi `card_replacements` nối thẻ cũ với thẻ mới. | ✅ |
| TQ-73 | Thu hồi thẻ: đóng lần gán, gỡ thẻ khỏi quyền và vé tháng; thẻ tốt → `IN_STOCK` tại kho bãi nếu chọn nhập kho ngay, ngược lại `RETURNED` chờ nhập lại; thẻ hỏng → `DAMAGED`; thẻ đã báo mất giữ `LOST`; xử lý tiền cọc (hoàn/giữ). | ✅ |
| TQ-74 | Hủy thẻ (`DESTROYED`) là trạng thái cuối, không đổi được nữa; UID không bao giờ được cấp lại. Thẻ `LOST` hoặc `DAMAGED` chỉ có thể hủy, hoặc mở lại qua Super Admin với lý do (về `ACTIVE` nếu còn lần gán, ngược lại về kho). | ✅ |

### 3.9 Phí & đặt cọc

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TQ-80 | Phí theo chính sách phí thẻ: SITE > PARTNER > GLOBAL, theo loại thẻ nếu có: phí cấp, phí đổi, phí mất thẻ, phí hỏng thẻ, tiền cọc. Form cấp/đổi thẻ tự điền số tiền theo chính sách, người dùng được sửa (ghi lại). | ✅ |
| TQ-81 | Mỗi khoản thu/hoàn tạo một phiếu `card_fee_transactions` (`PT-…`) có phương thức, người thu, bãi; tiền mặt do nhân viên đang mở ca thu thì gắn ca (`cashier_shift_id`). | ✅ |
| TQ-82 | Tiền cọc giữ theo thẻ (`HELD`); khi thu hồi thẻ: hoàn (`REFUNDED`, phiếu chi âm) hoặc giữ lại (`FORFEITED`); khi đổi thẻ: cọc chuyển sang thẻ mới. | ✅ |
| TQ-83 | Doanh thu phí thẻ phải vào sổ giao dịch chung và đối soát ca. | ⚠️ Phụ thuộc GAP-21 (sổ `transactions` hiện bắt buộc `session_id`). Phiếu thu thẻ đã có cột `finance_transaction_id` để nối khi sổ chung hỗ trợ khoản thu ngoài phiên gửi xe. |

### 3.10 Đồng bộ xuống bãi & offline

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TQ-90 | Gói đồng bộ theo bãi chỉ chứa thẻ và quyền liên quan bãi đó (quyền có bãi này trong phạm vi): dấu vân tay UID (SHA-256, không gửi UID gốc), trạng thái, hiệu lực, biển số được phép, lịch; kèm danh sách **thu hồi** (thẻ bị khóa/mất/đổi trong kỳ). | ✅ |
| TQ-91 | Mỗi gói có `version` tăng dần theo bãi và `snapshot_hash`; phiên bản chỉ tăng khi nội dung đổi. Local Core tải gói qua `GET /local-core/sync/card-snapshot` (chứng thực cài đặt, chỉ bãi của mình); mỗi lần tải tính lại `valid_until = lúc tải + OFFLINE_GRACE_HOURS`, đã có đúng gói thì chỉ nhận `unchanged`. Hết hạn mà chưa tải được → Local Core phải từ chối thẻ (offline có giới hạn). | ✅ (Cloud) / ⚠️ (Local Core vật lý) |
| TQ-92 | Local Core xác nhận đã áp dụng gói qua `POST /local-core/sync/card-snapshot/ack` (`ACKNOWLEDGED`, sai mã băm thì `FAILED`); lượt ra vào quyết định offline được đẩy về nhật ký chung với mã `OFFLINE_DECISION`. Màn hình hiển thị lần đồng bộ thành công gần nhất, phiên bản, số thẻ và gói đang chờ. Lệnh khóa thẻ **không** được coi là đã tới bãi offline cho tới khi có xác nhận. | ✅ (Cloud) / ⚠️ (Local Core vật lý) |

### 3.11 Phân quyền

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TQ-100 | Super Admin: toàn quốc. Đối tác: kho đối tác + các bãi của mình. Site Admin: kho và dữ liệu của bãi được gán. Nhân viên làn: tra cứu, xác thực, báo mất, lịch sử trên **làn được gán**. Khách hàng: thẻ, xe, lịch sử của mình. Doanh nghiệp: nhân viên/xe của doanh nghiệp. Chi tiết: [04](04-phan-quyen.md). | ✅ |
| TQ-101 | Module chịu công tắc "Card & Pass" theo portal (`vehicle_card_portal_access`) như các màn hình Card & Pass hiện có; **riêng** xác thực thẻ tại cổng (`/cards/access/verify`, `/cards/access/events`) luôn chạy để không làm dừng làn. | ✅ |

## 4. Tiêu chí chấp nhận

1. Super Admin nhập lô 20 thẻ vào kho nền tảng → kho nền tảng có 20 thẻ `IN_STOCK`; nhập lại cùng dải → `409 NOTHING_TO_IMPORT`, không tạo lô rỗng, trả danh sách 20 UID bị bỏ qua.
2. Site Admin bãi A gửi yêu cầu cấp phát 10 thẻ → Đối tác (hoặc Super Admin) duyệt, chọn 10 thẻ → thẻ `RESERVED` ở kho xuất → xuất kho → Site Admin xác nhận nhận 9, 1 thiếu → kho bãi A có 9 thẻ `IN_STOCK`, 1 thẻ `LOST`, phiếu `RECEIVED` có ghi chênh lệch.
3. Site Admin cấp thẻ cho cư dân (tạo mới hồ sơ, mã căn hộ, xe 51A-123.45), quyền cư dân 12 tháng, cọc 50.000 đ → phiếu `ISS-…`, lần gán `ACTIVE`, quyền `ACTIVE`, thẻ `ACTIVE`, phiếu thu cọc.
4. Quẹt thẻ đó ở làn vào bãi A, biển số khớp → `GRANTED`; ở bãi B → `DENIED / SITE_NOT_PERMITTED`; biển số khác và chính sách không bắt buộc từ chối → `PENDING_REVIEW / PLATE_MISMATCH`.
5. Báo mất thẻ → quẹt lại → `DENIED / CARD_LOST`. Đổi thẻ → thẻ mới `GRANTED` với cùng quyền; Card 360 của thẻ cũ thấy liên kết sang thẻ mới.
6. Gửi lại cùng `eventId` hai lần → một sự kiện.
7. Nhân viên bãi A không xem được thẻ của bãi B (403/không có trong danh sách); Đối tác X không thấy kho của Đối tác Y.
8. Gói đồng bộ bãi A có thẻ của bãi A, không có thẻ chỉ dùng ở bãi B; thẻ vừa báo mất nằm trong danh sách thu hồi; phiên bản tăng sau mỗi thay đổi quyền.

## 5. Khác biệt có chủ đích so với bản thiết kế logic

| Bản thiết kế | Cài đặt | Lý do |
|---|---|---|
| `card_inventory_locations` | `card_warehouses` | Cùng nội dung, tên rõ nghĩa hơn. |
| `card_stock_balances` | Tổng hợp trực tiếp từ `cards` | Số dư lưu riêng dễ lệch; tổng hợp có chỉ mục `(current_warehouse_id, status)` đủ nhanh. |
| `card_distribution_requests/orders/items/receipts` | `card_distribution_orders` (`order_type` = yêu cầu cấp phát / phân bổ) + `card_distribution_items` (trạng thái nhận từng thẻ) | Một phiếu đi hết vòng đời, không phải chép dữ liệu giữa 4 bảng. |
| `card_issuance_items` | Gộp vào `card_issuances` (mỗi thẻ một phiếu, cùng `request_id`) | Mỗi thẻ có phí/cọc/lần gán riêng. |
| `card_assignment_histories` | Chính các dòng `card_assignments` (không ghi đè) + `card_audit_logs` | TQ-42. |
| `access_rules` | `access_profile_rules` | Tránh trùng tên bảng `local_access_rules` của Local Core. |
| `card_loss_reports`, `card_damage_reports` | `card_incident_reports` (`report_type`) | Cùng quy trình xử lý. |
| `card_replacement_requests` | `card_issuance_requests` với `request_type = REPLACEMENT` | Cùng luồng duyệt. |
| `card_access_evidence`, `card_access_overrides` | Cột bằng chứng trên `card_access_events`; ghi đè là một dòng `card_access_decisions` (`MANUAL_OVERRIDE`) | Một sự kiện có thể có nhiều quyết định theo thời gian. |
| `card_deposit_refunds`, `card_fee_refunds` | Phiếu `card_fee_transactions` số tiền âm + trạng thái `card_deposits` | Một sổ thu/chi duy nhất cho thẻ. |
| `reader_devices/site/lane assignments/configurations/events` | `card_readers` (bãi, làn, cấu hình JSON, liên kết `devices`) + sự kiện trong `card_access_events.reader_id` | Đầu đọc là một thiết bị của làn; không trùng bảng `devices`. |
| `device_card_sync_jobs`, `device_sync_logs` | `card_sync_jobs` | Mỗi dòng vừa là gói vừa là nhật ký giao nhận. |
| `card_assignment_parties` | Chưa làm (giai đoạn sau) | Theo khuyến nghị: bản đầu một chủ thể chính cho mỗi lần gán. |

## 6. Menu theo portal

Chi tiết từng mục và đường dẫn: [06 · Màn hình](06-man-hinh.md).

| Portal | Nhóm menu | Nội dung |
|---|---|---|
| Super Admin | 05 · Card & Access Management | Menu ba cấp: Card Dashboard; 8 thư mục Card Master Data, Card Inventory, Card Distribution, Card Issuance, Card Assignment, Access Entitlements, Card Lifecycle, Card Access Monitoring (tổng 33 mục con, mỗi mục mở một tab riêng; Card Access Monitoring gồm cả Local Core Access Log); Card Fees & Deposits; Card Reports & Audit Logs. Đầu đọc thẻ ở nhóm 08 (thiết bị). Vé tháng tách sang nhóm 06. |
| Đối tác | 07 · Card Management (nhóm vé tháng chuyển xuống 08) | 12 mục: Card Dashboard, Card Inventory, Request Card Allocation, Receive Card Stock, Distribute Cards to Sites, Site Card Inventory, Card Issuance Monitoring, Card Assignment Monitoring, Lost / Damaged Cards, Card Replacement Monitoring, Access History, Card Reports. |
| Site Admin | 04 · Card Operations | 17 mục: Card Dashboard, Card Inventory, Card Issuance, Card Assignment, Customer Cards, Vehicle Cards, Business Cards, Employee Cards, Resident Cards, Visitor Access, Card Replacement, Card Return & Recovery, Card Lock / Unlock, Access History, Access Exceptions, Local Core Access Log, Card Reports. Đầu đọc thẻ ở nhóm 08. |
| Nhân viên làn | 05 · Access Operations | 8 mục: Card Lookup, Verify Card, Vehicle & Plate Verification, Entry / Exit Events, Access Exception, Report Lost Card, Shift Access History, Local Core Access Log. |
| Kỹ thuật | 03 · Device Configuration, 06 · Synchronization Management | Đầu đọc thẻ tại làn; đồng bộ thẻ xuống Local Core. |
| Khách hàng cá nhân | Thẻ gửi xe | 5 mục: View Cards, Request Card, Report Lost Card, Request Replacement, View Access History. |
| Doanh nghiệp | Thẻ của doanh nghiệp | 4 mục: Employee Card Requests, Vehicle Card Assignments, Bulk Import/Export, Card Monitoring. |

Tên mục menu giữ tiếng Anh theo đặc tả, rê chuột hiện tên tiếng Việt; tên tiếng Việt là tiêu đề màn hình, kèm đường dẫn menu phía trên. Các màn hình không còn mục menu riêng (ví dụ phí và cọc của Đối tác, Site Admin) mở từ bảng "Màn hình khác của module thẻ" trên Tổng quan thẻ.

Đường dẫn cũ `/lot/card-pass/cards` và trang kho thẻ cũ `/vehicle-cards` của Super Admin, Đối tác chuyển hướng sang kho thẻ mới.

## 7. Thay đổi ngoài module

| Chỗ sửa | Lý do |
|---|---|
| `role-policy.ts`: tài nguyên `cards` và hàm `cardsAccess` | Quyền theo vai trò cho `/api/cards/*` ([04](04-phan-quyen.md)). |
| `role-policy.ts`: khách hàng cá nhân và doanh nghiệp được đọc `/platform-admin/runtime/features` | Trước đây hai cổng khách hàng báo "Không thể xác minh quyền truy cập" khi mở trang; nay đọc được danh sách trang đang bật như các portal khác. |
| `DashboardLayout.tsx`, `portal-nav-match.ts` | Menu hỗ trợ thư mục con (cấp 2 mở, thu lại được); mục menu có tham số (`?tab=`) được tô sáng đúng một mục; breadcrumb và tiêu đề trang dùng chung khối so khớp menu; cổng khách hàng bỏ qua các kiểm tra chỉ dành cho nhân sự. |
| `roles-access.tsx` | Bảng phân quyền menu hiện cả thư mục và tham số tab để phân biệt các mục cùng trang. |
| `routes/local-core.ts` | Gói đồng bộ thẻ và xác nhận; nhật ký `OFFLINE_DECISION`; trả `400` thay vì lỗi máy chủ khi mã lượt dọn heartbeat không phải số nguyên. |
| `parking-sessions.ts` | Xe ra bằng quyền gửi xe có `covers_parking_fee` được miễn phí, phiếu ghi rõ quyền đã dùng (TQ-65). |
| `api-access.integration.test.mjs` | Sửa lỗi treo của chính bộ kiểm thử: sau `SIGKILL`, `exitCode` vẫn là `null` nên bước dọn dẹp chờ mãi một sự kiện đã xảy ra. |

## 8. Kiểm thử (06/12/2026)

| Bộ | Kết quả |
|---|---|
| Kịch bản nghiệp vụ trên DB thật (AC1–AC8, phân bổ, cấp, gán, quyền, vòng đời, cổng, đồng bộ, cổng khách hàng, phân quyền, yêu cầu nháp) | 177/177 đạt |
| Kịch bản cho menu mới (07/12/2026): tab phân bổ và số đếm, lọc báo mất/hỏng, lịch sử duyệt cấp thẻ, đếm gói quyền, lọc yêu cầu của khách và doanh nghiệp, phân quyền các API mới | 60/60 đạt |
| Bấm thử từng mục menu trên trình duyệt (07/12/2026) | Super Admin 42/42, Đối tác 12/12, Site Admin 16/16, nhân viên làn 7/7, khách cá nhân 5/5, doanh nghiệp 4/4: mỗi mục mở đúng tab, chỉ một mục tô sáng, đường dẫn menu và tiêu đề đúng, không lỗi API hay lỗi console |
| `test:security` (phân quyền theo vai trò) | 21/21 đạt |
| `test:local-core` | 33/33 đạt |
| Rà giao diện 7 vai trò (Super Admin, Đối tác, Site Admin, nhân viên làn, kỹ thuật, khách cá nhân, doanh nghiệp) | Mọi trang thẻ mở được, không lỗi API, menu tô sáng đúng |
| `test:security:http` (40 ca) | 27 đạt, 12 hỏng, 1 bỏ qua. 12 ca hỏng **giống hệt** khi chạy trên nhánh gốc chưa có module thẻ (cùng ca, cùng giá trị sai), thuộc các phần Support/NOC, giao dịch, phiên đăng nhập, thiết bị, dự án lắp đặt; module thẻ không thêm ca hỏng nào. |
