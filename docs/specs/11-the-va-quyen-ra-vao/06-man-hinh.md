# 11.06 · Màn hình và sitemap

Màn hình nằm ở `artifacts/parking-platform/src/pages/cards/*` (dùng chung cho Super Admin, Đối tác, Site Admin), `pages/cards/verify.tsx`, `staff-events.tsx` (nhân viên làn), `pages/cards/readers.tsx`, `sync.tsx` (kỹ thuật) và `pages/customer/customer-cards.tsx` (khách hàng cá nhân, doanh nghiệp). Menu khai báo trong `src/store/portal-routes.ts`, trang gắn đường dẫn trong `src/App.tsx`.

## 1. Nguyên tắc giao diện

| Mã | Nguyên tắc |
|---|---|
| MH-01 | Một màn hình dùng chung cho mọi portal quản trị; dữ liệu, nút thao tác và tab hiển thị theo vai trò và phạm vi do API trả về (`permissions` trên Card 360, `canApprove`, `canIssue`…). Giao diện không tự quyết quyền. |
| MH-02 | Cấp menu thứ ba là **tab** trong trang, đọc và ghi vào URL (`?tab=…`, `?status=…`). Mục menu có tham số (ví dụ "Thẻ cư dân" = `/lot/cards/assignments?tab=RESIDENT`) mở đúng tab và được tô sáng đúng mục. |
| MH-03 | Danh sách lọc và phân trang ở máy chủ (25 dòng/trang), ô tìm kiếm nhận mã CRD, UID, serial, tên, số điện thoại, biển số. |
| MH-04 | UID gốc chỉ hiện với vai trò quản trị (Super Admin, Đối tác, Site Admin); nhân viên làn, kỹ thuật và khách hàng thấy UID che bớt. Mã thẻ `CRD-…` là định danh hiển thị chính và luôn mở được Card 360. |
| MH-05 | Thao tác làm thẻ mất khả năng dùng mở hộp thoại bắt buộc lý do; thao tác thu tiền hiện số tiền theo biểu phí, cho sửa và ghi lại. |
| MH-06 | Mọi nhãn, trạng thái, thông báo lỗi bằng tiếng Việt; mã lỗi máy đọc được (`CARD_STATE`, `SCOPE_DENIED`…) đổi thành câu dễ hiểu. Khi công tắc "Card & Pass" của portal đang tắt, trang báo rõ "Module thẻ chưa được bật cho cổng của bạn". |
| MH-07 | Thẻ, phiếu, yêu cầu luôn hiện mã chứng từ (`PB-…`, `YC-…`, `ISS-…`, `BC-…`, `DT-…`, `TH-…`, `PT-…`) để đối chiếu với nhật ký. |

## 2. Sitemap theo portal

### 2.1 Super Admin · nhóm "05 · Thẻ và quyền ra vào" (Card & Access Management)

| Mục menu | Đường dẫn | Tab (cấp 3) |
|---|---|---|
| Tổng quan thẻ | `/super-admin/cards/dashboard` | (một trang) |
| Danh mục và chính sách thẻ | `/super-admin/cards/catalog` | Loại thẻ · Công nghệ · Định dạng mã · Nhà cung cấp · Sản phẩm thẻ · Chính sách · Biểu phí · Hồ sơ quyền ra vào |
| Kho thẻ | `/super-admin/cards/inventory` | Danh sách thẻ · Kho và tồn kho · Lô nhập · Kiểm kê · Sổ giao dịch kho |
| Phân bổ thẻ | `/super-admin/cards/distribution` | Phiếu về kho nền tảng · Phiếu xuất từ kho của tôi · Tất cả phiếu (lọc `status`) |
| Cấp thẻ | `/super-admin/cards/issuance` | Cấp thẻ mới · Yêu cầu cấp thẻ · Phiếu cấp đã lập |
| Gán thẻ | `/super-admin/cards/assignments` | Tất cả · Khách hàng · Xe · Doanh nghiệp · Nhân viên · Cư dân · Khách vãng lai · Nhân sự bãi |
| Quyền gửi xe và ra vào | `/super-admin/cards/entitlements` | Quyền gửi xe · Theo bãi áp dụng · Quy tắc ra vào · Lịch sử thay đổi |
| Vòng đời thẻ | `/super-admin/cards/lifecycle` | Báo mất, báo hỏng · Đổi thẻ · Thu hồi thẻ · Khóa và mở khóa · Hủy thẻ |
| Giám sát ra vào | `/super-admin/cards/access` | Lượt ra vào · Bị từ chối · Chờ xử lý · Cho qua thủ công · Đồng bộ thiết bị |
| Phí và tiền cọc | `/super-admin/cards/finance` | Phiếu thu chi · Tiền cọc · Biểu phí |
| Báo cáo và nhật ký | `/super-admin/cards/audit` | Báo cáo · Nhật ký thao tác · Chuyển dữ liệu cũ |
| Đầu đọc thẻ tại làn | `/super-admin/cards/readers` | (một trang) |
| (không có trên menu) Card 360 | `/super-admin/cards/detail?id=…` | Tổng quan · Lịch sử gán · Quyền gửi xe · Lịch sử ra vào · Thu phí và cọc · Đổi, thu hồi, sự cố · Nhật ký |

Nhóm "06 · Vé tháng, vé lượt và thuê bao" giữ các màn hình vé tháng hiện có; "thẻ tháng" là quyền gửi xe, không phải loại thẻ.

### 2.2 Đối tác · nhóm "08 · Card Management"

| Mục menu | Đường dẫn |
|---|---|
| Tổng quan thẻ | `/partner/cards/dashboard` |
| Kho thẻ | `/partner/cards/inventory` |
| Yêu cầu cấp phát thẻ | `/partner/cards/distribution` |
| Nhận thẻ về kho | `/partner/cards/distribution?status=IN_TRANSIT` |
| Phân bổ thẻ cho bãi | `/partner/cards/distribution?tab=out` |
| Kho thẻ tại các bãi | `/partner/cards/inventory?tab=warehouses` |
| Giám sát cấp thẻ | `/partner/cards/issuance?tab=issued` |
| Giám sát gán thẻ | `/partner/cards/assignments` |
| Quyền gửi xe và ra vào | `/partner/cards/entitlements` |
| Báo mất, báo hỏng | `/partner/cards/lifecycle` |
| Giám sát đổi thẻ | `/partner/cards/lifecycle?tab=replacements` |
| Lịch sử ra vào | `/partner/cards/access` |
| Phí và tiền cọc | `/partner/cards/finance` |
| Chính sách và biểu phí thẻ | `/partner/cards/catalog` (mở tab Chính sách) |
| Báo cáo thẻ | `/partner/cards/audit` |

### 2.3 Site Admin · nhóm "04 · Thẻ và quyền ra vào" (Card Operations, một cấp)

| Mục menu | Đường dẫn |
|---|---|
| Tổng quan thẻ | `/lot/cards/dashboard` |
| Kho thẻ của bãi | `/lot/cards/inventory` |
| Nhận và yêu cầu thẻ | `/lot/cards/distribution` |
| Cấp thẻ | `/lot/cards/issuance` |
| Gán thẻ | `/lot/cards/assignments` |
| Thẻ khách hàng | `/lot/cards/assignments?tab=CUSTOMER` |
| Thẻ theo xe | `/lot/cards/assignments?tab=VEHICLE` |
| Thẻ doanh nghiệp | `/lot/cards/assignments?tab=BUSINESS` |
| Thẻ nhân viên | `/lot/cards/assignments?tab=EMPLOYEE` |
| Thẻ cư dân | `/lot/cards/assignments?tab=RESIDENT` |
| Khách vãng lai | `/lot/cards/assignments?tab=VISITOR` |
| Quyền gửi xe | `/lot/cards/entitlements` |
| Báo mất, báo hỏng | `/lot/cards/lifecycle` |
| Đổi thẻ | `/lot/cards/lifecycle?tab=replacements` |
| Thu hồi thẻ | `/lot/cards/lifecycle?tab=returns` |
| Khóa, mở khóa thẻ | `/lot/cards/lifecycle?tab=locks` |
| Lịch sử ra vào | `/lot/cards/access` |
| Ngoại lệ ra vào | `/lot/cards/access?tab=review` |
| Phí và tiền cọc | `/lot/cards/finance` |
| Đầu đọc thẻ tại làn | `/lot/cards/readers` |
| Chính sách và hồ sơ quyền | `/lot/cards/catalog` |
| Báo cáo thẻ | `/lot/cards/audit` |

Đường dẫn cũ `/lot/card-pass/cards` chuyển hướng sang `/lot/cards/inventory`; nhóm "05 · Vé tháng và thuê bao" giữ màn hình vé tháng và có lối tắt "Kho thẻ của bãi".

### 2.4 Nhân viên làn (Local Operator) · nhóm "05 · Access Operations"

| Mục menu | Đường dẫn |
|---|---|
| Tra cứu thẻ | `/staff/cards/verify?tab=lookup` |
| Xác minh thẻ tại làn | `/staff/cards/verify` |
| Kiểm tra xe và biển số | `/staff/cards/verify?tab=plate` |
| Lượt vào, ra | `/staff/cards/events` |
| Ngoại lệ ra vào | `/staff/cards/events?tab=exceptions` |
| Báo mất thẻ | `/staff/cards/verify?tab=lost` |
| Lịch sử ra vào trong ca | `/staff/cards/events?tab=shift` |
| Tra cứu vé tháng | `/vehicle-cards` |
| Nhật ký ra vào từ Local Core | `/staff/card-pass/access-history` |

Thanh công việc của nhân viên (StaffWorkflowNav) có thêm lối tắt "Xác minh thẻ". Card 360 của nhân viên (`/staff/cards/detail`) chỉ đọc, có nút báo mất.

### 2.5 Kỹ thuật

| Nhóm | Mục menu | Đường dẫn |
|---|---|---|
| 03 · Lane & Device Setup | Đầu đọc thẻ tại làn | `/tech/cards/readers` |
| 04 · Cloud Sync & Offline Recovery | Đồng bộ thẻ xuống Local Core | `/tech/cards/sync` |

### 2.6 Cổng khách hàng

| Portal | Nhóm | Mục menu | Đường dẫn |
|---|---|---|---|
| Khách hàng cá nhân | Thẻ gửi xe | Thẻ của tôi | `/customer/cards` |
| | | Yêu cầu cấp, đổi thẻ | `/customer/cards?tab=requests` |
| | | Lịch sử ra vào | `/customer/cards?tab=history` |
| Doanh nghiệp | Thẻ của doanh nghiệp | Theo dõi thẻ | `/customer/cards` |
| | | Yêu cầu thẻ nhân viên, xe | `/customer/cards?tab=requests` |
| | | Nhập, xuất danh sách | `/customer/cards?tab=bulk` |
| | | Lịch sử ra vào | `/customer/cards?tab=history` |

Trang tổng quan cổng khách hàng có thêm thẻ liên kết "Thẻ gửi xe". Khách hàng không có nút kích hoạt thẻ.

## 3. Đặc tả màn hình

### 3.1 Tổng quan thẻ (`dashboard`)

Bộ lọc bãi trong phạm vi. Chỉ số: tổng số thẻ, trong kho sẵn sàng cấp, đang sử dụng, tạm khóa/mất/hỏng, yêu cầu cấp đang mở, báo mất/hỏng chờ xác nhận, quyền hết hạn trong 7 ngày, lượt chờ nhân viên xác nhận. Biểu đồ và bảng: thẻ theo trạng thái, lượt quẹt hôm nay theo quyết định, tồn kho theo cấp kho, quyền gửi xe đang hiệu lực theo loại, bảng theo bãi. Mỗi chỉ số dẫn tới danh sách đã lọc.

### 3.2 Danh mục và chính sách (`catalog`)

| Tab | Nội dung | Ai sửa |
|---|---|---|
| Loại thẻ, Công nghệ, Định dạng mã, Nhà cung cấp, Sản phẩm thẻ | Dữ liệu gốc; định dạng mã có biểu thức kiểm tra UID và serial | Super Admin (vai trò khác chỉ xem, mặc định mở tab Chính sách) |
| Chính sách | Bộ luật theo phạm vi GLOBAL > PARTNER > SITE, theo loại thẻ: `REQUIRE_ISSUANCE_APPROVAL`, `MAX_CARDS_PER_HOLDER`, `ALLOW_SHARED_CARD`, `MAX_ACTIVE_ASSIGNMENTS`, `ALLOWED_TARGET_TYPES`, `REQUIRE_DEPOSIT`, `REQUIRE_PLATE_MATCH`, `DENY_ON_PLATE_MISMATCH`, `MAX_CONCURRENT_SESSIONS`, `OFFLINE_GRACE_HOURS` | Super Admin mọi phạm vi; Đối tác phạm vi đối tác và bãi của mình; Site Admin phạm vi bãi |
| Biểu phí | Phí cấp, phí đổi, phí mất thẻ, phí hỏng thẻ, tiền cọc theo phạm vi và loại thẻ | Như trên |
| Hồ sơ quyền ra vào | Bộ quy tắc làn, khu vực, chiều, loại xe, lịch dùng cho quyền gửi xe | Như trên |

### 3.3 Kho thẻ (`inventory`)

| Tab | Nội dung và thao tác |
|---|---|
| Danh sách thẻ | Lọc theo kho, sản phẩm, trạng thái (gồm nhóm "Khóa, mất hoặc hỏng"), từ khóa. Cột: mã CRD, UID (che theo vai trò), sản phẩm, kho, trạng thái, người/xe đang dùng. Bấm mã mở Card 360. |
| Kho và tồn kho | Kho nền tảng, đối tác, bãi trong phạm vi; số thẻ theo trạng thái. |
| Lô nhập | Nhập lô theo **dải số liên tiếp** (tiền tố + số chạy, tối đa 500) hoặc **danh sách UID** (dán, quét đầu đọc, tệp CSV). Kết quả: số thẻ tạo, danh sách UID bị bỏ qua và lý do. Nhập lại toàn bộ danh sách đã có trả lỗi "Không có thẻ mới để nhập". Site Admin không nhập lô. |
| Kiểm kê | Chọn kho, dán hoặc quét UID: báo thẻ khớp, thẻ thiếu, thẻ lạ; không tự sửa dữ liệu. |
| Sổ giao dịch kho | Mọi dòng `card_stock_transactions`: nhập, giữ chỗ, xuất, nhận, cấp, trả, kiểm kê, hủy, chuyển dữ liệu. |

### 3.4 Phân bổ thẻ (`distribution`)

Tab "Phiếu về kho của tôi" (mặc định của Đối tác, Site Admin; với Super Admin là "Phiếu về kho nền tảng"), "Phiếu xuất từ kho của tôi" (mặc định của Super Admin), "Tất cả phiếu"; lọc trạng thái qua URL. Tạo phiếu chọn **loại phiếu**: "Yêu cầu cấp phát" (kho của tôi xin thẻ từ kho cấp trên) hoặc "Phiếu phân bổ" (xuất thẻ từ kho của tôi sang kho khác), kho xuất, kho nhận, sản phẩm, số lượng, ngày giao dự kiến. Nút trên từng phiếu hiện theo trạng thái và vai trò kho: Gửi duyệt, Duyệt và chọn thẻ (tự chọn theo sản phẩm hoặc dán UID), Từ chối, Xuất kho, Xác nhận đã nhận (đánh dấu thẻ thiếu, thẻ hỏng, bắt buộc ghi chú chênh lệch), Hoàn tất, Hủy.

### 3.5 Cấp thẻ (`issuance`)

Tab "Cấp thẻ mới" là form động năm phần:

| Phần | Trường |
|---|---|
| A · Thông tin cấp thẻ | Mã phiếu (tự sinh khi lưu), loại yêu cầu (Cấp mới, Cấp bổ sung), bãi xe, loại hình bãi (đọc từ bãi) |
| B · Đối tượng nhận thẻ | Chọn loại đối tượng, trường đổi theo loại (bảng dưới) |
| C · Thông tin thẻ | Sản phẩm thẻ (lọc thẻ trong kho của bãi, hiện số thẻ sẵn sàng), quét hoặc nhập thẻ (UID, serial hoặc mã CRD), kiểu gán (Gán chính, Gán tạm thời có hạn), gán từ ngày, gán đến ngày, khu vực hoặc tầng |
| D · Quyền sử dụng | Chưa cấp quyền (thẻ nhận diện được nhưng không mở barie) · Tạo quyền mới (loại quyền, hiệu lực, biển số được phép, số xe tối đa, số lượt đồng thời, giới hạn lượt, lịch theo thứ và giờ, hồ sơ quyền, bãi bổ sung) · Liên kết vé tháng có sẵn (thời hạn và phí theo vé) · Dùng chung một quyền đang có |
| E · Chi phí | Phí cấp thẻ và tiền đặt cọc tự điền theo biểu phí (sửa được), hình thức thu (tiền mặt, chuyển khoản, miễn phí…), người nộp tiền, ghi chú |

Phần B theo loại đối tượng:

| Đối tượng | Trường |
|---|---|
| Khách hàng cá nhân | Tìm khách theo tên, số điện thoại, mã hoặc tạo mới (họ tên, số điện thoại); biển số xe liên quan (tùy chọn, xe chưa có hồ sơ được tạo trong danh mục xe dùng chung) |
| Cư dân | Như khách hàng cá nhân + **mã căn hộ** (bắt buộc) |
| Nhân viên doanh nghiệp | Như khách hàng cá nhân + **doanh nghiệp chủ quản** và/hoặc **mã nhân viên** (ít nhất một) |
| Khách vãng lai | Họ tên, số điện thoại, biển số; nên đặt ngày kết thúc ngắn |
| Xe | Chọn xe có sẵn hoặc nhập biển số (tối thiểu 5 ký tự), loại xe; xe trong danh sách cấm bị từ chối |
| Doanh nghiệp | Chọn doanh nghiệp (bắt buộc), xe của doanh nghiệp (tùy chọn); thẻ chung không tự cho mọi nhân viên dùng |
| Nhân sự bãi | Chọn nhân sự của bãi |

Tab "Yêu cầu cấp thẻ": lọc trạng thái (mặc định "Đang mở": nháp, chờ duyệt, chờ cấp), bãi, từ khóa; cột nguồn (nhân viên bãi, cổng khách hàng, cổng doanh nghiệp, chuyển dữ liệu), đối tượng, loại thẻ hoặc quyền, số lượng đã cấp trên yêu cầu. Nút: Gửi duyệt (nháp), Duyệt, Từ chối, Cấp thẻ (mở form đã điền sẵn từ yêu cầu), Hủy. Khi chính sách bắt buộc duyệt cấp cao, dòng chờ duyệt ghi "Cần Đối tác hoặc Super Admin duyệt". Tab "Phiếu cấp đã lập": danh sách `ISS-…` với phí, cọc, lần gán, quyền.

### 3.6 Gán thẻ (`assignments`)

Tab theo loại đối tượng; lọc "Đang hiệu lực và chờ hiệu lực" hoặc "Tất cả, gồm lịch sử", bãi, từ khóa. Cột: thẻ, đối tượng, loại lần gán, hiệu lực, bãi, khu vực, trạng thái, người gán. Lần gán phụ có nút gỡ (bắt buộc lý do). Đổi người dùng và gán thêm làm từ Card 360.

### 3.7 Quyền gửi xe (`entitlements`)

| Tab | Nội dung |
|---|---|
| Quyền gửi xe | Lọc loại, trạng thái, bãi, từ khóa; tạo quyền (không cần thẻ); sửa hiệu lực, giới hạn, lịch; tạm ngưng, kích hoạt lại, thu hồi (lý do); thêm, gỡ xe và thẻ. Quyền ngoài phạm vi sửa chỉ xem (`manageable = false`). |
| Theo bãi áp dụng | Bãi chính và bãi bổ sung của từng quyền |
| Quy tắc ra vào | Hồ sơ quyền và quy tắc làn, chiều, khu vực, loại xe |
| Lịch sử thay đổi | `entitlement_history`: tạo, sửa, liên kết thẻ, gỡ thẻ, đổi trạng thái |

### 3.8 Vòng đời thẻ (`lifecycle`)

| Tab | Nội dung |
|---|---|
| Báo mất, báo hỏng | Báo cáo `BC-…` theo trạng thái; xác nhận hoặc bác báo cáo đang mở |
| Đổi thẻ | Phiếu `DT-…`: thẻ cũ, thẻ mới, lý do, phí |
| Thu hồi thẻ | Phiếu `TH-…`: lý do, tình trạng thẻ, xử lý cọc, đã nhập lại kho chưa |
| Khóa và mở khóa | Thẻ đang tạm khóa, lịch sử khóa, mở khóa |
| Hủy thẻ | Thẻ có thể hủy (trong kho, đã thu hồi, hỏng, mất, đã đổi) và thẻ đã hủy |

### 3.9 Card 360 (`detail?id=…`)

Đầu trang: mã CRD, UID (theo vai trò), sản phẩm, kho, trạng thái, người hoặc xe đang dùng, quyền đang hiệu lực. Nút thao tác chỉ hiện khi API cho phép (`permissions`): Sửa thông tin, Khóa, Mở khóa, Báo mất, Báo hỏng, Đổi thẻ (chọn thẻ mới trong kho bãi, lý do, phí theo biểu phí), Thu hồi (lý do, tình trạng, nhập lại kho, hoàn hoặc giữ cọc, hình thức hoàn), Nhập lại kho, Đổi người sử dụng (form đối tượng như phần B), Gán thêm, Hủy thẻ, Mở lại (Super Admin). Bảy tab: Tổng quan, Lịch sử gán, Quyền gửi xe, Lịch sử ra vào, Thu phí và cọc, Đổi, thu hồi, sự cố (có liên kết thẻ cũ, thẻ mới), Nhật ký.

### 3.10 Giám sát ra vào (`access`)

Tab Lượt ra vào, Bị từ chối, Chờ xử lý (`PENDING_REVIEW`, có nút cho qua hoặc từ chối với lý do), Cho qua thủ công, Đồng bộ thiết bị (theo bãi: phiên bản gói, mã băm, số thẻ, số thẻ thu hồi, hạn dùng offline, lần xác nhận gần nhất, gói đang chờ; xem nội dung gói chỉ có dấu vân tay; nút tạo gói mới). Lọc bãi, làn, quyết định, mã lý do, khoảng thời gian.

### 3.11 Phí và tiền cọc (`finance`), Báo cáo và nhật ký (`audit`), Đầu đọc (`readers`)

- Phí và tiền cọc: phiếu thu chi `PT-…` (loại phí, phương thức, ca thu ngân, số âm cho hoàn), tiền cọc theo trạng thái `HELD/REFUNDED/FORFEITED/TRANSFERRED`, biểu phí đang áp dụng.
- Báo cáo: số liệu theo bãi (trong kho, đang dùng, khóa/mất/hỏng, yêu cầu đang mở, sự cố chờ xử lý, trạng thái đồng bộ); tải CSV danh sách thẻ, lượt ra vào theo khoảng ngày, quyền gửi xe, thẻ theo bãi. Nhật ký thao tác: lọc người, hành động, đối tượng, thời gian. Chuyển dữ liệu cũ (chỉ Super Admin): xem trước và chạy ([08](08-chuyen-du-lieu.md)).
- Đầu đọc thẻ tại làn: tên, bãi, làn, loại (RFID, NFC, QR, UHF…), hãng, model, giao thức, thiết bị trong danh mục thiết bị, cấu hình JSON, trạng thái.

### 3.12 Nhân viên làn (`verify`, `events`)

- Xác minh tại làn: bãi, làn, chiều, phương tiện nhận diện (RFID, NFC, QR, UHF), mã thẻ, biển số đọc được (ANPR), loại xe. Kết quả hiện quyết định lớn (Cho vào, Từ chối, Chờ xác nhận), mã lý do và các bước kiểm tra đã chạy; quyết định chờ xác nhận có nút cho qua hoặc từ chối kèm lý do.
- Tra cứu thẻ: nhập mã thẻ, xem trạng thái, người dùng, quyền (UID che bớt).
- Kiểm tra biển số: xe có quyền nào, có nằm trong danh sách cấm không.
- Báo mất: thẻ tạm khóa ngay, Site Admin xác nhận.
- Lượt ra vào, ngoại lệ cần xử lý, lịch sử ca của tôi (`scope=MY_SHIFT`).

### 3.13 Kỹ thuật (`/tech/cards/sync`)

Bảng đồng bộ theo bãi như tab "Đồng bộ thiết bị" ở 3.10, cộng trạng thái cài đặt Local Core (lần đồng bộ gần nhất). Kỹ thuật không sửa thẻ.

### 3.14 Cổng khách hàng (`/customer/cards`)

| Tab | Cá nhân | Doanh nghiệp |
|---|---|---|
| Thẻ của tôi / Thẻ của doanh nghiệp | Thẻ đang dùng (UID che bớt), quyền đi kèm, hạn, nút Báo mất | Thẻ của doanh nghiệp, của nhân viên, của đội xe |
| Yêu cầu thẻ | Gửi yêu cầu cấp mới, cấp thêm, đổi thẻ (bãi nhận yêu cầu, số lượng, dùng cho vé tháng nào), hủy yêu cầu đang chờ | Yêu cầu thẻ cho một nhân viên (họ tên, mã nhân viên, số điện thoại), một xe của đội xe hoặc thẻ chung của doanh nghiệp |
| Lịch sử ra vào | Lượt ra vào bằng thẻ của mình | Của mọi thẻ thuộc doanh nghiệp |
| Nhập, xuất danh sách | (không có) | Xuất CSV danh sách thẻ; nhập nhiều yêu cầu từ CSV |

Khách hàng không tự kích hoạt thẻ, không tự cấp quyền; mọi yêu cầu vào hàng chờ của bãi (TQ-32).
