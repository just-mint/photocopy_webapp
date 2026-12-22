# Kế hoạch kiểm thử Photocopy 115

Ghi phiên bản Git, ngày giờ Việt Nam, trình duyệt, thiết bị và người thực hiện. Mỗi dòng dùng một trạng thái **Chưa chạy**, **Đạt**, **Lỗi** hoặc **Bị chặn**. Chỉ đánh dấu Đạt khi có kết quả quan sát được.

## Chạy tự động

Dùng Node.js 24 trên nhánh có bộ kiểm thử trình duyệt. Từ thư mục gốc của một bản sao sạch, chạy lần lượt các lệnh sau.

```sh
npm ci
npm run typecheck
npm test -- --maxWorkers=2 --minWorkers=1
npm run build
npx playwright install --with-deps chromium
npm run test:e2e
```

Đặt SESSION_SECRET riêng cho bản dựng thử. GitHub Actions tự đặt giá trị cho bước dựng. Playwright dựng một bản sao tạm, chạy ở 127.0.0.1 cổng 3185, dùng PGlite, tệp cục bộ và dữ liệu mô phỏng. Bộ thử từ chối dùng lại máy chủ đang chạy. Ảnh lỗi nằm trong test-results khi chạy tại máy. Xem [hướng dẫn CI Playwright](https://playwright.dev/docs/ci-intro).

| Luồng Chromium | Dấu hiệu đạt |
| --- | --- |
| Đơn tại quầy | PDF 4 trang A4 đen trắng hai mặt có giá 1.000đ theo bảng mặc định. Quầy chuyển sang in, báo xong, hiện trên bảng nhận và ghi đúng tiền mặt trong báo cáo |
| Khách tự hủy | Hủy trước khi in, trạng thái cuối là Đã hủy |
| Mất phản hồi | Sau khi máy chủ ghi đơn, ngắt phản hồi. Gửi lại trong cùng biểu mẫu trả đúng mã nội bộ và chỉ xin đường dẫn tải lên một lần |
| Đặt từ nhà | Tạo tài khoản thử. PDF 250 trang hai mặt tương ứng 125 tờ × 400đ, đạt ngưỡng cọc 50.000đ |
| 10 lượt liên tiếp | Mười mã đơn và mã lấy đơn riêng biệt. Playwright bấm các nút trên giao diện quầy để xác nhận in và giao. Báo cáo có 5 đơn tiền mặt và 5 đơn VietQR, mỗi đơn 1.000đ |

## Nghiệm thu tại tiệm

Dùng môi trường thử riêng, tệp tự tạo, tài khoản thử và dữ liệu thanh toán mô phỏng. Ghi kết quả độc lập cho Safari trên iPhone và Chrome trên Android. Chuỗi tự động dùng PDF tạo sẵn, thao tác quầy trong trình duyệt và thanh toán mô phỏng. Đợt nghiệm thu cần có bản in vật lý, nhân viên thao tác trên giao diện và đối soát thực tế bằng đơn thử.

| Mã | Cách thử | Kết quả cần thấy |
| --- | --- | --- |
| M1 | Quét QR, xoay màn hình, mở bàn phím, chọn tệp, đổi số bản và trang | Nút gửi luôn truy cập được, không che lỗi hoặc giá. Dùng bàn phím ngoài kiểm tra thứ tự Tab và tiêu điểm |
| M2 | Gửi PDF 5 trang hai mặt, 2 bản, giá mặc định | Mỗi bản gồm 2 tờ hai mặt và 1 tờ một mặt. Tổng 3.400đ làm tròn thành 3.000đ. Đối chiếu bản in và số tiền |
| M3 | Chọn 30 ảnh nhỏ và 1 PDF. Đổi thứ tự ảnh. Thử tệp rỗng, PDF lỗi, trang vượt giới hạn | Ảnh đúng thứ tự, PDF riêng. Tệp lỗi có thông báo, không sinh đơn sai |
| M4 | Mở DOCX, PPTX và XLSX có dấu tiếng Việt. Thử khi dịch vụ chuyển đổi hoạt động và khi ngừng | So trang, phông và vùng in với bản gốc. Khi thiếu bản xem trước, nhân viên mở tệp gốc, xác nhận giá và bố cục trước khi in |
| M5 | Đăng ký, đăng xuất, đăng nhập lại, quên mật khẩu bằng hộp thư thử, mở đơn từ thiết bị thứ hai | Nhận mã, đổi mật khẩu thành công và thấy đơn của tài khoản. Kiểm tra CAPTCHA và thư thật trong môi trường thử có kết nối |
| M6 | Đơn từ xa dưới, bằng và trên ngưỡng cọc. Mô phỏng xác nhận cọc, tiền mặt và VietQR | So số tiền và nội dung QR. Chỉ ghi doanh thu một lần lúc giao. Đơn hủy không cộng doanh thu. Đơn qua ngày thuộc ngày giao theo giờ Việt Nam |
| M7 | Mất mạng lúc tải lên và sau khi gửi. Thử hủy khi nhân viên vừa bắt đầu in | Không gửi trùng, chỉ một chuyển trạng thái hợp lệ. Kiểm tra mã hiện có trước khi gửi lại sau khi đóng trang hoặc hết hạn phiên tải |
| M8 | Mở hai phiên khách và quầy. Báo đã in, nhận thông báo, tải tệp, in, giao | Bảng nhận cập nhật, quầy tải đúng tệp, bản in khớp tùy chọn. Thử cả khi tắt thông báo |
| M9 | Tạo dữ liệu thử quanh mốc 48 giờ chờ cọc, 24 giờ sau đóng đơn và 14 ngày ảnh hỗ trợ. Mô phỏng lỗi xóa rồi chạy lại | Giữ đơn đã cọc và đơn đang chờ in. Dọn đúng đối tượng đến hạn, báo nhóm lỗi, thử lại thành công, giữ lịch sử và doanh thu |
| M10 | Khôi phục bản sao dữ liệu thử vào nơi trống. Đối chiếu danh sách đơn, tệp đang xử lý và báo cáo | Ghi thời gian khôi phục, số bản ghi thiếu và cách xử lý tệp thất lạc. Chưa đạt nếu còn sai lệch chưa giải thích |
| M11 | Cài `print-agent` trên PC Windows thật, chạy `--dry-run`, in tờ hiệu chỉnh 2 mặt, in thử đơn 1 mặt, 2 mặt và 2 trang/mặt. Ngắt mạng hoặc rút giấy/tắt agent giữa chừng | Máy in hiện đúng online/offline, bản in vật lý đúng chiều đảo mặt và số bản (xác nhận trực tiếp trên khay giấy vì mã thoát SumatraPDF không thay thế kiểm tra giấy ra). Khi agent tắt đột ngột lúc đang đẩy lệnh, khởi động lại báo `unknown`, không tự in trùng |
| M12 | Mở chat hỗ trợ đồng thời trên điện thoại khách và `/counter/support`. Gửi chữ + ảnh, ngắt mạng rồi gửi lại, sửa tin nhắn khi đang gửi, và gửi 2 tin giống hệt liên tiếp | Tin nhắn hiện đúng thứ tự, trạng thái chưa đọc/đã đọc khớp hai phía, Web Push đánh thức khi ẩn tab. Gửi lại khi mất mạng không nhân đôi; sửa nội dung không gây lỗi 409; 2 tin giống nhau có chủ đích đều được gửi |

## Biên bản 10 đơn liên tiếp

Chạy lại chuỗi từ đầu sau lỗi chặn. Dùng cả hai điện thoại, ít nhất một đơn mỗi định dạng, hai kênh đặt in và hai cách thanh toán. Ghi mã thử thay cho thông tin cá nhân.

| Lượt | Máy, loại tệp, mã | Giá dự kiến / đã thu | Bản in, giao, báo cáo | Kết quả |
| --- | --- | --- | --- | --- |
| 1 | | | | Chưa chạy |
| 2 | | | | Chưa chạy |
| 3 | | | | Chưa chạy |
| 4 | | | | Chưa chạy |
| 5 | | | | Chưa chạy |
| 6 | | | | Chưa chạy |
| 7 | | | | Chưa chạy |
| 8 | | | | Chưa chạy |
| 9 | | | | Chưa chạy |
| 10 | | | | Chưa chạy |

Nếu có lỗi, ghi các bước tái hiện, kết quả mong đợi, kết quả thực tế, ảnh đã che dữ liệu cá nhân và mã commit sửa lỗi. Hoãn mời bạn bè đến khi chủ tiệm quyết định.
