using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using VanBan.Repositories;

namespace VanBan.Api.Migrations;

[DbContext(typeof(VanBanDbContext))]
[Migration("20261201000200_AddAuthenticationTables")]
public sealed class AddAuthenticationTables : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            CREATE TABLE IF NOT EXISTS credentials (
                user_id TEXT PRIMARY KEY,
                salt TEXT NOT NULL,
                hash TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS attempts (
                "key" TEXT PRIMARY KEY,
                count INTEGER NOT NULL,
                until_time BIGINT NOT NULL
            );
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // Bảo toàn thông tin đăng nhập đã tồn tại trước migration.
    }
}
