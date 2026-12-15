# Đánh giá vận hành Photocopy 115

**Quyết định ngày 15/12/2026 — Chưa mở nhận đơn thương mại.** Bản trên Vercel đã được chủ tiệm thử. Chưa có kết quả trên điện thoại thật, đối soát máy in, đo tải hoặc diễn tập khôi phục. Giữ giao diện pixel và tạm dừng tính năng mới. Chủ tiệm sẽ quyết định thời điểm mời 3–5 người thử sau.

## Bằng chứng và việc còn thiếu

| Điều kiện | Bằng chứng hoặc bước tiếp theo |
| --- | --- |
| Bản dựng và kiểm thử | [Lần chạy trên nền b438474](https://github.com/just-mint/photocopy_webapp/actions/runs/49549330260) đạt TypeScript, 72 kiểm thử Vitest và bản dựng. Kiểm tra lại toàn bộ sau khi hợp nhất các PR |
| Không còn lỗi nghiêm trọng | [PR xử lý lỗi vận hành](https://github.com/just-mint/photocopy_webapp/pull/4) sửa kết quả dọn tệp bị cũ và bản xem trước Office quá lớn. [73 kiểm thử và bản dựng đạt trên nhánh sửa lỗi](https://github.com/just-mint/photocopy_webapp/actions/runs/49550154403). Dừng nghiệm thu khi mất tệp, trùng đơn, thu sai hoặc không thể giao đơn |
| Trình duyệt | [PR Playwright](https://github.com/just-mint/photocopy_webapp/pull/3) dùng Chromium giả lập điện thoại và phiên quầy riêng. [Kiểm tra 10 đơn trên giao diện](https://github.com/just-mint/photocopy_webapp/actions/runs/49551742825) |
| Điện thoại, định dạng, thanh toán | Dùng [bảng M1–M10](TEST_PLAN.md) trên iPhone và Android. Đối chiếu PDF, DOCX, PPTX, XLSX, ảnh, bản in, tiền mặt và VietQR |
| Khôi phục, dọn tệp | Kiểm tra bản sao độc lập, khôi phục trên nơi thử, ghi thời gian và dữ liệu bị thiếu. Kiểm tra xóa thật bằng tệp thử trong kho riêng |
| 10 đơn hoàn tất | Ghi đủ 10 lượt liên tục đến khi đã giao và đối soát, gồm cả hai kênh. Chưa có chữ ký nghiệm thu của chủ tiệm |

## Ngân sách 0 đồng/tháng

Đánh giá dưới đây dùng cấu hình do chủ tiệm cung cấp. Chưa kiểm tra hóa đơn, biến môi trường hay mã phiên bản đang phục vụ trên Vercel.

| Phương án | Mức phù hợp và rủi ro |
| --- | --- |
| Vercel Hobby | Next.js đang chạy trên đây. Mục 4 giới hạn gói Hobby cho mục đích cá nhân hoặc phi thương mại. Cần giải quyết điều kiện này trước khi nhận đơn trả tiền. [Điều khoản Vercel](https://vercel.com/legal/terms) |
| Netlify Free | Cho phép dự án thương mại và hỗ trợ Next.js App Router. Gói miễn phí có 300 tín dụng/tháng, không tự nạp. Hết hạn mức có thể khiến mọi trang trong nhóm bị tạm dừng. Ưu tiên thử bằng dữ liệu giả trước khi cân nhắc chuyển. [Quyền thương mại](https://www.netlify.com/platform/) · [Hạn mức](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/credit-based-pricing-plans/) · [Next.js](https://docs.netlify.com/build/frameworks/framework-setup-guides/nextjs/overview/) |
| Render Free | Có thể thử ứng dụng Node.js với Neon và R2. Sau 15 phút không có yêu cầu, dịch vụ ngủ và có thể mất khoảng một phút để khởi động. Nhà cung cấp khuyến cáo tránh dùng cho sản xuất. Chưa xác minh quyền chạy dịch vụ thương mại miễn phí. [Render Free](https://render.com/docs/free) |
| Cloudflare Workers Free | 100.000 yêu cầu/ngày, 10 ms CPU mỗi lần và 128 MB bộ nhớ. Cần thử bộ chuyển đổi Next.js, Sharp, PGlite, xử lý PDF và tác vụ định kỳ. Chưa có bằng chứng phù hợp với tải in hoặc điều khoản áp dụng cho tiệm. [Giới hạn Workers](https://developers.cloudflare.com/workers/platform/limits/) |
| Máy tính sẵn có tại quầy | Có thể thử Node.js trong mạng nội bộ nếu máy hoạt động suốt giờ mở cửa. Phải tính điện, sao lưu và thời gian bảo trì. Đặt từ nhà cần đường truy cập ổn định và phương án dự phòng riêng |

**Giữ nguyên nơi triển khai trong lúc thử.** Chưa có lựa chọn miễn phí nào ở trên được xác minh đáp ứng đồng thời điều kiện thương mại, tốc độ và chức năng hiện có. Chỉ chuyển khi so sánh cùng bộ tệp và số đơn, xác minh điều khoản, thử khôi phục và được chủ tiệm duyệt.

### Cách đánh giá Netlify Free

Với 3.000 đơn/tháng, nếu mỗi khách mở trạng thái 15 phút, chu kỳ 5 giây tạo khoảng 540.000 lượt hỏi trạng thái. Riêng phần đó dùng 108 tín dụng. Bốn lần triển khai chính thức dùng thêm 60, còn 132 cho các trang khác, hàm máy chủ, băng thông, quầy và bảng nhận. Ví dụ 5 GB băng thông và 4 GB-giờ hàm tiêu thêm 140 tín dụng, vượt mức 300. Đây là kịch bản giả định, chưa phải số đo. [Cách tính tín dụng](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/credit-based-pricing-plans/)

Trước khi chuyển, đo ít nhất một ca với cả quầy và bảng nhận mở. Quy đổi ra tháng, tính cả giờ cao điểm và đặt ngưỡng thử 240/300 tín dụng để chừa 20% dự phòng. Kiểm tra tải thẳng R2, xử lý Sharp, liên kết tệp, đăng nhập, callback và lịch dọn. Cần cấu hình lại tác vụ định kỳ vì lịch hiện nằm trong `vercel.json`. Giữ khả năng quay về bản thử nếu dữ liệu không khớp. [Tác vụ định kỳ Netlify](https://docs.netlify.com/build/functions/scheduled-functions/)

## Ước tính tải

50–100 đơn/ngày tương đương 1.500–3.000 đơn trong 30 ngày. Đây là giả định lập kế hoạch. Đo dung lượng gồm tệp gốc và bản chuyển đổi. Công thức gần đúng cho dung lượng trung bình là số đơn/ngày × MB/đơn × số ngày giữ / 1.000.

| Giả định | 50 đơn/ngày | 100 đơn/ngày |
| --- | ---: | ---: |
| 10 MB/đơn, giữ 2 ngày | 1 GB | 2 GB |
| 25 MB/đơn, giữ 3 ngày | 3,75 GB | 7,5 GB |
| 50 MB/đơn, giữ 3 ngày | 7,5 GB | 15 GB |

- R2 Standard có 10 GB-tháng miễn phí mỗi tháng. Đo thêm ảnh hỗ trợ, đơn chưa đóng và số thao tác. Cảnh báo nội bộ ở 80% từng hạn mức. Ngân sách 0 đồng đòi hỏi kiểm tra mức sử dụng thực tế trước khi mở rộng. [Giá R2](https://developers.cloudflare.com/r2/pricing/)
- Đối chiếu giờ tính toán, dung lượng Postgres và lưu lượng truyền ra trên bảng điều khiển Neon. Một tab đơn đang hoạt động hỏi trạng thái mỗi 5 giây, tương đương 720 lần/giờ. Mười tab mở 30 phút tạo khoảng 3.600 lượt, chưa kể quầy và bảng nhận. [Hạn mức Neon](https://neon.com/faqs)
- Mỗi tệp tối đa 100 MB. Tệp gốc tải thẳng lên kho. Xem trước Office giới hạn đầu vào 4 MiB. Kiểm tra đầu ra PDF và tải ZIP nhiều ảnh vì hàm Vercel giới hạn 4,5 MB cho yêu cầu hoặc phản hồi. Khi bản xem trước không dùng được, nhân viên tải bản gốc, kiểm tra định dạng và báo giá. [Giới hạn hàm Vercel](https://vercel.com/docs/functions/limitations)
- Dùng môi trường thử để đo với 1, 5 rồi 10 người gửi trong 10 phút, mỗi người một số thử. Ghi thời gian tải, tạo đơn, cập nhật quầy, tỷ lệ lỗi và mức dùng trước/sau. Kiểm tra riêng giờ cao điểm vì một mạng dùng chung chỉ được gửi 30 đơn/15 phút. Không suy ra năng lực giờ cao điểm từ mức trung bình ngày.

## Khi có sự cố

1. Nhân viên dừng gửi lại nếu chưa rõ đơn đã ghi hay chưa. Tra mã trên quầy, đối chiếu tệp, trạng thái và khoản đã nhận. Gửi lại từ cùng biểu mẫu trong thời hạn một giờ khi cần.
2. Nếu không thể truy cập, ghi tạm mã, thời điểm, quy cách, số tiền và trạng thái giao trên sổ tại quầy. Chủ tiệm đối soát từng dòng trước khi nhập lại để tránh in hoặc thu hai lần.
3. Khi lỗi xuất hiện sau một lần triển khai, quay về bản đã kiểm tra gần nhất sau khi xác nhận tương thích dữ liệu. Khôi phục bản sao cơ sở dữ liệu vào nơi riêng và đối chiếu với kho tệp trước khi chuyển. Tệp đã xóa theo lịch cần được khách gửi lại nếu cần in thêm.
4. Lịch hiện tại chạy 03:00 giờ Việt Nam mỗi ngày. Đơn chưa thanh toán cọc sau 48 giờ bị hủy trong lần chạy kế tiếp. Tệp đủ 24 giờ sau khi đóng đơn và ảnh hỗ trợ đủ 14 ngày mới tới hạn xóa. Kiểm tra các nhóm xóa lỗi và chạy lại. Không xóa tệp của đơn đang in để giải phóng dung lượng.
5. Chỉ mở lại sau khi kiểm tra một đơn thử từ tải tệp đến đối soát và toàn bộ đơn tồn đã có người phụ trách.
