# Lộ trình phát triển kỹ thuật — Photocopy 115

Tài liệu này ghi lại các giai đoạn đã thống nhất để nâng cao chiều sâu công nghệ & trải nghiệm cho hệ thống đặt in **Photocopy 115**.

---

## Nguyên tắc kiến trúc xuyên suốt

- **Chi phí vận hành `0đ`**: Ngân sách là 0 đồng/tháng. Cần xác minh quyền sử dụng thương mại và hạn mức trước khi nhận đơn thật. Xem [đánh giá vận hành](PRODUCTION_READINESS.md).
- **Bảo toàn giao diện hiện tại**: Giữ nguyên cảnh **Pixel toà nhà Photocopy 115** và khung **3D Booklet** hiện tại; tập trung nâng cấp logic thông minh, tốc độ và tự động hoá.
- **Không cản trở luồng đặt in**: Mọi phân tích trước khi in chỉ hiển thị gợi ý sửa nhanh **1-chạm**, tuyệt đối không chặn khách gửi đơn.

---

## Phase 1 — Kiểm tra lỗi file thông minh (Pre-flight Check) & Đếm trang Office tức thì ✓ Đã hoàn thành

> Mục tiêu: Phân tích kỹ thuật `0đ` 100% trên trình duyệt kết hợp xác thực server, giúp khách tránh in nhầm trang trắng/mất lề/tốn tiền màu oan và hỗ trợ PowerPoint `.pptx`.

1. **Bộ quét Pre-flight PDF bằng `pdfjs` Web Worker & Tính năng Chừa lề đóng cuốn (`src/components/print-preview/pdf-preflight.ts`, `src/domain/preflight.ts`, `src/server/pdf-bundler.ts`)**
   - **Phát hiện trang trắng thừa**: Quét mật độ mực từng trang → gợi ý nút **1-chạm** tự loại trang trắng khỏi khoảng trang (`pageRange`).
   - **Tính năng riêng "Chừa lề đóng cuốn" (`bindingGutter`)**: Mặc định TẮT để không ảnh hưởng tệp nhỏ (<10 tờ) hoặc bấm kim góc; khi khách bật cho sách đóng cuốn băng keo/lò xo dày, server tự dùng `pdf-lib` thu nhỏ nhẹ (~94%) và dịch lề gáy trái/phải chuẩn theo in 1 hoặc 2 mặt để quầy tải bản PDF sẵn sàng in ngay. Pre-flight chỉ gợi ý bật khi cuốn dày từ 10 tờ trở lên đóng cuốn có chữ sát mép gáy.
   - **Nhận diện Slide ngang & trang Ngang/Dọc lẫn lộn**: Gợi ý gộp `2 trang/mặt` cho file slide/ngang (kèm số tiền tiết kiệm dự kiến) hoặc nhắc quầy lưu ý xoay trang nếu có trang ngang xen kẽ.
   - **Tối ưu chi phí in màu**: Khi khách chọn *In màu*, báo rõ tỷ lệ trang thực sự có màu để gợi ý chuyển sang *Đen trắng* hoặc ghi chú chỉ in màu đúng các trang cần thiết.

2. **Hỗ trợ `.pptx` & Đọc cấu trúc OOXML Office không phụ thuộc server ngoài (`src/domain/office-metadata.ts`)**
   - Mở rộng nhận tệp `.pptx` cùng `.docx`, `.xlsx` tại `src/domain/files.ts`.
   - Đọc trực tiếp PKZIP Central Directory + `DecompressionStream("deflate-raw")` để lấy số slide từ `ppt/presentation.xml` / `ppt/slides/slide*.xml` và số trang từ `docProps/app.xml` / `word/document.xml` (cả trên trình duyệt lẫn `src/server/orders.ts`).

---

## Phase 2 — PWA cài như App & Web Push Notification 2 chiều ✓ Đã hoàn thành

> Mục tiêu: Biến web thành ứng dụng cài được trên điện thoại & gửi thông báo đẩy miễn phí theo chuẩn VAPID (`0đ`).

1. **Progressive Web App (PWA)**
   - Bổ sung `manifest.webmanifest`, bộ icon Pixel Photocopy 115 và Service Worker (`public/sw.js`).
   - Cho phép khách cài đặt lên màn hình chính (Android/Desktop/iOS) để theo dõi đơn nhanh.

2. **Web Push Notification 2 chiều (`web-push` VAPID)**
   - Lưu Push Subscription vào Neon Postgres (`push_subscriptions`).
   - **Phía Khách hàng** (áp dụng cho cả *Đặt in tại nhà* lẫn *Đặt in trực tiếp* khi người dùng bấm bật thông báo): Nhận thông báo ngay cả khi khoá màn hình lúc đơn chuyển sang `Đã in xong · Mời nhận`, `Chờ đặt cọc` hoặc có ghi chú từ quầy.
   - **Phía Máy Quầy (`/counter`)**: Nhận Web Push kèm chuông báo khi có đơn mới gửi tới dù nhân viên đang thu nhỏ trình duyệt.

---

## Phase 3 — Chuyển đổi Word / PPTX / XLSX sang PDF chuẩn 100% ✓ Đã hoàn thành

> Mục tiêu: Khắc phục giới hạn 250MB của Vercel Serverless bằng microservice chuyển đổi độc lập `0đ`.

1. **Tích hợp Gotenberg / LibreOffice Worker qua `OFFICE_CONVERTER_URL` (`src/server/office-converter.ts`, `src/app/api/office/preview-pdf/route.ts`, `docker-compose.gotenberg.yml`)**
   - Kết nối tới container **Gotenberg** (LibreOffice Docker miễn phí chạy trên Google Cloud Run free tier hoặc chạy ngay trên PC tại quầy qua Cloudflare Tunnel).
   - Tự động chuyển file `.docx`, `.pptx`, `.xlsx` sang bản PDF chuẩn font & phân trang 100%, xem trước từng trang thật trên khung 3D + Pre-flight đầy đủ, và lưu vào kho lưu trữ (hỗ trợ luôn **Chừa lề đóng cuốn**) để quầy bấm `Mở in PDF` trực tiếp.

---

## Phase 4 — Hoàn thiện vận hành & Bảo mật thực tế (Go-Live Hardening) ✓ Đã hoàn thành

> Mục tiêu: Đưa hệ thống lên môi trường thật an toàn với chi phí `0đ`, bảo vệ dữ liệu quầy và cho phép khách tự khôi phục tài khoản.

1. **Ẩn Quầy in khỏi giao diện khách (`src/components/ShopPublicHeader.tsx`)**
   - Gỡ nút `Quầy in` khỏi thanh tiêu đề khách hàng; chỉ hiển thị nút nhỏ `Về Quầy in` khi trình duyệt đang có phiên đăng nhập nhân viên Quầy hợp lệ.

2. **Chống spam & Chống dò mã lưu bền vững trong Postgres (`src/auth/db-rate-limit.ts`, `src/db/schema.ts`, `src/server/cleanup.ts`)**
   - Lưu bucket đếm giới hạn vào bảng `rate_limit_buckets` trong Postgres để không bị mất trạng thái giữa các hàm Serverless: khoá 15 phút sau 5 lần sai PIN/4-số-cuối/OTP, đồng thời giới hạn `5 đơn / 10 phút / SĐT` và `30 đơn / 15 phút / IP` (tương thích nhiều khách dùng chung Wi-Fi tiệm).

3. **Cloudflare Turnstile CAPTCHA & Gmail SMTP OTP (`src/server/turnstile.ts`, `src/server/gmail-smtp.ts`, `src/server/customer-auth.ts`)**
   - Bắt buộc Email khôi phục khi đăng ký + tích hợp Turnstile CAPTCHA ở Đăng ký & Quên mật khẩu (`Đặt in trực tiếp` giữ nguyên không vướng CAPTCHA).
   - Khách tự đổi mật khẩu/Email trong `/tai-nha`, hoặc tự nhận mã OTP 6 số gửi qua **Gmail SMTP** (hiệu lực 10 phút) để đặt lại mật khẩu khi quên.

---

## Phase 4.5 — Nâng cấp vận hành quầy, Xem trước 3D & Hỗ trợ Realtime ✓ Đã hoàn thành

> Các hạng mục bổ sung trước mốc Code Freeze (PR #13–#15 và chủ đề Tết 2027), đóng băng tính năng sau giai đoạn này để tập trung nghiệm thu Giai đoạn 5.

1. **Tự động xoay khổ giấy 3D & Giao diện Pixel Tết 2027 (PR #13, `style/tet-pixel`)**
   - Đọc kích thước thực của toàn bộ trang PDF đã chọn, tự đóng khung booklet ngang/dọc trên 3D và giữ góc xoay của người dùng.
   - Bổ sung chủ đề Pixel Tết 2027 đồng bộ với cảnh toà nhà Photocopy 115.

2. **In trực tiếp từ Quầy qua Windows Print Agent (PR #14, `print-agent/`, `src/server/print-dispatch.ts`)**
   - Hàng đợi điều phối lệnh in (`print_dispatches`), cấu hình nhiều máy in tại `/counter/settings#printers`, tự kiểm tra trùng lặp, hiệu chỉnh lề đảo mặt 2 mặt (`test-sheet.mjs`) và dàn 2 trang/mặt (`impose-2up.mjs`).
   - Windows Print Agent (`agent.mjs`, `runtime.mjs`) hỗ trợ nhật ký phục hồi khi tắt đột ngột, timeout chủ động cho API/tải PDF và cách ly lỗi vĩnh viễn sang dead-letter.

3. **Chat hỗ trợ Realtime 2 chiều & Trạng thái đã đọc (PR #15, `src/domain/support-sync.ts`, `src/server/support.ts`)**
   - Đồng bộ phần tin nhắn mới theo số thứ tự (`seq`), trạng thái đã đọc hai phía, chống gửi trùng (`clientMessageId` gắn theo fingerprint bản nháp) và đánh thức qua Web Push.

---

## Giai đoạn 5 — Kiểm tra trước khi nhận đơn thật

Ưu tiên khách dùng điện thoại. Giữ giao diện pixel hiện tại và tạm dừng thêm tính năng. Bản đã triển khai mới được chủ tiệm dùng thử. Mức 50–100 đơn/ngày là giả định để lập kế hoạch.

| Thứ tự | Người phụ trách | Công việc | Điều kiện hoàn thành |
| --- | --- | --- | --- |
| 1 | Kỹ thuật | Kiểm tra từng thay đổi nhỏ theo [kế hoạch kiểm thử](TEST_PLAN.md) | TypeScript, Vitest, bản dựng và Playwright đều đạt trên cùng phiên bản |
| 2 | Kỹ thuật | Khắc phục lỗi chặn đặt in, tính tiền, giao đơn hoặc dọn tệp | Có bằng chứng kiểm tra lại từng lỗi và không còn lỗi nghiêm trọng đã biết |
| 3 | Chủ tiệm và nhân viên | Kiểm tra thiết bị thật, tệp Office, máy in, thanh toán mô phỏng và khôi phục | Điền đầy đủ bảng nghiệm thu trên Android và iPhone |
| 4 | Chủ tiệm | Đối chiếu điều khoản, chi phí và mức sử dụng theo [đánh giá vận hành](PRODUCTION_READINESS.md) | Nơi chạy cho phép kinh doanh, phù hợp ngân sách và có cách phục hồi khi gián đoạn |
| 5 | Chủ tiệm | Quyết định thời điểm mời 3–5 người dùng thử | Đang hoãn theo yêu cầu của chủ tiệm. Chỉ mời sau khi chủ tiệm xác nhận lại |
| 6 | Chủ tiệm | Duyệt mở nhận đơn | 10 đơn liên tiếp hoàn tất đúng quy trình, không mất hoặc trùng đơn, sai giá hay thiếu tệp |

Khi phát hiện lỗi nghiêm trọng, dừng đợt thử, ghi mã đơn thử và phiên bản, sửa trên nhánh riêng rồi chạy lại từ đầu. Không đưa dữ liệu khách thật vào báo cáo.
