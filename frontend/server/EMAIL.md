# Email giao nhiệm vụ và nộp kết quả

Thông báo hai chiều:
- Giao nhiệm vụ: người nhận nhiệm vụ nhận email.
- Nộp kết quả/gửi nghiệm thu: người giao nhiệm vụ nhận email, gồm người nộp,
  tên nhiệm vụ, nội dung kết quả và liên kết xem bài/tệp minh chứng trong web.
  Không đính kèm tệp trực tiếp vào email. Lưu nháp hoặc chỉ cập nhật tiến độ không gửi thư.
  Nếu bị trả lại và nộp lại thì gửi một thông báo cho lần nộp mới.

Mỗi người nhận dùng email trong tài khoản riêng; không cố định vào Gmail cá nhân
của quản trị viên. SMTP_FROM là hộp thư hệ thống dùng chung để gửi.
Quyền giao nhiệm vụ vẫn do cấu hình phân quyền hiện có quyết định (TDV mặc định có quyền;
BGH cần được cấp quyền giao nhiệm vụ). Không tự mở rộng quyền khi thêm email.
Người giao được lưu bằng ID xác thực trong bảng `task_email_assigners` từ lúc tạo
nhiệm vụ, độc lập với email và tên hiển thị. Nhiệm vụ có trước tính năng này không có
ID người giao đáng tin cậy nên không gửi thư nghiệm thu bằng cách đoán tên trong nhật ký.

Backend dùng Nodemailer qua SMTP (tham khảo https://github.com/nodemailer/nodemailer
và https://nodemailer.com/smtp). Người nhận là email trong tài khoản được giao nhiệm vụ.
Quản trị viên cập nhật email thật tại Quản lý tài khoản; địa chỉ thử nghiệm `.local`,
`.invalid`, `.test` không được gửi. Chỉ các nhiệm vụ được tạo sau khi cài tính năng mới
có email; không gửi lại toàn bộ nhiệm vụ cũ.

Đặt cấu hình trong `frontend/.env.local`, không đặt trong biến `VITE_*` hoặc mã giao diện:

```dotenv
APP_PUBLIC_URL=https://quantrikpi-frontend.vercel.app
SMTP_ENABLED=true
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_FROM="QuanTriKPI <dia-chi-gui@gmail.com>"
SMTP_USER=dia-chi-gui@gmail.com
SMTP_PASS=mat-khau-ung-dung
```

Ví dụ trên dành cho tài khoản Gmail hỗ trợ mật khẩu ứng dụng. Với dịch vụ khác,
dùng host và thông tin xác thực do nhà cung cấp cấp. Cổng 587 dùng
`SMTP_SECURE=false` và bắt buộc nâng cấp STARTTLS. Không tắt kiểm tra chứng chỉ TLS.
Không gửi mật khẩu qua chat. Khởi động lại backend sau khi thay đổi cấu hình.
Backend chạy trên máy này, vì vậy SMTP phải cấu hình ở máy này, không phải Vercel.

Email gồm người giao, tên nhiệm vụ, kế hoạch, hạn, ưu tiên, nội dung, sản phẩm
và đường dẫn `/tasks`. Gửi nền mỗi 15 giây, không chặn giao nhiệm vụ.
Hàng đợi SQL Server `task_email_outbox` nằm trong schema ứng dụng, được ghi cùng
giao dịch tạo nhiệm vụ và giữ lại khi máy chủ khởi động lại. Khi SMTP chưa bật,
các email hợp lệ vẫn chờ trong hàng đợi và được gửi sau khi bật.

Mỗi nhiệm vụ có một bản ghi email. Lỗi gửi được thử tối đa 5 lần, giãn cách
1, 2, 4, 8 phút; lần thứ 5 chuyển `failed`. Kiểm tra `status`, `attempts`,
`sent_at`, `last_error` trong bảng để chẩn đoán. Trường hợp tiến trình chết khi
đang gửi, lease hết hạn sau 5 phút; nếu đã đủ 5 lần thì cần kiểm tra thủ công.
SMTP có thể đã nhận thư trước khi mất kết nối, nên việc thử lại vẫn có thể
tạo thư trùng. Không đảm bảo người nhận đã đọc hay thư không vào spam.

Kiểm thử không gửi email thật: `npm run test:email`.

Kiểm tra SMTP thực tế: `npm run test:email:live`. Cần `SMTP_USER` và `SMTP_PASS`
trong `.env.local`; chỉ kiểm tra kết nối/xác thực, không gửi thư.
Để gửi đúng một email thử: `npm run test:email:live -- dia-chi-nhan@example.com`.
Lệnh này không bật worker, không gửi hàng đợi và không thay đổi nhiệm vụ;
có thể kiểm tra trước khi đặt `SMTP_ENABLED=true`.
`SMTP_ACCEPTED` chỉ xác nhận máy chủ chấp nhận thư; người nhận cần kiểm tra
Inbox/Spam để xác nhận nhận thật. Không nhập mật khẩu vào tham số terminal hoặc chat.
