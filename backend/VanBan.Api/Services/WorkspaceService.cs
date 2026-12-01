using System.Text.Json.Nodes;
using System.Security.Cryptography;
using System.Text;
using VanBan.Entities;
using VanBan.Repositories;

namespace VanBan.Services;

/// <summary>Trả session theo hợp đồng frontend và giới hạn dữ liệu theo vai trò/đơn vị.</summary>
public sealed class WorkspaceService(ICurrentUserService currentUserService, IRepository repository) : IWorkspaceService
{
    private static readonly Dictionary<string, string[]> DefaultPages = new(StringComparer.Ordinal)
    {
        ["BGH"] = ["dashboard", "strategy", "plans", "tasks", "performance", "alerts", "reports"],
        ["TDV"] = ["dashboard", "strategy", "plans", "tasks", "performance", "alerts", "reports"],
        ["GV"] = ["dashboard", "tasks", "performance", "alerts"],
        ["ADMIN"] = ["dashboard", "accounts", "units", "years", "roles", "logs"],
    };

    private static readonly Dictionary<string, string[]> DefaultPermissions = new(StringComparer.Ordinal)
    {
        ["BGH"] = ["strategy.manage", "plan.review", "performance.manage", "performance.publish"],
        ["TDV"] = ["plan.create", "plan.submit", "task.assign", "task.review", "performance.manage", "performance.update", "performance.submit"],
        ["GV"] = ["task.update", "performance.update"],
        ["ADMIN"] = ["admin.manage"],
    };

    public async Task<object?> GetSessionAsync(CancellationToken cancellationToken)
    {
        var user = await currentUserService.GetCurrentUserAsync(cancellationToken);
        if (user is null) return null;
        var json = await repository.ReadStateAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(json)) return null;

        var state = JsonNode.Parse(json) as JsonObject;
        if (state is null) return null;
        return CreateSession(state, user);
    }

    internal sealed record SessionData(string UserId, JsonObject Data);

    internal static SessionData CreateSession(JsonObject state, UserEntity user)
    {
        var policy = state["access"]?["roles"]?[user.Role];
        var pages = Strings(policy?["pages"], DefaultPages.GetValueOrDefault(user.Role, []));
        var permissions = Strings(policy?["permissions"], DefaultPermissions.GetValueOrDefault(user.Role, []));
        var schoolScope = user.Role is "BGH" or "ADMIN";

        var allPlans = Items(state["plans"]);
        var allTasks = Items(state["tasks"]);
        var allIndicators = Items(state["indicators"]);
        var plansInScope = !(user.Role == "ADMIN" && !CanPage("plans") && !CanPage("tasks") && !CanPage("reports"))
            ? allPlans.Where(plan => schoolScope ||
                (user.Role == "TDV" || CanPage("plans") || HasPermission("task.assign")) &&
                ReadString(plan, "unitId") == user.UnitId).ToArray()
            : [];

        var taskUnitScope = user.Role == "TDV" || HasPermission("task.assign") || HasPermission("task.review");
        var tasksVisible = !(user.Role == "ADMIN" && !CanPage("tasks") && !CanPage("reports") && !CanPage("alerts"))
            ? allTasks.Where(task =>
            {
                if (ReadString(task, "deletedAt") is not null) return false;
                var plan = allPlans.FirstOrDefault(item => ReadString(item, "id") == ReadString(task, "planId"));
                var parent = allTasks.FirstOrDefault(item => ReadString(item, "id") == ReadString(task, "parentId") && ReadString(item, "deletedAt") is null);
                var planInUnit = ReadString(plan, "unitId") == user.UnitId;
                var assignedToUser = ReadString(task, "assigneeId") == user.Id || Contains(task["memberIds"], user.Id) ||
                    ReadString(parent, "assigneeId") == user.Id || Contains(parent?["memberIds"], user.Id);
                return schoolScope || (taskUnitScope ? planInUnit : assignedToUser);
            }).ToArray()
            : [];

        // Giữ lại cả kế hoạch mà người dùng thấy thông qua nhiệm vụ được giao.
        var visibleTaskPlanIds = tasksVisible.Select(task => ReadString(task, "planId"))
            .Where(id => id is not null).Select(id => id!).ToHashSet(StringComparer.Ordinal);
        var plansVisible = plansInScope.Concat(allPlans.Where(plan => visibleTaskPlanIds.Contains(ReadString(plan, "id") ?? "")))
            .DistinctBy(plan => ReadString(plan, "id"), StringComparer.Ordinal).ToArray();

        var indicatorUnitScope = user.Role == "TDV" || HasPermission("performance.manage") || HasPermission("performance.publish");
        var users = Items(state["users"]);
        var indicatorsVisible = !(user.Role == "ADMIN" && !CanPage("performance"))
            ? allIndicators.Where(indicator =>
            {
                var owner = users.FirstOrDefault(item => ReadString(item, "id") == ReadString(indicator, "userId"));
                return schoolScope || indicatorUnitScope && ReadString(owner, "unitId") == user.UnitId ||
                    !indicatorUnitScope && ReadString(indicator, "userId") == user.Id;
            }).ToArray()
            : [];

        var visibleIds = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal)
        {
            // Audit chỉ được lọc theo visiblePlans; kế hoạch thêm vào do task không
            // làm tăng phạm vi log mà người dùng được xem.
            ["plan"] = plansInScope.Select(item => ReadString(item, "id")).Where(id => id is not null).Select(id => id!).ToHashSet(StringComparer.Ordinal),
            ["task"] = tasksVisible.Select(item => ReadString(item, "id")).Where(id => id is not null).Select(id => id!).ToHashSet(StringComparer.Ordinal),
            ["indicator"] = indicatorsVisible.Select(item => ReadString(item, "id")).Where(id => id is not null).Select(id => id!).ToHashSet(StringComparer.Ordinal),
            ["strategy"] = CanPage("strategy") || CanPage("plans")
                ? Items(state["strategies"]).Select(item => ReadString(item, "id")).Where(id => id is not null).Select(id => id!).ToHashSet(StringComparer.Ordinal)
                : [],
        };

        var usersVisible = users.Where(candidate =>
            tasksVisible.Any(task => ReadString(task, "assigneeId") == ReadString(candidate, "id") || Contains(task["memberIds"], ReadString(candidate, "id"))) ||
            HasPermission("admin.manage") || user.Role is "ADMIN" or "BGH" ||
            (user.Role == "TDV" || HasPermission("task.assign") || HasPermission("performance.manage")
                ? ReadString(candidate, "unitId") == user.UnitId
                : ReadString(candidate, "id") == user.Id)).ToArray();

        var logs = CanPage("logs") ? Items(state["logs"]) : Items(state["logs"]).Where(log =>
        {
            var type = ReadString(log, "entityType");
            var id = ReadString(log, "entityId");
            return type is not null && id is not null && visibleIds.TryGetValue(type, out var ids) && ids.Contains(id);
        }).ToArray();

        var data = new JsonObject
        {
            ["version"] = state["version"]?.DeepClone() ?? JsonValue.Create(1),
            ["access"] = state["access"]?.DeepClone(),
            ["users"] = ToArray(usersVisible),
            // Backend hiện tại giữ nguyên danh mục đơn vị/năm học trong response scope.
            ["units"] = Clone(state["units"]),
            ["years"] = Clone(state["years"]),
            ["plans"] = ToArray(plansVisible.Select(WithVersion)),
            ["tasks"] = ToArray(tasksVisible),
            ["indicators"] = ToArray(indicatorsVisible),
            ["strategies"] = CanPage("strategy") || CanPage("plans") ? Clone(state["strategies"]) : new JsonArray(),
            ["logs"] = ToArray(logs),
        };

        return new SessionData(user.Id, data);

        bool CanPage(string page) => user.Active && pages.Contains(page, StringComparer.Ordinal);
        bool HasPermission(string permission) => user.Active && permissions.Contains(permission, StringComparer.Ordinal) &&
            CanPage(permission switch
            {
                "strategy.manage" => "strategy",
                "plan.create" or "plan.submit" or "plan.review" => "plans",
                "task.assign" or "task.update" or "task.review" => "tasks",
                "performance.manage" or "performance.update" or "performance.submit" or "performance.publish" => "performance",
                "admin.manage" => "accounts",
                _ => "",
            });
    }

    public Task<bool> CheckDatabaseAsync(CancellationToken cancellationToken) => repository.CanConnectAsync(cancellationToken);

    private static string[] Strings(JsonNode? node, string[] fallback) =>
        node is JsonArray array ? array.Select(item => item?.GetValue<string>()).Where(value => value is not null).Cast<string>().ToArray() : fallback;

    private static JsonNode[] Items(JsonNode? node) => node is JsonArray array
        ? array.Where(item => item is not null).Cast<JsonNode>().ToArray()
        : [];
    private static string? ReadString(JsonNode? node, string name) => node?[name]?.GetValue<string>();
    private static bool Contains(JsonNode? node, string? value) => value is not null && node is JsonArray array && array.Any(item => item?.GetValue<string>() == value);
    private static JsonArray ToArray(IEnumerable<JsonNode?> items) => new(items.Select(item => item?.DeepClone()).ToArray());
    private static JsonArray Clone(JsonNode? node) => node is JsonArray array ? ToArray(array) : new JsonArray();
    private static JsonNode WithVersion(JsonNode node)
    {
        var copy = (JsonObject)node.DeepClone();
        copy["version"] = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(node.ToJsonString(new System.Text.Json.JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping })))).ToLowerInvariant();
        return copy;
    }
}
