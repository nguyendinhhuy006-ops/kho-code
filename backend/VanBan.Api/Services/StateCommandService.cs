using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Globalization;
using VanBan.Entities;
using VanBan.Repositories;

namespace VanBan.Services;

/// <summary>REST commands mapped to the legacy JSONB document under the Node advisory lock.</summary>
public sealed class StateCommandService(IRepository repository, ICurrentUserService currentUser, IHttpContextAccessor context, IWorkspaceService workspace) : IStateCommandService
{
    private const string CookieName = "quantrikpi_session";
    private static readonly JsonSerializerOptions JsonOptions = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    private static readonly string[] PlanFields = ["strategyId", "objective", "deliverables", "startDate", "endDate", "reference"];
    private static readonly string[] TaskStates = ["assigned", "working", "revision"];

    public async Task<object> GetPlansAsync(string? id, IQueryCollection query, CancellationToken cancellationToken)
    {
        var user = await currentUser.GetCurrentUserAsync(cancellationToken) ?? throw Unauthorized();
        var json = await repository.ReadStateAsync(cancellationToken) ?? throw new ApiFault(503, "HTTP_503", "State chưa sẵn sàng.");
        var state = JsonNode.Parse(json)!.AsObject();
        var role = user.Role;
        var pages = ReadStrings(state["access"]?["roles"]?[role]?["pages"]);
        if (pages is null) pages = DefaultPages(role);
        if (!pages.Contains("plans", StringComparer.Ordinal)) throw Forbidden();
        var plans = Items(state["plans"]).Where(plan => IsVisiblePlan(plan, user, pages, state)).ToArray();
        if (id is not null)
        {
            var plan = plans.FirstOrDefault(item => Str(item, "id") == id) ?? throw new ApiFault(404, "PLAN_NOT_FOUND", "Không tìm thấy kế hoạch.");
            return new { item = WithPlanVersion(plan) };
        }
        var page = QueryInteger(query, "page", 1, 1_000_000);
        var pageSize = QueryInteger(query, "pageSize", 20, 100);
        var status = query["status"].FirstOrDefault();
        Require(string.IsNullOrEmpty(status) || status is "draft" or "submitted" or "approved" or "returned", new ApiFault(422, "INVALID_QUERY", "Trạng thái không hợp lệ."));
        var unitId = query["unitId"].FirstOrDefault(); var yearId = query["yearId"].FirstOrDefault();
        var search = query["q"].FirstOrDefault()?.Trim();
        var searchFolded = search?.ToLower(new CultureInfo("vi-VN"));
        var filtered = plans.Where(plan => (string.IsNullOrEmpty(status) || Str(plan, "status") == status) &&
            (string.IsNullOrEmpty(unitId) || Str(plan, "unitId") == unitId) &&
            (string.IsNullOrEmpty(yearId) || Str(plan, "yearId") == yearId) &&
            (string.IsNullOrEmpty(searchFolded) || (Str(plan, "title") ?? "").ToLower(new CultureInfo("vi-VN")).Contains(searchFolded, StringComparison.Ordinal))).ToArray();
        return new { items = filtered.Skip((page - 1) * pageSize).Take(pageSize).Select(WithPlanVersion).ToArray(), page, pageSize, total = filtered.Length };
    }

    public async Task<object> SavePlanAsync(string? id, JsonObject input, CancellationToken cancellationToken)
    {
        var tokenHash = GetTokenHash();
        await repository.InStateTransactionAsync(tokenHash, Schema(), async (state, sessionUserId) =>
        {
            var user = RequireUser(state, sessionUserId);
            var pages = Pages(state, user.Role);
            var permissions = Permissions(state, user.Role);
            Require(HasPermission("plan.create", permissions, pages), Forbidden());
            JsonObject? old = null;
            if (id is not null)
            {
                old = Items(state["plans"]).FirstOrDefault(plan => Str(plan, "id") == id && IsVisiblePlan(plan, user, pages, state)) as JsonObject;
                Require(old is not null, new ApiFault(404, "PLAN_NOT_FOUND", "Không tìm thấy kế hoạch trong phạm vi quyền."));
                Require(ReadString(input["version"]) is string, new ApiFault(422, "VERSION_REQUIRED", "Cần gửi phiên bản kế hoạch."));
                Require(ReadString(input["version"]) == PlanVersion(old!), new ApiFault(409, "VERSION_CONFLICT", "Kế hoạch đã thay đổi. Tải lại trước khi lưu."));
                Require(Str(old, "status") is "draft" or "returned",
                    new ApiFault(400, "HTTP_400", "Chỉ được sửa kế hoạch nháp hoặc được trả lại."));
            }

            foreach (var field in PlanFields.Prepend("yearId").Prepend("title"))
            {
                Require(!input.ContainsKey(field) || ReadString(input[field]) is not null,
                    new ApiFault(422, "INVALID_INPUT", $"Trường {field} phải là chuỗi."));
            }

            var title = ReadString(input["title"] ?? old?["title"]);
            var yearId = ReadString(input["yearId"] ?? old?["yearId"]);
            Require(TextValid(title) && yearId is not null && Items(state["years"]).Any(item => Str(item, "id") == yearId),
                new ApiFault(400, "HTTP_400", "Nhập tên kế hoạch và chọn năm học hợp lệ."));

            var content = new JsonObject();
            foreach (var field in PlanFields)
            {
                var value = input[field] ?? old?[field];
                if (value is null) continue;
                Require(ReadString(value) is string text && text.Length <= 2000,
                    new ApiFault(400, "HTTP_400", "Nội dung chi tiết tối đa 2.000 ký tự mỗi trường."));
                content[field] = JsonValue.Create(ReadString(value)!.Trim());
            }
            var strategyId = Str(content, "strategyId");
            Require(string.IsNullOrEmpty(strategyId) || Items(state["strategies"]).Any(item => Str(item, "id") == strategyId),
                new ApiFault(400, "HTTP_400", "Mục tiêu chiến lược không tồn tại."));
            var start = Str(content, "startDate"); var end = Str(content, "endDate");
            Require((string.IsNullOrEmpty(start) && string.IsNullOrEmpty(end)) ||
                (ValidDate(start) && ValidDate(end) && string.CompareOrdinal(start, end) <= 0),
                new ApiFault(400, "HTTP_400", "Thời gian kế hoạch chưa hợp lệ: nhập đủ ngày bắt đầu/kết thúc và đúng thứ tự."));

            var planArray = state["plans"] as JsonArray ?? throw new InvalidOperationException("Kế hoạch trong state không hợp lệ.");
            string planId;
            if (old is not null)
            {
                planId = id!;
                foreach (var field in PlanFields) old.Remove(field);
                foreach (var entry in content) old[entry.Key] = entry.Value?.DeepClone();
                old["title"] = title!.Trim(); old["yearId"] = yearId;
            }
            else
            {
                planId = Guid.NewGuid().ToString();
                var plan = new JsonObject { ["id"] = planId, ["title"] = title!.Trim(), ["unitId"] = user.UnitId, ["yearId"] = yearId, ["status"] = "draft" };
                foreach (var entry in content) plan[entry.Key] = entry.Value?.DeepClone();
                planArray.Insert(0, plan);
            }
            AddAudit(state, user, "plan.save", "plan", planId, title!.Trim());
            return (true, true);
        }, cancellationToken);
        return await workspace.GetSessionAsync(cancellationToken) ?? throw Unauthorized();
    }

    public Task<object> SubmitPlanAsync(string id, JsonObject input, CancellationToken cancellationToken) =>
        ChangePlanStatusAsync(id, input, isReview: false, cancellationToken);

    public Task<object> ReviewPlanAsync(string id, JsonObject input, CancellationToken cancellationToken) =>
        ChangePlanStatusAsync(id, input, isReview: true, cancellationToken);

    private async Task<object> ChangePlanStatusAsync(
        string id,
        JsonObject input,
        bool isReview,
        CancellationToken cancellationToken)
    {
        var action = isReview ? "plan.review" : "plan.submit";
        await repository.InStateTransactionAsync(GetTokenHash(), Schema(), (state, sessionUserId) =>
        {
            // Kiểm tra quyền, phiên bản và trạng thái trong cùng khóa ghi mà API Node sử dụng.
            var user = RequireUser(state, sessionUserId);
            var pages = Pages(state, user.Role);
            var permissions = Permissions(state, user.Role);
            Require(HasPermission(action, permissions, pages),
                new ApiFault(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này."));

            var plan = Items(state["plans"]).FirstOrDefault(item =>
                Str(item, "id") == id && IsVisiblePlan(item, user, pages, state)) as JsonObject
                ?? throw new ApiFault(404, "PLAN_NOT_FOUND", "Không tìm thấy kế hoạch.");
            var version = ReadString(input["version"]);
            Require(version is not null, new ApiFault(422, "VERSION_REQUIRED", "Cần gửi phiên bản kế hoạch."));
            Require(version == PlanVersion(plan),
                new ApiFault(409, "VERSION_CONFLICT", "Kế hoạch đã thay đổi. Tải lại trước khi lưu."));

            string? auditDetail = null;
            if (isReview)
            {
                if (input["approved"] is not JsonValue outcome || !outcome.TryGetValue<bool>(out var approved))
                    throw new ApiFault(422, "INVALID_INPUT", "Kết quả duyệt không hợp lệ.");

                var reason = ReadString(input["reason"]);
                Require(!input.ContainsKey("reason") || reason is not null,
                    new ApiFault(422, "INVALID_INPUT", "Kết quả duyệt không hợp lệ."));
                Require(Str(plan, "status") == "submitted",
                    new ApiFault(400, "HTTP_400", "Kế hoạch chưa chờ phê duyệt."));
                Require(approved || TextValid(reason, 2000),
                    new ApiFault(400, "HTTP_400", "Cần nhập lý do yêu cầu chỉnh sửa."));

                plan["status"] = approved ? "approved" : "returned";
                if (approved)
                    plan.Remove("reason");
                else
                    plan["reason"] = reason!.Trim();

                auditDetail = approved ? "Đã phê duyệt kế hoạch." : $"Yêu cầu chỉnh sửa: {reason!.Trim()}";
            }
            else
            {
                Require(Str(plan, "status") is "draft" or "returned",
                    new ApiFault(400, "HTTP_400", "Kế hoạch không ở trạng thái cho phép trình."));
                var start = Str(plan, "startDate");
                var end = Str(plan, "endDate");
                Require(TextValid(Str(plan, "objective"), 2000) && TextValid(Str(plan, "deliverables"), 2000)
                    && ValidDate(start) && ValidDate(end) && string.CompareOrdinal(start, end) <= 0,
                    new ApiFault(400, "HTTP_400", "Cần bổ sung mục tiêu, sản phẩm và thời gian thực hiện trước khi trình kế hoạch."));
                plan["status"] = "submitted";
                plan.Remove("reason");
            }

            AddAudit(state, user, action, "plan", id, Str(plan, "title") ?? "", auditDetail);
            return Task.FromResult((true, true));
        }, cancellationToken);
        return await workspace.GetSessionAsync(cancellationToken) ?? throw Unauthorized();
    }

    public async Task<object> DeleteTaskAsync(string id, JsonObject input, CancellationToken cancellationToken)
    {
        var tokenHash = GetTokenHash();
        await repository.InStateTransactionAsync(tokenHash, Schema(), async (state, sessionUserId) =>
        {
            var user = RequireUser(state, sessionUserId);
            var pages = Pages(state, user.Role); var permissions = Permissions(state, user.Role);
            var tasks = Items(state["tasks"]).Where(task => Str(task, "deletedAt") is null).ToArray();
            var task = tasks.FirstOrDefault(item => Str(item, "id") == id && IsVisibleTask(item, tasks, state, user, pages, permissions)) as JsonObject;
            Require(task is not null, new ApiFault(400, "HTTP_400", "Không tìm thấy nhiệm vụ trong phạm vi quyền."));
            var targetTask = task ?? throw new ApiFault(400, "HTTP_400", "Không tìm thấy nhiệm vụ trong phạm vi quyền.");
            var canManage = Str(targetTask, "parentId") is string parentId
                ? tasks.FirstOrDefault(item => Str(item, "id") == parentId) is JsonObject parent && Str(parent, "teamName") is not null && Str(parent, "assigneeId") == user.Id && TaskStates.Contains(Str(parent, "status"), StringComparer.Ordinal) && pages.Contains("tasks", StringComparer.Ordinal)
                : HasPermission("task.assign", permissions, pages);
            Require(canManage, new ApiFault(400, "HTTP_400", "Bạn không có quyền xóa nhiệm vụ này."));
            Require(!tasks.Any(item => Str(item, "parentId") == id), new ApiFault(400, "HTTP_400", "Cần xử lý các nhiệm vụ con trước khi xóa nhiệm vụ nhóm."));
            Require(TaskStates.Contains(Str(targetTask, "status"), StringComparer.Ordinal), new ApiFault(400, "HTTP_400", "Không được xóa nhiệm vụ đang chờ hoặc đã nghiệm thu."));
            var version = ReadString(input["version"]);
            Require(version is not null, new ApiFault(400, "HTTP_400", "Cần gửi phiên bản nhiệm vụ."));
            Require(version == TaskVersion(targetTask), new ApiFault(400, "HTTP_400", "Nhiệm vụ đã thay đổi. Hãy tải lại dữ liệu trước khi xóa."));
            targetTask["deletedAt"] = DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'");
            AddAudit(state, user, "task.delete", "task", id, Str(targetTask, "title") ?? "");
            await repository.CancelPendingTaskEmailsAsync(id, Schema(), cancellationToken);
            return (true, true);
        }, cancellationToken);
        return await workspace.GetSessionAsync(cancellationToken) ?? throw Unauthorized();
    }

    private string GetTokenHash()
    {
        var token = context.HttpContext?.Request.Cookies[CookieName];
        if (token is null || token.Length != 64 || token.Any(c => !(c is >= '0' and <= '9' or >= 'a' and <= 'f'))) throw Unauthorized();
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();
    }
    private static string Schema() => Environment.GetEnvironmentVariable("DATABASE_SCHEMA") ?? "public";
    private static UserEntity RequireUser(JsonObject state, string? userId)
    {
        if (userId is null) throw Unauthorized();
        foreach (var node in Items(state["users"]))
        {
            if (Str(node, "id") != userId) continue;
            var user = node.Deserialize<UserEntity>();
            if (user?.Active == true) return user;
        }
        throw Unauthorized();
    }
    private static string[] Pages(JsonObject state, string role) => ReadStrings(state["access"]?["roles"]?[role]?["pages"]) ?? DefaultPages(role);
    private static string[] Permissions(JsonObject state, string role) => ReadStrings(state["access"]?["roles"]?[role]?["permissions"]) ?? role switch
    {
        "BGH" => ["strategy.manage", "plan.review", "performance.manage", "performance.publish"],
        "TDV" => ["plan.create", "plan.submit", "task.assign", "task.review", "performance.manage", "performance.update", "performance.submit"],
        "GV" => ["task.update", "performance.update"], "ADMIN" => ["admin.manage"], _ => [],
    };
    private static string[] DefaultPages(string role) => role switch
    {
        "BGH" or "TDV" => ["dashboard", "strategy", "plans", "tasks", "performance", "alerts", "reports"],
        "GV" => ["dashboard", "tasks", "performance", "alerts"],
        "ADMIN" => ["dashboard", "accounts", "units", "years", "roles", "logs"], _ => [],
    };
    private static bool HasPermission(string permission, string[] permissions, string[] pages) => permissions.Contains(permission, StringComparer.Ordinal) && pages.Contains(permission switch { "plan.create" or "plan.submit" or "plan.review" => "plans", "task.assign" or "task.update" or "task.review" => "tasks", _ => "" }, StringComparer.Ordinal);
    private static bool IsVisiblePlan(JsonNode plan, UserEntity user, string[] pages, JsonObject state) => user.Role is "BGH" or "ADMIN" ||
        ((user.Role == "TDV" || pages.Contains("plans", StringComparer.Ordinal) || Permissions(state, user.Role).Contains("task.assign", StringComparer.Ordinal)) && Str(plan, "unitId") == user.UnitId);
    private static bool IsVisibleTask(JsonNode task, JsonNode[] tasks, JsonObject state, UserEntity user, string[] pages, string[] permissions)
    {
        var plan = Items(state["plans"]).FirstOrDefault(item => Str(item, "id") == Str(task, "planId"));
        var parent = tasks.FirstOrDefault(item => Str(item, "id") == Str(task, "parentId"));
        var school = user.Role is "BGH" or "ADMIN";
        var unitScope = user.Role == "TDV" || HasPermission("task.assign", permissions, pages) || HasPermission("task.review", permissions, pages);
        var assigned = Str(task, "assigneeId") == user.Id || Contains(task["memberIds"], user.Id) || Str(parent, "assigneeId") == user.Id || Contains(parent?["memberIds"], user.Id);
        return school || (unitScope ? Str(plan, "unitId") == user.UnitId : assigned);
    }
    private static bool Contains(JsonNode? node, string value) => node is JsonArray array && array.Any(item => item?.GetValue<string>() == value);
    private static JsonNode[] Items(JsonNode? node) => node is JsonArray array ? array.Where(item => item is not null).Cast<JsonNode>().ToArray() : [];
    private static string[]? ReadStrings(JsonNode? node) => node is JsonArray array ? array.Select(item => item?.GetValue<string>()).Where(item => item is not null).Cast<string>().ToArray() : null;
    private static string? Str(JsonNode? node, string key) => node?[key]?.GetValue<string>();
    private static string? ReadString(JsonNode? node) => node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
    private static bool TextValid(string? value, int max = 200) => !string.IsNullOrWhiteSpace(value) && value.Trim().Length <= max;
    private static bool ValidDate(string? value) => value is not null && DateOnly.TryParseExact(value, "yyyy-MM-dd", out var date) && date.ToString("yyyy-MM-dd") == value;
    private static int QueryInteger(IQueryCollection query, string key, int fallback, int max)
    {
        var raw = query[key].FirstOrDefault();
        if (raw is null) return fallback;
        if (!System.Text.RegularExpressions.Regex.IsMatch(raw, "^[1-9]\\d*$") || !int.TryParse(raw, NumberStyles.None, CultureInfo.InvariantCulture, out var value) || value > max)
            throw new ApiFault(422, "INVALID_QUERY", $"Tham số {key} không hợp lệ.");
        return value;
    }
    private static bool HasPermission(string permission, string[] permissions, string[] pages, bool _) => HasPermission(permission, permissions, pages);
    private static void Require(bool condition, ApiFault fault) { if (!condition) throw fault; }
    private static void AddAudit(JsonObject state, UserEntity user, string action, string entityType, string entityId, string title, string? detail = null)
    {
        var logs = state["logs"] as JsonArray ?? new JsonArray();
        if (state["logs"] is not JsonArray) state["logs"] = logs;
        var entry = new JsonObject
        {
            ["id"] = Guid.NewGuid().ToString(), ["actor"] = user.Name, ["action"] = action,
            ["time"] = DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'"),
            ["entityType"] = entityType, ["entityId"] = entityId, ["title"] = title,
        };
        if (detail is not null) entry["detail"] = detail;
        logs.Insert(0, entry);
    }
    private static ApiFault Unauthorized() => new(401, "HTTP_401", "Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.");
    private static ApiFault Forbidden() => new(403, "FORBIDDEN", "Bạn không có quyền xem kế hoạch.");

    private static object WithPlanVersion(JsonNode node)
    {
        var copy = (JsonObject)node.DeepClone();
        copy["version"] = PlanVersion(copy);
        return copy;
    }
    private static string PlanVersion(JsonObject plan) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(plan.ToJsonString(JsonOptions)))).ToLowerInvariant();
    internal static string TaskVersion(JsonObject task)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer, new JsonWriterOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
        {
            writer.WriteStartObject();
            foreach (var item in task.OrderBy(pair => pair.Key, StringComparer.Ordinal))
            {
                writer.WritePropertyName(item.Key);
                WriteJavascriptJson(writer, item.Value);
            }
            writer.WriteEndObject();
        }
        return Encoding.UTF8.GetString(buffer.ToArray());
    }
    private static void WriteJavascriptJson(Utf8JsonWriter writer, JsonNode? node)
    {
        if (node is null) { writer.WriteNullValue(); return; }
        if (node is JsonObject obj)
        {
            writer.WriteStartObject();
            foreach (var item in obj) { writer.WritePropertyName(item.Key); WriteJavascriptJson(writer, item.Value); }
            writer.WriteEndObject(); return;
        }
        if (node is JsonArray array)
        {
            writer.WriteStartArray(); foreach (var item in array) WriteJavascriptJson(writer, item); writer.WriteEndArray(); return;
        }
        var value = (JsonValue)node;
        switch (value.GetValueKind())
        {
            case JsonValueKind.String: writer.WriteStringValue(value.GetValue<string>()); break;
            case JsonValueKind.Number:
                if (value.TryGetValue<double>(out var number)) writer.WriteNumberValue(number);
                else writer.WriteNumberValue(value.GetValue<double>());
                break;
            case JsonValueKind.True: writer.WriteBooleanValue(true); break;
            case JsonValueKind.False: writer.WriteBooleanValue(false); break;
            default: writer.WriteNullValue(); break;
        }
    }
}
