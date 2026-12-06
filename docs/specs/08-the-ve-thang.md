# 08 · Thẻ & vé tháng

Code: `routes/tickets.ts` (vé tháng, đăng ký, chính sách Card & Pass), PR 1 thêm `lib/monthly-pass-access.ts`, bảng `card_pass_cards`, màn hình kho thẻ và kiểm tra vé ở cổng.

> **PR 1 chưa được gộp** vào nhánh deploy (GAP-03). Các dòng ghi "PR 1" chỉ có hiệu lực sau khi gộp và Deploy lại.

> **Kho thẻ đã chuyển sang [11 · Thẻ & quyền ra vào](11-the-va-quyen-ra-vao/README.md).** Bảng `card_pass_cards` và API `/tickets/card-pass/cards*` của PR 1 được thay bằng sổ thẻ dùng chung `cards` (kho nhiều cấp, phân bổ, cấp, gán, vòng đời). Vé tháng vẫn do phân hệ này quản lý; thẻ ghi trên vé tháng được tự cấp và liên kết thành quyền gửi xe kiểu vé tháng (TQ-31, [quy trình 6](11-the-va-quyen-ra-vao/07-quy-trinh.md)). Dữ liệu cũ đưa sang bằng [kế hoạch chuyển dữ liệu](11-the-va-quyen-ra-vao/08-chuyen-du-lieu.md).

## Luồng chính

1. **Chính sách vé** (Super Admin): loại vé, phí tháng, bãi/khu vực được dùng, bật/tắt.
2. **Đăng ký**: khách/cư dân/nhân viên gửi yêu cầu → Site Admin duyệt → đề xuất chính sách → **phát hành** vé tháng (gắn biển số, chủ xe, thẻ/RFID, ngày bắt đầu/hết hạn). Hoặc Site Admin/Super Admin cấp trực tiếp, nhập hàng loạt từ file.
3. **Kho thẻ**: nay thuộc module 11 (nhập lô, phân bổ về bãi, cấp và gán, khóa/mở khóa, báo mất, báo hỏng, đổi, thu hồi). Ghi số thẻ lên vé tháng thì thẻ trong kho bãi được tự cấp cho chủ vé; hủy vé thì quyền gửi xe liên kết chuyển `REVOKED`.
4. **Thu phí tháng / gia hạn**: ghi nhận thanh toán kỳ hiện tại; gia hạn tạo kỳ mới `pending`.
5. **Ở cổng**: kiểm tra theo biển số hoặc thẻ (`GET /parking-sessions/pass-check`); xe ra với vé hợp lệ → phí 0.

## Quy tắc

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| VT-01 | Vé tháng hợp lệ khi: không hủy/không tạm khóa, trong khoảng ngày hiệu lực (giờ Việt Nam), chính sách đang bật và cho phép bãi/khu vực, quan hệ cư dân/nhân viên còn hạn, thẻ không bị khóa/mất/hỏng/thu hồi. | ✅ PR 1 (`checkMonthlyPass`) |
| VT-02 | Một số thẻ chỉ tồn tại một lần trong kho và chỉ gán cho một vé đang hiệu lực. | ✅ Module 11: UID duy nhất trong `cards` (TQ-11), thẻ đang cấp cho người khác không ghi được lên vé. |
| VT-03 | Thẻ bị khóa/mất bị từ chối ở cả tra cứu và sự kiện quẹt thẻ. | ✅ Module 11: trạng thái thẻ trong `cards` chặn ở kiểm tra vé, engine xác thực và gói đồng bộ Local Core. |
| VT-04 | **Thu phí tháng tạo một giao dịch tiền** (có phương thức, người thu, ca nếu là tiền mặt) để vào doanh thu và đối soát. | ❌ GAP-21: chỉ đổi cờ `payment_status = paid` trên vé và ghi nhật ký; **không tạo giao dịch**, nên doanh thu vé tháng không xuất hiện trong báo cáo/ca. |
| VT-05 | Vé hợp lệ nhưng chưa đóng phí kỳ hiện tại: hệ thống **cảnh báo** nhân viên; có cho ra miễn phí hay không là cấu hình của chính sách. | ⚠️ PR 1 chỉ cảnh báo, luôn cho ra miễn phí. Cần chủ dự án chốt. |
| VT-06 | Vé tháng đúng loại xe: vé xe máy không miễn phí cho ô tô cùng biển. | ⚠️ PR 1 không so loại xe (rủi ro thấp). |
| VT-07 | Chỉ Super Admin tạo/sửa chính sách; Site Admin chỉ thao tác vé của bãi mình; thông tin chủ xe là dữ liệu nhạy cảm (có quyền xem riêng và nhật ký xem). | ✅ |
| VT-08 | Vé hết hạn không tự gia hạn; nhắc trước N ngày. | ⚠️ Có thông báo trong hệ thống; chưa gửi SMS/email. |
