using Microsoft.AspNetCore.Mvc;
using Microsoft.Net.Http.Headers;
using VanBan.Services;

namespace VanBan.Api.Controllers;

[ApiController]
[Route("api")]
public sealed class EvidenceController(IEvidenceService evidence) : ControllerBase
{
    [HttpGet("{kind:regex(^(tasks|indicators)$)}/{id}/attachments")]
    public Task<IActionResult> List(string kind, string id, CancellationToken cancellationToken) =>
        Run(async () => Ok(new { items = await evidence.ListAsync(IsTask(kind), id, cancellationToken) }));

    [HttpGet("evidence/{id:guid}")]
    public Task<IActionResult> Download(string id, CancellationToken cancellationToken) => Run(async () =>
    {
        var file = await evidence.GetAsync(Guid.Parse(id).ToString(), cancellationToken);
        var inline = Request.Query["preview"] == "1" && file.MimeType.StartsWith("image/", StringComparison.Ordinal);
        Response.Headers.ContentSecurityPolicy = "default-src 'none'; sandbox";
        var disposition = new ContentDispositionHeaderValue(inline ? "inline" : "attachment");
        disposition.SetHttpFileName(file.Name);
        Response.Headers.ContentDisposition = disposition.ToString();
        return File(file.Content, file.MimeType);
    });

    [HttpPost("{kind:regex(^(tasks|indicators)$)}/{id}/result")]
    [RequestSizeLimit(EvidenceService.MaxRequestSize)]
    public Task<IActionResult> Save(string kind, string id, CancellationToken cancellationToken) =>
        Run(async () => Ok(await evidence.SaveResultAsync(IsTask(kind), id, Request, cancellationToken)));

    private static bool IsTask(string kind) => kind.Equals("tasks", StringComparison.OrdinalIgnoreCase);

    private async Task<IActionResult> Run(Func<Task<IActionResult>> handle)
    {
        Response.Headers.CacheControl = "no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        try { return await handle(); }
        catch (ApiFault error)
        {
            return StatusCode(error.Status, new { code = error.Code, requestId = HttpContext.TraceIdentifier, message = error.Message });
        }
    }
}
