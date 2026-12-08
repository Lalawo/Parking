# Parking Model Management và quy trình triển khai Site 7 bước (12/2026)

## 1. Parking Model: 3 phần A, B, C

Form Parking Model (05 · Parking Configuration › 5.1) có 4 tab:

| Tab | Nội dung |
|---|---|
| A · Parking Operation | Parking Model Code / Name, Parking Lot Type, Vehicle Types, Lane Mode, Entry / Exit Workflow, ngoại lệ, Parking Rules, Parking Fee Model, biểu phí, thanh toán, khi mất kết nối, Capacity (tổng và theo loại xe), điều kiện tiếp nhận |
| B · Lane & Access | Entry Lane, Exit Lane, Lane Direction, Access Control Mode, ANPR / RFID / Ticket (phương thức ra vào), Barrier Control Requirement, Entry / Exit Validation |
| C · Device Requirements | Mỗi dòng: loại thiết bị (danh mục Device Type), bắt buộc / tùy chọn, quy tắc số lượng (Mỗi làn, Mỗi làn vào, Mỗi làn ra, Mỗi bãi, Mỗi Site, Cố định), số lượng, phạm vi gán (Lane / Parking Lot / Site), hồ sơ cấu hình mặc định (Device Profile). Thêm giao thức bắt buộc hỗ trợ và yêu cầu tương thích |
| Review & Publish | Ghi chú phát hành; duyệt và phát hành như trước |

Số làn: nếu phần B ghi số làn thì cố định; để trống thì lấy theo Lane Mode; Lane Mode linh hoạt (LM004, LM006…) cho chọn số làn khi tạo bãi.

## 2. Danh mục nạp sẵn

Lần đầu mở Master Data (hoặc tạo bãi), hệ thống tự thêm các bản ghi còn thiếu, không ghi đè bản ghi đã có:

- Parking Lot Type PLT001–PLT014 (tên tiếng Anh, tên tiếng Việt, đặc điểm).
- Nhóm phương tiện (2 bánh, 3 bánh, Xe chở người, Xe thương mại, Xe tải, Chuyên dụng) và Vehicle Type VT001–VT024.
- Lane Mode LM001–LM007 (số làn, bố trí, barie, linh hoạt, phân làn theo loại xe).
- Device Type: Camera ANPR, Camera giám sát, Barrier, Controller, Máy tính Edge, đầu đọc RFID, máy phát vé, đầu đọc QR, bảng LED, cảm biến vòng từ.
- Access Method: ANPR, RFID, vé / mã vạch, QR, nhân viên.
- Device Profile mặc định: ANPR ONVIF, camera RTSP, barie I/O, controller TCP, Edge HTTP/REST.
- Parking Model mẫu **SMART-ANPR · Smart Parking ANPR** (đã phát hành): bãi thương mại, LM001 1 vào / 1 ra, ANPR + QR, barie mỗi làn, mỗi làn có camera ANPR, barie, controller; Edge cho cả bãi; camera giám sát và LED tùy chọn.
- Các model có sẵn MODE_1…CUSTOM được bổ sung Lane Mode, phương thức ra vào và danh sách thiết bị (chỉ điền ô còn trống).

## 3. Triển khai Site & Parking Lot (7 bước)

Menu 04 · Site & Parking Lot Management › **Site & Parking Lot Deployment** (`/super-admin/site-deployment`). Mỗi bãi có link “Triển khai 7 bước” trong Parking Lot Management.

1. **Tạo Site**: chọn hoặc tạo Site (đối tác, tỉnh, địa chỉ, người quản lý).
2. **Tạo Parking Lot**: chọn Đối tác, Site của đối tác đó, Parking Model đã phát hành (ví dụ Smart Parking ANPR), rồi bấm tạo. Không khai báo thiết bị: bãi nhận Parking Mode, số làn, mô hình triển khai và danh sách thiết bị theo model. Bãi đã có có thể đổi / áp dụng lại model.
3. **Sinh cấu trúc bãi**: tự tạo các làn Entry / Exit (cổng vận hành, mã làn); làn ra có sẵn barie vận hành thủ công.
4. **Sinh yêu cầu thiết bị**: từ phần C nhân theo số làn, ví dụ Smart Parking ANPR 1/1 sinh 10 dòng (7 bắt buộc). Nút “Sinh lại theo model” cập nhật khi model có version mới, giữ thiết bị đã gán.
5. **Gán thiết bị thực tế**: chọn Camera, Barrier, Controller, Edge từ Device Inventory của bãi (Edge / Controller lấy từ Device Gateway), hoặc “Thêm mới” để đăng ký và gán ngay. Thiết bị gán vào làn được cập nhật mã làn, chiều; barie làn ra gắn vào cổng.
6. **Device Configuration**: IP, cổng, giao thức, kiểu kết nối, firmware của từng thiết bị đã gán; gợi ý theo hồ sơ cấu hình mặc định; link sang cấu hình camera & ANPR, kết nối theo làn.
7. **Commissioning**: danh sách kiểm tra (đủ thiết bị, đủ thông số, online, Site, đối tác, duyệt bãi, làn, biểu giá, nhân sự), nút “Lập hồ sơ nghiệm thu” (mở hồ sơ Site Deployment & Commissioning đã điền sẵn) và “Duyệt & kích hoạt bãi”.

Bãi tạo từ form Create Parking Lot hoặc từ Partner portal cũng tự áp dụng model MODE tương ứng, nên luôn có danh sách thiết bị ở bước 4.

## 4. Kỹ thuật

- Bảng mới: `parking_lot_models` (model và version bãi đang theo, kèm snapshot), `parking_lot_device_requirements` (dòng thiết bị, thiết bị hoặc gateway đã gán). Cần `drizzle-kit push` khi triển khai.
- API Super Admin: `/api/platform-admin/site-deployment` (`GET models`, `GET lots`, `GET lots/:id`, `POST lots/:id/site`, `POST lots/:id/model`, `POST lots/:id/regenerate`, `PUT lots/:id/requirements/:lineId`, `POST lots/:id/commissioning`). `POST /api/parking-lots` nhận thêm `parkingModelRecordId`, `siteId` (chỉ Super Admin).
- Đăng ký Device Gateway nay được cho bãi đang triển khai (chờ duyệt), không chỉ bãi đang hoạt động.
- Danh sách `/super-admin/module?page=…` nhận `&id=` để mở thẳng một bản ghi.

## 5. Đã kiểm thử

- Typecheck toàn repo; `test:security` 38/38 (thêm 6 test cho danh mục và quy tắc sinh làn, thiết bị).
- Kịch bản API: tạo Site, tạo bãi theo SMART-ANPR, gán sai loại bị chặn, gán camera / Edge, sinh lại giữ thiết bị, đổi sang MODE_2 (13 dòng, giữ 4), lập hồ sơ nghiệm thu, Partner bị chặn.
- Trình duyệt: chạy trọn 7 bước trên màn hình mới, mở form Parking Model 4 tab, danh mục Lane Mode, Parking Lot Type, Vehicle Type; không có lỗi trang.
- Bộ hồi quy thẻ và portal: 237/237. `test:security:http`: 12 lỗi giống hệt nhánh deploy hiện tại (có từ trước, không liên quan).

## 6. Rà soát menu 04 (08/12/2026)

### Quy trình

Đối tác → Site (thuộc đối tác) → Parking Lot (chọn Parking Model) → làn và danh sách thiết bị sinh tự động → gán thiết bị thật → cấu hình → nghiệm thu. Số lượng thiết bị **không nhập ở bãi**: cấu hình một lần ở Parking Model, tab C · Device Requirements (05 · Parking Configuration › Parking Model), mỗi dòng là loại thiết bị, quy tắc số lượng (mỗi làn, mỗi làn vào, mỗi bãi…) và số lượng.

### Form tạo bãi (dùng chung cho Create Parking Lot, nút “Thêm bãi” và bước 2 Triển khai)

1. **Đối tác và Site**: chọn đối tác, danh sách Site chỉ hiện Site của đối tác đó; nút “+” tạo nhanh Site cho đối tác.
2. **Parking Model**: chọn model đã phát hành; khung xem trước hiện loại bãi, Lane Mode, số làn, mô hình triển khai, phương thức ra vào và số thiết bị theo model (ví dụ SMART-ANPR: 10 thiết bị, 7 bắt buộc). Chỉ model có Lane Mode linh hoạt mới hỏi số làn.
3. **Thông tin bãi**: tên, địa chỉ, tỉnh, sức chứa ô tô / xe máy, giờ mở cửa được điền sẵn từ Site và model, sửa nếu cần.

Đã bỏ khỏi form: chọn Mô hình triển khai, Chế độ vận hành làn, ước tính và khai báo thiết bị ban đầu.

### Form sửa bãi

- Đối tác chỉ đọc (Site thuộc đối tác nên không đổi đối tác ở đây).
- Khung “Parking Model, làn & thanh toán” hiện model, Site, Parking Mode, làn, mô hình triển khai, số thiết bị bắt buộc đã gán, kèm link sang Triển khai bước 2 để đổi model. Chỉ còn chọn chế độ thanh toán.
- Khi đổi Parking Mode hoặc số làn ở màn cấu hình bãi, danh sách thiết bị được sinh lại theo làn mới, giữ thiết bị đã gán.

### Ràng buộc dữ liệu (API trả 409 khi vi phạm)

- Site và bãi trong Parking Lot Assignment, Site Commissioning phải cùng đối tác; ô chọn bãi chỉ hiện bãi của đối tác sở hữu Site và bị khóa tới khi chọn Site.
- Mỗi bãi chỉ có một Site đang hiệu lực.
- Không đổi đối tác của Site khi Site còn bãi của đối tác khác; không lưu trữ Site còn bãi đang gắn.
- Nếu bãi đổi đối tác (qua API), liên kết với Site của đối tác cũ được gỡ.

### Hiển thị đồng bộ

- Parking Lot Management: mỗi bãi có chip Site, Parking Model, thiết bị đã gán.
- Parking Lot Detail / 360: thêm Site, Parking Model, thiết bị đã gán và link “Triển khai 7 bước”.
- Sức chứa của model lấy từ phần A (tổng và theo loại xe); SMART-ANPR chỉnh lại xe máy 80 để tổng 200 = 120 ô tô + 80 xe máy.

### Đã kiểm thử

Typecheck toàn repo; `test:security` 38/38; bộ hồi quy 237/237; `test:security:http` 12 lỗi giống nhánh deploy (có từ trước). API: sai đối tác bị chặn, gán trùng bị chặn, lưu trữ Site bị chặn, đổi Mode 1 sang Mode 3 sinh lại 19 dòng giữ 5 thiết bị đã gán. Trình duyệt: tạo bãi bằng form mới, sửa bãi, bước 1 sang bước 2 điền sẵn đối tác và Site, Parking Lot Assignment lọc bãi theo Site, Lot 360; không lỗi trang.

## 7. Vị trí bằng link Google Maps (08/12/2026)

- Form Tạo / Sửa Site (Site List, Create Site, nút “+” khi tạo bãi): bỏ ô Vĩ độ và Kinh độ, thay bằng ô **Vị trí Google Maps**. Dán link chia sẻ của Google Maps; có link “Tìm địa chỉ trên Google Maps” theo địa chỉ đã nhập và link “Mở link” để kiểm tra.
- Nếu link có tọa độ (link đầy đủ `google.com/maps/...@lat,lng` hoặc `?q=lat,lng`), hệ thống tự đọc và lưu kèm tọa độ để ghim trên Bản đồ portfolio. Link rút gọn `maps.app.goo.gl` vẫn lưu được nhưng không có tọa độ.
- Site cũ đã có vĩ độ, kinh độ được hiển thị thành link Google Maps khi mở form.
- Tạo bãi: ô Vị trí Google Maps lấy sẵn từ Site. Sửa bãi: bỏ ô vĩ độ, kinh độ, chỉ còn link.
- API chỉ nhận link `https` của Google Maps (cùng quy tắc với link của bãi xe).

## 8. Gọn menu 04 (08/12/2026)

Bỏ hai submenu **Create Site** và **Create Parking Lot** vì đã trùng với bước 1 và bước 2 của Site & Parking Lot Deployment. Việc tạo vẫn làm được ở:

- Site & Parking Lot Deployment: bước 1 (chọn hoặc “Tạo Site mới”), bước 2 (tạo bãi theo Parking Model). Đây là đường chính khi triển khai bãi mới.
- Site List: nút “Tạo Site” (thêm nhanh một Site).
- Parking Lot Management: nút thêm bãi (cùng form với bước 2).

Link cũ `?page=create-site` và `?page=create-parking-lot` tự chuyển sang bước 1 và bước 2; `/super-admin/parking-lots?create=1` vẫn mở form tạo bãi.

## 9. Nhóm xe 2W, 4W, 6W, 10W (08/12/2026)

Menu 05 › 5.4 Vehicle Type Master › **Vehicle Group · 2W / 4W / 6W / 10W** (trước là Vehicle Category). Mỗi nhóm có cấu hình riêng: số bánh, tính sức chứa là xe máy hay ô tô, số chỗ quy đổi, định dạng biển số, chiều dài và chiều cao tối đa, các loại xe trong nhóm.

| Nhóm | Tính sức chứa | Chỗ quy đổi | Loại xe |
|---|---|---|---|
| 2W · Xe 2 bánh | Xe máy | 0,2 | Xe đạp, xe đạp điện, xe máy, xe máy điện, xe tay ga, xe 3 bánh |
| 4W · Xe 4 bánh | Ô tô | 1 | Sedan, hatchback, SUV, MPV, bán tải, van, xe khách nhỏ, cứu thương, công an |
| 6W · Xe 6 bánh | Ô tô | 2 | Xe buýt, xe khách, tải nhẹ, tải trung, cứu hỏa, xe chuyên dụng |
| 10W · Xe 10 bánh trở lên | Ô tô | 3 | Tải nặng, đầu kéo, container |

- Parking Model (tab A) chọn **Vehicle Groups** thay cho từng loại xe; Capacity Configuration nhập số chỗ theo nhóm. Sức chứa ô tô / xe máy khi tạo bãi cộng theo ô “Tính sức chứa là” của nhóm.
- Loại làn (“Nhóm xe đi được”) và Parking Lot Type (“Nhóm xe phục vụ”) cũng chọn theo nhóm.
- Vehicle Type List vẫn giữ 24 loại xe, mỗi loại thuộc một nhóm; đổi nhóm của loại xe ở đây.
- Dữ liệu cũ tự chuyển khi khởi động: loại xe chuẩn vào nhóm mới; các nhóm cũ (3 bánh, Xe chở người, Xe thương mại, Xe tải, Chuyên dụng) không còn loại xe thì được lưu trữ; model, loại làn, loại bãi đã chọn loại xe được đổi sang nhóm của các loại xe đó, số chỗ cộng theo nhóm. Model được chuyển tăng version, nên bãi đang theo model có thể hiện nhắc “Sinh lại theo model” (giữ nguyên thiết bị đã gán).

## 10. Thiết bị mua về: khai báo kho, gán vào bãi là chạy (08/12/2026)

Thiết bị, Parking Model và bãi nối với nhau bằng **loại thiết bị** (Device Type: Camera ANPR, Barrier, Controller, Máy tính Edge…).

1. **Khai báo khi mua về**: menu 10.2 › **Device Stock · Kho thiết bị** (hoặc Register New Device). Nhập loại thiết bị, hãng, model, serial, MAC, IP, cổng, giao thức. Không cần chọn bãi; trạng thái “Trong kho”. Serial không được trùng với kho, thiết bị hay gateway đã có. Máy tính Edge bắt buộc có serial.
2. **Parking Model** phần C ghi loại và số lượng thiết bị (không đổi).
3. **Tạo bãi theo model**: sinh làn và danh sách thiết bị cần (không đổi).
4. **Bước 5 · Gán**: mỗi dòng hiện thiết bị trong kho đúng loại (“Kho · …”) cùng thiết bị đã có ở bãi. Chọn thiết bị trong kho thì:
   - thiết bị được lắp vào bãi (tạo trong Device Inventory của bãi; Edge thành Device Gateway), kho ghi “Đã lắp · tên bãi”;
   - giao thức, cổng còn trống lấy theo Device Profile mặc định của dòng;
   - **tự nối vào làn**: Camera ANPR thành camera biển số của làn (có link gửi biển số), camera giám sát thành camera toàn cảnh, Barrier thành barie của làn vào hoặc ra. Cách mở barie tự chọn: qua bộ điều khiển của làn nếu controller có IP, không thì bằng relay của camera, không thì mở tay.
   - Bỏ gán thì gỡ khỏi làn; làn ra trở lại barie vận hành thủ công.
5. **Bước 6 · Cấu hình**: IP, cổng, giao thức; barie chọn cách mở; camera ANPR hiện **link gửi biển số** để cài vào camera (HTTP push). Camera gửi biển số lần đầu thì chuyển “online”.
6. **Bước 7**: đủ thiết bị bắt buộc, đủ cấu hình thì nghiệm thu và kích hoạt; làn nhận biển số từ camera và mở barie theo cách đã chọn.

Kỹ thuật: bảng mới `device_stock` (cần `drizzle-kit push`, tự chạy khi deploy). API `/api/platform-admin/site-deployment/stock` (GET, POST, PATCH, DELETE khi còn trong kho); `PUT lots/:id/requirements/:lineId` nhận thêm `{ stockId }`. Màn `/super-admin/device-stock`.

Kiểm thử: kịch bản API 36/36 (khai báo 7 thiết bị, chặn serial trùng, sai loại, lắp 2 lần; lắp đủ SMART-ANPR 7/7 bắt buộc, đủ cấu hình; camera gửi biển số được nhận và chuyển online; barie mở qua controller; bỏ gán trả làn ra về barie thủ công). `test:security` 42/42, hồi quy 237/237, trình duyệt không lỗi.

## 11. Parking Model sinh từ Loại bãi + Lane Type + Mô hình vận hành (08/12/2026)

**Ý tưởng.** Parking Model là mẫu dùng lại: chọn **Parking Lot Type**, **Lane Type** và **Parking Operation Model**, hệ thống tự điền làn, slot thiết bị theo làn, Local Core, Device Gateway, quy trình vào/ra, nhóm xe, phương thức ra vào. Super Admin chỉ cần đặt lại **code** (đề xuất dạng `COM-ANPR-1IN1OUT`) và **tên**, các tab khác sửa nếu cần.

**Dùng lại bảng có sẵn, không tạo bảng mới.**

| Khái niệm trong thiết kế | Lưu ở đâu |
|---|---|
| Parking Lot Type | master `parking-lot-type` (thêm `modelPrefix`: RES, COM, OFF, HOS, EDU, IND, PUB, AIR, HOT, EVT, HUB, LOG, MIX, OTH; nhóm xe mặc định) |
| Lane Type (1IN+1OUT, 2IN+2OUT, 2IN+1OUT, 1IN+2OUT, Custom…) | master `lane-mode` (thêm LM008 2/1, LM009 1/2, `codeSuffix`) |
| Parking Operation Model | master mới `operation-model` (cùng bảng `platform_master_records`): OM-MANUAL, OM-TICKET, OM-RFID, OM-ANPR, OM-HYBRID, OM-QR, OM-FREEFLOW, OM-MULTI, mỗi cái có phương thức ra vào, quy trình vào/ra/ngoại lệ và **Device Template** |
| Parking Model | master `parking-model` (thêm `operationModelId`, `generatedFrom`), có version, duyệt, phát hành như trước |
| Device slot của bãi | `parking_lot_device_requirements` (slot, chưa phải thiết bị thật) |
| Version model của bãi | `parking_lot_models.snapshot` |

Thêm loại thiết bị DT-GATEWAY (Device Gateway) và hồ sơ cấu hình DP-RFID-TCP, DP-QR-HTTP, DP-TICKET-TCP, DP-GATEWAY-MQTT.

**Màn hình.**
- 5.1 · Parking Operation Model: danh mục mô hình vận hành, sửa được quy trình và mẫu thiết bị.
- 5.1 · Parking Model List: nhóm theo loại bãi (chip mỗi loại kèm số model), lọc theo mô hình vận hành và Lane Type.
- Tạo Parking Model: khung **Sinh Parking Model** (3 ô chọn) → điền sẵn code, tên, mọi tab và hiện cây xem trước (Cổng vào/ra → làn → slot thiết bị; Local Core; Device Gateway; quy trình). Tab Review hiện lại cây theo cấu hình đang sửa.
- Tạo bãi (Triển khai bước 2 và Parking Lot Management): Đối tác, Site → **Parking Lot Type** → chỉ các model của loại đó → **Mã bãi** + tên → cây cổng/làn/slot → Tạo.

**Model mẫu (17, đã phát hành, sửa hoặc ngừng phát hành được).** Residential: Manual, RFID, ANPR, Hybrid · Commercial: Ticket, QR, ANPR, Hybrid (2/2) · Office: RFID, ANPR, Hybrid (2/1) · Hospital: Ticket, QR, ANPR (2/2) · Industrial: RFID, ANPR, Hybrid (1/2).

**Quy tắc.**
- Làn free-flow (Lane Type LM007 hoặc OM-FREEFLOW) tự bỏ barie, vòng từ, controller.
- Mô hình triển khai đề xuất theo số làn: tối đa 2 làn một máy; tối đa 8 làn Site Core + Edge; trên 8 làn dự phòng (HA).
- Mã bãi: chữ, số, gạch ngang, 3–40 ký tự, không trùng; lưu vào mã bãi (`site_code`), khi duyệt giữ nguyên mã này.
- Tạo bãi theo model chạy **một transaction**: bãi, mã, làn, slot thiết bị, gắn Site. Lỗi ở bất kỳ bước nào thì không tạo gì.
- **Version:** bãi giữ version model đã áp dụng. Sửa và phát hành lại model không đổi bãi cũ; đổi số làn của bãi sinh slot theo version đã áp dụng. Chỉ khi bấm “Sinh lại theo model” (bước 4) bãi mới chuyển sang version mới.
- Chỉ Super Admin gọi được API sinh và xem trước (`POST /api/platform-admin/site-deployment/model-draft`, `/model-preview`); mọi thay đổi master data có lịch sử version như cũ, tạo bãi ghi nhật ký `site_deployment.model_applied`.

**Kiểm thử.** Unit test bộ sinh (`parking-model-generator.test.mjs`, trong `test:security`: 47/47). Kịch bản API 35/35 (seed, sinh, trùng mã, free-flow, xem trước, tạo bãi một transaction, rollback, giữ version). Kiểm tra giao diện bằng trình duyệt.

## 12. Danh mục Parking Model theo ma trận 20 loại bãi × 11 Lane Type (08/12/2026)

**Parking Lot Type (20 loại, theo thứ tự hiển thị):** RES Residential, APT Apartment / Condominium, OFF Office Building, COM Commercial / Shopping Mall, SUP Supermarket, HOS Hospital / Healthcare, EDU School / University, IND Industrial / Factory, PUB Public, STR Street, AIR Airport, BUS Bus Station, RAI Railway Station, HOT Hotel / Resort, ENT Restaurant / Entertainment, EVT Event / Stadium, LOG Logistics / Warehouse, POR Port / Seaport, GOV Government Building, MIX Mixed-use Development. Dùng lại bản ghi cũ (PLT001–PLT013, đổi tên nếu chưa bị sửa; tiền tố HUB đổi thành BUS), thêm PLT015–PLT021. PLT014 "Other Parking" được lưu trữ nếu chưa có model hay Site nào dùng.

**Lane Type (11 loại của ma trận, thuộc tính `matrixNo`):** 01 1 IN + 1 OUT (LM001), 02 2 IN + 2 OUT (LM002), 03 2 IN + 1 OUT (LM008), 04 1 IN + 2 OUT (LM009), 05 3 IN + 3 OUT (LM010), 06 3 IN + 2 OUT (LM011), 07 2 IN + 3 OUT (LM012), 08 4 IN + 4 OUT (LM013), 09 4 IN + 2 OUT (LM014), 10 2 IN + 4 OUT (LM015), 11 Custom Lane Configuration (LM006, số làn nhập khi tạo bãi). Bốn lane mode cũ (LM003, LM004, LM005, LM007) chuyển "Ngừng dùng", model cũ dùng chúng vẫn chạy.

**Parking Model:** mỗi cặp loại bãi × Lane Type có một model, mã `TIỀN TỐ-NN` (RES-01 … MIX-11), tên "Residential – 1 IN + 1 OUT", trạng thái đã phát hành, đánh dấu `matrix: true`. Model chỉ có cấu trúc làn: barie, controller, vòng từ mỗi làn, camera giám sát tùy chọn, Local Core, Device Gateway tùy chọn. Phương thức vận hành (ANPR, RFID, QR, Ticket…) cấu hình riêng trong model (trường Parking Operation Model) hoặc sinh biến thể từ bộ sinh model (mã RES-01-ANPR).

**Bật/tắt:** Parking Lot Type có trường "Lane Type kích hoạt" (`laneModeIds`, mặc định cả 11). Lưu loại bãi thì model của Lane Type mới bật được tạo ngay; Lane Type tắt thì model không hiện khi tạo bãi (không xóa, không đổi trạng thái). 220 là số tối đa, không bắt buộc bật hết.

**Site và tạo bãi:** Site có trường Parking Lot Type (bắt buộc khi tạo Site mới). Tạo bãi: chọn Đối tác, Site (loại bãi lấy theo Site), Lane Type (chỉ Lane Type đã bật), rồi Parking Model của cặp đó hiện ra để chọn (model ma trận được chọn sẵn, các biến thể có phương thức vận hành nếu có). Máy chủ từ chối model khác loại bãi của Site (409).

**Mã nguồn:** `platform-master-catalog.ts` (20 loại bãi, 15 lane mode, `BASE_DEVICE_TEMPLATE`), `parking-model-generator.ts` (`modelCodeFor`, `modelNameFor`, `matrixPairsToCreate`, `modelEnabled`), `parking-model-matrix.ts` (`syncParkingModelMatrix`, gọi khi seed và khi lưu Parking Lot Type), `platform-master-seed.ts` (nâng cấp `catalogSeed` 3), `lot-create.tsx`.
