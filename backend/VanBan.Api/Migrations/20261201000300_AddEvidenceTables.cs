using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using VanBan.Repositories;

namespace VanBan.Api.Migrations;

[DbContext(typeof(VanBanDbContext))]
[Migration("20261201000300_AddEvidenceTables")]
public sealed class AddEvidenceTables : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            CREATE TABLE IF NOT EXISTS attachments (
                id VARCHAR(36) PRIMARY KEY,
                indicator_id VARCHAR(128) NOT NULL,
                file_name VARCHAR(200) NOT NULL,
                mime_type VARCHAR(100) NOT NULL,
                byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 3145728),
                uploaded_by VARCHAR(128) NOT NULL,
                uploaded_at VARCHAR(30) NOT NULL,
                sha256 CHAR(64) NOT NULL,
                content BYTEA NOT NULL
            );
            CREATE TABLE IF NOT EXISTS task_attachments (LIKE attachments INCLUDING CONSTRAINTS INCLUDING INDEXES);
            CREATE INDEX IF NOT EXISTS attachments_indicator_idx ON attachments(indicator_id);
            CREATE INDEX IF NOT EXISTS task_attachments_indicator_idx ON task_attachments(indicator_id);
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // Các tệp minh chứng có thể tồn tại từ trước migration.
    }
}
