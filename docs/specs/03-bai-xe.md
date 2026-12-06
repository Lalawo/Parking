# 03 · Bãi xe, làn & cấu hình

Code: `routes/parking-lots.ts`, `lib/lot-lanes.ts`, `lib/site-configuration-catalog.ts`, `pages/*/site-configuration.tsx`, `components/lot-readiness.tsx`.

## Luồng chính

1. **Đăng ký bãi**: Partner Admin (hoặc Super Admin) nhập tên, địa chỉ, tỉnh, sức chứa ô tô/xe máy, số làn vào/ra, phương thức thanh toán. Bãi ở trạng thái `pending`; hệ thống tạo sẵn cổng cho từng làn.
2. **Duyệt bãi**: Super Admin duyệt → `active`, cấp mã `LOT-000123`; hoặc từ chối kèm lý do (≥ 8 ký tự), đối tác thấy lý do.
3. **Cấu hình nhanh** (6 danh mục chọn từ danh sách): loại hình, mô hình gửi xe/số làn, sức chứa, giờ hoạt động, thanh toán, biểu giá.
4. **Sẵn sàng vận hành**: bảng kiểm tra đối tác đã kích hoạt, bãi đã duyệt, làn có cổng, có biểu giá, có quản lý bãi, có nhân viên làn.

## Trạng thái bãi

```
pending ──duyệt──▶ active ⇄ maintenance
   │                  └──▶ inactive ──▶ active
   └──từ chối──▶ rejected ──(đối tác sửa & gửi lại)──▶ pending
```

## Quy tắc

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| BX-01 | Partner Admin chỉ đăng ký bãi cho đối tác mình; không được chuyển bãi sang đối tác khác. | ✅ |
| BX-02 | Chỉ Super Admin đổi trạng thái bãi; duyệt cần đối tác `active`; từ chối cần lý do ≥ 8 ký tự. | ✅ |
| BX-03 | Chuyển trạng thái chỉ theo sơ đồ trên (ví dụ `rejected` không lên thẳng `active`). | ⚠️ GAP-14: API chấp nhận mọi cặp trạng thái. |
| BX-04 | Mỗi làn vào/ra có đúng một cổng; làn ra có barie (vận hành thủ công cho tới khi gắn thiết bị thật). Tăng số làn → tạo cổng; giảm → cổng chuyển bảo trì; không giảm được khi còn nhân viên đang được giao làn đó. | ✅ |
| BX-05 | Mã bãi `LOT-xxxxxx` được cấp khi duyệt lần đầu và không đổi. | ✅ |
| BX-06 | **Bãi không ở trạng thái `active` không nhận xe vào** (vẫn cho xe đang trong bãi ra). | ❌ GAP-08 |
| BX-07 | **Bãi đầy** (số xe đang gửi theo loại xe ≥ sức chứa loại đó) → cảnh báo cho nhân viên; cấu hình theo bãi: chặn hoặc chỉ cảnh báo. | ❌ GAP-09: sức chứa chỉ dùng để hiển thị. |
| BX-08 | Ngoài giờ hoạt động: màn hình xe vào cảnh báo rõ; cho phép nhân viên vẫn nhận xe kèm lý do (tránh kẹt xe ở cổng). | ⚠️ Chỉ hiển thị trạng thái mở/đóng, không yêu cầu lý do. Câu chữ đang dành cho tài xế ("xác nhận với nhân viên trước khi đến"). |
| BX-09 | Cấu hình nhanh chỉ nhận giá trị trong danh mục; lưu nguyên tử; chỉ gửi mục thay đổi. | ✅ |
| BX-10 | Xóa bãi chỉ qua xem trước + xác nhận dọn. | ✅ |
