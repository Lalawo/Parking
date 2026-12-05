# 09 · Dashboard & báo cáo

Code: `routes/dashboard.ts`, `routes/transactions.ts`, `routes/tickets.ts`, `pages/reports.tsx`, các trang dashboard theo portal.

## Quy tắc

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| BC-01 | Số liệu tổng (xe đang gửi, lượt trong kỳ, doanh thu) tính bằng truy vấn tổng hợp ở máy chủ (`count`, `sum`), không cộng dồn trên trình duyệt. | ✅ Dashboard Super Admin; ⚠️ GAP-12: Dashboard đối tác đọc toàn bộ phiên của các bãi vào bộ nhớ (`dashboard.ts` ~dòng 271). |
| BC-02 | Danh sách (phiên xe, giao dịch, vé) phân trang ở máy chủ, lọc theo phạm vi trong SQL, có tổng số. | ❌ GAP-06 |
| BC-03 | Không API nào đọc toàn bộ bảng nghiệp vụ vào bộ nhớ (CHUNG-10). | ❌ GAP-10: `GET /transactions` đọc **toàn bộ** `parking_sessions` chỉ để lấy biển số; `GET /tickets` và `GET /tickets/stats` đọc **toàn bộ** `tickets`. Với heap 384 MB, các trang này sẽ chậm rồi làm sập API khi dữ liệu lớn dần. |
| BC-04 | Doanh thu gồm cả phí lượt và phí vé tháng. | ❌ GAP-21 |
| BC-05 | Xuất CSV theo đúng bộ lọc và phạm vi; có nhật ký xuất. | ⚠️ Có ở một số màn hình; chưa thống nhất. |
| BC-06 | Ngoài portal Local Operator, dữ liệu chỉ làm mới khi bấm **Làm mới** (CHUNG-07). | ✅ `query-client.ts` + `lib/auto-refresh.ts` tắt mọi polling ngoài `/staff/*`. Lưu ý: Site Admin mở màn hình **Xe ra** (`/lot/exit`) sẽ không tự thấy xe mới — cần bấm Làm mới (đúng yêu cầu, nhưng nên ghi rõ trên màn hình). Riêng trạng thái QR đang chờ vẫn tự kiểm tra 4 giây/lần (cần thiết cho thanh toán). |
