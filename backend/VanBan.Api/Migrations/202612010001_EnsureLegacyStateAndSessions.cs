using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using VanBan.Repositories;

namespace VanBan.Api.Migrations;

[DbContext(typeof(VanBanDbContext))]
[Migration("202612010001_EnsureLegacyStateAndSessions")]
public sealed class EnsureLegacyStateAndSessions : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // Các bảng này đã thuộc về ứng dụng hiện tại. Tạo có điều kiện để migration
        // dùng được trên schema mới và không ghi đè bảng/dữ liệu đã tồn tại.
        migrationBuilder.Sql("""
            CREATE TABLE IF NOT EXISTS state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                json JSONB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                expires BIGINT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);
            CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires);
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // Không xóa bảng hoặc dữ liệu dùng chung với backend Node hiện hữu.
    }
}
