# 11.05 · Sơ đồ trạng thái

Mỗi sơ đồ dưới đây mô tả đúng các chuyển trạng thái mà API cho phép (đối chiếu với `artifacts/api-server/src/routes/cards/*` và `lib/cards/*`). Chuyển trạng thái nào không có trong sơ đồ thì API từ chối với mã `409` và mã lỗi nêu ở cột cuối của bảng.

Quy ước chung:

- Mọi chuyển trạng thái của thẻ đi qua một hàm duy nhất (`changeCardStatus`), ghi `card_status_history` và `card_audit_logs` trong cùng transaction.
- Thao tác làm thẻ mất khả năng dùng bắt buộc có lý do (TQ-05).
- Khi trạng thái thẻ, lần gán hoặc quyền gửi xe đổi, gói đồng bộ của các bãi liên quan được lập lại (TQ-90).

## 1. Thẻ vật lý (`cards.status`)

```mermaid
stateDiagram-v2
    [*] --> IN_STOCK: Nhập lô / chuyển dữ liệu
    IN_STOCK --> RESERVED: Duyệt phiếu phân bổ
    RESERVED --> IN_STOCK: Hủy phiếu hoặc kho nhận xác nhận đã nhận
    RESERVED --> LOST: Thiếu khi nhận
    RESERVED --> DAMAGED: Hỏng khi nhận
    IN_STOCK --> ACTIVE: Cấp thẻ
    ACTIVE --> SUSPENDED: Khóa hoặc báo mất/hỏng chờ xác nhận
    SUSPENDED --> ACTIVE: Mở khóa hoặc báo cáo bị bác
    ACTIVE --> LOST: Báo mất (quản trị)
    SUSPENDED --> LOST: Xác nhận báo mất
    ACTIVE --> DAMAGED: Báo hỏng (quản trị)
    SUSPENDED --> DAMAGED: Xác nhận báo hỏng
    IN_STOCK --> LOST: Báo mất trong kho
    IN_STOCK --> DAMAGED: Báo hỏng trong kho
    RETURNED --> DAMAGED: Báo hỏng
    RETURNED --> LOST: Báo mất
    ACTIVE --> REPLACED: Đổi thẻ (lý do khác mất/hỏng)
    SUSPENDED --> REPLACED: Đổi thẻ
    ACTIVE --> IN_STOCK: Thu hồi, thẻ tốt, nhập kho ngay
    ACTIVE --> RETURNED: Thu hồi, thẻ tốt, chưa nhập kho
    ACTIVE --> DAMAGED: Thu hồi thẻ hỏng
    SUSPENDED --> RETURNED: Thu hồi (kết quả như từ ACTIVE)
    RETURNED --> IN_STOCK: Nhập lại kho
    LOST --> ACTIVE: Mở lại (Super Admin, còn lần gán)
    LOST --> IN_STOCK: Mở lại (Super Admin, không còn lần gán)
    DAMAGED --> ACTIVE: Mở lại (Super Admin, còn lần gán)
    DAMAGED --> IN_STOCK: Mở lại (Super Admin, không còn lần gán)
    IN_STOCK --> DESTROYED: Hủy thẻ
    RETURNED --> DESTROYED: Hủy thẻ
    DAMAGED --> DESTROYED: Hủy thẻ
    LOST --> DESTROYED: Hủy thẻ
    REPLACED --> DESTROYED: Hủy thẻ
    DESTROYED --> [*]
```

| Thao tác | API | Trạng thái được phép | Kết quả | Từ chối |
|---|---|---|---|---|
| Nhập lô | `POST /cards/inventory/batches` | (thẻ mới) | `IN_STOCK` tại kho được chọn | `NOTHING_TO_IMPORT` khi mọi UID đã có |
| Duyệt phân bổ | `POST /cards/distribution/:id/approve` | `IN_STOCK` ở kho xuất | `RESERVED` (vẫn ở kho xuất) | `CARDS_NOT_AVAILABLE`, `INSUFFICIENT_STOCK` |
| Hủy phiếu đã duyệt | `POST /cards/distribution/:id/cancel` | `RESERVED` | `IN_STOCK` tại kho xuất | `ORDER_STATE` |
| Nhận thẻ | `POST /cards/distribution/:id/receive` | `RESERVED` | `IN_STOCK` (đủ) hoặc `DAMAGED` tại kho nhận; `LOST` tại kho xuất (thiếu) | `CARD_NOT_IN_ORDER`, `DISCREPANCY_NOTE_REQUIRED` |
| Cấp thẻ | `POST /cards/issuances` | `IN_STOCK` trong kho của bãi cấp | `ACTIVE` | `CARD_NOT_IN_STOCK`, `CARD_OTHER_WAREHOUSE` |
| Khóa | `POST /cards/:id/lock` | `ACTIVE`, `ISSUED` | `SUSPENDED` (lưu `status_before_suspend`) | `CARD_STATE` |
| Mở khóa | `POST /cards/:id/unlock` | `SUSPENDED` | trạng thái trước khi khóa; báo cáo mất/hỏng đang mở của thẻ chuyển `REJECTED` | `CARD_STATE` |
| Báo mất (mất, bị trộm) | `POST /cards/:id/report-lost`, cổng khách hàng `POST /customer-portal/cards/:id/report-lost` | Quản trị: `ACTIVE`, `ISSUED`, `SUSPENDED`, `IN_STOCK`, `RETURNED`. Nhân viên làn, khách hàng, doanh nghiệp: `ACTIVE`, `ISSUED`, `SUSPENDED` | Quản trị: `LOST` ngay. Nhân viên làn, khách hàng, doanh nghiệp: `SUSPENDED` chờ xác nhận | `CARD_STATE` |
| Báo hỏng | `POST /cards/:id/report-damaged` (chỉ quản trị) | `ACTIVE`, `ISSUED`, `SUSPENDED`, `IN_STOCK`, `RETURNED` | `DAMAGED` ngay | `CARD_STATE` |
| Xác nhận báo cáo | `POST /cards/incidents/:id/confirm` | `ACTIVE`, `ISSUED`, `SUSPENDED` | `LOST` hoặc `DAMAGED` | `INCIDENT_STATE`, `CARD_STATE` |
| Bác báo cáo | `POST /cards/incidents/:id/reject` | `SUSPENDED` | trạng thái trước khi khóa (nếu không còn báo cáo khác đang mở) | `INCIDENT_STATE` |
| Đổi thẻ | `POST /cards/:id/replace` | thẻ cũ `ACTIVE`, `ISSUED`, `SUSPENDED`, `LOST`, `DAMAGED` và có lần gán hiện tại | thẻ cũ `LOST` (lý do mất, bị trộm), `DAMAGED` (lý do hỏng), `REPLACED` (lý do khác); thẻ mới `ACTIVE` | `NO_ACTIVE_ASSIGNMENT`, `ASSIGNMENT_EXPIRED`, `SAME_CARD` |
| Thu hồi | `POST /cards/:id/return` | `ACTIVE`, `ISSUED`, `SUSPENDED`, `LOST`, `DAMAGED` và có lần gán hiện tại | `LOST` giữ nguyên (thẻ đã báo mất không quay lại lưu thông), `DAMAGED`, `IN_STOCK` (thẻ tốt, nhập kho ngay) hoặc `RETURNED` | `NO_ACTIVE_ASSIGNMENT`, `CARD_STATE` |
| Nhập lại kho | `POST /cards/:id/restock` | `RETURNED` | `IN_STOCK` | `CARD_STATE` |
| Hủy thẻ | `POST /cards/:id/destroy` | `IN_STOCK`, `RETURNED`, `DAMAGED`, `LOST`, `REPLACED`, không còn lần gán | `DESTROYED` (trạng thái cuối) | `CARD_STATE` |
| Mở lại | `POST /cards/:id/reopen` (chỉ Super Admin) | `LOST`, `DAMAGED` | `ACTIVE` nếu còn lần gán, ngược lại `IN_STOCK`; báo cáo đang mở chuyển `RESOLVED` | `CARD_STATE`, `WAREHOUSE_INACTIVE` |

Ghi chú:

- `ISSUED` có trong danh mục trạng thái để khớp bản thiết kế, nhưng ở cài đặt hiện tại cấp thẻ và kích hoạt nằm trong **cùng một transaction** nên thẻ đi thẳng `IN_STOCK` sang `ACTIVE`. Mọi kiểm tra nghiệp vụ vẫn chấp nhận `ISSUED` như `ACTIVE` để sẵn sàng cho quy trình "cấp trước, kích hoạt sau" nếu cần.
- Thẻ `RESERVED` vẫn thuộc kho xuất cho tới khi kho nhận xác nhận (TQ-22, TQ-23). Phiếu `IN_TRANSIT` không đổi trạng thái thẻ.
- Tại cổng, trạng thái khác `ACTIVE` bị từ chối với mã lý do riêng: `IN_STOCK`, `RESERVED`, `ISSUED` → `CARD_NOT_ACTIVE`; `SUSPENDED` → `CARD_SUSPENDED`; `LOST` → `CARD_LOST`; `DAMAGED` → `CARD_DAMAGED`; `RETURNED` → `CARD_RETURNED`; `REPLACED` → `CARD_REPLACED`; `DESTROYED` → `CARD_DESTROYED`.
- Dữ liệu chuyển từ kho thẻ PR 1 giữ trạng thái tương ứng: `in_stock`, `allocated`, `assigned` → `IN_STOCK`; `locked` → `SUSPENDED`; `lost` → `LOST`; `damaged` → `DAMAGED`; `retired` → `DESTROYED` ([08](08-chuyen-du-lieu.md)).

## 2. Phiếu phân bổ và yêu cầu cấp phát (`card_distribution_orders.status`)

Một bảng dùng cho hai loại phiếu (`order_type`): `ALLOCATION_REQUEST` do kho nhận lập để xin thẻ, `DISTRIBUTION` do kho xuất lập để chuyển thẻ.

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Lập phiếu
    DRAFT --> SUBMITTED: Gửi
    DRAFT --> APPROVED: Kho xuất duyệt ngay
    SUBMITTED --> APPROVED: Kho xuất duyệt và chọn thẻ
    SUBMITTED --> REJECTED: Kho xuất từ chối
    DRAFT --> CANCELLED: Hủy
    SUBMITTED --> CANCELLED: Hủy
    APPROVED --> CANCELLED: Kho xuất hủy, thẻ về IN_STOCK
    APPROVED --> IN_TRANSIT: Xuất kho
    IN_TRANSIT --> RECEIVED: Kho nhận xác nhận, ghi thiếu/hỏng
    RECEIVED --> COMPLETED: Hoàn tất
    REJECTED --> [*]
    CANCELLED --> [*]
    COMPLETED --> [*]
```

| Bước | Ai làm | Ghi chú |
|---|---|---|
| Lập, gửi | Kho xuất hoặc kho nhận | Chiều hợp lệ: nền tảng ↔ đối tác, nền tảng ↔ bãi, đối tác ↔ bãi của chính đối tác (TQ-21). |
| Duyệt, từ chối | Chỉ quản lý kho xuất (`SCOPE_DENIED` nếu khác) | Duyệt chọn thẻ cụ thể: tự động theo sản phẩm hoặc danh sách UID dán vào. Từ chối bắt buộc lý do. |
| Hủy | Kho xuất ở mọi bước trước xuất kho; kho nhận chỉ khi `DRAFT`, `SUBMITTED` | Hủy phiếu đã duyệt trả thẻ `RESERVED` về `IN_STOCK`. |
| Xuất kho | Kho xuất | Ghi `TRANSFER_OUT` cho từng thẻ, chưa đổi vị trí thẻ. |
| Nhận | Kho nhận | Chỉ lúc này vị trí thẻ đổi sang kho nhận. Thiếu hoặc hỏng bắt buộc ghi chú chênh lệch. |
| Hoàn tất | Kho xuất hoặc kho nhận | Đóng phiếu. |

Trạng thái từng dòng thẻ trong phiếu (`card_distribution_items.item_status`): `PICKED` khi duyệt, sau đó `RECEIVED`, `MISSING` hoặc `DAMAGED` khi nhận.

## 3. Yêu cầu cấp thẻ (`card_issuance_requests.status`)

Nguồn yêu cầu (`source`): `PORTAL_STAFF` (Site Admin lập), `CUSTOMER_PORTAL`, `BUSINESS_PORTAL`, `MIGRATION`. Loại (`request_type`): `NEW`, `ADDITIONAL`, `REPLACEMENT`.

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Lưu nháp
    [*] --> SUBMITTED: Gửi yêu cầu
    DRAFT --> SUBMITTED: Gửi duyệt
    SUBMITTED --> APPROVED: Duyệt
    SUBMITTED --> REJECTED: Từ chối (bắt buộc lý do)
    DRAFT --> CANCELLED: Hủy
    SUBMITTED --> CANCELLED: Hủy
    APPROVED --> CANCELLED: Hủy
    APPROVED --> FULFILLED: Cấp đủ số lượng
    SUBMITTED --> FULFILLED: Cấp đủ (không cần bước duyệt riêng)
    FULFILLED --> [*]
    REJECTED --> [*]
    CANCELLED --> [*]
```

- Yêu cầu nháp (tạo qua API với `submit: false`) vào hàng chờ duyệt bằng `POST /cards/requests/:id/submit`. Màn hình và cổng khách hàng luôn gửi thẳng (`SUBMITTED`).
- Khi `REQUIRE_ISSUANCE_APPROVAL = true`, Site Admin **không** tự duyệt được (`APPROVER_REQUIRED`) và chỉ cấp được yêu cầu đã `APPROVED`; Đối tác hoặc Super Admin duyệt. Khi chính sách không bắt buộc duyệt, yêu cầu `SUBMITTED` được cấp ngay (việc cấp chính là quyết định của bãi).
- Mỗi lần cấp từ yêu cầu tăng `fulfilled_quantity`; đủ `quantity` thì yêu cầu chuyển `FULFILLED`.
- Khách hàng và doanh nghiệp chỉ tạo yêu cầu; họ không tự duyệt, không tự kích hoạt thẻ (TQ-32).

## 4. Lần gán (`card_assignments.status`)

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: Cấp thẻ / gán thêm (valid_from đã tới)
    [*] --> PENDING: Cấp thẻ / gán thêm (valid_from ở tương lai)
    PENDING --> ACTIVE: Tới valid_from
    ACTIVE --> EXPIRED: Qua valid_to
    ACTIVE --> REVOKED: Thu hồi thẻ, đổi thẻ, đổi người dùng, gỡ lần gán phụ
    PENDING --> REVOKED: Như trên
    EXPIRED --> [*]
    REVOKED --> [*]
```

- Loại lần gán: `PRIMARY` (một lần gán chính hiệu lực cho mỗi thẻ, ràng buộc bằng unique index), `SECONDARY`, `TEMPORARY` (bắt buộc `valid_to`).
- Lần gán chính chỉ kết thúc qua thu hồi thẻ, đổi thẻ hoặc đổi người dùng (`PRIMARY_ASSIGNMENT` nếu gỡ trực tiếp). Lần gán phụ gỡ bằng `POST /cards/assignments/:id/revoke`.
- `PENDING` sang `ACTIVE` và `ACTIVE` sang `EXPIRED` được cập nhật khi danh sách được mở; tại cổng, engine luôn so `valid_from`/`valid_to` với thời điểm quẹt nên không phụ thuộc lần cập nhật đó.
- Không ghi đè lần gán: đổi người dùng đóng lần gán cũ (`REVOKED`, lý do) rồi tạo lần gán mới (TQ-42).

## 5. Quyền gửi xe (`parking_entitlements.status`)

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: Tạo quyền (valid_from đã tới)
    [*] --> PENDING: Tạo quyền (valid_from ở tương lai)
    PENDING --> ACTIVE: Tới valid_from
    ACTIVE --> EXPIRED: Qua valid_to
    PENDING --> EXPIRED: Qua valid_to
    EXPIRED --> ACTIVE: Gia hạn valid_to
    ACTIVE --> SUSPENDED: Tạm ngưng (lý do)
    SUSPENDED --> ACTIVE: Kích hoạt lại
    ACTIVE --> REVOKED: Thu hồi (lý do), gỡ mọi thẻ
    SUSPENDED --> REVOKED: Thu hồi
    EXPIRED --> REVOKED: Thu hồi
    REVOKED --> [*]
```

- Quyền liên kết **vé tháng** (`ticket_id` khác rỗng) lấy trạng thái từ vé: vé hoặc hội viên `cancelled` → `REVOKED`; hội viên `suspended` → `SUSPENDED`; quá `expires_at` → `EXPIRED`; còn lại `ACTIVE`. Gia hạn, tạm ngưng, hủy vé làm ở màn hình vé tháng; module thẻ chỉ tạm ngưng, mở lại sau tạm ngưng hoặc thu hồi quyền, còn kích hoạt quyền vé tháng đang ở trạng thái khác `SUSPENDED` bị từ chối (`PASS_MANAGED`). Tại cổng, engine đọc trực tiếp vé tháng nên không phụ thuộc trạng thái sao chép.
- `REVOKED` là trạng thái cuối (`ENTITLEMENT_REVOKED`): cần quyền mới thì tạo quyền mới.
- Liên kết thẻ và xe của quyền (`entitlement_cards`, `entitlement_vehicles`) có trạng thái `ACTIVE` hoặc `REMOVED`; thu hồi quyền hoặc thu hồi thẻ chuyển liên kết sang `REMOVED`; đổi thẻ chuyển liên kết sang thẻ mới.

## 6. Báo mất, báo hỏng (`card_incident_reports.status`)

```mermaid
stateDiagram-v2
    [*] --> OPEN: Nhân viên làn hoặc khách hàng báo (thẻ tạm khóa)
    [*] --> CONFIRMED: Quản trị báo (thẻ LOST/DAMAGED ngay)
    OPEN --> CONFIRMED: Quản trị xác nhận
    OPEN --> REJECTED: Quản trị bác / mở khóa thẻ
    OPEN --> RESOLVED: Đổi thẻ / Super Admin mở lại thẻ
    CONFIRMED --> RESOLVED: Đổi thẻ / Super Admin mở lại thẻ
    REJECTED --> [*]
    RESOLVED --> [*]
```

Loại báo cáo (`report_type`): `LOST`, `DAMAGED`, `STOLEN` (bị trộm, xử lý như mất). Người báo (`reported_by_type`): `STAFF` (quản trị), `OPERATOR` (nhân viên làn), `CUSTOMER`, `BUSINESS`, `SYSTEM`.

## 7. Tiền cọc (`card_deposits.status`)

```mermaid
stateDiagram-v2
    [*] --> HELD: Thu cọc khi cấp thẻ
    HELD --> REFUNDED: Thu hồi thẻ, hoàn cọc (phiếu chi âm)
    HELD --> FORFEITED: Thu hồi thẻ, giữ lại cọc
    HELD --> TRANSFERRED: Đổi thẻ, cọc chuyển sang thẻ mới
    REFUNDED --> [*]
    FORFEITED --> [*]
    TRANSFERRED --> [*]
```

Khi đổi thẻ, dòng cọc của thẻ cũ chuyển `TRANSFERRED` và một dòng `HELD` mới được tạo cho thẻ mới cùng số tiền, cùng phiếu thu gốc (TQ-82). Thu hồi với lựa chọn "không xử lý cọc" nhưng thẻ còn cọc được ghi là giữ lại (`FORFEITED`) để sổ cọc không treo.

## 8. Gói đồng bộ xuống bãi (`card_sync_jobs.status`)

```mermaid
stateDiagram-v2
    [*] --> GENERATED: Nội dung quyền của bãi thay đổi / tạo lại thủ công
    GENERATED --> DELIVERED: Local Core tải gói
    DELIVERED --> DELIVERED: Tải lại (valid_until tính lại)
    DELIVERED --> ACKNOWLEDGED: Local Core xác nhận, mã băm khớp
    DELIVERED --> FAILED: Mã băm sai hoặc Local Core báo không áp dụng được
    GENERATED --> SUPERSEDED: Có phiên bản mới hơn
    DELIVERED --> SUPERSEDED: Có phiên bản mới hơn
    ACKNOWLEDGED --> [*]
    FAILED --> [*]
    SUPERSEDED --> [*]
```

- Phiên bản (`version`) chỉ tăng khi **nội dung** gói đổi (so `snapshot_hash`); tải lại cùng nội dung giữ nguyên phiên bản nhưng `valid_until` được tính lại từ lúc tải (`OFFLINE_GRACE_HOURS`). Gói `FAILED` luôn được lập lại ở lần tải sau.
- Gói cũ được áp dụng sau khi đã có gói mới vẫn được ghi nhận thời điểm, nhưng API trả `superseded: true` để Local Core tải lại bản mới nhất.
- Lệnh khóa thẻ chỉ được coi là đã tới bãi offline khi gói chứa lệnh đó ở trạng thái `ACKNOWLEDGED` (TQ-92).
