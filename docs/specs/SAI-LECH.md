# Danh sách sai lệch giữa code và spec (rà soát 05/12/2026)

Phạm vi: nhánh deploy `claude/project-thread-6zy9rg` (commit `a30e4e6`) và PR 1 *Hoàn thiện Card & Pass* (chưa gộp, gộp được không xung đột). Mỗi dòng dẫn về quy tắc trong spec.

## Bảng tổng hợp

| Mã | Mức | Vấn đề (người dùng thấy gì) | Quy tắc | Bằng chứng trong code |
|---|---|---|---|---|
| GAP-01 | **P0** ✅ đã sửa | Xe đã ra xong **không vào lại được** cùng bãi: báo "Xe này đã có phiên gửi đang mở tại bãi", cho tới lần Deploy sau. | XV-04, XR-02 | `local-core/store.ts`: `recordEntry` chặn khi `local_sessions.state='active'`; không có chỗ nào đổi state (`recordExit` luôn ném lỗi; `pages/lot/exit.tsx` không gọi `/local-core/events/exit`). Tái hiện: vào → ra → vào lại cùng biển số trên `createLocalCoreStore` ⇒ lỗi trên. |
| GAP-02 | **P0** ✅ đã sửa | Sau mỗi lần **Deploy lại**, mọi xe đang trong bãi **biến mất khỏi màn hình Xe ra**; không thu tiền/cho ra được qua giao diện. | XR-01, TK-03, TK-04 | `GET /local-core/sessions` đọc từ SQLite `./data/local-core.sqlite`; `docker-compose.yml` chỉ có volume cho Postgres. |
| GAP-03 | P1 | Phần Thẻ & vé tháng hoàn chỉnh (kho thẻ, miễn phí ở cổng ra) chưa chạy trên bản deploy. | 08, 11 | PR 1 đang mở. Nhánh `claude/card-access-module` gộp PR 1, PR 2 và thay kho thẻ PR 1 bằng module 11 (Thẻ & quyền ra vào); đóng GAP-03 khi nhánh này được gộp và Deploy. |
| GAP-04 | P1 | Có API cũ cho nhân viên đánh dấu vé **"đã thanh toán"** với giá cố định trong code, không cần thu tiền. | CHUNG-03, XR-06 | `routes/tickets.ts` `POST /:id/exit`; `role-policy.ts` cho `staff` mọi đường dẫn kết thúc bằng `/exit`. |
| GAP-05 | P1 | Ba đường ghi xe vào khác nhau; lượt tạo bằng đường cũ không hiện ở hàng chờ xe ra. | CHUNG-04, XV-08 | `POST /parking-sessions`, `POST /tickets/entry` song song với `POST /local-core/events/entry`. |
| GAP-06 | P1 | Đối tác/bãi thấy **thiếu** lượt xe, giao dịch trong danh sách khi toàn mạng nhiều dữ liệu. | PQ-07, BC-02 | `parking-sessions.ts` `GET /` lấy 100 dòng mới nhất toàn mạng rồi lọc; `transactions.ts` `GET /` 200 dòng rồi lọc. |
| GAP-07 | P1 ✅ đã sửa | Xe vào bị Cloud từ chối vẫn báo thành công, để lại lượt "ma" ở hàng chờ xe ra, không báo giá được. | XV-05 | `events/entry` trả 201 kèm `syncState=conflict`. |
| GAP-08 | P1 | Bãi đang `pending`/`maintenance`/`inactive` vẫn nhận xe vào. | BX-06, XV-06 | Không kiểm tra `parking_lots.status` khi xe vào. |
| GAP-09 | P2 | Bãi đầy vẫn nhận xe, không cảnh báo. | BX-07, XV-07 | Sức chứa chỉ để hiển thị. |
| GAP-10 | P1 | Trang giao dịch và vé sẽ **chậm dần rồi làm sập API** trên máy 2 GB khi dữ liệu tăng. | CHUNG-10, BC-03 | `transactions.ts` đọc toàn bộ `parking_sessions`; `tickets.ts` `GET /` và `/stats` đọc toàn bộ `tickets`. |
| GAP-11 | P2 | Mỗi request đọc toàn bộ bảng bãi để tính phạm vi. | PQ-08 | `auth-middleware.ts` `resolveAccountAssignments`. |
| GAP-12 | P2 | Dashboard đối tác đọc toàn bộ phiên các bãi vào bộ nhớ. | BC-01 | `dashboard.ts` ~dòng 271. |
| GAP-13 | P1 | Tạm ngưng đối tác không có tác dụng: bãi vẫn nhận xe, tài khoản vẫn thao tác. | DT-06, PQ-10 | `partners.ts` `PATCH /:id/status` chỉ đổi cờ. |
| GAP-14 | P2 | Đổi trạng thái đối tác/bãi không theo quy trình (ví dụ từ chối → hoạt động thẳng), tạm ngưng không bắt buộc lý do. | DT-04, BX-03 | `PATCH /partners/:id/status`, `PATCH /parking-lots/:id/status`. |
| GAP-15 | P1 | Tiền mặt do Site Admin thu hộ không nằm trong ca nào → tổng ca ≠ tổng tiền mặt của bãi. | XR-05, CA-04 | `cash-payment/confirm` chỉ bắt buộc ca với `staff`. |
| GAP-16 | P2 | Không truy được biểu giá nào đã dùng để tính một khoản phí. | BG-03 | `pricing_snapshot` không có id quy tắc. |
| GAP-17 | P2 | Bãi chưa cấu hình giá vẫn thu theo giá dự phòng trong code, nhân viên không biết. | BG-06 | `calculateParkingBaseFee`. |
| GAP-18 | P2 | Chưa có giá theo lượt, ngày/đêm, miễn phí N phút đầu, ngày lễ. | BG-07 | Chỉ `hourly`/`daily`. **Cần chủ dự án chốt.** |
| GAP-19 | P2 | Thanh toán tiền mặt bỏ dở làm phiên kẹt ở "đang chờ xác nhận". | XR-07 | Lệnh tiền mặt `pending` không hết hạn, không hủy được. |
| GAP-20 | P2 | Cho một xe ra cần quá nhiều bước/hộp thoại. | XR-09 | `pages/lot/exit.tsx`. |
| GAP-21 | P1 | Thu phí vé tháng không tạo giao dịch → không có trong doanh thu, không vào ca. | VT-04, CA-05, BC-04 | PR 1 `POST /tickets/:id/monthly-payment` chỉ đổi `payment_status`. |
| GAP-22 | P2 | Ca quên chốt không được cảnh báo, Site Admin không chốt hộ được. | CA-06 | — |
| GAP-23 | P1 | Chưa có sao lưu database ra ngoài máy chủ. | TK-06 | `docker-compose.yml`, `docs/TRIEN-KHAI-DOKPLOY.md`. |
| GAP-24 | P2 | Bảng nhật ký `api_audit_logs` tăng mãi, có thể đầy ổ 3 GB. | TK-07 | Không có dọn định kỳ. |
| GAP-25 | P2 | Bộ kiểm thử `test:security:http` có 12 ca hỏng sẵn (Support/NOC, tìm giao dịch, phiên đăng nhập, thiết bị của đối tác, phạm vi bãi, dự án lắp đặt, cờ tính năng) và một ca dọn heartbeat chạy đua với lượt dọn lúc khởi động API. Đã sửa lỗi treo của bộ kiểm thử (chờ sự kiện `exit` sau `SIGKILL`) và lỗi 500 khi `runId` là số lẻ. | 01, 10 | So sánh 06/12/2026: cùng 12 ca hỏng trên nhánh gốc `a30e4e6` và trên nhánh module thẻ. |

## Thứ tự sửa đề xuất

| Đợt | Nội dung | Mã | Cần Deploy lại? |
|---|---|---|---|
| **1 (ngay)** ✅ xong trong PR 2 | Ở chế độ nhúng, lấy hàng chờ xe ra và kiểm tra "xe đã trong bãi" từ PostgreSQL; đóng lượt Local Core khi phiên Cloud kết thúc; xe vào bị Cloud từ chối thì báo lỗi và không để lượt ma. | GAP-01, 02, 07 | Có (không đổi schema). |
| 2 | Gộp PR 1; tắt đường cũ `POST /tickets/:id/exit`, `POST /tickets/entry`, `POST /parking-sessions` (hoặc chuyển về đường chính); thu phí vé tháng tạo giao dịch; tiền mặt của Site Admin vào ca. | GAP-03, 04, 05, 21, 15 | Có (PR 1 thêm bảng, tự áp). |
| 3 | Hiệu năng & an toàn dữ liệu cho máy nhỏ: phân trang + lọc trong SQL; bỏ đọc toàn bảng; sao lưu Postgres; dọn nhật ký. | GAP-06, 10, 11, 12, 23, 24 | Có; sao lưu cần thêm cấu hình trên Dokploy. |
| 4 | Quy tắc vận hành: bãi không hoạt động/đối tác tạm ngưng không nhận xe; quy trình trạng thái; bãi đầy; lệnh tiền mặt bỏ dở; rút gọn bước cho xe ra. | GAP-08, 13, 14, 09, 19, 20 | Có. |
| 5 | Mở rộng giá và ca (sau khi chủ dự án chốt nghiệp vụ). | GAP-16, 17, 18, 22 | Có. |

## Cần chủ dự án quyết định

1. **Kiểu giá bắt buộc** (GAP-18): bãi của bạn cần giá theo lượt? ngày/đêm? miễn phí bao nhiêu phút đầu? giá ngày lễ?
2. **Bãi đầy** (GAP-09): chặn hẳn hay chỉ cảnh báo nhân viên?
3. **Vé tháng chưa đóng phí kỳ này** (VT-05): vẫn cho ra miễn phí hay thu như khách vãng lai?
4. **Đối tác bị tạm ngưng** (GAP-13): xe đang trong bãi vẫn được ra bình thường — đúng ý bạn không?
