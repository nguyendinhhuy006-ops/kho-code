using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace VanBan.Services;

public sealed partial class BusinessCommandService
{
    private async Task QueueTaskMailAsync(JsonObject state, JsonObject actor, JsonObject task, string command,
        CancellationToken cancellationToken)
    {
        // Ghi cùng giao dịch state. Worker chỉ gửi email sau khi thay đổi đã commit.
        var taskId = Id(task);
        if (command == "task.create")
            await businessRepository.SetTaskAssignerAsync(taskId, Id(actor), cancellationToken);
        if (command == "task.edit")
            await repository.CancelPendingTaskEmailsAsync(taskId, Environment.GetEnvironmentVariable("DATABASE_SCHEMA") ?? "public", cancellationToken);

        var submit = command == "task.update";
        var recipientId = submit ? await businessRepository.GetTaskAssignerAsync(taskId, cancellationToken) : Str(task, "assigneeId");
        var recipient = Find(state, "users", recipientId);
        var email = Str(recipient, "email");
        if (recipient is null || !Flag(recipient, "active") || !DeliverableEmail(email)) return;

        if (submit)
        {
            try { VisibleTask(state, recipient, taskId); }
            catch (ApiFault) { return; }
        }

        var title = Str(task, "title") ?? "";
        var safeTitle = title.Replace('\r', ' ').Replace('\n', ' ');
        var date = Str(task, "due");
        var due = DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed)
            ? parsed.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture) : date;
        var taskLink = new Uri(TaskEmailWorker.ApplicationUrl(configuration), "/#/tasks");
        var auditId = Id(Rows(state, "logs").First());
        var name = Str(actor, "name");
        var body = new List<string> { $"Xin chào {Str(recipient, "name")},", "" };
        string jobKey;
        string subject;
        if (submit)
        {
            var digest = SHA256.HashData(Encoding.UTF8.GetBytes($"{taskId}:{auditId}"));
            jobKey = "submit-" + Convert.ToHexStringLower(digest);
            subject = $"[QuanTriKPI] Nhiệm vụ chờ nghiệm thu: {safeTitle}";
            body.AddRange([$"{name} vừa nộp kết quả nhiệm vụ bạn đã giao.", "", $"Nhiệm vụ: {title}",
                "Tiến độ: 100%", "Trạng thái: Chờ nghiệm thu"]);
            if (Str(task, "evidence") is { Length: > 0 } evidence) body.Add($"Nội dung kết quả: {evidence}");
            body.AddRange(["", $"Đăng nhập để xem bài nộp, tệp minh chứng và nghiệm thu: {taskLink}"]);
        }
        else
        {
            var edited = command == "task.edit";
            jobKey = edited ? $"edit-{auditId}" : taskId;
            subject = edited ? $"[QuanTriKPI] Cập nhật nhiệm vụ: {safeTitle}" :
                $"[QuanTriKPI] Bạn được giao nhiệm vụ: {safeTitle}";
            var plan = Find(state, "plans", Str(task, "planId"));
            var priority = Str(task, "priority") switch { "urgent" => "Khẩn cấp", "high" => "Cao", _ => "Bình thường" };
            body.AddRange([$"Bạn vừa được {name} {(edited ? "cập nhật thông tin nhiệm vụ" : "giao nhiệm vụ mới")}.", "",
                $"Nhiệm vụ: {title}", $"Kế hoạch: {Str(plan, "title")}", $"Hạn hoàn thành: {due}", $"Mức ưu tiên: {priority}"]);
            if (Str(task, "description") is { Length: > 0 } description) body.Add($"Nội dung: {description}");
            if (Str(task, "expectedOutput") is { Length: > 0 } output) body.Add($"Sản phẩm bàn giao: {output}");
            body.AddRange(["", $"Đăng nhập để xem nhiệm vụ: {taskLink}"]);
        }

        body.AddRange(["", "Đây là email thông báo tự động từ QuanTriKPI."]);
        await businessRepository.QueueMailAsync(jobKey, taskId, email!, subject, string.Join('\n', body), cancellationToken);
    }

    private static bool DeliverableEmail(string? email) => email is not null &&
        Regex.IsMatch(email, @"^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+\z") &&
        !Regex.IsMatch(email, @"\.(local|invalid|test)\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
}
