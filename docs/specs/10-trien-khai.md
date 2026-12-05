# 10 · Triển khai & vận hành hệ thống

Code/tệp: `Dockerfile`, `docker-compose.yml`, `deploy/docker-entrypoint.sh`, `deploy/ensure-admin.mjs`, `artifacts/api-server/src/local-core/store.ts`, `docs/TRIEN-KHAI-DOKPLOY.md`.

## Môi trường mục tiêu

Dokploy, gói nhỏ: **1 vCPU, 2 GB RAM, 3 GB ổ đĩa**. Ứng dụng và PostgreSQL 16 trong cùng Docker Compose. Node heap giới hạn 384 MB; pool DB 8 kết nối; Postgres `max_connections=30`, `shared_buffers=128MB`.

## Quy tắc

| Mã | Quy tắc | Hiện trạng |
|---|---|---|
| TK-01 | Khởi động tự áp schema (`drizzle-kit push`), dừng an toàn nếu thay đổi có thể mất dữ liệu. | ✅ |
| TK-02 | Super Admin đầu tiên tạo từ `ADMIN_EMAIL`/`ADMIN_PASSWORD`. | ✅ |
| TK-03 | **Mọi dữ liệu vận hành sống sót qua Deploy lại** (CHUNG-11). | ❌ **GAP-02 (P0)**: SQLite Local Core (`./data/local-core.sqlite` → `/app/data` trong container) không có volume. Mất mỗi lần Deploy: hàng chờ xe ra, hàng đợi đồng bộ, cache quy tắc thẻ. |
| TK-04 | Ở chế độ nhúng (một máy chủ, không có Local Core riêng tại bãi), **PostgreSQL là nguồn sự thật duy nhất** cho xe đang trong bãi; SQLite chỉ dùng khi chạy Local Core thật tại bãi. | ❌ GAP-02: hàng chờ xe ra đọc từ SQLite ngay cả ở chế độ nhúng. |
| TK-05 | Healthcheck `/api/healthz`; log giới hạn 10 MB × 3 tệp. | ✅ |
| TK-06 | Sao lưu PostgreSQL định kỳ ra ngoài máy chủ; có hướng dẫn khôi phục đã thử. | ❌ GAP-23: chưa có cấu hình sao lưu trong compose/hướng dẫn Dokploy. Ổ 3 GB nên cần sao lưu ra nơi khác (S3/Backblaze) và dọn bản cũ. |
| TK-07 | Dung lượng: log, bảng nhật ký (`api_audit_logs`, heartbeat…) có chính sách giữ/dọn để không đầy 3 GB. | ⚠️ Có retention cho heartbeat Local Core; `api_audit_logs` ghi **mọi** thao tác ghi và mọi lần bị từ chối, chưa có dọn định kỳ (GAP-24). |
| TK-08 | Mỗi request không đọc toàn bộ bảng (CHUNG-10). | ❌ GAP-10, GAP-11 |
| TK-09 | Khi Deploy lại cần biết: có đổi schema không, có cần đặt biến môi trường mới không. Mỗi PR ghi rõ mục "Cần Deploy lại?". | ⚠️ Quy ước mới, áp dụng từ bây giờ. |
