# 05 · Xe vào

Code: `pages/lot/entry.tsx` (dùng chung cho `/staff/entry`), `routes/local-core.ts` (`POST /local-core/events/entry`, `ingestLocalEvent`), `local-core/store.ts`, `lib/entry-guards.ts`.

## Luồng chính (đường chính thức)

1. Nhân viên chọn làn vào được gán, nhập/quét biển số, chọn loại xe.
2. Giao diện gửi `POST /api/local-core/events/entry` với `eventId` (UUID, chống bấm lặp), `lotId`, `laneKey`, biển số, loại xe.
3. Máy chủ kiểm tra (theo thứ tự): quyền làn → dữ liệu hợp lệ → bãi được phép nhận xe → danh sách cảnh báo → xe chưa có lượt đang mở → (bãi đầy) → ghi sự kiện.
4. Ở chế độ nhúng (không cấu hình `PARKOS_CLOUD_BASE_URL`), phiên gửi xe trên Cloud (`parking_sessions`) được tạo **ngay trong cùng request**.
5. Giao diện hiển thị "Cloud đã xác nhận" và mã lượt.

## Quy tắc

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| XV-01 | Chỉ nhân viên/Site Admin của bãi, trên **làn vào được gán**, mới ghi xe vào. | ✅ |
| XV-02 | `eventId` bấm lặp với cùng dữ liệu trả lại kết quả cũ; cùng `eventId` khác dữ liệu → 409. | ✅ |
| XV-03 | Xe nằm trong danh sách cảnh báo (toàn mạng hoặc của bãi) bị từ chối, nêu lý do. | ✅ |
| XV-04 | Một biển số chỉ có **một lượt đang mở** tại một bãi. **Khi lượt trước đã kết thúc (xe đã ra), xe phải vào lại được bình thường.** | ❌ **GAP-01 (P0)**: bộ nhớ Local Core (SQLite) không bao giờ đóng lượt khi xe ra (`recordExit` luôn báo lỗi, giao diện xe ra không gọi nó). Lượt cũ vẫn "đang mở" nên **xe đã ra không vào lại được bãi đó** ("Xe này đã có phiên gửi đang mở tại bãi") cho tới khi máy chủ Deploy lại. Đã tái hiện bằng `createLocalCoreStore` (xem SAI-LECH). |
| XV-05 | Nếu Cloud từ chối tạo phiên (ví dụ đã có phiên mở trên Cloud), request xe vào phải **báo lỗi** và không để lại lượt "ma" ở Local Core. | ⚠️ GAP-07: trả 201 với `syncState = conflict`; lượt vẫn nằm ở Local Core và hiện ở hàng chờ xe ra nhưng không báo giá được. |
| XV-06 | Bãi không `active` hoặc đối tác bị tạm ngưng → không nhận xe vào. | ❌ GAP-08, GAP-13 |
| XV-07 | Bãi đầy theo loại xe → cảnh báo/chặn theo cấu hình. | ❌ GAP-09 |
| XV-08 | **Chỉ một đường ghi xe vào** (CHUNG-04). | ❌ GAP-05: còn 2 đường cũ tạo lượt song song, không qua Local Core: `POST /parking-sessions` và `POST /tickets/entry` (nhân viên vẫn gọi được). Lượt tạo bằng đường cũ **không hiện ở hàng chờ xe ra**. |
| XV-09 | Xe có vé tháng hợp lệ được nhận diện ngay ở cổng vào (hiện thông tin vé, hạn còn lại). | ⚠️ Có trong PR 1 (chưa gộp). |
| XV-10 | Ảnh/biển số từ camera ANPR được gắn vào lượt khi có camera thật. | ⚠️ Chưa có thiết bị thật; màn hình có chế độ nhập tay/mô phỏng. |

## Tiêu chí chấp nhận

1. Xe `51A12345` vào → ra (đã thanh toán, xe đã qua) → vào lại cùng bãi ngay sau đó: **thành công** — hiện **chưa đạt** (GAP-01).
2. Bấm "Ghi nhận" hai lần liên tiếp (cùng `eventId`) → chỉ một lượt.
3. Xe trong danh sách cảnh báo → từ chối với lý do.
4. Bãi đang `maintenance` → từ chối "Bãi đang tạm ngưng nhận xe" — **chưa đạt** (GAP-08).
