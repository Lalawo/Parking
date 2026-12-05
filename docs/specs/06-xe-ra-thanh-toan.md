# 06 · Xe ra & thanh toán

Code: `pages/lot/exit.tsx` (dùng chung cho `/staff/exit`), `routes/parking-sessions.ts` (`quote`, `exit`, `cash-payment/confirm`, `exit-authorization/*`), `routes/payment-orders.ts`, `routes/transactions.ts` (webhook MoMo), `routes/local-core.ts` (`GET /local-core/sessions`).

## Luồng chính

1. **Hàng chờ xe ra**: nhân viên chọn làn ra; danh sách xe đang trong bãi lấy từ `GET /local-core/sessions` (mọi xe đang gửi của bãi, ẩn xe có phiên Cloud đã kết thúc).
2. **Báo giá** `POST /parking-sessions/:id/quote` (có thể kèm mã ưu đãi). Xe có vé tháng hợp lệ → 0 đ.
3. **Tạo thanh toán** `POST /parking-sessions/:id/exit` (`Idempotency-Key`, phương thức `cash`/`qr`): chốt phí, tạo lệnh thanh toán + giao dịch `pending` (0 đ → `succeeded` ngay).
4. **Thu tiền**
   - Tiền mặt: `POST /:id/cash-payment/confirm` — nhân viên **phải đang mở ca**; ghi lý do/biên nhận; giao dịch → `succeeded`.
   - QR MoMo: tạo QR; tài xế trả; **chỉ webhook đã xác minh chữ ký** chuyển giao dịch → `succeeded`; giao diện tự kiểm tra trạng thái mỗi 4 giây.
5. **Quyền ra** `POST /:id/exit-authorization` (cổng + làn ra): đã trả đủ và hệ thống xác minh → **tự duyệt**; chưa trả đủ/ngoại lệ → chờ Site Admin duyệt (người duyệt ≠ người yêu cầu; ngoại lệ thanh toán cần lý do ≥ 16 ký tự).
6. **Barie mở** → **Xe đã qua**: phiên Cloud `completed`.

## Trạng thái

- Phiên: `active` → `completed`.
- Lệnh thanh toán: `pending` → `succeeded` | `failed` | `expired` | `cancelled` | `refunded`.
- Quyền ra: `pending_manual_review` → `manual_approved` → `barrier_open_confirmed` → `completed`; nhánh lỗi `device_error` → (Site Admin kiểm tra) → `pending_manual_review`.

## Quy tắc

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| XR-01 | Hàng chờ xe ra hiển thị **mọi xe đang có phiên `active` trên Cloud** của bãi, kể cả xe vào trước lần Deploy gần nhất. | ✅ Đã sửa GAP-02: ở chế độ nhúng, hàng chờ đọc phiên `active` từ PostgreSQL (tối đa 1.000 xe/bãi), không phụ thuộc file SQLite trong container. Xe tạo bằng đường cũ cũng hiện ra. |
| XR-02 | Xe ra xong (phiên `completed`) phải được **đóng lượt ở mọi nơi** (Cloud và Local Core). | ✅ Đã sửa: lượt Local Core được đóng khi phiên Cloud đã kết thúc (lúc tải hàng chờ, và trước khi xe đó vào lại). |
| XR-03 | Phí được chốt ở lần tạo thanh toán đầu; bấm lặp (`Idempotency-Key`) không tạo thanh toán thứ hai. | ✅ |
| XR-04 | Phương thức thanh toán phải được bật cho bãi (`cash`, `qr`, `cash_qr`). | ✅ |
| XR-05 | Tiền mặt chỉ được xác nhận bởi nhân viên **đang mở ca** tại bãi, hoặc Site Admin/Super Admin; số tiền khớp phí phiên; mọi lần từ chối được ghi nhật ký. | ✅ Lưu ý GAP-15: tiền mặt do Site Admin xác nhận **không gắn vào ca nào**, nên không vào đối soát ca. |
| XR-06 | QR chỉ thành công qua webhook đã xác minh; không có API nào khác đánh dấu đã trả. | ❌ **GAP-04 (P1)**: `POST /tickets/:id/exit` (đường cũ) đánh dấu vé **"paid"** với giá cố định trong code (5.000/10.000 đ/giờ), **không cần thu tiền thật**, và nhân viên gọi được. |
| XR-07 | Lệnh QR hết hạn (15 phút) hoặc thất bại → nhân viên tạo lại được thanh toán mới. | ✅ (chỉ chặn khi có lệnh `pending`/`succeeded`/`refunded`). Lưu ý: lệnh **tiền mặt** `pending` không có hạn → nếu nhân viên bỏ dở thì phiên bị kẹt cho tới khi có người xác nhận (GAP-19). |
| XR-08 | Đã trả đủ → quyền ra tự duyệt (tắt bằng `EXIT_AUTO_APPROVE_PAID=false`). Chưa trả → cần người khác duyệt kèm lý do. | ✅ |
| XR-09 | Luồng vui (đã trả đủ, barie hoạt động) **không quá 3 thao tác** của nhân viên sau khi chọn xe: thu tiền → mở barie → xe đã qua. | ⚠️ GAP-20: hiện cần báo giá, tạo thanh toán, xác nhận tiền mặt, yêu cầu quyền ra, xác nhận barie mở, xác nhận xe đã qua — mỗi bước lại hỏi lý do (có sẵn nội dung mặc định). Cần gộp bước khi tiền đã đủ. |
| XR-10 | Xe vé tháng hợp lệ ra với phí 0, ghi nguồn `monthly_pass`; vé chưa đóng phí tháng → cảnh báo. | ⚠️ PR 1 (chưa gộp). |
| XR-11 | Hoàn tiền, xử lý mất vé/hỏng vé có quy trình duyệt và nhật ký. | ⚠️ Có màn hình mất/hỏng vé và yêu cầu điều chỉnh giao dịch; hoàn tiền qua MoMo chưa nối thật. |

## Tiêu chí chấp nhận

1. Xe vào lúc 08:00, Deploy lại lúc 09:00, nhân viên mở màn hình xe ra lúc 10:00 → **xe vẫn có trong hàng chờ** ✅.
2. Thu tiền mặt khi chưa mở ca → bị từ chối "Mở ca của bạn trước khi xác nhận tiền mặt".
3. Gọi `POST /tickets/:id/exit` bằng tài khoản nhân viên → phải bị từ chối — hiện **chưa đạt** (GAP-04).
