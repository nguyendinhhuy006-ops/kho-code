using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using VanBan.Services;

namespace VanBan.Api.Controllers;

[ApiController]
[Route("api/commands")]
public sealed class CommandsController(IBusinessCommandService commands) : ControllerBase
{
    [HttpPost]
    [RequestSizeLimit(32_768)]
    public async Task<IActionResult> Execute(JsonObject input, CancellationToken cancellationToken)
    {
        Response.Headers.CacheControl = "no-store";
        Response.Headers.XContentTypeOptions = "nosniff";
        try
        {
            return Ok(await commands.ExecuteAsync(input, cancellationToken));
        }
        catch (ApiFault fault)
        {
            return StatusCode(fault.Status, new { code = fault.Code, message = fault.Message });
        }
    }
}
