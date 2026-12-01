using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using System.Data.Common;
using System.Text.Json.Nodes;
using VanBan.Entities;

namespace VanBan.Repositories;

/// <summary>Repository thực hiện truy vấn EF Core, không chứa quy tắc HTTP.</summary>
public sealed class Repository(VanBanDbContext database) : IRepository
{
    public Task<SessionEntity?> FindSessionAsync(string tokenHash, CancellationToken cancellationToken) =>
        database.Sessions.AsNoTracking().SingleOrDefaultAsync(row => row.TokenHash == tokenHash, cancellationToken);

    public Task<string?> ReadStateAsync(CancellationToken cancellationToken) =>
        database.ApplicationStates.AsNoTracking().Where(row => row.Id == 1)
            .Select(row => row.Json).SingleOrDefaultAsync(cancellationToken);

    public Task<bool> CanConnectAsync(CancellationToken cancellationToken) =>
        database.Database.CanConnectAsync(cancellationToken);

    public async Task<T> InStateTransactionAsync<T>(string tokenHash, string schema, Func<JsonObject, string?, Task<(T Result, bool Changed)>> action, CancellationToken cancellationToken)
    {
        await using var transaction = await database.Database.BeginTransactionAsync(cancellationToken);
        await database.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended(current_database() || {schema}, 0))", cancellationToken);

        var stateEntity = await database.ApplicationStates.SingleOrDefaultAsync(row => row.Id == 1, cancellationToken)
            ?? throw new InvalidOperationException("Không tìm thấy state JSONB hiện có.");
        var state = JsonNode.Parse(stateEntity.Json) as JsonObject
            ?? throw new InvalidOperationException("State JSONB không hợp lệ.");
        var session = await database.Sessions.AsNoTracking().SingleOrDefaultAsync(row => row.TokenHash == tokenHash, cancellationToken);
        var userId = session is not null && session.Expires > DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() ? session.UserId : null;
        var (result, changed) = await action(state, userId);
        if (changed)
        {
            stateEntity.Json = state.ToJsonString();
            await database.SaveChangesAsync(cancellationToken);
        }
        await transaction.CommitAsync(cancellationToken);
        return result;
    }

    public async Task CancelPendingTaskEmailsAsync(string taskId, string schema, CancellationToken cancellationToken)
    {
        var connection = (NpgsqlConnection)database.Database.GetDbConnection();
        var transaction = database.Database.CurrentTransaction?.GetDbTransaction()
            ?? throw new InvalidOperationException("Task email cancellation must share the state transaction.");
        await using (var exists = new NpgsqlCommand("SELECT to_regclass(@table_name) IS NOT NULL", connection, (NpgsqlTransaction)transaction))
        {
            exists.Parameters.AddWithValue("table_name", $"{schema}.task_email_outbox");
            if (await exists.ExecuteScalarAsync(cancellationToken) is not true) return;
        }
        var table = $"\"{schema.Replace("\"", "\"\"", StringComparison.Ordinal)}\".\"task_email_outbox\"";
        await using var command = new NpgsqlCommand($"UPDATE {table} SET status='cancelled' WHERE status='pending' AND (task_id=@task_id OR related_task_id=@task_id)", connection, (NpgsqlTransaction)transaction);
        command.Parameters.AddWithValue("task_id", taskId);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}
