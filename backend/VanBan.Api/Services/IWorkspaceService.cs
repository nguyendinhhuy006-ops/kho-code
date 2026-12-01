namespace VanBan.Services;

public interface IWorkspaceService
{
    Task<object?> GetSessionAsync(CancellationToken cancellationToken);
    Task<bool> CheckDatabaseAsync(CancellationToken cancellationToken);
}
