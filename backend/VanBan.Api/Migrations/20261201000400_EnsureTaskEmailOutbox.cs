using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using VanBan.Repositories;

namespace VanBan.Api.Migrations;

[DbContext(typeof(VanBanDbContext))]
[Migration("20261201000400_EnsureTaskEmailOutbox")]
public sealed class EnsureTaskEmailOutbox : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            CREATE TABLE IF NOT EXISTS task_email_outbox (
                task_id varchar(128) PRIMARY KEY,
                recipient varchar(200) NOT NULL,
                subject varchar(1000) NOT NULL,
                body text NOT NULL,
                status varchar(16) NOT NULL DEFAULT 'pending',
                attempts integer NOT NULL DEFAULT 0,
                next_attempt bigint NOT NULL DEFAULT 0,
                lease_token varchar(36),
                sent_at bigint,
                last_error varchar(64),
                related_task_id varchar(128)
            );
            ALTER TABLE task_email_outbox ADD COLUMN IF NOT EXISTS related_task_id varchar(128);
            CREATE INDEX IF NOT EXISTS task_email_pending_idx ON task_email_outbox (status,next_attempt);
            CREATE TABLE IF NOT EXISTS task_email_assigners (
                task_id varchar(128) PRIMARY KEY,
                user_id varchar(128) NOT NULL
            );
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // Giữ hàng đợi và lịch sử giao nhiệm vụ dùng chung với hệ thống hiện hữu.
    }
}
