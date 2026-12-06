# 02 · Đối tác

Code: `routes/partners.ts`, `pages/super-admin/partner-onboarding-wizard.tsx`, `pages/super-admin/partners*.tsx`.

## Luồng chính: tạo đối tác (Super Admin)

1. Super Admin mở **Đối tác → Thêm đối tác** (wizard 5 bước: hồ sơ pháp lý → liên hệ → tài khoản quản trị → hợp đồng → xác nhận).
2. Hệ thống kiểm tra trùng mã số thuế, mã đối tác, email đăng nhập, mã hợp đồng.
3. Lưu tất cả trong **một giao dịch** (`POST /api/partners/onboard`).
4. Đối tác ở trạng thái `pending` hoặc `active` (nếu chọn kích hoạt ngay).

## Trạng thái

```
pending ──kích hoạt──▶ active ──tạm ngưng──▶ suspended ──kích hoạt lại──▶ active
   └──từ chối──▶ rejected
```

## Quy tắc

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| DT-01 | Chỉ Super Admin tạo đối tác và đổi trạng thái đối tác. | ✅ |
| DT-02 | Mã số thuế 10 hoặc 13 số, không trùng; email tài khoản quản trị không trùng. | ✅ |
| DT-03 | Tạo đối tác + liên hệ + tài khoản + hợp đồng là nguyên tử (lỗi bước nào thì không lưu gì). | ✅ |
| DT-04 | Chuyển trạng thái chỉ theo sơ đồ trên; từ chối/tạm ngưng phải có lý do ≥ 8 ký tự; lưu lịch sử. | ⚠️ GAP-14: có lưu lịch sử, nhưng API cho phép chuyển tự do giữa mọi trạng thái và không bắt buộc lý do. |
| DT-05 | Không xóa cứng đối tác đang có dữ liệu; chỉ "dọn" sau khi xem trước (`cleanup-preview` → `cleanup`). | ✅ |
| DT-06 | Đối tác `suspended`: các bãi của đối tác **ngừng nhận xe vào**; xe đang trong bãi vẫn được thu tiền và cho ra; tài khoản Partner Admin chỉ được xem. | ❌ GAP-13: tạm ngưng đối tác hiện không ảnh hưởng gì tới bãi và tài khoản. |
| DT-07 | Bãi chỉ được duyệt (`active`) khi đối tác đã `active`. | ✅ (`PARTNER_NOT_ACTIVE`) |

## Tiêu chí chấp nhận

- Wizard với mã số thuế trùng → báo lỗi đúng ở bước 1, không tạo bản ghi nào.
- Tạm ngưng đối tác X → nhân viên bãi của X ghi xe vào bị từ chối với thông báo "Đối tác đang tạm ngưng" — **chưa đạt** (GAP-13).
