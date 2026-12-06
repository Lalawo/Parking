# 11.07 · Quy trình nghiệp vụ

Các sơ đồ dưới đây mô tả quy trình như đang cài đặt. Trạng thái chi tiết ở [05](05-trang-thai.md), quyền từng bước ở [04](04-phan-quyen.md), endpoint ở [03](03-api.md).

## 1. Toàn cảnh: từ kho tới cổng

```mermaid
flowchart LR
    A["Nhập lô vào kho nền tảng hoặc kho đối tác"] --> B["Phân bổ về kho bãi"]
    B --> C["Yêu cầu cấp thẻ (nhân viên bãi, khách hàng, doanh nghiệp)"]
    C --> D["Duyệt (nếu chính sách bắt buộc)"]
    D --> E["Cấp thẻ: phiếu ISS, lần gán, phí, cọc"]
    B --> E
    E --> F["Quyền gửi xe: tạo mới, vé tháng hoặc quyền có sẵn"]
    F --> G["Gói đồng bộ của bãi"]
    G --> H["Local Core tại bãi"]
    E --> I["Quẹt thẻ tại làn"]
    F --> I
    I --> J{"Parking Access Engine"}
    J -->|GRANTED| K["Mở barie, ghi lượt dùng"]
    J -->|PENDING_REVIEW| L["Nhân viên đối chiếu: cho qua hoặc từ chối"]
    J -->|DENIED| M["Từ chối kèm mã lý do"]
```

Ba điểm cốt lõi:

1. Thẻ chỉ ra khỏi kho bãi khi được **cấp**; cấp luôn tạo **lần gán** (thẻ của ai, từ khi nào tới khi nào).
2. Thẻ được gán **chưa** mở được barie: phải có **quyền gửi xe** còn hiệu lực ở bãi đó.
3. Cổng không bao giờ chỉ đọc UID: engine chạy đủ chuỗi kiểm tra ở mục 7 và ghi lại từng bước.

## 2. Nhập lô và kiểm kê

```mermaid
flowchart TD
    A["Super Admin: kho nền tảng / Đối tác: kho đối tác"] --> B{"Cách nhập"}
    B -->|Dải số| C["Tiền tố + số bắt đầu + số lượng (tối đa 500)"]
    B -->|Danh sách| D["Dán, quét đầu đọc hoặc tệp CSV: UID, serial"]
    C --> E["Chuẩn hóa UID, kiểm tra mẫu của định dạng thẻ"]
    D --> E
    E --> F{"UID đã có hoặc sai mẫu?"}
    F -->|Có| G["Bỏ qua, liệt kê lý do"]
    F -->|Không| H["Tạo thẻ CRD, trạng thái IN_STOCK, sổ kho RECEIVE"]
    H --> I["Lô LO-..."]
    G --> J{"Không còn thẻ mới nào?"}
    J -->|Đúng| K["409 NOTHING_TO_IMPORT, không tạo lô rỗng"]
```

Kiểm kê: người quản lý kho chọn kho, quét hoặc dán UID. Hệ thống so với sổ: thẻ khớp, thẻ thiếu (có trong sổ, không quét được), thẻ lạ (không thuộc kho). Kết quả ghi nhật ký, không tự sửa dữ liệu; chênh lệch được xử lý bằng thao tác thường (báo mất, chuyển kho).

## 3. Phân bổ thẻ giữa các kho

```mermaid
sequenceDiagram
    participant N as Kho nhận (bãi hoặc đối tác)
    participant H as Hệ thống
    participant X as Kho xuất (nền tảng hoặc đối tác)
    N->>H: Lập yêu cầu cấp phát (sản phẩm, số lượng) và gửi
    Note over X,H: Hoặc kho xuất tự lập phiếu phân bổ
    X->>H: Duyệt, chọn thẻ (tự chọn theo sản phẩm hoặc dán UID)
    H-->>H: Thẻ chuyển RESERVED, vẫn ở kho xuất
    X->>H: Xuất kho
    H-->>H: Phiếu IN_TRANSIT, sổ kho TRANSFER_OUT
    N->>H: Xác nhận đã nhận, đánh dấu thẻ thiếu, thẻ hỏng, ghi chú chênh lệch
    H-->>H: Thẻ đủ về kho nhận IN_STOCK, thẻ hỏng DAMAGED tại kho nhận, thẻ thiếu LOST tại kho xuất
    N->>H: Hoàn tất phiếu
```

Chiều hợp lệ: nền tảng ↔ đối tác, nền tảng ↔ bãi, đối tác ↔ bãi của chính đối tác. Không phân bổ ngang giữa hai đối tác. Kho xuất được hủy phiếu tới trước khi xuất kho (thẻ giữ chỗ trở lại `IN_STOCK`); kho nhận chỉ hủy được phiếu nháp hoặc đang chờ duyệt.

## 4. Yêu cầu cấp thẻ và duyệt

```mermaid
flowchart TD
    A1["Site Admin lập yêu cầu"] --> R["Yêu cầu YC-... SUBMITTED"]
    A2["Khách hàng: Yêu cầu thẻ"] --> R
    A3["Doanh nghiệp: thẻ nhân viên, xe, thẻ chung; nhập nhiều dòng từ CSV"] --> R
    R --> P{"REQUIRE_ISSUANCE_APPROVAL?"}
    P -->|Không| I["Site Admin cấp thẻ ngay từ yêu cầu"]
    P -->|Có| Q["Đối tác hoặc Super Admin duyệt"]
    Q -->|Duyệt| I
    Q -->|Từ chối, kèm lý do| X["REJECTED"]
    I --> F{"Đã cấp đủ số lượng?"}
    F -->|Đúng| FF["FULFILLED"]
    F -->|Chưa| I
```

Khách hàng và doanh nghiệp theo dõi trạng thái yêu cầu trên cổng của mình và hủy được yêu cầu đang chờ. Họ không có thao tác kích hoạt thẻ hay cấp quyền.

## 5. Cấp thẻ (một transaction)

```mermaid
flowchart TD
    S["Form cấp thẻ A-E hoặc 'Cấp thẻ' từ yêu cầu"] --> V1{"Thẻ IN_STOCK trong kho của bãi?"}
    V1 -->|Không| E1["409 CARD_NOT_IN_STOCK / CARD_OTHER_WAREHOUSE"]
    V1 -->|Có| V2{"Chính sách: loại đối tượng, số thẻ tối đa, bắt buộc cọc"}
    V2 -->|Vi phạm| E2["409 TARGET_NOT_ALLOWED / MAX_CARDS_PER_HOLDER / DEPOSIT_REQUIRED"]
    V2 -->|Đạt| S1["Tìm hoặc tạo chủ thể trong danh mục dùng chung (khách, xe, doanh nghiệp, nhân sự)"]
    S1 --> S2["Phiếu cấp ISS-..."]
    S2 --> S3["Lần gán PRIMARY hoặc TEMPORARY (ACTIVE hoặc PENDING)"]
    S3 --> S4{"Quyền sử dụng"}
    S4 -->|Tạo mới| S5["Quyền QG-... + biển số, lịch, giới hạn"]
    S4 -->|Vé tháng| S6["Quyền liên kết vé tháng (ticket_id)"]
    S4 -->|Dùng chung| S7["Liên kết thẻ vào quyền đang có"]
    S4 -->|Chưa cấp| S8["Không có quyền: cổng sẽ từ chối NO_ENTITLEMENT"]
    S5 --> S9["Phiếu thu phí PT-..., tiền cọc HELD"]
    S6 --> S9
    S7 --> S9
    S8 --> S9
    S9 --> S10["Thẻ ACTIVE, sổ kho ISSUE, nhật ký, cập nhật yêu cầu"]
    S10 --> S11["Lập lại gói đồng bộ của bãi"]
```

Không tạo bản sao dữ liệu gốc: khách, xe, doanh nghiệp, nhân sự đã có thì dùng lại ID; chưa có thì tạo một lần trong bảng dùng chung (`customers`, `vehicles`, `organizations`, `staff`) và các phân hệ khác thấy ngay.

## 6. Cấp thẻ qua vé tháng

Vé tháng vẫn do phân hệ vé tháng quản lý (gia hạn, tạm ngưng, hủy, phí). Khi nhân viên ghi số thẻ hoặc RFID lên vé tháng (tạo, sửa, duyệt yêu cầu, nhập CSV):

```mermaid
flowchart TD
    A["Ghi số thẻ / RFID trên vé tháng"] --> B{"Thẻ có trong kho thẻ?"}
    B -->|Không| L["Giữ cách cũ: cổng nhận LEGACY_PASS_CREDENTIAL, cảnh báo chưa đăng ký kho"]
    B -->|Có| C{"Trạng thái thẻ"}
    C -->|IN_STOCK tại kho bãi| P{"Chính sách bắt buộc duyệt cấp thẻ?"}
    P -->|Không| D["Tự cấp thẻ cho chủ vé (khách hoặc xe), miễn phí, không cọc"]
    P -->|Có| G2["Từ chối lưu vé, hướng dẫn tạo yêu cầu cấp thẻ"]
    D --> E["Quyền MONTHLY_PASS liên kết vé tháng"]
    C -->|ACTIVE, đang phục vụ vé này hoặc cùng chủ thể| F["Liên kết thẻ vào quyền của vé"]
    C -->|IN_STOCK ở kho khác, giữ chỗ, khóa, mất, hỏng, đã đổi, đã hủy, đang cấp cho người khác| G["Từ chối lưu vé, nêu lý do"]
```

Trạng thái quyền liên kết luôn theo vé: vé hủy thì quyền `REVOKED`, vé tạm ngưng thì `SUSPENDED`, quá hạn thì `EXPIRED`. Tại cổng, engine đọc trực tiếp vé tháng nên không lệch dữ liệu.

## 7. Xác thực tại cổng

```mermaid
flowchart TD
    A["Quẹt thẻ / quét QR / camera đọc biển số, eventId duy nhất"] --> R{"eventId đã có?"}
    R -->|Có| R1["Trả lại quyết định cũ, không ghi trùng"]
    R -->|Chưa| B{"Thẻ có trong kho thẻ?"}
    B -->|Không| B1{"Số thẻ trên vé tháng cũ?"}
    B1 -->|Có| B2["Xét vé tháng, cảnh báo chưa đăng ký kho"]
    B1 -->|Không| X1["DENIED CARD_NOT_FOUND"]
    B -->|Có| C{"Thẻ ACTIVE?"}
    C -->|Không| X2["DENIED theo trạng thái: CARD_LOST, CARD_SUSPENDED..."]
    C -->|Có| D{"Lần gán hiệu lực?"}
    D -->|Không| X3["DENIED NO_ACTIVE_ASSIGNMENT"]
    D -->|Có| E{"Quyền gửi xe hợp lệ: bãi, làn, chiều, khu vực, loại xe, lịch, hiệu lực, số lượt"}
    E -->|Không| X4["DENIED NO_ENTITLEMENT / SITE_NOT_PERMITTED / OUTSIDE_SCHEDULE / USAGE_LIMIT..."]
    E -->|Có| F{"Xe trong danh sách cấm?"}
    F -->|Có| X5["DENIED VEHICLE_BLACKLISTED"]
    F -->|Không| G{"Biển số khớp xe của quyền?"}
    G -->|Không khớp, DENY_ON_PLATE_MISMATCH| X6["DENIED PLATE_MISMATCH"]
    G -->|Không khớp hoặc thiếu biển khi bắt buộc| P["PENDING_REVIEW: nhân viên đối chiếu"]
    G -->|Khớp hoặc không bắt buộc| H{"Số xe đang gửi dưới giới hạn?"}
    H -->|Không| X7["DENIED CONCURRENCY_LIMIT"]
    H -->|Có| OK["GRANTED: chiều vào ghi lượt dùng, tăng used_count"]
    P -->|Cho qua, kèm lý do| MO["MANUAL_OVERRIDE, giữ bản ghi gốc"]
    P -->|Từ chối, kèm lý do| X8["DENIED"]
```

Khi xe ra, màn hình thu phí kiểm tra vé tháng trước, sau đó tới quyền gửi xe có `covers_parking_fee = true` theo biển số; có thì phí bằng 0 và phiếu ghi rõ quyền đã dùng (`parking_entitlement`). Thẻ `LOST` hoặc `DESTROYED` không được ghi đè thủ công.

## 8. Báo mất, xác nhận, đổi thẻ

```mermaid
sequenceDiagram
    participant K as Khách hàng / Nhân viên làn
    participant A as Site Admin
    participant H as Hệ thống
    K->>H: Báo mất (mô tả mất ở đâu, khi nào)
    H-->>H: Báo cáo BC-... OPEN, thẻ SUSPENDED ngay, gói đồng bộ có thẻ trong danh sách thu hồi
    A->>H: Xác nhận báo cáo
    H-->>H: Thẻ LOST (quẹt lại bị CARD_LOST)
    A->>H: Đổi thẻ: chọn thẻ mới IN_STOCK trong kho bãi, lý do, phí mất thẻ theo biểu phí
    H-->>H: Đóng lần gán cũ, cấp thẻ mới cùng chủ thể và cùng hạn gán
    H-->>H: Chuyển quyền gửi xe và vé tháng sang thẻ mới, cọc chuyển sang thẻ mới
    H-->>H: Phiếu DT-... nối thẻ cũ với thẻ mới, báo cáo RESOLVED
```

Nếu tìm lại được thẻ trước khi xác nhận: Site Admin bác báo cáo hoặc mở khóa, thẻ trở lại trạng thái trước khi khóa. Thẻ đã `LOST` chỉ Super Admin mở lại được, kèm lý do. Quản trị tự báo mất thì thẻ chuyển `LOST` ngay, không qua bước chờ.

## 9. Thu hồi thẻ và xử lý cọc

```mermaid
flowchart TD
    A["Thu hồi: lý do (hết dịch vụ, khách yêu cầu, nhân viên nghỉ, vi phạm, khác), tình trạng thẻ"] --> B["Đóng mọi lần gán, gỡ thẻ khỏi quyền gửi xe và vé tháng"]
    B --> C{"Tình trạng"}
    C -->|Tốt, nhập kho ngay| D["IN_STOCK tại kho bãi, cấp lại được"]
    C -->|Tốt, chưa nhập kho| E["RETURNED, sau đó Nhập lại kho"]
    C -->|Hỏng| F["DAMAGED"]
    C -->|Thẻ đã báo mất| G["Giữ LOST"]
    D --> H{"Còn cọc HELD?"}
    E --> H
    F --> H
    G --> H
    H -->|Hoàn cọc| I["Phiếu chi âm, cọc REFUNDED"]
    H -->|Giữ lại hoặc không chọn| J["Cọc FORFEITED"]
    H -->|Không có cọc| K["Phiếu TH-..."]
    I --> K
    J --> K
```

## 10. Đổi người sử dụng và gán thêm

- **Đổi người sử dụng** (`/cards/:id/reassign`): chỉ khi thẻ `ACTIVE` và đang có lần gán chính. Đóng lần gán cũ (`REVOKED` kèm lý do), tạo lần gán mới cho chủ thể mới, chọn lại quyền gửi xe (tạo mới, vé tháng, quyền có sẵn hoặc chưa cấp). Thẻ không quay về kho.
- **Gán thêm** (`/cards/:id/assignments`): lần gán `SECONDARY` hoặc `TEMPORARY` (bắt buộc ngày kết thúc) cho thẻ dùng chung, chỉ khi chính sách `ALLOW_SHARED_CARD = true` và chưa vượt `MAX_ACTIVE_ASSIGNMENTS`. Gỡ lần gán phụ bằng `/cards/assignments/:id/revoke`.
- Thẻ gán cho **doanh nghiệp** không tự cho mọi nhân viên dùng; muốn nhân viên dùng thì gán cho nhân viên hoặc xe cụ thể.

## 11. Đồng bộ xuống bãi và chạy offline

```mermaid
sequenceDiagram
    participant LC as Local Core tại bãi
    participant C as Cloud
    Note over C: Thẻ, lần gán hoặc quyền của bãi thay đổi: lập gói mới (version tăng, gói cũ SUPERSEDED)
    LC->>C: GET /local-core/sync/card-snapshot?lotId&knownVersion&knownHash (chứng thực cài đặt)
    C-->>LC: version, hash, valid_until, chính sách offline, danh sách thẻ (dấu vân tay) và danh sách thu hồi
    Note over C,LC: Đã có đúng gói: trả unchanged, chỉ gia hạn valid_until
    LC->>C: POST /local-core/sync/card-snapshot/ack (version, hash, applied)
    C-->>LC: ACKNOWLEDGED, hoặc FAILED nếu sai mã băm, hoặc superseded nếu đã có bản mới
    Note over LC: Mất kết nối: quyết định theo gói còn hạn, quá valid_until thì từ chối thẻ
    LC->>C: Đẩy lượt ra vào khi có mạng (eventId)
    C-->>C: Ghi vào nhật ký chung với lý do OFFLINE_DECISION, không ghi trùng eventId
```

Gói chỉ chứa thẻ và quyền liên quan bãi đó, không chứa UID gốc. Màn hình "Đồng bộ thiết bị" (Site Admin, Đối tác, Super Admin) và "Đồng bộ thẻ xuống Local Core" (Kỹ thuật) cho thấy bãi nào đang chậm, gói nào chờ xác nhận. Lệnh khóa thẻ chỉ được coi là đã tới bãi khi gói chứa lệnh đó được xác nhận.

Hiện trạng: phía Cloud đã đủ (tạo gói, phát gói, xác nhận, nhật ký offline). Bản Local Core đang chạy ở các bãi chưa tự tải và áp dụng gói này; cần phát hành bản Local Core mới (xem README, TQ-91, TQ-92).

## 12. Cổng khách hàng và doanh nghiệp

| Việc | Khách hàng cá nhân | Doanh nghiệp |
|---|---|---|
| Xem thẻ | Thẻ của mình, quyền đi kèm, hạn | Thẻ chung, thẻ nhân viên, thẻ xe của đội xe |
| Yêu cầu thẻ | Cấp mới, cấp thêm, đổi thẻ; chọn bãi, vé tháng liên quan | Thẻ cho từng nhân viên, xe, thẻ chung; nhập nhiều dòng từ CSV |
| Báo mất | Thẻ tạm khóa ngay, bãi xác nhận | Như cá nhân, cho mọi thẻ của doanh nghiệp |
| Lịch sử ra vào | Của thẻ mình | Của mọi thẻ doanh nghiệp |
| Xuất danh sách | (không có) | CSV, chống chèn công thức |
| Kích hoạt thẻ, cấp quyền | Không | Không |
