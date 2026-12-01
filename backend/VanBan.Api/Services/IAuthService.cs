using System.Text.Json.Nodes;

namespace VanBan.Services;

public interface IAuthService
{
    Task<object> LoginAsync(JsonObject input, CancellationToken cancellationToken);
    Task LogoutAsync(CancellationToken cancellationToken);
    Task ChangePasswordAsync(JsonObject input, CancellationToken cancellationToken);
}
