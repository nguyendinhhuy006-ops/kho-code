using System.Text.Json.Nodes;

namespace VanBan.Services;

public interface IStateCommandService
{
    Task<object> GetPlansAsync(string? id, IQueryCollection query, CancellationToken cancellationToken);
    Task<object> SavePlanAsync(string? id, JsonObject input, CancellationToken cancellationToken);
    Task<object> SubmitPlanAsync(string id, JsonObject input, CancellationToken cancellationToken);
    Task<object> ReviewPlanAsync(string id, JsonObject input, CancellationToken cancellationToken);
    Task<object> DeleteTaskAsync(string id, JsonObject input, CancellationToken cancellationToken);
}
