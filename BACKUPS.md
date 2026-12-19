# Sao lưu PostgreSQL

Mặc định tắt. Không sao lưu PGlite, tệp R2 hoặc biến môi trường. Dữ liệu đã xóa trong ứng dụng có thể còn trong bản sao tối đa 7 ngày.

1. Tạo khóa GPG hỗ trợ mã hóa trên máy chủ quán. Giữ khóa riêng và mật khẩu ngoài GitHub. Chỉ lưu khóa công khai dạng ASCII từ `gpg --armor --export FINGERPRINT` vào Actions variable `BACKUP_PUBLIC_KEY`.
2. Đặt Actions secret `BACKUP_DATABASE_URL` bằng chuỗi kết nối trực tiếp có TLS cho tài khoản chỉ đọc đủ quyền sao lưu, không qua pool. Máy chủ cần tương thích pg_dump 18.
3. Kiểm tra hạn mức miễn phí Actions, lưu lượng và dung lượng cho 7 bản nén cùng các lần chạy lại. Giới hạn chi phí ở 0 đồng. Nếu kho công khai, người khác có thể tải bản mã hóa.
4. Sau khi hợp nhất, đặt Actions variable `BACKUPS_ENABLED` thành `true`. Chạy Actions → Database backup → Run workflow trên main. Theo dõi kết quả hằng ngày. Lịch dự kiến 04 giờ 37 giờ Việt Nam, có thể trễ. Mỗi bản hết hạn sau 7 ngày. Đặt biến thành `false` để dừng.

## Khôi phục

Tải và giải nén artifact trước sự cố. Dùng máy có khóa riêng và PostgreSQL 18. Tạo cơ sở dữ liệu trống cách ly, đặt RESTORE_URL trỏ tới đó và kiểm tra đích trước khi chạy Bash.

```bash
set -euo pipefail
gpg --decrypt shop.dump.gpg | pg_restore --list > /dev/null
gpg --decrypt shop.dump.gpg | pg_restore --exit-on-error --single-transaction --no-owner --no-privileges --dbname="${RESTORE_URL:?}"
```

Kiểm tra số đơn, doanh thu và liên kết tệp. Cấp lại quyền ứng dụng. Đối soát đơn mới phát sinh và chờ chủ quán duyệt trước khi chuyển kết nối. Giữ cơ sở dữ liệu cũ để quay lại. Cần diễn tập khôi phục thành công trước khi dựa vào bản sao.
