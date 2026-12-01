using System.Text.Json.Nodes;

namespace VanBan.Services;

public interface IBusinessCommandService
{
    Task<object> ExecuteAsync(JsonObject input, CancellationToken cancellationToken);
    Task ApplyAsync(JsonObject state, string? actorId, JsonObject input, string tokenHash, bool verifiedEvidence, CancellationToken cancellationToken);
}
