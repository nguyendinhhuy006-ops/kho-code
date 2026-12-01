using Microsoft.AspNetCore.Mvc;
using VanBan.Services;

namespace VanBan.Api.Controllers;

[ApiController]
[Route("api")]
public sealed class SessionController(
    IWorkspaceService workspaceService,
    ICurrentUserService currentUserService) : ControllerBase
{
    [HttpGet("v1/me")]
    public async Task<IActionResult> Me(CancellationToken cancellationToken)
    {
        SetNoStoreHeaders();
        var user = await currentUserService.GetCurrentUserAsync(cancellationToken);
        return user is null
            ? Unauthorized(new { code = "HTTP_401", message = "Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại." })
            : Ok(new { user });
    }

    [HttpGet("health")]
    public async Task<IActionResult> Health(CancellationToken cancellationToken)
    {
        SetNoStoreHeaders();
        var canConnect = await workspaceService.CheckDatabaseAsync(cancellationToken);
        return canConnect
            ? Ok(new { ok = true, database = "postgresql" })
            : StatusCode(StatusCodes.Status503ServiceUnavailable, new { ok = false, database = "unavailable" });
    }

    /// <summary>Returns the signed-in user and permission-scoped workspace state.</summary>
    [HttpGet("session")]
    public async Task<IActionResult> GetSession(CancellationToken cancellationToken)
    {
        SetNoStoreHeaders();
        var session = await workspaceService.GetSessionAsync(cancellationToken);
        return session is null
            ? Unauthorized(new { code = "HTTP_401", message = "Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại." })
            : Ok(session);
    }

    private void SetNoStoreHeaders()
    {
        Response.Headers["Cache-Control"] = "no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
    }
}
