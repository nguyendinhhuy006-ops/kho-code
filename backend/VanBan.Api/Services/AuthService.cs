using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using VanBan.Entities;
using VanBan.Repositories;

namespace VanBan.Services;

public sealed class AuthService(
    IRepository repository,
    IAuthRepository authRepository,
    IHttpContextAccessor context) : IAuthService
{
    private const string CookieName = "quantrikpi_session";
    private static readonly TimeSpan SessionLifetime = TimeSpan.FromHours(8);
    private HttpContext RequestContext => context.HttpContext!;
    private static string DatabaseSchema => Environment.GetEnvironmentVariable("DATABASE_SCHEMA") ?? "public";

    public async Task<object> LoginAsync(JsonObject input, CancellationToken cancellationToken)
    {
        var email = ReadString(input, "email");
        var password = ReadString(input, "password");
        if (email is null || email.Length > 200 || password is null || password.Length > 128)
            throw InvalidLogin();

        email = email.Trim().ToLowerInvariant();
        var address = RequestContext.Connection.RemoteIpAddress;
        if (address?.IsIPv4MappedToIPv6 == true) address = address.MapToIPv4();
        var accountKey = Hash($"{address}:{email}");
        var addressKey = Hash($"{address}:*");
        var oldTokenHash = ReadTokenHash();
        var newToken = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));

        var response = await repository.InStateTransactionAsync<object?>(
            oldTokenHash ?? "", DatabaseSchema, async (state, _) =>
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (await authRepository.IsLoginLimitedAsync(accountKey, addressKey, now, cancellationToken))
                throw new ApiFault(429, "HTTP_429", "Đã nhập sai nhiều lần. Vui lòng thử lại sau 15 phút.");

            var user = Users(state).FirstOrDefault(candidate =>
                candidate.Email.Equals(email, StringComparison.OrdinalIgnoreCase));
            var credential = user is null ? null : await authRepository.FindCredentialAsync(user.Id, cancellationToken);
            var valid = PasswordHasher.Verify(password, credential);
            if (!valid || user?.Active != true)
            {
                await authRepository.RecordLoginFailureAsync(accountKey, now, cancellationToken);
                if (accountKey != addressKey)
                    await authRepository.RecordLoginFailureAsync(addressKey, now, cancellationToken);
                return (null, false);
            }

            await authRepository.ClearLoginAttemptAsync(accountKey, cancellationToken);
            if (oldTokenHash is not null)
                await authRepository.RevokeSessionAsync(oldTokenHash, cancellationToken);
            await authRepository.RevokeExpiredSessionsAsync(now, cancellationToken);
            await authRepository.CreateSessionAsync(
                Hash(newToken), user.Id, now + (long)SessionLifetime.TotalMilliseconds, cancellationToken);
            return (WorkspaceService.CreateSession(state, user), false);
        }, cancellationToken);

        if (response is null) throw InvalidLogin();
        var cookie = CookieSettings();
        cookie.MaxAge = SessionLifetime;
        RequestContext.Response.Cookies.Append(CookieName, newToken, cookie);
        return response;
    }

    public async Task LogoutAsync(CancellationToken cancellationToken)
    {
        var tokenHash = ReadTokenHash() ?? throw Unauthorized();
        await repository.InStateTransactionAsync(tokenHash, DatabaseSchema, async (state, userId) =>
        {
            RequireActiveUser(state, userId);
            await authRepository.RevokeSessionAsync(tokenHash, cancellationToken);
            return (true, false);
        }, cancellationToken);
        RequestContext.Response.Cookies.Delete(CookieName, CookieSettings());
    }

    public async Task ChangePasswordAsync(JsonObject input, CancellationToken cancellationToken)
    {
        var tokenHash = ReadTokenHash() ?? throw Unauthorized();
        var next = ReadString(input, "newPassword");
        if (next is null || next.Length is < 12 or > 128)
            throw new ApiFault(400, "HTTP_400", "Mật khẩu cần có từ 12 đến 128 ký tự.");
        var current = ReadString(input, "currentPassword");
        if (current is null || current.Length > 128) throw IncorrectPassword();

        await repository.InStateTransactionAsync(tokenHash, DatabaseSchema, async (state, userId) =>
        {
            var user = RequireActiveUser(state, userId);
            var credential = await authRepository.FindCredentialAsync(user.Id, cancellationToken);
            if (!PasswordHasher.Verify(current, credential)) throw IncorrectPassword();
            await authRepository.SetCredentialAsync(user.Id, PasswordHasher.Create(next), cancellationToken);
            await authRepository.RevokeOtherSessionsAsync(user.Id, tokenHash, cancellationToken);
            return (true, false);
        }, cancellationToken);
    }

    private string? ReadTokenHash()
    {
        var token = RequestContext.Request.Cookies[CookieName];
        return token?.Length == 64 && token.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f')
            ? Hash(token)
            : null;
    }

    private CookieOptions CookieSettings() => new()
    {
        HttpOnly = true,
        SameSite = SameSiteMode.Strict,
        Path = "/",
        Secure = string.Equals(Environment.GetEnvironmentVariable("COOKIE_SECURE"), "true", StringComparison.OrdinalIgnoreCase)
    };

    private static IEnumerable<UserEntity> Users(JsonObject state) =>
        ((JsonArray?)state["users"] ?? []).OfType<JsonObject>()
            .Select(item => item.Deserialize<UserEntity>()).OfType<UserEntity>();

    private static UserEntity RequireActiveUser(JsonObject state, string? id) =>
        Users(state).FirstOrDefault(user => user.Active && user.Id == id) ?? throw Unauthorized();

    private static string? ReadString(JsonObject input, string key) =>
        input[key] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static string Hash(string value) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    private static ApiFault InvalidLogin() => new(401, "HTTP_401", "Email hoặc mật khẩu không chính xác.");
    private static ApiFault IncorrectPassword() => new(400, "HTTP_400", "Mật khẩu hiện tại không chính xác.");
    private static ApiFault Unauthorized() => new(401, "HTTP_401", "Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.");
}
