using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using VanBan.Entities;
using VanBan.Repositories;

namespace VanBan.Services;

/// <summary>Xác thực cookie theo cùng token hash và phiên PostgreSQL của backend Node.</summary>
public sealed class CurrentUserService(IHttpContextAccessor httpContext, IRepository repository) : ICurrentUserService
{
    private const string CookieName = "quantrikpi_session";

    public async Task<UserEntity?> GetCurrentUserAsync(CancellationToken cancellationToken)
    {
        var token = httpContext.HttpContext?.Request.Cookies[CookieName];
        if (token is null || token.Length != 64 || token.Any(character =>
                !(character is >= '0' and <= '9' or >= 'a' and <= 'f'))) return null;

        var tokenHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();
        var session = await repository.FindSessionAsync(tokenHash, cancellationToken);
        if (session is null || session.Expires <= DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()) return null;

        var stateJson = await repository.ReadStateAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(stateJson)) return null;

        try
        {
            using var document = JsonDocument.Parse(stateJson);
            if (!document.RootElement.TryGetProperty("users", out var users) || users.ValueKind != JsonValueKind.Array) return null;
            foreach (var item in users.EnumerateArray())
            {
                var user = item.Deserialize<UserEntity>(new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
                if (user?.Id == session.UserId && user.Active) return user;
            }
        }
        catch (JsonException)
        {
            return null;
        }

        return null;
    }
}
