using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using VanBan.Services;

namespace VanBan.Api.Controllers;

[ApiController]
[Route("api/auth")]
[RequestSizeLimit(32_768)]
public sealed class AuthController(IAuthService auth) : ControllerBase
{
    [HttpPost("login")]
    public Task<IActionResult> Login(JsonObject input, CancellationToken cancellationToken) =>
        Run(() => auth.LoginAsync(input, cancellationToken));

    [HttpPost("logout")]
    public Task<IActionResult> Logout(CancellationToken cancellationToken) => Run(async () =>
    {
        await auth.LogoutAsync(cancellationToken);
        return new { ok = true };
    });

    [HttpPost("password")]
    public Task<IActionResult> ChangePassword(JsonObject input, CancellationToken cancellationToken) => Run(async () =>
    {
        await auth.ChangePasswordAsync(input, cancellationToken);
        return new { ok = true };
    });

    private async Task<IActionResult> Run(Func<Task<object>> handle)
    {
        Response.Headers.CacheControl = "no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        try { return Ok(await handle()); }
        catch (ApiFault error)
        {
            return StatusCode(error.Status, new { code = error.Code, requestId = HttpContext.TraceIdentifier, message = error.Message });
        }
    }
}
