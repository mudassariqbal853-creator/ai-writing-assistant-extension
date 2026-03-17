using Application.Abstractions;
using Domain.Models;
using Microsoft.AspNetCore.Mvc;

namespace Api.Controllers;

[ApiController]
[Route("")]
public sealed class WritingController : ControllerBase
{
    private readonly IWritingAssistantService _service;

    public WritingController(IWritingAssistantService service)
    {
        _service = service;
    }

    [HttpPost("rewrite")]
    public async Task<IActionResult> Rewrite([FromBody] TextRequest request, CancellationToken cancellationToken)
    {
        return await ProcessRequest("rewrite", request, cancellationToken);
    }

    [HttpPost("summarize")]
    public async Task<IActionResult> Summarize([FromBody] TextRequest request, CancellationToken cancellationToken)
    {
        return await ProcessRequest("summarize", request, cancellationToken);
    }

    [HttpPost("improve")]
    public async Task<IActionResult> Improve([FromBody] TextRequest request, CancellationToken cancellationToken)
    {
        return await ProcessRequest("improve", request, cancellationToken);
    }

    private async Task<IActionResult> ProcessRequest(string action, TextRequest request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Text))
        {
            return BadRequest(new { error = "Text is required." });
        }

        var result = await _service.ProcessAsync(action, request.Text, cancellationToken);
        return Ok(new TextResponse(result));
    }
}
