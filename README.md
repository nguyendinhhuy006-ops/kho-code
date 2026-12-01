# QuanTriKPI — bản source để review

Ứng dụng dùng React, TypeScript và Tailwind ở frontend, ASP.NET Core .NET 10 ở backend, và PostgreSQL trên Neon.

- [Source ASP.NET Core và cấu hình DefaultConnection](backend/VanBan.Api/README.md)
- [Hướng dẫn chạy local](t%C3%A0i%20li%E1%BB%87u/huong-dan/chay-du-an.md)
- [Cấu hình địa chỉ backend](frontend/api.config.ts) và [HTTP client](frontend/src/api/http.ts)

Vite chuyển toàn bộ /api đến ASP.NET Core tại https://localhost:7223 theo mặc định. Source Node trong frontend/server hỗ trợ đối chiếu và công cụ chuyển đổi dữ liệu cũ. Thư mục backend/VanBan.Api là dự án ASP.NET Core đang dùng.
