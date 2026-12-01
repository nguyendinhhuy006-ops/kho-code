using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;

namespace VanBan.Repositories;

public sealed class BusinessRepository(VanBanDbContext database)
{
    public async Task<bool> HasEvidenceAsync(bool isTask, string id, CancellationToken cancellationToken)
    {
        var table = isTask ? "task_attachments" : "attachments";
        await using var exists = InTransaction("SELECT to_regclass(@table) IS NOT NULL", ("table", table));
        if (await exists.ExecuteScalarAsync(cancellationToken) is not true) return false;
        var sql = isTask
            ? "SELECT EXISTS (SELECT 1 FROM task_attachments WHERE indicator_id = @id)"
            : "SELECT EXISTS (SELECT 1 FROM attachments WHERE indicator_id = @id)";
        await using var query = InTransaction(sql, ("id", id));
        return await query.ExecuteScalarAsync(cancellationToken) is true;
    }

    public async Task SetTaskAssignerAsync(string id, string userId, CancellationToken cancellationToken)
    {
        const string sql = "INSERT INTO task_email_assigners (task_id, user_id) VALUES (@id, @userId) ON CONFLICT (task_id) DO NOTHING";
        await using var query = InTransaction(sql, ("id", id), ("userId", userId));
        await query.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<string?> GetTaskAssignerAsync(string id, CancellationToken cancellationToken)
    {
        await using var query = InTransaction("SELECT user_id FROM task_email_assigners WHERE task_id = @id", ("id", id));
        return await query.ExecuteScalarAsync(cancellationToken) as string;
    }

    public async Task QueueMailAsync(string key, string taskId, string recipient, string subject, string body, CancellationToken cancellationToken)
    {
        const string sql = """
            INSERT INTO task_email_outbox (task_id, related_task_id, recipient, subject, body)
            VALUES (@key, @taskId, @recipient, @subject, @body)
            ON CONFLICT (task_id) DO NOTHING
            """;
        await using var query = InTransaction(sql, ("key", key), ("taskId", taskId), ("recipient", recipient), ("subject", subject), ("body", body));
        await query.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<TaskMailJob?> ClaimMailAsync(CancellationToken cancellationToken)
    {
        // SELECT và UPDATE cùng một câu lệnh để hai worker không nhận trùng một công việc.
        const string sql = """
            WITH candidate AS (
                SELECT task_id FROM task_email_outbox
                WHERE status IN ('pending','sending') AND next_attempt <= @now AND attempts < 5
                ORDER BY next_attempt,task_id LIMIT 1 FOR UPDATE SKIP LOCKED
            )
            UPDATE task_email_outbox job SET status='sending', attempts=job.attempts+1,
                next_attempt=@leaseUntil, lease_token=@lease
            FROM candidate WHERE job.task_id=candidate.task_id
            RETURNING job.task_id,job.recipient,job.subject,job.body,job.attempts
            """;
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var lease = Guid.NewGuid().ToString();
        await database.Database.OpenConnectionAsync(cancellationToken);
        try
        {
            await using var query = Query(sql, ("now", now), ("leaseUntil", now + 300_000), ("lease", lease));
            await using var reader = await query.ExecuteReaderAsync(cancellationToken);
            return await reader.ReadAsync(cancellationToken)
                ? new TaskMailJob(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetInt32(4), lease)
                : null;
        }
        finally
        {
            await database.Database.CloseConnectionAsync();
        }
    }

    public async Task CompleteMailAsync(TaskMailJob job, bool delivered, CancellationToken cancellationToken)
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        const string succeeded = """
            UPDATE task_email_outbox SET status='sent', sent_at=@now, last_error=NULL
            WHERE task_id=@key AND lease_token=@lease
            """;
        const string failed = """
            UPDATE task_email_outbox SET status=@status, last_error='SEND_FAILED', next_attempt=@retry
            WHERE task_id=@key AND lease_token=@lease
            """;
        await database.Database.OpenConnectionAsync(cancellationToken);
        try
        {
            await using var query = delivered
                ? Query(succeeded, ("now", now), ("key", job.Key), ("lease", job.Lease))
                : Query(failed, ("status", job.Attempts >= 5 ? "failed" : "pending"),
                    ("retry", now + Math.Min(3_600_000, 60_000L << (job.Attempts - 1))),
                    ("key", job.Key), ("lease", job.Lease));
            await query.ExecuteNonQueryAsync(cancellationToken);
        }
        finally
        {
            await database.Database.CloseConnectionAsync();
        }
    }

    private NpgsqlCommand InTransaction(string sql, params (string Name, object Value)[] parameters)
    {
        var transaction = database.Database.CurrentTransaction?.GetDbTransaction() as NpgsqlTransaction
            ?? throw new InvalidOperationException("Cần giao dịch state cho thao tác nghiệp vụ.");
        var query = Query(sql, parameters);
        query.Transaction = transaction;
        return query;
    }

    private NpgsqlCommand Query(string sql, params (string Name, object Value)[] parameters)
    {
        var query = new NpgsqlCommand(sql, (NpgsqlConnection)database.Database.GetDbConnection());
        foreach (var (name, value) in parameters) query.Parameters.AddWithValue(name, value);
        return query;
    }
}

public sealed record TaskMailJob(string Key, string Recipient, string Subject, string Body, int Attempts, string Lease);
