using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using VanBan.Repositories;

namespace VanBan.Services;

public sealed partial class BusinessCommandService(
    IRepository repository,
    IAuthRepository authRepository,
    BusinessRepository businessRepository,
    IWorkspaceService workspace,
    IConfiguration configuration,
    IHttpContextAccessor context) : IBusinessCommandService
{
    private static readonly string[] EditingStatuses = ["assigned", "working", "revision"];
    private static readonly string[] RoleCodes = ["BGH", "TDV", "GV", "ADMIN"];
    private static readonly string[] KnownPages =
        ["dashboard", "strategy", "plans", "tasks", "performance", "alerts", "reports", "accounts", "units", "years", "roles", "logs"];
    private static readonly IReadOnlyDictionary<string, string> PermissionPages = new Dictionary<string, string>
    {
        ["strategy.manage"] = "strategy",
        ["plan.create"] = "plans", ["plan.submit"] = "plans", ["plan.review"] = "plans",
        ["task.assign"] = "tasks", ["task.update"] = "tasks", ["task.review"] = "tasks",
        ["performance.manage"] = "performance", ["performance.update"] = "performance",
        ["performance.submit"] = "performance", ["performance.publish"] = "performance",
        ["admin.manage"] = "accounts",
    };

    public async Task<object> ExecuteAsync(JsonObject input, CancellationToken cancellationToken)
    {
        var token = context.HttpContext?.Request.Cookies["quantrikpi_session"];
        if (token is null || token.Length != 64 || token.Any(character => character is not (>= '0' and <= '9' or >= 'a' and <= 'f')))
            throw Unauthorized();

        var tokenHash = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
        var schema = Environment.GetEnvironmentVariable("DATABASE_SCHEMA") ?? "public";
        await repository.InStateTransactionAsync(tokenHash, schema, async (state, actorId) =>
        {
            await ApplyAsync(state, actorId, input, tokenHash, false, cancellationToken);
            return (true, true);
        }, cancellationToken);
        return await workspace.GetSessionAsync(cancellationToken) ?? throw Unauthorized();
    }

    public async Task ApplyAsync(
        JsonObject state, string? actorId, JsonObject input, string tokenHash, bool verifiedEvidence,
        CancellationToken cancellationToken)
    {
        var actor = Find(state, "users", actorId);
        if (actor is null || !Flag(actor, "active"))
            throw Unauthorized();

        var command = Str(input, "type") ?? "";
        var value = input["value"] as JsonObject;
        var id = Str(input, "id");
        JsonObject record;
        string? detail = null;
        switch (command)
        {
            case "task.create":
            case "task.edit":
                var existingTask = command == "task.edit" ? VisibleTask(state, actor, id) : null;
                record = SaveTask(state, actor, NeedValue(value), existingTask, Str(input, "version"));
                break;
            case "task.delete":
                record = DeleteTask(state, actor, input);
                var schema = Environment.GetEnvironmentVariable("DATABASE_SCHEMA") ?? "public";
                await repository.CancelPendingTaskEmailsAsync(Id(record), schema, cancellationToken);
                break;
            case "task.update":
                var hasTaskEvidence = verifiedEvidence || (id is not null &&
                    await businessRepository.HasEvidenceAsync(true, id, cancellationToken));
                record = UpdateTask(state, actor, input, hasTaskEvidence);
                detail = $"Tiến độ {Num(record, "progress"):0.########}%. {(Flag(input, "submit") ? "Đã gửi nghiệm thu." : "Đã lưu tiến độ.")}";
                break;
            case "task.review":
                record = ReviewTask(state, actor, input);
                detail = Flag(input, "accepted") ? "Đã nghiệm thu nhiệm vụ." : $"Yêu cầu bổ sung: {Str(record, "reason")}";
                break;
            case "indicator.create":
                record = CreateIndicator(state, actor, NeedValue(value));
                break;
            case "indicator.assign":
                AssignIndicators(state, actor, input);
                return;
            case "indicator.update":
            case "indicator.submit":
            case "indicator.review":
                var hasIndicatorEvidence = verifiedEvidence || (command == "indicator.submit" && id is not null &&
                    await businessRepository.HasEvidenceAsync(false, id, cancellationToken));
                record = ChangeIndicator(state, actor, input, command, hasIndicatorEvidence);
                if (command == "indicator.review")
                    detail = Flag(input, "published") ? "Đã duyệt và công bố kết quả." : $"Yêu cầu đánh giá lại: {Str(record, "reason")}";
                break;
            case "strategy.save":
                record = SaveStrategy(state, actor, NeedValue(value));
                break;
            case "user.save":
                record = await SaveUserAsync(state, actor, NeedValue(value), input, tokenHash, cancellationToken);
                break;
            case "unit.save":
            case "year.save":
                record = SaveCatalog(state, actor, NeedValue(value), command == "unit.save" ? "units" : "years");
                break;
            case "access.save":
                SaveAccess(state, actor, NeedValue(value), Str(input, "reason"));
                return;
            case "plan.save":
            case "plan.submit":
            case "plan.review":
                record = ChangeLegacyPlan(state, actor, input, command);
                if (command == "plan.review")
                    detail = Flag(input, "approved") ? "Đã phê duyệt kế hoạch." : $"Yêu cầu chỉnh sửa: {Str(record, "reason")}";
                break;
            default:
                throw Invalid("Thao tác không được hỗ trợ.");
        }

        UpdateGroupProgress(state);
        Audit(state, actor, command, command.Split('.')[0], Id(record),
            Str(record, "title") ?? Str(record, "name"), detail);
        if (command is "task.create" or "task.edit" || (command == "task.update" && Flag(input, "submit")))
            await QueueTaskMailAsync(state, actor, record, command, cancellationToken);
    }

    private static string? Str(JsonNode? node, string field) =>
        node?[field] is JsonValue value && value.TryGetValue<string>(out var result) ? result : null;

    private static double Num(JsonNode? node, string field)
    {
        if (node?[field] is not JsonValue value) return double.NaN;
        return double.TryParse(value.ToJsonString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var result) &&
            double.IsFinite(result) ? result : double.NaN;
    }

    private static bool? ReadFlag(JsonNode? node, string field) =>
        node?[field] is JsonValue value && value.TryGetValue<bool>(out var result) ? result : null;

    private static bool Flag(JsonNode? node, string field) => ReadFlag(node, field) == true;
    private static string Id(JsonObject node) => Str(node, "id") ?? throw new InvalidOperationException("Bản ghi thiếu ID.");
    private static JsonObject NeedValue(JsonObject? value) => value ?? throw Invalid("Dữ liệu thao tác không hợp lệ.");
    private static JsonArray List(JsonObject state, string name) => state[name] as JsonArray
        ?? throw new InvalidOperationException($"State thiếu danh sách {name}.");
    private static IEnumerable<JsonObject> Rows(JsonObject state, string name) => List(state, name).OfType<JsonObject>();
    private static JsonObject? Find(JsonObject state, string list, string? id) =>
        id is null ? null : Rows(state, list).FirstOrDefault(item => Str(item, "id") == id);
    private static string[] Strings(JsonNode? node) => node is JsonArray array
        ? array.OfType<JsonValue>().Select(value => value.TryGetValue<string>(out var item) ? item : null).OfType<string>().ToArray()
        : [];
    private static string[] InputStrings(JsonObject input, string field, string message)
    {
        if (!input.ContainsKey(field)) return [];
        var node = input[field] as JsonArray;
        var strings = Strings(node);
        Check(node is not null && node.Count == strings.Length, message);
        return strings;
    }
    private static JsonArray StringArray(IEnumerable<string> values) =>
        new(values.Select(value => (JsonNode?)JsonValue.Create(value)).ToArray());

    private static bool TextValid(string? value, int limit = 200) =>
        value is not null && value.Trim().Length is > 0 && value.Trim().Length <= limit;
    private static bool DateValid(string? value) => DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);
    private static string NewId() => Guid.NewGuid().ToString();
    private static string Now() => DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
    private static ApiFault Invalid(string message) => new(400, "HTTP_400", message);
    private static ApiFault Unauthorized() => new(401, "HTTP_401", "Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.");
    private static void Check(bool valid, string message)
    {
        if (!valid) throw Invalid(message);
    }

    private static void CopyContent(JsonObject input, JsonObject record, params string[] fields)
    {
        foreach (var field in fields.Where(input.ContainsKey))
        {
            var value = Str(input, field);
            Check(value is not null && value.Length <= 2000, "Nội dung chi tiết tối đa 2.000 ký tự mỗi trường.");
            record[field] = value!.Trim();
        }
    }

    private static void Audit(
        JsonObject state, JsonObject actor, string command, string entityType, string? id, string? title, string? detail)
    {
        var row = new JsonObject
        {
            ["id"] = NewId(), ["actor"] = Str(actor, "name"), ["action"] = command,
            ["time"] = Now(), ["entityType"] = entityType,
        };
        if (id is not null) row["entityId"] = id;
        if (title is not null) row["title"] = title;
        if (detail is not null) row["detail"] = detail;
        List(state, "logs").Insert(0, row);
    }

    private static string[] DefaultPages(string? role) => role switch
    {
        "BGH" or "TDV" => ["dashboard", "strategy", "plans", "tasks", "performance", "alerts", "reports"],
        "GV" => ["dashboard", "tasks", "performance", "alerts"],
        "ADMIN" => ["dashboard", "accounts", "units", "years", "roles", "logs"],
        _ => [],
    };
    private static string[] DefaultPermissions(string? role) => role switch
    {
        "BGH" => ["strategy.manage", "plan.review", "performance.manage", "performance.publish"],
        "TDV" => ["plan.create", "plan.submit", "task.assign", "task.review", "performance.manage", "performance.update", "performance.submit"],
        "GV" => ["task.update", "performance.update"],
        "ADMIN" => ["admin.manage"],
        _ => [],
    };
    private static bool CanVisit(JsonObject state, JsonObject actor, string page)
    {
        var role = Str(actor, "role") ?? "";
        var pages = state["access"]?["roles"]?[role]?["pages"];
        return (pages is JsonArray ? Strings(pages) : DefaultPages(role)).Contains(page);
    }
    private static bool HasPermission(JsonObject state, JsonObject actor, string permission)
    {
        var role = Str(actor, "role") ?? "";
        var rules = state["access"]?["roles"]?[role]?["permissions"];
        return (rules is JsonArray ? Strings(rules) : DefaultPermissions(role)).Contains(permission)
            && CanVisit(state, actor, PermissionPages[permission]);
    }
    private static void Permit(JsonObject state, JsonObject actor, string permission) =>
        Check(HasPermission(state, actor, permission), "Bạn không có quyền thực hiện thao tác này.");
    private static bool SchoolScope(JsonObject actor) => Str(actor, "role") is "BGH" or "ADMIN";
    private static JsonObject VisiblePlan(JsonObject state, JsonObject actor, string? id)
    {
        var plan = Find(state, "plans", id);
        var visible = Str(actor, "role") == "ADMIN" &&
            !new[] { "plans", "tasks", "reports" }.Any(page => CanVisit(state, actor, page))
            ? false
            : SchoolScope(actor) || ((Str(actor, "role") == "TDV" || CanVisit(state, actor, "plans") ||
                HasPermission(state, actor, "task.assign")) && Str(plan, "unitId") == Str(actor, "unitId"));
        return plan is not null && visible ? plan : throw Invalid("Không tìm thấy kế hoạch trong phạm vi quyền.");
    }

}
