# Nhánh `deploy-prebuilt` (tự sinh, không sửa tay)

Nhánh này do GitHub Actions (`.github/workflows/prebuilt-deploy.yml`) build và đẩy lên mỗi khi
nhánh code chính có commit mới. Nó chứa sẵn API, portal và công cụ áp schema đã build, cùng
`Dockerfile` chỉ chép file, nên máy build của hosting không cần tải thư viện từ internet.

- Commit nguồn: xem file `SOURCE_COMMIT`.
- Cấu hình hosting: Git Source → branch `deploy-prebuilt`, build bằng Dockerfile ở thư mục gốc.
- Biến môi trường giữ nguyên như trước (`DATABASE_URL`, `SESSION_SECRET`…).
