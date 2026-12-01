using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using VanBan.Entities;

namespace VanBan.Repositories;

public sealed class EvidenceRepository(VanBanDbContext database) : IEvidenceRepository
{
    public Task<List<EvidenceFile>> ListAsync(bool task, string id, CancellationToken cancellationToken)
    {
        FormattableString query = task
            ? (FormattableString)$"""SELECT id AS "Id", file_name AS "Name", mime_type AS "MimeType", byte_size AS "Size", uploaded_at AS "UploadedAt", uploaded_by AS "UploadedBy" FROM task_attachments WHERE indicator_id = {id} ORDER BY uploaded_at, id"""
            : $"""SELECT id AS "Id", file_name AS "Name", mime_type AS "MimeType", byte_size AS "Size", uploaded_at AS "UploadedAt", uploaded_by AS "UploadedBy" FROM attachments WHERE indicator_id = {id} ORDER BY uploaded_at, id""";
        return database.Database.SqlQuery<EvidenceFile>(query).ToListAsync(cancellationToken);
    }

    public Task<EvidenceDownload?> GetAsync(bool task, string id, CancellationToken cancellationToken)
    {
        FormattableString query = task
            ? (FormattableString)$"""SELECT file_name AS "Name", mime_type AS "MimeType", indicator_id AS "ItemId", content AS "Content" FROM task_attachments WHERE id = {id}"""
            : $"""SELECT file_name AS "Name", mime_type AS "MimeType", indicator_id AS "ItemId", content AS "Content" FROM attachments WHERE id = {id}""";
        return database.Database.SqlQuery<EvidenceDownload>(query).SingleOrDefaultAsync(cancellationToken);
    }

    public Task AddAsync(bool task, string id, string userId, EvidenceUpload file, CancellationToken cancellationToken)
    {
        var fileId = Guid.NewGuid().ToString();
        var uploadedAt = DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'");
        var hash = Convert.ToHexStringLower(SHA256.HashData(file.Content));
        FormattableString statement = task
            ? (FormattableString)$"""
                INSERT INTO task_attachments
                    (id, indicator_id, file_name, mime_type, byte_size, uploaded_by, uploaded_at, sha256, content)
                VALUES ({fileId}, {id}, {file.Name}, {file.MimeType}, {file.Content.Length}, {userId}, {uploadedAt}, {hash}, {file.Content})
                """
            : $"""
                INSERT INTO attachments
                    (id, indicator_id, file_name, mime_type, byte_size, uploaded_by, uploaded_at, sha256, content)
                VALUES ({fileId}, {id}, {file.Name}, {file.MimeType}, {file.Content.Length}, {userId}, {uploadedAt}, {hash}, {file.Content})
                """;
        return database.Database.ExecuteSqlInterpolatedAsync(statement, cancellationToken);
    }
}
