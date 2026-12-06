# 04 · Phân quyền (RBAC)

Ma trận nghiệp vụ × vai trò × phạm vi dữ liệu. Ký hiệu: ✅ được làm, 👁 chỉ xem, ⚠️ được làm có điều kiện (ghi chú), — không được.

Phạm vi: **SA** toàn quốc; **ĐT** kho đối tác và các bãi của đối tác; **SITE** kho và dữ liệu của bãi được gán; **NV** bãi và **làn được gán**; **KT** bãi thuộc các Local Core được giao; **KH** thẻ, xe, lịch sử của chính mình; **DN** thẻ của doanh nghiệp, nhân viên và đội xe của doanh nghiệp.

Phạm vi được áp **trong câu SQL** (danh sách) và kiểm tra lại khi đọc hoặc sửa từng bản ghi (`lib/cards/scope.ts`). Lớp lọc phản hồi chung của API (`restrict`) bỏ mọi đối tượng có `lotId` ngoài phạm vi, nên các danh sách có dòng thuộc nhiều bãi (quyền gửi xe nhiều bãi) trả `siteId` kèm cờ `viewable`, `manageable`.

## 1. Danh mục và chính sách

| Nghiệp vụ | SA | ĐT | SITE | NV | KT | KH | DN |
|---|---|---|---|---|---|---|---|
| Xem danh mục (loại thẻ, công nghệ, định dạng, nhà cung cấp, sản phẩm) | ✅ | 👁 | 👁 | 👁 | — | — | — |
| Thêm, sửa danh mục | ✅ | — | — | — | — | — | — |
| Chính sách thẻ phạm vi GLOBAL | ✅ | 👁 | 👁 | 👁 | — | — | — |
| Chính sách thẻ phạm vi PARTNER, SITE | ✅ | ⚠️ đối tác và bãi của mình | 👁 | 👁 | — | — | — |
| Biểu phí thẻ | ✅ | ⚠️ đối tác và bãi của mình | 👁 | — | — | — | — |
| Hồ sơ quyền ra vào | ✅ | ⚠️ của mình | ⚠️ phạm vi SITE của bãi mình | 👁 | — | — | — |
| Đầu đọc thẻ tại làn | ✅ | ⚠️ bãi của mình | ⚠️ bãi của mình | — | ⚠️ bãi được giao (không xóa) | — | — |

## 2. Kho và phân bổ

| Nghiệp vụ | SA | ĐT | SITE | NV | KT | KH | DN |
|---|---|---|---|---|---|---|---|
| Xem kho, tồn kho | ✅ mọi kho | ⚠️ kho đối tác + kho các bãi | ⚠️ kho bãi | — | — | — | — |
| Danh sách thẻ, tra UID | ✅ | ⚠️ thẻ trong phạm vi | ⚠️ thẻ của bãi | 👁 UID che bớt | — | — | — |
| Nhập lô | ✅ kho nền tảng | ⚠️ kho đối tác (thẻ tự mua) | — | — | — | — | — |
| Kiểm kê | ✅ | ⚠️ kho mình quản lý | ⚠️ kho bãi | — | — | — | — |
| Sổ giao dịch kho | ✅ | ⚠️ kho trong phạm vi | ⚠️ kho bãi | — | — | — | — |
| Yêu cầu cấp phát thẻ lên cấp trên | — | ✅ (lên nền tảng) | ✅ (lên đối tác hoặc nền tảng) | — | — | — | — |
| Duyệt, chọn thẻ, xuất kho | ✅ | ⚠️ phiếu xuất từ kho đối tác | ⚠️ chỉ khi trả thẻ về cấp trên | — | — | — | — |
| Xác nhận nhận thẻ | ✅ | ⚠️ phiếu về kho đối tác | ⚠️ phiếu về kho bãi | — | — | — | — |
| Trả thẻ về kho cấp trên (phiếu phân bổ ngược) | — | ✅ về nền tảng | ✅ về đối tác hoặc nền tảng | — | — | — | — |

## 3. Cấp thẻ, gán thẻ, quyền gửi xe

| Nghiệp vụ | SA | ĐT | SITE | NV | KT | KH | DN |
|---|---|---|---|---|---|---|---|
| Gửi yêu cầu cấp, đổi thẻ | ✅ | ✅ | ✅ | — | — | ✅ của mình | ✅ cho nhân viên, xe |
| Duyệt, từ chối yêu cầu | ✅ | ⚠️ bãi của mình | ⚠️ bãi của mình | — | — | — | — |
| Cấp thẻ (từ kho của bãi) | ✅ | ⚠️ bãi của mình | ⚠️ bãi của mình | — | — | — | — |
| Đổi người dùng, gán thêm, thu hồi lần gán | ✅ | ⚠️ | ⚠️ | — | — | — | — |
| Xem lần gán | ✅ | ⚠️ | ⚠️ | 👁 bãi của mình | — | 👁 của mình | 👁 của doanh nghiệp |
| Tạo, sửa, tạm ngưng, thu hồi quyền gửi xe | ✅ | ⚠️ quyền có bãi chính thuộc đối tác | ⚠️ quyền có bãi chính là bãi mình | — | — | — | — |
| Xem quyền gửi xe nhiều bãi | ✅ | ⚠️ thấy nếu một bãi áp dụng thuộc phạm vi; chỉ sửa khi bãi chính thuộc phạm vi | như ĐT | 👁 | — | 👁 | 👁 |
| Kích hoạt thẻ | ✅ | ✅ | ✅ | — | — | — (khách không tự kích hoạt) | — |

## 4. Vòng đời thẻ

| Nghiệp vụ | SA | ĐT | SITE | NV | KT | KH | DN |
|---|---|---|---|---|---|---|---|
| Card 360 | ✅ | ⚠️ | ⚠️ | 👁 UID che bớt, không phí | — | — | — |
| Khóa, mở khóa | ✅ | ⚠️ | ⚠️ | — | — | — | — |
| Báo mất | ✅ (`LOST` ngay) | ⚠️ (`LOST` ngay) | ⚠️ (`LOST` ngay) | ⚠️ thẻ tạm khóa, chờ quản trị xác nhận | — | ⚠️ thẻ của mình, tạm khóa chờ xác nhận | ⚠️ thẻ của doanh nghiệp |
| Báo hỏng | ✅ | ⚠️ | ⚠️ | — | — | — | — |
| Xác nhận, bác bỏ báo mất, hỏng | ✅ | ⚠️ | ⚠️ | — | — | — | — |
| Đổi thẻ, thu hồi, nhập lại kho, hủy | ✅ | ⚠️ | ⚠️ | — | — | — | — |
| Mở lại thẻ đã báo mất | ✅ | — | — | — | — | — | — |

## 5. Ra vào, đồng bộ, tài chính, báo cáo

| Nghiệp vụ | SA | ĐT | SITE | NV | KT | KH | DN |
|---|---|---|---|---|---|---|---|
| Xác thực thẻ, kiểm tra biển số tại làn | ✅ | ✅ | ✅ | ⚠️ làn được gán | — | — | — |
| Xem lượt ra vào | ✅ | ⚠️ | ⚠️ | ⚠️ làn được gán, lịch sử ca của mình | — | 👁 của mình | 👁 của doanh nghiệp |
| Xử lý lượt chờ xác nhận, cho qua thủ công | ✅ | ⚠️ | ⚠️ | ⚠️ làn được gán, bắt buộc lý do; không với thẻ `LOST`, `DESTROYED` | — | — | — |
| Trạng thái, nội dung gói đồng bộ | ✅ | ⚠️ | ⚠️ | — | 👁 bãi được giao | — | — |
| Tạo gói đồng bộ | ✅ | ⚠️ | ⚠️ | — | — | — | — |
| Phiếu thu chi, tiền cọc | ✅ | ⚠️ | ⚠️ | — | — | — | — |
| Báo cáo, nhật ký thao tác | ✅ | ⚠️ | ⚠️ | — | — | — | — |
| Xuất CSV danh sách thẻ | ✅ | ⚠️ | ⚠️ | — | — | — | ✅ của doanh nghiệp |
| Chuyển dữ liệu cũ | ✅ | — | — | — | — | — | — |

## 6. Công tắc module và menu

- Super Admin bật, tắt module "Card & Pass" cho từng portal (Đối tác, Site Admin, nhân viên, kỹ thuật) ở **Quyền module portal**. Mặc định tắt cho các portal này.
- Khi tắt: các trang thẻ của portal đó bị ẩn khỏi menu và bị chặn ở trình duyệt; API trả `CARD_PASS_MODULE_DISABLED`. Riêng xác thực tại làn (`/cards/access/*`) và danh sách bãi (`/cards/sites`) vẫn chạy, nên trang **Xác minh thẻ tại làn** và **Lượt vào, ra** của nhân viên luôn hiện.
- Cổng khách hàng và doanh nghiệp không chịu công tắc này.
- Mỗi trang thẻ thuộc nhóm module của portal (`store/portal-routes.ts`); khi Super Admin lưu lại nhóm, trang `/…/cards/…` được nối với tiền tố API `/cards`.
