using VanBan.Entities;

namespace VanBan.Repositories;

public interface IEvidenceRepository
{
    Task<List<EvidenceFile>> ListAsync(bool task, string id, CancellationToken cancellationToken);
    Task<EvidenceDownload?> GetAsync(bool task, string id, CancellationToken cancellationToken);
    Task AddAsync(bool task, string id, string userId, EvidenceUpload file, CancellationToken cancellationToken);
}
