using VanBan.Entities;
using System.Text.Json.Nodes;

namespace VanBan.Repositories;

/// <summary>Truy cập phiên đăng nhập và state JSONB dùng chung.</summary>
public interface IRepository
{
    Task<SessionEntity?> FindSessionAsync(string tokenHash, CancellationToken cancellationToken);
    Task<string?> ReadStateAsync(CancellationToken cancellationToken);
    Task<bool> CanConnectAsync(CancellationToken cancellationToken);
    Task<T> InStateTransactionAsync<T>(string tokenHash, string schema, Func<JsonObject, string?, Task<(T Result, bool Changed)>> action, CancellationToken cancellationToken);
    Task CancelPendingTaskEmailsAsync(string taskId, string schema, CancellationToken cancellationToken);
}
