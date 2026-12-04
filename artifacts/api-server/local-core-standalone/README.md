# ParkOS Local Core (Windows 10/11)

Bản runtime độc lập cho PC bãi xe: web console chạy tại máy, SQLite cục bộ, ghi nhận xe vào, phiên đang mở, xác nhận tiền/QR có lưu vết, nhật ký outbox và đồng bộ lượt vào lên Cloud với retry/ACK/xung đột. Trình cài tạo shortcut, khởi chạy tác vụ và chờ health check; lần mở đầu có biểu mẫu cấu hình bãi, MODE, biểu phí và Cloud. Hệ thống vẫn ghi nhận nội bộ khi Cloud mất kết nối. Nhận sự kiện camera và duyệt biển số nằm trong phần mềm riêng ParkOS ANPR Connector; Local Core chỉ tiếp nhận phiên xe sau khi nhân viên duyệt.

## Yêu cầu

- Windows 10 64-bit trở lên.
- Cấu hình mục tiêu cho một trạm: Intel Core i5 trở lên hoặc tương đương; 8 GB RAM là mức lập kế hoạch ban đầu. Installer cảnh báo nếu cấu hình thấp hơn, nhưng mức tối thiểu này chưa được nghiệm thu trên máy Windows thật.
- Bản chạy từ mã nguồn cần Node.js 24 LTS. Bản executable Windows không yêu cầu cài Node.js.
- Cần giữ SQLite data directory `%ProgramData%\ParkOS\LocalCore` giữa các lần cập nhật.

## Cài/chạy thử

1. Tạo bản Windows bằng `pnpm --filter @workspace/api-server run package:win:local-core`; gói chạy hoàn chỉnh nằm tại `generated-artifacts/parking-software/win-x64/LocalCore/`.
2. Mở PowerShell bằng quyền Administrator trong thư mục gói và chạy `.\scripts\install-windows.ps1`. Executable đóng gói không cần cài Node.js.
3. Trình cài kiểm tra health và tạo shortcut Start Menu/Desktop; mở ParkOS Local Core để cấu hình mã bãi, tên bãi, MODE, biểu phí. Cấu hình được lưu tại `%ProgramData%\ParkOS\LocalCore\config.json`.
4. Nếu kết nối Cloud, điền đủ Cloud URL, Cloud Lot ID và Installation ID. Sau đó cấp token riêng cho installation trong Super Admin và chạy `.\scripts\set-sync-credential.ps1` từ đúng thư mục cài để lưu bằng DPAPI. Không nhập token vào biểu mẫu cấu hình.
5. Gỡ chương trình bằng `.\scripts\uninstall-windows.ps1`; chương trình, tác vụ và shortcut được gỡ, dữ liệu nghiệp vụ tại ProgramData được giữ lại.

Installer hiện đăng ký Scheduled Task chạy sau khi người vận hành đăng nhập; đây chưa phải Windows Service native. Có thể chạy thủ công bằng `.\scripts\start-local-core.ps1` để chẩn đoán.

Mặc định chỉ bind `127.0.0.1`. Nếu bật truy cập LAN, API yêu cầu `LOCAL_CORE_API_TOKEN` trong môi trường của tiến trình và header `x-local-core-token`; không đưa token vào `config.json`. Chỉ mở firewall cho mạng nội bộ đáng tin cậy và không expose cổng ra Internet. Các cấu hình cũ có trường `apiToken` sẽ được xóa khỏi `config.json` khi khởi động; nếu dùng LAN, cấu hình biến môi trường trước khi đổi `bindHost`.

## Trạng thái khả năng

- Xe vào thủ công, chống trùng biển số đang gửi, idempotency key.
- ANPR được xử lý bởi ParkOS ANPR Connector riêng. Connector nhận sự kiện camera thật, giữ ở trạng thái cần nhân viên duyệt và chỉ tạo phiên Local Core sau khi chấp nhận. Connector hiện không bao gồm nhận dạng ảnh/RTSP hay mô hình AI.
- Xe ra chỉ sau khi xác nhận thanh toán; cash có nhân viên + số tiền; QR/thẻ cần reference và checkbox xác nhận cổng.
- Tính phí demo theo giờ và mức giá trong cấu hình; cần cấu hình biểu phí đúng nghiệp vụ trước khi dùng thật.
- SQLite WAL/FULL synchronous, event log và outbox bền vững.
- Đồng bộ lượt vào theo batch Cloud hiện có; ACK accepted/duplicate đóng hàng đợi, xung đột giữ riêng để xử lý, lỗi mạng retry exponential backoff tối đa 15 phút. Heartbeat và diagnostics được gửi khi khởi động và mỗi phút.
- Để bật đồng bộ, cấu hình `cloudUrl` (HTTPS), `cloudLotId` (ID số của bãi) và `cloudInstallationId` (ID Local Installation trong Super Admin). Chúng là hai ID khác nhau. Worker gửi sự kiện, heartbeat và diagnostics với cùng credential riêng cho installation.
- Khi nâng cấp từ cấu hình cũ, giữ `cloudLotId` là ID bãi xe và bổ sung `cloudInstallationId` bằng ID trạm trong Super Admin; thiếu một trong hai ID sẽ dừng cả batch, heartbeat và diagnostics thay vì gửi sai phạm vi.
- Trên PC trạm, mở PowerShell bằng chính tài khoản Windows chạy tác vụ ParkOS Local Core, chạy `.\scripts\set-sync-credential.ps1` từ thư mục cài đặt, nhập lại `cloudInstallationId` để xác nhận đúng trạm rồi dán token tại lời nhắc ẩn. Script mã hóa bằng Windows DPAPI (CurrentUser), giới hạn ACL cho tài khoản đó và SYSTEM, lưu vào `%ProgramData%\ParkOS\LocalCore\credentials\installation-token.dpapi`; token không được ghi vào `config.json`, biến môi trường Windows lưu lâu dài, dòng lệnh hay log.
- Khởi động lại tác vụ bằng `Stop-ScheduledTask -TaskName "ParkOS Local Core" -ErrorAction SilentlyContinue; Start-ScheduledTask -TaskName "ParkOS Local Core"`. Launcher giải mã DPAPI chỉ trong bộ nhớ của cùng tài khoản rồi truyền token cho tiến trình Local Core; trạng thái đồng bộ hiển thị tại dashboard `/api/sync/status`.
- Nếu token bị mất sau khi cấp, PC đang ngoại tuyến, hoặc đồng bộ báo credential không hợp lệ: hàng đợi cục bộ vẫn được giữ. Khi PC truy cập được, Super Admin cấp/xoay token mới cho đúng installation, nhập lại bằng script và khởi động lại tác vụ. Mỗi lần cấp/xoay sẽ thu hồi token trước đó; không thể xem lại token cũ.
- Cloud API hiện từ chối sự kiện xe ra vì Local Core không chứng minh được thanh toán đã xác minh; lượt ra vì vậy được đánh dấu `local_only`, không bị báo đã sync. Muốn đồng bộ lượt ra cần hợp đồng API riêng gắn với trạng thái thanh toán đáng tin cậy.
- Không điều khiển barrier; không tuyên bố thiết bị online; không nhận dạng ANPR nếu chưa có engine/adapter.
- Trình thiết lập chỉ cấu hình Site ID, mô hình, đơn giá và Cloud connection metadata; không cấu hình driver thiết bị hoặc tự điều khiển barrier.
- Bản executable chưa được ký số và không phải installer/MSI. Scheduled Task source installer chạy sau khi người vận hành đăng nhập Windows, không phải Windows Service native. Sao lưu/tự động cập nhật vẫn cần hoàn thiện trước triển khai thương mại.

Đây là bản thử nghiệm nội bộ; chưa phù hợp triển khai thương mại hoặc xử lý thanh toán thật cho đến khi hoàn thiện sao lưu/khôi phục, ký gói cài đặt, bảo mật LAN và nghiệm thu phần cứng.
