using Application.Abstractions;

namespace Application.Services;

public sealed class WritingAssistantService : IWritingAssistantService
{
    private static readonly IReadOnlyDictionary<string, string> PromptMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        ["rewrite"] = "Rewrite the text to make it clearer and more polished while preserving meaning and tone.",
        ["summarize"] = "Summarize the text into concise bullet points.",
        ["improve"] = "Improve grammar, spelling, punctuation, and clarity while preserving intent."
    };

    private readonly IOpenAiClient _openAiClient;

    public WritingAssistantService(IOpenAiClient openAiClient)
    {
        _openAiClient = openAiClient;
    }

    public async Task<string> ProcessAsync(string action, string text, CancellationToken cancellationToken)
    {
        if (!PromptMap.TryGetValue(action, out var instruction))
        {
            throw new InvalidOperationException("Unsupported action.");
        }

        return await _openAiClient.TransformTextAsync(instruction, text, cancellationToken);
    }
}
