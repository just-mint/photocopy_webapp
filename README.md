# Photocopy 115 — Hệ thống nhận file in & quản lý quầy

Ứng dụng web cho tiệm **Photocopy 115** (tối ưu cho tiệm in gia đình ~100 đơn/ngày): khách quét mã QR gửi file từ xa không cần tài khoản, xem trước cuốn tài liệu 3D lật trang với nội dung PDF thật, theo dõi **Bảng nhận đồ**, thanh toán **VietQR**, và quầy nhân viên quản lý hàng đợi in tức thì.

## Tính năng chính

- **Giao diện Pixel lấy cảm hứng từ toà nhà Photocopy 115**: Canvas pixel-art mặt tiền toà nhà 4 tầng + mái hiên sọc xanh/vàng + đèn cửa tiệm động theo trạng thái mở/nghỉ.
- **Khách gửi file (`/` & `/orders/[id]`)**:
  - Hỗ trợ PDF, `.docx`, `.xlsx`, ảnh `.jpg`/`.png`/`.webp`/`.heic` (gộp nhiều ảnh thành 1 PDF A4 phía máy chủ), tối đa 10 mục/đơn, 100 MB/tệp.
  - **Xem trước bản in 3D (WebGPU / WebGL2)**: Lật trang cong 3D, lazy-render từng trang PDF qua Web Worker (`pdfjs-dist`), đồng bộ màu/đen trắng, 1 mặt / 2 mặt, 2 trang/mặt, khoảng trang, bìa & đóng lò xo.
  - Báo giá tự động theo bậc thang số tờ, sinh mã **VietQR** đặt cọc, thanh tiến trình 4 bước và xác thực 4 số cuối SĐT trên thiết bị lạ.
- **Bảng nhận công khai (`/board`)**: Ẩn thông tin nhạy cảm (`#A012 · Minh · ***456`), tự động cập nhật 5 giây/lần.
- **Quầy nhân viên (`/counter`) & Chủ tiệm (`/counter/reports`, `/counter/settings`)**:
  - Tìm nhanh không dấu theo mã/tên/SĐT/tên file (phím tắt `/`, `Esc`), nút **Copy tóm tắt**, checkbox **Đã in** từng file con (`localStorage`), cảnh báo chờ `> 15 phút`, chuông báo đơn mới.
  - Bảng giá theo bậc số tờ, cấu hình ngân hàng VietQR, in Standee QR tại quầy, tổng kết doanh thu ngày & **Xuất CSV (UTF-8 BOM)** mở thẳng Excel.

---

## Chạy thử trên máy cá nhân (Local Development)

Không cần cài Postgres hay R2 để chạy local — ứng dụng tự dùng **PGlite** (`.data/pglite`) và lưu tệp vào `.data/uploads`:

```bash
npm install
npm run dev
```

Mở http://localhost:3000 (Quầy in tại `/counter`, PIN mặc định: quầy `1234`, chủ tiệm `9999`).

Kiểm tra chất lượng mã nguồn:

```bash
npm run typecheck
npm test
npm run build
```

---

## Deploy lên Vercel (Hobby \$0) + Neon Postgres + Cloudflare R2

### Bước 1: Tạo kho lưu trữ Cloudflare R2 & cấu hình CORS

1. Đăng nhập **Cloudflare Dashboard → R2 Object Storage → Create bucket** (ví dụ `photocopy-115-files`).
2. Trong bucket vừa tạo, vào **Settings → CORS Policy** và dán JSON sau (thay `https://photocopy-115.vercel.app` bằng tên miền Vercel của bạn nếu khác):

```json
[
  {
    "AllowedOrigins": [
      "https://*.vercel.app",
      "http://localhost:3000"
    ],
    "AllowedMethods": [
      "PUT",
      "GET",
      "HEAD"
    ],
    "AllowedHeaders": [
      "*"
    ],
    "ExposeHeaders": [
      "ETag"
    ],
    "MaxAgeSeconds": 3600
  }
]
```

3. Vào **R2 → Manage R2 API Tokens → Create API token** (quyền **Object Read & Write** trên bucket vừa tạo) để lấy:
   - `R2_ACCOUNT_ID`
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
   - `R2_BUCKET_NAME`

### Bước 2: Tạo chuỗi bí mật `SESSION_SECRET` và `CRON_SECRET`

Chạy lệnh sau 2 lần để lấy 2 chuỗi ngẫu nhiên 64 ký tự hex:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Bước 3: Import lên Vercel & gắn Neon Postgres

1. Vào **Vercel → Add New Project → Import Git Repository** (`just-mint/photocopy_webapp`).
2. Trước hoặc ngay sau khi tạo project, vào tab **Storage → Browse Marketplace → Neon (Serverless Postgres)** để tạo database miễn phí và kết nối tự động biến `DATABASE_URL` vào Project (chọn chuỗi **Pooled** có `?sslmode=require`).
3. Vào **Project Settings → Environment Variables** (áp dụng cho **Production** và **Preview**), điền đầy đủ:
   - `DATABASE_URL` (do Neon gắn tự động)
   - `R2_ACCOUNT_ID`
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
   - `R2_BUCKET_NAME`
   - `SESSION_SECRET` (tạo ở Bước 2)
   - `CRON_SECRET` (tạo ở Bước 2 — Vercel tự động gửi `Authorization: Bearer <CRON_SECRET>` khi gọi cron hàng ngày)
   - `INITIAL_COUNTER_PIN` (nên đổi khỏi `1234`)
   - `INITIAL_OWNER_PIN` (nên đổi khỏi `9999`)
4. Bấm **Redeploy** nếu bạn thêm biến môi trường sau lần build đầu tiên.

> **Dọn tệp tự động trên gói Vercel Hobby:** [vercel.json](vercel.json) đã cấu hình gọi `GET /api/cron/cleanup` lúc `0 20 * * *` UTC (**03:00 sáng giờ Việt Nam** mỗi ngày) để hủy đơn quá hạn 48h chưa cọc và xóa tệp nguồn trên R2 sau khi đơn đã đóng >= 24h (giữ lại doanh thu & lịch sử đơn trong Neon Postgres).

### Bước 4: Kiểm tra sau khi Deploy

- [ ] Mở `https://<domain-cua-ban>/api/health` — xác nhận trả về `"ok": true`, `"dbAdapter": "postgres"`, `"storageAdapter": "r2"` và `"warnings": []`.
- [ ] Vào `/counter/settings` (bằng PIN chủ quán) để cấu hình tên ngân hàng, số tài khoản VietQR, mức cọc, bảng giá thực tế và bấm **In Standee QR** dán tại quầy.
- [ ] Thử upload 1 file PDF + 1 bộ nhiều ảnh từ điện thoại, kiểm tra xem trước 3D, nhận mã đơn `#A01`, mở `/counter` tải PDF in và hoàn tất đơn.
