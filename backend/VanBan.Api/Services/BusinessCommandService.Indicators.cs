using System.Text.Json.Nodes;

namespace VanBan.Services;

public sealed partial class BusinessCommandService
{
    private static JsonObject CreateIndicator(JsonObject state, JsonObject actor, JsonObject value)
    {
        Permit(state, actor, "performance.manage");
        var owner = Find(state, "users", Str(value, "userId"));
        Check(owner is not null && Flag(owner, "active") && Str(owner, "role") == "GV" &&
            (SchoolScope(actor) || Str(owner, "unitId") == Str(actor, "unitId")),
            "Người nhận chỉ tiêu nằm ngoài phạm vi.");
        var title = Str(value, "title");
        var unit = Str(value, "unit");
        var target = Num(value, "target");
        var kind = Str(value, "kind");
        var due = Str(value, "due");
        Check(TextValid(title) && TextValid(unit, 40) && target > 0, "Tên, đơn vị tính và mục tiêu dương là bắt buộc.");
        Check(!value.ContainsKey("kind") || kind is "kpi" or "okr", "Loại chỉ tiêu không hợp lệ.");
        Check(string.IsNullOrEmpty(due) || DateValid(due), "Hạn hoàn thành không hợp lệ.");
        Check(kind != "okr" || (TextValid(Str(value, "objective")) && TextValid(Str(value, "objectiveId"), 128)),
            "Kết quả then chốt cần liên kết mục tiêu OKR.");
        var record = new JsonObject
        {
            ["id"] = NewId(), ["userId"] = Id(owner!), ["title"] = title!.Trim(), ["unit"] = unit!.Trim(),
            ["target"] = target, ["actual"] = 0, ["status"] = "draft",
        };
        CopyContent(value, record, "period", "measurement", "evidence", "kind", "objective", "objectiveId", "due");
        List(state, "indicators").Insert(0, record);
        return record;
    }

    private static void AssignIndicators(JsonObject state, JsonObject actor, JsonObject input)
    {
        Permit(state, actor, "performance.manage");
        var objective = Str(input, "objective");
        var period = Str(input, "period");
        var due = Str(input, "due");
        Check(TextValid(objective), "Nhập mục tiêu OKR rõ ràng, tối đa 200 ký tự.");
        Check(TextValid(period) && DateValid(due), "Nhập kỳ thực hiện và hạn hoàn thành hợp lệ.");
        var results = input["results"] as JsonArray;
        Check(results is { Count: >= 1 and <= 5 }, "Mỗi OKR cần từ 1 đến 5 kết quả then chốt.");
        var objectiveId = NewId();
        foreach (var node in results!)
        {
            var result = NeedValue(node as JsonObject);
            Check(TextValid(Str(result, "measurement"), 2000), "Mỗi kết quả then chốt cần cách đo và yêu cầu minh chứng.");
            var value = new JsonObject
            {
                ["title"] = result["title"]?.DeepClone(), ["userId"] = result["userId"]?.DeepClone(),
                ["target"] = result["target"]?.DeepClone(), ["unit"] = result["unit"]?.DeepClone(),
                ["measurement"] = result["measurement"]?.DeepClone(), ["kind"] = "okr", ["objective"] = objective,
                ["objectiveId"] = objectiveId, ["period"] = period, ["due"] = due,
            };
            var record = CreateIndicator(state, actor, value);
            Audit(state, actor, "indicator.create", "indicator", Id(record), Str(record, "title"), null);
        }
        UpdateGroupProgress(state);
    }

    private static JsonObject VisibleIndicator(JsonObject state, JsonObject actor, string? id)
    {
        var indicator = Find(state, "indicators", id);
        if (indicator is null) throw Invalid("Không tìm thấy chỉ tiêu trong phạm vi quyền.");
        var owner = Find(state, "users", Str(indicator, "userId"));
        var role = Str(actor, "role");
        var unitScope = role == "TDV" || HasPermission(state, actor, "performance.manage") ||
            HasPermission(state, actor, "performance.publish");
        var visible = role == "ADMIN" && !CanVisit(state, actor, "performance")
            ? false
            : SchoolScope(actor) || (unitScope ? Str(owner, "unitId") == Str(actor, "unitId") : Str(indicator, "userId") == Id(actor));
        return visible ? indicator : throw Invalid("Không tìm thấy chỉ tiêu trong phạm vi quyền.");
    }

    private static JsonObject ChangeIndicator(JsonObject state, JsonObject actor, JsonObject input, string command, bool hasEvidence)
    {
        var permission = command switch
        {
            "indicator.update" => "performance.update",
            "indicator.submit" => "performance.submit",
            _ => "performance.publish",
        };
        Permit(state, actor, permission);
        var record = VisibleIndicator(state, actor, Str(input, "id"));
        var status = Str(record, "status");
        switch (command)
        {
            case "indicator.update":
                Check(status == "draft", "Chỉ cập nhật chỉ tiêu chưa trình duyệt.");
                var actual = Num(input, "actual");
                Check(actual >= 0, "Kết quả phải là số không âm.");
                CopyContent(input, record, "evidence");
                record["actual"] = actual;
                break;
            case "indicator.submit":
                Check(status == "draft", "Chỉ tiêu không ở trạng thái nháp.");
                Check(TextValid(Str(record, "evidence"), 2000) || hasEvidence,
                    "Cần bổ sung mô tả hoặc tệp minh chứng kết quả trước khi trình duyệt.");
                record["status"] = "submitted";
                record.Remove("reason");
                break;
            case "indicator.review":
                Check(status == "submitted", "Chỉ tiêu chưa chờ duyệt.");
                var published = ReadFlag(input, "published");
                var reason = Str(input, "reason");
                Check(published is not null && (published == true || TextValid(reason, 2000)), "Nhập lý do yêu cầu đánh giá lại.");
                record["status"] = published == true ? "published" : "draft";
                if (published == true) record.Remove("reason");
                else record["reason"] = reason!.Trim();
                break;
        }
        return record;
    }
}
