# 07 · Ca thu ngân

Code: `routes/cashier-shifts.ts`, `pages/staff/cashier-shifts.tsx`, `pages/lot/cashier-shift-summary.tsx`.

## Luồng chính

1. Đầu ca, nhân viên **mở ca** với số tiền đầu ca (VND nguyên, ≥ 0).
2. Trong ca, mỗi lần xác nhận tiền mặt được gắn vào ca (`transactions.operator_shift_id`).
3. Cuối ca, nhân viên đếm tiền và **chốt ca**: hệ thống tính `tiền dự kiến = đầu ca + tiền mặt đã xác nhận trong ca`; chênh lệch ≠ 0 bắt buộc ghi chú ≥ 8 ký tự.
4. Site Admin xem tổng hợp ca, xuất CSV; QR được tổng hợp theo bãi (không theo ca).

## Quy tắc

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| CA-01 | Mỗi nhân viên tối đa một ca đang mở. | ✅ |
| CA-02 | Không mở ca → không xác nhận được tiền mặt. | ✅ |
| CA-03 | Chốt ca tính đúng tiền dự kiến, bắt buộc giải trình chênh lệch, ghi nhật ký. | ✅ |
| CA-04 | **Mọi khoản tiền mặt thu tại bãi đều thuộc một ca** (kể cả Site Admin thu hộ) để tổng tiền mặt của bãi = tổng các ca. | ❌ GAP-15: Site Admin/Super Admin xác nhận tiền mặt không cần ca → khoản đó nằm ngoài mọi ca. |
| CA-05 | Phí vé tháng thu bằng tiền mặt tại bãi cũng vào ca. | ❌ GAP-21 (xem [08](08-the-ve-thang.md)). |
| CA-06 | Ca quên chốt quá 24 giờ → cảnh báo Site Admin; Site Admin có thể chốt hộ kèm lý do. | ❌ GAP-22 |
| CA-07 | Ca đã chốt không sửa được; điều chỉnh qua yêu cầu điều chỉnh có duyệt. | ✅ |
