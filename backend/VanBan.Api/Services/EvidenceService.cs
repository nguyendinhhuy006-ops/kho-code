using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using VanBan.Entities;
using VanBan.Repositories;

namespace VanBan.Services;

public sealed class EvidenceService(
    IRepository repository,
    IEvidenceRepository evidence,
    IBusinessCommandService commands,
    IHttpContextAccessor context) : IEvidenceService
{
    public const int MaxRequestSize = 10 * 1024 * 1024;
    private const int MaxFileSize = 3 * 1024 * 1024;
    private static readonly HashSet<string> EditableTaskStatuses = ["assigned", "working", "revision"];
    private static readonly UTF8Encoding StrictUtf8 = new(false, true);

    public Task<List<EvidenceFile>> ListAsync(bool task, string id, CancellationToken cancellationToken) =>
        InSessionAsync(async (state, user, _) =>
        {
            FindVisible(state, user, task, id);
            return (await evidence.ListAsync(task, id, cancellationToken), false);
        }, cancellationToken);

    public Task<EvidenceDownload> GetAsync(string id, CancellationToken cancellationToken) =>
        InSessionAsync(async (state, user, _) =>
        {
            var file = await evidence.GetAsync(false, id, cancellationToken);
            var task = file is null;
            file ??= await evidence.GetAsync(true, id, cancellationToken);
            if (file is null) throw Fault(404, "Không tìm thấy tệp minh chứng.");
            FindVisible(state, user, task, file.ItemId);
            return (file, false);
        }, cancellationToken);

    public async Task<object> SaveResultAsync(bool task, string id, HttpRequest request, CancellationToken cancellationToken)
    {
        // Kiểm tra trước khi nhận tệp, sau đó kiểm tra lại trong giao dịch ghi.
        await InSessionAsync((state, user, _) =>
        {
            CheckWrite(state, user, task, id);
            return Task.FromResult((true, false));
        }, cancellationToken);

        if (request.ContentType?.StartsWith("multipart/form-data;", StringComparison.OrdinalIgnoreCase) != true)
            throw Fault(415, "Hãy gửi kết quả và tệp theo biểu mẫu tải lên.");

        IFormCollection form;
        try { form = await request.ReadFormAsync(cancellationToken); }
        catch (InvalidDataException) { throw Fault(400, "Biểu mẫu tải tệp không hợp lệ."); }
        if (form.Any(field => field.Key is not ("actual" or "evidence" or "completedChecklistIds")
            || field.Value.Count != 1 || Encoding.UTF8.GetByteCount(field.Value.ToString()) > 8192)
            || form.Files.Count > 5 || form.Files.Any(file => file.Name != "files"))
            throw Fault(400, "Thông tin kết quả không hợp lệ hoặc vượt quá 5 tệp.");

        if (!double.TryParse(form["actual"], NumberStyles.Float, CultureInfo.InvariantCulture, out var actual)
            || !double.IsFinite(actual) || actual < 0)
            throw Fault(400, "Nhập số lượng thực tế đã hoàn thành, từ 0 trở lên.");
        var description = form["evidence"].ToString();
        if (description.Length > 2000) throw Fault(400, "Mô tả minh chứng tối đa 2.000 ký tự.");

        var command = new JsonObject { ["id"] = id, ["evidence"] = description };
        if (task)
        {
            command["type"] = "task.update";
            command["progress"] = actual;
            command["submit"] = request.Query["submit"] == "1";
            if (form.TryGetValue("completedChecklistIds", out var completed))
            {
                JsonArray? ids;
                try { ids = JsonNode.Parse(completed.ToString()) as JsonArray; }
                catch (JsonException) { throw Fault(400, "Checklist không hợp lệ."); }
                if (ids is null || ids.Count > 30 || ids.Any(value =>
                        value is not JsonValue item || !item.TryGetValue<string>(out var text) || text.Length > 128))
                    throw Fault(400, "Checklist không hợp lệ.");
                command["completedChecklistIds"] = ids;
            }
        }
        else
        {
            command["type"] = "indicator.update";
            command["actual"] = actual;
        }

        var files = new List<EvidenceUpload>(form.Files.Count);
        foreach (var file in form.Files)
            files.Add(await ReadFileAsync(file, cancellationToken));

        return await InSessionAsync<object>(async (state, user, tokenHash) =>
        {
            CheckWrite(state, user, task, id);
            var existing = await evidence.ListAsync(task, id, cancellationToken);
            if (existing.Count + files.Count > 10)
                throw Fault(400, "Mỗi mục được đính kèm tối đa 10 tệp.");

            // Cập nhật nghiệp vụ và ghi byte tệp trong cùng giao dịch PostgreSQL.
            await commands.ApplyAsync(state, user.Id, command, tokenHash, existing.Count + files.Count > 0, cancellationToken);
            foreach (var file in files)
                await evidence.AddAsync(task, id, user.Id, file, cancellationToken);
            if (files.Count > 0 && state["logs"] is JsonArray { Count: > 0 } logs && logs[0] is JsonObject log)
                log["detail"] = $"{Read(log, "detail")} Đính kèm {files.Count} tệp minh chứng.".Trim();
            return (WorkspaceService.CreateSession(state, user), true);
        }, cancellationToken);
    }

    private Task<T> InSessionAsync<T>(Func<JsonObject, UserEntity, string, Task<(T Result, bool Changed)>> action,
        CancellationToken cancellationToken)
    {
        var token = context.HttpContext?.Request.Cookies["quantrikpi_session"];
        if (token is null || token.Length != 64 || token.Any(c => c is not (>= '0' and <= '9' or >= 'a' and <= 'f')))
            throw Unauthorized();
        var hash = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
        var schema = Environment.GetEnvironmentVariable("DATABASE_SCHEMA") ?? "public";
        return repository.InStateTransactionAsync(hash, schema, (state, userId) =>
        {
            var user = (state["users"] as JsonArray)?.OfType<JsonObject>()
                .FirstOrDefault(item => Read(item, "id") == userId)?.Deserialize<UserEntity>();
            return user?.Active == true ? action(state, user, hash) : throw Unauthorized();
        }, cancellationToken);
    }

    private static JsonObject FindVisible(JsonObject state, UserEntity user, bool task, string id)
    {
        var items = WorkspaceService.CreateSession(state, user).Data[task ? "tasks" : "indicators"] as JsonArray;
        return items?.OfType<JsonObject>().FirstOrDefault(item => Read(item, "id") == id)
            ?? throw Fault(404, task ? "Không tìm thấy nhiệm vụ trong phạm vi của bạn." : "Không tìm thấy chỉ tiêu trong phạm vi của bạn.");
    }

    private static void CheckWrite(JsonObject state, UserEntity user, bool task, string id)
    {
        var item = FindVisible(state, user, task, id);
        var policy = state["access"]?["roles"]?[user.Role];
        var permission = task ? "task.update" : "performance.update";
        var page = task ? "tasks" : "performance";
        var permissions = policy?["permissions"] as JsonArray;
        var pages = policy?["pages"] as JsonArray;
        var permitted = permissions is null
            ? user.Role == "GV" || !task && user.Role == "TDV"
            : permissions.Any(value => value?.GetValue<string>() == permission);
        var canVisit = pages is null
            ? user.Role is "GV" or "TDV" or "BGH"
            : pages.Any(value => value?.GetValue<string>() == page);
        if (!canVisit || !permitted || task && Read(item, "assigneeId") != user.Id)
            throw Fault(403, task ? "Bạn không có quyền cập nhật nhiệm vụ." : "Bạn không có quyền cập nhật kết quả chỉ tiêu.");

        if (!task && Read(item, "status") != "draft")
            throw Fault(409, "Chỉ cập nhật kết quả và minh chứng khi chỉ tiêu còn ở trạng thái nháp.");
        if (task && Read(item, "status") is not ("assigned" or "working" or "revision"))
            throw Fault(409, "Nhiệm vụ không cho phép cập nhật lúc này.");
        if (task && Read(item, "parentId") is string parentId
            && (state["tasks"] as JsonArray)?.OfType<JsonObject>().Any(parent =>
                Read(parent, "id") == parentId && Read(parent, "deletedAt") is null
                && EditableTaskStatuses.Contains(Read(parent, "status") ?? "")) != true)
            throw Fault(409, "Nhiệm vụ nhóm đã khóa cập nhật.");
    }

    private static async Task<EvidenceUpload> ReadFileAsync(IFormFile file, CancellationToken cancellationToken)
    {
        if (file.Length > MaxFileSize) throw Fault(413, "Mỗi tệp tối đa 3 MB.");
        if (file.Length <= 0) throw Fault(400, "Không gửi tệp trống.");
        var name = Path.GetFileName(file.FileName.Replace('\\', '/'));
        name = new string(name.Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (name.Length is < 1 or > 200) throw Fault(400, "Tên tệp không hợp lệ.");

        using var stream = new MemoryStream((int)file.Length);
        await file.CopyToAsync(stream, cancellationToken);
        var bytes = stream.ToArray();
        string? mimeType = Path.GetExtension(name).ToLowerInvariant() switch
        {
            ".txt" when IsUtf8Text(bytes) => "text/plain",
            ".csv" when IsUtf8Text(bytes) => "text/csv",
            ".jpg" or ".jpeg" when bytes.AsSpan().StartsWith(new byte[] { 255, 216, 255 }) => "image/jpeg",
            ".png" when bytes.AsSpan().StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }) => "image/png",
            ".webp" when bytes.Length >= 12 && bytes.AsSpan(0, 4).SequenceEqual("RIFF"u8)
                && bytes.AsSpan(8, 4).SequenceEqual("WEBP"u8) => "image/webp",
            ".pdf" when bytes.AsSpan().StartsWith("%PDF-"u8) => "application/pdf",
            ".docx" when IsOfficePackage(bytes, "word/document.xml") =>
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ".xlsx" when IsOfficePackage(bytes, "xl/workbook.xml") =>
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            _ => null
        };
        return new EvidenceUpload(name, mimeType ??
            throw Fault(400, "Chỉ nhận JPG, PNG, WebP, PDF, DOCX, XLSX, TXT hoặc CSV đúng định dạng."), bytes);
    }

    private static bool IsUtf8Text(byte[] bytes)
    {
        if (Array.IndexOf(bytes, (byte)0) >= 0) return false;
        try { return StrictUtf8.GetCharCount(bytes) > 0; }
        catch (DecoderFallbackException) { return false; }
    }

    private static bool IsOfficePackage(byte[] bytes, string mainDocument)
    {
        try
        {
            using var archive = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
            return archive.GetEntry("[Content_Types].xml") is not null && archive.GetEntry(mainDocument) is not null;
        }
        catch (InvalidDataException) { return false; }
    }

    private static string? Read(JsonObject item, string field) => item[field]?.GetValue<string>();
    private static ApiFault Fault(int status, string message) => new(status, $"HTTP_{status}", message);
    private static ApiFault Unauthorized() => Fault(401, "Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.");
}
