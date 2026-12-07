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
| MH-08 | Đầu mỗi màn hình có đường dẫn menu (`text-page-menu-trail`) và tiêu đề theo mục menu đang mở (`text-page-heading`). Khối so khớp menu dùng chung giữa thanh menu, breadcrumb và tiêu đề trang (`src/store/portal-nav-match.ts`) nên ba chỗ luôn chỉ cùng một mục. |

## 2. Sitemap theo portal

Tên mục menu giữ đúng tên tiếng Anh trong đặc tả module để đối chiếu; khi rê chuột, mục menu hiện tên tiếng Việt, và tên tiếng Việt đó là tiêu đề lớn (H1) của màn hình. Dòng nhỏ phía trên tiêu đề là đường dẫn menu ("Nhóm › Thư mục › Mục"). Mỗi mục menu mở đúng một màn hình hoặc một tab riêng, chỉ một mục được tô sáng; mục có "(mặc định)" cũng được tô sáng khi mở trang không kèm `?tab=`. Ô tìm kiếm menu tìm theo cả tên tiếng Anh, tên tiếng Việt và tên thư mục.

### 2.1 Super Admin · nhóm "05 · Card & Access Management" (ba cấp)

Cấp 1 là nhóm, cấp 2 là thư mục mở ra hoặc thu lại được, cấp 3 là mục menu mở tab tương ứng. Thư mục chứa trang đang mở tự mở ra.

| Thư mục (cấp 2) | Mục menu (cấp 3) | Tiêu đề màn hình | Đường dẫn |
|---|---|---|---|
| | Card Dashboard | Tổng quan thẻ | `/super-admin/cards/dashboard` |
| Card Master Data | Card Types | Loại thẻ | `/super-admin/cards/catalog?tab=types` (mặc định) |
| | Card Technologies | Công nghệ thẻ và định dạng mã | `…/catalog?tab=technologies` |
| | Card Products | Sản phẩm thẻ | `…/catalog?tab=products` |
| | Card Providers | Nhà cung cấp thẻ | `…/catalog?tab=providers` |
| | Card Policies | Chính sách cấp và sử dụng thẻ | `…/catalog?tab=policies` |
| Card Inventory | Card Batches | Lô thẻ nhập kho | `/super-admin/cards/inventory?tab=batches` |
| | Card List | Danh sách thẻ | `…/inventory?tab=cards` (mặc định, cả Card 360) |
| | Card Warehouses | Kho thẻ các cấp | `…/inventory?tab=warehouses` |
| | Stock Balances | Tồn kho thẻ | `…/inventory?tab=balances` |
| | Stock Transactions | Giao dịch kho thẻ | `…/inventory?tab=ledger` |
| Card Distribution | Distribution Requests | Yêu cầu cấp phát thẻ | `/super-admin/cards/distribution?tab=requests` (mặc định) |
| | Distribution Orders | Phiếu phân bổ thẻ | `…/distribution?tab=orders` |
| | Distribution History | Lịch sử phân bổ | `…/distribution?tab=history` |
| Card Issuance | Issuance Requests | Yêu cầu cấp thẻ | `/super-admin/cards/issuance?tab=requests` (mặc định) |
| | Issued Cards | Thẻ đã cấp | `…/issuance?tab=issued` |
| | Issuance Approvals | Duyệt cấp thẻ | `…/issuance?tab=approvals` |
| Card Assignment | Customer Assignments | Gán thẻ cho khách hàng | `/super-admin/cards/assignments?tab=CUSTOMER` |
| | Vehicle Assignments | Gán thẻ cho xe | `…/assignments?tab=VEHICLE` |
| | Business Assignments | Gán thẻ cho doanh nghiệp | `…/assignments?tab=BUSINESS` |
| | Employee Assignments | Gán thẻ cho nhân viên | `…/assignments?tab=EMPLOYEE` |
| Access Entitlements | Entitlement Plans | Gói quyền gửi xe | `/super-admin/cards/entitlements?tab=list` (mặc định) |
| | Entitlement Rules | Quy tắc ra vào | `…/entitlements?tab=rules` |
| | Site Access | Quyền theo bãi | `…/entitlements?tab=sites` |
| | Entitlement History | Lịch sử thay đổi quyền | `…/entitlements?tab=history` |
| Card Lifecycle | Lost Cards | Thẻ báo mất | `/super-admin/cards/lifecycle?tab=lost` (mặc định) |
| | Damaged Cards | Thẻ báo hỏng | `…/lifecycle?tab=damaged` |
| | Card Replacement | Đổi thẻ | `…/lifecycle?tab=replacements` |
| | Card Return | Thu hồi thẻ | `…/lifecycle?tab=returns` |
| | Card Cancellation | Hủy thẻ | `…/lifecycle?tab=cancel` |
| Card Access Monitoring | Access Events | Lượt ra vào bằng thẻ | `/super-admin/cards/access?tab=events` (mặc định) |
| | Access Denied | Lượt bị từ chối | `…/access?tab=denied` |
| | Manual Overrides | Cho qua thủ công | `…/access?tab=overrides` |
| | Device Synchronization | Đồng bộ thẻ xuống thiết bị | `…/access?tab=sync` |
| | Local Core Access Log | Nhật ký ra vào từ Local Core (vé tháng, thẻ cũ chưa vào kho) | `/super-admin/card-pass/access-history` |
| | Card Fees & Deposits | Phí thẻ và tiền đặt cọc | `/super-admin/cards/finance` |
| | Card Reports & Audit Logs | Báo cáo thẻ và nhật ký thao tác | `/super-admin/cards/audit` |

"Đầu đọc thẻ tại làn" (`/super-admin/cards/readers`) nằm ở nhóm "08 · Thiết bị, ANPR & phần cứng". Card 360 (`…/cards/detail?id=…`) không có mục menu riêng, mở từ mã thẻ và tô sáng "Card List". Các tab phụ không có mục menu (Kiểm kê, Biểu phí, Hồ sơ quyền ra vào, Chờ xử lý, Khóa và mở khóa) vẫn mở được trong trang. Nhóm "06 · Vé tháng, vé lượt và thuê bao" giữ các màn hình vé tháng hiện có; "thẻ tháng" là quyền gửi xe, không phải loại thẻ.

#### Ranh giới hai nhóm "Thẻ" và "Vé tháng" (mọi portal)

Hai nhóm quản lý hai đối tượng khác nhau nên vẫn tách riêng, đặt liền nhau, nhóm thẻ trước, nhóm vé tháng sau:

| | Nhóm thẻ (Card & Access) | Nhóm vé tháng (Vé tháng, vé lượt và thuê bao) |
|---|---|---|
| Đối tượng | Thẻ vật lý và quyền ra vào (`cards`, `parking_entitlements`) | Sản phẩm thương mại vé tháng (`tickets`, `card_pass_policies`) |
| Việc chính | Nhập kho, phân bổ, cấp, gán, mất/hỏng/đổi/thu hồi thẻ, giám sát ra vào | Loại vé, chính sách, đăng ký, gia hạn, phí tháng |
| Phí | Phí thẻ và tiền cọc | Phí vé tháng |
| Liên kết | Quyền `MONTHLY_PASS` trỏ tới vé tháng (`ticket_id`), không tạo bản sao | Ghi số thẻ lên vé tháng thì thẻ được cấp qua module thẻ |

Mọi nhật ký ra vào nằm ở nhóm thẻ: "Nhật ký ra vào từ Local Core" (`…/card-pass/access-history`) chuyển từ nhóm vé tháng sang thư mục Card Access Monitoring (Super Admin), nhóm Card Operations (Site Admin) và Access Operations (Nhân viên làn), với tên "Local Core Access Log".

Menu hiển thị dạng cây: mục cấp 2 thụt vào dưới tiêu đề nhóm, mục cấp 3 thụt sâu hơn dưới thư mục; mỗi cấp có đường dọc nối các mục và nhánh ngang tới từng mục, đường của nhóm hoặc thư mục chứa trang đang mở được làm sáng.

### 2.2 Đối tác · nhóm "07 · Card Management" (12 mục)

| Mục menu | Tiêu đề màn hình | Đường dẫn |
|---|---|---|
| Card Dashboard | Tổng quan thẻ | `/partner/cards/dashboard` |
| Card Inventory | Kho thẻ của đối tác | `/partner/cards/inventory` (cả Card 360) |
| Request Card Allocation | Yêu cầu cấp phát thẻ | `/partner/cards/distribution?tab=requests` (mặc định) |
| Receive Card Stock | Nhận thẻ về kho | `…/distribution?tab=receive` |
| Distribute Cards to Sites | Phân bổ thẻ cho bãi | `…/distribution?tab=orders` |
| Site Card Inventory | Tồn kho thẻ tại các bãi | `/partner/cards/inventory?tab=balances` |
| Card Issuance Monitoring | Giám sát cấp thẻ | `/partner/cards/issuance?tab=issued` (mặc định; gồm các tab yêu cầu và duyệt cấp thẻ) |
| Card Assignment Monitoring | Giám sát gán thẻ | `/partner/cards/assignments` (gồm cả quyền gửi xe) |
| Lost / Damaged Cards | Thẻ mất, thẻ hỏng | `/partner/cards/lifecycle?tab=lost` (mặc định; gồm tab thẻ hỏng) |
| Card Replacement Monitoring | Giám sát đổi thẻ | `…/lifecycle?tab=replacements` |
| Access History | Lịch sử ra vào | `/partner/cards/access` |
| Card Reports | Báo cáo thẻ | `/partner/cards/audit` (gồm phí, cọc và chính sách thẻ) |

Phí và tiền cọc, chính sách và biểu phí, quyền gửi xe của Đối tác không còn mục menu riêng; mở từ bảng "Màn hình khác của module thẻ" trên Tổng quan thẻ.

### 2.3 Site Admin · nhóm "04 · Card Operations" (17 mục)

| Mục menu | Tiêu đề màn hình | Đường dẫn |
|---|---|---|
| Card Dashboard | Tổng quan thẻ | `/lot/cards/dashboard` |
| Card Inventory | Kho thẻ của bãi | `/lot/cards/inventory` (cả Card 360 và phiếu nhận thẻ) |
| Card Issuance | Cấp thẻ | `/lot/cards/issuance` |
| Card Assignment | Gán thẻ | `/lot/cards/assignments?tab=all` (mặc định; gồm tab Nhân sự bãi và quyền gửi xe) |
| Customer Cards | Thẻ khách hàng | `…/assignments?tab=CUSTOMER` |
| Vehicle Cards | Thẻ theo xe | `…/assignments?tab=VEHICLE` |
| Business Cards | Thẻ doanh nghiệp | `…/assignments?tab=BUSINESS` |
| Employee Cards | Thẻ nhân viên | `…/assignments?tab=EMPLOYEE` |
| Resident Cards | Thẻ cư dân | `…/assignments?tab=RESIDENT` |
| Visitor Access | Quyền ra vào khách vãng lai | `…/assignments?tab=VISITOR` |
| Card Replacement | Đổi thẻ | `/lot/cards/lifecycle?tab=replacements` |
| Card Return & Recovery | Thu hồi thẻ | `…/lifecycle?tab=returns` |
| Card Lock / Unlock | Khóa, mở khóa thẻ | `…/lifecycle?tab=locks` |
| Access History | Lịch sử ra vào | `/lot/cards/access?tab=events` (mặc định; gồm tab bị từ chối, cho qua thủ công) |
| Access Exceptions | Ngoại lệ ra vào | `…/access?tab=review` |
| Local Core Access Log | Nhật ký ra vào từ Local Core | `/lot/card-pass/access-history` |
| Card Reports | Báo cáo thẻ | `/lot/cards/audit` |

"Đầu đọc thẻ tại làn" (`/lot/cards/readers`) nằm ở nhóm "08 · Bãi xe, làn & thiết bị". Báo mất, báo hỏng, phí và cọc, chính sách của bãi mở từ tab trong trang Vòng đời thẻ hoặc từ bảng lối tắt trên Tổng quan thẻ. Đường dẫn cũ `/lot/card-pass/cards` chuyển hướng sang `/lot/cards/inventory`; nhóm "05 · Vé tháng và thuê bao" giữ màn hình vé tháng.

### 2.4 Nhân viên làn (Local Operator) · nhóm "05 · Access Operations" (8 mục)

| Mục menu | Tiêu đề màn hình | Đường dẫn |
|---|---|---|
| Card Lookup | Tra cứu thẻ | `/staff/cards/verify?tab=lookup` (cả Card 360 chỉ đọc) |
| Verify Card | Xác minh thẻ tại làn | `/staff/cards/verify?tab=verify` (mặc định) |
| Vehicle & Plate Verification | Kiểm tra xe và biển số | `…/verify?tab=plate` |
| Entry / Exit Events | Lượt vào, ra | `/staff/cards/events?tab=events` (mặc định) |
| Access Exception | Ngoại lệ ra vào | `…/events?tab=exceptions` |
| Report Lost Card | Báo mất thẻ | `/staff/cards/verify?tab=lost` |
| Shift Access History | Lịch sử ra vào trong ca | `…/events?tab=shift` |
| Local Core Access Log | Nhật ký ra vào từ Local Core | `/staff/card-pass/access-history` |

"Tra cứu vé tháng" (`/vehicle-cards`) ở nhóm 04 của nhân viên. Thanh công việc của nhân viên (StaffWorkflowNav) có thêm lối tắt "Xác minh thẻ". Card 360 của nhân viên (`/staff/cards/detail`) chỉ đọc, có nút báo mất.

### 2.5 Kỹ thuật

| Nhóm | Mục menu | Đường dẫn |
|---|---|---|
| 03 · Device Configuration | Đầu đọc thẻ tại làn | `/tech/cards/readers` |
| 06 · Synchronization Management | Đồng bộ thẻ xuống Local Core | `/tech/cards/sync` |

### 2.6 Cổng khách hàng và cổng doanh nghiệp

| Portal | Nhóm | Mục menu | Tiêu đề màn hình | Đường dẫn |
|---|---|---|---|---|
| Khách hàng cá nhân | Thẻ gửi xe | View Cards | Thẻ của tôi | `/customer/cards?tab=cards` (mặc định) |
| | | Request Card | Yêu cầu cấp thẻ | `/customer/cards?tab=request` |
| | | Report Lost Card | Báo mất thẻ | `/customer/cards?tab=lost` |
| | | Request Replacement | Yêu cầu đổi thẻ | `/customer/cards?tab=replace` |
| | | View Access History | Lịch sử ra vào | `/customer/cards?tab=history` |
| Doanh nghiệp | Thẻ của doanh nghiệp | Employee Card Requests | Yêu cầu thẻ nhân viên | `/customer/cards?tab=employees` |
| | | Vehicle Card Assignments | Thẻ gán cho xe | `/customer/cards?tab=vehicles` |
| | | Bulk Import/Export | Nhập, xuất danh sách | `/customer/cards?tab=bulk` |
| | | Card Monitoring | Theo dõi thẻ | `/customer/cards?tab=cards` (mặc định; gồm lịch sử ra vào) |

Đường dẫn cũ `?tab=requests` mở tab yêu cầu tương ứng (cá nhân: Yêu cầu cấp thẻ; doanh nghiệp: Yêu cầu thẻ nhân viên). Trang tổng quan cổng khách hàng có thêm thẻ liên kết "Thẻ gửi xe". Khách hàng không có nút kích hoạt thẻ.

## 3. Đặc tả màn hình

### 3.1 Tổng quan thẻ (`dashboard`)

Bộ lọc bãi trong phạm vi. Chỉ số: tổng số thẻ, trong kho sẵn sàng cấp, đang sử dụng, tạm khóa/mất/hỏng, yêu cầu cấp đang mở, báo mất/hỏng chờ xác nhận, quyền hết hạn trong 7 ngày, lượt chờ nhân viên xác nhận. Biểu đồ và bảng: thẻ theo trạng thái, lượt quẹt hôm nay theo quyết định, tồn kho theo cấp kho, quyền gửi xe đang hiệu lực theo loại, bảng theo bãi. Mỗi chỉ số dẫn tới danh sách đã lọc.

### 3.2 Danh mục và chính sách (`catalog`)

| Tab | Nội dung | Ai sửa |
|---|---|---|
| Loại thẻ, Công nghệ (kèm bảng định dạng mã), Sản phẩm thẻ, Nhà cung cấp | Dữ liệu gốc; định dạng mã có biểu thức kiểm tra UID và serial | Super Admin (vai trò khác chỉ xem, mặc định mở tab Chính sách) |
| Chính sách | Bộ luật theo phạm vi GLOBAL > PARTNER > SITE, theo loại thẻ: `REQUIRE_ISSUANCE_APPROVAL`, `MAX_CARDS_PER_HOLDER`, `ALLOW_SHARED_CARD`, `MAX_ACTIVE_ASSIGNMENTS`, `ALLOWED_TARGET_TYPES`, `REQUIRE_DEPOSIT`, `REQUIRE_PLATE_MATCH`, `DENY_ON_PLATE_MISMATCH`, `MAX_CONCURRENT_SESSIONS`, `OFFLINE_GRACE_HOURS` | Super Admin mọi phạm vi; Đối tác phạm vi đối tác và bãi của mình; Site Admin phạm vi bãi |
| Biểu phí (`?tab=fees`) | Phí cấp, phí đổi, phí mất thẻ, phí hỏng thẻ, tiền cọc theo phạm vi và loại thẻ; menu Super Admin đưa vào "Card Fees & Deposits", nút "Biểu phí" trên trang dẫn sang đó | Như trên |
| Hồ sơ quyền ra vào (`?tab=profiles`) | Bộ quy tắc làn, khu vực, chiều, loại xe, lịch dùng cho quyền gửi xe; menu đưa vào "Entitlement Rules" | Như trên |

Năm tab trên thanh tab theo đúng thư mục "Card Master Data": Loại thẻ, Công nghệ, Sản phẩm thẻ, Nhà cung cấp, Chính sách. Hai đường dẫn cũ `?tab=fees`, `?tab=profiles` vẫn mở được.

### 3.3 Kho thẻ (`inventory`)

| Tab | Nội dung và thao tác |
|---|---|
| Lô nhập (`batches`) | Xem mục Lô nhập bên dưới. |
| Danh sách thẻ (`cards`, mặc định) | Lọc theo kho, sản phẩm, trạng thái (gồm nhóm "Khóa, mất hoặc hỏng"), từ khóa. Cột: mã CRD, UID (che theo vai trò), sản phẩm, kho, trạng thái, người/xe đang dùng. Bấm mã mở Card 360. |
| Kho thẻ (`warehouses`) | Danh sách kho nền tảng, đối tác, bãi trong phạm vi: mã kho, cấp, chủ kho, trạng thái; nút "Tồn kho" mở tab Tồn kho lọc theo kho đó. |
| Tồn kho (`balances`) | Số thẻ theo kho: sẵn sàng cấp, đã giữ chỗ cho phiếu, đã cấp (đang dùng hoặc tạm khóa), mất/hỏng/thu hồi/đã hủy; lọc cấp kho và kho qua URL (`level`, `warehouse`), ô tổng ở đầu tab. Đối tác dùng tab này cho "Site Card Inventory". |
| Lô nhập (chi tiết) | Nhập lô theo **dải số liên tiếp** (tiền tố + số chạy, tối đa 500) hoặc **danh sách UID** (dán, quét đầu đọc, tệp CSV). Kết quả: số thẻ tạo, danh sách UID bị bỏ qua và lý do. Nhập lại toàn bộ danh sách đã có trả lỗi "Không có thẻ mới để nhập". Site Admin không nhập lô. |
| Kiểm kê (`stocktake`) | Chọn kho, dán hoặc quét UID: báo thẻ khớp, thẻ thiếu, thẻ lạ; không tự sửa dữ liệu. |
| Sổ giao dịch kho (`ledger`) | Mọi dòng `card_stock_transactions`: nhập, giữ chỗ, xuất, nhận, cấp, trả, kiểm kê, hủy, chuyển dữ liệu. |

### 3.4 Phân bổ thẻ (`distribution`)

| Tab | Nội dung |
|---|---|
| Yêu cầu cấp phát (`requests`) | Phiếu loại "Yêu cầu cấp phát" đang mở (kho xin thẻ từ kho cấp trên); nút tạo mở form với loại phiếu này |
| Phiếu phân bổ (`orders`) | Phiếu loại "Phiếu phân bổ" đang mở (xuất thẻ từ kho của tôi sang kho khác); nút tạo mở form với loại phiếu này |
| Nhận thẻ về kho (`receive`) | Phiếu đang vận chuyển về kho trong phạm vi, có nút Xác nhận đã nhận |
| Lịch sử phân bổ (`history`) | Phiếu đã hoàn tất, từ chối hoặc hủy |

Mỗi tab hiện số phiếu (`tabCounts` từ API). Lọc trạng thái trong nhóm của tab, lọc chiều phiếu (về kho của tôi, xuất từ kho của tôi) với Đối tác và Site Admin. Form tạo phiếu: loại phiếu, kho xuất, kho nhận, sản phẩm, số lượng, ngày giao dự kiến. Nút trên từng phiếu hiện theo trạng thái và vai trò kho: Gửi duyệt, Duyệt và chọn thẻ (tự chọn theo sản phẩm hoặc dán UID), Từ chối, Xuất kho, Xác nhận đã nhận (đánh dấu thẻ thiếu, thẻ hỏng, bắt buộc ghi chú chênh lệch), Hoàn tất, Hủy. Đường dẫn cũ `?status=IN_TRANSIT`, `?tab=out` vẫn mở được.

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

Tab "Yêu cầu cấp thẻ": lọc trạng thái (mặc định "Đang mở": nháp, chờ duyệt, chờ cấp), bãi, từ khóa; cột nguồn (nhân viên bãi, cổng khách hàng, cổng doanh nghiệp, chuyển dữ liệu), đối tượng, loại thẻ hoặc quyền, số lượng đã cấp trên yêu cầu. Nút: Gửi duyệt (nháp), Duyệt, Từ chối, Cấp thẻ (mở form đã điền sẵn từ yêu cầu), Hủy. Khi chính sách bắt buộc duyệt cấp cao, dòng chờ duyệt ghi "Cần Đối tác hoặc Super Admin duyệt". Tab "Thẻ đã cấp" (`issued`): danh sách phiếu `ISS-…` với thẻ, phí, cọc, lần gán, quyền. Tab "Duyệt cấp thẻ" (`approvals`, vai trò quản trị): khối yêu cầu đang chờ mình duyệt (Duyệt, Từ chối có lý do) và bảng lịch sử quyết định từ `GET /cards/approvals` (mã yêu cầu, bãi, đối tượng, quyết định, người duyệt và vai trò, thời điểm, ghi chú), lọc theo quyết định, bãi, từ khóa. Tab mặc định: Super Admin mở "Yêu cầu cấp thẻ", Đối tác mở "Thẻ đã cấp", Site Admin mở "Cấp thẻ mới".

### 3.6 Gán thẻ (`assignments`)

Tab theo loại đối tượng (Tất cả, Thẻ khách hàng, Thẻ theo xe, Thẻ doanh nghiệp, Thẻ nhân viên, Thẻ cư dân, Khách vãng lai, Nhân sự bãi); tiêu đề trang đổi theo tab; lọc "Đang hiệu lực và chờ hiệu lực" hoặc "Tất cả, gồm lịch sử", bãi, từ khóa. Cột: thẻ, đối tượng, loại lần gán, hiệu lực, bãi, khu vực, trạng thái, người gán. Lần gán phụ có nút gỡ (bắt buộc lý do). Đổi người dùng và gán thêm làm từ Card 360.

### 3.7 Quyền gửi xe (`entitlements`)

| Tab | Nội dung |
|---|---|
| Gói quyền gửi xe (`list`) | Hàng chip theo loại quyền (vé tháng, cư dân, doanh nghiệp, khách…) với số lượng (`byType`), bấm chip để lọc; lọc loại, trạng thái, bãi, từ khóa; tạo quyền (không cần thẻ); sửa hiệu lực, giới hạn, lịch; tạm ngưng, kích hoạt lại, thu hồi (lý do); thêm, gỡ xe và thẻ. Quyền ngoài phạm vi sửa chỉ xem (`manageable = false`). |
| Quyền theo bãi (`sites`) | Bãi chính và bãi bổ sung của từng quyền |
| Quy tắc ra vào (`rules`) | Hồ sơ quyền và quy tắc làn, chiều, khu vực, loại xe |
| Lịch sử thay đổi quyền (`history`) | `entitlement_history`: tạo, sửa, liên kết thẻ, gỡ thẻ, đổi trạng thái |

### 3.8 Vòng đời thẻ (`lifecycle`)

| Tab | Nội dung |
|---|---|
| Thẻ báo mất (`lost`) | Báo cáo `BC-…` loại mất hoặc bị trộm, mặc định đang mở; xác nhận hoặc bác; nút "Báo mất thẻ" |
| Thẻ báo hỏng (`damaged`) | Báo cáo loại hỏng, mặc định mọi trạng thái; nút "Báo hỏng thẻ" |
| Đổi thẻ (`replacements`) | Phiếu `DT-…`: thẻ cũ, thẻ mới, lý do, phí |
| Thu hồi thẻ (`returns`) | Phiếu `TH-…`: lý do, tình trạng thẻ, xử lý cọc, đã nhập lại kho chưa |
| Khóa và mở khóa (`locks`) | Thẻ đang tạm khóa, lịch sử khóa, mở khóa |
| Hủy thẻ (`cancel`) | Thẻ có thể hủy (trong kho, đã thu hồi, hỏng, mất, đã đổi) và thẻ đã hủy |

### 3.9 Card 360 (`detail?id=…`)

Đầu trang: mã CRD, UID (theo vai trò), sản phẩm, kho, trạng thái, người hoặc xe đang dùng, quyền đang hiệu lực. Nút thao tác chỉ hiện khi API cho phép (`permissions`): Sửa thông tin, Khóa, Mở khóa, Báo mất, Báo hỏng, Đổi thẻ (chọn thẻ mới trong kho bãi, lý do, phí theo biểu phí), Thu hồi (lý do, tình trạng, nhập lại kho, hoàn hoặc giữ cọc, hình thức hoàn), Nhập lại kho, Đổi người sử dụng (form đối tượng như phần B), Gán thêm, Hủy thẻ, Mở lại (Super Admin). Bảy tab: Tổng quan, Lịch sử gán, Quyền gửi xe, Lịch sử ra vào, Thu phí và cọc, Đổi, thu hồi, sự cố (có liên kết thẻ cũ, thẻ mới), Nhật ký.

### 3.10 Giám sát ra vào (`access`)

Tab Lượt ra vào (`events`), Bị từ chối (`denied`), Cho qua thủ công (`overrides`), Ngoại lệ chờ xử lý (`review`, lượt `PENDING_REVIEW`, có nút cho qua hoặc từ chối với lý do), Đồng bộ thiết bị (`sync`, có liên kết sang Đầu đọc thẻ tại làn; theo bãi: phiên bản gói, mã băm, số thẻ, số thẻ thu hồi, hạn dùng offline, lần xác nhận gần nhất, gói đang chờ; xem nội dung gói chỉ có dấu vân tay; nút tạo gói mới). Lọc bãi, làn, quyết định, mã lý do, khoảng thời gian.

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

Mỗi mục menu mở một tab riêng, tiêu đề trang theo mục.

| Tab | Cá nhân | Doanh nghiệp |
|---|---|---|
| `cards` | Thẻ của tôi: thẻ đang dùng (UID che bớt), quyền đi kèm, hạn | Theo dõi thẻ: chỉ số (thẻ của doanh nghiệp, đang sử dụng, tạm khóa/mất/hỏng, chưa có quyền gửi xe hiệu lực) và thẻ của doanh nghiệp, nhân viên, đội xe |
| `request` | Yêu cầu cấp thẻ: danh sách yêu cầu cấp mới, cấp thêm (`kind=new`), nút gửi yêu cầu, hủy yêu cầu đang chờ | (không có) |
| `lost` | Báo mất thẻ: thẻ đang dùng, nút Báo mất trên từng thẻ | (không có) |
| `replace` | Yêu cầu đổi thẻ: thẻ có thể đổi, nút đổi, danh sách yêu cầu đổi (`kind=replacement`) | (không có) |
| `employees` | (không có) | Yêu cầu thẻ nhân viên (`target=EMPLOYEE`): họ tên, mã nhân viên, số điện thoại |
| `vehicles` | (không có) | Thẻ gán cho xe: yêu cầu thẻ cho xe của đội xe (`target=VEHICLE`) |
| `bulk` | (không có) | Nhập, xuất danh sách: xuất CSV danh sách thẻ; nhập nhiều yêu cầu từ CSV |
| `history` | Lịch sử ra vào bằng thẻ của mình | Lịch sử ra vào của mọi thẻ thuộc doanh nghiệp (mở từ Theo dõi thẻ) |

Khách hàng không tự kích hoạt thẻ, không tự cấp quyền; mọi yêu cầu vào hàng chờ của bãi (TQ-32).
