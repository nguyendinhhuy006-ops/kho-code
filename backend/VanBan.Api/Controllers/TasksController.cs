using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using VanBan.Services;

namespace VanBan.Api.Controllers;

[ApiController]
[Route("api/tasks")]
public sealed class TasksController(IStateCommandService commands) : ControllerBase
{
    [HttpDelete("{id}")]
    public async Task<IActionResult> Delete(string id, [FromBody] JsonObject? input, CancellationToken cancellationToken)
    {
        Response.Headers["Cache-Control"] = "no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        if (input is null) return BadRequest(new { code = "HTTP_400", message = "Dữ liệu xóa nhiệm vụ không hợp lệ." });
        try { return Ok(await commands.DeleteTaskAsync(id, input, cancellationToken)); }
        catch (ApiFault fault) { return StatusCode(fault.Status, new { code = fault.Code, message = fault.Message }); }
    }
}
