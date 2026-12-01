using VanBan.Entities;

namespace VanBan.Repositories;

public interface IAuthRepository
{
    Task<PasswordCredential?> FindCredentialAsync(string userId, CancellationToken cancellationToken);
    Task SetCredentialAsync(string userId, PasswordCredential credential, CancellationToken cancellationToken);
    Task<bool> IsLoginLimitedAsync(string accountKey, string addressKey, long now, CancellationToken cancellationToken);
    Task RecordLoginFailureAsync(string key, long now, CancellationToken cancellationToken);
    Task ClearLoginAttemptAsync(string key, CancellationToken cancellationToken);
    Task CreateSessionAsync(string tokenHash, string userId, long expires, CancellationToken cancellationToken);
    Task RevokeSessionAsync(string tokenHash, CancellationToken cancellationToken);
    Task RevokeOtherSessionsAsync(string userId, string? keepTokenHash, CancellationToken cancellationToken);
    Task RevokeExpiredSessionsAsync(long now, CancellationToken cancellationToken);
}
