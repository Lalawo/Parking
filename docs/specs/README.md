# Đặc tả ParkOS (Spec-Driven Development)

Thư mục này là **nguồn sự thật** về việc hệ thống phải làm gì. Code phải bám theo spec; khi nghiệp vụ đổi thì sửa spec trước, rồi mới sửa code.

## Quy trình làm việc

1. **Viết hoặc sửa spec** cho phân hệ liên quan (mục "Quy tắc" và "Tiêu chí chấp nhận").
2. **Đối chiếu** code hiện tại với spec, ghi sai lệch vào [`SAI-LECH.md`](SAI-LECH.md) với mã lỗi `GAP-xx`.
3. **Sửa code** theo spec. Mỗi PR ghi rõ mã quy tắc (ví dụ `XR-04`) và mã sai lệch (`GAP-02`) mà nó xử lý.
4. **Kiểm thử** theo tiêu chí chấp nhận của spec (ưu tiên test tự động; nếu thử tay thì ghi lại kết quả trong PR).
5. **Cập nhật trạng thái** trong spec (✅ / ⚠️ / ❌) và đóng `GAP-xx` tương ứng.

## Ký hiệu

| Ký hiệu | Nghĩa |
|---|---|
| `XV-01`, `XR-03`… | Mã quy tắc nghiệp vụ. Không đổi số khi đã dùng; quy tắc bỏ đi thì ghi "(bãi bỏ)". |
| ✅ | Code đã đúng spec (đã đối chiếu). |
| ⚠️ | Có nhưng chưa đủ hoặc chưa kiểm chứng. |
| ❌ | Chưa có hoặc sai so với spec. |
| **P0 / P1 / P2** | Mức ưu tiên sửa: P0 chặn vận hành hoặc mất tiền/dữ liệu; P1 sai nghiệp vụ, bảo mật hoặc hiệu năng; P2 thiếu tính năng, trải nghiệm. |

## Mục lục

| # | Tài liệu | Phạm vi |
|---|---|---|
| 00 | [Tổng quan & nguyên tắc chung](00-tong-quan.md) | Vai trò, portal, thuật ngữ, nguyên tắc áp dụng cho mọi phân hệ |
| 01 | [Phân quyền & phạm vi dữ liệu](01-phan-quyen.md) | Đăng nhập, vai trò, phạm vi đối tác/bãi/làn |
| 02 | [Đối tác](02-doi-tac.md) | Tạo, kích hoạt, tạm ngưng đối tác |
| 03 | [Bãi xe, làn & cấu hình](03-bai-xe.md) | Đăng ký, duyệt, cấu hình bãi, làn/cổng, sẵn sàng vận hành |
| 04 | [Biểu giá & ưu đãi](04-bang-gia.md) | Cách tính phí, mã ưu đãi |
| 05 | [Xe vào](05-xe-vao.md) | Ghi nhận xe vào tại làn |
| 06 | [Xe ra & thanh toán](06-xe-ra-thanh-toan.md) | Báo giá, thu tiền, QR, quyền ra, barie |
| 07 | [Ca thu ngân](07-ca-thu-ngan.md) | Mở/chốt ca, đối chiếu tiền mặt |
| 08 | [Thẻ & vé tháng](08-the-ve-thang.md) | Kho thẻ, đăng ký, phát hành, gia hạn, kiểm tra ở cổng |
| 09 | [Dashboard & báo cáo](09-bao-cao.md) | Số liệu, danh sách, xuất dữ liệu |
| 10 | [Triển khai & vận hành hệ thống](10-trien-khai.md) | Dokploy, tài nguyên nhỏ, Local Core nhúng, sao lưu |
| 11 | [Thẻ & quyền ra vào (Card & Access Management)](11-the-va-quyen-ra-vao/README.md) | Thẻ vật lý, kho nhiều cấp, phân bổ, cấp và gán thẻ, quyền gửi xe, xác thực tại cổng, đồng bộ offline; kèm ERD, từ điển dữ liệu, API, phân quyền, trạng thái, màn hình, quy trình, chuyển dữ liệu |
| — | [**Danh sách sai lệch & thứ tự sửa**](SAI-LECH.md) | Kết quả đối chiếu code với spec |

Tài liệu cũ trong `docs/` (ARCHITECTURE, RBAC-MATRIX, HOAN-THIEN…) vẫn giữ để tham khảo lịch sử; khi mâu thuẫn, **spec trong thư mục này được ưu tiên**.
