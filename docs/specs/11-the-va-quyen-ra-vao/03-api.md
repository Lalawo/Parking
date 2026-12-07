# 03 · Danh sách API

Tất cả endpoint nằm dưới `/api`. Xác thực bằng phiên đăng nhập (Bearer). Trả lỗi dạng `{ error, code, details? }` với `code` máy đọc được (`VALIDATION`, `ROLE_DENIED`, `SCOPE_DENIED`, `NOT_FOUND`, `CONFLICT`, `INVALID_STATE`, `CARD_PASS_MODULE_DISABLED`…). Danh sách có phân trang `page`, `pageSize` (tối đa 200) và lọc trong SQL theo phạm vi người gọi.

Ký hiệu vai trò: **SA** Super Admin, **ĐT** Đối tác (partner_admin), **SITE** Site Admin (lot_admin), **NV** nhân viên làn (staff), **KT** quản trị kỹ thuật (technical_admin), **KH** khách hàng cá nhân, **DN** quản trị doanh nghiệp, **LC** Local Core (xác thực bằng khóa cài đặt). "Quản trị" = SA, ĐT, SITE.

Phân quyền được kiểm tra ở hai lớp: `lib/role-policy.ts` (vai trò được gọi đường dẫn nào, phương thức nào) và trong từng handler (phạm vi bãi, kho, đối tác). Chi tiết theo nghiệp vụ ở [04 · Phân quyền](04-phan-quyen.md).

Công tắc module: với ĐT, SITE, NV, KT mọi endpoint `/cards/*` chịu công tắc "Card & Pass" theo portal (`vehicle_card_portal_access`, lỗi `CARD_PASS_MODULE_DISABLED`), **trừ** `/cards/sites` và `/cards/access/*` để làn không bao giờ dừng (TQ-101).

## 1. Danh mục, chính sách, kho (routes/cards/master.ts)

| Phương thức | Đường dẫn | Vai trò | Mô tả |
|---|---|---|---|
| GET | `/cards/master` | SA, ĐT, SITE, NV | Toàn bộ danh mục: loại thẻ, công nghệ, định dạng, nhà cung cấp, sản phẩm, nhãn trạng thái |
| POST, PATCH | `/cards/types`, `/cards/types/:id` | SA | Thêm, sửa loại thẻ |
| POST, PATCH | `/cards/technologies`, `/cards/technologies/:id` | SA | Thêm, sửa công nghệ thẻ |
| POST, PATCH | `/cards/formats`, `/cards/formats/:id` | SA | Thêm, sửa định dạng mã (biểu thức UID, serial) |
| POST, PATCH | `/cards/providers`, `/cards/providers/:id` | SA | Thêm, sửa nhà cung cấp |
| POST, PATCH | `/cards/products`, `/cards/products/:id` | SA | Thêm, sửa sản phẩm thẻ |
| GET | `/cards/policies` | Quản trị, NV (xem) | Chính sách theo phạm vi GLOBAL, PARTNER, SITE |
| GET | `/cards/policies/effective?lotId=` | Quản trị, NV | Chính sách hiệu lực của một bãi sau khi gộp các phạm vi |
| POST, PATCH | `/cards/policies`, `/cards/policies/:id` | SA (mọi phạm vi), ĐT (PARTNER, SITE của mình) | Tạo, sửa chính sách và tham số |
| GET | `/cards/fee-policies` | Quản trị | Biểu phí thẻ |
| POST, PATCH | `/cards/fee-policies`, `/cards/fee-policies/:id` | SA, ĐT | Tạo, sửa biểu phí |
| GET | `/cards/access-profiles` | Quản trị, NV | Hồ sơ quyền ra vào |
| POST, PATCH | `/cards/access-profiles`, `/cards/access-profiles/:id` | SA, ĐT; SITE cho phạm vi SITE của bãi mình | Tạo, sửa hồ sơ quyền ra vào và quy tắc |
| GET | `/cards/readers` | Quản trị, KT | Đầu đọc thẻ theo bãi |
| POST, PATCH | `/cards/readers`, `/cards/readers/:id` | SA; ĐT, SITE, KT trong bãi được giao | Khai báo, sửa đầu đọc, gắn làn, liên kết thiết bị |
| GET | `/cards/warehouses` | Quản trị | Kho thẻ trong phạm vi kèm tồn kho; SA thấy cả kho của mọi đối tác |
| PATCH | `/cards/warehouses/:id` | SA | Đổi tên, trạng thái kho |

## 2. Kho thẻ (routes/cards/inventory.ts)

| Phương thức | Đường dẫn | Vai trò | Mô tả |
|---|---|---|---|
| GET | `/cards` | Quản trị, NV (UID che bớt) | Danh sách thẻ, lọc theo trạng thái, kho, sản phẩm, lô, từ khóa |
| GET | `/cards/lookup?uid=` | Quản trị, NV | Tìm thẻ theo UID hoặc serial (chuẩn hóa trước khi tìm) |
| GET | `/cards/stock` | Quản trị | Tồn kho theo kho × sản phẩm × trạng thái |
| GET | `/cards/stock-transactions` | Quản trị | Sổ giao dịch kho, lọc theo kho, loại, thời gian |
| GET | `/cards/batches` | Quản trị | Lô nhập |
| POST | `/cards/batches` | SA (kho nền tảng), ĐT (kho đối tác) | Nhập lô theo dải số hoặc danh sách UID; lô không có thẻ mới trả 409 `NOTHING_TO_IMPORT` |
| POST | `/cards/stocktake` | Quản trị của kho | Kiểm kê: so danh sách UID quét được với sổ kho (khớp, thiếu, lạ) |

## 3. Phân bổ thẻ (routes/cards/distribution.ts)

| Phương thức | Đường dẫn | Vai trò | Mô tả |
|---|---|---|---|
| GET | `/cards/distribution?direction=in\|out&status=&orderType=ALLOCATION_REQUEST\|DISTRIBUTION&stage=open\|closed` | Quản trị | Phiếu về kho của tôi, phiếu xuất từ kho của tôi; lọc loại phiếu và nhóm trạng thái (đang mở, đã đóng). Trả thêm `tabCounts { requests, orders, receive }` cho số trên tab (`receive` = phiếu đang vận chuyển về kho trong phạm vi) |
| GET | `/cards/distribution/:id` | Quản trị (bên xuất hoặc bên nhận) | Chi tiết phiếu và từng thẻ |
| POST | `/cards/distribution` | Quản trị | Tạo yêu cầu cấp phát (cấp dưới) hoặc phiếu phân bổ (cấp trên) |
| POST | `/cards/distribution/:id/submit` | Bên lập | Gửi duyệt |
| POST | `/cards/distribution/:id/approve` | Bên xuất | Duyệt và chọn thẻ (tự chọn hoặc dán UID); thẻ chuyển `RESERVED` |
| POST | `/cards/distribution/:id/reject` | Bên xuất | Từ chối kèm lý do |
| POST | `/cards/distribution/:id/cancel` | Bên lập, bên xuất | Hủy trước khi xuất; thẻ giữ chỗ trở lại `IN_STOCK` |
| POST | `/cards/distribution/:id/ship` | Bên xuất | Xuất kho, phiếu `IN_TRANSIT` |
| POST | `/cards/distribution/:id/receive` | Bên nhận | Xác nhận nhận từng thẻ (nhận, thiếu, hỏng); vị trí thẻ chỉ đổi ở bước này |
| POST | `/cards/distribution/:id/complete` | Bên nhận | Đóng phiếu |

## 4. Cấp thẻ (routes/cards/issuance.ts)

| Phương thức | Đường dẫn | Vai trò | Mô tả |
|---|---|---|---|
| GET | `/cards/subjects/search?lotId=&targetType=&q=` | Quản trị | Tìm khách hàng, xe, doanh nghiệp, nhân sự **có sẵn** của ParkOS để gán (không tạo bản sao) |
| GET | `/cards/requests` | Quản trị | Yêu cầu cấp thẻ, lọc theo nguồn (`source`), trạng thái |
| POST | `/cards/requests` | Quản trị | Tạo yêu cầu cấp thẻ (mới hoặc đổi) |
| POST | `/cards/requests/:id/submit` | Quản trị | Gửi yêu cầu nháp (`submit: false`) vào hàng chờ duyệt |
| POST | `/cards/requests/:id/approve`, `/reject`, `/cancel` | Quản trị | Duyệt, từ chối, hủy yêu cầu |
| POST | `/cards/issuances` | Quản trị | Cấp thẻ trong một giao dịch: phiếu cấp, lần gán, quyền gửi xe (mới, vé tháng có sẵn hoặc quyền có sẵn), phí, cọc |
| GET | `/cards/issuances` | Quản trị | Phiếu cấp đã lập |
| GET | `/cards/approvals?decision=&lotId=&q=` | Quản trị (theo phạm vi bãi) | Lịch sử quyết định duyệt cấp thẻ: mã yêu cầu, bãi, đối tượng, quyết định, người duyệt và vai trò, thời điểm, ghi chú, trạng thái yêu cầu; trả `decisionLabels` |

## 5. Thẻ, Card 360, vòng đời (routes/cards/cards.ts)

| Phương thức | Đường dẫn | Vai trò | Mô tả |
|---|---|---|---|
| GET | `/cards/:id` | Quản trị, NV (UID che bớt) | Card 360: thông tin, lần gán, quyền, lịch sử ra vào, phí và cọc, đổi và thu hồi, nhật ký, quyền thao tác (`permissions`) |
| PATCH | `/cards/:id` | Quản trị quản lý thẻ | Sửa serial, ghi chú |
| POST | `/cards/:id/lock`, `/unlock` | Quản trị | Khóa tạm (giữ trạng thái trước), mở khóa |
| POST | `/cards/:id/report-lost` | Quản trị (`LOST` ngay), NV (tạm khóa `SUSPENDED`, chờ xác nhận) | Báo mất hoặc mất cắp |
| POST | `/cards/:id/report-damaged` | Quản trị | Báo hỏng |
| GET | `/cards/incidents?status=&reportType=LOST\|DAMAGED` | Quản trị, NV (bãi của mình) | Báo mất, hỏng; lọc trạng thái và loại (`LOST` gồm cả mất cắp). Trả `openByType { LOST, DAMAGED }` |
| POST | `/cards/incidents/:id/confirm`, `/reject` | Quản trị | Xác nhận (thẻ `LOST`/`DAMAGED`) hoặc bác bỏ (trả trạng thái trước) |
| GET | `/cards/:id/replacement-quote` | Quản trị | Phí đổi theo từng lý do, tiền cọc đang giữ |
| POST | `/cards/:id/replace` | Quản trị | Đổi thẻ: đóng lần gán cũ, cấp thẻ mới, chuyển quyền và cọc, thu phí |
| GET | `/cards/replacements` | Quản trị | Phiếu đổi thẻ |
| POST | `/cards/:id/return` | Quản trị | Thu hồi thẻ: đóng lần gán, gỡ khỏi quyền, xử lý cọc, nhập lại kho hoặc ghi hỏng, mất |
| GET | `/cards/returns` | Quản trị | Phiếu thu hồi |
| POST | `/cards/:id/restock` | Quản trị | Nhập lại kho thẻ đã thu hồi còn tốt |
| POST | `/cards/:id/destroy` | Quản trị | Hủy thẻ (trạng thái cuối) |
| POST | `/cards/:id/reopen` | SA | Mở lại thẻ `LOST` tìm thấy, có lý do |
| POST | `/cards/:id/reassign` | Quản trị | Đổi người, xe dùng thẻ: đóng lần gán chính cũ, tạo lần gán mới |
| POST | `/cards/:id/assignments` | Quản trị | Thêm lần gán phụ hoặc tạm thời (khi chính sách cho phép) |

## 6. Gán thẻ và quyền gửi xe (routes/cards/assignments.ts)

| Phương thức | Đường dẫn | Vai trò | Mô tả |
|---|---|---|---|
| GET | `/cards/assignments?targetType=&status=CURRENT\|ALL` | Quản trị, NV | Lần gán theo đối tượng (khách, xe, doanh nghiệp, nhân viên, cư dân, khách vãng lai, nhân sự bãi) |
| POST | `/cards/assignments/:id/revoke` | Quản trị | Thu hồi một lần gán phụ hoặc tạm thời |
| GET | `/cards/entitlements` | Quản trị, NV | Quyền gửi xe. Mỗi dòng trả `siteId` (bãi chính), `viewable`, `manageable`, tên các bãi bổ sung; trả thêm `byType` (số quyền theo loại, áp mọi bộ lọc trừ loại) |
| GET | `/cards/entitlements/:id` | Quản trị, NV | Chi tiết quyền: bãi, xe, thẻ, lịch, lịch sử, lượt dùng |
| POST | `/cards/entitlements` | Quản trị | Tạo quyền gửi xe |
| PATCH | `/cards/entitlements/:id` | Quản trị | Sửa thời hạn, giới hạn, hồ sơ quyền, bãi bổ sung, lịch |
| POST | `/cards/entitlements/:id/status` | Quản trị | Tạm ngưng, kích hoạt lại, thu hồi |
| POST, DELETE | `/cards/entitlements/:id/vehicles[/:rowId]` | Quản trị | Thêm, gỡ xe |
| POST, DELETE | `/cards/entitlements/:id/cards[/:cardId]` | Quản trị | Gắn, gỡ thẻ |

## 7. Ra vào tại làn (routes/cards/access.ts, không chịu công tắc module)

| Phương thức | Đường dẫn | Vai trò | Mô tả |
|---|---|---|---|
| GET | `/cards/sites` | Quản trị, NV, KT | Bãi trong phạm vi kèm loại bãi và làn (NV chỉ thấy làn được gán) |
| POST | `/cards/access/verify` | Quản trị, NV (làn được gán) | Xác thực thẻ: `eventId` (UUID, idempotent), bãi, làn, chiều, mã thẻ, biển số; `record=false` để tra cứu không ghi sự kiện |
| GET | `/cards/access/plate-check?lotId=&plate=&direction=` | Quản trị, NV | Kiểm tra quyền theo biển số |
| GET | `/cards/access/events?decision=&reviewable=&scope=MY_SHIFT` | Quản trị, NV (làn được gán) | Lượt ra vào; `scope=MY_SHIFT` trả lượt do chính nhân viên xử lý trong ca đang mở (hoặc từ đầu ngày) kèm `shift` |
| GET | `/cards/access/events/:eventId` | Quản trị, NV | Chi tiết lượt: các bước kiểm tra, mọi quyết định |
| POST | `/cards/access/events/:eventId/resolve` | Quản trị, NV | Xác nhận cho qua (ghi đè thủ công, bắt buộc lý do) hoặc giữ từ chối |
| GET | `/cards/access/summary` | Quản trị, NV | Số lượt hôm nay theo quyết định, chờ xử lý, lý do từ chối nhiều nhất |

## 8. Vận hành, tài chính, báo cáo, đồng bộ (routes/cards/ops.ts)

| Phương thức | Đường dẫn | Vai trò | Mô tả |
|---|---|---|---|
| GET | `/cards/dashboard?lotId=` | Quản trị | Tổng quan: thẻ theo trạng thái, tồn kho theo cấp, lần gán, quyền, yêu cầu, sự cố, lượt ra vào hôm nay, phí tháng này, cọc, bảng theo bãi |
| GET | `/cards/finance/transactions` | Quản trị | Phiếu thu, chi |
| GET | `/cards/finance/deposits` | Quản trị | Tiền cọc |
| GET | `/cards/audit` | Quản trị | Nhật ký thao tác theo bãi, đối tượng, hành động, người làm, thời gian |
| GET | `/cards/sync/status?lotId=` | Quản trị, KT | Trạng thái gói đồng bộ từng bãi và Local Core |
| GET | `/cards/sync/jobs?lotId=` | Quản trị, KT | Các phiên bản gói |
| GET | `/cards/sync/:lotId/snapshot` | Quản trị, KT | Nội dung gói hiện tại (dấu vân tay, không UID gốc) |
| POST | `/cards/sync/:lotId/generate` | Quản trị | Tạo gói mới (bình thường hệ thống tự tạo khi có thay đổi) |
| GET | `/cards/migration/preview` | SA | Xem trước chuyển dữ liệu cũ |
| POST | `/cards/migration/run` | SA | Chạy chuyển dữ liệu (idempotent) |

## 9. Cổng khách hàng, doanh nghiệp (routes/cards/customer.ts, gắn ở `/customer-portal/cards`)

| Phương thức | Đường dẫn | Vai trò | Mô tả |
|---|---|---|---|
| GET | `/customer-portal/cards` | KH (thẻ của mình), DN (thẻ của doanh nghiệp, nhân viên, đội xe) | Thẻ kèm UID che bớt, quyền gửi xe, `canReportLost` |
| GET | `/customer-portal/cards/history` | KH, DN | Lịch sử ra vào bằng thẻ |
| GET | `/customer-portal/cards/sites` | KH, DN | Bãi có thể gửi yêu cầu |
| GET, POST | `/customer-portal/cards/requests?kind=new\|replacement&target=EMPLOYEE\|VEHICLE\|BUSINESS` | KH, DN | Xem, gửi yêu cầu cấp hoặc đổi thẻ (bãi duyệt, khách không tự kích hoạt); GET lọc theo loại yêu cầu và loại đối tượng cho từng tab |
| POST | `/customer-portal/cards/requests/:id/cancel` | KH, DN | Hủy yêu cầu đang chờ |
| POST | `/customer-portal/cards/:id/report-lost` | KH, DN | Báo mất: thẻ tạm khóa ngay, bãi xác nhận |
| GET | `/customer-portal/cards/export.csv` | DN | Xuất danh sách thẻ (chống công thức CSV) |

## 10. Local Core (routes/local-core.ts)

| Phương thức | Đường dẫn | Vai trò | Mô tả |
|---|---|---|---|
| GET | `/local-core/sync/card-snapshot` | LC | Tải gói thẻ của bãi (phiên bản, mã băm, hạn dùng ngoại tuyến, danh sách thu hồi); mỗi lần tải làm mới hạn dùng, phiên bản chỉ đổi khi nội dung đổi |
| POST | `/local-core/sync/card-snapshot/ack` | LC | Xác nhận đã áp dụng phiên bản |

Lượt quẹt thẻ do Local Core gửi lên qua đồng bộ sự kiện làn được Parking Access Engine quyết định lại trên Cloud (client không thể ép cho qua thẻ đã mất).
