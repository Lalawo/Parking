# 04 · Biểu giá & ưu đãi

Code: `lib/pricing-calculator.ts`, `routes/pricing.ts`, `pages/lot/site-pricing.tsx`, `pages/super-admin/pricing*.tsx`.

## Cách tính phí lượt (hiện hành)

1. Chọn quy tắc: **riêng của bãi** trước **toàn mạng**; **đúng loại xe** trước "mọi loại"; quy tắc mặc định trước; theo giờ trước theo ngày.
2. Theo giờ: `số giờ (làm tròn lên, tối thiểu 1) × giá/giờ`, có trần mỗi 24 giờ (`max_daily_price`).
3. Theo ngày: `số ngày (làm tròn lên, tối thiểu 1) × giá/ngày`.
4. Không có quy tắc nào → giá dự phòng trong code (xe máy 5.000, ô tô 15.000, xe tải 25.000 đ/giờ).
5. Trừ ưu đãi (phần trăm, số tiền cố định, miễn phí) nếu mã hợp lệ.
6. Xe có **vé tháng hợp lệ** tại bãi → phí 0 (PR 1).

## Quy tắc

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| BG-01 | Phí tính theo biểu giá đã cấu hình, không cố định trong code. | ✅ |
| BG-02 | Mức phí **được chốt ở lần tạo thanh toán đầu tiên** của phiên; không đổi mã ưu đãi sau đó. | ✅ |
| BG-03 | Ảnh chụp giá (`pricing_snapshot`) lưu kèm lệnh thanh toán, đủ để giải thích số tiền: số tiền gốc, giảm giá, mã ưu đãi, **id/phiên bản quy tắc giá đã dùng**. | ⚠️ GAP-16: chưa lưu quy tắc giá nào đã được dùng; sửa biểu giá sau này thì không truy lại được. |
| BG-04 | Đổi biểu giá không ảnh hưởng phiên đã chốt phí; phiên chưa chốt dùng giá mới. | ✅ |
| BG-05 | Mã ưu đãi: phải được duyệt, còn hạn, đúng bãi/loại xe, còn lượt; lượt được giữ khi tạo thanh toán. | ✅ |
| BG-06 | Bãi chưa có biểu giá thì bảng Sẵn sàng vận hành báo thiếu; **không âm thầm dùng giá dự phòng** khi bãi đã đi vào hoạt động. | ⚠️ GAP-17: vẫn dùng giá dự phòng, nhân viên không biết. |
| BG-07 | Hỗ trợ các kiểu giá phổ biến ở Việt Nam: **theo lượt** (một mức/lượt), **ngày/đêm** (khung giờ), **miễn phí N phút đầu**, giá ngày lễ. | ❌ GAP-18: chỉ có theo giờ và theo ngày. Cần chủ dự án chốt danh sách kiểu giá bắt buộc. |
| BG-08 | Partner/Site Admin chỉ sửa biểu giá của bãi trong phạm vi; biểu giá toàn mạng chỉ Super Admin. | ✅ |
