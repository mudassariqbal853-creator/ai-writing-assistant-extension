namespace Application.Abstractions;

public interface IWritingAssistantService
{
    Task<string> ProcessAsync(string action, string text, CancellationToken cancellationToken);
}
