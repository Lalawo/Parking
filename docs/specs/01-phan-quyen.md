# 01 · Phân quyền & phạm vi dữ liệu

Code chính: `artifacts/api-server/src/lib/auth-middleware.ts`, `lib/role-policy.ts`, `routes/auth.ts`.

## Quy tắc

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| PQ-01 | Mọi API (trừ đăng nhập, health, trang thanh toán công khai của tài xế, webhook, đồng bộ Local Core có token riêng) yêu cầu phiên đăng nhập còn hạn; tài khoản không `active` bị từ chối. | ✅ `requireAuth` |
| PQ-02 | Quyền theo vai trò × tài nguyên × hành động được khai báo ở một chỗ (`role-policy.ts`). | ✅ |
| PQ-03 | `partner_admin` chỉ thấy/sửa dữ liệu thuộc đối tác của mình; `partnerId` gửi lên khác đối tác của mình → 403. | ✅ (kiểm tra theo body/query và theo id ở đường dẫn) |
| PQ-04 | `lot_admin`, `staff` chỉ làm việc trong bãi được gán; `lotId` khác → 403. | ✅ |
| PQ-05 | `staff` chỉ ghi xe vào/ra ở **làn được gán** và đúng chiều (làn vào cho xe vào, làn ra cho xe ra). | ✅ |
| PQ-06 | `technical_admin` chỉ thấy bãi/thiết bị thuộc Local Installation được gán; không gán → 403. | ✅ |
| PQ-07 | Danh sách lọc theo phạm vi **trong câu truy vấn SQL**, có phân trang ở máy chủ (CHUNG-02). | ❌ GAP-06: nhiều danh sách lấy N dòng mới nhất của toàn mạng rồi mới lọc (`parking-sessions` 100 dòng, `transactions` 200 dòng) → đối tác/bãi thấy thiếu dữ liệu. Còn có bộ lọc dự phòng ở `res.json` loại dòng ngoài phạm vi. |
| PQ-08 | Phạm vi được tính một lần cho mỗi request mà không đọc toàn bộ bảng bãi. | ⚠️ GAP-11: `resolveAccountAssignments` đọc **toàn bộ** `parking_lots` ở **mỗi** request. Ổn với vài chục bãi, chậm dần khi mạng lưới lớn. |
| PQ-09 | Đổi phân công làn/bãi có hiệu lực ngay ở request tiếp theo. | ✅ (phạm vi tính lại mỗi request). Lưu ý: giao diện giữ danh sách làn từ lúc đăng nhập nên cần đăng nhập lại để thấy menu mới. |
| PQ-10 | Tài khoản thuộc đối tác bị **tạm ngưng** không được thao tác nghiệp vụ (xe vào, thu tiền) tại các bãi của đối tác đó. | ❌ GAP-13 (xem [02](02-doi-tac.md) DT-06). |
| PQ-11 | Mọi thao tác ghi và mọi lần bị từ chối được ghi nhật ký `api_audit_logs` (không ghi mật khẩu/token). | ✅ `auditSensitiveApi` |
| PQ-12 | Super Admin đầu tiên được tạo từ biến môi trường `ADMIN_EMAIL`/`ADMIN_PASSWORD` khi khởi động; không có tài khoản demo trong production. | ✅ (commit 8be657f); đăng nhập thử chỉ bật ở development. |

## Tiêu chí chấp nhận

- Partner A gọi `GET /api/parking-sessions?lotId=<bãi của B>` → 403.
- Nhân viên được gán làn `5:entry:1` gọi xe vào với `laneKey=5:exit:1` → 403.
- Đối tác có 150 phiên xe trong khi toàn mạng có 10.000 phiên: trang danh sách xe của đối tác hiển thị đủ 150 (phân trang) — **hiện chưa đạt** (GAP-06).
