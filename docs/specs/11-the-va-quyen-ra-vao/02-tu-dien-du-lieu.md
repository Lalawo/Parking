# 02 · Từ điển dữ liệu

Sinh tự động từ catalog PostgreSQL của bản dựng (38 bảng mới, schema `lib/db/src/schema/card-access.ts`). Các bảng dùng chung của nền tảng (`parking_lots`, `partners`, `customers`, `vehicles`, `organizations`, `staff`, `users`, `tickets`, `devices`, `cashier_shifts`) **không** bị sao chép: module thẻ chỉ tham chiếu ID của chúng.

Quy ước: **Bắt buộc** = NOT NULL. Khóa ngoại ghi dạng `→ bảng.cột`. Trạng thái và mã loại liệt kê ở [05 · Sơ đồ trạng thái](05-trang-thai.md).

## Mục lục

- **A. Danh mục và chính sách**: [`card_types`](#card_types), [`card_technologies`](#card_technologies), [`card_formats`](#card_formats), [`card_providers`](#card_providers), [`card_products`](#card_products), [`card_policies`](#card_policies), [`card_policy_rules`](#card_policy_rules), [`card_fee_policies`](#card_fee_policies), [`access_profiles`](#access_profiles), [`access_profile_rules`](#access_profile_rules)
- **B. Kho và phân bổ**: [`card_warehouses`](#card_warehouses), [`card_batches`](#card_batches), [`cards`](#cards), [`card_stock_transactions`](#card_stock_transactions), [`card_distribution_orders`](#card_distribution_orders), [`card_distribution_items`](#card_distribution_items)
- **C. Cấp thẻ và gán thẻ**: [`card_issuance_requests`](#card_issuance_requests), [`card_issuance_approvals`](#card_issuance_approvals), [`card_issuances`](#card_issuances), [`card_assignments`](#card_assignments)
- **D. Quyền gửi xe**: [`parking_entitlements`](#parking_entitlements), [`entitlement_sites`](#entitlement_sites), [`entitlement_vehicles`](#entitlement_vehicles), [`entitlement_cards`](#entitlement_cards), [`entitlement_schedules`](#entitlement_schedules), [`entitlement_history`](#entitlement_history), [`entitlement_usage`](#entitlement_usage)
- **E. Vòng đời thẻ**: [`card_status_histories`](#card_status_histories), [`card_incident_reports`](#card_incident_reports), [`card_replacements`](#card_replacements), [`card_returns`](#card_returns)
- **F. Ra vào, đầu đọc và đồng bộ**: [`card_access_events`](#card_access_events), [`card_access_decisions`](#card_access_decisions), [`card_readers`](#card_readers), [`card_sync_jobs`](#card_sync_jobs)
- **G. Phí, cọc và nhật ký**: [`card_fee_transactions`](#card_fee_transactions), [`card_deposits`](#card_deposits), [`card_audit_logs`](#card_audit_logs)

## A. Danh mục và chính sách

### card_types

Loại thẻ theo đối tượng sử dụng (khách hàng, cư dân, nhân viên, doanh nghiệp, xe, nhân sự bãi, khách vãng lai, VIP). Không có loại "thẻ tháng": vé tháng là quyền gửi xe.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `code` | text | ✔ |  | Mã nghiệp vụ, duy nhất |
| `name` | text | ✔ |  | Tên hiển thị |
| `description` | text |  |  | Mô tả |
| `default_target_type` | text | ✔ | `'CUSTOMER'` | Đối tượng mặc định khi cấp thẻ loại này |
| `status` | text | ✔ | `'active'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `sort_order` | integer | ✔ | `0` | Thứ tự hiển thị |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_types_status_check`: `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`
- `card_types_target_check`: `CHECK ((default_target_type = ANY (ARRAY['CUSTOMER'::text, 'RESIDENT'::text, 'EMPLOYEE'::text, 'VISITOR'::text, 'VEHICLE'::text, 'BUSINESS'::text, 'STAFF'::text])))`

Chỉ mục:

- `card_types_code_unique`: UNIQUE (code)

### card_technologies

Công nghệ đọc thẻ (RFID 125 kHz, Mifare 13,56 MHz, UHF, NFC, QR) và kiểu nhận diện.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `code` | text | ✔ |  | Mã nghiệp vụ, duy nhất |
| `name` | text | ✔ |  | Tên hiển thị |
| `credential_kind` | text | ✔ | `'RFID'` | Kiểu nhận diện: RFID, NFC, QR, UHF |
| `description` | text |  |  | Mô tả |
| `status` | text | ✔ | `'active'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_technologies_kind_check`: `CHECK ((credential_kind = ANY (ARRAY['RFID'::text, 'NFC'::text, 'QR'::text, 'UHF'::text])))`
- `card_technologies_status_check`: `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

Chỉ mục:

- `card_technologies_code_unique`: UNIQUE (code)

### card_formats

Định dạng mã thẻ: biểu thức kiểm tra UID và số serial, ví dụ UID hợp lệ.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `code` | text | ✔ |  | Mã nghiệp vụ, duy nhất |
| `name` | text | ✔ |  | Tên hiển thị |
| `technology_id` | integer |  |  | → `card_technologies.id` |
| `uid_pattern` | text | ✔ | `'^[0-9A-Z]{4,32}$'` | Biểu thức chính quy kiểm tra UID |
| `serial_pattern` | text |  |  | Biểu thức chính quy kiểm tra số serial |
| `example` | text |  |  | Ví dụ UID hợp lệ |
| `status` | text | ✔ | `'active'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_formats_status_check`: `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

Chỉ mục:

- `card_formats_code_unique`: UNIQUE (code)

### card_providers

Nhà cung cấp thẻ vật lý.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `code` | text | ✔ |  | Mã nghiệp vụ, duy nhất |
| `name` | text | ✔ |  | Tên hiển thị |
| `contact_name` | text |  |  | Người liên hệ |
| `contact_phone` | text |  |  | Điện thoại liên hệ |
| `contact_email` | text |  |  | Email liên hệ |
| `tax_code` | text |  |  | Mã số thuế |
| `address` | text |  |  | Địa chỉ |
| `status` | text | ✔ | `'active'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `notes` | text |  |  | Ghi chú |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_providers_status_check`: `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

Chỉ mục:

- `card_providers_code_unique`: UNIQUE (code)

### card_products

Sản phẩm thẻ = loại thẻ + công nghệ + định dạng + nhà cung cấp, kèm giá nhập. Mỗi thẻ thuộc đúng một sản phẩm.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `product_code` | text | ✔ |  | Mã sản phẩm thẻ |
| `name` | text | ✔ |  | Tên hiển thị |
| `card_type_id` | integer | ✔ |  | → `card_types.id` |
| `technology_id` | integer | ✔ |  | → `card_technologies.id` |
| `format_id` | integer |  |  | → `card_formats.id` |
| `provider_id` | integer |  |  | → `card_providers.id` |
| `unit_cost` | numeric |  |  | Giá nhập mỗi thẻ (đồng) |
| `description` | text |  |  | Mô tả |
| `status` | text | ✔ | `'active'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_products_status_check`: `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

Chỉ mục:

- `card_products_code_unique`: UNIQUE (product_code)

### card_policies

Chính sách thẻ theo phạm vi GLOBAL, PARTNER hoặc SITE; phạm vi hẹp hơn ghi đè phạm vi rộng hơn.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `code` | text | ✔ |  | Mã nghiệp vụ, duy nhất |
| `name` | text | ✔ |  | Tên hiển thị |
| `scope_type` | text | ✔ | `'GLOBAL'` | Phạm vi áp dụng: GLOBAL, PARTNER, SITE |
| `partner_id` | integer |  |  | → `partners.id` |
| `lot_id` | integer |  |  | → `parking_lots.id` |
| `card_type_id` | integer |  |  | → `card_types.id` |
| `status` | text | ✔ | `'active'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `version` | integer | ✔ | `1` | Phiên bản gói, tăng dần theo bãi |
| `description` | text |  |  | Mô tả |
| `created_by` | integer |  |  | Người dùng (users.id) |
| `updated_by` | integer |  |  | Người dùng (users.id) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_policies_scope_check`: `CHECK ((((scope_type = 'GLOBAL'::text) AND (partner_id IS NULL) AND (lot_id IS NULL)) OR ((scope_type = 'PARTNER'::text) AND (partner_id IS NOT NULL) AND (lot_id IS NULL)) OR ((scope_type = 'SITE'::text) AND (lot_id IS NOT NULL))))`
- `card_policies_status_check`: `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

Chỉ mục:

- `card_policies_code_unique`: UNIQUE (code)

### card_policy_rules

Từng tham số của chính sách (khóa và giá trị), ví dụ REQUIRE_ISSUANCE_APPROVAL, MAX_CARDS_PER_HOLDER, ALLOW_SHARED_CARD, DENY_ON_PLATE_MISMATCH, OFFLINE_GRACE_HOURS.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `policy_id` | integer | ✔ |  | → `card_policies.id` (xóa theo) |
| `rule_type` | text | ✔ |  | Khóa tham số chính sách |
| `rule_value` | text | ✔ |  | Giá trị tham số (JSON) |
| `notes` | text |  |  | Ghi chú |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Ràng buộc:

- `card_policy_rules_type_check`: `CHECK ((rule_type = ANY (ARRAY['ALLOW_SHARED_CARD'::text, 'MAX_ACTIVE_ASSIGNMENTS'::text, 'MAX_CARDS_PER_HOLDER'::text, 'REQUIRE_ISSUANCE_APPROVAL'::text, 'REQUIRE_PLATE_MATCH'::text, 'DENY_ON_PLATE_MISMATCH'::text, 'OFFLINE_GRACE_HOURS'::text, 'MAX_CONCURRENT_SESSIONS'::text, 'ALLOWED_TARGET_TYPES'::text, 'REQUIRE_DEPOSIT'::text])))`

Chỉ mục:

- `card_policy_rules_unique`: UNIQUE (policy_id, rule_type)

### card_fee_policies

Biểu phí thẻ theo phạm vi và loại thẻ: phí cấp, phí đổi, phí mất, phí hỏng, tiền cọc.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `scope_type` | text | ✔ | `'GLOBAL'` | Phạm vi áp dụng: GLOBAL, PARTNER, SITE |
| `partner_id` | integer |  |  | → `partners.id` |
| `lot_id` | integer |  |  | → `parking_lots.id` |
| `card_type_id` | integer |  |  | → `card_types.id` |
| `fee_type` | text | ✔ |  | Loại phí: ISSUE_FEE, REPLACEMENT_FEE, LOST_CARD_FEE, DAMAGED_CARD_FEE, DEPOSIT |
| `amount` | numeric | ✔ |  | Số tiền (đồng, âm là chi ra) |
| `status` | text | ✔ | `'active'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `effective_from` | date |  |  | Hiệu lực từ |
| `effective_to` | date |  |  | Hiệu lực đến |
| `created_by` | integer |  |  | Người dùng (users.id) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_fee_policies_amount_check`: `CHECK ((amount >= (0)::numeric))`
- `card_fee_policies_fee_check`: `CHECK ((fee_type = ANY (ARRAY['ISSUE_FEE'::text, 'REPLACEMENT_FEE'::text, 'LOST_CARD_FEE'::text, 'DAMAGED_CARD_FEE'::text, 'DEPOSIT'::text])))`
- `card_fee_policies_scope_check`: `CHECK ((((scope_type = 'GLOBAL'::text) AND (partner_id IS NULL) AND (lot_id IS NULL)) OR ((scope_type = 'PARTNER'::text) AND (partner_id IS NOT NULL) AND (lot_id IS NULL)) OR ((scope_type = 'SITE'::text) AND (lot_id IS NOT NULL))))`
- `card_fee_policies_status_check`: `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

Chỉ mục:

- `card_fee_policies_scope_idx`: (scope_type, partner_id, lot_id)

### access_profiles

Hồ sơ quyền ra vào dùng lại được (ví dụ "Cư dân tòa A, cổng 1–2, chỉ ô tô").

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `code` | text | ✔ |  | Mã nghiệp vụ, duy nhất |
| `name` | text | ✔ |  | Tên hiển thị |
| `scope_type` | text | ✔ | `'SITE'` | Phạm vi áp dụng: GLOBAL, PARTNER, SITE |
| `partner_id` | integer |  |  | → `partners.id` |
| `lot_id` | integer |  |  | → `parking_lots.id` |
| `description` | text |  |  | Mô tả |
| `status` | text | ✔ | `'active'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `version` | integer | ✔ | `1` | Phiên bản gói, tăng dần theo bãi |
| `created_by` | integer |  |  | Người dùng (users.id) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `access_profiles_scope_check`: `CHECK ((((scope_type = 'GLOBAL'::text) AND (partner_id IS NULL) AND (lot_id IS NULL)) OR ((scope_type = 'PARTNER'::text) AND (partner_id IS NOT NULL) AND (lot_id IS NULL)) OR ((scope_type = 'SITE'::text) AND (lot_id IS NOT NULL))))`
- `access_profiles_status_check`: `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

Chỉ mục:

- `access_profiles_code_unique`: UNIQUE (code)

### access_profile_rules

Quy tắc của hồ sơ quyền: làn, khu vực, chiều vào/ra, loại xe được phép.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `profile_id` | integer | ✔ |  | → `access_profiles.id` (xóa theo) |
| `rule_type` | text | ✔ |  | Khóa tham số chính sách |
| `rule_value` | text | ✔ |  | Giá trị tham số (JSON) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Ràng buộc:

- `access_profile_rules_type_check`: `CHECK ((rule_type = ANY (ARRAY['LANE'::text, 'DENY_LANE'::text, 'ZONE'::text, 'DIRECTION'::text, 'VEHICLE_TYPE'::text, 'SCHEDULE'::text])))`

Chỉ mục:

- `access_profile_rules_profile_idx`: (profile_id)

## B. Kho và phân bổ

### card_warehouses

Kho thẻ 3 cấp: một kho nền tảng, một kho cho mỗi đối tác, một kho cho mỗi bãi. Tạo tự động khi cần.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `code` | text | ✔ |  | Mã nghiệp vụ, duy nhất |
| `name` | text | ✔ |  | Tên hiển thị |
| `location_type` | text | ✔ |  | Cấp kho: PLATFORM, PARTNER, SITE |
| `partner_id` | integer |  |  | → `partners.id` |
| `lot_id` | integer |  |  | → `parking_lots.id` |
| `address` | text |  |  | Địa chỉ |
| `status` | text | ✔ | `'active'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_warehouses_status_check`: `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`
- `card_warehouses_type_check`: `CHECK ((((location_type = 'PLATFORM'::text) AND (partner_id IS NULL) AND (lot_id IS NULL)) OR ((location_type = 'PARTNER'::text) AND (partner_id IS NOT NULL) AND (lot_id IS NULL)) OR ((location_type = 'SITE'::text) AND (lot_id IS NOT NULL))))`

Chỉ mục:

- `card_warehouses_code_unique`: UNIQUE (code)
- `card_warehouses_lot_unique`: UNIQUE (lot_id) WHERE (location_type = 'SITE'::text)
- `card_warehouses_partner_unique`: UNIQUE (partner_id) WHERE (location_type = 'PARTNER'::text)

### card_batches

Lô nhập thẻ: sản phẩm, số lượng, kho nhận, người nhập.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `batch_code` | text | ✔ |  | Mã lô LO-… |
| `provider_id` | integer |  |  | → `card_providers.id` |
| `product_id` | integer | ✔ |  | → `card_products.id` |
| `warehouse_id` | integer | ✔ |  | → `card_warehouses.id` |
| `quantity` | integer | ✔ |  | Số lượng thẻ |
| `received_quantity` | integer | ✔ | `0` | Số thẻ thực nhận |
| `received_date` | date |  |  | Ngày nhận lô |
| `status` | text | ✔ | `'RECEIVED'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `notes` | text |  |  | Ghi chú |
| `created_by` | integer |  |  | Người dùng (users.id) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_batches_quantity_check`: `CHECK (((quantity > 0) AND (received_quantity >= 0)))`
- `card_batches_status_check`: `CHECK ((status = ANY (ARRAY['RECEIVING'::text, 'RECEIVED'::text, 'CLOSED'::text, 'CANCELLED'::text])))`

Chỉ mục:

- `card_batches_code_unique`: UNIQUE (batch_code)

### cards

Thẻ vật lý. Một UID chuẩn hóa là duy nhất trong không gian định danh; không lưu khách hàng hay xe trên bảng này.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `card_code` | text | ✔ |  | Mã thẻ CRD-nnnnnnn do hệ thống cấp |
| `uid_namespace` | text | ✔ | `'GLOBAL'` | Không gian định danh của UID (mặc định GLOBAL) |
| `card_uid` | text | ✔ |  | UID đã chuẩn hóa (bỏ khoảng trắng, chữ hoa); duy nhất trong không gian định danh |
| `uid_fingerprint` | text | ✔ |  | SHA-256 của UID, dùng trong gói đồng bộ |
| `card_serial` | text |  |  | Số in trên thẻ, duy nhất nếu có |
| `product_id` | integer | ✔ |  | → `card_products.id` |
| `batch_id` | integer |  |  | → `card_batches.id` |
| `issuer_partner_id` | integer |  |  | → `partners.id` |
| `current_warehouse_id` | integer | ✔ |  | → `card_warehouses.id` |
| `status` | text | ✔ | `'IN_STOCK'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `status_before_suspend` | text |  |  | Trạng thái trước khi khóa, để mở khóa trả về đúng trạng thái |
| `status_reason` | text |  |  | Lý do của trạng thái hiện tại |
| `issued_at` | timestamptz |  |  | Thời điểm cấp |
| `activated_at` | timestamptz |  |  | Thời điểm kích hoạt |
| `last_used_at` | timestamptz |  |  | Lần quẹt gần nhất |
| `legacy_card_pass_card_id` | integer |  |  | Thẻ tương ứng trong kho cũ của PR 1 (`card_pass_cards.id`), ghi khi chuyển dữ liệu; tham chiếu không ràng buộc khóa ngoại |
| `notes` | text |  |  | Ghi chú |
| `created_by` | integer |  |  | Người dùng (users.id) |
| `updated_by` | integer |  |  | Người dùng (users.id) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `cards_status_check`: `CHECK ((status = ANY (ARRAY['IN_STOCK'::text, 'RESERVED'::text, 'ISSUED'::text, 'ACTIVE'::text, 'SUSPENDED'::text, 'LOST'::text, 'DAMAGED'::text, 'RETURNED'::text, 'REPLACED'::text, 'DESTROYED'::text])))`

Chỉ mục:

- `cards_code_unique`: UNIQUE (card_code)
- `cards_fingerprint_idx`: (uid_fingerprint)
- `cards_product_idx`: (product_id)
- `cards_serial_unique`: UNIQUE (card_serial) WHERE (card_serial IS NOT NULL)
- `cards_status_idx`: (status)
- `cards_uid_unique`: UNIQUE (uid_namespace, card_uid)
- `cards_warehouse_status_idx`: (current_warehouse_id, status)

### card_stock_transactions

Sổ giao dịch kho: mỗi lần nhập, xuất, nhận, giữ chỗ, cấp, trả, kiểm kê, hủy sinh một dòng.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `card_id` | integer | ✔ |  | → `cards.id` |
| `transaction_type` | text | ✔ |  | Loại giao dịch kho: IMPORT, SHIP, RECEIVE, RESERVE, ISSUE, RETURN, STOCKTAKE, DESTROY… |
| `from_warehouse_id` | integer |  |  | → `card_warehouses.id` |
| `to_warehouse_id` | integer |  |  | → `card_warehouses.id` |
| `reference_type` | text |  |  | Loại chứng từ gốc |
| `reference_id` | integer |  |  | ID chứng từ gốc |
| `reference_code` | text |  |  | Mã chứng từ gốc |
| `note` | text |  |  | Ghi chú |
| `created_by` | integer |  |  | Người dùng (users.id) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Ràng buộc:

- `card_stock_txn_type_check`: `CHECK ((transaction_type = ANY (ARRAY['RECEIVE'::text, 'TRANSFER_OUT'::text, 'TRANSFER_IN'::text, 'RESERVE'::text, 'RELEASE'::text, 'ISSUE'::text, 'RETURN'::text, 'ADJUST'::text, 'WRITE_OFF'::text, 'DESTROY'::text, 'STOCKTAKE'::text, 'MIGRATION'::text])))`

Chỉ mục:

- `card_stock_txn_card_idx`: (card_id, created_at)
- `card_stock_txn_from_idx`: (from_warehouse_id, created_at)
- `card_stock_txn_to_idx`: (to_warehouse_id, created_at)

### card_distribution_orders

Phiếu phân bổ thẻ giữa các kho (hoặc yêu cầu cấp phát của cấp dưới), có vòng đời DRAFT đến COMPLETED.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `order_code` | text | ✔ |  | Mã phiếu PB-yyyymm-nnnn |
| `order_type` | text | ✔ | `'DISTRIBUTION'` | ALLOCATION_REQUEST (cấp dưới xin thẻ), DISTRIBUTION (cấp trên đẩy thẻ), RETURN (trả về kho trên) |
| `from_warehouse_id` | integer | ✔ |  | → `card_warehouses.id` |
| `to_warehouse_id` | integer | ✔ |  | → `card_warehouses.id` |
| `product_id` | integer |  |  | → `card_products.id` |
| `requested_quantity` | integer | ✔ |  | Số thẻ yêu cầu |
| `shipped_quantity` | integer | ✔ | `0` | Số thẻ đã xuất |
| `received_quantity` | integer | ✔ | `0` | Số thẻ thực nhận |
| `status` | text | ✔ | `'DRAFT'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `requested_by` | integer |  |  | Người dùng (users.id) |
| `approved_by` | integer |  |  | Người duyệt |
| `approved_at` | timestamptz |  |  | Thời điểm duyệt |
| `shipped_by` | integer |  |  | Người xuất kho |
| `shipped_at` | timestamptz |  |  | Thời điểm xuất kho |
| `delivery_date` | date |  |  | Ngày giao dự kiến |
| `received_by` | integer |  |  | Người nhận |
| `received_at` | timestamptz |  |  | Thời điểm nhận |
| `completed_at` | timestamptz |  |  | Thời điểm hoàn tất |
| `discrepancy_note` | text |  |  | Giải thích chênh lệch |
| `rejection_reason` | text |  |  | Lý do từ chối |
| `notes` | text |  |  | Ghi chú |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_distribution_orders_qty_check`: `CHECK (((requested_quantity > 0) AND (from_warehouse_id <> to_warehouse_id)))`
- `card_distribution_orders_status_check`: `CHECK ((status = ANY (ARRAY['DRAFT'::text, 'SUBMITTED'::text, 'APPROVED'::text, 'IN_TRANSIT'::text, 'RECEIVED'::text, 'COMPLETED'::text, 'REJECTED'::text, 'CANCELLED'::text])))`
- `card_distribution_orders_type_check`: `CHECK ((order_type = ANY (ARRAY['ALLOCATION_REQUEST'::text, 'DISTRIBUTION'::text])))`

Chỉ mục:

- `card_distribution_orders_code_unique`: UNIQUE (order_code)
- `card_distribution_orders_from_idx`: (from_warehouse_id, status)
- `card_distribution_orders_to_idx`: (to_warehouse_id, status)

### card_distribution_items

Từng thẻ trên phiếu phân bổ và kết quả nhận (đã nhận, thiếu, hỏng).

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `order_id` | integer | ✔ |  | → `card_distribution_orders.id` (xóa theo) |
| `card_id` | integer | ✔ |  | → `cards.id` |
| `item_status` | text | ✔ | `'PICKED'` | Kết quả nhận từng thẻ: PENDING, RECEIVED, MISSING, DAMAGED |
| `received_note` | text |  |  | Ghi chú khi nhận |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Ràng buộc:

- `card_distribution_items_status_check`: `CHECK ((item_status = ANY (ARRAY['PICKED'::text, 'RECEIVED'::text, 'MISSING'::text, 'DAMAGED'::text])))`

Chỉ mục:

- `card_distribution_items_card_idx`: (card_id)
- `card_distribution_items_unique`: UNIQUE (order_id, card_id)

## C. Cấp thẻ và gán thẻ

### card_issuance_requests

Yêu cầu cấp thẻ hoặc đổi thẻ từ bãi, khách hàng hoặc doanh nghiệp.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `request_code` | text | ✔ |  | Mã yêu cầu YC-… |
| `request_type` | text | ✔ | `'NEW'` | NEW (cấp mới) hoặc REPLACEMENT (đổi thẻ) |
| `requester_type` | text | ✔ | `'SITE'` | Nguồn yêu cầu: SITE, CUSTOMER, BUSINESS |
| `requester_user_id` | integer |  |  | Người dùng (users.id) |
| `source` | text | ✔ | `'PORTAL_STAFF'` | Kênh tạo: PORTAL, CUSTOMER_PORTAL, BUSINESS_PORTAL, LOCAL_CORE… |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `partner_id` | integer | ✔ |  | → `partners.id` |
| `target_type` | text | ✔ |  | Đối tượng: CUSTOMER, RESIDENT, EMPLOYEE, VISITOR, VEHICLE, BUSINESS, STAFF |
| `customer_id` | integer |  |  | → `customers.id` |
| `vehicle_id` | integer |  |  | → `vehicles.id` |
| `organization_id` | integer |  |  | → `organizations.id` |
| `staff_id` | integer |  |  | → `staff.id` |
| `holder_name` | text |  |  | Tên người dùng thẻ |
| `holder_phone` | text |  |  | Điện thoại người dùng thẻ |
| `plate_number` | text |  |  | Biển số (đã chuẩn hóa) |
| `vehicle_type` | text |  |  | Loại xe: car, motorbike, truck… |
| `apartment_code` | text |  |  | Mã căn hộ (cư dân) |
| `employee_code` | text |  |  | Mã nhân viên |
| `card_type_id` | integer |  |  | → `card_types.id` |
| `product_id` | integer |  |  | → `card_products.id` |
| `quantity` | integer | ✔ | `1` | Số lượng thẻ |
| `fulfilled_quantity` | integer | ✔ | `0` | Số thẻ đã cấp theo yêu cầu |
| `entitlement_type` | text |  |  | Loại quyền: MONTHLY_PASS, QUARTERLY_PASS, YEARLY_PASS, RESIDENT, EMPLOYEE, CORPORATE, VIP, VISITOR, FREE, CONTRACT, SINGLE_USE |
| `ticket_id` | integer |  |  | → `tickets.id` |
| `valid_from` | date |  |  | Hiệu lực từ |
| `valid_to` | date |  |  | Hiệu lực đến (trống là không thời hạn) |
| `proposed_fee` | numeric |  |  | Phí đề xuất |
| `proposed_deposit` | numeric |  |  | Cọc đề xuất |
| `replaces_card_id` | integer |  |  | → `cards.id` |
| `status` | text | ✔ | `'SUBMITTED'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `decision_note` | text |  |  | Ghi chú quyết định |
| `decided_by` | integer |  |  | Người quyết định |
| `decided_at` | timestamptz |  |  | Thời điểm quyết định |
| `fulfilled_at` | timestamptz |  |  | Thời điểm đã cấp xong |
| `notes` | text |  |  | Ghi chú |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_issuance_requests_qty_check`: `CHECK ((((quantity >= 1) AND (quantity <= 500)) AND (fulfilled_quantity >= 0)))`
- `card_issuance_requests_source_check`: `CHECK ((source = ANY (ARRAY['PORTAL_STAFF'::text, 'CUSTOMER_PORTAL'::text, 'BUSINESS_PORTAL'::text, 'MIGRATION'::text])))`
- `card_issuance_requests_status_check`: `CHECK ((status = ANY (ARRAY['DRAFT'::text, 'SUBMITTED'::text, 'APPROVED'::text, 'REJECTED'::text, 'FULFILLED'::text, 'CANCELLED'::text])))`
- `card_issuance_requests_target_check`: `CHECK ((target_type = ANY (ARRAY['CUSTOMER'::text, 'RESIDENT'::text, 'EMPLOYEE'::text, 'VISITOR'::text, 'VEHICLE'::text, 'BUSINESS'::text, 'STAFF'::text])))`
- `card_issuance_requests_type_check`: `CHECK ((request_type = ANY (ARRAY['NEW'::text, 'ADDITIONAL'::text, 'REPLACEMENT'::text])))`

Chỉ mục:

- `card_issuance_requests_code_unique`: UNIQUE (request_code)
- `card_issuance_requests_lot_status_idx`: (lot_id, status)

### card_issuance_approvals

Lượt duyệt hoặc từ chối một yêu cầu cấp thẻ.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `request_id` | integer | ✔ |  | → `card_issuance_requests.id` (xóa theo) |
| `approver_id` | integer |  |  | Người duyệt (`users.id`); tham chiếu không ràng buộc khóa ngoại |
| `approver_role` | text |  |  | Vai trò người duyệt |
| `decision` | text | ✔ |  | Quyết định |
| `note` | text |  |  | Ghi chú |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Ràng buộc:

- `card_issuance_approvals_decision_check`: `CHECK ((decision = ANY (ARRAY['APPROVED'::text, 'REJECTED'::text, 'RETURNED'::text, 'CANCELLED'::text])))`

Chỉ mục:

- `card_issuance_approvals_request_idx`: (request_id)

### card_issuances

Phiếu cấp thẻ: một phiếu cho mỗi thẻ được cấp, gắn với lần gán, phí và cọc.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `issuance_code` | text | ✔ |  | Mã phiếu cấp ISS-yyyymm-nnnn |
| `request_id` | integer |  |  | → `card_issuance_requests.id` |
| `card_id` | integer | ✔ |  | → `cards.id` |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `partner_id` | integer | ✔ |  | → `partners.id` |
| `issue_type` | text | ✔ | `'NEW'` | Loại phát hành |
| `issuer_user_id` | integer |  |  | Người dùng (users.id) |
| `target_type` | text | ✔ |  | Đối tượng: CUSTOMER, RESIDENT, EMPLOYEE, VISITOR, VEHICLE, BUSINESS, STAFF |
| `customer_id` | integer |  |  | → `customers.id` |
| `vehicle_id` | integer |  |  | → `vehicles.id` |
| `organization_id` | integer |  |  | → `organizations.id` |
| `staff_id` | integer |  |  | → `staff.id` |
| `fee_amount` | numeric | ✔ | `'0'` | Phí thu khi cấp hoặc đổi |
| `deposit_amount` | numeric | ✔ | `'0'` | Tiền cọc |
| `assignment_id` | integer |  |  | Lần gán liên quan (`card_assignments.id`); tham chiếu không ràng buộc khóa ngoại |
| `entitlement_id` | integer |  |  | Quyền gửi xe liên quan (`parking_entitlements.id`); tham chiếu không ràng buộc khóa ngoại |
| `status` | text | ✔ | `'ISSUED'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `notes` | text |  |  | Ghi chú |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Ràng buộc:

- `card_issuances_status_check`: `CHECK ((status = ANY (ARRAY['ISSUED'::text, 'VOIDED'::text])))`
- `card_issuances_subject_check`: `CHECK (((num_nonnulls(customer_id, vehicle_id, organization_id, staff_id) = 1) AND (((target_type = ANY (ARRAY['CUSTOMER'::text, 'RESIDENT'::text, 'EMPLOYEE'::text, 'VISITOR'::text])) AND (customer_id IS NOT NULL)) OR ((target_type = 'VEHICLE'::text) AND (vehicle_id IS NOT NULL)) OR ((target_type = 'BUSINESS'::text) AND (organization_id IS NOT NULL)) OR ((target_type = 'STAFF'::text) AND (staff_id IS NOT NULL)))))`
- `card_issuances_type_check`: `CHECK ((issue_type = ANY (ARRAY['NEW'::text, 'ADDITIONAL'::text, 'REPLACEMENT'::text])))`

Chỉ mục:

- `card_issuances_card_idx`: (card_id)
- `card_issuances_code_unique`: UNIQUE (issuance_code)
- `card_issuances_lot_idx`: (lot_id, created_at)

### card_assignments

Lần gán thẻ cho đúng một chủ thể (khách, cư dân, nhân viên, khách vãng lai, xe, doanh nghiệp, nhân sự bãi) trong một khoảng thời gian.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `card_id` | integer | ✔ |  | → `cards.id` |
| `issuance_id` | integer |  |  | → `card_issuances.id` |
| `target_type` | text | ✔ |  | Đối tượng: CUSTOMER, RESIDENT, EMPLOYEE, VISITOR, VEHICLE, BUSINESS, STAFF |
| `customer_id` | integer |  |  | → `customers.id` |
| `vehicle_id` | integer |  |  | → `vehicles.id` |
| `organization_id` | integer |  |  | → `organizations.id` |
| `staff_id` | integer |  |  | → `staff.id` |
| `employer_organization_id` | integer |  |  | → `organizations.id` |
| `apartment_code` | text |  |  | Mã căn hộ (cư dân) |
| `employee_code` | text |  |  | Mã nhân viên |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `zone` | text |  |  | Khu vực trong bãi |
| `assignment_type` | text | ✔ | `'PRIMARY'` | PRIMARY (chính, tối đa một đang hiệu lực), SECONDARY, TEMPORARY |
| `valid_from` | timestamptz | ✔ | `now()` | Hiệu lực từ |
| `valid_to` | timestamptz |  |  | Hiệu lực đến (trống là không thời hạn) |
| `status` | text | ✔ | `'ACTIVE'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `max_vehicles` | integer |  |  | Số xe tối đa |
| `max_concurrent` | integer |  |  | Số xe được gửi cùng lúc |
| `assigned_by` | integer |  |  | Người gán |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `revoked_by` | integer |  |  | Người dùng (users.id) |
| `revoked_at` | timestamptz |  |  | Thời điểm thu hồi |
| `revoked_reason` | text |  |  | Lý do thu hồi |
| `notes` | text |  |  | Ghi chú |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_assignments_dates_check`: `CHECK (((valid_to IS NULL) OR (valid_to > valid_from)))`
- `card_assignments_status_check`: `CHECK ((status = ANY (ARRAY['PENDING'::text, 'ACTIVE'::text, 'EXPIRED'::text, 'REVOKED'::text])))`
- `card_assignments_subject_check`: `CHECK (((num_nonnulls(customer_id, vehicle_id, organization_id, staff_id) = 1) AND (((target_type = ANY (ARRAY['CUSTOMER'::text, 'RESIDENT'::text, 'EMPLOYEE'::text, 'VISITOR'::text])) AND (customer_id IS NOT NULL)) OR ((target_type = 'VEHICLE'::text) AND (vehicle_id IS NOT NULL)) OR ((target_type = 'BUSINESS'::text) AND (organization_id IS NOT NULL)) OR ((target_type = 'STAFF'::text) AND (staff_id IS NOT NULL)))))`
- `card_assignments_type_check`: `CHECK ((assignment_type = ANY (ARRAY['PRIMARY'::text, 'SECONDARY'::text, 'TEMPORARY'::text])))`

Chỉ mục:

- `card_assignments_card_idx`: (card_id, status)
- `card_assignments_customer_idx`: (customer_id)
- `card_assignments_lot_idx`: (lot_id, status)
- `card_assignments_one_primary_active`: UNIQUE (card_id) WHERE ((status = ANY (ARRAY['ACTIVE'::text, 'PENDING'::text])) AND (assignment_type = 'PRIMARY'::text))
- `card_assignments_org_idx`: (organization_id)
- `card_assignments_vehicle_idx`: (vehicle_id)

## D. Quyền gửi xe

### parking_entitlements

Quyền gửi xe: loại quyền, bãi chính, thời hạn, giới hạn, liên kết vé tháng nếu có.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `entitlement_code` | text | ✔ |  | Mã quyền QG-yyyymm-nnnn |
| `entitlement_type` | text | ✔ |  | Loại quyền: MONTHLY_PASS, QUARTERLY_PASS, YEARLY_PASS, RESIDENT, EMPLOYEE, CORPORATE, VIP, VISITOR, FREE, CONTRACT, SINGLE_USE |
| `target_type` | text | ✔ |  | Đối tượng: CUSTOMER, RESIDENT, EMPLOYEE, VISITOR, VEHICLE, BUSINESS, STAFF |
| `customer_id` | integer |  |  | → `customers.id` |
| `vehicle_id` | integer |  |  | → `vehicles.id` |
| `organization_id` | integer |  |  | → `organizations.id` |
| `staff_id` | integer |  |  | → `staff.id` |
| `holder_name` | text |  |  | Tên người dùng thẻ |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `partner_id` | integer | ✔ |  | → `partners.id` |
| `access_profile_id` | integer |  |  | → `access_profiles.id` |
| `ticket_id` | integer |  |  | → `tickets.id` |
| `card_pass_policy_id` | integer |  |  | → `card_pass_policies.id` |
| `valid_from` | timestamptz | ✔ |  | Hiệu lực từ |
| `valid_to` | timestamptz |  |  | Hiệu lực đến (trống là không thời hạn) |
| `status` | text | ✔ | `'ACTIVE'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `covers_parking_fee` | boolean | ✔ | `true` | Quyền này miễn phí gửi xe khi ra |
| `max_vehicles` | integer | ✔ | `1` | Số xe tối đa |
| `max_concurrent` | integer | ✔ | `1` | Số xe được gửi cùng lúc |
| `max_uses` | integer |  |  | Số lượt dùng tối đa |
| `used_count` | integer | ✔ | `0` | Số lượt đã dùng |
| `require_plate_match` | boolean | ✔ | `false` | Bắt buộc biển số khớp với xe của quyền |
| `zone` | text |  |  | Khu vực trong bãi |
| `status_reason` | text |  |  | Lý do của trạng thái hiện tại |
| `notes` | text |  |  | Ghi chú |
| `created_by` | integer |  |  | Người dùng (users.id) |
| `updated_by` | integer |  |  | Người dùng (users.id) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `parking_entitlements_dates_check`: `CHECK (((valid_to IS NULL) OR (valid_to > valid_from)))`
- `parking_entitlements_limits_check`: `CHECK (((max_vehicles >= 1) AND (max_concurrent >= 1) AND ((max_uses IS NULL) OR (max_uses >= 1)) AND (used_count >= 0)))`
- `parking_entitlements_status_check`: `CHECK ((status = ANY (ARRAY['PENDING'::text, 'ACTIVE'::text, 'SUSPENDED'::text, 'EXPIRED'::text, 'REVOKED'::text])))`
- `parking_entitlements_subject_check`: `CHECK (((num_nonnulls(customer_id, vehicle_id, organization_id, staff_id) = 1) AND (((target_type = ANY (ARRAY['CUSTOMER'::text, 'RESIDENT'::text, 'EMPLOYEE'::text, 'VISITOR'::text])) AND (customer_id IS NOT NULL)) OR ((target_type = 'VEHICLE'::text) AND (vehicle_id IS NOT NULL)) OR ((target_type = 'BUSINESS'::text) AND (organization_id IS NOT NULL)) OR ((target_type = 'STAFF'::text) AND (staff_id IS NOT NULL)))))`
- `parking_entitlements_type_check`: `CHECK ((entitlement_type = ANY (ARRAY['SINGLE_USE'::text, 'MONTHLY_PASS'::text, 'QUARTERLY_PASS'::text, 'YEARLY_PASS'::text, 'RESIDENT'::text, 'EMPLOYEE'::text, 'CORPORATE'::text, 'VIP'::text, 'VISITOR'::text, 'FREE'::text, 'CONTRACT'::text])))`

Chỉ mục:

- `parking_entitlements_code_unique`: UNIQUE (entitlement_code)
- `parking_entitlements_customer_idx`: (customer_id)
- `parking_entitlements_lot_status_idx`: (lot_id, status)
- `parking_entitlements_org_idx`: (organization_id)
- `parking_entitlements_ticket_unique`: UNIQUE (ticket_id) WHERE (ticket_id IS NOT NULL)
- `parking_entitlements_vehicle_idx`: (vehicle_id)

### entitlement_sites

Các bãi bổ sung mà quyền gửi xe được dùng.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `entitlement_id` | integer | ✔ |  | → `parking_entitlements.id` (xóa theo) |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Chỉ mục:

- `entitlement_sites_unique`: UNIQUE (entitlement_id, lot_id)

### entitlement_vehicles

Xe (biển số) thuộc quyền gửi xe.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `entitlement_id` | integer | ✔ |  | → `parking_entitlements.id` (xóa theo) |
| `vehicle_id` | integer |  |  | → `vehicles.id` |
| `plate_number` | text | ✔ |  | Biển số (đã chuẩn hóa) |
| `vehicle_type` | text |  |  | Loại xe: car, motorbike, truck… |
| `status` | text | ✔ | `'ACTIVE'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `added_by` | integer |  |  | Người thêm |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `removed_at` | timestamptz |  |  | Thời điểm gỡ |

Ràng buộc:

- `entitlement_vehicles_status_check`: `CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'REMOVED'::text])))`

Chỉ mục:

- `entitlement_vehicles_active_unique`: UNIQUE (entitlement_id, plate_number) WHERE (status = 'ACTIVE'::text)
- `entitlement_vehicles_plate_idx`: (plate_number, status)

### entitlement_cards

Thẻ được dùng quyền gửi xe (có thời điểm gắn và gỡ).

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `entitlement_id` | integer | ✔ |  | → `parking_entitlements.id` (xóa theo) |
| `card_id` | integer | ✔ |  | → `cards.id` |
| `status` | text | ✔ | `'ACTIVE'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `linked_by` | integer |  |  | Người gắn |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `unlinked_at` | timestamptz |  |  | Thời điểm gỡ liên kết |

Ràng buộc:

- `entitlement_cards_status_check`: `CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'REMOVED'::text])))`

Chỉ mục:

- `entitlement_cards_active_unique`: UNIQUE (entitlement_id, card_id) WHERE (status = 'ACTIVE'::text)
- `entitlement_cards_card_idx`: (card_id, status)

### entitlement_schedules

Khung giờ theo thứ trong tuần mà quyền có hiệu lực.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `entitlement_id` | integer | ✔ |  | → `parking_entitlements.id` (xóa theo) |
| `days_of_week` | text | ✔ | `'1,2,3,4,5,6,7'` | Các thứ trong tuần (1 = thứ Hai … 7 = Chủ nhật) |
| `start_time` | text | ✔ | `'00:00'` | Giờ bắt đầu |
| `end_time` | text | ✔ | `'23:59'` | Giờ kết thúc |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Ràng buộc:

- `entitlement_schedules_time_check`: `CHECK (((start_time ~ '^[0-2][0-9]:[0-5][0-9]$'::text) AND (end_time ~ '^[0-2][0-9]:[0-5][0-9]$'::text)))`

Chỉ mục:

- `entitlement_schedules_ent_idx`: (entitlement_id)

### entitlement_history

Lịch sử thay đổi quyền gửi xe (trước, sau, người sửa, lý do).

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `entitlement_id` | integer | ✔ |  | → `parking_entitlements.id` (xóa theo) |
| `action` | text | ✔ |  | Thao tác |
| `from_status` | text |  |  | Trạng thái trước |
| `to_status` | text |  |  | Trạng thái sau |
| `details` | jsonb |  |  | Chi tiết (JSON) |
| `reason` | text |  |  | Lý do |
| `actor_user_id` | integer |  |  | Người dùng (users.id) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Chỉ mục:

- `entitlement_history_ent_idx`: (entitlement_id, created_at)

### entitlement_usage

Lượt dùng quyền tại cổng (vào/ra) để tính giới hạn đồng thời và số lần dùng.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `entitlement_id` | integer | ✔ |  | → `parking_entitlements.id` (xóa theo) |
| `access_event_id` | text |  |  | Sự kiện ra vào (`card_access_events.event_id`); tham chiếu không ràng buộc khóa ngoại |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `direction` | text | ✔ |  | Chiều: ENTRY, EXIT, LOOKUP |
| `plate_number` | text |  |  | Biển số (đã chuẩn hóa) |
| `card_id` | integer |  |  | → `cards.id` |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Ràng buộc:

- `entitlement_usage_direction_check`: `CHECK ((direction = ANY (ARRAY['ENTRY'::text, 'EXIT'::text])))`

Chỉ mục:

- `entitlement_usage_ent_idx`: (entitlement_id, created_at)
- `entitlement_usage_event_unique`: UNIQUE (entitlement_id, access_event_id) WHERE (access_event_id IS NOT NULL)

## E. Vòng đời thẻ

### card_status_histories

Lịch sử chuyển trạng thái của thẻ.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `card_id` | integer | ✔ |  | → `cards.id` |
| `from_status` | text |  |  | Trạng thái trước |
| `to_status` | text | ✔ |  | Trạng thái sau |
| `reason` | text |  |  | Lý do |
| `reference_type` | text |  |  | Loại chứng từ gốc |
| `reference_code` | text |  |  | Mã chứng từ gốc |
| `actor_user_id` | integer |  |  | Người dùng (users.id) |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Chỉ mục:

- `card_status_histories_card_idx`: (card_id, created_at)

### card_incident_reports

Báo mất, mất cắp, hỏng thẻ và kết quả xác nhận.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `report_code` | text | ✔ |  | Mã báo cáo BC-… |
| `card_id` | integer | ✔ |  | → `cards.id` |
| `lot_id` | integer |  |  | → `parking_lots.id` |
| `report_type` | text | ✔ |  | LOST, STOLEN, DAMAGED |
| `reported_by_type` | text | ✔ | `'STAFF'` | Người báo: STAFF, OPERATOR, CUSTOMER, BUSINESS |
| `reported_by_user_id` | integer |  |  | Người dùng (users.id) |
| `description` | text | ✔ |  | Mô tả |
| `status` | text | ✔ | `'OPEN'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `resolved_by` | integer |  |  | Người dùng (users.id) |
| `resolved_at` | timestamptz |  |  | Thời điểm xử lý |
| `resolution_note` | text |  |  | Ghi chú xử lý |
| `replacement_id` | integer |  |  | Phiếu đổi thẻ (`card_replacements.id`); tham chiếu không ràng buộc khóa ngoại |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Ràng buộc:

- `card_incident_reports_by_check`: `CHECK ((reported_by_type = ANY (ARRAY['STAFF'::text, 'OPERATOR'::text, 'CUSTOMER'::text, 'BUSINESS'::text, 'SYSTEM'::text])))`
- `card_incident_reports_status_check`: `CHECK ((status = ANY (ARRAY['OPEN'::text, 'CONFIRMED'::text, 'REJECTED'::text, 'RESOLVED'::text])))`
- `card_incident_reports_type_check`: `CHECK ((report_type = ANY (ARRAY['LOST'::text, 'DAMAGED'::text, 'STOLEN'::text])))`

Chỉ mục:

- `card_incident_reports_card_idx`: (card_id)
- `card_incident_reports_code_unique`: UNIQUE (report_code)
- `card_incident_reports_status_idx`: (status, created_at)

### card_replacements

Phiếu đổi thẻ: nối thẻ cũ với thẻ mới, lý do, phí, quyền đã chuyển.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `replacement_code` | text | ✔ |  | Mã phiếu đổi DT-… |
| `old_card_id` | integer | ✔ |  | → `cards.id` |
| `new_card_id` | integer | ✔ |  | → `cards.id` |
| `reason_type` | text | ✔ |  | Lý do đổi: LOST, DAMAGED, STOLEN, UPGRADE, OTHER |
| `request_id` | integer |  |  | → `card_issuance_requests.id` |
| `old_assignment_id` | integer |  |  | → `card_assignments.id` |
| `new_assignment_id` | integer |  |  | → `card_assignments.id` |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `fee_amount` | numeric | ✔ | `'0'` | Phí thu khi cấp hoặc đổi |
| `entitlements_moved` | integer | ✔ | `0` | Số quyền gửi xe đã chuyển sang thẻ mới |
| `performed_by` | integer |  |  | Người thực hiện |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `notes` | text |  |  | Ghi chú |

Ràng buộc:

- `card_replacements_cards_check`: `CHECK ((old_card_id <> new_card_id))`
- `card_replacements_reason_check`: `CHECK ((reason_type = ANY (ARRAY['LOST'::text, 'DAMAGED'::text, 'STOLEN'::text, 'UPGRADE'::text, 'OTHER'::text])))`

Chỉ mục:

- `card_replacements_code_unique`: UNIQUE (replacement_code)
- `card_replacements_new_idx`: (new_card_id)
- `card_replacements_old_idx`: (old_card_id)

### card_returns

Phiếu thu hồi thẻ: lý do, tình trạng thẻ, xử lý tiền cọc, có nhập lại kho hay không.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `return_code` | text | ✔ |  | Mã phiếu thu hồi TH-… |
| `card_id` | integer | ✔ |  | → `cards.id` |
| `assignment_id` | integer |  |  | → `card_assignments.id` |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `return_reason` | text | ✔ |  | Lý do thu hồi |
| `card_condition` | text | ✔ | `'GOOD'` | Tình trạng thẻ khi thu hồi: GOOD, DAMAGED, LOST |
| `deposit_action` | text | ✔ | `'NONE'` | Xử lý cọc: REFUND, FORFEIT, NONE |
| `deposit_amount` | numeric | ✔ | `'0'` | Tiền cọc |
| `restocked` | boolean | ✔ | `false` | Đã nhập lại kho |
| `received_by` | integer |  |  | Người nhận |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `notes` | text |  |  | Ghi chú |

Ràng buộc:

- `card_returns_condition_check`: `CHECK ((card_condition = ANY (ARRAY['GOOD'::text, 'DAMAGED'::text])))`
- `card_returns_deposit_check`: `CHECK ((deposit_action = ANY (ARRAY['REFUND'::text, 'FORFEIT'::text, 'NONE'::text])))`
- `card_returns_reason_check`: `CHECK ((return_reason = ANY (ARRAY['END_OF_SERVICE'::text, 'CUSTOMER_REQUEST'::text, 'EMPLOYEE_LEFT'::text, 'POLICY_VIOLATION'::text, 'OTHER'::text])))`

Chỉ mục:

- `card_returns_card_idx`: (card_id)
- `card_returns_code_unique`: UNIQUE (return_code)

## F. Ra vào, đầu đọc và đồng bộ

### card_access_events

Mỗi lượt quẹt thẻ hoặc đọc biển số tại làn, kèm bằng chứng (biển số, ảnh, độ tin cậy ANPR) và quyết định cuối.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `event_id` | text | ✔ |  | UUID của lượt đọc; gửi lại cùng eventId không ghi trùng |
| `source` | text | ✔ | `'CLOUD_PORTAL'` | Kênh tạo: PORTAL, CUSTOMER_PORTAL, BUSINESS_PORTAL, LOCAL_CORE… |
| `credential_type` | text | ✔ |  | Kiểu nhận diện đọc được |
| `credential_fingerprint` | text | ✔ |  | SHA-256 của mã đọc được |
| `credential_hint` | text |  |  | Vài ký tự cuối của mã để đối chiếu, không lộ toàn bộ UID |
| `card_id` | integer |  |  | → `cards.id` |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `lane_key` | text |  |  | Khóa làn lotId:chiều:số |
| `reader_id` | integer |  |  | Đầu đọc (`card_readers.id`); tham chiếu không ràng buộc khóa ngoại |
| `direction` | text | ✔ |  | Chiều: ENTRY, EXIT, LOOKUP |
| `plate_number` | text |  |  | Biển số (đã chuẩn hóa) |
| `anpr_confidence` | integer |  |  | Độ tin cậy ANPR |
| `image_reference` | text |  |  | Tham chiếu ảnh chụp |
| `operator_user_id` | integer |  |  | Người dùng (users.id) |
| `parking_session_id` | integer |  |  | Phiên gửi xe liên quan (`parking_sessions.id`); tham chiếu không ràng buộc khóa ngoại |
| `final_decision` | text | ✔ |  | Quyết định cuối: GRANTED, DENIED, PENDING_REVIEW, MANUAL_OVERRIDE |
| `final_reason_code` | text | ✔ |  | Mã lý do của quyết định cuối |
| `occurred_at` | timestamptz | ✔ |  | Thời điểm xảy ra |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Ràng buộc:

- `card_access_events_decision_check`: `CHECK ((final_decision = ANY (ARRAY['GRANTED'::text, 'DENIED'::text, 'PENDING_REVIEW'::text, 'MANUAL_OVERRIDE'::text])))`
- `card_access_events_direction_check`: `CHECK ((direction = ANY (ARRAY['ENTRY'::text, 'EXIT'::text, 'LOOKUP'::text])))`
- `card_access_events_source_check`: `CHECK ((source = ANY (ARRAY['CLOUD_PORTAL'::text, 'LOCAL_CORE'::text, 'READER'::text, 'CUSTOMER_APP'::text])))`
- `card_access_events_type_check`: `CHECK ((credential_type = ANY (ARRAY['RFID'::text, 'NFC'::text, 'QR'::text, 'UHF'::text, 'PLATE'::text])))`

Chỉ mục:

- `card_access_events_card_idx`: (card_id, occurred_at)
- `card_access_events_decision_idx`: (final_decision, occurred_at)
- `card_access_events_event_unique`: UNIQUE (event_id)
- `card_access_events_lot_idx`: (lot_id, occurred_at)

### card_access_decisions

Các quyết định cho một sự kiện: quyết định của engine, ghi đè thủ công, xác nhận của nhân viên.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `event_id` | text | ✔ |  | UUID của lượt đọc; gửi lại cùng eventId không ghi trùng |
| `decision` | text | ✔ |  | Quyết định |
| `reason_code` | text | ✔ |  | Mã lý do máy đọc được |
| `reason_text` | text |  |  | Thông điệp tiếng Việt |
| `policy_version` | text |  |  | Phiên bản chính sách đã dùng |
| `assignment_id` | integer |  |  | Lần gán liên quan (`card_assignments.id`); tham chiếu không ràng buộc khóa ngoại |
| `entitlement_id` | integer |  |  | Quyền gửi xe liên quan (`parking_entitlements.id`); tham chiếu không ràng buộc khóa ngoại |
| `checks` | jsonb |  |  | Danh sách bước kiểm tra và kết quả (JSON) |
| `decided_by_user_id` | integer |  |  | Người dùng (users.id) |
| `override_reason` | text |  |  | Lý do ghi đè |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Ràng buộc:

- `card_access_decisions_decision_check`: `CHECK ((decision = ANY (ARRAY['GRANTED'::text, 'DENIED'::text, 'PENDING_REVIEW'::text, 'MANUAL_OVERRIDE'::text])))`

Chỉ mục:

- `card_access_decisions_event_idx`: (event_id)

### card_readers

Đầu đọc thẻ gắn với bãi và làn, có thể liên kết thiết bị trong sổ thiết bị chung.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `reader_code` | text | ✔ |  | Mã đầu đọc |
| `name` | text | ✔ |  | Tên hiển thị |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `lane_key` | text |  |  | Khóa làn lotId:chiều:số |
| `device_id` | integer |  |  | → `devices.id` |
| `reader_type` | text | ✔ | `'RFID'` | RFID, NFC, QR, UHF |
| `vendor` | text |  |  | Hãng |
| `model` | text |  |  | Model |
| `protocol` | text | ✔ | `'USB_HID'` | Giao tiếp: USB_HID, WIEGAND, RS485, TCP, HTTP |
| `configuration` | jsonb | ✔ | `'{}'` | Cấu hình (JSON) |
| `status` | text | ✔ | `'active'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `last_seen_at` | timestamptz |  |  | Lần thấy gần nhất |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `updated_at` | timestamptz | ✔ | `now()` | Thời điểm sửa gần nhất |

Ràng buộc:

- `card_readers_protocol_check`: `CHECK ((protocol = ANY (ARRAY['USB_HID'::text, 'WIEGAND'::text, 'RS485'::text, 'TCP'::text, 'HTTP'::text])))`
- `card_readers_status_check`: `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text, 'maintenance'::text])))`
- `card_readers_type_check`: `CHECK ((reader_type = ANY (ARRAY['RFID'::text, 'NFC'::text, 'QR'::text, 'UHF'::text])))`

Chỉ mục:

- `card_readers_code_unique`: UNIQUE (reader_code)
- `card_readers_lot_idx`: (lot_id, lane_key)

### card_sync_jobs

Gói đồng bộ thẻ theo bãi xuống Local Core: phiên bản, mã băm, hạn dùng ngoại tuyến, thời điểm giao và xác nhận.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `installation_id` | integer |  |  | Local Core đã tải gói (`local_installations.id`); tham chiếu không ràng buộc khóa ngoại |
| `version` | integer | ✔ |  | Phiên bản gói, tăng dần theo bãi |
| `snapshot_hash` | text | ✔ |  | Mã băm nội dung gói |
| `credential_count` | integer | ✔ | `0` | Số thẻ trong gói |
| `revoked_count` | integer | ✔ | `0` | Số thẻ bị thu hồi trong gói |
| `status` | text | ✔ | `'GENERATED'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `generated_by` | integer |  |  | Người tạo gói |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `valid_until` | timestamptz | ✔ |  | Hạn dùng ngoại tuyến |
| `delivered_at` | timestamptz |  |  | Thời điểm Local Core tải gói |
| `acknowledged_at` | timestamptz |  |  | Thời điểm Local Core xác nhận áp dụng |
| `ack_detail` | text |  |  | Chi tiết xác nhận (JSON) |

Ràng buộc:

- `card_sync_jobs_status_check`: `CHECK ((status = ANY (ARRAY['GENERATED'::text, 'DELIVERED'::text, 'ACKNOWLEDGED'::text, 'FAILED'::text, 'SUPERSEDED'::text])))`

Chỉ mục:

- `card_sync_jobs_lot_idx`: (lot_id, created_at)
- `card_sync_jobs_version_unique`: UNIQUE (lot_id, version)

## G. Phí, cọc và nhật ký

### card_fee_transactions

Phiếu thu, chi liên quan thẻ (phí cấp, đổi, mất, hỏng, cọc, hoàn cọc).

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `transaction_code` | text | ✔ |  | Mã phiếu thu PT-… |
| `card_id` | integer |  |  | → `cards.id` |
| `issuance_id` | integer |  |  | → `card_issuances.id` |
| `replacement_id` | integer |  |  | → `card_replacements.id` |
| `return_id` | integer |  |  | → `card_returns.id` |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `partner_id` | integer | ✔ |  | → `partners.id` |
| `fee_type` | text | ✔ |  | Loại phí: ISSUE_FEE, REPLACEMENT_FEE, LOST_CARD_FEE, DAMAGED_CARD_FEE, DEPOSIT |
| `amount` | numeric | ✔ |  | Số tiền (đồng, âm là chi ra) |
| `payment_method` | text | ✔ | `'cash'` | Phương thức: cash, transfer, card, qr, waived |
| `status` | text | ✔ | `'PAID'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `cashier_shift_id` | integer |  |  | → `cashier_shifts.id` |
| `finance_transaction_id` | integer |  |  | Giao dịch trong sổ tài chính chung khi sổ hỗ trợ khoản thu ngoài phiên gửi xe (GAP-21); tham chiếu không ràng buộc khóa ngoại |
| `payer_name` | text |  |  | Người nộp |
| `collected_by` | integer |  |  | Người thu |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `notes` | text |  |  | Ghi chú |

Ràng buộc:

- `card_fee_transactions_method_check`: `CHECK ((payment_method = ANY (ARRAY['cash'::text, 'transfer'::text, 'card'::text, 'qr'::text, 'waived'::text, 'deposit'::text])))`
- `card_fee_transactions_status_check`: `CHECK ((status = ANY (ARRAY['PENDING'::text, 'PAID'::text, 'REFUNDED'::text, 'VOIDED'::text])))`
- `card_fee_transactions_type_check`: `CHECK ((fee_type = ANY (ARRAY['ISSUE_FEE'::text, 'REPLACEMENT_FEE'::text, 'LOST_CARD_FEE'::text, 'DAMAGED_CARD_FEE'::text, 'DEPOSIT_COLLECT'::text, 'DEPOSIT_REFUND'::text, 'DEPOSIT_FORFEIT'::text, 'FEE_REFUND'::text])))`

Chỉ mục:

- `card_fee_transactions_card_idx`: (card_id)
- `card_fee_transactions_code_unique`: UNIQUE (transaction_code)
- `card_fee_transactions_lot_idx`: (lot_id, created_at)

### card_deposits

Tiền cọc đang giữ theo thẻ và trạng thái (giữ, hoàn, giữ lại, chuyển sang thẻ mới).

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `card_id` | integer | ✔ |  | → `cards.id` |
| `issuance_id` | integer |  |  | → `card_issuances.id` |
| `lot_id` | integer | ✔ |  | → `parking_lots.id` |
| `amount` | numeric | ✔ |  | Số tiền (đồng, âm là chi ra) |
| `status` | text | ✔ | `'HELD'` | Trạng thái (xem 05 · Sơ đồ trạng thái) |
| `collect_transaction_id` | integer |  |  | Phiếu thu cọc (`card_fee_transactions.id`); tham chiếu không ràng buộc khóa ngoại |
| `settle_transaction_id` | integer |  |  | Phiếu hoàn hoặc giữ cọc (`card_fee_transactions.id`); tham chiếu không ràng buộc khóa ngoại |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |
| `settled_at` | timestamptz |  |  | Thời điểm tất toán |
| `settled_by` | integer |  |  | Người tất toán |
| `notes` | text |  |  | Ghi chú |

Ràng buộc:

- `card_deposits_amount_check`: `CHECK ((amount >= (0)::numeric))`
- `card_deposits_status_check`: `CHECK ((status = ANY (ARRAY['HELD'::text, 'REFUNDED'::text, 'FORFEITED'::text, 'TRANSFERRED'::text])))`

Chỉ mục:

- `card_deposits_card_idx`: (card_id, status)

### card_audit_logs

Nhật ký mọi thao tác quản trị trên module thẻ: người làm, vai trò, phạm vi, đối tượng, trước và sau, lý do, IP.

| Cột | Kiểu | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|---|
| `id` | integer | ✔ | tự tăng | Khóa chính |
| `actor_user_id` | integer |  |  | Người dùng (users.id) |
| `actor_role` | text |  |  | Vai trò người làm |
| `actor_scope` | text |  |  | Phạm vi người làm |
| `entity_type` | text | ✔ |  | Loại đối tượng |
| `entity_id` | text |  |  | ID đối tượng |
| `card_id` | integer |  |  | Thẻ (`cards.id`); tham chiếu không ràng buộc khóa ngoại |
| `lot_id` | integer |  |  | Bãi xe (`parking_lots.id`); tham chiếu không ràng buộc khóa ngoại |
| `action` | text | ✔ |  | Thao tác |
| `before` | jsonb |  |  | Giá trị trước (JSON) |
| `after` | jsonb |  |  | Giá trị sau (JSON) |
| `reason` | text |  |  | Lý do |
| `request_ref` | text |  |  | Mã tham chiếu bên ngoài |
| `ip_address` | text |  |  | Địa chỉ IP |
| `source` | text | ✔ | `'PORTAL'` | Kênh tạo: PORTAL, CUSTOMER_PORTAL, BUSINESS_PORTAL, LOCAL_CORE… |
| `created_at` | timestamptz | ✔ | `now()` | Thời điểm tạo |

Chỉ mục:

- `card_audit_logs_card_idx`: (card_id, created_at)
- `card_audit_logs_created_idx`: (created_at)
- `card_audit_logs_entity_idx`: (entity_type, entity_id)
- `card_audit_logs_lot_idx`: (lot_id, created_at)
