# Photocopy 115 — Windows Print Agent

Công cụ chạy trên máy tính Windows ở quầy để nhận lệnh in từ web Vercel và đẩy thẳng ra 3 máy in song song (không hiện hộp thoại `Ctrl+P`, tự chọn đúng máy in, số bản, 1–2 mặt, cạnh lật duplex, đen trắng/màu, khổ giấy A4/A3/A5, khoảng trang, 2 trang/mặt).

## Cài đặt nhanh (chỉ làm 1 lần duy nhất)

1. **Tạo khóa kết nối trên web**
   - Mở trang chủ quán: `https://<ten-mien-cua-ban>/counter/settings#printers`
   - Bấm **"Tạo khóa kết nối Agent"** → bấm **"Sao chép cấu hình .env"**.

2. **Chạy cài đặt trên máy Windows ở quầy**
   - Mở PowerShell trong thư mục `print-agent`:
     ```powershell
     powershell -ExecutionPolicy Bypass -File .\setup.ps1 -InstallStartup
     ```
     Script sẽ tự cài `pdf-lib`, tự tải + kiểm tra chữ ký số `SumatraPDF 3.5.2`, và tạo Windows Scheduled Task để tự bật cùng Windows.
   - Mở file `print-agent\.env` và dán 2 dòng `APP_URL=...` và `PRINT_AGENT_TOKEN=...` vừa copy.

3. **Kiểm tra kết nối (không tốn giấy)**
   ```powershell
   npm run dry-run
   ```
   Lệnh này chỉ kiểm tra khóa kết nối, liệt kê máy in Windows và kiểm tra `SumatraPDF.exe` — **không bao giờ nhận lệnh in thật của khách**.

4. **Khởi chạy Print Agent & căn đảo 2 mặt**
   - Nháy đúp `start.bat` (những lần bật máy sau sẽ tự chạy ngầm).
   - Quay lại `/counter/settings#printers` → bấm **Làm mới**.
   - Đặt tên dễ nhớ (VD: `Đen trắng 1 (Ricoh)`, `Đen trắng 2 (Ricoh)`, `Máy in màu`), kiểm tra lại **Loại máy**, **Hỗ trợ A3**, **Đảo 2 mặt**, bấm **Lưu cấu hình máy in**.
   - Bấm **"In thử 2 mặt"** trên từng máy Ricoh để kiểm tra mũi tên `DAU TRANG (TOP EDGE)` mặt trước/mặt sau. Nếu mặt sau bị lộn ngược, đổi **Cạnh lật** (`Cạnh dài` ↔ `Cạnh ngắn`) rồi lưu lại.
