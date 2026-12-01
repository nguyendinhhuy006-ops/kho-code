import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { createTransport } from 'nodemailer';
import { mailConfiguration } from '../server/task-email.ts';

// Does not start the API worker or process pending task notifications.
for (const file of ['.env.local', '.env.sqlserver.local']) if (existsSync(file)) loadEnvFile(file);
const recipient = process.argv[2];
if (recipient && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient)) {
  console.error('Địa chỉ nhận email thử không hợp lệ.');
  process.exit(1);
}
if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
  console.error('CHƯA SẴN SÀNG: thiếu SMTP_USER hoặc SMTP_PASS trong .env.local. Nhập mật khẩu ứng dụng trực tiếp vào tệp, không qua chat. Chưa gửi email.');
  process.exit(1);
}
let transport;
try {
  const config = mailConfiguration({ ...process.env, SMTP_ENABLED: 'true' });
  transport = createTransport(config.options);
  await transport.verify();
  console.log('SMTP_VERIFY_OK: Kết nối và xác thực hộp thư gửi thành công.');
  if (recipient) {
    const result = await transport.sendMail({ from: config.from, to: recipient,
      subject: '[QuanTriKPI] Kiểm tra gửi email thực tế',
      text: 'Đây là email kiểm tra kết nối gửi thư của QuanTriKPI.\n\nNếu bạn thấy email này, vui lòng xác nhận đã nhận được.\nEmail thử không tạo hay thay đổi nhiệm vụ trong hệ thống.',
    });
    if (!result.accepted?.length || result.rejected?.length) throw Object.assign(new Error(), { code: 'RECIPIENT_REJECTED' });
    console.log(`SMTP_ACCEPTED: Máy chủ đã chấp nhận email gửi tới ${recipient}. Hãy kiểm tra hộp thư và Spam để xác nhận đã nhận thật.`);
  } else console.log('Chưa gửi thư. Để gửi một email thử: npm run test:email:live -- dia-chi-nhan@example.com');
} catch (error) {
  const code = typeof error.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : 'SMTP_FAILED';
  console.error(`Kiểm tra Gmail thất bại: ${code}. Không in thông tin xác thực.`);
  process.exitCode = 1;
} finally { transport?.close(); }
