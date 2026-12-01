using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace VanBan.Services;

public sealed partial class BusinessCommandService
{
    private async Task<JsonObject> SaveUserAsync(
        JsonObject state, JsonObject actor, JsonObject value, JsonObject input, string tokenHash, CancellationToken cancellationToken)
    {
        Permit(state, actor, "admin.manage");
        var name = Str(value, "name");
        var email = Str(value, "email");
        var role = Str(value, "role");
        var unitId = Str(value, "unitId");
        var active = ReadFlag(value, "active");
        var id = Str(value, "id");
        var password = Str(input, "password");
        Check(TextValid(name, 100) && email is { Length: <= 200 } && Regex.IsMatch(email, @"^[^\s@]+@[^\s@]+\.[^\s@]+\z"),
            "Tên và email phải hợp lệ.");
        Check(RoleCodes.Contains(role) && Find(state, "units", unitId) is not null && active is not null,
            "Chọn vai trò, trạng thái và đơn vị hợp lệ.");
        email = email!.Trim().ToLowerInvariant();
        Check(!Rows(state, "users").Any(user => Id(user) != id && string.Equals(Str(user, "email"), email, StringComparison.OrdinalIgnoreCase)),
            "Email đã được sử dụng.");
        Check(id != Id(actor) || (active == true && role == "ADMIN"),
            "Không thể tự khóa hoặc thay vai trò quản trị của phiên hiện tại.");
        Check(!input.ContainsKey("password") || password is not null, "Mật khẩu không hợp lệ.");
        var replacePassword = string.IsNullOrEmpty(id) || !string.IsNullOrEmpty(password);
        if (replacePassword)
            Check(password is { Length: >= 12 and <= 128 }, "Mật khẩu phải có từ 12 đến 128 ký tự.");
        var old = string.IsNullOrEmpty(id) ? null : Find(state, "users", id) ?? throw Invalid("Không tìm thấy tài khoản.");
        var permissionsChanged = old is null || Str(old, "role") != role || Str(old, "unitId") != unitId || active != true;
        var record = old ?? new JsonObject { ["id"] = NewId() };
        record["name"] = name!.Trim();
        record["email"] = email;
        record["role"] = role;
        record["unitId"] = unitId;
        record["active"] = active!.Value;
        if (old is null) List(state, "users").Add(record);
        if (replacePassword)
            await authRepository.SetCredentialAsync(Id(record), PasswordHasher.Create(password!), cancellationToken);
        if (replacePassword || permissionsChanged)
            await authRepository.RevokeOtherSessionsAsync(Id(record), Id(record) == Id(actor) ? tokenHash : null, cancellationToken);
        return record;
    }

    private static JsonObject SaveCatalog(JsonObject state, JsonObject actor, JsonObject value, string list)
    {
        Permit(state, actor, "admin.manage");
        var name = Str(value, "name");
        var id = Str(value, "id");
        Check(TextValid(name, 120), "Nhập tên hợp lệ (tối đa 120 ký tự).");
        name = name!.Trim();
        Check(!Rows(state, list).Any(item => Id(item) != id && string.Equals(Str(item, "name"), name, StringComparison.OrdinalIgnoreCase)),
            "Tên đã tồn tại.");
        var old = string.IsNullOrEmpty(id) ? null : Find(state, list, id) ?? throw Invalid("Không tìm thấy danh mục.");
        var record = old ?? new JsonObject { ["id"] = NewId() };
        record["name"] = name;
        if (old is null) List(state, list).Add(record);
        return record;
    }

    private static void SaveAccess(JsonObject state, JsonObject actor, JsonObject value, string? reason)
    {
        Check(Str(actor, "role") == "ADMIN", "Chỉ quản trị viên được cấu hình ma trận quyền.");
        Check(TextValid(reason, 500), "Nhập lý do thay đổi quyền (tối đa 500 ký tự).");
        var access = state["access"] as JsonObject;
        var revision = access is null ? 0 : Num(access, "revision");
        Check(Num(value, "revision") == revision && revision >= 0 && revision < int.MaxValue,
            "Ma trận đã được thay đổi ở phiên khác. Tải lại trang trước khi lưu.");
        var proposed = value["roles"] as JsonObject ?? throw Invalid("Cấu hình vai trò không hợp lệ.");
        var roles = new JsonObject();
        var previous = access?["roles"] as JsonObject;
        var defaults = new JsonObject();
        var summary = new List<string>();
        foreach (var role in RoleCodes)
        {
            var entry = NeedValue(proposed[role] as JsonObject);
            Check(entry["pages"] is JsonArray && entry["permissions"] is JsonArray, "Cấu hình vai trò không hợp lệ.");
            var pages = InputStrings(entry, "pages", "Mã trang hoặc quyền không hợp lệ.").Distinct().ToArray();
            var permissions = InputStrings(entry, "permissions", "Mã trang hoặc quyền không hợp lệ.").Distinct().ToArray();
            Check(pages.All(KnownPages.Contains) && permissions.All(PermissionPages.ContainsKey), "Mã trang hoặc quyền không hợp lệ.");
            Check(permissions.All(permission => pages.Contains(PermissionPages[permission])),
                "Quyền thao tác yêu cầu quyền truy cập trang tương ứng.");
            roles[role] = new JsonObject { ["pages"] = StringArray(pages), ["permissions"] = StringArray(permissions) };
            defaults[role] = new JsonObject { ["pages"] = StringArray(DefaultPages(role)), ["permissions"] = StringArray(DefaultPermissions(role)) };
            var label = role switch
            {
                "BGH" => "Ban Giám hiệu", "TDV" => "Trưởng đơn vị", "GV" => "Cán bộ / Giảng viên", _ => "Quản trị viên",
            };
            summary.Add($"{label}: {pages.Length} trang, {permissions.Length} thao tác");
        }
        var nextRevision = (int)revision + 1;
        state["access"] = new JsonObject { ["revision"] = nextRevision, ["roles"] = roles };
        Audit(state, actor, "access.save", "access", null, $"Ma trận quyền · phiên bản {nextRevision}",
            $"{reason!.Trim()}\n{string.Join("; ", summary)}\nTrước: {(previous ?? defaults).ToJsonString()}\nSau: {roles.ToJsonString()}");
    }

    private static JsonObject SaveStrategy(JsonObject state, JsonObject actor, JsonObject value)
    {
        Permit(state, actor, "strategy.manage");
        var name = Str(value, "title");
        var description = Str(value, "description");
        var id = Str(value, "id");
        Check(TextValid(name) && TextValid(description, 2000), "Nhập tên và mô tả mục tiêu.");
        var owner = Str(value, "ownerUnitId");
        Check(string.IsNullOrEmpty(owner) || Find(state, "units", owner.Trim()) is not null, "Đơn vị chủ trì không hợp lệ.");
        var old = string.IsNullOrEmpty(id) ? null : Find(state, "strategies", id) ?? throw Invalid("Không tìm thấy mục tiêu.");
        var record = old ?? new JsonObject { ["id"] = NewId() };
        CopyContent(value, record, "period", "ownerUnitId", "expectedOutcome");
        record["title"] = name!.Trim();
        record["description"] = description!.Trim();
        if (old is null) List(state, "strategies").Insert(0, record);
        return record;
    }

    private static JsonObject ChangeLegacyPlan(JsonObject state, JsonObject actor, JsonObject input, string command)
    {
        Permit(state, actor, command == "plan.save" ? "plan.create" : command);
        if (command == "plan.save")
        {
            var value = NeedValue(input["value"] as JsonObject);
            var id = Str(value, "id");
            var title = Str(value, "title");
            var yearId = Str(value, "yearId");
            Check(TextValid(title) && Find(state, "years", yearId) is not null, "Nhập tên kế hoạch và chọn năm học hợp lệ.");
            var old = string.IsNullOrEmpty(id) ? null : VisiblePlan(state, actor, id);
            Check(old is null || Str(old, "status") is "draft" or "returned", "Chỉ được sửa kế hoạch nháp hoặc được trả lại.");
            var plan = old ?? new JsonObject { ["id"] = NewId(), ["unitId"] = Str(actor, "unitId"), ["status"] = "draft" };
            CopyContent(value, plan, "strategyId", "objective", "deliverables", "startDate", "endDate", "reference");
            var strategy = Str(plan, "strategyId");
            Check(string.IsNullOrEmpty(strategy) || Find(state, "strategies", strategy) is not null, "Mục tiêu chiến lược không tồn tại.");
            var start = Str(plan, "startDate");
            var end = Str(plan, "endDate");
            Check((string.IsNullOrEmpty(start) && string.IsNullOrEmpty(end)) ||
                (DateValid(start) && DateValid(end) && DateAtMost(start, end)),
                "Thời gian kế hoạch chưa hợp lệ: nhập đủ ngày bắt đầu/kết thúc và đúng thứ tự.");
            plan["title"] = title!.Trim();
            plan["yearId"] = yearId;
            if (old is null) List(state, "plans").Insert(0, plan);
            return plan;
        }

        var target = VisiblePlan(state, actor, Str(input, "id"));
        if (command == "plan.submit")
        {
            Check(Str(target, "status") is "draft" or "returned", "Kế hoạch không ở trạng thái cho phép trình.");
            var start = Str(target, "startDate");
            var end = Str(target, "endDate");
            Check(TextValid(Str(target, "objective"), 2000) && TextValid(Str(target, "deliverables"), 2000) &&
                DateValid(start) && DateValid(end) && DateAtMost(start, end),
                "Cần bổ sung mục tiêu, sản phẩm và thời gian thực hiện trước khi trình kế hoạch.");
            target["status"] = "submitted";
            target.Remove("reason");
        }
        else
        {
            Check(Str(target, "status") == "submitted", "Kế hoạch chưa chờ phê duyệt.");
            var approved = ReadFlag(input, "approved");
            var reason = Str(input, "reason");
            Check(approved is not null && (approved == true || TextValid(reason, 2000)),
                "Cần nhập lý do yêu cầu chỉnh sửa.");
            target["status"] = approved == true ? "approved" : "returned";
            if (approved == true) target.Remove("reason");
            else target["reason"] = reason!.Trim();
        }
        return target;
    }
}
