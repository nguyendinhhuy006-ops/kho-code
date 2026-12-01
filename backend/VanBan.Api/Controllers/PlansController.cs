using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using VanBan.Services;

namespace VanBan.Api.Controllers;

[ApiController]
[Route("api/v1/plans")]
public sealed class PlansController(IStateCommandService commands) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List(CancellationToken cancellationToken) => await Run(() => commands.GetPlansAsync(null, Request.Query, cancellationToken));

    [HttpGet("{id}")]
    public async Task<IActionResult> Get(string id, CancellationToken cancellationToken) => await Run(() => commands.GetPlansAsync(id, Request.Query, cancellationToken));

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] JsonObject? input, CancellationToken cancellationToken) => input is null
        ? BadRequest(new { code = "HTTP_400", message = "Dữ liệu kế hoạch không hợp lệ." })
        : await Run(() => commands.SavePlanAsync(null, input, cancellationToken));

    [HttpPut("{id}")]
    [HttpPatch("{id}")]
    public async Task<IActionResult> Update(string id, [FromBody] JsonObject? input, CancellationToken cancellationToken) => input is null
        ? BadRequest(new { code = "HTTP_400", message = "Dữ liệu kế hoạch không hợp lệ." })
        : await Run(() => commands.SavePlanAsync(id, input, cancellationToken));

    [HttpPost("{id}/submit")]
    public Task<IActionResult> Submit(string id, [FromBody] JsonObject input, CancellationToken cancellationToken) =>
        Run(() => commands.SubmitPlanAsync(id, input, cancellationToken));

    [HttpPost("{id}/review")]
    public Task<IActionResult> Review(string id, [FromBody] JsonObject input, CancellationToken cancellationToken) =>
        Run(() => commands.ReviewPlanAsync(id, input, cancellationToken));

    private async Task<IActionResult> Run(Func<Task<object>> action)
    {
        Response.Headers["Cache-Control"] = "no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        try { return Ok(await action()); }
        catch (ApiFault fault) { return StatusCode(fault.Status, new { code = fault.Code, message = fault.Message }); }
    }
}
