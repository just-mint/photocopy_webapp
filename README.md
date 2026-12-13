# Photocopy 115 — Hệ thống nhận file in & quản lý quầy

Ứng dụng web cho tiệm **Photocopy 115** (tối ưu cho tiệm in gia đình ~100 đơn/ngày): khách quét mã QR gửi file từ xa không cần tài khoản, xem trước cuốn tài liệu 3D lật trang với nội dung PDF thật, theo dõi **Bảng nhận đồ**, thanh toán **VietQR**, và quầy nhân viên quản lý hàng đợi in tức thì.

## Tính năng chính

- **Giao diện Pixel lấy cảm hứng từ toà nhà Photocopy 115**: Canvas pixel-art mặt tiền toà nhà 4 tầng + mái hiên sọc xanh/vàng + đèn cửa tiệm động theo trạng thái mở/nghỉ.
- **Trang cổng 2 chế độ (`/` → `/in-truc-tiep` & `/tai-nha`)**: Khách đứng tại tiệm vào thẳng `/in-truc-tiep` không cần đăng nhập; khách **Đặt in tại nhà** đăng nhập tài khoản (SĐT + mật khẩu) để lưu lịch sử đa thiết bị và đặt cọc VietQR nếu vượt ngưỡng.
- **Kiểm tra file thông minh (Pre-flight) & Chừa lề đóng cuốn (`0đ`)**: Quét trang trắng, chữ sát lề gáy (<12mm), gợi ý gộp 2 slide/mặt, tối ưu trang màu ngay trên trình duyệt, đếm slide `.pptx` / trang `.docx` tức thì, và tuỳ chọn **Chừa lề đóng cuốn** (`pdf-lib` tự thu nhỏ & dịch lề gáy trái/phải).
- **PWA cài App & Web Push 2 chiều (`0đ` VAPID)**: Khách nhận thông báo đẩy khi đơn in xong/cập nhật; máy quầy `/counter` nhận báo đẩy + chuông báo ngay khi có đơn mới.
- **Bảo mật vận hành thực tế (`0đ`)**: Ẩn nút `Quầy in` khỏi khách vãng lai; chống dò PIN / chống spam đơn bền vững trong Postgres (thân thiện mạng Wi-Fi chung của tiệm); xác minh **Cloudflare Turnstile CAPTCHA** + khôi phục mật khẩu tự phục vụ bằng OTP 6 số qua **Gmail SMTP**.
- **Khách gửi file (`/in-truc-tiep`, `/tai-nha` & `/orders/[id]`)**:
  - Hỗ trợ PDF, `.docx`, `.pptx`, `.xlsx`, ảnh `.jpg`/`.png`/`.webp`/`.heic` (gộp nhiều ảnh thành 1 PDF A4 phía máy chủ), tối đa 10 mục/đơn, 100 MB/tệp.
  - **Xem trước bản in 3D (WebGPU / WebGL2)**: Lật trang cong 3D, lazy-render từng trang PDF qua Web Worker (`pdfjs-dist`), đồng bộ màu/đen trắng, 1 mặt / 2 mặt, 2 trang/mặt, khoảng trang, bìa & đóng lò xo.
  - Báo giá tự động theo bậc thang số tờ, sinh mã **VietQR** đặt cọc, thanh tiến trình 4 bước và xác thực 4 số cuối SĐT trên thiết bị lạ.
- **Tự động chuyển Word / PPTX / XLSX sang PDF (Gotenberg, tuỳ chọn `0đ`)**: Khi gắn `OFFICE_CONVERTER_URL`, tự chuyển tệp Office sang PDF chuẩn 100% để xem 3D thật và cho phép quầy bấm **`Mở in PDF`** trực tiếp.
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
-   `INITIAL_COUNTER_PIN` (nên đổi khỏi `1234`)
-   `INITIAL_OWNER_PIN` (nên đổi khỏi `9999`)
-   *(Khuyên dùng khi chạy thật, `0đ`)*: `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` (Cloudflare Turnstile CAPTCHA), `GMAIL_USER`, `GMAIL_APP_PASSWORD` (Google App Password 16 ký tự để gửi OTP khôi phục mật khẩu).
4. Bấm **Redeploy** nếu bạn thêm biến môi trường sau lần build đầu tiên.

> **Dọn tệp tự động trên gói Vercel Hobby:** [vercel.json](vercel.json) đã cấu hình gọi `GET /api/cron/cleanup` lúc `0 20 * * *` UTC (**03:00 sáng giờ Việt Nam** mỗi ngày) để hủy đơn quá hạn 48h chưa cọc và xóa tệp nguồn trên R2 sau khi đơn đã đóng >= 24h (giữ lại doanh thu & lịch sử đơn trong Neon Postgres).

### Bước 4: Kiểm tra sau khi Deploy

- [ ] Mở `https://<domain-cua-ban>/api/health` — xác nhận trả về `"ok": true`, `"dbAdapter": "postgres"`, `"storageAdapter": "r2"` và `"warnings": []`.
- [ ] Vào `/counter/settings` (bằng PIN chủ quán) để cấu hình tên ngân hàng, số tài khoản VietQR, mức cọc, bảng giá thực tế và bấm **In Standee QR** dán tại quầy.
- [ ] Thử upload 1 file PDF + 1 bộ nhiều ảnh từ điện thoại, kiểm tra xem trước 3D, nhận mã đơn `#A01`, mở `/counter` tải PDF in và hoàn tất đơn.

---

## (Tuỳ chọn `0đ`) Chuyển đổi Word / PowerPoint / Excel sang PDF chuẩn 100% (Phase 3)

Để khung 3D hiển thị đúng từng trang Word/PPTX/XLSX và nhân viên quầy bấm **Mở in PDF** trực tiếp không cần mở lại Word/PowerPoint, bạn chạy kèm container **Gotenberg**:

1. **Chạy ngay trên PC tại quầy** (cần Docker Desktop):

```bash
docker compose -f docker-compose.gotenberg.yml up -d
```

- Khi chạy web local: thêm `OFFICE_CONVERTER_URL=http://127.0.0.1:3100` vào `.env`.
- Khi nối với web trên Vercel: mở một **Cloudflare Tunnel** miễn phí từ PC quầy trỏ vào `http://127.0.0.1:3100` rồi điền URL tunnel vào biến môi trường `OFFICE_CONVERTER_URL` trên Vercel (hoặc deploy image `gotenberg/gotenberg:8` lên Google Cloud Run free tier).

2. Kiểm tra tại `/api/health`: `"officeConverterConfigured": true` là sẵn sàng. Nếu bỏ trống `OFFICE_CONVERTER_URL`, web vẫn hoạt động bình thường với bộ đếm trang/slide OOXML sẵn có.

---

## (Khuyên dùng `0đ`) Bật CAPTCHA Turnstile & Gmail OTP Quên mật khẩu (Phase 4)

1. **Cloudflare Turnstile (CAPTCHA miễn phí không cần giải đố phức tạp)**:
   - Vào **Cloudflare Dashboard → Turnstile → Add Site** → điền domain Vercel (`*.vercel.app`) để lấy `Site Key` (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`) và `Secret Key` (`TURNSTILE_SECRET_KEY`).
   - Web chỉ bật CAPTCHA ở **Đăng ký tài khoản** và **Quên mật khẩu** để khách quét QR **Đặt in trực tiếp** tại tiệm vẫn gửi đơn cực nhanh.
2. **Gmail SMTP App Password (miễn phí 500 mail/ngày, chạy thẳng trên đuôi `.vercel.app`)**:
   - Bật **Xác minh 2 bước (2-Step Verification)** trên tài khoản Gmail của tiệm → vào **Mật khẩu ứng dụng (App Passwords)** tạo 1 mật khẩu 16 ký tự.
   - Điền `GMAIL_USER` và `GMAIL_APP_PASSWORD` vào `.env` hoặc Vercel Environment Variables.
3. **Truy cập Quầy in**: Giao diện khách không còn hiện nút `Quầy in`; nhân viên mở thẳng `/counter` bằng bookmark hoặc cài thành PWA riêng trên máy quầy.
