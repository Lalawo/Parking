# Gắn camera nhận diện biển số & barie vào làn (12/2026)

Mục tiêu: gắn thiết bị vào làn với ít thông tin nhất, không phải điền form dài.

## Ở đâu

| Vai trò | Đường dẫn |
|---|---|
| Quản lý bãi | 08 · Bãi xe, làn & thiết bị → **Gắn camera & barie vào làn** (`/lot/local/lane-mapping`) |
| Super Admin | 03 · Bãi xe, địa bàn & quy hoạch → **Gắn camera & barie vào làn** (`/super-admin/lane-equipment`) |
| Kỹ thuật | 03 · Device Configuration → **Gắn camera & barie vào làn** (`/tech/lane-equipment`) |

Mỗi làn (đã tạo theo số làn trong “Cấu hình bãi”) là một thẻ gồm: camera biển số, camera toàn cảnh (không bắt buộc), barie.

## Gắn camera (1 ô duy nhất)

1. Dán link camera (`rtsp://…` hoặc `http://…`) **hoặc** chỉ nhập `tài khoản:mật khẩu@IP`, ví dụ `admin:Abc123@192.168.1.64`.
2. Bấm **Gắn camera**. Khi chỉ nhập IP, hệ thống thử các đường dẫn phổ biến (Hikvision/HiLook, Dahua/KBVision/Imou, chuẩn chung) và giữ đường dẫn có hình.
3. Chép **Link để camera gửi biển số** và dán vào mục “Máy chủ nhận sự kiện / HTTP push / Alarm server” trong trang cài đặt của camera.

Từ đó, khi camera đọc được biển số, màn hình **Xe vào** tự điền biển số (nhân viên vẫn bấm “Đúng xe”), màn hình **Xe ra** tự tra phiên xe. Mật khẩu camera không bao giờ hiện lại trên màn hình.

Link gửi biển số nhận được JSON (`plateNumber`, `licensePlate`, `plate`… ở bất kỳ cấp nào), form, XML (ví dụ sự kiện ANPR của Hikvision, kể cả dạng multipart). Cùng một biển số gửi lặp trong 15 giây được bỏ qua. Biển số được lưu vào nhật ký ANPR (`lpr_logs`), xem được ở màn hình sự kiện ANPR.

Lưu ý:
- Máy chủ chỉ xem được hình nếu camera truy cập được từ Internet (mở cổng/NAT hoặc VPN). Nếu không, camera vẫn được gắn và vẫn gửi biển số lên bình thường; chỉ ô xem hình trực tiếp báo “Chưa thấy hình”.
- Hệ thống không tự đọc biển số từ video; camera phải có chức năng nhận diện biển số (ANPR/LPR) và gửi sự kiện.

## Gắn barie (2 danh sách)

- **Loại barie**: cần thẳng, cần gập, cần hàng rào, làn xe máy, cổng trượt, trụ chặn.
- **Cách mở**: camera mở bằng relay, bộ điều khiển qua mạng (chỉ khi này mới cần nhập IP), máy tính tại bãi (RS485/USB), mở tay.

Barie được lưu là thiết bị loại `barrier` gắn với cổng của làn (làn ra vốn đã có barie “vận hành thủ công” thì được cập nhật, không tạo mới). Bộ điều khiển qua mạng nhận IP hoặc link mở đầy đủ (ví dụ `http://192.168.1.50/relay/1/on`).

## Tự mở barie

Khung **Tự mở barie** trên cùng màn hình: bật/tắt tự mở cho cả bãi (mặc định bật), trạng thái và nút tải
**chương trình mở barie tại bãi** (`artifacts/api-server/barrier-agent`, xem README ở đó). Chương trình chạy trên máy
tính tại chốt, nhận lệnh qua HTTPS và mở barie bằng relay của camera biển số (Hikvision, Dahua) hoặc bộ điều khiển qua mạng.

- Xe vào: lượt vào được ghi nhận thì gửi lệnh mở barie làn vào. Quẹt thẻ hợp lệ khi biển số đã hiện trên màn hình thì
  lượt vào được ghi ngay, không cần bấm “Đúng xe”.
- Xe ra: nút **Mở barie cho xe ra** (sau khi quyền ra được duyệt) gửi lệnh mở barie làn ra.
- Màn Xe vào/Xe ra hiện kết quả: “Barie đã mở”, hoặc lý do phải mở tại chốt (làn mở tay, chương trình chưa kết nối,
  camera từ chối mật khẩu…).
- Lệnh hết hạn sau 15 giây và chỉ giao một lần. Nút **Thử mở barie** ở từng làn để nghiệm thu.

## Cài đặt nhận diện biển số của bãi

Ngay trên danh sách làn có ô **Cài đặt nhận diện biển số của bãi** (lưu theo từng bãi):

| Cài đặt | Mặc định | Giới hạn | Tác dụng |
|---|---|---|---|
| Ngưỡng độ tin cậy ANPR | 80% | 0–100 | Biển số camera đọc thấp hơn mức này **không tự điền**. Màn Xe vào/Xe ra hiện ô vàng “Camera đọc được … độ tin cậy chỉ …%”, nhân viên nhìn xe rồi bấm “Đã kiểm tra, dùng biển này” hoặc tự gõ. Camera không gửi độ tin cậy thì coi là 90%. |
| Giữ biển số tại làn | 90 giây | 15–900 | Biển số mới nhất của camera được giữ trên màn làn trong khoảng này. |
| Báo camera mất kết nối sau | 10 phút | 1–1440 | Camera biển số không gửi biển số hay tín hiệu (heartbeat) lâu hơn mức này thì chuyển **Mất tín hiệu**: thẻ làn hiện đỏ, đầu trang hiện số camera mất kết nối, màn Xe vào/Xe ra hiện cảnh báo đỏ. Camera gửi lại là tự trở về trực tuyến. |

Mẹo: bật gửi heartbeat trên camera (Hikvision gửi sẵn) để camera không bị báo mất kết nối vào giờ vắng xe.

## Quẹt thẻ ở màn Xe vào / Xe ra

Ô **Vé tháng và thẻ** có ở cả hai màn hình. Quẹt thẻ hoặc gõ số thẻ / RFID rồi nhấn Enter:

1. Thẻ của vé tháng: hiện kết quả vé tháng như trước.
2. Thẻ khác của module Thẻ (khách vãng lai, một lượt, cư dân, nhân viên, VIP…): bộ kiểm tra quyền thẻ trả lời **Thẻ hợp lệ** (xanh), **Cần nhân viên kiểm tra** (vàng) hoặc **Thẻ không được qua** (đỏ, kèm lý do như “Thẻ chưa được cấp/kích hoạt”, “Hết hạn”).
3. Thẻ hợp lệ có gắn biển số: bấm “Dùng biển số … cho lượt này”. Thẻ không gắn biển số (thẻ khách): gõ biển số xe rồi bấm “Đúng xe”.
4. Khi bấm “Đúng xe” (làn vào) hoặc “Xác nhận xe đã qua” (làn ra), lần quẹt thẻ được ghi vào **Lịch sử truy cập thẻ** và tính một lượt dùng.
5. Thẻ khách có quyền “miễn phí gửi xe” được ghi ở làn vào thì lúc ra xe đó được tính phí 0 đồng, kể cả khi quyền không gắn biển số.

## API

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| GET | `/api/lane-equipment?lotId=` | Danh sách làn + thiết bị đã gắn, danh mục barie |
| PUT | `/api/lane-equipment/:gateId/camera` | `{ address, kind?: "anpr" \| "overview" }` |
| DELETE | `/api/lane-equipment/:gateId/camera?kind=` | Gỡ camera, giữ lịch sử |
| PUT | `/api/lane-equipment/:gateId/barrier` | `{ kind, openMethod, address? }` |
| GET | `/api/lane-equipment/lane-plate?lotId=&laneKey=` | Biển số mới nhất của làn (trong thời gian giữ biển số), `lowConfidence`, `minConfidence`, tín hiệu camera (`camera.online`, `lastSeenAt`) |
| PUT | `/api/lane-equipment/settings?lotId=` | `{ anprMinConfidence?, lanePlateHoldSeconds?, cameraOfflineMinutes? }` |
| POST | `/api/lane-equipment/plate/:cameraId/:key` | Camera gửi biển số, không cần đăng nhập; `key` là HMAC theo `SESSION_SECRET` |
| PUT | `/api/lane-equipment/settings?lotId=` | thêm `{ barrierAutoOpen: boolean }` |
| POST | `/api/lane-equipment/:gateId/barrier/test-open` | Thử mở barie một lần (202 khi đã gửi lệnh) |
| GET | `/api/lane-equipment/barrier-commands/:id` | Trạng thái lệnh: pending, sent, opened, failed, expired, unknown |
| GET | `/api/lane-equipment/barrier-agent/:lotId/:key/commands?wait=25` | Chương trình tại bãi chờ lệnh (long poll), không cần đăng nhập |
| POST | `/api/lane-equipment/barrier-agent/:lotId/:key/commands/:id/result` | `{ ok, error? }` |
| GET | `/api/lane-equipment/barrier-agent-files/agent.mjs` | Tải chương trình mở barie |

Quyền: gắn thiết bị cho Super Admin, Đối tác, Quản lý bãi, Kỹ thuật (theo phạm vi bãi); xem biển số tại làn cho nhân viên đúng làn được giao.

Ảnh Docker cài thêm `ffmpeg` (dùng cho xem hình trực tiếp và kiểm tra camera khi gắn).

## Đã kiểm thử

- Đơn vị: `src/lib/lane-equipment.test.mjs` (đọc địa chỉ, ẩn mật khẩu, khóa link, đọc biển số JSON/XML/form/multipart); `test:security` 26/26.
- `tsc --noEmit` API và web sạch; build web thành công.
- Chạy thật với PostgreSQL + dữ liệu mẫu: gắn camera (link có hình → “Đang kết nối”; IP không tới được → tự dò đường dẫn Hikvision, báo “Chưa thấy hình”), gửi biển số JSON và XML Hikvision, link sai bị 401, quản lý bãi khác bị 403; trình duyệt: màn hình Xe vào hiện hình trực tiếp và tự điền biển số do camera gửi.
