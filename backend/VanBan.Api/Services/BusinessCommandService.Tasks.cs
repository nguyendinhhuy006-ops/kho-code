using System.Text.Json.Nodes;

namespace VanBan.Services;

public sealed partial class BusinessCommandService
{
    private static bool IsLive(JsonObject task) => string.IsNullOrEmpty(Str(task, "deletedAt"));
    private static bool IsGroup(JsonObject task) => !string.IsNullOrEmpty(Str(task, "teamName"));
    private static bool IsEditable(JsonObject task) => EditingStatuses.Contains(Str(task, "status"));
    private static IEnumerable<JsonObject> Children(JsonObject state, JsonObject task) =>
        Rows(state, "tasks").Where(child => IsLive(child) && Str(child, "parentId") == Id(task));

    private static JsonObject VisibleTask(JsonObject state, JsonObject actor, string? id)
    {
        var task = Find(state, "tasks", id);
        if (task is null || !IsLive(task)) throw Invalid("Không tìm thấy nhiệm vụ trong phạm vi quyền.");
        var role = Str(actor, "role");
        var actorId = Id(actor);
        var plan = Find(state, "plans", Str(task, "planId"));
        var parent = Find(state, "tasks", Str(task, "parentId"));
        if (parent is not null && !IsLive(parent)) parent = null;
        var member = Str(task, "assigneeId") == actorId || Strings(task["memberIds"]).Contains(actorId)
            || Str(parent, "assigneeId") == actorId || Strings(parent?["memberIds"]).Contains(actorId);
        var unitScope = role == "TDV" || HasPermission(state, actor, "task.assign") || HasPermission(state, actor, "task.review");
        var visible = role == "ADMIN" && !new[] { "tasks", "reports", "alerts" }.Any(page => CanVisit(state, actor, page))
            ? false
            : SchoolScope(actor) || (unitScope ? Str(plan, "unitId") == Str(actor, "unitId") : member);
        return visible ? task : throw Invalid("Không tìm thấy nhiệm vụ trong phạm vi quyền.");
    }

    private static bool LeadsTask(JsonObject state, JsonObject actor, JsonObject task) =>
        CanVisit(state, actor, "tasks") && IsGroup(task) && Str(task, "assigneeId") == Id(actor);

    private static bool CanManageTask(JsonObject state, JsonObject actor, JsonObject task) =>
        Str(task, "parentId") is { Length: > 0 } parentId
            ? Find(state, "tasks", parentId) is { } parent && LeadsTask(state, actor, parent) && IsEditable(parent)
            : HasPermission(state, actor, "task.assign");

    private static bool IsEligibleAssignee(JsonObject state, string? id, string? unitId) =>
        Find(state, "users", id) is { } user && Flag(user, "active") && Str(user, "role") == "GV" &&
        Str(user, "unitId") == unitId;

    private static bool DateAtMost(string? left, string? right) => left is not null && right is not null &&
        string.CompareOrdinal(left, right) <= 0;

    private static IEnumerable<JsonObject> Checklist(JsonObject task) =>
        (task["checklist"] as JsonArray ?? []).OfType<JsonObject>();

    private static JsonObject SaveTask(JsonObject state, JsonObject actor, JsonObject value, JsonObject? old, string? version)
    {
        const string checklistMessage = "Checklist tối đa 30 đầu việc, mỗi đầu việc từ 1 đến 200 ký tự.";
        var title = Str(value, "title");
        var due = Str(value, "due");
        var start = Str(value, "startDate");
        var parentId = Str(value, "parentId");
        var assigneeId = Str(value, "assigneeId");
        var planId = Str(value, "planId");
        var teamName = Str(value, "teamName");
        var memberIds = InputStrings(value, "memberIds", "Danh sách thành viên không hợp lệ.");
        var checklist = InputStrings(value, "checklist", checklistMessage);
        var weight = Num(value, "weight");
        var group = !string.IsNullOrEmpty(teamName);
        JsonObject plan;
        if (!string.IsNullOrEmpty(parentId))
        {
            var parent = VisibleTask(state, actor, parentId);
            Check(LeadsTask(state, actor, parent) && string.IsNullOrEmpty(Str(parent, "parentId")) && IsEditable(parent),
                "Chỉ nhóm trưởng được phân công khi nhiệm vụ nhóm còn đang thực hiện.");
            Check(planId == Str(parent, "planId") && !group && memberIds.Length == 0,
                "Nhiệm vụ con phải cùng kế hoạch và không được tạo nhóm lồng nhau.");
            Check(assigneeId is not null && assigneeId != Str(parent, "assigneeId") && Strings(parent["memberIds"]).Contains(assigneeId),
                "Nhiệm vụ con phải giao cho thành viên khác trong nhóm.");
            Check(DateAtMost(due, Str(parent, "due")) &&
                (Str(parent, "startDate") is not { Length: > 0 } parentStart || DateAtMost(parentStart, string.IsNullOrEmpty(start) ? due : start)),
                "Thời gian nhiệm vụ con phải nằm trong thời gian nhiệm vụ nhóm.");
            Check(weight is > 0 and <= 100, "Trọng số nhiệm vụ con phải lớn hơn 0 và không quá 100.");
            plan = Find(state, "plans", planId) ?? throw Invalid("Không tìm thấy kế hoạch trong phạm vi quyền.");
        }
        else
        {
            Permit(state, actor, "task.assign");
            plan = VisiblePlan(state, actor, planId);
        }

        if (old is not null)
        {
            Check(IsGroup(old) == group, "Không được đổi hình thức giao nhiệm vụ sau khi tạo.");
            Check(Str(old, "parentId") == parentId, "Không được chuyển nhiệm vụ sang nhóm khác.");
            Check(CanManageTask(state, actor, old), "Bạn không có quyền sửa nhiệm vụ này.");
            Check(IsEditable(old), "Không được sửa nhiệm vụ đang chờ hoặc đã nghiệm thu.");
            if (group)
            {
                Check(Str(old, "teamName") == teamName && Str(old, "assigneeId") == assigneeId &&
                    Strings(old["memberIds"]).SequenceEqual(memberIds) && Str(old, "planId") == planId,
                    "Giữ nguyên nhóm, nhóm trưởng và thành viên của nhiệm vụ nhóm.");
                Check(Children(state, old).All(child => DateAtMost(Str(child, "due"), due) &&
                    (string.IsNullOrEmpty(start) || DateAtMost(start, Str(child, "startDate") is { Length: > 0 } childStart ? childStart : Str(child, "due")))),
                    "Thời hạn nhóm phải bao gồm tất cả nhiệm vụ con.");
            }
            RequireTaskVersion(version, old, "chỉnh sửa");
            if (Str(old, "status") != "assigned" || Num(old, "progress") > 0 ||
                !string.IsNullOrEmpty(Str(old, "evidence")) || Checklist(old).Any(item => Flag(item, "completed")))
            {
                Check(Str(old, "planId") == planId && Str(old, "assigneeId") == assigneeId,
                    "Nhiệm vụ đã bắt đầu: không đổi kế hoạch hoặc người thực hiện.");
                Check(!value.ContainsKey("checklist") || Checklist(old).Select(item => Str(item, "title")).SequenceEqual(checklist),
                    "Nhiệm vụ đã bắt đầu: không thay đổi checklist.");
            }
        }

        var unitId = Str(plan, "unitId");
        Check(Str(plan, "status") == "approved", "Chỉ giao nhiệm vụ từ kế hoạch đã duyệt.");
        Check(IsEligibleAssignee(state, assigneeId, unitId), "Người nhận phải là cán bộ/giảng viên đang hoạt động trong đơn vị.");
        Check(TextValid(title) && DateValid(due), "Nhập tên nhiệm vụ và hạn hoàn thành hợp lệ.");
        Check(!value.ContainsKey("teamName") || teamName is not null, "Tên nhóm không hợp lệ.");
        Check(!group || (TextValid(teamName, 120) && string.IsNullOrEmpty(parentId) && checklist.Length == 0),
            "Tên nhóm tối đa 120 ký tự; nhóm sử dụng nhiệm vụ con thay cho checklist.");
        Check(!group ? memberIds.Length == 0 : memberIds.Length <= 50 && memberIds.Length >= 2 &&
            memberIds.Distinct().Count() == memberIds.Length && memberIds.Contains(assigneeId) &&
            memberIds.All(member => IsEligibleAssignee(state, member, unitId)),
            "Nhóm cần nhóm trưởng và ít nhất một thành viên khác đang hoạt động trong đơn vị, tối đa 50 người.");
        var details = new JsonObject();
        CopyContent(value, details, "description", "expectedOutput", "priority", "startDate");
        Check(TextValid(Str(details, "description"), 2000) && TextValid(Str(details, "expectedOutput"), 2000),
            "Cần mô tả nội dung công việc và sản phẩm bàn giao.");
        Check(Str(details, "priority") is null or "" or "normal" or "high" or "urgent", "Mức độ ưu tiên không hợp lệ.");
        start = Str(details, "startDate");
        Check(string.IsNullOrEmpty(start) || (DateValid(start) && DateAtMost(start, due)),
            "Ngày bắt đầu nhiệm vụ phải trước hoặc bằng hạn hoàn thành.");
        Check((Str(plan, "startDate") is not { Length: > 0 } planStart || DateAtMost(planStart, string.IsNullOrEmpty(start) ? due : start)) &&
            (Str(plan, "endDate") is not { Length: > 0 } planEnd || DateAtMost(due, planEnd)),
            "Thời gian nhiệm vụ phải nằm trong thời gian thực hiện kế hoạch.");
        Check(checklist.Length <= 30 && checklist.All(item => TextValid(item)), checklistMessage);

        var record = old ?? new JsonObject { ["id"] = NewId(), ["progress"] = 0, ["evidence"] = "", ["status"] = "assigned" };
        foreach (var field in details) record[field.Key] = field.Value?.DeepClone();
        record["title"] = title!.Trim();
        record["planId"] = planId;
        record["assigneeId"] = assigneeId;
        record["due"] = due;
        if (group)
        {
            record["teamName"] = teamName!.Trim();
            record["memberIds"] = StringArray(memberIds);
        }
        if (!string.IsNullOrEmpty(parentId))
        {
            record["parentId"] = parentId;
            record["weight"] = weight;
        }
        if (value.ContainsKey("checklist") && (old is not null || checklist.Length > 0) &&
            !Checklist(record).Select(item => Str(item, "title")).SequenceEqual(checklist.Select(item => item.Trim())))
            record["checklist"] = new JsonArray(checklist.Select(item =>
                (JsonNode)new JsonObject { ["id"] = NewId(), ["title"] = item.Trim(), ["completed"] = false }).ToArray());
        if (old is null) List(state, "tasks").Insert(0, record);
        return record;
    }

    private static JsonObject DeleteTask(JsonObject state, JsonObject actor, JsonObject input)
    {
        var task = VisibleTask(state, actor, Str(input, "id"));
        Check(CanManageTask(state, actor, task), "Bạn không có quyền xóa nhiệm vụ này.");
        Check(!Children(state, task).Any(), "Cần xử lý các nhiệm vụ con trước khi xóa nhiệm vụ nhóm.");
        Check(IsEditable(task), "Không được xóa nhiệm vụ đang chờ hoặc đã nghiệm thu.");
        RequireTaskVersion(Str(input, "version"), task, "xóa");
        task["deletedAt"] = Now();
        return task;
    }

    private static void RequireTaskVersion(string? version, JsonObject task, string action) =>
        Check(version == StateCommandService.TaskVersion(task),
            $"Nhiệm vụ đã thay đổi. Hãy tải lại dữ liệu trước khi {action}.");

    private static JsonObject UpdateTask(JsonObject state, JsonObject actor, JsonObject input, bool hasEvidence)
    {
        Permit(state, actor, "task.update");
        var task = VisibleTask(state, actor, Str(input, "id"));
        Check(Str(task, "assigneeId") == Id(actor), "Chỉ người được giao mới được cập nhật nhiệm vụ.");
        if (Str(task, "parentId") is { Length: > 0 } parentId)
            Check(Find(state, "tasks", parentId) is { } parent && IsLive(parent) && IsEditable(parent),
                "Nhiệm vụ nhóm đã khóa cập nhật.");
        var submit = ReadFlag(input, "submit");
        var progress = Num(input, "progress");
        var evidence = Str(input, "evidence");
        var children = Children(state, task).ToArray();
        if (IsGroup(task) && submit == true)
            Check(children.Length > 0 && children.All(child => Str(child, "status") == "accepted"),
                "Cần nhóm trưởng nghiệm thu tất cả nhiệm vụ con trước khi nộp kết quả nhóm.");
        Check(IsEditable(task), "Nhiệm vụ không cho phép cập nhật lúc này.");
        Check(progress is >= 0 and <= 100, "Tiến độ phải nằm trong khoảng 0–100.");
        Check(submit is not null, "Trạng thái gửi nghiệm thu không hợp lệ.");
        Check(evidence is not null && evidence.Length <= 2000, "Tham chiếu minh chứng tối đa 2.000 ký tự.");
        var checklist = Checklist(task).ToArray();
        if (input.ContainsKey("completedChecklistIds"))
        {
            const string message = "Các mục checklist được chọn không hợp lệ.";
            var ids = InputStrings(input, "completedChecklistIds", message);
            Check(ids.Length <= 30 && ids.Distinct().Count() == ids.Length &&
                ids.All(id => checklist.Any(item => Id(item) == id)), message);
            foreach (var item in checklist) item["completed"] = ids.Contains(Id(item));
            if (task["checklist"] is null) task["checklist"] = new JsonArray();
        }
        var completed = checklist.Count(item => Flag(item, "completed"));
        Check(submit != true || completed == checklist.Length,
            "Cần hoàn tất tất cả đầu việc trong checklist trước khi gửi nghiệm thu.");
        if (IsGroup(task)) progress = GroupProgress(children);
        else if (checklist.Length != 0) progress = RoundTenths((double)completed / checklist.Length * 100);
        Check(submit != true || progress == 100 && (!string.IsNullOrWhiteSpace(evidence) || hasEvidence),
            "Để gửi nghiệm thu cần đạt 100% và có mô tả hoặc tệp minh chứng.");
        task["progress"] = progress;
        task["evidence"] = evidence!.Trim();
        task["status"] = submit == true ? "review" : Str(task, "status") == "revision" ? "revision" : "working";
        return task;
    }

    private static JsonObject ReviewTask(JsonObject state, JsonObject actor, JsonObject input)
    {
        var task = VisibleTask(state, actor, Str(input, "id"));
        Check(Str(task, "assigneeId") != Id(actor) &&
            (string.IsNullOrEmpty(Str(task, "parentId")) ? HasPermission(state, actor, "task.review") : CanManageTask(state, actor, task)),
            "Bạn không có quyền nghiệm thu nhiệm vụ này.");
        var accepted = ReadFlag(input, "accepted");
        var reason = Str(input, "reason");
        Check(accepted is not null, "Kết quả nghiệm thu không hợp lệ.");
        Check(Str(task, "status") == "review", "Nhiệm vụ chưa chờ nghiệm thu.");
        Check(accepted == true || TextValid(reason, 2000), "Cần nhập lý do yêu cầu bổ sung.");
        task["status"] = accepted == true ? "accepted" : "revision";
        if (accepted == true) task.Remove("reason");
        else task["reason"] = reason!.Trim();
        return task;
    }

    private static double RoundTenths(double amount) => Math.Floor(amount * 10 + 0.5) / 10;
    private static double Weight(JsonObject task) => Num(task, "weight") is var weight && double.IsFinite(weight) ? weight : 1;
    private static double GroupProgress(IReadOnlyList<JsonObject> children)
    {
        var total = children.Sum(Weight);
        return total == 0 ? 0 : RoundTenths(children.Sum(child => Num(child, "progress") * Weight(child)) / total);
    }

    private static void UpdateGroupProgress(JsonObject state)
    {
        foreach (var group in Rows(state, "tasks").Where(task => IsLive(task) && IsGroup(task) && Str(task, "status") is not ("review" or "accepted")))
        {
            var children = Children(state, group).ToArray();
            group["progress"] = GroupProgress(children);
            if (children.Length > 0 && Str(group, "status") == "assigned") group["status"] = "working";
        }
    }
}
