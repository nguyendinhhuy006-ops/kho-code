using VanBan.Entities;

namespace VanBan.Services;

public interface IEvidenceService
{
    Task<List<EvidenceFile>> ListAsync(bool task, string id, CancellationToken cancellationToken);
    Task<EvidenceDownload> GetAsync(string id, CancellationToken cancellationToken);
    Task<object> SaveResultAsync(bool task, string id, HttpRequest request, CancellationToken cancellationToken);
}
