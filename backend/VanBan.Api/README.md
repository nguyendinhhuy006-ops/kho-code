# VanBan API (.NET 10)

API ASP.NET Core sử dụng PostgreSQL Neon. `Controllers` nhận HTTP, `Services` kiểm tra nghiệp vụ và `VanBan.Repositories` đọc, ghi qua EF Core. Vite chuyển toàn bộ `/api` đến API này theo mặc định.

| Phương thức | Đường dẫn | Tác dụng |
| --- | --- | --- |
| GET | `/api/health` | Kiểm tra kết nối PostgreSQL |
| GET | `/api/session` | Tải phiên và dữ liệu theo quyền |
| GET | `/api/v1/me` | Xem thông tin người dùng hiện tại |
| POST | `/api/auth/login`, `/api/auth/logout`, `/api/auth/password` | Đăng nhập, đăng xuất và đổi mật khẩu |
| GET | `/api/v1/plans`, `/api/v1/plans/{id}` | Tìm kiếm và xem kế hoạch |
| POST | `/api/v1/plans` | Tạo kế hoạch |
| PUT | `/api/v1/plans/{id}` | Cập nhật kế hoạch |
| POST | `/api/v1/plans/{id}/submit`, `/api/v1/plans/{id}/review` | Trình kế hoạch và ghi quyết định duyệt |
| DELETE | `/api/tasks/{id}` | Xóa mềm nhiệm vụ |
| POST | `/api/commands` | Thay đổi nhiệm vụ, chỉ tiêu, quyền, tài khoản và danh mục |
| GET | `/api/tasks/{id}/attachments`, `/api/indicators/{id}/attachments`, `/api/evidence/{id}` | Xem danh sách hoặc tải tệp minh chứng |
| POST | `/api/tasks/{id}/result`, `/api/indicators/{id}/result` | Lưu kết quả và tệp minh chứng |

## Cách `DefaultConnection` kết nối database

`appsettings.json` có khóa `ConnectionStrings:DefaultConnection`. `Program.cs` đọc giá trị bằng `builder.Configuration.GetConnectionString("DefaultConnection")`, cấu hình Npgsql/EF Core rồi đăng ký `VanBanDbContext` trong dependency injection. Khi controller cần dữ liệu, luồng là `SessionController → WorkspaceService → CurrentUserService / Repository → VanBanDbContext → PostgreSQL`.

Không lưu mật khẩu database trong Git. Đặt connection string cục bộ bằng User Secrets:

```powershell
cd backend/VanBan.Api
dotnet user-secrets set "ConnectionStrings:DefaultConnection" "Host=YOUR_NEON_HOST;Port=5432;Database=YOUR_DATABASE;Username=YOUR_USERNAME;Password=YOUR_PASSWORD;SSL Mode=VerifyFull"
```

Hoặc đặt biến môi trường `ConnectionStrings__DefaultConnection`. Lấy Host, Database, Username và Password trong màn hình Connect của Neon rồi điền vào định dạng Npgsql ở trên. `Program.cs` gán `SearchPath` theo `DATABASE_SCHEMA` (mặc định `public`). Đặt cùng giá trị này bên Node và .NET để cả hai đọc đúng bảng `state` và `sessions`.

Tham khảo [cấu hình chuỗi kết nối EF Core](https://learn.microsoft.com/ef/core/miscellaneous/connection-strings) và [Repository Pattern trong ứng dụng ASP.NET Core](https://learn.microsoft.com/dotnet/standard/modern-web-apps-azure-architecture/work-with-data-in-asp-net-core-apps).

## Chạy

```powershell
dotnet restore
dotnet run --launch-profile https
```

Profile `https` mở API tại `https://localhost:7223`. `GET /api/health` báo trạng thái kết nối PostgreSQL. `POST /api/auth/login` tạo cookie `quantrikpi_session` cho các yêu cầu tiếp theo và kiểm tra được mật khẩu scrypt đã lưu từ ứng dụng cũ.

## Migration

Migration dùng `CREATE TABLE IF NOT EXISTS` để giữ dữ liệu của các bảng state, phiên, thông tin xác thực và minh chứng hiện có. Migration tạo cấu trúc bảng. Để đăng nhập, schema cần dữ liệu ứng dụng và tài khoản đã nhập từ bản hiện có. Ứng dụng khởi động độc lập với thao tác migration. Cấu hình `DefaultConnection` và `DATABASE_SCHEMA` đúng schema rồi chạy:

```powershell
dotnet ef database update
```

Migrations history của EF Core nằm trong schema đang chọn. `VanBanDbContextModelSnapshot` ghi lại ánh xạ bảng `state` và `sessions` để EF Core so sánh khi tạo migration tiếp theo. Dữ liệu nghiệp vụ tiếp tục lưu trong cột JSONB của bảng `state`.

Dùng `dotnet ef migrations script` để xem SQL của chuỗi migration. ID migration đầu dùng timestamp 12 chữ số và được giữ để tương thích với những schema có thể đã ghi ID này vào lịch sử. EF CLI báo lỗi nếu truyền ID đó làm mốc đích cụ thể.

## Tương thích dữ liệu hiện hữu

Các thao tác ghi state dùng cùng advisory lock với backend Node cũ để đồng bộ cập nhật trên PostgreSQL. API kế hoạch kiểm tra quyền, trạng thái và version. Tải lên minh chứng lưu tệp, kết quả và audit log trong cùng giao dịch. Các bài kiểm thử tương thích và công cụ di trú cũ vẫn nằm ở `frontend/server` và `frontend/scripts`.

Worker gửi email chạy trong ASP.NET Core khi đặt `SMTP_ENABLED=true`. Đặt `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USER`, `SMTP_PASS` và `APP_PUBLIC_URL` trong môi trường chạy. Dùng `SMTP_SECURE=true` cho kết nối TLS trực tiếp. Worker yêu cầu STARTTLS khi dùng chế độ còn lại. Khi tắt SMTP, luồng nghiệp vụ vẫn chạy.

Địa chỉ API nằm trong `frontend/api.config.ts`. `frontend/vite.config.ts` dùng địa chỉ đó để chuyển tiếp yêu cầu cùng origin. Khi triển khai frontend, cấu hình reverse proxy phục vụ `/api` trên cùng origin và giữ Host để API đối chiếu header Origin.
