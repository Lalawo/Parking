# Chương trình mở barie tại bãi (ParkOS barrier agent)

ParkOS chạy trên Internet nên không gọi thẳng được vào barie trong mạng nội bộ của bãi. Chương trình này chạy trên
một máy tính tại chốt (cùng mạng với camera và barie): nó **chỉ gọi ra** ParkOS qua HTTPS để nhận lệnh mở barie,
rồi mở barie trong mạng nội bộ. Không cần mở cổng mạng hay NAT.

## Cài (Windows, cách dễ nhất)

1. Cài [Node.js](https://nodejs.org) bản 20 trở lên trên máy tính tại chốt.
2. Trong ParkOS: *Gắn camera & barie vào làn* → khung **Tự mở barie** → **Tải chương trình mở barie (Windows)**.
3. Chép file `.cmd` vừa tải vào máy tính tại chốt, bấm đúp để chạy. File tự tải bản mới nhất của chương trình
   từ máy chủ và tự chạy lại nếu bị dừng. Muốn chạy khi bật máy: đặt lối tắt của file vào thư mục `shell:startup`.

Linux/macOS: `node agent.mjs "<Link chương trình mở barie>"` (hoặc ghi link vào `link.txt` cạnh `agent.mjs`).
Thêm `--dry-run` để chỉ ghi nhật ký, không chạm vào thiết bị.

## Mở barie bằng gì

| Cách mở (chọn ở từng làn) | Chương trình làm gì |
|---|---|
| Camera mở barie (relay camera) | Đăng nhập camera biển số của làn (tài khoản/mật khẩu đã nhập khi gắn camera, HTTP Digest) và gửi lệnh mở: Hikvision `PUT /ISAPI/Parking/channels/1/barrierGate`, nếu không có thì bật relay `PUT /ISAPI/System/IO/outputs/1/trigger` 1 giây; Dahua `GET /cgi-bin/trafficSnap.cgi?action=openStrobe`. Cổng HTTP của camera: 80, đổi bằng biến `PARKOS_CAMERA_HTTP_PORT`. |
| Bộ điều khiển qua mạng | Gọi `GET` link mở đã nhập ở làn (ví dụ `http://192.168.1.50/relay/1/on`, có thể kèm `user:pass@`). Chỉ nhập IP thì báo lỗi, vì mỗi hãng một link khác nhau. |
| Máy tính tại bãi (RS485/USB), Mở bằng tay | Không nhận lệnh tự động; nhân viên mở tại chốt. |

## An toàn

- Lệnh chỉ sống 15 giây: lệnh không được nhận kịp (mất mạng, máy tắt) sẽ hết hạn và **không bao giờ mở muộn**.
- Mỗi lệnh chỉ được giao một lần; kết quả (đã mở / lỗi) được gửi về và hiện ở màn Xe vào/Xe ra.
- Link chứa khóa riêng của bãi (HMAC theo `SESSION_SECRET`): ai có link nhận được lệnh và thông tin đăng nhập
  camera của bãi đó, nên không chia sẻ ra ngoài. Đổi `SESSION_SECRET` sẽ đổi mọi link.

## Khi nào ParkOS gửi lệnh mở

- **Xe vào**: ngay khi lượt vào được ghi nhận (nhân viên bấm "Đúng xe", hoặc quẹt thẻ hợp lệ khi biển số đã có trên
  màn hình). Xe bị chặn (đang trong bãi, danh sách đen…) thì không gửi lệnh.
- **Xe ra**: khi nhân viên bấm "Mở barie cho xe ra" sau khi quyền ra đã được duyệt (đã thanh toán).
- **Thử**: nút "Thử mở barie" ở từng làn (quản lý bãi, kỹ thuật, đối tác, Super Admin).
- Tắt "Tự mở barie" của bãi thì chỉ còn nút Thử gửi lệnh.

Test: `pnpm --filter @workspace/api-server run test:barrier-agent`.
