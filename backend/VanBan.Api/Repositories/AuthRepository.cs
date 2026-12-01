using Microsoft.EntityFrameworkCore;
using VanBan.Entities;

namespace VanBan.Repositories;

public sealed class AuthRepository(VanBanDbContext database) : IAuthRepository
{
    public Task<PasswordCredential?> FindCredentialAsync(string userId, CancellationToken cancellationToken) =>
        database.Database.SqlQuery<PasswordCredential>(
            $"""SELECT salt AS "Salt", hash AS "Hash" FROM credentials WHERE user_id = {userId}""")
            .SingleOrDefaultAsync(cancellationToken);

    public Task SetCredentialAsync(string userId, PasswordCredential credential, CancellationToken cancellationToken) =>
        database.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO credentials (user_id, salt, hash) VALUES ({userId}, {credential.Salt}, {credential.Hash})
            ON CONFLICT (user_id) DO UPDATE SET salt = EXCLUDED.salt, hash = EXCLUDED.hash
            """, cancellationToken);

    public Task<bool> IsLoginLimitedAsync(string accountKey, string addressKey, long now, CancellationToken cancellationToken) =>
        database.Database.SqlQuery<bool>($"""
            SELECT EXISTS (
                SELECT 1 FROM attempts WHERE "key" IN ({accountKey}, {addressKey}) AND until_time > {now} AND count >= 10
            ) AS "Value"
            """).SingleAsync(cancellationToken);

    public Task RecordLoginFailureAsync(string key, long now, CancellationToken cancellationToken)
    {
        var until = now + (long)TimeSpan.FromMinutes(15).TotalMilliseconds;
        return database.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO attempts ("key", count, until_time) VALUES ({key}, 1, {until})
            ON CONFLICT ("key") DO UPDATE SET
                count = CASE WHEN attempts.until_time > {now} THEN attempts.count + 1 ELSE 1 END,
                until_time = CASE WHEN attempts.until_time > {now} THEN attempts.until_time ELSE EXCLUDED.until_time END
            """, cancellationToken);
    }

    public Task ClearLoginAttemptAsync(string key, CancellationToken cancellationToken) =>
        database.Database.ExecuteSqlInterpolatedAsync($"""DELETE FROM attempts WHERE "key" = {key}""", cancellationToken);

    public Task CreateSessionAsync(string tokenHash, string userId, long expires, CancellationToken cancellationToken) =>
        database.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO sessions (token_hash, user_id, expires) VALUES ({tokenHash}, {userId}, {expires})
            """, cancellationToken);

    public Task RevokeSessionAsync(string tokenHash, CancellationToken cancellationToken) =>
        database.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM sessions WHERE token_hash = {tokenHash}", cancellationToken);

    public Task RevokeOtherSessionsAsync(string userId, string? keepTokenHash, CancellationToken cancellationToken) =>
        database.Database.ExecuteSqlInterpolatedAsync(
            $"DELETE FROM sessions WHERE user_id = {userId} AND token_hash <> {keepTokenHash ?? ""}", cancellationToken);

    public Task RevokeExpiredSessionsAsync(long now, CancellationToken cancellationToken) =>
        database.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM sessions WHERE expires < {now}", cancellationToken);
}
