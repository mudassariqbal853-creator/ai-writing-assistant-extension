namespace Application.Abstractions;

public interface IOpenAiClient
{
    Task<string> TransformTextAsync(string instruction, string text, CancellationToken cancellationToken);
}
