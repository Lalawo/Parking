# Nhánh `deploy-prebuilt` (tự sinh, không sửa tay)

Nhánh này do GitHub Actions (`.github/workflows/prebuilt-deploy.yml`) build và đẩy lên mỗi khi
nhánh code chính có commit mới. Nó chứa sẵn API, portal và công cụ áp schema đã build, cùng
`Dockerfile` chỉ chép file, nên máy build của hosting không cần tải thư viện từ internet.

- Commit nguồn: xem file `SOURCE_COMMIT`.
- Cấu hình hosting: Git Source → branch `deploy-prebuilt`, build bằng Dockerfile ở thư mục gốc.
- Biến môi trường giữ nguyên như trước (`DATABASE_URL`, `SESSION_SECRET`…).

## Dữ liệu demo (tùy chọn)

- Thêm biến môi trường `DEMO_DATA=1` rồi Deploy: lúc khởi động hệ thống thêm 2 đối tác, 4 bãi, thiết bị, 8 vé tháng,
  khoảng 2.500 lượt xe và giao dịch của 30 ngày gần nhất. Mọi bản ghi đều mang nhãn `[DEMO]` / `DEMO-`, dữ liệu thật
  không bị sửa. Deploy lại khi biến vẫn bật thì không thêm lần nữa.
- Muốn xóa: đổi thành `DEMO_DATA=remove` rồi Deploy, sau đó xóa biến. Nếu đã có bản ghi thật gắn vào bãi demo
  (ca thu ngân, hoàn phí, thẻ…) thì hệ thống không xóa gì và ghi lý do vào log.
- Thiết bị demo (menu 10 · ANPR & Device) là mẫu khai báo thiết bị cho đồng nhất, mỗi bãi 4 làn × 4 thiết bị,
  camera, gateway, Local Core, kho dự phòng, bảo hành. Đã bật `DEMO_DATA=1` từ bản trước thì Deploy bản mới là đủ.
  Quy tắc đặt tên:
  - Mã thiết bị `{BÃI}-{LÀN}-{LOẠI}`: `DM1-IN01-CAM`, `DM1-OUT02-BAR` (LOẠI: CAM, BAR, LOOP, TKT, QR).
  - Tên `{Loại} · {Làn}`: `Camera ANPR · Làn vào 01`. Serial `{HÃNG}-{MODEL}-{yyMM}{nnn}`: `HIK-TCM403-2611001`.
  - IP `10.{số bãi}.{mạng làn}.{vị trí}`: mạng làn 1–2 làn vào, 11–12 làn ra, 0 thiết bị chung;
    vị trí 11 camera, 21 barie/bộ điều khiển, 31 máy phát vé/đầu đọc, 41 cảm biến, .2 gateway.
  - Gateway `{BÃI}-GW-01`, Local Core `{BÃI}-EDGE-01`, hãng `BR-{TÊN HÃNG}`.
  Gateway và Local Core demo chuyển sang "chậm"/"mất kết nối" sau vài phút vì không có máy thật gửi heartbeat.

## Sau khi cài lần đầu (Super Admin làm một lần)

1. Đăng nhập bằng `ADMIN_EMAIL` / `ADMIN_PASSWORD`, rồi xóa `ADMIN_PASSWORD` khỏi Environment.
2. **Bật module Thẻ & Vé tháng** cho các portal: 13 · System Administration → Role Management
   (`/super-admin/roles`) → mục *Card & Pass* → bật Đối tác, Quản lý bãi, Nhân viên. Khi chưa bật,
   quản lý bãi không tạo được vé tháng, không cấp được thẻ (báo "module is disabled").
   Quẹt thẻ ở cổng vẫn chạy kể cả khi tắt.
3. Tạo Đối tác → kích hoạt đối tác → tạo Site (chọn loại bãi) → tạo bãi từ Parking Model →
   duyệt bãi (Site Approval) để bãi chuyển sang đang vận hành.
4. Tạo tài khoản Quản lý bãi và Nhân viên làn (chọn tỉnh/thành và làn được giao).
5. Quản lý bãi vào *Gắn camera & barie vào làn*: gắn camera, chép "Link để camera gửi biển số"
   vào camera, chọn barie; chỉnh ngưỡng ANPR nếu cần.
   Muốn barie tự mở: ở khung *Tự mở barie* tải chương trình mở barie, chạy trên máy tính tại chốt (cần Node.js 20+),
   rồi bấm *Thử mở barie* ở từng làn.
6. Super Admin nhập lô thẻ vào kho tổng và phân bổ về kho bãi (Card Inventory / Distribution)
   trước khi cấp thẻ hoặc ghi số thẻ vào vé tháng.

Camera phải ra được Internet và gửi được tới địa chỉ HTTPS của hosting. Camera chỉ gửi được HTTP
hoặc chỉ nằm trong mạng nội bộ thì dùng ANPR Connector tại bãi (`artifacts/api-server/local-anpr-connector`).
