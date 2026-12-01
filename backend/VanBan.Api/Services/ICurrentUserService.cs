using VanBan.Entities;

namespace VanBan.Services;

public interface ICurrentUserService
{
    Task<UserEntity?> GetCurrentUserAsync(CancellationToken cancellationToken);
}
